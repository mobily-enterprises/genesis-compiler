import { randomBytes } from 'node:crypto';
import {
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import {
  createCandidate,
  inspectCandidateWrites,
  removeCandidate,
} from './candidate.js';
import { parseBlueprintSource, readBlueprint } from './blueprint.js';
import { readInstalledAsset } from './assets.js';
import {
  finalArtifactDependencyConflicts,
  plannedProgramProviders,
  plannedSourceEnvironmentConflicts,
} from './conversion-contract.js';
import {
  deriveOrphanedOwnershipRetirements,
} from './conversion-orphaned-ownership.js';
import { GenesisError, asDiagnostic, fail } from './errors.js';
import { stackDeclaresIndivisibleGeneratedValueBundle } from './graph.js';
import {
  assertConversionPlannerInputWithinLimit,
  invokeRunner,
} from './runner.js';
import {
  BLUEPRINT_PATH,
  isOrdinaryProgramModulePath,
} from './program-paths.js';
import { PROGRAM_RECEIPT_PATH } from './program-receipt.js';
import {
  normalizeFileDocumentIdentity,
  normalizeHttpRouteMethod,
  normalizeHttpRoutePathTemplate,
} from './public-surface.js';
import { technologyStackContext } from './stack.js';
import {
  conventionalAuxiliaryRoot,
  targetDescriptor,
} from './target-adapters.js';
import {
  isNonArrayObject as plainObject,
  normalizeRelative,
  readRegularFileInside,
  sha256,
  stableJson,
} from './utils.js';

const PROPOSAL_PATH = '.genesis/conversion-proposal.json';
const PLAN_VERSION = 6;
const PROPOSAL_VERSION = 5;
const PLANNER_RUN_VERSION = 1;
const PLANNER_CONTEXT_VERSION = 7;
const PUBLIC_BOUNDARY_KINDS = new Set([
  'command',
  'component',
  'document',
  'library',
  'plugin',
  'service',
]);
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
const ANCHOR_EXPANSION_DISPOSITIONS = new Set([
  'final-artifact',
  'owned-implementation',
  'retained-evidence',
  'test-migration',
]);
const ANCHOR_EVIDENCE_KINDS = new Set([
  'compilation-hint',
  'program-contract',
  'project-record',
  'source-edge',
  'stack-guidance',
]);
const PUBLIC_SURFACE_KINDS = new Set([
  'browser',
  'command',
  'document',
  'file-document',
  'http',
  'package-export',
  'plugin',
]);
const WORKING_TREE_CHANGE_STATUSES = new Set(['added', 'deleted', 'modified']);
const CONTROLLER_ACCOUNTED_CHANGE_REASONS = new Set([
  'accepted-blueprint-authority',
  'accepted-program-authority',
  'accepted-program-receipt',
  'deleted-absence',
  'runtime-resource-authority',
]);

function exactKeys(value, expected) {
  return plainObject(value)
    && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...expected].sort());
}

function exactPath(value, label) {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value.includes('\\')
    || value.split('/').some((segment) => segment === '.' || segment === '..')
  ) {
    fail('CONVERSION_PROPOSAL_INVALID', `${label} is not an exact project path.`, {
      path: value,
    });
  }
  const canonical = normalizeRelative(value);
  if (canonical !== value) {
    fail('CONVERSION_PROPOSAL_INVALID', `${label} is not canonical: ${value}`, {
      path: value,
    });
  }
  return canonical;
}

function normalizedWorkingTreeChanges(discovery) {
  const records = (discovery.workingTreeChanges || []).map((entry) => {
    // Compatibility for controller-built v3 plans and focused validation
    // fixtures. Newly discovered planner context always carries exact status.
    if (typeof entry === 'string') {
      return { path: exactPath(entry, 'Working-tree change'), status: 'modified' };
    }
    if (
      !exactKeys(entry, ['path', 'status'])
      || !WORKING_TREE_CHANGE_STATUSES.has(entry.status)
    ) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        'Conversion discovery has a malformed working-tree change record.',
        { change: entry },
      );
    }
    return {
      path: exactPath(entry.path, 'Working-tree change'),
      status: entry.status,
    };
  });
  const repeated = records.find((entry, index) => (
    records.findIndex((candidate) => candidate.path === entry.path) !== index
  ));
  if (repeated) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Conversion discovery repeats a working-tree change: ${repeated.path}`,
      { path: repeated.path },
    );
  }
  return records;
}

function expectedControllerAccountedChanges(discovery, workingTreeChanges) {
  const acceptedPrograms = new Set(
    (discovery.inventory?.acceptedPrograms || []).map((entry) => entry.genesisFile),
  );
  const authority = discovery.inventory?.programAuthority || null;
  const runtimeResources = new Set(
    (discovery.inventory?.runtimeResources || [])
      .filter((entry) => entry.inScope === true)
      .map((entry) => entry.path),
  );
  return workingTreeChanges.flatMap((entry) => {
    let reason = null;
    if (entry.status === 'deleted') reason = 'deleted-absence';
    else if (authority?.accepted === true && acceptedPrograms.has(entry.path)) {
      reason = 'accepted-program-authority';
    } else if (
      authority?.accepted === true
      && entry.path === PROGRAM_RECEIPT_PATH
    ) {
      reason = 'accepted-program-receipt';
    } else if (
      authority?.accepted === true
      && authority.blueprintCurrent === true
      && entry.path === BLUEPRINT_PATH
    ) {
      reason = 'accepted-blueprint-authority';
    } else if (runtimeResources.has(entry.path)) reason = 'runtime-resource-authority';
    return reason === null ? [] : [{ ...entry, reason }];
  });
}

function validatedControllerAccountedChanges(discovery, workingTreeChanges) {
  const expected = expectedControllerAccountedChanges(discovery, workingTreeChanges);
  const observed = (discovery.controllerAccountedChanges || []).map((entry) => {
    if (
      !exactKeys(entry, ['path', 'reason', 'status'])
      || !WORKING_TREE_CHANGE_STATUSES.has(entry.status)
      || !CONTROLLER_ACCOUNTED_CHANGE_REASONS.has(entry.reason)
    ) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        'Conversion discovery has a malformed controller-accounted change.',
        { change: entry },
      );
    }
    return {
      path: exactPath(entry.path, 'Controller-accounted change'),
      status: entry.status,
      reason: entry.reason,
    };
  });
  if (stableJson(observed) !== stableJson(expected)) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      'Controller-accounted conversion changes do not match deterministic authority and absence facts.',
      { expected, observed },
    );
  }
  return observed;
}

function isTestEvidencePath(file) {
  const segments = file.split('/');
  const name = segments.at(-1) || '';
  return segments.some((segment) => segment === 'test' || segment === 'tests')
    || name.includes('.test.')
    || name.includes('.spec.');
}

function availableProgramContracts(discovery) {
  const contracts = [
    ...(discovery.inventory.anchoredPrograms || []),
    ...(discovery.inventory.unestablishedPrograms || []),
    ...(discovery.inventory.acceptedPrograms || []).filter(
      (program) => program.machineBindingRequired === true,
    ),
  ];
  return [...new Map(contracts.map((entry) => [entry.genesisFile, entry])).values()];
}

function requiredExternalExports(file) {
  if (file.boundaryKind === 'command' || file.boundaryKind === 'document') {
    return [];
  }
  return file.exports
    .filter((entry) => entry.name !== '*' && entry.publicCandidate)
    .map((entry) => entry.name);
}

function namesExactDiagnosticSubject(text, subject) {
  const escaped = String(subject).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const adjacent = 'A-Za-z0-9_./\\\\[\\]-';
  return new RegExp(
    `(?:^|[^${adjacent}])${escaped}(?=$|[^${adjacent}])`,
    'iu',
  ).test(String(text));
}

function unacknowledgedManagedSourceDefects(modules, discovery) {
  const moduleBySource = new Map();
  for (const module of modules) {
    for (const file of module.files) moduleBySource.set(file.source, module);
  }
  const diagnostics = [
    ...(discovery.source?.diagnostics || []).map((entry) => ({
      ...entry,
      path: entry.details?.path || entry.details?.file || null,
    })),
    ...(discovery.source?.files || []).flatMap((file) => (
      (file.diagnostics || []).map((entry) => ({
        ...entry,
        path: file.path,
      }))
    )),
  ].filter((entry) => (
    entry.code === 'INVALID_IMPLEMENTATION'
    || entry.code === 'UNSUPPORTED_VUE_SCRIPT'
    || entry.code === 'UNUSED_TOP_LEVEL_BINDING'
  ));
  const missing = [];
  for (const diagnostic of diagnostics) {
    const sourcePath = String(diagnostic.path || '').split('#', 1)[0];
    const module = moduleBySource.get(sourcePath);
    if (!module) continue;
    const binding = diagnostic.details?.binding || null;
    const acknowledged = module.implementationChanges.some((change) => {
      return namesExactDiagnosticSubject(change, sourcePath)
        && (!binding || namesExactDiagnosticSubject(change, binding));
    });
    if (acknowledged) continue;
    missing.push({
      code: diagnostic.code,
      genesisFile: module.genesisFile,
      path: sourcePath,
      ...(binding ? { binding } : {}),
      message: diagnostic.message,
    });
  }
  return missing.sort((left, right) => (
    left.path.localeCompare(right.path)
    || left.code.localeCompare(right.code)
    || String(left.binding || '').localeCompare(String(right.binding || ''))
  ));
}

function validateBoundaryEvidence(value, module, discovery) {
  const hasSymbols = exactKeys(value, ['kind', 'reason', 'source', 'symbols']);
  const hasResource = exactKeys(value, ['kind', 'reason', 'resource', 'source']);
  const hasResourceAndSymbols = exactKeys(
    value,
    ['kind', 'reason', 'resource', 'source', 'symbols'],
  );
  if (
    (
      !exactKeys(value, ['kind', 'reason', 'source'])
      && !hasSymbols
      && !hasResource
      && !hasResourceAndSymbols
    )
    || !BOUNDARY_EVIDENCE_KINDS.has(value.kind)
    || typeof value.source !== 'string'
    || value.source.length === 0
    || value.source.includes('\n')
    || (
      (hasResource || hasResourceAndSymbols)
      && (
        value.kind !== 'route'
        || typeof value.resource !== 'string'
        || value.resource.length === 0
        || value.resource.includes('\n')
      )
    )
    || (value.kind === 'route' && hasResource && !hasResourceAndSymbols)
    || (
      (value.kind === 'transport-client' || value.kind === 'transport-server')
      && !hasSymbols
    )
    || typeof value.reason !== 'string'
    || value.reason.trim().length === 0
    || (
      (hasSymbols || hasResourceAndSymbols)
      && (
        !Array.isArray(value.symbols)
        || value.symbols.length === 0
        || value.symbols.some((symbol) => (
          typeof symbol !== 'string' || symbol.length === 0
        ))
        || new Set(value.symbols).size !== value.symbols.length
      )
    )
  ) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Module has malformed boundary evidence: ${module.primary}`,
      { primary: module.primary, evidence: value },
    );
  }
  const testPaths = new Set([
    ...discovery.inventory.tests.map((entry) => entry.path),
    ...(discovery.inspectedPaths || []).filter(isTestEvidencePath),
  ]);
  if (testPaths.has(value.source)) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Test source cannot establish a Program boundary: ${value.source}`,
      { primary: module.primary, evidence: value },
    );
  }
  const mechanical = discovery.source.files
    .find((file) => file.path === module.primary)
    ?.boundaryEvidence || [];
  if ([
    'command',
    'document',
    'framework-entry',
    'package-export',
  ].includes(value.kind)) {
    const matched = mechanical.some((entry) => (
      entry.kind === value.kind
      && entry.source === value.source
      && (
        !value.symbols
        || !entry.symbols
        || value.symbols.every((symbol) => entry.symbols.includes(symbol))
      )
    ));
    if (!matched) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Boundary evidence is not supported by deterministic project evidence: ${module.primary}`,
        { primary: module.primary, evidence: value, mechanical },
      );
    }
  }
  if (value.kind === 'production-consumers') {
    const edges = discovery.source.edges.filter((edge) => (
      !edge.test
      && edge.from === value.source
      && edge.to === module.primary
    ));
    if (
      edges.length === 0
      || (
        value.symbols
        && !value.symbols.every((symbol) => edges.some((edge) => (
          edge.names.includes(symbol.replace(/\(\)$/u, ''))
          || edge.names.includes('*')
        )))
      )
    ) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Production-consumer evidence does not match the source graph: ${module.primary}`,
        { primary: module.primary, evidence: value, edges },
      );
    }
  }
  if ([
    'component',
    'explicit-decision',
    'program-contract',
    'route',
  ].includes(value.kind)) {
    const known = new Set([
      'genesis/stack.md',
      ...(discovery.inspectedPaths || []),
      ...discovery.source.files.map((file) => file.path),
    ]);
    if (!known.has(value.source) && !/^decision:[a-z0-9][a-z0-9._/-]*$/u.test(value.source)) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Reviewed boundary evidence has no inspected source: ${value.source}`,
        { primary: module.primary, evidence: value },
      );
    }
  }
  if (
    value.kind === 'program-contract'
    && (
      module.genesisFile !== value.source
      || !availableProgramContracts(discovery).some((entry) => (
        entry.genesisFile === value.source
        && (
          !value.symbols
          || value.symbols.every((symbol) => entry.publicSymbols.some(
            (candidate) => candidate.name === symbol.replace(/\(\)$/u, ''),
          ))
        )
      ))
    )
  ) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Program-contract evidence does not match an existing Program: ${value.source}`,
      { primary: module.primary, evidence: value },
    );
  }
  return {
    kind: value.kind,
    source: value.source,
    ...((hasResource || hasResourceAndSymbols)
      ? { resource: value.resource }
      : {}),
    ...((hasSymbols || hasResourceAndSymbols)
      ? { symbols: [...value.symbols] }
      : {}),
    reason: value.reason,
  };
}

function validatePublicSymbol(value, module, discovery) {
  if (
    !exactKeys(value, ['evidence', 'kind', 'name', 'reason'])
    || typeof value.name !== 'string'
    || value.name.length === 0
    || !['class', 'command', 'component', 'document', 'function', 'value'].includes(value.kind)
    || typeof value.reason !== 'string'
    || value.reason.length === 0
    || !Array.isArray(value.evidence)
    || value.evidence.length === 0
  ) {
    fail('CONVERSION_PROPOSAL_INVALID', `Module has an invalid public symbol: ${module.primary}`, {
      module: module.primary,
      symbol: value,
    });
  }
  const evidence = value.evidence.map((entry) => (
    validateBoundaryEvidence(entry, module, discovery)
  ));
  return {
    name: value.name,
    kind: value.kind,
    reason: value.reason,
    evidence,
  };
}

function validateTestMigration(value, testPaths, module) {
  if (
    !exactKeys(value, ['path', 'reason'])
    || typeof value.reason !== 'string'
    || value.reason.length === 0
  ) {
    fail('CONVERSION_PROPOSAL_INVALID', `Module has an invalid test migration: ${module.primary}`, {
      module: module.primary,
      migration: value,
    });
  }
  const file = exactPath(value.path, 'Test migration path');
  if (!testPaths.has(file)) {
    fail('CONVERSION_PROPOSAL_INVALID', `Proposed test migration is not a discovered test: ${file}`, {
      path: file,
      module: module.primary,
    });
  }
  return { path: file, reason: value.reason };
}

function inferredLegacyPublicBoundary(module) {
  if (module.primary.endsWith('.vue')) return 'component';
  if (module.primary.endsWith('.html') || module.primary.endsWith('.md')) return 'document';
  if (module.publicSymbols?.some((symbol) => symbol.kind === 'command')) return 'command';
  return 'library';
}

function publicSymbolName(value) {
  return String(value).replace(/\(\)$/u, '');
}

function packageExportIdentity(packageName, subpath, exportName) {
  const packagePath = subpath === '.'
    ? packageName
    : `${packageName}${subpath.slice(1)}`;
  return `${packagePath}#${exportName}`;
}

function inferredLegacyPublicSurfaces(module, discovery) {
  const symbols = (module.publicSymbols || []).map((symbol) => (
    publicSymbolName(symbol.name)
  ));
  if (symbols.length === 0) return [];
  const boundary = module.publicBoundary || inferredLegacyPublicBoundary(module);
  if (boundary === 'command') {
    return symbols.map((symbol) => ({
      kind: 'command',
      identity: symbol,
      symbols: [symbol],
    }));
  }
  if (boundary === 'library') {
    const evidence = discovery.source?.files?.find(
      (file) => file.path === module.primary,
    )?.packageBoundary || module.packageBoundary;
    const subpath = evidence?.subpaths?.[0];
    if (evidence?.name && subpath) {
      return symbols.map((symbol) => ({
        kind: 'package-export',
        identity: packageExportIdentity(evidence.name, subpath, symbol),
        symbols: [symbol],
      }));
    }
    return symbols.map((symbol) => ({
      kind: 'package-export',
      identity: `legacy:${module.genesisFile}#${symbol}`,
      symbols: [symbol],
    }));
  }
  if (boundary === 'service') {
    const route = (module.boundaryEvidence || []).find(
      (entry) => entry.kind === 'route' && typeof entry.resource === 'string',
    );
    if (route) {
      return [{
        kind: 'http',
        identity: /^\S+\s+\//u.test(route.resource)
          ? route.resource
          : `GET ${route.resource}`,
        symbols,
      }];
    }
    return [{ kind: 'http', identity: `GET /${symbols[0]}`, symbols }];
  }
  if (boundary === 'component') {
    const route = (module.boundaryEvidence || []).find(
      (entry) => entry.kind === 'route' && typeof entry.resource === 'string',
    );
    if (route) return [{ kind: 'browser', identity: route.resource, symbols }];
    return [{ kind: 'browser', identity: `/${symbols[0]}`, symbols }];
  }
  if (boundary === 'document') {
    if (module.primary.endsWith('.md')) {
      return [{ kind: 'file-document', identity: module.primary, symbols }];
    }
    const document = (module.boundaryEvidence || []).find(
      (entry) => entry.kind === 'document',
    );
    if (document) {
      return [{
        kind: 'document',
        identity: `/${document.source.replace(/^\.\//u, '')}`,
        symbols,
      }];
    }
    return [{
      kind: 'document',
      identity: `/${module.primary.replace(/^\.\//u, '')}`,
      symbols,
    }];
  }
  if (boundary === 'plugin') {
    const plugin = (module.boundaryEvidence || []).find(
      (entry) => entry.kind === 'framework-entry',
    );
    return [{
      kind: 'plugin',
      identity: plugin?.source || module.primary,
      symbols,
    }];
  }
  return [];
}

