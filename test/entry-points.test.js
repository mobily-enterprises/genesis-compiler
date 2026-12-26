import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { ARCHITECTURE_OBSERVATIONS_SCHEMA, indexCodebase } from '../src/index.js';
import { validateArchitectureFacts } from '../src/index/architecture.js';
import { attachEntryFunctions, capEntryPoints, discoverEntryPoints } from '../src/index/entry-points.js';
import { sha256 } from '../src/index/utils.js';
import { usageWebProject, writeSubsystemMap } from './helpers.js';

// Tests that hand discoverEntryPoints its facts read no file: no folder is there, whatever the working directory holds.
const NO_PROJECT = path.join(os.tmpdir(), `genesis-entry-points-no-project-${process.pid}`, 'missing');

const view = entries => entries.map(entry => `${entry.id} ${entry.file} [${entry.functionIds.join(', ')}]`);

// Manifests, language entry functions, package APIs and test conventions.
const EXPECTED = {
  javascript: ['entry:library-export:lib.js#format lib.js [fn:lib.js#5:8]', 'entry:library-export:lib.js#helper lib.js [fn:lib.js#1:8]',
    'entry:library-export:lib.js#main lib.js [fn:lib.js#6:16]', 'entry:library-export:lib.js#twice lib.js [fn:lib.js#4:22]',
    'entry:library-export:other.js#format other.js [fn:other.js#1:8]', 'entry:cli-command:package.json#bin/demo app.js [fn:app.js#module]',
    'entry:test:app.test.js app.test.js [fn:app.test.js#module]'],
  python: ['entry:library-export:pkg/__init__.py#greet pkg/__init__.py [fn:pkg/__init__.py#4:1]', 'entry:cli-command:pyproject.toml#scripts/serve pkg/app.py [fn:pkg/app.py#23:1]',
    'entry:test:test_app.py test_app.py [fn:test_app.py#module, fn:test_app.py#1:1]'],
  go: ['entry:library-export:store/store.go#Save store/store.go [fn:store/store.go#3:1]', 'entry:cli-command:main.go#main main.go [fn:main.go#24:1]',
    'entry:test:store/store_test.go store/store_test.go [fn:store/store_test.go#module, fn:store/store_test.go#3:1]'],
  rust: ['entry:library-export:src/lib.rs#helper src/lib.rs [fn:src/lib.rs#19:1]', 'entry:cli-command:Cargo.toml#bin/tool src/bin/tool.rs [fn:src/bin/tool.rs#1:1]',
    'entry:cli-command:Cargo.toml#main src/main.rs [fn:src/main.rs#1:1]', 'entry:test:tests/store.rs tests/store.rs [fn:tests/store.rs#module, fn:tests/store.rs#2:1]'],
  java: ['entry:cli-command:src/main/java/demo/App.java#main src/main/java/demo/App.java [fn:src/main/java/demo/App.java#19:5]',
    'entry:test:src/test/java/demo/AppTest.java src/test/java/demo/AppTest.java [fn:src/test/java/demo/AppTest.java#module, fn:src/test/java/demo/AppTest.java#4:5]'],
  kotlin: ['entry:cli-command:src/Main.kt#main src/Main.kt [fn:src/Main.kt#16:1]'],
  csharp: ['entry:cli-command:Program.cs#Main Program.cs [fn:Program.cs#19:5]', 'entry:test:ProgramTests.cs ProgramTests.cs [fn:ProgramTests.cs#module, fn:ProgramTests.cs#3:5]'],
  // Extensionless PHP and Ruby executables are listed but not parsed, so they name no function.
  php: ['entry:library-export:src/helpers.php#format src/helpers.php [fn:src/helpers.php#3:1]', 'entry:library-export:src/helpers.php#helper src/helpers.php [fn:src/helpers.php#2:1]',
    'entry:library-export:src/other.php#format src/other.php [fn:src/other.php#2:1]', 'entry:cli-command:composer.json#bin/bin/console bin/console []'],
  ruby: ['entry:library-export:lib/helpers.rb#helper lib/helpers.rb [fn:lib/helpers.rb#1:1]', 'entry:cli-command:demo.gemspec#executables/demo exe/demo []',
    'entry:test:spec/app_spec.rb spec/app_spec.rb [fn:spec/app_spec.rb#module, fn:spec/app_spec.rb#1:16]'],
  cpp: ['entry:library-export:src/util.cpp#helper src/util.cpp [fn:src/util.cpp#2:1]', 'entry:cli-command:src/main.cpp#main src/main.cpp [fn:src/main.cpp#16:1]'],
  shell: ['entry:library-export:lib.sh#greet lib.sh [fn:lib.sh#1:1]', 'entry:cli-command:run.sh run.sh [fn:run.sh#module]'],
};

