import { randomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
} from 'node:fs/promises';
import path from 'node:path';

import { isCodexThreadId } from './codex-identities.js';
import { GenesisError } from './errors.js';
import { acquirePrivateRunLock } from './private-run-lock.js';
import {
  compareText,
  deepFreeze,
  normalizeRelative,
  readRegularFileInside,
  removePrivateTree,
  sha256,
  stableJson,
  textDecoder,
} from './utils.js';

export const MAX_READY_PROPOSAL_BYTES = 4 * 1024 * 1024;
export const MAX_READY_CANDIDATE_FILE_BYTES = 64 * 1024 * 1024;
export const MAX_READY_CANDIDATE_TOTAL_BYTES = 512 * 1024 * 1024;
export const MAX_READY_CANDIDATE_ENTRIES = 20_000;
export const MAX_RETAINED_REALIZATION_INPUT_BYTES = 32 * 1024 * 1024;

const SCHEMA_VERSION = 1;
const HASH = /^sha256:[0-9a-f]{64}$/u;
const KINDS = new Set([
  'program',
  'realization',
  'update-from-blueprint',
  'update-from-program',
]);
const STORE_LOCK_NAME = 'lifecycle.lock';
const PROPOSAL_FILE = 'proposal.json';
const FROZEN_INPUT_FILE = 'frozen-input.json';
const INSTALL_JOURNAL = 'install/journal.json';
const COMMON_DIRECTORY_FILE = 'commondir';
const FAILED_WORKSPACES = new Set(['work', 'in-place']);
const MAX_FAILED_DIAGNOSTIC_MESSAGE_BYTES = 16 * 1024;

function invalid(message, details = undefined) {
  throw new GenesisError('READY_PROPOSAL_INVALID', message, details);
}

function required(message, details = undefined) {
  throw new GenesisError('READY_PROPOSAL_REQUIRED', message, details);
}

function conflict(message, details = undefined) {
  throw new GenesisError('READY_PROPOSAL_CONFLICT', message, details);
}

function installInProgress(message, details = undefined) {
  throw new GenesisError('READY_PROPOSAL_INSTALL_IN_PROGRESS', message, details);
}

function plainObject(value) {
  return value !== null
    && typeof value === 'object'
    && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function exactKeys(value, expected, label) {
  if (!plainObject(value)) invalid(`${label} must be an object.`);
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (stableJson(actual) !== stableJson(wanted)) {
    invalid(`${label} has unexpected or missing fields.`, { actual, expected: wanted });
  }
}

function normalizedKind(kind) {
  if (!KINDS.has(kind)) {
    invalid('A ready proposal requires an exact kind.', { kind });
  }
  return kind;
}

function normalizedIdentity(kind, inputIdentity) {
  const normalized = normalizedKind(kind);
  if (typeof inputIdentity !== 'string' || !HASH.test(inputIdentity)) {
    invalid('A ready proposal requires an exact kind and SHA-256 input identity.', {
      kind,
      inputIdentity,
    });
  }
  return Object.freeze({ kind: normalized, inputIdentity });
}

function normalizedFailedDiagnostic(value) {
  exactKeys(value, ['code', 'message'], 'Failed proposal diagnostic');
  if (
    typeof value.code !== 'string'
    || !/^[A-Z][A-Z0-9_]*$/u.test(value.code)
    || typeof value.message !== 'string'
    || value.message.trim() !== value.message
    || value.message.length === 0
    || Buffer.byteLength(value.message, 'utf8') > MAX_FAILED_DIAGNOSTIC_MESSAGE_BYTES
    || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value.message)
  ) invalid('A failed proposal requires one bounded canonical diagnostic.');
  return Object.freeze({ code: value.code, message: value.message });
}

async function directoryInfo(directory, label, { missing = false } = {}) {
  let info;
  try {
    info = await lstat(directory);
  } catch (error) {
    if (missing && (error?.code === 'ENOENT' || error?.code === 'ENOTDIR')) return null;
    throw error;
  }
  if (info.isSymbolicLink() || !info.isDirectory()) {
    invalid(`${label} must be a real non-symbolic directory.`, { path: directory });
  }
  const resolved = await realpath(directory);
  if (resolved !== directory) {
    invalid(`${label} may not traverse symbolic paths.`, { path: directory, resolved });
  }
  return info;
}

async function canonicalContextDirectory(value, label) {
  if (
    typeof value !== 'string'
    || !path.isAbsolute(value)
    || path.resolve(value) !== value
  ) {
    invalid(`${label} must be an absolute canonical directory.`, { path: value });
  }
  await directoryInfo(value, label);
  return value;
}

