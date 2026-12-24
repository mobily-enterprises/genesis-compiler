import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import test from 'node:test';

import { inspectStackSection, inspectStackSections } from '../src/index.js';
import { addStackPieces, readStack } from '../src/index/stack.js';
import { parseStackPieceSource } from '../src/index/stack-piece.js';
import { composeStackSections } from '../src/index/stack-section.js';
import { testProject } from './helpers.js';

test('batch inspection retains exact section results with one repository discovery and fresh reads', async (t) => {
  const projectRoot = await testProject(t, {
    sections: [
      { name: 'First operation', lines: ['first value'] },
      { name: 'Second operation', lines: ['second value'] },
    ],
  });
  const names = ['Second operation', 'Missing operation', 'First operation'];
  const expected = await Promise.all(names.map((name) => inspectStackSection({ projectRoot, name })));
  const spawn = childProcess.spawn;
  let discoveries = 0;
  const mocked = t.mock.method(childProcess, 'spawn', function (command, args, ...rest) {
    if (command === 'git' && args.includes('--show-toplevel')) discoveries++;
    return spawn.call(this, command, args, ...rest);
  });
  syncBuiltinESMExports();
  t.after(() => { mocked.mock.restore(); syncBuiltinESMExports(); });
  assert.deepEqual(await inspectStackSections({ projectRoot, names }), expected);
  assert.equal(discoveries, 1);

  const stackPath = path.join(projectRoot, 'genesis/stack.md');
  await writeFile(stackPath, (await readFile(stackPath, 'utf8')).replace('first value', 'changed value'));
  const changed = await inspectStackSections({ projectRoot, names });
  assert.equal(discoveries, 2);
  assert.equal(changed[2].content, 'changed value');
  assert.notEqual(changed[0].stackHash, expected[0].stackHash);
  assert.equal(changed[0].sectionHash, expected[0].sectionHash);
  assert.equal(new Set(changed.map((section) => section.stackHash)).size, 1);
});

test('batch inspection preserves explicit directory scope and rejects invalid names', async (t) => {
  const projectRoot = await testProject(t, {
    sections: [{ name: 'Consumer operation', lines: ['snapshot content'] }],
  });
  const expected = await inspectStackSection({ name: 'Consumer operation', projectRoot });
  await rm(path.join(projectRoot, '.git'), { recursive: true });
  assert.deepEqual(await inspectStackSections({
    names: ['Consumer operation'], projectRoot, rootMode: 'directory',
  }), [expected]);
  await assert.rejects(inspectStackSections({ names: ['Consumer operation'], projectRoot }), {
    code: 'GIT_REPOSITORY_REQUIRED',
  });
  const nonempty = { name: 'TypeError', message: 'Stack section inspection requires a nonempty names array.' };
  for (const [names, refusal] of [
    [undefined, nonempty],
    [[], nonempty],
    ['Consumer operation', nonempty],
    [['Consumer operation', 'Consumer operation'], { name: 'TypeError', message: 'Stack section inspection requires distinct names.' }],
    [[''], { code: 'STACK_SECTION_INVALID', message: 'Stack section names must be non-empty single lines.' }],
    [['  '], { code: 'STACK_SECTION_INVALID', message: 'Stack section names must be non-empty single lines.' }],
    [['Consumer\noperation'], { code: 'STACK_SECTION_INVALID', message: 'Stack section names must be non-empty single lines.' }],
    [['Consumer\roperation'], { code: 'STACK_SECTION_INVALID', message: 'Stack section names must be non-empty single lines.' }],
    [['Consumer\0operation'], { code: 'STACK_SECTION_INVALID', message: 'Stack section names must be non-empty single lines.' }],
    [['## Consumer operation'], { code: 'STACK_SECTION_INVALID', message: 'Stack section names must be non-empty single lines.' }],
    // Names are compared once trimmed, so the same name with spaces around it is the same name twice.
    [['Consumer operation', ' Consumer operation '], { name: 'TypeError', message: 'Stack section inspection requires distinct names.' }],
  ]) {
    await assert.rejects(inspectStackSections({ names, projectRoot, rootMode: 'directory' }), refusal, JSON.stringify(names));
  }
  // A name with spaces around it is the section's name.
  assert.deepEqual(await inspectStackSections({
    names: ['  Consumer operation  '], projectRoot, rootMode: 'directory',
  }), [expected]);
});

