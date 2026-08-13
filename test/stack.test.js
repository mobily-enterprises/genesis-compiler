import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { addCompanionStackPieces, readCompanionStack } from '../src/index/companion-stack.js';
import { preflightStackResources } from '../src/index/stack-preflight.js';
import { testProject } from './helpers.js';

test('stack add stores only ids and dependency closure', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  const result = await addCompanionStackPieces({ pieces: ['jskit-mysql'], projectRoot: root });
  assert.deepEqual(result.components, ['nodejs', 'jskit', 'mysql', 'jskit-mysql']);
  assert.equal(await readFile(path.join(root, 'genesis/stack.md'), 'utf8'), `# Stack

## Components
- \`nodejs\`
- \`jskit\`
- \`mysql\`
- \`jskit-mysql\`
`);
});

test('generic preflight evaluates component-declared alternatives without database code', async (t) => {
  const root = await testProject(t, { stack: ['nodejs', 'jskit', 'mysql', 'jskit-mysql'] });
  const stack = await readCompanionStack(root);
  const blocked = preflightStackResources({ environment: {}, resources: stack.resources });
  assert.equal(blocked.code, 'STACK_RESOURCE_MISSING');
  assert.deepEqual(blocked.details.alternatives, [
    'DATABASE_URL',
    'DB_CLIENT + DB_HOST + DB_PORT + DB_NAME + DB_USER + DB_PASSWORD',
  ]);
  assert.equal(preflightStackResources({
    environment: { DATABASE_URL: 'mysql://example.invalid/db' },
    resources: stack.resources,
  }), null);
  assert.equal(preflightStackResources({
    environment: {
      DB_CLIENT: 'mysql2', DB_HOST: 'localhost', DB_PORT: '3306', DB_NAME: 'notes',
      DB_USER: 'root', DB_PASSWORD: '',
    },
    resources: stack.resources,
  }), null);
});

test('project Verify commands replace component defaults', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs', 'jskit'],
    commands: ['- Verify `focused`: `node` `verify.js`'],
  });
  const stack = await readCompanionStack(root);
  assert.deepEqual(stack.commands, [{
    label: 'focused', argv: ['node', 'verify.js'],
  }]);
});

test('stack add removes retired construction commands and keeps Verify commands', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs'],
    commands: [
      '- Prepare `dependencies`: `npm` `install`',
      '- Develop `server`: `npm` `start`',
      '- Verify `tests`: `npm` `test`',
    ],
  });
  await addCompanionStackPieces({ pieces: ['nodejs'], projectRoot: root });
  const source = await readFile(path.join(root, 'genesis/stack.md'), 'utf8');
  assert.equal(source.includes('Prepare'), false);
  assert.equal(source.includes('Develop'), false);
  assert.match(source, /- Verify `tests`: `npm` `test`/u);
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
