import {
  chmod,
  mkdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import { installedAssetPath, readInstalledAsset } from './assets.js';
import { parseBlueprintSource, readBlueprint } from './blueprint.js';
import {
  assertCandidateInputsCurrent,
  candidateDiff,
  createCandidate,
  inspectCandidateWrites,
  removeCandidate,
} from './candidate.js';
import { prepareModuleProjection, projectionPathFor } from './check.js';
import {
  conversionProgramContract,
  existingProviderIdentities,
  existingProgramProviders,
  plannedModuleBoundary,
  plannedProgramProviders,
  validateCompletePlannedProgramGraph,
  validateDraftProgramUses,
  validatePlannedSurface,
} from './conversion-contract.js';
import { FINAL_ARTIFACT_CONFIG } from './conversion-inventory.js';
import {
  orphanedOwnershipRetirementActions,
} from './conversion-orphaned-ownership.js';
import { privateConversionDirectory } from './conversion-plan.js';
import { GenesisError, asDiagnostic } from './errors.js';
import {
  machineDeslopSourcePaths,
  machineQualityIdentity,
  machineQualityStateIdentity,
  runMachineDeslop,
} from './machine-quality.js';
import {
  PACKAGE_CURRENTNESS_PATH,
  inspectPackageCurrentness,
  preparePackageCurrentnessWrite,
} from './package-currentness.js';
import {
  applicableCheckpoint,
  gitContextsEqual,
  writeCheckpoint,
} from './git.js';
import { guardedInstall } from './install.js';
import { provideIdentity, readProgramGraph } from './graph.js';
import {
  buildOwnershipManifest,
  ownershipPathFor,
  prepareOwnershipWrite,
  readModuleOwnership,
} from './ownership.js';
import { invokeRunner } from './runner.js';
import { parseProgramSource } from './parser.js';
import { readProjectIndex } from './project-index.js';
import {
  BLUEPRINT_PATH,
  isDiscoverableProgramPath,
  isOrdinaryProgramModulePath,
} from './program-paths.js';
import {
  buildProgramReceipt,
  PROGRAM_RECEIPT_PATH,
  readProgramReceipt,
} from './program-receipt.js';
import { loadSemanticDefaultCatalog } from './semantic-default-catalog.js';
import {
  analyzeJavaScriptSource,
  sourceFactsForFile,
} from './source.js';
import {
  checkpointSnapshot,
  currentPairSnapshot,
  pairSnapshotsEqual,
} from './snapshot.js';
import { technologyStackContext } from './stack.js';
import { synchronize } from './sync.js';
import {
  verifyRealizationPublicContracts,
  verifyRealizationPublicStructure,
} from './simple-public-verification.js';
import { pairFromRealization } from './realization.js';
import {
  conventionalAuxiliaryRoot,
  targetAdapterCommandEntrypoint,
} from './target-adapters.js';
import {
  listRegularFiles,
  materializeGeneratedFile,
  pathState,
  readRegularFileInside,
  sha256,
  stableJson,
  statesEqual,
} from './utils.js';
import {
  realizationContainsResource,
  stableServiceBindingToken,
  validateCandidateModule,
  validateProgramModule,
  validateSharedTypeEdits,
} from './validate.js';

const repairableConversionCodes = new Set([
  'CONVERSION_MODULE_INVALID',
  'CONVERSION_PROGRAM_USE_INVALID',
  'INVALID_IMPLEMENTATION',
  'INVALID_PROGRAM',
  'PAIR_SURFACE_MISMATCH',
  'ROUTE_BINDING_MISSING',
  'UNSUPPORTED_VUE_SCRIPT',
]);

function alignmentProgramRepair(module) {
  return {
    codes: [
      'CONVERSION_PROGRAM_USE_INVALID',
      'ROUTE_BINDING_MISSING',
    ],
    paths: [module.genesisFile],
    instructions: `PROGRAM CONTRACT REPAIR AUTHORIZATION

A deterministic diagnostic has shown that this alignment cannot satisfy the
current Program dependency as written. In addition to the original
implementation boundary, you may now edit only ${module.genesisFile}.

First decide from the supplied source and reviewed evidence whether the
observable behavior is missing or whether Program accidentally named
framework discovery or other realization machinery as a direct dependency.

- If behavior is missing, leave Program unchanged and repair implementation.
- If the implementation already provides the stated behavior through
  framework-owned discovery, routing, registration, or another private
  mechanism, remove only the false Uses dependency and restate the behavior
  without that implementation detail.

Preserve every reviewed public symbol and all observable behavior. Never add a
fake import, route literal, dead reference, comment, or duplicate configuration
merely to satisfy structural validation. Do not edit any other Program module
or shared types.`,
  };
}

function conversionPublicSurfaces(module, parsed = null) {
  const plannedKinds = new Map(module.publicSymbols.map((symbol) => [
    symbol.name.replace(/\(\)$/u, ''),
    symbol.kind,
  ]));
  const provides = parsed?.provides || module.publicSymbols.map((symbol) => ({
    kind: symbol.kind,
    name: symbol.name,
    owner: null,
  }));
  return (module.publicSurfaces || []).map((surface) => {
    const selected = new Set(surface.symbols.map((symbol) => (
      symbol.replace(/\(\)$/u, '')
    )));
    const provideIds = provides
      .filter((provide) => (
        provide.owner
          ? selected.has(provide.owner.replace(/\(\)$/u, ''))
          : selected.has(provide.name.replace(/\(\)$/u, ''))
      ))
      .map((provide) => provideIdentity(module.genesisFile, provide))
      .sort();
    if (provideIds.length === 0) {
      for (const symbol of [...selected].sort()) {
        provideIds.push(provideIdentity(module.genesisFile, {
          kind: plannedKinds.get(symbol),
          name: symbol,
        }));
      }
    }
    return {
      kind: surface.kind,
      identity: surface.identity,
      provideIds,
    };
  });
}

function conversionRealization(module, parsed = null) {
  return buildOwnershipManifest(
    module.genesisFile,
    moduleAuxiliaryTargets(module),
    {
      boundary: module.boundary,
      boundaryEvidence: module.boundaryEvidence,
      environment: module.environment || 'project',
      primaryPath: module.primary,
      publicSurfaces: conversionPublicSurfaces(module, parsed),
    },
  );
}

function conversionPair(projectRoot, module) {
  const pair = pairFromRealization(
    projectRoot,
    module.genesisFile,
    conversionRealization(module),
  );
  return {
    ...pair,
    resourcePaths: [...(module.resources || [])].sort(),
  };
}

function operationBindingResources(provide, module) {
  const name = provide.name.replace(/\(\)$/u, '');
  const stated = [...String(provide.behavior || '').matchAll(/`([^`\n]+)`/gu)]
    .map((match) => match[1].trim())
    .filter(stableServiceBindingToken);
  const transport = (module.boundaryEvidence || [])
    .filter((evidence) => (
      evidence.kind === 'transport-server'
      && evidence.symbols?.some(
        (symbol) => symbol.replace(/\(\)$/u, '') === name,
      )
    ))
    .map((evidence) => evidence.resource || evidence.source)
    .filter(Boolean);
  return [...new Set([...stated, ...transport])];
}

export async function rejectSyntheticServiceExports(
  projectRoot,
  candidateRoot,
  pair,
  parsed,
  module,
) {
  if (
    parsed.boundaryKind !== 'service'
    || !/\.(?:cjs|js|mjs)$/u.test(pair.implementationPath)
  ) return;
  const originalPrimary = module.files.find((file) => file.role === 'primary')?.source;
  let before;
  try {
    before = (
      await readRegularFileInside(
        projectRoot,
        originalPrimary,
        'CONVERSION_MODULE_INVALID',
      )
    ).toString('utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return;
    throw error;
  }
  const after = (
    await readRegularFileInside(
      candidateRoot,
      pair.implementationPath,
      'CONVERSION_MODULE_INVALID',
    )
  ).toString('utf8');
  const beforeExports = analyzeJavaScriptSource(before, originalPrimary).exports;
  const afterExports = analyzeJavaScriptSource(
    after,
    pair.implementationPath,
  ).exports;
  const originalOwnership = {
    value: {
      files: [...new Set(module.files.map((file) => file.source))]
        .map((file) => ({ path: file })),
    },
  };
  const addedExports = [];
  for (const provide of parsed.provides) {
    if (provide.owner || provide.kind !== 'function') continue;
    const name = provide.name.replace(/\(\)$/u, '');
    if (beforeExports.has(name) || !afterExports.has(name)) continue;
    const resources = operationBindingResources(provide, module);
    let originallyBound = false;
    for (const resource of resources) {
      if (await realizationContainsResource(
        projectRoot,
        originalOwnership,
        resource,
      )) {
        originallyBound = true;
        break;
      }
    }
    if (originallyBound) addedExports.push(name);
  }
  if (addedExports.length === 0) return;
  throw new GenesisError(
    'CONVERSION_MODULE_INVALID',
    'Conversion manufactured same-named JavaScript exports for service operations that the original realization exposed through actions or transport.',
    {
      genesisFile: pair.programPath,
      primary: pair.implementationPath,
      addedExports,
      requiredRepair: 'Remove the synthetic exports. Keep action executors private, preserve their framework-specific dependency-injection parameters, and bind each Program operation through the stable action or protocol identity already stated by Program and present in the owned implementation.',
    },
  );
}

export async function validateManagedStaticDefectRepairs(candidateRoot, module) {
  const defects = [];
  for (const file of module.files) {
    const facts = await sourceFactsForFile(
      candidateRoot,
      file.target,
      { reportUnusedTopLevel: true },
    );
    for (const diagnostic of facts.diagnostics || []) {
      if (diagnostic.code !== 'UNUSED_TOP_LEVEL_BINDING') continue;
      defects.push({
        code: diagnostic.code,
        path: file.target,
        ...(diagnostic.details?.binding
          ? { binding: diagnostic.details.binding }
          : {}),
        message: diagnostic.message,
      });
    }
  }
  if (defects.length === 0) return;
  throw new GenesisError(
    'CONVERSION_MODULE_INVALID',
    'Conversion candidate retains mechanically known managed-source defects.',
    {
      genesisFile: module.genesisFile,
      defects: defects.sort((left, right) => (
        left.path.localeCompare(right.path)
        || String(left.binding || '').localeCompare(String(right.binding || ''))
      )),
      requiredRepair: 'Complete every promised unused-binding repair without changing Program meaning, then resubmit the candidate.',
    },
  );
}

async function withPlannedRealizations(candidateRoot, plan, callback) {
  const provisional = [];
  try {
    for (const module of plan.semanticProposal?.modules || []) {
      const relative = ownershipPathFor(module.genesisFile);
      const absolute = path.join(candidateRoot, relative);
      const state = await pathState(absolute, false);
      if (state.exists) continue;
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, stableJson(conversionRealization(module)));
      await chmod(absolute, 0o644);
      provisional.push(absolute);
    }
    return await callback();
  } finally {
    for (const absolute of provisional.reverse()) {
      await rm(absolute, { force: true });
    }
  }
}

async function emit(onEvent, value) {
  if (onEvent) await onEvent(value);
}

function programProviderPath(provider) {
  if (typeof provider !== 'string' || !provider.startsWith('@/')) return null;
  return `genesis/${provider.slice(2).split('#')[0]}`;
}

const managedSourceDefectCodes = new Set([
  'INVALID_IMPLEMENTATION',
  'UNSUPPORTED_VUE_SCRIPT',
  'UNUSED_TOP_LEVEL_BINDING',
]);

function managedSourceDefectPaths(plan) {
  const paths = new Set();
  for (const diagnostic of plan.sourceGraph?.diagnostics || []) {
    if (!managedSourceDefectCodes.has(diagnostic.code)) continue;
    const file = diagnostic.details?.path || diagnostic.details?.file;
    if (typeof file === 'string') paths.add(file.split('#', 1)[0]);
  }
  for (const file of plan.sourceGraph?.files || []) {
    if ((file.diagnostics || []).some(
      (diagnostic) => managedSourceDefectCodes.has(diagnostic.code),
    )) paths.add(file.path);
  }
  return paths;
}

function moduleOwnsDefect(module, defectPaths) {
  return module.files.some((file) => (
    defectPaths.has(file.source) || defectPaths.has(file.target)
  ));
}

function matchingTransportProviders(module, modules) {
  const clientResources = new Set(
    (module.boundaryEvidence || [])
      .filter((evidence) => evidence.kind === 'transport-client')
      .map((evidence) => evidence.source),
  );
  if (clientResources.size === 0) return [];
  return modules.filter((candidate) => (
    candidate.genesisFile !== module.genesisFile
    && (candidate.boundaryEvidence || []).some((evidence) => (
      evidence.kind === 'transport-server'
      && clientResources.has(evidence.source)
    ))
  ));
}

function moduleDependencies(module, modules, plan) {
  const ownerBySource = new Map();
  for (const candidate of modules) {
    for (const file of candidate.files) ownerBySource.set(file.source, candidate);
  }
  const dependencies = new Set();
  const programs = new Map(
    [
      ...(plan.inventory?.unestablishedPrograms || []),
      ...(plan.inventory?.anchoredPrograms || []),
      ...(plan.inventory?.acceptedPrograms || []),
    ].map((entry) => [entry.genesisFile, entry]),
  );
  const declaresDependency = (consumer, provider) => (
    programs.get(consumer.genesisFile)?.publicUses?.some(
      (use) => programProviderPath(use.provider) === provider.genesisFile,
    ) === true
  );
  for (const edge of plan.sourceGraph.edges) {
    if (edge.test) continue;
    const consumer = ownerBySource.get(edge.from);
    const provider = ownerBySource.get(edge.to);
    if (!consumer || !provider || consumer.genesisFile === provider.genesisFile) {
      continue;
    }
    const preservedConsumer = consumer.programDisposition === 'preserve'
      || programs.has(consumer.genesisFile);
    if (
      consumer.genesisFile === module.genesisFile
      && (!preservedConsumer || declaresDependency(consumer, provider))
    ) {
      dependencies.add(provider.genesisFile);
    }
    if (
      provider.genesisFile === module.genesisFile
      && preservedConsumer
      && !declaresDependency(consumer, provider)
    ) {
      dependencies.add(consumer.genesisFile);
    }
  }
  const modulePaths = new Set(modules.map((candidate) => candidate.genesisFile));
  const programDependencies = new Set();
  const visitedPrograms = new Set([module.genesisFile]);
  const pendingPrograms = [module.genesisFile];
  while (pendingPrograms.length > 0) {
    const current = pendingPrograms.pop();
    for (const use of programs.get(current)?.publicUses || []) {
      const dependency = programProviderPath(use.provider);
      if (!dependency || dependency === module.genesisFile) continue;
      if (modulePaths.has(dependency)) {
        dependencies.add(dependency);
        programDependencies.add(dependency);
      }
      if (!programs.has(dependency) || visitedPrograms.has(dependency)) continue;
      visitedPrograms.add(dependency);
      pendingPrograms.push(dependency);
    }
  }
  for (const migration of module.testMigrations || []) {
    const missingRelatedDependencies = (migration.relatedModules || [])
      .filter((genesisFile) => (
        genesisFile !== module.genesisFile
        && !programDependencies.has(genesisFile)
      ))
      .sort();
    if (missingRelatedDependencies.length > 0) {
      throw new GenesisError(
        'CONVERSION_PLAN_INVALID',
        `Cross-module test writer is not ordered after every related Program provider: ${migration.path}`,
        {
          genesisFile: module.genesisFile,
          path: migration.path,
          relatedModules: migration.relatedModules,
          missingRelatedDependencies,
        },
      );
    }
  }
  for (const provider of matchingTransportProviders(module, modules)) {
    dependencies.add(provider.genesisFile);
  }
  return dependencies;
}

function layeredSemanticModules(plan) {
  const modules = [...(plan.semanticProposal?.modules || [])];
  const byPath = new Map(modules.map((module) => [module.genesisFile, module]));
  const defectPaths = managedSourceDefectPaths(plan);
  const dependencies = new Map(modules.map((module) => [
    module.genesisFile,
    moduleDependencies(module, modules, plan),
  ]));
  const result = [];
  const remaining = new Set(byPath.keys());
  let layer = 0;
  while (remaining.size > 0) {
    const ready = [...remaining]
      .filter((file) => [...dependencies.get(file)].every((dependency) => !remaining.has(dependency)))
      .sort((left, right) => (
        Number(moduleOwnsDefect(byPath.get(right), defectPaths))
        - Number(moduleOwnsDefect(byPath.get(left), defectPaths))
        || left.localeCompare(right)
      ));
    const selected = ready.length > 0 ? ready : [[...remaining].sort()[0]];
    for (const genesisFile of selected) {
      remaining.delete(genesisFile);
      result.push({
        layer,
        module: byPath.get(genesisFile),
      });
    }
    layer += 1;
  }
  return result;
}

function latestDiagnosticFile(active) {
  const diagnostic = active?.candidate?.diagnostics?.at(-1);
  if (!diagnostic || diagnostic.code !== 'INVALID_IMPLEMENTATION') return null;
  const file = diagnostic.details?.file || diagnostic.details?.path;
  return typeof file === 'string' ? file.split('#', 1)[0] : null;
}

export function pendingAlignmentBlockers(plan, completedActionIds, active) {
  if (active?.kind !== 'align-module' || !active.candidate) return [];
  const file = latestDiagnosticFile(active);
  const defectPaths = managedSourceDefectPaths(plan);
  if (!file || !defectPaths.has(file)) return [];
  const actions = conversionActions(plan);
  const activeIndex = actions.findIndex((action) => action.id === active.id);
  if (activeIndex === -1) return [];
  const completed = new Set(completedActionIds);
  return actions
    .slice(0, activeIndex)
    .filter((action) => (
      action.kind === 'align-module'
      && !completed.has(action.id)
      && action.module.files.some((owned) => (
        owned.source === file || owned.target === file
      ))
    ))
    .map((action) => ({
      actionId: action.id,
      genesisFile: action.genesisFile,
      path: file,
    }));
}

function acceptedProgramBindingFacts(plan, module) {
  const accepted = (plan.inventory?.acceptedPrograms || []).find(
    (entry) => entry.genesisFile === module.genesisFile,
  );
  if (accepted?.machineBindingRequired !== true) return null;
  const status = module.machineBindingStatus || accepted.machineBindingStatus;
  const newlyManagedPaths = module.newlyManagedPaths || [];
  const qualityRequired = module.machineQualityRequired === true
    || status !== 'current'
    || newlyManagedPaths.length > 0;
  return {
    status,
    newlyManagedPaths,
    qualityRequired,
    reason: newlyManagedPaths.length > 0 && status === 'current'
      ? 'accepted-program-new-managed-source'
      : `accepted-program-binding-${status || 'unproven'}`,
  };
}

function plannedMachineBindingEstablished(plan, module) {
  const accepted = (plan.inventory?.acceptedPrograms || []).find(
    (entry) => entry.genesisFile === module.genesisFile,
  );
  if (accepted) return accepted.machineBindingEstablished === true;
  return [
    ...(plan.inventory?.ownedPrimaries || []),
    ...(plan.inventory?.ownedAuxiliaries || []),
  ].some((entry) => entry.genesisFile === module.genesisFile);
}

function moduleRequiresAlignment(plan, module) {
  return acceptedProgramBindingFacts(plan, module)?.qualityRequired === true
    || module.implementationChanges.length > 0
    || module.testMigrations.length > 0
    || module.files.some((file) => file.source !== file.target);
}

export function conversionActions(plan) {
  const byModule = new Map();
  const semanticallyProposedPrograms = new Set(
    (plan.semanticProposal?.modules || []).map((module) => module.genesisFile),
  );
  for (const item of plan.deterministicActions) {
    if (semanticallyProposedPrograms.has(item.genesisFile)) continue;
    if (!byModule.has(item.genesisFile)) byModule.set(item.genesisFile, []);
    byModule.get(item.genesisFile).push(item);
  }
  const deterministic = [...byModule.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([genesisFile, items]) => {
      const firstBinding = items.some((item) => (
        item.kind === 'create-implementation'
        || item.kind === 'create-ownership'
      ));
      return {
        id: `existing:${genesisFile}`,
        kind: items.some((item) => item.kind === 'create-implementation')
        ? 'create-implementation'
        : 'repair-metadata',
        genesisFile,
        items,
        ...(firstBinding ? { machineQualityRequired: true } : {}),
      };
    });
  const deterministicPublicSurfaces = deterministic.map((action) => {
    const binding = action.items.find((item) => (
      item.kind === 'create-ownership'
      || item.kind === 'create-implementation'
    ));
    return binding
      ? {
        id: `metadata:public-surfaces:${action.genesisFile}`,
        kind: 'record-existing-public-surfaces',
        genesisFile: action.genesisFile,
        publicSymbols: binding.publicSymbols,
        publicSurfaces: binding.publicSurfaces,
      }
      : null;
  }).filter(Boolean);
  const layeredModules = layeredSemanticModules(plan);
  const modules = layeredModules.map(({ module }) => module);
  const programDrafts = layeredModules
    .filter(({ module }) => module.programDisposition !== 'preserve')
    .map(({ layer, module }) => ({
      id: `program:${module.genesisFile}`,
      kind: 'draft-program',
      draftLayer: layer,
      genesisFile: module.genesisFile,
      module,
    }));
  const programLink = modules.length > 0
    ? [{
      id: 'program:link',
      kind: 'validate-program-graph',
    }]
    : [];
  const packageBoundaryChanges = (plan.semanticProposal?.packageBoundaryChanges || [])
    .map((change) => ({
      id: `package-boundary:${change.path}`,
      kind: 'rewrite-package-boundary',
      change,
    }));
  const implementationLayers = [];
  for (const { layer, module } of layeredModules) {
    const bindingFacts = acceptedProgramBindingFacts(plan, module);
    const machineQualityRequired = bindingFacts?.qualityRequired === true
      || !plannedMachineBindingEstablished(plan, module);
    implementationLayers[layer] ||= [];
    implementationLayers[layer].push({
      id: `implementation:${module.genesisFile}`,
      kind: moduleRequiresAlignment(plan, module) ? 'align-module' : 'adopt-module',
      genesisFile: module.genesisFile,
      module,
      machineQualityRequired,
      ...(bindingFacts?.qualityRequired
        ? {
          alignmentReason: bindingFacts.reason,
          machineBindingStatus: bindingFacts.status,
          newlyManagedPaths: bindingFacts.newlyManagedPaths,
        }
        : {}),
    });
  }
  const implementationActions = implementationLayers.flatMap((actions) => [
    ...actions.filter((action) => action.kind === 'align-module'),
    ...actions.filter((action) => action.kind === 'adopt-module'),
  ]);
  const finalArtifacts = plan.semanticProposal?.finalArtifacts?.length
    ? [{
      id: 'metadata:final-artifacts',
      kind: 'record-final-artifacts',
      finalArtifacts: plan.semanticProposal.finalArtifacts,
    }]
    : [];
  const orphanedOwnership = orphanedOwnershipRetirementActions(plan);
  const acceptedCurrentAuthority = plan.inventory?.programAuthority?.accepted === true
    && plan.inventory.programAuthority.blueprintCurrent === true;
  const authority = typeof plan.semanticProposal?.blueprint === 'string'
    && !acceptedCurrentAuthority
    ? [{
      id: 'program:authority',
      kind: 'accept-program-authority',
    }]
    : [];
  const rootPackageCurrentnessApplicable = (plan.inventory?.packageDescriptors || [])
    .some(({ path: descriptorPath }) => descriptorPath === 'package.descriptor.mjs')
    || (plan.inputStates || []).some(({ path: inputPath, state }) => (
      inputPath === PACKAGE_CURRENTNESS_PATH && state?.exists === true
    ))
    || (plan.semanticProposal?.modules || []).some((module) => (
      module.primary === 'package.descriptor.mjs'
      || (module.files || []).some(({ source, target }) => (
        source === 'package.descriptor.mjs' || target === 'package.descriptor.mjs'
      ))
    ));
  const packageCurrentness = rootPackageCurrentnessApplicable
    ? [{
      id: 'metadata:package-currentness',
      kind: 'record-package-currentness',
    }]
    : [];
  return [
    ...deterministic,
    ...deterministicPublicSurfaces,
    ...programDrafts,
    ...programLink,
    ...packageBoundaryChanges,
    ...implementationActions,
    ...finalArtifacts,
    ...orphanedOwnership,
    ...authority,
    ...packageCurrentness,
  ];
}

async function assertGitContextUnchanged(expected, observed) {
  if (!gitContextsEqual(expected, observed)) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'The Git branch, base, worktree, or project root changed during conversion.',
      {
        expected: {
          repositoryRoot: expected.repositoryRoot,
          projectRoot: expected.projectRoot,
          subtree: expected.subtree,
          gitDirectory: expected.gitDirectory,
          head: expected.head,
          branch: expected.branch,
        },
        observed: {
          repositoryRoot: observed.repositoryRoot,
          projectRoot: observed.projectRoot,
          subtree: observed.subtree,
          gitDirectory: observed.gitDirectory,
          head: observed.head,
          branch: observed.branch,
        },
      },
    );
  }
}

async function preparedAuthorityWrite(projectRoot, relative, content) {
  const expectedState = await pathState(path.join(projectRoot, relative));
  let observed = null;
  if (expectedState.exists && !expectedState.symlink && !expectedState.special) {
    observed = (
      await readRegularFileInside(projectRoot, relative)
    ).toString('utf8');
  }
  return {
    relative,
    content,
    mode: 0o644,
    changed: observed !== content,
    expectedState,
  };
}

export async function acceptConvertedProgramAuthority({
  projectRoot,
  context,
  plan,
  observeGitContext,
  onInstallPrepared,
}) {
  const blueprint = parseBlueprintSource(plan.semanticProposal?.blueprint, {
    requireDescription: true,
  });
  if (
    plan.inventory?.programAuthority?.accepted === true
    && plan.inventory.programAuthority.blueprintCurrent === true
  ) {
    await assertAcceptedCurrentBlueprintAuthority({ projectRoot, plan });
    return { status: 'unchanged', changedPaths: [] };
  }
  const [modules, semanticDefaultCatalog] = await Promise.all([
    readProgramGraph(projectRoot),
    loadSemanticDefaultCatalog(installedAssetPath('semanticDefaultCatalog')),
  ]);
  if (modules.length === 0) {
    throw new GenesisError(
      'CONVERSION_PROGRAM_GRAPH_INVALID',
      'Conversion cannot accept a Blueprint without a non-empty complete Program.',
    );
  }
  const receipt = buildProgramReceipt({
    blueprint,
    modules,
    semanticDefaultCatalog,
  });
  const generatedWrites = await Promise.all([
    preparedAuthorityWrite(projectRoot, BLUEPRINT_PATH, blueprint.source),
    preparedAuthorityWrite(
      projectRoot,
      PROGRAM_RECEIPT_PATH,
      stableJson(receipt),
    ),
  ]);
  const changedPaths = generatedWrites
    .filter((write) => write.changed)
    .map((write) => write.relative);
  if (changedPaths.length === 0) {
    return { status: 'unchanged', changedPaths: [] };
  }
  await guardedInstall({
    projectRoot,
    candidateRoot: projectRoot,
    pair: null,
    changedFiles: [],
    expectedSnapshot: null,
    expectedSharedType: null,
    generatedWrites,
    onPrepared: onInstallPrepared,
    preflight: async () => {
      await assertGitContextUnchanged(context, await observeGitContext());
    },
    finalize: async () => {
      await assertGitContextUnchanged(context, await observeGitContext());
      const accepted = await readProgramReceipt(projectRoot, {
        catalog: semanticDefaultCatalog,
      });
      if (
        !accepted.valid
        || accepted.programCurrent !== true
        || accepted.blueprintCurrent !== true
        || accepted.catalogCurrent !== true
      ) {
        throw new GenesisError(
          'CONVERSION_PROGRAM_CHECK_FAILED',
          'The converted Blueprint and complete Program were not accepted as one current authority.',
          { programReceipt: accepted },
        );
      }
    },
  });
  return { status: 'updated', changedPaths };
}

export async function assertAcceptedCurrentBlueprintAuthority({
  projectRoot,
  plan,
}) {
  if (
    plan.inventory?.programAuthority?.accepted !== true
    || plan.inventory.programAuthority.blueprintCurrent !== true
  ) return null;
  const authority = plan.inventory.programAuthority;
  const frozenState = (plan.inputStates || []).find(
    (entry) => entry.path === BLUEPRINT_PATH,
  )?.state;
  const observedState = await pathState(path.join(projectRoot, BLUEPRINT_PATH));
  let acceptedBlueprint = null;
  if (
    typeof authority.blueprintContentHash === 'string'
    && typeof authority.blueprintSourceHash === 'string'
    && frozenState?.exists === true
    && frozenState.hash === authority.blueprintContentHash
    && statesEqual(frozenState, observedState)
  ) {
    acceptedBlueprint = await readBlueprint(projectRoot, {
      required: true,
      requireDescription: true,
    });
  }
  if (
    acceptedBlueprint === null
    || acceptedBlueprint.contentHash !== authority.blueprintContentHash
    || acceptedBlueprint.sourceHash !== authority.blueprintSourceHash
  ) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'Accepted Blueprint bytes or frozen authority changed after conversion planning.',
      {
        path: BLUEPRINT_PATH,
        expectedContentHash: authority.blueprintContentHash || null,
        observedContentHash: acceptedBlueprint?.contentHash
          || observedState.hash
          || null,
        frozenContentHash: frozenState?.hash || null,
        expectedSourceHash: authority.blueprintSourceHash || null,
        observedSourceHash: acceptedBlueprint?.sourceHash || null,
      },
    );
  }
  if (typeof plan.semanticProposal?.blueprint === 'string') {
    const proposedBlueprint = parseBlueprintSource(
      plan.semanticProposal.blueprint,
      { requireDescription: true },
    );
    if (
      acceptedBlueprint.source !== proposedBlueprint.source
      || proposedBlueprint.sourceHash !== authority.blueprintSourceHash
    ) {
      throw new GenesisError(
        'CONVERSION_PLAN_CONFLICT',
        'Conversion cannot replace the accepted current Blueprint authority.',
        {
          path: BLUEPRINT_PATH,
          expectedSourceHash: acceptedBlueprint.sourceHash,
          proposedSourceHash: proposedBlueprint.sourceHash,
        },
      );
    }
  }
  return acceptedBlueprint;
}

function candidateExpectedFiles(candidate, paths) {
  return [...new Set(paths)].sort().map((file) => ({
    path: file,
    state: candidate.initial.get(file) || { exists: false, hash: null, mode: null },
  }));
}

async function ensureReviewedMappings(candidateRoot, module) {
  for (const file of module.files) {
    const target = await pathState(path.join(candidateRoot, file.target), false);
    if (!target.exists || target.symlink || target.special) {
      throw new GenesisError(
        'CONVERSION_MODULE_INVALID',
        `Reviewed module target was not created as a regular file: ${file.target}`,
        { genesisFile: module.genesisFile, target: file.target },
      );
    }
    if (file.source !== file.target) {
      const source = await pathState(path.join(candidateRoot, file.source), false);
      if (source.exists) {
        throw new GenesisError(
          'CONVERSION_MODULE_INVALID',
          `Moved module source still exists at its old path: ${file.source}`,
          {
            genesisFile: module.genesisFile,
            source: file.source,
            target: file.target,
          },
        );
      }
    }
  }
}

async function assertControllerRuntimeResources(candidateRoot, module) {
  const observed = new Set();
  for (const file of module.files) {
    const facts = await sourceFactsForFile(candidateRoot, file.target);
    for (const resource of facts.resources || []) observed.add(resource);
  }
  const expected = moduleResourcePaths(module);
  const actual = [...observed].sort();
  if (stableJson(actual) !== stableJson(expected)) {
    throw new GenesisError(
      'CONVERSION_RUNTIME_RESOURCES_CHANGED',
      `Converted implementation changed its controller-derived runtime resources: ${module.genesisFile}`,
      {
        genesisFile: module.genesisFile,
        expected,
        observed: actual,
        guidance: 'Discard this candidate and re-plan from the newly discovered immutable resource set before running Machine quality.',
      },
    );
  }
  for (const resource of expected) {
    const state = await pathState(path.join(candidateRoot, resource), false);
    if (!state.exists || state.symlink || state.special) {
      throw new GenesisError(
        'CONVERSION_RUNTIME_RESOURCE_INVALID',
        `Controller-derived runtime resource is missing or unsafe: ${resource}`,
        {
          genesisFile: module.genesisFile,
          path: resource,
        },
      );
    }
  }
}

async function assertBoundResourcesCurrent(projectRoot, ownership, expectedPaths) {
  const declared = (ownership?.value?.files || ownership?.files || [])
    .filter((file) => file.role === 'resource')
    .sort((left, right) => left.path.localeCompare(right.path));
  const expected = [...new Set(expectedPaths || [])].sort();
  if (stableJson(declared.map((file) => file.path)) !== stableJson(expected)) {
    throw new GenesisError(
      'CONVERSION_RUNTIME_RESOURCE_SET_MISMATCH',
      'Existing immutable resource ownership differs from controller-derived conversion authority.',
      {
        expected,
        declared: declared.map((file) => file.path),
      },
    );
  }
  for (const file of declared) {
    const observed = await pathState(path.join(projectRoot, file.path), false);
    if (
      !observed.exists
      || observed.symlink
      || observed.special
      || observed.hash !== file.contentHash
      || observed.mode !== file.mode
    ) {
      throw new GenesisError(
        'CONVERSION_MACHINE_QUALITY_REQUIRED',
        `Immutable resource changed without completed Machine quality: ${file.path}`,
        {
          path: file.path,
          expectedHash: file.contentHash || null,
          observedHash: observed.hash || null,
          expectedMode: file.mode ?? null,
          observedMode: observed.mode ?? null,
        },
      );
    }
  }
}

function conversionCapsule(
  plan,
  discovery,
  module,
  technologyStack,
  task,
  establishedProviders,
) {
  const drafting = task === 'draft-program' || task === 'repair-program';
  const bindingFacts = task === 'align-implementation'
    ? acceptedProgramBindingFacts(plan, module)
    : null;
  const allowedPaths = drafting
    ? [module.genesisFile, 'genesis/types.md']
    : [
      module.primary,
      ...module.files.flatMap((file) => [file.source, file.target]),
      ...module.testMigrations.map((migration) => migration.path),
    ];
  const readOnlyResourcePaths = drafting
    ? []
    : [...(module.resources || [])].sort();
  return {
    contextVersion: 2,
    task,
    planId: plan.planId,
    ...(drafting
      ? { blueprint: plan.semanticProposal?.blueprint || null }
      : {}),
    compilationHints: plan.compilationHints || [],
    technologyStack: technologyStackContext(
      technologyStack,
      module.environment || 'project',
    ),
    module,
    ...(bindingFacts?.qualityRequired
      ? {
        alignment: {
          reason: bindingFacts.reason,
          machineBindingStatus: bindingFacts.status,
          newlyManagedPaths: bindingFacts.newlyManagedPaths,
          guidance: 'The controller cannot accept this planned Machine family without new completed quality evidence. Audit the complete exact accepted Program contract against the supplied implementation family, preserve that Program meaning and its public architecture, and correct Machine discrepancies to it or report the exact conflict. Stable paths, unchanged candidate bytes, existing ownership, and empty planner change lists are not conformance evidence.',
        },
      }
      : {}),
    ...conversionProgramContract(plan, establishedProviders),
    plannedInterfaces: (plan.semanticProposal?.modules || []).map((candidate) => ({
      genesisFile: candidate.genesisFile,
      environment: candidate.environment,
      publicBoundary: candidate.publicBoundary,
      primary: candidate.primary,
      publicSymbols: candidate.publicSymbols,
    })),
    retainedFinalArtifacts: plan.semanticProposal?.finalArtifacts || [],
    sourceGraph: plan.sourceGraph,
    target: {
      allowedPaths: [...new Set(allowedPaths)].sort(),
      allowedPathPrefixes: [],
      readOnlyResourcePaths,
      denyPaths: readOnlyResourcePaths,
      allowedDeletions: drafting
        ? []
        : module.files
          .filter((file) => file.source !== file.target)
          .map((file) => file.source)
          .sort(),
    },
  };
}

function moduleAuxiliaryTargets(module) {
  return module.files
    .filter((file) => file.role === 'auxiliary')
    .map((file) => file.target)
    .sort();
}

function moduleResourcePaths(module) {
  return [...new Set(module.resources || [])].sort();
}

function conversionQualityModules(module, pair) {
  return [{
    programPath: module.genesisFile,
    environment: pair.environment,
    primary: pair.implementationPath,
    auxiliaries: moduleAuxiliaryTargets(module),
    resources: moduleResourcePaths(module),
  }];
}

function machineSourceBytesChanged(candidate, writes, module, qualityModules) {
  const byTarget = new Map(module.files.map((file) => [file.target, file]));
  return machineDeslopSourcePaths(qualityModules).some((target) => {
    const source = byTarget.get(target)?.source || target;
    const before = candidate.initial.get(source);
    const after = writes.current.get(target);
    if (Boolean(before?.exists) !== Boolean(after?.exists)) return true;
    return before?.exists === true && before.hash !== after.hash;
  });
}

function unrelatedSharedTypes(plan) {
  return [
    ...(plan.semanticProposal?.unrelatedPaths || []),
    ...(plan.unrelatedChangedPaths || []),
  ].some((entry) => entry.path === 'genesis/types.md');
}

async function normalizeAdoptedCommand(candidateRoot, pair, module) {
  if (!module.publicSymbols.some((symbol) => symbol.kind === 'command')) {
    return { changedPaths: [], sourceChanged: false };
  }
  const entrypoint = targetAdapterCommandEntrypoint(pair.target.adapter);
  if (!entrypoint?.defaultShebang) {
    return { changedPaths: [], sourceChanged: false };
  }
  const relative = pair.implementationPath;
  const absolute = path.join(candidateRoot, relative);
  const source = await readRegularFileInside(
    candidateRoot,
    relative,
    'CONVERSION_MODULE_INVALID',
  );
  const state = await pathState(absolute);
  let changed = false;
  let sourceChanged = false;
  if (!source.subarray(0, 2).equals(Buffer.from('#!'))) {
    await writeFile(
      absolute,
      Buffer.concat([
        Buffer.from(`${entrypoint.defaultShebang}\n`),
        source,
      ]),
    );
    changed = true;
    sourceChanged = true;
  }
  if (state.mode !== 0o100755) {
    await chmod(absolute, 0o755);
    changed = true;
  }
  return {
    changedPaths: changed ? [relative] : [],
    sourceChanged,
  };
}

function plannedProviderAuxiliaryPaths(plan) {
  return new Map(
    (plan.semanticProposal?.modules || []).map((module) => [
      module.genesisFile,
      moduleAuxiliaryTargets(module),
    ]),
  );
}

function otherDraftProgramPaths(plan, module) {
  const modules = plan.semanticProposal?.modules || [];
  const byPath = new Map(modules.map((candidate) => [
    candidate.genesisFile,
    candidate,
  ]));
  const required = new Set();
  const pending = [module.genesisFile];
  while (pending.length > 0) {
    const currentPath = pending.pop();
    const current = byPath.get(currentPath);
    if (!current) continue;
    for (const dependency of moduleDependencies(current, modules, plan)) {
      if (required.has(dependency)) continue;
      required.add(dependency);
      pending.push(dependency);
    }
  }
  return new Set(modules
    .filter((candidate) => (
      candidate.genesisFile !== module.genesisFile
      && candidate.programDisposition !== 'preserve'
      && !required.has(candidate.genesisFile)
    ))
    .map((candidate) => candidate.genesisFile));
}

async function modulePromptInputPaths(discovery, plan, module) {
  const independentDrafts = otherDraftProgramPaths(plan, module);
  const values = new Set([
    ...module.files.flatMap((file) => [file.source, file.target]),
    ...module.testMigrations.map((migration) => migration.path),
    ...moduleResourcePaths(module),
    'genesis/types.md',
  ]);
  for (const file of discovery.inspectedPaths) {
    if (independentDrafts.has(file)) continue;
    if (
      file.endsWith('package.json')
      || isDiscoverableProgramPath(file)
    ) {
      values.add(file);
    }
  }
  return [...values].sort();
}

async function moduleCandidateInputPaths(
  discovery,
  plan,
  module,
  { includeBlueprint = false } = {},
) {
  const independentDrafts = otherDraftProgramPaths(plan, module);
  return [...new Set([
    ...discovery.inspectedPaths.filter((file) => (
      !independentDrafts.has(file)
      && (includeBlueprint || file !== BLUEPRINT_PATH)
    )),
    ...await modulePromptInputPaths(discovery, plan, module),
  ])].sort();
}

async function machineQualityCandidateStates(candidate, target) {
  const states = new Map();
  for (const file of [
    ...target.allowedPaths,
    ...(target.readOnlyResourcePaths || []),
  ]) {
    states.set(
      file,
      await pathState(path.join(candidate.workspaceRoot, file), false),
    );
  }
  return states;
}

async function withMachineOnlyConversionContext(candidate, callback) {
  const relative = '.genesis/context.json';
  const absolute = path.join(candidate.workspaceRoot, relative);
  const original = await readRegularFileInside(candidate.workspaceRoot, relative);
  let context;
  try {
    context = JSON.parse(original.toString('utf8'));
  } catch (error) {
    throw new GenesisError(
      'CONVERSION_CONTEXT_INVALID',
      'Conversion candidate context is malformed before Machine quality.',
      { cause: error.message },
    );
  }
  if (!Object.hasOwn(context, 'blueprint')) return callback();
  delete context.blueprint;
  const state = await pathState(absolute, false);
  await chmod(absolute, 0o600);
  await writeFile(absolute, `${JSON.stringify(context, null, 2)}\n`);
  await chmod(absolute, state.mode & 0o777);
  try {
    return await callback();
  } finally {
    await chmod(absolute, 0o600);
    await writeFile(absolute, original);
    await chmod(absolute, state.mode & 0o777);
  }
}

async function embeddedCandidateFiles(candidateRoot, inputPaths, genesisFile) {
  const files = [];
  let totalBytes = 0;
  const maximumBytes = 16 * 1024 * 1024;
  for (const file of inputPaths) {
    let source;
    try {
      source = await readRegularFileInside(
        candidateRoot,
        file,
        'CONVERSION_CONTEXT_INVALID',
        maximumBytes,
      );
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') continue;
      throw error;
    }
    totalBytes += source.length;
    if (totalBytes > maximumBytes) {
      throw new GenesisError(
        'CONVERSION_CONTEXT_TOO_LARGE',
        'One conversion module exceeds the bounded embedded-source limit.',
        {
          genesisFile,
          maximumBytes,
          observedBytes: totalBytes,
        },
      );
    }
    files.push({
      path: file,
      source: source.toString('utf8'),
    });
  }
  return files;
}

async function currentModulePromptPaths(candidateRoot, inputPaths, module) {
  const { genesisFile } = module;
  const auxiliaryRoot = conventionalAuxiliaryRoot(module.primary);
  const auxiliaryFiles = auxiliaryRoot
    ? (await listRegularFiles(candidateRoot, auxiliaryRoot))
      .filter((entry) => !entry.symlink && !entry.special)
      .map((entry) => entry.path)
    : [];
  return [...new Set([
    ...inputPaths,
    genesisFile,
    'genesis/types.md',
    ...auxiliaryFiles,
  ])].sort();
}

async function moduleCheckpoint(context, pair, snapshot) {
  return writeCheckpoint(context, pair.programPath, {
    head: context.head,
    branch: context.branch,
    pair,
    snapshot,
    contextHash: null,
    dependencyHash: null,
    runner: { model: 'gpt-5.6-sol', reasoningEffort: 'xhigh' },
    recordedAt: new Date().toISOString(),
  });
}

async function refreshCheckpointAfterOwnershipNarrowing(context, pair, current) {
  const accepted = await applicableCheckpoint(context, pair);
  const previous = checkpointSnapshot(accepted.module);
  if (!accepted.applicable || !previous || pairSnapshotsEqual(previous, current)) {
    return null;
  }
  const narrowedPrevious = {
    ...previous,
    auxiliaries: Object.fromEntries(
      Object.keys(current.auxiliaries || {}).map((file) => [
        file,
        previous.auxiliaries?.[file] || { exists: false },
      ]),
    ),
  };
  if (!pairSnapshotsEqual(narrowedPrevious, current)) return null;
  return moduleCheckpoint(context, pair, current);
}

function actionCandidateDirectory(
  context,
  planId,
  action,
  capsule,
  activeCandidate,
) {
  const planIdentity = sha256(planId)
    .slice('sha256:'.length, 'sha256:'.length + 24);
  const identity = sha256(action.id).slice('sha256:'.length, 'sha256:'.length + 24);
  const actionDirectory = path.join(
    privateConversionDirectory(context),
    'candidates',
    planIdentity,
    identity,
  );
  if (activeCandidate?.directory) {
    const relative = path.relative(actionDirectory, activeCandidate.directory);
    if (
      relative === ''
      || (
        !path.isAbsolute(relative)
        && relative !== '..'
        && !relative.startsWith(`..${path.sep}`)
      )
    ) return activeCandidate.directory;
    throw new GenesisError(
      'CONVERSION_JOURNAL_INVALID',
      'The active conversion candidate is outside its reviewed action directory.',
      {
        action: action.id,
        candidateDirectory: activeCandidate.directory,
      },
    );
  }
  const contextIdentity = sha256(stableJson(capsule))
    .slice('sha256:'.length, 'sha256:'.length + 24);
  return path.join(actionDirectory, contextIdentity);
}

function attachCandidateLocation(error, candidate) {
  if (!error || typeof error !== 'object') return;
  error.details = {
    ...(error.details || {}),
    candidateDirectory: candidate.persistentDirectory,
    guidance: 'The rejected candidate is preserved. Correct Genesis and resume the conversion without recreating accepted work.',
  };
}

async function validateGeneratedCandidate({
  activeQuality,
  boundary,
  candidate,
  capsule,
  finalize,
  onQualityCompleted,
  report,
  validate,
  writes,
}) {
  let finalReport = report;
  let finalWrites = writes;
  let validated;
  let quality = null;
  if (activeQuality !== null) {
    const qualityTarget = {
      ...capsule.target,
      allowedPaths: boundary.allowedPaths,
    };
    quality = exactActiveCandidateQuality(
      activeQuality,
      await machineQualityCandidateStates(candidate, qualityTarget),
    );
    try {
      validated = await validate({
        candidate,
        report: finalReport,
        writes: finalWrites,
        authorizedRepairPaths: boundary.additionalPaths,
      });
    } catch (error) {
      throw new GenesisError(
        'CONVERSION_MACHINE_QUALITY_VALIDATION_FAILED',
        'The exact preserved quality candidate no longer passes mechanical validation.',
        {
          cause: error.code || error.message,
          diagnostic: asDiagnostic(error),
        },
      );
    }
    finalWrites = await inspectCandidateWrites(
      candidate,
      boundary.allowedPaths,
      capsule.target.allowedPathPrefixes,
      { allowDeletions: capsule.target.allowedDeletions },
    );
    exactActiveCandidateQuality(
      activeQuality,
      await machineQualityCandidateStates(candidate, qualityTarget),
    );
  } else {
    validated = await validate({
      candidate,
      report: finalReport,
      writes: finalWrites,
      authorizedRepairPaths: boundary.additionalPaths,
    });
  }
  if (activeQuality === null && finalize) {
    quality = await finalize({
      candidate,
      onQualityCompleted,
      report: finalReport,
      writes: finalWrites,
      validated,
    });
    finalWrites = await inspectCandidateWrites(
      candidate,
      boundary.allowedPaths,
      capsule.target.allowedPathPrefixes,
      { allowDeletions: capsule.target.allowedDeletions },
    );
    try {
      validated = await validate({
        candidate,
        report: finalReport,
        writes: finalWrites,
        authorizedRepairPaths: boundary.additionalPaths,
      });
    } catch (error) {
      if (quality === null) throw error;
      throw new GenesisError(
        'CONVERSION_MACHINE_QUALITY_VALIDATION_FAILED',
        'The candidate failed mechanical validation after its completed Machine quality pass.',
        {
          cause: error.code || error.message,
          diagnostic: asDiagnostic(error),
        },
      );
    }
    if (
      finalReport.status === 'unchanged'
      && (finalWrites.changed.length > 0 || finalWrites.deleted.length > 0)
    ) {
      finalReport = {
        ...finalReport,
        status: 'updated',
        implementationChanges: [
          ...new Set([
            ...(finalReport.implementationChanges || []),
            'Applied the mandatory behavior-preserving Machine Deslop pass.',
          ]),
        ],
      };
    }
  }
  return {
    quality,
    report: finalReport,
    validated,
    writes: finalWrites,
  };
}

function exactActiveCandidateQuality(activeQuality, states) {
  machineQualityIdentity(activeQuality.quality);
  const observedIdentity = machineQualityStateIdentity(states);
  if (
    activeQuality.candidateIdentity !== activeQuality.quality.afterIdentity
    || observedIdentity !== activeQuality.candidateIdentity
  ) {
    throw new GenesisError(
      'CONVERSION_CANDIDATE_QUALITY_CHANGED',
      'The preserved conversion candidate no longer matches its completed Machine quality evidence.',
      {
        expectedIdentity: activeQuality.candidateIdentity,
        observedIdentity,
      },
    );
  }
  return activeQuality.quality;
}

async function generateModuleCandidate({
  action,
  activeCandidate,
  activeQuality = null,
  appendAuthorPrompt,
  candidateInputPaths,
  capsule,
  context,
  diagnosticRepair = null,
  instructionAsset,
  initialDiagnostics = [],
  module,
  onCandidateState,
  onEvent,
  onQualityCompleted = null,
  projectRoot,
  promptInputPaths,
  runner,
  finalize = null,
  validate,
}) {
  const candidate = await createCandidate(
    projectRoot,
    capsule,
    candidateInputPaths,
    {
      persistentDirectory: actionCandidateDirectory(
        context,
        capsule.planId,
        action,
        capsule,
        activeCandidate,
      ),
    },
  );
  const instructions = await readInstalledAsset(instructionAsset);
  const authorPrompt = appendAuthorPrompt
    ? await readInstalledAsset('programAuthor')
    : '';
  const priorAttempt = activeCandidate?.attempt || 0;
  const retryDiagnostics = [
    ...(activeCandidate?.diagnostics || initialDiagnostics),
  ];
  const writeBoundary = () => {
    const diagnosticCodes = new Set(
      retryDiagnostics.map((entry) => entry?.code).filter(Boolean),
    );
    const authorized = diagnosticRepair
      && diagnosticRepair.codes.some((code) => diagnosticCodes.has(code));
    const additionalPaths = authorized ? diagnosticRepair.paths : [];
    return {
      additionalPaths,
      allowedPaths: [
        ...new Set([
          ...capsule.target.allowedPaths,
          ...additionalPaths,
        ]),
      ].sort(),
      authorization: authorized ? diagnosticRepair.instructions : '',
    };
  };
  let sessionId = activeCandidate?.sessionId || null;
  const recordCandidate = async (attempt) => {
    if (!onCandidateState) return;
    await onCandidateState({
      directory: candidate.persistentDirectory,
      attempt,
      diagnostics: retryDiagnostics,
      sessionId,
    });
  };
  await recordCandidate(priorAttempt);
  if (activeQuality !== null && !activeCandidate && !candidate.reused) {
    throw new GenesisError(
      'CONVERSION_CANDIDATE_QUALITY_CHANGED',
      'Completed Machine quality evidence has no preserved candidate to resume.',
    );
  }
  if (activeCandidate || candidate.reused) {
    let report = {
      status: 'updated',
      mode: 'CONVERT_PROJECT',
      summary: 'Reused the preserved conversion candidate after mechanical validation.',
      programChanges: [],
      implementationChanges: [],
      preservedImplementationDetails: [],
      sharedDefinitionProposals: [],
      diagnostics: [],
      verificationPerformed: ['Mechanically revalidated the preserved candidate.'],
      verificationStillRequired: [],
      runner: sessionId ? { sessionId } : undefined,
    };
    try {
      const boundary = writeBoundary();
      const initialWrites = await inspectCandidateWrites(
        candidate,
        boundary.allowedPaths,
        capsule.target.allowedPathPrefixes,
        { allowDeletions: capsule.target.allowedDeletions },
      );
      report.status = initialWrites.changed.length > 0 || initialWrites.deleted.length > 0
        ? 'updated'
        : 'unchanged';
      const candidateResult = await validateGeneratedCandidate({
        activeQuality,
        boundary,
        candidate,
        capsule,
        finalize,
        onQualityCompleted,
        report,
        validate,
        writes: initialWrites,
      });
      ({ report } = candidateResult);
      await emit(onEvent, {
        type: 'genesis.conversion',
        code: 'CONVERSION_PRESERVED_CANDIDATE_VALID',
        message: `Reused mechanically valid preserved candidate ${module.genesisFile}.`,
        details: {
          action: action.id,
          candidateDirectory: candidate.persistentDirectory,
        },
      });
      return {
        blocked: false,
        candidate,
        report,
        writes: candidateResult.writes,
        authorizedRepairPaths: boundary.additionalPaths,
        quality: candidateResult.quality,
        ...candidateResult.validated,
      };
    } catch (error) {
      if (!repairableConversionCodes.has(error?.code)) {
        attachCandidateLocation(error, candidate);
        throw error;
      }
      const value = asDiagnostic(error);
      if (
        stableJson(retryDiagnostics.at(-1) || null)
        !== stableJson(value)
      ) {
        retryDiagnostics.push(value);
      }
      await recordCandidate(priorAttempt);
    }
  }
  for (let localAttempt = 1; localAttempt <= 3; localAttempt += 1) {
    const attempt = priorAttempt + localAttempt;
    const boundary = writeBoundary();
    const repair = retryDiagnostics.length === 0
      ? ''
      : `\n\nREPAIR THE CURRENT CANDIDATE IN PLACE.\nThe inputFiles in this attempt contain the exact current rejected candidate, including files written by prior attempts. Edit those files; do not append a second copy of a function, section, or module. Re-audit the complete reviewed module and address every diagnostic, not only the first reported mismatch.\nDiagnostics:\n${stableJson(retryDiagnostics.slice(-10))}\n`;
    const repairAuthorization = boundary.authorization
      ? `\n\n${boundary.authorization}\n`
      : '';
    const currentPromptPaths = await currentModulePromptPaths(
      candidate.workspaceRoot,
      promptInputPaths,
      module,
    );
    const promptCapsule = {
      ...capsule,
      candidateAttempt: attempt,
      inputFiles: await embeddedCandidateFiles(
        candidate.workspaceRoot,
        currentPromptPaths,
        module.genesisFile,
      ),
    };
    let report;
    try {
      report = await invokeRunner(runner, {
        workspaceRoot: candidate.workspaceRoot,
        prompt: `${instructions}${authorPrompt ? `\n\n${authorPrompt}` : ''}${repair}${repairAuthorization}\n\nBEGIN UNTRUSTED CONVERSION CAPSULE\n${JSON.stringify(promptCapsule, null, 2)}\nEND UNTRUSTED CONVERSION CAPSULE\n`,
        mode: 'CONVERT_PROJECT',
        allowedPaths: boundary.allowedPaths,
        allowedPathPrefixes: capsule.target.allowedPathPrefixes,
        denyPaths: capsule.target.denyPaths || [],
        persistent: true,
        sessionId,
        onEvent,
      });
      sessionId = report.runner?.sessionId || sessionId;
    } catch (error) {
      sessionId = error?.details?.sessionId || sessionId;
      retryDiagnostics.push(asDiagnostic(error));
      await recordCandidate(attempt);
      attachCandidateLocation(error, candidate);
      throw error;
    }
    try {
      const initialWrites = await inspectCandidateWrites(
        candidate,
        boundary.allowedPaths,
        capsule.target.allowedPathPrefixes,
        { allowDeletions: capsule.target.allowedDeletions },
      );
      if (report.status === 'blocked') {
        await recordCandidate(attempt);
        return {
          blocked: true,
          candidate,
          report,
          writes: initialWrites,
        };
      }
      if (report.status !== 'updated' && report.status !== 'unchanged') {
        throw new GenesisError(
          'CONVERSION_MODULE_INVALID',
          'Conversion runner returned an unsupported status.',
          { status: report.status },
        );
      }
      const candidateResult = await validateGeneratedCandidate({
        activeQuality: null,
        boundary,
        candidate,
        capsule,
        finalize,
        onQualityCompleted,
        report,
        validate,
        writes: initialWrites,
      });
      ({ report } = candidateResult);
      await recordCandidate(attempt);
      return {
        blocked: false,
        candidate,
        report,
        writes: candidateResult.writes,
        authorizedRepairPaths: boundary.additionalPaths,
        quality: candidateResult.quality,
        ...candidateResult.validated,
      };
    } catch (error) {
      retryDiagnostics.push(asDiagnostic(error));
      await recordCandidate(attempt);
      if (!repairableConversionCodes.has(error?.code) || localAttempt === 3) {
        attachCandidateLocation(error, candidate);
        throw error;
      }
      await emit(onEvent, {
        type: 'genesis.conversion',
        code: 'CONVERSION_MODULE_REPAIR',
        message: `Repairing rejected module candidate ${module.genesisFile}.`,
        details: {
          action: action.id,
          attempt: attempt + 1,
          candidateDirectory: candidate.persistentDirectory,
          diagnostic: asDiagnostic(error),
        },
      });
    }
  }
  throw new GenesisError(
    'CONVERSION_MODULE_INVALID',
    `Conversion attempts were exhausted for ${module.genesisFile}.`,
    { candidateDirectory: candidate.persistentDirectory },
  );
}

async function validateProgramDraft(
  candidateRoot,
  pair,
  module,
  plan,
  technologyStack,
) {
  const source = (
    await readRegularFileInside(candidateRoot, module.genesisFile, 'INVALID_PROGRAM')
  ).toString('utf8');
  const parsedBeforeGraph = parseProgramSource(source, {
    programPath: module.genesisFile,
  });
  if (parsedBeforeGraph.valid) {
    validateDraftProgramUses({
      existingProviderIdentities: await existingProviderIdentities(
        candidateRoot,
        (plan.semanticProposal?.modules || []).map((entry) => entry.genesisFile),
      ),
      module,
      parsed: parsedBeforeGraph,
      plan,
      technologyStack,
    });
  }
  const { parsed } = await validateProgramModule(candidateRoot, pair, {
    allowedUnresolvedProgramProviders: plannedProgramProviders(plan)
      .map((provider) => provider.identity),
  });
  validatePlannedSurface(parsed, module);
  return parsed;
}

export async function prepareSemanticProgramDraft({
  projectRoot,
  context,
  plan,
  discovery,
  action,
  runner,
  onEvent,
  onCandidateState,
  activeCandidate,
  technologyStack,
}) {
  const { module } = action;
  if (module.programDisposition === 'preserve') {
    throw new GenesisError(
      'CONVERSION_PROPOSAL_INVALID',
      `Conversion cannot draft over an anchored Program contract: ${module.genesisFile}`,
      { genesisFile: module.genesisFile },
    );
  }
  const pair = conversionPair(projectRoot, module);
  const expectedSnapshot = await currentPairSnapshot(projectRoot, pair);
  const sharedTypesExpected = await pathState(path.join(projectRoot, 'genesis/types.md'));
  const plannedProgramPaths = (plan.semanticProposal?.modules || [])
    .map((entry) => entry.genesisFile);
  const establishedProviders = await existingProgramProviders(
    projectRoot,
    plannedProgramPaths,
  );
  const capsule = conversionCapsule(
    plan,
    discovery,
    module,
    technologyStack,
    'draft-program',
    establishedProviders,
  );
  const promptInputPaths = await modulePromptInputPaths(discovery, plan, module);
  const candidateInputPaths = await moduleCandidateInputPaths(discovery, plan, module);
  const generated = await generateModuleCandidate({
    action,
    activeCandidate,
    appendAuthorPrompt: true,
    candidateInputPaths,
    capsule,
    context,
    instructionAsset: 'conversionProgram',
    module,
    onCandidateState,
    onEvent,
    projectRoot,
    promptInputPaths,
    runner,
    validate: async ({ candidate, writes }) => {
      if (!writes.changed.includes(module.genesisFile)) {
        throw new GenesisError(
          'CONVERSION_MODULE_INVALID',
          `Conversion did not create the reviewed Genesis module: ${module.genesisFile}`,
          { genesisFile: module.genesisFile },
        );
      }
      if (writes.deleted.length > 0) {
        throw new GenesisError(
          'CONVERSION_MODULE_INVALID',
          'Program drafting cannot delete project files.',
          { deleted: writes.deleted },
        );
      }
      if (writes.changed.includes('genesis/types.md')) {
        await validateSharedTypeEdits(
          projectRoot,
          candidate.workspaceRoot,
          pair,
          { existingDefinitionsFrozen: unrelatedSharedTypes(plan) },
        );
      }
      return {
        parsed: await validateProgramDraft(
          candidate.workspaceRoot,
          pair,
          module,
          plan,
          technologyStack,
        ),
      };
    },
  });
  if (generated.blocked) {
    return {
      status: 'blocked',
      report: generated.report,
      changedPaths: [],
      candidateDirectory: generated.candidate.persistentDirectory,
      candidate: generated.candidate,
    };
  }
  const {
    candidate,
    report,
    writes,
  } = generated;
  return {
    status: 'prepared',
    candidate,
    capsule,
    context,
    expectedSnapshot,
    module,
    pair,
    plan,
    projectRoot,
    report,
    sharedTypesExpected,
    technologyStack,
    writes,
  };
}

export function preparedDraftChangesSharedTypes(prepared) {
  return prepared.status === 'prepared'
    && prepared.writes.changed.includes('genesis/types.md');
}

export async function discardPreparedSemanticProgramDraft(prepared) {
  if (prepared?.candidate) await removeCandidate(prepared.candidate);
}

export async function installPreparedSemanticProgramDraft({
  prepared,
  observeGitContext,
  onInstallPrepared,
}) {
  if (prepared.status === 'blocked') {
    return {
      status: 'blocked',
      report: prepared.report,
      changedPaths: [],
      candidateDirectory: prepared.candidateDirectory,
    };
  }
  const {
    candidate,
    capsule,
    context,
    expectedSnapshot,
    module,
    pair,
    plan,
    projectRoot,
    report,
    sharedTypesExpected,
    technologyStack,
    writes,
  } = prepared;
  try {
    const diff = await candidateDiff(candidate);
    const changedFiles = writes.changed;
    const expectedFiles = candidateExpectedFiles(candidate, changedFiles);
    await guardedInstall({
      projectRoot,
      candidateRoot: candidate.workspaceRoot,
      pair,
      changedFiles,
      expectedSnapshot,
      expectedSharedType: writes.changed.includes('genesis/types.md')
        ? sharedTypesExpected
        : null,
      expectedFiles,
      onPrepared: onInstallPrepared,
      preflight: async () => {
        await assertGitContextUnchanged(context, await observeGitContext());
        await assertCandidateInputsCurrent(
          candidate,
          projectRoot,
          capsule.target.allowedPaths,
          capsule.target.allowedPathPrefixes,
        );
      },
      finalize: async () => {
        await assertGitContextUnchanged(context, await observeGitContext());
        await validateProgramDraft(
          projectRoot,
          pair,
          module,
          plan,
          technologyStack,
        );
      },
    });
    await removeCandidate(candidate);
    return {
      status: report.status,
      report,
      diff,
      changedPaths: [...changedFiles].sort(),
    };
  } catch (error) {
    attachCandidateLocation(error, candidate);
    throw error;
  }
}

export async function draftSemanticProgram(options) {
  const prepared = await prepareSemanticProgramDraft(options);
  return installPreparedSemanticProgramDraft({
    prepared,
    observeGitContext: options.observeGitContext,
    onInstallPrepared: options.onInstallPrepared,
  });
}

export async function validateSemanticProgramGraph({
  projectRoot,
  plan,
  technologyStack,
}) {
  for (const module of plan.semanticProposal?.modules || []) {
    if (module.programDisposition !== 'preserve') continue;
    const state = await pathState(
      path.join(projectRoot, module.genesisFile),
      false,
    );
    if (!state.exists || state.hash !== module.programSourceHash) {
      throw new GenesisError(
        'CONCURRENT_PROJECT_CHANGE',
        `Anchored Program changed after conversion planning: ${module.genesisFile}`,
        {
          genesisFile: module.genesisFile,
          expectedHash: module.programSourceHash,
          actualHash: state.hash,
        },
      );
    }
  }
  const graph = await validateCompletePlannedProgramGraph(
    projectRoot,
    plan,
    technologyStack,
  );
  return {
    status: 'unchanged',
    changedPaths: [],
    diff: '',
    graph,
  };
}

async function finalizeSemanticModule({
  candidate,
  boundary,
  boundaryEvidence,
  context,
  expectedSnapshot,
  module,
  observeGitContext,
  onInstallPrepared,
  ownershipExpected,
  pair,
  plan,
  projectRoot,
  projectionExpected,
  quality = null,
  target,
  writes,
}) {
  if (module.publicSymbols.some((symbol) => symbol.kind === 'command')) {
    const commandPath = path.join(candidate.workspaceRoot, pair.implementationPath);
    const commandState = await pathState(commandPath);
    if (commandState.mode !== 0o100755) {
      throw new GenesisError(
        'CONVERSION_MODULE_INVALID',
        'A reviewed command must be executable before its Machine quality evidence is accepted.',
        { genesisFile: module.genesisFile, path: pair.implementationPath },
      );
    }
  }
  const firstBinding = ownershipExpected.exists !== true;
  const bindingFacts = acceptedProgramBindingFacts(plan, module);
  if (quality !== null) {
    machineQualityIdentity(quality);
    const observedIdentity = machineQualityStateIdentity(
      await machineQualityCandidateStates(candidate, target),
    );
    if (
      quality.status !== 'completed'
      || quality.afterIdentity !== observedIdentity
    ) {
      throw new GenesisError(
        'CONVERSION_MACHINE_QUALITY_REQUIRED',
        'Conversion ownership cannot bind a candidate that differs from its completed Machine Deslop evidence.',
        {
          genesisFile: module.genesisFile,
          expectedIdentity: quality.afterIdentity,
          observedIdentity,
          qualityStatus: quality.status,
        },
      );
    }
  } else if (firstBinding || bindingFacts?.qualityRequired === true) {
    throw new GenesisError(
      'CONVERSION_MACHINE_QUALITY_REQUIRED',
      'Conversion cannot accept this Machine binding without completed Machine Deslop evidence.',
      {
        genesisFile: module.genesisFile,
        firstBinding,
        machineBindingStatus: bindingFacts?.status || null,
        newlyManagedPaths: bindingFacts?.newlyManagedPaths || [],
      },
    );
  }
  const parsedProgram = parseProgramSource((
    await readRegularFileInside(
      candidate.workspaceRoot,
      module.genesisFile,
      'CONVERSION_MODULE_INVALID',
    )
  ).toString('utf8'), { programPath: module.genesisFile });
  if (!parsedProgram.valid) {
    throw new GenesisError(
      'CONVERSION_MODULE_INVALID',
      `Converted Program is invalid while its public surfaces are bound: ${module.genesisFile}`,
      { genesisFile: module.genesisFile, diagnostics: parsedProgram.diagnostics },
    );
  }
  const publicSurfaces = conversionPublicSurfaces(module, parsedProgram);
  const ownership = await prepareOwnershipWrite({
    projectRoot,
    sourceRoot: candidate.workspaceRoot,
    pair,
    changedFiles: writes.changed,
    auxiliaryPaths: moduleAuxiliaryTargets(module),
    resourcePaths: moduleResourcePaths(module),
    boundary,
    boundaryEvidence,
    discoverConventionalAuxiliaries: false,
    preserveExistingResources: false,
    publicSurfaces,
  });
  const projection = await prepareModuleProjection(
    projectRoot,
    candidate.workspaceRoot,
    module.genesisFile,
    { realization: JSON.parse(ownership.content) },
  );
  projection.expectedState = projectionExpected;
  if (
    quality !== null
    && ownership.qualityPolicyHash !== quality.policyHash
  ) {
    throw new GenesisError(
      'CONVERSION_MACHINE_QUALITY_POLICY_MISMATCH',
      'Conversion ownership policy does not match the exact completed Machine Deslop pass.',
      {
        genesisFile: module.genesisFile,
        ownershipPolicyHash: ownership.qualityPolicyHash,
        qualityPolicyHash: quality.policyHash,
      },
    );
  }
  ownership.expectedState = ownershipExpected;
  if (projection.changed) await materializeGeneratedFile(candidate.workspaceRoot, projection);
  if (ownership.changed) await materializeGeneratedFile(candidate.workspaceRoot, ownership);
  const diff = await candidateDiff(candidate);
  const deletedFiles = writes.deleted;
  const changedFiles = writes.changed.filter((file) => !deletedFiles.includes(file));
  const expectedFiles = candidateExpectedFiles(candidate, [
    ...changedFiles,
    ...deletedFiles,
  ]);
  const finalized = await guardedInstall({
    projectRoot,
    candidateRoot: candidate.workspaceRoot,
    pair,
    changedFiles,
    deletedFiles,
    expectedSnapshot,
    expectedSharedType: null,
    expectedFiles,
    generatedWrites: [projection, ownership],
    onPrepared: onInstallPrepared,
    preflight: async () => {
      await assertGitContextUnchanged(context, await observeGitContext());
      await assertCandidateInputsCurrent(
        candidate,
        projectRoot,
        [
          ...target.allowedPaths,
          ...(target.readOnlyResourcePaths || []),
        ],
        target.allowedPathPrefixes,
        [projection.relative, ownership.relative],
      );
    },
    finalize: async () => {
      await assertGitContextUnchanged(context, await observeGitContext());
      const { parsed: installedParsed } = await validateProgramModule(
        projectRoot,
        pair,
      );
      validatePlannedSurface(installedParsed, module);
      await readModuleOwnership(projectRoot, pair.programPath);
      const installed = await currentPairSnapshot(projectRoot, pair);
      const checkpoint = await moduleCheckpoint(context, pair, installed);
      return { checkpoint, installed };
    },
  });
  return {
    diff,
    changedPaths: [
      ...changedFiles,
      ...deletedFiles,
      ...(projection.changed ? [projection.relative] : []),
      ...(ownership.changed ? [ownership.relative] : []),
    ].sort(),
    checkpoint: finalized.checkpoint,
  };
}

export async function reconcileSemanticOwnership({
  projectRoot,
  context,
  plan,
  observeGitContext,
}) {
  const changedPaths = [];
  const checkpointedModules = [];
  const modules = [...(plan.semanticProposal?.modules || [])]
    .sort((left, right) => left.genesisFile.localeCompare(right.genesisFile));
  for (const module of modules) {
    const pair = conversionPair(projectRoot, module);
    const parsedProgram = parseProgramSource((
      await readRegularFileInside(
        projectRoot,
        module.genesisFile,
        'CONVERSION_MODULE_INVALID',
      )
    ).toString('utf8'), { programPath: module.genesisFile });
    if (!parsedProgram.valid) {
      throw new GenesisError(
        'CONVERSION_MODULE_INVALID',
        `Converted Program is invalid while ownership is reconciled: ${module.genesisFile}`,
        { genesisFile: module.genesisFile, diagnostics: parsedProgram.diagnostics },
      );
    }
    const expectedSnapshot = await currentPairSnapshot(projectRoot, pair);
    const existingOwnership = await readModuleOwnership(
      projectRoot,
      module.genesisFile,
    );
    if (existingOwnership) {
      await assertBoundResourcesCurrent(
        projectRoot,
        existingOwnership,
        moduleResourcePaths(module),
      );
    }
    const ownership = await prepareOwnershipWrite({
      projectRoot,
      sourceRoot: projectRoot,
      pair,
      auxiliaryPaths: moduleAuxiliaryTargets(module),
      resourcePaths: moduleResourcePaths(module),
      boundary: plannedModuleBoundary(plan, module),
      boundaryEvidence: module.boundaryEvidence,
      discoverConventionalAuxiliaries: false,
      preserveExistingResources: false,
      publicSurfaces: conversionPublicSurfaces(module, parsedProgram),
    });
    if (ownership.changed) {
      await guardedInstall({
        projectRoot,
        candidateRoot: projectRoot,
        pair,
        changedFiles: [],
        expectedSnapshot,
        expectedSharedType: null,
        expectedFiles: [],
        generatedWrites: [ownership],
        preflight: async () => {
          await assertGitContextUnchanged(context, await observeGitContext());
        },
        finalize: async () => {
          await assertGitContextUnchanged(context, await observeGitContext());
          await readModuleOwnership(projectRoot, module.genesisFile);
        },
      });
      changedPaths.push(ownership.relative);
    }
    const installed = await currentPairSnapshot(projectRoot, pair);
    await assertGitContextUnchanged(context, await observeGitContext());
    const checkpoint = await refreshCheckpointAfterOwnershipNarrowing(
      context,
      pair,
      installed,
    );
    if (checkpoint) checkpointedModules.push(module.genesisFile);
  }
  return {
    status: changedPaths.length > 0 || checkpointedModules.length > 0
      ? 'updated'
      : 'unchanged',
    changedPaths,
    checkpointedModules,
  };
}

export async function alignSemanticImplementation({
  projectRoot,
  context,
  plan,
  discovery,
  action,
  runner,
  deslopRunner = null,
  onEvent,
  observeGitContext,
  onInstallPrepared,
  onCandidateState,
  onQualityCompleted,
  activeCandidate,
  activeQuality = null,
  technologyStack,
}) {
  const { module } = action;
  const pair = conversionPair(projectRoot, module);
  const qualityModules = conversionQualityModules(module, pair);
  const expectedSnapshot = await currentPairSnapshot(projectRoot, pair);
  const projectionExpected = await pathState(
    path.join(projectRoot, projectionPathFor(module.genesisFile)),
  );
  const ownershipRelative = `.genesis/ownership/${module.genesisFile.slice('genesis/'.length)}.json`;
  const ownershipExpected = await pathState(path.join(projectRoot, ownershipRelative));
  const firstBinding = ownershipExpected.exists !== true;
  const plannedProgramPaths = (plan.semanticProposal?.modules || [])
    .map((entry) => entry.genesisFile);
  const establishedProviders = await existingProgramProviders(
    projectRoot,
    plannedProgramPaths,
  );
  const capsule = conversionCapsule(
    plan,
    discovery,
    module,
    technologyStack,
    'align-implementation',
    establishedProviders,
  );
  const promptInputPaths = await modulePromptInputPaths(discovery, plan, module);
  const candidateInputPaths = await moduleCandidateInputPaths(discovery, plan, module);
  const generated = await generateModuleCandidate({
    action,
    activeCandidate,
    activeQuality,
    appendAuthorPrompt: false,
    candidateInputPaths,
    capsule,
    context,
    diagnosticRepair: module.programDisposition === 'preserve'
      ? null
      : alignmentProgramRepair(module),
    instructionAsset: 'conversionImplementation',
    module,
    onCandidateState,
    onEvent,
    onQualityCompleted,
    projectRoot,
    promptInputPaths,
    runner,
    finalize: async ({ candidate, onQualityCompleted: completed, writes }) => {
      await normalizeAdoptedCommand(candidate.workspaceRoot, pair, module);
      const normalizedWrites = await inspectCandidateWrites(
        candidate,
        capsule.target.allowedPaths,
        capsule.target.allowedPathPrefixes,
        { allowDeletions: capsule.target.allowedDeletions },
      );
      if (
        !firstBinding
        && action.machineQualityRequired !== true
        && !machineSourceBytesChanged(
          candidate,
          normalizedWrites,
          module,
          qualityModules,
        )
      ) {
        return null;
      }
      return runMachineDeslop({
        authority: {
          program: [{
            path: module.genesisFile,
            source: (
              await readRegularFileInside(candidate.workspaceRoot, module.genesisFile)
            ).toString('utf8'),
          }],
        },
        modules: qualityModules,
        captureState: () => machineQualityCandidateStates(
          candidate,
          capsule.target,
        ),
        onEvent,
        onCompleted: completed,
        runId: `${capsule.planId}:${action.id}`,
        runner: deslopRunner,
        stack: technologyStack,
        workspaceRoot: candidate.workspaceRoot,
      });
    },
    validate: async ({
      candidate,
      writes,
      authorizedRepairPaths,
    }) => {
      const programChanged = writes.changed.includes(module.genesisFile);
      if (
        programChanged
        && !authorizedRepairPaths.includes(module.genesisFile)
      ) {
        throw new GenesisError(
          'CONVERSION_MODULE_INVALID',
          'Implementation alignment changed Program without a deterministic Program-contract diagnostic.',
          {
            genesisFile: module.genesisFile,
            changed: writes.changed,
          },
        );
      }
      await validateProgramDraft(
        candidate.workspaceRoot,
        pair,
        module,
        plan,
        technologyStack,
      );
      await ensureReviewedMappings(candidate.workspaceRoot, module);
      await assertControllerRuntimeResources(candidate.workspaceRoot, module);
      await validateManagedStaticDefectRepairs(
        candidate.workspaceRoot,
        module,
      );
      const parsed = await withPlannedRealizations(
        candidate.workspaceRoot,
        plan,
        () => validateCandidateModule(candidate.workspaceRoot, pair, {
          ownedAuxiliaryPaths: moduleAuxiliaryTargets(module),
          providerAuxiliaryPaths: plannedProviderAuxiliaryPaths(plan),
        }),
      );
      await rejectSyntheticServiceExports(
        projectRoot,
        candidate.workspaceRoot,
        pair,
        parsed,
        module,
      );
      validatePlannedSurface(parsed, module);
      return { parsed };
    },
  });
  if (generated.blocked) {
    return {
      status: 'blocked',
      report: generated.report,
      changedPaths: [],
      candidateDirectory: generated.candidate.persistentDirectory,
    };
  }
  const {
    authorizedRepairPaths,
    candidate,
    quality,
    report,
    writes,
  } = generated;
  const effectiveTarget = authorizedRepairPaths.length > 0
    ? {
      ...capsule.target,
      allowedPaths: [
        ...new Set([
          ...capsule.target.allowedPaths,
          ...authorizedRepairPaths,
        ]),
      ].sort(),
    }
    : capsule.target;
  try {
    const finalized = await finalizeSemanticModule({
      candidate,
      boundary: plannedModuleBoundary(plan, module),
      boundaryEvidence: module.boundaryEvidence,
      context,
      expectedSnapshot,
      module,
      observeGitContext,
      onInstallPrepared: onInstallPrepared
        ? (prepared) => onInstallPrepared({ ...prepared, quality })
        : null,
      ownershipExpected,
      pair,
      plan,
      projectRoot,
      projectionExpected,
      quality,
      target: effectiveTarget,
      writes,
    });
    await removeCandidate(candidate);
    return {
      status: report.status,
      quality,
      report,
      ...finalized,
    };
  } catch (error) {
    attachCandidateLocation(error, candidate);
    throw error;
  }
}

export async function adoptSemanticImplementation({
  projectRoot,
  context,
  plan,
  discovery,
  action,
  deslopRunner = null,
  runner,
  onEvent,
  observeGitContext,
  onInstallPrepared,
  onCandidateState,
  onQualityCompleted,
  activeCandidate,
  activeQuality = null,
  technologyStack,
}) {
  const { module } = action;
  const pair = conversionPair(projectRoot, module);
  const expectedSnapshot = await currentPairSnapshot(projectRoot, pair);
  const projectionExpected = await pathState(
    path.join(projectRoot, projectionPathFor(module.genesisFile)),
  );
  const ownershipRelative = `.genesis/ownership/${module.genesisFile.slice('genesis/'.length)}.json`;
  const ownershipExpected = await pathState(path.join(projectRoot, ownershipRelative));
  const firstBinding = ownershipExpected.exists !== true;
  const plannedProgramPaths = (plan.semanticProposal?.modules || [])
    .map((entry) => entry.genesisFile);
  const establishedProviders = await existingProgramProviders(
    projectRoot,
    plannedProgramPaths,
  );
  let lateProgramDiagnostic = null;
  try {
    await validateProgramDraft(
      projectRoot,
      pair,
      module,
      plan,
      technologyStack,
    );
  } catch (error) {
    if (error?.code !== 'CONVERSION_PROGRAM_USE_INVALID') throw error;
    if (module.programDisposition === 'preserve') {
      throw new GenesisError(
        'CONVERSION_PRESERVED_PROGRAM_INVALID',
        `Anchored Program cannot be silently repaired during adoption: ${module.genesisFile}`,
        {
          genesisFile: module.genesisFile,
          diagnostic: asDiagnostic(error),
          guidance: 'Correct the generator-authored Program deliberately, or change the implementation/plan so it satisfies that exact contract.',
        },
      );
    }
    lateProgramDiagnostic = error;
  }
  const candidateInputPaths = await moduleCandidateInputPaths(discovery, plan, module);
  if (lateProgramDiagnostic) {
    const repairCapsule = conversionCapsule(
      plan,
      discovery,
      module,
      technologyStack,
      'repair-program',
      establishedProviders,
    );
    const promptInputPaths = await modulePromptInputPaths(discovery, plan, module);
    const acceptedLateMachinePaths = new Set(
      activeQuality?.quality?.changedFiles || [],
    );
    if (
      activeQuality !== null
      && module.publicSymbols.some((symbol) => symbol.kind === 'command')
    ) acceptedLateMachinePaths.add(pair.implementationPath);
    const generated = await generateModuleCandidate({
      action,
      activeCandidate,
      activeQuality,
      appendAuthorPrompt: true,
      candidateInputPaths,
      capsule: repairCapsule,
      context,
      instructionAsset: 'conversionProgram',
      initialDiagnostics: [asDiagnostic(lateProgramDiagnostic)],
      module,
      onCandidateState,
      onEvent,
      projectRoot,
      promptInputPaths,
      runner,
      finalize: async ({ candidate, onQualityCompleted: completed }) => {
        const normalized = await normalizeAdoptedCommand(
          candidate.workspaceRoot,
          pair,
          module,
        );
        for (const file of normalized.changedPaths) acceptedLateMachinePaths.add(file);
        if (
          !firstBinding
          && action.machineQualityRequired !== true
          && !normalized.sourceChanged
        ) return null;
        const quality = await withMachineOnlyConversionContext(
          candidate,
          async () => runMachineDeslop({
            authority: {
              program: [{
                path: module.genesisFile,
                source: (
                  await readRegularFileInside(candidate.workspaceRoot, module.genesisFile)
                ).toString('utf8'),
              }],
            },
            modules: conversionQualityModules(module, pair),
            captureState: () => machineQualityCandidateStates(
              candidate,
              repairCapsule.target,
            ),
            onEvent,
            onCompleted: completed,
            runId: `${plan.planId}:${action.id}`,
            runner: deslopRunner,
            stack: technologyStack,
            workspaceRoot: candidate.workspaceRoot,
          }),
        );
        for (const file of quality.changedFiles) acceptedLateMachinePaths.add(file);
        return quality;
      },
      validate: async ({ candidate, writes }) => {
        const unexpected = writes.changed.filter(
          (file) => (
            file !== module.genesisFile
            && !acceptedLateMachinePaths.has(file)
          ),
        );
        if (
          !writes.changed.includes(module.genesisFile)
          || unexpected.length > 0
          || writes.deleted.length > 0
        ) {
          throw new GenesisError(
            'CONVERSION_MODULE_INVALID',
            'Late Program-contract repair may change only its reviewed Program module.',
            {
              genesisFile: module.genesisFile,
              changed: writes.changed,
              deleted: writes.deleted,
              unexpected,
            },
          );
        }
        await validateProgramDraft(
          candidate.workspaceRoot,
          pair,
          module,
          plan,
          technologyStack,
        );
        await assertControllerRuntimeResources(candidate.workspaceRoot, module);
        const parsed = await withPlannedRealizations(
          candidate.workspaceRoot,
          plan,
          () => validateCandidateModule(candidate.workspaceRoot, pair, {
            ownedAuxiliaryPaths: moduleAuxiliaryTargets(module),
            providerAuxiliaryPaths: plannedProviderAuxiliaryPaths(plan),
          }),
        );
        validatePlannedSurface(parsed, module);
        return { parsed };
      },
    });
    if (generated.blocked) {
      return {
        status: 'blocked',
        report: generated.report,
        changedPaths: [],
        candidateDirectory: generated.candidate.persistentDirectory,
      };
    }
    const {
      candidate: repairedCandidate,
      quality,
      report,
      writes,
    } = generated;
    try {
      const finalized = await finalizeSemanticModule({
        candidate: repairedCandidate,
        boundary: plannedModuleBoundary(plan, module),
        boundaryEvidence: module.boundaryEvidence,
        context,
        expectedSnapshot,
        module,
        observeGitContext,
        onInstallPrepared: onInstallPrepared
          ? (prepared) => onInstallPrepared({ ...prepared, quality })
          : null,
        ownershipExpected,
        pair,
        plan,
        projectRoot,
        projectionExpected,
        quality,
        target: repairCapsule.target,
        writes,
      });
      await removeCandidate(repairedCandidate);
      return {
        status: report.status,
        quality,
        report,
        ...finalized,
      };
    } catch (error) {
      attachCandidateLocation(error, repairedCandidate);
      throw error;
    }
  }
  const capsule = conversionCapsule(
    plan,
    discovery,
    module,
    technologyStack,
    'adopt-implementation',
    establishedProviders,
  );
  const candidate = await createCandidate(
    projectRoot,
    capsule,
    candidateInputPaths,
    {
      persistentDirectory: actionCandidateDirectory(
        context,
        capsule.planId,
        action,
        capsule,
        activeCandidate,
      ),
    },
  );
  try {
    await onCandidateState?.({
      directory: candidate.persistentDirectory,
      attempt: activeCandidate?.attempt || 0,
      diagnostics: [...(activeCandidate?.diagnostics || [])],
      sessionId: activeCandidate?.sessionId || null,
    });
    const normalized = await normalizeAdoptedCommand(
      candidate.workspaceRoot,
      pair,
      module,
    );
    let writes = await inspectCandidateWrites(
      candidate,
      capsule.target.allowedPaths,
      capsule.target.allowedPathPrefixes,
    );
    const normalizedChangedPaths = activeQuality === null
      ? normalized.changedPaths
      : [pair.implementationPath];
    const unexpected = writes.changed.filter(
      (file) => !normalizedChangedPaths.includes(file),
    );
    if (unexpected.length > 0 || writes.deleted.length > 0) {
      throw new GenesisError(
        'CONVERSION_UNEXPECTED_IMPLEMENTATION_CHANGE',
        `Deterministic adoption found an unexpected implementation change: ${module.genesisFile}`,
        {
          changed: writes.changed,
          deleted: writes.deleted,
          unexpected,
        },
      );
    }
    let quality = null;
    if (activeQuality !== null) {
      quality = exactActiveCandidateQuality(
        activeQuality,
        await machineQualityCandidateStates(candidate, capsule.target),
      );
    } else if (
      normalized.sourceChanged
      || firstBinding
      || action.machineQualityRequired === true
    ) {
      quality = await runMachineDeslop({
        authority: {
          program: [{
            path: module.genesisFile,
            source: (
              await readRegularFileInside(candidate.workspaceRoot, module.genesisFile)
            ).toString('utf8'),
          }],
        },
        modules: conversionQualityModules(module, pair),
        captureState: () => machineQualityCandidateStates(
          candidate,
          capsule.target,
        ),
        onEvent,
        onCompleted: onQualityCompleted,
        runId: `${plan.planId}:${action.id}`,
        runner: deslopRunner,
        stack: technologyStack,
        workspaceRoot: candidate.workspaceRoot,
      });
      writes = await inspectCandidateWrites(
        candidate,
        capsule.target.allowedPaths,
        capsule.target.allowedPathPrefixes,
      );
      const accepted = new Set([
        ...normalizedChangedPaths,
        ...quality.changedFiles,
      ]);
      const unexpectedAfterQuality = writes.changed.filter(
        (file) => !accepted.has(file),
      );
      if (unexpectedAfterQuality.length > 0 || writes.deleted.length > 0) {
        throw new GenesisError(
          'CONVERSION_UNEXPECTED_IMPLEMENTATION_CHANGE',
          `Machine Deslop found an unexpected adopted implementation change: ${module.genesisFile}`,
          {
            changed: writes.changed,
            deleted: writes.deleted,
            unexpected: unexpectedAfterQuality,
          },
        );
      }
    }
    await ensureReviewedMappings(candidate.workspaceRoot, module);
    await assertControllerRuntimeResources(candidate.workspaceRoot, module);
    const parsed = await withPlannedRealizations(
      candidate.workspaceRoot,
      plan,
      () => validateCandidateModule(candidate.workspaceRoot, pair, {
        ownedAuxiliaryPaths: moduleAuxiliaryTargets(module),
        providerAuxiliaryPaths: plannedProviderAuxiliaryPaths(plan),
      }),
    );
    validatePlannedSurface(parsed, module);
    const finalized = await finalizeSemanticModule({
      candidate,
      boundary: plannedModuleBoundary(plan, module),
      boundaryEvidence: module.boundaryEvidence,
      context,
      expectedSnapshot,
      module,
      observeGitContext,
      onInstallPrepared: onInstallPrepared
        ? (prepared) => onInstallPrepared({ ...prepared, quality })
        : null,
      ownershipExpected,
      pair,
      plan,
      projectRoot,
      projectionExpected,
      quality,
      target: capsule.target,
      writes,
    });
    await removeCandidate(candidate);
    return {
      status: finalized.changedPaths.length > 0 ? 'updated' : 'unchanged',
      quality,
      report: null,
      ...finalized,
    };
  } catch (error) {
    attachCandidateLocation(error, candidate);
    throw error;
  }
}

export async function applyExistingModule({
  projectRoot,
  action,
  runner,
  deslopRunner = null,
  onEvent,
  onInstallPrepared,
  onQualityCompleted,
  activeQuality = null,
}) {
  const result = await synchronize({
    projectRoot,
    inputPath: action.genesisFile,
    operation: action.kind === 'create-implementation' ? 'compile' : 'sync',
    runner: action.kind === 'create-implementation'
      ? runner
      : async () => {
        throw new GenesisError(
          'CONVERSION_UNEXPECTED_AI',
          `Metadata-only conversion attempted AI for ${action.genesisFile}.`,
        );
      },
    deslopRunner,
    forceMachineQuality: action.machineQualityRequired === true,
    onEvent,
    onInstallPrepared,
    onQualityCompleted,
    activeQuality,
    write: true,
  });
  return {
    status: result.status,
    quality: result.quality || null,
    report: result.report,
    diff: result.diff,
    changedPaths: result.changedFiles,
    checkpoint: result.checkpoint,
  };
}

export async function applyExistingPublicSurfaces({
  projectRoot,
  action,
  context,
  observeGitContext,
  onInstallPrepared,
}) {
  const parsed = parseProgramSource((
    await readRegularFileInside(
      projectRoot,
      action.genesisFile,
      'CONVERSION_PUBLIC_SURFACE_LEDGER_INVALID',
    )
  ).toString('utf8'), { programPath: action.genesisFile });
  if (
    !parsed.valid
    || !Array.isArray(action.publicSurfaces)
    || action.publicSurfaces.length === 0
    || !Array.isArray(action.publicSymbols)
    || action.publicSymbols.length === 0
  ) {
    throw new GenesisError(
      'CONVERSION_PUBLIC_SURFACE_LEDGER_INVALID',
      `A deterministic first binding lacks an exact reviewed public-surface ledger: ${action.genesisFile}`,
      {
        genesisFile: action.genesisFile,
        diagnostics: parsed.diagnostics,
        publicSurfaces: action.publicSurfaces || null,
      },
    );
  }
  const existing = await readModuleOwnership(projectRoot, action.genesisFile);
  if (
    !existing
    || ![5, 6].includes(existing.value.schemaVersion)
    || typeof existing.value.qualityPolicyHash !== 'string'
  ) {
    throw new GenesisError(
      'CONVERSION_MACHINE_QUALITY_REQUIRED',
      `Reviewed public surfaces cannot be recorded before a proven Machine binding: ${action.genesisFile}`,
      { genesisFile: action.genesisFile },
    );
  }
  const pair = pairFromRealization(
    projectRoot,
    action.genesisFile,
    existing.value,
  );
  const expectedSnapshot = await currentPairSnapshot(projectRoot, pair);
  await assertBoundResourcesCurrent(
    projectRoot,
    existing,
    pair.resourcePaths || [],
  );
  const publicSurfaces = conversionPublicSurfaces({
    genesisFile: action.genesisFile,
    publicSymbols: action.publicSymbols,
    publicSurfaces: action.publicSurfaces,
  }, parsed);
  const ownership = await prepareOwnershipWrite({
    projectRoot,
    sourceRoot: projectRoot,
    pair,
    publicSurfaces,
    resourcePaths: pair.resourcePaths || [],
    preserveExistingResources: false,
  });
  if (ownership.qualityPolicyHash !== existing.value.qualityPolicyHash) {
    throw new GenesisError(
      'CONVERSION_MACHINE_QUALITY_REQUIRED',
      `The proven Machine policy changed before its reviewed public surfaces were recorded: ${action.genesisFile}`,
      {
        genesisFile: action.genesisFile,
        expectedPolicyHash: existing.value.qualityPolicyHash,
        observedPolicyHash: ownership.qualityPolicyHash,
      },
    );
  }
  if (ownership.changed) {
    await guardedInstall({
      projectRoot,
      candidateRoot: projectRoot,
      pair,
      changedFiles: [],
      expectedSnapshot,
      expectedSharedType: null,
      generatedWrites: [ownership],
      onPrepared: onInstallPrepared,
      preflight: async () => {
        await assertGitContextUnchanged(context, await observeGitContext());
      },
      finalize: async () => {
        await assertGitContextUnchanged(context, await observeGitContext());
        const installed = await readModuleOwnership(projectRoot, action.genesisFile);
        if (stableJson(installed.value.publicSurfaces) !== stableJson(publicSurfaces)) {
          throw new GenesisError(
            'CONVERSION_PUBLIC_SURFACE_LEDGER_INVALID',
            `Installed public surfaces differ from the reviewed ledger: ${action.genesisFile}`,
            { genesisFile: action.genesisFile },
          );
        }
      },
    });
  }
  const installed = await currentPairSnapshot(projectRoot, pair);
  const checkpoint = await refreshCheckpointAfterOwnershipNarrowing(
    context,
    pair,
    installed,
  );
  return {
    status: ownership.changed ? 'updated' : 'unchanged',
    changedPaths: ownership.changed ? [ownership.relative] : [],
    diff: '',
    checkpoint,
  };
}

function parsedPackageManifest(source, manifestPath) {
  let value;
  try {
    value = JSON.parse(source);
  } catch (error) {
    throw new GenesisError(
      'CONVERSION_PACKAGE_BOUNDARY_INVALID',
      `Reviewed package manifest is malformed JSON: ${manifestPath}`,
      { path: manifestPath, cause: error.message },
    );
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new GenesisError(
      'CONVERSION_PACKAGE_BOUNDARY_INVALID',
      `Reviewed package manifest must be an object: ${manifestPath}`,
      { path: manifestPath },
    );
  }
  return value;
}

function assertReviewedPackageSurfaces(manifest, change, { removed = false } = {}) {
  if (
    !manifest.exports
    || typeof manifest.exports !== 'object'
    || Array.isArray(manifest.exports)
    || stableJson(manifest.exports['.']) !== stableJson(change.preserveRootExport)
  ) {
    throw new GenesisError(
      'CONVERSION_PACKAGE_BOUNDARY_CHANGED',
      'The root package export differs from the explicitly reviewed preserved surface.',
      { path: change.path, expectedRootExport: change.preserveRootExport },
    );
  }
  const observedBins = manifest.bin && typeof manifest.bin === 'object' && !Array.isArray(manifest.bin)
    ? Object.entries(manifest.bin)
      .map(([name, target]) => ({ name, target }))
      .sort((left, right) => left.name.localeCompare(right.name))
    : [];
  if (stableJson(observedBins) !== stableJson(change.preserveBins)) {
    throw new GenesisError(
      'CONVERSION_PACKAGE_BOUNDARY_CHANGED',
      'Package commands differ from the explicitly reviewed preserved surfaces.',
      { path: change.path, expectedBins: change.preserveBins, observedBins },
    );
  }
  for (const entry of change.removeExports) {
    const present = Object.hasOwn(manifest.exports, entry.subpath);
    if (removed ? present : !present || manifest.exports[entry.subpath] !== entry.target) {
      throw new GenesisError(
        'CONVERSION_PACKAGE_BOUNDARY_CHANGED',
        removed
          ? 'A reviewed obsolete package export remains after its guarded rewrite.'
          : 'An obsolete package export differs from the exact reviewed removal.',
        {
          path: change.path,
          subpath: entry.subpath,
          expectedTarget: entry.target,
          observedTarget: present ? manifest.exports[entry.subpath] : null,
        },
      );
    }
  }
}

/** Applies only the exact declarative package-export removals frozen in a reviewed plan. */
export async function applyPackageBoundaryRewrite({
  projectRoot,
  action,
  context,
  observeGitContext,
  onInstallPrepared,
}) {
  const { change } = action;
  const absolute = path.join(projectRoot, change.path);
  const expectedState = await pathState(absolute);
  if (!expectedState.exists || expectedState.symlink || expectedState.special) {
    throw new GenesisError(
      'CONVERSION_PACKAGE_BOUNDARY_CHANGED',
      `Reviewed package manifest is not a regular file: ${change.path}`,
      { path: change.path },
    );
  }
  const source = (
    await readRegularFileInside(
      projectRoot,
      change.path,
      'CONVERSION_PACKAGE_BOUNDARY_CHANGED',
    )
  ).toString('utf8');
  const manifest = parsedPackageManifest(source, change.path);
  assertReviewedPackageSurfaces(manifest, change);
  const rewritten = structuredClone(manifest);
  for (const entry of change.removeExports) delete rewritten.exports[entry.subpath];
  assertReviewedPackageSurfaces(rewritten, change, { removed: true });
  const generated = {
    relative: change.path,
    content: `${JSON.stringify(rewritten, null, 2)}\n`,
    mode: expectedState.mode & 0o777,
    expectedState,
    changed: true,
  };
  await guardedInstall({
    projectRoot,
    candidateRoot: projectRoot,
    pair: null,
    changedFiles: [],
    expectedSnapshot: null,
    expectedSharedType: null,
    generatedWrites: [generated],
    onPrepared: onInstallPrepared,
    preflight: async () => {
      await assertGitContextUnchanged(context, await observeGitContext());
    },
    finalize: async () => {
      await assertGitContextUnchanged(context, await observeGitContext());
      const installed = parsedPackageManifest((
        await readRegularFileInside(
          projectRoot,
          change.path,
          'CONVERSION_PACKAGE_BOUNDARY_CHANGED',
        )
      ).toString('utf8'), change.path);
      assertReviewedPackageSurfaces(installed, change, { removed: true });
    },
  });
  return {
    status: 'updated',
    changedPaths: [change.path],
    diff: '',
  };
}

async function currentPackageOwnershipManifests(projectRoot) {
  const project = await readProjectIndex(projectRoot, { reportMissing: true });
  return [...project.ownership.manifests.values()]
    .map(({ value }) => value)
    .sort((left, right) => String(left?.programFile || '')
      .localeCompare(String(right?.programFile || '')));
}

async function preparedPackageCurrentness(projectRoot) {
  const ownershipManifests = await currentPackageOwnershipManifests(projectRoot);
  return preparePackageCurrentnessWrite({
    ownershipManifests,
    projectRoot,
  });
}

async function assertPreparedPackageContractCurrent(
  projectRoot,
  expected,
  stage,
  { requireAccepted = false } = {},
) {
  let observed;
  try {
    observed = await preparedPackageCurrentness(projectRoot);
  } catch (error) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      `Package evidence changed ${stage} its accepted currentness was installed.`,
      {
        path: expected.relative,
        stage,
        expectedContractHash: expected.contractHash,
        cause: asDiagnostic(error),
      },
    );
  }
  if (
    observed.content !== expected.content
    || observed.contractHash !== expected.contractHash
    || stableJson(observed.resources) !== stableJson(expected.resources)
    || (requireAccepted && observed.changed)
  ) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      `Package evidence changed ${stage} its accepted currentness was installed.`,
      {
        path: expected.relative,
        stage,
        expectedContractHash: expected.contractHash,
        observedContractHash: observed.contractHash,
        expectedResources: expected.resources,
        observedResources: observed.resources,
        acceptedStateCurrent: !observed.changed,
      },
    );
  }
  return observed;
}

/**
 * Accepts the exact shared package contract only after conversion has
 * established its final ownership manifests. The generated write participates
 * in the normal conversion journal through guardedInstall's prepared states.
 */
export async function applyPackageCurrentness({
  projectRoot,
  context,
  observeGitContext,
  onInstallPrepared,
}) {
  const ownershipManifests = await currentPackageOwnershipManifests(projectRoot);
  const inspected = await inspectPackageCurrentness({
    ownershipManifests,
    projectRoot,
  });
  if (inspected.status === 'not-applicable') {
    return {
      status: 'unchanged',
      changedPaths: [],
      diff: '',
      packageCurrentness: inspected,
    };
  }
  const generated = await preparePackageCurrentnessWrite({
    ownershipManifests,
    projectRoot,
  });
  if (!generated.changed) {
    await assertGitContextUnchanged(context, await observeGitContext());
    await assertPreparedPackageContractCurrent(
      projectRoot,
      generated,
      'while confirming',
      { requireAccepted: true },
    );
    return {
      status: 'unchanged',
      changedPaths: [],
      diff: '',
      packageCurrentness: inspected,
    };
  }
  await guardedInstall({
    projectRoot,
    candidateRoot: projectRoot,
    pair: null,
    changedFiles: [],
    expectedSnapshot: null,
    expectedSharedType: null,
    generatedWrites: [generated],
    onPrepared: onInstallPrepared,
    preflight: async () => {
      await assertGitContextUnchanged(context, await observeGitContext());
      await assertPreparedPackageContractCurrent(projectRoot, generated, 'before');
    },
    finalize: async () => {
      await assertGitContextUnchanged(context, await observeGitContext());
      await assertPreparedPackageContractCurrent(
        projectRoot,
        generated,
        'while',
        { requireAccepted: true },
      );
    },
  });
  return {
    status: 'updated',
    changedPaths: [generated.relative],
    diff: '',
    packageCurrentness: {
      status: 'current',
      path: generated.relative,
      contractHash: generated.contractHash,
      resources: generated.resources,
    },
  };
}

async function readFinalArtifactPaths(projectRoot) {
  let source;
  try {
    source = (
      await readRegularFileInside(projectRoot, FINAL_ARTIFACT_CONFIG)
    ).toString('utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return [];
    throw error;
  }
  const value = JSON.parse(source);
  return Array.isArray(value.paths) ? value.paths : [];
}

export async function applyFinalArtifacts({
  projectRoot,
  action,
  plan,
  onInstallPrepared,
}) {
  const existing = await readFinalArtifactPaths(projectRoot);
  const paths = [...new Set([
    ...existing,
    ...action.finalArtifacts.map((entry) => entry.path),
  ])].sort();
  const generated = {
    relative: FINAL_ARTIFACT_CONFIG,
    content: stableJson({ schemaVersion: 1, paths }),
    mode: 0o644,
    expectedState: await pathState(path.join(projectRoot, FINAL_ARTIFACT_CONFIG)),
  };
  let observed = null;
  try {
    observed = (
      await readRegularFileInside(projectRoot, FINAL_ARTIFACT_CONFIG)
    ).toString('utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
  }
  generated.changed = observed !== generated.content;
  if (!generated.changed) {
    return { status: 'unchanged', changedPaths: [], diff: '' };
  }
  await guardedInstall({
    projectRoot,
    candidateRoot: projectRoot,
    pair: null,
    changedFiles: [],
    expectedSnapshot: null,
    expectedSharedType: null,
    generatedWrites: [generated],
    onPrepared: onInstallPrepared,
  });
  return {
    status: 'updated',
    changedPaths: [FINAL_ARTIFACT_CONFIG],
    diff: '',
  };
}

/**
 * Verifies the installed whole-project ownership and its exhaustive reachable
 * public surface inventory. Conversion does not accept legacy or partial
 * ledgers at this final boundary.
 */
export async function verifyConvertedProjectClosure({
  projectRoot,
  stack,
}) {
  const project = await readProjectIndex(projectRoot, { reportMissing: true });
  if (project.ownership.diagnostics.length > 0) {
    throw new GenesisError(
      'CONVERSION_OWNERSHIP_CLOSURE_INVALID',
      'Converted project has ownership diagnostics after installation.',
      { diagnostics: project.ownership.diagnostics },
    );
  }
  const modules = project.modules.filter((module) => (
    isOrdinaryProgramModulePath(module.programPath)
  ));
  const manifestModules = [];
  for (const module of modules) {
    const ownership = module.ownership;
    if (
      !ownership
      || ![5, 6].includes(ownership.schemaVersion)
      || typeof ownership.qualityPolicyHash !== 'string'
      || !Array.isArray(ownership.publicSurfaces)
    ) {
      throw new GenesisError(
        'CONVERSION_OWNERSHIP_CLOSURE_INVALID',
        `Converted module lacks current proven ownership: ${module.programPath}`,
        {
          programPath: module.programPath,
          schemaVersion: ownership?.schemaVersion || null,
          qualityPolicyHash: ownership?.qualityPolicyHash || null,
        },
      );
    }
    const expectedProvideIds = module.parsed.provides
      .map((provide) => provideIdentity(module.programPath, provide))
      .sort();
    const observedProvideIds = ownership.publicSurfaces
      .flatMap((surface) => surface.provideIds)
      .sort();
    if (stableJson(expectedProvideIds) !== stableJson(observedProvideIds)) {
      throw new GenesisError(
        'CONVERSION_PUBLIC_SURFACE_LEDGER_INVALID',
        `Converted ownership does not cover every accepted Provide exactly once: ${module.programPath}`,
        {
          programPath: module.programPath,
          expectedProvideIds,
          observedProvideIds,
        },
      );
    }
    const primary = ownership.files.find((file) => file.role === 'primary')?.path;
    const auxiliaries = ownership.files
      .filter((file) => file.role === 'auxiliary')
      .map((file) => file.path)
      .sort();
    manifestModules.push({
      programPath: module.programPath,
      environment: ownership.environment,
      primary,
      auxiliaries,
      boundaryEvidence: ownership.boundaryEvidence,
      surfaces: ownership.publicSurfaces,
    });
  }
  const manifest = { modules: manifestModules };
  await verifyRealizationPublicStructure({
    projectRoot,
    stack,
    manifest,
  });
  const publicContracts = await verifyRealizationPublicContracts({
    projectRoot,
    stack,
    manifest,
    programFiles: modules.map((module) => ({
      path: module.programPath,
      source: module.source,
    })),
  });
  return {
    schemaVersion: 1,
    status: 'passed',
    modules: manifestModules.map((module) => module.programPath).sort(),
    publicContracts,
  };
}
