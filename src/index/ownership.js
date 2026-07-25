import path from 'node:path';

import { asDiagnostic, diagnostic, fail } from './errors.js';
import {
  ensureNoSymlink,
  listRegularFiles,
  normalizeRelative,
  pathState,
  readRegularFileInside,
  stableJson,
  targetDetails,
} from './utils.js';

const OWNERSHIP_ROOT = '.genesis/ownership';
const MANIFEST_KEYS = ['files', 'genesisFile', 'schemaVersion'];
const FILE_KEYS = ['path', 'role'];
const ROLES = new Set(['auxiliary', 'primary']);

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exactKeys(value, expected) {
  return plainObject(value)
    && JSON.stringify(Object.keys(value).sort()) === JSON.stringify(expected);
}

function strictProjectPath(value) {
  if (typeof value !== 'string' || value.length === 0) {
    fail('OWNERSHIP_PATH_INVALID', 'Ownership paths must be non-empty strings.', {
      path: value,
    });
  }
  if (
    value.includes('\\')
    || value.split('/').some((segment) => segment === '..' || segment === '.')
    || /[*?[\]{}]/u.test(value)
  ) {
    fail('OWNERSHIP_PATH_INVALID', `Ownership path is not exact and canonical: ${value}`, {
      path: value,
    });
  }
  const canonical = normalizeRelative(value);
  if (
    canonical !== value
    || canonical === '.git'
    || canonical.startsWith('.git/')
    || canonical === '.genesis'
    || canonical.startsWith('.genesis/')
    || canonical === 'genesis'
    || canonical.startsWith('genesis/')
  ) {
    fail('OWNERSHIP_PATH_INVALID', `Ownership path is not a managed implementation path: ${value}`, {
      path: value,
    });
  }
  return canonical;
}

export function ownershipPathFor(programPath) {
  const canonical = normalizeRelative(programPath);
  const target = targetDetails(canonical);
  if (!canonical.startsWith('genesis/') || !target.targetFile) {
    fail(
      'OWNERSHIP_PROGRAM_INVALID',
      `Ownership requires a target-bound Genesis module: ${programPath}`,
      { genesisFile: programPath },
    );
  }
  return `${OWNERSHIP_ROOT}/${canonical.slice('genesis/'.length)}.json`;
}

export function buildOwnershipManifest(programPath, auxiliaryPaths = []) {
  const canonicalProgram = normalizeRelative(programPath);
  const target = targetDetails(canonicalProgram);
  if (!target.targetFile) {
    fail(
      'OWNERSHIP_PROGRAM_INVALID',
      `Ownership requires a target-bound Genesis module: ${programPath}`,
      { genesisFile: programPath },
    );
  }
  const auxiliaries = [...new Set(auxiliaryPaths.map(strictProjectPath))].sort();
  if (auxiliaries.includes(target.targetFile)) {
    fail(
      'OWNERSHIP_PATH_DUPLICATE',
      `The primary implementation cannot also be an auxiliary: ${target.targetFile}`,
      { path: target.targetFile },
    );
  }
  return {
    schemaVersion: 1,
    genesisFile: canonicalProgram,
    files: [
      { path: target.targetFile, role: 'primary' },
      ...auxiliaries.map((file) => ({ path: file, role: 'auxiliary' })),
    ],
  };
}

export function serializeOwnershipManifest(programPath, auxiliaryPaths = []) {
  return stableJson(buildOwnershipManifest(programPath, auxiliaryPaths));
}

export function ownershipAuxiliaryPaths(ownership) {
  const value = ownership?.value || ownership;
  if (!value || !Array.isArray(value.files)) return [];
  return value.files
    .filter((entry) => entry.role === 'auxiliary')
    .map((entry) => entry.path)
    .sort();
}

export function pairOwnsImplementationPath(
  pair,
  file,
  auxiliaryPaths = [],
  { includeConventionalRoot = true } = {},
) {
  return file === pair.implementationPath
    || auxiliaryPaths.includes(file)
    || Boolean(
      includeConventionalRoot
      && pair.auxiliaryRoot
      && file.startsWith(pair.auxiliaryRoot),
    );
}

