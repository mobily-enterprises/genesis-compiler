import {
  chmod,
  copyFile,
  cp,
  lstat,
  mkdtemp,
  mkdir,
  readdir,
  readlink,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { readDeslopAssets } from './assets.js';
import { isCodexThreadId } from './codex-identities.js';
import { buildCodexResponseFormatSchema } from './codex-response-schema.js';
import { runDirectCodexRole } from './direct-codex-role.js';
import { GenesisError } from './errors.js';
import {
  compareFileStates,
  gitVisibleFileStates,
} from './initialization-tree.js';
import { machineDeslopPolicyIdentity } from './machine-quality-policy.js';
import {
  compareText,
  deepFreeze,
  normalizeRelative,
  pathState,
  sha256,
  stableJson,
  toPosix,
} from './utils.js';

export const MACHINE_DESLOP_MODE = 'DESLOP_MACHINE';
export const MACHINE_QUALITY_SCHEMA_VERSION = 1;

const MAX_PATHS = 4_096;
const MAX_PROMPT_BYTES = 128 * 1024;
const MAX_PATH_LENGTH = 1_024;
const MAX_WORKSPACE_ENTRIES = 50_000;
const MAX_WORKSPACE_BYTES = 1024 * 1024 * 1024;
const UNSAFE_TEXT_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const PATH_CONTROL = /[\u0000-\u001f\u007f]/u;
const SOURCE_EXTENSION = /(?:\.(?:c|cc|cpp|cjs|cs|css|go|h|hpp|html|java|js|jsx|kt|kts|md|mjs|php|py|rb|rs|scss|sh|sql|svelte|ts|tsx|vue)|(?:^|\/)(?:bin|scripts)\/[^./]+)$/u;

function invalid(message, details = undefined) {
  throw new GenesisError('MACHINE_DESLOP_INVALID', message, details);
}

function canonicalPath(value, label = 'Machine path') {
  let normalized;
  try {
    normalized = normalizeRelative(value);
  } catch {
    invalid(`${label} is not a canonical project path.`, { path: value });
  }
  if (
    typeof value !== 'string'
    || [...value].length > MAX_PATH_LENGTH
    || PATH_CONTROL.test(value)
    || value !== normalized
    || !value
    || value.startsWith('genesis/')
    || value.startsWith('.genesis/')
    || value.startsWith('.git/')
    || value === 'genesis'
    || value === '.genesis'
    || value === '.git'
  ) invalid(`${label} is not an eligible Machine path.`, { path: value });
  return value;
}

function sortedUniquePaths(values, label, { maximum = MAX_PATHS, minimum = 0 } = {}) {
  if (
    !Array.isArray(values)
    || values.length < minimum
    || values.length > maximum
    || values.some((value) => typeof value !== 'string')
  ) invalid(`${label} must be a bounded path list.`);
  const paths = values.map((value) => canonicalPath(value, label)).sort(compareText);
  if (new Set(paths).size !== paths.length) invalid(`${label} must contain unique paths.`);
  return paths;
}

function boundedResultText(value, label, maximum) {
  if (typeof value !== 'string') invalid(`${label} must be text.`);
  const text = value.trim();
  if (!text || [...text].length > maximum || UNSAFE_TEXT_CONTROL.test(text)) {
    invalid(`${label} must be non-empty bounded safe text.`);
  }
  return text;
}

function exactKeys(value, expected, label) {
  if (
    !value
    || typeof value !== 'object'
    || Array.isArray(value)
    || stableJson(Object.keys(value).sort(compareText)) !== stableJson([...expected].sort(compareText))
  ) invalid(`${label} has unexpected or missing fields.`);
}

function normalizeFinding(value, inspected) {
  exactKeys(value, ['evidence', 'paths', 'resolution', 'rule'], 'Deslop finding');
  const rule = boundedResultText(value.rule, 'Deslop finding rule', 2_048);
  const evidence = boundedResultText(value.evidence, 'Deslop finding evidence', 8_192);
  const resolution = boundedResultText(value.resolution, 'Deslop finding resolution', 8_192);
  const paths = sortedUniquePaths(value.paths, 'Deslop finding paths', {
    maximum: 64,
    minimum: 1,
  });
  const outside = paths.find((filePath) => !inspected.has(filePath));
  if (outside) invalid('A Deslop finding cites a path outside the exact inspection set.', { path: outside });
  return {
    rule,
    evidence,
    paths,
    resolution,
  };
}

function stateInventory(states) {
  return [...states.entries()]
    .filter(([, state]) => state?.exists)
    .map(([filePath, state]) => ({
      path: filePath,
      contentHash: state.hash,
      mode: state.mode,
    }))
    .sort((left, right) => compareText(left.path, right.path));
}

function stateIdentity(states) {
  return sha256(stableJson(stateInventory(states)));
}

export function machineQualityStateIdentity(states) {
  if (!(states instanceof Map)) {
    invalid('Machine quality state identity requires one exact file-state map.');
  }
  return stateIdentity(states);
}

async function guardedWorkspaceStates(root) {
  const states = new Map();
  let entriesSeen = 0;
  let bytesSeen = 0;
  const visit = async (relative = '') => {
    const entries = await readdir(path.join(root, relative), { withFileTypes: true });
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      const child = relative ? path.join(relative, entry.name) : entry.name;
      const filePath = toPosix(child);
      entriesSeen += 1;
      if (entriesSeen > MAX_WORKSPACE_ENTRIES) {
        invalid('Machine Deslop workspace exceeds its bounded entry count.', {
          maximumEntries: MAX_WORKSPACE_ENTRIES,
        });
      }
      const absolute = path.join(root, child);
      if (entry.isDirectory()) {
        const info = await lstat(absolute);
        states.set(filePath, {
          directory: true,
          exists: true,
          kind: 'directory',
          special: true,
          mode: info.mode,
          hash: null,
        });
        if (entry.name === 'node_modules') continue;
        await visit(child);
        continue;
      }
      const info = await lstat(absolute);
      bytesSeen += info.size;
      if (bytesSeen > MAX_WORKSPACE_BYTES) {
        invalid('Machine Deslop workspace exceeds its bounded byte count.', {
          maximumBytes: MAX_WORKSPACE_BYTES,
        });
      }
      if (entry.isSymbolicLink()) {
        const linkTarget = await readlink(absolute);
        states.set(filePath, {
          exists: true,
          kind: 'symlink',
          linkTarget,
          symlink: true,
          mode: info.mode,
          hash: sha256(linkTarget),
        });
      } else if (entry.isFile()) {
        states.set(filePath, {
          ...await pathState(absolute, false),
          kind: 'file',
          mode: info.mode,
        });
      } else {
        states.set(filePath, {
          exists: true,
          kind: 'special',
          special: true,
          mode: info.mode,
          hash: null,
        });
      }
    }
  };
  await visit();
  return states;
}

