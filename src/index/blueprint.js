import path from 'node:path';

import { GenesisError } from './errors.js';
import { scanMarkdownHeadings, normalizedMarkdownSection } from './markdown.js';
import { BLUEPRINT_PATH } from './program-paths.js';
import {
  normalizeSource,
  readRegularFileInside,
  sha256,
  textDecoder,
} from './utils.js';

export const BLUEPRINT_SKELETON_SOURCE = '# Blueprint\n\n';
const MAXIMUM_BLUEPRINT_BYTES = 1024 * 1024;

function invalidBlueprint(message, details = {}) {
  throw new GenesisError('BLUEPRINT_INVALID', message, {
    path: BLUEPRINT_PATH,
    ...details,
  });
}

export function parseBlueprintSource(value, { requireDescription = false } = {}) {
  const source = normalizeSource(value);
  const { headings, lines } = scanMarkdownHeadings(source);
  const titles = headings.filter((heading) => heading.level === 1);
  if (titles.length !== 1 || titles[0].name !== 'Blueprint') {
    invalidBlueprint('Blueprint must contain exactly one `# Blueprint` title.', {
      titles: titles.map(({ index, name }) => ({ line: index + 1, name })),
    });
  }
  const description = normalizedMarkdownSection(lines, {
    start: titles[0].index + 1,
    end: lines.length,
  });
  if (requireDescription && !description) {
    invalidBlueprint('Blueprint must contain the complete current product description after its title.');
  }
  return {
    path: BLUEPRINT_PATH,
    source,
    description,
    sourceHash: sha256(source),
  };
}

export async function readBlueprint(projectRoot, {
  required = false,
  requireDescription = false,
} = {}) {
  let content;
  try {
    content = await readRegularFileInside(
      path.resolve(projectRoot),
      BLUEPRINT_PATH,
      'BLUEPRINT_INVALID',
      MAXIMUM_BLUEPRINT_BYTES,
    );
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      if (!required) return null;
      throw new GenesisError(
        'BLUEPRINT_REQUIRED',
        `Blueprint does not exist: ${BLUEPRINT_PATH}`,
        { path: BLUEPRINT_PATH },
      );
    }
    throw error;
  }
  let source;
  try {
    source = textDecoder.decode(content);
  } catch (error) {
    throw new GenesisError(
      'BLUEPRINT_INVALID',
      'Blueprint must be valid UTF-8 text.',
      { path: BLUEPRINT_PATH, cause: error.message },
    );
  }
  return {
    ...parseBlueprintSource(source, { requireDescription }),
    contentHash: sha256(content),
  };
}
