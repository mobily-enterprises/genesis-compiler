import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { getContext, indexCodebase, initialize, validateCityDocument } from '../src/index.js';
import { MACHINE_CITY_PATH, PROGRAM_CITY_PATH } from '../src/index/code-index.js';
import { stableJson, stableJsonParts } from '../src/index/utils.js';
import { countedWork, symbolStart, testProject, writeSubsystemMap } from './helpers.js';

const exec = promisify(execFile);
const STACK = ['nodejs','python', 'java', 'csharp', 'cpp', 'php', 'go', 'rust', 'ruby', 'kotlin', 'shell'];

async function writeProgramModule(root) {
  await writeSubsystemMap(root, [['catalog', ['genesis/program/catalog/list-items.md'], '.']]);
  const directory = path.join(root, 'genesis/program/catalog');
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'list-items.md'), [
    '# List catalog items',
    '',
    'Explains the public catalog listing operation.',
    '',
    '## Sources',
    '',
    '- Main: `src/catalog.js`',
    '',
    '## Public contract',
    '',
    '`listItems()` returns the current items.',
    '',
    '## Implementation map',
    '',
    '- `normalizeItem()` prepares one result.',
    '',
  ].join('\n'));
}

// `container` null means any container; `file` names the one file when a name is in several.
function findFunction(index, language, name, container = null, file = null) {
  return index.functions.find((entry) => (
    entry.language === language && entry.name === name && (container === null || entry.container === container)
    && (file === null || entry.path === file)
  ));
}

test('init reports when it only refreshes stale City indexes', async (t) => {
  const root = await testProject(t, {
    files: { 'src/catalog.js': 'export function listItems() {}\n' },
  });
  await initialize({ projectRoot: root });
  await writeFile(path.join(root, 'src/catalog.js'), 'export function listItems() {}\nfunction normalize() {}\n');

  const result = await initialize({ projectRoot: root });

  assert.equal(result.status, 'updated');
  assert.match(result.summary, /already initialized.*Refreshed the City indexes\./u);
  assert.deepEqual(result.changedFiles, [MACHINE_CITY_PATH]);
});