async function preserveWorkspaceForRollback(root, states, backupRoot) {
  await mkdir(backupRoot, { recursive: true, mode: 0o700 });
  const entries = [...states].sort(([left], [right]) => (
    left.split('/').length - right.split('/').length || compareText(left, right)
  ));
  for (const [filePath, state] of entries) {
    const backup = path.join(backupRoot, filePath);
    if (state.kind === 'directory') {
      await mkdir(backup, { recursive: true, mode: state.mode & 0o777 });
      await chmod(backup, state.mode & 0o777);
      continue;
    }
    await mkdir(path.dirname(backup), { recursive: true, mode: 0o700 });
    if (state.kind === 'file') {
      await copyFile(path.join(root, filePath), backup);
      await chmod(backup, state.mode & 0o777);
    } else if (state.kind === 'symlink') {
      await symlink(state.linkTarget, backup);
    } else {
      invalid('Machine Deslop cannot safely transact a workspace containing special files.', {
        path: filePath,
      });
    }
  }
}

function changedRoots(changed) {
  const selected = new Set(changed);
  return changed.filter((filePath) => {
    const segments = filePath.split('/');
    for (let index = 1; index < segments.length; index += 1) {
      if (selected.has(segments.slice(0, index).join('/'))) return false;
    }
    return true;
  });
}