function normalizePlannedSurfaceIdentity(kind, value, module) {
  if (
    typeof value !== 'string'
    || !value
    || value !== value.trim()
    || Buffer.byteLength(value, 'utf8') > 2_048
    || /[\u0000-\u001f\u007f]/u.test(value)
  ) {
    fail('CONVERSION_PROPOSAL_INVALID', 'A planned public-surface identity is malformed.', {
      genesisFile: module.genesisFile,
      kind,
      identity: value,
    });
  }
  try {
    if (kind === 'browser' || kind === 'document') {
      return normalizeHttpRoutePathTemplate(value);
    }
    if (kind === 'file-document') return normalizeFileDocumentIdentity(value);
    if (kind === 'http') {
      const match = /^(\S+)\s+(.+)$/u.exec(value);
      if (!match) throw new Error('Expected METHOD /path.');
      return `${normalizeHttpRouteMethod(match[1])} ${
        normalizeHttpRoutePathTemplate(match[2])
      }`;
    }
  } catch (error) {
    fail('CONVERSION_PROPOSAL_INVALID', 'A planned public-surface identity is malformed.', {
      genesisFile: module.genesisFile,
      kind,
      identity: value,
      cause: error.message,
    });
  }
  return value;
}

function validatePlannedPublicSurfaces(value, module, publicSymbols) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 256) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Module requires a bounded non-empty public-surface ledger: ${module.genesisFile}`,
      { genesisFile: module.genesisFile },
    );
  }
  const expectedKind = module.targetAdapter?.kind === 'document'
    ? 'file-document'
    : ({
    command: 'command',
    component: 'browser',
    document: 'document',
    library: 'package-export',
    plugin: 'plugin',
    service: 'http',
  }[module.publicBoundary]);
  const plannedNames = new Set(publicSymbols.map((symbol) => publicSymbolName(symbol.name)));
  const claimed = new Map();
  const surfaces = value.map((surface) => {
    if (
      !exactKeys(surface, ['identity', 'kind', 'symbols'])
      || !PUBLIC_SURFACE_KINDS.has(surface.kind)
      || surface.kind !== expectedKind
      || !Array.isArray(surface.symbols)
      || surface.symbols.length === 0
      || surface.symbols.length > 64
    ) {
      fail('CONVERSION_PROPOSAL_INVALID', 'A module has a malformed public-surface record.', {
        genesisFile: module.genesisFile,
        expectedKind,
        surface,
      });
    }
    const symbols = surface.symbols.map(publicSymbolName).sort();
    if (new Set(symbols).size !== symbols.length) {
      fail('CONVERSION_PROPOSAL_INVALID', 'A public surface repeats a Program symbol.', {
        genesisFile: module.genesisFile,
        surface,
      });
    }
    for (const symbol of symbols) {
      if (!plannedNames.has(symbol) || claimed.has(symbol)) {
        fail('CONVERSION_PROPOSAL_INVALID', 'Public surfaces must claim each planned Program symbol exactly once.', {
          genesisFile: module.genesisFile,
          symbol,
          firstIdentity: claimed.get(symbol) || null,
          identity: surface.identity,
        });
      }
      claimed.set(symbol, surface.identity);
    }
    const identity = normalizePlannedSurfaceIdentity(surface.kind, surface.identity, module);
    if (surface.kind === 'file-document' && identity !== module.primary) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        'A file-document public surface must use its exact module primary path.',
        {
          genesisFile: module.genesisFile,
          primary: module.primary,
          identity,
        },
      );
    }
    return {
      kind: surface.kind,
      identity,
      symbols,
    };
  }).sort((left, right) => (
    left.kind.localeCompare(right.kind)
    || left.identity.localeCompare(right.identity)
    || left.symbols.join('\0').localeCompare(right.symbols.join('\0'))
  ));
  const duplicate = surfaces.find((surface, index) => (
    index > 0
    && surface.kind === surfaces[index - 1].kind
    && surface.identity === surfaces[index - 1].identity
  ));
  const missing = [...plannedNames].filter((symbol) => !claimed.has(symbol)).sort();
  if (duplicate || missing.length > 0) {
    fail('CONVERSION_PROPOSAL_INVALID', 'Public surfaces are not a complete unique ledger for the module.', {
      genesisFile: module.genesisFile,
      duplicate: duplicate
        ? { kind: duplicate.kind, identity: duplicate.identity }
        : null,
      missing,
    });
  }
  return surfaces;
}

function validateModule(
  value,
  sourcePaths,
  testPaths,
  discovery,
  technologyStack,
  {
    allowTargetBound = false,
    anchoredProgram = null,
    directDocumentAuxiliaryAnchors = new Map(),
  } = {},
) {
  if (!exactKeys(value, [
    'boundary',
    'boundaryEvidence',
    'environment',
    'files',
    'genesisFile',
    'implementationChanges',
    'primary',
    'publicBoundary',
    'publicSurfaces',
    'publicSymbols',
    'reason',
    'testMigrations',
  ])) {
    fail('CONVERSION_PROPOSAL_INVALID', 'Conversion proposal contains a malformed module.', {
      module: value,
    });
  }
  const primary = exactPath(value.primary, 'Module primary');
  const genesisFile = exactPath(value.genesisFile, 'Genesis module path');
  if (
    !isOrdinaryProgramModulePath(genesisFile)
    || (
      !allowTargetBound
      && !anchoredProgram
      && targetDescriptor(genesisFile.slice('genesis/'.length, -'.md'.length))
    )
  ) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Conversion must choose a neutral Program identity: ${genesisFile}`,
      { genesisFile, primary },
    );
  }
  const adapter = targetDescriptor(primary);
  if (!adapter) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Conversion module primary has no installed target adapter: ${primary}`,
      { genesisFile, primary },
    );
  }
  if (anchoredProgram) {
    if (!anchoredProgram.valid) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Anchored Program is invalid and cannot be silently rewritten: ${genesisFile}`,
        {
          genesisFile,
          diagnostics: anchoredProgram.diagnostics,
        },
      );
    }
    if (anchoredProgram.primary && anchoredProgram.primary !== primary) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Anchored target-bound Program cannot be rebound during conversion: ${genesisFile}`,
        {
          genesisFile,
          expectedPrimary: anchoredProgram.primary,
          proposedPrimary: primary,
          guidance: 'Use the explicit rebind workflow for an established target change.',
        },
      );
    }
  }
  const environmentIds = new Set(
    (technologyStack?.executionEnvironments || [{ id: 'project' }])
      .map((environment) => environment.id),
  );
  if (
    !Array.isArray(value.files)
    || !Array.isArray(value.publicSymbols)
    || !Array.isArray(value.boundaryEvidence)
    || !['external', 'shared'].includes(value.boundary)
    || typeof value.environment !== 'string'
    || !environmentIds.has(value.environment)
    || !PUBLIC_BOUNDARY_KINDS.has(value.publicBoundary)
    || !Array.isArray(value.implementationChanges)
    || !Array.isArray(value.testMigrations)
    || typeof value.reason !== 'string'
    || value.reason.length === 0
    || value.implementationChanges.some((entry) => typeof entry !== 'string')
  ) {
    fail('CONVERSION_PROPOSAL_INVALID', `Conversion module is incomplete: ${primary}`, {
      primary,
      environment: value.environment,
      publicBoundary: value.publicBoundary,
      declaredEnvironments: [...environmentIds].sort(),
    });
  }
  const boundaryEvidence = value.boundaryEvidence.map((entry) => (
    validateBoundaryEvidence(entry, { genesisFile, primary }, discovery)
  ));
  if (boundaryEvidence.length === 0) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Module boundary has no reviewed evidence: ${primary}`,
      { primary, boundary: value.boundary },
    );
  }
  const transportServerEvidence = boundaryEvidence.filter(
    (entry) => entry.kind === 'transport-server',
  );
  if (
    transportServerEvidence.length > 0
    && value.publicBoundary !== 'service'
  ) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Transport-server evidence requires a service public boundary: ${primary}`,
      {
        primary,
        publicBoundary: value.publicBoundary,
        transportServerEvidence,
        guidance: 'Place transport-facing operations in a service module. Keep a registering framework descriptor in a separate plugin module that Uses the service.',
      },
    );
  }
  if (
    value.boundary === 'external'
    && !boundaryEvidence.some((entry) => (
      [
        'command',
        'component',
        'document',
        'explicit-decision',
        'framework-entry',
        'package-export',
        'program-contract',
        'route',
        'transport-server',
      ].includes(entry.kind)
    ))
  ) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `External module has no external-entry evidence: ${primary}`,
      { primary, boundaryEvidence },
    );
  }
  if (
    value.boundary === 'shared'
    && !boundaryEvidence.some((entry) => entry.kind === 'production-consumers')
  ) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Shared module has no production-consumer evidence: ${primary}`,
      { primary, boundaryEvidence },
    );
  }
  const auxiliaryRoot = conventionalAuxiliaryRoot(primary);
  const files = value.files.map((entry) => {
    if (
      !exactKeys(entry, ['role', 'source', 'target'])
      || !['auxiliary', 'primary'].includes(entry.role)
    ) {
      fail('CONVERSION_PROPOSAL_INVALID', `Module file mapping is malformed: ${primary}`, {
        primary,
        file: entry,
      });
    }
    const source = exactPath(entry.source, 'Module source path');
    const target = exactPath(entry.target, 'Module target path');
    if (!sourcePaths.has(source)) {
      fail('CONVERSION_PROPOSAL_INVALID', `Module source was not discovered: ${source}`, {
        primary,
        source,
      });
    }
    if (entry.role === 'primary' && (source !== primary || target !== primary)) {
      fail('CONVERSION_PROPOSAL_INVALID', `Module primary mapping is invalid: ${primary}`, {
        primary,
        source,
        target,
      });
    }
    const directDocumentAnchor = directDocumentAuxiliaryAnchors.get(source);
    if (
      directDocumentAnchor
      && (
        adapter.kind !== 'document'
        || primary !== directDocumentAnchor
        || entry.role !== 'auxiliary'
        || source !== target
      )
    ) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `A linked document may be adopted only in place by its selected document anchor: ${source}`,
        {
          genesisFile,
          primary,
          path: source,
          requiredAnchor: directDocumentAnchor,
          role: entry.role,
          target,
        },
      );
    }
    if (
      entry.role === 'auxiliary'
      && !target.startsWith(auxiliaryRoot)
      && source !== target
    ) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `A fixed-path auxiliary outside ${auxiliaryRoot} must remain at its discovered path: ${target}`,
        {
          primary,
          source,
          target,
          auxiliaryRoot,
          guidance: 'Keep source and target identical for a reviewed framework-fixed private auxiliary.',
        },
      );
    }
    return { source, target, role: entry.role };
  });
  const primaries = files.filter((entry) => entry.role === 'primary');
  if (primaries.length !== 1) {
    fail('CONVERSION_PROPOSAL_INVALID', `Module must contain exactly one primary: ${primary}`, {
      primary,
    });
  }
  let acceptedBinding = null;
  if (anchoredProgram?.machineBindingRequired === true) {
    const allowedStatuses = new Set([
      'current',
      'invalid',
      'modified',
      'outdated',
      'unbound',
      'unproven',
    ]);
    if (!allowedStatuses.has(anchoredProgram.machineBindingStatus)) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Accepted Program has no valid controller binding status: ${genesisFile}`,
        {
          genesisFile,
          machineBindingStatus: anchoredProgram.machineBindingStatus ?? null,
        },
      );
    }
    if (anchoredProgram.machineBindingStatus === 'invalid') {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Accepted Program has invalid ownership that conversion cannot replace safely: ${genesisFile}`,
        {
          genesisFile,
          guidance: 'Repair or remove the invalid ownership metadata through an explicit recovery workflow before conversion.',
        },
      );
    }
    const previouslyOwned = new Set([
      ...(discovery.inventory.ownedPrimaries || []),
      ...(discovery.inventory.ownedAuxiliaries || []),
    ].filter((entry) => entry.genesisFile === genesisFile)
      .map((entry) => entry.path));
    const newlyManagedPaths = [...new Set(files
      .map((file) => file.target)
      .filter((file) => !previouslyOwned.has(file)))].sort();
    acceptedBinding = {
      machineBindingEstablished: anchoredProgram.machineBindingEstablished === true,
      machineBindingStatus: anchoredProgram.machineBindingStatus,
      machineQualityRequired: (
        anchoredProgram.machineBindingStatus !== 'current'
        || newlyManagedPaths.length > 0
      ),
      newlyManagedPaths,
    };
  }
  const publicSymbols = value.publicSymbols.map((entry) => (
    validatePublicSymbol(entry, { genesisFile, primary }, discovery)
  ));
  if (publicSymbols.length === 0) {
    fail('CONVERSION_PROPOSAL_INVALID', `Module has no public surface: ${primary}`, { primary });
  }
  const targetKind = adapter.kind === 'html' || adapter.kind === 'document'
    ? 'document'
    : adapter.kind === 'vue'
      ? 'component'
      : value.publicBoundary === 'command'
        ? 'command'
      : null;
  if (adapter.kind === 'document') {
    const nonDocumentAuxiliary = files.find((file) => (
      file.role === 'auxiliary'
      && targetDescriptor(file.target)?.kind !== 'document'
    ));
    if (nonDocumentAuxiliary) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `A document module cannot own non-document implementation: ${nonDocumentAuxiliary.target}`,
        {
          genesisFile,
          primary,
          path: nonDocumentAuxiliary.target,
          guidance: 'Keep only related documents in this boundary; assign executable or source implementation to its own Program owner.',
        },
      );
    }
    const expectedDocumentAuxiliaries = [...directDocumentAuxiliaryAnchors]
      .filter(([, anchor]) => anchor === primary)
      .map(([filePath]) => filePath)
      .sort();
    const observedDocumentAuxiliaries = files
      .filter(({ role }) => role === 'auxiliary')
      .map(({ source }) => source)
      .sort();
    if (
      stableJson(observedDocumentAuxiliaries)
      !== stableJson(expectedDocumentAuxiliaries)
    ) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `A document module must own exactly its directly linked Markdown support: ${primary}`,
        {
          genesisFile,
          primary,
          expectedAuxiliaries: expectedDocumentAuxiliaries,
          observedAuxiliaries: observedDocumentAuxiliaries,
        },
      );
    }
  }
  if (
    targetKind
    && (
      publicSymbols.length !== 1
      || publicSymbols[0].kind !== targetKind
    )
  ) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Module must provide exactly one ${targetKind}: ${primary}`,
      {
        primary,
        expectedKind: targetKind,
        publicSymbols,
      },
    );
  }
  const publicNames = publicSymbols.map((symbol) => symbol.name.replace(/\(\)$/u, ''));
  if (new Set(publicNames).size !== publicNames.length) {
    fail('CONVERSION_PROPOSAL_INVALID', `Module repeats a public symbol: ${primary}`, {
      primary,
      publicSymbols,
    });
  }
  const publicSurfaces = validatePlannedPublicSurfaces(
    value.publicSurfaces,
    {
      genesisFile,
      primary,
      publicBoundary: value.publicBoundary,
      targetAdapter: adapter,
    },
    publicSymbols,
  );
  const boundaryExpectedForEvidence = (evidence, symbol) => {
    if (evidence.kind === 'framework-entry') return 'plugin';
    if (evidence.kind === 'command') return 'command';
    if (evidence.kind === 'component') return 'component';
    if (evidence.kind === 'document') return 'document';
    if (evidence.kind === 'transport-server') return 'service';
    if (evidence.kind !== 'route') return null;
    if (symbol.kind === 'component') return 'component';
    if (symbol.kind === 'document') return 'document';
    return 'service';
  };
  const boundaryEvidenceMismatches = publicSymbols.flatMap((symbol) => (
    symbol.evidence.flatMap((evidence) => {
      const expected = boundaryExpectedForEvidence(evidence, symbol);
      return expected && expected !== value.publicBoundary
        ? [{ symbol: symbol.name, evidence, expected }]
        : [];
    })
  ));
  if (boundaryEvidenceMismatches.length > 0) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Public-symbol evidence contradicts the module boundary: ${primary}`,
      {
        primary,
        publicBoundary: value.publicBoundary,
        boundaryEvidenceMismatches,
        guidance: 'Use one matching public-boundary kind per module. In particular, place route- or transport-exposed callable operations in a service module and keep a registering framework descriptor in a separate plugin module that Uses the service.',
      },
    );
  }
  if (anchoredProgram) {
    if (value.publicBoundary !== anchoredProgram.publicBoundary) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Proposal changes the anchored Program boundary: ${genesisFile}`,
        {
          genesisFile,
          expected: anchoredProgram.publicBoundary,
          proposed: value.publicBoundary,
        },
      );
    }
    const expected = new Map(
      anchoredProgram.publicSymbols.map((symbol) => [symbol.name, symbol.kind]),
    );
    const proposed = new Map(
      publicSymbols.map((symbol) => [
        symbol.name.replace(/\(\)$/u, ''),
        symbol.kind,
      ]),
    );
    const missing = [...expected.keys()].filter((name) => !proposed.has(name)).sort();
    const extra = [...proposed.keys()].filter((name) => !expected.has(name)).sort();
    const wrongKinds = [...expected]
      .filter(([name, kind]) => proposed.has(name) && proposed.get(name) !== kind)
      .map(([name, kind]) => ({
        name,
        expected: kind,
        proposed: proposed.get(name),
      }));
    if (missing.length > 0 || extra.length > 0 || wrongKinds.length > 0) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Proposal changes the anchored Program public surface: ${genesisFile}`,
        {
          genesisFile,
          missing,
          extra,
          wrongKinds,
          expected: anchoredProgram.publicSymbols,
          proposed: publicSymbols.map(({ name, kind }) => ({ name, kind })),
        },
      );
    }
    if (
      !anchoredProgram.established
      && !boundaryEvidence.some((entry) => (
        entry.kind === 'program-contract'
        && entry.source === genesisFile
      ))
    ) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Anchored Program is missing Program-contract boundary evidence: ${genesisFile}`,
        {
          genesisFile,
          guidance: 'Copy program-contract evidence from the anchored Program into the module and its public symbols.',
        },
      );
    }
  }
  const moduleEvidence = new Set(boundaryEvidence.map((entry) => JSON.stringify(entry)));
  for (const symbol of publicSymbols) {
    if (symbol.evidence.some((entry) => !moduleEvidence.has(JSON.stringify(entry)))) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Public-symbol evidence is not part of its module boundary evidence: ${primary}`,
        { primary, symbol: symbol.name },
      );
    }
    if (symbol.evidence.some((entry) => (
      entry.symbols
      && !boundaryEvidenceIdentifiesProgramSymbol(entry, adapter.adapter, symbol)
    ))) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Public-symbol evidence does not identify that symbol: ${primary}`,
        { primary, symbol: symbol.name },
      );
    }
  }
  return {
    genesisFile,
    primary,
    environment: value.environment,
    publicBoundary: value.publicBoundary,
    targetAdapter: adapter.adapter,
    files,
    boundary: value.boundary,
    boundaryEvidence,
    publicSymbols,
    publicSurfaces,
    implementationChanges: [...value.implementationChanges],
    testMigrations: value.testMigrations.map((entry) => (
      validateTestMigration(entry, testPaths, { primary })
    )),
    reason: value.reason,
    ...(acceptedBinding || {}),
    ...(anchoredProgram
      ? {
        programDisposition: 'preserve',
        programSourceHash: anchoredProgram.sourceHash,
      }
      : {}),
  };
}

function externalProgramModules(discovery, modules) {
  return new Set(
    modules
      .filter((module) => module.boundary === 'external')
      .map((module) => module.genesisFile),
  );
}

function requiresProgramBoundary(file) {
  return file.boundary
    && (
      file.exports.length > 0
      || ['command', 'component', 'document'].includes(file.boundaryKind)
    );
}

function validateIdentityMappedSurfaces(modules, discovery) {
  const evidenceByPath = new Map(
    discovery.source.files.map((file) => [file.path, file]),
  );
  for (const module of modules) {
    if (
      module.implementationChanges.length > 0
      || !/\.(?:js|mjs)$/u.test(module.primary)
      || module.files.some((file) => file.source !== file.target)
    ) continue;
    const evidence = evidenceByPath.get(module.primary);
    if (!evidence) continue;
    const identityEvidenceKinds = new Set([
      'framework-entry',
      'package-export',
      'production-consumers',
    ]);
    const planned = new Map(
      module.publicSymbols
        .filter((symbol) => (
          ['class', 'function', 'value'].includes(symbol.kind)
          && symbol.evidence.some((entry) => (
            identityEvidenceKinds.has(entry.kind)
            || (
              module.publicBoundary === 'library'
              && entry.kind === 'explicit-decision'
            )
          ))
        ))
        .map((symbol) => [symbol.name.replace(/\(\)$/u, ''), symbol.kind]),
    );
    const observed = new Map(
      evidence.exports
        .filter((symbol) => (
          symbol.name !== '*'
          && (symbol.publicCandidate || planned.has(symbol.name))
        ))
        .map((symbol) => [symbol.name, symbol.kind]),
    );
    const missing = [...planned.keys()].filter((name) => !observed.has(name)).sort();
    const extra = [...observed.keys()].filter((name) => !planned.has(name)).sort();
    const wrongKinds = [...planned]
      .filter(([name, kind]) => observed.has(name) && observed.get(name) !== kind)
      .map(([name, kind]) => ({
        name,
        planned: kind,
        observed: observed.get(name),
      }))
      .sort((left, right) => left.name.localeCompare(right.name));
    if (missing.length > 0 || extra.length > 0 || wrongKinds.length > 0) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Identity-mapped module public surface differs from its implementation: ${module.primary}`,
        {
          primary: module.primary,
          missing,
          extra,
          wrongKinds,
          observed: [...observed].map(([name, kind]) => ({ name, kind })),
          planned: [...planned].map(([name, kind]) => ({ name, kind })),
          guidance: 'Use the exact existing export surface, assign a side-effect-only file as private implementation, or describe the concrete reviewed implementation change.',
        },
      );
    }
  }
}

