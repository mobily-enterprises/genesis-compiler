import path from 'node:path';

import { asDiagnostic, diagnostic, fail } from './errors.js';
import { analyzeProgramGraph, readProgramGraph } from './graph.js';
import {
  expectedProgramRevision,
  expectedProgramRevisionAtRoot,
} from './machine-provenance.js';
import { isOrdinaryProgramModulePath } from './program-paths.js';
import {
  httpRouteTemplateIsInFamily,
  normalizeHttpRouteMethod,
  normalizeHttpRoutePathTemplate,
} from './public-surface.js';
import { readTechnologyStack } from './stack.js';
import { inspectSubstrate, readSubstrateManifest } from './substrate.js';
import {
  ensureNoSymlink,
  listRegularFiles,
  normalizeRelative,
  pathState,
  readRegularFileInside,
  stableJson,
  targetDetails,
} from './utils.js';

export { bindingProvenance } from './machine-provenance.js';
export { expectedProgramRevision, expectedProgramRevisionAtRoot };

const OWNERSHIP_ROOT = '.genesis/ownership';
const VERSION_ONE_KEYS = ['files', 'genesisFile', 'schemaVersion'];
const VERSION_ONE_KEYS_WITH_BOUNDARY = ['boundary', ...VERSION_ONE_KEYS];
const VERSION_TWO_KEYS = [
  'boundaryEvidence',
  'files',
  'genesisFile',
  'schemaVersion',
];
const VERSION_TWO_KEYS_WITH_BOUNDARY = ['boundary', ...VERSION_TWO_KEYS];
const VERSION_THREE_KEYS = [
  'boundaryEvidence',
  'environment',
  'files',
  'programFile',
  'schemaVersion',
];
const VERSION_THREE_KEYS_WITH_BOUNDARY = ['boundary', ...VERSION_THREE_KEYS];
const VERSION_FOUR_KEYS = [
  'boundaryEvidence',
  'environment',
  'files',
  'programFile',
  'publicSurfaces',
  'schemaVersion',
];
const VERSION_FOUR_KEYS_WITH_BOUNDARY = ['boundary', ...VERSION_FOUR_KEYS];
const VERSION_FIVE_KEYS = [
  'boundaryEvidence',
  'environment',
  'files',
  'programFile',
  'programRevision',
  'publicSurfaces',
  'schemaVersion',
];
const VERSION_FIVE_KEYS_WITH_BOUNDARY = ['boundary', ...VERSION_FIVE_KEYS];
const FILE_KEYS = ['path', 'role'];
const VERSION_FIVE_FILE_KEYS = ['contentHash', 'mode', 'path', 'role'];
const PUBLIC_SURFACE_KEYS = ['identity', 'kind', 'provideIds'];
const ROLES = new Set(['auxiliary', 'primary']);
const BOUNDARIES = new Set(['external', 'shared']);
const PUBLIC_SURFACE_KINDS = new Set([
  'browser',
  'command',
  'document',
  'http',
  'package-export',
  'plugin',
]);
const ENVIRONMENT_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const HASH = /^sha256:[0-9a-f]{64}$/u;
const REGULAR_MODES = new Set([0o100644, 0o100755]);
const LEGACY_BINDING_EVIDENCE_REASON =
  'Preserved exact accepted schema-v1 boundary during provenance migration.';