async function restoreWorkspaceAfterFailure(root, backupRoot, before) {
  const observed = await guardedWorkspaceStates(root);
  const changed = compareFileStates(before, observed).changed.sort(compareText);
  for (const filePath of changedRoots(changed)) {
    const target = path.join(root, filePath);
    const state = before.get(filePath);
    await rm(target, { recursive: true, force: true });
    if (!state) continue;
    if (state.kind === 'directory' && path.posix.basename(filePath) === 'node_modules') {
      throw new GenesisError(
        'MACHINE_DESLOP_ROLLBACK_FAILED',
        'Machine Deslop cannot prove rollback inside a pre-existing dependency tree.',
        { path: filePath },
      );
    }
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    if (state.kind === 'file') {
      await copyFile(path.join(backupRoot, filePath), target);
      await chmod(target, state.mode & 0o777);
    } else if (state.kind === 'symlink') {
      await symlink(state.linkTarget, target);
    } else if (state.kind === 'directory') {
      await cp(path.join(backupRoot, filePath), target, {
        recursive: true,
        verbatimSymlinks: true,
      });
      await chmod(target, state.mode & 0o777);
    } else {
      throw new GenesisError(
        'MACHINE_DESLOP_ROLLBACK_FAILED',
        'Machine Deslop cannot restore a changed special workspace file.',
        { path: filePath },
      );
    }
  }
  const restored = await guardedWorkspaceStates(root);
  const remaining = compareFileStates(before, restored).changed.sort(compareText);
  if (remaining.length > 0) {
    throw new GenesisError(
      'MACHINE_DESLOP_ROLLBACK_FAILED',
      'Machine Deslop could not restore its exact pre-pass workspace state.',
      { changedPaths: remaining },
    );
  }
}

function assertRawMachineBoundary(before, after, writePaths) {
  const changed = compareFileStates(before, after).changed.sort(compareText);
  const outsidePaths = changed.filter((filePath) => !writePaths.includes(filePath));
  const outside = outsidePaths.find((filePath) => (
    !before.get(filePath)?.directory && !after.get(filePath)?.directory
  )) || outsidePaths[0];
  if (outside) {
    invalid('Machine Deslop changed a path outside its exact managed write set.', {
      path: outside,
      changedPaths: changed,
      writePaths,
    });
  }
  const modeChanged = writePaths.find((filePath) => (
    before.get(filePath)?.exists
    && after.get(filePath)?.exists
    && before.get(filePath).mode !== after.get(filePath).mode
  ));
  if (modeChanged) {
    invalid('Machine Deslop cannot change a managed source file mode.', {
      path: modeChanged,
      beforeMode: before.get(modeChanged).mode,
      afterMode: after.get(modeChanged).mode,
    });
  }
}

export function machineDeslopSourcePaths(modules) {
  if (!Array.isArray(modules) || modules.length === 0 || modules.length > 64) {
    invalid('Machine Deslop requires a bounded non-empty module list.');
  }
  const paths = [];
  for (const module of modules) {
    if (
      !module
      || typeof module.programPath !== 'string'
      || typeof module.environment !== 'string'
      || typeof module.primary !== 'string'
      || !Array.isArray(module.auxiliaries)
      || (module.resources !== undefined && !Array.isArray(module.resources))
    ) invalid('Machine Deslop received a malformed module boundary.');
    paths.push(canonicalPath(module.primary, 'Machine primary'));
    for (const auxiliary of module.auxiliaries) {
      const filePath = canonicalPath(auxiliary, 'Machine auxiliary');
      if (SOURCE_EXTENSION.test(filePath)) paths.push(filePath);
    }
  }
  return [...new Set(paths)].sort(compareText);
}

function machineDeslopResourcePaths(modules) {
  const paths = [];
  for (const module of modules) {
    for (const resource of module.resources || []) {
      paths.push(canonicalPath(resource, 'Machine resource'));
    }
  }
  return [...new Set(paths)].sort(compareText);
}

/** Selects source-like files from a controller-owned managed path boundary. */
export function machineManagedSourcePaths(paths) {
  const canonical = sortedUniquePaths(paths, 'Managed Machine paths');
  return canonical.filter((filePath) => SOURCE_EXTENSION.test(filePath));
}

