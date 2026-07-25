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

const RUN_SCHEMA_VERSION = 1;
const RUN_PHASES = new Set([
  'created',
  'candidate-ready',
  'constructing',
  'needs-construction-repair',
  'construction-blocked',
  'construction-accepted',
  'assimilation-applying',
  'assimilation-blocked',
  'assimilated',
  'ready',
  'completed',
]);
const RUN_STATUSES = new Set([
  'running',
  'failed',
  'blocked',
  'ready',
  'completed',
]);

function initializationKey(context) {
  return sha256(`${context.repositoryRoot}\0${context.subtree}`)
    .slice('sha256:'.length, 'sha256:'.length + 24);
}

function privateInitializationRoot(context) {
  return path.join(
    context.gitDirectory,
    'genesis',
    'init',
    initializationKey(context),
  );
}

function activePath(context) {
  return path.join(privateInitializationRoot(context), 'active.json');
}

function runDirectory(context, runId) {
  return path.join(privateInitializationRoot(context), 'runs', runId);
}

export async function writeInitializationJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
  try {
    await writeFile(temporary, stableJson(value), { mode: 0o600, flag: 'wx' });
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
    throw new GenesisError(code, `Genesis initialization state is malformed: ${file}`, {
      path: file,
      cause: error.message,
    });
  }
}

function validRunId(value) {
  return typeof value === 'string' && /^[a-z0-9]+-[0-9a-f]{16}$/u.test(value);
}

function assertRunState(value, context, { allowStale = false } = {}) {
  if (
    value === null
    || typeof value !== 'object'
    || Array.isArray(value)
    || value.schemaVersion !== RUN_SCHEMA_VERSION
    || !validRunId(value.runId)
    || !RUN_PHASES.has(value.phase)
    || !RUN_STATUSES.has(value.status)
    || !Number.isSafeInteger(value.constructionAttempts)
    || value.constructionAttempts < 0
    || !Array.isArray(value.diagnostics)
    || value.project?.repositoryRoot !== context.repositoryRoot
    || value.project?.projectRoot !== context.projectRoot
    || value.project?.subtree !== context.subtree
    || value.project?.gitDirectory !== context.gitDirectory
  ) {
    throw new GenesisError(
      'INIT_RUN_STATE_INVALID',
      'The private initialization run state is invalid for this project.',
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
      'INIT_RUN_STALE',
      'The Git branch or base changed after initialization started.',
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
        guidance: 'Return to the original branch and run `genesis init --resume`, or discard the run with `genesis init --abort`.',
      },
    );
  }
  return value;
}

async function readActive(context) {
  const active = await readJson(activePath(context), 'INIT_RUN_STATE_INVALID');
  if (active === null) return null;
  if (
    typeof active !== 'object'
    || Array.isArray(active)
    || active.schemaVersion !== RUN_SCHEMA_VERSION
    || !validRunId(active.runId)
  ) {
    throw new GenesisError(
      'INIT_RUN_STATE_INVALID',
      'The private initialization active-run pointer is malformed.',
      { active },
    );
  }
  return active;
}

async function readRun(context, runId, options) {
  const directory = runDirectory(context, runId);
  const state = assertRunState(
    await readJson(path.join(directory, 'state.json'), 'INIT_RUN_STATE_INVALID'),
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

export async function createInitializationRun(context) {
  const active = await readActive(context);
  if (active) {
    const existing = await readRun(context, active.runId, { allowStale: true });
    throw new GenesisError(
      'INIT_RESUME_REQUIRED',
      `Initialization run ${active.runId} is already active.`,
      {
        runId: active.runId,
        status: existing.state.status,
        phase: existing.state.phase,
        runDirectory: existing.directory,
        workspaceRoot: existing.workspaceRoot,
        guidance: 'Continue it with `genesis init --resume`, or discard it with `genesis init --abort`.',
      },
    );
  }
  const runId = `${Date.now().toString(36)}-${randomBytes(8).toString('hex')}`;
  const directory = runDirectory(context, runId);
  const workspaceRoot = path.join(directory, 'workspace');
  const artifactRoot = path.join(directory, 'artifacts');
  const now = new Date().toISOString();
  const state = {
    schemaVersion: RUN_SCHEMA_VERSION,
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
    constructionSessionId: null,
    constructionAttempts: 0,
    diagnostics: [],
    createdAt: now,
    updatedAt: now,
  };
  try {
    await Promise.all([
      mkdir(workspaceRoot, { recursive: true, mode: 0o700 }),
      mkdir(artifactRoot, { recursive: true, mode: 0o700 }),
    ]);
    await writeInitializationJson(path.join(directory, 'state.json'), state);
    await writeInitializationJson(activePath(context), {
      schemaVersion: RUN_SCHEMA_VERSION,
      runId,
    });
  } catch (error) {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return {
    directory,
    workspaceRoot,
    artifactRoot,
    state,
  };
}

export async function loadInitializationRun(context, options = {}) {
  const active = await readActive(context);
  if (!active) {
    throw new GenesisError(
      'INIT_RUN_REQUIRED',
      'No unfinished Genesis initialization run exists for this project.',
      { guidance: 'Start one with `genesis init`.' },
    );
  }
  return readRun(context, active.runId, options);
}

export async function updateInitializationRun(run, patch) {
  const state = {
    ...run.state,
    ...patch,
    schemaVersion: RUN_SCHEMA_VERSION,
    runId: run.state.runId,
    project: run.state.project,
    updatedAt: new Date().toISOString(),
  };
  await writeInitializationJson(path.join(run.directory, 'state.json'), state);
  run.state = state;
  return run;
}

export async function initializationArtifactDirectory(run, label) {
  const safe = String(label).replace(/[^a-z0-9._-]+/giu, '-').replace(/^-+|-+$/gu, '');
  const directory = path.join(
    run.artifactRoot,
    `${String(run.state.constructionAttempts).padStart(3, '0')}-${safe || 'phase'}`,
  );
  await mkdir(directory, { recursive: true, mode: 0o700 });
  return directory;
}

export async function completeInitializationRun(context, run, result) {
  await writeInitializationJson(path.join(run.directory, 'result.json'), result);
  await updateInitializationRun(run, {
    status: 'completed',
    phase: 'completed',
    diagnostic: null,
    completedAt: new Date().toISOString(),
  });
  await rm(activePath(context), { force: true });
  await rm(run.workspaceRoot, { recursive: true, force: true });
}

export async function abortInitializationRun(context) {
  const run = await loadInitializationRun(context, { allowStale: true });
  await rm(activePath(context), { force: true });
  await rm(run.directory, { recursive: true, force: true });
  return {
    status: 'aborted',
    mode: 'INITIALIZE_PROJECT',
    summary: `Discarded initialization run ${run.state.runId}.`,
    applied: false,
    runId: run.state.runId,
    changedFiles: [],
  };
}

export function initializationRunDetails(run) {
  return {
    runId: run.state.runId,
    status: run.state.status,
    phase: run.state.phase,
    runDirectory: run.directory,
    workspaceRoot: run.workspaceRoot,
    resumeCommand: 'genesis init --resume',
    abortCommand: 'genesis init --abort',
  };
}
