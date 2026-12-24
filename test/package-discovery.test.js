import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { indexCodebase } from '../src/index.js';
import { validateArchitectureFacts } from '../src/index/architecture.js';
import { parsePackageDiscovery } from '../src/index/stack-package-discovery.js';
import { extractorIdentity } from '../src/index/code-indexers/ast-grep.js';
import { inspectNpmPackages, recheckNpmInputs } from '../src/index/code-indexers/npm-packages.js';
import { EXTRACTION_CACHE_RETENTION_MS, extractionCachePath, extractionCacheRoot, extractionPruneMarker } from '../src/index/extraction-cache.js';
import { sha256 } from '../src/index/utils.js';
import { testProject } from './helpers.js';

const discovery = { name: 'Package discovery', lines: ['### Discovery `npm`: Direct dependencies', '- Adapter: `npm`', '- Manifest: `package.json`', '- Package root: `node_modules`'] };

test('owned public barrels resolve named, aliased and wildcard exports to exact declarations without exposing unrelated exports', async t => {
  const root = await testProject(t, { sections: [discovery], files: {
    'package.json': '{"dependencies":{"voice":"file:packages/voice","external":"*"}}',
    'packages/voice/package.json': '{"name":"voice","exports":{"./client":"./index.js"}}',
    'packages/voice/index.js': 'export { useVoice } from "./voice.js"; export { createBinding as bind } from "./binding.js"; export { default as VoiceHost } from "./VoiceHost.vue"; export { default as load } from "./default.js"; export * from "./barrel.js"; export * as internals from "./voice.js"; export * from "./clash-a.js"; export * from "./clash-b.js";',
    // Two files declare `clash`: the name is ambiguous, so neither declaration is the package's `clash`; `onlyA` stays.
    'packages/voice/clash-a.js': 'export function clash() { return "a"; } export function onlyA() {}',
    'packages/voice/clash-b.js': 'export function clash() { return "b"; }',
    'packages/voice/voice.js': 'export const INTERNAL_KEY = "voice"; export function useVoice(runtime) { return runtime; }',
    'packages/voice/binding.js': 'export function createBinding(runtime, view = {}) { return view; } export function helper() {}',
    'packages/voice/VoiceHost.vue': '<template><button>Voice</button></template>',
    'packages/voice/default.js': 'export default function implementation(value) { return value; }',
    'packages/voice/barrel.js': 'export { ready } from "./ready.js"; export * from "./index.js";',
    'packages/voice/ready.js': 'export const ready = true;',
    'node_modules/external/package.json': '{"exports":"./index.js"}',
    'node_modules/external/index.js': 'export { secret } from "./private.js";',
    'node_modules/external/private.js': 'export function secret() {}',
  } });
  const facts = (await indexCodebase({ projectRoot: root })).machine.architecture;
  validateArchitectureFacts(facts);
  const surface = facts.packages.find(entry => entry.name === 'voice').entryPoints[0].symbols;
  assert.deepEqual(surface.map(symbol => symbol.name).sort(), ['VoiceHost', 'bind', 'load', 'onlyA', 'ready', 'useVoice']);
  assert.equal(surface.some(symbol => symbol.name === 'clash'), false, 'a name two files export is left out');
  const bind = surface.find(symbol => symbol.name === 'bind');
  assert.deepEqual(bind.parameters, ['runtime', 'view = {}']);
  assert.equal(bind.sourceFile, 'packages/voice/binding.js');
  assert.equal(bind.sourceName, 'createBinding');
  assert.equal(bind.sourceHash, facts.files.find(file => file.path === bind.sourceFile).hash);
  assert.equal(surface.find(symbol => symbol.name === 'VoiceHost').kind, 'component');
  assert.equal(surface.find(symbol => symbol.name === 'load').sourceName, 'implementation');
  assert.deepEqual(facts.packages.find(entry => entry.name === 'external').entryPoints[0].symbols, []);
  assert.ok(!facts.files.some(file => file.path.includes('node_modules/external')));
});

