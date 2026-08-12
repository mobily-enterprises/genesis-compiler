import {
  mkdir,
  mkdtemp,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { readSharedMachineAssets } from './assets.js';
import { isCodexThreadId } from './codex-identities.js';
import { buildCodexResponseFormatSchema } from './codex-response-schema.js';
import { runDirectCodexRole } from './direct-codex-role.js';
import { GenesisError } from './errors.js';
import {
  compareFileStates,
  copyFileStates,
  projectFileStates,
} from './initialization-tree.js';
import { normalizeSubstrateStrategyId } from './substrate-strategies.js';
import {
  compareText,
  deepFreeze,
  listRegularFiles,
  normalizeRelative,
  sha256,
  stableJson,
} from './utils.js';

export const SHARED_MACHINE_ASSESSMENT_MODE = 'ASSESS_SHARED_MACHINE';
export const SHARED_MACHINE_ASSESSMENT_SCHEMA_VERSION = 1;

const HASH = /^sha256:[0-9a-f]{64}$/u;
const MODES = new Set([0o100644, 0o100755]);
const MAX_PATHS = 4_096;
const MAX_PROMPT_BYTES = 512 * 1024;
const CONTROL = /[\u0000-\u001f\u007f]/u;

function invalid(message, details = undefined) {
  throw new GenesisError('SHARED_MACHINE_ASSESSMENT_INVALID', message, details);
}

async function observeEvent(onEvent, event) {
  if (onEvent === null) return;
  try {
    await onEvent(event);
  } catch {
    // UI progress cannot reject an otherwise mechanically valid transition.
  }
}

function assessmentPolicyIdentity(assets) {
  return sha256(stableJson({ schemaVersion: 1, assets: assets.identities }));
}

function boundedPrompt(source) {
  if (Buffer.byteLength(source, 'utf8') > MAX_PROMPT_BYTES) {
    invalid('Shared Machine assessment prompt exceeds its bounded input size.');
  }
  return source;
}

export async function sharedMachineAssessmentPolicyIdentity() {
  return assessmentPolicyIdentity(await readSharedMachineAssets());
}

function exactKeys(value, expected, label) {
  if (
    !value
    || typeof value !== 'object'
    || Array.isArray(value)
    || stableJson(Object.keys(value).sort(compareText)) !== stableJson([...expected].sort(compareText))
  ) invalid(`${label} has unexpected or missing fields.`);
}

function safeText(value, label, maximum) {
  if (
    typeof value !== 'string'
    || !value.trim()
    || value !== value.trim()
    || Buffer.byteLength(value, 'utf8') > maximum
    || CONTROL.test(value)
  ) invalid(`${label} must be bounded safe text.`);
  return value;
}

function paths(values, label, { minimum = 0, maximum = MAX_PATHS } = {}) {
  if (!Array.isArray(values) || values.length < minimum || values.length > maximum) {
    invalid(`${label} must be a bounded path list.`);
  }
  const normalized = values.map((value) => {
    let canonical;
    try {
      canonical = normalizeRelative(value);
    } catch {
      invalid(`${label} contains an unsafe path.`, { path: value });
    }
    if (
      typeof value !== 'string'
      || !value
      || value !== canonical
      || CONTROL.test(value)
      || ['genesis', '.genesis', '.git'].includes(value.split('/')[0])
    ) invalid(`${label} contains an ineligible Machine path.`, { path: value });
    return value;
  }).sort(compareText);
  if (new Set(normalized).size !== normalized.length) invalid(`${label} repeats a path.`);
  return normalized;
}

function stateIdentity(states) {
  return sha256(stableJson([...states]
    .filter(([, state]) => state?.exists)
    .map(([filePath, state]) => ({
      path: filePath,
      contentHash: state.hash,
      mode: state.mode,
    }))
    .sort((left, right) => compareText(left.path, right.path))));
}

function finding(value, inspected) {
  exactKeys(value, ['evidence', 'paths', 'requirement', 'resolution'], 'Shared assessment finding');
  const selectedPaths = paths(value.paths, 'Shared assessment finding paths', {
    minimum: 1,
    maximum: 64,
  });
  const outside = selectedPaths.find((filePath) => !inspected.has(filePath));
  if (outside) invalid('A shared assessment finding cites a path outside its write set.', { path: outside });
  return {
    requirement: safeText(value.requirement, 'Shared assessment requirement', 4_096),
    evidence: safeText(value.evidence, 'Shared assessment evidence', 8_192),
    paths: selectedPaths,
    resolution: safeText(value.resolution, 'Shared assessment resolution', 8_192),
  };
}

function acceptedProgramAuthority(authority) {
  if (!Array.isArray(authority?.program) || authority.program.length === 0) {
    invalid('Shared Machine assessment requires the complete accepted Program.');
  }
  const values = authority.program.map((entry) => {
    if (
      !entry
      || typeof entry !== 'object'
      || Array.isArray(entry)
      || typeof entry.path !== 'string'
      || !entry.path.startsWith('genesis/')
      || !entry.path.endsWith('.md')
      || typeof entry.source !== 'string'
    ) invalid('Shared Machine assessment received malformed Program authority.');
    return { path: entry.path, source: entry.source };
  }).sort((left, right) => compareText(left.path, right.path));
  if (new Set(values.map(({ path: programPath }) => programPath)).size !== values.length) {
    invalid('Shared Machine assessment Program authority repeats a path.');
  }
  return values;
}

function technologyAuthority(authority, inspectedFiles) {
  exactKeys(authority, ['program', 'sharedSubstrate', 'stack'], 'Shared Machine authority');
  exactKeys(authority.stack, ['components', 'substrate'], 'Shared Machine Stack authority');
  exactKeys(authority.stack.substrate, ['component', 'strategy'], 'Shared Machine strategy authority');
  exactKeys(authority.sharedSubstrate, ['paths', 'strategy'], 'Shared Machine substrate boundary');
  const strategy = normalizeSubstrateStrategyId(authority.sharedSubstrate.strategy, {
    code: 'SHARED_MACHINE_ASSESSMENT_INVALID',
  });
  if (
    authority.stack.substrate.strategy !== strategy
    || !(
      authority.stack.substrate.component === null
      || typeof authority.stack.substrate.component === 'string'
        && authority.stack.substrate.component.length > 0
    )
    || stableJson(paths(authority.sharedSubstrate.paths, 'Shared Machine substrate paths'))
      !== stableJson(inspectedFiles)
    || !Array.isArray(authority.stack.components)
  ) invalid('Shared Machine Stack authority does not match its exact substrate boundary.');
  const components = authority.stack.components.map((component) => {
    exactKeys(component, [
      'id',
      'manifestHash',
      'requires',
      'source',
      'substrateStrategy',
    ], 'Shared Machine Stack component');
    if (
      typeof component.id !== 'string'
      || !component.id
      || !(component.manifestHash === null || HASH.test(component.manifestHash))
      || !(component.source === null || typeof component.source === 'string')
      || !(component.substrateStrategy === null || typeof component.substrateStrategy === 'string')
      || !Array.isArray(component.requires)
      || component.requires.some((id) => typeof id !== 'string' || !id)
      || new Set(component.requires).size !== component.requires.length
      || stableJson(component.requires) !== stableJson([...component.requires].sort(compareText))
    ) invalid('Shared Machine Stack component authority is malformed.');
    return {
      id: component.id,
      source: component.source,
      manifestHash: component.manifestHash,
      requires: [...component.requires],
      substrateStrategy: component.substrateStrategy,
    };
  });
  if (
    new Set(components.map(({ id }) => id)).size !== components.length
    || stableJson(components) !== stableJson(
      [...components].sort((left, right) => compareText(left.id, right.id)),
    )
    || authority.stack.substrate.component !== null
      && !components.some(({ id }) => id === authority.stack.substrate.component)
  ) invalid('Shared Machine Stack authority is not one canonical component closure.');
  return {
    stack: {
      substrate: {
        strategy,
        component: authority.stack.substrate.component,
      },
      components,
    },
    sharedSubstrate: { strategy, paths: inspectedFiles },
  };
}

function programEvidence(value, inspected) {
  exactKeys(
    value,
    ['evidence', 'paths', 'programPath', 'relevance'],
    'Shared assessment Program evidence',
  );
  if (
    typeof value.programPath !== 'string'
    || !value.programPath.startsWith('genesis/')
    || !value.programPath.endsWith('.md')
    || !['relevant', 'not-relevant'].includes(value.relevance)
  ) invalid('Shared assessment Program evidence is malformed.');
  const selectedPaths = paths(value.paths, 'Shared assessment Program evidence paths', {
    maximum: 64,
  });
  const outside = selectedPaths.find((filePath) => !inspected.has(filePath));
  if (outside) invalid('Program evidence cites a path outside the shared write set.', { path: outside });
  if (
    value.relevance === 'relevant' && selectedPaths.length === 0
    || value.relevance === 'not-relevant' && selectedPaths.length > 0
  ) invalid('Program evidence path coverage contradicts its relevance.');
  return {
    programPath: value.programPath,
    relevance: value.relevance,
    evidence: safeText(value.evidence, 'Shared assessment Program evidence', 8_192),
    paths: selectedPaths,
  };
}

function normalizeReturned(value, expectedInspected, observedChanged, expectedProgramPaths = null) {
  exactKeys(
    value,
    [
      'changedFiles',
      'findings',
      'inspectedFiles',
      'programEvidence',
      'schemaVersion',
      'summary',
    ],
    'Shared Machine assessment result',
  );
  if (value.schemaVersion !== 1) invalid('Shared Machine assessment returned an unsupported schema.');
  const inspectedFiles = paths(value.inspectedFiles, 'Shared assessment inspected files');
  const changedFiles = paths(value.changedFiles, 'Shared assessment changed files');
  if (stableJson(inspectedFiles) !== stableJson(expectedInspected)) {
    invalid('Shared Machine assessment did not inspect its complete exact write set.', {
      expected: expectedInspected,
      observed: inspectedFiles,
    });
  }
  if (stableJson(changedFiles) !== stableJson(observedChanged)) {
    invalid('Shared Machine assessment reported a different transition from observed bytes.', {
      expected: observedChanged,
      observed: changedFiles,
    });
  }
  if (!Array.isArray(value.findings) || value.findings.length > MAX_PATHS) {
    invalid('Shared Machine assessment findings must be a bounded list.');
  }
  const inspected = new Set(inspectedFiles);
  if (!Array.isArray(value.programEvidence) || value.programEvidence.length > MAX_PATHS) {
    invalid('Shared assessment Program evidence must be a bounded list.');
  }
  const coverage = value.programEvidence.map((entry) => programEvidence(entry, inspected))
    .sort((left, right) => compareText(left.programPath, right.programPath));
  if (
    new Set(coverage.map(({ programPath }) => programPath)).size !== coverage.length
    || stableJson(coverage) !== stableJson(value.programEvidence)
    || expectedProgramPaths !== null
      && stableJson(coverage.map(({ programPath }) => programPath)) !== stableJson(expectedProgramPaths)
  ) invalid('Shared assessment must exactly cover the complete accepted Program.');
  const findings = value.findings.map((entry) => finding(entry, inspected));
  const evidenced = new Set(findings.flatMap(({ paths: selected }) => selected));
  const unexplained = changedFiles.find((filePath) => !evidenced.has(filePath));
  if (unexplained) invalid('Every shared Machine edit requires semantic evidence.', { path: unexplained });
  return {
    summary: safeText(value.summary, 'Shared assessment summary', 4_096),
    inspectedFiles,
    changedFiles,
    programEvidence: coverage,
    findings,
  };
}

export function sharedMachineAssessmentIdentity(value) {
  exactKeys(value, [
    'afterIdentity',
    'beforeIdentity',
    'changedFiles',
    'findings',
    'inspectedFiles',
    'programEvidence',
    'policyHash',
    'runId',
    'schemaVersion',
    'semanticInputHash',
    'status',
    'summary',
  ], 'Shared Machine assessment evidence');
  if (
    value.schemaVersion !== SHARED_MACHINE_ASSESSMENT_SCHEMA_VERSION
    || value.status !== 'completed'
    || !HASH.test(value.semanticInputHash || '')
    || !HASH.test(value.policyHash || '')
    || !HASH.test(value.beforeIdentity || '')
    || !HASH.test(value.afterIdentity || '')
    || !(value.runId === null || typeof value.runId === 'string')
  ) invalid('Shared Machine assessment evidence is malformed.');
  const normalized = normalizeReturned({
    schemaVersion: 1,
    summary: value.summary,
    inspectedFiles: value.inspectedFiles,
    changedFiles: value.changedFiles,
    programEvidence: value.programEvidence,
    findings: value.findings,
  }, value.inspectedFiles, value.changedFiles);
  if (
    normalized.summary !== value.summary
    || stableJson(normalized.findings) !== stableJson(value.findings)
  ) invalid('Shared Machine assessment evidence is not canonical.');
  return sha256(stableJson(value));
}

async function defaultRunner({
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
    failureCode: 'SHARED_MACHINE_ASSESSMENT_ROLE_FAILED',
    mode,
    onEvent,
    outputSchemaPath,
    prompt,
    resultInvalidCode: 'SHARED_MACHINE_ASSESSMENT_RESULT_INVALID',
    resultPath,
    roleStateDirectory,
    sessionId,
    workspaceRoot,
  });
}

