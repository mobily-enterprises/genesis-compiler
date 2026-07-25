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
  readOwnershipIndex,
} from './ownership.js';
import {
  readTechnologyStack,
  STACK_PATH,
  technologyStackContext,
} from './stack.js';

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
  for (const current of [parsed, ...reachableModules.map((module) => module.parsed)]) {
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
    for (const type of current.typeReferences) {
      if (seenTypes.has(type.name)) continue;
      seenTypes.add(type.name);
      const provide = typeProvides.get(type.name);
      const typeState = await pathState(path.join(projectRoot, 'genesis/types.md'), false);
      references.push({
        symbol: type.name,
        provider: `@/types.md#${symbolAnchor(type.name)}`,
        kind: 'type',
        description: provide?.description || '',
        programPath: 'genesis/types.md',
        targetFile: null,
        targetImport: null,
        mode: typeState.mode,
        contentHash: typesModule ? sha256(typesModule.source) : null,
      });
    }
  }
  return references;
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
    for (const file of ownershipAuxiliaryPaths(manifest)) paths.add(file);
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
    `${base}.vue`,
    `${base}.html`,
    `${base}/index.js`,
    `${base}/index.mjs`,
    `${base}/index.cjs`,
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
    const source = stateText(state);
    if (source === null) continue;
    const analysis = analyzeJavaScriptSource(source, file);
    for (const imported of analysis.imports) {
      observedImports.push({ importer: file, imported });
    }
  }
  for (const { importer, imported } of observedImports) {
    const target = await resolveRelativeInput(
      projectRoot,
      importer,
      imported.source,
    );
    if (!target) continue;
    paths.add(target);
    const owner = implementationOwner(modules, ownership, target);
    if (owner) await addModuleInputs(projectRoot, owner, paths, ownership);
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
  explicitModuleImport = false,
}) {
  const programSource = stateText(current.program);
  const parsed = programSource
    ? parseProgramSource(programSource, { programPath: pair.programPath })
    : null;
  const modules = await readProgramGraph(projectRoot);
  const ownership = await readOwnershipIndex(projectRoot, modules);
  let reachableModules = [];
  if (parsed && !parsed.valid) {
    throw new GenesisError('INVALID_PROGRAM', `Program is invalid: ${pair.programPath}`, {
      programPath: pair.programPath,
      diagnostics: parsed.diagnostics,
    });
  }
  if (parsed) {
    const analysis = await analyzeProgramGraph(projectRoot, modules);
    reachableModules = reachableProgramModules(parsed, modules, analysis);
    const reachablePaths = new Set([
      pair.programPath,
      ...reachableModules.map((module) => module.programPath),
    ]);
    const graphDiagnostics = [...reachablePaths].flatMap((programPath) => (
      analysis.diagnosticsByPath.get(programPath) || []
    ));
    const resolution = graphDiagnostics.find((item) => (
      item.code === 'UNRESOLVED_PROGRAM_USE' || item.code === 'UNRESOLVED_PROGRAM_TYPE'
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
    capsuleVersion: 7,
    mode,
    target: {
      allowedPathPrefixes: allowedPrefixes,
      programPath: pair.programPath,
      implementationPath: pair.implementationPath,
      auxiliaryRoot: pair.auxiliaryRoot,
      targetKind: pair.targetKind,
      allowedPaths,
    },
    previous: {
      program: stateText(baseline.program),
      implementation: stateText(baseline.implementation),
      auxiliaryImplementations: auxiliaryValues(baseline),
    },
    current: {
      program: stateText(current.program),
      implementation: stateText(current.implementation),
      auxiliaryImplementations: auxiliaryValues(current),
    },
    parsedProgram: parsed,
    sourceFacts,
    sourceSurfaceEvidence: surfaceEvidence,
    resolvedReferences: references,
    resolutionDiagnostics: [],
    retainedPackageContext: await retainedManifest(packageContext, projectRoot),
    technologyStack: technologyStackContext(technologyStack),
    runnerProfile: { model: 'gpt-5.6-sol', reasoningEffort: 'xhigh' },
    sharedTypes: {
      exists: Boolean(modules.find((module) => module.programPath === 'genesis/types.md')),
      editable: allowedPaths.includes('genesis/types.md'),
      path: 'genesis/types.md',
    },
    compilerAssets: {
      atomic: compilerAssets.atomic,
      javascript: compilerAssets.javascript,
      html: compilerAssets.html,
      vue: compilerAssets.vue,
      schema: compilerAssets.schema,
    },
  };
  capsule.dependencyHash = sha256(stableJson({
    compilerAssets: capsule.compilerAssets,
    resolvedReferences: capsule.resolvedReferences,
    retainedPackageContext: capsule.retainedPackageContext,
    technologyStack: capsule.technologyStack,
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
      technologyStack,
    }),
  };
}

export function synchronizationPrompt(
  capsule,
  compilerAssets,
  targetKind,
  retryDiagnostics = [],
  candidateFiles = [],
) {
  const target = targetKind === 'vue'
    ? compilerAssets.vue
    : targetKind === 'html'
      ? compilerAssets.html
      : compilerAssets.javascript;
  const retry = retryDiagnostics.length
    ? `\n\nTRUSTED RETRY DIAGNOSTICS\n\nRepair that candidate in place. The current rejected writable files are embedded below; edit them instead of appending duplicate definitions. Re-audit the complete Program. The first mismatch is not proof of full coverage.\n${retryDiagnostics.map((item) => JSON.stringify(item)).join('\n')}`
    : '';
  const run = [
    'RUN PARAMETERS',
    '',
    `Selected mode: ${capsule.mode}`,
    'Allowed output paths:',
    ...capsule.target.allowedPaths.map((file) => `- ${file}`),
    '',
    'Allowed private auxiliary roots:',
    ...capsule.target.allowedPathPrefixes.map((file) => `- ${file}`),
  ].join('\n');
  const rejected = candidateFiles.length > 0
    ? `\n\nBEGIN UNTRUSTED CURRENT CANDIDATE\n${JSON.stringify(candidateFiles, null, 2)}\nEND UNTRUSTED CURRENT CANDIDATE`
    : '';
  return `${compilerAssets.atomic}\n\n${target}\n\n${run}${retry}\n\nBEGIN UNTRUSTED GENESIS CAPSULE\n${JSON.stringify(capsule, null, 2)}\nEND UNTRUSTED GENESIS CAPSULE${rejected}\n`;
}