test('explicit directory inspection reads a source snapshot without Git', async (t) => {
  const projectRoot = await testProject(t, {
    sections: [{ name: 'Consumer operation', lines: ['snapshot-owned content'] }],
  });
  const expected = await inspectStackSection({ name: 'Consumer operation', projectRoot });
  await rm(path.join(projectRoot, '.git'), { recursive: true });
  assert.deepEqual(await inspectStackSection({
    name: 'Consumer operation', projectRoot, rootMode: 'directory',
  }), expected);
  assert.equal((await inspectStackSection({
    name: 'Absent operation', projectRoot, rootMode: 'directory',
  })).status, 'unconfigured');
  await assert.rejects(inspectStackSection({ name: 'Consumer operation', projectRoot }), {
    code: 'GIT_REPOSITORY_REQUIRED',
  });
});

test('directory inspection does not discover a containing repository', async (t) => {
  const root = await testProject(t, {
    sections: [{ name: 'Consumer operation', lines: ['repository content'] }],
  });
  const projectRoot = path.join(root, 'snapshot');
  await mkdir(projectRoot);
  await cp(path.join(root, 'genesis'), path.join(projectRoot, 'genesis'), { recursive: true });
  const stackPath = path.join(projectRoot, 'genesis/stack.md');
  await writeFile(stackPath, (await readFile(stackPath, 'utf8')).replace('repository content', 'snapshot content'));
  assert.equal((await inspectStackSection({ name: 'Consumer operation', projectRoot })).content, 'repository content');
  assert.equal((await inspectStackSection({
    name: 'Consumer operation', projectRoot, rootMode: 'directory',
  })).content, 'snapshot content');
});

test('directory inspection rejects ambiguous roots and invalid Stack content', async (t) => {
  const projectRoot = await testProject(t);
  for (const input of [
    { rootMode: 'unknown', projectRoot },
    { rootMode: 'directory' },
    { rootMode: 'directory', projectRoot: '.' },
    { rootMode: 'directory', projectRoot: path.join(projectRoot, 'genesis/stack.md') },
  ]) await assert.rejects(inspectStackSection({ name: 'Consumer operation', ...input }), TypeError);
  await assert.rejects(inspectStackSection({
    name: 'Consumer operation', rootMode: 'directory', projectRoot: path.join(projectRoot, 'missing'),
  }), { code: 'ENOENT' });
  await writeFile(path.join(projectRoot, 'genesis/stack.md'), 'invalid Stack');
  await assert.rejects(inspectStackSection({ name: 'Consumer operation', projectRoot, rootMode: 'directory' }), {
    code: 'STACK_INVALID',
  });
});

