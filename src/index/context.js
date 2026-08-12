import path from 'node:path';

import { readCompilerAssets } from './assets.js';
import {
  analyzeProgramGraph,
  nearestPackageContext,
  reachableProgramModules,
  readProgramGraph,
} from './graph.js';
import { GenesisError } from './errors.js';
import { parseProgramSource } from './parser.js';
import {
  semanticDefaultEntry,
  semanticDefaultHash,
  semanticDefaultIncludeClosure,
} from './semantic-default-catalog.js';
import {
  analyzeJavaScriptSource,
  sourceFactsForFile,
  sourceSurfaceEvidence,
} from './source.js';
import {
  decodeStateContent,
  ensureNoSymlink,
  listRegularFiles,
  normalizeRelative,
  pathState,
  provideImplementationName,
  provideIsModuleExport,
  readRegularFileInside,
  sha256,
  stableJson,
  symbolAnchor,
} from './utils.js';
import {
  ownershipAuxiliaryPaths,
  ownershipPathFor,
  ownershipResourcePaths,
  readOwnershipIndex,
} from './ownership.js';
import {
  readTechnologyStack,
  STACK_PATH,
  technologyStackContext,
} from './stack.js';
import {
  implicitRealization,
  pairFromRealization,
  realizedModuleTarget,
  realizationIdentity,
} from './realization.js';
import { targetAdapterById } from './target-adapters.js';

function stateText(state) {
  const content = decodeStateContent(state);
  return content ? content.toString('utf8') : null;
}

function auxiliaryValues(snapshot) {
  return Object.entries(snapshot.auxiliaries || {}).sort(([left], [right]) => left.localeCompare(right))
    .map(([file, state]) => ({
      path: file,
      source: stateText(state),
      mode: state.mode,
    }));
}

function resourceValues(snapshot, { required = false } = {}) {
  return Object.entries(snapshot.resources || {}).sort(([left], [right]) => left.localeCompare(right))
    .map(([file, state]) => {
      if (required && (!state?.exists || state.symlink || state.special)) {
        throw new GenesisError(
          'OWNERSHIP_FILE_MISSING',
          `Owned read-only resource is missing or invalid: ${file}`,
          { path: file, role: 'resource' },
        );
      }
      return {
        path: file,
        exists: Boolean(state?.exists),
        contentHash: state?.hash || null,
        mode: state?.mode ?? null,
      };
    });
}

async function resolvedReferences(projectRoot, parsed, modules, reachableModules) {
  const providers = new Map();
  for (const module of modules) {
    for (const provide of module.parsed.provides) {
      const anchor = symbolAnchor(provide.kind === 'class' ? `class-${provide.name}` : provide.name);
      providers.set(`@/${module.programPath.replace(/^genesis\//, '')}#${anchor}`, {
        module,
        provide,
      });
    }
  }
  const typesModule = modules.find((module) => module.programPath === 'genesis/types.md');
  const typeProvides = new Map(
    (typesModule?.parsed.provides || []).map((provide) => [provide.name, provide]),
  );
  const references = [];
  const seenUses = new Set();
  const seenTypes = new Set();
  const pendingTypes = [];
  const programs = [parsed, ...reachableModules.map((module) => module.parsed)];
  for (const current of programs) {
    for (const use of current.uses) {
      const key = `${use.symbol}\0${use.provider}`;
      if (seenUses.has(key)) continue;
      seenUses.add(key);
      if (use.provider.startsWith('asset:')) {
        const targetFile = use.provider.slice('asset:'.length);
        let content;
        try {
          content = (await readRegularFileInside(projectRoot, targetFile)).toString('utf8');
        } catch (error) {
          throw new GenesisError(
            'UNRESOLVED_PROGRAM_USE',
            `Used asset ${use.symbol} does not resolve to ${use.provider}.`,
            { symbol: use.symbol, provider: use.provider, cause: error.code },
          );
        }
        const assetState = await pathState(path.join(projectRoot, targetFile), false);
        references.push({
          symbol: use.symbol,
          provider: use.provider,
          kind: 'asset',
          contentHash: sha256(content),
          content,
          targetFile,
          mode: assetState.mode,
        });
      } else if (use.provider.startsWith('@/')) {
        const provider = providers.get(use.provider);
        const providerState = provider
          ? await pathState(path.join(projectRoot, provider.module.programPath), false)
          : null;
        references.push({
          symbol: use.symbol,
          provider: use.provider,
          kind: 'project',
          description: provider?.provide.description || '',
          programPath: provider?.module.programPath || null,
          targetFile: provider?.module.target.targetFile || null,
          targetImport: null,
          mode: providerState?.mode ?? null,
          contentHash: provider ? sha256(provider.module.source) : null,
        });
      } else {
        references.push({ symbol: use.symbol, provider: use.provider, kind: 'external' });
      }
    }
    if (
      current.programPath !== 'genesis/types.md'
      || parsed.programPath === 'genesis/types.md'
    ) {
      pendingTypes.push(...current.typeReferences.map((type) => type.name));
    }
  }
  const typeState = await pathState(path.join(projectRoot, 'genesis/types.md'), false);
  let typeIndex = 0;
  while (typeIndex < pendingTypes.length) {
    const name = pendingTypes[typeIndex];
    typeIndex += 1;
    if (seenTypes.has(name)) continue;
    seenTypes.add(name);
    const provide = typeProvides.get(name);
    const typeReference = {
      symbol: name,
      provider: `@/types.md#${symbolAnchor(name)}`,
      kind: 'type',
      description: provide?.description || '',
      programPath: 'genesis/types.md',
      targetFile: null,
      targetImport: null,
      mode: typeState.mode,
      contentHash: provide
        ? sha256(stableJson({
          name: provide.name,
          kind: provide.kind,
          description: provide.description,
          typeReferences: provide.typeReferences,
          ...(Object.hasOwn(provide, 'fields') ? { fields: provide.fields } : {}),
        }))
        : null,
    };
    if (provide && Object.hasOwn(provide, 'fields')) {
      typeReference.fields = provide.fields;
    }
    references.push(typeReference);
    for (const nested of provide?.typeReferences || []) {
      if (!seenTypes.has(nested)) pendingTypes.push(nested);
    }
  }
  return references;
}