async function readyProposalCommonGitDirectory(context, gitDirectory) {
  let commonDirectory = gitDirectory;
  let source;
  try {
    source = await readFile(path.join(gitDirectory, COMMON_DIRECTORY_FILE), 'utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
  }
  if (source !== undefined) {
    if (Buffer.byteLength(source, 'utf8') > 4096) {
      invalid('Git common-directory metadata is too large.', { gitDirectory });
    }
    const relative = source.trim();
    if (!relative || relative.includes('\0')) {
      invalid('Git common-directory metadata is invalid.', { gitDirectory });
    }
    commonDirectory = path.resolve(gitDirectory, relative);
  }
  const observed = await canonicalContextDirectory(
    commonDirectory,
    'Ready-proposal Git common directory',
  );
  if (context.commonGitDirectory === undefined) return observed;
  const supplied = await canonicalContextDirectory(
    context.commonGitDirectory,
    'Ready-proposal supplied Git common directory',
  );
  if (supplied !== observed) {
    invalid('The ready-proposal Git common directory disagrees with Git metadata.', {
      expected: observed,
      observed: supplied,
    });
  }
  return observed;
}

/**
 * Returns the one private proposal-store root shared by Program and
 * realization for a canonical Git project context. Worktrees share their Git
 * common directory but retain distinct project identities.
 */
export async function readyProposalStoreRoot(context) {
  if (!plainObject(context)) {
    invalid('A ready-proposal store root requires a canonical Git context.');
  }
  const repositoryRoot = await canonicalContextDirectory(
    context.repositoryRoot,
    'Ready-proposal repository root',
  );
  const projectRoot = await canonicalContextDirectory(
    context.projectRoot,
    'Ready-proposal project root',
  );
  const gitDirectory = await canonicalContextDirectory(
    context.gitDirectory,
    'Ready-proposal Git directory',
  );
  const relative = path.relative(repositoryRoot, projectRoot);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    invalid('The ready-proposal project root is outside its repository root.', {
      repositoryRoot,
      projectRoot,
    });
  }
  const subtree = relative === '' ? '' : relative.split(path.sep).join('/');
  if (context.subtree !== subtree) {
    invalid('The ready-proposal Git context has a non-canonical subtree.', {
      expected: subtree,
      observed: context.subtree,
    });
  }
  const commonGitDirectory = await readyProposalCommonGitDirectory(context, gitDirectory);
  const projectIdentity = sha256(stableJson({
    repositoryRoot,
    projectRoot,
    subtree,
  })).slice('sha256:'.length);
  return path.join(commonGitDirectory, 'genesis', 'proposals', projectIdentity);
}

function rawStoreCoordinates(storeRootValue) {
  if (
    typeof storeRootValue !== 'string'
    || !path.isAbsolute(storeRootValue)
    || path.resolve(storeRootValue) !== storeRootValue
    || path.dirname(storeRootValue) === storeRootValue
  ) {
    invalid('The ready-proposal store requires one absolute canonical project-scoped root.', {
      storeRoot: storeRootValue,
    });
  }
  const currentRoot = path.join(storeRootValue, 'current');
  return Object.freeze({
    storeRoot: storeRootValue,
    currentRoot,
    candidateRoot: path.join(currentRoot, 'candidate'),
    frozenInputPath: path.join(currentRoot, FROZEN_INPUT_FILE),
    proposalPath: path.join(currentRoot, PROPOSAL_FILE),
    installRoot: path.join(currentRoot, 'install'),
    installJournalPath: path.join(currentRoot, ...INSTALL_JOURNAL.split('/')),
    lockPath: path.join(storeRootValue, STORE_LOCK_NAME),
    abandonedRoot: path.join(storeRootValue, 'abandoned'),
    garbageRoot: path.join(storeRootValue, 'garbage'),
  });
}

async function storeCoordinates(storeRootValue) {
  const coordinates = rawStoreCoordinates(storeRootValue);
  await mkdir(storeRootValue, { recursive: true, mode: 0o700 });
  await directoryInfo(storeRootValue, 'Ready-proposal store root');
  return coordinates;
}

