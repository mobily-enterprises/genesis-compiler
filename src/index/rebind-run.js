import { randomBytes } from 'node:crypto';
import {
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { sha256, stableJson } from './utils.js';

const SCHEMA_VERSION = 2;
const LEGACY_SCHEMA_VERSIONS = new Set([1]);
const HASH = /^sha256:[0-9a-f]{64}$/u;
const PHASES = new Set([
  'created',
  'candidate-ready',
  'compiling',
  'failed',
  'ready',
  'completed',
]);
const STATUSES = new Set([
  'running',
  'failed',
  'ready',
  'completed',
]);

function projectKey(context) {
  return sha256(`${context.repositoryRoot}\0${context.subtree}`)
    .slice('sha256:'.length, 'sha256:'.length + 24);
}

function privateRoot(context) {
  return path.join(
    context.gitDirectory,
    'genesis',
    'rebind',
    projectKey(context),
  );
}

function activePath(context) {
  return path.join(privateRoot(context), 'active.json');
}

function runDirectory(context, runId) {
  return path.join(privateRoot(context), 'runs', runId);
}

async function writeJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
  try {
    await writeFile(temporary, stableJson(value), {
      flag: 'wx',
      mode: 0o600,
    });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

async function readJson(file, code) {
  let source;
  try {
    source = await readFile(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
  try {
    return JSON.parse(source);
  } catch (error) {
    throw new GenesisError(code, `Private rebind state is malformed: ${file}`, {
      path: file,
      cause: error.message,
    });
  }
}

function validRunId(value) {
  return typeof value === 'string'
    && /^[a-z0-9]+-[0-9a-f]{16}$/u.test(value);
}

function validQualityPolicyTransition(value) {
  return (
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && value.schemaVersion === 1
    && (
      value.previousPolicyHash === null
      || HASH.test(value.previousPolicyHash || '')
    )
    && HASH.test(value.requestedPolicyHash || '')
    && typeof value.changed === 'boolean'
    && value.changed === (
      value.previousPolicyHash !== null
      && value.previousPolicyHash !== value.requestedPolicyHash
    )
    && typeof value.continuityUnproven === 'boolean'
    && value.continuityUnproven === (value.previousPolicyHash === null)
  );
}

function validSemanticInputTransition(value) {
  return (
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && value.schemaVersion === 1
    && (
      value.acceptedProgramRevision === null
      || HASH.test(value.acceptedProgramRevision || '')
    )
    && HASH.test(value.currentProgramRevision || '')
    && HASH.test(value.requestedProgramRevision || '')
    && typeof value.authorityChanged === 'boolean'
    && value.authorityChanged === (
      value.acceptedProgramRevision !== value.currentProgramRevision
    )
    && typeof value.changed === 'boolean'
    && value.changed === (
      value.acceptedProgramRevision !== value.requestedProgramRevision
    )
  );
}

function validMachineProvenanceTransition(value) {
  if (
    !value
    || typeof value !== 'object'
    || Array.isArray(value)
    || value.schemaVersion !== 1
    || !['proven', 'unproven'].includes(value.status)
    || typeof value.changed !== 'boolean'
    || !Array.isArray(value.changedFiles)
    || typeof value.sourceChanged !== 'boolean'
    || !Array.isArray(value.sourceChangedFiles)
    || value.changedFiles.some((filePath) => typeof filePath !== 'string')
    || value.sourceChangedFiles.some((filePath) => typeof filePath !== 'string')
    || new Set(value.changedFiles).size !== value.changedFiles.length
    || new Set(value.sourceChangedFiles).size !== value.sourceChangedFiles.length
    || stableJson([...value.changedFiles].sort()) !== stableJson(value.changedFiles)
    || stableJson([...value.sourceChangedFiles].sort())
      !== stableJson(value.sourceChangedFiles)
    || value.changed !== (value.changedFiles.length > 0)
    || value.sourceChanged !== (value.sourceChangedFiles.length > 0)
    || value.sourceChangedFiles.some((filePath) => !value.changedFiles.includes(filePath))
  ) return false;
  return value.status === 'proven'
    || (
      value.changed === false
      && value.changedFiles.length === 0
      && value.sourceChanged === false
      && value.sourceChangedFiles.length === 0
    );
}

function assertState(value, context, { allowStale = false } = {}) {
  if (
    !value
    || typeof value !== 'object'
    || Array.isArray(value)
    || value.schemaVersion !== SCHEMA_VERSION
    || !validRunId(value.runId)
    || !PHASES.has(value.phase)
    || !STATUSES.has(value.status)
    || !value.request
    || typeof value.request.programFile !== 'string'
    || typeof value.request.targetPath !== 'string'
    || typeof value.request.environment !== 'string'
    || !validQualityPolicyTransition(value.qualityPolicyTransition)
    || !validSemanticInputTransition(value.semanticInputTransition)
    || !validMachineProvenanceTransition(value.machineProvenanceTransition)
    || !Array.isArray(value.inputStates)
    || typeof value.inputHash !== 'string'
    || value.project?.repositoryRoot !== context.repositoryRoot
    || value.project?.projectRoot !== context.projectRoot
    || value.project?.subtree !== context.subtree
    || value.project?.gitDirectory !== context.gitDirectory
  ) {
    throw new GenesisError(
      'REBIND_RUN_STATE_INVALID',
      'The private rebind run state is invalid for this project.',
      { state: value },
    );
  }
  if (
    !allowStale
    && (
      value.project.head !== context.head
      || value.project.branch !== context.branch
    )
  ) {
    throw new GenesisError(
      'REBIND_RUN_STALE',
      'The Git branch or base changed after rebinding started.',
      {
        runId: value.runId,
        expected: {
          head: value.project.head,
          branch: value.project.branch,
        },
        actual: {
          head: context.head,
          branch: context.branch,
        },
        guidance: 'Return to the original branch and run `genesis rebind --resume`, or discard the run with `genesis rebind --abort`.',
      },
    );
  }
  return value;
}

async function readActive(context) {
  const active = await readJson(activePath(context), 'REBIND_RUN_STATE_INVALID');
  if (active === null) return null;
  if (
    !active
    || typeof active !== 'object'
    || Array.isArray(active)
    || active.schemaVersion !== SCHEMA_VERSION
    || !validRunId(active.runId)
  ) {
    if (
      active
      && typeof active === 'object'
      && !Array.isArray(active)
      && LEGACY_SCHEMA_VERSIONS.has(active.schemaVersion)
      && validRunId(active.runId)
    ) {
      throw new GenesisError(
        'REBIND_RUN_MIGRATION_REQUIRED',
        `Legacy rebind run ${active.runId} cannot be resumed or installed.`,
        {
          runId: active.runId,
          schemaVersion: active.schemaVersion,
          guidance: 'Discard this legacy private run with `genesis rebind --abort` and create a new proposal.',
        },
      );
    }
    throw new GenesisError(
      'REBIND_RUN_STATE_INVALID',
      'The private rebind active-run pointer is malformed.',
      { active },
    );
  }
  return active;
}

async function readAbortableActive(context) {
  const active = await readJson(activePath(context), 'REBIND_RUN_STATE_INVALID');
  if (active === null) return null;
  if (
    !active
    || typeof active !== 'object'
    || Array.isArray(active)
    || !validRunId(active.runId)
    || (
      active.schemaVersion !== SCHEMA_VERSION
      && !LEGACY_SCHEMA_VERSIONS.has(active.schemaVersion)
    )
  ) {
    throw new GenesisError(
      'REBIND_RUN_STATE_INVALID',
      'The private rebind active-run pointer is malformed.',
      { active },
    );
  }
  return active;
}

async function readRun(context, runId, options = {}) {
  const directory = runDirectory(context, runId);
  const state = assertState(
    await readJson(path.join(directory, 'state.json'), 'REBIND_RUN_STATE_INVALID'),
    context,
    options,
  );
  return {
    directory,
    workspaceRoot: path.join(directory, 'workspace'),
    artifactRoot: path.join(directory, 'artifacts'),
    state,
  };
}

export async function createRebindRun(context, {
  inputHash,
  inputStates,
  request,
  expectedSnapshot,
  currentRealization,
  qualityPolicyTransition,
  semanticInputTransition,
  machineProvenanceTransition,
}) {
  const active = await readActive(context);
  if (active) {
    const existing = await readRun(context, active.runId, {
      allowStale: true,
    });
    throw new GenesisError(
      'REBIND_RESUME_REQUIRED',
      `Rebind run ${active.runId} is already active.`,
      {
        runId: active.runId,
        phase: existing.state.phase,
        request: existing.state.request,
        runDirectory: existing.directory,
        workspaceRoot: existing.workspaceRoot,
        guidance: 'Continue it with `genesis rebind --resume`, install its ready proposal with the matching `genesis rebind ... --write`, or discard it with `genesis rebind --abort`.',
      },
    );
  }
  const runId = `${Date.now().toString(36)}-${randomBytes(8).toString('hex')}`;
  const directory = runDirectory(context, runId);
  const now = new Date().toISOString();
  const state = {
    schemaVersion: SCHEMA_VERSION,
    runId,
    status: 'running',
    phase: 'created',
    project: {
      repositoryRoot: context.repositoryRoot,
      projectRoot: context.projectRoot,
      subtree: context.subtree,
      gitDirectory: context.gitDirectory,
      head: context.head,
      branch: context.branch,
    },
    request,
    inputHash,
    inputStates,
    expectedSnapshot,
    currentRealization,
    qualityPolicyTransition,
    semanticInputTransition,
    machineProvenanceTransition,
    diagnostics: [],
    proposal: null,
    createdAt: now,
    updatedAt: now,
  };
  try {
    await Promise.all([
      mkdir(path.join(directory, 'workspace'), {
        recursive: true,
        mode: 0o700,
      }),
      mkdir(path.join(directory, 'artifacts'), {
        recursive: true,
        mode: 0o700,
      }),
    ]);
    await writeJson(path.join(directory, 'state.json'), state);
    await writeJson(activePath(context), {
      schemaVersion: SCHEMA_VERSION,
      runId,
    });
  } catch (error) {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return {
    directory,
    workspaceRoot: path.join(directory, 'workspace'),
    artifactRoot: path.join(directory, 'artifacts'),
    state,
  };
}

export async function loadRebindRun(context, options = {}) {
  const active = await readActive(context);
  if (!active) {
    throw new GenesisError(
      'REBIND_RUN_REQUIRED',
      'There is no active rebind proposal for this project.',
      {
        guidance: 'Create one with `genesis rebind <module> --target <implementation> [--environment <id>]`.',
      },
    );
  }
  return readRun(context, active.runId, options);
}

export async function updateRebindRun(run, patch) {
  const state = {
    ...run.state,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  run.state = state;
  await writeJson(path.join(run.directory, 'state.json'), state);
  return run;
}

export async function completeRebindRun(context, run, proposal) {
  await updateRebindRun(run, {
    status: 'completed',
    phase: 'completed',
    proposal,
    completedAt: new Date().toISOString(),
  });
  await rm(activePath(context), { force: true });
  return run;
}

export async function abortRebindRun(context) {
  const active = await readAbortableActive(context);
  if (!active) {
    throw new GenesisError(
      'REBIND_RUN_REQUIRED',
      'There is no active rebind run to abort.',
    );
  }
  const directory = runDirectory(context, active.runId);
  await rm(directory, { recursive: true, force: true });
  await rm(activePath(context), { force: true });
  return {
    status: 'aborted',
    mode: 'REBIND_MODULE',
    summary: `Discarded rebind run ${active.runId}.`,
    applied: false,
    runId: active.runId,
  };
}

export function rebindRunDetails(run) {
  return {
    runId: run.state.runId,
    runDirectory: run.directory,
    workspaceRoot: run.workspaceRoot,
    resumeCommand: 'genesis rebind --resume',
    abortCommand: 'genesis rebind --abort',
  };
}
