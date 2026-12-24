import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { listStackPieces } from '../src/index.js';
import { readStackCatalog } from '../src/index/stack-catalog.js';
import { resolveStackPieces } from '../src/index/stack-composition.js';
import { parseStackPieceSource } from '../src/index/stack-piece.js';
import { parseStackVerificationLines } from '../src/index/stack-verification.js';
import { addStackPieces, readStack, stackPromptContext } from '../src/index/stack.js';
import { testProject } from './helpers.js';

// What a Stack, a Stack piece or a Stack package may not say, each refused with its reason, and what a prompt receives
// of a Stack.

async function scratch(t, prefix) {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

const piece = (id, extra = '') => `# Stack piece: ${id}\n\n## Description\n\n${id} piece.\n\n## Requires\n\n- Nothing.\n${extra}`;
// The alpha piece declaring the given `json genesis-resource` blocks, each an object or its text.
const resources = (...blocks) => piece('alpha', `\n## Resources\n\n${blocks
  .map((block) => `\`\`\`json genesis-resource\n${typeof block === 'string' ? block : JSON.stringify(block)}\n\`\`\``).join('\n\n')}\n`);
const url = { bindings: { url: 'DATABASE_URL' }, preferred: true };
const database = (fields = {}) => ({ id: 'database', kind: 'mysql', environmentAlternatives: [url], ...fields });

test('a dependency cycle between Stack pieces is refused, naming a piece in it', () => {
  const catalog = new Map([
    ['alpha', { id: 'alpha', requires: ['beta'], conflicts: [] }],
    ['beta', { id: 'beta', requires: ['alpha'], conflicts: [] }],
  ]);
  assert.throws(() => resolveStackPieces({ catalog, requested: ['alpha'] }), (error) => error.code === 'STACK_DEPENDENCY_CYCLE'
    && /dependency cycle includes (alpha|beta)\./u.test(error.message));
});

test('stack add refuses an empty request and an unknown or malformed component, and writes nothing', async (t) => {
  const root = await testProject(t, { stack: [] });
  const stackPath = path.join(root, 'genesis/stack.md');
  const before = await readFile(stackPath, 'utf8');
  await assert.rejects(addStackPieces({ pieces: [], projectRoot: root }), { code: 'STACK_PIECE_REQUIRED' });
  await assert.rejects(addStackPieces({ pieces: ['no-such-piece'], projectRoot: root, stackPackages: ['genesis-stack'] }), (error) => (
    error.code === 'STACK_PIECE_UNKNOWN' && error.message.includes('no-such-piece')
      && JSON.stringify(error.details.components) === '["no-such-piece"]'));
  await assert.rejects(addStackPieces({ pieces: ['Bad_Id'], projectRoot: root }), { code: 'STACK_PIECE_UNKNOWN' });
  assert.equal(await readFile(stackPath, 'utf8'), before);
});

test('a project without genesis/stack.md is told to run genesis init', async (t) => {
  const root = await scratch(t, 'genesis-no-stack-');
  await assert.rejects(readStack(root), (error) => error.code === 'STACK_REQUIRED'
    && error.message.includes('Run genesis init first'));
});

// Each grammar refusal of genesis/stack.md, with the phrase that tells the project what is wrong.
for (const [name, source, phrase] of [
  ['a duplicate section', '# Stack\n\n## Components\n\n## Components\n', 'Duplicate Stack section: Components.'],
  ['content outside a section', '# Stack\n\nstray words\n\n## Components\n', 'contains content outside a Stack section'],
  ['a component bullet without backticks', '# Stack\n\n## Components\n- nodejs\n', 'Each Stack component must be exactly one bullet'],
  ['a duplicate component', '# Stack\n\n## Components\n- `nodejs`\n- `nodejs`\n', 'duplicate component id'],
  ['a Stack package bullet without backticks', '# Stack\n\n## Stack packages\n- genesis-stack\n\n## Components\n', 'Each Stack package must be exactly one bullet'],
  ['a duplicate Stack package', '# Stack\n\n## Stack packages\n- `genesis-stack`\n- `genesis-stack`\n\n## Components\n', 'duplicate Stack package'],
]) {
  test(`genesis/stack.md with ${name} is refused as invalid Stack content`, async (t) => {
    const root = await scratch(t, 'genesis-stack-grammar-');
    await mkdir(path.join(root, 'genesis'));
    await writeFile(path.join(root, 'genesis/stack.md'), source);
    await assert.rejects(readStack(root), (error) => error.code === 'STACK_INVALID' && error.message.includes(phrase));
  });
}

// A project-installed Stack package: its manifest, and its pieces directory with the given files.
async function stackPackage(root, name, { manifest, pieces = {} } = {}) {
  const directory = path.join(root, 'node_modules', name);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'package.json'), manifest ?? JSON.stringify({ name, genesis: { stackPieces: 'stacks' } }));
  if (pieces !== null) {
    await mkdir(path.join(directory, 'stacks'), { recursive: true });
    for (const [file, source] of Object.entries(pieces)) await writeFile(path.join(directory, 'stacks', file), source);
  }
}

test('two Stack packages that offer one piece id collide, naming both', async (t) => {
  const root = await scratch(t, 'genesis-stack-collision-');
  await stackPackage(root, 'refusal-stack-a', { pieces: { 'alpha.md': piece('alpha') } });
  await stackPackage(root, 'refusal-stack-b', { pieces: { 'alpha.md': piece('alpha') } });
  assert.equal((await readStackCatalog({ projectRoot: root, stackPackages: ['refusal-stack-a'] })).get('alpha').stackPackage, 'refusal-stack-a');
  await assert.rejects(readStackCatalog({ projectRoot: root, stackPackages: ['refusal-stack-a', 'refusal-stack-b'] }), (error) => (
    error.code === 'STACK_CATALOG_COLLISION' && error.details.piece === 'alpha'
      && JSON.stringify(error.details.packages) === '["refusal-stack-a","refusal-stack-b"]'));
});

test('a Stack package whose pieces directory is missing is refused as a catalogue without its pieces', async (t) => {
  const root = await scratch(t, 'genesis-stack-no-pieces-');
  await stackPackage(root, 'refusal-stack', { pieces: null });
  await assert.rejects(readStackCatalog({ projectRoot: root, stackPackages: ['refusal-stack'] }), (error) => (
    error.code === 'STACK_CATALOG_INVALID' && error.message.includes('missing its pieces directory: npm:refusal-stack')));
});

test('a Stack package whose pieces directory holds no piece is refused', async (t) => {
  const root = await scratch(t, 'genesis-stack-empty-pieces-');
  await stackPackage(root, 'refusal-stack', { pieces: { 'README.txt': 'not a piece\n' } });
  await assert.rejects(readStackCatalog({ projectRoot: root, stackPackages: ['refusal-stack'] }), (error) => (
    error.code === 'STACK_CATALOG_INVALID' && error.message.includes('contains no pieces: npm:refusal-stack')));
});

test('a Stack package must declare one safe genesis.stackPieces directory', async (t) => {
  const root = await scratch(t, 'genesis-stack-unsafe-pieces-');
  // A real pieces folder beside each unsafe value, so only the value's own refusal stops the read.
  await mkdir(path.join(root, 'node_modules/stacks'), { recursive: true });
  await writeFile(path.join(root, 'node_modules/stacks/alpha.md'), piece('alpha'));
  for (const stackPieces of [undefined, '', '/stacks', '../stacks', 'stacks/../stacks', './stacks', 'a//stacks', 'stacks\\alpha', 7]) {
    await stackPackage(root, 'refusal-stack', { manifest: JSON.stringify({ name: 'refusal-stack', genesis: { stackPieces } }), pieces: { 'alpha.md': piece('alpha') } });
    await assert.rejects(readStackCatalog({ projectRoot: root, stackPackages: ['refusal-stack'] }), (error) => (
      error.code === 'STACK_PACKAGE_INVALID' && error.message.includes('must declare one safe genesis.stackPieces directory')), String(stackPieces));
  }
});

test('a Stack package that is not installed is named as unavailable', async (t) => {
  const root = await scratch(t, 'genesis-stack-absent-');
  await assert.rejects(readStackCatalog({ projectRoot: root, stackPackages: ['refusal-absent-stack'] }), (error) => (
    error.code === 'STACK_PACKAGE_UNAVAILABLE' && error.details.package === 'refusal-absent-stack'));
});

test('a Stack package whose manifest cannot be read is refused, never skipped', async (t) => {
  const root = await scratch(t, 'genesis-stack-bad-manifest-');
  await stackPackage(root, 'refusal-stack', { manifest: '{ not json', pieces: { 'alpha.md': piece('alpha') } });
  await assert.rejects(readStackCatalog({ projectRoot: root, stackPackages: ['refusal-stack'] }), (error) => (
    error.code === 'STACK_PACKAGE_INVALID' && error.message.startsWith('Cannot read Stack package refusal-stack')));
});

test('a Stack package name that is not an ordinary npm package name is refused before anything is read', async (t) => {
  const root = await scratch(t, 'genesis-stack-package-name-');
  for (const name of ['../refusal-stack', 'Refusal-Stack', '@scope', 'refusal stack', '', null]) {
    await assert.rejects(readStackCatalog({ projectRoot: root, stackPackages: [name] }), (error) => (
      error.code === 'STACK_PACKAGE_INVALID' && error.message === 'Stack package names must be ordinary npm package names.'
        && error.details.package === name), String(name));
  }
});

test("a Stack catalogue read gives every reader the same pieces, which no reader can change", async (t) => {
  const root = await scratch(t, 'genesis-stack-frozen-');
  await stackPackage(root, 'refusal-stack', { pieces: { 'alpha.md': piece('alpha'), 'beta.md': piece('beta').replace('- Nothing.', '- `alpha`') } });
  const first = (await readStackCatalog({ projectRoot: root, stackPackages: ['refusal-stack'] })).get('beta');
  assert.deepEqual(first.requires, ['alpha']);
  assert.throws(() => first.requires.push('gamma'), TypeError);
  assert.deepEqual((await readStackCatalog({ projectRoot: root, stackPackages: ['refusal-stack'] })).get('beta').requires, ['alpha']);
});

test('the Stack catalogue lists outside any Git worktree, from the folder it is given', async (t) => {
  const root = await scratch(t, 'genesis-stack-loose-');
  await stackPackage(root, 'refusal-stack', { pieces: { 'alpha.md': piece('alpha') } });
  const pieces = await listStackPieces({ projectRoot: root, stackPackages: ['refusal-stack'] });
  assert.deepEqual(pieces.map(({ id, stackPackage: owner }) => [id, owner]), [['alpha', 'refusal-stack']]);
});

// A verification executable runs from the PATH or the project: never an absolute path, a climb out of the project, a
// word with a space in it or an unfilled placeholder.
for (const executable of ['/usr/bin/npm', '../bin/check', 'bin/../../check', 'npm run', '{tool}']) {
  test(`a Verification executable ${JSON.stringify(executable)} is refused`, () => {
    assert.throws(() => parseStackVerificationLines([`- Verify \`check\`: \`${executable}\` \`test\``], { path: 'genesis/stack.md' }), (error) => (
      error.code === 'STACK_VERIFICATION_INVALID' && error.message.startsWith('A verification executable must be')
        && error.details.command === executable && error.details.line === 1));
  });
}

