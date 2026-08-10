import { randomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import {
  link,
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  unlink,
} from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import {
  ensureNoSymlink,
  isNonArrayObject as plainObject,
  normalizeRelative,
  pathState,
  sha256,
  stableJson,
  stateIdentity,
  statesEqual,
} from './utils.js';

const PROJECT_INSTALL_SCHEMA_VERSION = 1;
const HASH = /^sha256:[0-9a-f]{64}$/u;
const ACTIONS = new Set(['write', 'delete']);
const PROJECT_INSTALL_FAULT_POINTS = Object.freeze([
  'journal-created',
  'operation-applied',
  'completed',
]);

// In the roll-forward journal, durable transitions and useful fault points
// are the same small set.
const PROJECT_INSTALL_TRANSITIONS = PROJECT_INSTALL_FAULT_POINTS;

export function assertCompletedFileInstallJournal(journal, code, message) {
  if (
    journal?.status !== 'completed'
    || journal.nextOperation !== journal.operations.length
  ) {
    throw new GenesisError(code, message);
  }
}

function fail(code, message, details = {}) {
  throw new GenesisError(code, message, details);
}

function invalid(message, details = {}) {
  fail('PROJECT_INSTALL_JOURNAL_INVALID', message, details);
}

function concurrent(message, details = {}) {
  fail('PROJECT_INSTALL_CONCURRENT_CHANGE', message, details);
}

function exactKeys(value, expected, label) {
  if (!plainObject(value)) invalid(`${label} must be an object.`);
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (stableJson(actual) !== stableJson(wanted)) {
    invalid(`${label} has unexpected or missing fields.`, { actual, expected: wanted });
  }
}

function canonicalPath(value) {
  if (typeof value !== 'string' || !value || value !== value.trim()) {
    invalid('A Project installation path must be non-empty canonical text.', { path: value });
  }
  const canonical = normalizeRelative(value);
  if (
    canonical !== value
    || !canonical
    || canonical === '.git'
    || canonical.startsWith('.git/')
    || /(?:^|\/)\.genesis-project-install-[0-9a-f]+\.tmp$/u.test(canonical)
  ) {
    invalid('A Project installation path is not an eligible project file.', { path: value });
  }
  return canonical;
}

function canonicalMode(value) {
  if (![0o644, 0o755, 0o100644, 0o100755].includes(value)) {
    invalid('A Project installation write mode must be 0644 or 0755.', { mode: value });
  }
  return (value & 0o111) === 0 ? 0o100644 : 0o100755;
}

function sourceBytes(value) {
  if (typeof value === 'string') return Buffer.from(value, 'utf8');
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return Buffer.from(value);
  invalid('A Project installation write requires string or byte content.');
}

function regularIdentity(value, exists, label) {
  exactKeys(value, ['exists', 'hash', 'mode'], label);
  if (value.exists !== exists) invalid(`${label} has the wrong existence state.`);
  if (exists) {
    if (!HASH.test(value.hash) || ![0o100644, 0o100755].includes(value.mode)) {
      invalid(`${label} is not a canonical regular-file identity.`, { identity: value });
    }
  } else if (value.hash !== null || value.mode !== null) {
    invalid(`${label} for an absent file must have null hash and mode.`);
  }
  return value;
}

function decodeWrite(operation) {
  const bytes = Buffer.from(operation.contentBase64, 'base64');
  if (
    bytes.toString('base64') !== operation.contentBase64
    || sha256(bytes) !== operation.after.hash
  ) {
    invalid('A journaled Project write does not contain its exact frozen bytes.', {
      path: operation.path,
    });
  }
  return bytes;
}

function validateOperation(value, expectedIndex) {
  exactKeys(value, [
    'index',
    'action',
    'path',
    'before',
    'after',
    'contentBase64',
  ], 'Project installation operation');
  if (value.index !== expectedIndex || !ACTIONS.has(value.action)) {
    invalid('A Project installation operation has invalid order or action.', {
      index: value.index,
      expectedIndex,
      action: value.action,
    });
  }
  canonicalPath(value.path);
  regularIdentity(value.before, Boolean(value.before?.exists), 'Before identity');
  regularIdentity(value.after, value.action === 'write', 'After identity');
  if (value.action === 'write') {
    if (typeof value.contentBase64 !== 'string') {
      invalid('A Project write is missing its frozen bytes.', { path: value.path });
    }
    decodeWrite(value);
  } else if (value.contentBase64 !== null) {
    invalid('A Project deletion must not contain write bytes.', { path: value.path });
  }
  if (statesEqual(value.before, value.after)) {
    invalid('A Project installation operation must change its target.', { path: value.path });
  }
  return value;
}

function validateJournal(value) {
  exactKeys(value, [
    'schemaVersion',
    'status',
    'projectRoot',
    'runId',
    'inputIdentity',
    'planHash',
    'nextOperation',
    'operations',
  ], 'Project installation journal');
  if (
    value.schemaVersion !== PROJECT_INSTALL_SCHEMA_VERSION
    || !['running', 'completed'].includes(value.status)
    || typeof value.projectRoot !== 'string'
    || !path.isAbsolute(value.projectRoot)
    || typeof value.runId !== 'string'
    || !value.runId
    || value.runId !== value.runId.trim()
    || !HASH.test(value.inputIdentity)
    || !HASH.test(value.planHash)
    || !Array.isArray(value.operations)
    || value.operations.length === 0
    || !Number.isSafeInteger(value.nextOperation)
    || value.nextOperation < 0
    || value.nextOperation > value.operations.length
    || (value.status === 'completed' && value.nextOperation !== value.operations.length)
  ) {
    invalid('Project installation journal header is invalid.', { journal: value });
  }
  value.operations.forEach(validateOperation);
  const paths = new Set();
  for (const operation of value.operations) {
    if (paths.has(operation.path)) {
      invalid('Project installation operation paths must be unique.', {
        path: operation.path,
      });
    }
    paths.add(operation.path);
  }
  const observedPlanHash = projectInstallPlanHash(value.operations);
  if (value.planHash !== observedPlanHash) {
    invalid('Project installation journal operations do not match its exact plan hash.', {
      expected: value.planHash,
      observed: observedPlanHash,
    });
  }
  return value;
}

async function readJournal(file) {
  let info;
  try {
    info = await lstat(file);
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink()) {
    invalid('Project installation journal is not a regular file.', { journalPath: file });
  }
  try {
    return validateJournal(JSON.parse(await readFile(file, 'utf8')));
  } catch (error) {
    if (error instanceof GenesisError) throw error;
    invalid('Project installation journal is malformed JSON.', {
      journalPath: file,
      cause: error.message,
    });
  }
}

async function durableWrite(file, bytes, mode) {
  const handle = await open(
    file,
    fsConstants.O_CREAT
      | fsConstants.O_TRUNC
      | fsConstants.O_WRONLY
      | (fsConstants.O_NOFOLLOW || 0),
    mode,
  );
  try {
    await handle.writeFile(bytes);
    await handle.chmod(mode);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function syncDirectory(directory) {
  let handle;
  try {
    handle = await open(directory, fsConstants.O_RDONLY);
    await handle.sync();
  } catch (error) {
    if (!['EISDIR', 'EINVAL', 'ENOTSUP', 'EPERM'].includes(error?.code)) throw error;
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function atomicJournalReplace(file, journal) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.tmp-${process.pid}-${randomBytes(8).toString('hex')}`;
  try {
    await durableWrite(temporary, stableJson(journal), 0o600);
    await rename(temporary, file);
    await syncDirectory(path.dirname(file));
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

async function createJournal(file, journal) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.tmp-${process.pid}-${randomBytes(8).toString('hex')}`;
  try {
    await durableWrite(temporary, stableJson(journal), 0o600);
    await link(temporary, file);
    await syncDirectory(path.dirname(file));
  } catch (error) {
    if (error?.code === 'EEXIST') {
      fail(
        'PROJECT_INSTALL_CONFLICT',
        'This Project installation already has a journal; recover it instead.',
        { journalPath: file },
      );
    }
    throw error;
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
}

async function persistProgress(file, expected, next) {
  const observed = await readJournal(file);
  if (!observed || stableJson(observed) !== stableJson(expected)) {
    concurrent('Project installation journal changed through another process.', {
      journalPath: file,
      expectedNextOperation: expected.nextOperation,
      observedNextOperation: observed?.nextOperation ?? null,
    });
  }
  await atomicJournalReplace(file, validateJournal(next));
  return next;
}

async function invokeFault(faultInjector, point, journal, operation = null) {
  if (!faultInjector) return;
  await faultInjector({
    point,
    runId: journal.runId,
    planHash: journal.planHash,
    index: operation?.index ?? null,
    path: operation?.path ?? null,
    action: operation?.action ?? null,
  });
}

function targetPath(journal, operation) {
  return path.join(journal.projectRoot, ...operation.path.split('/'));
}

function temporaryTargetPath(journal, operation) {
  const target = targetPath(journal, operation);
  const token = sha256(stableJson({
    runId: journal.runId,
    inputIdentity: journal.inputIdentity,
    planHash: journal.planHash,
    index: operation.index,
    path: operation.path,
    after: operation.after,
  })).slice('sha256:'.length, 'sha256:'.length + 20);
  return path.join(path.dirname(target), `.genesis-project-install-${token}.tmp`);
}

async function observedTarget(journal, operation) {
  await ensureNoSymlink(
    journal.projectRoot,
    operation.path,
    'PROJECT_INSTALL_CONCURRENT_CHANGE',
  );
  return stateIdentity(await pathState(targetPath(journal, operation), false));
}

async function removeTemporary(journal, operation) {
  const temporary = temporaryTargetPath(journal, operation);
  let info;
  try {
    info = await lstat(temporary);
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return;
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink()) {
    concurrent('A Project installation temporary path has an unexpected state.', {
      path: operation.path,
      temporary,
    });
  }
  await unlink(temporary);
  await syncDirectory(path.dirname(temporary));
}

async function applyOperation(journal, operation) {
  const target = targetPath(journal, operation);
  if (operation.action === 'delete') {
    await unlink(target);
    await syncDirectory(path.dirname(target));
    return;
  }

  await mkdir(path.dirname(target), { recursive: true });
  await ensureNoSymlink(
    journal.projectRoot,
    operation.path,
    'PROJECT_INSTALL_CONCURRENT_CHANGE',
  );
  const temporary = temporaryTargetPath(journal, operation);
  await durableWrite(temporary, decodeWrite(operation), operation.after.mode & 0o777);
  await rename(temporary, target);
  await syncDirectory(path.dirname(target));
}

async function verifyCompletedOperations(journal) {
  for (const operation of journal.operations.slice(0, journal.nextOperation)) {
    const observed = await observedTarget(journal, operation);
    if (!statesEqual(observed, operation.after)) {
      concurrent('A completed Project installation operation changed unexpectedly.', {
        path: operation.path,
        expected: operation.after,
        observed,
      });
    }
  }
}

async function drive(journalPath, journal, faultInjector) {
  await verifyCompletedOperations(journal);
  if (journal.status === 'completed') return journal;

  while (journal.nextOperation < journal.operations.length) {
    const operation = journal.operations[journal.nextOperation];
    const observed = await observedTarget(journal, operation);
    if (statesEqual(observed, operation.after)) {
      await removeTemporary(journal, operation);
    } else if (statesEqual(observed, operation.before)) {
      await applyOperation(journal, operation);
      const applied = await observedTarget(journal, operation);
      if (!statesEqual(applied, operation.after)) {
        concurrent('A Project installation operation did not reach its frozen after state.', {
          path: operation.path,
          expected: operation.after,
          observed: applied,
        });
      }
      await invokeFault(faultInjector, 'operation-applied', journal, operation);
    } else {
      concurrent('A Project installation target matches neither frozen state.', {
        path: operation.path,
        before: operation.before,
        after: operation.after,
        observed,
      });
    }

    const next = {
      ...journal,
      nextOperation: journal.nextOperation + 1,
    };
    journal = await persistProgress(journalPath, journal, next);
  }

  await verifyCompletedOperations(journal);
  journal = await persistProgress(journalPath, journal, {
    ...journal,
    status: 'completed',
  });
  await invokeFault(faultInjector, 'completed', journal);
  return journal;
}

/** Identifies only the ordered final effects, independent of transient before states. */
export function projectInstallPlanHash(operations) {
  if (!Array.isArray(operations)) {
    invalid('A Project installation plan must be an ordered array.');
  }
  const paths = new Set();
  const plan = operations.map((operation, index) => {
    const operationPath = canonicalPath(operation?.path);
    if (paths.has(operationPath)) {
      invalid('A Project installation plan contains a duplicate target path.', {
        path: operationPath,
      });
    }
    paths.add(operationPath);
    if (operation?.action === 'delete') {
      if (Object.hasOwn(operation, 'after')) {
        regularIdentity(operation.after, false, 'Journaled deletion after identity');
      }
      return {
        index,
        action: 'delete',
        path: operationPath,
        after: { exists: false, hash: null, mode: null },
      };
    }
    if (operation?.action !== 'write') {
      invalid('A Project installation plan contains an invalid action.', {
        index,
        action: operation?.action,
      });
    }
    const after = Object.hasOwn(operation, 'contentBase64')
      ? (() => {
        const identity = regularIdentity(
          operation.after,
          true,
          'Journaled plan after identity',
        );
        decodeWrite(operation);
        return identity;
      })()
      : {
        exists: true,
        hash: sha256(sourceBytes(operation.content)),
        mode: canonicalMode(operation.mode),
      };
    return { index, action: 'write', path: operationPath, after };
  });
  return sha256(stableJson({ schemaVersion: 1, operations: plan }));
}

async function freezeOperations(projectRoot, requested) {
  if (!Array.isArray(requested) || requested.length === 0) {
    invalid('Project installation requires at least one write or deletion.');
  }
  const normalized = requested.map((operation, index) => {
    if (operation?.action === 'write') {
      const keys = ['action', 'path', 'content', 'mode'];
      if (Object.hasOwn(operation, 'before')) keys.push('before');
      exactKeys(operation, keys, 'Project write operation');
      const bytes = sourceBytes(operation.content);
      return {
        index,
        action: 'write',
        path: canonicalPath(operation.path),
        bytes,
        mode: canonicalMode(operation.mode),
        expectedBefore: Object.hasOwn(operation, 'before')
          ? regularIdentity(operation.before, Boolean(operation.before?.exists), 'Expected before identity')
          : null,
      };
    }
    if (operation?.action === 'delete') {
      const keys = ['action', 'path'];
      if (Object.hasOwn(operation, 'before')) keys.push('before');
      exactKeys(operation, keys, 'Project delete operation');
      return {
        index,
        action: 'delete',
        path: canonicalPath(operation.path),
        expectedBefore: Object.hasOwn(operation, 'before')
          ? regularIdentity(operation.before, Boolean(operation.before?.exists), 'Expected before identity')
          : null,
      };
    }
    invalid('A Project installation operation must be a write or deletion.', {
      action: operation?.action,
    });
  });
  const paths = new Set();
  for (const operation of normalized) {
    if (paths.has(operation.path)) {
      invalid('Project installation operation paths must be unique.', {
        path: operation.path,
      });
    }
    paths.add(operation.path);
  }

  const frozen = [];
  for (const operation of normalized) {
    await ensureNoSymlink(
      projectRoot,
      operation.path,
      'PROJECT_INSTALL_CONCURRENT_CHANGE',
    );
    const before = stateIdentity(await pathState(
      path.join(projectRoot, ...operation.path.split('/')),
      false,
    ));
    if (before.symlink || before.special) {
      concurrent('A Project installation target must be a regular file or absence.', {
        path: operation.path,
        observed: before,
      });
    }
    if (operation.expectedBefore && !statesEqual(before, operation.expectedBefore)) {
      concurrent('A Project installation target changed after proposal validation.', {
        path: operation.path,
        expected: operation.expectedBefore,
        observed: before,
      });
    }
    if (operation.action === 'delete' && !before.exists) {
      invalid('A Project deletion must name an existing regular file.', {
        path: operation.path,
      });
    }
    const after = operation.action === 'write'
      ? {
        exists: true,
        hash: sha256(operation.bytes),
        mode: operation.mode,
      }
      : { exists: false, hash: null, mode: null };
    if (statesEqual(before, after)) {
      invalid('A Project installation operation must change its target.', {
        path: operation.path,
      });
    }
    frozen.push({
      index: operation.index,
      action: operation.action,
      path: operation.path,
      before,
      after,
      contentBase64: operation.action === 'write'
        ? operation.bytes.toString('base64')
        : null,
    });
  }
  return frozen;
}

function assertIdentity(journal, {
  projectRoot,
  runId,
  inputIdentity,
  planHash,
}) {
  const observed = {
    projectRoot: path.resolve(projectRoot),
    runId,
    inputIdentity,
    planHash,
  };
  const expected = {
    projectRoot: journal.projectRoot,
    runId: journal.runId,
    inputIdentity: journal.inputIdentity,
    planHash: journal.planHash,
  };
  if (stableJson(observed) !== stableJson(expected)) {
    fail(
      'PROJECT_INSTALL_IDENTITY_MISMATCH',
      'Project installation journal belongs to different frozen inputs.',
      { expected, observed },
    );
  }
}

export async function installProjectOperations({
  projectRoot,
  journalPath,
  runId,
  inputIdentity,
  planHash,
  operations,
  faultInjector = null,
}) {
  const root = path.resolve(projectRoot);
  const journalFile = path.resolve(journalPath);
  if (typeof runId !== 'string' || !runId || runId !== runId.trim()) {
    invalid('Project installation requires one frozen run id.', { runId });
  }
  if (!HASH.test(inputIdentity)) {
    invalid('Project installation requires one frozen input identity.', { inputIdentity });
  }
  if (!HASH.test(planHash)) {
    invalid('Project installation requires one exact plan hash.', { planHash });
  }
  const frozen = await freezeOperations(root, operations);
  const observedPlanHash = projectInstallPlanHash(frozen);
  if (planHash !== observedPlanHash) {
    fail(
      'PROJECT_INSTALL_IDENTITY_MISMATCH',
      'Project installation operations do not match the accepted plan hash.',
      { expected: planHash, observed: observedPlanHash },
    );
  }
  const journal = validateJournal({
    schemaVersion: PROJECT_INSTALL_SCHEMA_VERSION,
    status: 'running',
    projectRoot: root,
    runId,
    inputIdentity,
    planHash,
    nextOperation: 0,
    operations: frozen,
  });
  await createJournal(journalFile, journal);
  await invokeFault(faultInjector, 'journal-created', journal);
  return drive(journalFile, journal, faultInjector);
}

export async function recoverProjectInstall({
  projectRoot,
  journalPath,
  runId,
  inputIdentity,
  planHash,
  faultInjector = null,
}) {
  if (!HASH.test(planHash)) {
    invalid('Project installation recovery requires one exact plan hash.', { planHash });
  }
  const journalFile = path.resolve(journalPath);
  const journal = await readJournal(journalFile);
  if (!journal) {
    fail(
      'PROJECT_INSTALL_REQUIRED',
      'There is no Project installation journal to recover.',
      { journalPath: journalFile },
    );
  }
  assertIdentity(journal, {
    projectRoot,
    runId,
    inputIdentity,
    planHash,
  });
  return drive(journalFile, journal, faultInjector);
}

export async function readProjectInstallJournal(journalPath) {
  return readJournal(path.resolve(journalPath));
}

export {
  PROJECT_INSTALL_FAULT_POINTS,
  PROJECT_INSTALL_SCHEMA_VERSION,
  PROJECT_INSTALL_TRANSITIONS,
};