test('direct npm declarations expose import paths and public entry symbols without indexing internals or transitives', async t => {
  const root = await testProject(t, { sections: [discovery], files: {
    'package.json': JSON.stringify({ dependencies: { boundary: '^1.0', missing: '*' } }),
    'app.js': 'import { open } from "boundary"; import { read } from "boundary/reader"; export function run() { return open(read()); }',
    'node_modules/boundary/package.json': JSON.stringify({ name: 'boundary', version: '1.2.3', exports: { '.': { import: './index.js', require: './index.cjs' }, './reader': './reader.js', './features/*': './features/*.js' }, dependencies: { transitive: '*' } }),
    'node_modules/boundary/index.js': 'import secret from "./private.js"; export function open(value) { return value; } function hidden() {} export const READY = true;',
    'node_modules/boundary/index.cjs': 'module.exports = {}',
    'node_modules/boundary/reader.js': 'export function read() { return 1; }',
    'node_modules/boundary/private.js': 'export function mustNotAppear() {}',
    'node_modules/transitive/package.json': '{"name":"transitive","main":"index.js"}',
    'node_modules/transitive/index.js': 'export function mustNotAppearEither() {}',
  } });
  const facts = (await indexCodebase({ projectRoot: root })).machine.architecture;
  validateArchitectureFacts(facts);
  assert.deepEqual(facts.packages.map(entry => entry.name), ['boundary', 'missing']);
  const dependency = facts.packages[0];
  assert.equal(dependency.version, '1.2.3');
  assert.equal(dependency.opaque, true);
  assert.deepEqual(dependency.entryPoints.map(entry => entry.importPath), ['.', '.', './reader', './features/*']);
  assert.deepEqual(dependency.entryPoints[0].conditions, ['import']);
  assert.ok(dependency.entryPoints[0].symbols.some(symbol => symbol.name === 'open'));
  assert.ok(dependency.entryPoints[0].symbols.some(symbol => symbol.name === 'READY'));
  assert.ok(!JSON.stringify(dependency).includes('mustNotAppear'));
  assert.ok(!facts.files.some(file => file.path.startsWith('node_modules/')));
  assert.deepEqual(facts.subsystems.find(entry => entry.id === dependency.subsystemId).fileIds, []);
  assert.deepEqual(facts.relations.filter(entry => entry.fromFileId === 'file:app.js').map(entry => [entry.targetPackageId, entry.importPath]), [[dependency.id, '.'], [dependency.id, './reader']]);
  assert.ok(facts.diagnostics.some(entry => entry.code === 'NPM_INTERFACE_UNAVAILABLE'));
  const snapshot = facts.snapshotId;
  await writeFile(path.join(root, 'node_modules/boundary/index.js'), 'export function changed() {}');
  assert.notEqual((await indexCodebase({ projectRoot: root })).machine.architecture.snapshotId, snapshot);
});

test('installed package entry files are read from the extraction cache on the next run and kept by its pruning', async t => {
  const entry = 'export function open(value) { return value; }';
  const root = await testProject(t, { sections: [discovery], files: {
    'package.json': JSON.stringify({ dependencies: { boundary: '^1.0' } }),
    'node_modules/boundary/package.json': JSON.stringify({ name: 'boundary', exports: './index.js' }),
    'node_modules/boundary/index.js': entry,
  } });
  const names = async () => (await indexCodebase({ projectRoot: root })).machine.architecture.packages[0].entryPoints[0].symbols.map(symbol => symbol.name);
  assert.deepEqual(await names(), ['open']);

  // The second run takes the stored entry instead of parsing the file again.
  const location = extractionCachePath(await extractionCacheRoot(root, 'extractions'), { version: await extractorIdentity(), language: 'javascript', variant: 'JavaScript', hash: sha256(entry) });
  const stored = JSON.parse(await readFile(location, 'utf8'));
  assert.deepEqual(stored.record.functions.map(symbol => symbol.name), ['open']);
  stored.record.functions[0].name = 'cachedOpen';
  await writeFile(location, JSON.stringify(stored));
  const past = new Date(Date.now() - EXTRACTION_CACHE_RETENTION_MS - 60_000);
  await utimes(location, past, past);
  // The second run is due to prune, as the first was.
  await rm(extractionPruneMarker(await extractionCacheRoot(root, 'extractions')));
  assert.deepEqual(await names(), ['cachedOpen']);
  // The run that used the old entry did not prune it.
  assert.deepEqual(JSON.parse(await readFile(location, 'utf8')), stored);
});

