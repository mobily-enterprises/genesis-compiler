import path from 'node:path';

import { fail } from './errors.js';
import { ownershipPathFor } from './ownership.js';
import { isOrdinaryProgramModulePath } from './program-paths.js';
import {
  conventionalAuxiliaryRoot,
  targetDescriptor,
} from './target-adapters.js';
import { normalizeRelative, targetDetails } from './utils.js';

export const REALIZATION_INDEX_PATH = '.genesis/index/realizations.json';

export function realizationProgramFile(value, fallback = null) {
  return value?.programFile || value?.genesisFile || fallback;
}

export function realizationEnvironment(value) {
  return value?.environment || 'project';
}

export function realizationPrimary(value) {
  const primaries = (value?.files || []).filter((entry) => entry.role === 'primary');
  return primaries.length === 1 ? primaries[0].path : null;
}

export function realizationAuxiliaries(value) {
  return (value?.files || [])
    .filter((entry) => entry.role === 'auxiliary')
    .map((entry) => entry.path)
    .sort();
}

export function realizationResources(value) {
  return (value?.files || [])
    .filter((entry) => entry.role === 'resource')
    .map((entry) => entry.path)
    .sort();
}

export function realizationIdentity(programPath, value) {
  const canonicalProgram = normalizeRelative(programPath);
  const primary = realizationPrimary(value);
  return {
    programFile: canonicalProgram,
    environment: realizationEnvironment(value),
    ...(value?.boundary === undefined ? {} : { boundary: value.boundary }),
    boundaryEvidence: (value?.boundaryEvidence || [])
      .filter(({ kind }) => kind !== 'legacy-binding')
      .map((entry) => structuredClone(entry)),
    publicSurfaces: structuredClone(value?.publicSurfaces || []),
    files: [
      ...(primary ? [{ path: primary, role: 'primary' }] : []),
      ...realizationAuxiliaries(value).map((file) => ({
        path: file,
        role: 'auxiliary',
      })),
      ...realizationResources(value).map((file) => ({
        path: file,
        role: 'resource',
      })),
    ],
  };
}

export function implicitRealization(programPath) {
  const canonical = normalizeRelative(programPath);
  const target = targetDetails(canonical);
  if (!target.targetFile) return null;
  return {
    schemaVersion: 0,
    programFile: canonical,
    environment: 'project',
    implicit: true,
    files: [{ path: target.targetFile, role: 'primary' }],
  };
}

export function pairFromRealization(
  projectRoot,
  programPath,
  value,
  { requireAdapter = true } = {},
) {
  const canonicalProgram = normalizeRelative(programPath);
  const declaredProgram = realizationProgramFile(value, canonicalProgram);
  if (declaredProgram !== canonicalProgram) {
    fail(
      'OWNERSHIP_MODULE_MISMATCH',
      `Realization does not identify its matching Program module: ${canonicalProgram}`,
      {
        expectedProgramFile: canonicalProgram,
        actualProgramFile: declaredProgram,
      },
    );
  }
  const implementationPath = realizationPrimary(value);
  if (!implementationPath) {
    fail(
      'OWNERSHIP_PRIMARY_INVALID',
      `Realization has no unique primary implementation: ${canonicalProgram}`,
      { programFile: canonicalProgram },
    );
  }
  const target = targetDescriptor(implementationPath, {
    required: requireAdapter,
  });
  const extension = path.posix.extname(implementationPath);
  return {
    projectRoot: path.resolve(projectRoot),
    programPath: canonicalProgram,
    implementationPath,
    auxiliaryRoot: conventionalAuxiliaryRoot(implementationPath),
    auxiliaryPaths: realizationAuxiliaries(value),
    resourcePaths: realizationResources(value),
    environment: realizationEnvironment(value),
    realizationPath: ownershipPathFor(canonicalProgram),
    realizationSchemaVersion: value.schemaVersion,
    targetKind: target?.kind || null,
    target: target || {
      adapter: null,
      extension: extension || null,
      kind: null,
      prompt: null,
      validation: null,
    },
  };
}

export function realizedModuleTarget(module, ownership) {
  if (!ownership) return module.target;
  const pair = pairFromRealization(
    '.',
    module.programPath,
    ownership,
    { requireAdapter: false },
  );
  return {
    targetFile: pair.implementationPath,
    targetKind: pair.targetKind || 'unavailable',
    auxiliaryRoot: pair.auxiliaryRoot,
    targetAdapter: pair.target.adapter,
  };
}

export function buildRealizationIndex(modules) {
  const records = [];
  const files = [];
  for (const module of modules) {
    if (!isOrdinaryProgramModulePath(module.programPath)) continue;
    const realization = module.ownership || implicitRealization(module.programPath);
    if (!realization) continue;
    const primary = realizationPrimary(realization);
    if (!primary) continue;
    const descriptor = targetDescriptor(primary);
    const programFile = module.programPath;
    const environment = realizationEnvironment(realization);
    const auxiliaryPaths = realizationAuxiliaries(realization);
    const resourcePaths = realizationResources(realization);
    records.push({
      programFile,
      environment,
      primary,
      auxiliaries: auxiliaryPaths,
      resources: resourcePaths,
      targetAdapter: descriptor?.adapter || null,
      bindingPath: ownershipPathFor(programFile),
      implicit: Boolean(realization.implicit),
    });
    files.push({
      path: primary,
      programFile,
      role: 'primary',
    });
    for (const auxiliary of auxiliaryPaths) {
      files.push({
        path: auxiliary,
        programFile,
        role: 'auxiliary',
      });
    }
    for (const resource of resourcePaths) {
      files.push({
        path: resource,
        programFile,
        role: 'resource',
      });
    }
  }
  records.sort((left, right) => left.programFile.localeCompare(right.programFile));
  files.sort((left, right) => (
    left.path.localeCompare(right.path)
    || left.programFile.localeCompare(right.programFile)
    || left.role.localeCompare(right.role)
  ));
  const hasResources = files.some(({ role }) => role === 'resource');
  return {
    schemaVersion: hasResources ? 3 : 2,
    modules: hasResources
      ? records
      : records.map(({ resources, ...record }) => record),
    files,
  };
}