async function syncDirectory(directory) {
  let handle;
  try {
    handle = await open(directory, fsConstants.O_RDONLY);
    await handle.sync();
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'EISDIR', 'EINVAL', 'ENOTSUP', 'EPERM'].includes(error?.code)) {
      throw error;
    }
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function atomicJsonWrite(file, value) {
  const source = stableJson(value);
  const temporary = `${file}.tmp-${process.pid}-${randomBytes(12).toString('hex')}`;
  let handle;
  try {
    handle = await open(
      temporary,
      fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY,
      0o600,
    );
    await handle.writeFile(source, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await rename(temporary, file);
    await syncDirectory(path.dirname(file));
  } finally {
    await handle?.close().catch(() => {});
    await rm(temporary, { force: true }).catch(() => {});
  }
}

function canonicalCandidatePath(value) {
  if (typeof value !== 'string' || !value || Buffer.byteLength(value, 'utf8') > 4096) {
    invalid('A ready candidate manifest path is invalid.', { path: value });
  }
  let canonical;
  try {
    canonical = normalizeRelative(value);
  } catch (error) {
    if (error?.code === 'PROJECT_PATH_OUTSIDE_ROOT') {
      invalid('A ready candidate manifest path escapes the candidate root.', { path: value });
    }
    throw error;
  }
  if (
    canonical !== value
    || !canonical
    || canonical.split('/').length > 64
    || canonical === '.git'
    || canonical.startsWith('.git/')
  ) {
    invalid('A ready candidate manifest path is not canonical.', { path: value });
  }
  return canonical;
}

function normalizedManifest(value) {
  if (!Array.isArray(value) || value.length > MAX_READY_CANDIDATE_ENTRIES) {
    invalid('A ready candidate manifest must be a bounded array.', {
      entries: Array.isArray(value) ? value.length : null,
      maxEntries: MAX_READY_CANDIDATE_ENTRIES,
    });
  }
  const manifest = value.map((entry) => {
    exactKeys(entry, ['path', 'contentHash', 'mode'], 'Ready candidate manifest entry');
    const candidatePath = canonicalCandidatePath(entry.path);
    if (typeof entry.contentHash !== 'string' || !HASH.test(entry.contentHash)) {
      invalid('A ready candidate manifest entry requires a SHA-256 content hash.', {
        path: candidatePath,
        contentHash: entry.contentHash,
      });
    }
    if (
      !Number.isSafeInteger(entry.mode)
      || (entry.mode & 0o170000) !== 0o100000
      || (entry.mode & 0o7000) !== 0
    ) {
      invalid('A ready candidate manifest entry has an unsafe file mode.', {
        path: candidatePath,
        mode: entry.mode,
      });
    }
    return Object.freeze({
      path: candidatePath,
      contentHash: entry.contentHash,
      mode: entry.mode,
    });
  });
  for (let index = 1; index < manifest.length; index += 1) {
    if (compareText(manifest[index - 1].path, manifest[index].path) >= 0) {
      invalid('Ready candidate manifest paths must be unique and lexically ordered.', {
        path: manifest[index].path,
      });
    }
  }
  return Object.freeze(manifest);
}

function normalizedProposal(value) {
  if (!plainObject(value) || value.schemaVersion !== SCHEMA_VERSION) {
    invalid('The ready-proposal state has an unsupported schema.');
  }
  const identity = normalizedIdentity(value.kind, value.inputIdentity);
  if (value.status === 'generating') {
    exactKeys(value, ['schemaVersion', 'status', 'kind', 'inputIdentity'], 'Generating proposal');
    return deepFreeze({ schemaVersion: SCHEMA_VERSION, status: 'generating', ...identity });
  }
  if (value.status === 'failed') {
    exactKeys(
      value,
      [
        'schemaVersion',
        'status',
        'kind',
        'inputIdentity',
        'workspace',
        'sessionId',
        'diagnostic',
        'programPaths',
      ],
      'Failed proposal',
    );
    if (identity.kind !== 'realization' || !FAILED_WORKSPACES.has(value.workspace)) {
      invalid('Only realization may retain one failed worktree.', {
        kind: identity.kind,
        workspace: value.workspace,
      });
    }
    if (value.sessionId !== null && !isCodexThreadId(value.sessionId)) {
      invalid('A failed realization has an invalid Codex session identity.');
    }
    if (
      !Array.isArray(value.programPaths)
      || value.programPaths.length > 1
      || value.programPaths.some((entry) => typeof entry !== 'string' || !entry)
    ) invalid('A failed realization has an invalid Program selection.');
    return deepFreeze({
      schemaVersion: SCHEMA_VERSION,
      status: 'failed',
      ...identity,
      workspace: value.workspace,
      sessionId: value.sessionId,
      diagnostic: normalizedFailedDiagnostic(value.diagnostic),
      programPaths: [...value.programPaths],
    });
  }
  if (value.status !== 'ready') invalid('The ready-proposal status is invalid.', {
    status: value.status,
  });
  exactKeys(value, [
    'schemaVersion',
    'status',
    'kind',
    'inputIdentity',
    'candidateManifest',
    'candidateManifestHash',
    'installationPlanHash',
    'proposalHash',
  ], 'Ready proposal');
  if (value.installationPlanHash !== null && !HASH.test(value.installationPlanHash)) {
    invalid('The ready proposal installation-plan identity is invalid.', {
      installationPlanHash: value.installationPlanHash,
    });
  }
  const candidateManifest = normalizedManifest(value.candidateManifest);
  const candidateManifestHash = sha256(stableJson(candidateManifest));
  if (value.candidateManifestHash !== candidateManifestHash) {
    invalid('The ready candidate manifest hash is invalid.', {
      expected: candidateManifestHash,
      observed: value.candidateManifestHash,
    });
  }
  const core = {
    schemaVersion: SCHEMA_VERSION,
    status: 'ready',
    ...identity,
    candidateManifest,
    candidateManifestHash,
    installationPlanHash: value.installationPlanHash,
  };
  const proposalHash = sha256(stableJson(core));
  if (value.proposalHash !== proposalHash) {
    invalid('The ready proposal hash is invalid.', {
      expected: proposalHash,
      observed: value.proposalHash,
    });
  }
  return deepFreeze({ ...core, proposalHash });
}

async function readProposal(coordinates, { missing = false } = {}) {
  let info;
  try {
    info = await lstat(coordinates.proposalPath);
  } catch (error) {
    if (missing && (error?.code === 'ENOENT' || error?.code === 'ENOTDIR')) return null;
    throw error;
  }
  if (info.isSymbolicLink() || !info.isFile() || info.size > MAX_READY_PROPOSAL_BYTES) {
    invalid('Ready proposal state must be a bounded regular non-symbolic file.', {
      path: coordinates.proposalPath,
      size: info.size,
    });
  }
  const bytes = await readRegularFileInside(
    coordinates.currentRoot,
    PROPOSAL_FILE,
    'READY_PROPOSAL_INVALID',
    MAX_READY_PROPOSAL_BYTES,
  );
  let source;
  let parsed;
  try {
    source = textDecoder.decode(bytes);
    parsed = JSON.parse(source);
  } catch {
    invalid('Ready proposal state must be canonical UTF-8 JSON.', {
      path: coordinates.proposalPath,
    });
  }
  const proposal = normalizedProposal(parsed);
  if (source !== stableJson(proposal)) {
    invalid('Ready proposal state bytes are not canonical.', {
      path: coordinates.proposalPath,
    });
  }
  return proposal;
}

async function scanCandidateDirectory(root, relative, state) {
  if (relative.split('/').filter(Boolean).length > 64) {
    invalid('The ready candidate tree exceeds its directory-depth limit.');
  }
  const directory = relative
    ? path.join(root, ...relative.split('/'))
    : root;
  const entries = (await readdir(directory, { withFileTypes: true }))
    .sort((left, right) => compareText(left.name, right.name));
  for (const entry of entries) {
    state.entries += 1;
    if (state.entries > MAX_READY_CANDIDATE_ENTRIES) {
      invalid('The ready candidate tree exceeds its entry limit.', {
        maxEntries: MAX_READY_CANDIDATE_ENTRIES,
      });
    }
    const candidatePath = relative ? `${relative}/${entry.name}` : entry.name;
    canonicalCandidatePath(candidatePath);
    if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) {
      invalid('The ready candidate tree contains a symbolic or special entry.', {
        path: candidatePath,
      });
    }
    if (entry.isDirectory()) {
      await scanCandidateDirectory(root, candidatePath, state);
      continue;
    }
    const bytes = await readRegularFileInside(
      root,
      candidatePath,
      'READY_PROPOSAL_INVALID',
      MAX_READY_CANDIDATE_FILE_BYTES,
    );
    const info = await lstat(path.join(root, ...candidatePath.split('/')));
    const mode = info.mode & 0o177777;
    if ((mode & 0o170000) !== 0o100000 || (mode & 0o7000) !== 0) {
      invalid('A ready candidate file has an unsafe mode.', {
        path: candidatePath,
        mode,
      });
    }
    state.bytes += bytes.length;
    if (state.bytes > MAX_READY_CANDIDATE_TOTAL_BYTES) {
      invalid('The ready candidate tree exceeds its total byte limit.', {
        maxBytes: MAX_READY_CANDIDATE_TOTAL_BYTES,
      });
    }
    state.files.push(Object.freeze({
      path: candidatePath,
      contentHash: sha256(bytes),
      mode,
    }));
  }
}

