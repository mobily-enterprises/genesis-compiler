import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';

import { createStdinSteering } from '../src/index/stdin-steering.js';

async function eventually(predicate) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  assert.fail('Timed out waiting for stdin steering.');
}

function observedResult(results, code) {
  return results.find((result) => result.code === code);
}

function runHandle(id, steered) {
  const completion = Promise.withResolvers();
  return {
    completion,
    run: {
      state: { steerable: true, turnId: `turn-${id}` },
      steer: async (text) => {
        steered.push({ id, text });
        return { runId: `run-${id}`, turnId: `turn-${id}` };
      },
      result: completion.promise,
    },
  };
}

test('newline-delimited stdin steers the exact active run and reports acceptance', async () => {
  const input = new PassThrough();
  const results = [];
  const steered = [];
  const steering = createStdinSteering({ input, onResult: (value) => results.push(value) });
  const first = runHandle('first', steered);
  steering.onRun(first.run);

  input.write('Use the JSKIT CRUD generators.\n');
  await eventually(() => results.length === 1);
  assert.deepEqual(steered, [{ id: 'first', text: 'Use the JSKIT CRUD generators.' }]);
  assert.equal(results[0].status, 'accepted');
  assert.equal(results[0].code, 'GENESIS_STDIN_STEERING_ACCEPTED');

  first.completion.resolve({ status: 'completed' });
  await first.run.result;
  await steering.close();
});

test('queued stdin cannot spill into a successor run', async () => {
  const input = new PassThrough();
  const results = [];
  const steered = [];
  const steering = createStdinSteering({ input, onResult: (value) => results.push(value) });
  const first = runHandle('first', steered);
  const second = runHandle('second', steered);
  steering.onRun(first.run);
  first.run.steer = async (text) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    steered.push({ id: 'first', text });
    return { runId: 'run-first', turnId: 'turn-first' };
  };

  input.write('first message\nsecond queued message\n');
  steering.onRun(second.run);
  await eventually(() => results.length === 2);
  assert.deepEqual(steered, [
    { id: 'first', text: 'first message' },
    { id: 'first', text: 'second queued message' },
  ]);

  first.completion.resolve({ status: 'completed' });
  second.completion.resolve({ status: 'completed' });
  await steering.close();
});

test('stdin without an active steerable turn is rejected and oversized input is bounded', async () => {
  const input = new PassThrough();
  const results = [];
  const steering = createStdinSteering({ input, onResult: (value) => results.push(value) });

  input.write('too early\n');
  input.write('x'.repeat((16 * 1024) + 1));
  input.write('this suffix must also be discarded\n');
  await eventually(() => results.length === 2);
  assert.equal(observedResult(results, 'CODEX_APP_SERVER_NOT_STEERABLE')?.status, 'rejected');
  assert.equal(observedResult(results, 'GENESIS_SWAY_INVALID')?.status, 'rejected');
  assert.equal(results.length, 2, 'the oversized line suffix was not treated as guidance');
  await steering.close();
});