// A NUL byte would cut an argument short where the command starts, so any value holding one is refused, not only the
// executable, and the refusal names the argument, not the executable it does not concern.
test('a Verification argument holding a NUL byte is refused', () => {
  assert.throws(() => parseStackVerificationLines(['- Verify `check`: `npm` `te\0st`'], { path: 'genesis/stack.md' }), (error) => (
    error.code === 'STACK_VERIFICATION_INVALID' && error.message === 'A verification argument must not contain a NUL byte.'
      && error.details.command === 'npm' && error.details.line === 1));
});

test('a Verification executable from the PATH or inside the project is accepted', () => {
  assert.deepEqual(parseStackVerificationLines(['- Verify `unit`: `npm` `test`', '- Verify `own`: `bin/check` `--all`'])
    .map(({ argv }) => argv[0]), ['npm', 'bin/check']);
});

// A piece's Verification may share a label with another piece's (selection tells them apart); only the project's own
// section must name each command once, since `genesis verify` reports progress by label.
test('a Verification label declared twice is accepted when parsed, and refused in the project Stack', async (t) => {
  const lines = ['- Verify `tests`: `npm` `test`', '- Verify `tests`: `npm` `run` `test:client`'];
  assert.deepEqual(parseStackVerificationLines(lines).map(({ label }) => label), ['tests', 'tests']);
  const root = await testProject(t, { stack: [], syncSkills: false, commands: lines });
  await assert.rejects(readStack(root), (error) => error.code === 'STACK_VERIFICATION_INVALID'
    && error.details.label === 'tests' && error.details.line === 2
    && /`tests`/u.test(error.message));
  await assert.rejects(addStackPieces({ pieces: ['nodejs'], projectRoot: root }), { code: 'STACK_VERIFICATION_INVALID' });
});