test('Stack-selected indexers create detailed Machine City and simple Program City JSON', async (t) => {
  const root = await testProject(t, {
    stack: STACK,
    sections: [{ name: 'Connected development', lines: ['- Default package type: `npm`'] }],
    files: {
      'src/catalog.js': [
        'export function listItems() { /* Preserve private application state. */ return normalizeItem([]); }',
        'export function withNested() { function nested() {} return nested; }',
        'function normalizeItem(value) { return value; }',
        'export class Catalog { publicMethod() { const localState = 1; function methodHelper() {} const localCallback = () => localState; return localCallback; } #hiddenMethod() {} }',
        '',
      ].join('\n'),
      'src/types.ts': 'export const mapValue = (value: string) => value;\nconst localValue = () => 1;\nexport class TypedCatalog { public open() {} private close() {} protected guard() {} }\n',
      'src/common.cjs': [
        'const listed = () => [];',
        'module.exports = { listed };',
        'exports.created = () => null;',
        '',
      ].join('\n'),
      'python/catalog.py': [
        'def list_items(value):',
        '    return value',
        '',
        'def _normalize(value):',
        '    return value',
        '',
        'class Catalog:',
        '    def method(self):',
        '        return None',
        '',
      ].join('\n'),
      'python/exports.py': '__all__ = ["_load", "READY", "Visible"]\n__all__ += ("_more",)\ndef _load():\n    return READY\ndef _more():\n    return None\ndef hidden_public_name():\n    return None\nREADY = 1\nclass Visible:\n    def method(self):\n        return None\n',
      'java/Catalog.java': 'public class Catalog { public void listItems() {} private void normalize() {} void packageOnly() { /* public implementation detail */ } }\n',
      'csharp/Catalog.cs': 'public class Catalog { public void ListItems() {} private void Normalize() {} void AssemblyOnly() { /* public implementation detail */ } }\n',
      'native/catalog.c': 'int list_items(void) { /* static implementation detail */ return 1; } static int normalize(void) { return 1; }\n',
      'native/catalog.cpp': 'class Catalog { public: void listItems() {} private: void normalize() {} };\n',
      'php/Catalog.php': '<?php function list_items() { /* private application state */ } class Catalog { public function listItems() {} private function normalize() {} }\n',
      'go/catalog.go': 'package catalog\nfunc ListItems() {}\nfunc normalize() {}\n',
      'rust/catalog.rs': 'pub fn list_items() {}\nfn normalize() {}\n',
      'ruby/catalog.rb': 'def list_items\nend\n\nclass Catalog\n  def list_items\n  end\n  private\n  def normalize\n  end\nend\n',
      'kotlin/Catalog.kt': 'fun listItems() { /* internal application state */ }\nprivate fun normalize() {}\n',
      'shell/catalog.sh': 'list_items() { :; }\n_normalize() { :; }\n',
      'bin/release': '#!/usr/bin/env bash\nrelease_project() { :; }\n',
    },
  });
  await chmod(path.join(root, 'bin/release'), 0o755);
  await writeProgramModule(root);

  const first = await indexCodebase({ projectRoot: root, queries: ['normalize'] });

  assert.equal(first.status, 'ready', JSON.stringify(first.diagnostics));
  if (process.platform === 'linux') {
    assert.doesNotMatch(await readFile('/proc/self/maps', 'utf8'), /\/@ast-grep\//u, 'Indexing must not retain native parsers in the caller.');
  }
  assert.deepEqual(first.changedFiles, [MACHINE_CITY_PATH, PROGRAM_CITY_PATH]);
  assert.deepEqual(first.machine.indexers, [...STACK.map((id) => (id === 'nodejs' ? 'javascript' : id))].sort());
  assert.equal(first.machine.schema, 'genesis.machine-city.v1');
  assert.equal(first.program.schema, 'genesis.program-city.v1');
  // The producer and the exported validator agree on both document shapes.
  assert.equal(validateCityDocument(first.machine, 'machine'), first.machine);
  assert.equal(validateCityDocument(first.program, 'program'), first.program);
  assert.equal(first.program.buildings.length, 1);
  assert.equal(first.program.buildings[0].title, 'List catalog items');
  assert.equal(first.program.buildings[0].mainSource, 'src/catalog.js');
  assert.equal(first.program.buildings[0].implementationMap, '- `normalizeItem()` prepares one result.');
  assert.deepEqual(first.program.buildings[0].sourceFileIds, ['file:src/catalog.js']);
  assert.deepEqual(first.program.links, [{
    kind: 'implemented-by',
    fromId: 'operation:genesis/program/catalog/list-items.md',
    toId: 'file:src/catalog.js',
  }]);

  assert.equal(findFunction(first, 'javascript', 'listItems').visibility, 'public');
  assert.equal(findFunction(first, 'javascript', 'normalizeItem').visibility, 'internal');
  assert.equal(findFunction(first, 'javascript', 'nested').kind, 'function');
  assert.equal(findFunction(first, 'javascript', 'nested').visibility, 'internal');
  assert.equal(findFunction(first, 'javascript', 'publicMethod').visibility, 'public');
  assert.equal(findFunction(first, 'javascript', 'methodHelper').visibility, 'internal');
  assert.equal(findFunction(first, 'javascript', 'localCallback').visibility, 'internal');
  assert.equal(findFunction(first, 'javascript', 'open', 'TypedCatalog').visibility, 'public');
  assert.equal(findFunction(first, 'javascript', 'close', 'TypedCatalog').visibility, 'internal');
  assert.equal(findFunction(first, 'javascript', 'guard', 'TypedCatalog').visibility, 'internal');
  assert.equal(first.symbols.find(symbol => symbol.name === 'localState').visibility, 'internal');
  assert.equal(findFunction(first, 'javascript', 'listed').visibility, 'public');
  assert.equal(findFunction(first, 'javascript', 'created').visibility, 'public');
  assert.equal(findFunction(first, 'python', 'list_items').visibility, 'public');
  assert.equal(findFunction(first, 'python', 'list_items').kind, 'function');
  assert.equal(findFunction(first, 'python', 'list_items').container, null);
  assert.equal(findFunction(first, 'python', '_normalize').visibility, 'internal');
  assert.equal(findFunction(first, 'python', 'method', 'Catalog').kind, 'method');
  assert.equal(findFunction(first, 'python', '_load').visibility, 'public');
  assert.equal(findFunction(first, 'python', '_more').visibility, 'public');
  assert.equal(findFunction(first, 'python', 'hidden_public_name').visibility, 'internal');
  assert.equal(first.symbols.find(symbol => symbol.name === 'READY').visibility, 'public');
  assert.equal(first.symbols.find(symbol => symbol.name === 'Visible').visibility, 'public');
  assert.equal(findFunction(first, 'java', 'listItems').visibility, 'public');
  assert.equal(findFunction(first, 'java', 'normalize').visibility, 'internal');
  assert.equal(findFunction(first, 'java', 'packageOnly').visibility, 'internal');
  assert.equal(findFunction(first, 'csharp', 'ListItems').visibility, 'public');
  assert.equal(findFunction(first, 'csharp', 'Normalize').visibility, 'internal');
  assert.equal(findFunction(first, 'csharp', 'AssemblyOnly').visibility, 'internal');
  assert.equal(findFunction(first, 'cpp', 'list_items').visibility, 'public');
  assert.equal(findFunction(first, 'cpp', 'list_items').static, false);
  // The C `static int normalize`, not the C++ `Catalog::normalize` of native/catalog.cpp.
  assert.equal(findFunction(first, 'cpp', 'normalize', null, 'native/catalog.c').static, true);
  assert.equal(findFunction(first, 'cpp', 'normalize', 'Catalog').visibility, 'internal');
  assert.equal(findFunction(first, 'php', 'list_items').visibility, 'public');
  assert.equal(findFunction(first, 'php', 'normalize', 'Catalog').visibility, 'internal');
  assert.equal(findFunction(first, 'go', 'ListItems').visibility, 'public');
  assert.equal(findFunction(first, 'go', 'normalize').visibility, 'internal');
  assert.equal(findFunction(first, 'rust', 'list_items').visibility, 'public');
  assert.equal(findFunction(first, 'rust', 'normalize').visibility, 'internal');
  assert.equal(findFunction(first, 'ruby', 'list_items', 'Catalog').visibility, 'public');
  assert.equal(findFunction(first, 'ruby', 'normalize', 'Catalog').visibility, 'internal');
  assert.equal(findFunction(first, 'kotlin', 'listItems').visibility, 'public');
  assert.equal(findFunction(first, 'kotlin', 'normalize').visibility, 'internal');
  assert.equal(findFunction(first, 'shell', 'list_items').visibility, 'public');
  assert.equal(findFunction(first, 'shell', '_normalize').visibility, 'internal');
  assert.equal(findFunction(first, 'shell', 'release_project').path, 'bin/release');

  assert.ok(first.totalMatches >= 8);
  assert.ok(first.matches.every((entry) => (
    `${entry.name}\n${entry.qualifiedName}\n${entry.path}`.toLowerCase().includes('normalize')
  )));
  assert.deepEqual(JSON.parse(await readFile(path.join(root, MACHINE_CITY_PATH), 'utf8')), first.machine);
  assert.deepEqual(JSON.parse(await readFile(path.join(root, PROGRAM_CITY_PATH), 'utf8')), first.program);

  const second = await indexCodebase({ projectRoot: root });
  assert.deepEqual(second.changedFiles, []);
  assert.equal(second.machine.codeHash, first.machine.codeHash);
  assert.equal(second.program.programHash, first.program.programHash);
});

// 24 Dec 2026 (review): indexing's processes and reads at a few files and at a realistic number. Git lists and checks
// the files in the same processes whatever their number, and extraction runs in one worker per batch of up to 2,000
// files; each file is read the same number of times at either size, and an unchanged file is never extracted again.
test('indexing starts the same processes at 3 files as at 300, and reads each file as often at either size', async (t) => {
  const work = {};
  for (const count of [3, 300]) {
    const files = {};
    for (let index = 0; index < count; index += 1) files[`src/parts/part${index}.js`] = `export function part${index}() { return ${index}; }\n`;
    const root = await testProject(t, { stack: ['nodejs'], files });
    const index = () => countedWork(() => indexCodebase({ projectRoot: root, callWeb: true }), { under: path.join(root, 'src/parts') });
    const cold = await index();
    const warm = await index();
    assert.equal(cold.result.functionCount, warm.result.functionCount);
    assert.ok(cold.result.functionCount >= count, `${count} files: ${cold.result.functionCount} functions`);
    const perFile = ({ reads }) => [...new Set(Object.values(Object.groupBy(reads, (file) => file)).map((list) => list.length))];
    work[count] = {
      cold: cold.processes.length, warm: warm.processes.length, git: [cold.git, warm.git],
      workers: [cold, warm].map(({ processes }) => processes.filter(({ command }) => command !== 'git').length),
      filesRead: [new Set(cold.reads).size, new Set(warm.reads).size], readsPerFile: [perFile(cold), perFile(warm)],
    };
  }
  t.diagnostic(`indexing work at 3 and 300 files: ${JSON.stringify(work)}`);
  // The counter saw the Git processes and the extraction worker: equal counts of none would prove nothing.
  assert.ok(work[3].git[0] > 0 && work[3].workers[0] > 0, JSON.stringify(work[3]));
  assert.deepEqual([work[300].cold, work[300].warm, work[300].git, work[300].workers], [work[3].cold, work[3].warm, work[3].git, work[3].workers]);
  // A warm index extracts nothing again: no worker.
  assert.equal(work[300].workers[1], 0);
  // Every file is read, each the same number of times at either size.
  assert.deepEqual([work[3].filesRead, work[300].filesRead], [[3, 3], [300, 300]]);
  assert.deepEqual(work[300].readsPerFile, work[3].readsPerFile);
  assert.ok(work[3].readsPerFile.every((counts) => counts.length === 1), JSON.stringify(work[3].readsPerFile));
});

// 24 Dec 2026 (test pass): function queries were tested only as "at least 8 matches, each naming the word"; nothing
// proved that every word must match, case aside, over the name, path, kind and visibility, nor that the matches listed
// stop at 200 while the total counts them all.
test('a function query lists functions matching every word, at most 200 of them, and counts them all', async (t) => {
  const source = [
    ...Array.from({ length: 205 }, (_, index) => `export function item${index}() { return ${index}; }`),
    'function itemHelper() { return 0; }',
    'export function other() { return 0; }',
    '',
  ].join('\n');
  const root = await testProject(t, { stack: ['nodejs'], files: { 'src/items.js': source } });
  const query = async (...queries) => {
    const { totalMatches, matches } = await indexCodebase({ projectRoot: root, queries, write: false });
    return { totalMatches, names: matches.map(({ name }) => name) };
  };
  // `other` matches by its path, src/items.js.
  const all = await query('ITEM');
  assert.equal(all.totalMatches, 207);
  assert.deepEqual(all.names, Array.from({ length: 200 }, (_, index) => `item${index}`));
  assert.deepEqual(await query('item', 'internal'), { totalMatches: 1, names: ['itemHelper'] });
  assert.deepEqual(await query('item20', 'public'), { totalMatches: 6, names: ['item20', 'item200', 'item201', 'item202', 'item203', 'item204'] });
  assert.deepEqual(await query('src/items.js', 'function', 'other'), { totalMatches: 1, names: ['other'] });
  assert.deepEqual(await query(), { totalMatches: 0, names: [] });
});

test('the saved Machine City keeps each function and declaration once, so its size follows the code', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs'],
    files: { 'src/notes.js': 'export const LIMIT = 10;\nexport function listNotes() { const notes = []; return notes; }\nfunction normalizeNote(note) { return note; }\nexport class Shelf { count() { return 1; } }\n' },
  });
  const result = await indexCodebase({ projectRoot: root });
  const saved = JSON.parse(await readFile(path.join(root, MACHINE_CITY_PATH), 'utf8'));
  // Every saved record of a function or declaration, by its id; lists of ids that refer to them are not records.
  const records = new Map();
  (function collect(value) {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object') {
      if (typeof value.id === 'string' && /^(?:function|symbol):/u.test(value.id)) records.set(value.id, (records.get(value.id) ?? 0) + 1);
      Object.values(value).forEach(collect);
    }
  })(saved);
  assert.ok(records.size >= 5, 'the source declares functions, a method, a class and values');
  assert.deepEqual([...records].filter(([, count]) => count !== 1), [], 'each function and declaration is saved once');
  // Its readers keep every record: the City validates, and the build lists each function and declaration for queries.
  assert.equal(validateCityDocument(saved, 'machine'), saved);
  assert.equal(saved.schemaVersion, 3);
  assert.deepEqual([...result.functions, ...result.symbols].map(({ id }) => id).sort(), [...records.keys()].sort());
});

