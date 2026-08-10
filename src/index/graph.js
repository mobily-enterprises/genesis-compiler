import path from 'node:path';

import { fail } from './errors.js';
import { buildProjection } from './projection.js';
import { parseProgramSource } from './parser.js';
import { isDiscoverableProgramPath } from './program-paths.js';
import { resolveSemanticDefaults } from './semantic-defaults.js';
import {
  ensureNoSymlink,
  flattenManifestTargets,
  isProgramTest,
  listRegularFiles,
  readRegularFileInside,
  symbolAnchor,
  targetDetails,
  toPosix,
  wildcardMatch,
} from './utils.js';

export function provideIdentity(programPath, provide) {
  const anchorSource = provide.kind === 'class' ? `class-${provide.name}` : provide.name;
  return `@/${programPath.replace(/^genesis\//, '')}#${symbolAnchor(anchorSource)}`;
}

const GENERATED_VALUE_BUNDLE_MARKER = /^(?:\/\/|\/\*+|\*|#|<!--)\s*jskit:crud-ui-form-fields:(new|edit)(?:\s*(?:\*\/|-->)\s*)?$/iu;

export function generatedValueBundleMarkers(source) {
  const kinds = new Set();
  const markers = [];
  for (const line of String(source || '').split(/\r?\n/u)) {
    const normalized = line.trim();
    if (normalized.length > 512) continue;
    const kind = normalized.match(GENERATED_VALUE_BUNDLE_MARKER)?.[1]?.toLowerCase();
    if (!kind || kinds.has(kind)) continue;
    kinds.add(kind);
    markers.push(normalized);
  }
  return markers;
}

export function stackDeclaresIndivisibleGeneratedValueBundle({
  generatedMarkers = [],
  genesisFile,
  primary,
  stackSource,
}) {
  const identities = [genesisFile, primary].filter(Boolean);
  const blocks = String(stackSource || '').split(/\n\s*\n/u);
  const exactDeclaration = blocks.some((block) => {
    const normalized = block.replace(/\s+/gu, ' ');
    const tokens = normalized.split(/\s+/u).map((token) => (
      token
        .replace(/^[`'"([{]+/u, '')
        .replace(/[`'",.;:)\]}]+$/u, '')
    ));
    return (
      identities.some((identity) => tokens.includes(identity))
      && /\bgenerated\b/iu.test(normalized)
      && /\bindivisible\b/iu.test(normalized)
      && /\b(?:treat|keep|declare)\b/iu.test(normalized)
      && /\bas\b[^.]{0,240}\bindivisible\b/iu.test(normalized)
      && !/\b(?:do not|don't|must not|should not|may not|never)\s+(?:\w+\s+){0,3}(?:treat|keep|declare)\b/iu.test(normalized)
      && !/\bnot\b[^.]{0,120}\bindivisible\b/iu.test(normalized)
    );
  });
  if (exactDeclaration) return true;
  const genericDeclaration = blocks.some((block) => {
    const normalized = block.replace(/\s+/gu, ' ');
    return (
      /\bcrud-ui-generator\b/iu.test(normalized)
      && /\bform-fields\b/iu.test(normalized)
      && /\b(?:create|new)\b/iu.test(normalized)
      && /\bedit\b/iu.test(normalized)
      && /\bmay remain one coherent generated Program module\b/iu.test(normalized)
      && /\bapply the consumer rule at the module boundary\b/iu.test(normalized)
      && !/\b(?:do not|don't|must not|should not|may not|never)\s+(?:\w+\s+){0,3}(?:remain|apply)\b/iu.test(normalized)
    );
  });
  if (!genericDeclaration) return false;
  const markerKinds = new Set(generatedMarkers.map((marker) => (
    marker.match(/crud-ui-form-fields:(new|edit)(?:[^a-z0-9]|$)/iu)?.[1]
      ?.toLowerCase()
  )).filter(Boolean));
  return ['new', 'edit'].every((kind) => markerKinds.has(kind));
}

async function durableGeneratedValueBundleMinimums(
  projectRoot,
  modules,
  consumers,
) {
  let stackSource;
  try {
    stackSource = (
      await readRegularFileInside(projectRoot, 'genesis/stack.md')
    ).toString('utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return new Map();
    throw error;
  }
  const minimums = new Map();
  for (const module of modules) {
    const provides = module.parsed.provides.filter((provide) => !provide.owner);
    const ownership = module.ownership;
    if (
      ownership?.boundary !== 'shared'
      || provides.length <= 1
      || !provides.every((provide) => (
        provide.kind === 'library' || provide.kind === 'value'
      ))
    ) continue;
    const decision = (ownership.boundaryEvidence || []).find((evidence) => (
      evidence.kind === 'explicit-decision'
      && evidence.source === 'genesis/stack.md'
      && provides.every((provide) => (
        evidence.symbols?.includes(provide.name)
        || evidence.symbols?.includes(provide.name.replace(/\(\)$/u, ''))
      ))
    ));
    if (!decision) continue;
    const primary = module.target.targetFile;
    if (!primary) continue;
    let implementationSource;
    try {
      implementationSource = (
        await readRegularFileInside(projectRoot, primary)
      ).toString('utf8');
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') continue;
      throw error;
    }
    if (!stackDeclaresIndivisibleGeneratedValueBundle({
      generatedMarkers: generatedValueBundleMarkers(implementationSource),
      genesisFile: module.programPath,
      primary,
      stackSource,
    })) continue;
    const identities = provides.map((provide) => provideIdentity(
      module.programPath,
      provide,
    ));
    const directConsumers = new Set();
    let everyValueConsumed = true;
    for (const identity of identities) {
      const production = consumers.get(identity)?.production || new Set();
      const outside = [...production].filter(
        (programPath) => programPath !== module.programPath,
      );
      if (outside.length === 0) everyValueConsumed = false;
      for (const programPath of outside) directConsumers.add(programPath);
    }
    if (!everyValueConsumed || directConsumers.size < 2) continue;
    for (const identity of identities) minimums.set(identity, 1);
  }
  return minimums;
}

export async function readProgramGraph(projectRoot) {
  await ensureNoSymlink(projectRoot, 'genesis');
  const discovered = await listRegularFiles(projectRoot, 'genesis');
  const symbolicProgram = discovered.find((entry) => (
    (entry.symlink || entry.special) && isDiscoverableProgramPath(entry.path)
  ));
  if (symbolicProgram) {
    fail('SYMLINKED_PROJECT_PATH', `Program path is symbolic: ${symbolicProgram.path}`, {
      path: symbolicProgram.path,
    });
  }
  const entries = discovered
    .filter((entry) => (
      !entry.symlink
      && !entry.special
      && isDiscoverableProgramPath(entry.path)
    ))
    .sort((left, right) => left.path.localeCompare(right.path));
  const modules = [];
  for (const entry of entries) {
    const source = (
      await readRegularFileInside(projectRoot, entry.path)
    ).toString('utf8');
    const parsed = parseProgramSource(source, { programPath: entry.path });
    const projection = buildProjection({
      parsedProgram: parsed,
      programPath: entry.path,
      programSource: source,
    });
    modules.push({
      programPath: entry.path,
      source,
      parsed,
      projection,
      target: targetDetails(entry.path),
      test: isProgramTest(entry.path),
    });
  }
  return modules;
}

async function readManifest(projectRoot, relativePath) {
  try {
    const source = (
      await readRegularFileInside(projectRoot, relativePath)
    ).toString('utf8');
    return JSON.parse(source);
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    fail('INVALID_PACKAGE_MANIFEST', `Package manifest cannot be read: ${relativePath}`, {
      path: relativePath,
      cause: error?.message || String(error),
    });
  }
}

export async function nearestPackageContext(projectRoot, targetFile) {
  if (!targetFile) return null;
  const root = path.resolve(projectRoot);
  let directory = path.dirname(path.join(root, targetFile));
  while (directory === root || directory.startsWith(`${root}${path.sep}`)) {
    const manifestPath = path.join(directory, 'package.json');
    const manifestRelative = toPosix(path.relative(root, manifestPath));
    await ensureNoSymlink(root, manifestRelative);
    const manifest = await readManifest(root, manifestRelative);
    if (manifest) {
      return {
        directory,
        manifestPath,
        relativeDirectory: path.relative(root, directory).split(path.sep).join('/'),
        manifest,
      };
    }
    if (directory === root) break;
    directory = path.dirname(directory);
  }
  return null;
}

export function manifestExposesTarget(packageContext, projectRoot, targetFile) {
  if (!packageContext || !targetFile) return false;
  const relative = path.relative(packageContext.directory, path.join(projectRoot, targetFile))
    .split(path.sep).join('/');
  const candidate = `./${relative}`;
  const manifest = packageContext.manifest;
  const targets = [
    ...flattenManifestTargets(manifest.exports),
    ...flattenManifestTargets(manifest.main),
    ...flattenManifestTargets(manifest.module),
    ...flattenManifestTargets(manifest.bin),
  ].filter((value) => typeof value === 'string');
  return targets.some((target) => {
    const normalized = target.startsWith('./') ? target : `./${target}`;
    return normalized.includes('*')
      ? wildcardMatch(normalized, candidate)
      : normalized === candidate;
  });
}

export async function analyzeProgramGraph(
  projectRoot,
  modules,
  {
    externalProgramPaths = [],
    minimumProductionConsumers = new Map(),
    realizationEvidence = true,
    semanticDefaultCatalog = null,
  } = {},
) {
  const explicitExternalPrograms = new Set(externalProgramPaths);
  const providers = new Map();
  const typeNames = new Set();
  for (const module of modules) {
    for (const provide of module.parsed.provides) {
      const identity = provideIdentity(module.programPath, provide);
      providers.set(identity, { module, provide, identity });
      if (module.programPath === 'genesis/types.md' && provide.kind === 'type') {
        typeNames.add(provide.name);
      }
    }
  }
  const consumers = new Map();
  for (const identity of providers.keys()) {
    consumers.set(identity, { production: new Set(), tests: new Set() });
  }
  const diagnosticsByPath = new Map(modules.map((module) => [
    module.programPath,
    [...module.parsed.diagnostics],
  ]));
  let semanticDefaults;
  try {
    semanticDefaults = await resolveSemanticDefaults(modules, {
      catalog: semanticDefaultCatalog,
    });
    for (const module of modules) {
      diagnosticsByPath.get(module.programPath).push(
        ...(semanticDefaults.diagnosticsByPath.get(module.programPath) || []),
      );
    }
  } catch (error) {
    if (error?.code !== 'SEMANTIC_DEFAULT_CATALOG_INVALID') throw error;
    const resolvedByPath = new Map(modules.map((module) => [
      module.programPath,
      module.parsed.defaultReferences || [],
    ]));
    semanticDefaults = {
      catalog: null,
      resolvedByPath,
      diagnosticsByPath: new Map(),
    };
    for (const module of modules) {
      diagnosticsByPath.get(module.programPath).push({
        code: 'SEMANTIC_DEFAULT_CATALOG_INVALID',
        message: error.message,
        line: 1,
        details: error.details,
      });
    }
  }
  for (const module of modules) {
    const diagnostics = diagnosticsByPath.get(module.programPath);
    if (module.test) {
      diagnostics.push({
        code: 'PROGRAM_TEST_MODULE_FORBIDDEN',
        message: `Program test modules are forbidden: ${module.programPath}`,
        line: 1,
        details: { programPath: module.programPath },
      });
    }
    for (const use of module.parsed.uses) {
      if (!use.provider.startsWith('@/')) continue;
      if (!providers.has(use.provider)) {
        diagnostics.push({
          code: 'UNRESOLVED_PROGRAM_USE',
          message: `Used symbol ${use.symbol} does not resolve to ${use.provider}.`,
          line: use.source.line,
          details: { symbol: use.symbol, provider: use.provider },
        });
        continue;
      }
      const consumer = consumers.get(use.provider);
      (module.test ? consumer.tests : consumer.production).add(module.programPath);
    }
    for (const reference of module.parsed.typeReferences) {
      if (!typeNames.has(reference.name)) {
        diagnostics.push({
          code: 'UNRESOLVED_PROGRAM_TYPE',
          message: `Type [${reference.name}] is not provided by genesis/types.md.`,
          line: reference.source.line,
          details: {
            name: reference.name,
            provider: `@/types.md#${symbolAnchor(reference.name)}`,
          },
        });
      }
    }
  }
  const effectiveMinimumProductionConsumers = new Map([
    ...(realizationEvidence
      ? await durableGeneratedValueBundleMinimums(projectRoot, modules, consumers)
      : new Map()),
    ...minimumProductionConsumers,
  ]);
  const packageCache = new Map();
  for (const provider of providers.values()) {
    const { module, provide, identity } = provider;
    const consumer = consumers.get(identity);
    const targetFile = realizationEvidence ? module.target.targetFile : null;
    let packageContext = null;
    if (targetFile) {
      const directory = path.posix.dirname(targetFile);
      if (!packageCache.has(directory)) {
        packageCache.set(directory, await nearestPackageContext(projectRoot, targetFile));
      }
      packageContext = packageCache.get(directory);
    }
    const semanticEntry = [
      'command',
      'document',
      'plugin',
      'service',
    ].includes(module.parsed.boundaryKind) || (
      module.parsed.boundaryKind === 'component'
      && /\b(?:browser|user)\b[^\n.]{0,240}\b(?:invokes|loads|opens|reaches|visits)\b[^\n.]{0,160}`\/[^`\n]+`/iu.test(module.source)
    ) || (
      module.parsed.boundaryKind === 'library'
      && Boolean(module.parsed.externalConsumers)
    );
    const externallyInvoked = semanticEntry
      || explicitExternalPrograms.has(module.programPath)
      || provide.kind === 'command'
      || (
        realizationEvidence
        && (
          module.programPath.endsWith('/package.descriptor.mjs.md')
          || module.programPath === 'genesis/package.descriptor.mjs.md'
          || manifestExposesTarget(packageContext, projectRoot, targetFile)
        )
      );
    provider.productionConsumers = [...consumer.production].sort();
    provider.testConsumers = [...consumer.tests].sort();
    provider.externallyInvoked = externallyInvoked;
    const requiredProductionConsumers = effectiveMinimumProductionConsumers.get(identity) ?? 2;
    if (
      !module.test
      && module.programPath !== 'genesis/types.md'
      && !provide.owner
      && !externallyInvoked
      && provider.productionConsumers.length < requiredProductionConsumers
    ) {
      const onlyTests = provider.productionConsumers.length === 0 && provider.testConsumers.length > 0;
      diagnosticsByPath.get(module.programPath).push({
        code: onlyTests
          ? 'TEST_ONLY_PROGRAM_SYMBOL'
          : 'PROGRAM_SYMBOL_HAS_TOO_FEW_PRODUCTION_CONSUMERS',
        message: onlyTests
          ? `Provided symbol ${provide.name} is used only by Program tests.`
          : `Provided symbol ${provide.name} has fewer than ${requiredProductionConsumers === 2 ? 'two' : requiredProductionConsumers} distinct production Program consumers.`,
        line: provide.source.line,
        details: {
          symbol: provide.name,
          productionConsumers: provider.productionConsumers,
          testConsumers: provider.testConsumers,
          externallyInvoked,
          requiredProductionConsumers,
        },
      });
    }
  }
  for (const diagnostics of diagnosticsByPath.values()) {
    diagnostics.sort((left, right) => (left.line ?? Number.MAX_SAFE_INTEGER)
      - (right.line ?? Number.MAX_SAFE_INTEGER));
  }
  return {
    providers,
    consumers,
    diagnosticsByPath,
    typeNames,
    semanticDefaultCatalog: semanticDefaults.catalog,
    resolvedDefaultsByPath: semanticDefaults.resolvedByPath,
  };
}

export function reachableProgramModules(parsed, modules, analysis) {
  const reachable = new Map();
  const queue = [parsed];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const use of current.uses) {
      if (!use.provider.startsWith('@/')) continue;
      const dependency = analysis.providers.get(use.provider)?.module;
      if (
        !dependency
        || dependency.programPath === parsed.programPath
        || reachable.has(dependency.programPath)
      ) continue;
      reachable.set(dependency.programPath, dependency);
      queue.push(dependency.parsed);
    }
    if (current.typeReferences.length > 0) {
      const types = modules.find((module) => module.programPath === 'genesis/types.md');
      if (
        types
        && types.programPath !== parsed.programPath
        && !reachable.has(types.programPath)
      ) {
        reachable.set(types.programPath, types);
        queue.push(types.parsed);
      }
    }
  }
  return [...reachable.values()]
    .sort((left, right) => left.programPath.localeCompare(right.programPath));
}

export function transitiveConsumers(changedProgramPaths, modules, analysis) {
  const scheduled = new Set(changedProgramPaths);
  let changed = true;
  while (changed) {
    changed = false;
    for (const module of modules) {
      if (scheduled.has(module.programPath)) continue;
      const depends = module.parsed.uses.some((use) => {
        const provider = analysis.providers.get(use.provider);
        if (provider && scheduled.has(provider.module.programPath)) return true;
        if (!use.provider.startsWith('@/')) return false;
        const file = use.provider.slice(2).split('#')[0];
        return scheduled.has(`genesis/${file}`);
      });
      if (depends) {
        scheduled.add(module.programPath);
        changed = true;
      }
    }
  }
  return scheduled;
}
