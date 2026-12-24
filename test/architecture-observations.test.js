import assert from 'node:assert/strict';
import test from 'node:test';
import { ARCHITECTURE_OBSERVATIONS_SCHEMA, connectArchitectureObservations, mergeArchitectureObservations, validateArchitectureObservations } from '../src/index.js';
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
  assert.deepEqual(joined[0].importedSymbolIds, [graph.symbols.find(symbol => symbol.fileId === target.id && symbol.name === 'run').id]);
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

// Call-web additions (functions, calls, entry points) stay optional v1 facts.
const engine = files[1];
const range = (startLine, startColumn, endLine, endColumn) => ({ start: { line: startLine, column: startColumn }, end: { line: endLine, column: endColumn } });
const at = (file, startLine, startColumn, endLine, endColumn) => [{ path: file.path, hash: file.hash, ...range(startLine, startColumn, endLine, endColumn) }];
function fn(file, line, name, kind = 'function', endLine = line + 2) {
  return { id: `fn:${file.path}#${line}:1`, resolution: 'resolved', file: file.path, name, kind, start: { line, column: 1 }, end: { line: endLine, column: 40 }, evidence: at(file, line, 1, endLine, 40) };
}
function callDocument() {
  const document = observations('http');
  document.capabilities = { ...document.capabilities, functions: 'complete', calls: 'partial', entryPoints: 'partial' };
  // A function at 1:1 and the module code share a start without sharing an id.
  document.functions = [fn(engine, 1, 'save_game'), fn(engine, 4, 'store'), fn(engine, 7, 'store_backup'), fn(files[0], 1, 'onSave'),
    { ...fn(engine, 1, '', 'module', 10), id: `fn:${engine.path}#module` }];
  document.calls = [
    { id: 'call:fixture-native:engine/Command.rs#2:3', resolution: 'resolved', certainty: 'exact', method: 'checker', fromFunctionId: document.functions[0].id, targets: [document.functions[1].id], callee: 'store', evidence: at(engine, 2, 3, 2, 10) },
    { id: 'call:fixture-native:engine/Command.rs#2:12', resolution: 'ambiguous', certainty: 'probable', method: 'receiver-name', fromFunctionId: document.functions[0].id, targets: [document.functions[1].id, document.functions[2].id], callee: 'backend.store', evidence: at(engine, 2, 12, 2, 20) },
    { id: 'call:fixture-native:engine/Command.rs#3:3', resolution: 'unresolved', certainty: 'unresolved', method: 'none', fromFunctionId: document.functions[0].id, targets: [], callee: 'hooks[name]', evidence: at(engine, 3, 3, 3, 9) },
  ];
  document.entryPoints = [{ id: 'entry:job:nightly', resolution: 'resolved', kind: 'job', title: 'Nightly save', file: engine.path, functionIds: [document.functions[0].id], pageId: null, componentId: null, operationKey: null, actionId: null, evidence: at(engine, 1, 1, 1, 8) }];
  document.entryOperations[0] = { ...document.entryOperations[0], controllerFunctionId: document.functions[0].id, actionId: 'game.save' };
  document.operationUses[0] = { ...document.operationUses[0], fromFunctionId: document.functions[3].id, keyCertainty: 'exact' };
  return document;
}

test('existing v1 documents validate and merge without any call-web fields', () => {
  const document = observations('http');
  assert.equal(validateArchitectureObservations(structuredClone(document), { files }).functions, undefined);
  const merged = mergeArchitectureObservations([document], { files });
  for (const name of ['functions', 'calls', 'entryPoints']) {
    assert.equal(Object.hasOwn(merged, name), false, `${name} is not invented`);
    assert.equal(Object.hasOwn(merged.capabilities, name), false, `${name} coverage is not invented`);
  }
  assert.deepEqual(Object.keys(connectArchitectureObservations(document, files).connections[0]).sort(),
    ['controllerFileId', 'controllerSymbol', 'entryId', 'evidence', 'id', 'key', 'parentId', 'resolution', 'useId']);
});

test('functions, calls and entry points validate with optional record fields', () => {
  const document = callDocument();
  assert.equal(validateArchitectureObservations(document, { files }), document);
  const joined = connectArchitectureObservations(document, files);
  assert.equal(joined.connections[0].fromFunctionId, document.functions[3].id);
  assert.equal(joined.connections[0].controllerFunctionId, document.functions[0].id);
  assert.equal(joined.connections[0].certainty, 'exact');
});