test('project-owned file packages keep inspectable source ownership and exact entry-file dependencies', async t => {
  const root = await testProject(t, { sections: [discovery], files: {
    'package.json': '{"workspaces":["packages/*"],"dependencies":{"local":"file:packages/local","workspace":"0.1.0"}}',
    'app.js': 'import { local } from "local"; export function run() { return local(); }',
    'packages/local/package.json': '{"name":"local","exports":"./index.js"}',
    'packages/local/index.js': 'export function local() { return 1; }',
    'packages/workspace/package.json': '{"name":"workspace","version":"0.1.0","exports":"./index.js"}',
    'packages/workspace/index.js': 'export const ready = true;',
  } });
  const facts = (await indexCodebase({ projectRoot: root })).machine.architecture;
  validateArchitectureFacts(facts);
  const dependency = facts.packages[0];
  assert.equal(dependency.opaque, false);
  assert.equal(dependency.subsystemId, 'directory:packages/local');
  assert.equal(facts.relations.find(entry => entry.fromFileId === 'file:app.js').targetFileId, 'file:packages/local/index.js');
  assert.ok(facts.files.some(entry => entry.path === 'packages/local/index.js'));
  assert.equal(facts.packages[1].opaque, false);
  assert.equal(facts.packages[1].subsystemId, 'directory:packages/workspace');
});

test('owned package entries excluded from the source inventory retain unavailable coverage without invalidating architecture', async t => {
  const root = await testProject(t, { stack: ['nodejs', 'jskit'], sections: [discovery], files: {
    'package.json': '{"workspaces":["packages/*"],"dependencies":{"auth-web":"*","local":"file:packages/local"}}',
    '.gitignore': 'packages/local/generated/\n',
    'packages/auth-web/package.json': '{"name":"auth-web","exports":{".":"./src/index.js","./test/playwright":"./src/test/playwright.js"}}',
    'packages/auth-web/src/index.js': 'export function login() {}',
    'packages/auth-web/src/test/playwright.js': 'export function loginAsExistingUser() {}',
    'packages/local/package.json': '{"name":"local","exports":"./generated/index.js"}',
    'packages/local/generated/index.js': 'export function generated() {}',
  } });
  const result = await indexCodebase({ projectRoot: root });
  const facts = result.machine.architecture;
  validateArchitectureFacts(facts);
  validateArchitectureFacts(JSON.parse(await readFile(path.join(root, '.genesis/machine-city.json'), 'utf8')).architecture);
  const auth = facts.packages.find(entry => entry.name === 'auth-web');
  assert.equal(auth.opaque, false);
  assert.deepEqual(auth.entryPoints[0].symbols.map(symbol => symbol.name), ['login']);
  const excluded = auth.entryPoints.find(entry => entry.importPath === './test/playwright');
  const ignored = facts.packages.find(entry => entry.name === 'local').entryPoints[0];
  for (const entry of [excluded, ignored]) {
    assert.equal(facts.files.some(file => file.path === entry.file), false);
    assert.deepEqual(entry.symbols, []);
    assert.equal(entry.coverage, 'unsupported');
    assert.ok(facts.diagnostics.some(diagnostic => diagnostic.code === 'NPM_INTERFACE_UNAVAILABLE' && diagnostic.path === entry.file));
  }
  assert.equal(facts.packages.find(entry => entry.name === 'local').symbolCoverage, 'unsupported');
  assert.equal(result.status, 'completed-with-warning');
  const invalid = structuredClone(facts);
  invalid.packages.find(entry => entry.name === 'auth-web').entryPoints[0].symbols[0].sourceFile = excluded.file;
  assert.throws(() => validateArchitectureFacts(invalid), /Public declaration source must match current indexed evidence/u);
});

