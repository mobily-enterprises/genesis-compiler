import { lstat } from 'node:fs/promises';
import path from 'node:path';

import { asDiagnostic, fail } from './errors.js';
import {
  generatedValueBundleMarkers,
  manifestExposesTarget,
  nearestPackageContext,
} from './graph.js';
import { changedGitPaths } from './git.js';
import { projectionPathFor } from './check.js';
import { gitVisibleFiles, runGit } from './process.js';
import { readProjectIndex } from './project-index.js';
import {
  isOrdinaryProgramModulePath,
  isReservedProgramPath,
} from './program-paths.js';
import { sourceFactsForFile } from './source.js';
import { STACK_PROJECTION_PATH } from './stack.js';
import {
  isSupportedTargetPath,
  normalizeRelative,
  pathState,
  readRegularFileInside,
  relativeInside,
  sha256,
  stableJson,
  toPosix,
} from './utils.js';

const GENERATED_DIRECTORIES = new Set([
  '.next',
  '.nuxt',
  '.output',
  'build',
  'coverage',
  'dist',
  'out',
]);
const FINAL_ARTIFACT_CONFIG = '.genesis/final-artifacts.json';
const UNSUPPORTED_SOURCE_EXTENSIONS = new Set([
  '.bash',
  '.c',
  '.cc',
  '.cjs',
  '.cpp',
  '.css',
  '.cxx',
  '.go',
  '.h',
  '.hpp',
  '.java',
  '.jsx',
  '.kt',
  '.kts',
  '.less',
  '.php',
  '.py',
  '.rb',
  '.rs',
  '.sass',
  '.scss',
  '.sh',
  '.sql',
  '.ts',
  '.tsx',
  '.zsh',
]);
const RETAINED_ARTIFACT_EXTENSIONS = new Set([
  '.avif',
  '.bmp',
  '.csv',
  '.env',
  '.gif',
  '.ico',
  '.jpeg',
  '.jpg',
  '.json',
  '.lock',
  '.md',
  '.mp3',
  '.mp4',
  '.ogg',
  '.otf',
  '.pdf',
  '.png',
  '.svg',
  '.toml',
  '.ttf',
  '.txt',
  '.wasm',
  '.webm',
  '.webp',
  '.woff',
  '.woff2',
  '.yaml',
  '.yml',
]);

function isTestPath(file) {
  const segments = file.split('/');
  const name = segments.at(-1) || '';
  return segments.some((segment) => segment === 'test' || segment === 'tests')
    || name.includes('.test.')
    || name.includes('.spec.');
}

function isGeneratedPath(file) {
  return file.split('/').some((segment) => GENERATED_DIRECTORIES.has(segment));
}

function supportedImplementation(file) {
  return isSupportedTargetPath(file)
    && !file.startsWith('genesis/')
    && !file.startsWith('.genesis/');
}

export function unsupportedProductionPath(file) {
  return UNSUPPORTED_SOURCE_EXTENSIONS.has(path.posix.extname(file).toLowerCase());
}

function retainedArtifactPath(file) {
  const basename = path.posix.basename(file);
  return RETAINED_ARTIFACT_EXTENSIONS.has(path.posix.extname(file).toLowerCase())
    || /^(?:COPYING|LICENSE|README)(?:\.|$)/iu.test(basename)
    || /^\.(?:editorconfig|gitattributes|gitignore|npmrc|nvmrc)$/u.test(basename)
    || basename === 'Procfile';
}

function exactKeys(value, keys) {
  return value !== null
    && typeof value === 'object'
    && !Array.isArray(value)
    && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort());
}

function explicitFinalPath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\\')) {
    fail('FINAL_ARTIFACT_CONFIG_INVALID', 'Final-artifact paths must be canonical text.', {
      path: value,
    });
  }
  const directory = value.endsWith('/');
  const source = directory ? value.slice(0, -1) : value;
  if (
    source.split('/').some((segment) => segment === '..' || segment === '.')
    || /[*?[\]{}]/u.test(source)
  ) {
    fail('FINAL_ARTIFACT_CONFIG_INVALID', `Final-artifact path is not exact: ${value}`, {
      path: value,
    });
  }
  const canonical = normalizeRelative(source);
  if (!canonical || canonical !== source || canonical.startsWith('.git/')) {
    fail('FINAL_ARTIFACT_CONFIG_INVALID', `Final-artifact path is not canonical: ${value}`, {
      path: value,
    });
  }
  return directory ? `${canonical}/` : canonical;
}

