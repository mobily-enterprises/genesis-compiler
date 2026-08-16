import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { GenesisError } from './errors.js';
import {
  normalizeStackPieceId,
  parseStackPieceSource,
} from './stack-piece.js';

const catalogRoot = fileURLToPath(new URL('../../stacks/pieces/', import.meta.url));
function builtinStackPiecePath(id) {
  return path.join(catalogRoot, `${id}.md`);
}

export async function readBuiltinStackCatalog() {
  let entries;
  try {
    entries = await readdir(catalogRoot, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      throw new GenesisError(
        'STACK_CATALOG_INVALID',
        'The installed Genesis package is missing its built-in stack catalog.',
        { catalogRoot },
      );
    }
    throw error;
  }

  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name)
    .sort();
  const pieces = await Promise.all(files.map(async (file) => {
    const id = normalizeStackPieceId(file.slice(0, -3));
    const source = await readFile(builtinStackPiecePath(id), 'utf8');
    return parseStackPieceSource(source, {
      expectedId: id,
      path: `builtin:${id}`,
    });
  }));
  const catalog = new Map();
  for (const piece of pieces) {
    if (catalog.has(piece.id)) {
      throw new GenesisError(
        'STACK_CATALOG_INVALID',
        `The built-in stack catalog contains duplicate piece ${piece.id}.`,
        { piece: piece.id },
      );
    }
    catalog.set(piece.id, piece);
  }
  return catalog;
}

export async function listBuiltinStackPieces() {
  return [...(await readBuiltinStackCatalog()).values()]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((piece) => ({
      id: piece.id,
      description: piece.description,
      guidance: piece.guidance,
      adoption: piece.adoption,
      requires: piece.requires,
      conflicts: piece.conflicts,
      cityExclusions: piece.cityExclusions,
      cityRegions: piece.cityRegions,
      indexers: piece.indexers,
      environmentDefaults: piece.environmentDefaults,
      launchTargets: piece.launchTargets.map(({ id }) => id),
      workspaceSetup: piece.workspaceSetupSteps,
      skill: piece.skill === null ? null : piece.skill.path,
      resources: piece.resources.map(({ id }) => id),
    }));
}