test('workspace consumers share one local owner and one hoisted external boundary', async t => {
  const root = await testProject(t, { sections: [{ ...discovery, lines: [...discovery.lines, '- Manifest: `packages/client/package.json`', '- Manifest: `packages/feature/package.json`'] }], files: {
    'package.json': '{"workspaces":["packages/*"],"dependencies":{"boundary":"^1.0"}}',
    'packages/nameless/package.json': '{}',
    'packages/client/package.json': '{"name":"client","dependencies":{"feature":"0.1.0","boundary":"^1.0"}}',
    'packages/client/index.js': 'import { feature } from "feature"; import { open } from "boundary"; export function run() { return open(feature()); }',
    'packages/feature/package.json': '{"name":"feature","version":"0.1.0","exports":"./index.js","dependencies":{"boundary":"^1.0"}}',
    'packages/feature/index.js': 'import { open } from "boundary"; export function feature() { return open(1); }',
    'node_modules/boundary/package.json': '{"name":"boundary","version":"1.2.3","exports":"./index.js"}',
    'node_modules/boundary/index.js': 'export function open(value) { return value; }',
  } });
  const facts = (await indexCodebase({ projectRoot: root })).machine.architecture;
  validateArchitectureFacts(facts);
  const local = facts.packages.find(entry => entry.name === 'feature');
  const boundary = facts.packages.find(entry => entry.name === 'boundary');
  assert.equal(facts.packages.length, 2);
  assert.equal(local.opaque, false);
  assert.equal(local.subsystemId, 'directory:packages/feature');
  assert.equal(boundary.root, 'node_modules/boundary');
  assert.equal(boundary.declarations.length, 3);
  assert.equal(facts.subsystems.filter(entry => entry.root === boundary.root).length, 1);
  assert.equal(facts.relations.find(entry => entry.fromFileId === 'file:packages/client/index.js' && entry.specifier === 'feature').targetFileId, 'file:packages/feature/index.js');
  assert.equal(facts.relations.filter(entry => entry.targetPackageId === boundary.id).length, 2);
  const invalid = structuredClone(facts);
  invalid.packages.find(entry => entry.id === boundary.id).declarations[1].manifest = 'invented.json';
  assert.throws(() => validateArchitectureFacts(invalid), /project evidence/u);
});

test('workspace object declarations respect glob exclusions and subsequent inclusion', async t => {
  const names = ['kept', 'excluded', 'restored', 'double'];
  const files = {
    'package.json': JSON.stringify({ workspaces: { packages: ['./packages/{kept,excluded,restored}/', '!packages/excluded', '!packages/restored', 'packages/restored', '!!packages/double'] }, dependencies: Object.fromEntries(names.map(name => [name, '0.1.0'])) }),
  };
  for (const name of names) {
    files[`packages/${name}/package.json`] = JSON.stringify({ name, version: '0.1.0', exports: './index.js' });
    files[`packages/${name}/index.js`] = 'export const ready = true;';
  }
  const root = await testProject(t, { sections: [discovery], files });
  const facts = (await indexCodebase({ projectRoot: root })).machine.architecture;
  validateArchitectureFacts(facts);
  assert.deepEqual(facts.packages.map(entry => [entry.name, entry.opaque, entry.root]), [
    ['kept', false, 'packages/kept'], ['excluded', true, 'node_modules/excluded'],
    ['restored', false, 'packages/restored'], ['double', false, 'packages/double'],
  ]);
  assert.ok(facts.diagnostics.some(entry => entry.code === 'NPM_INTERFACE_UNAVAILABLE' && entry.message.startsWith('excluded:')));
});

test('package inspection refuses linked public files and detects metadata races', async t => {
  const root = await testProject(t, { sections: [discovery], files: {
    'package.json': '{"dependencies":{"linked":"*"}}',
    'node_modules/linked/package.json': '{"exports":"./entry.js"}',
    'private.js': 'export function privateFile() {}',
  } });
  await symlink('../../private.js', path.join(root, 'node_modules/linked/entry.js'));
  const facts = (await indexCodebase({ projectRoot: root })).machine.architecture;
  assert.deepEqual(facts.packages[0].entryPoints[0].symbols, []);
  assert.equal(facts.packages[0].entryPoints[0].coverage, 'unsupported');
  const metadata = 'node_modules/linked/package.json';
  const hash = sha256(await readFile(path.join(root, metadata)));
  await writeFile(path.join(root, metadata), '{}');
  await assert.rejects(recheckNpmInputs(root, [{ path: metadata, hash }]), /changed during architecture analysis/u);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(indexCodebase({ projectRoot: root, signal: controller.signal }), { name: 'AbortError' });
});