test('the saved Machine City keeps each file once and each symbol without what its file or its own fields already say', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs'],
    files: {
      'src/notes.js': '// Notes\nexport const LIMIT = 10;\nexport function listNotes() { return []; }\nexport class Shelf { count() { return 1; } }\n',
      'src/shelf.js': 'export const shelve = (note) => note;\n',
      'notes.txt': 'Not indexed.\n',
    },
  });
  const result = await indexCodebase({ projectRoot: root });
  const saved = JSON.parse(await readFile(path.join(root, MACHINE_CITY_PATH), 'utf8'));
  // Every saved record of a file, by its id; lists of ids that refer to files are not records.
  const records = new Map();
  (function collect(value) {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object') {
      if (typeof value.id === 'string' && value.id.startsWith('file:')) records.set(value.id, (records.get(value.id) ?? 0) + 1);
      Object.values(value).forEach(collect);
    }
  })(saved);
  for (const id of ['file:src/notes.js', 'file:src/shelf.js', 'file:notes.txt']) assert.ok(records.has(id), id);
  assert.deepEqual([...records].filter(([, count]) => count !== 1), [], 'each file is saved once');
  assert.equal(saved.buildings, undefined);
  // A symbol saves no field its file has, nor one its other fields give.
  const { symbols } = saved.architecture;
  assert.ok(symbols.length >= 5, 'the source declares values, a function, a class and a method');
  assert.deepEqual(symbols.filter(symbol => ['path', 'language', 'extractor', 'rangeAvailable'].some(field => field in symbol)).map(({ id }) => id), []);
  assert.deepEqual(symbols.filter(symbol => symbol.start && symbol.start.line === symbol.line && symbol.start.column === symbol.column).map(({ id }) => id), []);
  // Nothing is lost: each symbol's file gives what the build's whole record says, and its start and range are the same.
  const files = new Map(saved.architecture.files.map(file => [file.id, file]));
  const whole = new Map([...result.functions, ...result.symbols].map(entry => [entry.id, entry]));
  assert.deepEqual([...whole.keys()].sort(), symbols.map(({ id }) => id).sort());
  for (const symbol of symbols) {
    const entry = whole.get(symbol.id);
    const file = files.get(symbol.fileId);
    assert.deepEqual([file.path, file.language, file.extractors.includes(entry.extractor)], [entry.path, entry.language, true], symbol.id);
    assert.deepEqual([symbolStart(symbol), symbol.end], [entry.start ?? { line: entry.line, column: entry.column }, entry.end], symbol.id);
  }
  assert.ok(symbols.some(symbol => symbol.start), 'a declaration starting before its name keeps its start');
  assert.equal(saved.schemaVersion, 3);
  assert.equal(validateCityDocument(saved, 'machine'), saved);
  // A copy stored again is refused: a top-level file list, or a symbol's file path.
  assert.throws(() => validateCityDocument({ ...saved, buildings: [] }, 'machine'), /top-level buildings, functions and symbols must be absent/u);
  const withPath = structuredClone(saved);
  withPath.architecture.symbols[0].path = files.get(withPath.architecture.symbols[0].fileId).path;
  assert.throws(() => validateCityDocument(withPath, 'machine'), { code: 'ARCHITECTURE_INVALID' });

  // A version 2 City, its indexed files also listed as buildings and each symbol whole, still reads.
  const version2 = {
    ...saved,
    schemaVersion: 2,
    buildings: saved.architecture.files.filter(file => file.analysis !== 'unsupported').map(({ subsystemId: _subsystemId, ...file }) => file),
    architecture: {
      ...saved.architecture,
      schema: 'genesis.architecture.v1',
      symbols: symbols.map(symbol => ({ ...symbol, path: whole.get(symbol.id).path, language: whole.get(symbol.id).language,
        extractor: whole.get(symbol.id).extractor, start: symbolStart(symbol), rangeAvailable: Boolean(symbol.end) })),
    },
  };
  assert.equal(validateCityDocument(version2, 'machine'), version2);
  const pathless = structuredClone(version2);
  delete pathless.architecture.symbols[0].path;
  assert.throws(() => validateCityDocument(pathless, 'machine'), { code: 'ARCHITECTURE_INVALID' });
});