async function preserveWorkspaceForRetry({
  before,
  readState,
  rollbackRoot,
  workspaceRoot,
}) {
  await copyFileStates(workspaceRoot, rollbackRoot, before);
  const [afterPreserve, preserved] = await Promise.all([
    readState(),
    projectFileStates(rollbackRoot),
  ]);
  const preservationRace = compareFileStates(before, afterPreserve).changed;
  const preservationMismatch = compareFileStates(before, preserved).changed;
  if (preservationRace.length > 0 || preservationMismatch.length > 0) {
    invalid('Shared Machine workspace changed while its retry snapshot was prepared.', {
      changedPaths: preservationRace,
      mismatchedBackupPaths: preservationMismatch,
    });
  }
}

async function restoreWorkspaceAfterFailure({
  before,
  readState,
  rollbackRoot,
  workspaceRoot,
}) {
  try {
    for (const entry of await listRegularFiles(workspaceRoot)) {
      await rm(path.join(workspaceRoot, entry.path), { recursive: true, force: true });
    }
    await copyFileStates(rollbackRoot, workspaceRoot, before);
    const restored = await readState();
    const changedPaths = compareFileStates(before, restored).changed.sort(compareText);
    if (changedPaths.length > 0) {
      throw new GenesisError(
        'SHARED_MACHINE_ASSESSMENT_ROLLBACK_FAILED',
        'Shared Machine assessment could not restore its exact pre-pass state.',
        { changedPaths },
      );
    }
  } catch (error) {
    if (error?.code === 'SHARED_MACHINE_ASSESSMENT_ROLLBACK_FAILED') throw error;
    throw new GenesisError(
      'SHARED_MACHINE_ASSESSMENT_ROLLBACK_FAILED',
      'Shared Machine assessment could not restore its exact pre-pass state.',
      { cause: error?.code || error?.message },
    );
  }
}