test('each language fixture lists its commands, library exports and tests', async t => {
  for (const [language, expected] of Object.entries(EXPECTED)) {
    const root = await usageWebProject(t, language);
    const architecture = (await indexCodebase({ projectRoot: root, callWeb: true })).machine.architecture;
    assert.deepEqual(view(architecture.entryPoints), expected, language);
    // Heuristic discovery alone never claims every entry point: no inspector declared complete coverage.
    assert.equal(architecture.capabilities.entryPoints, 'partial');
    validateArchitectureFacts(architecture);
  }
});

test('Program operations start at their cited functions, else at the cited file', async t => {
  const root = await usageWebProject(t, 'javascript');
  await writeSubsystemMap(root, [['demo', ['genesis/program/demo/help.md', 'genesis/program/demo/describe.md'], '.']]);
  await mkdir(path.join(root, 'genesis/program/demo'), { recursive: true });
  const module = (title, source, contract) => `# ${title}\n\nExplains ${title}.\n\n## Sources\n\n- Main: \`${source}\`\n\n## Public contract\n\n${contract}\n\n## Implementation map\n\n- Nothing.\n`;
  await writeFile(path.join(root, 'genesis/program/demo/help.md'), module('Help', 'lib.js', '`helper(value)` adds one.'));
  await writeFile(path.join(root, 'genesis/program/demo/describe.md'), module('Describe', 'other.js', 'Formats values.'));
  const architecture = (await indexCodebase({ projectRoot: root, callWeb: true })).machine.architecture;
  assert.deepEqual(view(architecture.entryPoints.filter(entry => entry.kind === 'program-operation')), [
    'entry:program-operation:genesis/program/demo/help.md lib.js [fn:lib.js#1:8]',
    'entry:program-operation:genesis/program/demo/describe.md other.js [fn:other.js#module]',
  ]);
});

test('pages, components, routes, actions and jobs come from adapter observations', async t => {
  const root = await usageWebProject(t, 'javascript');
  const files = (await indexCodebase({ projectRoot: root })).machine.architecture.files;
  const hash = filePath => files.find(file => file.path === filePath).hash;
  const at = (filePath, line, start, end) => [{ path: filePath, hash: hash(filePath), start: { line, column: start }, end: { line, column: end } }];
  const twice = 'fn:lib.js#4:22';
  const key = { protocol: 'http', scope: 'demo', operation: 'twice', method: 'POST' };
  const fn = { id: twice, resolution: 'resolved', file: 'lib.js', name: 'twice', kind: 'arrow', start: { line: 4, column: 22 }, end: { line: 4, column: 55 }, evidence: at('lib.js', 4, 22, 55) };
  const entry = (id, kind, title) => ({ id, resolution: 'resolved', kind, title, file: 'lib.js', functionIds: [twice], pageId: null, componentId: null, operationKey: null, actionId: kind === 'action' ? 'demo.twice' : null, evidence: at('lib.js', 4, 1, 7) });
  const observations = {
    schema: ARCHITECTURE_OBSERVATIONS_SCHEMA, adapter: 'fixture', inputs: ['lib.js', 'Widget.vue'].map(filePath => ({ path: filePath, hash: hash(filePath) })),
    capabilities: { pages: 'complete', components: 'complete', entryOperations: 'complete', operationUses: 'complete', functions: 'partial', calls: 'partial', entryPoints: 'partial' },
    diagnostics: [], registrations: [], componentUses: [], operationUses: [], calls: [], functions: [fn],
    pages: [{ id: 'page:/widget', title: 'Widget', kind: 'screen', surface: 'desktop', file: 'Widget.vue', parentId: null, resolution: 'resolved', evidence: at('Widget.vue', 1, 1, 11) }],
    components: [{ id: 'component:Widget', title: 'Widget', file: 'Widget.vue', resolution: 'resolved', evidence: at('Widget.vue', 1, 1, 11) }],
    entryOperations: [{ id: 'route:twice', key, controllerFile: 'lib.js', controllerSymbol: 'twice', controllerFunctionId: twice, actionId: 'demo.twice', resolution: 'resolved', evidence: at('lib.js', 4, 1, 7) }],
    entryPoints: [entry('entry:action:demo.twice', 'action', 'demo.twice'), entry('nightly', 'job', 'Nightly twice')],
  };
  const architecture = (await indexCodebase({ projectRoot: root, callWeb: true, observations })).machine.architecture;
  const derived = architecture.entryPoints.filter(record => ['page', 'component', 'route', 'action', 'job'].includes(record.kind));
  assert.deepEqual(derived.map(record => [record.id, record.kind, record.file, record.functionIds, record.pageId, record.componentId, record.operationKey, record.actionId]), [
    ['entry:page:page:/widget', 'page', 'Widget.vue', [], 'page:/widget', null, null, null],
    ['entry:component:component:Widget', 'component', 'Widget.vue', [], null, 'component:Widget', null, null],
    ['entry:route:route:twice', 'route', 'lib.js', [twice], null, null, key, 'demo.twice'],
    ['entry:action:demo.twice', 'action', 'lib.js', [twice], null, null, null, 'demo.twice'],
    ['entry:job:nightly', 'job', 'lib.js', [twice], null, null, null, null],
  ]);
  validateArchitectureFacts(architecture);
});

