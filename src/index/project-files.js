import path from 'node:path';

import { runGit } from './process.js';
import { pathState } from './utils.js';
import { inspectProjectContent } from './project-inspection.js';

/** Git-visible paths: tracked and untracked files that are not ignored or deleted, sorted. */
export async function visiblePaths(projectRoot) {
  const [visible, deleted] = await Promise.all([
    runGit(projectRoot, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.']),
    runGit(projectRoot, ['ls-files', '-z', '--deleted', '--', '.']),
  ]);
  const absent = new Set(deleted.stdout.toString('utf8').split('\0').filter(Boolean));
  return [...new Set(visible.stdout.toString('utf8').split('\0').filter(Boolean))]
    .filter((file) => !absent.has(file) && file !== '.git' && !file.startsWith('.git/'))
    .sort();
}

const STATE_BATCH = 32;

/** Hashable states for ordinary Git-visible files, excluding ignored output. */
export async function gitVisibleFileStates(projectRoot, { includePath = () => true } = {}) {
  const files = (await visiblePaths(projectRoot)).filter(includePath);
  // Entries keep path order while a bounded batch of files is read at once.
  const states = new Map(files.map(file => [file, null]));
  for (let index = 0; index < files.length; index += STATE_BATCH) {
    await Promise.all(files.slice(index, index + STATE_BATCH).map(async file => states.set(file, await pathState(path.join(projectRoot, file)))));
  }
  return states;
}

/** Classifies opening behavior from cheap Git-visible paths and selected Stack state. */
export async function classifyProjectKind({ projectRoot } = {}) {
  const { kind } = await inspectProjectContent(projectRoot, { kindOnly: true });
  return kind === 'existing' ? 'existing' : 'new';
}
