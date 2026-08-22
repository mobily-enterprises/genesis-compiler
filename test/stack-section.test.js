import assert from 'node:assert/strict';
import test from 'node:test';

import { inspectStackSection } from '../src/index.js';
import { addStackPieces, readStack } from '../src/index/stack.js';
import { parseStackPieceSource } from '../src/index/stack-piece.js';
import { composeStackSections } from '../src/index/stack-section.js';
import { testProject } from './helpers.js';

test('a project Stack section remains opaque and mechanically inspectable', async (t) => {
  const lines = [
    '- Publish: `tools/release-native-binary` `--target` `production`',
    '- Confirm: `tools/check-installed-binary`',
    '- Consumer data: `{not Genesis syntax}`',
  ];
  const root = await testProject(t, {
    sections: [{ name: 'Native release', lines }],
  });

  const inspected = await inspectStackSection({ name: 'Native release', projectRoot: root });

  assert.equal(inspected.contract, 'genesis.stack-section.v1');
  assert.equal(inspected.status, 'ready');
  assert.equal(inspected.source, 'project');
  assert.deepEqual(inspected.lines, lines);
  assert.equal(inspected.content, lines.join('\n'));
  assert.match(inspected.sectionHash, /^sha256:[a-f0-9]{64}$/u);
});

test('a component-owned opaque section composes without Genesis interpreting it', async (t) => {
  const root = await testProject(t, { stack: ['jskit'] });
  const inspected = await inspectStackSection({ name: 'Deployment', projectRoot: root });

  assert.equal(inspected.status, 'ready');
  assert.equal(inspected.source, 'component:jskit');
  assert.match(inspected.content, /- Migrate `Prepare database`: `npm` `run` `db:prepare`/u);
  assert.match(inspected.content, /- Ready when: `GET` `\/api\/health` returns `200`/u);
});

test('stack add preserves project-owned opaque sections', async (t) => {
  const root = await testProject(t, {
    sections: [{ name: 'Publisher contract', lines: ['opaque value'] }],
  });
  const before = await readStack(root);
  const beforeSection = await inspectStackSection({ name: 'Publisher contract', projectRoot: root });

  await addStackPieces({ pieces: ['vue'], projectRoot: root });

  const after = await readStack(root);
  const section = after.extensions.find(({ name }) => name === 'Publisher contract');
  assert.equal(section.source, 'project');
  assert.deepEqual(section.lines, ['opaque value']);
  assert.equal((await inspectStackSection({
    name: 'Publisher contract',
    projectRoot: root,
  })).sectionHash, beforeSection.sectionHash);
  assert.notEqual(after.identityHash, before.identityHash);
});

test('competing component sections block generically instead of being merged', () => {
  const piece = (id, value) => parseStackPieceSource(`# Stack piece: ${id}\n\n## Description\n\n${id}\n\n## Requires\n\n- Nothing.\n\n## Host action\n\n${value}\n`);
  const extensions = composeStackSections([
    piece('one', 'first'),
    piece('two', 'second'),
  ]);

  assert.equal(extensions[0].source, null);
  assert.deepEqual(extensions[0].lines, []);
  assert.equal(extensions[0].diagnostics[0].code, 'STACK_SECTION_AMBIGUOUS');
});

test('a project section chooses between component defaults without inspecting content', () => {
  const piece = (id, value) => parseStackPieceSource(`# Stack piece: ${id}\n\n## Description\n\n${id}\n\n## Requires\n\n- Nothing.\n\n## Host action\n\n${value}\n`);
  const extensions = composeStackSections([
    piece('one', 'first'),
    piece('two', 'second'),
  ], [{ name: 'Host action', lines: ['project choice'] }]);

  assert.deepEqual(extensions, [{
    name: 'Host action',
    lines: ['project choice'],
    source: 'project',
    diagnostics: [],
  }]);
});
