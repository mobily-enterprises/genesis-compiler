import assert from 'node:assert/strict';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { indexCodebase, inspectSubsystems } from '../src/index.js';
import { parseUiDiscovery } from '../src/index/stack-ui-discovery.js';
import { buildArchitectureFacts, validateArchitectureFacts } from '../src/index/architecture.js';
import { symbolStart, testProject } from './helpers.js';

const map = root => `# Subsystems\n\n## \`importer\` Importer\n\nImports customer data.\n\n### Source\n- Directory \`${root}\`\n\n### Program\n- Nothing.\n\n### Data owned\n- Nothing.\n\n### Data used\n- Nothing.\n`;

test('Stack roots and an authored root elsewhere share ownership and source dependencies', async t => {
  const root = await testProject(t, { stack: ['jskit'], files: {
    'packages/payments/index.js': 'import { parse } from "../../tools/importer/parse.js";\nexport function pay() { return parse(); }\n',
    'tools/importer/parse.js': 'export function parse() { return 1; }\n',
    'genesis/subsystems.md': map('tools/importer') + map('packages/payments').replace('# Subsystems\n\n', '').replace('`importer` Importer', '`payments` Payments') + map('.').replace('# Subsystems\n\n', '').replace('`importer` Importer', '`project` Project'),
  } });
  const indexed = await indexCodebase({ projectRoot: root });
  const graph = indexed.machine.architecture;
  const importer = graph.subsystems.find(entry => entry.root === 'tools/importer');
  assert.equal(importer.title, 'Importer');
  assert.equal(importer.provenance, 'authored');
  assert.deepEqual(importer.fileIds, ['file:tools/importer/parse.js']);
  assert.equal(graph.subsystems.find(entry => entry.root === 'tools')?.fileIds.includes('file:tools/importer/parse.js') || false, false);
  assert.equal(graph.files.find(entry => entry.path === 'packages/payments/index.js').subsystemId, 'directory:packages/payments');
  const edge = graph.relations.find(entry => entry.fromFileId === 'file:packages/payments/index.js');
  assert.equal(edge.targetFileId, 'file:tools/importer/parse.js');
  assert.equal(edge.resolution, 'resolved');
  assert.deepEqual((await indexCodebase({ projectRoot: root })).machine.architecture, graph);
});

test('callable ranges include the full declaration and are editor columns with Unicode', async t => {
  const source = '// 😀\r\nexport const café = (x) => x + 1;\r\nexport class Receipt {}\r\n';
  const root = await testProject(t, { files: { 'index.js': source } });
  const graph = (await indexCodebase({ projectRoot: root })).machine.architecture;
  const symbol = graph.symbols.find(entry => entry.name === 'café');
  assert.equal(symbol.visibility, 'public');
  assert.deepEqual(symbolStart(symbol), { line: 2, column: 8 });
  assert.deepEqual(symbol.end, { line: 2, column: 34 });
  assert.equal(source.split('\n')[1].slice(symbolStart(symbol).column - 1, symbol.end.column - 1), 'const café = (x) => x + 1;');
  assert.ok(graph.symbols.some(entry => entry.name === 'Receipt' && entry.kind === 'class' && entry.visibility === 'public'));
});

test('one real root per authored subsystem is required without limiting it to Stack parents', async t => {
  const root = await testProject(t, { files: { 'genesis/subsystems.md': map('outside/defaults') } });
  assert.equal((await inspectSubsystems({ projectRoot: root })).subsystems[0].sourceRoot, 'outside/defaults');
  for (const value of ['../outside', '/absolute', 'x/../y', 'x//y']) {
    await writeFile(path.join(root, 'genesis/subsystems.md'), map(value));
    await assert.rejects(inspectSubsystems({ projectRoot: root }), { code: 'SUBSYSTEMS_INVALID' });
  }
  await writeFile(path.join(root, 'genesis/subsystems.md'), map('tools').replace('- Directory `tools`', '- Directory `tools`\n- Directory `other`'));
  await assert.rejects(inspectSubsystems({ projectRoot: root }), { code: 'SUBSYSTEMS_INVALID' });
});

