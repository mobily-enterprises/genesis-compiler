import { open, readFile } from 'node:fs/promises';
import path from 'node:path';

import { ENTRY_POINT_KINDS } from './architecture-observations.js';
import { compareText, sha256 } from './utils.js';

export const MAX_ENTRY_POINTS = 20_000;
export const MAX_TEST_ENTRY_POINTS = 5_000;
const MAX_MANIFEST_BYTES = 1024 * 1024;
// A Go package clause precedes every declaration, after comments only, so a
// file's head holds it whatever the file's size.
const GO_PACKAGE_HEAD_BYTES = 64 * 1024;
const GO_READ_BATCH = 64;

async function goPackageClause(location) {
  let handle;
  try {
    handle = await open(location, 'r');
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(GO_PACKAGE_HEAD_BYTES), 0, GO_PACKAGE_HEAD_BYTES, 0);
    // Indentation before the clause excludes line breaks: `^\s*` tried at every
    // line start of a run of blank lines rescans the rest of the run.
    return buffer.subarray(0, bytesRead).toString('utf8').match(/^[^\S\n\r\u2028\u2029]*package\s+(\w+)/mu)?.[1] || null;
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) return null;
    throw error;
  } finally {
    await handle?.close();
  }
}
const TEST_FILE = [
  /(?:^|\/)[^/]+\.(?:test|spec)\.[^/]+$/u, /(?:^|\/)test_[^/]+\.py$/u, /_test\.py$/u, /_test\.go$/u, /(?:^|\/)src\/test\//u,
  /Test\.java$/u, /Test\.kt$/u, /Tests\.cs$/u, /(?:^|\/)spec\/(?:.+\/)?[^/]+_spec\.rb$/u, /(?:^|\/)tests\/(?:.+\/)?[^/]+\.rs$/u, /(?:^|\/)tests\/(?:.+\/)?[^/]+Test\.php$/u,
];
const KIND_ORDER = new Map(ENTRY_POINT_KINDS.map((kind, index) => [kind, index]));
const isTestFile = filePath => TEST_FILE.some(pattern => pattern.test(filePath));
// Rust `pub(crate)`, `pub(super)` and `pub(in path)` are public within the crate only, never its API.
const isApiPublic = entry => entry.visibility === 'public' && (entry.visibilityScope === undefined || entry.visibilityScope === 'public');

const lineRange = (source, needle) => {
  const lines = source.split('\n');
  const index = needle ? lines.findIndex(line => line.includes(needle)) : -1;
  const line = index < 0 ? 1 : index + 1;
  const length = (lines[line - 1] || '').replace(/\r$/u, '').length;
  return length ? { start: { line, column: 1 }, end: { line, column: length + 1 } } : { start: { line, column: 1 }, end: { line: line + 1, column: 1 } };
};

// Minimal TOML: `[section]` / `[[section]]` headers with `key = "value"` lines.
function tomlSections(source) {
  const sections = [];
  let current = { name: '', values: {} };
  sections.push(current);
  for (const raw of source.split('\n')) {
    const line = raw.replace(/#.*$/u, '').trim();
    // The name is trimmed by hand: `\s*` around a lazy name backtracks
    // through every split of a long run of spaces.
    const header = line.match(/^\[\[?([^\]]+)\]\]?$/u);
    if (header) { current = { name: header[1].trim(), values: {} }; sections.push(current); continue; }
    const pair = line.match(/^"?([^"=\s]+)"?\s*=\s*["']([^"']*)["']/u);
    if (pair) current.values[pair[1]] = pair[2];
  }
  return sections;
}

