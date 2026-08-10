import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { definePromptRunner } from '../src/index.js';

const INPUT_IDENTITY = `sha256:${'a'.repeat(64)}`;

test('definePromptRunner exposes one frozen synchronous framework handoff', async () => {
  const events = [];
  let observed;
  const runner = definePromptRunner(async (handoff) => {
    observed = handoff;
    assert.equal(Object.isFrozen(handoff), true);
    assert.equal(Object.isFrozen(handoff.availableBounds), true);
    return {
      result: { schemaVersion: 1, files: [] },
      sessionId: 'framework-session',
      usage: { input_tokens: 12, output_tokens: 3 },
    };
  });
  const returned = await runner(Object.freeze({
    workspaceRoot: '/tmp/genesis-framework-candidate',
    prompt: 'Return one complete Program.',
    mode: 'AUTHOR_PROGRAM',
    outputSchemaPath: 'schema/result.json',
    resultPath: 'output/result.json',
    turn: 1,
    sessionId: null,
    inputIdentity: INPUT_IDENTITY,
    availableBounds: Object.freeze({
      jsonlBytes: 2_048,
      modelMilliseconds: 10_000,
    }),
    allowedOutputPaths: Object.freeze(['output/result.json']),
    onEvent: async (event) => events.push(event),
  }));

  assert.deepEqual(Object.keys(observed), [
    'workspaceRoot',
    'prompt',
    'mode',
    'outputSchemaPath',
    'resultPath',
    'turn',
    'sessionId',
    'inputIdentity',
    'availableBounds',
    'allowedOutputPaths',
  ]);
  assert.equal(
    observed.outputSchemaPath,
    path.resolve('/tmp/genesis-framework-candidate/schema/result.json'),
  );
  assert.equal(
    observed.resultPath,
    path.resolve('/tmp/genesis-framework-candidate/output/result.json'),
  );
  assert.deepEqual(observed.allowedOutputPaths, [
    path.resolve('/tmp/genesis-framework-candidate/output/result.json'),
  ]);
  assert.deepEqual(observed.availableBounds, {
    jsonlBytes: 2_048,
    modelMilliseconds: 10_000,
  });
  assert.deepEqual(returned, { schemaVersion: 1, files: [] });
  assert.deepEqual(returned.runner, { sessionId: 'framework-session' });
  assert.deepEqual(events.map(({ code, details }) => ({ code, details })), [{
    code: 'CODEX_TURN_COMPLETED',
    details: {
      mode: 'AUTHOR_PROGRAM',
      usage: { input_tokens: 12, output_tokens: 3 },
    },
  }]);
});

test('definePromptRunner rejects malformed handlers and completions', async () => {
  assert.throws(
    () => definePromptRunner(null),
    (error) => error.code === 'PROMPT_RUNNER_INVALID',
  );
  const runner = definePromptRunner(async () => ({ result: {}, sessionId: '' }));
  await assert.rejects(
    runner({
      workspaceRoot: '/tmp/genesis-framework-candidate',
      prompt: 'Return a result.',
      mode: 'REALIZE_PROJECT',
      outputSchemaPath: '/tmp/result.schema.json',
      resultPath: '/tmp/result.json',
      turn: 1,
      sessionId: null,
      inputIdentity: INPUT_IDENTITY,
      availableBounds: { jsonlBytes: 1, modelMilliseconds: 1 },
    }),
    (error) => error.code === 'PROMPT_RUNNER_INVALID',
  );

  const mustNotRun = definePromptRunner(async () => assert.fail('invalid bounds must fail first'));
  for (const availableBounds of [
    { jsonlBytes: 1 },
    { jsonlBytes: 1, modelMilliseconds: 1, toolResultBytes: 1 },
  ]) {
    await assert.rejects(
      mustNotRun({
        workspaceRoot: '/tmp/genesis-framework-candidate',
        prompt: 'Return a result.',
        mode: 'REALIZE_PROJECT',
        outputSchemaPath: '/tmp/result.schema.json',
        resultPath: '/tmp/result.json',
        turn: 1,
        sessionId: null,
        inputIdentity: INPUT_IDENTITY,
        availableBounds,
      }),
      (error) => error.code === 'PROMPT_RUNNER_INVALID',
    );
  }
});