test('an authored source root that is missing or reached through a link is reported, and indexing goes on', async t => {
  const owner = (id, root) => map(root).replace('# Subsystems\n\n', '').replace('`importer` Importer', `\`${id}\` ${id}`);
  const root = await testProject(t, { files: {
    'real/tool.js': 'export function tool() { return 1; }\n',
    'genesis/subsystems.md': `# Subsystems\n\n${owner('project', '.')}${owner('missing', 'missing/dir')}${owner('linked', 'linked')}`,
  } });
  await symlink('real', path.join(root, 'linked'));
  await mkdir(path.join(root, 'missing'));
  const graph = (await indexCodebase({ projectRoot: root })).machine.architecture;
  const unavailable = graph.diagnostics.filter(entry => entry.code === 'SUBSYSTEM_SOURCE_UNAVAILABLE');
  assert.deepEqual(unavailable.map(entry => entry.path).sort(), ['linked', 'missing/dir']);
  assert.match(unavailable.find(entry => entry.path === 'linked').message, /without symbolic links/u);
  assert.equal(graph.files.find(entry => entry.path === 'real/tool.js').subsystemId, graph.subsystems.find(entry => entry.root === '.').id);
});

test('registered discovery and filesystem routing have independent declared inputs', () => {
  const discovery = parseUiDiscovery([
    '### Discovery `native`: Main screens', '- Adapter: `native-registry`', '- Surface: `desktop`', '- Mode: `registered`', '- Registration: `screens.json`',
    '### Discovery `web`: Web pages', '- Adapter: `jskit`', '- Surface: `app`', '- Mode: `filesystem`', '- Page root: `src/pages`',
  ]);
  assert.equal(discovery.discoveries[0].pageRoots.length, 0);
  assert.equal(discovery.discoveries[0].registrations[0], 'screens.json');
  assert.equal(discovery.discoveries[1].pageRoots[0], 'src/pages');
  assert.throws(() => parseUiDiscovery(['### Discovery `bad`: Bad', '- Adapter: `jskit`', '- Surface: `app`', '- Mode: `filesystem`']), { code: 'UI_DISCOVERY_INVALID' });
});

test('inline Vue script declaration ranges include the opening-tag column offset', async t => {
  const source = '<template>Text</template>\n<script lang="ts">const inline = () => 7;</script>\n';
  const root = await testProject(t, { files: { 'Inline.vue': source } });
  const graph = (await indexCodebase({ projectRoot: root })).machine.architecture;
  const component = graph.symbols.find(entry => entry.kind === 'component');
  assert.equal(component.visibility, 'public');
  assert.deepEqual(symbolStart(component), { line: 1, column: 1 });
  assert.deepEqual(component.end, { line: 3, column: 1 });
  const symbol = graph.symbols.find(entry => entry.name === 'inline');
  assert.deepEqual(symbolStart(symbol), { line: 2, column: 19 });
  assert.equal(source.split('\n')[1].slice(symbolStart(symbol).column - 1, symbol.end.column - 1), 'const inline = () => 7;');
});

test('explicit type dependencies retain source evidence without classifying value imports as type-only', async t => {
  const root = await testProject(t, { files: {
    'index.ts': `import type X from './types';
import { type A, type B } from './types';
import { type A, value } from './values';
import Default, { type A } from './values';
import { type as alias } from './values';
import './values';
export type { A } from './types';
export { type B } from './types';
export { type B, value } from './values';
type T = import('./types').A;
const v = import('./values');
`,
    'types.ts': 'export type X = number; export type A = number; export type B = number;',
    'values.ts': 'export const value = 1; export const type = 2; export default value;',
  } });
  const graph = (await indexCodebase({ projectRoot: root })).machine.architecture;
  const relations = graph.relations.filter(relation => relation.fromFileId === 'file:index.ts');
  const byLine = new Map(relations.map(relation => [relation.evidence.start.line, relation]));
  assert.equal(relations.length, 11);
  for (const line of [1, 2, 7, 8, 10]) {
    assert.equal(byLine.get(line).typeOnly, true, `line ${line} is type-only`);
    assert.equal(byLine.get(line).targetFileId, 'file:types.ts');
    assert.equal(byLine.get(line).resolution, 'resolved');
  }
  for (const line of [3, 4, 5, 6, 9, 11]) assert.equal(byLine.get(line).typeOnly, false, `line ${line} can supply a value or side effect`);
  assert.equal(byLine.get(7).kind, 're-export');
  assert.equal(byLine.get(10).kind, 'type-import');
  assert.equal(validateArchitectureFacts(graph), graph);
  const invalid = structuredClone(graph);
  invalid.relations[0].typeOnly = 'yes';
  assert.throws(() => validateArchitectureFacts(invalid), { code: 'ARCHITECTURE_INVALID' });
});