function relevantSemanticDefaults(analysis, parsed, reachableModules) {
  if (!analysis?.semanticDefaultCatalog) {
    return {
      catalogVersion: null,
      references: [],
      definitions: [],
      guidance: [],
    };
  }
  const paths = [
    parsed.programPath,
    ...reachableModules.map((module) => module.programPath),
  ];
  const references = paths.flatMap((programPath) => (
    (analysis.resolvedDefaultsByPath.get(programPath) || [])
      .filter((reference) => Object.hasOwn(reference, 'semanticHash'))
      .map((reference) => ({ programPath, ...reference }))
  ));
  const ids = new Set(references.flatMap((reference) => [
    reference.id,
    ...(reference.includedDefaults || []),
  ]));
  const catalog = analysis.semanticDefaultCatalog;
  const definitions = catalog.entries
    .filter((entry) => ids.has(entry.id))
    .map((entry) => ({
      id: entry.id,
      semanticHash: semanticDefaultHash(catalog, entry.id),
      includeClosure: [...semanticDefaultIncludeClosure(catalog, entry.id)],
      definition: semanticDefaultEntry(catalog, entry.id, { required: true }),
    }));
  return {
    catalogVersion: catalog.catalogVersion,
    references,
    definitions,
    guidance: [],
  };
}

function technologyStackForSemanticDefaults(technologyStack, semanticDefaults) {
  const relevantIds = new Set(semanticDefaults.definitions.map(({ id }) => id));
  const guidance = technologyStack.semanticDefaults.filter(({ id }) => relevantIds.has(id));
  semanticDefaults.guidance = guidance;
  const selected = { ...technologyStack, semanticDefaults: guidance };
  selected.applicableHash = sha256(stableJson({
    provided: selected.provided,
    environment: selected.environment,
    executionEnvironment: selected.executionEnvironment,
    executionEnvironments: selected.executionEnvironments,
    seeding: selected.seeding,
    development: selected.development,
    capabilities: selected.capabilities,
    semanticDefaults: selected.semanticDefaults,
    boundaryHarness: selected.boundaryHarness,
    components: selected.components,
    contextHash: selected.contextHash,
  }));
  return selected;
}

function implementationOwner(modules, ownership, targetFile) {
  const claims = ownership.claims.get(targetFile) || [];
  if (claims.length === 1) {
    return modules.find((module) => module.programPath === claims[0].genesisFile) || null;
  }
  const primary = modules.find((module) => module.target.targetFile === targetFile);
  if (primary) return primary;
  return modules.find((module) => (
    !ownership.manifests.has(module.programPath)
    && module.target.auxiliaryRoot
    && targetFile.startsWith(module.target.auxiliaryRoot)
  )) || null;
}