function sourceOwners(modules, discovery) {
  const owners = new Map();
  for (const module of modules) {
    for (const file of module.files) {
      owners.set(file.source, module.genesisFile);
    }
  }
  for (const file of [
    ...discovery.inventory.ownedPrimaries,
    ...discovery.inventory.ownedAuxiliaries,
  ]) {
    if (!owners.has(file.path)) owners.set(file.path, file.genesisFile);
  }
  return owners;
}

function edgeConsumesProgramSymbol(edge, module, symbol) {
  const name = symbol.name.replace(/\(\)$/u, '');
  return edge.names.includes(name)
    || edge.names.includes('*')
    || (
      module.targetAdapter === 'vue'
      && symbol.kind === 'component'
      && edge.names.includes('default')
    );
}

function boundaryEvidenceIdentifiesProgramSymbol(
  evidence,
  targetAdapter,
  symbol,
) {
  const name = symbol.name.replace(/\(\)$/u, '');
  return evidence.symbols.includes(symbol.name)
    || evidence.symbols.includes(name)
    || (
      evidence.kind === 'production-consumers'
      && targetAdapter === 'vue'
      && symbol.kind === 'component'
      && evidence.symbols.includes('default')
    );
}

function planDeclaresIndivisibleGeneratedValueBundle(
  module,
  technologyStack,
  discovery,
) {
  const stackSource = [
    technologyStack?.provided,
    technologyStack?.decided,
    technologyStack?.development,
  ].filter((value) => typeof value === 'string').join('\n\n');
  const generatedMarkers = discovery.source?.files
    .find((file) => file.path === module.primary)
    ?.generatedValueBundleMarkers || [];
  return stackDeclaresIndivisibleGeneratedValueBundle({
    generatedMarkers,
    genesisFile: module.genesisFile,
    primary: module.primary,
    stackSource,
  });
}

function validateIndependentSharedModules(modules, discovery, technologyStack) {
  const external = externalProgramModules(discovery, modules);
  const owners = sourceOwners(modules, discovery);
  const violations = [];
  for (const module of modules) {
    if (external.has(module.genesisFile)) continue;
    const directModuleConsumers = new Set(
      discovery.source.edges
        .filter((edge) => !edge.test && edge.to === module.primary)
        .map((edge) => owners.get(edge.from))
        .filter((owner) => owner && owner !== module.genesisFile),
    );
    const consumersBySymbol = new Map();
    const moduleViolations = [];
    for (const symbol of module.publicSymbols) {
      const consumers = [...new Set(
        discovery.source.edges
          .filter((edge) => (
          !edge.test
          && edge.to === module.primary
          && edgeConsumesProgramSymbol(edge, module, symbol)
          ))
          .map((edge) => owners.get(edge.from))
          .filter((owner) => owner && owner !== module.genesisFile),
      )].sort();
      consumersBySymbol.set(symbol.name, consumers);
      if (consumers.length < 2) {
        moduleViolations.push({
          genesisFile: module.genesisFile,
          primary: module.primary,
          symbol: symbol.name,
          directProgramConsumers: consumers,
        });
      }
    }
    const cohesiveValueDecision = (
      module.publicSymbols.length > 1
      && module.publicSymbols.every((symbol) => symbol.kind === 'value')
      && planDeclaresIndivisibleGeneratedValueBundle(
        module,
        technologyStack,
        discovery,
      )
      && module.boundaryEvidence.some((evidence) => (
        evidence.kind === 'explicit-decision'
        && evidence.source === 'genesis/stack.md'
        && module.publicSymbols.every((symbol) => (
          evidence.symbols?.includes(symbol.name)
          || evidence.symbols?.includes(symbol.name.replace(/\(\)$/u, ''))
        ))
      ))
      && module.publicSymbols.every((symbol) => (
        consumersBySymbol.get(symbol.name)?.length >= 1
      ))
      && directModuleConsumers.size >= 2
    );
    if (!cohesiveValueDecision) violations.push(...moduleViolations);
  }
  if (violations.length > 0) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      'Proposed shared modules are not used directly by two Program modules.',
      {
        externalProgramModules: [...external].sort(),
        violations,
        guidance: 'Merge each unjustified callable or ordinary value into its sole direct Program consumer. Transitive use does not make a private helper shared. Only a pure structured-value module declared exactly, or covered by a conservative generated form-fields rule and matching lifecycle markers in genesis/stack.md, may qualify through two module-level consumers while every value still has a direct production consumer.',
      },
    );
  }
}

function validateAuthoritativeProgramConsumers(
  modules,
  discovery,
  authoritativePrograms,
) {
  const owners = sourceOwners(modules, discovery);
  const modulesByProgram = new Map(
    modules.map((module) => [module.genesisFile, module]),
  );
  const providerIdentities = new Map(
    plannedProgramProviders({ semanticProposal: { modules } }).map((provider) => [
      `${provider.genesisFile}\0${provider.symbol}`,
      provider.identity,
    ]),
  );
  const violations = [];
  for (const providerModule of modules) {
    if (providerModule.boundary !== 'shared') continue;
    for (const symbol of providerModule.publicSymbols) {
      const provider = providerIdentities.get(
        `${providerModule.genesisFile}\0${symbol.name.replace(/\(\)$/u, '')}`,
      );
      for (const evidence of symbol.evidence) {
        if (evidence.kind !== 'production-consumers') continue;
        const consumerProgram = owners.get(evidence.source);
        const consumerModule = modulesByProgram.get(consumerProgram);
        if (consumerModule?.programDisposition !== 'preserve') continue;
        const contract = authoritativePrograms.get(consumerProgram);
        if (contract?.publicUses?.some((use) => use.provider === provider)) continue;
        violations.push({
          consumerProgram,
          consumerSource: evidence.source,
          provider,
          providerProgram: providerModule.genesisFile,
          symbol: symbol.name,
          frozenUses: contract?.publicUses || [],
        });
      }
    }
  }
  if (violations.length > 0) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      'Proposed shared modules invent public dependencies for authoritative existing Program.',
      {
        violations,
        guidance: 'Preserve each existing Program exactly. Regroup or change implementation so an unstated dependency remains private, or return blocked for a deliberate Program correction before conversion.',
      },
    );
  }
}

function validateAnchorEvidence(
  value,
  {
    anchor,
    compilationHints,
    discovery,
    path: relatedPath,
  },
) {
  if (
    !exactKeys(value, ['kind', 'reason', 'source'])
    || !ANCHOR_EVIDENCE_KINDS.has(value.kind)
    || typeof value.source !== 'string'
    || value.source.length === 0
    || value.source.includes('\n')
    || typeof value.reason !== 'string'
    || value.reason.trim().length === 0
  ) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Anchor expansion has malformed evidence: ${relatedPath}`,
      { path: relatedPath, evidence: value },
    );
  }
  const inspected = new Set(discovery.inspectedPaths || []);
  if (value.kind === 'compilation-hint') {
    const match = value.source.match(/^hint:([1-9][0-9]*)$/u);
    const index = match ? Number(match[1]) - 1 : -1;
    if (index < 0 || index >= compilationHints.length) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Anchor expansion cites an unavailable compilation hint: ${relatedPath}`,
        {
          path: relatedPath,
          evidence: value,
          availableHints: compilationHints.map((hint, offset) => ({
            source: `hint:${offset + 1}`,
            hint,
          })),
        },
      );
    }
  } else if (value.kind === 'program-contract') {
    if (
      value.source !== anchor
      || !discovery.inventory.anchoredPrograms?.some(
        (program) => program.genesisFile === anchor,
      )
    ) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Anchor expansion cites a Program contract that is not its anchor: ${relatedPath}`,
        { path: relatedPath, anchor, evidence: value },
      );
    }
  } else if (value.kind === 'stack-guidance') {
    const selectedStackGuidance = new Set([
      'genesis/stack.md',
      ...(discovery.stackContextPaths || []),
    ]);
    if (!selectedStackGuidance.has(value.source)) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Anchor expansion cites stack guidance that was not selected: ${relatedPath}`,
        {
          path: relatedPath,
          evidence: value,
          selectedStackGuidance: [...selectedStackGuidance].sort(),
        },
      );
    }
  } else if (value.kind === 'source-edge') {
    const adjacentEdges = discovery.source.edges.filter((edge) => (
      edge.from === relatedPath || edge.to === relatedPath
    ));
    const matched = adjacentEdges.some((edge) => (
      (edge.from === relatedPath && edge.to === value.source)
      || (edge.to === relatedPath && edge.from === value.source)
    ));
    if (!matched) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Anchor expansion cites a source relationship absent from the deterministic graph: ${relatedPath}`,
        {
          path: relatedPath,
          evidence: value,
          adjacentEdges,
          guidance: 'Use source-edge only with one exact adjacent endpoint shown here; package exports and re-exports remain distinct graph nodes.',
        },
      );
    }
  } else if (!inspected.has(value.source)) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Anchor expansion cites a project record that was not inspected: ${relatedPath}`,
      { path: relatedPath, evidence: value },
    );
  }
  return {
    kind: value.kind,
    source: value.source,
    reason: value.reason,
  };
}