test('multiple same-line Vue scripts retain distinct callable identities and full-file columns', async t => {
  const source = '<script>function run() { return "😀"; }</script><script setup>function run() { return 2; }</script>\n';
  const root = await testProject(t, { files: { 'Multiple.vue': source } });
  const graph = (await indexCodebase({ projectRoot: root })).machine.architecture;
  const symbols = graph.symbols.filter(symbol => symbol.name === 'run');
  assert.equal(symbols.length, 2);
  assert.equal(new Set(symbols.map(symbol => symbol.id)).size, 2);
  assert.deepEqual(symbols.map(symbol => symbol.column), [source.indexOf('function run() { return "😀"; }') + 1, source.indexOf('function run() { return 2; }') + 1]);
  for (const [index, symbol] of symbols.entries()) assert.equal(source.slice(symbolStart(symbol).column - 1, symbol.end.column - 1), index ? 'function run() { return 2; }' : 'function run() { return "😀"; }');
  assert.equal(validateArchitectureFacts(graph), graph);
});


// One authored owner of app/, its one Program operation and one project-owned package, as facts are built from them.
function authoredFacts() {
  const machine = { codeHash: 'code', functions: [], symbols: [], buildings: [{ id: 'file:app/run.js', path: 'app/run.js', hash: 'hash' }, { id: 'file:app/nested/package.json', path: 'app/nested/package.json', hash: 'manifest' }], presentationRegions: [], presentationCampuses: [{ id: 'suggestion', path: 'app/nested' }] };
  const subsystemMap = { status: 'valid', identity: 'map', subsystems: [{ id: 'app', title: 'Application', description: 'Runs work.', sourceRoot: 'app', program: ['genesis/program/run.md'] }] };
  const program = { status: 'valid', programHash: 'program', diagnostics: [], buildings: [{ id: 'operation:run', subsystem: 'app', path: 'genesis/program/run.md', title: 'Run', description: 'Runs work.', publicContract: 'Returns work.', implementationMap: '', mainSource: 'app/run.js', sources: ['app/run.js', 'shared/library.js'] }] };
  const facts = buildArchitectureFacts({ machine, subsystemMap, program, stackHash: 'stack', packages: [{ id: 'package:owned', root: 'app/nested', name: 'owned', opaque: false, manager: 'npm', manifest: 'app/nested/package.json', evidence: [{ path: 'app/nested/package.json', hash: 'manifest' }], symbolCoverage: 'partial', entryPoints: [] }] });
  return { machine, subsystemMap, facts };
}

test('an authored map is the only owner list and uncovered source is rejected', () => {
  const { machine, subsystemMap, facts } = authoredFacts();
  assert.deepEqual(facts.subsystems.map(owner => owner.root), ['app']);
  assert.equal(facts.packages[0].subsystemId, 'directory:app');
  assert.equal(facts.program.modules[0].subsystemId, 'directory:app');
  assert.equal(validateArchitectureFacts(facts), facts);
  assert.equal(facts.program.modules[0].mainSource, 'app/run.js');
  const invalidAnchor = structuredClone(facts);
  // A cited source outside the declared subsystem cannot anchor its operation.
  invalidAnchor.program.modules[0].mainSource = 'shared/library.js';
  assert.throws(() => validateArchitectureFacts(invalidAnchor), { code: 'ARCHITECTURE_INVALID', message: 'Program main source must belong to its declared subsystem.' });
  invalidAnchor.program.modules[0].mainSource = 'app/uncited.js';
  assert.throws(() => validateArchitectureFacts(invalidAnchor), { code: 'ARCHITECTURE_INVALID', message: 'Program main source must be a cited source.' });
  const duplicate = structuredClone(facts);
  duplicate.program.modules.push(duplicate.program.modules[0]);
  assert.throws(() => validateArchitectureFacts(duplicate), { code: 'ARCHITECTURE_INVALID' });
  assert.throws(() => buildArchitectureFacts({ machine: { ...machine, buildings: [...machine.buildings, { id: 'file:other/run.js', path: 'other/run.js' }] }, subsystemMap, stackHash: 'stack' }), { code: 'SUBSYSTEM_SOURCE_UNOWNED' });
});

