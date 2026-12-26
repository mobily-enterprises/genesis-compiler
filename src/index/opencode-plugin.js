import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { inspectionRoot } from './git.js';
import { OPENCODE_PLUGIN_PATH } from './paths.js';
import { readRegularFile, writeFileAtomic } from './utils.js';

const OPENCODE_PLUGIN_SOURCE = new URL('../../plugins/opencode/project-guidance.js', import.meta.url);

async function existingSource(location) {
  try {
    return await readRegularFile(location);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return null;
    // A FIFO or link in the plugin's place holds no plugin of Genesis's: it reads as outdated, and installing
    // replaces it with the file itself.
    if (error?.code === 'FILE_NOT_REGULAR') return '';
    throw error;
  }
}

export async function installOpenCodePlugin({ projectRoot, rootMode = 'repository' } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'OpenCode plugin' });
  const location = path.join(root, OPENCODE_PLUGIN_PATH);
  const source = await readFile(OPENCODE_PLUGIN_SOURCE, 'utf8');
  if (await existingSource(location) === source) {
    return { status: 'unchanged', changedFiles: [] };
  }
  await writeFileAtomic(location, source);
  return { status: 'updated', changedFiles: [OPENCODE_PLUGIN_PATH] };
}

export async function inspectOpenCodePlugin({ projectRoot, rootMode = 'repository' } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'OpenCode plugin' });
  const current = await existingSource(path.join(root, OPENCODE_PLUGIN_PATH));
  const source = await readFile(OPENCODE_PLUGIN_SOURCE, 'utf8');
  return { status: current === source ? 'current' : current === null ? 'missing' : 'outdated' };
}