async function sourceImportReferences(
  projectRoot,
  pair,
  sourceFacts,
  modules,
  ownership,
) {
  const references = [];
  const seen = new Set();
  for (const imported of sourceFacts.imports || []) {
    if (!imported.source.startsWith('.')) continue;
    const targetFile = await resolveRelativeInput(
      projectRoot,
      pair.implementationPath,
      imported.source,
    );
    const module = implementationOwner(modules, ownership, targetFile);
    if (!module) continue;
    const moduleState = await pathState(path.join(projectRoot, module.programPath), false);
    for (const name of imported.names || []) {
      const exportedProvides = module.parsed.provides.filter(provideIsModuleExport);
      const provides = name.imported === '*'
        ? exportedProvides
        : exportedProvides.filter(
          (provide) => provideImplementationName(provide) === name.imported,
        );
      for (const provide of provides) {
        const anchorSource = provide.kind === 'class'
          ? `class-${provide.name}`
          : provide.name;
        const symbol = name.imported === '*' || name.local === '*'
          ? provide.name
          : name.local;
        const provider = `@/${module.programPath.replace(/^genesis\//, '')}`
          + `#${symbolAnchor(anchorSource)}`;
        const key = `${symbol}\0${provider}`;
        if (seen.has(key)) continue;
        seen.add(key);
        references.push({
          symbol,
          provider,
          kind: 'project',
          description: provide.description || '',
          programPath: module.programPath,
          targetFile: module.target.targetFile,
          targetImport: imported.source,
          mode: moduleState.mode,
          contentHash: sha256(module.source),
        });
      }
    }
  }
  return references;
}

async function addModuleInputs(projectRoot, module, paths, ownership) {
  paths.add(module.programPath);
  if (!module.target.targetFile) return;
  paths.add(module.target.targetFile);
  const manifest = ownership.manifests.get(module.programPath);
  if (manifest) {
    paths.add(ownershipPathFor(module.programPath));
    for (const file of ownershipAuxiliaryPaths(manifest)) paths.add(file);
    for (const file of ownershipResourcePaths(manifest)) paths.add(file);
    return;
  }
  for (const entry of await listRegularFiles(projectRoot, module.target.auxiliaryRoot)) {
    if (entry.symlink || entry.special) {
      throw new GenesisError(
        'SYMLINKED_PROJECT_PATH',
        `Referenced provider contains a non-regular path: ${entry.path}`,
        { path: entry.path },
      );
    }
    paths.add(entry.path);
  }
}

export async function resolveRelativeInput(projectRoot, importer, specifier) {
  if (!specifier.startsWith('.')) return null;
  const base = normalizeRelative(path.posix.join(path.posix.dirname(importer), specifier));
  if (base === '..' || base.startsWith('../') || path.posix.isAbsolute(base)) return null;
  const attempts = [
    base,
    `${base}.js`,
    `${base}.mjs`,
    `${base}.cjs`,
    `${base}.json`,
    `${base}.py`,
    `${base}.vue`,
    `${base}.html`,
    `${base}/index.js`,
    `${base}/index.mjs`,
    `${base}/index.cjs`,
    `${base}/__init__.py`,
  ];
  for (const candidate of attempts) {
    await ensureNoSymlink(projectRoot, candidate);
    const state = await pathState(path.join(projectRoot, candidate), false);
    if (state.special) {
      throw new GenesisError(
        'SYMLINKED_PROJECT_PATH',
        `Referenced source dependency is not a regular file: ${candidate}`,
        { path: candidate },
      );
    }
    if (state.exists) return candidate;
  }
  return null;
}