async function readFinalArtifactConfig(projectRoot) {
  let source;
  try {
    source = (
      await readRegularFileInside(
        projectRoot,
        FINAL_ARTIFACT_CONFIG,
        'FINAL_ARTIFACT_CONFIG_INVALID',
        1024 * 1024,
      )
    ).toString('utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      return { path: FINAL_ARTIFACT_CONFIG, paths: [] };
    }
    throw error;
  }
  let value;
  try {
    value = JSON.parse(source);
  } catch (error) {
    fail('FINAL_ARTIFACT_CONFIG_INVALID', 'Final-artifact configuration is not valid JSON.', {
      path: FINAL_ARTIFACT_CONFIG,
      cause: error.message,
    });
  }
  if (
    !exactKeys(value, ['paths', 'schemaVersion'])
    || value.schemaVersion !== 1
    || !Array.isArray(value.paths)
  ) {
    fail('FINAL_ARTIFACT_CONFIG_INVALID', 'Final-artifact configuration has a malformed schema.', {
      path: FINAL_ARTIFACT_CONFIG,
    });
  }
  const paths = value.paths.map(explicitFinalPath);
  if (new Set(paths).size !== paths.length) {
    fail('FINAL_ARTIFACT_CONFIG_INVALID', 'Final-artifact configuration repeats a path.', {
      path: FINAL_ARTIFACT_CONFIG,
    });
  }
  return { path: FINAL_ARTIFACT_CONFIG, paths: paths.sort() };
}

function explicitlyFinal(file, paths) {
  return paths.some((candidate) => (
    candidate.endsWith('/')
      ? file.startsWith(candidate)
      : file === candidate
  ));
}

async function gitIgnoredEntries(context) {
  const result = await runGit(context.repositoryRoot, [
    'ls-files',
    '-z',
    '--others',
    '--ignored',
    '--exclude-standard',
    '--directory',
    '--',
    context.subtree ? `:(top,literal)${context.subtree}` : '.',
  ]);
  const prefix = context.subtree ? `${context.subtree}/` : '';
  return result.stdout.toString('utf8').split('\0')
    .filter(Boolean)
    .map((file) => prefix && file.startsWith(prefix) ? file.slice(prefix.length) : file)
    .filter((file) => !prefix || !file.startsWith(`${context.subtree}/`))
    .sort();
}

async function normalizeScopes(projectRoot, requested) {
  if (!requested || requested.length === 0) return [];
  const scopes = [];
  for (const input of requested) {
    const relative = relativeInside(projectRoot, input);
    if (isReservedProgramPath(relative)) {
      fail(
        'CONVERSION_PROGRAM_ANCHOR_INVALID',
        `Conversion cannot use reserved Program authority as a module anchor: ${relative}`,
        { path: relative },
      );
    }
    const absolute = path.join(projectRoot, relative);
    let info;
    try {
      info = await lstat(absolute);
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
        fail('CONVERSION_SCOPE_MISSING', `Conversion scope does not exist: ${input}`, {
          path: relative,
        });
      }
      throw error;
    }
    if (info.isSymbolicLink()) {
      fail('CONVERSION_SCOPE_SYMBOLIC', `Conversion scope is symbolic: ${input}`, {
        path: relative,
      });
    }
    scopes.push({
      path: relative,
      directory: info.isDirectory(),
    });
  }
  return scopes.sort((left, right) => left.path.localeCompare(right.path));
}

function scopeMatcher(scopes, project) {
  if (scopes.length === 0) return () => true;
  const expanded = [...scopes];
  const selectedFiles = new Set(
    scopes
      .filter((scope) => !scope.directory)
      .map((scope) => scope.path),
  );
  for (const scope of scopes) {
    if (scope.directory) continue;
    const module = project.modules.find((candidate) => (
      candidate.programPath === scope.path
      || candidate.target.targetFile === scope.path
      || candidate.ownership?.files.some((file) => file.path === scope.path)
    ));
    if (!module) continue;
    if (
      !module.ownership
      && !(
        selectedFiles.has(module.programPath)
        && module.target.targetFile
        && selectedFiles.has(module.target.targetFile)
      )
    ) continue;
    expanded.push({ path: module.programPath, directory: false });
    if (module.target.targetFile) {
      expanded.push({ path: module.target.targetFile, directory: false });
    }
    for (const file of module.ownership?.files || []) {
      expanded.push({ path: file.path, directory: false });
    }
  }
  return (file) => expanded.some((scope) => (
    scope.directory
      ? file === scope.path || file.startsWith(`${scope.path}/`)
      : file === scope.path
  ));
}

