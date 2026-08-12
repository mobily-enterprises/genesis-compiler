import path from 'node:path';

import { parse as parseVueSfc, compileScript } from '@vue/compiler-sfc';
import { parse as parseVueTemplate } from '@vue/compiler-dom';

import { GenesisError, fail } from './errors.js';
import {
  directFileDocumentTargets,
  validateFileDocumentSource,
} from './file-document.js';
import {
  nearestPackageContext,
  provideIdentity,
  reachableProgramModules,
} from './graph.js';
import {
  matchingRouteBoundaryEvidence,
  matchingTransportBoundaryEvidence,
  ownershipAuxiliaryPaths,
  pairOwnsImplementationPath,
  readModuleOwnership,
} from './ownership.js';
import { assertEnvironmentDependency } from './execution-environments.js';
import { parseProgramSource } from './parser.js';
import { runProcess } from './process.js';
import { readTechnologyStack } from './stack.js';
import {
  analyzeJavaScriptSource,
  functionNode,
  parameterGroups,
  parseJavaScript,
} from './source.js';
import { analyzePythonSource } from './python.js';
import { readProjectIndex } from './project-index.js';
import {
  ensureNoSymlink,
  flattenManifestTargets,
  listRegularFiles,
  pathState,
  readRegularFileInside,
  targetDetails,
  wildcardMatch,
} from './utils.js';
import {
  targetAdapterById,
  targetAdapterOperation,
} from './target-adapters.js';

function expectedExports(parsed, programPath, externallyBound = new Set()) {
  if (
    parsed.provides.some((provide) => provide.kind === 'command')
    || programPath.endsWith('.html.md')
    || programPath.endsWith('.vue.md')
  ) return new Map();
  const expected = new Map();
  for (const provide of parsed.provides) {
    if (provide.owner || provide.kind === 'method') continue;
    const name = provide.name.replace(/\(\)$/, '');
    if (externallyBound.has(name)) continue;
    if (provide.kind === 'function') expected.set(name, provide);
    else if (
      provide.kind === 'class'
      || provide.kind === 'library'
      || provide.kind === 'value'
    ) expected.set(provide.name, provide);
  }
  return expected;
}

function resolveRelative(importer, specifier, files) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier));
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
  return attempts.find((candidate) => files.has(candidate)) || null;
}

function stringLiteralValues(ast) {
  const values = new Set();
  const visited = new Set();
  const visit = (node) => {
    if (!node || typeof node !== 'object' || visited.has(node)) return;
    visited.add(node);
    if (node.type === 'StringLiteral' || node.type === 'DirectiveLiteral') {
      values.add(node.value);
    }
    if (
      node.type === 'TemplateLiteral'
      && node.expressions.length === 0
      && node.quasis.length === 1
    ) {
      values.add(node.quasis[0].value.cooked ?? node.quasis[0].value.raw);
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue;
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
      } else visit(value);
    }
  };
  visit(ast);
  return values;
}

function inlineCodeValues(source) {
  return new Set(
    [...String(source || '').matchAll(/`([^`\n]+)`/gu)]
      .map((match) => match[1].trim())
      .filter(Boolean),
  );
}

export function stableServiceBindingToken(value) {
  return (
    /^(?:CONNECT|DELETE|GET|HEAD|OPTIONS|PATCH|POST|PUT|TRACE)\s+\/\S+$/u.test(value)
    || /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/iu.test(value)
    || /^[a-z][a-z0-9+.-]*:\/\/\S+$/iu.test(value)
  );
}

function identifierNames(ast) {
  const names = new Set();
  const visited = new Set();
  const visit = (node) => {
    if (!node || typeof node !== 'object' || visited.has(node)) return;
    visited.add(node);
    if (node.type === 'Identifier') names.add(node.name);
    for (const [key, value] of Object.entries(node)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue;
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
      } else visit(value);
    }
  };
  visit(ast);
  return names;
}

function programResourcePaths(source) {
  const paths = new Set();
  for (const code of source.matchAll(/`([^`\n]+)`/gu)) {
    const complete = code[1].trim();
    if (complete.startsWith('/')) paths.add(complete);
    for (const resource of code[1].matchAll(
      /\/[A-Za-z0-9][A-Za-z0-9._~!$&'()*+,;=:@%/-]*/gu,
    )) {
      paths.add(resource[0]);
    }
  }
  return paths;
}

function normalizedRouteResource(value) {
  return String(value)
    .trim()
    .split(/[?#]/u, 1)[0]
    .replace(/<[^>]+>/gu, ':')
    .replace(/\{[^}]+\}/gu, ':')
    .replace(/:[A-Za-z_][A-Za-z0-9_-]*/gu, ':')
    .replace(/\/$/u, '') || '/';
}

function routeResourcesEquivalent(left, right) {
  return normalizedRouteResource(left) === normalizedRouteResource(right);
}

function commandInteractionBinding(parsed, provider, ownedAnalyses) {
  if (provider?.provide.kind !== 'command') return null;
  const consumerPaths = programResourcePaths(parsed.source);
  const providerPaths = programResourcePaths(provider.module.parsed.source);
  const sharedPaths = [...consumerPaths]
    .filter((value) => providerPaths.has(value))
    .sort((left, right) => right.length - left.length || left.localeCompare(right));
  for (const resource of sharedPaths) {
    for (const [file, analysis] of ownedAnalyses) {
      if (stringLiteralValues(analysis.ast).has(resource)) {
        return { file, resource };
      }
    }
  }
  return null;
}

function documentInteractionBinding(
  parsed,
  provider,
  providerTarget,
  ownedAnalyses,
) {
  if (provider?.provide.kind !== 'document') return null;
  const documentName = path.posix.basename(providerTarget);
  const documentSymbol = provider.provide.name.replace(/\(\)$/, '');
  const described = [...parsed.source.matchAll(/`([^`\n]+)`/gu)]
    .some((match) => {
      if (match[1] === documentSymbol) return true;
      return match[1]
        .split(/[\s"'`()<>[\]{}]+/u)
        .map((value) => value.replace(/[.,;:!?]+$/u, ''))
        .some((value) => (
          value === documentName
          || value.endsWith(`/${documentName}`)
        ));
    });
  if (!described) return null;
  for (const [file, analysis] of ownedAnalyses) {
    const bound = [...stringLiteralValues(analysis.ast)].some((value) => (
      value === documentName || value.endsWith(`/${documentName}`)
    ));
    if (bound) return { file, documentName };
  }
  return null;
}

