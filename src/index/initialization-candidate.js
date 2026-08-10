import {
  lstat,
  mkdtemp,
  rm,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { runGit, runGitText } from './process.js';
import {
  copyFileStates,
  gitVisibleFileStates,
} from './initialization-tree.js';
import { exists } from './utils.js';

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
