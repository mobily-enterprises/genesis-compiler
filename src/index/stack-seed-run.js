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

const SEED_RUN_SCHEMA_VERSION = 1;
const RUN_STATUSES = new Set(['running', 'failed', 'completed']);

function projectKey(context) {
  return sha256(`${context.repositoryRoot}\0${context.subtree}`)
    .slice('sha256:'.length, 'sha256:'.length + 24);
}

function seedRoot(context) {
  return path.join(
    context.gitDirectory,
    'genesis',
    'stack-seeding',
    projectKey(context),
  );
}

function activePath(context) {
  return path.join(seedRoot(context), 'active.json');
}

function runDirectory(context, runId) {
  return path.join(seedRoot(context), 'runs', runId);
}

async function writePrivateJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.tmp-${process.pid}-${randomBytes(8).toString('hex')}`;
  try {
    await writeFile(temporary, stableJson(value), { flag: 'wx', mode: 0o600 });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    if (error instanceof SyntaxError) {
      throw new GenesisError(
        'STACK_SEED_STATE_INVALID',
        `Stack-seeding state is malformed: ${file}`,
        { path: file, cause: error.message },
      );
    }
    throw error;
  }
}

function validRunId(value) {
  return typeof value === 'string' && /^[a-z0-9]+-[0-9a-f]{16}$/u.test(value);
}

function validateState(state, context, { allowStale = false } = {}) {
  if (
    !state
    || typeof state !== 'object'
    || Array.isArray(state)
    || state.schemaVersion !== SEED_RUN_SCHEMA_VERSION
    || !validRunId(state.runId)
    || !RUN_STATUSES.has(state.status)
    || !Array.isArray(state.requested)
    || state.requested.some((id) => typeof id !== 'string')
    || !Number.isSafeInteger(state.attempts)
    || state.attempts < 0
    || !Array.isArray(state.diagnostics)
    || state.project?.repositoryRoot !== context.repositoryRoot
    || state.project?.projectRoot !== context.projectRoot
    || state.project?.subtree !== context.subtree
    || state.project?.gitDirectory !== context.gitDirectory
  ) {
    throw new GenesisError(
      'STACK_SEED_STATE_INVALID',
      'The private stack-seeding state is invalid for this project.',
      { state },
    );
  }
  if (
    !allowStale
    && (
      state.project.head !== context.head
      || state.project.branch !== context.branch
    )
  ) {
    throw new GenesisError(
      'STACK_SEED_STALE',
      'The Git branch or base changed after stack seeding started.',
      {
        expected: {
          head: state.project.head,
          branch: state.project.branch,
        },
        actual: {
          head: context.head,
          branch: context.branch,
        },
        guidance: 'Return to the original branch and run `genesis seed-stack --resume`.',
      },
    );
  }
  return state;
}

async function activeRunId(context) {
  const active = await readJson(activePath(context));
  if (
    active === null
    || (
      active
      && typeof active === 'object'
      && !Array.isArray(active)
      && active.schemaVersion === SEED_RUN_SCHEMA_VERSION
      && validRunId(active.runId)
    )
  ) {
    return active?.runId || null;
  }
  throw new GenesisError(
    'STACK_SEED_STATE_INVALID',
    'The private active stack-seeding pointer is malformed.',
    { active },
  );
}

async function loadRunById(context, runId, options = {}) {
  const directory = runDirectory(context, runId);
  const state = validateState(
    await readJson(path.join(directory, 'state.json')),
    context,
    options,
  );
  return {
    directory,
    candidateDirectory: path.join(directory, 'candidate'),
    artifactDirectory: path.join(directory, 'artifacts'),
    proposalDirectory: path.join(directory, 'proposals'),
    state,
  };
}

export async function createStackSeedRun(context, {
  inputHash,
  requested,
}) {
  const active = await activeRunId(context);
  if (active) {
    const existing = await loadRunById(context, active, { allowStale: true });
    if (existing.state.status === 'completed') {
      await rm(activePath(context), { force: true });
    } else {
      throw new GenesisError(
        'STACK_SEED_RESUME_REQUIRED',
        `Stack-seeding run ${active} is already active.`,
        {
          runId: active,
          runDirectory: existing.directory,
          guidance: 'Continue it with `genesis seed-stack --resume`.',
        },
      );
    }
  }
  const runId = `${Date.now().toString(36)}-${randomBytes(8).toString('hex')}`;
  const directory = runDirectory(context, runId);
  const now = new Date().toISOString();
  const state = {
    schemaVersion: SEED_RUN_SCHEMA_VERSION,
    runId,
    status: 'running',
    requested,
    inputHash,
    attempts: 0,
    sessionId: null,
    contractHash: null,
    diagnostics: [],
    project: {
      repositoryRoot: context.repositoryRoot,
      projectRoot: context.projectRoot,
      subtree: context.subtree,
      gitDirectory: context.gitDirectory,
      head: context.head,
      branch: context.branch,
    },
    createdAt: now,
    updatedAt: now,
  };
  await Promise.all([
    mkdir(path.join(directory, 'artifacts'), { recursive: true, mode: 0o700 }),
    mkdir(path.join(directory, 'proposals'), { recursive: true, mode: 0o700 }),
  ]);
  await writePrivateJson(path.join(directory, 'state.json'), state);
  await writePrivateJson(activePath(context), {
    schemaVersion: SEED_RUN_SCHEMA_VERSION,
    runId,
  });
  return loadRunById(context, runId);
}

export async function loadStackSeedRun(context) {
  const runId = await activeRunId(context);
  if (!runId) {
    throw new GenesisError(
      'STACK_SEED_RUN_REQUIRED',
      'No unfinished stack-seeding run exists for this project.',
      { guidance: 'Start one with `genesis seed-stack <piece...>`.' },
    );
  }
  const run = await loadRunById(context, runId);
  if (run.state.status === 'completed') {
    await rm(activePath(context), { force: true });
    throw new GenesisError(
      'STACK_SEED_RUN_REQUIRED',
      'No unfinished stack-seeding run exists for this project.',
      {
        completedRunId: runId,
        completedRunDirectory: run.directory,
        guidance: 'Start a new run with `genesis seed-stack <piece...>`.',
      },
    );
  }
  return run;
}

export async function updateStackSeedRun(run, patch) {
  const state = {
    ...run.state,
    ...patch,
    schemaVersion: SEED_RUN_SCHEMA_VERSION,
    runId: run.state.runId,
    project: run.state.project,
    updatedAt: new Date().toISOString(),
  };
  await writePrivateJson(path.join(run.directory, 'state.json'), state);
  run.state = state;
  return run;
}

export async function completeStackSeedRun(context, run, result) {
  await writePrivateJson(path.join(run.directory, 'result.json'), result);
  await updateStackSeedRun(run, {
    status: 'completed',
    completedAt: new Date().toISOString(),
  });
  await rm(activePath(context), { force: true });
}

export async function abortStackSeedRun(context) {
  const runId = await activeRunId(context);
  if (!runId) {
    throw new GenesisError(
      'STACK_SEED_RUN_REQUIRED',
      'No unfinished stack-seeding run exists for this project.',
    );
  }
  const run = await loadRunById(context, runId, { allowStale: true });
  await rm(activePath(context), { force: true });
  await rm(run.directory, { recursive: true, force: true });
  return {
    status: 'aborted',
    mode: 'SEED_STACK',
    summary: `Discarded stack-seeding run ${run.state.runId}.`,
    applied: false,
    runId: run.state.runId,
    changedFiles: [],
  };
}
