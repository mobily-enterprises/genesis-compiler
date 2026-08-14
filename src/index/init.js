import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { BLUEPRINT_SKELETON_SOURCE } from './blueprint.js';
import { installCodexHooks } from './codex-hooks.js';
import { gitContext } from './git.js';
import { BLUEPRINT_PATH, PROGRAM_ROOT, STACK_PATH } from './paths.js';
import { EMPTY_STACK_SOURCE } from './stack.js';

async function createIfMissing(projectRoot, relativePath, source) {
  const location = path.join(projectRoot, relativePath);
  await mkdir(path.dirname(location), { recursive: true });
  try {
    await writeFile(location, source, { flag: 'wx', mode: 0o644 });
    return relativePath;
  } catch (error) {
    if (error?.code === 'EEXIST') return null;
    throw error;
  }
}

export async function initializeProject({ projectRoot } = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const created = (await Promise.all([
    createIfMissing(root, BLUEPRINT_PATH, BLUEPRINT_SKELETON_SOURCE),
    createIfMissing(root, STACK_PATH, EMPTY_STACK_SOURCE),
  ])).filter(Boolean);
  await mkdir(path.join(root, PROGRAM_ROOT), { recursive: true });
  const hooks = await installCodexHooks({ projectRoot: root });
  const changedFiles = [...created, ...hooks.changedFiles].sort();
  return {
    status: changedFiles.length > 0 ? 'updated' : 'unchanged',
    summary: changedFiles.length > 0
      ? 'Initialized Genesis and installed the project Codex hooks.'
      : 'Genesis and its project Codex hooks are already initialized.',
    changedFiles,
    guidance: [
      'Open Codex and use /hooks to review and trust the project hooks.',
      'Describe product intent in genesis/blueprint.md.',
      'Stack components are optional; add them with genesis stack add <piece...>.',
    ].join(' '),
  };
}
