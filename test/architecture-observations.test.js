import assert from 'node:assert/strict';
import test from 'node:test';
import { ARCHITECTURE_OBSERVATIONS_SCHEMA, connectArchitectureObservations, validateArchitectureObservations } from '../src/index.js';
import { indexCodebase } from '../src/index.js';
import { testProject } from './helpers.js';
import { sha256, stableJson } from '../src/index/utils.js';
import { validateArchitectureFacts } from '../src/index/architecture.js';

const files = [
  { id: 'file:ui/Screen.swift', path: 'ui/Screen.swift', hash: 'screen-hash', lines: 10, subsystemId: 'directory:ui' },
  { id: 'file:engine/Command.rs', path: 'engine/Command.rs', hash: 'command-hash', lines: 10, subsystemId: 'directory:engine' },
];
const evidence = file => [{ path: file.path, hash: file.hash, start: { line: 1, column: 1 }, end: { line: 1, column: 8 } }];
function observations(protocol = 'local', scope = 'game') {
  const key = { protocol, scope, operation: 'save-game', ...(protocol === 'http' ? { method: 'POST' } : {}) };
  return {
    schema: ARCHITECTURE_OBSERVATIONS_SCHEMA, adapter: 'fixture-native', inputs: files.map(({ path, hash }) => ({ path, hash })),
    capabilities: { pages: 'complete', components: 'partial', entryOperations: 'complete', operationUses: 'complete' }, diagnostics: [],
    pages: [{ id: 'screen:save', title: 'Save game', kind: 'screen', surface: 'desktop', file: files[0].path, parentId: null, resolution: 'resolved', evidence: evidence(files[0]) }],
    registrations: [{ id: 'registration:save', pageId: 'screen:save', surface: 'desktop', identity: 'save-menu', resolution: 'resolved', evidence: evidence(files[0]) }],
    components: [{ id: 'component:save-button', title: 'Save button', file: files[0].path, resolution: 'resolved', evidence: evidence(files[0]) }],
    componentUses: [{ id: 'use:button', parentId: 'screen:save', componentId: 'component:save-button', resolution: 'resolved', evidence: evidence(files[0]) }],
    entryOperations: [{ id: 'entry:save', key, controllerFile: files[1].path, controllerSymbol: 'save_game', resolution: 'resolved', evidence: evidence(files[1]) }],
    operationUses: [{ id: 'request:save', parentId: 'component:save-button', key, resolution: 'resolved', evidence: evidence(files[0]) }],
  };
}

test('configured source inspectors resolve aliases and join only evidenced imported declarations', async t => {
  const root = await testProject(t, { stack: ['jskit'], files: {
    'ui/consumer.js': 'import { run as invoke } from "@/tools";\ninvoke();\n',
    'engine/tools.js': 'export function run() { return 1; }\nexport function unused() { return 2; }\n',
  } });
  const initial = (await indexCodebase({ projectRoot: root })).machine.architecture;
  const from = initial.files.find(file => file.path === 'ui/consumer.js');
  const target = initial.files.find(file => file.path === 'engine/tools.js');
  const reference = initial.relations.find(relation => relation.fromFileId === from.id);
  assert.equal(reference.resolution, 'unresolved');
  const document = { schema: ARCHITECTURE_OBSERVATIONS_SCHEMA, adapter: 'fixture-source-imports',
    inputs: [from, target].map(({ path, hash }) => ({ path, hash })),
    capabilities: { pages: 'unconfigured', components: 'unconfigured', entryOperations: 'unconfigured', operationUses: 'unconfigured', imports: 'partial' },
    pages: [], registrations: [], components: [], componentUses: [], entryOperations: [], operationUses: [], diagnostics: [],
    imports: [{ id: 'import:consumer', fromFile: from.path, targetFile: target.path, specifier: '@/tools', names: ['run'], typeOnly: false, resolution: 'resolved', evidence: [reference.evidence] }] };
  const graph = (await indexCodebase({ projectRoot: root, observations: document })).machine.architecture;
  const joined = graph.relations.filter(relation => relation.fromFileId === from.id);
  assert.equal(joined.length, 1);
  assert.equal(joined[0].targetFileId, target.id);
  assert.deepEqual(joined[0].importedNames, ['run']);
  assert.deepEqual(joined[0].importedSymbolIds, [graph.symbols.find(symbol => symbol.path === target.path && symbol.name === 'run').id]);
  validateArchitectureFacts(graph);
  joined[0].importedSymbolIds = [graph.symbols.find(symbol => symbol.name === 'unused').id, 'missing'];
  assert.throws(() => validateArchitectureFacts(graph), { code: 'ARCHITECTURE_INVALID' });
  document.inputs[1].hash = 'stale';
  assert.throws(() => validateArchitectureObservations(document, { files: initial.files }), { code: 'ARCHITECTURE_OBSERVATIONS_INVALID' });
});