test('Stack package discovery is generic, explicit and validates declared paths', async t => {
  assert.equal(parsePackageDiscovery(undefined).status, 'unconfigured');
  assert.deepEqual(parsePackageDiscovery(['- Nothing.']).discoveries, []);
  assert.throws(() => parsePackageDiscovery(discovery.lines.map(line => line.replace('node_modules', '../outside'))), { code: 'PACKAGE_DISCOVERY_INVALID' });
  // Each refusal names the Stack file and the value to fix.
  const refusals = [
    [line => line.replace('`package.json`', '`../package.json`'), '../package.json'],
    [line => line.replace('`npm`', '`NPM`').replace('Discovery `NPM`', 'Discovery `npm`'), 'NPM'],
    [line => line.replace('`node_modules`', '`.`'), 'Package root'],
  ];
  for (const [change, value] of refusals) {
    assert.throws(() => parsePackageDiscovery(discovery.lines.map(change)), error => error.code === 'PACKAGE_DISCOVERY_INVALID'
      && error.message.startsWith('genesis/stack.md: ') && error.message.includes(value), value);
  }
  const root = await testProject(t, { stack: ['python'], sections: [{ ...discovery, lines: discovery.lines.map(line => line.replace('`npm`', '`python-environment`')) }] });
  const facts = (await indexCodebase({ projectRoot: root })).machine.architecture;
  assert.equal(facts.packageDiscovery.discoveries[0].adapter, 'python-environment');
  assert.deepEqual(facts.packages, []);
  assert.ok(facts.diagnostics.some(entry => entry.code === 'PACKAGE_ADAPTER_UNSUPPORTED'));
});

// 24 Dec 2026 (test pass): this test asserted `indexing took < 8000 ms`, a fixed ceiling a loaded machine can cross. The
// resolver walks indexed facts in memory and reads no file, so no file-read count tells a per-file walk from a per-path
// one; how often each barrel's re-export specifier is resolved does: once per barrel that names it, at any depth.
test('re-export surfaces are resolved once per file, however many barrel paths share them', async t => {
  // Two barrels per level, each re-exporting both of the next level: 2^levels paths reach the one declaration.
  const resolutions = async levels => {
    const files = { 'package.json': '{"dependencies":{"deep":"file:packages/deep"}}', 'packages/deep/package.json': '{"name":"deep","exports":"./index.js"}',
      'packages/deep/index.js': 'export * from "./a1.js"; export * from "./b1.js";', 'packages/deep/leaf.js': 'export function leaf() { return 1; }' };
    for (let level = 1; level <= levels; level++) {
      const next = level === levels ? 'export * from "./leaf.js";' : `export * from "./a${level + 1}.js"; export * from "./b${level + 1}.js";`;
      files[`packages/deep/a${level}.js`] = next;
      files[`packages/deep/b${level}.js`] = next;
    }
    const root = await testProject(t, { sections: [discovery], files });
    const counts = new Map();
    const { join } = path.posix;
    path.posix.join = function countedJoin(...parts) {
      if (/^\.\/(?:[ab]\d+|leaf)\.js$/u.test(parts.at(-1))) counts.set(parts.at(-1), (counts.get(parts.at(-1)) || 0) + 1);
      return join.apply(this, parts);
    };
    let facts;
    try { facts = (await indexCodebase({ projectRoot: root })).machine.architecture; } finally { path.posix.join = join; }
    // The leaf sits levels + 2 files deep, within the 32-file bound, and every path names the same declaration.
    assert.deepEqual(facts.packages.find(entry => entry.name === 'deep').entryPoints[0].symbols.map(symbol => [symbol.name, symbol.sourceFile]), [['leaf', 'packages/deep/leaf.js']]);
    assert.equal(counts.size, 2 * levels + 1, 'every re-exported file is resolved');
    return counts;
  };
  const half = await resolutions(11);
  const full = await resolutions(22);
  // Each specifier is resolved as often at 22 levels (4,194,304 paths) as at 11 (2,048): per barrel, never per path.
  for (const [specifier, count] of half) assert.equal(full.get(specifier), count, `${specifier}: ${count} at 11 levels`);
  assert.equal(full.get('./a22.js'), half.get('./a11.js'), './a22.js');
});

