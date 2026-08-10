import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { GenesisError, fail } from './errors.js';
import { runGit, runGitText } from './process.js';
import {
  ensureNoSymlink,
  normalizeRelative,
  pathState,
  readRegularFileInside,
  sha256,
  stableJson,
  stateIdentity,
  statesEqual,
  toPosix,
} from './utils.js';

const CANDIDATE_STATE_VERSION = 1;
const GENERATED_CANDIDATE_EXACT_PATHS = new Set([
  '.genesis/stack.json',
]);
const GENERATED_CANDIDATE_PREFIXES = [
  '.genesis/index/',
  '.genesis/ownership/',
  '.genesis/report-',
];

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

async function candidateInputIdentity(projectRoot, inputPaths) {
  const paths = [...new Set(inputPaths.map(normalizeRelative))].sort();
  return Promise.all(paths.map(async (relative) => ({
    path: relative,
    state: stateIdentity(await pathState(path.join(projectRoot, relative), false)),
  })));
}

function candidateContextHash(context, inputIdentity) {
  return sha256(stableJson({ context, inputIdentity }));
}

function candidateGitOptions(candidate) {
  return {
    env: {
      GIT_DIR: candidate.gitDirectory,
      GIT_WORK_TREE: candidate.workspaceRoot,
    },
  };
}

function decodeCandidateState(value, directory, expectedContextHash) {
  if (
    !value
    || typeof value !== 'object'
    || Array.isArray(value)
    || value.schemaVersion !== CANDIDATE_STATE_VERSION
    || value.contextHash !== expectedContextHash
    || typeof value.baselineCommit !== 'string'
    || !Array.isArray(value.initial)
    || value.initial.some((entry) => (
      !Array.isArray(entry)
      || entry.length !== 2
      || typeof entry[0] !== 'string'
      || !entry[1]
      || typeof entry[1] !== 'object'
      || Array.isArray(entry[1])
    ))
  ) {
    throw new GenesisError(
      'CONVERSION_CANDIDATE_STALE',
      'The preserved conversion candidate does not match the current action context.',
      { candidateDirectory: directory },
    );
  }
  return {
    workspaceRoot: path.join(directory, 'workspace'),
    gitDirectory: path.join(directory, 'git'),
    baselineCommit: value.baselineCommit,
    initial: new Map(value.initial),
    persistentDirectory: directory,
    reused: true,
  };
}