/** Reconciles one exact private shared-source boundary with accepted Program. */
export async function runSharedMachineAssessment({
  authority,
  captureState = null,
  onEvent = null,
  runId = null,
  runner = null,
  semanticInputHash,
  workspaceRoot,
  writePaths,
} = {}) {
  if (
    typeof workspaceRoot !== 'string'
    || !path.isAbsolute(workspaceRoot)
    || !authority
    || typeof authority !== 'object'
    || Array.isArray(authority)
    || !HASH.test(semanticInputHash || '')
    || (runner !== null && typeof runner !== 'function')
    || (onEvent !== null && typeof onEvent !== 'function')
    || (captureState !== null && typeof captureState !== 'function')
  ) invalid('Shared Machine assessment invocation is malformed.');
  const inspectedFiles = paths(writePaths, 'Shared Machine write paths', { minimum: 1 });
  const acceptedProgram = acceptedProgramAuthority(authority);
  const expectedProgramPaths = acceptedProgram.map(({ path: programPath }) => programPath);
  const technology = technologyAuthority(authority, inspectedFiles);
  const publish = onEvent === null ? null : (event) => observeEvent(onEvent, event);
  const readState = async () => {
    const state = captureState === null ? await projectFileStates(workspaceRoot) : await captureState();
    if (!(state instanceof Map)) invalid('Shared Machine state reader must return a file-state map.');
    return state;
  };
  const before = await readState();
  for (const filePath of inspectedFiles) {
    const state = before.get(filePath);
    if (!state?.exists || state.symlink || state.special || !MODES.has(state.mode)) {
      invalid('Shared Machine source must be an existing regular supported file.', { path: filePath });
    }
  }
  const assets = await readSharedMachineAssets();
  const policyHash = assessmentPolicyIdentity(assets);
  const stageRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-shared-machine-assessment-'));
  const schemaPath = path.join(stageRoot, 'shared-machine-result.schema.json');
  const resultPath = path.join(stageRoot, 'shared-machine-result.json');
  const roleStateDirectory = path.join(stageRoot, 'role-state');
  await mkdir(roleStateDirectory, { recursive: true, mode: 0o700 });
  await writeFile(
    schemaPath,
    stableJson(buildCodexResponseFormatSchema(assets.schemaSource, 'Shared Machine assessment result')),
    { flag: 'wx', mode: 0o400 },
  );
  const prompt = boundedPrompt(`${assets.instructions.trim()}\n\nSHARED MACHINE INVOCATION\n\nRead every path in writePaths completely, including paths you leave unchanged. In the result, inspectedFiles must reproduce the complete exact writePaths set in canonical order; do not substitute changedFiles, files with findings, or only the paths you edited. The controller will reject every incomplete inspection report.\n\n${stableJson({
    schemaVersion: 1,
    semanticInputHash,
    acceptedProgram,
    technologyAuthority: technology.stack,
    sharedSubstrate: technology.sharedSubstrate,
    writePaths: inspectedFiles,
  })}`);
  const rollbackRoot = path.join(stageRoot, 'rollback');
  let rollbackReady = false;
  try {
    await publish?.({
      type: 'genesis.shared-machine',
      code: 'SHARED_MACHINE_ASSESSMENT_STARTED',
      message: 'Genesis started Program-driven shared Machine assessment.',
      phase: 'shared-machine-assessment',
      details: { semanticInputHash, paths: inspectedFiles },
    });
    await preserveWorkspaceForRetry({
      before,
      readState,
      rollbackRoot,
      workspaceRoot,
    });
    rollbackReady = true;
    const invoke = runner || defaultRunner;
    let attemptPrompt = prompt;
    let sessionId = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const returned = await invoke({
        mode: SHARED_MACHINE_ASSESSMENT_MODE,
        onEvent: publish,
        outputSchemaPath: schemaPath,
        phase: 'shared-machine-assessment',
        prompt: attemptPrompt,
        resultPath,
        roleStateDirectory,
        runId,
        ...(sessionId === null ? {} : { sessionId }),
        workspaceRoot,
        writePaths: inspectedFiles,
      });
      const after = await readState();
      const observedChanged = compareFileStates(before, after).changed.sort(compareText);
      const outside = observedChanged.find((filePath) => !inspectedFiles.includes(filePath));
      if (outside) invalid('Shared Machine assessment changed a path outside its exact boundary.', {
        path: outside,
        changedPaths: observedChanged,
      });
      for (const filePath of inspectedFiles) {
        const prior = before.get(filePath);
        const current = after.get(filePath);
        if (!current?.exists || current.symlink || current.special) {
          invalid('Shared Machine assessment cannot delete or replace shared source.', { path: filePath });
        }
        if (current.mode !== prior.mode) {
          invalid('Shared Machine assessment cannot change shared source mode.', { path: filePath });
        }
      }
      let normalized;
      try {
        normalized = normalizeReturned(
          returned,
          inspectedFiles,
          observedChanged,
          expectedProgramPaths,
        );
      } catch (error) {
        const returnedSessionId = returned?.runner?.sessionId;
        if (
          attempt !== 0
          || error?.code !== 'SHARED_MACHINE_ASSESSMENT_INVALID'
          || !isCodexThreadId(returnedSessionId)
        ) throw error;
        await restoreWorkspaceAfterFailure({
          before,
          readState,
          rollbackRoot,
          workspaceRoot,
        });
        sessionId = returnedSessionId;
        attemptPrompt = boundedPrompt(`SHARED MACHINE ASSESSMENT RESULT CONTRACT RETRY\n\nThe controller accepted the previous turn's workspace boundary, then rejected its result report. Every previous edit has been rolled back to the exact pre-pass state. Re-read every shared path completely from that restored state, reapply only Program-justified edits, and return one complete replacement result. inspectedFiles must equal the exact writePaths set, changedFiles must equal the actual transition from the restored state, and programEvidence must exactly cover every accepted Program file. This is the only retry.\n\n${stableJson({
          schemaVersion: 1,
          acceptedProgramPaths: expectedProgramPaths,
          writePaths: inspectedFiles,
        })}`);
        continue;
      }
      const evidence = deepFreeze({
        schemaVersion: SHARED_MACHINE_ASSESSMENT_SCHEMA_VERSION,
        status: 'completed',
        runId,
        semanticInputHash,
        policyHash,
        beforeIdentity: stateIdentity(before),
        afterIdentity: stateIdentity(after),
        ...normalized,
      });
      await publish?.({
        type: 'genesis.shared-machine',
        code: 'SHARED_MACHINE_ASSESSMENT_COMPLETED',
        message: evidence.summary,
        phase: 'shared-machine-assessment',
        details: evidence,
      });
      return evidence;
    }
  } catch (error) {
    if (rollbackReady && error?.code !== 'SHARED_MACHINE_ASSESSMENT_ROLLBACK_FAILED') {
      try {
        await restoreWorkspaceAfterFailure({
          before,
          readState,
          rollbackRoot,
          workspaceRoot,
        });
      } catch (rollbackError) {
        throw new GenesisError(
          'SHARED_MACHINE_ASSESSMENT_ROLLBACK_FAILED',
          'Shared Machine assessment failed and its exact pre-pass state could not be restored.',
          {
            cause: error?.code || error?.message,
            rollbackCause: rollbackError?.code || rollbackError?.message,
            rollbackDetails: rollbackError?.details,
          },
        );
      }
    }
    throw error;
  } finally {
    await rm(stageRoot, { recursive: true, force: true });
  }
}
