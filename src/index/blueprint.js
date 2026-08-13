import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { BLUEPRINT_PATH } from './program-paths.js';
import { normalizeSource, sha256 } from './utils.js';

export const BLUEPRINT_SKELETON_SOURCE = '# Blueprint\n\n';

export function parseBlueprintSource(value, { requireDescription = false } = {}) {
  const source = normalizeSource(value);
  if (!/^# Blueprint[ \t]*$/mu.test(source)) {
    throw new GenesisError('BLUEPRINT_INVALID', 'Blueprint needs one `# Blueprint` title.', {
      path: BLUEPRINT_PATH,
    });
  }
  const description = source.replace(/^# Blueprint[ \t]*\n?/mu, '').trim();
  if (requireDescription && !description) {
    throw new GenesisError('BLUEPRINT_INVALID', 'Blueprint needs a product description.', {
      path: BLUEPRINT_PATH,
    });
  }
  return Object.freeze({ path: BLUEPRINT_PATH, source, description, sourceHash: sha256(source) });
}

export async function readBlueprint(projectRoot, { required = false, requireDescription = false } = {}) {
  try {
    return parseBlueprintSource(await readFile(path.join(projectRoot, BLUEPRINT_PATH), 'utf8'), {
      requireDescription,
    });
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code) && !required) return null;
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) {
      throw new GenesisError('BLUEPRINT_REQUIRED', `Blueprint does not exist: ${BLUEPRINT_PATH}.`);
    }
    throw error;
  }
}
