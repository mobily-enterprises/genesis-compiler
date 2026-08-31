import { createRequire } from 'node:module';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import {
  normalizeStackPieceId,
  parseStackPieceSource,
} from './stack-piece.js';

const require = createRequire(import.meta.url);
const PACKAGE_NAME = /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/u;
const FIRST_PARTY_STACK_PACKAGE = 'genesis-stack';

export function normalizeStackPackageName(value) {
  const name = String(value ?? '').trim();
  if (!PACKAGE_NAME.test(name)) {
    throw new GenesisError(
      'STACK_PACKAGE_INVALID',
      'Stack package names must be ordinary npm package names.',
      { package: value },
    );
  }
  return name;
}

async function packageDirectory(packageName, projectRoot) {
  const roots = [
    ...(projectRoot ? createRequire(path.join(projectRoot, 'package.json')).resolve.paths(packageName) || [] : []),
    ...(require.resolve.paths(packageName) || []),
  ];
  for (const modulesRoot of [...new Set(roots)]) {
    const manifest = path.join(modulesRoot, packageName, 'package.json');
    try {
      const value = JSON.parse(await readFile(manifest, 'utf8'));
      if (value?.name === packageName) return { directory: path.dirname(manifest), manifest: value };
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) {
        throw new GenesisError(
          'STACK_PACKAGE_INVALID',
          `Cannot read Stack package ${packageName}: ${error.message}.`,
          { package: packageName },
        );
      }
    }
  }
  throw new GenesisError(
    'STACK_PACKAGE_UNAVAILABLE',
    `Selected Stack package is unavailable: ${packageName}. Install it beside Genesis or in the project.`,
    { package: packageName },
  );
}

export async function installedFirstPartyStackPackages({ projectRoot } = {}) {
  try {
    await packageDirectory(FIRST_PARTY_STACK_PACKAGE, projectRoot);
    return [FIRST_PARTY_STACK_PACKAGE];
  } catch (error) {
    if (error?.code === 'STACK_PACKAGE_UNAVAILABLE') return [];
    throw error;
  }
}

async function readPieceDirectory(
  directory,
  sourcePrefix,
  stackPackage = null,
  stackPackageRoot = null,
) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) {
      throw new GenesisError(
        'STACK_CATALOG_INVALID',
        `Stack catalog is missing its pieces directory: ${sourcePrefix}.`,
        { directory, package: stackPackage },
      );
    }
    throw error;
  }
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name)
    .sort();
  if (files.length === 0) {
    throw new GenesisError(
      'STACK_CATALOG_INVALID',
      `Stack catalog contains no pieces: ${sourcePrefix}.`,
      { directory, package: stackPackage },
    );
  }
  return Promise.all(files.map(async (file) => {
    const id = normalizeStackPieceId(file.slice(0, -3));
    const source = await readFile(path.join(directory, file), 'utf8');
    const piece = parseStackPieceSource(source, { expectedId: id, path: `${sourcePrefix}:${id}` });
    return {
      ...piece,
      skill: piece.skill === null ? null : { ...piece.skill, resolveFrom: stackPackageRoot },
      stackPackage,
    };
  }));
}

async function readExternalStackPieces(packageName, projectRoot) {
  const resolved = await packageDirectory(packageName, projectRoot);
  const relative = resolved.manifest?.genesis?.stackPieces;
  if (
    typeof relative !== 'string'
    || !relative
    || relative.includes('\\')
    || path.isAbsolute(relative)
    || relative.split('/').some((part) => !part || ['.', '..'].includes(part))
  ) {
    throw new GenesisError(
      'STACK_PACKAGE_INVALID',
      `Stack package ${packageName} must declare one safe genesis.stackPieces directory.`,
      { package: packageName },
    );
  }
  return readPieceDirectory(
    path.join(resolved.directory, relative),
    `npm:${packageName}`,
    packageName,
    resolved.directory,
  );
}

export async function readStackCatalog({ projectRoot, stackPackages = [] } = {}) {
  const catalog = new Map();
  const packages = [...new Set(stackPackages.map(normalizeStackPackageName))].sort();
  for (const packageName of packages) {
    for (const piece of await readExternalStackPieces(packageName, projectRoot)) {
      const previous = catalog.get(piece.id);
      if (previous) {
        throw new GenesisError(
          'STACK_CATALOG_COLLISION',
          `Stack package ${packageName} collides with installed piece ${piece.id}.`,
          {
            piece: piece.id,
            packages: [previous.stackPackage || 'genesis-compiler', packageName],
          },
        );
      }
      catalog.set(piece.id, piece);
    }
  }
  return catalog;
}

export async function listStackCatalogPieces(options = {}) {
  return [...(await readStackCatalog(options)).values()]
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
      extensions: piece.extensions.map(({ name }) => name),
      skill: piece.skill === null ? null : piece.skill.path,
      stackPackage: piece.stackPackage,
      resources: piece.resources.map(({ id }) => id),
    }));
}
