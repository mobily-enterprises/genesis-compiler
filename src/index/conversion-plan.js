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
import { GenesisError, asDiagnostic, fail } from './errors.js';
import { stackDeclaresIndivisibleGeneratedValueBundle } from './graph.js';
import { invokeRunner } from './runner.js';
import { isOrdinaryProgramModulePath } from './program-paths.js';
import { technologyStackContext } from './stack.js';
import {
  conventionalAuxiliaryRoot,
  targetDescriptor,
} from './target-adapters.js';
import {
  normalizeRelative,
  readRegularFileInside,
  sha256,
  stableJson,
} from './utils.js';

const PROPOSAL_PATH = '.genesis/conversion-proposal.json';
const PLAN_VERSION = 2;
const PROPOSAL_VERSION = 4;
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

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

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

function availableProgramContracts(discovery) {
  return [
    ...(discovery.inventory.anchoredPrograms || []),
    ...(discovery.inventory.unestablishedPrograms || []),
  ];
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
  const testPaths = new Set(discovery.inventory.tests.map((entry) => entry.path));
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
  if (module.primary.endsWith('.html')) return 'document';
  if (module.publicSymbols?.some((symbol) => symbol.kind === 'command')) return 'command';
  return 'library';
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
  const publicSymbols = value.publicSymbols.map((entry) => (
    validatePublicSymbol(entry, { genesisFile, primary }, discovery)
  ));
  if (publicSymbols.length === 0) {
    fail('CONVERSION_PROPOSAL_INVALID', `Module has no public surface: ${primary}`, { primary });
  }
  const targetKind = adapter.kind === 'html'
    ? 'document'
    : adapter.kind === 'vue'
      ? 'component'
      : value.publicBoundary === 'command'
        ? 'command'
        : null;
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
    if (!boundaryEvidence.some((entry) => (
      entry.kind === 'program-contract'
      && entry.source === genesisFile
    ))) {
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
    implementationChanges: [...value.implementationChanges],
    testMigrations: value.testMigrations.map((entry) => (
      validateTestMigration(entry, testPaths, { primary })
    )),
    reason: value.reason,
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

function validateUnrelatedPath(value, discovery, selectedFeatureMatches) {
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
  if (!(discovery.workingTreeChanges || []).includes(file)) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Unrelated path is not a reviewed working-tree change: ${file}`,
      { path: file },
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

export function validateConversionProposal(
  value,
  discovery,
  {
    compilationHints = [],
    technologyStack = null,
  } = {},
) {
  const inputVersion = value?.schemaVersion;
  const legacy = inputVersion === 1 || inputVersion === 2;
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
  const expectedTopLevelKeys = [
    'anchorExpansion',
    'blueprint',
    'diagnostics',
    'finalArtifacts',
    'modules',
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
  const authoritativePrograms = new Map(
    (discovery.inventory.unestablishedPrograms || [])
      .map((entry) => [entry.genesisFile, entry]),
  );
  for (const [genesisFile, entry] of anchoredPrograms) {
    authoritativePrograms.set(genesisFile, entry);
  }
  const sourcePaths = new Set([
    ...adoptionEntries.map((entry) => entry.path),
    ...[...authoritativePrograms.values()]
      .map((entry) => entry.primary)
      .filter(Boolean),
  ]);
  const scopedSourcePaths = new Set(
    adoptionEntries
      .filter((entry) => entry.inScope)
      .map((entry) => entry.path),
  );
  for (const program of anchoredPrograms.values()) {
    if (program.primary) scopedSourcePaths.add(program.primary);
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
        anchoredProgram: authoritativePrograms.get(entry.genesisFile) || null,
      },
    )
  ));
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
      if (!scopedSourcePaths.has(file.source)) {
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
    validateUnrelatedPath(entry, discovery, selectedFeatureMatches)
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
  if (value.status === 'ready' && fileAnchors.size > 0 && !legacy) {
    const directoryScopes = discovery.scopes.filter((scope) => scope.directory);
    const anchoredProgramPaths = new Set(anchoredPrograms.keys());
    const coveredByDirectory = (file) => directoryScopes.some((scope) => (
      file === scope.path || file.startsWith(`${scope.path}/`)
    ));
    const unclassifiedChanges = (discovery.workingTreeChanges || []).filter((file) => (
      !fileAnchors.has(file)
      && !anchoredProgramPaths.has(file)
      && !preservedProgramPaths.has(file)
      && !coveredByDirectory(file)
      && !scopedSourcePaths.has(file)
      && !expansionByPath.has(file)
      && !unrelatedByPath.has(file)
    ));
    if (unclassifiedChanges.length > 0) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        'File-anchor proposal leaves working-tree changes unclassified.',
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
    const requiredBoundarySymbols = new Map(
      discovery.source.files
        .filter((file) => (
          requiresProgramBoundary(file) && scopedSourcePaths.has(file.path)
        ))
        .map((file) => [
          file.path,
          requiredExternalExports(file),
        ]),
    );
    for (const [file, symbols] of requiredBoundarySymbols) {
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
      if (missing.length > 0) {
        fail('CONVERSION_PROPOSAL_INVALID', `External boundary omits exported public symbols: ${file}`, {
          path: file,
          missing,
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
    validateIndependentSharedModules(modules, discovery, technologyStack);
    validateAuthoritativeProgramConsumers(
      modules,
      discovery,
      authoritativePrograms,
    );
  }
  return {
    schemaVersion: PROPOSAL_VERSION,
    status: value.status,
    summary: value.summary,
    blueprint,
    modules,
    finalArtifacts,
    anchorExpansion,
    unrelatedPaths,
    diagnostics: [...value.diagnostics],
  };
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
    contextVersion: 3,
    plannerPrompt,
    resultSchema,
  }));
  const currentBlueprint = await readBlueprint(projectRoot);
  const plannerContext = {
    contextVersion: 3,
    task: 'convert-existing-codebase',
    currentBlueprint,
    compilationHints,
    technologyStack: technologyStackContext(technologyStack),
    selectedScopes: discovery.scopes,
    fileAnchors: discovery.fileAnchors,
    workingTreeChanges: discovery.workingTreeChanges,
    anchorDiagnostics: discovery.anchorDiagnostics,
    inventory: discovery.inventory,
    sourceGraph: discovery.source,
    requiredExternalBoundaries: discovery.source.files
      .filter((file) => (
        requiresProgramBoundary(file)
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
  for (let localAttempt = 1; localAttempt <= 3; localAttempt += 1) {
    const attempt = plannerState.attempt + localAttempt;
    const repair = diagnostics.length === 0
      ? ''
      : `\n\nREPAIR THE PROPOSAL IN PLACE.\nRe-audit the complete inventory and proposal, not only the first reported mismatch.\nDiagnostics:\n${stableJson(diagnostics)}\n`;
    const prompt = `${plannerPrompt}\n\nThe deterministic discovery hash is ${discovery.inputHash}.\n${repair}\n\nBEGIN UNTRUSTED CONVERSION CONTEXT\n${JSON.stringify(plannerContext, null, 2)}\nEND UNTRUSTED CONVERSION CONTEXT\n`;
    let report;
    try {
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
    } catch (error) {
      sessionId = error?.details?.sessionId || sessionId;
      diagnostics.push(asDiagnostic(error));
      await writePlannerState(candidate.persistentDirectory, {
        attempt,
        contractHash,
        diagnostics,
        sessionId,
      });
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
            { compilationHints, technologyStack },
          );
          if (proposal.status !== 'blocked') {
            fail(
              'CONVERSION_PROPOSAL_INVALID',
              'Blocked planner report contains a ready proposal.',
            );
          }
          await removeCandidate(candidate);
          return { proposal, report };
        }
        await removeCandidate(candidate);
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
        { compilationHints, technologyStack },
      );
      if (proposal.status !== 'ready') {
        fail('CONVERSION_PROPOSAL_INVALID', 'Updated planner report contains a blocked proposal.');
      }
      await removeCandidate(candidate);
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
  outsideScopeWrites.sort((left, right) => left.path.localeCompare(right.path));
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
    anchorDiagnostics: discovery.anchorDiagnostics,
    inventory: discovery.inventory,
    sourceGraph: discovery.source,
    deterministicActions: discovery.deterministicActions,
    semanticProposal: proposal,
    anchorExpansion: proposal?.anchorExpansion || [],
    unrelatedChangedPaths: proposal?.unrelatedPaths || [],
    outsideScopeWrites,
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