// Each grammar refusal of a Stack piece, with the phrase that names what to change.
for (const [name, source, phrase] of [
  ['no title', '## Description\n\nNo title.\n\n## Requires\n\n- Nothing.\n', 'Stack piece needs `# Stack piece: piece-id`.'],
  ['a title naming another piece', piece('beta'), 'Stack piece id must be alpha.'],
  ['no Description', '# Stack piece: alpha\n\n## Requires\n\n- Nothing.\n', 'Stack piece needs Description.'],
  ['no Requires', '# Stack piece: alpha\n\n## Description\n\nAlpha.\n', 'Stack piece requires ## Requires.'],
  ['a Requires bullet without backticks', '# Stack piece: alpha\n\n## Description\n\nAlpha.\n\n## Requires\n\n- nodejs\n', '## Requires must list backticked component ids or `- Nothing.`.'],
  ['a duplicate Requires id', '# Stack piece: alpha\n\n## Description\n\nAlpha.\n\n## Requires\n\n- `nodejs`\n- `nodejs`\n', '## Requires contains a duplicate id.'],
  ['a Skill entry that is neither Package nor Path', piece('alpha', '\n## Skill\n\n- Name: `alpha`\n'), '## Skill entries must be Package or Path.'],
  ['two Skill packages', piece('alpha', '\n## Skill\n\n- Package: `one`\n- Package: `two`\n- Path: `skills/alpha`\n'), '## Skill accepts one npm package name.'],
  ['an absolute Skill path', piece('alpha', '\n## Skill\n\n- Path: `/skills/alpha`\n'), '## Skill accepts one relative directory Path.'],
  ['a Skill path that climbs', piece('alpha', '\n## Skill\n\n- Path: `skills/../../alpha`\n'), '## Skill accepts one relative directory Path.'],
  ['two Skill paths', piece('alpha', '\n## Skill\n\n- Path: `skills/alpha`\n- Path: `skills/beta`\n'), '## Skill accepts one Path.'],
  ['a Skill package without a path', piece('alpha', '\n## Skill\n\n- Package: `one`\n'), '## Skill requires one Path.'],
  // 24 Dec 2026 (test pass): the resource grammar's refusals had no test, so a check dropped from it left the suite green.
  ['prose in Resources', piece('alpha', '\n## Resources\n\nA database.\n'), '## Resources may contain only `json genesis-resource` fenced objects.'],
  ['prose beside a resource in Resources', resources(database()).replace('## Resources\n\n', '## Resources\n\nA database.\n\n'),
    '## Resources may contain only `json genesis-resource` fenced objects.'],
  ['a resource that is not JSON', resources('{"id": "database",'), /^A Stack resource is invalid JSON: /u],
  ['a resource with no preferred alternative', resources(database({ environmentAlternatives: [{ bindings: { url: 'DATABASE_URL' } }] })),
    'Stack resource database needs exactly one preferred environment alternative.'],
  ['a resource with two preferred alternatives', resources(database({ environmentAlternatives: [url, { ...url, bindings: { url: 'DB_URL' } }] })),
    'Stack resource database needs exactly one preferred environment alternative.'],
  ['a resource giving one name two meanings', resources(database({ environmentAlternatives: [{ ...url, bindings: { url: 'DB' } }, { bindings: { database: 'DB' } }] })),
    'Stack resource database assigns conflicting meanings to DB.'],
  ['a resource whose fixed bindings are no list', resources(database({ fixedBindings: 'url' })), 'Stack resource database has invalid fixed bindings.'],
  ['a resource fixing one binding twice', resources(database({ fixedBindings: ['url', 'url'] })), 'Stack resource database has invalid fixed bindings.'],
  ['two resources with one id', resources(database(), database()), '## Resources contains a duplicate resource id.'],
  ['a binding semantic that is not camelCase', resources(database({ environmentAlternatives: [{ ...url, bindings: { URL: 'DATABASE_URL' } }] })),
    'Stack resource database has invalid semantic environment bindings.'],
  ['a binding to no environment name', resources(database({ environmentAlternatives: [{ ...url, bindings: { url: '1DATABASE_URL' } }] })),
    'Stack resource database has invalid semantic environment bindings.'],
  ['two semantics bound to one name', resources(database({ environmentAlternatives: [{ ...url, bindings: { url: 'DB', host: 'DB' } }] })),
    'Stack resource database has invalid semantic environment bindings.'],
  ['an alternative with no bindings', resources(database({ environmentAlternatives: [{ ...url, bindings: {} }] })),
    'Stack resource database has an empty environment alternative.'],
  ['an alternative allowing an unbound semantic empty', resources(database({ environmentAlternatives: [{ ...url, allowEmpty: ['password'] }] })),
    'Stack resource database has an invalid environment alternative.'],
  ['an alternative binding an optional semantic', resources(database({ optionalBindings: { url: 'TEST_DATABASE_URL' } })),
    'Stack resource database has an invalid environment alternative.'],
]) {
  test(`a Stack piece with ${name} is refused`, () => {
    assert.throws(() => parseStackPieceSource(source, { expectedId: 'alpha', path: 'npm:refusal-stack:alpha' }), (error) => (
      error.code === 'STACK_PIECE_INVALID' && error.details.path === 'npm:refusal-stack:alpha'
      && (phrase instanceof RegExp ? phrase.test(error.message) : error.message === phrase)));
  });
}