function normalizeResult(value, expectedInspected, observedChanged) {
  exactKeys(
    value,
    ['changedFiles', 'findings', 'inspectedFiles', 'schemaVersion', 'summary'],
    'Machine Deslop result',
  );
  if (value.schemaVersion !== 1) invalid('Machine Deslop returned an invalid schema version.');
  const summary = boundedResultText(value.summary, 'Machine Deslop summary', 4_096);
  const inspectedFiles = sortedUniquePaths(value.inspectedFiles, 'Deslop inspected files');
  const changedFiles = sortedUniquePaths(value.changedFiles, 'Deslop changed files');
  if (stableJson(inspectedFiles) !== stableJson(expectedInspected)) {
    invalid('Machine Deslop did not inspect the complete exact inspection set.', {
      expected: expectedInspected,
      observed: inspectedFiles,
    });
  }
  if (stableJson(changedFiles) !== stableJson(observedChanged)) {
    invalid('Machine Deslop reported changes that differ from the exact candidate transition.', {
      expected: observedChanged,
      observed: changedFiles,
    });
  }
  if (!Array.isArray(value.findings) || value.findings.length > MAX_PATHS) {
    invalid('Machine Deslop findings must be a bounded list.');
  }
  const inspected = new Set(inspectedFiles);
  const findings = value.findings.map((finding) => normalizeFinding(finding, inspected));
  const evidenced = new Set(findings.flatMap(({ paths }) => paths));
  const unexplained = changedFiles.find((filePath) => !evidenced.has(filePath));
  if (unexplained) {
    invalid('Every Deslop edit requires one concrete reported finding.', { path: unexplained });
  }
  return {
    summary,
    inspectedFiles,
    changedFiles,
    findings,
  };
}

function boundedPrompt(source) {
  const bytes = Buffer.byteLength(source, 'utf8');
  if (bytes > MAX_PROMPT_BYTES) {
    invalid('Machine Deslop prompt exceeds its bounded input size.', {
      bytes,
      maximumBytes: MAX_PROMPT_BYTES,
    });
  }
  return source;
}

function completionEvent(result) {
  return {
    type: 'genesis.machine-quality',
    code: 'MACHINE_DESLOP_COMPLETED',
    message: result.summary,
    runId: result.runId,
    phase: 'machine-deslop',
    details: {
      status: result.status,
      ...(result.reason ? { reason: result.reason } : {}),
      policyHash: result.policyHash,
      beforeIdentity: result.beforeIdentity,
      afterIdentity: result.afterIdentity,
      inspectedFiles: result.inspectedFiles,
      changedFiles: result.changedFiles,
      findings: result.findings,
    },
  };
}

async function observeEvent(onEvent, event) {
  if (onEvent === null) return;
  try {
    await onEvent(event);
  } catch {
    // Progress belongs to the hosting UI. An observer cannot reject or roll
    // back a mechanically accepted Machine transition by throwing.
  }
}

export { machineDeslopPolicyIdentity };

async function defaultDeslopRunner({
  mode,
  onEvent,
  outputSchemaPath,
  prompt,
  resultPath,
  roleStateDirectory,
  sessionId,
  workspaceRoot,
}) {
  return runDirectCodexRole({
    disableTools: false,
    failureCode: 'MACHINE_DESLOP_ROLE_FAILED',
    mode,
    onEvent,
    outputSchemaPath,
    prompt,
    resultPath,
    resultInvalidCode: 'MACHINE_DESLOP_RESULT_INVALID',
    roleStateDirectory,
    sessionId,
    workspaceRoot,
  });
}

/**
 * Runs the mandatory bounded quality pass for one exact set of managed
 * Machine files. The controller, not the model, proves the observed write set.
 */