test('saved facts whose owner, package, entry point or call web their evidence no longer supports are refused', () => {
  const { facts } = authoredFacts();
  const refused = (change, message) => {
    const invalid = structuredClone(facts);
    change(invalid);
    assert.throws(() => validateArchitectureFacts(invalid), { code: 'ARCHITECTURE_INVALID', message });
  };
  // A Program operation needs the owner that lists it.
  refused(invalid => { invalid.subsystems[0].program = []; }, 'Program operation requires its one declared subsystem owner.');
  // A package's declaration evidence is its manifest as indexed now.
  refused(invalid => { invalid.packages[0].evidence[0].hash = 'stale'; }, 'Package declaration evidence is stale.');
  const withEntry = structuredClone(facts);
  withEntry.entryPoints = [{ id: 'entry:run', kind: 'cli-command', title: 'Run', file: 'app/run.js', functionIds: [], evidence: [{ path: 'app/run.js', hash: 'hash' }] }];
  assert.equal(validateArchitectureFacts(withEntry), withEntry);
  assert.throws(() => validateArchitectureFacts({ ...withEntry, entryPoints: [{ ...withEntry.entryPoints[0], evidence: [{ path: 'app/run.js', hash: 'stale' }] }] }),
    { code: 'ARCHITECTURE_INVALID', message: 'entry:run evidence is stale.' });
  const withCallWeb = { ...structuredClone(facts), callWeb: { path: '.genesis/call-web.json', identity: 'web', sourceIdentity: 'source', coverage: {}, counts: { functions: 1, calls: 0, exact: 0, probable: 0, unresolved: 0 } } };
  assert.equal(validateArchitectureFacts(withCallWeb), withCallWeb);
  assert.throws(() => validateArchitectureFacts({ ...withCallWeb, callWeb: { ...withCallWeb.callWeb, counts: { ...withCallWeb.callWeb.counts, calls: -1 } } }),
    { code: 'ARCHITECTURE_INVALID', message: 'Invalid call-web counts.' });
});

test('a fallback root never becomes the parent of a Stack owner', () => {
  const machine = { codeHash: 'code', functions: [], symbols: [], buildings: [{ id: 'file:README.md', path: 'README.md', hash: 'readme' }, { id: 'file:app/run.js', path: 'app/run.js', hash: 'run' }],
    presentationRegions: [{ id: 'rest', fallback: true }, { id: 'apps' }], presentationCampuses: [{ id: 'rest', path: '', regionId: 'rest' }, { id: 'app', path: 'app', regionId: 'apps' }] };
  const facts = buildArchitectureFacts({ machine, subsystemMap: null, stackHash: 'stack' });
  assert.deepEqual(facts.subsystems.map(({ root, provenance, parentId }) => ({ root, provenance, parentId })),
    [{ root: '.', provenance: 'fallback', parentId: null }, { root: 'app', provenance: 'stack', parentId: null }]);
  assert.equal(validateArchitectureFacts(facts), facts);
});

