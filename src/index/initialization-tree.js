import { runGit } from './process.js';
import path from 'node:path';
import { pathState, statesEqual } from './utils.js';

const ABSENT = Object.freeze({ exists: false, hash: null, mode: null });

export function compareFileStates(before, after) {
  const changed = [];
  const deleted = [];
  for (const file of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const left = before.get(file) || ABSENT;
    const right = after.get(file) || ABSENT;
    if (statesEqual(left, right)) continue;
    changed.push(file);
    if (left.exists && !right.exists) deleted.push(file);
  }
  return { changed, deleted };
}

async function visiblePaths(projectRoot) {
  const [visible, deleted] = await Promise.all([
    runGit(projectRoot, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.']),
    runGit(projectRoot, ['ls-files', '-z', '--deleted', '--', '.']),
  ]);
  const absent = new Set(deleted.stdout.toString('utf8').split('\0').filter(Boolean));
  return [...new Set(visible.stdout.toString('utf8').split('\0').filter(Boolean))]
    .filter((file) => !absent.has(file) && file !== '.git' && !file.startsWith('.git/'))
    .sort();
}

/** Snapshot ordinary Git-visible files, not dependencies, caches, or ignored output. */
export async function gitVisibleFileStates(projectRoot, { includePath = () => true } = {}) {
  const files = (await visiblePaths(projectRoot)).filter(includePath);
  const states = new Map();
  for (const file of files) {
    states.set(file, await pathState(path.join(projectRoot, file), false));
  }
  return states;
}