async function assertCandidateManifest(coordinates, manifest) {
  await directoryInfo(coordinates.candidateRoot, 'Ready candidate root');
  const state = { entries: 0, bytes: 0, files: [] };
  await scanCandidateDirectory(coordinates.candidateRoot, '', state);
  state.files.sort((left, right) => compareText(left.path, right.path));
  if (stableJson(state.files) !== stableJson(manifest)) {
    invalid('Ready candidate bytes do not match the exact candidate manifest.', {
      expected: manifest,
      observed: state.files,
    });
  }
}

function proposalRecord(coordinates, proposal) {
  return deepFreeze({
    ...proposal,
    storeRoot: coordinates.storeRoot,
    currentRoot: coordinates.currentRoot,
    candidateRoot: coordinates.candidateRoot,
    proposalPath: coordinates.proposalPath,
    installJournalPath: coordinates.installJournalPath,
    ...(proposal.status === 'failed'
      ? {
        workspaceRoot: proposal.workspace === 'work'
          ? path.join(coordinates.currentRoot, 'work')
          : null,
        frozenInputPath: coordinates.frozenInputPath,
      }
      : {}),
  });
}

async function abandonedRoots(coordinates) {
  let entries;
  try {
    entries = await readdir(coordinates.abandonedRoot, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return [];
    throw error;
  }
  return entries
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .map((entry) => path.join(coordinates.abandonedRoot, entry.name));
}

async function pruneAbandoned(coordinates, { failedOnly = false } = {}) {
  for (const root of await abandonedRoots(coordinates)) {
    if (failedOnly) {
      let proposal = null;
      try {
        const source = await readRegularFileInside(
          root,
          PROPOSAL_FILE,
          'READY_PROPOSAL_INVALID',
          MAX_READY_PROPOSAL_BYTES,
        );
        proposal = normalizedProposal(JSON.parse(textDecoder.decode(source)));
      } catch {
        // An unknown abandoned tree is forensic state, not disposable failure state.
      }
      if (proposal?.status !== 'failed') continue;
    }
    await removePrivateTree(root);
  }
  await syncDirectory(coordinates.abandonedRoot).catch(() => {});
}

async function removeAbandonedFailed(coordinates) {
  await pruneAbandoned(coordinates, { failedOnly: true });
}

async function installJournalExists(coordinates) {
  try {
    await lstat(coordinates.installJournalPath);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return false;
    throw error;
  }
}

async function assertDetachable(coordinates) {
  if (await installJournalExists(coordinates)) {
    installInProgress('A ready-proposal install journal exists; the current attempt is not discardable.', {
      journalPath: coordinates.installJournalPath,
    });
  }
}

async function ensurePrivateDirectory(directory, label) {
  try {
    await mkdir(directory, { mode: 0o700 });
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
  }
  await directoryInfo(directory, label);
}

async function moveCurrentTo(coordinates, destinationRoot, failureMessage) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const destination = path.join(
      destinationRoot,
      `${Date.now().toString(36)}-${randomBytes(12).toString('hex')}`,
    );
    try {
      await rename(coordinates.currentRoot, destination);
      await Promise.all([
        syncDirectory(coordinates.storeRoot),
        syncDirectory(destinationRoot),
      ]);
      return destination;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }
  }
  conflict(failureMessage);
}

async function detachCurrent(coordinates) {
  await assertDetachable(coordinates);
  await ensurePrivateDirectory(
    coordinates.abandonedRoot,
    'Ready-proposal abandoned root',
  );
  return moveCurrentTo(
    coordinates,
    coordinates.abandonedRoot,
    'The current proposal could not be detached to a unique abandoned directory.',
  );
}

async function finalizeCurrent(coordinates) {
  await ensurePrivateDirectory(
    coordinates.garbageRoot,
    'Ready-proposal garbage root',
  );
  // Rename the whole tree, including a completed install journal, as the
  // single durable finalization point. Cleanup after this point is only
  // garbage collection and cannot make the proposal current again.
  const destination = await moveCurrentTo(
    coordinates,
    coordinates.garbageRoot,
    'The current proposal could not be finalized to a unique garbage directory.',
  );
  await removePrivateTree(destination).catch(() => {});
  await syncDirectory(coordinates.garbageRoot).catch(() => {});
}