// The first closed `executables = [...]` or `= %w[...]`/`%w(...)` list. Its
// end is found by hand: a regular expression rescans the rest of the
// manifest from every list that never closes.
function gemspecExecutables(source) {
  const lastBracket = source.lastIndexOf(']');
  const lastClose = Math.max(lastBracket, source.lastIndexOf(')'));
  for (const head of source.matchAll(/executables\s*=\s*(\[|%w[[(])/gu)) {
    const start = head.index + head[0].length;
    if (head[1] === '[') {
      // No later list can close once none of the remaining text closes one.
      if (start > lastBracket) continue;
      const list = source.slice(start, source.indexOf(']', start));
      return [...list.matchAll(/['"]([^'"]+)['"]/gu)].map(match => match[1]);
    }
    if (start > lastClose) continue;
    const ends = [source.indexOf(']', start), source.indexOf(')', start)].filter(index => index >= 0);
    return source.slice(start, Math.min(...ends)).trim().split(/\s+/u);
  }
  return [];
}

/**
 * Discovers language-level entry points from manifests, conventions, Program
 * operations and adapter observations. Function identities are attached only
 * when a call web exists (`attachEntryFunctions`).
 */
export async function discoverEntryPoints({ projectRoot, architecture, functions = [], program = null }) {
  const files = new Map(architecture.files.map(file => [file.path, file]));
  const sources = new Map();
  async function read(filePath) {
    if (sources.has(filePath)) return sources.get(filePath);
    let source = null;
    const file = files.get(filePath);
    if (file) {
      try {
        const bytes = await readFile(path.join(projectRoot, filePath));
        if (bytes.length <= MAX_MANIFEST_BYTES && sha256(bytes) === file.hash) source = bytes.toString('utf8');
      } catch (error) { if (!['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) throw error; }
    }
    sources.set(filePath, source);
    return source;
  }
  const entries = new Map();
  const evidence = (filePath, range) => [{ path: filePath, hash: files.get(filePath).hash, ...range }];
  function add(record, target = null) {
    if (!files.has(record.file) || entries.has(record.id)) return;
    entries.set(record.id, { resolution: 'resolved', functionIds: [], pageId: null, componentId: null, operationKey: null, actionId: null, ...record, target });
  }
  const join = (directory, value) => path.posix.normalize(path.posix.join(directory, String(value).replace(/^\.\//u, '')));
  const byFile = new Map();
  for (const entry of functions) {
    if (!byFile.has(entry.path)) byFile.set(entry.path, []);
    byFile.get(entry.path).push(entry);
  }
  const paths = [...files.keys()];
  const manifests = name => paths.filter(filePath => path.posix.basename(filePath) === name);
  let libraryExports = 0;

  for (const manifest of manifests('package.json')) {
    const source = await read(manifest);
    let document;
    try { document = JSON.parse(source); } catch { continue; }
    const bin = typeof document?.bin === 'string' ? { [String(document.name || '').split('/').at(-1) || path.posix.basename(document.bin)]: document.bin } : document?.bin;
    for (const [name, value] of Object.entries(bin && typeof bin === 'object' ? bin : {})) {
      if (typeof value !== 'string') continue;
      const file = join(path.posix.dirname(manifest), value);
      add({ id: `entry:cli-command:${manifest}#bin/${name}`, kind: 'cli-command', title: name, file, evidence: evidence(manifest, lineRange(source, `"${name}"`)) }, { module: file });
    }
  }
  for (const manifest of manifests('pyproject.toml')) {
    const source = await read(manifest);
    if (source === null) continue;
    const directory = path.posix.dirname(manifest);
    const moduleFile = module => ['', 'src/'].flatMap(prefix => [`${prefix}${module.replaceAll('.', '/')}.py`, `${prefix}${module.replaceAll('.', '/')}/__init__.py`])
      .map(candidate => join(directory, candidate)).find(candidate => files.has(candidate));
    for (const section of tomlSections(source)) {
      if (section.name === 'project.scripts') {
        for (const [name, value] of Object.entries(section.values)) {
          const [module, attribute] = value.split(':');
          const file = moduleFile(module.trim());
          if (file) add({ id: `entry:cli-command:${manifest}#scripts/${name}`, kind: 'cli-command', title: name, file, evidence: evidence(manifest, lineRange(source, name)) }, { name: attribute?.trim().split('.')[0], file });
        }
      }
      if (section.name === 'project' && section.values.name) {
        const file = moduleFile(section.values.name.toLowerCase().replace(/[-.]+/gu, '_'));
        if (file?.endsWith('__init__.py')) {
          for (const entry of (byFile.get(file) || []).filter(entry => entry.visibility === 'public' && !entry.container)) {
            libraryExports++;
            add({ id: `entry:library-export:${file}#${entry.name}`, kind: 'library-export', title: entry.name, file, evidence: evidence(manifest, lineRange(source, 'name')) }, { name: entry.name, file });
          }
        }
      }
    }
  }
  for (const manifest of manifests('Cargo.toml')) {
    const source = await read(manifest);
    if (source === null) continue;
    const directory = path.posix.dirname(manifest);
    const sections = tomlSections(source);
    for (const section of sections.filter(entry => entry.name === 'bin' && entry.values.name)) {
      const file = join(directory, section.values.path || `src/bin/${section.values.name}.rs`);
      add({ id: `entry:cli-command:${manifest}#bin/${section.values.name}`, kind: 'cli-command', title: section.values.name, file, evidence: evidence(manifest, lineRange(source, section.values.name)) }, { name: 'main', file });
    }
    const main = join(directory, 'src/main.rs');
    const crate = sections.find(entry => entry.name === 'package')?.values.name || path.posix.basename(directory === '.' ? projectRoot : directory);
    add({ id: `entry:cli-command:${manifest}#main`, kind: 'cli-command', title: crate, file: main, evidence: evidence(manifest, lineRange(source, '[package]')) }, { name: 'main', file: main });
    const library = join(directory, 'src/lib.rs');
    for (const entry of (byFile.get(library) || []).filter(entry => isApiPublic(entry) && !entry.container)) {
      libraryExports++;
      add({ id: `entry:library-export:${library}#${entry.name}`, kind: 'library-export', title: entry.name, file: library, evidence: evidence(manifest, lineRange(source, '[package]')) }, { name: entry.name, file: library });
    }
  }
  for (const manifest of paths.filter(filePath => filePath.endsWith('.gemspec'))) {
    const source = await read(manifest);
    if (source === null) continue;
    const names = gemspecExecutables(source);
    const bindir = source.match(/bindir\s*=\s*['"]([^'"]+)['"]/u)?.[1] || 'bin';
    for (const name of names.filter(Boolean)) {
      const file = join(path.posix.dirname(manifest), `${bindir}/${name}`);
      add({ id: `entry:cli-command:${manifest}#executables/${name}`, kind: 'cli-command', title: name, file, evidence: evidence(manifest, lineRange(source, 'executables')) }, { module: file });
    }
  }
  for (const manifest of manifests('composer.json')) {
    const source = await read(manifest);
    let document;
    try { document = JSON.parse(source); } catch { continue; }
    for (const value of [document?.bin].flat().filter(entry => typeof entry === 'string')) {
      const file = join(path.posix.dirname(manifest), value);
      add({ id: `entry:cli-command:${manifest}#bin/${value}`, kind: 'cli-command', title: path.posix.basename(value), file, evidence: evidence(manifest, lineRange(source, value)) }, { module: file });
    }
  }
  // Language entry functions: Go `package main`, Java/Kotlin, C#, C++ `main`.
  const goPackages = new Map();
  const goFiles = [...files.values()].filter(file => file.language === 'go').map(file => file.path);
  for (let index = 0; index < goFiles.length; index += GO_READ_BATCH) {
    const batch = goFiles.slice(index, index + GO_READ_BATCH);
    const clauses = await Promise.all(batch.map(filePath => goPackageClause(path.join(projectRoot, filePath))));
    batch.forEach((filePath, position) => goPackages.set(filePath, clauses[position]));
  }
  for (const entry of functions) {
    const file = files.get(entry.path);
    const main = (entry.language === 'go' && entry.name === 'main' && !entry.container && goPackages.get(entry.path) === 'main')
      || (entry.language === 'java' && entry.name === 'main' && entry.static)
      || (entry.language === 'kotlin' && entry.name === 'main' && !entry.container)
      || (entry.language === 'csharp' && entry.name === 'Main')
      || (entry.language === 'cpp' && entry.name === 'main' && !entry.container);
    if (main && file) add({ id: `entry:cli-command:${entry.path}#${entry.name}`, kind: 'cli-command', title: entry.container || path.posix.basename(entry.path).replace(/\.[^.]+$/u, ''), file: entry.path, evidence: evidence(entry.path, entry.start && entry.end ? { start: entry.start, end: entry.end } : lineRange('', null)) }, { name: entry.name, file: entry.path });
    if (entry.language === 'go' && entry.visibility === 'public' && !entry.container && !isTestFile(entry.path) && goPackages.get(entry.path) && goPackages.get(entry.path) !== 'main') {
      libraryExports++;
      add({ id: `entry:library-export:${entry.path}#${entry.name}`, kind: 'library-export', title: entry.name, file: entry.path, evidence: evidence(entry.path, entry.start && entry.end ? { start: entry.start, end: entry.end } : lineRange('', null)) }, { name: entry.name, file: entry.path });
    }
  }
  for (const filePath of paths.filter(value => path.posix.basename(value) === 'Program.cs' && !(byFile.get(value) || []).some(entry => entry.name === 'Main'))) {
    add({ id: `entry:cli-command:${filePath}#top-level`, kind: 'cli-command', title: path.posix.basename(path.posix.dirname(filePath)) || 'Program', file: filePath, evidence: evidence(filePath, lineRange(await read(filePath) || '', null)) }, { module: filePath });
  }
  const commandFiles = new Set([...entries.values()].filter(entry => entry.kind === 'cli-command').map(entry => entry.file));
  for (const [filePath, file] of files) {
    if (file.mode !== 0o100755 || commandFiles.has(filePath)) continue;
    const source = await read(filePath);
    if (!source?.startsWith('#!')) continue;
    add({ id: `entry:cli-command:${filePath}`, kind: 'cli-command', title: path.posix.basename(filePath), file: filePath, evidence: evidence(filePath, lineRange(source, '#!')) }, { module: filePath });
    commandFiles.add(filePath);
  }

  for (const entry of architecture.packages || []) {
    if (entry.opaque) continue;
    for (const exported of entry.entryPoints || []) {
      const specifier = exported.importPath === '.' ? entry.name : `${entry.name}${exported.importPath.slice(1)}`;
      for (const symbol of exported.symbols || []) {
        if (symbol.kind !== 'function' || !files.has(symbol.sourceFile)) continue;
        libraryExports++;
        add({ id: `entry:library-export:${symbol.sourceFile}#${symbol.sourceName || symbol.name}`, kind: 'library-export', title: `${symbol.name} (${specifier})`, file: symbol.sourceFile, evidence: evidence(symbol.sourceFile, { start: symbol.start, end: symbol.end }) }, { name: symbol.sourceName || symbol.name, file: symbol.sourceFile, within: { start: symbol.start, end: symbol.end } });
      }
    }
  }
  if (!libraryExports) {
    // Without a declared package API, public functions outside commands and tests stand in for it.
    for (const entry of functions.filter(value => isApiPublic(value) && !value.container && value.role !== 'test' && !isTestFile(value.path) && !commandFiles.has(value.path) && value.start && value.end)) {
      add({ id: `entry:library-export:${entry.path}#${entry.name}`, kind: 'library-export', title: entry.name, file: entry.path, evidence: evidence(entry.path, { start: entry.start, end: entry.end }) }, { name: entry.name, file: entry.path, within: { start: entry.start, end: entry.end } });
    }
  }
  for (const operation of program?.buildings || []) {
    const cited = operation.sources.filter(source => files.has(source));
    if (!cited.length) continue;
    const file = cited.includes(operation.mainSource) ? operation.mainSource : cited[0];
    const names = [...new Set([...String(operation.publicContract || '').matchAll(/`(?:[A-Za-z_$][\w$]*[.:]+)*([A-Za-z_$][\w$]*)\s*\(/gu)].map(match => match[1]))];
    add({ id: `entry:program-operation:${operation.path}`, kind: 'program-operation', title: operation.title, file, evidence: evidence(files.has(operation.path) ? operation.path : file, lineRange('', null)) }, { files: cited, names, module: file });
  }
  for (const [filePath, file] of files) {
    if (file.language !== 'unknown' && isTestFile(filePath)) add({ id: `entry:test:${filePath}`, kind: 'test', title: path.posix.basename(filePath), file: filePath, evidence: evidence(filePath, lineRange('', null)) }, { all: filePath });
  }
  const ui = architecture.ui;
  // A page entry is named by its first registration (for a web page, its URL
  // path), which says more than a title taken from a file such as `[slug].vue`.
  const registered = new Map();
  for (const registration of ui?.registrations || []) if (!registered.has(registration.pageId)) registered.set(registration.pageId, registration.identity);
  for (const page of ui?.pages || []) add({ id: `entry:page:${page.id}`, kind: 'page', title: registered.get(page.id) || page.title, file: page.file, pageId: page.id, evidence: page.evidence });
  for (const component of ui?.components || []) if (component.file) add({ id: `entry:component:${component.id}`, kind: 'component', title: component.title, file: component.file, componentId: component.id, evidence: component.evidence });
  for (const operation of ui?.entryOperations || []) {
    if (operation.resolution !== 'resolved' || !operation.controllerFile) continue;
    add({ id: `entry:route:${operation.id}`, kind: 'route', title: [operation.key.method, operation.key.operation].filter(Boolean).join(' '), file: operation.controllerFile, operationKey: operation.key, actionId: operation.actionId ?? null, evidence: operation.evidence }, { ids: operation.controllerFunctionId ? [operation.controllerFunctionId] : [] });
  }
  for (const record of ui?.entryPoints || []) {
    add({ id: record.id.startsWith('entry:') ? record.id : `entry:${record.kind}:${record.id}`, kind: record.kind, title: record.title, file: record.file, pageId: record.pageId ?? null, componentId: record.componentId ?? null, operationKey: record.operationKey ?? null, actionId: record.actionId ?? null, evidence: record.evidence }, { ids: record.functionIds });
  }
  // Discovery is heuristic, so the list is complete only when the inspectors declared complete entry-point coverage.
  return capEntryPoints([...entries.values()], { declaredComplete: ui?.capabilities?.entryPoints === 'complete' });
}

/** Applies the 20,000 total / 5,000 test caps in a stable order; `complete` needs declared coverage and no cut. */
export function capEntryPoints(entries, { total = MAX_ENTRY_POINTS, tests = MAX_TEST_ENTRY_POINTS, declaredComplete = false } = {}) {
  const sorted = [...entries].sort((left, right) => KIND_ORDER.get(left.kind) - KIND_ORDER.get(right.kind) || compareText(left.file, right.file) || compareText(left.id, right.id));
  let testCount = 0;
  const kept = sorted.filter(entry => entry.kind !== 'test' || ++testCount <= tests).slice(0, total);
  const truncated = kept.length < sorted.length;
  return {
    entries: kept,
    capability: !truncated && declaredComplete ? 'complete' : 'partial',
    diagnostics: truncated ? [{ code: 'ENTRY_POINTS_TRUNCATED', message: `Only ${kept.length} of ${sorted.length} entry points are listed (at most ${total}, of which ${tests} tests).` }] : [],
  };
}

/** Fills `functionIds` from a call web; without one every list stays empty. */
export function attachEntryFunctions(entries, callWeb) {
  const byFile = new Map();
  if (callWeb) {
    for (const entry of callWeb.functions) {
      const filePath = callWeb.files[entry.file].path;
      if (!byFile.has(filePath)) byFile.set(filePath, []);
      byFile.get(filePath).push(entry);
    }
  }
  const known = new Set(callWeb ? callWeb.functions.map(entry => entry.id) : []);
  const inside = (entry, range) => !range || ((entry.start.line > range.start.line || (entry.start.line === range.start.line && entry.start.column >= range.start.column))
    && (entry.start.line < range.end.line || (entry.start.line === range.end.line && entry.start.column < range.end.column)));
  const module = filePath => (byFile.get(filePath) || []).filter(entry => entry.kind === 'module').map(entry => entry.id);
  return entries.map(({ target, ...entry }) => {
    let ids = [];
    if (callWeb && target) {
      if (target.ids) ids = target.ids.filter(id => known.has(id));
      else if (target.all) ids = (byFile.get(target.all) || []).map(fn => fn.id);
      else if (target.files) {
        ids = target.files.flatMap(filePath => (byFile.get(filePath) || []).filter(fn => fn.name && target.names.includes(fn.name)).map(fn => fn.id));
        if (!ids.length) ids = module(target.module);
      } else if (target.name) {
        const candidates = (byFile.get(target.file) || []).filter(fn => fn.name === target.name && inside(fn, target.within));
        ids = candidates.length ? [candidates[0].id] : module(target.file);
      } else if (target.module) ids = module(target.module);
    }
    return { ...entry, functionIds: [...new Set(ids)] };
  });
}
