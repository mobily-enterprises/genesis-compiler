import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { extractCodeIndexes, extractionCandidates, extractorIdentity } from './code-indexers/ast-grep.js';
import { inspectNpmPackages, recheckNpmInputs } from './code-indexers/npm-packages.js';
import { asDiagnostic, GenesisError } from './errors.js';
import { buildCityPresentation } from './city-presentation.js';
import { cityPathExcluded } from './stack-city-presentation.js';
import { inspectionRoot } from './git.js';
import { isProjectContentPath } from './paths.js';
import { inspectProgram } from './program.js';
import { inspectSubsystemsAtRoot } from './subsystems.js';
import { buildArchitectureFacts } from './architecture.js';
import { CALL_WEB_PATH, buildCallWeb } from './call-web.js';
import { absentExtractions, extractionCachePath, extractionCacheRoot, extractionPruneDue, loadExtractions, markExtractionsPruned, pruneExtractions, storeExtractions } from './extraction-cache.js';
import { attachEntryFunctions, discoverEntryPoints } from './entry-points.js';
import { runGit } from './process.js';
import { CITY_SCHEMA_VERSION, MACHINE_CITY_SCHEMA, PROGRAM_CITY_SCHEMA } from './city-documents.js';
import { gitVisibleFileStates } from './project-files.js';
import { stackPackageRoots } from './source-size.js';
import { readStack } from './stack.js';
import { compareText, sha256, stableJson, stableJsonParts } from './utils.js';

export const MACHINE_CITY_PATH = '.genesis/machine-city.json';
export const PROGRAM_CITY_PATH = '.genesis/program-city.json';
// Small write batches are reclaimed young instead of piling up as large objects.
const WRITE_BATCH_CHARACTERS = 64 * 1024;

export const GENESIS_DERIVED_ARTIFACTS = Object.freeze([
  Object.freeze({
    id: 'machine-city',
    path: MACHINE_CITY_PATH,
    recreator: 'index-codebase',
  }),
  Object.freeze({
    id: 'program-city',
    path: PROGRAM_CITY_PATH,
    recreator: 'index-codebase',
  }),
  Object.freeze({
    id: 'call-web',
    path: CALL_WEB_PATH,
    recreator: 'index-codebase',
  }),
]);

// Every derived artifact (both Cities and the call web) is rebuilt from the
// working tree, so projects ignore them.
export const GENESIS_DERIVED_ARTIFACTS_GITIGNORE_LINES = Object.freeze(
  GENESIS_DERIVED_ARTIFACTS.map(({ path: artifactPath }) => `/${artifactPath}`),
);

function directoryId(value) {
  return `directory:${value || '.'}`;
}

function fileId(value) {
  return `file:${value}`;
}

function subsystemId(value) {
  return `subsystem:${value}`;
}

function operationId(module) {
  return `operation:${module.path}`;
}

function parentDirectory(value) {
  const parent = path.posix.dirname(value);
  return parent === '.' ? '' : parent;
}

function directoryRecords(paths) {
  const directories = new Set(['']);
  for (const value of paths) {
    let current = parentDirectory(value);
    while (true) {
      directories.add(current);
      if (!current) break;
      current = parentDirectory(current);
    }
  }
  return [...directories].sort().map((directory) => ({
    id: directoryId(directory),
    path: directory,
    title: directory ? path.posix.basename(directory) : 'Project',
    parentId: directory ? directoryId(parentDirectory(directory)) : null,
  }));
}

function subsystemRecords(subsystems) {
  return subsystems.map((entry) => ({
    id: subsystemId(entry.id), path: entry.id, title: entry.title,
    description: entry.description, parentId: null,
    dataOwned: entry.dataOwned, dataUsed: entry.dataUsed,
  }));
}