export async function realizationContainsResource(
  candidateRoot,
  ownership,
  resource,
  { allowImplicitHttpMethod = false } = {},
) {
  const http = String(resource).match(
    /^(CONNECT|DELETE|GET|HEAD|OPTIONS|PATCH|POST|PUT|TRACE)\s+(\/\S+)$/u,
  );
  const pathSegments = (value) => value
    .split(/[?#]/u, 1)[0]
    .split('/')
    .filter(Boolean)
    .map((segment) => (
      /^(?::[^/]+|\{[^}]+\}|\*[^/]*|<[^>]+>)$/u.test(segment)
        ? ':'
        : segment
    ));
  const containsSegments = (larger, smaller) => {
    if (smaller.length === 0 || smaller.length > larger.length) return false;
    for (let index = 0; index <= larger.length - smaller.length; index += 1) {
      if (smaller.every((segment, offset) => larger[index + offset] === segment)) {
        return true;
      }
    }
    return false;
  };
  const resourceSegments = http ? pathSegments(http[2]) : [];
  const exactPathResource = !http && String(resource).startsWith('/')
    ? String(resource).split(/[?#]/u, 1)[0]
    : null;
  const pathMatches = (candidate) => {
    if (!http || !candidate.startsWith('/') || candidate === '/') return false;
    const candidateSegments = pathSegments(candidate);
    if (
      candidateSegments.length === 0
      || !candidateSegments.some((segment) => segment !== ':')
    ) return false;
    return containsSegments(resourceSegments, candidateSegments)
      || containsSegments(candidateSegments, resourceSegments);
  };
  const sources = [];
  for (const entry of ownership?.value?.files || []) {
    let source;
    try {
      source = (
        await readRegularFileInside(
          candidateRoot,
          entry.path,
          'INVALID_IMPLEMENTATION',
        )
      ).toString('utf8');
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') continue;
      throw error;
    }
    const literals = /\.(?:cjs|js|mjs)$/u.test(entry.path)
      ? [...stringLiteralValues(
        analyzeJavaScriptSource(source, entry.path).ast,
      )]
      : [...source.matchAll(/(["'`])([^"'`\n]+)\1/gu)]
        .map((match) => match[2].trim());
    if (
      literals.includes(resource)
      || (
        exactPathResource
        && literals.some((literal) => (
          literal.startsWith('/')
          && literal.split(/[?#]/u, 1)[0] === exactPathResource
        ))
      )
    ) return entry.path;
    sources.push({
      path: entry.path,
      literals,
    });
  }
  if (!http) return null;
  if (
    !allowImplicitHttpMethod
    && !sources.some(({ literals }) => literals.includes(http[1]))
  ) return null;
  for (const entry of sources) {
    if (entry.literals.some(pathMatches)) return entry.path;
  }
  return null;
}

async function realizationContainsRouteResource(
  candidateRoot,
  ownership,
  resource,
) {
  const direct = await realizationContainsResource(
    candidateRoot,
    ownership,
    resource,
  );
  if (direct) return direct;
  const bases = (ownership?.value?.boundaryEvidence || [])
    .filter((entry) => entry.kind === 'route' && entry.resource)
    .map((entry) => entry.resource);
  for (const entry of ownership?.value?.files || []) {
    let source;
    try {
      source = (
        await readRegularFileInside(
          candidateRoot,
          entry.path,
          'INVALID_IMPLEMENTATION',
        )
      ).toString('utf8');
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') continue;
      throw error;
    }
    for (const match of source.matchAll(/(["'`])([^"'`\n]+)\1/gu)) {
      const value = match[2].trim().split(/[?#]/u, 1)[0];
      if (
        value.startsWith('/')
        && routeResourcesEquivalent(value, resource)
      ) return entry.path;
      if (!/^(?:\.\.?)(?:\/|$)/u.test(value)) continue;
      for (const base of bases) {
        const resolved = path.posix.normalize(path.posix.join(base, value));
        if (routeResourcesEquivalent(resolved, resource)) return entry.path;
      }
    }
  }
  return null;
}

async function externallyBoundServiceSymbols({
  analyses,
  candidateRoot,
  pair,
  parsed,
}) {
  const bound = new Set();
  if (parsed.boundaryKind !== 'service') return bound;
  const implementationLiterals = new Set();
  for (const analysis of analyses.values()) {
    for (const value of stringLiteralValues(analysis.ast)) {
      implementationLiterals.add(value);
    }
  }
  const ownership = await readModuleOwnership(candidateRoot, pair.programPath);
  for (const provide of parsed.provides) {
    if (provide.owner || provide.kind !== 'function') continue;
    const symbol = provide.name.replace(/\(\)$/u, '');
    const statedBindings = [...inlineCodeValues(provide.behavior)]
      .filter(stableServiceBindingToken);
    if (statedBindings.some((value) => implementationLiterals.has(value))) {
      bound.add(symbol);
      continue;
    }
    const evidence = (ownership?.value?.boundaryEvidence || []).filter((entry) => (
      entry.kind === 'transport-server'
      && entry.symbols?.some(
        (candidate) => candidate.replace(/\(\)$/u, '') === symbol,
      )
    ));
    for (const entry of evidence) {
      const matches = matchingTransportBoundaryEvidence({
        consumer: {
          boundaryEvidence: [{
            kind: 'transport-client',
            source: entry.source,
            symbols: [provide.name],
          }],
        },
        consumerSymbol: provide.name,
        provider: ownership,
        providerProvideId: provideIdentity(pair.programPath, provide),
        providerSymbol: provide.name,
      });
      if (
        entry.source
        && await realizationContainsResource(
          candidateRoot,
          ownership,
          matches.length === 1 ? matches[0].resource : entry.source,
        )
      ) {
        bound.add(symbol);
        break;
      }
    }
  }
  return bound;
}

async function transportInteractionBinding({
  candidateRoot,
  pair,
  provider,
  use,
}) {
  if (!provider?.module?.programPath) return null;
  const consumerOwnership = await readModuleOwnership(
    candidateRoot,
    pair.programPath,
  );
  const providerOwnership = await readModuleOwnership(
    candidateRoot,
    provider.module.programPath,
  );
  if (!consumerOwnership || !providerOwnership) return null;
  const consumerEnvironment = consumerOwnership.value.environment || 'project';
  const providerEnvironment = providerOwnership.value.environment || 'project';
  const dependency = assertEnvironmentDependency(
    await readTechnologyStack(candidateRoot),
    consumerEnvironment,
    providerEnvironment,
  );
  if (dependency.mode !== 'transport') return null;
  const matches = matchingTransportBoundaryEvidence({
    consumer: consumerOwnership,
    consumerSymbol: use.symbol,
    provider: providerOwnership,
    providerProvideId: use.provider,
    providerSymbol: provider.provide.name,
  });
  if (matches.length !== 1) {
    fail(
      'TRANSPORT_BINDING_MISSING',
      `Cross-environment Use ${use.symbol} has no unique reviewed transport binding.`,
      {
        consumer: pair.programPath,
        consumerEnvironment,
        provider: provider.module.programPath,
        providerEnvironment,
        symbol: use.symbol,
        providerSymbol: provider.provide.name,
        matches: matches.map((match) => match.resource),
      },
    );
  }
  const resource = matches[0].resource;
  const consumerFile = await realizationContainsResource(
    candidateRoot,
    consumerOwnership,
    resource,
    { allowImplicitHttpMethod: true },
  );
  const providerFile = await realizationContainsResource(
    candidateRoot,
    providerOwnership,
    resource,
  );
  if (!consumerFile || !providerFile) {
    fail(
      'TRANSPORT_BINDING_MISSING',
      `Reviewed transport resource ${resource} is absent from its bound realizations.`,
      {
        consumer: pair.programPath,
        consumerFile,
        provider: provider.module.programPath,
        providerFile,
        resource,
        symbol: use.symbol,
      },
    );
  }
  return {
    consumerFile,
    providerFile,
    resource,
  };
}

async function routeInteractionBinding({
  candidateRoot,
  pair,
  parsed,
  provider,
  use,
}) {
  if (
    provider?.provide.kind !== 'component'
    || !provider?.module?.programPath
  ) return null;
  const consumerOwnership = await readModuleOwnership(
    candidateRoot,
    pair.programPath,
  );
  const providerOwnership = await readModuleOwnership(
    candidateRoot,
    provider.module.programPath,
  );
  if (!consumerOwnership || !providerOwnership) return null;
  const consumerEnvironment = consumerOwnership.value.environment || 'project';
  const providerEnvironment = providerOwnership.value.environment || 'project';
  const dependency = assertEnvironmentDependency(
    await readTechnologyStack(candidateRoot),
    consumerEnvironment,
    providerEnvironment,
  );
  if (dependency.mode !== 'in-process') return null;
  const evidence = matchingRouteBoundaryEvidence({
    provider: providerOwnership,
    providerSymbol: provider.provide.name,
  });
  if (evidence.length === 0) return null;
  const consumerResources = programResourcePaths(parsed.source);
  const providerResources = programResourcePaths(provider.module.parsed.source);
  const matches = evidence.filter((entry) => (
    entry.resource
    && [...consumerResources].some(
      (resource) => routeResourcesEquivalent(resource, entry.resource),
    )
    && [...providerResources].some(
      (resource) => routeResourcesEquivalent(resource, entry.resource),
    )
  ));
  if (matches.length !== 1) {
    fail(
      'ROUTE_BINDING_MISSING',
      `Route Use ${use.symbol} has no unique reviewed route binding stated by both Program modules.`,
      {
        consumer: pair.programPath,
        provider: provider.module.programPath,
        symbol: use.symbol,
        providerSymbol: provider.provide.name,
        reviewedResources: evidence
          .map((entry) => entry.resource)
          .filter(Boolean),
        consumerResources: [...consumerResources].sort(),
        providerResources: [...providerResources].sort(),
      },
    );
  }
  const resource = matches[0].resource;
  let consumerFile = await realizationContainsRouteResource(
    candidateRoot,
    consumerOwnership,
    resource,
  );
  if (!consumerFile) {
    const consumerRouteEvidence = parsed.provides.flatMap((provide) => (
      matchingRouteBoundaryEvidence({
        provider: consumerOwnership,
        providerSymbol: provide.name,
      }).filter((entry) => entry.resource === resource)
    ));
    if (consumerRouteEvidence.length === 1) {
      consumerFile = consumerOwnership.value.files.find(
        (entry) => entry.role === 'primary',
      )?.path || null;
    }
  }
  if (!consumerFile) {
    fail(
      'ROUTE_BINDING_MISSING',
      `Reviewed route resource ${resource} is absent from the consumer realization.`,
      {
        consumer: pair.programPath,
        consumerFile,
        provider: provider.module.programPath,
        resource,
        symbol: use.symbol,
      },
    );
  }
  return {
    consumerFile,
    providerFile: provider.module.target.targetFile,
    resource,
  };
}

function literalBindsPath(value, importer, target) {
  if (value === target) return true;
  if (value.startsWith('/')) return value.slice(1) === target;
  if (/^[a-z][a-z0-9+.-]*:/iu.test(value)) return false;
  return path.posix.normalize(
    path.posix.join(path.posix.dirname(importer), value),
  ) === target;
}

async function candidateAuxiliaryPaths(
  candidateRoot,
  pair,
  explicitPaths = [],
  { includeOwnershipAuxiliaries = true } = {},
) {
  const files = new Set(explicitPaths);
  if (includeOwnershipAuxiliaries) {
    const ownership = await readModuleOwnership(candidateRoot, pair.programPath);
    for (const file of ownershipAuxiliaryPaths(ownership)) files.add(file);
  }
  await ensureNoSymlink(candidateRoot, pair.auxiliaryRoot, 'INVALID_IMPLEMENTATION');
  for (const entry of await listRegularFiles(candidateRoot, pair.auxiliaryRoot)) {
    if (entry.symlink || entry.special) {
      fail('INVALID_IMPLEMENTATION', `Owned implementation contains a non-regular path: ${entry.path}`, {
        path: entry.path,
      });
    }
    files.add(entry.path);
  }
  for (const file of files) {
    await ensureNoSymlink(candidateRoot, file, 'INVALID_IMPLEMENTATION');
    const state = await pathState(path.join(candidateRoot, file), false);
    if (!state.exists || state.symlink || state.special) {
      fail('INVALID_IMPLEMENTATION', `Owned auxiliary implementation is missing or invalid: ${file}`, {
        path: file,
        genesisFile: pair.programPath,
      });
    }
  }
  return [...files].sort();
}

function explicitProviderAuxiliaries(provider, providerAuxiliaryPaths) {
  if (!provider?.module?.programPath) return [];
  const value = providerAuxiliaryPaths instanceof Map
    ? providerAuxiliaryPaths.get(provider.module.programPath)
    : providerAuxiliaryPaths?.[provider.module.programPath];
  return Array.isArray(value) ? value : [];
}

async function providerOwnedImplementationPaths(
  candidateRoot,
  provider,
  providerTarget,
  providerAuxiliaryPaths,
) {
  const ownership = provider?.module?.programPath
    ? await readModuleOwnership(candidateRoot, provider.module.programPath)
    : null;
  const auxiliaryPaths = [
    ...ownershipAuxiliaryPaths(ownership),
    ...explicitProviderAuxiliaries(provider, providerAuxiliaryPaths),
  ];
  return [...new Set([providerTarget, ...auxiliaryPaths])];
}

async function providerOwnsPredicate(
  candidateRoot,
  provider,
  providerTarget,
  providerAuxiliaryPaths,
) {
  const ownedPaths = await providerOwnedImplementationPaths(
    candidateRoot,
    provider,
    providerTarget,
    providerAuxiliaryPaths,
  );
  const explicitPaths = ownedPaths.filter((file) => file !== providerTarget);
  const ownership = provider?.module?.programPath
    ? await readModuleOwnership(candidateRoot, provider.module.programPath)
    : null;
  return (file) => pairOwnsImplementationPath(
    {
      implementationPath: providerTarget,
      auxiliaryRoot: provider?.module?.target?.auxiliaryRoot,
    },
    file,
    explicitPaths,
    { includeConventionalRoot: !ownership && explicitPaths.length === 0 },
  );
}

async function declarativeProgramBinding({
  candidateRoot,
  allFiles,
  analyses,
  ownedAnalyses,
  parsed,
  provider,
  providerAuxiliaryPaths,
  providerTarget,
  requestedSymbol,
}) {
  const providerPaths = await providerOwnedImplementationPaths(
    candidateRoot,
    provider,
    providerTarget,
    providerAuxiliaryPaths,
  );
  const providerOwns = await providerOwnsPredicate(
    candidateRoot,
    provider,
    providerTarget,
    providerAuxiliaryPaths,
  );
  const serviceBindings = new Set();
  if (provider?.module?.parsed?.boundaryKind === 'service') {
    const providerAnalyses = new Map();
    for (const file of providerPaths) {
      if (!/\.(?:cjs|js|mjs)$/u.test(file)) continue;
      const source = allFiles.get(file) ?? (
        await readRegularFileInside(candidateRoot, file, 'INVALID_IMPLEMENTATION')
      ).toString('utf8');
      providerAnalyses.set(file, analyses.get(file) || analyzeJavaScriptSource(source, file));
    }
    for (const symbol of await externallyBoundServiceSymbols({
      analyses: providerAnalyses,
      candidateRoot,
      pair: { programPath: provider.module.programPath },
      parsed: provider.module.parsed,
    })) serviceBindings.add(symbol);
  }
  const exportSubpaths = async (importer, target) => {
    if (parsed.boundaryKind !== 'plugin') return [];
    const packageContext = await nearestPackageContext(candidateRoot, importer);
    if (!packageContext) return [];
    const relativeTarget = path.relative(
      packageContext.directory,
      path.join(candidateRoot, target),
    ).split(path.sep).join('/');
    if (relativeTarget.startsWith('../')) return [];
    const candidate = `./${relativeTarget}`;
    const exportsValue = packageContext.manifest.exports;
    if (!exportsValue || typeof exportsValue !== 'object' || Array.isArray(exportsValue)) {
      return [];
    }
    const subpaths = [];
    for (const [subpath, mapping] of Object.entries(exportsValue)) {
      if (!subpath.startsWith('.') || subpath === '.') continue;
      const targets = flattenManifestTargets(mapping)
        .filter((value) => typeof value === 'string');
      for (const rawTarget of targets) {
        const normalizedTarget = rawTarget.startsWith('./') ? rawTarget : `./${rawTarget}`;
        if (!wildcardMatch(normalizedTarget, candidate)) continue;
        if (!subpath.includes('*')) {
          subpaths.push(subpath);
          break;
        }
        const marker = normalizedTarget.indexOf('*');
        if (marker === -1) continue;
        const prefix = normalizedTarget.slice(0, marker);
        const suffix = normalizedTarget.slice(marker + 1);
        const wildcard = candidate.slice(
          prefix.length,
          suffix ? candidate.length - suffix.length : candidate.length,
        );
        subpaths.push(subpath.replace('*', wildcard));
        break;
      }
    }
    return subpaths;
  };
  for (const target of providerPaths) {
    if (!/\.(?:cjs|js|mjs)$/u.test(target)) continue;
    const serviceOperation = target === providerTarget
      && serviceBindings.has(requestedSymbol);
    const directExport = await resolveExport(
      candidateRoot,
      allFiles,
      analyses,
      target,
      requestedSymbol,
      new Set(),
      providerOwns,
    );
    if (!directExport && !serviceOperation) continue;
    for (const [importer, analysis] of ownedAnalyses) {
      const literals = stringLiteralValues(analysis.ast);
      if (
        parsed.boundaryKind === 'plugin'
        && serviceOperation
        && [...literals].some((value) => literalBindsPath(value, importer, target))
      ) {
        return { importer, target, serviceOperation: requestedSymbol };
      }
      if (
        directExport
        && literals.has(requestedSymbol)
        && [...literals].some((value) => literalBindsPath(value, importer, target))
      ) {
        return { importer, target };
      }
      const subpath = (await exportSubpaths(importer, target))
        .find((value) => literals.has(value));
      if (subpath) return { importer, target, subpath };
    }
  }
  return null;
}

async function candidateSources(
  candidateRoot,
  pair,
  explicitAuxiliaryPaths = [],
  includeOwnershipAuxiliaries = true,
) {
  const files = new Map();
  await ensureNoSymlink(candidateRoot, pair.implementationPath, 'INVALID_IMPLEMENTATION');
  const primary = (
    await readRegularFileInside(
      candidateRoot,
      pair.implementationPath,
      'INVALID_IMPLEMENTATION',
    )
  ).toString('utf8');
  files.set(pair.implementationPath, primary);
  for (const file of await candidateAuxiliaryPaths(
    candidateRoot,
    pair,
    explicitAuxiliaryPaths,
    { includeOwnershipAuxiliaries },
  )) {
    if (/\.(?:cjs|js|mjs|json|py)$/.test(file)) {
      files.set(
        file,
        (
          await readRegularFileInside(
            candidateRoot,
            file,
            'INVALID_IMPLEMENTATION',
          )
        ).toString('utf8'),
      );
    }
  }
  return files;
}

async function resolveExport(
  candidateRoot,
  files,
  analyses,
  file,
  exportedName,
  seen = new Set(),
  permits = () => true,
) {
  if (!permits(file)) return null;
  const key = `${file}\0${exportedName}`;
  if (seen.has(key)) return null;
  seen.add(key);
  let analysis = analyses.get(file);
  if (!analysis) {
    if (!/\.(?:cjs|js|mjs)$/.test(file)) return null;
    const source = files.get(file) ?? (
      await readRegularFileInside(candidateRoot, file, 'INVALID_IMPLEMENTATION')
    ).toString('utf8');
    analysis = analyzeJavaScriptSource(source, file);
    analyses.set(file, analysis);
  }
  const value = analysis?.exports.get(exportedName);
  if (!value) {
    if (exportedName === 'default') return null;
    const forwarders = analysis.ast.program.body.filter((statement) => (
      statement.type === 'ExportAllDeclaration'
      && typeof statement.source?.value === 'string'
      && statement.source.value.startsWith('.')
    ));
    for (const forwarder of forwarders) {
      const target = resolveRelative(file, forwarder.source.value, files);
      if (!target || !permits(target)) continue;
      const resolved = await resolveExport(
        candidateRoot,
        files,
        analyses,
        target,
        exportedName,
        seen,
        permits,
      );
      if (resolved) return resolved;
    }
    return null;
  }
  if (value.source) {
    if (!value.source.startsWith('.')) return value;
    const target = resolveRelative(file, value.source, files);
    if (!target || !permits(target)) return null;
    if (value.imported === '*') return value;
    return resolveExport(
      candidateRoot,
      files,
      analyses,
      target,
      value.imported || value.local,
      seen,
      permits,
    );
  }
  if (value.node?.type === 'ImportedBinding' && value.node.source.startsWith('.')) {
    const target = resolveRelative(file, value.node.source, files);
    if (!target || !permits(target)) return null;
    return resolveExport(
      candidateRoot,
      files,
      analyses,
      target,
      value.node.imported,
      seen,
      permits,
    );
  }
  return value;
}

async function effectiveExportNames(
  candidateRoot,
  files,
  analyses,
  file,
  seen = new Set(),
  permits = () => true,
) {
  if (!permits(file) || seen.has(file)) return new Set();
  seen.add(file);
  let analysis = analyses.get(file);
  if (!analysis) {
    if (!/\.(?:cjs|js|mjs)$/.test(file)) return new Set();
    const source = files.get(file) ?? (
      await readRegularFileInside(candidateRoot, file, 'INVALID_IMPLEMENTATION')
    ).toString('utf8');
    analysis = analyzeJavaScriptSource(source, file);
    analyses.set(file, analysis);
  }
  const names = new Set(
    [...analysis.exports.keys()].filter((name) => name !== '*'),
  );
  const forwarders = analysis.ast.program.body.filter((statement) => (
    statement.type === 'ExportAllDeclaration'
    && typeof statement.source?.value === 'string'
  ));
  for (const forwarder of forwarders) {
    if (!forwarder.source.value.startsWith('.')) {
      names.add('*');
      continue;
    }
    const target = resolveRelative(file, forwarder.source.value, files);
    if (!target || !permits(target)) continue;
    const forwarded = await effectiveExportNames(
      candidateRoot,
      files,
      analyses,
      target,
      seen,
      permits,
    );
    for (const name of forwarded) {
      if (name !== 'default') names.add(name);
    }
  }
  return names;
}

function expectedParameterGroups(provide) {
  return provide.parameters.map((parameter) => (
    parameter.fields?.length
      ? {
        kind: 'object',
        fields: parameter.fields.map((field) => field.name),
        optional: /\boptional\b|defaulting to/i.test(parameter.description),
      }
      : {
        kind: 'positional',
        name: parameter.name,
        optional: /\boptional\b|defaulting to/i.test(parameter.description),
      }
  ));
}

function validateGroups(symbol, provide, actual) {
  const expected = expectedParameterGroups(provide);
  const compatible = actual
    && actual.length === expected.length
    && expected.every((group, index) => {
      const observed = actual[index];
      if (group.optional !== observed.optional) return false;
      if (
        group.kind === 'object'
        && observed.kind === 'positional'
        && !observed.rest
      ) {
        return true;
      }
      if (group.kind !== observed.kind) return false;
      if (group.kind === 'positional') return group.name === observed.name && !observed.rest;
      return group.fields.length === observed.fields.length
        && [...group.fields].sort().every(
          (field, fieldIndex) => field === [...observed.fields].sort()[fieldIndex],
        )
        && !observed.rest;
    });
  if (!compatible) {
    fail(
      'PAIR_SURFACE_MISMATCH',
      `Program provides ${provide.name} with a different argument grouping than implementation export ${symbol}.`,
      { symbol, expected, actual },
    );
  }
}

async function validateJavaScript(
  candidateRoot,
  pair,
  parsed,
  programAnalysis,
  explicitAuxiliaryPaths,
  providerAuxiliaryPaths,
  includeOwnershipAuxiliaries,
) {
  const files = await candidateSources(
    candidateRoot,
    pair,
    explicitAuxiliaryPaths,
    includeOwnershipAuxiliaries,
  );
  const selectedFilePaths = new Set(files.keys());
  const analyses = new Map();
  for (const [file, source] of files) {
    if (file.endsWith('.json')) {
      try {
        JSON.parse(source);
      } catch (error) {
        fail('INVALID_IMPLEMENTATION', `Retained JSON target is invalid: ${file}`, {
          file,
          cause: error.message,
        });
      }
    } else analyses.set(file, analyzeJavaScriptSource(source, file));
  }
  const selectedOwns = (file) => pairOwnsImplementationPath(
    pair,
    file,
    explicitAuxiliaryPaths,
  );
  const declaredProviderPaths = new Set();
  for (const use of parsed.uses) {
    if (!use.provider.startsWith('@/')) continue;
    const provider = programAnalysis?.providers.get(use.provider);
    const providerTarget = provider?.module.target.targetFile;
    if (!providerTarget) continue;
    const owned = await providerOwnedImplementationPaths(
      candidateRoot,
      provider,
      providerTarget,
      providerAuxiliaryPaths,
    );
    for (const file of owned) {
      declaredProviderPaths.add(file);
      if (!files.has(file)) files.set(file, null);
    }
  }
  const surfaceOwns = (file) => (
    selectedOwns(file) || declaredProviderPaths.has(file)
  );
  const serviceBindings = await externallyBoundServiceSymbols({
    analyses,
    candidateRoot,
    pair,
    parsed,
  });
  const expected = expectedExports(parsed, pair.programPath, serviceBindings);
  const actualNames = [...await effectiveExportNames(
    candidateRoot,
    files,
    analyses,
    pair.implementationPath,
    new Set(),
    surfaceOwns,
  )].sort();
  for (const [symbol, provide] of expected) {
    const value = await resolveExport(
      candidateRoot,
      files,
      analyses,
      pair.implementationPath,
      symbol,
      new Set(),
      surfaceOwns,
    );
    if (!value) {
      fail(
        'PAIR_SURFACE_MISMATCH',
        `Program provides ${provide.name}, but implementation does not export it`,
        { symbol, expected: { exported: true, kind: provide.kind }, actual: { exported: false } },
      );
    }
    if (provide.kind === 'function') {
      const callable = functionNode(value.node);
      if (!callable) {
        fail(
          'PAIR_SURFACE_MISMATCH',
          `Program provides callable ${provide.name}, but implementation export ${symbol} is not callable.`,
          { symbol, expected: { callable: true }, actual: { callable: false } },
        );
      }
      validateGroups(symbol, provide, parameterGroups(callable));
    }
    if (provide.kind === 'class' && value.node?.type !== 'ClassDeclaration' && value.node?.type !== 'ClassExpression') {
      fail(
        'PAIR_SURFACE_MISMATCH',
        `Program provides class ${provide.name}, but implementation export ${symbol} is not a class.`,
        { symbol, expected: { kind: 'class' }, actual: { kind: value.node?.type || 'unknown' } },
      );
    }
    if (provide.kind === 'class') {
      const expectedMembers = new Map(
        parsed.provides
          .filter((member) => member.owner === provide.name && member.kind === 'method')
          .map((member) => [
            `${member.memberKind}:${
              member.memberKind === 'constructor'
                ? 'constructor'
                : member.name.replace(/\(\)$/, '')
            }`,
            member,
          ]),
      );
      const observedMembers = new Map();
      for (const member of value.node.body.body) {
        if (!['ClassMethod', 'ClassPrivateMethod'].includes(member.type)) continue;
        const name = member.kind === 'constructor'
          ? 'constructor'
          : member.key.name || member.key.value;
        if (member.type === 'ClassPrivateMethod' || String(name).startsWith('_')) continue;
        const memberKind = member.kind === 'constructor'
          ? 'constructor'
          : member.static ? 'static' : 'instance';
        observedMembers.set(`${memberKind}:${name}`, member);
      }
      for (const [memberIdentity, memberProvide] of expectedMembers) {
        const observed = observedMembers.get(memberIdentity);
        if (!observed) {
          if (
            memberProvide.memberKind === 'constructor'
            && expectedParameterGroups(memberProvide).length === 0
          ) {
            continue;
          }
          fail(
            'PAIR_SURFACE_MISMATCH',
            `Program provides ${provide.name}.${memberProvide.name}, but implementation does not define it.`,
            {
              owner: provide.name,
              symbol: memberProvide.name,
              expected: { memberKind: memberProvide.memberKind },
              actual: { present: false },
            },
          );
        }
        const actualKind = observed.kind === 'constructor'
          ? 'constructor'
          : observed.static ? 'static' : 'instance';
        if (observed.kind !== 'constructor' && observed.kind !== 'method') {
          fail(
            'PAIR_SURFACE_MISMATCH',
            `Program provides callable ${provide.name}.${memberProvide.name}, but implementation defines a ${observed.kind}.`,
            {
              owner: provide.name,
              symbol: memberProvide.name,
              expected: { callable: true },
              actual: { callable: false, kind: observed.kind },
            },
          );
        }
        if (actualKind !== memberProvide.memberKind) {
          fail(
            'PAIR_SURFACE_MISMATCH',
            `Program provides ${provide.name}.${memberProvide.name} as ${memberProvide.memberKind}, but implementation defines it as ${actualKind}.`,
            {
              owner: provide.name,
              symbol: memberProvide.name,
              expected: { memberKind: memberProvide.memberKind },
              actual: { memberKind: actualKind },
            },
          );
        }
        validateGroups(`${provide.name}.${memberProvide.name}`, memberProvide, parameterGroups(observed));
      }
      for (const memberIdentity of observedMembers.keys()) {
        if (!expectedMembers.has(memberIdentity)) {
          const name = memberIdentity.slice(memberIdentity.indexOf(':') + 1);
          fail(
            'PAIR_SURFACE_MISMATCH',
            `Implementation class ${provide.name} exposes ${name}, but Program does not provide it.`,
            {
              owner: provide.name,
              symbol: name,
              expected: { present: false },
              actual: { present: true },
            },
          );
        }
      }
    }
  }
  for (const name of parsed.boundaryKind === 'service' ? [] : actualNames) {
    if (!expected.has(name) && !expected.has('*')) {
      fail(
        'PAIR_SURFACE_MISMATCH',
        `Implementation exports ${name}, but Program does not provide it.`,
        { symbol: name, expected: { exported: false }, actual: { exported: true } },
      );
    }
  }
  const allFiles = new Map(files);
  for (const entry of await listRegularFiles(candidateRoot)) {
    if (!entry.symlink && !entry.special && !allFiles.has(entry.path)) {
      allFiles.set(entry.path, null);
    }
  }
  const declaredExternalTargets = new Set();
  for (const use of parsed.uses) {
    if (use.provider.startsWith('asset:')) {
      declaredExternalTargets.add(use.provider.slice('asset:'.length));
    } else if (use.provider.startsWith('@/')) {
      const provider = programAnalysis?.providers.get(use.provider);
      if (provider?.module.target.targetFile) {
        declaredExternalTargets.add(provider.module.target.targetFile);
      }
    }
  }
  const ownedAnalyses = [...analyses.entries()]
    .filter(([file]) => selectedFilePaths.has(file));
  for (const [importer, analysis] of ownedAnalyses) {
    for (const imported of analysis.imports) {
      if (!imported.source.startsWith('.')) continue;
      const target = resolveRelative(importer, imported.source, allFiles);
      if (!target) {
        fail('INVALID_IMPLEMENTATION', `Relative import ${imported.source} from ${importer} is unresolved.`, {
          importer,
          specifier: imported.source,
          intendedProvider: path.posix.normalize(path.posix.join(path.posix.dirname(importer), imported.source)),
        });
      }
      if (selectedOwns(importer) && !selectedOwns(target) && !declaredExternalTargets.has(target)) {
        fail(
          'INVALID_IMPLEMENTATION',
          `Relative import ${imported.source} from ${importer} leaves the owned module without a matching Program Use.`,
          {
            importer,
            specifier: imported.source,
            intendedProvider: target,
          },
        );
      }
      if (target.endsWith('.json')) {
        const source = allFiles.get(target) ?? (
          await readRegularFileInside(candidateRoot, target, 'INVALID_IMPLEMENTATION')
        ).toString('utf8');
        try {
          JSON.parse(source);
        } catch (error) {
          fail('INVALID_IMPLEMENTATION', `Relative JSON import from ${importer} is invalid: ${target}`, {
            importer,
            specifier: imported.source,
            intendedProvider: target,
            cause: error.message,
          });
        }
        for (const name of imported.names) {
          if (name.imported !== 'default' && name.imported !== '*') {
            fail('INVALID_IMPLEMENTATION', `JSON target ${target} does not export named symbol ${name.imported}.`, {
              importer,
              requestedSymbol: name.imported,
              intendedProvider: target,
            });
          }
        }
        continue;
      }
      if (target.endsWith('.vue')) {
        const source = (
          await readRegularFileInside(candidateRoot, target, 'INVALID_IMPLEMENTATION')
        ).toString('utf8');
        const parsedComponent = parseVueSfc(source, { filename: target });
        if (parsedComponent.errors.length) {
          fail('INVALID_IMPLEMENTATION', `Imported Vue component is malformed: ${target}`, {
            importer,
            specifier: imported.source,
            intendedProvider: target,
            errors: parsedComponent.errors.map(String),
          });
        }
        for (const name of imported.names) {
          if (name.imported !== 'default' && name.imported !== '*') {
            fail(
              'INVALID_IMPLEMENTATION',
              `Vue component ${target} does not export named symbol ${name.imported}.`,
              {
                importer,
                requestedSymbol: name.imported,
                specifier: imported.source,
                intendedProvider: target,
              },
            );
          }
        }
        continue;
      }
      if (!analyses.has(target)) {
        const source = (
          await readRegularFileInside(candidateRoot, target, 'INVALID_IMPLEMENTATION')
        ).toString('utf8');
        if (/\.(?:cjs|js|mjs)$/.test(target)) analyses.set(target, analyzeJavaScriptSource(source, target));
      }
      for (const name of imported.names) {
        if (name.imported === '*') continue;
        if (!await resolveExport(
          candidateRoot,
          allFiles,
          analyses,
          target,
          name.imported,
        )) {
          fail(
            'INVALID_IMPLEMENTATION',
            `Relative import from ${importer} requests ${name.imported}, which ${target} does not export.`,
            {
              importer,
              requestedSymbol: name.imported,
              specifier: imported.source,
              intendedProvider: target,
            },
          );
        }
      }
    }
  }
  for (const file of [...selectedFilePaths].filter((name) => /\.(?:cjs|js|mjs)$/.test(name)).sort()) {
    try {
      await runProcess(process.execPath, ['--check', path.join(candidateRoot, file)], {
        cwd: candidateRoot,
        code: 'INVALID_IMPLEMENTATION',
        detached: process.platform !== 'win32',
        timeout: 60_000,
      });
    } catch (error) {
      if (error?.code === 'INVALID_IMPLEMENTATION') {
        throw new GenesisError('INVALID_IMPLEMENTATION', `Target syntax check failed for ${file}.`, {
          file,
          cause: error.details || error.message,
        });
      }
      throw error;
    }
  }
  const ownedImports = ownedAnalyses.flatMap(([file, analysis]) => (
    analysis.imports.map((imported) => ({ file, ...imported }))
  ));
  for (const use of parsed.uses) {
    const visible = use.symbol.replace(/\(\)$/, '');
    if (use.provider.startsWith('asset:')) {
      const assetPath = use.provider.slice('asset:'.length);
      const importedAsset = ownedImports.some((imported) => (
        imported.source.startsWith('.')
        && resolveRelative(imported.file, imported.source, allFiles) === assetPath
      ));
      const exactLiteral = ownedAnalyses.some(([file, analysis]) => (
        [...stringLiteralValues(analysis.ast)].some((value) => (
          literalBindsPath(value, file, assetPath)
        ))
      ));
      if (!importedAsset && !exactLiteral) {
        fail(
          'INVALID_IMPLEMENTATION',
          `Program Uses ${use.symbol} from ${use.provider}, but implementation does not bind that retained asset.`,
          { symbol: use.symbol, provider: use.provider, target: assetPath },
        );
      }
      continue;
    }
    if (use.provider.startsWith('package:')) {
      const identity = use.provider
        .slice('package:'.length)
        .replace(/^npm\//, '');
      const separator = identity.lastIndexOf('#');
      const providerModule = identity.slice(0, separator);
      const providerSymbol = identity.slice(separator + 1);
      const matched = ownedImports.some((imported) => (
        imported.source === providerModule
        && imported.names.some((name) => (
          name.local === visible
          && (name.imported === providerSymbol || name.imported === '*')
        ))
      ));
      if (!matched) {
        fail(
          'INVALID_IMPLEMENTATION',
          `Program Uses ${use.symbol} from ${use.provider}, but implementation has no exact supplied binding.`,
          { symbol: use.symbol, provider: use.provider },
        );
      }
      continue;
    }
    if (use.provider.startsWith('platform:')) {
      const matched = ownedAnalyses.some(([, analysis]) => (
        identifierNames(analysis.ast).has(visible)
      ));
      if (!matched) {
        fail(
          'INVALID_IMPLEMENTATION',
          `Program Uses ${use.symbol} from ${use.provider}, but implementation has no matching ambient binding.`,
          { symbol: use.symbol, provider: use.provider },
        );
      }
      continue;
    }
    if (use.provider.startsWith('@/')) {
      const provider = programAnalysis?.providers.get(use.provider);
      const providerFile = use.provider.slice(2).split('#')[0];
      const providerTarget = provider?.module.target.targetFile
        || targetDetails(`genesis/${providerFile}`).targetFile;
      if (!providerTarget) continue;
      const requestedSymbol = provider?.provide.name.replace(/\(\)$/, '');
      const importedProviderSymbol = provider?.provide.kind === 'component'
        ? 'default'
        : requestedSymbol;
      const providerImports = ownedImports.filter((imported) => {
        if (!imported.source.startsWith('.')) return false;
        const target = resolveRelative(imported.file, imported.source, allFiles);
        return target === providerTarget;
      });
      const matched = providerImports.find((imported) => (
        imported.names.some((name) => (
          name.local === visible
          && name.imported === importedProviderSymbol
        ))
      ));
      const transportInteraction = matched ? null : await transportInteractionBinding({
        candidateRoot,
        pair,
        provider,
        use,
      });
      const routeInteraction = matched || transportInteraction
        ? null
        : await routeInteractionBinding({
          candidateRoot,
          pair,
          parsed,
          provider,
          use,
        });
      const declarative = matched || transportInteraction || routeInteraction
        ? null
        : await declarativeProgramBinding({
          candidateRoot,
          allFiles,
          analyses,
          ownedAnalyses,
          parsed,
          provider,
          providerAuxiliaryPaths,
          providerTarget,
          requestedSymbol,
        });
      const commandInteraction = (
        matched
        || transportInteraction
        || routeInteraction
        || declarative
      )
        ? null
        : commandInteractionBinding(parsed, provider, ownedAnalyses);
      const documentInteraction = (
        matched
        || transportInteraction
        || routeInteraction
        || declarative
        || commandInteraction
      )
        ? null
        : documentInteractionBinding(
          parsed,
          provider,
          providerTarget,
          ownedAnalyses,
        );
      if (
        !matched
        && !transportInteraction
        && !routeInteraction
        && !declarative
        && !commandInteraction
        && !documentInteraction
      ) {
        const observed = providerImports.find((imported) => (
          imported.names.some((name) => name.local === visible)
        )) || providerImports[0];
        const details = {
          importer: observed?.file || pair.implementationPath,
          symbol: use.symbol,
          provider: use.provider,
          requestedSymbol,
          intendedProvider: providerTarget,
        };
        if (observed) {
          details.specifier = observed.source;
          details.observedSymbols = observed.names.map((name) => ({
            imported: name.imported,
            local: name.local,
          }));
        }
        fail(
          'INVALID_IMPLEMENTATION',
          `Program Uses ${use.symbol} from ${use.provider}, but the implementation does not bind requested symbol ${requestedSymbol} from ${providerTarget}.`,
          details,
        );
      }
      const providerOwns = await providerOwnsPredicate(
        candidateRoot,
        provider,
        providerTarget,
        providerAuxiliaryPaths,
      );
      let providerValid;
      if (transportInteraction) {
        providerValid = true;
      } else if (declarative?.serviceOperation) {
        providerValid = true;
      } else if (provider?.provide.kind === 'component') {
        providerValid = providerTarget.endsWith('.vue');
      } else if (provider?.provide.kind === 'command') {
        providerValid = true;
      } else if (provider?.provide.kind === 'document') {
        providerValid = true;
      } else {
        providerValid = await resolveExport(
          candidateRoot,
          allFiles,
          analyses,
          providerTarget,
          requestedSymbol,
          new Set(),
          providerOwns,
        );
      }
      if (!providerValid) {
        fail(
          'INVALID_IMPLEMENTATION',
          `Project provider ${providerTarget} does not export requested symbol ${requestedSymbol}.`,
          {
            importer: matched?.file
              || transportInteraction?.consumerFile
              || routeInteraction?.consumerFile
              || declarative?.importer
              || commandInteraction?.file
              || documentInteraction?.file,
            requestedSymbol,
            ...(matched ? { specifier: matched.source } : {}),
            intendedProvider: declarative?.target || providerTarget,
          },
        );
      }
    }
  }
}

async function validateEmbeddedLinkage(
  candidateRoot,
  pair,
  parsed,
  programAnalysis,
  primaryAnalyses,
  retainedLiterals = new Set(),
  explicitAuxiliaryPaths = [],
  providerAuxiliaryPaths = new Map(),
  includeOwnershipAuxiliaries = true,
) {
  const allFiles = new Map();
  for (const entry of await listRegularFiles(candidateRoot)) {
    if (entry.symlink || entry.special) {
      fail('INVALID_IMPLEMENTATION', `Candidate linkage contains a non-regular path: ${entry.path}`, {
        path: entry.path,
      });
    }
    allFiles.set(entry.path, null);
  }
  const analyses = new Map();
  const records = [...primaryAnalyses];
  for (const file of await candidateAuxiliaryPaths(
    candidateRoot,
    pair,
    explicitAuxiliaryPaths,
    { includeOwnershipAuxiliaries },
  )) {
    if (!/\.(?:cjs|js|mjs)$/.test(file)) continue;
    const source = (
      await readRegularFileInside(candidateRoot, file, 'INVALID_IMPLEMENTATION')
    ).toString('utf8');
    const analysis = analyzeJavaScriptSource(source, file);
    analyses.set(file, analysis);
    records.push({ file, analysis });
  }
  const declaredTargets = new Set();
  for (const use of parsed.uses) {
    if (use.provider.startsWith('asset:')) {
      declaredTargets.add(use.provider.slice('asset:'.length));
    } else if (use.provider.startsWith('@/')) {
      const provider = programAnalysis.providers.get(use.provider);
      if (provider?.module.target.targetFile) {
        declaredTargets.add(provider.module.target.targetFile);
      }
    }
  }
  const selectedOwns = (file) => pairOwnsImplementationPath(
    pair,
    file,
    explicitAuxiliaryPaths,
  );
  const imports = [];
  for (const { file: importer, analysis } of records) {
    for (const imported of analysis.imports) {
      imports.push({ file: importer, ...imported });
      if (!imported.source.startsWith('.')) continue;
      const target = resolveRelative(importer, imported.source, allFiles);
      if (!target) {
        fail(
          'INVALID_IMPLEMENTATION',
          `Relative import ${imported.source} from ${importer} is unresolved.`,
          {
            importer,
            specifier: imported.source,
            intendedProvider: path.posix.normalize(
              path.posix.join(path.posix.dirname(importer), imported.source),
            ),
          },
        );
      }
      if (selectedOwns(importer) && !selectedOwns(target) && !declaredTargets.has(target)) {
        fail(
          'INVALID_IMPLEMENTATION',
          `Relative import ${imported.source} from ${importer} leaves the owned module without a matching Program Use.`,
          { importer, specifier: imported.source, intendedProvider: target },
        );
      }
      const targetSource = (
        await readRegularFileInside(candidateRoot, target, 'INVALID_IMPLEMENTATION')
      ).toString('utf8');
      if (target.endsWith('.json')) {
        try {
          JSON.parse(targetSource);
        } catch (error) {
          fail('INVALID_IMPLEMENTATION', `Relative JSON import from ${importer} is invalid: ${target}`, {
            importer,
            specifier: imported.source,
            intendedProvider: target,
            cause: error.message,
          });
        }
        for (const name of imported.names) {
          if (name.imported !== 'default' && name.imported !== '*') {
            fail('INVALID_IMPLEMENTATION', `JSON target ${target} does not export named symbol ${name.imported}.`, {
              importer,
              requestedSymbol: name.imported,
              intendedProvider: target,
            });
          }
        }
        continue;
      }
      if (target.endsWith('.vue')) {
        const component = parseVueSfc(targetSource, { filename: target });
        if (component.errors.length) {
          fail('INVALID_IMPLEMENTATION', `Imported Vue component is malformed: ${target}`, {
            importer,
            specifier: imported.source,
            intendedProvider: target,
            errors: component.errors.map(String),
          });
        }
        for (const name of imported.names) {
          if (name.imported !== 'default' && name.imported !== '*') {
            fail(
              'INVALID_IMPLEMENTATION',
              `Vue component ${target} does not export named symbol ${name.imported}.`,
              {
                importer,
                requestedSymbol: name.imported,
                intendedProvider: target,
              },
            );
          }
        }
        continue;
      }
      if (!/\.(?:cjs|js|mjs)$/.test(target)) {
        if (imported.names.length > 0) {
          fail(
            'INVALID_IMPLEMENTATION',
            `Relative target ${target} cannot supply named JavaScript imports.`,
            { importer, specifier: imported.source, intendedProvider: target },
          );
        }
        continue;
      }
      if (!analyses.has(target)) {
        analyses.set(target, analyzeJavaScriptSource(targetSource, target));
      }
      for (const name of imported.names) {
        if (name.imported === '*') continue;
        if (!await resolveExport(
          candidateRoot,
          allFiles,
          analyses,
          target,
          name.imported,
        )) {
          fail(
            'INVALID_IMPLEMENTATION',
            `Relative import from ${importer} requests ${name.imported}, which ${target} does not export.`,
            {
              importer,
              requestedSymbol: name.imported,
              specifier: imported.source,
              intendedProvider: target,
            },
          );
        }
      }
    }
  }
  const allIdentifiers = records.map(({ analysis }) => identifierNames(analysis.ast));
  const allLiterals = records.map(({ file, analysis }) => ({
    file,
    values: stringLiteralValues(analysis.ast),
  }));
  for (const use of parsed.uses) {
    const visible = use.symbol.replace(/\(\)$/, '');
    if (use.provider.startsWith('asset:')) {
      const assetPath = use.provider.slice('asset:'.length);
      const imported = imports.some((item) => (
        item.source.startsWith('.')
        && resolveRelative(item.file, item.source, allFiles) === assetPath
      ));
      const literal = retainedLiterals.has(assetPath)
        || [...retainedLiterals].some((value) => (
          literalBindsPath(value, pair.implementationPath, assetPath)
        ))
        || allLiterals.some(({ file, values }) => (
          [...values].some((value) => (
            literalBindsPath(value, file, assetPath)
          ))
        ));
      if (!imported && !literal) {
        fail(
          'INVALID_IMPLEMENTATION',
          `Program Uses ${use.symbol} from ${use.provider}, but implementation does not bind that retained asset.`,
          { symbol: use.symbol, provider: use.provider, target: assetPath },
        );
      }
    } else if (use.provider.startsWith('package:')) {
      const identity = use.provider.slice('package:'.length).replace(/^npm\//, '');
      const separator = identity.lastIndexOf('#');
      const moduleName = identity.slice(0, separator);
      const providerSymbol = identity.slice(separator + 1);
      const matched = imports.some((item) => (
        item.source === moduleName
        && item.names.some((name) => (
          name.local === visible
          && (name.imported === providerSymbol || name.imported === '*')
        ))
      ));
      if (!matched) {
        fail(
          'INVALID_IMPLEMENTATION',
          `Program Uses ${use.symbol} from ${use.provider}, but implementation has no exact supplied binding.`,
          { symbol: use.symbol, provider: use.provider },
        );
      }
    } else if (use.provider.startsWith('platform:')) {
      if (!allIdentifiers.some((names) => names.has(visible))) {
        fail(
          'INVALID_IMPLEMENTATION',
          `Program Uses ${use.symbol} from ${use.provider}, but implementation has no matching ambient binding.`,
          { symbol: use.symbol, provider: use.provider },
        );
      }
    } else if (use.provider.startsWith('@/')) {
      const provider = programAnalysis.providers.get(use.provider);
      const providerTarget = provider?.module.target.targetFile;
      const requested = provider?.provide.name.replace(/\(\)$/, '');
      const importedName = provider?.provide.kind === 'component' ? 'default' : requested;
      const matched = imports.find((item) => (
        item.source.startsWith('.')
        && resolveRelative(item.file, item.source, allFiles) === providerTarget
        && item.names.some((name) => (
          name.local === visible && name.imported === importedName
        ))
      ));
      const transportInteraction = matched ? null : await transportInteractionBinding({
        candidateRoot,
        pair,
        provider,
        use,
      });
      const routeInteraction = matched || transportInteraction
        ? null
        : await routeInteractionBinding({
          candidateRoot,
          pair,
          parsed,
          provider,
          use,
        });
      const declarative = matched || transportInteraction || routeInteraction
        ? null
        : await declarativeProgramBinding({
          candidateRoot,
          allFiles,
          analyses,
          ownedAnalyses: records.map(({ file, analysis }) => [file, analysis]),
          parsed,
          provider,
          providerAuxiliaryPaths,
          providerTarget,
          requestedSymbol: requested,
        });
      const commandInteraction = (
        matched
        || transportInteraction
        || routeInteraction
        || declarative
      )
        ? null
        : commandInteractionBinding(
          parsed,
          provider,
          records.map(({ file, analysis }) => [file, analysis]),
        );
      const documentInteraction = (
        matched
        || transportInteraction
        || routeInteraction
        || declarative
        || commandInteraction
      )
        ? null
        : documentInteractionBinding(
          parsed,
          provider,
          providerTarget,
          records.map(({ file, analysis }) => [file, analysis]),
        );
      if (
        !matched
        && !transportInteraction
        && !routeInteraction
        && !declarative
        && !commandInteraction
        && !documentInteraction
      ) {
        fail(
          'INVALID_IMPLEMENTATION',
          `Program Uses ${use.symbol} from ${use.provider}, but the implementation does not bind requested symbol ${requested} from ${providerTarget}.`,
          {
            importer: pair.implementationPath,
            symbol: use.symbol,
            provider: use.provider,
            requestedSymbol: requested,
            intendedProvider: providerTarget,
          },
        );
      }
      if (
        !transportInteraction
        && !routeInteraction
        && !declarative?.serviceOperation
        && provider?.provide.kind !== 'component'
        && provider?.provide.kind !== 'command'
        && provider?.provide.kind !== 'document'
      ) {
        const providerOwns = await providerOwnsPredicate(
          candidateRoot,
          provider,
          providerTarget,
          providerAuxiliaryPaths,
        );
        if (!await resolveExport(
          candidateRoot,
          allFiles,
          analyses,
          providerTarget,
          requested,
          new Set(),
          providerOwns,
        )) {
          fail(
            'INVALID_IMPLEMENTATION',
            `Project provider ${providerTarget} does not export requested symbol ${requested}.`,
            {
              importer: matched?.file
                || declarative?.importer
                || routeInteraction?.consumerFile
                || commandInteraction?.file
                || documentInteraction?.file,
              requestedSymbol: requested,
              ...(matched ? { specifier: matched.source } : {}),
              intendedProvider: declarative?.target || providerTarget,
            },
          );
        }
      }
    }
  }
}

function validateHtml(source, file) {
  const stack = [];
  const voidElements = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
    'meta', 'param', 'source', 'track', 'wbr',
  ]);
  const structuralSource = source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(<script\b[^>]*>)[\s\S]*?(<\/script\s*>)/gi, '$1$2')
    .replace(/(<style\b[^>]*>)[\s\S]*?(<\/style\s*>)/gi, '$1$2')
    .replace(/(<textarea\b[^>]*>)[\s\S]*?(<\/textarea\s*>)/gi, '$1$2')
    .replace(/(<title\b[^>]*>)[\s\S]*?(<\/title\s*>)/gi, '$1$2');
  const tags = /<!--[\s\S]*?-->|<![^>]*>|<\/?([A-Za-z][\w:-]*)(?:\s[^<>]*?)?\/?>/g;
  let match;
  while ((match = tags.exec(structuralSource))) {
    if (!match[1]) continue;
    const name = match[1].toLowerCase();
    if (match[0].startsWith('</')) {
      if (stack.pop() !== name) {
        fail('INVALID_IMPLEMENTATION', `HTML structure is malformed in ${file} near </${name}>.`, { file });
      }
    } else if (!match[0].endsWith('/>') && !voidElements.has(name)) stack.push(name);
  }
  if (stack.length) {
    fail('INVALID_IMPLEMENTATION', `HTML structure is malformed in ${file}; unclosed <${stack.at(-1)}>.`, {
      file,
      unclosed: stack,
    });
  }
  const analyses = [];
  const retainedLiterals = new Set(
    [...source.matchAll(/\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)]
      .map((item) => item[1] || item[2] || item[3])
      .filter(Boolean),
  );
  const scripts = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  while ((match = scripts.exec(source))) {
    const attributes = match[1];
    const sourceMatch = attributes.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (sourceMatch) {
      const specifier = sourceMatch[1] || sourceMatch[2] || sourceMatch[3];
      analyses.push({
        file,
        analysis: {
          ast: { type: 'File', program: { type: 'Program', body: [] } },
          imports: specifier.startsWith('.')
            ? [{ source: specifier, names: [], dynamic: false }]
            : [],
        },
      });
      continue;
    }
    const typeMatch = attributes.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const type = (typeMatch?.[1] || typeMatch?.[2] || typeMatch?.[3] || '')
      .toLowerCase()
      .split(';', 1)[0]
      .trim();
    const module = type === 'module';
    const classic = !type || /^(?:application|text)\/(?:java|ecma)script$/.test(type);
    if (!module && !classic) continue;
    parseJavaScript(match[2], `${file}#script`, module ? 'module' : 'script');
    analyses.push({
      file,
      analysis: analyzeJavaScriptSource(match[2], `${file}#script`),
    });
  }
  return { analyses, retainedLiterals };
}

async function validateJavaScriptAdapter({
  candidateRoot,
  includeOwnershipAuxiliaries,
  ownedAuxiliaryPaths,
  pair,
  parsed,
  programAnalysis,
  providerAuxiliaryPaths,
  source,
}) {
  if (
    parsed.provides.some((provide) => provide.kind === 'command')
    && !source.startsWith('#!')
  ) {
    fail('PAIR_SURFACE_MISMATCH', `Program provides a command, but ${pair.implementationPath} has no shebang.`, {
      file: pair.implementationPath,
      expected: { shebang: true },
      actual: { shebang: false },
    });
  }
  return validateJavaScript(
    candidateRoot,
    pair,
    parsed,
    programAnalysis,
    ownedAuxiliaryPaths,
    providerAuxiliaryPaths,
    includeOwnershipAuxiliaries,
  );
}

function pythonExportMap(analysis) {
  return new Map(analysis.exports.map((item) => [item.name, item]));
}

function validatePythonClass(parsed, provide, observed) {
  const expectedMembers = new Map(
    parsed.provides
      .filter((member) => member.owner === provide.name && member.kind === 'method')
      .map((member) => [
        `${
          member.memberKind === 'constructor'
            ? 'constructor'
            : member.memberKind
        }:${member.memberKind === 'constructor'
          ? 'constructor'
          : member.name.replace(/\(\)$/, '')}`,
        member,
      ]),
  );
  const observedMembers = new Map(
    (observed.members || []).map((member) => [
      `${member.memberKind}:${member.name}`,
      member,
    ]),
  );
  for (const [identity, member] of expectedMembers) {
    const actual = observedMembers.get(identity);
    if (
      !actual
      && member.memberKind === 'constructor'
      && expectedParameterGroups(member).length === 0
    ) continue;
    if (!actual) {
      fail(
        'PAIR_SURFACE_MISMATCH',
        `Program provides ${provide.name}.${member.name}, but Python implementation does not define it.`,
        {
          owner: provide.name,
          symbol: member.name,
          expected: { memberKind: member.memberKind },
          actual: { present: false },
        },
      );
    }
    validateGroups(
      `${provide.name}.${member.name}`,
      member,
      actual.parameterGroups,
    );
  }
  for (const [identity, member] of observedMembers) {
    if (!expectedMembers.has(identity)) {
      fail(
        'PAIR_SURFACE_MISMATCH',
        `Python implementation class ${provide.name} exposes ${member.name}, but Program does not provide it.`,
        {
          owner: provide.name,
          symbol: member.name,
          expected: { present: false },
          actual: { present: true, memberKind: member.memberKind },
        },
      );
    }
  }
}

function pythonRelativeTargets(importer, specifier) {
  const match = specifier.match(/^(\.+)(.*)$/u);
  if (!match) return [];
  let directory = path.posix.dirname(importer);
  for (let level = 1; level < match[1].length; level += 1) {
    directory = path.posix.dirname(directory);
  }
  const modulePath = match[2].split('.').filter(Boolean).join('/');
  const base = modulePath
    ? path.posix.join(directory, modulePath)
    : directory;
  return [
    `${base}.py`,
    `${base}/__init__.py`,
  ];
}

async function validatePythonAdapter({
  candidateRoot,
  includeOwnershipAuxiliaries,
  ownedAuxiliaryPaths,
  pair,
  parsed,
  source,
}) {
  const command = parsed.provides.some((provide) => provide.kind === 'command');
  if (command && !source.startsWith('#!')) {
    fail(
      'PAIR_SURFACE_MISMATCH',
      `Program provides a command, but ${pair.implementationPath} has no shebang.`,
      {
        file: pair.implementationPath,
        expected: { shebang: true },
        actual: { shebang: false },
      },
    );
  }
  const files = await candidateSources(
    candidateRoot,
    pair,
    ownedAuxiliaryPaths,
    includeOwnershipAuxiliaries,
  );
  const analyses = new Map();
  for (const [file, fileSource] of files) {
    if (!file.endsWith('.py')) continue;
    analyses.set(
      file,
      await analyzePythonSource(
        fileSource,
        file,
        { cwd: candidateRoot },
      ),
    );
  }
  const primary = analyses.get(pair.implementationPath);
  if (!primary) {
    fail(
      'INVALID_IMPLEMENTATION',
      `Python realization primary is not a Python source file: ${pair.implementationPath}`,
      { file: pair.implementationPath },
    );
  }
  const expected = expectedExports(parsed, pair.programPath);
  const actual = pythonExportMap(primary);
  if (!command) {
    for (const [symbol, provide] of expected) {
      const exported = actual.get(symbol);
      if (!exported) {
        fail(
          'PAIR_SURFACE_MISMATCH',
          `Program provides ${provide.name}, but implementation does not export it`,
          {
            symbol,
            expected: { exported: true, kind: provide.kind },
            actual: { exported: false },
          },
        );
      }
      if (provide.kind === 'function') {
        if (exported.kind !== 'function') {
          fail(
            'PAIR_SURFACE_MISMATCH',
            `Program provides callable ${provide.name}, but Python export ${symbol} is not callable.`,
            {
              symbol,
              expected: { callable: true },
              actual: { callable: false, kind: exported.kind },
            },
          );
        }
        validateGroups(symbol, provide, exported.parameterGroups);
      }
      if (provide.kind === 'class') {
        if (exported.kind !== 'class') {
          fail(
            'PAIR_SURFACE_MISMATCH',
            `Program provides class ${provide.name}, but Python export ${symbol} is not a class.`,
            {
              symbol,
              expected: { kind: 'class' },
              actual: { kind: exported.kind },
            },
          );
        }
        validatePythonClass(parsed, provide, exported);
      }
    }
    for (const name of actual.keys()) {
      if (!expected.has(name) && !expected.has('*')) {
        fail(
          'PAIR_SURFACE_MISMATCH',
          `Implementation exports ${name}, but Program does not provide it.`,
          {
            symbol: name,
            expected: { exported: false },
            actual: { exported: true },
          },
        );
      }
    }
  }
  const owned = (file) => pairOwnsImplementationPath(
    pair,
    file,
    ownedAuxiliaryPaths,
  );
  for (const [importer, analysis] of analyses) {
    for (const imported of analysis.imports) {
      if (!imported.source.startsWith('.')) continue;
      const target = pythonRelativeTargets(importer, imported.source)
        .find((candidate) => files.has(candidate));
      if (!target) {
        fail(
          'INVALID_IMPLEMENTATION',
          `Relative Python import ${imported.source} from ${importer} is unresolved.`,
          {
            importer,
            specifier: imported.source,
            intendedProvider: pythonRelativeTargets(importer, imported.source)[0],
          },
        );
      }
      if (!owned(target)) {
        fail(
          'INVALID_IMPLEMENTATION',
          `Relative Python import ${imported.source} from ${importer} leaves the owned module without a matching Program Use.`,
          {
            importer,
            specifier: imported.source,
            intendedProvider: target,
          },
        );
      }
      const targetExports = pythonExportMap(analyses.get(target));
      for (const binding of imported.names || []) {
        if (binding.imported === '*') continue;
        if (!targetExports.has(binding.imported)) {
          fail(
            'INVALID_IMPLEMENTATION',
            `Relative Python import from ${importer} requests ${binding.imported}, which ${target} does not export.`,
            {
              importer,
              requestedSymbol: binding.imported,
              specifier: imported.source,
              intendedProvider: target,
            },
          );
        }
      }
    }
  }
}

async function validateHtmlAdapter({
  candidateRoot,
  includeOwnershipAuxiliaries,
  ownedAuxiliaryPaths,
  pair,
  parsed,
  programAnalysis,
  providerAuxiliaryPaths,
  source,
}) {
  const linkage = validateHtml(source, pair.implementationPath);
  await validateEmbeddedLinkage(
    candidateRoot,
    pair,
    parsed,
    programAnalysis,
    linkage.analyses,
    linkage.retainedLiterals,
    ownedAuxiliaryPaths,
    providerAuxiliaryPaths,
    includeOwnershipAuxiliaries,
  );
}

async function validateDocumentAdapter({
  candidateRoot,
  includeOwnershipAuxiliaries,
  ownedAuxiliaryPaths,
  pair,
  parsed,
  source,
}) {
  if (
    parsed.boundaryKind !== 'document'
    || parsed.provides.length !== 1
    || parsed.provides[0].owner
    || parsed.provides[0].kind !== 'document'
  ) {
    fail(
      'PAIR_SURFACE_MISMATCH',
      `File-document target ${pair.implementationPath} requires exactly one named document Provide.`,
      {
        file: pair.implementationPath,
        boundary: parsed.boundaryKind,
        provides: parsed.provides.map(({ kind, name, owner }) => ({ kind, name, owner })),
      },
    );
  }
  validateFileDocumentSource(source, pair.implementationPath);
  const project = await readProjectIndex(candidateRoot, { reportMissing: false });
  const otherOwnedPaths = new Set(project.modules.flatMap((module) => (
    module.programPath === pair.programPath
      ? []
      : (module.ownership?.files || []).map(({ path: filePath }) => filePath)
  )));
  const expected = directFileDocumentTargets(source, pair.implementationPath)
    .filter((filePath) => !otherOwnedPaths.has(filePath))
    .sort();
  const observed = [...new Set([
    ...(includeOwnershipAuxiliaries ? pair.auxiliaryPaths || [] : []),
    ...ownedAuxiliaryPaths,
  ])].sort();
  if (JSON.stringify(observed) !== JSON.stringify(expected)) {
    fail(
      'INVALID_IMPLEMENTATION',
      `File document must own exactly its directly referenced Markdown support: ${pair.implementationPath}`,
      {
        file: pair.implementationPath,
        expectedAuxiliaries: expected,
        observedAuxiliaries: observed,
      },
    );
  }
  for (const filePath of expected) {
    try {
      await readRegularFileInside(candidateRoot, filePath, 'INVALID_IMPLEMENTATION');
    } catch (error) {
      if (error?.code === 'INVALID_IMPLEMENTATION') throw error;
      fail(
        'INVALID_IMPLEMENTATION',
        `File document references missing or unsafe Markdown support: ${filePath}`,
        {
          file: pair.implementationPath,
          referencedPath: filePath,
          cause: error?.code || error?.message || String(error),
        },
      );
    }
  }
}

async function validateVueAdapter({
  candidateRoot,
  includeOwnershipAuxiliaries,
  ownedAuxiliaryPaths,
  pair,
  parsed,
  programAnalysis,
  providerAuxiliaryPaths,
  source,
}) {
  const result = parseVueSfc(source, { filename: pair.implementationPath });
  if (result.errors.length) {
    fail('INVALID_IMPLEMENTATION', `Vue component is malformed: ${pair.implementationPath}`, {
      file: pair.implementationPath,
      errors: result.errors.map(String),
    });
  }
  const descriptor = result.descriptor;
  const retainedLiterals = new Set(
    [...source.matchAll(/\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)]
      .map((item) => item[1] || item[2] || item[3])
      .filter(Boolean),
  );
  if (descriptor.script) {
    fail('UNSUPPORTED_VUE_SCRIPT', `Vue component uses an ordinary non-setup script: ${pair.implementationPath}`, {
      file: pair.implementationPath,
    });
  }
  if (descriptor.scriptSetup) {
    try {
      compileScript(descriptor, { id: 'genesis-validation' });
    } catch (error) {
      fail('INVALID_IMPLEMENTATION', `Vue setup script is invalid: ${pair.implementationPath}`, {
        file: pair.implementationPath,
        cause: error.message,
      });
    }
    const plugins = descriptor.scriptSetup.lang === 'ts'
      || descriptor.scriptSetup.lang === 'tsx'
      ? ['typescript']
      : [];
    const analysis = analyzeJavaScriptSource(
      descriptor.scriptSetup.content,
      `${pair.implementationPath}#script-setup`,
      plugins,
    );
    await validateEmbeddedLinkage(
      candidateRoot,
      pair,
      parsed,
      programAnalysis,
      [{ file: pair.implementationPath, analysis }],
      retainedLiterals,
      ownedAuxiliaryPaths,
      providerAuxiliaryPaths,
      includeOwnershipAuxiliaries,
    );
  } else {
    await validateEmbeddedLinkage(
      candidateRoot,
      pair,
      parsed,
      programAnalysis,
      [],
      retainedLiterals,
      ownedAuxiliaryPaths,
      providerAuxiliaryPaths,
      includeOwnershipAuxiliaries,
    );
  }
  if (descriptor.template) {
    const errors = [];
    parseVueTemplate(descriptor.template.content, {
      onError(error) {
        errors.push(error);
      },
    });
    if (errors.length) {
      fail('INVALID_IMPLEMENTATION', `Vue template is malformed: ${pair.implementationPath}`, {
        file: pair.implementationPath,
        errors: errors.map(String),
      });
    }
  }
}

const adapterValidators = new Map([
  ['javascript', validateJavaScriptAdapter],
  ['python', validatePythonAdapter],
  ['html', validateHtmlAdapter],
  ['document', validateDocumentAdapter],
  ['vue', validateVueAdapter],
]);

async function validateTarget(
  candidateRoot,
  pair,
  parsed,
  programAnalysis,
  {
    includeOwnershipAuxiliaries = true,
    ownedAuxiliaryPaths = [],
    providerAuxiliaryPaths = new Map(),
  } = {},
) {
  let source;
  try {
    source = (
      await readRegularFileInside(
        candidateRoot,
        pair.implementationPath,
        'INVALID_IMPLEMENTATION',
      )
    ).toString('utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      const first = parsed.provides.find((provide) => !provide.owner);
      fail(
        'PAIR_SURFACE_MISMATCH',
        first
          ? `Program provides ${first.name}, but implementation does not export it`
          : `Implementation target is missing: ${pair.implementationPath}`,
        { file: pair.implementationPath, expected: { exists: true }, actual: { exists: false } },
      );
    }
    throw error;
  }
  const adapter = targetAdapterById(
    pair.target?.adapter || pair.targetKind,
    { required: true, targetPath: pair.implementationPath },
  );
  const validation = targetAdapterOperation(adapter, 'syntaxValidation');
  const validator = adapterValidators.get(validation);
  if (!validator) {
    throw new GenesisError(
      'TARGET_ADAPTER_CAPABILITY_UNAVAILABLE',
      `Installed target adapter ${adapter.id} has no validation implementation.`,
      { adapter: adapter.id, operation: 'syntaxValidation', validation },
    );
  }
  await validator({
    candidateRoot,
    pair,
    parsed,
    programAnalysis,
    source,
    includeOwnershipAuxiliaries,
    ownedAuxiliaryPaths,
    providerAuxiliaryPaths,
  });
}

export async function validateProgramModule(
  candidateRoot,
  pair,
  { allowedUnresolvedProgramProviders = [] } = {},
) {
  await ensureNoSymlink(candidateRoot, pair.programPath, 'INVALID_PROGRAM');
  let programSource;
  try {
    programSource = (
      await readRegularFileInside(candidateRoot, pair.programPath, 'INVALID_PROGRAM')
    ).toString('utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new GenesisError('INVALID_PROGRAM', `Program target is missing: ${pair.programPath}`, {
        programPath: pair.programPath,
      });
    }
    throw error;
  }
  const parsed = parseProgramSource(programSource, { programPath: pair.programPath });
  if (!parsed.valid) {
    throw new GenesisError('INVALID_PROGRAM', `Program is invalid: ${pair.programPath}`, {
      programPath: pair.programPath,
      diagnostics: parsed.diagnostics,
    });
  }
  const project = await readProjectIndex(candidateRoot);
  const { modules } = project;
  const analysis = project.program;
  const reachableModules = reachableProgramModules(parsed, modules, analysis);
  const graphDiagnostics = [
    pair.programPath,
    ...reachableModules.map((module) => module.programPath),
  ].flatMap((programPath) => analysis.diagnosticsByPath.get(programPath) || []);
  const allowedProviders = new Set(allowedUnresolvedProgramProviders);
  const blockingGraphDiagnostics = graphDiagnostics.filter((item) => (
    (
      item.code === 'UNRESOLVED_PROGRAM_USE'
      && !allowedProviders.has(item.details?.provider)
    )
    || item.code === 'UNRESOLVED_PROGRAM_TYPE'
  ));
  if (blockingGraphDiagnostics.length) {
    throw new GenesisError('INVALID_PROGRAM', `Program graph is invalid: ${pair.programPath}`, {
      programPath: pair.programPath,
      diagnostics: blockingGraphDiagnostics,
    });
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
  for (const use of parsed.uses.filter((item) => item.provider.startsWith('asset:'))) {
    try {
      const asset = await readRegularFileInside(
        candidateRoot,
        use.provider.slice('asset:'.length),
        'INVALID_PROGRAM',
      );
      void asset;
    } catch (error) {
      throw new GenesisError('INVALID_PROGRAM', `Used asset does not resolve: ${use.provider}`, {
        symbol: use.symbol,
        provider: use.provider,
        cause: error.code,
      });
    }
  }
  return { parsed, analysis };
}

export async function validateCandidateModule(
  candidateRoot,
  pair,
  options = {},
) {
  const { parsed, analysis } = await validateProgramModule(
    candidateRoot,
    pair,
    options,
  );
  await validateTarget(
    candidateRoot,
    pair,
    parsed,
    analysis,
    options,
  );
  return parsed;
}

export async function validateSharedTypeEdits(
  realRoot,
  candidateRoot,
  pair,
  { existingDefinitionsFrozen = false } = {},
) {
  let beforeSource = null;
  let afterSource = null;
  try {
    beforeSource = (
      await readRegularFileInside(realRoot, 'genesis/types.md', 'INVALID_PROGRAM')
    ).toString('utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  try {
    afterSource = (
      await readRegularFileInside(candidateRoot, 'genesis/types.md', 'INVALID_PROGRAM')
    ).toString('utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  if (beforeSource === afterSource) return;
  if (afterSource === null) {
    fail('INVALID_PROGRAM', 'Candidate removed genesis/types.md; shared types cannot be removed.', {
      path: 'genesis/types.md',
    });
  }
  const selectedSource = (
    await readRegularFileInside(candidateRoot, pair.programPath, 'INVALID_PROGRAM')
  ).toString('utf8');
  const selected = parseProgramSource(selectedSource, { programPath: pair.programPath });
  const permitted = new Set(selected.typeReferences.map((reference) => reference.name));
  const after = parseProgramSource(afterSource, { programPath: 'genesis/types.md' });
  if (!after.valid) {
    throw new GenesisError('INVALID_PROGRAM', 'Candidate shared types are invalid.', {
      path: 'genesis/types.md',
      diagnostics: after.diagnostics,
    });
  }
  const before = beforeSource === null
    ? null
    : parseProgramSource(beforeSource, { programPath: 'genesis/types.md' });
  if (before && (
    before.title !== after.title
    || before.preamble !== after.preamble
    || JSON.stringify(before.uses) !== JSON.stringify(after.uses)
  )) {
    fail('INVALID_PROGRAM', 'Candidate changed unrelated shared-type module structure.', {
      path: 'genesis/types.md',
    });
  }
  const beforeTypes = new Map((before?.provides || []).map((provide) => [provide.name, provide]));
  const afterTypes = new Map(after.provides.map((provide) => [provide.name, provide]));
  const beforeOrder = [...beforeTypes.keys()];
  const afterOrder = [...afterTypes.keys()];
  const retainedAfterOrder = [...afterTypes.keys()].filter((name) => beforeTypes.has(name));
  if (JSON.stringify(beforeOrder) !== JSON.stringify(retainedAfterOrder)) {
    fail('INVALID_PROGRAM', 'Candidate reordered existing shared types.', {
      path: 'genesis/types.md',
      expectedOrder: beforeOrder,
      actualOrder: retainedAfterOrder,
    });
  }
  if (
    existingDefinitionsFrozen
    && JSON.stringify(afterOrder.slice(0, beforeOrder.length))
      !== JSON.stringify(beforeOrder)
  ) {
    fail('INVALID_PROGRAM', 'Candidate inserted a shared type before the frozen existing definitions.', {
      path: 'genesis/types.md',
      expectedPrefix: beforeOrder,
      actualOrder: afterOrder,
    });
  }
  const unrelated = [];
  for (const [name, prior] of beforeTypes) {
    const next = afterTypes.get(name);
    if (!next) {
      unrelated.push({
        code: 'SHARED_TYPE_REMOVED',
        message: `Candidate removed shared type ${name}; shared types cannot be removed.`,
        type: name,
      });
      continue;
    }
    if (
      (
        existingDefinitionsFrozen
        && JSON.stringify(prior) !== JSON.stringify(next)
      )
      || (
        !existingDefinitionsFrozen
        && !permitted.has(name)
        && (
          prior.description !== next.description
          || JSON.stringify(prior.typeReferences) !== JSON.stringify(next.typeReferences)
        )
      )
    ) {
      unrelated.push({
        code: 'UNRELATED_SHARED_TYPE_CHANGED',
        message: existingDefinitionsFrozen
          ? `Candidate changed frozen pre-existing shared type ${name}.`
          : `Candidate changed unrelated shared type ${name}.`,
        type: name,
      });
    }
  }
  for (const name of afterTypes.keys()) {
    if (!beforeTypes.has(name) && !permitted.has(name)) {
      unrelated.push({
        code: 'UNRELATED_SHARED_TYPE_ADDED',
        message: `Candidate added unrelated shared type ${name}.`,
        type: name,
      });
    }
  }
  if (unrelated.length > 0) {
    throw new GenesisError(
      'INVALID_PROGRAM',
      'Candidate made unrelated shared-type changes.',
      {
        path: 'genesis/types.md',
        diagnostics: unrelated,
      },
    );
  }
}
