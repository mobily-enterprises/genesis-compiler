import path from 'node:path';

import { fail } from './errors.js';
import { buildProjection } from './projection.js';
import { parseProgramSource } from './parser.js';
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

export async function readProgramGraph(projectRoot) {
  await ensureNoSymlink(projectRoot, 'genesis');
  const discovered = await listRegularFiles(projectRoot, 'genesis');
  const symbolicProgram = discovered.find((entry) => (
    (entry.symlink || entry.special) && entry.path.endsWith('.md')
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
      && entry.path.endsWith('.md')
      && entry.path !== 'genesis/stack.md'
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
  { externalProgramPaths = [] } = {},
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
  const packageCache = new Map();
  for (const provider of providers.values()) {
    const { module, provide, identity } = provider;
    const consumer = consumers.get(identity);
    const targetFile = module.target.targetFile;
    let packageContext = null;
    if (targetFile) {
      const directory = path.posix.dirname(targetFile);
      if (!packageCache.has(directory)) {
        packageCache.set(directory, await nearestPackageContext(projectRoot, targetFile));
      }
      packageContext = packageCache.get(directory);
    }
    const externallyInvoked = explicitExternalPrograms.has(module.programPath)
      || provide.kind === 'command'
      || module.programPath.endsWith('/package.descriptor.mjs.md')
      || module.programPath === 'genesis/package.descriptor.mjs.md'
      || manifestExposesTarget(packageContext, projectRoot, targetFile);
    provider.productionConsumers = [...consumer.production].sort();
    provider.testConsumers = [...consumer.tests].sort();
    provider.externallyInvoked = externallyInvoked;
    if (
      !module.test
      && module.programPath !== 'genesis/types.md'
      && !provide.owner
      && !externallyInvoked
      && provider.productionConsumers.length < 2
    ) {
      const onlyTests = provider.productionConsumers.length === 0 && provider.testConsumers.length > 0;
      diagnosticsByPath.get(module.programPath).push({
        code: onlyTests
          ? 'TEST_ONLY_PROGRAM_SYMBOL'
          : 'PROGRAM_SYMBOL_HAS_TOO_FEW_PRODUCTION_CONSUMERS',
        message: onlyTests
          ? `Provided symbol ${provide.name} is used only by Program tests.`
          : `Provided symbol ${provide.name} has fewer than two distinct production Program consumers.`,
        line: provide.source.line,
        details: {
          symbol: provide.name,
          productionConsumers: provider.productionConsumers,
          testConsumers: provider.testConsumers,
          externallyInvoked,
        },
      });
    }
  }
  for (const diagnostics of diagnosticsByPath.values()) {
    diagnostics.sort((left, right) => (left.line ?? Number.MAX_SAFE_INTEGER)
      - (right.line ?? Number.MAX_SAFE_INTEGER));
  }
  return { providers, consumers, diagnosticsByPath, typeNames };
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
