import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { gitContext } from './git.js';
import { writeFileAtomic } from './utils.js';

const OPENCODE_PLUGIN_PATH = '.opencode/plugins/genesis-project-guidance.js';
const OPENCODE_PLUGIN_SOURCE = new URL('../../plugins/opencode/project-guidance.js', import.meta.url);

async function existingSource(location) {
  try {
    return await readFile(location, 'utf8');
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return null;
    throw error;
  }
}

export async function installOpenCodePlugin({ projectRoot } = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const location = path.join(root, OPENCODE_PLUGIN_PATH);
  const source = await readFile(OPENCODE_PLUGIN_SOURCE, 'utf8');
  if (await existingSource(location) === source) {
    return { status: 'unchanged', changedFiles: [] };
  }
  await writeFileAtomic(location, source);
  return { status: 'updated', changedFiles: [OPENCODE_PLUGIN_PATH] };
}
