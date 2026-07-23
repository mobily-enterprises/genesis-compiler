import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readlink,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ProgSyncError, fail } from './errors.js';
import { runGit, runGitText } from './process.js';
import {
  ensureNoSymlink,
  normalizeRelative,
  pathState,
  readRegularFileInside,
  sha256,
  statesEqual,
  toPosix,
} from './utils.js';

async function copyRequiredFile(projectRoot, workspaceRoot, relativePath) {
  const relative = normalizeRelative(relativePath);
  const source = path.join(projectRoot, relative);
  let content;
  try {
    content = await readRegularFileInside(projectRoot, relative);
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return;
    throw error;
  }
  const info = await lstat(source);
  if (info.isSymbolicLink() || !info.isFile()) {
    fail('SYMLINKED_PROJECT_PATH', `Candidate input is not a regular project file: ${relative}`, {
      path: relative,
    });
  }
  const destination = path.join(workspaceRoot, relative);
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, content, {
    flag: 'wx',
    mode: info.mode & 0o777,
  });
  await chmod(destination, info.mode & 0o777);
}

async function walk(root, relative = '', output = new Map()) {
  let entries;
  try {
    entries = await readdir(path.join(root, relative), { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return output;
    throw error;
  }
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const child = relative ? path.join(relative, entry.name) : entry.name;
    const posix = toPosix(child);
    if (posix === '.git' || posix.startsWith('.git/')) continue;
    if (entry.isDirectory()) await walk(root, child, output);
    else if (entry.isSymbolicLink()) {
      const info = await lstat(path.join(root, child));
      output.set(posix, {
        exists: true,
        symlink: true,
        mode: info.mode,
        hash: sha256(await readlink(path.join(root, child))),
      });
    } else if (entry.isFile()) {
      output.set(posix, await pathState(path.join(root, child)));
    } else {
      const info = await lstat(path.join(root, child));
      output.set(posix, {
        exists: true,
        special: true,
        mode: info.mode,
        hash: null,
      });
    }
  }
  return output;
}

export async function createCandidate(projectRoot, context, inputPaths) {
  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), 'progsync-candidate-'));
  const gitDirectory = await mkdtemp(path.join(os.tmpdir(), 'progsync-candidate-git-'));
  const gitOptions = {
    env: {
      GIT_DIR: gitDirectory,
      GIT_WORK_TREE: workspaceRoot,
    },
  };
  try {
    for (const relative of [...new Set(inputPaths)].sort()) {
      await copyRequiredFile(projectRoot, workspaceRoot, relative);
    }
    await mkdir(path.join(workspaceRoot, '.progsync'), { recursive: true });
    await writeFile(
      path.join(workspaceRoot, '.progsync/context.json'),
      `${JSON.stringify(context, null, 2)}\n`,
      { mode: 0o444, flag: 'wx' },
    );
    await runGit(workspaceRoot, ['init', '--quiet'], gitOptions);
    await runGit(workspaceRoot, ['add', '--all', '--force'], gitOptions);
    await runGit(workspaceRoot, [
      '-c', 'user.name=ProgSync',
      '-c', 'user.email=progsync@localhost',
      'commit', '--quiet', '--no-gpg-sign', '--no-verify', '-m', 'ProgSync candidate baseline',
    ], {
      ...gitOptions,
      env: {
        ...gitOptions.env,
        GIT_AUTHOR_NAME: 'ProgSync',
        GIT_AUTHOR_EMAIL: 'progsync@localhost',
        GIT_COMMITTER_NAME: 'ProgSync',
        GIT_COMMITTER_EMAIL: 'progsync@localhost',
      },
    });
    const baselineCommit = await runGitText(
      workspaceRoot,
      ['rev-parse', 'HEAD'],
      gitOptions,
    );
    const initial = await walk(workspaceRoot);
    return {
      workspaceRoot,
      gitDirectory,
      baselineCommit,
      initial,
    };
  } catch (error) {
    await rm(workspaceRoot, { recursive: true, force: true }).catch(() => {});
    await rm(gitDirectory, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

function permitted(file, allowedPaths, allowedPrefixes) {
  return allowedPaths.includes(file)
    || allowedPrefixes.some((prefix) => file.startsWith(prefix));
}

export async function inspectCandidateWrites(candidate, allowedPaths, allowedPrefixes) {
  const current = await walk(candidate.workspaceRoot);
  const changed = [];
  const deleted = [];
  const paths = [...new Set([...candidate.initial.keys(), ...current.keys()])].sort();
  for (const file of paths) {
    const before = candidate.initial.get(file) || { exists: false };
    const after = current.get(file) || { exists: false };
    if (
      before.symlink !== after.symlink
      || before.special !== after.special
      || !statesEqual(before, after)
      || Boolean(before.exists) !== Boolean(after.exists)
    ) {
      if (file.startsWith('.progsync/report-')) continue;
      changed.push(file);
      if (before.exists && !after.exists) deleted.push(file);
    }
  }
  const forbidden = changed.filter((file) => !permitted(file, allowedPaths, allowedPrefixes));
  if (forbidden.length) {
    fail(
      'ATOMIC_WRITE_BOUNDARY_VIOLATION',
      `Candidate wrote outside its atomic boundary: ${forbidden.join(', ')}`,
      { forbidden },
    );
  }
  if (deleted.length) {
    fail('INVALID_IMPLEMENTATION', `Candidate deleted managed paths: ${deleted.join(', ')}`, {
      deleted,
    });
  }
  for (const file of changed) {
    const state = current.get(file);
    if (state?.symlink) {
      fail('INVALID_IMPLEMENTATION', `Candidate created or changed a symbolic link: ${file}`, {
        path: file,
      });
    }
    if (state?.special) {
      fail('INVALID_IMPLEMENTATION', `Candidate created or changed a special file: ${file}`, {
        path: file,
      });
    }
  }
  return { changed, current };
}

export async function candidateDiff(candidate) {
  const gitOptions = {
    env: {
      GIT_DIR: candidate.gitDirectory,
      GIT_WORK_TREE: candidate.workspaceRoot,
    },
  };
  try {
    await runGit(candidate.workspaceRoot, ['add', '--all', '--force'], gitOptions);
    return await runGitText(candidate.workspaceRoot, [
      'diff', '--binary', '--no-ext-diff', candidate.baselineCommit, '--',
    ], gitOptions);
  } catch (error) {
    throw new ProgSyncError('GIT_EXEC_FAILED', 'Candidate diff could not be generated.', {
      cause: error.message,
    });
  }
}

export async function assertCandidateInputsCurrent(
  candidate,
  projectRoot,
  mutablePaths,
  mutablePrefixes,
  ignoredPaths = [],
) {
  const ignored = new Set(ignoredPaths);
  for (const [file, expected] of candidate.initial) {
    if (file.startsWith('.progsync/') || ignored.has(file)) continue;
    if (
      mutablePaths.includes(file)
      || mutablePrefixes.some((prefix) => file.startsWith(prefix))
    ) continue;
    await ensureNoSymlink(projectRoot, file);
    const observed = await pathState(path.join(projectRoot, file));
    if (!statesEqual(expected, observed)) {
      throw new ProgSyncError(
        'CONCURRENT_PROJECT_CHANGE',
        `A read-only candidate input changed during synchronization: ${file}`,
        { path: file },
      );
    }
  }
}

export async function removeCandidate(candidate) {
  await Promise.all([
    rm(candidate.workspaceRoot, { recursive: true, force: true }),
    rm(candidate.gitDirectory, { recursive: true, force: true }),
  ]);
}