const PROVIDE_ID = /^@\/(?!blueprint\.md#|stack\.md#|types\.md#)[a-z0-9][a-z0-9._/-]*\.md#[a-z0-9-]+$/u;
const BOUNDARY_EVIDENCE_KINDS = new Set([
  'command',
  'component',
  'document',
  'explicit-decision',
  'framework-entry',
  'package-export',
  'production-consumers',
  'program-contract',
  'route',
  'transport-client',
  'transport-server',
]);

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

function normalizedBoundaryEvidence(
  value,
  label = 'Ownership boundary evidence',
  { programPath = null } = {},
) {
  if (!Array.isArray(value)) {
    fail('OWNERSHIP_BOUNDARY_EVIDENCE_INVALID', `${label} must be an ordered list.`, {
      boundaryEvidence: value,
    });
  }
  return value.map((entry) => {
    if (entry?.kind === 'legacy-binding') {
      if (
        !exactKeys(entry, ['kind', 'reason', 'source'])
        || programPath === null
        || entry.source !== ownershipPathFor(programPath)
        || entry.reason !== LEGACY_BINDING_EVIDENCE_REASON
      ) {
        fail(
          'OWNERSHIP_BOUNDARY_EVIDENCE_INVALID',
          `${label} contains malformed legacy-binding evidence.`,
          { evidence: entry, programPath },
        );
      }
      return {
        kind: 'legacy-binding',
        source: entry.source,
        reason: entry.reason,
      };
    }
    const hasRouteFamily = exactKeys(
      entry,
      ['kind', 'method', 'provideIds', 'reason', 'resource', 'source', 'symbols'],
    );
    if (hasRouteFamily) {
      let method;
      let source;
      let resource;
      try {
        method = normalizeHttpRouteMethod(entry.method);
        source = normalizeHttpRoutePathTemplate(entry.source);
        resource = normalizeHttpRoutePathTemplate(entry.resource);
      } catch (error) {
        fail(
          'OWNERSHIP_BOUNDARY_EVIDENCE_INVALID',
          `${label} contains malformed route-family mechanics.`,
          { evidence: entry, cause: error.message },
        );
      }
      const symbols = Array.isArray(entry.symbols)
        ? [...entry.symbols].sort((left, right) => left.localeCompare(right))
        : [];
      const provideIds = Array.isArray(entry.provideIds)
        ? [...entry.provideIds].sort((left, right) => left.localeCompare(right))
        : [];
      if (
        entry.kind !== 'route'
        || !httpRouteTemplateIsInFamily(resource, source)
        || typeof entry.reason !== 'string'
        || entry.reason.trim().length === 0
        || symbols.length === 0
        || symbols.some((symbol) => (
          typeof symbol !== 'string'
          || symbol.length === 0
          || symbol.trim() !== symbol
        ))
        || new Set(symbols).size !== symbols.length
        || provideIds.length === 0
        || provideIds.some((provideId) => (
          typeof provideId !== 'string' || !PROVIDE_ID.test(provideId)
        ))
        || new Set(provideIds).size !== provideIds.length
      ) {
        fail(
          'OWNERSHIP_BOUNDARY_EVIDENCE_INVALID',
          `${label} contains a malformed route-family evidence record.`,
          { evidence: entry },
        );
      }
      return {
        kind: 'route',
        source,
        resource,
        method,
        provideIds,
        symbols,
        reason: entry.reason,
      };
    }
    const hasSymbols = exactKeys(entry, ['kind', 'reason', 'source', 'symbols']);
    const hasResource = exactKeys(entry, ['kind', 'reason', 'resource', 'source']);
    const hasResourceAndSymbols = exactKeys(
      entry,
      ['kind', 'reason', 'resource', 'source', 'symbols'],
    );
    if (
      (
        !exactKeys(entry, ['kind', 'reason', 'source'])
        && !hasSymbols
        && !hasResource
        && !hasResourceAndSymbols
      )
      || !BOUNDARY_EVIDENCE_KINDS.has(entry.kind)
      || typeof entry.source !== 'string'
      || entry.source.length === 0
      || entry.source.includes('\n')
      || (
        (hasResource || hasResourceAndSymbols)
        && (
          entry.kind !== 'route'
          || typeof entry.resource !== 'string'
          || entry.resource.length === 0
          || entry.resource.includes('\n')
        )
      )
      || (entry.kind === 'route' && hasResource && !hasResourceAndSymbols)
      || typeof entry.reason !== 'string'
      || entry.reason.trim().length === 0
      || (
        (entry.kind === 'transport-client' || entry.kind === 'transport-server')
        && !hasSymbols
        && !hasResourceAndSymbols
      )
      || (
        (hasSymbols || hasResourceAndSymbols)
        && (
          !Array.isArray(entry.symbols)
          || entry.symbols.length === 0
          || entry.symbols.some((symbol) => (
            typeof symbol !== 'string' || symbol.length === 0
          ))
          || new Set(entry.symbols).size !== entry.symbols.length
        )
      )
    ) {
      fail(
        'OWNERSHIP_BOUNDARY_EVIDENCE_INVALID',
        `${label} contains a malformed evidence record.`,
        { evidence: entry },
      );
    }
    return {
      kind: entry.kind,
      source: entry.source,
      ...((hasResource || hasResourceAndSymbols)
        ? { resource: entry.resource }
        : {}),
      ...((hasSymbols || hasResourceAndSymbols)
        ? { symbols: [...entry.symbols] }
        : {}),
      reason: entry.reason,
    };
  });
}

export function matchingRouteBoundaryEvidence({
  provider,
  providerSymbol,
}) {
  const providerValue = provider?.value || provider;
  return (providerValue?.boundaryEvidence || []).filter((entry) => (
    entry.kind === 'route'
    && entry.symbols?.includes(providerSymbol)
  ));
}

export function matchingTransportBoundaryEvidence({
  consumer,
  consumerSymbol,
  provider,
  providerProvideId = null,
  providerSymbol,
}) {
  const matchesSymbol = (entry, symbol) => {
    const normalized = symbol.replace(/\(\)$/u, '');
    return entry.symbols?.some(
      (candidate) => candidate.replace(/\(\)$/u, '') === normalized,
    );
  };
  const consumerValue = consumer?.value || consumer;
  const providerValue = provider?.value || provider;
  const clients = (consumerValue?.boundaryEvidence || []).filter((entry) => (
    entry.kind === 'transport-client'
    && matchesSymbol(entry, consumerSymbol)
  ));
  const servers = (providerValue?.boundaryEvidence || []).filter((entry) => (
    entry.kind === 'transport-server'
    && matchesSymbol(entry, providerSymbol)
  ));
  const matches = [];
  for (const client of clients) {
    for (const server of servers) {
      if (client.source !== server.source) continue;
      const publicSurfaces = (providerValue?.publicSurfaces || []).filter(
        (surface) => (
          surface.kind === 'http'
          && typeof providerProvideId === 'string'
          && surface.provideIds?.includes(providerProvideId)
        ),
      );
      matches.push({
        client,
        provider: server,
        resource: publicSurfaces.length === 1
          ? publicSurfaces[0].identity
          : client.source,
      });
    }
  }
  return matches;
}

export function ownershipPathFor(programPath) {
  const canonical = normalizeRelative(programPath);
  if (!isOrdinaryProgramModulePath(canonical)) {
    fail(
      'OWNERSHIP_PROGRAM_INVALID',
      `Ownership requires a realizable Genesis module: ${programPath}`,
      { genesisFile: programPath },
    );
  }
  return `${OWNERSHIP_ROOT}/${canonical.slice('genesis/'.length)}.json`;
}

export function legacyBindingBoundaryEvidence(programPath) {
  return [{
    kind: 'legacy-binding',
    source: ownershipPathFor(programPath),
    reason: LEGACY_BINDING_EVIDENCE_REASON,
  }];
}

function normalizedEnvironment(value, label = 'Realization environment') {
  if (typeof value !== 'string' || !ENVIRONMENT_ID.test(value)) {
    fail(
      'REALIZATION_ENVIRONMENT_INVALID',
      `${label} must be a stable lowercase project-local identifier.`,
      { environment: value },
    );
  }
  return value;
}

function normalizedPublicSurfaces(value, label = 'Ownership public surfaces') {
  if (!Array.isArray(value)) {
    fail('OWNERSHIP_PUBLIC_SURFACE_INVALID', `${label} must be an ordered list.`, {
      publicSurfaces: value,
    });
  }
  const surfaces = value.map((entry) => {
    if (
      !exactKeys(entry, PUBLIC_SURFACE_KEYS)
      || !PUBLIC_SURFACE_KINDS.has(entry.kind)
      || typeof entry.identity !== 'string'
      || !Array.isArray(entry.provideIds)
      || entry.provideIds.length === 0
    ) {
      fail('OWNERSHIP_PUBLIC_SURFACE_INVALID', `${label} contains a malformed surface.`, {
        surface: entry,
      });
    }
    let identity = entry.identity;
    try {
      if (entry.kind === 'browser' || entry.kind === 'document') {
        identity = normalizeHttpRoutePathTemplate(identity);
      } else if (entry.kind === 'http') {
        const match = /^(\S+)\s+(.+)$/u.exec(identity);
        if (!match) throw new Error('Expected METHOD /path.');
        identity = `${normalizeHttpRouteMethod(match[1])} ${
          normalizeHttpRoutePathTemplate(match[2])
        }`;
      } else if (
        !identity
        || identity !== identity.trim()
        || /[\u0000-\u001f\u007f]/u.test(identity)
      ) {
        throw new Error('Expected one canonical public identity.');
      }
    } catch (error) {
      fail('OWNERSHIP_PUBLIC_SURFACE_INVALID', `${label} contains a malformed identity.`, {
        surface: entry,
        cause: error.message,
      });
    }
    const provideIds = [...entry.provideIds].sort();
    if (
      provideIds.some((provideId) => (
        typeof provideId !== 'string' || !PROVIDE_ID.test(provideId)
      ))
      || new Set(provideIds).size !== provideIds.length
    ) {
      fail('OWNERSHIP_PUBLIC_SURFACE_INVALID', `${label} contains malformed Provide ids.`, {
        surface: entry,
      });
    }
    return { kind: entry.kind, identity, provideIds };
  }).sort((left, right) => (
    left.kind.localeCompare(right.kind)
    || left.identity.localeCompare(right.identity)
    || left.provideIds.join('\0').localeCompare(right.provideIds.join('\0'))
  ));
  const duplicate = surfaces.find((surface, index) => (
    index > 0
    && surface.kind === surfaces[index - 1].kind
    && surface.identity === surfaces[index - 1].identity
  ));
  if (duplicate) {
    fail('OWNERSHIP_PUBLIC_SURFACE_INVALID', `${label} repeats a public identity.`, {
      kind: duplicate.kind,
      identity: duplicate.identity,
    });
  }
  return surfaces;
}

function normalizedFileProvenance(value, expectedPaths) {
  if (!Array.isArray(value)) {
    fail(
      'OWNERSHIP_PROVENANCE_INVALID',
      'Version-five ownership requires exact Machine-file provenance.',
    );
  }
  const byPath = new Map();
  for (const entry of value) {
    if (
      !exactKeys(entry, ['contentHash', 'mode', 'path'])
      || typeof entry.path !== 'string'
      || typeof entry.contentHash !== 'string'
      || !HASH.test(entry.contentHash)
      || !REGULAR_MODES.has(entry.mode)
    ) {
      fail(
        'OWNERSHIP_PROVENANCE_INVALID',
        'Machine-file provenance must contain one canonical path, SHA-256 hash, and regular mode.',
        { entry },
      );
    }
    const file = strictProjectPath(entry.path);
    if (byPath.has(file)) {
      fail('OWNERSHIP_PROVENANCE_INVALID', 'Machine-file provenance repeats a path.', {
        path: file,
      });
    }
    byPath.set(file, {
      path: file,
      contentHash: entry.contentHash,
      mode: entry.mode,
    });
  }
  const expected = [...expectedPaths].sort();
  const observed = [...byPath.keys()].sort();
  if (stableJson(expected) !== stableJson(observed)) {
    fail(
      'OWNERSHIP_PROVENANCE_INVALID',
      'Machine-file provenance must cover exactly the bound primary and auxiliaries.',
      { expected, observed },
    );
  }
  return byPath;
}

export function buildOwnershipManifest(
  programPath,
  auxiliaryPaths = [],
  options = {},
) {
  const {
    boundary = null,
    boundaryEvidence = [],
    environment = 'project',
    fileProvenance = null,
    primaryPath = null,
    programRevision = null,
  } = options;
  const hasProvenance = programRevision !== null || fileProvenance !== null;
  if (
    hasProvenance
    && (
      typeof programRevision !== 'string'
      || !HASH.test(programRevision)
      || fileProvenance === null
    )
  ) {
    fail(
      'OWNERSHIP_PROVENANCE_INVALID',
      'Version-five ownership requires one Program revision and complete Machine-file provenance.',
      { programRevision },
    );
  }
  const hasPublicSurfaces = Object.hasOwn(options, 'publicSurfaces') || hasProvenance;
  const canonicalProgram = normalizeRelative(programPath);
  const target = targetDetails(canonicalProgram);
  if (!isOrdinaryProgramModulePath(canonicalProgram)) {
    fail(
      'OWNERSHIP_PROGRAM_INVALID',
      `Ownership requires a realizable Genesis module: ${programPath}`,
      { genesisFile: programPath },
    );
  }
  const primary = primaryPath === null
    ? target.targetFile
    : strictProjectPath(primaryPath);
  if (!primary) {
    fail(
      'REALIZATION_PRIMARY_REQUIRED',
      `Neutral Program requires an explicit primary realization: ${canonicalProgram}`,
      { programFile: canonicalProgram },
    );
  }
  const selectedEnvironment = normalizedEnvironment(environment);
  const auxiliaries = [...new Set(auxiliaryPaths.map(strictProjectPath))].sort();
  if (auxiliaries.includes(primary)) {
    fail(
      'OWNERSHIP_PATH_DUPLICATE',
      `The primary implementation cannot also be an auxiliary: ${primary}`,
      { path: primary },
    );
  }
  if (boundary !== null && !BOUNDARIES.has(boundary)) {
    fail('OWNERSHIP_BOUNDARY_INVALID', `Ownership boundary is invalid: ${boundary}`, {
      boundary,
      genesisFile: canonicalProgram,
    });
  }
  const evidence = normalizedBoundaryEvidence(boundaryEvidence, undefined, {
    programPath: canonicalProgram,
  });
  const publicSurfaces = hasPublicSurfaces
    ? normalizedPublicSurfaces(
      Object.hasOwn(options, 'publicSurfaces') ? options.publicSurfaces : [],
    )
    : null;
  if (boundary !== null && evidence.length === 0) {
    fail(
      'OWNERSHIP_BOUNDARY_EVIDENCE_REQUIRED',
      `Ownership boundary ${boundary} requires reviewed evidence: ${canonicalProgram}`,
      { boundary, genesisFile: canonicalProgram },
    );
  }
  const provenanceByPath = hasProvenance
    ? normalizedFileProvenance(fileProvenance, [primary, ...auxiliaries])
    : null;
  const ownershipFile = (file, role) => ({
    path: file,
    role,
    ...(hasProvenance ? {
      contentHash: provenanceByPath.get(file).contentHash,
      mode: provenanceByPath.get(file).mode,
    } : {}),
  });
  return {
    schemaVersion: hasProvenance ? 5 : hasPublicSurfaces ? 4 : 3,
    programFile: canonicalProgram,
    environment: selectedEnvironment,
    ...(hasProvenance ? { programRevision } : {}),
    ...(boundary === null ? {} : { boundary }),
    boundaryEvidence: evidence,
    ...(hasPublicSurfaces ? { publicSurfaces } : {}),
    files: [
      ownershipFile(primary, 'primary'),
      ...auxiliaries.map((file) => ownershipFile(file, 'auxiliary')),
    ],
  };
}

export function serializeOwnershipManifest(programPath, auxiliaryPaths = [], options = {}) {
  return stableJson(buildOwnershipManifest(programPath, auxiliaryPaths, options));
}

export function ownershipAuxiliaryPaths(ownership) {
  const value = ownership?.value || ownership;
  if (!value || !Array.isArray(value.files)) return [];
  return value.files
    .filter((entry) => entry.role === 'auxiliary')
    .map((entry) => entry.path)
    .sort();
}

/**
 * Selects a strong path-local Program owner for a generated auxiliary.
 * Ambiguous shared locations deliberately return null so callers retain their
 * established fallback instead of guessing ownership from content.
 */
export function preferredAuxiliaryOwner(modules, auxiliaryPath) {
  const candidates = modules
    .filter(({ primary, programPath }) => {
      if (
        typeof primary !== 'string'
        || typeof programPath !== 'string'
        || auxiliaryPath === primary
      ) return false;
      const directory = path.posix.dirname(primary);
      if (!auxiliaryPath.startsWith(`${directory}/`)) return false;
      const relative = path.posix.relative(directory, auxiliaryPath);
      if (!relative.includes('/')) return true;
      return relative.split('/')[0]
        === path.posix.basename(primary, path.posix.extname(primary));
    })
    .map((module) => ({
      ...module,
      directory: path.posix.dirname(module.primary),
    }));
  if (candidates.length === 0) return null;
  const longest = Math.max(...candidates.map(({ directory }) => directory.length));
  const nearest = candidates.filter(({ directory }) => directory.length === longest);
  if (nearest.length === 1) return nearest[0].programPath;
  const firstAuxiliarySegment = path.posix.relative(
    nearest[0].directory,
    auxiliaryPath,
  ).split('/')[0];
  const stemMatches = nearest.filter(({ primary }) => (
    path.posix.basename(primary, path.posix.extname(primary))
    === firstAuxiliarySegment
  ));
  if (stemMatches.length === 1) return stemMatches[0].programPath;
  const indexes = nearest.filter(({ primary }) => (
    /^index\.[^/]+$/u.test(path.posix.basename(primary))
  ));
  if (indexes.length === 1) return indexes[0].programPath;
  return null;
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
  const versionOneBoundary = exactKeys(value, VERSION_ONE_KEYS_WITH_BOUNDARY);
  const versionOne = exactKeys(value, VERSION_ONE_KEYS) || versionOneBoundary;
  const versionTwoBoundary = exactKeys(value, VERSION_TWO_KEYS_WITH_BOUNDARY);
  const versionTwo = exactKeys(value, VERSION_TWO_KEYS) || versionTwoBoundary;
  const versionThreeBoundary = exactKeys(value, VERSION_THREE_KEYS_WITH_BOUNDARY);
  const versionThree = exactKeys(value, VERSION_THREE_KEYS) || versionThreeBoundary;
  const versionFourBoundary = exactKeys(value, VERSION_FOUR_KEYS_WITH_BOUNDARY);
  const versionFour = exactKeys(value, VERSION_FOUR_KEYS) || versionFourBoundary;
  const versionFiveBoundary = exactKeys(value, VERSION_FIVE_KEYS_WITH_BOUNDARY);
  const versionFive = exactKeys(value, VERSION_FIVE_KEYS) || versionFiveBoundary;
  const explicit = versionThree || versionFour || versionFive;
  if (
    (!versionOne && !versionTwo && !versionThree && !versionFour && !versionFive)
    || (versionOne && value.schemaVersion !== 1)
    || (versionTwo && value.schemaVersion !== 2)
    || (versionThree && value.schemaVersion !== 3)
    || (versionFour && value.schemaVersion !== 4)
    || (versionFive && value.schemaVersion !== 5)
    || (
      (
        versionOneBoundary
        || versionTwoBoundary
        || versionThreeBoundary
        || versionFourBoundary
        || versionFiveBoundary
      )
      && !BOUNDARIES.has(value.boundary)
    )
  ) {
    fail(
      'OWNERSHIP_MANIFEST_MALFORMED',
      `Ownership manifest has an unsupported or malformed schema: ${manifestPath}`,
      { path: manifestPath },
    );
  }
  const publicSurfaces = versionFour || versionFive
    ? normalizedPublicSurfaces(value.publicSurfaces, `Ownership public surfaces in ${manifestPath}`)
    : null;
  if (versionFive && (typeof value.programRevision !== 'string' || !HASH.test(value.programRevision))) {
    fail(
      'OWNERSHIP_PROVENANCE_INVALID',
      `Version-five ownership has no valid Program revision: ${manifestPath}`,
      { path: manifestPath, programRevision: value.programRevision },
    );
  }
  const declaredProgram = explicit ? value.programFile : value.genesisFile;
  if (typeof declaredProgram !== 'string') {
    fail(
      'OWNERSHIP_MANIFEST_MALFORMED',
      `Ownership manifest has no valid Genesis module path: ${manifestPath}`,
      { path: manifestPath },
    );
  }
  const canonicalProgram = normalizeRelative(declaredProgram);
  if (
    canonicalProgram !== declaredProgram
    || canonicalProgram !== expectedProgramPath
  ) {
    fail(
      'OWNERSHIP_MODULE_MISMATCH',
      `Ownership manifest does not identify its matching Genesis module: ${manifestPath}`,
      {
        path: manifestPath,
        expectedGenesisFile: expectedProgramPath,
        actualGenesisFile: declaredProgram,
      },
    );
  }
  const boundaryEvidence = versionTwo || explicit
    ? normalizedBoundaryEvidence(
      value.boundaryEvidence,
      `Ownership boundary evidence in ${manifestPath}`,
      { programPath: canonicalProgram },
    )
    : [];
  if (
    (versionTwoBoundary || versionThreeBoundary || versionFourBoundary || versionFiveBoundary)
    && boundaryEvidence.length === 0
  ) {
    fail(
      'OWNERSHIP_BOUNDARY_EVIDENCE_REQUIRED',
      `Ownership boundary requires evidence: ${manifestPath}`,
      { path: manifestPath, boundary: value.boundary },
    );
  }
  const target = targetDetails(canonicalProgram);
  if (
    (!explicit && !target.targetFile)
    || !Array.isArray(value.files)
    || value.files.length === 0
  ) {
    fail(
      'OWNERSHIP_MANIFEST_MALFORMED',
      `Ownership manifest has no target-bound file inventory: ${manifestPath}`,
      { path: manifestPath, genesisFile: canonicalProgram },
    );
  }
  const seen = new Set();
  const files = value.files.map((entry) => {
    if (
      !exactKeys(entry, versionFive ? VERSION_FIVE_FILE_KEYS : FILE_KEYS)
      || typeof entry.path !== 'string'
      || !ROLES.has(entry.role)
      || (
        versionFive
        && (
          typeof entry.contentHash !== 'string'
          || !HASH.test(entry.contentHash)
          || !REGULAR_MODES.has(entry.mode)
        )
      )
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
    return {
      path: file,
      role: entry.role,
      ...(versionFive ? {
        contentHash: entry.contentHash,
        mode: entry.mode,
      } : {}),
    };
  });
  const primaries = files.filter((entry) => entry.role === 'primary');
  if (
    primaries.length !== 1
    || (!explicit && primaries[0].path !== target.targetFile)
  ) {
    fail(
      'OWNERSHIP_PRIMARY_INVALID',
      explicit
        ? 'A realization must contain exactly one primary implementation.'
        : `Ownership primary must be the mechanical counterpart ${target.targetFile}.`,
      {
        path: manifestPath,
        expectedPrimary: target.targetFile,
        actualPrimaries: primaries.map((entry) => entry.path),
      },
    );
  }
  const environment = explicit
    ? normalizedEnvironment(
      value.environment,
      `Realization environment in ${manifestPath}`,
    )
    : 'project';
  return {
    schemaVersion: value.schemaVersion,
    ...(explicit
      ? { programFile: canonicalProgram, environment }
      : { genesisFile: canonicalProgram }),
    ...((
      versionOneBoundary
      || versionTwoBoundary
      || versionThreeBoundary
      || versionFourBoundary
      || versionFiveBoundary
    )
      ? { boundary: value.boundary }
      : {}),
    ...((versionTwo || explicit) ? { boundaryEvidence } : {}),
    ...((versionFour || versionFive) ? { publicSurfaces } : {}),
    ...(versionFive ? { programRevision: value.programRevision } : {}),
    files,
  };
}

export function migrateOwnershipManifest(
  value,
  {
    environment = 'project',
    expectedProgramPath = value?.programFile || value?.genesisFile,
    manifestPath = '<ownership-manifest>',
  } = {},
) {
  const parsed = parseManifestValue(value, manifestPath, expectedProgramPath);
  if ([3, 4, 5].includes(parsed.schemaVersion)) {
    return buildOwnershipManifest(
      parsed.programFile,
      ownershipAuxiliaryPaths(parsed),
      {
        boundary: parsed.boundary || null,
        boundaryEvidence: parsed.boundaryEvidence || [],
        environment: parsed.environment,
        primaryPath: parsed.files.find((entry) => entry.role === 'primary').path,
        ...([4, 5].includes(parsed.schemaVersion)
          ? { publicSurfaces: parsed.publicSurfaces }
          : {}),
        ...(parsed.schemaVersion === 5 ? {
          programRevision: parsed.programRevision,
          fileProvenance: parsed.files.map(({ path: file, contentHash, mode }) => ({
            path: file,
            contentHash,
            mode,
          })),
        } : {}),
      },
    );
  }
  if (parsed.boundary && (parsed.boundaryEvidence || []).length === 0) {
    fail(
      'REALIZATION_MIGRATION_REVIEW_REQUIRED',
      `Legacy ownership boundary requires reviewed evidence before migration: ${manifestPath}`,
      { path: manifestPath, boundary: parsed.boundary },
    );
  }
  return buildOwnershipManifest(
    parsed.genesisFile,
    ownershipAuxiliaryPaths(parsed),
    {
      boundary: parsed.boundary || null,
      boundaryEvidence: parsed.boundaryEvidence || [],
      environment,
      primaryPath: parsed.files.find((entry) => entry.role === 'primary').path,
    },
  );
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
  return {
    manifestPath,
    source,
    value: parseOwnershipManifestSource(source, manifestPath, expectedProgramPath),
  };
}

export function parseOwnershipManifestSource(source, manifestPath, expectedProgramPath) {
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
  return parseManifestValue(value, manifestPath, expectedProgramPath);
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

export async function captureOwnershipFileProvenance(sourceRoot, files) {
  const values = [];
  for (const file of [...new Set(files.map(strictProjectPath))].sort()) {
    const state = await pathState(path.join(sourceRoot, file));
    if (
      !state.exists
      || state.symlink
      || state.special
      || typeof state.hash !== 'string'
      || !HASH.test(state.hash)
      || !REGULAR_MODES.has(state.mode)
    ) {
      fail(
        'OWNERSHIP_FILE_MISSING',
        `Candidate ownership refers to a missing or invalid Machine file: ${file}`,
        { path: file },
      );
    }
    values.push({ path: file, contentHash: state.hash, mode: state.mode });
  }
  return values;
}

async function expectedRevisionAtRoot({
  environment,
  programPath,
  sourceRoot,
}) {
  const [modules, stack] = await Promise.all([
    readProgramGraph(sourceRoot),
    readTechnologyStack(sourceRoot, { required: false }),
  ]);
  const analysis = await analyzeProgramGraph(sourceRoot, modules, {
    realizationEvidence: false,
  });
  return expectedProgramRevisionAtRoot({
    analysis,
    environment,
    modules,
    programPath,
    projectRoot: sourceRoot,
    stack,
  });
}

export async function assertOwnershipFilesOutsideSubstrate(
  sourceRoot,
  files,
  {
    stack = undefined,
    substrateStrategies = null,
  } = {},
) {
  const substrate = await readSubstrateManifest(sourceRoot);
  const substratePaths = new Set(
    (substrate?.value.files || []).map(({ path: file }) => file),
  );
  const overlap = files.find((file) => substratePaths.has(file));
  if (overlap) {
    fail(
      'SUBSTRATE_OWNERSHIP_OVERLAP',
      'A path cannot be both Program-owned and stack-managed substrate.',
      { path: overlap },
    );
  }
  const selectedStack = stack === undefined
    ? await readTechnologyStack(sourceRoot, { required: false })
    : stack;
  const inspected = await inspectSubstrate({
    operation: 'ownership-write',
    projectRoot: sourceRoot,
    stack: selectedStack,
    substrateStrategies,
  });
  for (const { path: file } of inspected.inventory?.files || []) {
    substratePaths.add(file);
  }
  const liveOverlap = files.find((file) => substratePaths.has(file));
  if (liveOverlap) {
    fail(
      'SUBSTRATE_OWNERSHIP_OVERLAP',
      'A path cannot be both Program-owned and stack-managed substrate.',
      {
        path: liveOverlap,
        strategy: inspected.selection?.strategy || null,
      },
    );
  }
}

export async function prepareOwnershipWrite({
  projectRoot,
  sourceRoot,
  pair,
  changedFiles = [],
  auxiliaryPaths = [],
  boundary = null,
  boundaryEvidence = [],
  discoverConventionalAuxiliaries = true,
  preserveExistingAuxiliaries = true,
  publicSurfaces = undefined,
}) {
  const relative = ownershipPathFor(pair.programPath);
  const existing = await readModuleOwnership(projectRoot, pair.programPath);
  let auxiliaries;
  if (
    existing
    && discoverConventionalAuxiliaries
    && preserveExistingAuxiliaries
  ) {
    auxiliaries = ownershipAuxiliaryPaths(existing);
    for (const file of changedFiles) {
      if (file.startsWith(pair.auxiliaryRoot)) auxiliaries.push(file);
    }
  } else if (discoverConventionalAuxiliaries) {
    auxiliaries = await auxiliaryFiles(sourceRoot, pair.auxiliaryRoot);
  } else {
    auxiliaries = [];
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
  const selectedBoundary = discoverConventionalAuxiliaries
    ? existing?.value.boundary || boundary
    : boundary;
  let selectedEvidence = boundaryEvidence.length > 0
    ? boundaryEvidence
    : existing?.value.boundaryEvidence || [];
  const selectedPublicSurfaces = publicSurfaces === undefined
    ? existing?.value.publicSurfaces
    : publicSurfaces;
  const acceptedLegacyBoundary = existing?.value.schemaVersion === 1
    && Boolean(existing.value.boundary)
    && selectedBoundary === existing.value.boundary
    && selectedEvidence.length === 0
    && JSON.stringify(auxiliaries) === JSON.stringify(
      ownershipAuxiliaryPaths(existing),
  );
  if (acceptedLegacyBoundary) {
    selectedEvidence = legacyBindingBoundaryEvidence(pair.programPath);
  }
  const ownedFiles = [pair.implementationPath, ...auxiliaries];
  await assertOwnershipFilesOutsideSubstrate(sourceRoot, ownedFiles);
  const environment = pair.environment || existing?.value.environment || 'project';
  const [programRevision, fileProvenance] = await Promise.all([
    expectedRevisionAtRoot({
      environment,
      programPath: pair.programPath,
      sourceRoot,
    }),
    captureOwnershipFileProvenance(sourceRoot, ownedFiles),
  ]);
  const content = serializeOwnershipManifest(pair.programPath, auxiliaries, {
    boundary: selectedBoundary,
    boundaryEvidence: selectedEvidence,
    environment,
    primaryPath: pair.implementationPath,
    publicSurfaces: selectedPublicSurfaces ?? [],
    programRevision,
    fileProvenance,
  });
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

export async function readOwnershipIndex(
  projectRoot,
  modules,
  { ignoredPaths = new Set(), reportMissing = true } = {},
) {
  const root = path.resolve(projectRoot);
  const realizableModules = modules.filter((module) => (
    isOrdinaryProgramModulePath(module.programPath)
  ));
  const expectedByManifest = new Map(realizableModules.map((module) => [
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
    if (ignoredPaths.has(entry.path)) continue;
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

  for (const module of realizableModules) {
    if (manifests.has(module.programPath)) continue;
    const manifestPath = ownershipPathFor(module.programPath);
    if (discovered.some((entry) => entry.path === manifestPath)) continue;
    if (!reportMissing) continue;
    recordDiagnostic(
      diagnostics,
      module.programPath,
      diagnostic(
        module.target.targetFile ? 'OWNERSHIP_MANIFEST_MISSING' : 'REALIZATION_MISSING',
        module.target.targetFile
          ? `Genesis module has no ownership manifest: ${module.programPath}`
          : `Neutral Program module has no realization binding: ${module.programPath}`,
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
        programFile: programPath,
        environment: parsed.value.environment || 'project',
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