async function candidateInputPaths({
  projectRoot,
  pair,
  current,
  modules,
  ownership,
  references,
  sourceFacts,
  technologyStack,
}) {
  const paths = new Set([
    pair.programPath,
    pair.implementationPath,
    ...Object.keys(current.auxiliaries || {}),
    ...Object.keys(current.resources || {}),
    `.genesis/index/${pair.programPath.replace(/^genesis\//, '')}.json`,
    ownershipPathFor(pair.programPath),
    STACK_PATH,
  ]);
  if (modules.some((module) => module.programPath === 'genesis/types.md')) {
    paths.add('genesis/types.md');
  }
  for (const contextFile of technologyStack.contextFiles) {
    paths.add(contextFile.path);
  }
  for (const reference of references) {
    if (reference.kind === 'asset' && reference.targetFile) {
      paths.add(reference.targetFile);
    } else if (reference.kind === 'project' && reference.programPath) {
      const module = modules.find((item) => item.programPath === reference.programPath);
      if (module) await addModuleInputs(projectRoot, module, paths, ownership);
    }
  }
  const observedImports = (sourceFacts.imports || []).map((imported) => ({
    importer: pair.implementationPath,
    imported,
  }));
  const inspectedSources = new Set([pair.implementationPath]);
  if (pair.targetKind !== 'javascript') {
    const primarySource = stateText(current.implementation);
    if (primarySource !== null) {
      const relativeSpecifiers = [
        ...primarySource.matchAll(
          /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\()\s*["']([^"']+)["']/g,
        ),
        ...primarySource.matchAll(
          /\b(?:href|src)\s*=\s*["']([^"']+)["']/gi,
        ),
      ].map((match) => match[1]).filter((specifier) => specifier.startsWith('.'));
      for (const source of new Set(relativeSpecifiers)) {
        observedImports.push({
          importer: pair.implementationPath,
          imported: { source },
        });
      }
    }
  }
  for (const [file, state] of Object.entries(current.auxiliaries || {})) {
    if (!/\.(?:cjs|js|mjs)$/.test(file)) continue;
    inspectedSources.add(file);
    const source = stateText(state);
    if (source === null) continue;
    const analysis = analyzeJavaScriptSource(source, file);
    for (const imported of analysis.imports) {
      observedImports.push({ importer: file, imported });
    }
  }
  const enqueueImports = async (file) => {
    if (inspectedSources.has(file) || !/\.(?:cjs|js|mjs)$/.test(file)) return;
    inspectedSources.add(file);
    const source = (await readRegularFileInside(
      projectRoot,
      file,
      'INVALID_IMPLEMENTATION',
      16 * 1024 * 1024,
    )).toString('utf8');
    const analysis = analyzeJavaScriptSource(source, file);
    for (const imported of analysis.imports) {
      observedImports.push({ importer: file, imported });
    }
  };
  for (let index = 0; index < observedImports.length; index += 1) {
    const { importer, imported } = observedImports[index];
    const target = await resolveRelativeInput(
      projectRoot,
      importer,
      imported.source,
    );
    if (!target) continue;
    paths.add(target);
    await enqueueImports(target);
    const owner = implementationOwner(modules, ownership, target);
    if (owner) {
      await addModuleInputs(projectRoot, owner, paths, ownership);
      for (const candidate of paths) await enqueueImports(candidate);
    }
  }
  return [...paths].sort();
}

async function retainedManifest(context, projectRoot) {
  if (!context) return null;
  const manifest = context.manifest;
  const manifestState = await pathState(context.manifestPath, false);
  if (!manifestState.exists || manifestState.symlink || manifestState.special) {
    throw new GenesisError(
      'SYMLINKED_PROJECT_PATH',
      'Retained package manifest is no longer a regular project file.',
      { path: context.manifestPath },
    );
  }
  return {
    directory: context.relativeDirectory || '.',
    manifestPath: path.relative(projectRoot, context.manifestPath).split(path.sep).join('/'),
    name: manifest.name || null,
    type: manifest.type || null,
    bin: manifest.bin || null,
    dependencies: manifest.dependencies || {},
    devDependencies: manifest.devDependencies || {},
    exports: manifest.exports ?? null,
    main: manifest.main ?? null,
    module: manifest.module ?? null,
    mode: manifestState.mode,
    contentHash: manifestState.hash,
  };
}

