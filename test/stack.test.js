import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { addStackPieces, readStack } from '../src/index/stack.js';
import { missingStackResources } from '../src/index/stack-preflight.js';
import { testProject } from './helpers.js';

test('stack add stores only ids and dependency closure', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  const result = await addStackPieces({ pieces: ['jskit-mysql'], projectRoot: root });
  assert.deepEqual(result.components, ['nodejs', 'jskit', 'mysql', 'jskit-mysql']);
  assert.equal(await readFile(path.join(root, 'genesis/stack.md'), 'utf8'), `# Stack

## Components
- \`nodejs\`
- \`jskit\`
- \`mysql\`
- \`jskit-mysql\`
`);
});

test('an initialized Stack may intentionally select no technology', async (t) => {
  const root = await testProject(t, { stack: [] });
  const stack = await readStack(root);
  assert.deepEqual(stack.components, []);
  assert.deepEqual(stack.commands, []);
  assert.equal(stack.deslop, '');
});

test('common language Stack pieces select shared structural indexers', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs', 'python', 'java', 'csharp', 'cpp', 'php', 'go', 'rust', 'ruby', 'kotlin', 'shell'],
  });
  const stack = await readStack(root);
  assert.deepEqual(stack.components.map(({ id }) => id), [
    'nodejs', 'python', 'java', 'csharp', 'cpp', 'php', 'go', 'rust', 'ruby', 'kotlin', 'shell',
  ]);
  assert.deepEqual(stack.components.flatMap(({ indexers }) => indexers), [
    'javascript', 'python', 'java', 'csharp', 'cpp', 'php', 'go', 'rust', 'ruby', 'kotlin', 'shell',
  ]);
});

test('generic preflight evaluates component-declared alternatives without database code', async (t) => {
  const root = await testProject(t, { stack: ['nodejs', 'jskit', 'mysql', 'jskit-mysql'] });
  const stack = await readStack(root);
  const [blocked] = missingStackResources({ environment: {}, resources: stack.resources });
  assert.equal(blocked.code, 'STACK_RESOURCE_MISSING');
  assert.deepEqual(blocked.details.alternatives, [
    'DATABASE_URL',
    'DB_CLIENT + DB_HOST + DB_PORT + DB_NAME + DB_USER + DB_PASSWORD',
  ]);
  assert.deepEqual(missingStackResources({
    environment: { DATABASE_URL: 'mysql://example.invalid/db' },
    resources: stack.resources,
  }), []);
  assert.deepEqual(missingStackResources({
    environment: {
      DB_CLIENT: 'mysql2', DB_HOST: 'localhost', DB_PORT: '3306', DB_NAME: 'notes',
      DB_USER: 'root', DB_PASSWORD: '',
    },
    resources: stack.resources,
  }), []);
});

test('project Verify commands replace component defaults', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs', 'jskit'],
    commands: ['- Verify `focused`: `node` `verify.js`'],
  });
  const stack = await readStack(root);
  assert.deepEqual(stack.commands, [{
    label: 'focused', argv: ['node', 'verify.js'],
  }]);
});

test('matching project Stack files add to or override Description and Deslop', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  const original = await readStack(root);
  await mkdir(path.join(root, 'genesis/stack'), { recursive: true });
  await writeFile(path.join(root, 'genesis/stack/nodejs.md'), `# Stack customization: nodejs

## Add

### Description

Project-specific Node context.

### Deslop

- Preserve the project's command registry.

## Override

### Description

Node.js as this project actually uses it.

### Deslop

- Keep project process ownership explicit.
`);

  const stack = await readStack(root);
  const [nodejs] = stack.components;
  assert.equal(nodejs.description, 'Node.js as this project actually uses it.\n\nProject-specific Node context.');
  assert.equal(nodejs.deslop, [
    '- Keep project process ownership explicit.',
    '- Preserve the project\'s command registry.',
  ].join('\n\n'));
  assert.doesNotMatch(nodejs.deslop, /single-consumer helpers/u);
  assert.equal(
    stack.identityHash,
    original.identityHash,
    'explanatory and cleanup guidance does not stale concrete verification evidence',
  );
});

test('project Stack customization must match the selected component', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  await mkdir(path.join(root, 'genesis/stack'), { recursive: true });
  await writeFile(path.join(root, 'genesis/stack/nodejs.md'), `# Stack customization: mysql

## Add

### Deslop

- This does not belong to Node.js.
`);
  await assert.rejects(
    readStack(root),
    (error) => error.code === 'STACK_PIECE_INVALID' && /must be nodejs/u.test(error.message),
  );
});

test('project Stack customization rejects malformed title-like headings', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  await mkdir(path.join(root, 'genesis/stack'), { recursive: true });
  await writeFile(path.join(root, 'genesis/stack/nodejs.md'), `# Stack customization: nodejs
# Stack customization: NOT-AN-ID

## Add

### Description

Project-specific Node context.
`);
  await assert.rejects(
    readStack(root),
    (error) => error.code === 'STACK_PIECE_INVALID' && /Unknown customization heading/u.test(error.message),
  );
});

test('retired construction commands are rejected instead of silently migrated', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs'],
    commands: [
      '- Prepare `dependencies`: `npm` `install`',
      '- Develop `server`: `npm` `start`',
      '- Verify `tests`: `npm` `test`',
    ],
    syncSkills: false,
  });
  await assert.rejects(
    addStackPieces({ pieces: ['nodejs'], projectRoot: root }),
    (error) => error.code === 'STACK_COMMANDS_INVALID',
  );
});

test('malformed generic resource declarations fail as Stack data', async () => {
  const source = `# Stack piece: broken

## Description

Broken resource.

## Requires

- Nothing.

## Resources

\`\`\`json genesis-resource
{"id":"database","environmentAlternatives":[{"allowEmpty":[]}]}
\`\`\`

## Deslop

- Keep it small.
`;
  const { parseStackPieceSource } = await import('../src/index/stack-piece.js');
  assert.throws(
    () => parseStackPieceSource(source),
    (error) => error.code === 'STACK_PIECE_INVALID',
  );
});