test('City documents are written in parts with the bytes of one stable document', async (t) => {
  const value = { b: [1, undefined, () => 1, { z: 1, a: [{ y: 2, x: undefined }] }], 10: 'ten', 9: 'nine', a: { d: { c: [[1, 2]], b: null }, skip: undefined }, e: 'é ☃' };
  assert.equal([...stableJsonParts(value)].join(''), stableJson(value, { space: 0 }));

  const root = await testProject(t, { stack: ['nodejs'], files: { 'index.js': 'export function run() { return 1; }\n' } });
  const first = await indexCodebase({ projectRoot: root });
  assert.equal(await readFile(path.join(root, MACHINE_CITY_PATH), 'utf8'), stableJson(first.machine, { space: 0 }));
  assert.deepEqual((await indexCodebase({ projectRoot: root })).changedFiles, []);
  assert.deepEqual((await readdir(path.join(root, '.genesis'))).filter((name) => name.endsWith('.tmp')), []);
});

test('dynamic and conditional Python exports retain explicit partial coverage', async t => {
  const root = await testProject(t, { stack: ['python'], files: {
    'dynamic.py': '__all__ = make_exports()\ndef ordinary_name():\n    return None\n',
    'conditional.py': 'if enabled:\n    __all__ = ["_conditional"]\ndef _conditional():\n    return None\n',
    'empty.py': '__all__ = []\ndef not_exported():\n    return None\n',
  } });
  const result = await indexCodebase({ projectRoot: root });
  assert.equal(result.status, 'completed-with-warning');
  assert.deepEqual(result.diagnostics.filter(entry => entry.code === 'CODE_INDEX_PYTHON_EXPORTS_PARTIAL').map(entry => entry.path).sort(), ['conditional.py', 'dynamic.py']);
  assert.equal(findFunction(result, 'python', 'ordinary_name').visibility, 'public');
  assert.equal(findFunction(result, 'python', '_conditional').visibility, 'internal');
  assert.equal(findFunction(result, 'python', 'not_exported').visibility, 'internal');
});