function hintExactlyNamesPath(hint, file) {
  if (typeof hint !== 'string') return false;
  let offset = 0;
  while (offset <= hint.length) {
    const index = hint.indexOf(file, offset);
    if (index === -1) return false;
    const before = index === 0 ? undefined : hint[index - 1];
    const end = index + file.length;
    const after = end === hint.length ? undefined : hint[end];
    const boundary = (character) => (
      character === undefined
      || /[\s"'`()\[\]{}<>,:;=|]/u.test(character)
    );
    if (boundary(before) && boundary(after)) return true;
    offset = index + 1;
  }
  return false;
}

function selectedByConversionScope(file, scopes) {
  return (scopes || []).some((scope) => (
    scope.directory
      ? scope.path === '' || file === scope.path || file.startsWith(`${scope.path}/`)
      : file === scope.path
  ));
}

const GENERIC_ANCHOR_SEGMENTS = new Set([
  'bin',
  'client',
  'config',
  'genesis',
  'lib',
  'package',
  'packages',
  'public',
  'server',
  'src',
  'test',
  'tests',
]);

function exactMarkerTokens(value) {
  return new Set(
    String(value).toLowerCase().match(/[a-z0-9]+(?:-[a-z0-9]+)*/gu) || [],
  );
}

function selectedGeneratorFeatureMatches(discovery, compilationHints) {
  const hinted = new Set(
    compilationHints.flatMap((hint) => [...exactMarkerTokens(hint)]),
  );
  const selected = new Set();
  for (const anchor of discovery.fileAnchors || []) {
    const segments = anchor.toLowerCase().split('/');
    for (const [index, segment] of segments.entries()) {
      const normalized = index === segments.length - 1
        ? segment.split('.', 1)[0]
        : segment;
      if (
        normalized.length >= 3
        && !GENERIC_ANCHOR_SEGMENTS.has(normalized)
        && hinted.has(normalized)
      ) {
        selected.add(normalized);
      }
    }
  }
  if (selected.size === 0) return new Map();
  const matches = new Map();
  for (const file of discovery.source?.files || []) {
    for (const marker of file.generatorMarkers || []) {
      const tokens = exactMarkerTokens(marker);
      const features = [...selected].filter((feature) => tokens.has(feature));
      if (features.length === 0) continue;
      matches.set(file.path, {
        anchor: (discovery.fileAnchors || []).find((candidate) => (
          candidate.toLowerCase().split('/').includes(features[0])
        )) || null,
        features,
        marker,
      });
      break;
    }
  }
  return matches;
}

function validateUnrelatedPath(
  value,
  discovery,
  selectedFeatureMatches,
  workingTreeChanges,
  controllerAccountedPaths,
) {
  if (
    !exactKeys(value, ['path', 'reason'])
    || typeof value.reason !== 'string'
    || value.reason.trim().length === 0
  ) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      'Conversion proposal has a malformed unrelated-path record.',
      { unrelatedPath: value },
    );
  }
  const file = exactPath(value.path, 'Unrelated changed path');
  const change = workingTreeChanges.get(file);
  if (!change) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Unrelated path is not a reviewed working-tree change: ${file}`,
      { path: file },
    );
  }
  if (change.status === 'deleted' || controllerAccountedPaths.has(file)) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Controller-accounted absence or authority cannot be classified as unrelated: ${file}`,
      { path: file, status: change.status },
    );
  }
  const featureMatch = selectedFeatureMatches.get(file);
  if (featureMatch) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Changed generator registry contains the selected feature marker and cannot be classified as unrelated: ${file}`,
      {
        path: file,
        ...featureMatch,
        guidance: 'Classify this path in anchorExpansion with exact evidence, or return blocked when its disposition is uncertain.',
      },
    );
  }
  return { path: file, reason: value.reason };
}

function exactPackageTarget(value, label) {
  if (typeof value !== 'string' || !value.startsWith('./')) {
    fail('CONVERSION_PROPOSAL_INVALID', `${label} must be an exact relative package target.`, {
      target: value,
    });
  }
  const file = exactPath(value.slice(2), label);
  return `./${file}`;
}

function directTestConsumers(discovery, target, names = null) {
  const selectedNames = names ? new Set(names) : null;
  return [...new Set(
    (discovery.source?.edges || [])
      .filter((edge) => (
        edge.test === true
        && edge.to === target
        && (
          selectedNames === null
          || edge.names.includes('*')
          || edge.names.some((name) => selectedNames.has(name))
        )
      ))
      .map((edge) => edge.from),
  )].sort();
}

function diagnosticTestConsumers(discovery, target) {
  const targetBearingCodes = new Set([
    'DYNAMIC_SOURCE_IMPORT',
    'DYNAMIC_SOURCE_REQUIRE',
    'POTENTIAL_DYNAMIC_MODULE_URL_REFERENCE',
  ]);
  return [...new Set(
    (discovery.source?.testDiagnostics || [])
      .filter((diagnostic) => (
        targetBearingCodes.has(diagnostic.code)
        && diagnostic.details?.target === target
        && typeof diagnostic.details?.path === 'string'
      ))
      .map((diagnostic) => diagnostic.details.path),
  )].sort();
}

function requireModuleTestMigrations(modules, module, requiredTests, details) {
  const migrated = new Set(modules.flatMap((candidate) => (
    candidate.testMigrations.map((entry) => entry.path)
  )));
  const missingTestMigrations = requiredTests
    .filter((file) => !migrated.has(file))
    .sort();
  if (missingTestMigrations.length === 0) return;
  fail(
    'CONVERSION_PROPOSAL_INVALID',
    `Changed public boundary omits direct test-consumer migrations: ${details.path}`,
    {
      ...details,
      genesisFile: module.genesisFile,
      missingTestMigrations,
      guidance: 'Migrate every deterministically observed direct test consumer of a removed or changed public boundary. A test spanning several exact changed modules is claimed once in the complete proposal and the controller assigns its one physical write to the unique accepted Program consumer that transitively Uses the other related modules. Verify accepted behavior through the reviewed replacement surface rather than retaining an obsolete public API for tests.',
    },
  );
}

function acceptedMachineProgramPaths(discovery) {
  if (discovery.inventory?.programAuthority?.accepted !== true) return null;
  return new Set(
    (discovery.inventory.acceptedPrograms || [])
      .filter((program) => program.machineBindingRequired === true)
      .map((program) => program.genesisFile),
  );
}

function acceptedPackageDescriptorObligations(discovery) {
  if (discovery.inventory?.programAuthority?.accepted !== true) return [];
  const accepted = (discovery.inventory.acceptedPrograms || []).filter(
    (program) => program.machineBindingRequired === true,
  );
  return (discovery.inventory.packageDescriptors || []).map((descriptor) => {
    const acceptedPrimary = accepted.find(
      (program) => program.primary === descriptor.path,
    );
    if (acceptedPrimary) {
      return {
        ...descriptor,
        disposition: 'accepted-primary',
        ownerGenesisFile: acceptedPrimary.genesisFile,
      };
    }
    const rootTargets = new Set(
      (discovery.source?.files || [])
        .filter((file) => (
          file.packageBoundary?.manifestPath === descriptor.manifestPath
          && file.packageBoundary.subpaths.includes('.')
        ))
        .map((file) => file.path),
    );
    const rootOwners = accepted.filter((program) => rootTargets.has(program.primary));
    if (rootTargets.size === 1 && rootOwners.length <= 1) {
      const [ownerPrimary] = rootTargets;
      return {
        ...descriptor,
        disposition: 'root-adapter',
        ownerGenesisFile: rootOwners[0]?.genesisFile || null,
        ownerPrimary,
      };
    }
    return {
      ...descriptor,
      disposition: 'unresolved',
      ownerGenesisFile: null,
    };
  }).sort((left, right) => left.path.localeCompare(right.path));
}

function validateAcceptedProgramModuleSet(modules, discovery) {
  const accepted = acceptedMachineProgramPaths(discovery);
  if (accepted === null) return;
  const unexpectedGenesisFiles = modules
    .map((module) => module.genesisFile)
    .filter((genesisFile) => !accepted.has(genesisFile))
    .sort();
  if (unexpectedGenesisFiles.length === 0) return;
  fail(
    'CONVERSION_PROPOSAL_INVALID',
    'Conversion proposal invents modules outside the complete accepted Program.',
    {
      acceptedMachinePrograms: [...accepted].sort(),
      unexpectedGenesisFiles,
      guidance: 'Use only accepted Program modules whose machineBindingRequired value is true. A selected scope may realize a subset; metadata and type-only Program modules require no Machine binding and external implementation support does not authorize a new Program identity.',
    },
  );
}

function validateAcceptedPackageDescriptorOwnership(modules, discovery) {
  const obligations = new Map(
    acceptedPackageDescriptorObligations(discovery).map((entry) => [entry.path, entry]),
  );
  if (obligations.size === 0) return;
  const accepted = acceptedMachineProgramPaths(discovery);
  for (const module of modules) {
    for (const file of module.files.filter((entry) => obligations.has(entry.source))) {
      const obligation = obligations.get(file.source);
      const exactPath = file.source === file.target;
      const validAcceptedPrimary = obligation.disposition === 'accepted-primary'
        && file.role === 'primary'
        && module.primary === file.source
        && module.genesisFile === obligation.ownerGenesisFile;
      const validRootAdapter = obligation.disposition === 'root-adapter'
        && file.role === 'auxiliary'
        && module.primary === obligation.ownerPrimary
        && accepted.has(module.genesisFile)
        && (
          obligation.ownerGenesisFile === null
          || module.genesisFile === obligation.ownerGenesisFile
        );
      if (exactPath && (validAcceptedPrimary || validRootAdapter)) continue;
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Proposed package descriptor ownership contradicts accepted Program authority: ${file.source}`,
        {
          genesisFile: module.genesisFile,
          descriptor: file.source,
          role: file.role,
          primary: module.primary,
          target: file.target,
          obligation,
          guidance: 'Preserve accepted-primary descriptors as their exact accepted primary. Keep root-adapter descriptors only as exact fixed-path auxiliaries of the accepted ownerPrimary module. An unresolved descriptor cannot be assigned to accepted Program by conversion.',
        },
      );
    }
  }
  for (const obligation of obligations.values()) {
    if (obligation.disposition !== 'root-adapter') continue;
    const owner = modules.find((module) => (
      module.primary === obligation.ownerPrimary
      && accepted.has(module.genesisFile)
      && (
        obligation.ownerGenesisFile === null
        || module.genesisFile === obligation.ownerGenesisFile
      )
    ));
    if (!owner) continue;
    const exactAuxiliary = owner.files.some((file) => (
      file.source === obligation.path
      && file.target === obligation.path
      && file.role === 'auxiliary'
    ));
    if (exactAuxiliary) continue;
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Accepted root owner omits its deterministic package adapter: ${obligation.path}`,
      {
        genesisFile: owner.genesisFile,
        primary: owner.primary,
        descriptor: obligation.path,
        obligation,
        guidance: 'Include the exact package descriptor as an unchanged fixed-path auxiliary of this accepted root owner. Add an exact descriptor implementation change and direct test migrations only when one matching packageBoundaryChanges record requires them.',
      },
    );
  }
}

function validateAcceptedProgramOwnedFamilies(
  modules,
  discovery,
) {
  if (discovery.inventory?.programAuthority?.accepted !== true) return;
  const established = new Set(
    (discovery.inventory.acceptedPrograms || [])
      .filter((program) => (
        program.machineBindingRequired === true
        && program.machineBindingEstablished === true
      ))
      .map((program) => program.genesisFile),
  );
  const currentOwnedFamily = [
    ...(discovery.inventory.ownedPrimaries || []).map((file) => ({
      ...file,
      role: 'primary',
    })),
    ...(discovery.inventory.ownedAuxiliaries || []).map((file) => ({
      ...file,
      role: 'auxiliary',
    })),
    ...(discovery.inventory.ownedResources || []).map((file) => ({
      ...file,
      role: 'resource',
    })),
  ];
  for (const module of modules.filter((entry) => established.has(entry.genesisFile))) {
    const omittedOwnedFiles = currentOwnedFamily
      .filter((expected) => expected.genesisFile === module.genesisFile)
      .filter((expected) => {
        if (
          expected.role === 'resource'
          && module.resources.includes(expected.path)
        ) return false;
        if (module.files.some((file) => (
          file.source === expected.path
          && file.role === expected.role
        ))) return false;
        return true;
      });
    if (omittedOwnedFiles.length === 0) continue;
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Accepted established module omits part of its current owned family: ${module.genesisFile}`,
      {
        genesisFile: module.genesisFile,
        primary: module.primary,
        omittedOwnedFiles: omittedOwnedFiles.map(({ path: file, role }) => ({
          path: file,
          role,
        })),
        guidance: 'Include every currently owned primary and auxiliary source with its existing role and preserve every controller-derived immutable resource. A concrete reviewed auxiliary relocation may change its target. This proposal schema cannot prove a safe ownership removal, resource reparenting, or declassification, so return blocked and use a deliberate workflow instead of silently narrowing accepted Machine ownership.',
      },
    );
  }
}

function attachControllerRuntimeResources(modules, discovery) {
  const ownersBySource = new Map();
  for (const module of modules) {
    module.resources = [];
    for (const file of module.files) {
      for (const implementationPath of [file.source, file.target]) {
        if (!ownersBySource.has(implementationPath)) {
          ownersBySource.set(implementationPath, new Set());
        }
        ownersBySource.get(implementationPath).add(module.genesisFile);
      }
    }
  }
  const moduleByProgram = new Map(
    modules.map((module) => [module.genesisFile, module]),
  );
  const existingOwnerByResource = new Map();
  for (const entry of discovery.inventory?.ownedResources || []) {
    const resource = exactPath(entry.path, 'Owned Machine resource');
    const genesisFile = exactPath(entry.genesisFile, 'Owned resource Program');
    if (
      existingOwnerByResource.has(resource)
      && existingOwnerByResource.get(resource) !== genesisFile
    ) {
      fail(
        'CONVERSION_RESOURCE_OWNER_AMBIGUOUS',
        `Immutable Machine resource has more than one existing owner: ${resource}`,
        {
          path: resource,
          owners: [existingOwnerByResource.get(resource), genesisFile].sort(),
        },
      );
    }
    existingOwnerByResource.set(resource, genesisFile);
  }
  const derivedByModule = new Map(
    modules.map((module) => [module.genesisFile, new Set()]),
  );
  for (const entry of discovery.inventory?.runtimeResources || []) {
    if (
      !plainObject(entry)
      || !Array.isArray(entry.consumers)
      || entry.consumers.length === 0
    ) {
      fail(
        'CONVERSION_RESOURCE_EVIDENCE_INVALID',
        'Conversion discovery contains malformed runtime-resource evidence.',
        { resource: entry },
      );
    }
    const resource = exactPath(entry.path, 'Runtime resource');
    const consumers = [...new Set(entry.consumers.map((consumer) => (
      exactPath(consumer, 'Runtime resource consumer')
    )))].sort();
    if (consumers.length !== entry.consumers.length) {
      fail(
        'CONVERSION_RESOURCE_EVIDENCE_INVALID',
        `Runtime resource repeats a direct consumer: ${resource}`,
        { path: resource, consumers: entry.consumers },
      );
    }
    const resolvedOwners = new Set();
    const unresolvedConsumers = [];
    for (const consumer of consumers) {
      const owners = ownersBySource.get(consumer);
      if (!owners || owners.size === 0) {
        unresolvedConsumers.push(consumer);
        continue;
      }
      for (const owner of owners) resolvedOwners.add(owner);
    }
    if (resolvedOwners.size === 0) {
      if (entry.inScope !== true) continue;
      fail(
        'CONVERSION_RESOURCE_OWNER_UNRESOLVED',
        `In-scope runtime resource has no proposed module owner: ${resource}`,
        {
          path: resource,
          consumers,
          guidance: 'Propose the complete implementation owner for every selected runtime resource; resources themselves are attached by the controller and are never writable proposal files.',
        },
      );
    }
    if (resolvedOwners.size !== 1 || unresolvedConsumers.length > 0) {
      fail(
        'CONVERSION_RESOURCE_OWNER_AMBIGUOUS',
        `Runtime resource does not have one exact proposed module owner: ${resource}`,
        {
          path: resource,
          consumers,
          resolvedOwners: [...resolvedOwners].sort(),
          unresolvedConsumers,
          guidance: 'A fixed runtime resource may be claimed only when every direct production consumer belongs to one proposed module. Use explicit shared authority when consumers cross Program module boundaries.',
        },
      );
    }
    const [owner] = resolvedOwners;
    const existingOwner = existingOwnerByResource.get(resource);
    if (existingOwner && existingOwner !== owner) {
      fail(
        'CONVERSION_RESOURCE_REPARENT_FORBIDDEN',
        `Conversion cannot silently reparent an immutable Machine resource: ${resource}`,
        {
          path: resource,
          existingOwner,
          proposedOwner: owner,
          guidance: 'Use a deliberate reviewed ownership workflow for cross-module resource reparenting.',
        },
      );
    }
    derivedByModule.get(owner).add(resource);
  }
  for (const [resource, owner] of existingOwnerByResource) {
    if (!moduleByProgram.has(owner)) continue;
    if (!derivedByModule.get(owner).has(resource)) {
      fail(
        'CONVERSION_RESOURCE_RETIREMENT_UNPROVEN',
        `Accepted module no longer derives one of its immutable resources: ${resource}`,
        {
          path: resource,
          genesisFile: owner,
          guidance: 'Conversion cannot silently release or declassify an established resource. Restore its exact consumer relationship or use a deliberate reviewed ownership-removal workflow.',
        },
      );
    }
  }
  const resourcePaths = new Set(
    [...derivedByModule.values()].flatMap((paths) => [...paths]),
  );
  for (const module of modules) {
    const overlap = module.files.find((file) => (
      resourcePaths.has(file.source) || resourcePaths.has(file.target)
    ));
    if (overlap) {
      fail(
        'CONVERSION_RESOURCE_ROLE_CONFLICT',
        `A runtime resource cannot also be writable module implementation: ${overlap.source}`,
        {
          genesisFile: module.genesisFile,
          file: overlap,
        },
      );
    }
    const migrationOverlap = module.testMigrations.find((migration) => (
      resourcePaths.has(migration.path)
    ));
    if (migrationOverlap) {
      fail(
        'CONVERSION_RESOURCE_ROLE_CONFLICT',
        `A runtime resource cannot also be a writable test migration: ${migrationOverlap.path}`,
        {
          genesisFile: module.genesisFile,
          path: migrationOverlap.path,
        },
      );
    }
    module.resources = [...derivedByModule.get(module.genesisFile)].sort();
    if (module.machineBindingStatus === undefined) continue;
    const previouslyOwned = new Set([
      ...(discovery.inventory.ownedPrimaries || []),
      ...(discovery.inventory.ownedAuxiliaries || []),
      ...(discovery.inventory.ownedResources || []),
    ].filter((entry) => entry.genesisFile === module.genesisFile)
      .map((entry) => entry.path));
    const newlyManagedPaths = [...new Set([
      ...module.files.map((file) => file.target),
      ...module.resources,
    ].filter((file) => !previouslyOwned.has(file)))].sort();
    module.newlyManagedPaths = newlyManagedPaths;
    module.machineQualityRequired = (
      module.machineBindingStatus !== 'current'
      || newlyManagedPaths.length > 0
    );
  }
}