test('source-only indexing retains current UI observations and marks changed source for inspection', async t => {
  const root = await testProject(t, { files: { 'index.js': 'export function run() { return 1; }\n' } });
  const initial = (await indexCodebase({ projectRoot: root, write: false })).machine.architecture;
  const file = initial.files.find(file => file.path === 'index.js');
  const observations = { schema: 'genesis.architecture-observations.v1', adapter: 'fixture',
    inputs: [{ path: file.path, hash: file.hash }],
    capabilities: { pages: 'complete', components: 'unsupported', entryOperations: 'unconfigured', operationUses: 'unconfigured' },
    diagnostics: [], pages: [{ id: 'screen:run', title: 'Run', surface: 'desktop', kind: 'screen', file: file.path, resolution: 'resolved',
      evidence: [{ path: file.path, hash: file.hash, start: { line: 1, column: 1 }, end: { line: 2, column: 1 } }] }],
    registrations: [], components: [], componentUses: [], entryOperations: [], operationUses: [] };
  const inspected = (await indexCodebase({ projectRoot: root, observations })).machine.architecture;
  const retained = (await indexCodebase({ projectRoot: root })).machine.architecture;
  assert.deepEqual(retained.ui, inspected.ui);
  assert.equal(retained.snapshotId, inspected.snapshotId);
  // Saved UI connections are the ones their observations give, never others.
  assert.equal(validateArchitectureFacts(inspected), inspected);
  const tampered = structuredClone(inspected);
  tampered.ui.connections = [{ operationId: 'operation:invented' }];
  assert.throws(() => validateArchitectureFacts(tampered), { code: 'ARCHITECTURE_INVALID', message: 'Controller connections disagree with their evidence.' });
  await writeFile(path.join(root, 'index.js'), 'export function run() { return 2; }\n');
  const changed = (await indexCodebase({ projectRoot: root })).machine.architecture;
  assert.equal(changed.ui, null);
  assert.ok(changed.diagnostics.some(diagnostic => diagnostic.code === 'ARCHITECTURE_UI_STALE'));
  await assert.rejects(indexCodebase({ projectRoot: root, observations }), { code: 'ARCHITECTURE_OBSERVATIONS_INVALID' });
});

test('an observation callback joins one scan and rejects inspection races before publication', async t => {
  const source = 'export function run() { return 1; }\n';
  const root = await testProject(t, { files: { 'index.js': source } });
  const originalStack = await readFile(path.join(root, 'genesis/stack.md'), 'utf8');
  const initial = await indexCodebase({ projectRoot: root });
  const observation = facts => {
    const file = facts.files.find(file => file.path === 'index.js');
    assert.ok(facts.symbols.some(symbol => symbol.name === 'run'));
    return { schema: 'genesis.architecture-observations.v1', adapter: 'fixture', inputs: [{ path: file.path, hash: file.hash }],
      capabilities: { pages: 'complete', components: 'unsupported', entryOperations: 'unconfigured', operationUses: 'unconfigured' },
      diagnostics: [], pages: [{ id: 'screen:run', title: 'Run', surface: 'desktop', kind: 'screen', file: file.path, resolution: 'resolved',
        evidence: [{ path: file.path, hash: file.hash, start: { line: 1, column: 1 }, end: { line: 2, column: 1 } }] }],
      registrations: [], components: [], componentUses: [], entryOperations: [], operationUses: [] };
  };
  let calls = 0;
  const result = await indexCodebase({ projectRoot: root, observations: async facts => { calls++; return observation(facts); } });
  assert.equal(calls, 1);
  assert.equal(result.machine.architecture.ui.pages[0].fileId, 'file:index.js');
  assert.deepEqual(result.functions, initial.functions);
  validateArchitectureFacts(result.machine.architecture);
  const artifact = path.join(root, '.genesis/machine-city.json');
  const saved = await readFile(artifact, 'utf8');
  assert.equal(saved.split('\n').length, 2, 'derived JSON stays compact without changing facts');
  for (const failure of ['source', 'stack', 'invalid', 'cancel']) {
    const controller = new AbortController();
    await assert.rejects(indexCodebase({ projectRoot: root, signal: controller.signal, observations: async facts => {
      if (failure === 'source') await writeFile(path.join(root, 'index.js'), source.replace('1', '2'));
      if (failure === 'stack') await writeFile(path.join(root, 'genesis/stack.md'), `${originalStack}\n## Fixture inspection\n\nChanged inspection contract.\n`);
      if (failure === 'cancel') controller.abort();
      return failure === 'invalid' ? { ...observation(facts), inputs: [{ path: 'index.js', hash: 'stale' }] } : observation(facts);
    } }), error => failure === 'cancel' ? error.name === 'AbortError' : error.code === (failure === 'invalid' ? 'ARCHITECTURE_OBSERVATIONS_INVALID' : 'ARCHITECTURE_SOURCE_CHANGED'));
    assert.equal(await readFile(artifact, 'utf8'), saved, `${failure} retains the preceding valid snapshot`);
    await writeFile(path.join(root, 'index.js'), source);
    if (failure === 'stack') await writeFile(path.join(root, 'genesis/stack.md'), originalStack);
  }
});