export async function assembleContext({
  projectRoot,
  pair,
  mode,
  baseline,
  current,
  allowedPaths,
  allowedPrefixes,
  compilationHints = [],
  explicitModuleImport = false,
}) {
  const programSource = stateText(current.program);
  const parsed = programSource
    ? parseProgramSource(programSource, { programPath: pair.programPath })
    : null;
  const programModules = await readProgramGraph(projectRoot);
  const ownership = await readOwnershipIndex(projectRoot, programModules);
  const modules = programModules.map((module) => {
    const realization = ownership.manifests.get(module.programPath)?.value || null;
    return {
      ...module,
      environment: realization?.environment || 'project',
      ownership: realization,
      target: realizedModuleTarget(module, realization),
    };
  });
  const selectedManifest = ownership.manifests.get(pair.programPath)?.value
    || implicitRealization(pair.programPath);
  if (!selectedManifest) {
    throw new GenesisError(
      'REALIZATION_MISSING',
      `Neutral Program module has no realization binding: ${pair.programPath}`,
      { programFile: pair.programPath, realizationPath: pair.realizationPath },
    );
  }
  const observedPair = pairFromRealization(
    projectRoot,
    pair.programPath,
    selectedManifest,
  );
  const selectedRealization = realizationIdentity(
    pair.programPath,
    selectedManifest,
  );
  const supplementalResources = [...new Set(pair.resourcePaths || [])].sort();
  for (const resource of supplementalResources) {
    if (!selectedRealization.files.some(({ path: file }) => file === resource)) {
      selectedRealization.files.push({ path: resource, role: 'resource' });
    }
  }
  selectedRealization.files.sort((left, right) => (
    left.path.localeCompare(right.path) || left.role.localeCompare(right.role)
  ));
  const observedResourcePaths = [...new Set([
    ...(observedPair.resourcePaths || []),
    ...supplementalResources,
  ])].sort();
  const expectedArchitecture = {
    environment: pair.environment,
    implementationPath: pair.implementationPath,
    auxiliaryPaths: [...(pair.auxiliaryPaths || [])].sort(),
    resourcePaths: supplementalResources,
    targetAdapter: pair.target?.adapter || null,
  };
  const observedArchitecture = {
    environment: observedPair.environment,
    implementationPath: observedPair.implementationPath,
    auxiliaryPaths: [...(observedPair.auxiliaryPaths || [])].sort(),
    resourcePaths: observedResourcePaths,
    targetAdapter: observedPair.target?.adapter || null,
  };
  if (stableJson(expectedArchitecture) !== stableJson(observedArchitecture)) {
    throw new GenesisError(
      'REALIZATION_CHANGED',
      'The selected realization changed while synchronization was in progress.',
      {
        programFile: pair.programPath,
        expected: expectedArchitecture,
        observed: observedArchitecture,
      },
    );
  }
  let reachableModules = [];
  let programAnalysis = null;
  if (parsed && !parsed.valid) {
    throw new GenesisError('INVALID_PROGRAM', `Program is invalid: ${pair.programPath}`, {
      programPath: pair.programPath,
      diagnostics: parsed.diagnostics,
    });
  }
  if (parsed) {
    programAnalysis = await analyzeProgramGraph(projectRoot, modules);
    reachableModules = reachableProgramModules(parsed, modules, programAnalysis);
    const reachablePaths = new Set([
      pair.programPath,
      ...reachableModules.map((module) => module.programPath),
    ]);
    const graphDiagnostics = [...reachablePaths].flatMap((programPath) => (
      programAnalysis.diagnosticsByPath.get(programPath) || []
    ));
    const resolution = graphDiagnostics.find((item) => (
      item.code === 'UNRESOLVED_PROGRAM_USE'
      || item.code === 'UNRESOLVED_PROGRAM_TYPE'
      || item.code.startsWith('SEMANTIC_DEFAULT_')
    ));
    if (resolution) {
      throw new GenesisError(
        resolution.code,
        resolution.message,
        resolution.details,
      );
    }
    const invalidDependency = reachableModules.find((module) => !module.parsed.valid);
    if (invalidDependency) {
      throw new GenesisError(
        'INVALID_PROGRAM',
        `Required Program dependency is invalid: ${invalidDependency.programPath}`,
        {
          programPath: invalidDependency.programPath,
          diagnostics: invalidDependency.parsed.diagnostics,
        },
      );
    }
  }
  const sourceFacts = await sourceFactsForFile(projectRoot, pair.implementationPath);
  const packageContext = await nearestPackageContext(projectRoot, pair.implementationPath);
  const compilerAssets = await readCompilerAssets();
  const technologyStack = await readTechnologyStack(projectRoot);
  const environmentTechnologyStack = technologyStackContext(
    technologyStack,
    pair.environment || 'project',
  );
  const semanticDefaults = relevantSemanticDefaults(
    programAnalysis,
    parsed || { programPath: pair.programPath },
    reachableModules,
  );
  const applicableTechnologyStack = technologyStackForSemanticDefaults(
    environmentTechnologyStack,
    semanticDefaults,
  );
  const needsSourceSurfaceEvidence = [
    'CREATE_PROGRAM',
    'IMPLEMENTATION_TO_PROGRAM',
    'RECONCILE_BOTH',
  ].includes(mode);
  const surfaceEvidence = needsSourceSurfaceEvidence
    ? await sourceSurfaceEvidence(
      projectRoot,
      pair.implementationPath,
      sourceFacts,
      packageContext,
      { explicitModuleImport },
    )
    : null;
  if (surfaceEvidence && !surfaceEvidence.complete) {
    throw new GenesisError(
      'SOURCE_SURFACE_EVIDENCE_INCOMPLETE',
      `Source-surface evidence is incomplete for ${pair.implementationPath}.`,
      {
        implementationPath: pair.implementationPath,
        diagnostics: surfaceEvidence.diagnostics,
      },
    );
  }
  const references = parsed
    ? await resolvedReferences(projectRoot, parsed, modules, reachableModules)
    : explicitModuleImport
      ? await sourceImportReferences(
        projectRoot,
        pair,
        sourceFacts,
        modules,
        ownership,
      )
      : [];
  const capsule = {
    capsuleVersion: 9,
    mode,
    target: {
      allowedPathPrefixes: allowedPrefixes,
      programPath: pair.programPath,
      implementationPath: pair.implementationPath,
      auxiliaryRoot: pair.auxiliaryRoot,
      environment: pair.environment || 'project',
      targetAdapter: pair.target?.adapter || pair.targetKind,
      targetKind: pair.targetKind,
      realizationPath: pair.realizationPath,
      realization: selectedRealization,
      resourcePaths: supplementalResources,
      denyPaths: supplementalResources,
      allowedPaths,
    },
    previous: {
      program: stateText(baseline.program),
      implementation: stateText(baseline.implementation),
      auxiliaryImplementations: auxiliaryValues(baseline),
      resourceImplementations: resourceValues(baseline),
    },
    current: {
      program: stateText(current.program),
      implementation: stateText(current.implementation),
      auxiliaryImplementations: auxiliaryValues(current),
      resourceImplementations: resourceValues(current, { required: true }),
    },
    parsedProgram: parsed,
    sourceFacts,
    sourceSurfaceEvidence: surfaceEvidence,
    resolvedReferences: references,
    semanticDefaults,
    resolutionDiagnostics: [],
    compilationHints,
    retainedPackageContext: await retainedManifest(packageContext, projectRoot),
    technologyStack: applicableTechnologyStack,
    runnerProfile: { model: 'gpt-5.6-sol', reasoningEffort: 'xhigh' },
    sharedTypes: {
      exists: Boolean(modules.find((module) => module.programPath === 'genesis/types.md')),
      editable: allowedPaths.includes('genesis/types.md'),
      path: 'genesis/types.md',
    },
    compilerAssets: {
      atomic: compilerAssets.atomic,
      javascript: compilerAssets.javascript,
      python: compilerAssets.python,
      html: compilerAssets.html,
      document: compilerAssets.document,
      vue: compilerAssets.vue,
      schema: compilerAssets.schema,
      semanticDefaultCatalog: compilerAssets.semanticDefaultCatalog,
      semanticDefaultCatalogSchema: compilerAssets.semanticDefaultCatalogSchema,
    },
  };
  capsule.dependencyHash = sha256(stableJson({
    resolvedReferences: capsule.resolvedReferences,
    semanticDefaults: capsule.semanticDefaults,
    retainedPackageContext: capsule.retainedPackageContext,
    technologyStack: capsule.technologyStack,
    environment: pair.environment || 'project',
    realization: selectedRealization,
    resources: capsule.current.resourceImplementations,
    targetAdapter: pair.target?.adapter || pair.targetKind,
    targetKind: pair.targetKind,
  }));
  capsule.contextHash = sha256(stableJson(capsule));
  return {
    capsule,
    compilerAssets,
    candidateInputs: await candidateInputPaths({
      projectRoot,
      pair,
      current,
      modules,
      ownership,
      references,
      sourceFacts,
      technologyStack: applicableTechnologyStack,
    }),
  };
}