function parseManifestValue(value, manifestPath, expectedProgramPath) {
  if (!exactKeys(value, MANIFEST_KEYS) || value.schemaVersion !== 1) {
    fail(
      'OWNERSHIP_MANIFEST_MALFORMED',
      `Ownership manifest has an unsupported or malformed schema: ${manifestPath}`,
      { path: manifestPath },
    );
  }
  if (typeof value.genesisFile !== 'string') {
    fail(
      'OWNERSHIP_MANIFEST_MALFORMED',
      `Ownership manifest has no valid Genesis module path: ${manifestPath}`,
      { path: manifestPath },
    );
  }
  const canonicalProgram = normalizeRelative(value.genesisFile);
  if (
    canonicalProgram !== value.genesisFile
    || canonicalProgram !== expectedProgramPath
  ) {
    fail(
      'OWNERSHIP_MODULE_MISMATCH',
      `Ownership manifest does not identify its matching Genesis module: ${manifestPath}`,
      {
        path: manifestPath,
        expectedGenesisFile: expectedProgramPath,
        actualGenesisFile: value.genesisFile,
      },
    );
  }
  const target = targetDetails(canonicalProgram);
  if (!target.targetFile || !Array.isArray(value.files) || value.files.length === 0) {
    fail(
      'OWNERSHIP_MANIFEST_MALFORMED',
      `Ownership manifest has no target-bound file inventory: ${manifestPath}`,
      { path: manifestPath, genesisFile: canonicalProgram },
    );
  }
  const seen = new Set();
  const files = value.files.map((entry) => {
    if (
      !exactKeys(entry, FILE_KEYS)
      || typeof entry.path !== 'string'
      || !ROLES.has(entry.role)
    ) {
      fail(
        'OWNERSHIP_MANIFEST_MALFORMED',
        `Ownership manifest contains a malformed file entry: ${manifestPath}`,
        { path: manifestPath, entry },
      );
    }
    const file = strictProjectPath(entry.path);
    if (seen.has(file)) {
      fail(
        'OWNERSHIP_PATH_DUPLICATE',
        `Ownership manifest lists the same implementation path more than once: ${file}`,
        { path: file, manifestPath },
      );
    }
    seen.add(file);
    return { path: file, role: entry.role };
  });
  const primaries = files.filter((entry) => entry.role === 'primary');
  if (primaries.length !== 1 || primaries[0].path !== target.targetFile) {
    fail(
      'OWNERSHIP_PRIMARY_INVALID',
      `Ownership primary must be the mechanical counterpart ${target.targetFile}.`,
      {
        path: manifestPath,
        expectedPrimary: target.targetFile,
        actualPrimaries: primaries.map((entry) => entry.path),
      },
    );
  }
  return {
    schemaVersion: 1,
    genesisFile: canonicalProgram,
    files,
  };
}

