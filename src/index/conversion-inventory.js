import { lstat } from 'node:fs/promises';
import path from 'node:path';

import { readBlueprint } from './blueprint.js';
import { asDiagnostic, fail } from './errors.js';
import {
  generatedValueBundleMarkers,
  manifestExposesTarget,
  nearestPackageContext,
} from './graph.js';
import { changedGitEntries } from './git.js';
import { projectionPathFor } from './check.js';
import { inspectMachineBindings } from './machine-binding-status.js';
import { resolveFileDocumentReference } from './file-document.js';
import { gitVisibleFiles, runGit } from './process.js';
import { readProjectIndex } from './project-index.js';
import {
  isOrdinaryProgramModulePath,
  isReservedProgramPath,
} from './program-paths.js';
import {
  PROGRAM_RECEIPT_PATH,
  readProgramReceipt,
} from './program-receipt.js';
import { sourceFactsForFile } from './source.js';
import {
  semanticDefaultEntry,
  semanticDefaultHash,
  semanticDefaultIncludeClosure,
} from './semantic-default-catalog.js';
import { readTechnologyStack, STACK_PROJECTION_PATH } from './stack.js';
import { targetAdapterForPath } from './target-adapters.js';
import {
  flattenManifestTargets,
  isSupportedTargetPath,
  normalizeRelative,
  pathState,
  readRegularFileInside,
  relativeInside,
  sha256,
  stableJson,
  toPosix,
  wildcardMatch,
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
const PACKAGE_CURRENTNESS_METADATA = '.genesis/package-currentness.json';
const MAX_ACCEPTED_PROGRAM_CONTRACT_CHARACTERS = 256 * 1024;
const MAX_ACCEPTED_PROGRAM_CONTRACT_TOTAL_CHARACTERS = 768 * 1024;
const MAX_TEST_ANALYSIS_DIAGNOSTICS = 1024;
const MAX_TEST_ANALYSIS_DIAGNOSTICS_PER_FILE = 64;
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
  return segments.some((segment) => (
    ['__tests__', 'e2e', 'spec', 'test', 'tests'].includes(segment)
  ))
    || name.includes('.test.')
    || name.includes('.spec.');
}

function isGeneratedPath(file) {
  return file.split('/').some((segment) => GENERATED_DIRECTORIES.has(segment));
}