async function loadPersistentCandidate(directory, expectedContextHash) {
  let source;
  try {
    source = await readFile(path.join(directory, 'candidate.json'), 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
  let value;
  try {
    value = JSON.parse(source);
  } catch (error) {
    throw new GenesisError(
      'CONVERSION_CANDIDATE_INVALID',
      'The preserved conversion candidate state is malformed JSON.',
      {
        candidateDirectory: directory,
        cause: error.message,
      },
    );
  }
  return decodeCandidateState(value, directory, expectedContextHash);
}

export async function createCandidate(
  projectRoot,
  context,
  inputPaths,
  { persistentDirectory = null } = {},
) {
  const normalizedInputPaths = [...new Set(inputPaths.map(normalizeRelative))].sort();
  const inputIdentity = await candidateInputIdentity(projectRoot, normalizedInputPaths);
  const contextHash = candidateContextHash(context, inputIdentity);
  if (persistentDirectory) {
    let existing;
    try {
      existing = await loadPersistentCandidate(persistentDirectory, contextHash);
    } catch (error) {
      if (error?.code !== 'CONVERSION_CANDIDATE_STALE') throw error;
      existing = null;
    }
    if (existing) return existing;
    await rm(persistentDirectory, { recursive: true, force: true });
    await mkdir(persistentDirectory, { recursive: true, mode: 0o700 });
  }
  const workspaceRoot = persistentDirectory
    ? path.join(persistentDirectory, 'workspace')
    : await mkdtemp(path.join(os.tmpdir(), 'genesis-candidate-'));
  const gitDirectory = persistentDirectory
    ? path.join(persistentDirectory, 'git')
    : await mkdtemp(path.join(os.tmpdir(), 'genesis-candidate-git-'));
  if (persistentDirectory) {
    await Promise.all([
      mkdir(workspaceRoot, { recursive: true, mode: 0o700 }),
      mkdir(gitDirectory, { recursive: true, mode: 0o700 }),
    ]);
  }
  const gitOptions = {
    env: {
      GIT_DIR: gitDirectory,
      GIT_WORK_TREE: workspaceRoot,
    },
  };
  try {
    for (const relative of normalizedInputPaths) {
      await copyRequiredFile(projectRoot, workspaceRoot, relative);
    }
    const observedInputIdentity = await candidateInputIdentity(
      projectRoot,
      normalizedInputPaths,
    );
    if (stableJson(observedInputIdentity) !== stableJson(inputIdentity)) {
      throw new GenesisError(
        'CONCURRENT_PROJECT_CHANGE',
        'A candidate input changed while its private workspace was created.',
      );
    }
    await mkdir(path.join(workspaceRoot, '.genesis'), { recursive: true });
    await writeFile(
      path.join(workspaceRoot, '.genesis/context.json'),
      `${JSON.stringify(context, null, 2)}\n`,
      { mode: 0o444, flag: 'wx' },
    );
    await runGit(workspaceRoot, ['init', '--quiet'], gitOptions);
    await runGit(workspaceRoot, ['add', '--all', '--force'], gitOptions);
    await runGit(workspaceRoot, [
      '-c', 'user.name=Genesis',
      '-c', 'user.email=genesis@localhost',
      'commit', '--quiet', '--no-gpg-sign', '--no-verify', '-m', 'Genesis candidate baseline',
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
      workspaceRoot,
      ['rev-parse', 'HEAD'],
      gitOptions,
    );
    const initial = await walk(workspaceRoot);
    const candidate = {
      workspaceRoot,
      gitDirectory,
      baselineCommit,
      initial,
      persistentDirectory,
      reused: false,
    };
    if (persistentDirectory) {
      await writeFile(
        path.join(persistentDirectory, 'candidate.json'),
        stableJson({
          schemaVersion: CANDIDATE_STATE_VERSION,
          contextHash,
          baselineCommit,
          initial: [...initial.entries()],
        }),
        { flag: 'wx', mode: 0o600 },
      );
    }
    return candidate;
  } catch (error) {
    if (persistentDirectory) {
      await rm(persistentDirectory, { recursive: true, force: true }).catch(() => {});
    } else {
      await rm(workspaceRoot, { recursive: true, force: true }).catch(() => {});
      await rm(gitDirectory, { recursive: true, force: true }).catch(() => {});
    }
    throw error;
  }
}

function permitted(file, allowedPaths, allowedPrefixes) {
  return allowedPaths.includes(file)
    || allowedPrefixes.some((prefix) => file.startsWith(prefix));
}

function generatedCandidateArtifact(file) {
  return GENERATED_CANDIDATE_EXACT_PATHS.has(file)
    || file === '.genesis/index'
    || GENERATED_CANDIDATE_PREFIXES.some((prefix) => file.startsWith(prefix));
}

async function discardGeneratedCandidateArtifacts(candidate, observed) {
  const paths = [...new Set([
    ...candidate.initial.keys(),
    ...observed.keys(),
  ])]
    .filter(generatedCandidateArtifact)
    .filter((file) => {
      const before = candidate.initial.get(file) || { exists: false };
      const after = observed.get(file) || { exists: false };
      return (
        before.symlink !== after.symlink
        || before.special !== after.special
        || !statesEqual(before, after)
        || Boolean(before.exists) !== Boolean(after.exists)
      );
    })
    .sort((left, right) => right.length - left.length || left.localeCompare(right));
  for (const file of paths) {
    const absolute = path.join(candidate.workspaceRoot, normalizeRelative(file));
    const initial = candidate.initial.get(file);
    if (!initial?.exists) {
      await rm(absolute, { recursive: true, force: true });
      continue;
    }
    await rm(absolute, { recursive: true, force: true });
    await mkdir(path.dirname(absolute), { recursive: true });
    await runGit(candidate.workspaceRoot, [
      'restore',
      `--source=${candidate.baselineCommit}`,
      '--worktree',
      '--',
      `:(literal)${file}`,
    ], candidateGitOptions(candidate));
  }
  return paths;
}

export async function inspectCandidateWrites(
  candidate,
  allowedPaths,
  allowedPrefixes,
  { allowDeletions = [] } = {},
) {
  let current = await walk(candidate.workspaceRoot);
  const discardedGenerated = await discardGeneratedCandidateArtifacts(candidate, current);
  if (discardedGenerated.length > 0) current = await walk(candidate.workspaceRoot);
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
  const forbiddenDeletions = deleted.filter((file) => !allowDeletions.includes(file));
  if (forbiddenDeletions.length) {
    fail(
      'INVALID_IMPLEMENTATION',
      `Candidate deleted managed paths without explicit permission: ${forbiddenDeletions.join(', ')}`,
      { deleted: forbiddenDeletions },
    );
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
  return {
    changed,
    deleted,
    current,
    discardedGenerated,
  };
}

export async function candidateDiff(candidate) {
  const gitOptions = candidateGitOptions(candidate);
  try {
    await runGit(candidate.workspaceRoot, ['add', '--all', '--force'], gitOptions);
    return await runGitText(candidate.workspaceRoot, [
      'diff', '--binary', '--no-ext-diff', candidate.baselineCommit, '--',
    ], gitOptions);
  } catch (error) {
    throw new GenesisError('GIT_EXEC_FAILED', 'Candidate diff could not be generated.', {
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
    if (file.startsWith('.genesis/') || ignored.has(file)) continue;
    if (
      mutablePaths.includes(file)
      || mutablePrefixes.some((prefix) => file.startsWith(prefix))
    ) continue;
    await ensureNoSymlink(projectRoot, file);
    const observed = await pathState(path.join(projectRoot, file));
    if (!statesEqual(expected, observed)) {
      throw new GenesisError(
        'CONCURRENT_PROJECT_CHANGE',
        `A read-only candidate input changed during synchronization: ${file}`,
        { path: file },
      );
    }
  }
}

export async function removeCandidate(candidate) {
  if (candidate.persistentDirectory) {
    await rm(candidate.persistentDirectory, { recursive: true, force: true });
    return;
  }
  await Promise.all([
    rm(candidate.workspaceRoot, { recursive: true, force: true }),
    rm(candidate.gitDirectory, { recursive: true, force: true }),
  ]);
}