test('page entries are titled by their first registration, else by the page title', async () => {
  const file = filePath => ({ path: filePath, hash: `sha256:${filePath}`, language: 'vue', mode: 0o100644 });
  const page = (id, title, filePath) => ({ id, title, kind: 'page', surface: 'app', file: filePath, parentId: null, resolution: 'resolved', evidence: [] });
  const registration = (pageId, identity) => ({ id: `registration:${identity}`, pageId, surface: 'app', identity, resolution: 'resolved', evidence: [] });
  const architecture = {
    files: ['src/pages/app/project/[slug].vue', 'src/pages/app/project/[slug]/env.vue', 'src/pages/Orphan.vue'].map(file),
    packages: [],
    ui: {
      pages: [page('page:app:slug', '[slug]', 'src/pages/app/project/[slug].vue'), page('page:app:env', 'env', 'src/pages/app/project/[slug]/env.vue'),
        page('page:app:orphan', 'Orphan', 'src/pages/Orphan.vue')],
      registrations: [registration('page:app:slug', '/app/project/:slug'), registration('page:app:env', '/app/project/:slug/env'),
        registration('page:app:env', '/app/project/:slug/environment')],
      components: [], entryOperations: [], entryPoints: [],
    },
  };
  const discovered = await discoverEntryPoints({ projectRoot: NO_PROJECT, architecture });
  assert.deepEqual(discovered.entries.map(entry => [entry.id, entry.title]), [
    ['entry:page:page:app:orphan', 'Orphan'],
    ['entry:page:page:app:slug', '/app/project/:slug'],
    ['entry:page:page:app:env', '/app/project/:slug/env'],
  ]);
});

test('declared package APIs, C# top-level programs and module targets', async () => {
  const file = (filePath, language) => ({ path: filePath, hash: `sha256:${filePath}`, language, mode: 0o100644 });
  const range = { start: { line: 1, column: 8 }, end: { line: 1, column: 30 } };
  const architecture = {
    files: [file('src/index.js', 'javascript'), file('src/private.js', 'javascript'), file('app/Program.cs', 'csharp')],
    packages: [{ id: 'package:demo', name: 'demo', opaque: false, entryPoints: [{ importPath: '.', symbols: [{ kind: 'function', name: 'run', sourceName: 'run', sourceFile: 'src/index.js', ...range }] }] }],
    ui: null,
  };
  // A declared package API replaces the public-symbol fallback.
  const functions = [{ path: 'src/private.js', name: 'helper', language: 'javascript', visibility: 'public', container: null, role: 'source', ...range }];
  const discovered = await discoverEntryPoints({ projectRoot: NO_PROJECT, architecture, functions });
  assert.deepEqual(discovered.entries.map(entry => [entry.id, entry.kind, entry.title, entry.file]), [
    ['entry:library-export:src/index.js#run', 'library-export', 'run (demo)', 'src/index.js'],
    ['entry:cli-command:app/Program.cs#top-level', 'cli-command', 'app', 'app/Program.cs'],
  ]);
  const callWeb = {
    files: [{ path: 'src/index.js' }, { path: 'app/Program.cs' }],
    functions: [{ id: 'fn:src/index.js#module', file: 0, name: '', kind: 'module', ...range }, { id: 'fn:src/index.js#1:8', file: 0, name: 'run', kind: 'function', ...range },
      { id: 'fn:app/Program.cs#module', file: 1, name: '', kind: 'module', ...range }],
  };
  assert.deepEqual(attachEntryFunctions(discovered.entries, callWeb).map(entry => entry.functionIds), [['fn:src/index.js#1:8'], ['fn:app/Program.cs#module']]);
  assert.deepEqual(attachEntryFunctions(discovered.entries, null).map(entry => entry.functionIds), [[], []]);
  assert.equal(Object.hasOwn(attachEntryFunctions(discovered.entries, null)[0], 'target'), false);
});