test('unreadable, invalid and ambiguous npm declarations and oversized exports are each reported', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-npm-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sources = {
    'package.json': JSON.stringify({ workspaces: ['packages/*'], dependencies: { wide: '1.0.0' } }),
    'packages/one/package.json': '{"name":"twin"}',
    'packages/two/package.json': '{"name":"twin"}',
    'broken/package.json': '{"dependencies":',
    'listed/package.json': '[]',
    'latin/package.json': Buffer.from('{"description":"caf\u00e9"}', 'latin1'),
    // More export targets than one declaration is inspected for.
    'node_modules/wide/package.json': JSON.stringify({ name: 'wide', version: '1.0.0', exports: { '.': Object.fromEntries(Array.from({ length: 600 }, (_, index) => [`condition${index}`, './index.js'])) } }),
  };
  for (const [name, source] of Object.entries(sources)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), source);
  }
  const files = Object.entries(sources).filter(([name]) => !name.startsWith('node_modules/')).map(([name, source]) => ({ path: name, hash: sha256(source), mode: 0o100644 }));
  files.push({ path: 'missing/package.json', hash: sha256('{}'), mode: 0o100644 });
  const discovery = { adapter: 'npm', packageRoot: 'node_modules', manifests: ['package.json', 'broken/package.json', 'listed/package.json', 'latin/package.json', 'missing/package.json'] };
  const { packages, diagnostics } = await inspectNpmPackages({ projectRoot: root, discovery, files });
  assert.deepEqual(diagnostics.map(entry => [entry.code, entry.path]), [
    ['NPM_WORKSPACE_AMBIGUOUS', 'packages/two/package.json'],
    ['NPM_MANIFEST_INVALID', 'broken/package.json'],
    ['NPM_MANIFEST_INVALID', 'listed/package.json'],
    ['NPM_MANIFEST_UNAVAILABLE', 'latin/package.json'],
    ['NPM_MANIFEST_UNAVAILABLE', 'missing/package.json'],
    ['NPM_EXPORTS_PARTIAL', 'node_modules/wide/package.json'],
  ]);
  // The inspected part of the declaration is kept.
  assert.equal(packages.find(entry => entry.name === 'wide').entryPoints.length, 512);
});

test('npm entry points come from main and typings, or array fallbacks, and declarations are read only as indexed', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-npm-entries-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const manifest = JSON.stringify({ dependencies: { plain: '2.0.0', bare: '1.0.0', listed: '1.0.0' } });
  const huge = JSON.stringify({ description: 'x'.repeat(4 * 1024 * 1024) });
  const sources = {
    'package.json': manifest,
    'huge/package.json': huge,
    'node_modules/plain/package.json': JSON.stringify({ name: 'plain', version: '2.0.0', main: 'lib/main.js', typings: 'types/index.d.ts' }),
    'node_modules/bare/package.json': JSON.stringify({ name: 'bare', version: '1.0.0' }),
    'node_modules/listed/package.json': JSON.stringify({ name: 'listed', version: '1.0.0', exports: { '.': [{ import: './a.mjs' }, './b.js'] } }),
  };
  for (const [name, source] of Object.entries(sources)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), source);
  }
  const files = ['package.json', 'huge/package.json'].map(name => ({ path: name, hash: sha256(sources[name]), mode: 0o100644 }));
  const discovery = { adapter: 'npm', packageRoot: 'node_modules', manifests: ['package.json', 'huge/package.json'] };
  const { packages, diagnostics } = await inspectNpmPackages({ projectRoot: root, discovery, files });
  const entries = name => packages.find(entry => entry.name === name).entryPoints.map(({ importPath, target, conditions }) => [importPath, target, conditions]);
  assert.deepEqual(entries('plain'), [['.', 'lib/main.js', ['default']], ['.', 'types/index.d.ts', ['types']]]);
  assert.deepEqual(entries('bare'), [['.', './index.js', ['default']]]);
  assert.deepEqual(entries('listed'), [['.', './a.mjs', ['fallback:0', 'import']], ['.', './b.js', ['fallback:1']]]);
  assert.equal(packages.find(entry => entry.name === 'plain').version, '2.0.0');
  // A manifest over 4 MiB is not read.
  assert.deepEqual(diagnostics.map(entry => [entry.code, entry.path]), [['NPM_MANIFEST_UNAVAILABLE', 'huge/package.json']]);

  // A declaration that no longer matches the indexed inventory stops the inspection instead of describing other text.
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ dependencies: { plain: '3.0.0' } }));
  await assert.rejects(inspectNpmPackages({ projectRoot: root, discovery, files }), /^Error: Package declaration changed: package\.json$/u);

  // An input now reached through a link is a change too, though its text is the same.
  await rm(path.join(root, 'node_modules/bare'), { recursive: true });
  await mkdir(path.join(root, 'elsewhere'));
  await writeFile(path.join(root, 'elsewhere/package.json'), sources['node_modules/bare/package.json']);
  await symlink('../elsewhere', path.join(root, 'node_modules/bare'));
  const input = { path: 'node_modules/bare/package.json', hash: sha256(sources['node_modules/bare/package.json']) };
  await assert.rejects(recheckNpmInputs(root, [input]), error => /changed during architecture analysis: node_modules\/bare\/package\.json$/u.test(error.message)
    && error.cause.message === 'Symbolic link');
});