function normalizedFunction(entry, file, extractor) {
  const qualifiedName = entry.qualifiedName || entry.name;
  return {
    id: `function:${file.path}:${qualifiedName}:${entry.kind}:${entry.line}:${entry.column}`,
    name: entry.name,
    qualifiedName,
    kind: entry.kind,
    visibility: entry.visibility,
    ...(entry.visibilityScope ? { visibilityScope: entry.visibilityScope } : {}),
    container: entry.container || null,
    path: file.path,
    fileId: fileId(file.path),
    line: entry.line,
    column: entry.column,
    parameters: entry.parameters || [],
    async: entry.async === true,
    generator: entry.generator === true,
    static: entry.static === true,
    ...(entry.start && entry.end ? { start: entry.start, end: entry.end } : {}),
    role: file.role,
    language: file.language,
    extractor,
  };
}

function mergeIndexedFiles(contributions) {
  const files = new Map();
  const functions = [];
  const symbols = [];
  for (const contribution of contributions) {
    for (const file of contribution.files || []) {
      const existing = files.get(file.path);
      const record = existing || {
        id: fileId(file.path),
        path: file.path,
        language: file.language,
        role: file.role,
        mode: file.mode,
        bytes: file.bytes,
        lines: file.lines,
        hash: file.hash,
        extractors: [],
        functionIds: [],
        dependencies: file.dependencies || [],
      };
      if (!record.extractors.includes(contribution.extractor)) record.extractors.push(contribution.extractor);
      for (const entry of file.functions || []) {
        const normalized = normalizedFunction(entry, file, contribution.extractor);
        functions.push(normalized);
        record.functionIds.push(normalized.id);
      }
      for (const entry of file.symbols || []) symbols.push({ ...entry, id: `symbol:${file.path}:${entry.qualifiedName}:${entry.kind}:${entry.line}:${entry.column}`, fileId: fileId(file.path), path: file.path, language: file.language, extractor: contribution.extractor });
      files.set(file.path, record);
    }
  }
  return {
    files: [...files.values()].sort((left, right) => compareText(left.path, right.path)),
    symbols,
    functions: functions.sort((left, right) => (
      compareText(left.path, right.path) || left.line - right.line || compareText(left.qualifiedName, right.qualifiedName)
    )),
  };
}

function machineCity({ cityRegions, components, contributions, diagnostics, indexers }) {
  const merged = mergeIndexedFiles(contributions);
  const structuralDistricts = directoryRecords(merged.files.map(({ path: filePath }) => filePath));
  const presentation = buildCityPresentation({
    districts: structuralDistricts,
    files: merged.files,
    regions: cityRegions,
  });
  const visibility = new Map(merged.functions.map((entry) => [entry.id, entry.visibility]));
  const codeHash = sha256(stableJson(merged.files.map(({ path: filePath, hash, mode }) => ({
    path: filePath,
    hash,
    mode,
  }))));
  return {
    schema: MACHINE_CITY_SCHEMA,
    schemaVersion: CITY_SCHEMA_VERSION,
    status: indexers.length === 0 ? 'unconfigured' : diagnostics.length > 0 ? 'completed-with-warning' : 'current',
    codeHash,
    presentationRegions: presentation.regions,
    presentationCampuses: presentation.campuses,
    stackComponents: components,
    indexers,
    diagnostics,
    functions: merged.functions,
    symbols: merged.symbols,
    districts: structuralDistricts.map((district) => ({
      ...district,
      ...presentation.placementForPath(district.path),
    })),
    buildings: merged.files.map((file) => ({
      ...file,
      ...presentation.placementForPath(file.path),
      districtId: directoryId(parentDirectory(file.path)),
      title: path.posix.basename(file.path),
      publicFunctionCount: file.functionIds.filter((id) => visibility.get(id) === 'public').length,
      internalFunctionCount: file.functionIds.filter((id) => visibility.get(id) === 'internal').length,
    })),
  };
}