test('exact calls come from a checker, injection, action route, self or argument-flow resolver', () => {
  for (const method of ['checker', 'di-binding', 'route-action', 'self', 'argument-flow']) {
    const document = callDocument();
    document.calls[0].method = method;
    assert.equal(validateArchitectureObservations(document, { files }), document, method);
  }
});

test('call-web contract violations are rejected', () => {
  const many = value => {
    const extra = Array.from({ length: 17 }, (_, index) => ({ ...fn(engine, 8, 'store'), id: `fn:${engine.path}#8:${index + 1}`, start: { line: 8, column: index + 1 }, end: { line: 8, column: index + 2 }, evidence: at(engine, 8, index + 1, 8, index + 2) }));
    value.functions.push(...extra);
    return extra.map(entry => entry.id);
  };
  const invalid = {
    'unknown capability value': [value => value.capabilities.calls = 'some', /Invalid calls coverage/u],
    'calls without functions': [value => delete value.functions, /calls require functions/u],
    'malformed fn id': [value => { value.functions[1].id = 'fn:engine/Command.rs#4'; value.calls[0].targets = ['fn:engine/Command.rs#4']; value.calls[1].targets[0] = 'fn:engine/Command.rs#4'; }, /must be fn:<path>#<start line>:<start column>/u],
    'fn id at another position': [value => { value.functions[1].id = 'fn:engine/Command.rs#5:1'; value.calls[0].targets = ['fn:engine/Command.rs#5:1']; value.calls[1].targets[0] = 'fn:engine/Command.rs#5:1'; }, /must be fn:<path>#<start line>:<start column>/u],
    'unknown function kind': [value => value.functions[0].kind = 'lambda', /known kind and a name/u],
    'module not at 1:1': [value => value.functions[4].start = { line: 2, column: 1 }, /module code starts at 1:1/u],
    'module named by its position': [value => { value.functions[0] = { ...value.functions[0], kind: 'module', end: { line: 10, column: 40 } }; }, /fn:<path>#module for module code/u],
    'function named as module': [value => { value.functions.pop(); value.functions[1].id = 'fn:engine/Command.rs#module'; value.calls[0].targets = [value.functions[1].id]; value.calls[1].targets[0] = value.functions[1].id; }, /must be fn:<path>#<start line>/u],
    'out-of-file function evidence': [value => value.functions[0].evidence = at(files[0], 1, 1, 1, 2), /evidence must be in its own file/u],
    'rule 1: exact with two targets': [value => { value.calls[0].targets.push(value.functions[2].id); }, /exact calls need one resolved target/u],
    'rule 1: exact by name only': [value => value.calls[0].method = 'same-file-name', /exact calls need one resolved target/u],
    'rule 1: exact by receiver name': [value => value.calls[0].method = 'receiver-name', /exact calls need one resolved target/u],
    'rule 1: exact but ambiguous': [value => value.calls[0].resolution = 'ambiguous', /exact calls need one resolved target/u],
    'rule 2: probable resolved with two targets': [value => value.calls[1].resolution = 'resolved', /probable calls need/u],
    'rule 2: probable ambiguous with one target': [value => value.calls[1].targets.pop(), /probable calls need/u],
    'rule 2: probable ambiguous beyond sixteen': [value => { value.calls[1].targets = many(value); }, /probable calls need/u],
    'rule 3: unresolved with a target': [value => value.calls[2].targets = [value.functions[1].id], /unresolved calls have no targets/u],
    'rule 3: unresolved with a method': [value => value.calls[2].method = 'import-scope', /unresolved calls have no targets/u],
    'rule 3: unresolved marked resolved': [value => value.calls[2].resolution = 'resolved', /unresolved calls have no targets/u],
    'rule 4: dangling caller': [value => value.calls[0].fromFunctionId = 'fn:engine/Command.rs#9:1', /known caller and target functions/u],
    'rule 4: dangling target': [value => value.calls[0].targets = ['fn:engine/Command.rs#9:1'], /known caller and target functions/u],
    'rule 5: evidence in another file': [value => value.calls[0].evidence = at(files[0], 2, 3, 2, 10), /evidence must lie inside its caller/u],
    'rule 5: evidence outside the caller': [value => value.calls[0].evidence = at(engine, 5, 1, 5, 4), /evidence must lie inside its caller/u],
    'rule 7: more than 2000 calls in one file': [value => { value.calls = Array.from({ length: 2001 }, (_, index) => ({ ...value.calls[2], id: `call:fixture-native:${index}` })); }, /more than 2000 call records/u],
    'callee longer than 120 characters': [value => value.calls[2].callee = 'x'.repeat(121), /at most 120 characters/u],
    'evidence beyond the source': [value => value.functions[0].evidence = at(engine, 11, 1, 11, 4), /range exceeds its source/u],
    'unknown entry kind': [value => value.entryPoints[0].kind = 'cron', /known kind and a title/u],
    'entry outside the inputs': [value => value.entryPoints[0].file = 'other/File.rs', /declared input file/u],
    'entry with a dangling function': [value => value.entryPoints[0].functionIds = ['fn:engine/Command.rs#9:1'], /unknown definition/u],
    'dangling controller function': [value => value.entryOperations[0].controllerFunctionId = 'fn:engine/Command.rs#9:1', /unknown definition/u],
    'empty action id': [value => value.entryOperations[0].actionId = '', /invalid action identity/u],
  };
  for (const [label, [change, message]] of Object.entries(invalid)) {
    const document = callDocument(); change(document);
    assert.throws(() => validateArchitectureObservations(document, { files }), { code: 'ARCHITECTURE_OBSERVATIONS_INVALID', message }, label);
  }
});

test('an operation use needs a page/component parent, a caller function, or both', () => {
  const variants = {
    'parentId only': use => { delete use.fromFunctionId; },
    'fromFunctionId only': use => { delete use.parentId; },
    both: () => {},
  };
  for (const [label, change] of Object.entries(variants)) {
    const document = callDocument(); change(document.operationUses[0]);
    assert.equal(validateArchitectureObservations(document, { files }), document, label);
    const connection = connectArchitectureObservations(document, files).connections[0];
    assert.equal(connection.parentId, label === 'fromFunctionId only' ? null : 'component:save-button', label);
    assert.equal(connection.resolution, 'resolved', label);
  }
  const rejected = {
    neither: use => { delete use.parentId; delete use.fromFunctionId; },
    'dangling parent': use => use.parentId = 'component:missing',
    'dangling caller function': use => use.fromFunctionId = 'fn:ui/Screen.swift#9:1',
    'caller is not a function': use => use.fromFunctionId = 'component:save-button',
  };
  for (const [label, change] of Object.entries(rejected)) {
    const document = callDocument(); change(document.operationUses[0]);
    assert.throws(() => validateArchitectureObservations(document, { files }), { code: 'ARCHITECTURE_OBSERVATIONS_INVALID' }, label);
  }
  // A saved compact copy keeps caller identities without the function table.
  const compact = callDocument(); delete compact.functions; delete compact.calls;
  assert.equal(validateArchitectureObservations(compact, { files }), compact);
  compact.operationUses[0].fromFunctionId = '';
  assert.throws(() => validateArchitectureObservations(compact, { files }), { code: 'ARCHITECTURE_OBSERVATIONS_INVALID' });
});

test('key certainty is accepted only on resolved uses and only exact keys make exact connections', () => {
  for (const [value, certainty] of [['exact', 'exact'], ['probable', 'probable'], [undefined, 'probable']]) {
    const document = callDocument();
    if (value === undefined) delete document.operationUses[0].keyCertainty;
    else document.operationUses[0].keyCertainty = value;
    assert.equal(validateArchitectureObservations(document, { files }), document);
    assert.equal(connectArchitectureObservations(document, files).connections[0].certainty, certainty, String(value));
  }
  const candidates = callDocument();
  const [use] = candidates.operationUses;
  candidates.entryOperations.push({ ...candidates.entryOperations[0], id: 'entry:load', key: { ...use.key, operation: 'load-game' } });
  candidates.operationUses = ['save-game', 'load-game'].map(operation => ({ ...use, id: `${use.id}:${operation}`, key: { ...use.key, operation }, keyCertainty: 'probable' }));
  assert.deepEqual(connectArchitectureObservations(candidates, files).connections.map(entry => [entry.resolution, entry.entryId, entry.certainty]),
    [['resolved', 'entry:save', 'probable'], ['resolved', 'entry:load', 'probable']]);
  const rejected = {
    'unresolved use': document => { document.operationUses[0].resolution = 'unresolved'; delete document.operationUses[0].key; },
    'ambiguous use': document => { document.operationUses[0].resolution = 'ambiguous'; },
    'unknown value': document => { document.operationUses[0].keyCertainty = 'likely'; },
  };
  for (const [label, change] of Object.entries(rejected)) {
    const document = callDocument(); change(document);
    assert.throws(() => validateArchitectureObservations(document, { files }), { code: 'ARCHITECTURE_OBSERVATIONS_INVALID' }, label);
  }
});

test('merging deduplicates identical functions and keeps the earlier adapter on conflict', () => {
  const first = callDocument();
  const second = { ...callDocument(), adapter: 'fixture-second', pages: [], registrations: [], components: [], componentUses: [], entryOperations: [], operationUses: [], entryPoints: [],
    capabilities: { pages: 'complete', components: 'partial', entryOperations: 'complete', operationUses: 'complete', calls: 'complete' } };
  second.functions = [fn(engine, 1, 'save_game'), { ...fn(engine, 4, 'store_renamed', 'method') }, fn(engine, 9, 'flush', 'function', 10)];
  second.calls = [{ id: 'call:fixture-second:engine/Command.rs#5:3', resolution: 'resolved', certainty: 'probable', method: 'same-file-name', fromFunctionId: second.functions[1].id, targets: [second.functions[2].id], callee: 'flush', evidence: at(engine, 5, 3, 5, 8) }];
  const merged = mergeArchitectureObservations([first, second], { files });
  assert.deepEqual(merged.functions.map(entry => [entry.id, entry.name, entry.adapter]), [
    ['fn:engine/Command.rs#1:1', 'save_game', 'fixture-native'],
    ['fn:engine/Command.rs#4:1', 'store', 'fixture-native'],
    ['fn:engine/Command.rs#7:1', 'store_backup', 'fixture-native'],
    ['fn:ui/Screen.swift#1:1', 'onSave', 'fixture-native'],
    ['fn:engine/Command.rs#module', '', 'fixture-native'],
    ['fn:engine/Command.rs#9:1', 'flush', 'fixture-second'],
  ]);
  assert.deepEqual(merged.diagnostics.filter(entry => entry.code === 'FUNCTION_CONFLICT').map(entry => entry.path), ['engine/Command.rs']);
  assert.equal(merged.calls.length, 4);
  assert.equal(merged.capabilities.calls, 'partial');
  assert.equal(merged.capabilities.functions, 'partial', 'a missing key counts as unconfigured');
  assert.equal(merged.capabilities.entryPoints, 'partial');
});

test('merging rejects an invalid optional coverage that one document alone would be refused for', () => {
  for (const capability of ['imports', 'functions', 'calls', 'entryPoints']) {
    const second = { ...callDocument(), adapter: 'fixture-second' };
    second.capabilities = { ...second.capabilities, [capability]: 'bogus' };
    assert.throws(() => validateArchitectureObservations(second, { files }), { code: 'ARCHITECTURE_OBSERVATIONS_INVALID' }, capability);
    assert.throws(() => mergeArchitectureObservations([callDocument(), second], { files }), { code: 'ARCHITECTURE_OBSERVATIONS_INVALID', message: new RegExp(`Invalid ${capability} coverage`, 'u') }, capability);
  }
});

test('merging refuses inspectors that observed different package snapshots', () => {
  const first = { ...observations(), packageIdentity: 'snapshot-a' };
  const empty = { pages: [], registrations: [], components: [], componentUses: [], entryOperations: [], operationUses: [] };
  const agreeing = { ...observations(), ...empty, adapter: 'fixture-second', packageIdentity: 'snapshot-a' };
  assert.equal(mergeArchitectureObservations([first, agreeing], { files }).packageIdentity, 'snapshot-a');
  // One without a package snapshot joins either.
  assert.equal(mergeArchitectureObservations([first, { ...agreeing, packageIdentity: undefined }], { files }).packageIdentity, 'snapshot-a');
  assert.throws(() => mergeArchitectureObservations([first, { ...agreeing, packageIdentity: 'snapshot-b' }], { files }),
    { code: 'ARCHITECTURE_OBSERVATIONS_INVALID', message: 'Inspectors disagree about the package snapshot.' });
});
