import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { GenesisError } from './errors.js';
import {
  gitContext,
  gitContextsEqual,
} from './git.js';
import {
  updateInitializationRun,
  writeInitializationJson,
} from './initialization-run.js';
import { runGit, runGitText } from './process.js';
import {
  compareFileStates,
  copyFileStates,
  gitVisibleFileStates,
  gitVisiblePaths,
  projectFileStates,
} from './initialization-tree.js';
import {
  exists,
  normalizeRelative,
  pathState,
  stateIdentity,
  statesEqual,
} from './utils.js';

const INITIAL_STATE_FILE = 'initial.json';
const BASELINE_GIT_DIRECTORY = 'baseline.git';
const CONTENT_HASH = /^sha256:[0-9a-f]{64}$/u;

function baselineGitOptions(run) {
  return {
    env: {
      GIT_DIR: path.join(run.directory, BASELINE_GIT_DIRECTORY),
      GIT_WORK_TREE: run.workspaceRoot,
    },
  };
}

export async function createInitializationCandidate(projectRoot, run) {
  const gitDirectory = path.join(run.directory, BASELINE_GIT_DIRECTORY);
  await rm(run.workspaceRoot, { recursive: true, force: true });
  await rm(gitDirectory, { recursive: true, force: true });
  await mkdir(run.workspaceRoot, { recursive: true, mode: 0o700 });

  const initial = await projectFileStates(projectRoot, {
    includeOperational: false,
  });
  await copyFileStates(projectRoot, run.workspaceRoot, initial);

  const gitOptions = baselineGitOptions(run);
  await runGit(run.workspaceRoot, ['init', '--quiet'], gitOptions);
  await runGit(run.workspaceRoot, ['add', '--all', '--force'], gitOptions);
  await runGit(run.workspaceRoot, [
    '-c', 'user.name=Genesis',
    '-c', 'user.email=genesis@localhost',
    'commit', '--quiet', '--no-gpg-sign', '--no-verify',
    '-m', 'Genesis initialization input',
  ], {
    ...gitOptions,
    env: {
      ...gitOptions.env,
      GIT_AUTHOR_NAME: 'Genesis',
      GIT_AUTHOR_EMAIL: 'genesis@localhost',
      GIT_COMMITTER_NAME: 'Genesis',
      GIT_COMMITTER_EMAIL: 'genesis@localhost',
    },
  });
  const baselineCommit = await runGitText(
    run.workspaceRoot,
    ['rev-parse', 'HEAD'],
    gitOptions,
  );
  await writeInitializationJson(
    path.join(run.directory, INITIAL_STATE_FILE),
    [...initial].map(([file, state]) => ({
      path: file,
      state: stateIdentity(state),
    })),
  );
  await updateInitializationRun(run, {
    status: 'running',
    phase: 'candidate-ready',
    baselineCommit,
    diagnostic: null,
  });
  return initial;
}

export async function loadInitializationInputStates(run) {
  let value;
  try {
    value = JSON.parse(
      await readFile(path.join(run.directory, INITIAL_STATE_FILE), 'utf8'),
    );
  } catch (error) {
    throw new GenesisError(
      'INIT_RUN_STATE_INVALID',
      'The initialization run has no valid input-state ledger.',
      { runId: run.state.runId, cause: error.message },
    );
  }
  let valid = Array.isArray(value);
  const paths = new Set();
  if (valid) {
    for (const entry of value) {
      try {
        valid = Boolean(
          entry
          && typeof entry.path === 'string'
          && normalizeRelative(entry.path) === entry.path
          && !paths.has(entry.path)
          && entry.state?.exists === true
          && CONTENT_HASH.test(entry.state.hash)
          && [0o100644, 0o100755].includes(entry.state.mode)
          && entry.state.symlink !== true
          && entry.state.special !== true
        );
      } catch {
        valid = false;
      }
      if (!valid) break;
      paths.add(entry.path);
    }
  }
  if (!valid) {
    throw new GenesisError(
      'INIT_RUN_STATE_INVALID',
      'The initialization input-state ledger is malformed.',
      { runId: run.state.runId },
    );
  }
  return new Map(value.map((entry) => [entry.path, entry.state]));
}