test('a well-formed Stack piece resource parses, its defaults filled in', () => {
  assert.deepEqual(parseStackPieceSource(resources(database({ fixedBindings: ['url'] })), { expectedId: 'alpha' }).resources, [{
    id: 'database',
    kind: 'mysql',
    environmentAlternatives: [{ allowEmpty: [], bindings: { url: 'DATABASE_URL' }, preferred: true }],
    optionalBindings: {},
    fixedBindings: ['url'],
  }]);
});

test('a well-formed Stack piece with a Skill parses', () => {
  const parsed = parseStackPieceSource(piece('alpha', '\n## Skill\n\n- Package: `one`\n- Path: `skills/alpha`\n'), { expectedId: 'alpha' });
  assert.deepEqual(parsed.skill, { package: 'one', path: 'skills/alpha' });
});

// A prompt's Stack names each component without its prose, which reaches the prompt once elsewhere, and carries the
// project's own sections whole.
test('stackPromptContext names components without their prose and carries each project section', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs'],
    commands: ['- Verify `unit`: `npm` `test`'],
    sections: [{ name: 'Consumer notes', lines: ['- First note.', '- Second note.'] }],
  });
  const stack = await readStack(root);
  assert.ok(stack.guidance, 'the fixture component has guidance to leave out');
  const context = stackPromptContext(stack);
  for (const component of context.components) assert.deepEqual(Object.keys(component).sort(), ['description', 'id', 'requires']);
  assert.ok(!JSON.stringify(context).includes(stack.components[0].guidance), 'component guidance stays out of the Stack context');
  assert.deepEqual(context.verificationCommands.find(({ label }) => label === 'unit'), { label: 'unit', argv: ['npm', 'test'] });
  const notes = context.extensions.find(({ name }) => name === 'Consumer notes');
  assert.equal(notes.source, 'project');
  assert.match(notes.content, /- First note\.\n- Second note\./u);
});