test('controller matching uses protocol and scope for local, RPC, WebSocket and HTTP', () => {
  for (const protocol of ['local', 'rpc', 'websocket', 'http']) {
    const document = observations(protocol);
    const joined = connectArchitectureObservations(document, files);
    assert.equal(joined.connections[0].controllerFileId, files[1].id);
    assert.equal(joined.components[0].subsystemId, 'directory:ui');
    document.operationUses[0].key = { ...document.operationUses[0].key, scope: 'other-service' };
    assert.equal(connectArchitectureObservations(document, files).connections[0].resolution, 'unresolved');
  }
});

test('duplicate receiving keys remain ambiguous rather than choosing a controller', () => {
  const document = observations();
  document.entryOperations.push({ ...document.entryOperations[0], id: 'entry:other' });
  const connection = connectArchitectureObservations(document, files).connections[0];
  assert.equal(connection.resolution, 'ambiguous');
  assert.equal(connection.controllerFileId, null);
});

test('package components retain external ownership and cannot join a different package snapshot', () => {
  const packages = [{ id: 'package:native-sdk', subsystemId: 'directory:sdk', name: 'native-sdk', opaque: true }];
  const document = observations();
  document.packageIdentity = sha256(stableJson(packages));
  document.components[0] = { ...document.components[0], file: null, origin: { kind: 'package', packageId: packages[0].id, importPath: 'sdk/widgets', symbol: 'SaveButton' } };
  const joined = connectArchitectureObservations(document, files, packages);
  assert.equal(joined.components[0].fileId, null);
  assert.equal(joined.components[0].subsystemId, 'directory:sdk');
  assert.throws(() => connectArchitectureObservations(document, files, [{ ...packages[0], version: 'changed' }]), { code: 'ARCHITECTURE_OBSERVATIONS_INVALID' });
  document.components[0].origin.packageId = 'unknown';
  assert.throws(() => connectArchitectureObservations(document, files, packages), { code: 'ARCHITECTURE_OBSERVATIONS_INVALID' });
});

test('invalid observations reject identity, evidence, scope, ranges and containment errors', () => {
  const invalid = [
    value => value.inputs[0].hash = 'old-hash',
    value => value.inputs[0].path = '../outside.swift',
    value => value.components[0].id = 'screen:save',
    value => value.componentUses[0].componentId = 'missing',
    value => value.pages[0].evidence[0].end.line = 100,
    value => value.pages[0].evidence[0].end.column = 1,
    value => delete value.operationUses[0].key.scope,
    value => value.pages[0].parentId = 'screen:save',
    value => value.entryOperations[0].controllerFile = 'external.ts',
  ];
  for (const change of invalid) {
    const document = observations(); change(document);
    assert.throws(() => validateArchitectureObservations(document, { files }), { code: 'ARCHITECTURE_OBSERVATIONS_INVALID' });
  }
});

test('unselected languages still have directory ownership and honest unavailable symbols', async t => {
  const root = await testProject(t, { stack: [], files: { 'native/Main.swift': 'func main() {}\n' } });
  const graph = (await indexCodebase({ projectRoot: root })).machine.architecture;
  const file = graph.files.find(entry => entry.path === 'native/Main.swift');
  assert.ok(file);
  assert.equal(file.analysis, 'unsupported');
  assert.equal(graph.symbols.length, 0);
  assert.equal(graph.capabilities.pages, 'unconfigured');
  assert.equal(graph.subsystems.find(entry => entry.id === file.subsystemId).fileIds.includes(file.id), true);
});