export async function ensureCandidateRepository(candidateRoot, requiredPaths = []) {
  const gitPath = path.join(candidateRoot, '.git');
  try {
    const gitEntry = await lstat(gitPath);
    if (!gitEntry.isDirectory()) {
      throw new GenesisError(
        'INIT_CANDIDATE_GIT_INVALID',
        'A native generator left a non-directory Git control path in the candidate.',
        { path: gitPath },
      );
    }
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
  }

  let top = null;
  try {
    top = await runGitText(candidateRoot, ['rev-parse', '--show-toplevel']);
  } catch (error) {
    if (await exists(gitPath)) {
      throw new GenesisError(
        'INIT_CANDIDATE_GIT_INVALID',
        'A native generator left an invalid Git repository in the candidate.',
        { path: gitPath, cause: error.message },
      );
    }
    await runGit(candidateRoot, ['init', '--quiet']);
    top = await runGitText(candidateRoot, ['rev-parse', '--show-toplevel']);
  }
  if (path.resolve(top) !== path.resolve(candidateRoot)) {
    throw new GenesisError(
      'INIT_CANDIDATE_GIT_INVALID',
      'A native generator attached the candidate to a Git worktree outside the candidate.',
      { expected: path.resolve(candidateRoot), actual: path.resolve(top) },
    );
  }

  await runGit(candidateRoot, ['add', '--update']);
  const required = [...new Set(requiredPaths)].sort();
  if (required.length > 0) {
    await runGit(candidateRoot, [
      '--literal-pathspecs',
      'add',
      '--force',
      '--pathspec-from-file=-',
      '--pathspec-file-nul',
    ], {
      input: Buffer.from(`${required.join('\0')}\0`),
    });
  }
  const untracked = (
    await runGit(candidateRoot, [
      'ls-files',
      '-z',
      '--others',
      '--exclude-standard',
      '--',
      '.',
    ])
  ).stdout;
  if (untracked.length > 0) {
    await runGit(candidateRoot, [
      '--literal-pathspecs',
      'add',
      '--pathspec-from-file=-',
      '--pathspec-file-nul',
    ], { input: untracked });
  }

  let head = null;
  try {
    head = await runGitText(candidateRoot, ['rev-parse', '--verify', 'HEAD']);
  } catch {
    // A generator is not required to create the first commit.
  }
  const dirty = await runGitText(
    candidateRoot,
    ['status', '--porcelain=v1', '--untracked-files=all'],
  );
  if (dirty || head === null) {
    await runGit(candidateRoot, [
      '-c', 'user.name=Genesis',
      '-c', 'user.email=genesis@localhost',
      'commit', '--quiet', '--no-gpg-sign', '--no-verify',
      '--allow-empty',
      '-m', 'Native project construction',
    ], {
      env: {
        GIT_AUTHOR_NAME: 'Genesis',
        GIT_AUTHOR_EMAIL: 'genesis@localhost',
        GIT_COMMITTER_NAME: 'Genesis',
        GIT_COMMITTER_EMAIL: 'genesis@localhost',
      },
    });
  }
  return runGitText(candidateRoot, ['rev-parse', 'HEAD']);
}

export async function copyCandidateForVerification(sourceRoot) {
  const destination = await mkdtemp(
    path.join(os.tmpdir(), 'genesis-init-verify-'),
  );
  try {
    const source = await gitVisibleFileStates(sourceRoot);
    const files = new Map([...source].filter(([file]) => (
      !file.startsWith('.genesis/')
    )));
    await copyFileStates(sourceRoot, destination, files);
    return destination;
  } catch (error) {
    await rm(destination, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

export async function initializationCandidateDiff(run) {
  const gitOptions = baselineGitOptions(run);
  await runGit(run.workspaceRoot, ['add', '--update'], gitOptions);
  const paths = await gitVisiblePaths(run.workspaceRoot);
  if (paths.length > 0) {
    await runGit(run.workspaceRoot, [
      '--literal-pathspecs',
      'add',
      '--pathspec-from-file=-',
      '--pathspec-file-nul',
    ], {
      ...gitOptions,
      input: Buffer.from(`${paths.join('\0')}\0`),
    });
  }
  return runGitText(run.workspaceRoot, [
    'diff',
    '--cached',
    '--binary',
    '--no-ext-diff',
    run.state.baselineCommit,
    '--',
  ], gitOptions);
}

export async function assertInitializationContextCurrent(expected, projectRoot) {
  const observed = await gitContext(projectRoot);
  if (!gitContextsEqual(expected, observed)) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'The Git worktree, branch, or base changed during initialization.',
      { expected, observed },
    );
  }
}

export async function assertInitializationInputsCurrent(
  projectRoot,
  expected,
  ignoredPaths = new Set(),
) {
  const current = await projectFileStates(projectRoot, {
    ignoredPaths,
    includeOperational: false,
  });
  const changes = compareFileStates(expected, current);
  if (changes.changed.length > 0) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      `Project inputs changed while the initialization candidate was active: ${changes.changed.join(', ')}`,
      { changedPaths: changes.changed },
    );
  }
}

export async function assertInitializationResultCurrent(
  projectRoot,
  expected,
  ignoredPaths = new Set(),
) {
  const changedPaths = [];
  for (const [file, state] of expected) {
    if (ignoredPaths.has(file)) continue;
    const observed = await pathState(path.join(projectRoot, file), false);
    if (!statesEqual(state, observed)) changedPaths.push(file);
  }
  if (changedPaths.length > 0) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      `Installed initialization files differ from the validated candidate: ${changedPaths.join(', ')}`,
      { changedPaths },
    );
  }
}