function promptSourceInventory(source, mode) {
  if (source === null) return { exists: false };
  const inventory = {
    exists: true,
    bytes: Buffer.byteLength(source),
    sourceHash: sha256(source),
  };
  if (mode !== undefined && mode !== null) inventory.mode = mode & 0o777;
  return inventory;
}

function promptSnapshotInventory(snapshot) {
  return {
    program: promptSourceInventory(snapshot.program),
    implementation: promptSourceInventory(snapshot.implementation),
    auxiliaryImplementations: snapshot.auxiliaryImplementations.map((entry) => ({
      path: entry.path,
      ...promptSourceInventory(entry.source, entry.mode),
    })),
    resourceImplementations: (snapshot.resourceImplementations || []).map((entry) => ({
      path: entry.path,
      exists: entry.exists,
      contentHash: entry.contentHash,
      mode: entry.mode === null ? null : entry.mode & 0o777,
      instruction: entry.exists
        ? `Read ${entry.path} with candidate_read when its exact contents are needed.`
        : 'The accepted resource is absent from this snapshot.',
    })),
  };
}

function modelSource(value, mode, { includeSource = false } = {}) {
  const inventory = promptSourceInventory(value, mode);
  return {
    ...inventory,
    ...(includeSource && value !== null ? { source: value } : {}),
  };
}

function modelSnapshot(snapshot, { includeProgram = false } = {}) {
  return {
    program: modelSource(snapshot.program, null, { includeSource: includeProgram }),
    implementation: modelSource(snapshot.implementation),
    auxiliaryImplementations: snapshot.auxiliaryImplementations.map((entry) => ({
      path: entry.path,
      ...modelSource(entry.source, entry.mode),
    })),
    resourceImplementations: (snapshot.resourceImplementations || []).map((entry) => ({
      path: entry.path,
      exists: entry.exists,
      contentHash: entry.contentHash,
      mode: entry.mode === null ? null : entry.mode & 0o777,
      instruction: entry.exists
        ? `Read ${entry.path} with candidate_read when its exact contents are needed.`
        : 'The accepted resource is absent from this snapshot.',
    })),
  };
}

