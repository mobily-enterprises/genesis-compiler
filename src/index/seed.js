import path from 'node:path';

import { GenesisError } from './errors.js';
import { scanMarkdownHeadings, normalizedMarkdownSection } from './markdown.js';
import { SEED_PATH } from './program-paths.js';
import {
  normalizeSource,
  readRegularFileInside,
  sha256,
  textDecoder,
} from './utils.js';

export const SEED_SKELETON_SOURCE = '# Seed\n\n## Provided\n';
const MAXIMUM_SEED_BYTES = 1024 * 1024;

function invalidSeed(message, details = {}) {
  throw new GenesisError('SEED_INVALID', message, {
    path: SEED_PATH,
    ...details,
  });
}

export function parseSeedSource(value, { requireProvided = false } = {}) {
  const source = normalizeSource(value);
  const { headings, lines } = scanMarkdownHeadings(source);
  const titles = headings.filter((heading) => heading.level === 1);
  const sections = headings.filter((heading) => heading.level === 2);
  if (titles.length !== 1 || titles[0].name !== 'Seed') {
    invalidSeed('Seed must contain exactly one `# Seed` title.', {
      titles: titles.map(({ index, name }) => ({ line: index + 1, name })),
    });
  }
  const providedSections = sections.filter((heading) => heading.name === 'Provided');
  if (providedSections.length !== 1 || sections.length !== 1) {
    invalidSeed('Seed must contain exactly one `## Provided` section and no other peer sections.', {
      sections: sections.map(({ index, name }) => ({ line: index + 1, name })),
    });
  }
  if (titles[0].index > providedSections[0].index) {
    invalidSeed('The Seed title must precede `## Provided`.');
  }
  const heading = providedSections[0];
  const provided = normalizedMarkdownSection(lines, {
    start: heading.index + 1,
    end: lines.length,
  });
  if (requireProvided && !provided) {
    invalidSeed('Seed `## Provided` must contain the product request.');
  }
  return {
    path: SEED_PATH,
    source,
    provided,
    sourceHash: sha256(source),
  };
}

export async function readSeed(projectRoot, {
  required = false,
  requireProvided = false,
} = {}) {
  let content;
  try {
    content = await readRegularFileInside(
      path.resolve(projectRoot),
      SEED_PATH,
      'SEED_INVALID',
      MAXIMUM_SEED_BYTES,
    );
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      if (!required) return null;
      throw new GenesisError(
        'SEED_REQUIRED',
        `Seed does not exist: ${SEED_PATH}`,
        { path: SEED_PATH },
      );
    }
    throw error;
  }
  let source;
  try {
    source = textDecoder.decode(content);
  } catch (error) {
    throw new GenesisError(
      'SEED_INVALID',
      'Seed must be valid UTF-8 text.',
      { path: SEED_PATH, cause: error.message },
    );
  }
  return {
    ...parseSeedSource(source, { requireProvided }),
    contentHash: sha256(content),
  };
}