async function programCity(projectRoot) {
  try {
    const program = await inspectProgram(projectRoot);
    const operations = program.modules.map((module) => ({
      id: operationId(module),
      name: module.name,
      title: module.title,
      description: module.description,
      publicContract: module.publicContract,
      implementationMap: module.implementationMap,
      path: module.path,
      subsystem: module.subsystem,
      districtId: module.subsystem === null ? null : subsystemId(module.subsystem),
      sources: module.sources,
      mainSource: module.mainSource,
      sourceFileIds: module.sources.map(fileId),
    }));
    return {
      schema: PROGRAM_CITY_SCHEMA,
      schemaVersion: CITY_SCHEMA_VERSION,
      status: program.status,
      programHash: sha256(stableJson({ operations, subsystems: program.subsystemMap })),
      diagnostics: [],
      districts: subsystemRecords(program.subsystemMap.subsystems),
      buildings: operations,
      links: operations.flatMap((operation) => operation.sourceFileIds.map((targetId) => ({
        kind: 'implemented-by',
        fromId: operation.id,
        toId: targetId,
      }))),
    };
  } catch (error) {
    return {
      schema: PROGRAM_CITY_SCHEMA,
      schemaVersion: CITY_SCHEMA_VERSION,
      status: 'invalid',
      programHash: sha256('invalid'),
      diagnostics: [asDiagnostic(error)],
      districts: [],
      buildings: [],
      links: [],
    };
  }
}

// Only these facts carry forward, and returning releases the rest of the
// previous city at once.
async function previousArchitecture(root) {
  try {
    const { callWeb, capabilities, entryPoints, sourceHash, stackHash, ui } = JSON.parse(await readFile(path.join(root, MACHINE_CITY_PATH), 'utf8')).architecture || {};
    return { callWeb, capabilities, entryPoints, sourceHash, stackHash, ui };
  } catch (error) {
    if (!(error instanceof SyntaxError) && !['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
    return undefined;
  }
}

async function fileDigest(location) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(location)) hash.update(chunk);
  return hash.digest('hex');
}

// A document is written beside its destination and compared there, so
// neither it nor the previous version is ever held whole in memory.
async function writeIfChanged(projectRoot, relativePath, value) {
  const location = path.join(projectRoot, relativePath);
  const temporary = `${location}.${randomUUID()}.tmp`;
  const written = createHash('sha256');
  function* batches() {
    let pending = '';
    for (const part of typeof value === 'string' ? [value] : stableJsonParts(value)) {
      pending += part;
      if (pending.length < WRITE_BATCH_CHARACTERS) continue;
      written.update(pending);
      yield pending;
      pending = '';
    }
    written.update(pending);
    yield pending;
  }
  await mkdir(path.dirname(location), { recursive: true });
  try {
    await writeFile(temporary, batches(), { flag: 'wx' });
    let existing = null;
    try { existing = await stat(location); }
    catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error; }
    if (existing?.size === (await stat(temporary)).size && await fileDigest(location) === written.digest('hex')) return false;
    await rename(temporary, location);
    return true;
  } finally {
    await rm(temporary, { force: true });
  }
}

// The call web is never written where Git would offer it for commit: its
// path must be ignored and untracked. Reports the exact fix otherwise, the
// ignore line (matched without the index, which never ignores tracked files)
// and/or untracking the tracked copy.
async function callWebDiagnostic(root) {
  const { stdout } = await runGit(root, ['ls-files', '-z', '--cached', '--', CALL_WEB_PATH]);
  const tracked = stdout.toString('utf8').split('\0').some(Boolean);
  let ignored = true;
  try {
    await runGit(root, ['check-ignore', '--quiet', '--no-index', CALL_WEB_PATH]);
  } catch (error) {
    if (error.details?.status !== 1) throw error;
    ignored = false;
  }
  if (ignored && !tracked) return null;
  const untrack = `\`git rm --cached -- ${CALL_WEB_PATH}\` and commit`;
  const message = !ignored
    ? `Add \`/${CALL_WEB_PATH}\` to .gitignore${tracked ? `, then run ${untrack}` : ''}`
    : `Run ${untrack}`;
  return { code: 'CALL_WEB_NOT_IGNORED', path: CALL_WEB_PATH, message };
}