function validatePackageBoundaryChanges(values, discovery, modules) {
  if (!Array.isArray(values) || values.length > 64) {
    fail('CONVERSION_PROPOSAL_INVALID', 'Package-boundary changes must be a bounded list.');
  }
  const inspected = new Set(discovery.inspectedPaths || []);
  const owned = new Map();
  for (const module of modules) {
    for (const file of module.files) {
      owned.set(`./${file.target}`, {
        genesisFile: module.genesisFile,
        module,
        role: file.role,
        source: file.source,
        target: file.target,
      });
    }
  }
  const packageEntries = (discovery.source?.files || []).flatMap((file) => {
    const boundary = file.packageBoundary;
    if (!boundary) return [];
    return [{ file: file.path, ...boundary }];
  });
  const normalized = values.map((change) => {
    if (
      !exactKeys(change, [
        'path',
        'preserveBins',
        'preserveRootExport',
        'reason',
        'removeExports',
      ])
      || typeof change.reason !== 'string'
      || !change.reason.trim()
      || !Array.isArray(change.removeExports)
      || change.removeExports.length === 0
      || !Array.isArray(change.preserveBins)
    ) {
      fail('CONVERSION_PROPOSAL_INVALID', 'A package-boundary change is malformed.', {
        change,
      });
    }
    const manifestPath = exactPath(change.path, 'Package manifest path');
    if (path.posix.basename(manifestPath) !== 'package.json' || !inspected.has(manifestPath)) {
      fail('CONVERSION_PROPOSAL_INVALID', 'A package-boundary change must name an inspected package.json.', {
        path: manifestPath,
      });
    }
    const preserveRootExport = exactPackageTarget(
      change.preserveRootExport,
      'Preserved root export target',
    );
    const rootEvidence = packageEntries.find((entry) => (
      entry.manifestPath === manifestPath
      && entry.target === preserveRootExport
      && entry.subpaths.includes('.')
    ));
    if (!rootEvidence || !owned.has(preserveRootExport)) {
      fail('CONVERSION_PROPOSAL_INVALID', 'The preserved root package export is not an exact reviewed owned surface.', {
        path: manifestPath,
        target: preserveRootExport,
      });
    }
    const preserveBins = change.preserveBins.map((entry) => {
      if (
        !exactKeys(entry, ['name', 'target'])
        || typeof entry.name !== 'string'
        || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(entry.name)
      ) {
        fail('CONVERSION_PROPOSAL_INVALID', 'A preserved package command is malformed.', {
          path: manifestPath,
          command: entry,
        });
      }
      const target = exactPackageTarget(entry.target, 'Preserved package command target');
      const evidence = packageEntries.find((candidate) => (
        candidate.manifestPath === manifestPath
        && candidate.target === target
        && candidate.commands.includes(entry.name)
      ));
      if (!evidence || !owned.has(target)) {
        fail('CONVERSION_PROPOSAL_INVALID', 'A preserved package command is not an exact reviewed owned surface.', {
          path: manifestPath,
          name: entry.name,
          target,
        });
      }
      return { name: entry.name, target };
    }).sort((left, right) => left.name.localeCompare(right.name));
    if (new Set(preserveBins.map(({ name }) => name)).size !== preserveBins.length) {
      fail('CONVERSION_PROPOSAL_INVALID', 'A package-boundary change repeats a preserved command.', {
        path: manifestPath,
      });
    }
    const observedBins = packageEntries
      .filter((entry) => entry.manifestPath === manifestPath)
      .flatMap((entry) => entry.commands.map((name) => ({
        name,
        target: entry.target,
      })))
      .sort((left, right) => left.name.localeCompare(right.name));
    if (stableJson(preserveBins) !== stableJson(observedBins)) {
      fail('CONVERSION_PROPOSAL_INVALID', 'A package-boundary rewrite must preserve every reviewed command exactly.', {
        path: manifestPath,
        expected: observedBins,
        proposed: preserveBins,
      });
    }
    const removeExports = change.removeExports.map((entry) => {
      if (
        !exactKeys(entry, ['subpath', 'target'])
        || typeof entry.subpath !== 'string'
        || !/^\.\/[A-Za-z0-9._/-]+$/u.test(entry.subpath)
        || entry.subpath.includes('//')
        || entry.subpath.includes('*')
      ) {
        fail('CONVERSION_PROPOSAL_INVALID', 'A removed package export is malformed.', {
          path: manifestPath,
          export: entry,
        });
      }
      const target = exactPackageTarget(entry.target, 'Removed package export target');
      const evidence = packageEntries.find((candidate) => (
        candidate.manifestPath === manifestPath
        && candidate.target === target
        && candidate.subpaths.includes(entry.subpath)
      ));
      const owner = owned.get(target);
      if (!evidence || owner?.role !== 'auxiliary') {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          'Only an exact obsolete subpath retained as reviewed private implementation may be removed.',
          {
            path: manifestPath,
            subpath: entry.subpath,
            target,
            owner: owner || null,
          },
        );
      }
      return { subpath: entry.subpath, target };
    }).sort((left, right) => left.subpath.localeCompare(right.subpath));
    if (new Set(removeExports.map(({ subpath }) => subpath)).size !== removeExports.length) {
      fail('CONVERSION_PROPOSAL_INVALID', 'A package-boundary change repeats a removed export.', {
        path: manifestPath,
      });
    }
    const removedByTarget = new Map();
    for (const removed of removeExports) {
      if (!removedByTarget.has(removed.target)) removedByTarget.set(removed.target, new Set());
      removedByTarget.get(removed.target).add(removed.subpath);
    }
    for (const [target, removedSubpaths] of removedByTarget) {
      const evidence = packageEntries.find((entry) => (
        entry.manifestPath === manifestPath && entry.target === target
      ));
      const retainedSubpaths = (evidence?.subpaths || [])
        .filter((subpath) => !removedSubpaths.has(subpath))
        .sort();
      const sourcePath = target.slice(2);
      const sourceEvidence = discovery.source?.files?.find(
        (entry) => entry.path === sourcePath,
      );
      const independentBoundaryEvidence = (sourceEvidence?.boundaryEvidence || [])
        .filter((entry) => entry.kind !== 'package-export');
      if (
        target === preserveRootExport
        || (evidence?.commands || []).length > 0
        || retainedSubpaths.length > 0
        || independentBoundaryEvidence.length > 0
      ) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          'A removed package target still has an independent external boundary obligation.',
          {
            path: manifestPath,
            target,
            removedSubpaths: [...removedSubpaths].sort(),
            retainedSubpaths,
            commands: [...(evidence?.commands || [])].sort(),
            rootExport: target === preserveRootExport,
            independentBoundaryEvidence,
            guidance: 'Remove every named non-root subpath for this exact target, or keep the target as a required primary. Root exports, bins, and non-package entry evidence can never be waived by removeExports.',
          },
        );
      }
    }
    return {
      path: manifestPath,
      preserveRootExport,
      preserveBins,
      removeExports,
      reason: change.reason.trim(),
    };
  }).sort((left, right) => left.path.localeCompare(right.path));
  if (new Set(normalized.map(({ path: file }) => file)).size !== normalized.length) {
    fail('CONVERSION_PROPOSAL_INVALID', 'Package-boundary changes repeat a package manifest.');
  }
  const descriptors = discovery.inventory?.packageDescriptors || [];
  const acceptedPrograms = acceptedMachineProgramPaths(discovery);
  const acceptedDescriptorObligations = new Map(
    acceptedPackageDescriptorObligations(discovery).map((entry) => [entry.path, entry]),
  );
  for (const change of normalized) {
    const preservedRootOwner = owned.get(change.preserveRootExport);
    for (const descriptor of descriptors.filter((entry) => (
      entry.manifestPath === change.path
    ))) {
      const owner = owned.get(`./${descriptor.path}`);
      const reviewed = owner
        && owner.source === descriptor.path
        && owner.target === descriptor.path
        && owner.module.implementationChanges.some((entry) => (
          namesExactDiagnosticSubject(entry, descriptor.path)
        ));
      if (!reviewed) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          `Package-boundary change omits its matching package descriptor review: ${descriptor.path}`,
          {
            path: change.path,
            descriptor: descriptor.path,
            owner: owner
              ? { genesisFile: owner.genesisFile, role: owner.role }
              : null,
            guidance: 'Include the exact package descriptor as reviewed editable module source and name its path in a concrete implementationChanges entry, or return blocked when the accepted Program cannot own that descriptor migration.',
          },
        );
      }
      if (
        acceptedPrograms !== null
        && !(() => {
          const obligation = acceptedDescriptorObligations.get(descriptor.path);
          if (
            obligation?.disposition === 'accepted-primary'
            && owner.role === 'primary'
            && owner.genesisFile === obligation.ownerGenesisFile
          ) return true;
          return obligation?.disposition === 'root-adapter'
            && owner.role === 'auxiliary'
            && owner.module.primary === obligation.ownerPrimary
            && (
              obligation.ownerGenesisFile === null
              || owner.genesisFile === obligation.ownerGenesisFile
            )
            && acceptedPrograms.has(owner.genesisFile)
            && preservedRootOwner?.role === 'primary'
            && owner.module === preservedRootOwner.module;
        })()
      ) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          `Accepted Program descriptor ownership contradicts its deterministic package obligation: ${descriptor.path}`,
          {
            path: change.path,
            descriptor: descriptor.path,
            descriptorOwner: {
              genesisFile: owner.genesisFile,
              role: owner.role,
            },
            preservedRootOwner: preservedRootOwner
              ? {
                genesisFile: preservedRootOwner.genesisFile,
                role: preservedRootOwner.role,
              }
              : null,
            obligation: acceptedDescriptorObligations.get(descriptor.path) || null,
            guidance: 'Preserve an accepted descriptor Program as its exact primary. Otherwise keep an exact root-adapter descriptor as a fixed-path auxiliary of the accepted Program module owning preserveRootExport. Name its concrete edit and direct test migrations; do not invent a Program module.',
          },
        );
      }
      requireModuleTestMigrations(
        modules,
        owner.module,
        [
          ...directTestConsumers(discovery, descriptor.path),
          ...diagnosticTestConsumers(discovery, descriptor.path),
        ],
        {
          path: descriptor.path,
          packageManifest: change.path,
          reason: 'matching-package-descriptor-change',
        },
      );
    }
    for (const removed of change.removeExports) {
      const owner = owned.get(removed.target);
      requireModuleTestMigrations(
        modules,
        owner.module,
        [
          ...directTestConsumers(discovery, removed.target.slice(2)),
          ...diagnosticTestConsumers(discovery, removed.target.slice(2)),
        ],
        {
          path: removed.target.slice(2),
          packageManifest: change.path,
          removedSubpath: removed.subpath,
          reason: 'removed-package-export',
        },
      );
    }
  }
  if (acceptedPrograms !== null) {
    const descriptorsByPath = new Map(
      descriptors.map((descriptor) => [descriptor.path, descriptor]),
    );
    for (const module of modules) {
      for (const file of module.files.filter((entry) => (
        entry.role === 'auxiliary'
        && entry.source.endsWith('package.descriptor.mjs')
      ))) {
        const descriptor = descriptorsByPath.get(file.source);
        const obligation = acceptedDescriptorObligations.get(file.source);
        const matchingChanges = descriptor
          ? normalized.filter((change) => change.path === descriptor.manifestPath)
          : [];
        const exactRootAdapter = obligation?.disposition === 'root-adapter'
          && obligation.ownerPrimary === module.primary
          && (
            obligation.ownerGenesisFile === null
            || obligation.ownerGenesisFile === module.genesisFile
          )
          && acceptedPrograms.has(module.genesisFile)
          && file.source === file.target;
        if (!exactRootAdapter) {
          fail(
            'CONVERSION_PROPOSAL_INVALID',
            `Accepted Program cannot privately adopt a package descriptor outside its exact root-adapter obligation: ${file.source}`,
            {
              genesisFile: module.genesisFile,
              descriptor: file.source,
              obligation: obligation || null,
            },
          );
        }
        if (matchingChanges.length === 1) continue;
        const claimsEdit = module.implementationChanges.some((entry) => (
          namesExactDiagnosticSubject(entry, file.source)
        ));
        if (matchingChanges.length === 0 && !claimsEdit) continue;
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          `Accepted root-adapter descriptor has no coherent package-boundary disposition: ${file.source}`,
          {
            genesisFile: module.genesisFile,
            descriptor: file.source,
            manifestPath: descriptor?.manifestPath || null,
            matchingPackageBoundaryChanges: matchingChanges.map(({ path: manifest }) => manifest),
            claimsEdit,
            guidance: 'Adopt an unchanged root adapter without a fabricated edit, or pair an exact descriptor edit and direct test migrations with the one matching packageBoundaryChanges record.',
          },
        );
      }
    }
  }
  return normalized;
}

function validateChangedPackageExportTestMigrations(modules, discovery) {
  const evidenceByPath = new Map(
    (discovery.source?.files || []).map((file) => [file.path, file]),
  );
  for (const module of modules) {
    const evidence = evidenceByPath.get(module.primary);
    if (!evidence?.packageBoundary?.subpaths?.includes('.')) continue;
    const observed = new Set(
      evidence.exports
        .filter((entry) => entry.publicCandidate && entry.name !== '*')
        .map((entry) => entry.name),
    );
    const planned = new Set(
      module.publicSymbols
        .filter((entry) => ['class', 'function', 'value'].includes(entry.kind))
        .map((entry) => entry.name.replace(/\(\)$/u, '')),
    );
    const removed = [...observed].filter((name) => !planned.has(name)).sort();
    const added = [...planned].filter((name) => !observed.has(name)).sort();
    if (removed.length === 0 && added.length === 0) continue;
    requireModuleTestMigrations(
      modules,
      module,
      [
        ...directTestConsumers(discovery, module.primary, removed),
        ...diagnosticTestConsumers(discovery, module.primary),
      ],
      {
        path: module.primary,
        packageManifest: evidence.packageBoundary.manifestPath,
        removedExports: removed,
        addedExports: added,
        reason: 'changed-package-root-exports',
      },
    );
  }
}

function implementationChangeSubjects(module, discovery) {
  const changed = new Map();
  const evidenceByPath = new Map(
    (discovery.source?.files || []).map((file) => [file.path, file]),
  );
  const markWholePath = (file) => changed.set(file, null);
  const markNamedSymbols = (file, names) => {
    if (changed.has(file) && changed.get(file) === null) return;
    const selected = changed.get(file) || new Set();
    for (const name of names) selected.add(name);
    changed.set(file, selected);
  };
  for (const file of module.files) {
    if (file.source !== file.target) {
      markWholePath(file.source);
      markWholePath(file.target);
    }
  }
  for (const entry of module.implementationChanges) {
    const matched = module.files.filter((file) => (
      namesExactDiagnosticSubject(entry, file.source)
      || namesExactDiagnosticSubject(entry, file.target)
    ));
    if (matched.length === 0) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Implementation change does not name an exact owned path: ${module.genesisFile}`,
        {
          genesisFile: module.genesisFile,
          change: entry,
          ownedPaths: [...new Set(module.files.flatMap((file) => (
            [file.source, file.target]
          )))].sort(),
          guidance: 'Name the exact primary or auxiliary source path in every concrete implementationChanges entry.',
        },
      );
    }
    for (const file of matched) {
      const observedSymbols = (evidenceByPath.get(file.source)?.exports || [])
        .map(({ name }) => name)
        .filter((name) => (
          name !== '*' && namesExactDiagnosticSubject(entry, name)
        ));
      if (observedSymbols.length > 0) {
        markNamedSymbols(file.source, observedSymbols);
      } else {
        markWholePath(file.source);
      }
      if (file.target !== file.source) markWholePath(file.target);
    }
  }
  return [...changed]
    .map(([file, names]) => ({
      path: file,
      names: names === null ? null : [...names].sort(),
    }))
    .sort((left, right) => left.path.localeCompare(right.path));
}

function validateImplementationChangeTestMigrations(modules, discovery) {
  const diagnostics = discovery.source?.testDiagnostics || [];
  const changedModules = modules.map((module) => ({
    module,
    subjects: implementationChangeSubjects(module, discovery),
  })).filter(({ subjects }) => subjects.length > 0);
  for (const { module, subjects } of changedModules) {
    const targets = new Set(subjects.map(({ path: file }) => file));
    const required = [
      ...subjects.flatMap(({ path: file, names }) => (
        directTestConsumers(discovery, file, names)
      )),
      ...diagnostics
        .filter((diagnostic) => (
          typeof diagnostic.details?.target === 'string'
          && targets.has(diagnostic.details.target)
        ))
        .map((diagnostic) => diagnostic.details.path),
    ];
    requireModuleTestMigrations(
      modules,
      module,
      [...new Set(required)].sort(),
      {
        path: module.primary,
        changedSubjects: subjects,
        reason: 'changed-implementation-test-coverage',
      },
    );
  }
}

function programUseProviderPath(provider) {
  if (typeof provider !== 'string' || !provider.startsWith('@/')) return null;
  const relative = provider.slice(2).split('#', 1)[0];
  return relative ? `genesis/${relative}` : null;
}

function authoritativeProgramContracts(discovery) {
  const contracts = new Map();
  for (const collection of [
    discovery.inventory?.unestablishedPrograms || [],
    discovery.inventory?.anchoredPrograms || [],
    discovery.inventory?.acceptedPrograms || [],
  ]) {
    for (const contract of collection) {
      if (
        typeof contract?.genesisFile !== 'string'
        || !Array.isArray(contract.publicUses)
      ) continue;
      contracts.set(contract.genesisFile, contract);
    }
  }
  return contracts;
}

function transitiveProgramDependencies(genesisFile, contracts) {
  const dependencies = new Set();
  const visited = new Set([genesisFile]);
  const pending = [genesisFile];
  while (pending.length > 0) {
    const current = pending.pop();
    for (const use of contracts.get(current)?.publicUses || []) {
      const provider = programUseProviderPath(use.provider);
      if (!provider || provider === genesisFile) continue;
      dependencies.add(provider);
      if (visited.has(provider)) continue;
      visited.add(provider);
      pending.push(provider);
    }
  }
  return dependencies;
}

function uniqueTestMigrationConvergenceOwner({
  discovery,
  eligibleModules,
  path: testPath,
}) {
  if (eligibleModules.length === 1) return eligibleModules[0];
  const contracts = authoritativeProgramContracts(discovery);
  const candidates = eligibleModules.filter((genesisFile) => {
    const dependencies = transitiveProgramDependencies(genesisFile, contracts);
    return eligibleModules.every((related) => (
      related === genesisFile || dependencies.has(related)
    ));
  });
  if (candidates.length === 1) return candidates[0];
  fail(
    'CONVERSION_PROPOSAL_INVALID',
    `Cross-module test migration has no unique accepted Program convergence owner: ${testPath}`,
    {
      path: testPath,
      eligibleModules,
      convergenceCandidates: candidates.sort(),
      programUses: eligibleModules.map((genesisFile) => ({
        genesisFile,
        publicUses: contracts.get(genesisFile)?.publicUses || [],
        transitiveDependencies: [
          ...transitiveProgramDependencies(genesisFile, contracts),
        ].sort(),
      })),
      guidance: 'A test spanning several exact changed modules must be written once by the unique related consumer whose accepted Program transitively Uses every other related module. Do not select an owner alphabetically or from implementation import order. Split the test deliberately or return blocked when the accepted Program has no such convergence point.',
    },
  );
}

function mergedTestMigrationReason(claims, ownerGenesisFile) {
  const ordered = [...claims].sort((left, right) => (
    left.genesisFile.localeCompare(right.genesisFile)
    || left.migration.reason.localeCompare(right.migration.reason)
  ));
  const reasons = [];
  const seen = new Set();
  for (const claim of ordered) {
    if (seen.has(claim.migration.reason)) continue;
    seen.add(claim.migration.reason);
    reasons.push(claim);
  }
  if (reasons.length === 1) return reasons[0].migration.reason;
  return reasons
    .sort((left, right) => (
      Number(right.genesisFile === ownerGenesisFile)
      - Number(left.genesisFile === ownerGenesisFile)
      || left.genesisFile.localeCompare(right.genesisFile)
    ))
    .map(({ genesisFile, migration }) => `${genesisFile}: ${migration.reason}`)
    .join(' ');
}

function validateTestMigrationRelevance(
  modules,
  discovery,
  packageBoundaryChanges,
) {
  const allowedByModule = new Map(
    modules.map((module) => [module.genesisFile, new Set()]),
  );
  const changedModules = new Set();
  const changedPackageManifests = new Set(
    packageBoundaryChanges.map((change) => change.path),
  );
  const unchangedAcceptedRootAdapters = new Set(
    acceptedPackageDescriptorObligations(discovery)
      .filter((obligation) => (
        obligation.disposition === 'root-adapter'
        && !changedPackageManifests.has(obligation.manifestPath)
      ))
      .map((obligation) => obligation.path),
  );
  const allow = (module, tests) => {
    if (!module) return;
    const allowed = allowedByModule.get(module.genesisFile);
    for (const test of tests) allowed.add(test);
  };
  for (const module of modules) {
    const subjects = implementationChangeSubjects(module, discovery);
    for (const subject of subjects) {
      allow(module, [
        ...directTestConsumers(discovery, subject.path, subject.names),
        ...diagnosticTestConsumers(discovery, subject.path),
      ]);
    }
    if (subjects.length > 0) {
      changedModules.add(module.genesisFile);
    }
    const establishedAuxiliaries = new Set(
      (discovery.inventory.ownedAuxiliaries || [])
        .filter((file) => file.genesisFile === module.genesisFile)
        .map((file) => file.path),
    );
    for (const file of module.files.filter((entry) => (
      entry.role === 'auxiliary'
      && !establishedAuxiliaries.has(entry.source)
      && !unchangedAcceptedRootAdapters.has(entry.source)
    ))) {
      allow(module, [
        ...directTestConsumers(discovery, file.source),
        ...diagnosticTestConsumers(discovery, file.source),
      ]);
    }
  }
  const moduleOwningTarget = (target) => modules.find((module) => (
    module.files.some((file) => file.target === target)
  ));
  const packageDescriptors = discovery.inventory?.packageDescriptors || [];
  for (const change of packageBoundaryChanges) {
    for (const descriptor of packageDescriptors.filter((entry) => (
      entry.manifestPath === change.path
    ))) {
      const owner = moduleOwningTarget(descriptor.path);
      if (!owner) continue;
      changedModules.add(owner.genesisFile);
      allow(owner, [
        ...directTestConsumers(discovery, descriptor.path),
        ...diagnosticTestConsumers(discovery, descriptor.path),
      ]);
    }
    for (const removed of change.removeExports) {
      const target = removed.target.slice(2);
      const owner = moduleOwningTarget(target);
      if (!owner) continue;
      changedModules.add(owner.genesisFile);
      allow(owner, [
        ...directTestConsumers(discovery, target),
        ...diagnosticTestConsumers(discovery, target),
      ]);
    }
  }
  const eligibleByTest = new Map();
  for (const [genesisFile, tests] of allowedByModule) {
    for (const test of tests) {
      if (!eligibleByTest.has(test)) eligibleByTest.set(test, []);
      eligibleByTest.get(test).push(genesisFile);
    }
  }
  const claimsByTest = new Map();
  for (const module of modules) {
    const localClaims = new Set();
    for (const migration of module.testMigrations) {
      if (localClaims.has(migration.path)) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          `Test migration is repeated within one module: ${migration.path}`,
          {
            path: migration.path,
            genesisFile: module.genesisFile,
            guidance: 'List a test path at most once per module. The controller normalizes exact cross-module relationships to one physical write.',
          },
        );
      }
      localClaims.add(migration.path);
      if (!claimsByTest.has(migration.path)) claimsByTest.set(migration.path, []);
      claimsByTest.get(migration.path).push({
        genesisFile: module.genesisFile,
        migration,
      });
    }
  }
  const normalizedByModule = new Map(
    modules.map((module) => [module.genesisFile, []]),
  );
  for (const [testPath, claims] of [...claimsByTest].sort(([left], [right]) => (
    left.localeCompare(right)
  ))) {
    const eligibleModules = [...new Set(eligibleByTest.get(testPath) || [])].sort();
    const ineligibleClaims = claims
      .filter((claim) => !eligibleModules.includes(claim.genesisFile))
      .map((claim) => claim.genesisFile)
      .sort();
    if (eligibleModules.length === 0 || ineligibleClaims.length > 0) {
      const first = claims[0];
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Test migration has no unique deterministic relationship to one or more claiming modules: ${testPath}`,
        {
          path: testPath,
          genesisFile: first.genesisFile,
          claimingModules: claims.map((claim) => claim.genesisFile).sort(),
          ineligibleClaims,
          eligibleModules,
          changedModules: [...changedModules].sort(),
          guidance: 'List only tests linked by an exact source edge or target-bearing diagnostic to a changed path, newly private auxiliary, or package/descriptor subject of every claiming module. Targetless analysis uncertainty never grants a managed test write; final Stack Verify remains the fail-safe.',
        },
      );
    }
    const ownerGenesisFile = uniqueTestMigrationConvergenceOwner({
      discovery,
      eligibleModules,
      path: testPath,
    });
    normalizedByModule.get(ownerGenesisFile).push({
      path: testPath,
      reason: mergedTestMigrationReason(claims, ownerGenesisFile),
      ...(eligibleModules.length > 1 ? { relatedModules: eligibleModules } : {}),
    });
  }
  for (const module of modules) {
    module.testMigrations = normalizedByModule.get(module.genesisFile)
      .sort((left, right) => left.path.localeCompare(right.path));
  }
}