test('Rust functions public only within the crate or a parent module are no library exports', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-entry-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const manifest = '[package]\nname = "demo"\n';
  await writeFile(path.join(root, 'Cargo.toml'), manifest);
  const file = (filePath, hash = `sha256:${filePath}`) => ({ path: filePath, hash, language: filePath.endsWith('.rs') ? 'rust' : 'unknown', mode: 0o100644 });
  const range = { start: { line: 1, column: 1 }, end: { line: 1, column: 20 } };
  const fn = (filePath, name, visibilityScope) => ({ path: filePath, name, language: 'rust', visibility: 'public', visibilityScope, container: null, role: 'source', ...range });
  const ids = discovered => discovered.entries.filter(entry => entry.kind === 'library-export').map(entry => entry.id);
  const crate = await discoverEntryPoints({ projectRoot: root, architecture: { files: [file('Cargo.toml', sha256(manifest)), file('src/lib.rs')], packages: [], ui: null },
    functions: [fn('src/lib.rs', 'open', 'public'), fn('src/lib.rs', 'internal', 'crate'), fn('src/lib.rs', 'shared', 'super')] });
  assert.deepEqual(ids(crate), ['entry:library-export:src/lib.rs#open']);
  // Without a declared API, the public functions that stand in for it are public outside the crate too.
  const fallback = await discoverEntryPoints({ projectRoot: root, architecture: { files: [file('src/util.rs')], packages: [], ui: null },
    functions: [fn('src/util.rs', 'open', 'public'), fn('src/util.rs', 'internal', 'crate'), fn('src/util.rs', 'scoped', 'in crate::util')] });
  assert.deepEqual(ids(fallback), ['entry:library-export:src/util.rs#open']);
});

test('manifest shorthand forms, default paths and executable scripts name their commands', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-entry-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sources = {
    // A string `bin` is named by the package's own name, else by its file.
    'named/package.json': '{ "name": "@scope/tool", "bin": "./run.js" }\n',
    'named/run.js': 'export {};\n',
    'unnamed/package.json': '{ "bin": "bin/start.js" }\n',
    'unnamed/bin/start.js': 'export {};\n',
    // `%w[...]` executables in the default `bin` folder.
    'gem/demo.gemspec': "Gem::Specification.new do |spec|\n  spec.executables = %w[one two]\nend\n",
    'gem/bin/one': 'puts 1\n', 'gem/bin/two': 'puts 2\n',
    // A `[[bin]]` without a path, and a crate named by its folder.
    'crate/Cargo.toml': '[[bin]]\nname = "extra"\n',
    'crate/src/bin/extra.rs': 'fn main() {}\n', 'crate/src/main.rs': 'fn main() {}\n',
    // A script's module in the `src/` layout.
    'py/pyproject.toml': '[project.scripts]\nrun = "app.cli:main"\n',
    'py/src/app/cli.py': 'def main(): pass\n',
    // A manifest that changed since it was indexed is not read.
    'stale/package.json': '{ "bin": { "stale": "./x.js" } }\n',
    'stale/x.js': 'export {};\n',
    // An executable is a command only with a shebang.
    'tools/run': '#!/bin/sh\necho run\n', 'tools/data': 'echo data\n',
    // `main` is an entry only as a Go `package main` function and a static Java method.
    'lib/lib.go': 'package lib\n\nfunc main() {}\n',
    'java/App.java': 'class App { void main() {} }\n',
  };
  for (const [filePath, source] of Object.entries(sources)) {
    await mkdir(path.dirname(path.join(root, filePath)), { recursive: true });
    await writeFile(path.join(root, filePath), source);
  }
  const language = filePath => ({ '.go': 'go', '.java': 'java', '.js': 'javascript', '.py': 'python', '.rs': 'rust' })[path.extname(filePath)] || 'unknown';
  const files = Object.entries(sources).map(([filePath, source]) => ({
    path: filePath, hash: filePath === 'stale/package.json' ? sha256('{}\n') : sha256(source), language: language(filePath),
    mode: filePath.startsWith('tools/') ? 0o100755 : 0o100644,
  }));
  const range = { start: { line: 1, column: 1 }, end: { line: 1, column: 20 } };
  const functions = [
    { path: 'lib/lib.go', name: 'main', language: 'go', visibility: 'internal', container: null, role: 'source', ...range },
    { path: 'java/App.java', name: 'main', language: 'java', visibility: 'internal', container: 'App', static: false, role: 'source', ...range },
  ];
  const discovered = await discoverEntryPoints({ projectRoot: root, architecture: { files, packages: [], ui: null }, functions });
  assert.deepEqual(discovered.entries.map(entry => [entry.id, entry.title, entry.file]), [
    ['entry:cli-command:crate/Cargo.toml#bin/extra', 'extra', 'crate/src/bin/extra.rs'],
    ['entry:cli-command:crate/Cargo.toml#main', 'crate', 'crate/src/main.rs'],
    ['entry:cli-command:gem/demo.gemspec#executables/one', 'one', 'gem/bin/one'],
    ['entry:cli-command:gem/demo.gemspec#executables/two', 'two', 'gem/bin/two'],
    ['entry:cli-command:named/package.json#bin/tool', 'tool', 'named/run.js'],
    ['entry:cli-command:py/pyproject.toml#scripts/run', 'run', 'py/src/app/cli.py'],
    ['entry:cli-command:tools/run', 'run', 'tools/run'],
    ['entry:cli-command:unnamed/package.json#bin/start.js', 'start.js', 'unnamed/bin/start.js'],
  ]);
});