function compactParsedProgram(parsed) {
  if (!parsed) return null;
  return {
    programPath: parsed.programPath,
    title: parsed.title || null,
    boundaryKind: parsed.boundaryKind || null,
    valid: parsed.valid,
    diagnostics: parsed.diagnostics,
    uses: parsed.uses.map((use) => ({
      symbol: use.symbol,
      provider: use.provider,
    })),
    provides: parsed.provides.map((provide) => ({
      id: provide.id || null,
      name: provide.name,
      kind: provide.kind,
      owner: provide.owner || null,
      memberKind: provide.memberKind || null,
    })),
    typeReferences: (parsed.typeReferences || []).map((reference) => (
      typeof reference === 'string' ? reference : reference.name
    )),
    defaultReferences: (parsed.defaultReferences || []).map((reference) => (
      typeof reference === 'string' ? reference : reference.id
    )),
  };
}

function compactResolvedReference(reference) {
  const { content, description, ...retained } = reference;
  return {
    ...retained,
    ...(typeof content === 'string' && content.length > 0
      ? {
        contentBytes: Buffer.byteLength(content, 'utf8'),
        contentHash: reference.contentHash || sha256(content),
        contentInstruction: reference.targetFile
          ? `Read ${reference.targetFile} with candidate_read when its exact contents are needed.`
          : 'The exact retained asset is controller-validated but is not duplicated into this bounded capsule.',
      }
      : {}),
    ...(typeof description === 'string' && description.length > 0
      ? {
        descriptionBytes: Buffer.byteLength(description, 'utf8'),
        descriptionHash: sha256(description),
        descriptionInstruction: reference.programPath
          ? `Read ${reference.programPath} with candidate_read when the complete definition is needed.`
          : 'The complete external or asset definition is not duplicated into this bounded capsule.',
      }
      : {}),
  };
}

function compilerAssetInventory(assets) {
  return Object.fromEntries(Object.entries(assets).map(([id, source]) => [id, {
    bytes: Buffer.byteLength(source, 'utf8'),
    contentHash: sha256(source),
  }]));
}

/**
 * Produces the bounded document exposed to the isolated compiler. The full
 * capsule remains controller authority and identity; large candidate source is
 * read on demand through the exact read-only candidate gateway.
 */
export function synchronizationModelCapsule(capsule) {
  const includePreviousProgram = [
    'IMPLEMENTATION_TO_PROGRAM',
    'RECONCILE_BOTH',
  ].includes(capsule.mode);
  return {
    capsuleVersion: capsule.capsuleVersion,
    mode: capsule.mode,
    target: capsule.target,
    previous: modelSnapshot(capsule.previous, {
      includeProgram: includePreviousProgram,
    }),
    current: modelSnapshot(capsule.current, { includeProgram: true }),
    parsedProgram: compactParsedProgram(capsule.parsedProgram),
    sourceFacts: capsule.sourceFacts,
    sourceSurfaceEvidence: capsule.sourceSurfaceEvidence,
    resolvedReferences: capsule.resolvedReferences.map(compactResolvedReference),
    semanticDefaults: capsule.semanticDefaults,
    resolutionDiagnostics: capsule.resolutionDiagnostics,
    compilationHints: capsule.compilationHints,
    retainedPackageContext: capsule.retainedPackageContext,
    technologyStack: capsule.technologyStack,
    runnerProfile: capsule.runnerProfile,
    sharedTypes: capsule.sharedTypes,
    compilerAssets: compilerAssetInventory(capsule.compilerAssets),
    dependencyHash: capsule.dependencyHash,
    contextHash: capsule.contextHash,
    candidateReadContract: {
      instruction: 'Use candidate_read for the complete current content of any available candidate path required by this turn.',
      resources: 'resourceImplementations are exact read-only Machine evidence. Inspect them when relevant, but never write or delete a resource path.',
      previousImplementation: 'Previous implementation content is represented by exact inventory only; preserve current compatible implementation unless Program requires a change.',
      resolvedDefinitions: 'A compact resolved-reference record names its exact provider; read a supplied provider Program or asset path only when its complete definition is required.',
    },
  };
}