function supportedImplementation(file, { selectedFileDocument = true } = {}) {
  const adapter = targetAdapterForPath(file);
  return isSupportedTargetPath(file)
    && !file.startsWith('genesis/')
    && !file.startsWith('.genesis/')
    && (adapter?.id !== 'document' || selectedFileDocument);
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
  if (targetAdapterForPath(importer)?.id === 'document') {
    const target = resolveFileDocumentReference(importer, specifier);
    return target ? [target] : [];
  }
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

function moduleUrlTargets(importer, specifier) {
  const pathOnly = specifier.split(/[?#]/u, 1)[0];
  if (
    !pathOnly
    || pathOnly.startsWith('/')
    || pathOnly.startsWith('//')
    || /^[A-Za-z][A-Za-z0-9+.-]*:/u.test(pathOnly)
  ) return [];
  const base = path.posix.normalize(
    path.posix.join(path.posix.dirname(importer), pathOnly),
  );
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

function exactExportTargets(value) {
  const targets = flattenManifestTargets(value);
  if (
    targets.length === 0
    || targets.some((target) => (
      typeof target !== 'string'
      || !target.startsWith('./')
      || target.includes('*')
    ))
  ) return null;
  const unique = [...new Set(targets)];
  return unique.length === 1 ? unique : null;
}

async function currentPackageImportTarget(projectRoot, importer, specifier) {
  if (typeof specifier !== 'string' || specifier.startsWith('.')) return null;
  const packageContext = await nearestPackageContext(projectRoot, importer);
  const packageName = packageContext?.manifest?.name;
  if (typeof packageName !== 'string' || !packageName) return null;
  let subpath;
  if (specifier === packageName) subpath = '.';
  else if (specifier.startsWith(`${packageName}/`)) {
    subpath = `./${specifier.slice(packageName.length + 1)}`;
  } else return null;
  const exportsValue = packageContext.manifest.exports;
  let mapping;
  if (typeof exportsValue === 'string' || Array.isArray(exportsValue)) {
    if (subpath !== '.') return null;
    mapping = exportsValue;
  } else if (exportsValue && typeof exportsValue === 'object') {
    const keys = Object.keys(exportsValue);
    if (keys.some((key) => key.startsWith('.'))) {
      if (Object.hasOwn(exportsValue, subpath)) mapping = exportsValue[subpath];
      else {
        const matchingWildcard = keys.find((key) => (
          key.includes('*') && wildcardMatch(key, subpath)
        ));
        if (!matchingWildcard) return null;
        fail(
          'CONVERSION_PACKAGE_IMPORT_AMBIGUOUS',
          `Current-package import uses an unsupported wildcard export mapping: ${specifier}`,
          {
            importer,
            manifestPath: toPosix(path.relative(projectRoot, packageContext.manifestPath)),
            specifier,
            subpath,
            exportKey: matchingWildcard,
          },
        );
      }
    } else {
      if (subpath !== '.') return null;
      mapping = exportsValue;
    }
  } else return null;
  const targets = exactExportTargets(mapping);
  if (targets === null) {
    fail(
      'CONVERSION_PACKAGE_IMPORT_AMBIGUOUS',
      `Current-package import has an ambiguous conditional export mapping: ${specifier}`,
      {
        importer,
        manifestPath: toPosix(path.relative(projectRoot, packageContext.manifestPath)),
        specifier,
        subpath,
      },
    );
  }
  const target = path.posix.normalize(path.posix.join(
    packageContext.relativeDirectory || '.',
    targets[0].slice(2),
  ));
  if (target === '..' || target.startsWith('../') || path.posix.isAbsolute(target)) {
    fail(
      'CONVERSION_PACKAGE_IMPORT_AMBIGUOUS',
      `Current-package import resolves outside the project: ${specifier}`,
      { importer, specifier, target },
    );
  }
  return target;
}

function manifestValueMatchesTarget(value, candidate) {
  return flattenManifestTargets(value).some((target) => {
    if (typeof target !== 'string') return false;
    const normalized = target.startsWith('./') ? target : `./${target}`;
    return normalized.includes('*')
      ? wildcardMatch(normalized, candidate)
      : normalized === candidate;
  });
}

function packageBoundaryDetails(packageContext, projectRoot, file) {
  if (!packageContext) return null;
  const candidate = `./${toPosix(path.relative(
    packageContext.directory,
    path.join(projectRoot, file),
  ))}`;
  const { manifest } = packageContext;
  const subpaths = [];
  if (manifest.exports !== undefined) {
    const exportsValue = manifest.exports;
    const keys = exportsValue && typeof exportsValue === 'object' && !Array.isArray(exportsValue)
      ? Object.keys(exportsValue)
      : [];
    const subpathMap = keys.some((key) => key.startsWith('.'));
    if (subpathMap) {
      for (const subpath of keys) {
        if (subpath.startsWith('.') && manifestValueMatchesTarget(exportsValue[subpath], candidate)) {
          subpaths.push(subpath);
        }
      }
    } else if (manifestValueMatchesTarget(exportsValue, candidate)) {
      subpaths.push('.');
    }
  } else if (
    manifestValueMatchesTarget(manifest.main, candidate)
    || manifestValueMatchesTarget(manifest.module, candidate)
  ) {
    subpaths.push('.');
  }
  const commands = [];
  if (typeof manifest.bin === 'string') {
    if (manifestValueMatchesTarget(manifest.bin, candidate)) {
      commands.push(String(manifest.name || '').replace(/^@[^/]+\//u, ''));
    }
  } else if (manifest.bin && typeof manifest.bin === 'object' && !Array.isArray(manifest.bin)) {
    for (const [name, target] of Object.entries(manifest.bin)) {
      if (manifestValueMatchesTarget(target, candidate)) commands.push(name);
    }
  }
  if (subpaths.length === 0 && commands.length === 0) return null;
  return {
    manifestPath: toPosix(path.relative(projectRoot, packageContext.manifestPath)),
    name: typeof manifest.name === 'string' ? manifest.name : null,
    target: candidate,
    subpaths: [...new Set(subpaths)].sort(),
    commands: [...new Set(commands)].sort(),
  };
}

async function sourceGraph(
  projectRoot,
  files,
  {
    fileDocumentBoundaries = new Set(),
    visibleFiles = files,
  } = {},
) {
  const facts = new Map();
  const diagnostics = [];
  const testDiagnostics = [];
  for (const file of files) {
    const testFile = isTestPath(file);
    try {
      if (testFile) {
        if (!targetAdapterForPath(file)) {
          facts.set(file, {
            imports: [],
            diagnostics: [{
              code: 'UNANALYZABLE_TEST',
              message: `Test path has no installed source analyzer: ${file}.`,
              details: { file },
            }],
          });
          continue;
        }
        const sourceFacts = await sourceFactsForFile(projectRoot, file);
        // Tests are relationship evidence, never architecture evidence. Keep
        // only imports and bounded unresolved-load diagnostics. The latter
        // cannot establish a boundary, but must remain visible so a changed
        // implementation cannot silently outrun unanalyzable test coverage.
        const fileDiagnostics = (sourceFacts.diagnostics || []).filter((entry) => (
          entry.code === 'DYNAMIC_SOURCE_IMPORT'
          || entry.code === 'DYNAMIC_SOURCE_REQUIRE'
          || entry.code === 'POTENTIAL_DYNAMIC_MODULE_URL_REFERENCE'
          || entry.code === 'UNANALYZABLE_TEST'
        ));
        if (fileDiagnostics.length > MAX_TEST_ANALYSIS_DIAGNOSTICS_PER_FILE) {
          fail(
            'CONVERSION_TEST_ANALYSIS_TOO_LARGE',
            `Test analysis exceeds the per-file diagnostic bound: ${file}`,
            {
              path: file,
              maximumDiagnostics: MAX_TEST_ANALYSIS_DIAGNOSTICS_PER_FILE,
              observedDiagnostics: fileDiagnostics.length,
            },
          );
        }
        facts.set(file, {
          imports: sourceFacts.imports || [],
          diagnostics: fileDiagnostics,
        });
        continue;
      }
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
      if (testFile) {
        const value = asDiagnostic(error);
        testDiagnostics.push({
          code: 'TEST_SOURCE_ANALYSIS_FAILED',
          message: `Test source could not be analyzed: ${file}.`,
          details: { path: file, causeCode: value.code },
        });
      } else {
        diagnostics.push({
          ...asDiagnostic(error),
          details: { ...(error?.details || {}), path: file },
        });
      }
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
  const visible = new Set(visibleFiles);
  const edges = [];
  for (const [from, value] of facts) {
    for (const imported of value.imports || []) {
      const exactExecutionTarget = (
        imported.execution === 'node-script'
        && typeof imported.projectTarget === 'string'
        && known.has(imported.projectTarget)
      ) ? imported.projectTarget : null;
      const relativeTarget = exactExecutionTarget || (
        imported.url
          ? moduleUrlTargets(from, imported.source)
          : relativeImportTargets(from, imported.source)
      )
        .find((candidate) => known.has(candidate));
      const packageTarget = relativeTarget
        ? null
        : await currentPackageImportTarget(projectRoot, from, imported.source);
      const to = relativeTarget || (known.has(packageTarget) ? packageTarget : null);
      if (!to) continue;
      edges.push({
        from,
        to,
        names: imported.names.map((entry) => entry.imported).sort(),
        test: isTestPath(from),
        ...(exactExecutionTarget ? { execution: 'node-script' } : {}),
      });
    }
  }
  const resourceEdges = [];
  for (const [from, value] of facts) {
    if (isTestPath(from)) continue;
    for (const to of value.resources || []) {
      if (
        !visible.has(to)
        || isGeneratedPath(to)
        || to.startsWith('genesis/')
        || to.startsWith('.genesis/')
      ) continue;
      resourceEdges.push({ from, to });
    }
  }
  for (const [file, value] of facts) {
    if (!isTestPath(file)) continue;
    for (const diagnostic of value.diagnostics || []) {
      const target = typeof diagnostic.details?.source === 'string'
        ? moduleUrlTargets(file, diagnostic.details.source).find(
          (candidate) => known.has(candidate) && !isTestPath(candidate),
        ) || null
        : null;
      testDiagnostics.push({
        code: diagnostic.code,
        message: diagnostic.message,
        details: {
          ...diagnostic.details,
          path: file,
          ...(target ? { target } : {}),
        },
      });
    }
  }
  if (testDiagnostics.length > MAX_TEST_ANALYSIS_DIAGNOSTICS) {
    fail(
      'CONVERSION_TEST_ANALYSIS_TOO_LARGE',
      'Test analysis exceeds the whole-project diagnostic bound.',
      {
        maximumDiagnostics: MAX_TEST_ANALYSIS_DIAGNOSTICS,
        observedDiagnostics: testDiagnostics.length,
      },
    );
  }
  edges.sort((left, right) => (
    left.from.localeCompare(right.from)
    || left.to.localeCompare(right.to)
    || JSON.stringify(left.names).localeCompare(JSON.stringify(right.names))
  ));
  resourceEdges.sort((left, right) => (
    left.from.localeCompare(right.from)
    || left.to.localeCompare(right.to)
  ));
  const evidence = [];
  for (const [file, value] of facts) {
    const testFile = isTestPath(file);
    if (testFile) continue;
    const packageContext = await nearestPackageContext(projectRoot, file);
    const packageBoundary = manifestExposesTarget(packageContext, projectRoot, file);
    const packageBoundaryDetailsValue = packageBoundaryDetails(
      packageContext,
      projectRoot,
      file,
    );
    const commandBoundary = Boolean(value.entrypoint) || file.startsWith('bin/');
    const descriptorBoundary = file.endsWith('package.descriptor.mjs');
    const packageDescriptor = descriptorBoundary
      ? {
        manifestPath: packageContext
          ? toPosix(path.relative(projectRoot, packageContext.manifestPath))
          : null,
      }
      : null;
    const processBoundary = commandBoundary || descriptorBoundary;
    const componentCandidate = file.endsWith('.vue');
    const documentBoundary = (
      file.endsWith('.html')
      || (
        targetAdapterForPath(file)?.id === 'document'
        && fileDocumentBoundaries.has(file)
      )
    );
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
      packageBoundary: packageBoundaryDetailsValue,
      packageDescriptor,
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
  testDiagnostics.sort((left, right) => (
    left.details.path.localeCompare(right.details.path)
    || left.code.localeCompare(right.code)
  ));
  return {
    diagnostics,
    testDiagnostics,
    edges,
    resourceEdges,
    files: evidence,
  };
}

async function linkedFileDocumentClosure(projectRoot, seeds, visibleFiles) {
  const visible = new Set(visibleFiles);
  const selected = new Set(seeds);
  const queue = [...selected].sort();
  while (queue.length > 0) {
    const file = queue.shift();
    let facts;
    try {
      facts = await sourceFactsForFile(projectRoot, file);
    } catch {
      continue;
    }
    for (const imported of facts.imports || []) {
      const target = relativeImportTargets(file, imported.source).find((candidate) => (
        visible.has(candidate)
        && !candidate.startsWith('genesis/')
        && !candidate.startsWith('.genesis/')
        && targetAdapterForPath(candidate)?.id === 'document'
      ));
      if (!target || selected.has(target)) continue;
      selected.add(target);
      queue.push(target);
      queue.sort();
    }
  }
  return selected;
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
  const ownedResources = [];
  for (const module of project.modules) {
    if (!module.target.targetFile) continue;
    const moduleDiagnostics = project.ownership.diagnosticsByProgram.get(module.programPath) || [];
    const projection = await projectionCurrent(projectRoot, module);
    const primaryState = await pathState(path.join(projectRoot, module.target.targetFile), false);
    const packageContext = await nearestPackageContext(
      projectRoot,
      module.target.targetFile,
    );
    const packageBoundary = packageBoundaryDetails(
      packageContext,
      projectRoot,
      module.target.targetFile,
    );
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
        const collection = file.role === 'primary'
          ? ownedPrimaries
          : file.role === 'resource'
            ? ownedResources
            : ownedAuxiliaries;
        collection.push({
          path: file.path,
          genesisFile: module.programPath,
        });
      }
    }
    const summary = {
      ...programContractSummary(module),
      packageBoundary,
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
  ownedResources.sort((left, right) => left.path.localeCompare(right.path));
  missingOwnedFiles.sort((left, right) => left.path.localeCompare(right.path));
  return {
    complete,
    partial,
    orphaned,
    missingOwnedFiles,
    ownedPrimaries,
    ownedAuxiliaries,
    ownedResources,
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

function acceptedProgramModules(project, programReceipt) {
  if (
    programReceipt.valid !== true
    || programReceipt.programCurrent !== true
    || !programReceipt.receipt
  ) return [];
  const accepted = new Set(
    programReceipt.receipt.programFiles.map((entry) => entry.path),
  );
  let totalContractCharacters = 0;
  return project.modules
    .filter((module) => accepted.has(module.programPath))
    .sort((left, right) => left.programPath.localeCompare(right.programPath))
    .map((module) => {
      const machineBindingRequired = (
        isOrdinaryProgramModulePath(module.programPath)
        && !module.test
      );
      const resolvedDefaults = (
        project.program?.resolvedDefaultsByPath?.get(module.programPath) || []
      ).filter((reference) => Object.hasOwn(reference, 'semanticHash'));
      const semanticDefaultIds = new Set(resolvedDefaults.flatMap((reference) => [
        reference.id,
        ...(reference.includedDefaults || []),
      ]));
      const semanticDefaultCatalog = project.program?.semanticDefaultCatalog || null;
      const behaviorContract = {
        preamble: module.parsed.preamble,
        externalConsumers: module.parsed.externalConsumers || null,
        contracts: module.parsed.provides.map((provide) => ({
          name: provide.name,
          kind: provide.kind,
          owner: provide.owner || null,
          memberKind: provide.memberKind || null,
          description: provide.description,
          typeReferences: [...(provide.typeReferences || [])],
        })),
        semanticDefaults: {
          catalogVersion: semanticDefaultCatalog?.catalogVersion || null,
          references: resolvedDefaults,
          definitions: semanticDefaultCatalog
            ? semanticDefaultCatalog.entries
              .filter((entry) => semanticDefaultIds.has(entry.id))
              .map((entry) => ({
                id: entry.id,
                semanticHash: semanticDefaultHash(
                  semanticDefaultCatalog,
                  entry.id,
                ),
                includeClosure: [...semanticDefaultIncludeClosure(
                  semanticDefaultCatalog,
                  entry.id,
                )],
                definition: semanticDefaultEntry(
                  semanticDefaultCatalog,
                  entry.id,
                  { required: true },
                ),
              }))
            : [],
        },
      };
      const contractCharacters = stableJson(behaviorContract).length;
      if (contractCharacters > MAX_ACCEPTED_PROGRAM_CONTRACT_CHARACTERS) {
        fail(
          'CONVERSION_ACCEPTED_PROGRAM_CONTEXT_TOO_LARGE',
          `Accepted Program behavior exceeds the per-module conversion-planner bound: ${module.programPath}`,
          {
            genesisFile: module.programPath,
            maximumCharacters: MAX_ACCEPTED_PROGRAM_CONTRACT_CHARACTERS,
            observedCharacters: contractCharacters,
          },
        );
      }
      totalContractCharacters += contractCharacters;
      if (totalContractCharacters > MAX_ACCEPTED_PROGRAM_CONTRACT_TOTAL_CHARACTERS) {
        fail(
          'CONVERSION_ACCEPTED_PROGRAM_CONTEXT_TOO_LARGE',
          'Accepted Program behavior exceeds the total conversion-planner authority bound.',
          {
            genesisFile: module.programPath,
            maximumCharacters: MAX_ACCEPTED_PROGRAM_CONTRACT_TOTAL_CHARACTERS,
            observedCharacters: totalContractCharacters,
          },
        );
      }
      return {
        ...programContractSummary(module),
        ...behaviorContract,
        machineBindingRequired,
        machineBindingEstablished: machineBindingRequired
          ? Boolean(module.ownership)
          : null,
      };
    });
}

function controllerAccountedChangeRecords({
  acceptedPrograms,
  programReceipt,
  runtimeResourcePaths = new Set(),
  workingTreeChanges,
}) {
  const acceptedPaths = new Set(acceptedPrograms.map((entry) => entry.genesisFile));
  const acceptedProgramCurrent = acceptedPrograms.length > 0
    && programReceipt.valid === true
    && programReceipt.programCurrent === true;
  return workingTreeChanges.flatMap((entry) => {
    let reason = null;
    if (entry.status === 'deleted') reason = 'deleted-absence';
    else if (acceptedPaths.has(entry.path)) reason = 'accepted-program-authority';
    else if (acceptedProgramCurrent && entry.path === PROGRAM_RECEIPT_PATH) {
      reason = 'accepted-program-receipt';
    } else if (
      acceptedProgramCurrent
      && programReceipt.blueprintCurrent === true
      && entry.path === programReceipt.receipt.blueprint.path
    ) {
      reason = 'accepted-blueprint-authority';
    } else if (runtimeResourcePaths.has(entry.path)) {
      reason = 'runtime-resource-authority';
    }
    return reason === null ? [] : [{ ...entry, reason }];
  });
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
  const [
    blueprint,
    project,
    finalArtifactConfig,
    scopes,
    listedFiles,
    ignored,
    programReceipt,
  ] = await Promise.all([
    readBlueprint(root),
    readProjectIndex(root),
    readFinalArtifactConfig(root),
    scopeDefinitions === null
      ? normalizeScopes(root, paths)
      : Promise.resolve(scopeDefinitions),
    gitVisibleFiles(gitContext),
    gitIgnoredEntries(gitContext),
    readProgramReceipt(root),
  ]);
  const fileAnchors = scopes
    .filter((scope) => !scope.directory)
    .map((scope) => scope.path)
    .sort();
  const selectedFileDocuments = new Set(
    fileAnchors.filter((file) => targetAdapterForPath(file)?.id === 'document'),
  );
  const workingTreeChanges = await changedGitEntries(gitContext, gitContext.head);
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
  let acceptedPrograms = acceptedProgramModules(project, programReceipt);
  if (acceptedPrograms.some((entry) => entry.machineBindingRequired === true)) {
    const stack = await readTechnologyStack(root, { required: true });
    const bindings = new Map((await inspectMachineBindings({
      analysis: project.program,
      modules: project.modules,
      ownershipDiagnosticsByProgram: project.ownership.diagnosticsByProgram,
      projectRoot: root,
      stack,
    })).map((entry) => [entry.programPath, entry]));
    acceptedPrograms = acceptedPrograms.map((entry) => ({
      ...entry,
      machineBindingStatus: entry.machineBindingRequired
        ? bindings.get(entry.genesisFile)?.status || 'unbound'
        : null,
    }));
  } else {
    acceptedPrograms = acceptedPrograms.map((entry) => ({
      ...entry,
      machineBindingStatus: null,
    }));
  }
  let controllerAccountedChanges = controllerAccountedChangeRecords({
    acceptedPrograms,
    programReceipt,
    workingTreeChanges,
  });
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
  const orphanedOwnershipManifests = [
    ...(project.ownership.orphanedManifests || new Map()).values(),
  ].map((entry) => ({
    manifestPath: entry.manifestPath,
    programFile: entry.value.programFile || entry.value.genesisFile,
    files: entry.value.files.map(({ path: file, role }) => ({
      path: file,
      role,
    })),
  })).sort((left, right) => left.manifestPath.localeCompare(right.manifestPath));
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
      || file === PACKAGE_CURRENTNESS_METADATA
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
      tests.push({
        path: file,
        supported: supportedImplementation(file, {
          selectedFileDocument: selectedFileDocuments.has(file),
        }),
        inScope: inScope(file),
      });
    } else if (explicitlyFinal(file, finalArtifactConfig.paths)) {
      finalArtifacts.push({ path: file, reason: 'explicit final-artifact exception' });
    } else if (supportedImplementation(file, {
      selectedFileDocument: selectedFileDocuments.has(file),
    })) {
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
    ...tests.map((entry) => entry.path),
    ...modules.ownedPrimaries.map((entry) => entry.path),
    ...modules.ownedAuxiliaries.map((entry) => entry.path),
    ...modules.ownedResources.map((entry) => entry.path),
    ...anchoredPrograms
      .map((entry) => entry.primary)
      .filter(Boolean),
    ...semanticProgramAnchors
      .map((entry) => entry.primary)
      .filter(Boolean),
    ...unestablishedPrograms
      .map((entry) => entry.primary)
      .filter(Boolean),
  ]);
  const fileDocumentBoundaries = new Set([
    ...selectedFileDocuments,
    ...modules.ownedPrimaries
      .map(({ path: file }) => file)
      .filter((file) => targetAdapterForPath(file)?.id === 'document'),
    ...semanticProgramAnchors
      .map(({ primary }) => primary)
      .filter((file) => file && targetAdapterForPath(file)?.id === 'document'),
    ...unestablishedPrograms
      .map(({ primary }) => primary)
      .filter((file) => file && targetAdapterForPath(file)?.id === 'document'),
  ]);
  const linkedFileDocuments = await linkedFileDocumentClosure(
    root,
    fileDocumentBoundaries,
    visibleFiles,
  );
  for (const file of linkedFileDocuments) sourceCandidates.add(file);
  const source = await sourceGraph(
    root,
    visibleFiles.filter((file) => sourceCandidates.has(file)),
    { fileDocumentBoundaries, visibleFiles },
  );
  const runtimeResourceConsumers = new Map();
  for (const edge of source.resourceEdges || []) {
    if (!runtimeResourceConsumers.has(edge.to)) {
      runtimeResourceConsumers.set(edge.to, new Set());
    }
    runtimeResourceConsumers.get(edge.to).add(edge.from);
  }
  const selectedSourceClosure = new Set(
    (source.files || []).filter(({ path: file }) => inScope(file)).map(({ path: file }) => file),
  );
  let closureChanged = true;
  while (closureChanged) {
    closureChanged = false;
    for (const edge of source.edges || []) {
      if (edge.test || !selectedSourceClosure.has(edge.from) || selectedSourceClosure.has(edge.to)) {
        continue;
      }
      selectedSourceClosure.add(edge.to);
      closureChanged = true;
    }
  }
  const runtimeResources = [...runtimeResourceConsumers]
    .map(([file, consumers]) => {
      const orderedConsumers = [...consumers].sort();
      return {
        path: file,
        consumers: orderedConsumers,
        inScope: inScope(file) || orderedConsumers.some((consumer) => (
          selectedSourceClosure.has(consumer)
        )),
      };
    })
    .sort((left, right) => left.path.localeCompare(right.path));
  const runtimeResourcePlanningRequired = runtimeResources.some((entry) => {
    if (!entry.inScope) return false;
    const resourceClaims = (claims.get(entry.path) || []).filter(
      (claim) => claim.role === 'resource',
    );
    if (resourceClaims.length !== 1) return true;
    const owner = resourceClaims[0].genesisFile;
    return entry.consumers.some((consumer) => {
      const consumerOwners = new Set(
        (claims.get(consumer) || []).map((claim) => claim.genesisFile),
      );
      return consumerOwners.size !== 1 || !consumerOwners.has(owner);
    });
  });
  const runtimeResourcePaths = new Set(runtimeResources.map(({ path: file }) => file));
  controllerAccountedChanges = controllerAccountedChangeRecords({
    acceptedPrograms,
    programReceipt,
    runtimeResourcePaths: new Set(
      runtimeResources.filter((entry) => entry.inScope).map((entry) => entry.path),
    ),
    workingTreeChanges,
  });
  for (const collection of [
    supportedUnowned,
    unsupportedProduction,
    unclassified,
    finalArtifacts,
  ]) {
    for (let index = collection.length - 1; index >= 0; index -= 1) {
      if (runtimeResourcePaths.has(collection[index].path)) {
        collection.splice(index, 1);
      }
    }
  }
  const validOrphanManifestPaths = new Set(
    orphanedOwnershipManifests.map((entry) => entry.manifestPath),
  );
  const unsafeOrphanManifestPaths = project.ownership.diagnostics
    .filter((entry) => entry.code === 'OWNERSHIP_MANIFEST_ORPHANED')
    .map((entry) => entry.details?.path)
    .filter((file) => (
      typeof file === 'string' && !validOrphanManifestPaths.has(file)
    ));
  const conflicts = project.ownership.diagnostics.filter((entry) => (
    entry.code === 'OWNERSHIP_CONFLICT'
    || entry.code === 'OWNERSHIP_PATH_SYMBOLIC'
    || entry.code === 'OWNERSHIP_MANIFEST_MALFORMED'
    || entry.code === 'OWNERSHIP_MODULE_MISMATCH'
    || entry.code === 'OWNERSHIP_PRIMARY_INVALID'
    || entry.code === 'OWNERSHIP_AUXILIARY_INVALID'
    || entry.code === 'OWNERSHIP_PATH_INVALID'
    || entry.code === 'OWNERSHIP_MANIFEST_ORPHAN_UNSAFE'
  ));
  for (const resource of modules.ownedResources) {
    if (runtimeResourcePaths.has(resource.path)) continue;
    const missing = !visibleFileSet.has(resource.path);
    conflicts.push({
      code: missing
        ? 'CONVERSION_RUNTIME_RESOURCE_MISSING'
        : 'CONVERSION_RUNTIME_RESOURCE_RETIREMENT_UNPROVEN',
      message: missing
        ? `Owned runtime resource is missing: ${resource.path}`
        : `Owned runtime resource is no longer derived from its production consumer: ${resource.path}`,
      details: {
        path: resource.path,
        genesisFile: resource.genesisFile,
        guidance: missing
          ? 'Restore the exact runtime resource before conversion or use an explicit reviewed module workflow.'
          : 'Preserve the runtime read relationship or use an explicit reviewed module workflow to retire the resource.',
      },
    });
  }
  for (const program of acceptedPrograms.filter(
    (entry) => entry.machineBindingStatus === 'invalid',
  )) {
    conflicts.push({
      code: 'CONVERSION_ACCEPTED_BINDING_INVALID',
      message: `Accepted Machine binding is invalid and cannot be replaced safely: ${program.genesisFile}`,
      details: {
        genesisFile: program.genesisFile,
        guidance: 'Repair or remove the invalid ownership metadata through an explicit recovery workflow before conversion.',
      },
    });
  }
  for (const manifestPath of unsafeOrphanManifestPaths) {
    if (conflicts.some((entry) => entry.details?.path === manifestPath)) continue;
    conflicts.push({
      code: 'OWNERSHIP_MANIFEST_ORPHAN_UNSAFE',
      message: `Orphaned ownership manifest cannot be retired safely: ${manifestPath}`,
      details: {
        path: manifestPath,
        guidance: 'Restore or repair the old Program and ownership record before conversion, or remove the malformed metadata through an explicit recovery workflow.',
      },
    });
  }
  conflicts.sort((left, right) => (
    left.code.localeCompare(right.code)
    || left.message.localeCompare(right.message)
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
    ...workingTreeChanges.map((entry) => entry.path),
    ...orphanedOwnershipManifests.flatMap((entry) => [
      entry.manifestPath,
      entry.programFile,
      ...entry.files.map((file) => file.path),
    ]),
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
    ownedResources: modules.ownedResources,
    supportedUnowned,
    unsupportedProduction,
    unclassified,
    finalArtifacts,
    runtimeResources,
    tests,
    generatedOrIgnored,
    missingOwnedFiles: modules.missingOwnedFiles,
    ownershipConflicts: conflicts,
    orphanedGenesisModules: modules.orphaned,
    orphanedOwnershipManifests,
    anchoredPrograms,
    unestablishedPrograms,
    acceptedPrograms,
    packageDescriptors: source.files.flatMap((file) => (
      file.packageDescriptor
        ? [{ path: file.path, ...file.packageDescriptor }]
        : []
    )),
    programAuthority: {
      accepted: programReceipt.valid === true && programReceipt.programCurrent === true,
      blueprintCurrent: programReceipt.blueprintCurrent === true,
      blueprintContentHash: blueprint?.contentHash || null,
      blueprintSourceHash: blueprint?.sourceHash || null,
      receiptStatus: programReceipt.status,
    },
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
    controllerAccountedChanges,
    stackContextPaths: [...stackContextPaths].sort(),
    deterministicActions,
    semanticPlanningRequired: [
      ...supportedUnowned,
      ...unsupportedProduction,
      ...unclassified,
    ].some((file) => file.inScope)
      || runtimeResourcePlanningRequired
      || semanticProgramAnchors.length > 0
      || orphanedOwnershipManifests.length > 0,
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
    controllerAccountedChanges: discovery.controllerAccountedChanges,
    deterministicActions: discovery.deterministicActions,
  }));
}

export {
  FINAL_ARTIFACT_CONFIG,
  MAX_ACCEPTED_PROGRAM_CONTRACT_CHARACTERS,
  MAX_ACCEPTED_PROGRAM_CONTRACT_TOTAL_CHARACTERS,
  isTestPath,
  supportedImplementation,
};