test('context exposes only indexed functions in the requested source path', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs'],
    files: {
      'src/catalog.js': 'export function listItems() {}\nfunction normalizeItem() {}\n',
      'src/other.js': 'export function unrelated() {}\n',
    },
  });
  await writeProgramModule(root);

  const result = await getContext({ projectRoot: root, paths: ['src/catalog.js'] });

  assert.deepEqual(result.functions.map(({ name }) => name), ['listItems', 'normalizeItem']);
  assert.match(result.context, /public `listItems\(\)`/u);
  assert.match(result.context, /internal `normalizeItem\(\)`/u);
  assert.doesNotMatch(result.context, /unrelated/u);
  assert.match(result.context, /Search the Machine City before adding a helper/u);
});

// 24 Dec 2026 (test pass): no test caught the index following a symlink, which would read the file it points at, here
// one Git never shows, under the link's name.
test('the code index leaves a symlinked file out, never reading what it points at', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs'],
    files: { 'src/catalog.js': 'export function listItems() {}\n' },
  });
  await writeFile(path.join(root, '.git/hidden.js'), 'export function hiddenSecret() {}\n');
  await symlink('../.git/hidden.js', path.join(root, 'src/link.js'));

  const result = await indexCodebase({ projectRoot: root });

  assert.deepEqual(result.functions.map(({ name, path: file }) => [name, file]), [['listItems', 'src/catalog.js']]);
});

