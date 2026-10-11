import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { indexCodebase, inspectSubsystems } from '../src/index.js';
import { parseUiDiscovery } from '../src/index/stack-ui-discovery.js';
import { validateArchitectureFacts } from '../src/index/architecture.js';
import { testProject } from './helpers.js';

const map = root => `# Subsystems\n\n## \`importer\` Importer\n\nImports customer data.\n\n### Source\n- Directory \`${root}\`\n\n### Program\n- Nothing.\n\n### Data owned\n- Nothing.\n\n### Data used\n- Nothing.\n`;

test('Stack roots and an authored root elsewhere share ownership and source dependencies', async t => {
  const root = await testProject(t, { stack: ['jskit'], files: {
    'packages/payments/index.js': 'import { parse } from "../../tools/importer/parse.js";\nexport function pay() { return parse(); }\n',
    'tools/importer/parse.js': 'export function parse() { return 1; }\n',
    'genesis/subsystems.md': map('tools/importer'),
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
  assert.deepEqual(symbol.start, { line: 2, column: 8 });
  assert.deepEqual(symbol.end, { line: 2, column: 34 });
  assert.equal(source.split('\n')[1].slice(symbol.start.column - 1, symbol.end.column - 1), 'const café = (x) => x + 1;');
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
  assert.deepEqual(component.start, { line: 1, column: 1 });
  assert.deepEqual(component.end, { line: 3, column: 1 });
  const symbol = graph.symbols.find(entry => entry.name === 'inline');
  assert.deepEqual(symbol.start, { line: 2, column: 19 });
  assert.equal(source.split('\n')[1].slice(symbol.start.column - 1, symbol.end.column - 1), 'const inline = () => 7;');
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
  for (const [index, symbol] of symbols.entries()) assert.equal(source.slice(symbol.start.column - 1, symbol.end.column - 1), index ? 'function run() { return 2; }' : 'function run() { return "😀"; }');
  assert.equal(validateArchitectureFacts(graph), graph);
});
