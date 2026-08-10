import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { installedAssetPath } from './assets.js';
import { GenesisError } from './errors.js';
import {
  normalizeStackPieceId,
  parseStackPieceSource,
} from './stack-piece.js';

const catalogRoot = fileURLToPath(new URL('../../stacks/pieces/', import.meta.url));
const namedPiecePaths = new Map([
  ['nodejs', installedAssetPath('nodejsStackPiece')],
  ['mysql', installedAssetPath('mysqlStackPiece')],
  ['jskit', installedAssetPath('jskitStackPiece')],
  ['jskit-mysql', installedAssetPath('jskitMysqlStackPiece')],
]);

function builtinStackPiecePath(id) {
  return namedPiecePaths.get(id) || path.join(catalogRoot, `${id}.md`);
}

export async function readBuiltinStackPiece(id) {
  const pieceId = normalizeStackPieceId(id, {
    code: 'STACK_PIECE_UNKNOWN',
  });
  const piecePath = builtinStackPiecePath(pieceId);
  let source;
  try {
    source = await readFile(piecePath, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
  return parseStackPieceSource(source, {
    expectedId: pieceId,
    path: `builtin:${pieceId}`,
    source: `builtin:${pieceId}`,
  });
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
      source: `builtin:${id}`,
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
    .sort((left, right) => (
      left.id < right.id ? -1 : left.id > right.id ? 1 : 0
    ))
    .map((piece) => ({
      id: piece.id,
      description: piece.description,
      requires: piece.requires,
      conflicts: piece.conflicts,
      agentSkill: piece.agentSkill,
      technologyProfile: piece.technologyProfile,
      substrateStrategy: piece.substrateStrategy,
      capabilities: piece.capabilities.map(({ id, version }) => ({
        id,
        version,
      })),
      semanticDefaults: piece.semanticDefaults.map(({ id }) => id),
      boundaryHarness: piece.boundaryHarness.map(({ kind }) => kind),
      sourceHash: piece.sourceHash,
    }));
}