test('a Go main package is read from its package clause whatever the file size', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-entry-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  // Past the 1 MiB manifest cap: the package clause is still at its head.
  const source = `// Generated.\npackage main\n\nfunc main() {}\n${'var _ = 0\n'.repeat(120_000)}`;
  await writeFile(path.join(root, 'main.go'), source);
  const range = { start: { line: 4, column: 1 }, end: { line: 4, column: 15 } };
  const discovered = await discoverEntryPoints({ projectRoot: root, architecture: { files: [{ path: 'main.go', hash: sha256(source), language: 'go', mode: 0o100644 }], packages: [], ui: null },
    functions: [{ path: 'main.go', name: 'main', language: 'go', visibility: 'internal', container: null, role: 'source', ...range }] });
  assert.deepEqual(discovered.entries.map(entry => entry.id), ['entry:cli-command:main.go#main']);
});

// A manifest is project text read whole up to 1 MiB, and a Go file's 64 KiB head, so each is read in time that grows
// with its size: a TOML line `[` with 3 500 spaces and no `]` took over 10 s, so did 350 KB of unclosed
// `executables=%w(` in a gemspec, and about 5 s each Go head of blank lines, as regular expressions that backtracked or
// rescanned the rest of the text. A later section, list or indented clause is still read.
async function crafted(t, manifest, source, extra) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-entry-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sources = { [manifest]: source, ...extra };
  for (const [filePath, text] of Object.entries(sources)) {
    await mkdir(path.dirname(path.join(root, filePath)), { recursive: true });
    await writeFile(path.join(root, filePath), text);
  }
  const files = Object.entries(sources).map(([filePath, text]) => ({ path: filePath, hash: sha256(text), language: filePath.endsWith('.go') ? 'go' : 'unknown', mode: 0o100644 }));
  const started = Date.now();
  const discovered = await discoverEntryPoints({ projectRoot: root, architecture: { files, packages: [], ui: null } });
  assert.ok(Date.now() - started < 2000, `read in ${Date.now() - started} ms`);
  return discovered.entries.map(entry => [entry.id, entry.file]);
}

test('a TOML header line that never closes is read in linear time', async t => {
  assert.deepEqual(await crafted(t, 'pyproject.toml', `[${' '.repeat(3500)}b\n[ project.scripts ]\nrun = "app:main"\n`, { 'app.py': 'def main(): pass\n' }),
    [['entry:cli-command:pyproject.toml#scripts/run', 'app.py']]);
});

test('gemspec executables lists that never close are read in linear time', async t => {
  assert.deepEqual(await crafted(t, 'demo.gemspec', 'executables=%w('.repeat(25_000), {}), []);
  assert.deepEqual(await crafted(t, 'demo.gemspec', 'executables=['.repeat(25_000), {}), []);
  assert.deepEqual(await crafted(t, 'demo.gemspec', `spec.executables = [\n  'one', "two"\n]\n${'executables=['.repeat(25_000)}`,
    { 'bin/one': 'puts 1\n', 'bin/two': 'puts 2\n' }),
  [['entry:cli-command:demo.gemspec#executables/one', 'bin/one'], ['entry:cli-command:demo.gemspec#executables/two', 'bin/two']]);
});