export function validateConversionProposal(
  value,
  discovery,
  {
    compilationHints = [],
    currentBlueprint = undefined,
    technologyStack = null,
  } = {},
) {
  const inputVersion = value?.schemaVersion;
  const legacy = inputVersion === 1 || inputVersion === 2;
  const priorSurfaceSchema = [1, 2, 3, 4].includes(inputVersion);
  if (inputVersion === 1 && plainObject(value) && Array.isArray(value.modules)) {
    value = {
      ...value,
      schemaVersion: PROPOSAL_VERSION,
      anchorExpansion: [],
      unrelatedPaths: [],
      modules: value.modules.map((module) => ({
        ...module,
        environment: 'project',
        publicBoundary: inferredLegacyPublicBoundary(module),
      })),
    };
  } else if (inputVersion === 2 && plainObject(value)) {
    value = {
      ...value,
      schemaVersion: PROPOSAL_VERSION,
      anchorExpansion: [],
      unrelatedPaths: [],
    };
  } else if (inputVersion === 3 && plainObject(value)) {
    value = {
      ...value,
      schemaVersion: PROPOSAL_VERSION,
    };
  }
  if (priorSurfaceSchema && plainObject(value)) {
    value = {
      ...value,
      schemaVersion: PROPOSAL_VERSION,
      packageBoundaryChanges: [],
      modules: Array.isArray(value.modules)
        ? value.modules.map((module) => ({
          ...module,
          publicSurfaces: inferredLegacyPublicSurfaces(module, discovery),
        }))
        : value.modules,
    };
  }
  const expectedTopLevelKeys = [
    'anchorExpansion',
    'blueprint',
    'diagnostics',
    'finalArtifacts',
    'modules',
    'packageBoundaryChanges',
    'schemaVersion',
    'status',
    'summary',
    'unrelatedPaths',
  ];
  if (
    !exactKeys(value, expectedTopLevelKeys)
    || value.schemaVersion !== PROPOSAL_VERSION
    || !['blocked', 'ready'].includes(value.status)
    || typeof value.summary !== 'string'
    || (value.blueprint !== null && typeof value.blueprint !== 'string')
    || !Array.isArray(value.modules)
    || !Array.isArray(value.packageBoundaryChanges)
    || !Array.isArray(value.finalArtifacts)
    || !Array.isArray(value.anchorExpansion)
    || !Array.isArray(value.unrelatedPaths)
    || !Array.isArray(value.diagnostics)
    || value.diagnostics.some((entry) => typeof entry !== 'string')
  ) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      'Conversion proposal has a malformed top-level schema.',
      {
        expectedKeys: expectedTopLevelKeys,
        actualKeys: plainObject(value) ? Object.keys(value).sort() : null,
        expected: {
          schemaVersion: PROPOSAL_VERSION,
          status: ['blocked', 'ready'],
          summary: 'string',
          blueprint: 'complete Blueprint source for ready proposals, otherwise null',
          modules: 'array',
          packageBoundaryChanges: 'array',
          finalArtifacts: 'array',
          anchorExpansion: 'array',
          unrelatedPaths: 'array',
          diagnostics: 'array of strings',
        },
        actual: plainObject(value)
          ? {
            schemaVersion: value.schemaVersion,
            status: value.status,
            summary: typeof value.summary,
            modules: Array.isArray(value.modules) ? 'array' : typeof value.modules,
            finalArtifacts: Array.isArray(value.finalArtifacts)
              ? 'array'
              : typeof value.finalArtifacts,
            diagnostics: Array.isArray(value.diagnostics)
              ? `array containing ${value.diagnostics.map((entry) => typeof entry).join(', ')}`
              : typeof value.diagnostics,
          }
          : { valueType: Array.isArray(value) ? 'array' : typeof value },
      },
    );
  }
  const adoptionEntries = [
    ...discovery.inventory.supportedUnowned,
    ...(discovery.inventory.unsupportedProduction || []),
    ...(discovery.inventory.unclassified || []),
  ];
  const anchoredPrograms = new Map(
    (discovery.inventory.anchoredPrograms || [])
      .filter((entry) => !entry.established && entry.planningRequired !== false)
      .map((entry) => [entry.genesisFile, entry]),
  );
  const explicitlyAnchoredEstablishedPrograms = new Map(
    (discovery.inventory.anchoredPrograms || [])
      .filter((entry) => (
        entry.established
        && typeof entry.primary === 'string'
      ))
      .map((entry) => [entry.genesisFile, entry]),
  );
  const authoritativePrograms = new Map(
    (discovery.inventory.unestablishedPrograms || [])
      .map((entry) => [entry.genesisFile, entry]),
  );
  for (const [genesisFile, entry] of anchoredPrograms) {
    authoritativePrograms.set(genesisFile, entry);
  }
  const acceptedProgramContracts = new Map(
    (discovery.inventory.acceptedPrograms || [])
      .filter((entry) => entry.machineBindingRequired === true)
      .map((entry) => [entry.genesisFile, {
        ...entry,
        established: entry.machineBindingEstablished === true,
      }]),
  );
  const proposalProgramContracts = new Map([
    ...authoritativePrograms,
    ...explicitlyAnchoredEstablishedPrograms,
    ...acceptedProgramContracts,
  ]);
  const explicitlyAnchoredEstablishedPrimaries = new Set(
    [...explicitlyAnchoredEstablishedPrograms.values()]
      .map((entry) => entry.primary),
  );
  const discoveredSourcePaths = new Set(
    (discovery.source?.files || []).map((entry) => entry.path),
  );
  const acceptedOwnedFiles = [
    ...(discovery.inventory.ownedPrimaries || []),
    ...(discovery.inventory.ownedAuxiliaries || []),
  ].filter((entry) => (
    acceptedProgramContracts.has(entry.genesisFile)
    && discoveredSourcePaths.has(entry.path)
  ));
  const sourcePaths = new Set([
    ...adoptionEntries.map((entry) => entry.path),
    ...[...authoritativePrograms.values()]
      .map((entry) => entry.primary)
      .filter(Boolean),
    ...[...explicitlyAnchoredEstablishedPrograms.values()]
      .map((entry) => entry.primary),
    ...[...acceptedProgramContracts.values()]
      .map((entry) => entry.primary)
      .filter((entry) => entry && discoveredSourcePaths.has(entry)),
    ...acceptedOwnedFiles.map((entry) => entry.path),
  ]);
  const sourceEvidence = new Map(
    (discovery.source?.files || []).map((entry) => [entry.path, entry]),
  );
  const retainedArtifacts = new Set(
    (discovery.inventory.finalArtifacts || []).map((entry) => entry.path),
  );
  const selectedDocumentAnchors = new Set(
    (discovery.fileAnchors || []).filter((file) => {
      const evidence = sourceEvidence.get(file);
      return targetDescriptor(file)?.kind === 'document'
        && evidence?.boundary === true
        && evidence.boundaryKind === 'document';
    }),
  );
  const directDocumentCandidates = new Map();
  for (const edge of discovery.source?.edges || []) {
    const targetEvidence = sourceEvidence.get(edge.to);
    if (
      edge.test
      || !selectedDocumentAnchors.has(edge.from)
      || targetDescriptor(edge.to)?.kind !== 'document'
      || !retainedArtifacts.has(edge.to)
      || targetEvidence?.boundary !== false
    ) continue;
    if (!directDocumentCandidates.has(edge.to)) {
      directDocumentCandidates.set(edge.to, new Set());
    }
    directDocumentCandidates.get(edge.to).add(edge.from);
  }
  const directDocumentAuxiliaryAnchors = new Map();
  for (const [file, anchors] of directDocumentCandidates) {
    if (anchors.size !== 1) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `A linked Markdown support file has more than one selected document anchor: ${file}`,
        {
          path: file,
          anchors: [...anchors].sort(),
        },
      );
    }
    const [anchor] = anchors;
    directDocumentAuxiliaryAnchors.set(file, anchor);
    sourcePaths.add(file);
  }
  const scopedSourcePaths = new Set(
    adoptionEntries
      .filter((entry) => entry.inScope)
      .map((entry) => entry.path),
  );
  for (const program of anchoredPrograms.values()) {
    if (program.primary) scopedSourcePaths.add(program.primary);
  }
  for (const program of acceptedProgramContracts.values()) {
    if (
      program.primary
      && (discovery.scopes || []).some((scope) => (
        scope.directory
          ? program.primary === scope.path || program.primary.startsWith(`${scope.path}/`)
          : program.primary === scope.path
      ))
    ) scopedSourcePaths.add(program.primary);
  }
  const testPaths = new Set(discovery.inventory.tests.map((entry) => entry.path));
  const modules = value.modules.map((entry) => (
    validateModule(
      entry,
      sourcePaths,
      testPaths,
      discovery,
      technologyStack,
      {
        allowTargetBound: legacy,
        anchoredProgram: proposalProgramContracts.get(entry.genesisFile) || null,
        directDocumentAuxiliaryAnchors,
      },
    )
  ));
  attachControllerRuntimeResources(modules, discovery);
  validateAcceptedProgramModuleSet(modules, discovery);
  validateAcceptedPackageDescriptorOwnership(modules, discovery);
  validateAcceptedProgramOwnedFamilies(modules, discovery);
  const packageBoundaryChanges = validatePackageBoundaryChanges(
    value.packageBoundaryChanges,
    discovery,
    modules,
  );
  const finalArtifacts = value.finalArtifacts.map((entry) => {
    if (
      !exactKeys(entry, ['path', 'reason'])
      || typeof entry.reason !== 'string'
      || entry.reason.length === 0
    ) {
      fail('CONVERSION_PROPOSAL_INVALID', 'Conversion proposal has a malformed final artifact.', {
        artifact: entry,
      });
    }
    const file = exactPath(entry.path, 'Final-artifact path');
    if (!sourcePaths.has(file)) {
      fail('CONVERSION_PROPOSAL_INVALID', `Final artifact was not an unowned conversion candidate: ${file}`, {
        path: file,
      });
    }
    if (
      !scopedSourcePaths.has(file)
      && (legacy || (discovery.fileAnchors || []).length === 0)
    ) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Final artifact is outside the selected conversion scope: ${file}`,
        {
          path: file,
        guidance: 'Leave unselected source pending, or use the current file-anchor schema with explicit final-artifact relationship evidence.',
        },
      );
    }
    return { path: file, reason: entry.reason };
  });
  const accounted = new Map();
  const targetClaims = new Map();
  const account = (file, location) => {
    if (accounted.has(file)) {
      fail('CONVERSION_PROPOSAL_INVALID', `Source file is proposed more than once: ${file}`, {
        path: file,
        first: accounted.get(file),
        second: location,
      });
    }
    accounted.set(file, location);
  };
  for (const module of modules) {
    for (const file of module.files) {
      account(file.source, module.genesisFile);
      if (targetClaims.has(file.target)) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          `Implementation target is claimed more than once: ${file.target}`,
          {
            path: file.target,
            first: targetClaims.get(file.target),
            second: module.genesisFile,
          },
        );
      }
      targetClaims.set(file.target, module.genesisFile);
      if (file.source !== file.target && sourcePaths.has(file.target)) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          `A relocated implementation would overwrite another discovered source: ${file.target}`,
          {
            source: file.source,
            target: file.target,
            genesisFile: module.genesisFile,
          },
        );
      }
    }
  }
  for (const artifact of finalArtifacts) account(artifact.path, 'final artifact');
  const expectedExpansion = new Map();
  for (const module of modules) {
    for (const file of module.files) {
      if (
        !scopedSourcePaths.has(file.source)
        && !explicitlyAnchoredEstablishedPrimaries.has(file.source)
      ) {
        expectedExpansion.set(file.source, 'owned-implementation');
      }
    }
    for (const migration of module.testMigrations) {
      const test = discovery.inventory.tests.find(
        (entry) => entry.path === migration.path,
      );
      if (test && !test.inScope) {
        expectedExpansion.set(migration.path, 'test-migration');
      }
    }
  }
  for (const artifact of finalArtifacts) {
    if (!scopedSourcePaths.has(artifact.path)) {
      expectedExpansion.set(artifact.path, 'final-artifact');
    }
  }
  if (
    legacy
    && (discovery.fileAnchors || []).length > 0
    && expectedExpansion.size > 0
  ) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      'A file-anchor proposal that adopts related paths must use the current evidence schema.',
      {
        expectedSchemaVersion: PROPOSAL_VERSION,
        relatedPaths: [...expectedExpansion.keys()].sort(),
        guidance: `Return schema version ${PROPOSAL_VERSION} with anchorExpansion evidence and explicit unrelated changed paths.`,
      },
    );
  }
  let blueprint = null;
  if (value.status === 'ready') {
    if (typeof value.blueprint !== 'string') {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        'A ready conversion proposal must contain the complete current application Blueprint.',
      );
    }
    blueprint = parseBlueprintSource(value.blueprint, {
      requireDescription: true,
    }).source;
    if (
      discovery.inventory?.programAuthority?.accepted === true
      && discovery.inventory.programAuthority.blueprintCurrent === true
    ) {
      const authority = discovery.inventory.programAuthority;
      if (
        typeof currentBlueprint?.source !== 'string'
        || typeof currentBlueprint?.contentHash !== 'string'
        || typeof authority.blueprintContentHash !== 'string'
        || typeof authority.blueprintSourceHash !== 'string'
      ) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          'Accepted current Blueprint authority is missing from controller evidence.',
          {
            path: BLUEPRINT_PATH,
            guidance: 'Re-run conversion planning so the controller can read and freeze the current accepted Blueprint.',
          },
        );
      }
      const acceptedBlueprint = parseBlueprintSource(currentBlueprint.source, {
        requireDescription: true,
      }).source;
      const acceptedSourceHash = sha256(acceptedBlueprint);
      if (
        currentBlueprint.contentHash !== authority.blueprintContentHash
        || acceptedSourceHash !== authority.blueprintSourceHash
      ) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          'Controller Blueprint evidence differs from the accepted conversion authority.',
          {
            path: BLUEPRINT_PATH,
            acceptedContentHash: authority.blueprintContentHash,
            observedContentHash: currentBlueprint.contentHash,
            acceptedSourceHash: authority.blueprintSourceHash,
            observedSourceHash: acceptedSourceHash,
          },
        );
      }
      if (blueprint !== acceptedBlueprint || sha256(blueprint) !== authority.blueprintSourceHash) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          'Ready conversion proposal changes the accepted current Blueprint authority.',
          {
            path: BLUEPRINT_PATH,
            expectedSourceHash: sha256(acceptedBlueprint),
            proposedSourceHash: sha256(blueprint),
            guidance: 'Copy currentBlueprint exactly after normalization. Accepted current product authority cannot be rewritten during Machine conversion.',
          },
        );
      }
    }
  } else if (typeof value.blueprint === 'string') {
    blueprint = parseBlueprintSource(value.blueprint).source;
  }
  if (
    value.status === 'ready'
    && modules.length === 0
    && availableProgramContracts(discovery).length === 0
    && (discovery.inventory.completeModules || []).length === 0
    && (discovery.inventory.partialModules || []).length === 0
  ) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      'A ready conversion cannot accept a Blueprint without a non-empty complete Program.',
      {
        guidance: 'Propose at least one supported Program boundary, or return blocked when the inspected Machine cannot provide one.',
      },
    );
  }
  const fileAnchors = new Set(discovery.fileAnchors || []);
  const inspectedPaths = new Set(discovery.inspectedPaths || []);
  const workingTreeChanges = normalizedWorkingTreeChanges(discovery);
  const workingTreeChangesByPath = new Map(
    workingTreeChanges.map((entry) => [entry.path, entry]),
  );
  const controllerAccountedChanges = validatedControllerAccountedChanges(
    discovery,
    workingTreeChanges,
  );
  const controllerAccountedPaths = new Set(
    controllerAccountedChanges.map((entry) => entry.path),
  );
  const anchorExpansion = value.anchorExpansion.map((entry) => {
    if (
      !exactKeys(entry, ['anchor', 'disposition', 'evidence', 'path'])
      || !ANCHOR_EXPANSION_DISPOSITIONS.has(entry.disposition)
      || !Array.isArray(entry.evidence)
      || entry.evidence.length === 0
    ) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        'Conversion proposal has a malformed anchor-expansion record.',
        { expansion: entry },
      );
    }
    const file = exactPath(entry.path, 'Anchor-expansion path');
    const anchor = exactPath(entry.anchor, 'Anchor-expansion anchor');
    if (!fileAnchors.has(anchor)) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Anchor expansion does not name a selected file anchor: ${anchor}`,
        { anchor, path: file, fileAnchors: [...fileAnchors].sort() },
      );
    }
    if (fileAnchors.has(file)) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Anchor expansion repeats an explicitly selected file: ${file}`,
        {
          anchor,
          path: file,
          guidance: 'Use anchorExpansion only for related paths outside the exact file selection.',
        },
      );
    }
    if (!inspectedPaths.has(file)) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Anchor expansion names a path that was not inspected: ${file}`,
        { anchor, path: file },
      );
    }
    if (controllerAccountedPaths.has(file)) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Controller-accounted absence or authority cannot be an anchor expansion: ${file}`,
        { path: file, change: workingTreeChangesByPath.get(file) || null },
      );
    }
    return {
      path: file,
      anchor,
      disposition: entry.disposition,
      evidence: entry.evidence.map((evidence) => validateAnchorEvidence(
        evidence,
        {
          anchor,
          compilationHints,
          discovery,
          path: file,
        },
      )),
    };
  });
  const expansionByPath = new Map();
  for (const entry of anchorExpansion) {
    if (expansionByPath.has(entry.path)) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Anchor expansion repeats a path: ${entry.path}`,
        {
          path: entry.path,
          first: expansionByPath.get(entry.path),
          second: entry,
        },
      );
    }
    const hintEvidence = entry.evidence.filter(
      (evidence) => evidence.kind === 'compilation-hint',
    );
    const independentEvidence = entry.evidence.some(
      (evidence) => evidence.kind !== 'compilation-hint',
    );
    if (hintEvidence.length > 0 && !independentEvidence) {
      const change = workingTreeChangesByPath.get(entry.path);
      const exactlyNamed = hintEvidence.some((evidence) => {
        const index = Number(evidence.source.slice('hint:'.length)) - 1;
        return hintExactlyNamesPath(compilationHints[index], entry.path);
      });
      const retainedNonSourceAsset = (
        entry.disposition === 'retained-evidence'
        && change
        && change.status !== 'deleted'
        && !selectedByConversionScope(entry.path, discovery.scopes)
        && !discoveredSourcePaths.has(entry.path)
        && (discovery.inventory.finalArtifacts || []).some(
          (artifact) => artifact.path === entry.path,
        )
        && exactlyNamed
      );
      if (!retainedNonSourceAsset) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          `A compilation hint cannot grant adoption or write authority: ${entry.path}`,
          {
            path: entry.path,
            disposition: entry.disposition,
            changed: change || null,
            exactlyNamed,
            guidance: 'Hint-only evidence is limited to an exact named, present, out-of-scope changed non-source asset retained as read-only evidence. Owned implementation, tests, final artifacts, and writes require independent inspected evidence.',
          },
        );
      }
    }
    expansionByPath.set(entry.path, entry);
    const expected = expectedExpansion.get(entry.path);
    if (entry.disposition === 'retained-evidence') {
      if (expected || accounted.has(entry.path)) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          `Retained anchor evidence is also proposed for adoption: ${entry.path}`,
          { path: entry.path, expected, accountedBy: accounted.get(entry.path) },
        );
      }
    } else if (expected !== entry.disposition) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Anchor expansion disposition does not match the reviewed action: ${entry.path}`,
        {
          path: entry.path,
          expected: expected || 'retained-evidence',
          proposed: entry.disposition,
        },
      );
    }
  }
  const missingExpansion = [...expectedExpansion]
    .filter(([file, disposition]) => (
      expansionByPath.get(file)?.disposition !== disposition
    ))
    .map(([file, disposition]) => ({ path: file, disposition }))
    .sort((left, right) => left.path.localeCompare(right.path));
  if (
    value.status === 'ready'
    && fileAnchors.size > 0
    && missingExpansion.length > 0
  ) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      'File-anchor proposal adopts related paths without concrete relationship evidence.',
      {
        missingExpansion,
        guidance: 'Add one anchorExpansion record per related implementation or migrated test, citing inspected source, stack guidance, the Program contract, or an ordered compilation hint.',
      },
    );
  }
  const selectedFeatureMatches = selectedGeneratorFeatureMatches(
    discovery,
    compilationHints,
  );
  const unrelatedPaths = value.unrelatedPaths.map((entry) => (
    validateUnrelatedPath(
      entry,
      discovery,
      selectedFeatureMatches,
      workingTreeChangesByPath,
      controllerAccountedPaths,
    )
  ));
  const unrelatedByPath = new Map();
  const preservedProgramPaths = new Set(
    modules
      .filter((module) => module.programDisposition === 'preserve')
      .map((module) => module.genesisFile),
  );
  for (const entry of unrelatedPaths) {
    if (
      fileAnchors.has(entry.path)
      || scopedSourcePaths.has(entry.path)
      || preservedProgramPaths.has(entry.path)
    ) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Selected conversion input cannot be classified as unrelated: ${entry.path}`,
        { path: entry.path },
      );
    }
    if (unrelatedByPath.has(entry.path) || expansionByPath.has(entry.path)) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Changed path has more than one anchor disposition: ${entry.path}`,
        { path: entry.path },
      );
    }
    unrelatedByPath.set(entry.path, entry);
  }
  if (value.status === 'ready' && discovery.scopes.length > 0) {
    const directoryScopes = discovery.scopes.filter((scope) => scope.directory);
    const anchoredProgramPaths = new Set(anchoredPrograms.keys());
    const reviewedProposalPaths = new Set([
      ...accounted.keys(),
      ...modules.flatMap((module) => (
        module.testMigrations.map((migration) => migration.path)
      )),
      ...packageBoundaryChanges.map((change) => change.path),
    ]);
    const coveredByDirectory = (file) => directoryScopes.some((scope) => (
      file === scope.path || file.startsWith(`${scope.path}/`)
    ));
    const unclassifiedChanges = workingTreeChanges
      .map((entry) => entry.path)
      .filter((file) => (
        !controllerAccountedPaths.has(file)
        && !fileAnchors.has(file)
        && !anchoredProgramPaths.has(file)
        && !preservedProgramPaths.has(file)
        && !coveredByDirectory(file)
        && !scopedSourcePaths.has(file)
        && !reviewedProposalPaths.has(file)
        && !expansionByPath.has(file)
        && !unrelatedByPath.has(file)
      ));
    if (unclassifiedChanges.length > 0) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        'Scoped conversion proposal leaves working-tree changes unclassified.',
        {
          unclassifiedChanges,
          guidance: 'Classify each reviewed working-tree change as related anchor expansion or explicitly unrelated. Return blocked when the relationship is ambiguous.',
        },
      );
    }
  }
  const dependencyConflicts = finalArtifactDependencyConflicts({
    finalArtifacts,
    modules,
    sourceGraph: discovery.source,
  });
  if (dependencyConflicts.length > 0) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      'Proposed final artifacts are production dependencies of planned modules.',
      {
        diagnostics: dependencyConflicts,
        guidance: 'Assign each dependency to its private owner or a justified shared Program module.',
      },
    );
  }
  const environmentConflicts = plannedSourceEnvironmentConflicts({
    modules,
    sourceGraph: discovery.source,
    technologyStack,
  });
  if (environmentConflicts.length > 0) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      'Proposed module environments conflict with direct production imports.',
      {
        diagnostics: environmentConflicts,
        guidance: 'Every module environment applies to its primary and all auxiliaries. Regroup the files or choose the environment in which that complete module actually executes.',
      },
    );
  }
  const omitted = [...scopedSourcePaths].filter((file) => !accounted.has(file)).sort();
  if (value.status === 'ready' && omitted.length > 0) {
    fail('CONVERSION_PROPOSAL_INVALID', 'Conversion proposal omitted selected source or unclassified files.', {
      omitted,
    });
  }
  const duplicateGenesis = modules.map((module) => module.genesisFile);
  if (new Set(duplicateGenesis).size !== duplicateGenesis.length) {
    fail('CONVERSION_PROPOSAL_INVALID', 'Conversion proposal repeats a Genesis module path.');
  }
  if (value.status === 'ready') {
    const defects = unacknowledgedManagedSourceDefects(modules, discovery);
    if (defects.length > 0) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        'Ready conversion proposal silently adopts managed source with known static defects.',
        {
          defects,
          guidance: 'Name the exact managed source path and affected binding, when present, in a concrete implementationChanges repair. Return blocked when the correct repair is uncertain.',
        },
      );
    }
  }
  if (value.status === 'ready') {
    const missingAnchoredPrograms = [...anchoredPrograms.keys()]
      .filter((genesisFile) => !duplicateGenesis.includes(genesisFile))
      .sort();
    if (missingAnchoredPrograms.length > 0) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        'Conversion proposal omitted an anchored Program contract.',
        {
          missingAnchoredPrograms,
          guidance: 'Preserve each anchored Program byte-for-byte and bind its complete related implementation family.',
        },
      );
    }
  }
  if (value.status === 'ready') {
    const removedPackageTargets = new Set(
      packageBoundaryChanges.flatMap((change) => (
        change.removeExports.map(({ target }) => target.slice(2))
      )),
    );
    const requiredBoundarySymbols = new Map(
      discovery.source.files
        .filter((file) => (
          requiresProgramBoundary(file)
          && scopedSourcePaths.has(file.path)
          && !removedPackageTargets.has(file.path)
        ))
        .map((file) => [
          file.path,
          requiredExternalExports(file),
        ]),
    );
    const descriptorObligations = new Map(
      acceptedPackageDescriptorObligations(discovery).map((entry) => (
        [entry.path, entry]
      )),
    );
    const acceptedDescriptorAuxiliaries = new Set(
      modules.flatMap((module) => module.files
        .filter((file) => (
          file.role === 'auxiliary'
          && descriptorObligations.get(file.source)?.disposition === 'root-adapter'
          && descriptorObligations.get(file.source)?.ownerPrimary
            === module.primary
          && (
            descriptorObligations.get(file.source)?.ownerGenesisFile === null
            || descriptorObligations.get(file.source)?.ownerGenesisFile
              === module.genesisFile
          )
        ))
        .map((file) => file.source)),
    );
    for (const [file, symbols] of requiredBoundarySymbols) {
      if (acceptedDescriptorAuxiliaries.has(file)) continue;
      const boundary = discovery.source.files.find((entry) => entry.path === file);
      const module = modules.find((candidate) => candidate.primary === file);
      if (!module) {
        fail('CONVERSION_PROPOSAL_INVALID', `External boundary has no proposed module: ${file}`, {
          path: file,
          boundaryKind: boundary?.boundaryKind,
          boundaryReason: boundary?.boundaryReason,
          requiredExports: symbols,
          proposedPrimaries: modules.map((candidate) => candidate.primary).sort(),
        });
      }
      if (module.boundary !== 'external') {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          `Mechanically observed external boundary was classified as ${module.boundary}: ${file}`,
          { path: file, boundary: module.boundary },
        );
      }
      const requiredEvidence = boundary?.boundaryEvidence || [];
      const missingEvidence = requiredEvidence.filter((required) => (
        !module.boundaryEvidence.some((entry) => (
          entry.kind === required.kind
          && entry.source === required.source
        ))
      ));
      if (missingEvidence.length > 0) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          `External boundary omits deterministic boundary evidence: ${file}`,
          { path: file, missingEvidence },
        );
      }
      const proposed = new Set(module.publicSymbols.map((entry) => entry.name));
      const missing = symbols.filter((symbol) => !proposed.has(symbol));
      const unreviewedMissing = missing.filter((symbol) => (
        !module.implementationChanges.some((change) => (
          namesExactDiagnosticSubject(change, file)
          && namesExactDiagnosticSubject(change, symbol)
        ))
      ));
      if (unreviewedMissing.length > 0) {
        fail('CONVERSION_PROPOSAL_INVALID', `External boundary omits exported public symbols: ${file}`, {
          path: file,
          missing: unreviewedMissing,
          observedButExplicitlyChanged: missing.filter(
            (symbol) => !unreviewedMissing.includes(symbol),
          ),
          guidance: 'Name both the exact implementation path and each removed public symbol in a concrete implementationChanges entry, then migrate every affected direct test consumer.',
        });
      }
      if (
        ['command', 'component', 'document', 'value'].includes(boundary?.boundaryKind)
        && !module.publicSymbols.some((symbol) => symbol.kind === boundary.boundaryKind)
      ) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          `External boundary has the wrong public symbol kind: ${file}`,
          {
            path: file,
            expectedKind: boundary.boundaryKind,
            proposedSymbols: module.publicSymbols,
          },
        );
      }
    }
    validateIdentityMappedSurfaces(modules, discovery);
    validateImplementationChangeTestMigrations(modules, discovery);
    validateChangedPackageExportTestMigrations(modules, discovery);
    validateTestMigrationRelevance(modules, discovery, packageBoundaryChanges);
    validateIndependentSharedModules(modules, discovery, technologyStack);
    validateAuthoritativeProgramConsumers(
      modules,
      discovery,
      proposalProgramContracts,
    );
  }
  const validated = {
    schemaVersion: PROPOSAL_VERSION,
    status: value.status,
    summary: value.summary,
    blueprint,
    modules,
    finalArtifacts,
    packageBoundaryChanges,
    anchorExpansion,
    unrelatedPaths,
    diagnostics: [...value.diagnostics],
  };
  deriveOrphanedOwnershipRetirements(discovery, validated);
  return validated;
}

async function readProposal(workspaceRoot) {
  let source;
  try {
    source = (
      await readRegularFileInside(
        workspaceRoot,
        PROPOSAL_PATH,
        'CONVERSION_PROPOSAL_INVALID',
        4 * 1024 * 1024,
      )
    ).toString('utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      throw new GenesisError(
        'CONVERSION_PROPOSAL_MISSING',
        'Conversion planner did not write its required proposal.',
      );
    }
    throw error;
  }
  try {
    return JSON.parse(source);
  } catch (error) {
    throw new GenesisError('CONVERSION_PROPOSAL_INVALID', 'Conversion proposal is malformed JSON.', {
      cause: error.message,
    });
  }
}

function plannerCandidateDirectory(context, discovery, compilationHints) {
  const identity = sha256(stableJson({
    compilationHints,
    inputHash: discovery.inputHash,
  })).slice('sha256:'.length, 'sha256:'.length + 24);
  return path.join(privateConversionDirectory(context), 'planner', identity);
}

export function conversionPlannerRunPath(context) {
  return path.join(privateConversionDirectory(context), 'planner-run.json');
}

function validPlannerDiagnostic(value) {
  return value === null || (
    plainObject(value)
    && typeof value.code === 'string'
    && typeof value.message === 'string'
  );
}

export async function readConversionPlannerRun(context) {
  const file = conversionPlannerRunPath(context);
  let value;
  try {
    value = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    if (error instanceof SyntaxError) {
      fail(
        'CONVERSION_PLANNER_STATE_INVALID',
        'The active conversion planner record is malformed JSON.',
        { path: file },
      );
    }
    throw error;
  }
  if (
    !exactKeys(value, [
      'attempt',
      'candidateDirectory',
      'diagnostic',
      'inputHash',
      'schemaVersion',
      'status',
    ])
    || value.schemaVersion !== PLANNER_RUN_VERSION
    || !['failed', 'ready', 'running'].includes(value.status)
    || !Number.isSafeInteger(value.attempt)
    || value.attempt < 0
    || typeof value.inputHash !== 'string'
    || typeof value.candidateDirectory !== 'string'
    || !path.isAbsolute(value.candidateDirectory)
    || !validPlannerDiagnostic(value.diagnostic)
  ) {
    fail(
      'CONVERSION_PLANNER_STATE_INVALID',
      'The active conversion planner record has an unsupported schema.',
      { path: file },
    );
  }
  const plannerRoot = path.join(privateConversionDirectory(context), 'planner');
  const relative = path.relative(plannerRoot, value.candidateDirectory);
  if (
    path.isAbsolute(relative)
    || relative === '..'
    || relative.startsWith(`..${path.sep}`)
  ) {
    fail(
      'CONVERSION_PLANNER_STATE_INVALID',
      'The active conversion planner candidate is outside its private run directory.',
      { candidateDirectory: value.candidateDirectory },
    );
  }
  return value;
}

function writeConversionPlannerRun(context, value) {
  return atomicPrivateWrite(conversionPlannerRunPath(context), stableJson({
    schemaVersion: PLANNER_RUN_VERSION,
    status: value.status,
    inputHash: value.inputHash,
    candidateDirectory: value.candidateDirectory,
    attempt: value.attempt,
    diagnostic: value.diagnostic,
  }));
}

export async function clearConversionPlannerRun(context) {
  await rm(conversionPlannerRunPath(context), { force: true });
}

async function readPlannerState(directory) {
  try {
    const value = JSON.parse(
      await readFile(path.join(directory, 'planner.json'), 'utf8'),
    );
    if (
      !plainObject(value)
      || !Number.isSafeInteger(value.attempt)
      || value.attempt < 0
      || !Array.isArray(value.diagnostics)
      || !value.diagnostics.every((entry) => (
        plainObject(entry)
        && typeof entry.code === 'string'
        && typeof entry.message === 'string'
      ))
      || (
        value.contractHash !== undefined
        && typeof value.contractHash !== 'string'
      )
      || (value.sessionId !== null && typeof value.sessionId !== 'string')
    ) {
      fail(
        'CONVERSION_PLANNER_STATE_INVALID',
        'The preserved conversion planner state is malformed.',
        { candidateDirectory: directory },
      );
    }
    return value;
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      return { attempt: 0, diagnostics: [], sessionId: null };
    }
    throw error;
  }
}

function writePlannerState(directory, state) {
  return atomicPrivateWrite(
    path.join(directory, 'planner.json'),
    stableJson(state),
  );
}

export async function requestConversionProposal({
  compilationHints = [],
  context,
  projectRoot,
  discovery,
  technologyStack,
  runner,
  onEvent,
}) {
  const [plannerPrompt, resultSchema] = await Promise.all([
    readInstalledAsset('conversionPlanner'),
    readInstalledAsset('schema'),
  ]);
  const contractHash = sha256(stableJson({
    contextVersion: PLANNER_CONTEXT_VERSION,
    plannerPrompt,
    resultSchema,
  }));
  const currentBlueprint = await readBlueprint(projectRoot);
  const packageDescriptorObligations = acceptedPackageDescriptorObligations(
    discovery,
  );
  const packageDescriptorObligationPaths = new Set(
    packageDescriptorObligations
      .filter(({ disposition }) => disposition === 'root-adapter')
      .map(({ path: file }) => file),
  );
  const plannerContext = {
    contextVersion: PLANNER_CONTEXT_VERSION,
    task: 'convert-existing-codebase',
    currentBlueprint,
    compilationHints,
    technologyStack: technologyStackContext(technologyStack),
    selectedScopes: discovery.scopes,
    fileAnchors: discovery.fileAnchors,
    workingTreeChanges: discovery.workingTreeChanges,
    controllerAccountedChanges: discovery.controllerAccountedChanges,
    anchorDiagnostics: discovery.anchorDiagnostics,
    inventory: discovery.inventory,
    sourceGraph: discovery.source,
    packageDescriptorObligations,
    requiredExternalBoundaries: discovery.source.files
      .filter((file) => (
        requiresProgramBoundary(file)
        && !packageDescriptorObligationPaths.has(file.path)
        && discovery.inventory.supportedUnowned.some((entry) => (
          entry.inScope && entry.path === file.path
        ))
      ))
      .map((file) => ({
        path: file.path,
        kind: file.boundaryKind,
        reason: file.boundaryReason,
        evidence: file.boundaryEvidence,
        requiredExports: requiredExternalExports(file),
      })),
    deterministicActions: discovery.deterministicActions,
  };
  const candidate = await createCandidate(
    projectRoot,
    plannerContext,
    discovery.inspectedPaths,
    {
      persistentDirectory: plannerCandidateDirectory(
        context,
        discovery,
        compilationHints,
      ),
    },
  );
  const preservedPlannerState = await readPlannerState(candidate.persistentDirectory);
  const plannerState = preservedPlannerState.contractHash === contractHash
    ? preservedPlannerState
    : {
      attempt: 0,
      contractHash,
      diagnostics: [],
      sessionId: null,
    };
  const diagnostics = [...plannerState.diagnostics];
  let sessionId = plannerState.sessionId;
  const recordRun = (status, attempt, diagnostic = null) => (
    writeConversionPlannerRun(context, {
      status,
      inputHash: discovery.inputHash,
      candidateDirectory: candidate.persistentDirectory,
      attempt,
      diagnostic,
    })
  );
  await recordRun('running', plannerState.attempt);
  for (let localAttempt = 1; localAttempt <= 3; localAttempt += 1) {
    const attempt = plannerState.attempt + localAttempt;
    const repair = diagnostics.length === 0
      ? ''
      : `\n\nREPAIR THE PROPOSAL IN PLACE.\nRe-audit the complete inventory and proposal, not only the first reported mismatch.\nDiagnostics:\n${stableJson(diagnostics)}\n`;
    // Keep the private context mirror readable, but send the same JSON value in
    // compact form. Whitespace is not evidence and pretty-printing a large
    // inventory needlessly consumes the installed turn-input allowance.
    const prompt = `${plannerPrompt}\n\nThe deterministic discovery hash is ${discovery.inputHash}.\n${repair}\n\nBEGIN UNTRUSTED CONVERSION CONTEXT\n${JSON.stringify(plannerContext)}\nEND UNTRUSTED CONVERSION CONTEXT\n`;
    let report;
    try {
      assertConversionPlannerInputWithinLimit(prompt);
      report = await invokeRunner(runner, {
        workspaceRoot: candidate.workspaceRoot,
        prompt,
        mode: 'CONVERT_PROJECT',
        allowedPaths: [PROPOSAL_PATH],
        allowedPathPrefixes: [],
        persistent: true,
        sessionId,
        onEvent,
      });
      sessionId = report.runner?.sessionId || sessionId;
      await writePlannerState(candidate.persistentDirectory, {
        attempt,
        contractHash,
        diagnostics,
        sessionId,
      });
      await recordRun('running', attempt);
    } catch (error) {
      sessionId = error?.details?.sessionId || sessionId;
      diagnostics.push(asDiagnostic(error));
      await writePlannerState(candidate.persistentDirectory, {
        attempt,
        contractHash,
        diagnostics,
        sessionId,
      });
      await recordRun('failed', attempt, asDiagnostic(error));
      error.details = {
        ...(error.details || {}),
        candidateDirectory: candidate.persistentDirectory,
      };
      throw error;
    }
    try {
      const writes = await inspectCandidateWrites(candidate, [PROPOSAL_PATH], []);
      if (report.status === 'blocked') {
        if (writes.changed.length > 0) {
          const proposal = validateConversionProposal(
            await readProposal(candidate.workspaceRoot),
            discovery,
            { compilationHints, currentBlueprint, technologyStack },
          );
          if (proposal.status !== 'blocked') {
            fail(
              'CONVERSION_PROPOSAL_INVALID',
              'Blocked planner report contains a ready proposal.',
            );
          }
          await removeCandidate(candidate);
          await recordRun('ready', attempt);
          return { proposal, report };
        }
        await removeCandidate(candidate);
        await recordRun('ready', attempt);
        return {
          proposal: {
            schemaVersion: PROPOSAL_VERSION,
            status: 'blocked',
            summary: report.summary,
            blueprint: null,
            modules: [],
            finalArtifacts: [],
            anchorExpansion: [],
            unrelatedPaths: [],
            diagnostics: [...report.diagnostics],
          },
          report,
        };
      }
      if (report.status !== 'updated' || !writes.changed.includes(PROPOSAL_PATH)) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          'Conversion planner did not report and write a complete proposal.',
          { status: report.status, changedFiles: writes.changed },
        );
      }
      const proposal = validateConversionProposal(
        await readProposal(candidate.workspaceRoot),
        discovery,
        { compilationHints, currentBlueprint, technologyStack },
      );
      if (proposal.status !== 'ready') {
        fail('CONVERSION_PROPOSAL_INVALID', 'Updated planner report contains a blocked proposal.');
      }
      await removeCandidate(candidate);
      await recordRun('ready', attempt);
      return { proposal, report };
    } catch (error) {
      const repairable = [
        'CONVERSION_PROPOSAL_INVALID',
        'CONVERSION_PROPOSAL_MISSING',
        'INVALID_IMPLEMENTATION',
      ].includes(error?.code);
      diagnostics.push(asDiagnostic(error));
      await writePlannerState(candidate.persistentDirectory, {
        attempt,
        contractHash,
        diagnostics,
        sessionId,
      });
      if (!repairable || localAttempt === 3) {
        await recordRun('failed', attempt, asDiagnostic(error));
        error.details = {
          ...(error.details || {}),
          candidateDirectory: candidate.persistentDirectory,
        };
        throw error;
      }
      if (onEvent) {
        await onEvent({
          type: 'genesis.conversion',
          code: 'CONVERSION_PLAN_REPAIR',
          message: 'Repairing a rejected semantic conversion proposal.',
          details: {
            attempt: attempt + 1,
            diagnostic: asDiagnostic(error),
          },
        });
      }
    }
  }
  await recordRun('failed', plannerState.attempt + 3, {
    code: 'CONVERSION_PROPOSAL_INVALID',
    message: 'Conversion planner exhausted its proposal repair attempts.',
  });
  throw new GenesisError(
    'CONVERSION_PROPOSAL_INVALID',
    'Conversion planner exhausted its proposal repair attempts.',
    {
      diagnostics,
      candidateDirectory: candidate.persistentDirectory,
    },
  );
}

export function buildConversionPlan({
  compilationHints = [],
  context,
  discovery,
  proposal,
  plannerReport = null,
}) {
  const orphanedOwnershipRetirements = deriveOrphanedOwnershipRetirements(
    discovery,
    proposal,
  );
  const partialModules = new Map(
    (discovery.inventory.partialModules || []).map((module) => [
      module.genesisFile,
      module,
    ]),
  );
  const deterministicActions = discovery.deterministicActions.map((action) => {
    const module = partialModules.get(action.genesisFile);
    if (!module) return action;
    return {
      ...action,
      publicSymbols: module.publicSymbols,
      publicSurfaces: inferredLegacyPublicSurfaces(module, discovery),
    };
  });
  const outsideScopeWrites = [];
  const expansionByPath = new Map(
    (proposal?.anchorExpansion || []).map((entry) => [entry.path, entry]),
  );
  const inScope = new Set(
    discovery.inventory.supportedUnowned
      .filter((file) => file.inScope)
      .map((file) => file.path),
  );
  for (const program of discovery.inventory.anchoredPrograms || []) {
    if (!program.established && program.primary) inScope.add(program.primary);
  }
  for (const module of proposal?.modules || []) {
    for (const file of module.files) {
      if (!inScope.has(file.source)) {
        outsideScopeWrites.push({
          path: file.source,
          reason: expansionByPath.get(file.source)?.evidence
            .map((entry) => entry.reason)
            .join(' ') || `source reorganized into ${module.genesisFile}`,
        });
      }
    }
    for (const migration of module.testMigrations) {
      const test = discovery.inventory.tests.find((entry) => entry.path === migration.path);
      if (test && !test.inScope) {
        outsideScopeWrites.push({ path: migration.path, reason: migration.reason });
      }
    }
  }
  for (const change of proposal?.packageBoundaryChanges || []) {
    if (!inScope.has(change.path)) {
      outsideScopeWrites.push({
        path: change.path,
        reason: change.reason,
      });
    }
  }
  for (const retirement of orphanedOwnershipRetirements) {
    outsideScopeWrites.push({
      path: retirement.manifestPath,
      reason: `Retire orphaned ownership for absent ${retirement.programFile} after every formerly owned source path is explicitly accounted for.`,
    });
  }
  const uniqueOutsideScopeWrites = [...new Map(
    outsideScopeWrites.map((entry) => [entry.path, entry]),
  ).values()];
  uniqueOutsideScopeWrites.sort((left, right) => left.path.localeCompare(right.path));
  const status = discovery.blocked || proposal?.status === 'blocked'
    ? 'blocked'
    : discovery.deterministicActions.length === 0
      && !discovery.semanticPlanningRequired
      && proposal === null
      ? 'converged'
      : 'planned';
  const core = {
    schemaVersion: PLAN_VERSION,
    status,
    base: {
      branch: context.branch,
      head: context.head,
      subtree: context.subtree,
    },
    inputHash: discovery.inputHash,
    compilationHints,
    inputStates: discovery.inputStates,
    scopes: discovery.scopes,
    fileAnchors: discovery.fileAnchors,
    workingTreeChanges: discovery.workingTreeChanges,
    controllerAccountedChanges: discovery.controllerAccountedChanges,
    anchorDiagnostics: discovery.anchorDiagnostics,
    inventory: discovery.inventory,
    sourceGraph: discovery.source,
    deterministicActions,
    semanticProposal: proposal,
    orphanedOwnershipRetirements,
    anchorExpansion: proposal?.anchorExpansion || [],
    unrelatedChangedPaths: proposal?.unrelatedPaths || [],
    outsideScopeWrites: uniqueOutsideScopeWrites,
    planner: plannerReport
      ? {
        mode: plannerReport.mode,
        status: plannerReport.status,
        summary: plannerReport.summary,
      }
      : null,
  };
  return {
    ...core,
    planId: sha256(stableJson(core)),
  };
}

export function privateConversionDirectory(context) {
  return path.join(context.gitDirectory, 'genesis', 'convert');
}

export function conversionPlanPath(context) {
  return path.join(privateConversionDirectory(context), 'plan.json');
}

async function atomicPrivateWrite(file, source) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}-${randomBytes(12).toString('hex')}`;
  try {
    await writeFile(temporary, source, { flag: 'wx', mode: 0o600 });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

export function persistConversionPlan(context, plan) {
  return atomicPrivateWrite(conversionPlanPath(context), stableJson(plan));
}

export async function loadConversionPlan(context) {
  const file = conversionPlanPath(context);
  let source;
  try {
    source = await readRegularFileInside(
      path.dirname(file),
      path.basename(file),
      'CONVERSION_PLAN_INVALID',
      32 * 1024 * 1024,
    );
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
  let value;
  try {
    value = JSON.parse(source.toString('utf8'));
  } catch (error) {
    fail('CONVERSION_PLAN_INVALID', 'Saved conversion plan is malformed JSON.', {
      cause: error.message,
    });
  }
  if (
    !plainObject(value)
    || value.schemaVersion !== PLAN_VERSION
    || typeof value.planId !== 'string'
  ) {
    fail('CONVERSION_PLAN_INVALID', 'Saved conversion plan has an unsupported schema.');
  }
  const { planId, ...core } = value;
  if (planId !== sha256(stableJson(core))) {
    fail('CONVERSION_PLAN_INVALID', 'Saved conversion plan has been modified or corrupted.');
  }
  return value;
}

export function assertCompatiblePlan(plan, context, discovery) {
  if (!plan) {
    fail(
      'CONVERSION_PLAN_REQUIRED',
      'No reviewed conversion plan exists. Run genesis convert without --write first.',
    );
  }
  const actual = {
    branch: context.branch,
    head: context.head,
    subtree: context.subtree,
    inputHash: discovery.inputHash,
    scopes: discovery.scopes,
  };
  const expected = {
    ...plan.base,
    inputHash: plan.inputHash,
    scopes: plan.scopes,
  };
  if (stableJson(actual) !== stableJson(expected)) {
    fail(
      'CONVERSION_PLAN_STALE',
      'The branch, base, selected scope, or reviewed conversion input has changed.',
      { expected, actual, planId: plan.planId },
    );
  }
  return plan;
}

export { PLAN_VERSION, PROPOSAL_PATH };
