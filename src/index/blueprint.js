import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { BLUEPRINT_PATH } from './paths.js';
import { normalizeSource } from './utils.js';

export const BLUEPRINT_SKELETON_SOURCE = '# Blueprint\n\n';

export function parseBlueprintSource(value, { requireDescription = false } = {}) {
  const source = normalizeSource(value);
  // Exactly one title, with nothing but blank lines before it.
  if (source.match(/^# Blueprint[ \t]*$/gmu)?.length !== 1
      || source.slice(0, source.search(/^# Blueprint[ \t]*$/mu)).trim()) {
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
  return { path: BLUEPRINT_PATH, source, description };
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