test('Go package clauses after a head of blank lines are read in linear time', async t => {
  const blank = '\n'.repeat(64 * 1024);
  const range = { start: { line: 2, column: 1 }, end: { line: 2, column: 15 } };
  const sources = { 'a.go': blank, 'b.go': blank, 'c.go': blank, 'cmd/main.go': '\n\n  package main\nfunc main() {}\n' };
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-entry-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [filePath, text] of Object.entries(sources)) {
    await mkdir(path.dirname(path.join(root, filePath)), { recursive: true });
    await writeFile(path.join(root, filePath), text);
  }
  const files = Object.entries(sources).map(([filePath, text]) => ({ path: filePath, hash: sha256(text), language: 'go', mode: 0o100644 }));
  const started = Date.now();
  const discovered = await discoverEntryPoints({ projectRoot: root, architecture: { files, packages: [], ui: null },
    functions: [{ path: 'cmd/main.go', name: 'main', language: 'go', visibility: 'internal', container: null, role: 'source', ...range }] });
  assert.ok(Date.now() - started < 2000, `read in ${Date.now() - started} ms`);
  assert.deepEqual(discovered.entries.map(entry => entry.id), ['entry:cli-command:cmd/main.go#main']);
});

test('entry points beyond the caps are truncated and reported as partial', async () => {
  const files = Array.from({ length: 5001 }, (_, index) => ({ path: `test/case-${String(index).padStart(4, '0')}.test.js`, hash: `sha256:${index}`, language: 'javascript', mode: 0o100644 }));
  const discovered = await discoverEntryPoints({ projectRoot: NO_PROJECT, architecture: { files, packages: [], ui: null } });
  assert.equal(discovered.entries.length, 5000);
  assert.equal(discovered.capability, 'partial');
  assert.deepEqual(discovered.diagnostics.map(entry => entry.code), ['ENTRY_POINTS_TRUNCATED']);

  const entries = ['test', 'test', 'cli-command', 'library-export', 'page'].map((kind, index) => ({ id: `entry:${kind}:${index}`, kind, file: `f${index}` }));
  const capped = capEntryPoints(entries, { total: 3, tests: 1 });
  assert.deepEqual(capped.entries.map(entry => entry.id), ['entry:page:4', 'entry:library-export:3', 'entry:cli-command:2']);
  assert.equal(capped.capability, 'partial');
  assert.deepEqual(capEntryPoints(entries, { declaredComplete: true }).capability, 'complete');
  assert.equal(capEntryPoints(entries, { total: 3, tests: 1, declaredComplete: true }).capability, 'partial');
});

// 24 Dec 2026: entry points reported `complete` whenever the cap was not reached, though discovery is heuristic (minimal
// TOML, literal gemspec lists, name-based tests, pages and routes only with an inspector).
test('entry points are partial unless an inspector declared complete entry-point coverage', async () => {
  const files = [{ path: 'test/a.test.js', hash: 'sha256:a', language: 'javascript', mode: 0o100644 }];
  const ui = entryPoints => ({ pages: [], registrations: [], components: [], entryOperations: [], entryPoints: [], capabilities: { pages: 'complete', components: 'complete', entryOperations: 'complete', operationUses: 'complete', ...(entryPoints ? { entryPoints } : {}) } });
  const capability = async value => (await discoverEntryPoints({ projectRoot: NO_PROJECT, architecture: { files, packages: [], ui: value } })).capability;
  assert.equal(await capability(null), 'partial');
  assert.equal(await capability(ui(undefined)), 'partial');
  assert.equal(await capability(ui('partial')), 'partial');
  assert.equal(await capability(ui('complete')), 'complete');
  assert.equal(capEntryPoints([]).capability, 'partial');
});

test('Machine City keeps entry points without a call web', async t => {
  const root = await usageWebProject(t, 'python');
  const result = await indexCodebase({ projectRoot: root });
  const saved = JSON.parse(await readFile(path.join(root, '.genesis/machine-city.json'), 'utf8')).architecture;
  assert.deepEqual(saved.entryPoints, result.machine.architecture.entryPoints);
  assert.deepEqual(view(saved.entryPoints), EXPECTED.python.map(entry => entry.replace(/\[.*\]$/u, '[]')));
});