async function discardCompletedGeneratingCurrent(coordinates, expected) {
  await assertDetachable(coordinates);
  const observed = await readProposal(coordinates);
  if (observed.status !== 'generating') return false;
  if (stableJson(observed) !== stableJson(expected)) {
    conflict('The generating proposal changed before completed-attempt cleanup.');
  }
  await finalizeCurrent(coordinates);
  return true;
}

async function createGeneratingProposal(coordinates, identity) {
  await mkdir(coordinates.currentRoot, { mode: 0o700 });
  await mkdir(coordinates.candidateRoot, { mode: 0o700 });
  const proposal = normalizedProposal({
    schemaVersion: SCHEMA_VERSION,
    status: 'generating',
    ...identity,
  });
  await atomicJsonWrite(coordinates.proposalPath, proposal);
  await syncDirectory(coordinates.storeRoot);
  return proposal;
}

async function currentDirectory(coordinates) {
  return directoryInfo(coordinates.currentRoot, 'Current ready-proposal root', { missing: true });
}

async function currentReadyProposal(coordinates) {
  if (!await currentDirectory(coordinates)) required('There is no current ready proposal.');
  const proposal = await readProposal(coordinates);
  if (proposal.status !== 'ready') required('The current proposal is not ready.', {
    status: proposal.status,
  });
  await assertCandidateManifest(coordinates, proposal.candidateManifest);
  return proposalRecord(coordinates, proposal);
}

async function readyProposal(coordinates, identity) {
  const proposal = await currentReadyProposal(coordinates);
  if (proposal.kind !== identity.kind || proposal.inputIdentity !== identity.inputIdentity) {
    required('The ready proposal belongs to different frozen inputs.', {
      expected: identity,
      observed: { kind: proposal.kind, inputIdentity: proposal.inputIdentity },
    });
  }
  return proposal;
}

async function readyProposalByKind(coordinates, kind) {
  const proposal = await currentReadyProposal(coordinates);
  if (proposal.kind !== kind) {
    required('The ready proposal has a different kind.', {
      expected: kind,
      observed: proposal.kind,
    });
  }
  return proposal;
}

async function withStoreLock(storeRoot, operation) {
  const coordinates = await storeCoordinates(storeRoot);
  const lock = await acquirePrivateRunLock({
    lockPath: coordinates.lockPath,
    runId: 'ready-proposal-store',
    concurrentCode: 'READY_PROPOSAL_CONCURRENT_CHANGE',
    concurrentMessage: 'Another Program or realization proposal transaction is active for this project.',
  });
  try {
    await lock.assertOwned();
    const result = await operation(coordinates, lock);
    await lock.assertOwned();
    return result;
  } finally {
    await lock.release();
  }
}

function proposalMatches(proposal, identity) {
  return proposal?.kind === identity.kind
    && proposal.inputIdentity === identity.inputIdentity;
}

// Selects exactly one of three transitions: reuse a matching ready proposal,
// resume a matching failed realization, or archive the current tree and start
// a fresh generating proposal.
async function beginProposalAttempt(coordinates, identity, workspace) {
  let resumedProposal = null;
  let replacedFailed = false;
  if (await currentDirectory(coordinates)) {
    let current = null;
    try {
      current = await readProposal(coordinates, { missing: true });
      if (current?.status === 'ready' && proposalMatches(current, identity)) {
        await assertCandidateManifest(coordinates, current.candidateManifest);
        return { status: 'ready', proposal: current };
      }
      if (current && current.kind !== identity.kind) {
        conflict('A proposal of another kind is current and must be handled explicitly.', {
          expectedKind: identity.kind,
          observedKind: current.kind,
        });
      }
      if (
        current?.status === 'failed'
        && proposalMatches(current, identity)
        && current.workspace === workspace
      ) resumedProposal = current;
    } catch (error) {
      if (error?.code !== 'READY_PROPOSAL_INVALID') throw error;
    }

    if (resumedProposal === null) {
      if (current?.status === 'failed') {
        await pruneAbandoned(coordinates);
        replacedFailed = true;
      }
      await detachCurrent(coordinates);
    }
  }

  const proposal = resumedProposal === null
    ? await createGeneratingProposal(coordinates, identity)
    : normalizedProposal({
      schemaVersion: SCHEMA_VERSION,
      status: 'generating',
      ...identity,
    });
  if (resumedProposal !== null) {
    await atomicJsonWrite(coordinates.proposalPath, proposal);
  }
  return {
    status: 'started',
    proposal,
    replacedFailed,
    resumedProposal,
  };
}

async function assertCurrentGenerating(coordinates, lock, expected, message) {
  await lock.assertOwned();
  const current = await readProposal(coordinates);
  if (
    current.status !== 'generating'
    || stableJson(current) !== stableJson(expected)
  ) conflict(message);
}

async function settleProposalAttempt({
  completedInPlace,
  coordinates,
  operationError,
  proposal,
}) {
  // This is the only exit transition for an operation callback. Ready and
  // failed records remain current; incomplete generating work is finalized;
  // successful in-place work has no installable proposal and is finalized.
  const retainedRecord = proposalRecord(coordinates, proposal);
  const inPlaceCompletedSuccessfully = completedInPlace && operationError === null;
  if (inPlaceCompletedSuccessfully) {
    await finalizeCurrent(coordinates);
  } else if (proposal.status === 'ready') {
    await assertCandidateManifest(coordinates, proposal.candidateManifest);
  } else if (proposal.status === 'generating') {
    await discardCompletedGeneratingCurrent(coordinates, proposal);
  }
  if (
    inPlaceCompletedSuccessfully
    || proposal.status === 'ready'
    || proposal.status === 'failed'
  ) {
    await removeAbandonedFailed(coordinates);
  }
  return retainedRecord;
}