test('an empty Stack still produces a useful Program City without claiming code coverage', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: { 'src/catalog.js': 'export function listItems() {}\n' },
  });
  await writeProgramModule(root);

  const result = await indexCodebase({ projectRoot: root });

  assert.equal(result.machine.status, 'unconfigured');
  assert.deepEqual(result.machine.indexers, []);
  assert.deepEqual(result.functions, []);
  assert.equal(result.program.status, 'valid');
  assert.equal(result.program.buildings.length, 1);
});

test('recoverable parser diagnostics warn without blocking either City projection', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs'],
    files: {
      'src/broken.js': 'export function broken( {\n',
      'src/catalog.js': 'export function listItems() {}\n',
    },
  });
  await writeProgramModule(root);

  const result = await indexCodebase({ projectRoot: root });

  assert.equal(result.status, 'completed-with-warning');
  assert.equal(result.machine.status, 'completed-with-warning');
  assert.ok(result.diagnostics.some(({ code }) => code === 'CODE_INDEX_PARSE_RECOVERED'));
  assert.deepEqual(result.changedFiles, [MACHINE_CITY_PATH, PROGRAM_CITY_PATH]);
});

test('a City that Git tracks is reported with the exact fix until it is untracked', async (t) => {
  const root = await testProject(t, {
    files: { 'src/catalog.js': 'export function listItems() {}\n' },
  });
  const git = (...args) => exec('git', args, { cwd: root });
  const tracked = async () => {
    const result = await indexCodebase({ projectRoot: root });
    const [diagnostic, ...repeated] = result.diagnostics.filter(({ code }) => code === 'CITY_FILES_TRACKED');
    assert.deepEqual(repeated, []);
    assert.equal(
      result.machine.architecture.diagnostics.some(({ code }) => code === 'CITY_FILES_TRACKED'),
      diagnostic !== undefined,
    );
    return diagnostic;
  };
  assert.equal(await tracked(), undefined);

  await git('add', '--', MACHINE_CITY_PATH, PROGRAM_CITY_PATH);
  assert.deepEqual(await tracked(), {
    code: 'CITY_FILES_TRACKED',
    path: MACHINE_CITY_PATH,
    message: 'Add `/.genesis/machine-city.json` and `/.genesis/program-city.json` to .gitignore, then run `git rm --cached -- .genesis/machine-city.json .genesis/program-city.json` and commit',
  });

  // Patterns that already match a tracked file leave only the untracking.
  await writeFile(path.join(root, '.gitignore'), '.genesis/\n');
  assert.equal((await tracked()).message, 'Run `git rm --cached -- .genesis/machine-city.json .genesis/program-city.json` and commit');

  // Each index rewrites the staged-but-uncommitted Cities, so the test forces the
  // untracking; a committed City untracks without --force.
  await writeFile(path.join(root, '.gitignore'), '/.genesis/machine-city.json\n');
  await git('rm', '--cached', '--force', '--quiet', '--', MACHINE_CITY_PATH);
  assert.deepEqual(await tracked(), {
    code: 'CITY_FILES_TRACKED',
    path: PROGRAM_CITY_PATH,
    message: 'Add `/.genesis/program-city.json` to .gitignore, then run `git rm --cached -- .genesis/program-city.json` and commit',
  });

  await git('rm', '--cached', '--force', '--quiet', '--', PROGRAM_CITY_PATH);
  assert.equal(await tracked(), undefined);
});

