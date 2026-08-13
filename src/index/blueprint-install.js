import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { BLUEPRINT_SKELETON_SOURCE } from './blueprint.js';
import { GenesisError } from './errors.js';
import { BLUEPRINT_PATH } from './paths.js';

export async function initializeBlueprintFile({ projectRoot }) {
  const root = path.resolve(projectRoot);
  const location = path.join(root, BLUEPRINT_PATH);
  try {
    const source = await readFile(location, 'utf8');
    if (source !== BLUEPRINT_SKELETON_SOURCE) {
      throw new GenesisError(
        'BLUEPRINT_ALREADY_EXISTS',
        `${BLUEPRINT_PATH} already exists; initialization never overwrites it.`,
        { path: BLUEPRINT_PATH },
      );
    }
    return {
      status: 'unchanged',
      summary: `${BLUEPRINT_PATH} already contains the empty Blueprint.`,
      blueprintPath: BLUEPRINT_PATH,
      changedFiles: [],
      guidance: 'Describe the product after the title, then generate work with genesis prompt.',
    };
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
  }
  await mkdir(path.dirname(location), { recursive: true });
  await writeFile(location, BLUEPRINT_SKELETON_SOURCE, { flag: 'wx' });
  return {
    status: 'updated',
    summary: `Created ${BLUEPRINT_PATH}.`,
    blueprintPath: BLUEPRINT_PATH,
    changedFiles: [BLUEPRINT_PATH],
    guidance: 'Describe the product after the title, then generate work with genesis prompt.',
  };
}
