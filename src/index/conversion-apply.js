import {
  chmod,
  mkdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import { installedAssetPath, readInstalledAsset } from './assets.js';
import { parseBlueprintSource } from './blueprint.js';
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
import { privateConversionDirectory } from './conversion-plan.js';
import { GenesisError, asDiagnostic } from './errors.js';
import {
  applicableCheckpoint,
  gitContextsEqual,
  writeCheckpoint,
} from './git.js';
import { guardedInstall } from './install.js';
import { readProgramGraph } from './graph.js';
import {
  buildOwnershipManifest,
  ownershipPathFor,
  prepareOwnershipWrite,
  readModuleOwnership,
} from './ownership.js';
import { invokeRunner } from './runner.js';
import { parseProgramSource } from './parser.js';
import { BLUEPRINT_PATH, isDiscoverableProgramPath } from './program-paths.js';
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
import { pairFromRealization } from './realization.js';
import {
  conventionalAuxiliaryRoot,
  targetAdapterCommandEntrypoint,
} from './target-adapters.js';
import {
  listRegularFiles,
  pathState,
  readRegularFileInside,
  sha256,
  stableJson,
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

function conversionRealization(module) {
  return buildOwnershipManifest(
    module.genesisFile,
    moduleAuxiliaryTargets(module),
    {
      boundary: module.boundary,
      boundaryEvidence: module.boundaryEvidence,
      environment: module.environment || 'project',
      primaryPath: module.primary,
    },
  );
}

function conversionPair(projectRoot, module) {
  return pairFromRealization(
    projectRoot,
    module.genesisFile,
    conversionRealization(module),
  );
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
  const program = programs.get(module.genesisFile);
  const modulePaths = new Set(modules.map((candidate) => candidate.genesisFile));
  for (const use of program?.publicUses || []) {
    const dependency = programProviderPath(use.provider);
    if (dependency && dependency !== module.genesisFile && modulePaths.has(dependency)) {
      dependencies.add(dependency);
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

function moduleRequiresAlignment(module) {
  return module.implementationChanges.length > 0
    || module.testMigrations.length > 0
    || module.files.some((file) => file.source !== file.target);
}

export function conversionActions(plan) {
  const byModule = new Map();
  for (const item of plan.deterministicActions) {
    if (!byModule.has(item.genesisFile)) byModule.set(item.genesisFile, []);
    byModule.get(item.genesisFile).push(item);
  }
  const deterministic = [...byModule.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([genesisFile, items]) => ({
      id: `existing:${genesisFile}`,
      kind: items.some((item) => item.kind === 'create-implementation')
        ? 'create-implementation'
        : 'repair-metadata',
      genesisFile,
      items,
    }));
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
  const implementationActions = modules.map((module) => ({
    id: `implementation:${module.genesisFile}`,
    kind: moduleRequiresAlignment(module) ? 'align-module' : 'adopt-module',
    genesisFile: module.genesisFile,
    module,
  }));
  const implementationAlignment = implementationActions.filter(
    (action) => action.kind === 'align-module',
  );
  const implementationAdoption = implementationActions.filter(
    (action) => action.kind === 'adopt-module',
  );
  const finalArtifacts = plan.semanticProposal?.finalArtifacts?.length
    ? [{
      id: 'metadata:final-artifacts',
      kind: 'record-final-artifacts',
      finalArtifacts: plan.semanticProposal.finalArtifacts,
    }]
    : [];
  const authority = typeof plan.semanticProposal?.blueprint === 'string'
    ? [{
      id: 'program:authority',
      kind: 'accept-program-authority',
    }]
    : [];
  return [
    ...deterministic,
    ...programDrafts,
    ...programLink,
    ...implementationAlignment,
    ...implementationAdoption,
    ...finalArtifacts,
    ...authority,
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

async function writeGenerated(root, generated) {
  const absolute = path.join(root, generated.relative);
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, generated.content);
  await chmod(absolute, generated.mode ?? 0o644);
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

function conversionCapsule(
  plan,
  discovery,
  module,
  technologyStack,
  task,
  establishedProviders,
) {
  const drafting = task === 'draft-program' || task === 'repair-program';
  const allowedPaths = drafting
    ? [module.genesisFile, 'genesis/types.md']
    : [
      module.primary,
      ...module.files.flatMap((file) => [file.source, file.target]),
      ...module.testMigrations.map((migration) => migration.path),
    ];
  return {
    contextVersion: 2,
    task,
    planId: plan.planId,
    blueprint: plan.semanticProposal?.blueprint || null,
    compilationHints: plan.compilationHints || [],
    technologyStack: technologyStackContext(
      technologyStack,
      module.environment || 'project',
    ),
    module,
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

function unrelatedSharedTypes(plan) {
  return [
    ...(plan.semanticProposal?.unrelatedPaths || []),
    ...(plan.unrelatedChangedPaths || []),
  ].some((entry) => entry.path === 'genesis/types.md');
}

async function normalizeAdoptedCommand(candidateRoot, pair, module) {
  if (!module.publicSymbols.some((symbol) => symbol.kind === 'command')) {
    return [];
  }
  const entrypoint = targetAdapterCommandEntrypoint(pair.target.adapter);
  if (!entrypoint?.defaultShebang) return [];
  const relative = pair.implementationPath;
  const absolute = path.join(candidateRoot, relative);
  const source = await readRegularFileInside(
    candidateRoot,
    relative,
    'CONVERSION_MODULE_INVALID',
  );
  const state = await pathState(absolute);
  let changed = false;
  if (!source.subarray(0, 2).equals(Buffer.from('#!'))) {
    await writeFile(
      absolute,
      Buffer.concat([
        Buffer.from(`${entrypoint.defaultShebang}\n`),
        source,
      ]),
    );
    changed = true;
  }
  if (state.mode !== 0o100755) {
    await chmod(absolute, 0o755);
    changed = true;
  }
  return changed ? [relative] : [];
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

async function moduleCandidateInputPaths(discovery, plan, module) {
  const independentDrafts = otherDraftProgramPaths(plan, module);
  return [...new Set([
    ...discovery.inspectedPaths.filter((file) => !independentDrafts.has(file)),
    ...await modulePromptInputPaths(discovery, plan, module),
  ])].sort();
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

async function generateModuleCandidate({
  action,
  activeCandidate,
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
  projectRoot,
  promptInputPaths,
  runner,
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
  if (activeCandidate || candidate.reused) {
    const report = {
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
      const writes = await inspectCandidateWrites(
        candidate,
        boundary.allowedPaths,
        capsule.target.allowedPathPrefixes,
        { allowDeletions: capsule.target.allowedDeletions },
      );
      report.status = writes.changed.length > 0 || writes.deleted.length > 0
        ? 'updated'
        : 'unchanged';
      const validated = await validate({
        candidate,
        report,
        writes,
        authorizedRepairPaths: boundary.additionalPaths,
      });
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
        writes,
        authorizedRepairPaths: boundary.additionalPaths,
        ...validated,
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
      const writes = await inspectCandidateWrites(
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
          writes,
        };
      }
      if (report.status !== 'updated' && report.status !== 'unchanged') {
        throw new GenesisError(
          'CONVERSION_MODULE_INVALID',
          'Conversion runner returned an unsupported status.',
          { status: report.status },
        );
      }
      const validated = await validate({
        candidate,
        report,
        writes,
        authorizedRepairPaths: boundary.additionalPaths,
      });
      await recordCandidate(attempt);
      return {
        blocked: false,
        candidate,
        report,
        writes,
        authorizedRepairPaths: boundary.additionalPaths,
        ...validated,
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
  target,
  writes,
}) {
  if (module.publicSymbols.some((symbol) => symbol.kind === 'command')) {
    const commandPath = path.join(candidate.workspaceRoot, pair.implementationPath);
    const commandState = await pathState(commandPath);
    if (commandState.mode !== 0o100755) {
      await chmod(commandPath, 0o755);
      if (!writes.changed.includes(pair.implementationPath)) {
        writes.changed.push(pair.implementationPath);
        writes.changed.sort();
      }
    }
  }
  const projection = await prepareModuleProjection(
    projectRoot,
    candidate.workspaceRoot,
    module.genesisFile,
    { realization: conversionRealization(module) },
  );
  projection.expectedState = projectionExpected;
  const ownership = await prepareOwnershipWrite({
    projectRoot,
    sourceRoot: candidate.workspaceRoot,
    pair,
    changedFiles: writes.changed,
    auxiliaryPaths: moduleAuxiliaryTargets(module),
    boundary,
    boundaryEvidence,
    discoverConventionalAuxiliaries: false,
  });
  ownership.expectedState = ownershipExpected;
  if (projection.changed) await writeGenerated(candidate.workspaceRoot, projection);
  if (ownership.changed) await writeGenerated(candidate.workspaceRoot, ownership);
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
        target.allowedPaths,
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
    const expectedSnapshot = await currentPairSnapshot(projectRoot, pair);
    const ownership = await prepareOwnershipWrite({
      projectRoot,
      sourceRoot: projectRoot,
      pair,
      auxiliaryPaths: moduleAuxiliaryTargets(module),
      boundary: plannedModuleBoundary(plan, module),
      boundaryEvidence: module.boundaryEvidence,
      discoverConventionalAuxiliaries: false,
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
  onEvent,
  observeGitContext,
  onInstallPrepared,
  onCandidateState,
  activeCandidate,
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
    projectRoot,
    promptInputPaths,
    runner,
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
      onInstallPrepared,
      ownershipExpected,
      pair,
      plan,
      projectRoot,
      projectionExpected,
      target: effectiveTarget,
      writes,
    });
    await removeCandidate(candidate);
    return {
      status: report.status,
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
  runner,
  onEvent,
  observeGitContext,
  onInstallPrepared,
  onCandidateState,
  activeCandidate,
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
    const generated = await generateModuleCandidate({
      action,
      activeCandidate,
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
      validate: async ({ candidate, writes }) => {
        const unexpected = writes.changed.filter(
          (file) => file !== module.genesisFile,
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
        onInstallPrepared,
        ownershipExpected,
        pair,
        plan,
        projectRoot,
        projectionExpected,
        target: repairCapsule.target,
        writes,
      });
      await removeCandidate(repairedCandidate);
      return {
        status: report.status,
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
  );
  try {
    const normalizedPaths = await normalizeAdoptedCommand(
      candidate.workspaceRoot,
      pair,
      module,
    );
    const writes = await inspectCandidateWrites(
      candidate,
      capsule.target.allowedPaths,
      capsule.target.allowedPathPrefixes,
    );
    const unexpected = writes.changed.filter(
      (file) => !normalizedPaths.includes(file),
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
    await ensureReviewedMappings(candidate.workspaceRoot, module);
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
      onInstallPrepared,
      ownershipExpected,
      pair,
      plan,
      projectRoot,
      projectionExpected,
      target: capsule.target,
      writes,
    });
    await removeCandidate(candidate);
    return {
      status: finalized.changedPaths.length > 0 ? 'updated' : 'unchanged',
      report: null,
      ...finalized,
    };
  } catch (error) {
    await removeCandidate(candidate);
    throw error;
  }
}

export async function applyExistingModule({
  projectRoot,
  action,
  runner,
  onEvent,
  onInstallPrepared,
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
    onEvent,
    onInstallPrepared,
    write: true,
  });
  return {
    status: result.status,
    report: result.report,
    diff: result.diff,
    changedPaths: result.changedFiles,
    checkpoint: result.checkpoint,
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