test('a project City exclusion leaves example fixtures out of Machine City and its commands', async (t) => {
  const root = await testProject(t, {
    stack: ['shell'],
    sections: [{ name: 'City exclusions', lines: ['- Ignore `examples/**`'] }],
    files: {
      'run.sh': '#!/bin/sh\necho run\n',
      'examples/demo/prove.sh': '#!/bin/sh\necho prove\n',
    },
  });
  for (const file of ['run.sh', 'examples/demo/prove.sh']) await chmod(path.join(root, file), 0o755);

  const { machine } = await indexCodebase({ projectRoot: root });

  assert.deepEqual(
    machine.architecture.entryPoints.filter(({ kind }) => kind === 'cli-command').map(({ file }) => file),
    ['run.sh'],
  );
  assert.equal(machine.architecture.files.some(({ path: filePath }) => filePath.startsWith('examples/')), false);
});

test('JSKIT emits exact Machine City regions and package campuses without host inference', async (t) => {
  const root = await testProject(t, {
    stack: ['jskit'],
    files: {
      'packages/accounts/src/client.js': 'export function client() {}\n',
      'packages/accounts/src/server.js': 'export function server() {}\n',
      'packages/accounts/src/server.test.js': 'export function packageTestOnly() {}\n',
      'packages/catalog/index.js': 'export function catalog() {}\n',
      'packages/catalog/test/helper.js': 'export function testDirectoryOnly() {}\n',
      'packages/root.js': 'export function packageRoot() {}\n',
      'src/client/main.js': 'export function main() {}\n',
      'src/client/main.spec.js': 'export function sourceTestOnly() {}\n',
      'src/__tests__/helper.js': 'export function underscoreTestDirectoryOnly() {}\n',
      'src/root.js': 'export function sourceRoot() {}\n',
      'src/server/api.js': 'export function api() {}\n',
      'src/testing/runtime.js': 'export function legitimateTestingRuntime() {}\n',
      'scripts/release.js': 'export function release() {}\n',
      'tests/catalog.js': 'export function directoryTestOnly() {}\n',
      'data_import/catalog.test.js': 'export function filenameTestOnly() {}\n',
      'vite.config.js': 'export default {}\n',
      'README.md': '# App\n',
    },
  });

  const { machine, functions } = await indexCodebase({ projectRoot: root });

  assert.deepEqual(machine.presentationRegions.map(({ id, title, pathPrefix, fallback }) => ({
    id, title, pathPrefix, fallback,
  })), [{
    id: 'packages', title: 'Packages', pathPrefix: 'packages', fallback: false,
  }, {
    id: 'source', title: 'Source', pathPrefix: 'src', fallback: false,
  }, {
    id: 'everything-else', title: 'Everything else', pathPrefix: null, fallback: true,
  }]);
  assert.deepEqual(machine.presentationCampuses.map(({ path: campusPath, regionId }) => ({
    path: campusPath, regionId,
  })), [{
    path: '', regionId: 'everything-else',
  }, {
    path: 'scripts', regionId: 'everything-else',
  }, {
    path: 'packages', regionId: 'packages',
  }, {
    path: 'packages/accounts', regionId: 'packages',
  }, {
    path: 'packages/catalog', regionId: 'packages',
  }, {
    path: 'src', regionId: 'source',
  }, {
    path: 'src/client', regionId: 'source',
  }, {
    path: 'src/server', regionId: 'source',
  }, {
    path: 'src/testing', regionId: 'source',
  }]);
  const byPath = new Map(machine.architecture.files.map((file) => [file.path, file]));
  assert.equal(machine.architecture.files.some(({ path: filePath }) => (
    filePath.includes('.test.') || filePath.includes('.spec.') || filePath.startsWith('tests/')
  )), false);
  assert.equal(functions.some(({ name }) => name.endsWith('TestOnly')), false);
  assert.equal(byPath.has('src/testing/runtime.js'), true);
  assert.equal(byPath.get('packages/accounts/src/client.js').presentationRegionId, 'packages');
  assert.equal(
    byPath.get('packages/accounts/src/client.js').presentationCampusId,
    'presentation-campus:packages:packages/accounts',
  );
  assert.equal(byPath.get('src/client/main.js').presentationRegionId, 'source');
  assert.equal(
    byPath.get('src/root.js').presentationCampusId,
    'presentation-campus:source:src',
  );
  assert.equal(
    byPath.get('packages/root.js').presentationCampusId,
    'presentation-campus:packages:packages',
  );
  assert.equal(
    byPath.get('vite.config.js').presentationCampusId,
    'presentation-campus:everything-else:.',
  );
  assert.equal(byPath.get('scripts/release.js').presentationRegionId, 'everything-else');
});

