import assert from 'node:assert/strict';
import test from 'node:test';

import {
  inspectProjectActiveRun,
  interruptProjectActiveRun,
  publishProjectAppServerRun,
  swayProjectActiveRun,
} from '../src/index/active-run-control.js';
import { testProject } from './helpers.js';

function fakeRun() {
  const completion = Promise.withResolvers();
  const guidance = [];
  let state = Object.freeze({
    runId: 'genesis-active-test', phase: 'build', status: 'active',
    threadId: 'thread-one', turnId: 'turn-one', steerable: true, transportMode: 'shared',
  });
  return {
    completion,
    guidance,
    run: {
      runId: state.runId,
      phase: state.phase,
      get state() { return state; },
      onState(listener) { listener(state); return () => {}; },
      result: completion.promise,
      async steer(text) { guidance.push(text); return { runId: state.runId, threadId: state.threadId, turnId: state.turnId }; },
      async interrupt() {
        const accepted = { runId: state.runId, threadId: state.threadId, turnId: state.turnId };
        state = Object.freeze({ ...state, status: 'interrupting', steerable: false });
        return accepted;
      },
    },
  };
}

test('external control is project-scoped and targets its exact active turn', async (t) => {
  const root = await testProject(t);
  const other = await testProject(t);
  const fake = fakeRun();
  const published = await publishProjectAppServerRun({ projectRoot: root, run: fake.run });
  assert.equal((await inspectProjectActiveRun({ projectRoot: root })).state.turnId, 'turn-one');
  await assert.rejects(
    inspectProjectActiveRun({ projectRoot: other }),
    (error) => error.code === 'GENESIS_ACTIVE_RUN_NOT_FOUND',
  );
  await swayProjectActiveRun({ projectRoot: root, text: 'Use the framework generator.' });
  assert.deepEqual(fake.guidance, ['Use the framework generator.']);
  const interrupted = await interruptProjectActiveRun({ projectRoot: root });
  assert.equal(interrupted.accepted.turnId, 'turn-one');
  fake.completion.resolve({ status: 'done' });
  await published.result;
  await assert.rejects(
    inspectProjectActiveRun({ projectRoot: root }),
    (error) => error.code === 'GENESIS_ACTIVE_RUN_NOT_FOUND',
  );
});

test('only one active model run exists per project', async (t) => {
  const root = await testProject(t);
  const first = fakeRun();
  const second = fakeRun();
  const published = await publishProjectAppServerRun({ projectRoot: root, run: first.run });
  await assert.rejects(
    publishProjectAppServerRun({ projectRoot: root, run: second.run }),
    (error) => error.code === 'GENESIS_ACTIVE_RUN_EXISTS',
  );
  first.completion.resolve({ status: 'done' });
  await published.result;
});