/**
 * Starts one proposal attempt while holding the single
 * project-scoped Program/realization lock. A matching ready proposal bypasses
 * the callback. Every other safe current attempt is detached before a fresh
 * generating state is created. When the callback completes or throws without
 * making the proposal ready, its generating tree is retired before the lock is
 * released. A failed realization remains current and resumes in the same
 * workspace when its frozen input identity still matches. Ready, failed, and
 * install-journal trees are never mistaken for one another.
 */
export async function withReadyProposalAttempt(options, operation) {
  if (typeof operation !== 'function') invalid('A ready-proposal attempt requires an operation.');
  const identity = normalizedIdentity(options?.kind, options?.inputIdentity);
  const workspace = options?.workspace ?? (identity.kind === 'realization' ? 'work' : null);
  if (
    (identity.kind === 'realization' && !FAILED_WORKSPACES.has(workspace))
    || (identity.kind !== 'realization' && workspace !== null)
  ) invalid('Only realization accepts an exact retained-workspace mode.', { kind: identity.kind, workspace });
  return withStoreLock(options?.storeRoot, async (coordinates, lock) => {
    const start = await beginProposalAttempt(coordinates, identity, workspace);
    if (start.status === 'ready') {
      return Object.freeze({
        started: false,
        proposal: proposalRecord(coordinates, start.proposal),
        value: undefined,
      });
    }
    const { replacedFailed, resumedProposal } = start;
    let { proposal } = start;
    let completedInPlace = false;
    const markReady = async (
      candidateManifestValue,
      { installationPlanHash = null } = {},
    ) => {
      if (proposal.status === 'ready') conflict('This proposal attempt is already ready.');
      await assertCurrentGenerating(
        coordinates,
        lock,
        proposal,
        'The generating proposal changed before it became ready.',
      );
      const candidateManifest = normalizedManifest(candidateManifestValue);
      if (installationPlanHash !== null && !HASH.test(installationPlanHash)) {
        invalid('A ready proposal installation-plan identity must be a SHA-256 hash.');
      }
      await assertCandidateManifest(coordinates, candidateManifest);
      const candidateManifestHash = sha256(stableJson(candidateManifest));
      const core = {
        schemaVersion: SCHEMA_VERSION,
        status: 'ready',
        ...identity,
        candidateManifest,
        candidateManifestHash,
        installationPlanHash,
      };
      proposal = normalizedProposal({
        ...core,
        proposalHash: sha256(stableJson(core)),
      });
      await lock.assertOwned();
      await atomicJsonWrite(coordinates.proposalPath, proposal);
      return proposalRecord(coordinates, proposal);
    };
    const markFailed = async ({
      sessionId = null,
      diagnostic,
      programPaths = [],
      workspace: failedWorkspace = 'work',
    } = {}) => {
      if (proposal.status === 'ready') conflict('A ready proposal cannot become failed.');
      await assertCurrentGenerating(
        coordinates,
        lock,
        proposal,
        'The proposal changed before its failed state was retained.',
      );
      if (failedWorkspace !== workspace) {
        conflict('The failed realization workspace differs from the requested lifecycle mode.', {
          expected: workspace,
          observed: failedWorkspace,
        });
      }
      proposal = normalizedProposal({
        schemaVersion: SCHEMA_VERSION,
        status: 'failed',
        ...identity,
        workspace: failedWorkspace,
        sessionId,
        diagnostic,
        programPaths,
      });
      await atomicJsonWrite(coordinates.proposalPath, proposal);
      return proposalRecord(coordinates, proposal);
    };
    const completeInPlace = async () => {
      if (identity.kind !== 'realization' || workspace !== 'in-place') {
        conflict('Only an explicit in-place realization may complete without a ready proposal.');
      }
      if (proposal.status === 'ready' || completedInPlace) {
        conflict('This in-place realization attempt is already complete.');
      }
      await assertCurrentGenerating(
        coordinates,
        lock,
        proposal,
        'The in-place proposal changed before completion.',
      );
      completedInPlace = true;
    };
    const saveFrozenInput = async (value) => {
      if (identity.kind !== 'realization') {
        conflict('Only realization retains a frozen input snapshot.');
      }
      await lock.assertOwned();
      const source = stableJson(value);
      if (Buffer.byteLength(source, 'utf8') > MAX_RETAINED_REALIZATION_INPUT_BYTES) {
        invalid('The frozen realization input is too large to retain.', {
          maximumBytes: MAX_RETAINED_REALIZATION_INPUT_BYTES,
        });
      }
      let observed = null;
      try {
        observed = textDecoder.decode(await readRegularFileInside(
          coordinates.currentRoot,
          FROZEN_INPUT_FILE,
          'READY_PROPOSAL_INVALID',
          MAX_RETAINED_REALIZATION_INPUT_BYTES,
        ));
      } catch (error) {
        if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
      }
      if (observed === null) await atomicJsonWrite(coordinates.frozenInputPath, value);
      else if (observed !== source) {
        conflict('The retained realization input differs from this attempt.');
      }
      return coordinates.frozenInputPath;
    };
    const attempt = Object.freeze({
      kind: identity.kind,
      inputIdentity: identity.inputIdentity,
      candidateRoot: coordinates.candidateRoot,
      installJournalPath: coordinates.installJournalPath,
      workspaceRoot: path.join(coordinates.currentRoot, 'work'),
      frozenInputPath: coordinates.frozenInputPath,
      workspace,
      resumed: resumedProposal !== null,
      replacedFailed,
      sessionId: resumedProposal?.sessionId || null,
      diagnostic: resumedProposal?.diagnostic || null,
      programPaths: resumedProposal?.programPaths || [],
      markReady,
      markFailed,
      completeInPlace,
      saveFrozenInput,
    });
    let operationError = null;
    let value;
    try {
      value = await operation(attempt);
    } catch (error) {
      operationError = error;
    }
    await lock.assertOwned();
    proposal = await readProposal(coordinates);
    const retainedRecord = await settleProposalAttempt({
      completedInPlace,
      coordinates,
      operationError,
      proposal,
    });
    if (operationError) throw operationError;
    return Object.freeze({
      started: true,
      proposal: retainedRecord,
      value,
    });
  });
}

