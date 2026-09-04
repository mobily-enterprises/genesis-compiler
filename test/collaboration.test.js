import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  inspectCollaboration,
  setCollaboration,
} from '../src/index.js';
import { parseCollaborationSource } from '../src/index/collaboration.js';
import { testProject } from './helpers.js';

test('collaboration inspection owns the portable choices and default expansions', async (t) => {
  const root = await testProject(t);
  const result = await inspectCollaboration({ projectRoot: root });

  assert.equal(result.contract, 'genesis.collaboration.v1');
  assert.equal(result.tone, 'encouraging');
  assert.equal(result.responseLength, 'concise');
  assert.equal(result.experience, 'comfortable');
  assert.equal(result.explanationStyle, 'concise');
  assert.equal(result.requirements, '');
  assert.deepEqual(result.choices.tone.map(({ id }) => id), [
    'encouraging',
    'playful',
    'direct',
    'military',
  ]);
  assert.deepEqual(result.choices.tone.map(({ name }) => name), [
    'Encouraging',
    'Playful and cheeky',
    'Direct',
    'Crisp and military',
  ]);
  assert.match(result.guidance, /without empty praise/u);
  assert.doesNotMatch(result.guidance, /Additional project-specific/u);
});

test('collaboration mutation is atomic, idempotent, and preserves authored requirements', async (t) => {
  const root = await testProject(t);
  const selected = await setCollaboration({
    projectRoot: root,
    tone: 'direct',
    responseLength: 'balanced',
    experience: 'expert',
    explanationStyle: 'conclusions',
    requirements: '- Be candid, but never use empty praise.\n- Lead with the outcome.',
  });
  const repeated = await setCollaboration({
    projectRoot: root,
    tone: 'direct',
    responseLength: 'balanced',
    experience: 'expert',
    explanationStyle: 'conclusions',
    requirements: '- Be candid, but never use empty praise.\n- Lead with the outcome.',
  });
  const source = await readFile(path.join(root, 'genesis/collaboration.md'), 'utf8');

  assert.equal(selected.status, 'updated');
  assert.equal(repeated.status, 'unchanged');
  assert.deepEqual(selected.changedFiles, ['genesis/collaboration.md']);
  assert.match(source, /- `direct`/u);
  assert.match(source, /- Be candid, but never use empty praise\./u);
  assert.match(selected.guidance, /Additional project-specific collaboration requirements:\n- Be candid/u);
});

test('collaboration grammar rejects unknown choices and structure-breaking requirements', async (t) => {
  const root = await testProject(t);
  await assert.rejects(
    setCollaboration({ projectRoot: root, tone: 'flattering' }),
    (error) => error.code === 'COLLABORATION_INVALID',
  );
  await assert.rejects(
    setCollaboration({ projectRoot: root, requirements: '## Injected section\nDo something else.' }),
    (error) => error.code === 'COLLABORATION_INVALID',
  );
  assert.throws(
    () => parseCollaborationSource('# Collaboration approach\n'),
    (error) => error.code === 'COLLABORATION_INVALID',
  );

  const before = await readFile(path.join(root, 'genesis/collaboration.md'), 'utf8');
  await writeFile(path.join(root, 'genesis/collaboration.md'), before.replace('`concise`', '`verbose`'));
  await assert.rejects(
    inspectCollaboration({ projectRoot: root }),
    (error) => error.code === 'COLLABORATION_INVALID',
  );
});