test('Machine City orders files and functions the same under every locale', async (t) => {
  // Danish collation sorts `aa` (å) after `z`; code-unit order puts it first, on every host.
  const root = await testProject(t, { files: Object.fromEntries(['aa.js', 'b.js', 'z.js'].map((file) => [file, `export function f${file[0]}() { return 1; }\n`])) });
  const script = `const { indexCodebase } = await import(${JSON.stringify(new URL('../src/index.js', import.meta.url).href)});
const { machine, functions } = await indexCodebase({ projectRoot: ${JSON.stringify(root)}, write: false });
process.stdout.write(JSON.stringify({ codeHash: machine.codeHash, files: machine.architecture.files.map(file => file.path), functions: functions.map(entry => entry.path) }));`;
  const run = async (locale) => JSON.parse((await exec(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, LANG: locale, LC_ALL: locale, LC_COLLATE: locale },
  })).stdout);
  const [plain, danish] = [await run('C'), await run('da_DK.UTF-8')];
  assert.deepEqual(plain.files.filter((file) => file.endsWith('.js')), ['aa.js', 'b.js', 'z.js']);
  assert.deepEqual(danish, plain);
});

test('async and generator flags come from each function\'s own syntax, never from words in its body', async (t) => {
  const flags = async (stack, file, source) => {
    const root = await testProject(t, { stack: [stack], files: { [file]: source } });
    const { functions } = await indexCodebase({ projectRoot: root, write: false });
    return Object.fromEntries(functions.filter((entry) => entry.path === file).map((entry) => [entry.qualifiedName, [entry.async, entry.generator]]));
  };
  const sources = {
    'flags.ts': [
      'export class A {',
      '  static async load() { return 1; }',
      '  private async save() { return 2; }',
      '  *items() { yield 1; }',
      '}',
      'export function outer() { function* inner() { yield 1; } return inner; }',
      'export function quiet() { return "async yield"; } // yield',
      'export async function* stream() { yield 1; }',
      '',
    ].join('\n'),
    'flags.py': [
      'def decorate(f):',
      '    return f',
      '',
      '@decorate',
      'async def fetch():',
      '    return 1',
      '',
      'def outer():',
      '    def inner():',
      '        yield 1',
      '    return inner',
      '',
      'def produce():',
      '    yield 1',
      '',
    ].join('\n'),
  };
  assert.deepEqual(await flags('nodejs', 'flags.ts', sources['flags.ts']), {
    'A.load': [true, false], 'A.save': [true, false], 'A.items': [false, true],
    outer: [false, false], 'outer.inner': [false, true], quiet: [false, false], stream: [true, true],
  });
  assert.deepEqual(await flags('python', 'flags.py', sources['flags.py']), {
    decorate: [false, false], fetch: [true, false], outer: [false, false], 'outer.inner': [false, true], produce: [false, true],
  });
});