// The Cities are rebuilt from the working tree, so a copy Git tracks is stale
// after every commit. Reports the exact fix: ignore lines for any City the
// patterns miss (matched without the index, which never ignores tracked
// files), then untracking the tracked copies.
async function trackedCityDiagnostics(root) {
  const cities = [MACHINE_CITY_PATH, PROGRAM_CITY_PATH];
  const { stdout } = await runGit(root, ['ls-files', '-z', '--cached', '--', ...cities]);
  const tracked = stdout.toString('utf8').split('\0').filter(Boolean);
  if (tracked.length === 0) return [];
  const unignored = [];
  for (const city of cities) {
    try {
      await runGit(root, ['check-ignore', '--quiet', '--no-index', city]);
    } catch (error) {
      if (error.details?.status !== 1) throw error;
      unignored.push(`\`/${city}\``);
    }
  }
  const untrack = `\`git rm --cached -- ${tracked.join(' ')}\` and commit`;
  const message = unignored.length
    ? `Add ${unignored.join(' and ')} to .gitignore, then run ${untrack}`
    : `Run ${untrack}`;
  return [{ code: 'CITY_FILES_TRACKED', path: tracked[0], message }];
}

// Call sites are only checked for presence up front. Their values are read
// when the call web is built, after the observation reader, so a host's
// inspector never runs beside them.
async function callSiteEntries(root, indexers, files) {
  const cacheRoot = await extractionCacheRoot(root, 'call-sites');
  const version = await extractorIdentity();
  const candidates = extractionCandidates(indexers, files)
    .map(entry => ({ ...entry, location: extractionCachePath(cacheRoot, { version, ...entry }) }));
  return { cacheRoot, candidates };
}

async function prepareCallSites(root, indexers, files) {
  const { cacheRoot, candidates } = await callSiteEntries(root, indexers, files);
  return { cacheRoot, candidates, misses: await absentExtractions(candidates), extracted: 0 };
}

// An entry that was present when checked but is unreadable now is extracted
// again; one the extraction could not produce is not retried.
async function readCallSites(root, indexers, files, callSites, signal) {
  const { values, misses } = await loadExtractions(callSites.cacheRoot, callSites.candidates);
  const late = misses.filter(entry => !callSites.misses.includes(entry));
  const diagnostics = [];
  if (late.length) {
    const locations = new Map(late.map(entry => [entry.path, entry.location]));
    const extraction = await extractCodeIndexes({ indexers, files: files.filter(file => locations.has(file.path)), projectRoot: root, signal, callSites: [...locations.keys()] });
    const { contributions } = extraction;
    diagnostics.push(...extraction.diagnostics);
    const extracted = contributions.flatMap(contribution => contribution.files).filter(file => file.callSites);
    for (const file of extracted) values.set(file.path, file.callSites);
    await storeExtractions(extracted.map(file => ({ location: locations.get(file.path), value: file.callSites })));
    callSites.misses.push(...late);
    callSites.extracted += extracted.length;
  }
  return { values, diagnostics };
}

function functionMatches(entry, queries) {
  if (queries.length === 0) return false;
  const haystack = [entry.name, entry.qualifiedName, entry.path, entry.kind, entry.visibility]
    .join('\n')
    .toLowerCase();
  return queries.every((query) => haystack.includes(query.toLowerCase()));
}

function formatCount(value, singular) {
  return `${value} ${singular}${value === 1 ? '' : 's'}`;
}

/** The structural indexers the Stack's components select, sorted: none leaves Machine City unconfigured. */
export function stackIndexers(stack) {
  return [...new Set(stack.components.flatMap((component) => component.indexers || []))].sort();
}

/**
 * The indexed functions declared under `paths` (repository-relative; '' is the whole project), each as the code index
 * lists it, with the extraction diagnostics of those paths' files, from those files alone: cached extractions, and the
 * rest extracted now. Nothing else of the index is built or written, so the work follows the paths asked about, never
 * the codebase.
 * @param {{ root: string, stack: object, paths: string[], signal?: AbortSignal }} options
 */