export async function runMachineDeslop({
  authority,
  captureState = null,
  modules = [],
  onCompleted = null,
  onEvent = null,
  runId = null,
  runner = null,
  sharedPaths = [],
  stack,
  workspaceRoot,
} = {}) {
  if (
    typeof workspaceRoot !== 'string'
    || !path.isAbsolute(workspaceRoot)
    || !authority
    || typeof authority !== 'object'
    || Array.isArray(authority)
    || (onCompleted !== null && typeof onCompleted !== 'function')
    || (onEvent !== null && typeof onEvent !== 'function')
    || (runner !== null && typeof runner !== 'function')
    || (captureState !== null && typeof captureState !== 'function')
    || !Array.isArray(modules)
    || !Array.isArray(sharedPaths)
  ) invalid('Machine Deslop invocation is malformed.');
  const modulePaths = modules.length === 0 ? [] : machineDeslopSourcePaths(modules);
  const resourcePaths = modules.length === 0 ? [] : machineDeslopResourcePaths(modules);
  const sharedSourcePaths = machineManagedSourcePaths(sharedPaths);
  const writePaths = [...new Set([...modulePaths, ...sharedSourcePaths])].sort(compareText);
  const overlap = resourcePaths.find((filePath) => writePaths.includes(filePath));
  if (overlap) {
    invalid('Machine Deslop cannot treat one path as both writable source and read-only resource.', {
      path: overlap,
    });
  }
  const publish = onEvent === null
    ? null
    : (event) => observeEvent(onEvent, event);
  const readState = async () => {
    const state = captureState === null
      ? await gitVisibleFileStates(workspaceRoot)
      : await captureState();
    if (!(state instanceof Map)) invalid('Machine Deslop state reader must return one exact file-state map.');
    return state;
  };
  const before = await readState();
  const existingWritePaths = writePaths.filter((filePath) => before.get(filePath)?.exists);
  for (const filePath of resourcePaths) {
    const state = before.get(filePath);
    if (!state?.exists || state.symlink || state.special) {
      invalid('Machine Deslop requires every read-only resource to be one regular candidate file.', {
        path: filePath,
      });
    }
  }
  const inspectionPaths = [...new Set([
    ...existingWritePaths,
    ...resourcePaths,
  ])].sort(compareText);
  if (inspectionPaths.length === 0) {
    const result = deepFreeze({
      schemaVersion: MACHINE_QUALITY_SCHEMA_VERSION,
      status: 'not-applicable',
      reason: modules.length > 0 && sharedPaths.length === 0
        ? 'no-program-owned-source'
        : 'no-managed-source',
      runId,
      policyHash: null,
      beforeIdentity: stateIdentity(before),
      afterIdentity: stateIdentity(before),
      inspectedFiles: [],
      changedFiles: [],
      findings: [],
      summary: modules.length > 0 && sharedPaths.length === 0
        ? 'No Program-owned Machine source required a Deslop pass.'
        : 'No managed Machine source required a Deslop pass.',
    });
    await onCompleted?.(result);
    await publish?.(completionEvent(result));
    return result;
  }
  const assets = await readDeslopAssets();
  const { authority: policy, policyHash } = await machineDeslopPolicyIdentity({
    environments: modules.map(({ environment }) => environment),
    shared: sharedSourcePaths.length > 0,
    stack,
  });
  const stageRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-machine-deslop-'));
  const schemaPath = path.join(stageRoot, 'deslop-result.schema.json');
  const resultPath = path.join(stageRoot, 'deslop-result.json');
  const roleStateDirectory = path.join(stageRoot, 'role-state');
  await mkdir(roleStateDirectory, { recursive: true, mode: 0o700 });
  await writeFile(
    schemaPath,
    stableJson(buildCodexResponseFormatSchema(assets.schemaSource, 'Machine Deslop result')),
    { flag: 'wx', mode: 0o400 },
  );
  const prompt = boundedPrompt(`${assets.instructions.trim()}\n\nMACHINE DESLOP INVOCATION\n\nRead every path in inspectionPaths completely, including paths you leave unchanged. In the result, inspectedFiles must reproduce the complete exact inspectionPaths set; do not substitute writePaths, changedFiles, or only files with findings. Only writePaths are writable; resources are immutable evidence. The controller will reject every other write, every unreported edit, and every incomplete inspection report. The productAuthority and Stack policy below are frozen read-only authority.\n\n${stableJson({
    schemaVersion: 1,
    runId,
    productAuthority: authority,
    deslop: policy,
    inspectionPaths,
    writePaths: existingWritePaths,
  })}`);
  let rawBefore = null;
  let rollbackReady = false;
  let completedResult = null;
  const rollbackRoot = path.join(stageRoot, 'rollback');
  try {
    await publish?.({
      type: 'genesis.machine-quality',
      code: 'MACHINE_DESLOP_STARTED',
      message: 'Genesis started the mandatory Machine Deslop pass.',
      runId,
      phase: 'machine-deslop',
      details: {
        policyHash,
        inspectionPaths,
        writePaths: existingWritePaths,
      },
    });
    rawBefore = await guardedWorkspaceStates(workspaceRoot);
    const opaqueDependencyTree = [...rawBefore.keys()].find((filePath) => (
      filePath.split('/').includes('node_modules')
    ));
    if (opaqueDependencyTree) {
      invalid('Machine Deslop requires a workspace without an opaque dependency tree.', {
        path: opaqueDependencyTree,
      });
    }
    await preserveWorkspaceForRollback(workspaceRoot, rawBefore, rollbackRoot);
    const [afterPreserve, preserved] = await Promise.all([
      guardedWorkspaceStates(workspaceRoot),
      guardedWorkspaceStates(rollbackRoot),
    ]);
    const preservationRace = compareFileStates(rawBefore, afterPreserve).changed;
    const preservationMismatch = compareFileStates(rawBefore, preserved).changed;
    if (preservationRace.length > 0 || preservationMismatch.length > 0) {
      invalid('Machine workspace changed while its rollback snapshot was prepared.', {
        changedPaths: preservationRace,
        mismatchedBackupPaths: preservationMismatch,
      });
    }
    rollbackReady = true;
    const invoke = runner || defaultDeslopRunner;
    let attemptPrompt = prompt;
    let sessionId = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let returned;
      try {
        returned = await invoke({
          mode: MACHINE_DESLOP_MODE,
          onEvent: publish,
          outputSchemaPath: schemaPath,
          phase: 'machine-deslop',
          prompt: attemptPrompt,
          resultPath,
          roleStateDirectory,
          runId,
          ...(sessionId === null ? {} : { sessionId }),
          workspaceRoot,
          inspectionPaths,
          writePaths: existingWritePaths,
        });
      } catch (error) {
        assertRawMachineBoundary(
          rawBefore,
          await guardedWorkspaceStates(workspaceRoot),
          existingWritePaths,
        );
        throw error;
      }
      const rawAfter = await guardedWorkspaceStates(workspaceRoot);
      assertRawMachineBoundary(rawBefore, rawAfter, existingWritePaths);
      const after = await readState();
      for (const filePath of existingWritePaths) {
        const prior = before.get(filePath);
        const current = after.get(filePath);
        if (!current?.exists) {
          invalid('Machine Deslop cannot delete or rename a managed source file.', {
            path: filePath,
          });
        }
        if (current.mode !== prior.mode) {
          invalid('Machine Deslop cannot change a managed source file mode.', {
            path: filePath,
            beforeMode: prior.mode,
            afterMode: current.mode,
          });
        }
      }
      const observedChanged = compareFileStates(before, after).changed.sort(compareText);
      const outside = observedChanged.find((filePath) => !existingWritePaths.includes(filePath));
      if (outside) {
        invalid('Machine Deslop changed a path outside its exact managed write set.', {
          path: outside,
          writePaths: existingWritePaths,
        });
      }
      let normalized;
      try {
        normalized = normalizeResult(returned, inspectionPaths, observedChanged);
      } catch (error) {
        const returnedSessionId = returned?.runner?.sessionId;
        if (
          attempt !== 0
          || error?.code !== 'MACHINE_DESLOP_INVALID'
          || !isCodexThreadId(returnedSessionId)
        ) throw error;
        await restoreWorkspaceAfterFailure(workspaceRoot, rollbackRoot, rawBefore);
        sessionId = returnedSessionId;
        attemptPrompt = boundedPrompt(`MACHINE DESLOP RESULT CONTRACT RETRY\n\nThe controller accepted the previous turn's workspace boundaries, then rejected its result report. Every previous edit has been rolled back to the exact pre-pass state. Re-read every inspection path completely from that restored state, reapply only justified edits, and return one complete replacement result. inspectedFiles must equal the exact inspectionPaths set, changedFiles must equal the actual transition from the restored state, and every edit must have a concrete finding. This is the only retry.\n\n${stableJson({
          schemaVersion: 1,
          inspectionPaths,
          writePaths: existingWritePaths,
        })}`);
        continue;
      }
      const result = deepFreeze({
        schemaVersion: MACHINE_QUALITY_SCHEMA_VERSION,
        status: 'completed',
        runId,
        policyHash,
        beforeIdentity: stateIdentity(before),
        afterIdentity: stateIdentity(after),
        ...normalized,
      });
      await onCompleted?.(result);
      completedResult = result;
      break;
    }
  } catch (error) {
    if (rawBefore !== null && rollbackReady) {
      try {
        await restoreWorkspaceAfterFailure(
          workspaceRoot,
          rollbackRoot,
          rawBefore,
        );
      } catch (rollbackError) {
        throw new GenesisError(
          'MACHINE_DESLOP_ROLLBACK_FAILED',
          'Machine Deslop failed and its exact pre-pass workspace could not be restored.',
          {
            cause: error.code || error.message,
            rollbackCause: rollbackError.code || rollbackError.message,
            rollbackDetails: rollbackError.details,
          },
        );
      }
    }
    throw error;
  } finally {
    await rm(stageRoot, { recursive: true, force: true });
  }
  // onCompleted is the durability barrier. Completion publication happens
  // after the rollback transaction has closed and cannot reopen it.
  await publish?.(completionEvent(completedResult));
  return completedResult;
}

