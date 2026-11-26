import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { getContext, indexCodebase, initialize, validateCityDocument } from '../src/index.js';
import { MACHINE_CITY_PATH, PROGRAM_CITY_PATH } from '../src/index/code-index.js';
import { stableJson, stableJsonParts } from '../src/index/utils.js';
import { testProject, writeSubsystemMap } from './helpers.js';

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

function findFunction(machine, language, name, container = null) {
  return machine.functions.find((entry) => (
    entry.language === language && entry.name === name && (container === null || entry.container === container)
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

  assert.equal(findFunction(first.machine, 'javascript', 'listItems').visibility, 'public');
  assert.equal(findFunction(first.machine, 'javascript', 'normalizeItem').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'javascript', 'nested').kind, 'function');
  assert.equal(findFunction(first.machine, 'javascript', 'nested').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'javascript', 'publicMethod').visibility, 'public');
  assert.equal(findFunction(first.machine, 'javascript', 'methodHelper').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'javascript', 'localCallback').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'javascript', 'open', 'TypedCatalog').visibility, 'public');
  assert.equal(findFunction(first.machine, 'javascript', 'close', 'TypedCatalog').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'javascript', 'guard', 'TypedCatalog').visibility, 'internal');
  assert.equal(first.machine.symbols.find(symbol => symbol.name === 'localState').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'javascript', 'listed').visibility, 'public');
  assert.equal(findFunction(first.machine, 'javascript', 'created').visibility, 'public');
  assert.equal(findFunction(first.machine, 'python', 'list_items').visibility, 'public');
  assert.equal(findFunction(first.machine, 'python', 'list_items').kind, 'function');
  assert.equal(findFunction(first.machine, 'python', 'list_items').container, null);
  assert.equal(findFunction(first.machine, 'python', '_normalize').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'python', 'method', 'Catalog').kind, 'method');
  assert.equal(findFunction(first.machine, 'python', '_load').visibility, 'public');
  assert.equal(findFunction(first.machine, 'python', '_more').visibility, 'public');
  assert.equal(findFunction(first.machine, 'python', 'hidden_public_name').visibility, 'internal');
  assert.equal(first.machine.symbols.find(symbol => symbol.name === 'READY').visibility, 'public');
  assert.equal(first.machine.symbols.find(symbol => symbol.name === 'Visible').visibility, 'public');
  assert.equal(findFunction(first.machine, 'java', 'listItems').visibility, 'public');
  assert.equal(findFunction(first.machine, 'java', 'normalize').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'java', 'packageOnly').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'csharp', 'ListItems').visibility, 'public');
  assert.equal(findFunction(first.machine, 'csharp', 'Normalize').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'csharp', 'AssemblyOnly').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'cpp', 'list_items').visibility, 'public');
  assert.equal(findFunction(first.machine, 'cpp', 'list_items').static, false);
  assert.equal(findFunction(first.machine, 'cpp', 'normalize').static, true);
  assert.equal(findFunction(first.machine, 'cpp', 'normalize', 'Catalog').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'php', 'list_items').visibility, 'public');
  assert.equal(findFunction(first.machine, 'php', 'normalize', 'Catalog').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'go', 'ListItems').visibility, 'public');
  assert.equal(findFunction(first.machine, 'go', 'normalize').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'rust', 'list_items').visibility, 'public');
  assert.equal(findFunction(first.machine, 'rust', 'normalize').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'ruby', 'normalize', 'Catalog').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'kotlin', 'listItems').visibility, 'public');
  assert.equal(findFunction(first.machine, 'kotlin', 'normalize').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'shell', 'list_items').visibility, 'public');
  assert.equal(findFunction(first.machine, 'shell', '_normalize').visibility, 'internal');
  assert.equal(findFunction(first.machine, 'shell', 'release_project').path, 'bin/release');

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
  assert.equal(saved.schemaVersion, 2);
  assert.deepEqual([...result.functions, ...result.symbols].map(({ id }) => id).sort(), [...records.keys()].sort());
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
  assert.equal(findFunction(result.machine, 'python', 'ordinary_name').visibility, 'public');
  assert.equal(findFunction(result.machine, 'python', '_conditional').visibility, 'internal');
  assert.equal(findFunction(result.machine, 'python', 'not_exported').visibility, 'internal');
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

test('an empty Stack still produces a useful Program City without claiming code coverage', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: { 'src/catalog.js': 'export function listItems() {}\n' },
  });
  await writeProgramModule(root);

  const result = await indexCodebase({ projectRoot: root });

  assert.equal(result.machine.status, 'unconfigured');
  assert.deepEqual(result.machine.indexers, []);
  assert.deepEqual(result.machine.functions, []);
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
  assert.equal(machine.buildings.some(({ path: filePath }) => filePath.startsWith('examples/')), false);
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

  const { machine } = await indexCodebase({ projectRoot: root });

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
  const byPath = new Map(machine.buildings.map((building) => [building.path, building]));
  assert.equal(machine.buildings.some(({ path: filePath }) => (
    filePath.includes('.test.') || filePath.includes('.spec.') || filePath.startsWith('tests/')
  )), false);
  assert.equal(machine.functions.some(({ name }) => name.endsWith('TestOnly')), false);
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
