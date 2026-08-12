import assert from 'node:assert/strict';
import test from 'node:test';

import { statusFile, synchronizeFile as synchronizeFilePublic } from '../src/index.js';
import { checkpointVerifiedRealization } from '../src/index/sync.js';
import {
  GREETING_PROGRAM,
  createGitProject,
  noChangeDeslopRunner,
} from './oracle-helpers.js';

function synchronizeFile(options) {
  return synchronizeFilePublic({ deslopRunner: noChangeDeslopRunner, ...options });
}

test('verified whole-realization checkpointing records accepted pairs without AI', async (t) => {
  const root = await createGitProject(t, {
    'genesis/src/greet.js.md': GREETING_PROGRAM,
    'src/greet.js': 'export function greet(name) { return `Hello, ${name}!`; }\n',
  }, { exports: './src/greet.js' });

  const checkpointed = await checkpointVerifiedRealization({
    projectRoot: root,
    programPaths: ['genesis/src/greet.js.md'],
  });
  assert.deepEqual(checkpointed.programPaths, ['genesis/src/greet.js.md']);
  assert.match(checkpointed.checkpoint, /^[0-9a-f]{40}$/u);

  const status = await statusFile({
    inputPath: 'genesis/src/greet.js.md',
    projectRoot: root,
  });
  assert.equal(status.mode, 'NO_CHANGE');
  assert.equal(status.reconciled, true);

  const converged = await synchronizeFile({
    inputPath: 'genesis/src/greet.js.md',
    projectRoot: root,
    runner: async () => {
      throw new Error('Verified realization checkpointing invoked AI.');
    },
  });
  assert.equal(converged.mode, 'NO_CHANGE');
  assert.equal(converged.status, 'unchanged');
});

test('verified whole-realization checkpointing rejects duplicate or empty modules', async (t) => {
  const root = await createGitProject(t, {
    'genesis/src/greet.js.md': GREETING_PROGRAM,
    'src/greet.js': 'export function greet(name) { return `Hello, ${name}!`; }\n',
  }, { exports: './src/greet.js' });

  for (const programPaths of [
    [],
    ['genesis/src/greet.js.md', 'genesis/src/greet.js.md'],
  ]) {
    await assert.rejects(
      checkpointVerifiedRealization({ projectRoot: root, programPaths }),
      (error) => error.code === 'REALIZATION_CHECKPOINT_INVALID',
    );
  }
});