export function machineQualityIdentity(value) {
  const common = [
    'afterIdentity',
    'beforeIdentity',
    'changedFiles',
    'findings',
    'inspectedFiles',
    'policyHash',
    'runId',
    'schemaVersion',
    'status',
    'summary',
  ];
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    invalid('Machine quality evidence has an unsupported schema version.');
  }
  exactKeys(
    value,
    value.status === 'not-applicable' ? [...common, 'reason'] : common,
    'Machine quality evidence',
  );
  if (
    value.schemaVersion !== MACHINE_QUALITY_SCHEMA_VERSION
    || !['completed', 'not-applicable'].includes(value.status)
    || !/^sha256:[0-9a-f]{64}$/u.test(value.beforeIdentity)
    || !/^sha256:[0-9a-f]{64}$/u.test(value.afterIdentity)
    || !(
      value.runId === null
      || (
        typeof value.runId === 'string'
        && value.runId.length > 0
        && Buffer.byteLength(value.runId, 'utf8') <= 2_048
        && !UNSAFE_TEXT_CONTROL.test(value.runId)
      )
    )
  ) invalid('Machine quality evidence has an unsupported schema version.');
  if (value.status === 'not-applicable') {
    if (
      !['no-managed-source', 'no-program-owned-source'].includes(value.reason)
      || value.policyHash !== null
      || value.beforeIdentity !== value.afterIdentity
      || value.summary !== boundedResultText(
        value.summary,
        'Machine Deslop summary',
        4_096,
      )
      || !Array.isArray(value.inspectedFiles)
      || value.inspectedFiles.length !== 0
      || !Array.isArray(value.changedFiles)
      || value.changedFiles.length !== 0
      || !Array.isArray(value.findings)
      || value.findings.length !== 0
    ) invalid('Machine quality not-applicable evidence is malformed.');
  } else {
    if (!/^sha256:[0-9a-f]{64}$/u.test(value.policyHash)) {
      invalid('Completed Machine quality evidence requires an exact policy identity.');
    }
    const normalized = normalizeResult({
      schemaVersion: value.schemaVersion,
      summary: value.summary,
      inspectedFiles: value.inspectedFiles,
      changedFiles: value.changedFiles,
      findings: value.findings,
    }, value.inspectedFiles, value.changedFiles);
    if (
      value.summary !== normalized.summary
      || stableJson(value.inspectedFiles) !== stableJson(normalized.inspectedFiles)
      || stableJson(value.changedFiles) !== stableJson(normalized.changedFiles)
      || stableJson(value.findings) !== stableJson(normalized.findings)
    ) invalid('Machine quality evidence is not canonical.');
  }
  return sha256(stableJson(value));
}
