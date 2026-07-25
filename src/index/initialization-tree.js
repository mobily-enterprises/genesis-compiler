import {
  chmod,
  mkdir,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { runGit } from './process.js';
import {
  listRegularFiles,
  pathState,
  readRegularFileInside,
  statesEqual,
} from './utils.js';

const MAX_SOURCE_FILES = 50_000;
const MAX_SOURCE_BYTES = 1024 * 1024 * 1024;
const ABSENT_STATE = Object.freeze({
  exists: false,
  hash: null,
  mode: null,
});

export async function projectFileStates(
  root,
  {
    ignoredPaths = new Set(),
    includeOperational = true,
  } = {},
) {
  const states = new Map();
  for (const entry of await listRegularFiles(root)) {
    if (ignoredPaths.has(entry.path)) continue;
    if (
      !includeOperational
      && (entry.path === '.genesis' || entry.path.startsWith('.genesis/'))
    ) continue;
    if (entry.symlink || entry.special) {
      throw new GenesisError(
        'INIT_PROJECT_PATH_INVALID',
        `Initialization input is not a regular file: ${entry.path}`,
        { path: entry.path },
      );
    }
    states.set(entry.path, await pathState(path.join(root, entry.path), false));
  }
  return states;
}

export async function copyFileStates(sourceRoot, destinationRoot, states) {
  for (const [relative, state] of [...states].sort(([left], [right]) => (
    left.localeCompare(right)
  ))) {
    if (!state.exists) continue;
    const destination = path.join(destinationRoot, relative);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(
      destination,
      await readRegularFileInside(sourceRoot, relative, 'INIT_PROJECT_PATH_INVALID'),
      { flag: 'wx', mode: state.mode & 0o777 },
    );
    await chmod(destination, state.mode & 0o777);
  }
}

export function compareFileStates(previous, current) {
  const changed = [];
  const deleted = [];
  const paths = [...new Set([...previous.keys(), ...current.keys()])].sort();
  for (const file of paths) {
    const before = previous.get(file) || ABSENT_STATE;
    const after = current.get(file) || ABSENT_STATE;
    if (statesEqual(before, after)) continue;
    changed.push(file);
    if (before.exists && !after.exists) deleted.push(file);
  }
  return { changed, deleted };
}

export async function gitVisiblePaths(projectRoot) {
  const [visible, deleted] = await Promise.all([
    runGit(projectRoot, [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      '.',
    ]),
    runGit(projectRoot, [
      'ls-files',
      '-z',
      '--deleted',
      '--',
      '.',
    ]),
  ]);
  const deletedPaths = new Set(
    deleted.stdout.toString('utf8').split('\0').filter(Boolean),
  );
  return [...new Set(visible.stdout.toString('utf8').split('\0').filter(Boolean))]
    .filter((file) => !deletedPaths.has(file))
    .filter((file) => file !== '.git' && !file.startsWith('.git/'))
    .sort();
}

export async function gitVisibleFileStates(
  projectRoot,
  { includePath = () => true } = {},
) {
  const files = (await gitVisiblePaths(projectRoot)).filter(includePath);
  if (files.length > MAX_SOURCE_FILES) {
    throw new GenesisError(
      'INIT_CANDIDATE_TOO_LARGE',
      `The constructed source tree contains more than ${MAX_SOURCE_FILES.toLocaleString('en')} Git-visible files.`,
      {
        count: files.length,
        maxFiles: MAX_SOURCE_FILES,
        guidance: 'Correct .gitignore so dependencies, caches, and generated outputs are not project source.',
      },
    );
  }

  const states = new Map();
  let totalBytes = 0;
  for (const file of files) {
    const absolute = path.join(projectRoot, file);
    const state = await pathState(absolute, false);
    if (!state.exists || state.symlink || state.special) {
      throw new GenesisError(
        'INIT_PROJECT_PATH_INVALID',
        `Git-visible initialization source is not a regular file: ${file}`,
        { path: file },
      );
    }
    states.set(file, state);
    totalBytes += (await stat(absolute)).size;
    if (totalBytes > MAX_SOURCE_BYTES) {
      throw new GenesisError(
        'INIT_CANDIDATE_TOO_LARGE',
        'The constructed Git-visible source tree exceeds one GiB.',
        {
          bytes: totalBytes,
          maxBytes: MAX_SOURCE_BYTES,
          guidance: 'Correct .gitignore so dependencies, caches, and generated outputs are not project source.',
        },
      );
    }
  }
  return states;
}