// Synthetic facts at a size where work that grows with the square of the files takes many times as long as building the
// facts, which is linear. Each bound is relative to that build on the same machine, so a loaded machine slows both.
const SCALE_FILES = 50_000;
function scaleMachine(count, dependencies = () => []) {
  return { codeHash: 'code', functions: [], symbols: [], presentationRegions: [], presentationCampuses: [], buildings: Array.from({ length: count }, (_, index) => (
    { id: `file:src/f${index}.js`, path: `src/f${index}.js`, hash: `hash-${index}`, lines: 1, language: 'javascript', dependencies: dependencies(index) })) };
}
const elapsed = operation => { const started = performance.now(); const value = operation(); return { value, ms: performance.now() - started }; };

test('validating architecture facts grows with the files of one owner, not with their square', () => {
  const machine = scaleMachine(SCALE_FILES);
  const { value: facts, ms: built } = elapsed(() => buildArchitectureFacts({ machine, subsystemMap: null, stackHash: 'stack' }));
  assert.deepEqual(facts.subsystems.map(owner => [owner.root, owner.fileIds.length]), [['.', SCALE_FILES]]);
  const { ms } = elapsed(() => validateArchitectureFacts(facts));
  assert.ok(ms < 3 * built + 1000, `validation took ${Math.round(ms)} ms after a build of ${Math.round(built)} ms`);
  // The faster membership check still refuses a file its owner does not list.
  const orphan = structuredClone(facts);
  orphan.subsystems[0].fileIds.pop();
  assert.throws(() => validateArchitectureFacts(orphan), { code: 'ARCHITECTURE_INVALID', message: /no matching directory owner/u });
});

test('inspector imports join their source relations in time that grows with the imports, not with imports times relations', () => {
  const at = { start: { line: 1, column: 1 }, end: { line: 1, column: 20 } };
  const count = 60_000;
  const machine = scaleMachine(count, () => [{ specifier: '@/next', ...at }]);
  const files = machine.buildings;
  const target = index => files[(index + 1) % files.length];
  const position = new Map(files.map((file, index) => [file.id, index]));
  const observations = { schema: 'genesis.architecture-observations.v1', adapter: 'fixture-imports', inputs: files.map(({ path: filePath, hash }) => ({ path: filePath, hash })),
    capabilities: { pages: 'unconfigured', components: 'unconfigured', entryOperations: 'unconfigured', operationUses: 'unconfigured', imports: 'complete' },
    diagnostics: [], pages: [], registrations: [], components: [], componentUses: [], entryOperations: [], operationUses: [],
    imports: files.map((file, index) => ({ id: `import:${index}`, fromFile: file.path, targetFile: target(index).path, specifier: '@/next', names: ['run'], typeOnly: false,
      resolution: 'resolved', evidence: [{ path: file.path, hash: file.hash, ...at }] })) };
  const { ms: plain } = elapsed(() => buildArchitectureFacts({ machine, subsystemMap: null, stackHash: 'stack' }));
  const { value: facts, ms } = elapsed(() => buildArchitectureFacts({ machine, subsystemMap: null, stackHash: 'stack', observations }));
  assert.ok(ms < 4 * plain + 1000, `building with the imports took ${Math.round(ms)} ms, without them ${Math.round(plain)} ms`);
  // Each import joined its own relation rather than adding one.
  assert.equal(facts.relations.length, count);
  assert.ok(facts.relations.every(relation => relation.targetFileId === target(position.get(relation.fromFileId)).id && relation.resolution === 'resolved'));
});
