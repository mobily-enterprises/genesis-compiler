import {
  chmod,
  mkdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import { createCandidate, removeCandidate } from './candidate.js';
import { projectionPathFor } from './check.js';
import { fail } from './errors.js';
import {
  gitContext,
  gitContextsEqual,
  removeCheckpoints,
  writeCheckpoints,
} from './git.js';
import {
  analyzeProgramGraph,
  manifestExposesTarget,
  provideIdentity,
  reachableProgramModules,
} from './graph.js';
import { guardedInstall } from './install.js';
import { projectFileStates } from './initialization-tree.js';
import {
  machineDeslopPolicyIdentity,
  runMachineDeslop,
} from './machine-quality.js';
import {
  assertOwnershipFilesOutsideSubstrate,
  buildOwnershipManifest,
  expectedProgramRevisionAtRoot,
  legacyBindingBoundaryEvidence,
  ownershipAuxiliaryPaths,
  ownershipPathFor,
  ownershipResourcePaths,
} from './ownership.js';
import { parseProgramSource } from './parser.js';
import { isOrdinaryProgramModulePath } from './program-paths.js';
import { readProjectIndex } from './project-index.js';
import { buildProjection } from './projection.js';
import {
  buildRealizationIndex,
  REALIZATION_INDEX_PATH,
  realizedModuleTarget,
} from './realization.js';
import { gitVisibleFiles } from './process.js';
import { currentPairSnapshot } from './snapshot.js';
import { readTechnologyStack } from './stack.js';
import { sourceFactsForFile } from './source.js';
import { resolveSynchronizationInput } from './sync.js';
import { targetAdapterOperation } from './target-adapters.js';
import { validateCandidateModule } from './validate.js';
import {
  normalizeRelative,
  pathState,
  readRegularFileInside,
  relativeInside,
  sha256,
  stableJson,
  statesEqual,
  targetDetails,
  toPosix,
} from './utils.js';

const IMPORT_SOURCE_EXTENSIONS = Object.freeze([
  '.cjs',
  '.css',
  '.html',
  '.js',
  '.json',
  '.mjs',
  '.vue',
]);
const PARSEABLE_IMPLEMENTATION = /\.(?:cjs|html|js|mjs|py|vue)$/u;

function absentState() {
  return { exists: false, hash: null, mode: null };
}

function canonicalDestination(projectRoot, destinationProgramPath) {
  const destination = relativeInside(projectRoot, destinationProgramPath);
  const target = targetDetails(destination);
  if (!isOrdinaryProgramModulePath(destination)) {
    fail(
      'MODULE_MOVE_DESTINATION_INVALID',
      `Module destination must be a realizable genesis/...md identity: ${destination}`,
      { destinationProgramPath: destination },
    );
  }
  return { destination, target, targetBound: Boolean(target.targetFile) };
}

function changedProviderSource(source, oldProgramPath, newProgramPath) {
  const oldPrefix = `@/${oldProgramPath.slice('genesis/'.length)}#`;
  const newPrefix = `@/${newProgramPath.slice('genesis/'.length)}#`;
  return source
    .split('\n')
    .map((line) => (
      /^- \[`[^`\n]+`\]\([^()\s]+\)$/u.test(line.trim())
        ? line.split(oldPrefix).join(newPrefix)
        : line
    ))
    .join('\n');
}

function explicitBoundarySource(source, boundaryKind) {
  if (/^## Boundary$/mu.test(source)) return source;
  return source.replace(
    /\n## Uses\n/u,
    `\n## Boundary\n\n\`${boundaryKind}\`\n\n## Uses\n`,
  );
}

function expectedProgramIdentity(programPath, source, realization = null) {
  const parsed = parseProgramSource(source, { programPath });
  const shorthand = targetDetails(programPath);
  return {
    programPath,
    source,
    parsed,
    projection: buildProjection({
      parsedProgram: parsed,
      programPath,
      programSource: source,
      realization,
    }),
    target: realizedModuleTarget(
      { programPath, target: shorthand },
      realization,
    ),
    test: false,
  };
}

async function validateCandidateProgramGraph({
  projectRoot,
  project,
  oldProgramPath,
  newProgramPath,
  newRealization,
  sources,
}) {
  const modules = project.modules
    .filter((module) => module.programPath !== oldProgramPath)
    .map((module) => expectedProgramIdentity(
      module.programPath,
      sources.get(module.programPath) ?? module.source,
      module.ownership,
    ));
  modules.push(expectedProgramIdentity(
    newProgramPath,
    sources.get(newProgramPath),
    newRealization,
  ));
  modules.sort((left, right) => left.programPath.localeCompare(right.programPath));
  const externalProgramPaths = modules
    .filter((module) => {
      const sourcePath = module.programPath === newProgramPath
        ? oldProgramPath
        : module.programPath;
      return project.ownership.manifests.get(sourcePath)?.value.boundary === 'external';
    })
    .map((module) => module.programPath);
  const analysis = await analyzeProgramGraph(projectRoot, modules, {
    externalProgramPaths,
  });
  const diagnostics = modules.flatMap((module) => (
    analysis.diagnosticsByPath.get(module.programPath) || []
  ).map((diagnostic) => ({
    ...diagnostic,
    programPath: module.programPath,
  })));
  if (diagnostics.length > 0) {
    fail(
      'MODULE_MOVE_PROGRAM_INVALID',
      'The proposed move does not leave a valid complete Program graph.',
      { diagnostics },
    );
  }
  return { analysis, modules };
}

async function plannedOwnershipFileProvenance(projectRoot, files, writes) {
  const values = [];
  for (const file of [...files].sort()) {
    const planned = writes.get(file);
    if (planned) {
      values.push({
        path: file,
        contentHash: sha256(planned.content),
        mode: (planned.mode & 0o111) === 0 ? 0o100644 : 0o100755,
      });
      continue;
    }
    const state = await pathState(path.join(projectRoot, file));
    if (!state.exists || state.symlink || state.special) {
      fail('OWNERSHIP_FILE_MISSING', `Moved ownership has no exact Machine file: ${file}`, {
        path: file,
      });
    }
    values.push({ path: file, contentHash: state.hash, mode: state.mode });
  }
  return values;
}

function pathWithoutSuffix(specifier) {
  const match = specifier.match(/^([^?#]*)([?#].*)?$/u);
  return {
    path: match?.[1] || specifier,
    suffix: match?.[2] || '',
  };
}

function localSpecifierCandidates(importer, specifierPath) {
  let base;
  let form;
  if (specifierPath.startsWith('@/')) {
    base = normalizeRelative(specifierPath.slice(2));
    form = 'alias';
  } else if (specifierPath.startsWith('/') && !specifierPath.startsWith('//')) {
    base = normalizeRelative(specifierPath.slice(1));
    form = 'root';
  } else if (specifierPath.startsWith('.')) {
    base = normalizeRelative(path.posix.join(path.posix.dirname(importer), specifierPath));
    form = 'relative';
  } else {
    return [];
  }
  const values = [{ path: base, style: 'exact', form }];
  if (!path.posix.extname(base)) {
    for (const extension of IMPORT_SOURCE_EXTENSIONS) {
      values.push({ path: `${base}${extension}`, style: 'extension', form });
      values.push({ path: `${base}/index${extension}`, style: 'index', form });
    }
  }
  return values;
}

function resolveLocalSpecifier(importer, specifier, knownFiles) {
  const split = pathWithoutSuffix(specifier);
  const candidate = localSpecifierCandidates(importer, split.path)
    .find((value) => knownFiles.has(value.path));
  return candidate ? { ...candidate, suffix: split.suffix } : null;
}

function displayedTarget(target, style) {
  if (style === 'extension') {
    return target.slice(0, -path.posix.extname(target).length);
  }
  if (style === 'index') {
    return target.replace(/\/index\.[^/]+$/u, '');
  }
  return target;
}

function replacementSpecifier({
  newImporter,
  newTarget,
  resolution,
}) {
  const displayed = displayedTarget(newTarget, resolution.style);
  if (resolution.form === 'alias') return `@/${displayed}${resolution.suffix}`;
  if (resolution.form === 'root') return `/${displayed}${resolution.suffix}`;
  let relative = path.posix.relative(path.posix.dirname(newImporter), displayed);
  if (!relative.startsWith('.')) relative = `./${relative}`;
  return `${relative}${resolution.suffix}`;
}

function escapeRegularExpression(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function replaceQuotedSpecifier(source, from, to) {
  if (from === to) return source;
  const pattern = new RegExp(`(['"])${escapeRegularExpression(from)}\\1`, 'gu');
  return source.replace(pattern, (literal, quote) => `${quote}${to}${quote}`);
}

function packageRelativeTarget(projectRoot, manifestPath, targetFile) {
  const manifestDirectory = path.dirname(path.join(projectRoot, manifestPath));
  const relative = toPosix(path.relative(
    manifestDirectory,
    path.join(projectRoot, targetFile),
  ));
  if (
    relative === '..'
    || relative.startsWith('../')
    || path.posix.isAbsolute(relative)
  ) {
    fail(
      'MODULE_MOVE_PACKAGE_BOUNDARY_CHANGED',
      `Module move would place ${targetFile} outside the package containing ${manifestPath}.`,
      { manifestPath, targetFile },
    );
  }
  return relative;
}

function manifestTargetOccurrences(value, target) {
  if (typeof value === 'string') return value === target ? 1 : 0;
  if (Array.isArray(value)) {
    return value.reduce(
      (total, entry) => total + manifestTargetOccurrences(entry, target),
      0,
    );
  }
  if (value && typeof value === 'object') {
    return Object.values(value).reduce(
      (total, entry) => total + manifestTargetOccurrences(entry, target),
      0,
    );
  }
  return 0;
}

function replaceManifestTarget(source, manifest, oldTarget, newTarget) {
  let updated = source;
  for (const [from, to] of [
    [oldTarget, newTarget],
    [`./${oldTarget}`, `./${newTarget}`],
  ]) {
    const encoded = JSON.stringify(from);
    const totalOccurrences = source.split(encoded).length - 1;
    const boundaryOccurrences = [
      manifest.exports,
      manifest.main,
      manifest.module,
      manifest.bin,
    ].reduce(
      (total, value) => total + manifestTargetOccurrences(value, from),
      0,
    );
    if (totalOccurrences !== boundaryOccurrences) {
      fail(
        'MODULE_MOVE_BOUNDARY_AMBIGUOUS',
        'A package target also appears outside recognized public-entry fields.',
        {
          target: from,
          totalOccurrences,
          boundaryOccurrences,
        },
      );
    }
    updated = updated.split(encoded).join(JSON.stringify(to));
  }
  return updated;
}

async function packageManifestsExposingTarget({
  context,
  projectRoot,
  target,
}) {
  const manifests = (await gitVisibleFiles(context))
    .filter((file) => file === 'package.json' || file.endsWith('/package.json'))
    .filter((file) => {
      const directory = path.posix.dirname(file);
      return directory === '.'
        || target === directory
        || target.startsWith(`${directory}/`);
    });
  const exposing = [];
  for (const manifestPath of manifests) {
    const source = (
      await readRegularFileInside(projectRoot, manifestPath)
    ).toString('utf8');
    let manifest;
    try {
      manifest = JSON.parse(source);
    } catch (error) {
      fail(
        'MODULE_PACKAGE_BOUNDARY_INVALID',
        `Package manifest is not valid JSON: ${manifestPath}`,
        { manifestPath, cause: error.message },
      );
    }
    if (manifestExposesTarget(
      {
        directory: path.dirname(path.join(projectRoot, manifestPath)),
        manifest,
      },
      projectRoot,
      target,
    )) {
      exposing.push(manifestPath);
    }
  }
  return exposing.sort();
}

async function packageBoundaryRewrites({
  boundaryEvidence,
  exposingManifests,
  newTarget,
  oldTarget,
  projectRoot,
}) {
  const rewritten = new Map();
  const manifests = [...new Set(
    [
      ...boundaryEvidence
        .filter((entry) => entry.kind === 'package-export')
        .map((entry) => entry.source),
      ...exposingManifests,
    ],
  )].sort();
  for (const manifestPath of manifests) {
    const source = (
      await readRegularFileInside(projectRoot, manifestPath)
    ).toString('utf8');
    let manifest;
    try {
      manifest = JSON.parse(source);
    } catch (error) {
      fail(
        'MODULE_MOVE_BOUNDARY_INVALID',
        `Package-boundary evidence is not valid JSON: ${manifestPath}`,
        { manifestPath, cause: error.message },
      );
    }
    const directory = path.dirname(path.join(projectRoot, manifestPath));
    const packageContext = { directory, manifest };
    if (!manifestExposesTarget(packageContext, projectRoot, oldTarget)) {
      fail(
        'MODULE_MOVE_BOUNDARY_STALE',
        `Package-boundary evidence does not expose the current primary: ${manifestPath}`,
        { manifestPath, primary: oldTarget },
      );
    }
    const oldRelative = packageRelativeTarget(projectRoot, manifestPath, oldTarget);
    const newRelative = packageRelativeTarget(projectRoot, manifestPath, newTarget);
    const content = replaceManifestTarget(
      source,
      manifest,
      oldRelative,
      newRelative,
    );
    if (content === source) {
      fail(
        'MODULE_MOVE_BOUNDARY_AMBIGUOUS',
        `Package manifest target could not be replaced exactly: ${manifestPath}`,
        { manifestPath, oldTarget, newTarget },
      );
    }
    let updatedManifest;
    try {
      updatedManifest = JSON.parse(content);
    } catch (error) {
      fail(
        'MODULE_MOVE_BOUNDARY_INVALID',
        `Updating the package boundary produced invalid JSON: ${manifestPath}`,
        { manifestPath, cause: error.message },
      );
    }
    if (!manifestExposesTarget(
      { directory, manifest: updatedManifest },
      projectRoot,
      newTarget,
    )) {
      fail(
        'MODULE_MOVE_BOUNDARY_INVALID',
        `Updated package manifest does not expose the moved primary: ${manifestPath}`,
        { manifestPath, primary: newTarget },
      );
    }
    rewritten.set(manifestPath, {
      sourcePath: manifestPath,
      content,
    });
  }
  return rewritten;
}

async function assertPackageBoundaryRemoved({
  boundaryEvidence,
  exposingManifests,
  primary,
  projectRoot,
}) {
  const manifests = [...new Set(
    [
      ...boundaryEvidence
        .filter((entry) => entry.kind === 'package-export')
        .map((entry) => entry.source),
      ...exposingManifests,
    ],
  )].sort();
  for (const manifestPath of manifests) {
    const source = (
      await readRegularFileInside(projectRoot, manifestPath)
    ).toString('utf8');
    let manifest;
    try {
      manifest = JSON.parse(source);
    } catch (error) {
      fail(
        'MODULE_REMOVE_BOUNDARY_INVALID',
        `Package-boundary evidence is not valid JSON: ${manifestPath}`,
        { manifestPath, cause: error.message },
      );
    }
    const packageContext = {
      directory: path.dirname(path.join(projectRoot, manifestPath)),
      manifest,
    };
    if (manifestExposesTarget(packageContext, projectRoot, primary)) {
      fail(
        'MODULE_STILL_EXPOSED',
        `Module cannot be removed while its package manifest still exposes it: ${primary}`,
        {
          manifestPath,
          primary,
          guidance: `Remove the public entry for ${primary} from ${manifestPath}, then run removal again.`,
        },
      );
    }
  }
}

async function implementationRewrites({
  context,
  project,
  movedPaths,
}) {
  const visible = await gitVisibleFiles(context);
  const owned = [...project.ownership.claims.keys()];
  const knownFiles = new Set([
    ...visible,
    ...owned,
    ...movedPaths.keys(),
    ...movedPaths.values(),
  ]);
  const candidates = [...new Set([...visible, ...owned])]
    .filter((file) => (
      PARSEABLE_IMPLEMENTATION.test(file)
      && !file.startsWith('genesis/')
      && !file.startsWith('.genesis/')
    ))
    .sort();
  const rewritten = new Map();
  for (const oldImporter of candidates) {
    const importerMoved = movedPaths.has(oldImporter);
    const newImporter = movedPaths.get(oldImporter) || oldImporter;
    const source = (
      await readRegularFileInside(context.projectRoot, oldImporter)
    ).toString('utf8');
    const facts = await sourceFactsForFile(context.projectRoot, oldImporter);
    if (
      importerMoved
      && facts.diagnostics.some((item) => (
        item.code === 'DYNAMIC_SOURCE_IMPORT'
        || item.code === 'DYNAMIC_SOURCE_REQUIRE'
      ))
    ) {
      fail(
        'MODULE_MOVE_IMPORT_AMBIGUOUS',
        `A moved implementation contains a non-literal module load: ${oldImporter}`,
        { path: oldImporter, diagnostics: facts.diagnostics },
      );
    }
    let next = source;
    for (const imported of facts.imports || []) {
      const local = imported.source.startsWith('.')
        || imported.source.startsWith('/')
        || imported.source.startsWith('@/');
      if (!local) continue;
      const resolution = resolveLocalSpecifier(
        oldImporter,
        imported.source,
        knownFiles,
      );
      if (!resolution) {
        if (importerMoved) {
          fail(
            'MODULE_MOVE_IMPORT_UNRESOLVED',
            `A local import in a moved implementation cannot be resolved: ${imported.source}`,
            { importer: oldImporter, specifier: imported.source },
          );
        }
        continue;
      }
      if (!importerMoved && !movedPaths.has(resolution.path)) continue;
      const replacement = replacementSpecifier({
        newImporter,
        newTarget: movedPaths.get(resolution.path) || resolution.path,
        resolution,
      });
      next = replaceQuotedSpecifier(next, imported.source, replacement);
    }
    if (next !== source || importerMoved) {
      rewritten.set(newImporter, {
        sourcePath: oldImporter,
        content: next,
      });
    }
  }
  return rewritten;
}

async function implementationConsumers({
  context,
  excludedPaths,
  project,
  targetPaths,
}) {
  const visible = await gitVisibleFiles(context);
  const knownFiles = new Set([
    ...visible,
    ...project.ownership.claims.keys(),
  ]);
  const targets = new Set(targetPaths);
  const excluded = new Set(excludedPaths);
  const consumers = [];
  for (const importer of [...new Set(visible)]
    .filter((file) => (
      PARSEABLE_IMPLEMENTATION.test(file)
      && !file.startsWith('genesis/')
      && !file.startsWith('.genesis/')
      && !excluded.has(file)
    ))
    .sort()) {
    const facts = await sourceFactsForFile(context.projectRoot, importer);
    for (const imported of facts.imports || []) {
      if (
        !imported.source.startsWith('.')
        && !imported.source.startsWith('/')
        && !imported.source.startsWith('@/')
      ) continue;
      const resolution = resolveLocalSpecifier(
        importer,
        imported.source,
        knownFiles,
      );
      if (!resolution || !targets.has(resolution.path)) continue;
      consumers.push({
        importer,
        specifier: imported.source,
        target: resolution.path,
      });
    }
  }
  return consumers.sort((left, right) => (
    left.importer.localeCompare(right.importer)
    || left.specifier.localeCompare(right.specifier)
    || left.target.localeCompare(right.target)
  ));
}

async function observedFile(projectRoot, relative) {
  return {
    path: relative,
    state: await pathState(path.join(projectRoot, relative)),
  };
}

async function captureInputs(projectRoot, paths) {
  const entries = [];
  for (const relative of [...new Set(paths)].sort()) {
    entries.push(await observedFile(projectRoot, relative));
  }
  return entries;
}

async function semanticImplementationChanges(projectRoot, implementation) {
  const changed = [];
  for (const [relative, value] of implementation) {
    if (!PARSEABLE_IMPLEMENTATION.test(relative)) continue;
    const source = await readRegularFileInside(projectRoot, value.sourcePath);
    const content = Buffer.isBuffer(value.content)
      ? value.content
      : Buffer.from(value.content);
    if (!source.equals(content)) changed.push(relative);
  }
  return changed.sort();
}

function moveQualityModules({
  candidateModules,
  destination,
  movedPaths,
  newAuxiliaries,
  newPair,
  pair,
  project,
  resourcePaths,
  semanticPaths,
}) {
  const semantic = new Set(semanticPaths);
  const covered = new Set();
  const modules = [];
  for (const candidate of candidateModules) {
    let environment;
    let primary;
    let auxiliaries;
    let resources;
    if (candidate.programPath === destination) {
      environment = pair.environment;
      primary = newPair.implementationPath;
      auxiliaries = newAuxiliaries;
      resources = resourcePaths;
    } else {
      const ownership = project.ownership.manifests.get(candidate.programPath)?.value;
      if (!ownership) continue;
      environment = ownership.environment || 'project';
      primary = ownership.files.find(({ role }) => role === 'primary')?.path;
      auxiliaries = ownership.files
        .filter(({ role }) => role === 'auxiliary')
        .map(({ path: file }) => movedPaths.get(file) || file)
        .sort();
      resources = ownershipResourcePaths(ownership);
      primary = movedPaths.get(primary) || primary;
    }
    const owned = [primary, ...auxiliaries];
    if (!owned.some((file) => semantic.has(file))) continue;
    for (const file of owned) {
      if (semantic.has(file)) covered.add(file);
    }
    modules.push({
      programPath: candidate.programPath,
      environment,
      primary,
      auxiliaries,
      resources,
    });
  }
  const uncovered = semanticPaths.filter((file) => !covered.has(file));
  if (uncovered.length > 0) {
    fail(
      'MODULE_MOVE_MACHINE_QUALITY_BOUNDARY',
      'A module move would rewrite Machine source outside established Program ownership.',
      { paths: uncovered },
    );
  }
  return modules;
}

function moveQualityAuthority(candidateModules, candidateAnalysis, modules) {
  const byPath = new Map(candidateModules.map((candidate) => [
    candidate.programPath,
    candidate,
  ]));
  const selected = new Map();
  for (const boundary of modules) {
    const module = byPath.get(boundary.programPath);
    if (!module) continue;
    selected.set(module.programPath, module);
    for (const dependency of reachableProgramModules(
      module.parsed,
      candidateModules,
      candidateAnalysis,
    )) {
      selected.set(dependency.programPath, dependency);
    }
  }
  return [...selected.values()]
    .sort((left, right) => left.programPath.localeCompare(right.programPath))
    .map((module) => ({ path: module.programPath, source: module.source }));
}

async function materializeMoveImplementation({
  candidate,
  candidateModules,
  destination,
  implementation,
  movedPaths,
  newRealization,
  pair,
  projectRoot,
}) {
  for (const [relative, value] of [...implementation].sort(([left], [right]) => (
    left.localeCompare(right)
  ))) {
    const absolute = path.join(candidate.workspaceRoot, relative);
    const sourceState = await pathState(path.join(projectRoot, value.sourcePath));
    await mkdir(path.dirname(absolute), { recursive: true });
    await rm(absolute, { force: true });
    await writeFile(absolute, value.content, { mode: sourceState.mode & 0o777 });
    await chmod(absolute, sourceState.mode & 0o777);
  }
  const retained = new Set(implementation.keys());
  for (const [oldPath, newPath] of movedPaths) {
    if (oldPath === newPath || retained.has(oldPath)) continue;
    await rm(path.join(candidate.workspaceRoot, oldPath), { force: true });
  }
  for (const module of candidateModules) {
    const absolute = path.join(candidate.workspaceRoot, module.programPath);
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, module.source, { mode: 0o644 });
    await chmod(absolute, 0o644);
  }
  if (pair.programPath !== destination) {
    await Promise.all([
      rm(path.join(candidate.workspaceRoot, pair.programPath), { force: true }),
      rm(path.join(candidate.workspaceRoot, ownershipPathFor(pair.programPath)), {
        force: true,
      }),
    ]);
  }
  const ownershipPath = path.join(candidate.workspaceRoot, ownershipPathFor(destination));
  await mkdir(path.dirname(ownershipPath), { recursive: true });
  await writeFile(ownershipPath, stableJson(newRealization), { mode: 0o644 });
  await chmod(ownershipPath, 0o644);
}

async function finalizeMoveMachine({
  addWrite,
  candidateAnalysis,
  candidateModules,
  context,
  deslopRunner,
  destination,
  implementation,
  movedPaths,
  newAuxiliaries,
  newPair,
  newRealization,
  onEvent,
  pair,
  project,
  projectRoot,
  resourcePaths,
  stack,
}) {
  const semanticPaths = await semanticImplementationChanges(projectRoot, implementation);
  if (semanticPaths.length === 0) return null;
  const modules = moveQualityModules({
    candidateModules,
    destination,
    movedPaths,
    newAuxiliaries,
    newPair,
    pair,
    project,
    resourcePaths,
    semanticPaths,
  });
  const candidate = await createCandidate(
    projectRoot,
    context,
    await gitVisibleFiles(context),
  );
  try {
    await materializeMoveImplementation({
      candidate,
      candidateModules,
      destination,
      implementation,
      movedPaths,
      newRealization,
      pair,
      projectRoot,
    });
    const quality = await runMachineDeslop({
      authority: {
        operation: {
          kind: 'move-module',
          from: pair.programPath,
          to: destination,
        },
        program: moveQualityAuthority(candidateModules, candidateAnalysis, modules),
      },
      captureState: () => projectFileStates(candidate.workspaceRoot),
      modules,
      onEvent,
      runId: sha256(stableJson({
        head: context.head,
        mode: 'MOVE_MODULE',
        source: pair.programPath,
        destination,
      })),
      runner: deslopRunner,
      stack,
      workspaceRoot: candidate.workspaceRoot,
    });
    for (const module of modules) {
      const resolved = await resolveSynchronizationInput(
        candidate.workspaceRoot,
        module.programPath,
        'sync',
      );
      await validateCandidateModule(candidate.workspaceRoot, resolved.pair, {
        ownedAuxiliaryPaths: module.auxiliaries,
      });
    }
    for (const relative of quality.changedFiles) {
      const state = await pathState(path.join(candidate.workspaceRoot, relative));
      const existing = implementation.get(relative);
      const content = await readRegularFileInside(candidate.workspaceRoot, relative);
      implementation.set(relative, {
        sourcePath: existing?.sourcePath || relative,
        content,
      });
      await addWrite(relative, content, state.mode & 0o777);
    }
    return quality;
  } finally {
    await removeCandidate(candidate);
  }
}

async function assertInputsUnchanged(projectRoot, context, entries) {
  const currentContext = await gitContext(projectRoot);
  if (!gitContextsEqual(context, currentContext)) {
    fail(
      'CONCURRENT_PROJECT_CHANGE',
      'The Git worktree identity changed while the module operation was prepared.',
    );
  }
  for (const entry of entries) {
    const current = await pathState(path.join(projectRoot, entry.path));
    if (!statesEqual(entry.state, current)) {
      fail(
        'CONCURRENT_PROJECT_CHANGE',
        `A module-operation input changed while the operation was prepared: ${entry.path}`,
        { path: entry.path },
      );
    }
  }
}

function checkpointState(context, pair, snapshot) {
  return {
    head: context.head,
    branch: context.branch,
    pair,
    snapshot,
    contextHash: null,
    dependencyHash: null,
    runner: { model: 'gpt-5.6-sol', reasoningEffort: 'xhigh' },
    recordedAt: new Date().toISOString(),
  };
}

async function establishedModule(projectRoot, inputPath) {
  const resolved = await resolveSynchronizationInput(projectRoot, inputPath, 'sync');
  const project = await readProjectIndex(projectRoot);
  const module = project.modules.find((item) => (
    item.programPath === resolved.pair.programPath
  ));
  const ownership = project.ownership.manifests.get(resolved.pair.programPath);
  const diagnostics = project.ownership.diagnosticsByProgram.get(
    resolved.pair.programPath,
  ) || [];
  if (!module || !ownership || diagnostics.length > 0) {
    fail(
      'MODULE_NOT_ESTABLISHED',
      `Module lifecycle operations require complete, valid ownership: ${resolved.pair.programPath}`,
      {
        genesisFile: resolved.pair.programPath,
        diagnostics,
      },
    );
  }
  return {
    pair: resolved.pair,
    project,
    module,
    ownership,
  };
}

function ownershipCollision(project, oldProgramPath, file) {
  return (project.ownership.claims.get(file) || [])
    .filter((claim) => claim.genesisFile !== oldProgramPath);
}

async function assertAbsentDestinations(projectRoot, project, oldProgramPath, destinations) {
  for (const file of [...new Set(destinations)].sort()) {
    const claims = ownershipCollision(project, oldProgramPath, file);
    const state = await pathState(path.join(projectRoot, file));
    if (claims.length > 0 || state.exists) {
      fail(
        'MODULE_MOVE_DESTINATION_EXISTS',
        `Module move destination is already occupied: ${file}`,
        { path: file, owners: claims },
      );
    }
  }
}

function moduleConsumers(project, module) {
  const values = [];
  for (const provide of module.parsed.provides) {
    const identity = provideIdentity(module.programPath, provide);
    const consumers = project.program.consumers.get(identity);
    for (const programPath of [
      ...(consumers?.production || []),
      ...(consumers?.tests || []),
    ]) {
      if (programPath === module.programPath) continue;
      values.push({ identity, programPath });
    }
  }
  return values.sort((left, right) => (
    left.programPath.localeCompare(right.programPath)
    || left.identity.localeCompare(right.identity)
  ));
}

export async function moveModule({
  deslopRunner = null,
  destinationProgramPath,
  inputPath,
  onEvent = null,
  projectRoot,
  write = true,
}) {
  if (
    (deslopRunner !== null && typeof deslopRunner !== 'function')
    || (onEvent !== null && typeof onEvent !== 'function')
  ) {
    fail(
      'MODULE_MOVE_REQUEST_INVALID',
      'Module move requires valid optional Machine Deslop and progress callbacks.',
    );
  }
  const root = path.resolve(projectRoot);
  const context = await gitContext(root);
  const established = await establishedModule(root, inputPath);
  const frozenProjectStates = await projectFileStates(root);
  const { pair, project, module, ownership } = established;
  const {
    destination,
    target,
    targetBound,
  } = canonicalDestination(root, destinationProgramPath);
  if (destination === pair.programPath) {
    fail('MODULE_MOVE_DESTINATION_INVALID', 'Module source and destination are identical.', {
      destinationProgramPath: destination,
    });
  }
  if (targetBound && target.targetKind !== pair.target.kind) {
    fail(
      'MODULE_MOVE_TARGET_KIND_CHANGED',
      'A module move must preserve the implementation target kind.',
      {
        sourceKind: pair.target.kind,
        destinationKind: target.targetKind,
      },
    );
  }
  const newPair = targetBound
    ? {
      ...pair,
      programPath: destination,
      implementationPath: target.targetFile,
      auxiliaryRoot: target.auxiliaryRoot,
      realizationPath: ownershipPathFor(destination),
      realizationSchemaVersion: 5,
      targetKind: target.targetKind,
      target: {
        ...pair.target,
        extension: path.posix.extname(target.targetFile),
        kind: target.targetKind,
      },
    }
    : {
      ...pair,
      programPath: destination,
      realizationPath: ownershipPathFor(destination),
      realizationSchemaVersion: 5,
    };
  if (
    targetBound
    && pair.implementationPath !== newPair.implementationPath
  ) {
    targetAdapterOperation(pair.target.kind, 'pathReferenceRewrite');
  }
  const movedPaths = new Map();
  if (pair.implementationPath !== newPair.implementationPath) {
    movedPaths.set(pair.implementationPath, newPair.implementationPath);
  }
  const auxiliaryPaths = ownershipAuxiliaryPaths(ownership);
  const resourcePaths = ownershipResourcePaths(ownership);
  for (const resource of ownership.value.files.filter(({ role }) => role === 'resource')) {
    const state = await pathState(path.join(root, resource.path));
    if (
      !state.exists
      || state.symlink
      || state.special
      || state.hash !== resource.contentHash
      || state.mode !== resource.mode
    ) {
      fail(
        'MODULE_RESOURCE_CHANGED',
        'A module move cannot refresh changed resource evidence without synchronization assessment, quality, and verification.',
        {
          path: resource.path,
          programFile: pair.programPath,
          guidance: `Run genesis sync ${pair.programPath} before moving the module.`,
        },
      );
    }
  }
  const newAuxiliaries = auxiliaryPaths.map((file) => {
    if (
      !targetBound
      || !file.startsWith(pair.auxiliaryRoot)
    ) return file;
    const destinationFile = `${newPair.auxiliaryRoot}${file.slice(pair.auxiliaryRoot.length)}`;
    if (file !== destinationFile) movedPaths.set(file, destinationFile);
    return destinationFile;
  }).sort();
  newPair.auxiliaryPaths = newAuxiliaries;
  newPair.resourcePaths = resourcePaths;
  newPair.realizationSchemaVersion = resourcePaths.length > 0 ? 6 : 5;
  await assertAbsentDestinations(root, project, pair.programPath, [
    destination,
    ownershipPathFor(destination),
    projectionPathFor(destination),
    ...(pair.implementationPath === newPair.implementationPath
      ? []
      : [newPair.implementationPath]),
    ...[...movedPaths.entries()]
      .filter(([from, to]) => from !== to && from !== pair.implementationPath)
      .map(([, to]) => to),
  ]);

  const programSources = new Map();
  for (const candidate of project.modules) {
    const selectedPath = candidate.programPath === pair.programPath
      ? destination
      : candidate.programPath;
    const movedSource = changedProviderSource(
      candidate.source,
      pair.programPath,
      destination,
    );
    programSources.set(
      selectedPath,
      candidate.programPath === pair.programPath && !targetBound
        ? explicitBoundarySource(movedSource, module.parsed.boundaryKind)
        : movedSource,
    );
  }
  let boundaryEvidence = (ownership.value.boundaryEvidence || []).map((entry) => ({
    ...entry,
    source: entry.kind === 'legacy-binding'
      && entry.source === ownershipPathFor(pair.programPath)
      ? ownershipPathFor(destination)
      : movedPaths.get(entry.source) || entry.source,
  }));
  if (
    ownership.value.schemaVersion === 1
    && ownership.value.boundary
    && boundaryEvidence.length === 0
  ) {
    boundaryEvidence = legacyBindingBoundaryEvidence(destination);
  }
  const publicSurfaces = [4, 5, 6].includes(ownership.value.schemaVersion)
    ? ownership.value.publicSurfaces.map((surface) => ({
      ...surface,
      provideIds: surface.provideIds.map((provideId) => {
        const oldPrefix = `@/${pair.programPath.slice('genesis/'.length)}#`;
        const newPrefix = `@/${destination.slice('genesis/'.length)}#`;
        return provideId.startsWith(oldPrefix)
          ? `${newPrefix}${provideId.slice(oldPrefix.length)}`
          : provideId;
      }),
    }))
    : undefined;
  const newRealization = buildOwnershipManifest(destination, newAuxiliaries, {
    boundary: ownership.value.boundary || null,
    boundaryEvidence,
    environment: pair.environment,
    primaryPath: newPair.implementationPath,
    ...(publicSurfaces === undefined ? {} : { publicSurfaces }),
  });
  const candidateProgram = await validateCandidateProgramGraph({
    projectRoot: root,
    project,
    oldProgramPath: pair.programPath,
    newProgramPath: destination,
    newRealization,
    sources: programSources,
  });
  const { analysis: candidateAnalysis, modules: candidateModules } = candidateProgram;
  const implementation = movedPaths.size > 0
    ? await implementationRewrites({
      context,
      project,
      movedPaths,
    })
    : new Map();
  const exposingManifests = await packageManifestsExposingTarget({
    context,
    projectRoot: root,
    target: pair.implementationPath,
  });
  const manifestRewrites = pair.implementationPath === newPair.implementationPath
    ? new Map()
    : await packageBoundaryRewrites({
      boundaryEvidence: ownership.value.boundaryEvidence || [],
      exposingManifests,
      newTarget: newPair.implementationPath,
      oldTarget: pair.implementationPath,
      projectRoot: root,
    });
  for (const [relative, value] of manifestRewrites) {
    implementation.set(relative, value);
  }
  for (const [oldPath, newPath] of movedPaths) {
    if (implementation.has(newPath)) continue;
    implementation.set(newPath, {
      sourcePath: oldPath,
      content: await readRegularFileInside(root, oldPath),
    });
  }

  const written = new Map();
  const addWrite = async (relative, content, mode = 0o644) => {
    const expected = frozenProjectStates.get(relative) || absentState();
    written.set(relative, {
      relative,
      content,
      mode,
      changed: !expected.exists
        || expected.hash !== sha256(content)
        || (expected.mode & 0o777) !== mode,
      expectedState: expected,
    });
  };
  for (const [relative, value] of implementation) {
    const sourceState = frozenProjectStates.get(value.sourcePath) || absentState();
    if (!sourceState.exists) {
      fail(
        'CONCURRENT_PROJECT_CHANGE',
        `A module-move source disappeared while the operation was prepared: ${value.sourcePath}`,
        { path: value.sourcePath },
      );
    }
    await addWrite(relative, value.content, sourceState.mode & 0o777);
  }
  for (const candidate of candidateModules) {
    const movedModule = candidate.programPath === destination;
    const existing = project.modules.find((item) => (
      item.programPath === (
        movedModule
          ? pair.programPath
          : candidate.programPath
      )
    ));
    if (movedModule || !existing || candidate.source !== existing.source) {
      await addWrite(candidate.programPath, candidate.source);
      await addWrite(
        projectionPathFor(candidate.programPath),
        stableJson(candidate.projection),
      );
    }
  }
  await assertOwnershipFilesOutsideSubstrate(root, [
    newPair.implementationPath,
    ...newAuxiliaries,
    ...resourcePaths,
  ]);
  const stack = await readTechnologyStack(root, { required: false });
  const quality = write
    ? await finalizeMoveMachine({
      addWrite,
      candidateAnalysis,
      candidateModules,
      context,
      deslopRunner,
      destination,
      implementation,
      movedPaths,
      newAuxiliaries,
      newPair,
      newRealization,
      onEvent,
      pair,
      project,
      projectRoot: root,
      resourcePaths,
      stack,
    })
    : null;
  const movedQualityPolicy = await machineDeslopPolicyIdentity({
    environments: [pair.environment],
    stack,
  });
  const finalRealization = buildOwnershipManifest(destination, newAuxiliaries, {
    boundary: ownership.value.boundary || null,
    boundaryEvidence,
    environment: pair.environment,
    primaryPath: newPair.implementationPath,
    publicSurfaces: publicSurfaces || [],
    programRevision: await expectedProgramRevisionAtRoot({
      analysis: candidateAnalysis,
      environment: pair.environment,
      modules: candidateModules,
      programPath: destination,
      projectRoot: root,
      stack,
    }),
    qualityPolicyHash: movedQualityPolicy.policyHash,
    fileProvenance: await plannedOwnershipFileProvenance(
      root,
      [newPair.implementationPath, ...newAuxiliaries, ...resourcePaths],
      written,
    ),
    resourcePaths,
  });
  await addWrite(
    ownershipPathFor(destination),
    stableJson(finalRealization),
  );

  const affectedPrograms = new Set();
  for (const candidate of candidateModules) {
    if (candidate.programPath === destination) continue;
    const existing = project.modules.find((item) => (
      item.programPath === candidate.programPath
    ));
    if (existing && candidate.source !== existing.source) {
      affectedPrograms.add(candidate.programPath);
    }
    if (
      project.ownership.manifests.has(candidate.programPath)
      && reachableProgramModules(
        candidate.parsed,
        candidateModules,
        candidateAnalysis,
      ).some((dependency) => dependency.programPath === destination)
    ) {
      affectedPrograms.add(candidate.programPath);
    }
  }
  for (const [relative, value] of implementation) {
    for (const claimedPath of [relative, value.sourcePath]) {
      for (const claim of project.ownership.claims.get(claimedPath) || []) {
        if (claim.programFile !== pair.programPath) {
          affectedPrograms.add(claim.programFile);
        }
      }
    }
  }

  const refreshedOwnership = new Map([[destination, finalRealization]]);
  for (const programPath of [...affectedPrograms].sort()) {
    const existing = project.ownership.manifests.get(programPath)?.value;
    if (!existing) continue;
    const primary = existing.files.find(({ role }) => role === 'primary')?.path;
    const auxiliaries = existing.files
      .filter(({ role }) => role === 'auxiliary')
      .map(({ path: file }) => file)
      .sort();
    const resources = ownershipResourcePaths(existing);
    for (const resource of existing.files.filter(({ role }) => role === 'resource')) {
      const state = await pathState(path.join(root, resource.path));
      const planned = written.get(resource.path);
      if (
        !state.exists
        || state.symlink
        || state.special
        || state.hash !== resource.contentHash
        || state.mode !== resource.mode
        || (planned && (
          sha256(planned.content) !== resource.contentHash
          || ((planned.mode & 0o111) === 0 ? 0o100644 : 0o100755) !== resource.mode
        ))
      ) {
        fail(
          'MODULE_RESOURCE_CHANGED',
          'A module move cannot refresh changed resource evidence owned by an affected module.',
          {
            path: resource.path,
            programFile: programPath,
            guidance: `Run genesis sync ${programPath} before moving the module.`,
          },
        );
      }
    }
    let evidence = (existing.boundaryEvidence || []).map((entry) => ({
      ...entry,
      source: movedPaths.get(entry.source) || entry.source,
    }));
    if (
      existing.schemaVersion === 1
      && existing.boundary
      && evidence.length === 0
    ) {
      evidence = legacyBindingBoundaryEvidence(programPath);
    }
    const ownedFiles = [primary, ...auxiliaries, ...resources];
    await assertOwnershipFilesOutsideSubstrate(root, ownedFiles);
    const qualityPolicy = await machineDeslopPolicyIdentity({
      environments: [existing.environment || 'project'],
      stack,
    });
    const refreshed = buildOwnershipManifest(programPath, auxiliaries, {
      boundary: existing.boundary || null,
      boundaryEvidence: evidence,
      environment: existing.environment || 'project',
      primaryPath: primary,
      publicSurfaces: [4, 5, 6].includes(existing.schemaVersion)
        ? existing.publicSurfaces
        : [],
      programRevision: await expectedProgramRevisionAtRoot({
        analysis: candidateAnalysis,
        environment: existing.environment || 'project',
        modules: candidateModules,
        programPath,
        projectRoot: root,
        stack,
      }),
      qualityPolicyHash: qualityPolicy.policyHash,
      fileProvenance: await plannedOwnershipFileProvenance(
        root,
        ownedFiles,
        written,
      ),
      resourcePaths: resources,
    });
    await addWrite(ownershipPathFor(programPath), stableJson(refreshed));
    refreshedOwnership.set(programPath, refreshed);
  }
  await addWrite(
    REALIZATION_INDEX_PATH,
    stableJson(buildRealizationIndex(candidateModules.map((candidate) => ({
      ...candidate,
      ownership: refreshedOwnership.get(candidate.programPath)
        || project.ownership.manifests.get(candidate.programPath)?.value
        || null,
    })))),
  );

  const oldMetadata = [
    pair.programPath,
    ownershipPathFor(pair.programPath),
    projectionPathFor(pair.programPath),
  ];
  const deletedFiles = [];
  for (const file of [
    ...movedPaths.keys(),
    ...oldMetadata,
  ]) {
    if (written.has(file)) continue;
    const state = frozenProjectStates.get(file) || absentState();
    if (state.exists) deletedFiles.push(file);
  }
  const inputPaths = [
    ...project.modules.map((item) => item.programPath),
    ...project.ownership.manifests.values().map((item) => item.manifestPath),
    ...project.ownership.manifests.values().flatMap((item) => (
      ownershipResourcePaths(item)
    )),
    ...implementation.values().map((item) => item.sourcePath),
    ...written.keys(),
    ...deletedFiles,
  ];
  const inputs = [...new Set(inputPaths)].sort().map((relative) => ({
    path: relative,
    state: frozenProjectStates.get(relative) || absentState(),
  }));
  const expectedSnapshot = await currentPairSnapshot(root, pair);
  const movedFiles = [
    { from: pair.programPath, to: destination },
    ...[...movedPaths].map(([from, to]) => ({ from, to })),
  ].filter((entry) => entry.from !== entry.to)
    .sort((left, right) => left.from.localeCompare(right.from));
  const result = {
    status: write ? 'updated' : 'preview',
    mode: 'MOVE_MODULE',
    summary: write
      ? `Moved ${pair.programPath} to ${destination}.`
      : `Validated a move from ${pair.programPath} to ${destination}.`,
    applied: false,
    sourceModule: pair.programPath,
    destinationModule: destination,
    quality,
    movedFiles,
    changedFiles: [...written.values()]
      .filter((item) => item.changed)
      .map((item) => item.relative)
      .sort(),
    deletedFiles: [...new Set(deletedFiles)].sort(),
  };
  if (!write) return result;
  await guardedInstall({
    projectRoot: root,
    candidateRoot: root,
    pair,
    changedFiles: [],
    deletedFiles: result.deletedFiles,
    expectedSnapshot,
    expectedFiles: inputs,
    generatedWrites: [...written.values()],
    preflight: () => assertInputsUnchanged(root, context, inputs),
    finalize: async () => {
      const snapshot = await currentPairSnapshot(root, newPair);
      return writeCheckpoints(context, [
        { programPath: pair.programPath, moduleState: null },
        {
          programPath: newPair.programPath,
          moduleState: checkpointState(context, newPair, snapshot),
        },
      ]);
    },
  });
  result.applied = true;
  return result;
}

export async function removeModule({
  inputPath,
  projectRoot,
  write = false,
}) {
  const root = path.resolve(projectRoot);
  const context = await gitContext(root);
  const { pair, project, module, ownership } = await establishedModule(root, inputPath);
  const consumers = moduleConsumers(project, module);
  if (consumers.length > 0) {
    fail(
      'MODULE_STILL_CONSUMED',
      `Module cannot be removed while Program consumers remain: ${pair.programPath}`,
      { genesisFile: pair.programPath, consumers },
    );
  }
  const ownedImplementation = [
    pair.implementationPath,
    ...ownershipAuxiliaryPaths(ownership),
  ];
  const implementationReferences = await implementationConsumers({
    context,
    excludedPaths: ownedImplementation,
    project,
    targetPaths: ownedImplementation,
  });
  if (implementationReferences.length > 0) {
    fail(
      'MODULE_STILL_REFERENCED',
      `Module cannot be removed while implementation or test references remain: ${pair.programPath}`,
      {
        genesisFile: pair.programPath,
        consumers: implementationReferences,
      },
    );
  }
  const exposingManifests = await packageManifestsExposingTarget({
    context,
    projectRoot: root,
    target: pair.implementationPath,
  });
  await assertPackageBoundaryRemoved({
    boundaryEvidence: ownership.value.boundaryEvidence || [],
    exposingManifests,
    primary: pair.implementationPath,
    projectRoot: root,
  });
  const candidates = [
    pair.programPath,
    ...ownedImplementation,
    ownershipPathFor(pair.programPath),
    projectionPathFor(pair.programPath),
  ];
  const deletedFiles = [];
  for (const file of [...new Set(candidates)].sort()) {
    const state = await pathState(path.join(root, file));
    if (state.exists) deletedFiles.push(file);
  }
  const inputs = await captureInputs(root, [
    ...project.modules.map((item) => item.programPath),
    ...project.ownership.manifests.values().map((item) => item.manifestPath),
    ...ownershipResourcePaths(ownership),
    ...deletedFiles,
  ]);
  const realizationIndexContent = stableJson(buildRealizationIndex(
    project.modules.filter((item) => item.programPath !== pair.programPath),
  ));
  const realizationIndexState = await pathState(path.join(root, REALIZATION_INDEX_PATH));
  let realizationIndexObserved = null;
  try {
    realizationIndexObserved = (
      await readRegularFileInside(root, REALIZATION_INDEX_PATH)
    ).toString('utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
  }
  const realizationIndexWrite = {
    relative: REALIZATION_INDEX_PATH,
    content: realizationIndexContent,
    mode: 0o644,
    changed: realizationIndexObserved !== realizationIndexContent,
    expectedState: realizationIndexState,
  };
  const expectedSnapshot = await currentPairSnapshot(root, pair);
  const result = {
    status: write ? 'updated' : 'preview',
    mode: 'REMOVE_MODULE',
    summary: write
      ? `Removed ${pair.programPath}.`
      : `Validated removal of ${pair.programPath}.`,
    applied: false,
    sourceModule: pair.programPath,
    destinationModule: null,
    movedFiles: [],
    changedFiles: realizationIndexWrite.changed ? [REALIZATION_INDEX_PATH] : [],
    deletedFiles,
  };
  if (!write) return result;
  await guardedInstall({
    projectRoot: root,
    candidateRoot: root,
    pair,
    changedFiles: [],
    deletedFiles,
    expectedSnapshot,
    expectedFiles: inputs,
    generatedWrites: [realizationIndexWrite],
    preflight: () => assertInputsUnchanged(root, context, inputs),
    finalize: () => removeCheckpoints(context, [pair.programPath]),
  });
  result.applied = true;
  return result;
}