function relativeImportTargets(importer, specifier) {
  const pathOnly = specifier.split(/[?#]/u, 1)[0];
  let base;
  if (
    pathOnly.startsWith('/')
    && !pathOnly.startsWith('//')
  ) {
    base = path.posix.normalize(pathOnly.slice(1));
  } else {
    if (!pathOnly.startsWith('.')) return [];
    base = path.posix.normalize(path.posix.join(path.posix.dirname(importer), pathOnly));
  }
  if (base === '..' || base.startsWith('../') || path.posix.isAbsolute(base)) return [];
  return [
    base,
    `${base}.cjs`,
    `${base}.css`,
    `${base}.js`,
    `${base}.json`,
    `${base}.mjs`,
    `${base}.vue`,
    `${base}.html`,
    `${base}/index.js`,
    `${base}/index.mjs`,
    `${base}/index.cjs`,
  ];
}

async function sourceGraph(projectRoot, files) {
  const facts = new Map();
  const diagnostics = [];
  for (const file of files) {
    try {
      const [sourceFacts, source] = await Promise.all([
        sourceFactsForFile(
          projectRoot,
          file,
          { reportUnusedTopLevel: true },
        ),
        readRegularFileInside(projectRoot, file),
      ]);
      const sourceLines = source.toString('utf8')
        .split(/\r?\n/u)
        .map((line) => line.trim());
      const generatorMarkers = sourceLines
        .filter((line) => (
          line.length > 0
          && line.length <= 512
          && /^(?:\/\/|\/\*+|\*|#|<!--)\s*\S*generator\S*:\S*(?:\s*(?:\*\/|-->)\s*)?$/iu.test(line)
        ))
        .slice(0, 64);
      const valueBundleMarkers = generatedValueBundleMarkers(
        source.toString('utf8'),
      );
      facts.set(file, {
        ...sourceFacts,
        generatedValueBundleMarkers: valueBundleMarkers,
        generatorMarkers,
      });
    } catch (error) {
      diagnostics.push({
        ...asDiagnostic(error),
        details: { ...(error?.details || {}), path: file },
      });
      facts.set(file, {
        ambientNames: [],
        diagnostics: [],
        entrypoint: null,
        exports: [],
        generatedValueBundleMarkers: [],
        generatorMarkers: [],
        imports: [],
      });
    }
  }
  const known = new Set(facts.keys());
  const edges = [];
  for (const [from, value] of facts) {
    for (const imported of value.imports || []) {
      const to = relativeImportTargets(from, imported.source).find((candidate) => known.has(candidate));
      if (!to) continue;
      edges.push({
        from,
        to,
        names: imported.names.map((entry) => entry.imported).sort(),
        test: isTestPath(from),
      });
    }
  }
  edges.sort((left, right) => (
    left.from.localeCompare(right.from)
    || left.to.localeCompare(right.to)
    || JSON.stringify(left.names).localeCompare(JSON.stringify(right.names))
  ));
  const evidence = [];
  for (const [file, value] of facts) {
    const packageContext = await nearestPackageContext(projectRoot, file);
    const packageBoundary = manifestExposesTarget(packageContext, projectRoot, file);
    const commandBoundary = Boolean(value.entrypoint) || file.startsWith('bin/');
    const descriptorBoundary = file.endsWith('package.descriptor.mjs');
    const processBoundary = commandBoundary || descriptorBoundary;
    const componentCandidate = file.endsWith('.vue');
    const documentBoundary = file.endsWith('.html');
    const consumers = edges.filter((edge) => edge.to === file);
    const productionConsumers = [...new Set(
      consumers.filter((edge) => !edge.test).map((edge) => edge.from),
    )].sort();
    const testConsumers = [...new Set(
      consumers.filter((edge) => edge.test).map((edge) => edge.from),
    )].sort();
    const publicNames = value.exports
      .map((item) => item.name)
      .filter((name) => name !== '*')
      .sort();
    const externallyRequiredNames = new Set(
      descriptorBoundary
        ? (publicNames.includes('default') ? ['default'] : [])
        : (packageBoundary && !commandBoundary ? publicNames : []),
    );
    const publicCandidateNames = new Set(publicNames.filter((name) => (
      externallyRequiredNames.has(name)
      || new Set(
        consumers
          .filter((edge) => (
            !edge.test
            && (
              edge.names.includes(name)
              || edge.names.includes('*')
            )
          ))
          .map((edge) => edge.from),
      ).size >= 2
    )));
    const boundaryEvidence = [];
    if (packageBoundary) {
      boundaryEvidence.push({
        kind: 'package-export',
        source: toPosix(path.relative(projectRoot, packageContext.manifestPath)),
        ...(publicCandidateNames.size > 0
          ? { symbols: [...publicCandidateNames].sort() }
          : {}),
        reason: `${file} is exposed by its package manifest.`,
      });
    }
    if (commandBoundary) {
      boundaryEvidence.push({
        kind: 'command',
        source: file,
        reason: `${file} is an executable process entrypoint.`,
      });
    } else if (descriptorBoundary) {
      boundaryEvidence.push({
        kind: 'framework-entry',
        source: file,
        ...(externallyRequiredNames.size > 0
          ? { symbols: [...externallyRequiredNames].sort() }
          : {}),
        reason: `${file} is a framework package descriptor entrypoint.`,
      });
    }
    if (documentBoundary) {
      boundaryEvidence.push({
        kind: 'document',
        source: file,
        reason: `${file} is an independently loaded document.`,
      });
    }
    evidence.push({
      path: file,
      boundary: packageBoundary || processBoundary || documentBoundary,
      boundaryKind: commandBoundary
        ? 'command'
        : descriptorBoundary
          ? 'value'
          : documentBoundary
            ? 'document'
            : packageBoundary
              ? 'package'
              : null,
      boundaryReason: packageBoundary
        ? 'package manifest'
        : processBoundary
          ? 'process entrypoint'
          : documentBoundary
            ? 'document entrypoint'
            : null,
      boundaryEvidence,
      candidateKind: componentCandidate ? 'component' : null,
      exports: value.exports.map((item) => ({
        name: item.name,
        kind: item.kind,
        parameterGroups: item.parameterGroups,
        publicCandidate: publicCandidateNames.has(item.name),
      })),
      imports: value.imports,
      generatedValueBundleMarkers: value.generatedValueBundleMarkers || [],
      generatorMarkers: value.generatorMarkers || [],
      productionConsumers,
      testConsumers,
      diagnostics: value.diagnostics || [],
    });
  }
  evidence.sort((left, right) => left.path.localeCompare(right.path));
  return { diagnostics, edges, files: evidence };
}

async function projectionCurrent(projectRoot, module) {
  const relative = projectionPathFor(module.programPath);
  let source;
  try {
    source = (
      await readRegularFileInside(projectRoot, relative)
    ).toString('utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      return { path: relative, current: false, missing: true };
    }
    return {
      path: relative,
      current: false,
      missing: false,
      diagnostic: asDiagnostic(error),
    };
  }
  return {
    path: relative,
    current: source === stableJson(module.projection),
    missing: false,
  };
}

async function moduleClassifications(projectRoot, project) {
  const complete = [];
  const partial = [];
  const orphaned = [];
  const missingOwnedFiles = [];
  const ownedPrimaries = [];
  const ownedAuxiliaries = [];
  for (const module of project.modules) {
    if (!module.target.targetFile) continue;
    const moduleDiagnostics = project.ownership.diagnosticsByProgram.get(module.programPath) || [];
    const projection = await projectionCurrent(projectRoot, module);
    const primaryState = await pathState(path.join(projectRoot, module.target.targetFile), false);
    const reasons = [];
    if (!module.parsed.valid) reasons.push('invalid Genesis Markdown');
    if (!module.ownership) reasons.push('missing or invalid ownership');
    if (!primaryState.exists) reasons.push('missing primary implementation');
    if (!projection.current) reasons.push(projection.missing ? 'missing projection' : 'stale projection');
    for (const value of moduleDiagnostics) {
      if (!reasons.includes(value.message)) reasons.push(value.message);
      if (value.code === 'OWNERSHIP_FILE_MISSING') {
        missingOwnedFiles.push(value.details);
      }
    }
    if (module.ownership) {
      for (const file of module.ownership.files) {
        (file.role === 'primary' ? ownedPrimaries : ownedAuxiliaries).push({
          path: file.path,
          genesisFile: module.programPath,
        });
      }
    }
    const summary = {
      genesisFile: module.programPath,
      primary: module.target.targetFile,
      ownershipPath: module.ownershipPath,
      projectionPath: projection.path,
      reasons,
    };
    if (reasons.length === 0) complete.push(summary);
    else partial.push(summary);
    if (!primaryState.exists) orphaned.push(summary);
  }
  const sortPath = (left, right) => left.genesisFile.localeCompare(right.genesisFile);
  complete.sort(sortPath);
  partial.sort(sortPath);
  orphaned.sort(sortPath);
  ownedPrimaries.sort((left, right) => left.path.localeCompare(right.path));
  ownedAuxiliaries.sort((left, right) => left.path.localeCompare(right.path));
  missingOwnedFiles.sort((left, right) => left.path.localeCompare(right.path));
  return {
    complete,
    partial,
    orphaned,
    missingOwnedFiles,
    ownedPrimaries,
    ownedAuxiliaries,
  };
}

function programContractSummary(module) {
  return {
    genesisFile: module.programPath,
    sourceHash: sha256(module.source),
    valid: module.parsed.valid,
    diagnostics: module.parsed.diagnostics,
    title: module.parsed.title,
    publicBoundary: module.parsed.boundaryKind,
    publicUses: module.parsed.uses.map((use) => ({
      symbol: use.symbol,
      provider: use.provider,
    })),
    publicSymbols: module.parsed.provides
      .filter((provide) => !provide.owner)
      .map((provide) => ({
        name: provide.name.replace(/\(\)$/u, ''),
        kind: provide.kind === 'library' ? 'value' : provide.kind,
      })),
    primary: module.target.targetFile,
    targetAdapter: module.target.targetAdapter || null,
  };
}

function anchoredProgramModules(scopes, project, visibleFiles) {
  const anchors = new Set(
    scopes
      .filter((scope) => !scope.directory)
      .map((scope) => scope.path),
  );
  return project.modules
    .filter((module) => (
      (
        anchors.has(module.programPath)
        || (
          module.target.targetFile
          && anchors.has(module.target.targetFile)
        )
      )
      && isOrdinaryProgramModulePath(module.programPath)
      && !module.test
    ))
    .map((module) => {
      const primary = module.target.targetFile;
      const primaryExists = primary ? visibleFiles.has(primary) : false;
      const established = Boolean(module.ownership);
      const selectedPath = anchors.has(module.programPath)
        ? module.programPath
        : primary;
      return {
        ...programContractSummary(module),
        selectedPath,
        established,
        planningRequired: !established && (
          !primary
          || (
            primaryExists
            && !(
              anchors.has(module.programPath)
              && anchors.has(primary)
            )
          )
        ),
      };
    })
    .sort((left, right) => left.genesisFile.localeCompare(right.genesisFile));
}

function unestablishedProgramModules(project, visibleFiles, anchoredPrograms) {
  const anchored = new Set(anchoredPrograms.map((module) => module.genesisFile));
  return project.modules
    .filter((module) => (
      !module.ownership
      && !module.test
      && isOrdinaryProgramModulePath(module.programPath)
      && !anchored.has(module.programPath)
    ))
    .map((module) => {
      const primary = module.target.targetFile;
      return {
        ...programContractSummary(module),
        primaryExists: primary ? visibleFiles.has(primary) : false,
      };
    })
    .sort((left, right) => left.genesisFile.localeCompare(right.genesisFile));
}

function implementationClaims(project) {
  const values = new Map();
  for (const [file, owners] of project.ownership.claims) {
    values.set(file, owners);
  }
  for (const module of project.modules) {
    if (!module.target.targetFile || values.has(module.target.targetFile)) continue;
    values.set(module.target.targetFile, [{
      genesisFile: module.programPath,
      manifestPath: module.ownershipPath,
      role: 'primary',
      inferred: true,
    }]);
  }
  return values;
}

async function inputStates(projectRoot, files) {
  const states = [];
  for (const file of files) {
    states.push({
      path: file,
      state: await pathState(path.join(projectRoot, file), false),
    });
  }
  return states;
}

export async function discoverConversion({
  projectRoot,
  paths = [],
  scopeDefinitions = null,
  gitContext,
  stackContextPaths = [],
}) {
  const root = path.resolve(projectRoot);
  const [project, finalArtifactConfig, scopes, listedFiles, ignored] = await Promise.all([
    readProjectIndex(root),
    readFinalArtifactConfig(root),
    scopeDefinitions === null
      ? normalizeScopes(root, paths)
      : Promise.resolve(scopeDefinitions),
    gitVisibleFiles(gitContext),
    gitIgnoredEntries(gitContext),
  ]);
  const fileAnchors = scopes
    .filter((scope) => !scope.directory)
    .map((scope) => scope.path)
    .sort();
  const workingTreeChanges = await changedGitPaths(gitContext, gitContext.head);
  const visibleFiles = [];
  for (const file of listedFiles) {
    if ((await pathState(path.join(root, file), false)).exists) visibleFiles.push(file);
  }
  const visibleFileSet = new Set(visibleFiles);
  const anchoredPrograms = anchoredProgramModules(
    scopes,
    project,
    visibleFileSet,
  );
  const unestablishedPrograms = unestablishedProgramModules(
    project,
    visibleFileSet,
    anchoredPrograms,
  );
  const unestablishedProgramAnchors = anchoredPrograms.filter(
    (module) => !module.established,
  );
  const semanticProgramAnchors = unestablishedProgramAnchors.filter(
    (module) => module.planningRequired,
  );
  const anchoredProgramPaths = new Set(
    semanticProgramAnchors.map((module) => module.genesisFile),
  );
  const inScope = scopeMatcher(scopes, project);
  const modules = await moduleClassifications(root, project);
  const claims = implementationClaims(project);
  const supportedUnowned = [];
  const unsupportedProduction = [];
  const unclassified = [];
  const finalArtifacts = [];
  const tests = [];
  const generatedOrIgnored = ignored.map((file) => ({ path: file, reason: 'ignored by Git' }));
  const metadata = [];
  for (const file of visibleFiles) {
    if (
      file === STACK_PROJECTION_PATH
      || file.startsWith('.genesis/index/')
    ) {
      generatedOrIgnored.push({ path: file, reason: 'generated semantic projection' });
      continue;
    }
    if (
      file.startsWith('genesis/')
      || file.startsWith('.genesis/ownership/')
      || file === FINAL_ARTIFACT_CONFIG
    ) {
      metadata.push(file);
      continue;
    }
    const implicitAuxiliary = project.modules.some((module) => (
      !module.ownership
      && !anchoredProgramPaths.has(module.programPath)
      && module.target.auxiliaryRoot
      && file.startsWith(module.target.auxiliaryRoot)
    ));
    if (claims.has(file) || implicitAuxiliary) continue;
    if (isGeneratedPath(file)) {
      generatedOrIgnored.push({ path: file, reason: 'generated directory' });
    } else if (isTestPath(file)) {
      tests.push({ path: file, supported: supportedImplementation(file), inScope: inScope(file) });
    } else if (explicitlyFinal(file, finalArtifactConfig.paths)) {
      finalArtifacts.push({ path: file, reason: 'explicit final-artifact exception' });
    } else if (supportedImplementation(file)) {
      supportedUnowned.push({ path: file, inScope: inScope(file) });
    } else if (unsupportedProductionPath(file)) {
      unsupportedProduction.push({
        path: file,
        inScope: inScope(file),
        reason: 'source-like implementation without a supported primary translator',
      });
    } else if (retainedArtifactPath(file)) {
      finalArtifacts.push({ path: file, reason: 'retained data, asset, or declarative project artifact' });
    } else {
      unclassified.push({
        path: file,
        inScope: inScope(file),
        reason: 'no deterministic implementation or retained-artifact classification',
      });
    }
  }
  const sourceCandidates = new Set([
    ...supportedUnowned.map((entry) => entry.path),
    ...unsupportedProduction.map((entry) => entry.path),
    ...unclassified.map((entry) => entry.path),
    ...modules.ownedPrimaries.map((entry) => entry.path),
    ...modules.ownedAuxiliaries.map((entry) => entry.path),
    ...semanticProgramAnchors
      .map((entry) => entry.primary)
      .filter(Boolean),
    ...unestablishedPrograms
      .map((entry) => entry.primary)
      .filter(Boolean),
  ]);
  const source = await sourceGraph(
    root,
    visibleFiles.filter((file) => sourceCandidates.has(file)),
  );
  const conflicts = project.ownership.diagnostics.filter((entry) => (
    entry.code === 'OWNERSHIP_CONFLICT'
    || entry.code === 'OWNERSHIP_PATH_SYMBOLIC'
    || entry.code === 'OWNERSHIP_MANIFEST_MALFORMED'
    || entry.code === 'OWNERSHIP_MODULE_MISMATCH'
    || entry.code === 'OWNERSHIP_PRIMARY_INVALID'
    || entry.code === 'OWNERSHIP_AUXILIARY_INVALID'
    || entry.code === 'OWNERSHIP_PATH_INVALID'
  ));
  const deterministicActions = [];
  for (const module of modules.partial) {
    if (anchoredProgramPaths.has(module.genesisFile)) continue;
    if (!inScope(module.genesisFile) && !inScope(module.primary)) continue;
    if (module.reasons.some((reason) => reason.includes('missing or invalid ownership'))) {
      deterministicActions.push({
        kind: 'create-ownership',
        genesisFile: module.genesisFile,
        primary: module.primary,
      });
    }
    if (module.reasons.includes('missing projection') || module.reasons.includes('stale projection')) {
      deterministicActions.push({
        kind: 'refresh-projection',
        genesisFile: module.genesisFile,
        projectionPath: module.projectionPath,
      });
    }
    if (module.reasons.includes('missing primary implementation')) {
      deterministicActions.push({
        kind: 'create-implementation',
        genesisFile: module.genesisFile,
        primary: module.primary,
      });
    }
  }
  deterministicActions.sort((left, right) => (
    left.genesisFile.localeCompare(right.genesisFile)
    || left.kind.localeCompare(right.kind)
  ));
  supportedUnowned.sort((left, right) => left.path.localeCompare(right.path));
  unsupportedProduction.sort((left, right) => left.path.localeCompare(right.path));
  unclassified.sort((left, right) => left.path.localeCompare(right.path));
  finalArtifacts.sort((left, right) => left.path.localeCompare(right.path));
  tests.sort((left, right) => left.path.localeCompare(right.path));
  generatedOrIgnored.sort((left, right) => left.path.localeCompare(right.path));
  const inspectedPaths = [...new Set([
    ...stackContextPaths,
    ...workingTreeChanges,
    ...visibleFiles.filter((file) => (
      !isGeneratedPath(file)
      && !file.startsWith('.genesis/index/')
    )),
  ])].sort();
  const inventory = {
    completeModules: modules.complete,
    partialModules: modules.partial,
    ownedPrimaries: modules.ownedPrimaries,
    ownedAuxiliaries: modules.ownedAuxiliaries,
    supportedUnowned,
    unsupportedProduction,
    unclassified,
    finalArtifacts,
    tests,
    generatedOrIgnored,
    missingOwnedFiles: modules.missingOwnedFiles,
    ownershipConflicts: conflicts,
    orphanedGenesisModules: modules.orphaned,
    anchoredPrograms,
    unestablishedPrograms,
    metadata,
  };
  const states = await inputStates(root, inspectedPaths);
  const anchorDiagnostics = unestablishedProgramAnchors
    .filter((module) => !module.valid)
    .map((module) => ({
      code: 'CONVERSION_PROGRAM_ANCHOR_INVALID',
      message: `Anchored Program is structurally invalid: ${module.genesisFile}`,
      details: {
        genesisFile: module.genesisFile,
        diagnostics: module.diagnostics,
      },
    }));
  return {
    inputHash: sha256(stableJson(states)),
    inputStates: states,
    inspectedPaths,
    inventory,
    source,
    scopes,
    fileAnchors,
    workingTreeChanges,
    stackContextPaths: [...stackContextPaths].sort(),
    deterministicActions,
    semanticPlanningRequired: [
      ...supportedUnowned,
      ...unsupportedProduction,
      ...unclassified,
    ].some((file) => file.inScope)
      || semanticProgramAnchors.length > 0,
    anchorDiagnostics,
    blocked: conflicts.length > 0 || anchorDiagnostics.length > 0,
  };
}

export function conversionDiscoveryHash(discovery) {
  return sha256(stableJson({
    inputHash: discovery.inputHash,
    inventory: discovery.inventory,
    scopes: discovery.scopes,
    fileAnchors: discovery.fileAnchors,
    workingTreeChanges: discovery.workingTreeChanges,
    deterministicActions: discovery.deterministicActions,
  }));
}

export {
  FINAL_ARTIFACT_CONFIG,
  isTestPath,
  supportedImplementation,
};