async function parseManifestFile(projectRoot, manifestPath, expectedProgramPath) {
  let source;
  try {
    source = (
      await readRegularFileInside(
        projectRoot,
        manifestPath,
        'OWNERSHIP_PATH_SYMBOLIC',
        1024 * 1024,
      )
    ).toString('utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
  let value;
  try {
    value = JSON.parse(source);
  } catch (error) {
    fail(
      'OWNERSHIP_MANIFEST_MALFORMED',
      `Ownership manifest is not valid JSON: ${manifestPath}`,
      { path: manifestPath, cause: error.message },
    );
  }
  return {
    manifestPath,
    source,
    value: parseManifestValue(value, manifestPath, expectedProgramPath),
  };
}

export function readModuleOwnership(projectRoot, programPath) {
  return parseManifestFile(
    path.resolve(projectRoot),
    ownershipPathFor(programPath),
    normalizeRelative(programPath),
  );
}

async function auxiliaryFiles(root, auxiliaryRoot) {
  const files = [];
  for (const entry of await listRegularFiles(root, auxiliaryRoot)) {
    if (entry.symlink || entry.special) {
      fail(
        'OWNERSHIP_PATH_SYMBOLIC',
        `Owned auxiliary is not a regular file: ${entry.path}`,
        { path: entry.path },
      );
    }
    files.push(entry.path);
  }
  return files.sort();
}

export async function prepareOwnershipWrite({
  projectRoot,
  sourceRoot,
  pair,
  changedFiles = [],
  auxiliaryPaths = [],
}) {
  const relative = ownershipPathFor(pair.programPath);
  const existing = await readModuleOwnership(projectRoot, pair.programPath);
  let auxiliaries;
  if (existing) {
    auxiliaries = ownershipAuxiliaryPaths(existing);
    for (const file of changedFiles) {
      if (file.startsWith(pair.auxiliaryRoot)) auxiliaries.push(file);
    }
  } else {
    auxiliaries = await auxiliaryFiles(sourceRoot, pair.auxiliaryRoot);
  }
  auxiliaries.push(...auxiliaryPaths.map(strictProjectPath));
  auxiliaries = [...new Set(auxiliaries)].sort();
  for (const file of auxiliaries) {
    const state = await pathState(path.join(sourceRoot, file));
    if (!state.exists || state.symlink || state.special) {
      fail(
        'OWNERSHIP_FILE_MISSING',
        `Candidate ownership refers to a missing or invalid auxiliary: ${file}`,
        { path: file, genesisFile: pair.programPath },
      );
    }
  }
  const content = serializeOwnershipManifest(pair.programPath, auxiliaries);
  const expectedState = await pathState(path.join(projectRoot, relative));
  let observed = null;
  try {
    observed = (
      await readRegularFileInside(projectRoot, relative, 'OWNERSHIP_PATH_SYMBOLIC')
    ).toString('utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
  }
  return {
    relative,
    content,
    mode: 0o644,
    changed: observed !== content,
    expectedState,
  };
}

function recordDiagnostic(collection, programPath, value) {
  collection.all.push(value);
  if (!programPath) return;
  if (!collection.byProgram.has(programPath)) collection.byProgram.set(programPath, []);
  collection.byProgram.get(programPath).push(value);
}

export async function readOwnershipIndex(projectRoot, modules) {
  const root = path.resolve(projectRoot);
  const targetModules = modules.filter((module) => module.target.targetFile);
  const expectedByManifest = new Map(targetModules.map((module) => [
    ownershipPathFor(module.programPath),
    module,
  ]));
  const diagnostics = { all: [], byProgram: new Map() };
  const manifests = new Map();

  let discovered = [];
  try {
    await ensureNoSymlink(root, OWNERSHIP_ROOT, 'OWNERSHIP_PATH_SYMBOLIC');
    discovered = await listRegularFiles(root, OWNERSHIP_ROOT);
  } catch (error) {
    recordDiagnostic(diagnostics, null, asDiagnostic(error));
  }

  for (const entry of discovered) {
    const module = expectedByManifest.get(entry.path);
    if (entry.symlink || entry.special) {
      recordDiagnostic(
        diagnostics,
        module?.programPath,
        diagnostic(
          'OWNERSHIP_PATH_SYMBOLIC',
          `Ownership manifest is not a regular file: ${entry.path}`,
          undefined,
          { path: entry.path },
        ),
      );
      continue;
    }
    if (!entry.path.endsWith('.md.json')) {
      recordDiagnostic(
        diagnostics,
        null,
        diagnostic(
          'OWNERSHIP_MANIFEST_MALFORMED',
          `Unexpected file exists in the ownership tree: ${entry.path}`,
          undefined,
          { path: entry.path },
        ),
      );
      continue;
    }
    if (!module) {
      recordDiagnostic(
        diagnostics,
        null,
        diagnostic(
          'OWNERSHIP_MANIFEST_ORPHANED',
          `Ownership manifest has no matching Genesis module: ${entry.path}`,
          undefined,
          { path: entry.path },
        ),
      );
      continue;
    }
    try {
      const parsed = await parseManifestFile(root, entry.path, module.programPath);
      if (parsed) manifests.set(module.programPath, parsed);
    } catch (error) {
      recordDiagnostic(diagnostics, module.programPath, asDiagnostic(error));
    }
  }

  for (const module of targetModules) {
    if (manifests.has(module.programPath)) continue;
    const manifestPath = ownershipPathFor(module.programPath);
    if (discovered.some((entry) => entry.path === manifestPath)) continue;
    recordDiagnostic(
      diagnostics,
      module.programPath,
      diagnostic(
        'OWNERSHIP_MANIFEST_MISSING',
        `Genesis module has no ownership manifest: ${module.programPath}`,
        undefined,
        { genesisFile: module.programPath, path: manifestPath },
      ),
    );
  }

  const claims = new Map();
  for (const [programPath, parsed] of manifests) {
    for (const file of parsed.value.files) {
      if (!claims.has(file.path)) claims.set(file.path, []);
      claims.get(file.path).push({
        genesisFile: programPath,
        manifestPath: parsed.manifestPath,
        role: file.role,
      });
      let state;
      try {
        await ensureNoSymlink(root, file.path, 'OWNERSHIP_PATH_SYMBOLIC');
        state = await pathState(path.join(root, file.path));
      } catch (error) {
        recordDiagnostic(diagnostics, programPath, asDiagnostic(error));
        continue;
      }
      if (state.symlink || state.special) {
        recordDiagnostic(
          diagnostics,
          programPath,
          diagnostic(
            'OWNERSHIP_PATH_SYMBOLIC',
            `Owned implementation is not a regular file: ${file.path}`,
            undefined,
            { path: file.path },
          ),
        );
      } else if (!state.exists) {
        recordDiagnostic(
          diagnostics,
          programPath,
          diagnostic(
            'OWNERSHIP_FILE_MISSING',
            `Owned implementation file is missing: ${file.path}`,
            undefined,
            { path: file.path, genesisFile: programPath, role: file.role },
          ),
        );
      }
    }
  }

  for (const [file, owners] of claims) {
    if (owners.length < 2) continue;
    const value = diagnostic(
      'OWNERSHIP_CONFLICT',
      `Implementation file has more than one Genesis owner: ${file}`,
      undefined,
      { path: file, owners },
    );
    for (const owner of owners) recordDiagnostic(diagnostics, owner.genesisFile, value);
  }

  for (const entries of diagnostics.byProgram.values()) {
    entries.sort((left, right) => (
      left.code.localeCompare(right.code)
      || left.message.localeCompare(right.message)
    ));
  }
  diagnostics.all.sort((left, right) => (
    left.code.localeCompare(right.code)
    || left.message.localeCompare(right.message)
  ));

  return {
    claims,
    diagnostics: diagnostics.all,
    diagnosticsByProgram: diagnostics.byProgram,
    manifests,
  };
}
