import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  generatePrompt,
  inspectCollaboration,
  projectSessionContext,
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
  assert.match(result.guidance, /Apply the configured tone, response length, assumed experience, and explanation style/u);
  assert.match(result.guidance, /including progress updates and final responses/u);
  assert.match(result.guidance, /Match technical depth and terminology to the configured experience level/u);
  assert.match(result.guidance, /Do not announce that you are following project, UI, Stack, or Agent Skill guidance/u);
  assert.match(result.guidance, /unsolicited assurances about unrelated behavior staying unchanged/u);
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
  assert.match(selected.guidance, /including progress updates and final responses/u);
  assert.match(selected.guidance, /Be direct, calm, and matter-of-fact/u);
  assert.match(selected.guidance, /Use a balanced amount of detail/u);
  assert.match(selected.guidance, /Assume the user is an expert/u);
  assert.match(selected.guidance, /Lead with conclusions and omit rationale/u);
  assert.doesNotMatch(selected.guidance, /Be warm, encouraging|Keep responses concise/u);
});

test('configured technical depth reaches both session guidance and standalone prompts', async (t) => {
  const root = await testProject(t, { stack: [] });
  const levels = [
    ['beginner', 'Assume the user is new to software development'],
    ['comfortable', 'Assume the user is comfortable with ordinary software concepts'],
    ['expert', 'Assume the user is an expert'],
  ];
  for (const [experience, expected] of levels) {
    await setCollaboration({ projectRoot: root, experience });
    const session = await projectSessionContext({ projectRoot: root });
    const prompt = await generatePrompt({ projectRoot: root });
    for (const output of [session.output, prompt.prompt]) {
      assert.ok(output.includes(expected));
      assert.match(output, /Match technical depth and terminology to the configured experience level/u);
      assert.match(output, /including progress updates and final responses/u);
      for (const [other, guidance] of levels) {
        if (other !== experience) assert.equal(output.includes(guidance), false);
      }
    }
  }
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