/**
 * Loads and revalidates a ready proposal. If an operation is supplied, it runs
 * while the shared project lock remains held (for example while an installer
 * creates and drives its journal).
 */
export async function loadReadyProposal(options, operation = null) {
  if (operation !== null && typeof operation !== 'function') {
    invalid('A ready-proposal load operation must be a function.');
  }
  const identity = normalizedIdentity(options?.kind, options?.inputIdentity);
  return withStoreLock(options?.storeRoot, async (coordinates, lock) => {
    const proposal = await readyProposal(coordinates, identity);
    if (operation === null) return proposal;
    const value = await operation(proposal);
    await lock.assertOwned();
    return value;
  });
}

/**
 * Loads the current ready proposal for `--write` by kind while holding the
 * shared project lock. This deliberately does not require the caller to
 * reconstruct the original input identity, so a journaled partial install can
 * continue from the proposal's frozen identity and candidate.
 *
 * The callback calls `finalize()` only after its installer has returned a
 * verifiably completed result. Finalization atomically retires the complete
 * current tree, including its journal, before best-effort garbage collection.
 */
export async function loadReadyProposalForInstall(options, operation) {
  if (typeof operation !== 'function') {
    invalid('A ready-proposal install load requires an operation.');
  }
  const kind = normalizedKind(options?.kind);
  return withStoreLock(options?.storeRoot, async (coordinates, lock) => {
    const proposal = await readyProposalByKind(coordinates, kind);
    let finalized = false;
    const finalize = async () => {
      if (finalized) conflict('This ready proposal is already finalized.');
      await lock.assertOwned();
      const observed = await readyProposalByKind(coordinates, kind);
      if (observed.proposalHash !== proposal.proposalHash) {
        conflict('The ready proposal changed before installation finalization.', {
          expected: proposal.proposalHash,
          observed: observed.proposalHash,
        });
      }
      await finalizeCurrent(coordinates);
      finalized = true;
      await lock.assertOwned();
    };
    const installation = deepFreeze({ ...proposal, finalize });
    const value = await operation(installation);
    await lock.assertOwned();
    return value;
  });
}

/**
 * Returns the one current proposal identity without selecting a lifecycle
 * kind. Controllers use this only to continue an already-reviewed update
 * direction across --write, --abort, or journal recovery.
 */
export async function inspectCurrentReadyProposal({ storeRoot } = {}) {
  return withStoreLock(storeRoot, async (coordinates) => {
    if (!await currentDirectory(coordinates)) return null;
    const proposal = await readProposal(coordinates);
    if (proposal.status === 'ready') {
      await assertCandidateManifest(coordinates, proposal.candidateManifest);
    }
    return proposalRecord(coordinates, proposal);
  });
}

function publicProposalIdentity(kind) {
  if (kind === 'program') return { kind: 'program', direction: null };
  if (kind === 'realization') return { kind: 'machine', direction: null };
  if (kind === 'update-from-blueprint') {
    return { kind: 'update', direction: 'blueprint' };
  }
  if (kind === 'update-from-program') {
    return { kind: 'update', direction: 'program' };
  }
  invalid('A ready proposal has no public lifecycle identity.', { kind });
}

function statFingerprint(info) {
  return Object.freeze({
    dev: String(info.dev),
    ino: String(info.ino),
    mode: String(info.mode),
    nlink: String(info.nlink),
    size: String(info.size),
    mtimeNs: String(info.mtimeNs),
    ctimeNs: String(info.ctimeNs),
  });
}

async function readOnlyFingerprint(target, label, type, { missing = false } = {}) {
  let info;
  try {
    info = await lstat(target, { bigint: true });
  } catch (error) {
    if (missing && (error?.code === 'ENOENT' || error?.code === 'ENOTDIR')) return null;
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      invalid(`${label} is missing.`, { path: target });
    }
    throw error;
  }
  const validType = type === 'directory' ? info.isDirectory() : info.isFile();
  if (info.isSymbolicLink() || !validType) {
    invalid(`${label} must be a real non-symbolic ${type}.`, { path: target });
  }
  let resolved;
  try {
    resolved = await realpath(target);
  } catch (error) {
    invalid(`${label} changed while it was inspected.`, {
      path: target,
      cause: error?.code || error?.message || String(error),
    });
  }
  if (resolved !== target) {
    invalid(`${label} may not traverse symbolic paths.`, { path: target, resolved });
  }
  return statFingerprint(info);
}

async function readOnlyJournalState(coordinates) {
  const install = await readOnlyFingerprint(
    coordinates.installRoot,
    'Ready-proposal install root',
    'directory',
    { missing: true },
  );
  if (install === null) {
    return Object.freeze({ install: null, journal: null, present: false });
  }
  const journal = await readOnlyFingerprint(
    coordinates.installJournalPath,
    'Ready-proposal install journal',
    'file',
    { missing: true },
  );
  return Object.freeze({ install, journal, present: journal !== null });
}

function assertReadOnlySnapshot(before, after) {
  if (stableJson(before) !== stableJson(after)) {
    conflict('Ready-proposal state changed during read-only inspection.');
  }
}