function synchronizationPromptManifest(capsule, turnAuthority = null) {
  const target = turnAuthority === null ? capsule.target : {
    ...capsule.target,
    allowedPaths: turnAuthority.allowedPaths,
    allowedPathPrefixes: turnAuthority.allowedPathPrefixes,
    denyPaths: turnAuthority.denyPaths || capsule.target.denyPaths || [],
  };
  return {
    capsuleVersion: capsule.capsuleVersion,
    mode: capsule.mode,
    target,
    ...(turnAuthority === null ? {} : { turnAuthority }),
    contextFile: {
      path: '.genesis/context.json',
      capsuleHash: capsule.contextHash,
      instruction: 'Read the complete capsule and relevant workspace files before editing.',
    },
    previous: promptSnapshotInventory(capsule.previous),
    current: promptSnapshotInventory(capsule.current),
    publicSurface: {
      boundaryKind: capsule.parsedProgram?.boundaryKind || null,
      provides: (capsule.parsedProgram?.provides || []).map((provide) => ({
        name: provide.name,
        kind: provide.kind,
        owner: provide.owner || null,
        memberKind: provide.memberKind || null,
      })),
      uses: (capsule.parsedProgram?.uses || []).map((use) => ({
        symbol: use.symbol,
        provider: use.provider,
      })),
      typeReferences: (capsule.parsedProgram?.typeReferences || []).map((reference) => (
        typeof reference === 'string' ? reference : reference.name
      )),
    },
    evidence: {
      compilationHintCount: capsule.compilationHints.length,
      resolvedReferenceCount: capsule.resolvedReferences.length,
      sourceSurfaceEvidencePresent: Boolean(capsule.sourceSurfaceEvidence),
    },
    retainedPackageContext: capsule.retainedPackageContext,
    technologyStack: {
      path: capsule.technologyStack.path,
      sourceHash: capsule.technologyStack.sourceHash,
      contextHash: capsule.technologyStack.contextHash,
      applicableHash: capsule.technologyStack.applicableHash,
      executionEnvironment: capsule.technologyStack.executionEnvironment,
      components: capsule.technologyStack.components.map((component) => component.id),
    },
    runnerProfile: capsule.runnerProfile,
    sharedTypes: capsule.sharedTypes,
    dependencyHash: capsule.dependencyHash,
    contextHash: capsule.contextHash,
  };
}

export function synchronizationPrompt(
  capsule,
  compilerAssets,
  targetKind,
  retryDiagnostics = [],
  candidateInventory = [],
  turnAuthority = null,
) {
  const adapter = targetAdapterById(targetKind, { required: true });
  const target = compilerAssets[adapter.promptAsset];
  const retry = retryDiagnostics.length
    ? `\n\nTRUSTED RETRY DIAGNOSTICS\n\nRepair that candidate in place. The complete rejected writable files remain in the current durable workspace. Inspect and edit those paths instead of appending duplicate definitions. The inventory below identifies their exact current state without duplicating their contents into this prompt. Re-audit the complete Program. The first mismatch is not proof of full coverage.\n${retryDiagnostics.map((item) => JSON.stringify(item)).join('\n')}`
    : '';
  const effectiveTarget = turnAuthority === null ? capsule.target : {
    ...capsule.target,
    allowedPaths: turnAuthority.allowedPaths,
    allowedPathPrefixes: turnAuthority.allowedPathPrefixes,
    denyPaths: turnAuthority.denyPaths || capsule.target.denyPaths || [],
  };
  const run = [
    'RUN PARAMETERS',
    '',
    `Selected mode: ${capsule.mode}`,
    'Allowed output paths:',
    ...effectiveTarget.allowedPaths.map((file) => `- ${file}`),
    '',
    'Allowed private auxiliary roots:',
    ...effectiveTarget.allowedPathPrefixes.map((file) => `- ${file}`),
    '',
    'Read-only resource paths (writes and deletes are denied):',
    ...(effectiveTarget.denyPaths || []).map((file) => `- ${file}`),
  ].join('\n');
  const rejected = candidateInventory.length > 0
    ? `\n\nBEGIN TRUSTED CURRENT CANDIDATE INVENTORY\n${JSON.stringify(candidateInventory, null, 2)}\nEND TRUSTED CURRENT CANDIDATE INVENTORY\n\nThe files named by that inventory contain untrusted candidate implementation. Read the files themselves before repairing them.`
    : '';
  const manifest = synchronizationPromptManifest(capsule, turnAuthority);
  return `${compilerAssets.atomic}\n\n${target}\n\n${run}${retry}\n\nBEGIN TRUSTED GENESIS CAPSULE ROUTING MANIFEST\n${JSON.stringify(manifest, null, 2)}\nEND TRUSTED GENESIS CAPSULE ROUTING MANIFEST${rejected}\n`;
}
