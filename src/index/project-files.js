import path from 'node:path';

import { isProjectContentPath, OPENCODE_PLUGIN_PATH } from './paths.js';
import { runGit } from './process.js';
import { pathState } from './utils.js';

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

/** Hashable states for ordinary Git-visible files, excluding ignored output. */
export async function gitVisibleFileStates(projectRoot, { includePath = () => true } = {}) {
  const states = new Map();
  for (const file of (await visiblePaths(projectRoot)).filter(includePath)) {
    states.set(file, await pathState(path.join(projectRoot, file)));
  }
  return states;
}

/** Classifies opening behavior from cheap Git-visible paths and selected Stack state. */
export async function classifyProjectKind({ projectRoot, stackComponents = [] } = {}) {
  if (stackComponents.length > 0) return 'existing';
  const existing = (await visiblePaths(projectRoot)).some((file) => (
    isProjectContentPath(file)
    && file !== OPENCODE_PLUGIN_PATH
    && !file.split('/').includes('node_modules')
  ));
  return existing ? 'existing' : 'new';
}