test('JSKIT, Node and Vue materialize one opaque resource-estimate proposal', async (t) => {
  const root = await testProject(t, { stack: ['jskit', 'vue'] });
  const section = await inspectStackSection({ name: 'Resource estimates', projectRoot: root });
  assert.equal(section.status, 'ready');
  assert.equal(section.source, 'project');
  assert.match(section.content, /### Output `app`/u);
  assert.match(section.content, /Startup typical MiB: `1024`/u);
  assert.deepEqual(section.diagnostics, []);
  assert.equal((await readStack(root)).extensions.filter(({ name }) => name === 'Resource estimates').length, 1);
});

test('project estimates survive catalog changes without a new operational authority', async (t) => {
  const lines = ['### Output `custom`', '- Consumer-specific estimate: `not Genesis grammar`'];
  const root = await testProject(t, {
    stack: ['jskit'],
    stackPackages: ['editable-stack'],
    sections: [{ name: 'Resource estimates', lines }]
  });
  const before = await inspectStackSection({ name: 'Resource estimates', projectRoot: root });
  const piecePath = path.join(root, 'node_modules/editable-stack/stacks/pieces/jskit.md');
  const piece = await readFile(piecePath, 'utf8');
  await writeFile(piecePath, piece.replace('Startup typical MiB: `1024`', 'Startup typical MiB: `2048`'));
  await addStackPieces({ pieces: ['vue'], projectRoot: root });
  const after = await inspectStackSection({ name: 'Resource estimates', projectRoot: root });
  assert.deepEqual(after.lines, lines);
  assert.equal(after.source, 'project');
  assert.equal(after.sectionHash, before.sectionHash);
});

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

test('a materialized opaque section remains project-owned without Genesis interpreting it', async (t) => {
  const root = await testProject(t, { stack: ['jskit'] });
  const inspected = await inspectStackSection({ name: 'Deployment', projectRoot: root });

  assert.equal(inspected.status, 'ready');
  assert.equal(inspected.source, 'project');
  assert.doesNotMatch(inspected.content, /db:prepare/u);
  assert.match(inspected.content, /- Ready when: `GET` `\/api\/health` returns `200`/u);
});

test('JSKIT proposes an opaque Architecture inspection with function calls and a Preview locator', async (t) => {
  const root = await testProject(t, { stack: ['jskit'] });
  const inspected = await inspectStackSection({ name: 'Architecture inspection', projectRoot: root });

  assert.equal(inspected.status, 'ready');
  assert.equal(inspected.source, 'project');
  assert.match(inspected.content, /^### Inspector `vue`: Application pages, routes and function calls$/mu);
  assert.match(inspected.content, /- Command: `node` `node_modules\/@jskit-ai\/shell-web\/src\/architecture\/cli\.js` `--alias` `@=src` `--calls`/u);
  assert.match(inspected.content, /- Max output bytes: `67108864`/u);
  assert.match(inspected.content, /- Preview locator: `node_modules\/@jskit-ai\/architecture-inspector\/src\/previewLocator\.js`/u);
  assert.deepEqual(inspected.diagnostics, []);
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
  assert.deepEqual(extensions[0].diagnostics[0].details, {
    name: 'Host action',
    sources: ['component:one', 'component:two'],
    proposals: [
      { source: 'component:one', lines: ['first'] },
      { source: 'component:two', lines: ['second'] },
    ],
  });
  assert.match(extensions[0].diagnostics[0].message, /Author one complete project `## Host action` section/u);
});

const requiringPiece = (id, requires, value) => parseStackPieceSource([
  `# Stack piece: ${id}`, '', '## Description', '', id, '', '## Requires', '',
  ...(requires.length > 0 ? requires.map((dependency) => `- \`${dependency}\``) : ['- Nothing.']),
  ...(value === null ? [] : ['', '## Host action', '', value]),
  '',
].join('\n'));

test('a requiring component supersedes the proposals of components it requires', () => {
  const [direct] = composeStackSections([
    requiringPiece('base', [], 'base value'),
    requiringPiece('framework', ['base'], 'framework value'),
  ]);
  assert.deepEqual(direct, {
    name: 'Host action',
    lines: ['framework value'],
    source: 'component:framework',
    diagnostics: [],
  });

  const [transitive] = composeStackSections([
    requiringPiece('base', [], 'base value'),
    requiringPiece('middle', ['base'], null),
    requiringPiece('other', [], 'other value'),
    requiringPiece('integration', ['middle', 'other'], 'integration value'),
  ]);
  assert.equal(transitive.source, 'component:integration');
  assert.deepEqual(transitive.lines, ['integration value']);
  assert.deepEqual(transitive.diagnostics, []);
});

test('requirement precedence does not order unrelated components', () => {
  const [section] = composeStackSections([
    requiringPiece('base', [], 'base value'),
    requiringPiece('framework', ['base'], 'framework value'),
    requiringPiece('helper', [], 'helper value'),
  ]);
  assert.equal(section.source, null);
  assert.deepEqual(section.lines, []);
  assert.deepEqual(section.diagnostics[0].details.proposals, [
    { source: 'component:framework', lines: ['framework value'] },
    { source: 'component:helper', lines: ['helper value'] },
  ]);
});

test('a project section wins over a superseding component proposal', () => {
  const [section] = composeStackSections([
    requiringPiece('base', [], 'base value'),
    requiringPiece('framework', ['base'], 'framework value'),
  ], [{ name: 'Host action', lines: ['project choice'] }]);
  assert.equal(section.source, 'project');
  assert.deepEqual(section.lines, ['project choice']);
});

test('a project section chooses between component proposals without inspecting content', () => {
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

// Genesis reads its own sections itself; calling a declared one unconfigured would tell a host the project has none.
test('section inspection refuses a Genesis-owned section name instead of calling it unconfigured', async (t) => {
  const projectRoot = await testProject(t, {
    stack: ['nodejs'], materializeContracts: false, syncSkills: false,
    commands: ['- Verify `tests`: `npm` `test`'],
  });
  for (const name of ['Verification', 'Resources', 'Components', 'Environment defaults', 'Environment files', 'Stack packages']) {
    await assert.rejects(inspectStackSection({ name, projectRoot }), (error) => error.code === 'STACK_SECTION_INVALID'
      && error.message.includes(`\`## ${name}\``) && /Genesis-owned/u.test(error.message), name);
  }
});