function absentProposalState() {
  return Object.freeze({
    status: 'absent',
    kind: null,
    direction: null,
    installInProgress: false,
    inputIdentity: null,
    proposalHash: null,
  });
}

/**
 * Takes a strictly read-only snapshot for status/navigation. It never creates
 * the proposal store or its lock. Invalid or changing state fails closed;
 * callers can therefore distinguish absence, generation, and a reviewed
 * candidate without granting install authority.
 */
export async function inspectReadyProposalState({ storeRoot } = {}) {
  const coordinates = rawStoreCoordinates(storeRoot);
  const storeBefore = await readOnlyFingerprint(
    coordinates.storeRoot,
    'Ready-proposal store root',
    'directory',
    { missing: true },
  );
  if (storeBefore === null) {
    const storeAfter = await readOnlyFingerprint(
      coordinates.storeRoot,
      'Ready-proposal store root',
      'directory',
      { missing: true },
    );
    assertReadOnlySnapshot(storeBefore, storeAfter);
    return absentProposalState();
  }

  const currentBefore = await readOnlyFingerprint(
    coordinates.currentRoot,
    'Current ready-proposal root',
    'directory',
    { missing: true },
  );
  if (currentBefore === null) {
    const after = {
      store: await readOnlyFingerprint(
        coordinates.storeRoot,
        'Ready-proposal store root',
        'directory',
      ),
      current: await readOnlyFingerprint(
        coordinates.currentRoot,
        'Current ready-proposal root',
        'directory',
        { missing: true },
      ),
    };
    assertReadOnlySnapshot({ store: storeBefore, current: null }, after);
    return absentProposalState();
  }

  const before = {
    store: storeBefore,
    current: currentBefore,
    candidate: await readOnlyFingerprint(
      coordinates.candidateRoot,
      'Ready candidate root',
      'directory',
    ),
    proposalFile: await readOnlyFingerprint(
      coordinates.proposalPath,
      'Ready proposal state',
      'file',
    ),
    journal: await readOnlyJournalState(coordinates),
  };
  const proposal = await readProposal(coordinates);
  if (proposal.status === 'ready') {
    await assertCandidateManifest(coordinates, proposal.candidateManifest);
  }
  const observedAgain = await readProposal(coordinates);
  if (stableJson(proposal) !== stableJson(observedAgain)) {
    conflict('Ready-proposal state changed during read-only inspection.');
  }
  if (proposal.status === 'ready') {
    await assertCandidateManifest(coordinates, proposal.candidateManifest);
  }
  const after = {
    store: await readOnlyFingerprint(
      coordinates.storeRoot,
      'Ready-proposal store root',
      'directory',
    ),
    current: await readOnlyFingerprint(
      coordinates.currentRoot,
      'Current ready-proposal root',
      'directory',
    ),
    candidate: await readOnlyFingerprint(
      coordinates.candidateRoot,
      'Ready candidate root',
      'directory',
    ),
    proposalFile: await readOnlyFingerprint(
      coordinates.proposalPath,
      'Ready proposal state',
      'file',
    ),
    journal: await readOnlyJournalState(coordinates),
  };
  assertReadOnlySnapshot(before, after);
  const identity = publicProposalIdentity(proposal.kind);
  return Object.freeze({
    status: proposal.status,
    ...identity,
    installInProgress: after.journal.present,
    inputIdentity: proposal.inputIdentity,
    proposalHash: proposal.status === 'ready' ? proposal.proposalHash : null,
    ...(proposal.status === 'failed'
      ? {
        sessionId: proposal.sessionId,
        workspace: proposal.workspace,
        workspaceRoot: proposal.workspace === 'work'
          ? path.join(coordinates.currentRoot, proposal.workspace)
          : null,
        frozenInputPath: coordinates.frozenInputPath,
        diagnostic: proposal.diagnostic,
        programPaths: proposal.programPaths,
      }
      : {}),
  });
}

/** Compatibility projection for controllers that only act on ready state. */
export async function inspectReadyProposalKind({ storeRoot } = {}) {
  const state = await inspectReadyProposalState({ storeRoot });
  if (state.status === 'absent') return null;
  if (state.status !== 'ready') {
    required('The current proposal is not ready.', {
      kind: state.kind,
      direction: state.direction,
    });
  }
  return Object.freeze({ kind: state.kind, direction: state.direction });
}

/** Discards one explicit current proposal lifecycle state. */
export async function abortReadyProposal(options) {
  const kind = normalizedKind(options?.kind);
  return withStoreLock(options?.storeRoot, async (coordinates) => {
    if (!await currentDirectory(coordinates)) {
      return Object.freeze({ discarded: false, proposal: null });
    }
    const proposal = await readProposal(coordinates);
    if (proposal.kind !== kind) {
      conflict('The current proposal has a different kind and was not discarded.', {
        expectedKind: kind,
        observedKind: proposal.kind,
      });
    }
    if (!['generating', 'failed', 'ready'].includes(proposal.status)) {
      invalid('Only generating, failed, or ready proposals may be aborted.', {
        status: proposal.status,
      });
    }
    // A failed or interrupted in-place realization may have a roll-forward
    // metadata journal beside its retained lifecycle state. Explicit abort
    // discards that private state but cannot and does not revert source edits
    // already made directly in the user's worktree. Ready installs retain the
    // stricter journal guard.
    if (!(
      proposal.kind === 'realization'
      && proposal.status === 'failed'
      && proposal.workspace === 'in-place'
    )) {
      await assertDetachable(coordinates);
    }
    await removePrivateTree(coordinates.currentRoot);
    await syncDirectory(coordinates.storeRoot);
    return Object.freeze({
      discarded: true,
      proposal: proposalRecord(coordinates, proposal),
    });
  });
}