export async function indexedFunctions({ root, stack, paths, signal }) {
  const packageRoots = stackPackageRoots(stack);
  const includePath = (filePath) => paths.some((target) => !target || filePath === target || filePath.startsWith(`${target}/`))
    && isProjectContentPath(filePath) && !packageRoots.some((directory) => filePath === directory || filePath.startsWith(`${directory}/`));
  const files = [...await gitVisibleFileStates(root, { includePath })]
    .filter(([filePath, state]) => state.exists && !state.symlink && !state.special && state.hash
      && !cityPathExcluded(filePath, stack.cityExclusions))
    .map(([filePath, state]) => ({ path: filePath, hash: state.hash, mode: state.mode }));
  const { contributions, diagnostics } = await extractCodeIndexes({
    indexers: stackIndexers(stack), files, projectRoot: root, signal, cacheRoot: await extractionCacheRoot(root, 'extractions'),
  });
  return { functions: mergeIndexedFiles(contributions).functions, diagnostics };
}

export async function buildProjectIndex({
  allowUnresolvedSections = false,
  projectRoot,
  queries = [],
  stackPackages = [],
  write = true,
  observations = null,
  callWeb = false,
  signal,
  rootMode = 'repository',
} = {}) {
  signal?.throwIfAborted();
  const observationReader = typeof observations === 'function' ? observations : null;
  if (observationReader) observations = null;
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Index' });
  const stack = await readStack(root, { allowUnresolvedSections, stackPackages });
  const packageRoots = stackPackageRoots(stack);
  const includePath = filePath => isProjectContentPath(filePath) && !packageRoots.some(directory => filePath === directory || filePath.startsWith(`${directory}/`));
  const states = await gitVisibleFileStates(root, { includePath });
  const files = [...states]
    .filter(([filePath, state]) => (
      state.exists
      && !state.symlink
      && !state.special
      && state.hash
      && !cityPathExcluded(filePath, stack.cityExclusions)
    ))
    .map(([filePath, state]) => ({ path: filePath, hash: state.hash, mode: state.mode }));
  const indexers = stackIndexers(stack);
  const callWebDiagnostics = [];
  let callSites = null;
  if (callWeb) {
    const unpublishable = await callWebDiagnostic(root);
    if (unpublishable) callWebDiagnostics.push(unpublishable);
    else callSites = await prepareCallSites(root, indexers, files);
  }
  const cityDiagnostics = await trackedCityDiagnostics(root);
  const extractionRoot = await extractionCacheRoot(root, 'extractions');
  const { contributions, diagnostics, cacheLocations } = await extractCodeIndexes({ indexers, files, projectRoot: root, signal, callSites: callSites?.misses.map(entry => entry.path) || [], cacheRoot: extractionRoot });
  if (callSites) {
    // Extraction is content-addressed, so it is cached even if this build later fails.
    const locations = new Map(callSites.misses.map(entry => [entry.path, entry.location]));
    const extracted = contributions.flatMap(contribution => contribution.files).filter(file => file.callSites && locations.has(file.path));
    await storeExtractions(extracted.map(file => ({ location: locations.get(file.path), value: file.callSites })));
    for (const file of extracted) delete file.callSites;
    callSites.extracted = extracted.length;
  }
  // Machine City keeps each file once, in its architecture's files, and each function and declaration once, in its
  // symbols. The flat lists serve this build (architecture, entry points, the call web, function queries) and its
  // caller, and are never saved twice.
  const { functions, symbols, buildings, ...machine } = machineCity({
    cityRegions: stack.cityRegions,
    components: stack.components.map(({ id }) => id),
    contributions,
    diagnostics,
    indexers,
  });
  const program = await programCity(root);
  const subsystemMap = await inspectSubsystemsAtRoot(root);
  const architectureDiagnostics = [];
  for (const entry of subsystemMap.subsystems) {
    try {
      const parts = entry.sourceRoot === '.' ? [] : entry.sourceRoot.split('/');
      for (let index = 0; index <= parts.length; index++) {
        const info = await lstat(path.join(root, ...parts.slice(0, index)));
        if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Source root must be a real project directory without symbolic links.');
      }
    } catch (error) { architectureDiagnostics.push({ code: 'SUBSYSTEM_SOURCE_UNAVAILABLE', path: entry.sourceRoot, message: error.message }); }
  }
  const packages = []; const packageInputs = [];
  for (const discovery of stack.packageDiscovery.discoveries) {
    signal?.throwIfAborted();
    if (discovery.adapter !== 'npm') { architectureDiagnostics.push({ code: 'PACKAGE_ADAPTER_UNSUPPORTED', path: discovery.manifests[0], message: `Package adapter ${discovery.adapter} has no installed inspector; public boundaries are unavailable.` }); continue; }
    const inspected = await inspectNpmPackages({ projectRoot: root, discovery, files, indexedFiles: contributions.flatMap(contribution => contribution.files), cacheRoot: extractionRoot, signal });
    packages.push(...inspected.packages); packageInputs.push(...inspected.inputs); architectureDiagnostics.push(...inspected.diagnostics);
    cacheLocations.push(...inspected.cacheLocations);
  }
  const previous = observations || observationReader ? undefined : await previousArchitecture(root);
  const facts = { ...machine, functions, symbols, buildings };
  machine.architecture = buildArchitectureFacts({ machine: facts, subsystemMap, program, uiDiscovery: stack.uiDiscovery, packageDiscovery: stack.packageDiscovery, packages, stackHash: stack.identityHash, diagnostics: architectureDiagnostics, observations, previous, inventory: files, cityRegions: stack.cityRegions });
  if (observationReader) {
    signal?.throwIfAborted();
    observations = await observationReader(machine.architecture);
    signal?.throwIfAborted();
    if (!observations) throw new GenesisError('ARCHITECTURE_OBSERVATIONS_INVALID', 'An architecture inspector must return its observation document.');
    machine.architecture = buildArchitectureFacts({ machine: facts, subsystemMap, program, uiDiscovery: stack.uiDiscovery, packageDiscovery: stack.packageDiscovery, packages, stackHash: stack.identityHash, diagnostics: architectureDiagnostics, observations, inventory: files, cityRegions: stack.cityRegions });
  }
  const architecture = machine.architecture;
  const discovered = await discoverEntryPoints({ projectRoot: root, architecture, functions, program });
  architecture.diagnostics.push(...discovered.diagnostics, ...callWebDiagnostics, ...cityDiagnostics);
  architecture.capabilities.entryPoints = discovered.capability;
  let callWebDocument = null;
  let callWebSource = null;
  architecture.callWeb = null;
  if (callSites) {
    const { values: extractions, diagnostics: lateDiagnostics } = await readCallSites(root, indexers, files, callSites, signal);
    // A late re-extraction's diagnostics join this build's extraction diagnostics, which Machine City saves.
    diagnostics.push(...lateDiagnostics);
    if (lateDiagnostics.length && machine.status === 'current') machine.status = 'completed-with-warning';
    const built = buildCallWeb({ architecture, extractions, machineFunctions: functions, observations, sourceIdentity: architecture.sourceHash });
    callWebDocument = built.document;
    callWebSource = stableJson(callWebDocument, { space: 0 });
    architecture.callWeb = { path: CALL_WEB_PATH, identity: sha256(callWebSource), sourceIdentity: architecture.sourceHash, counts: built.counts, coverage: built.coverage };
    const adapterCoverage = name => observations?.capabilities?.[name];
    // A selected-language file that could not be extracted (its parser, read, size or worker failed) has no call
    // sites, so neither its functions nor its calls are known.
    const failed = new Set(diagnostics.map(entry => entry.path));
    const indexerFailed = diagnostics.some(entry => entry.code === 'CODE_INDEXER_FAILED');
    const candidatePaths = new Set(callSites.candidates.map(entry => entry.path));
    const missing = built.document.files.some(file => file.coverage === 'none' && candidatePaths.has(file.path) && (indexerFailed || failed.has(file.path)));
    architecture.capabilities.functions = missing || adapterCoverage('functions') === 'partial' ? 'partial' : 'complete';
    architecture.capabilities.calls = missing || built.truncated.length || adapterCoverage('calls') === 'partial' ? 'partial' : 'complete';
    architecture.entryPoints = attachEntryFunctions(discovered.entries, callWebDocument);
  } else if (callWeb) {
    architecture.capabilities.functions = 'unconfigured';
    architecture.capabilities.calls = 'unconfigured';
    architecture.entryPoints = attachEntryFunctions(discovered.entries, null);
  } else {
    // An unchanged snapshot keeps its call web, as it keeps its observations.
    const current = previous?.callWeb && previous.sourceHash === architecture.sourceHash && previous.stackHash === architecture.stackHash ? previous : null;
    const previousIds = new Map((current?.entryPoints || []).map(entry => [entry.id, entry.functionIds]));
    architecture.callWeb = current?.callWeb || null;
    if (current) for (const name of ['functions', 'calls']) if (current.capabilities?.[name]) architecture.capabilities[name] = current.capabilities[name];
    architecture.entryPoints = attachEntryFunctions(discovered.entries, null).map(entry => ({ ...entry, functionIds: previousIds.get(entry.id) || [] }));
  }
  // Do not publish a join from different revisions or destroy the previous
  // valid artifact after an inspector/parser read racing a source change.
  const finalStates = await gitVisibleFileStates(root, { includePath });
  const finalFiles = [...finalStates].filter(([filePath, state]) => state.exists && !state.symlink && !state.special && state.hash && !cityPathExcluded(filePath, stack.cityExclusions)).map(([filePath, state]) => ({ path: filePath, hash: state.hash, mode: state.mode }));
  const finalStack = await readStack(root, { allowUnresolvedSections, stackPackages });
  const finalMap = await inspectSubsystemsAtRoot(root).catch(() => null);
  if (stableJson(finalFiles) !== stableJson(files) || finalStack.identityHash !== stack.identityHash || (finalMap?.identity || null) !== (subsystemMap?.identity || null)) {
    throw new GenesisError('ARCHITECTURE_SOURCE_CHANGED', 'Source or Stack changed during architecture analysis. The previous index is retained; refresh after the changes settle.');
  }
  signal?.throwIfAborted();
  await recheckNpmInputs(root, packageInputs, signal);
  const changedFiles = [];
  if (write) {
    // Machine City names the call web's identity, so it is published second.
    if (callWebSource !== null && await writeIfChanged(root, CALL_WEB_PATH, callWebSource)) changedFiles.push(CALL_WEB_PATH);
    if (await writeIfChanged(root, MACHINE_CITY_PATH, machine)) changedFiles.push(MACHINE_CITY_PATH);
    if (await writeIfChanged(root, PROGRAM_CITY_PATH, program)) changedFiles.push(PROGRAM_CITY_PATH);
    // Pruning walks the entries every worktree left, so it runs at most once a
    // day, for both kinds, whether or not this build asked for the call web.
    if (await extractionPruneDue(extractionRoot)) {
      const sites = callSites || await callSiteEntries(root, indexers, files);
      await pruneExtractions(extractionRoot, cacheLocations);
      await pruneExtractions(sites.cacheRoot, sites.candidates.map(entry => entry.location));
      await markExtractionsPruned(extractionRoot);
    }
  }
  const allMatches = functions.filter((entry) => functionMatches(entry, queries));
  // Entry-point, call-web and tracked-City diagnostics are already part of the architecture's.
  const allDiagnostics = [...diagnostics, ...program.diagnostics, ...architectureDiagnostics];
  return {
    status: allDiagnostics.length > 0 ? 'completed-with-warning' : 'ready',
    summary: [
      `Indexed ${formatCount(functions.length, 'function')}`,
      `in ${formatCount(buildings.length, 'file')}`,
      `and ${formatCount(program.buildings.length, 'Program operation')}.`,
    ].join(' '),
    paths: { machine: MACHINE_CITY_PATH, program: PROGRAM_CITY_PATH, ...(callWebDocument ? { callWeb: CALL_WEB_PATH } : {}) },
    changedFiles,
    diagnostics: allDiagnostics,
    functionCount: functions.length,
    fileCount: buildings.length,
    operationCount: program.buildings.length,
    totalMatches: allMatches.length,
    matches: allMatches.slice(0, 200),
    machine,
    functions,
    symbols,
    program,
    ...(callWebDocument ? { callWeb: callWebDocument, callSites: { extracted: callSites.extracted, cached: callSites.candidates.length - callSites.misses.length } } : {}),
  };
}
