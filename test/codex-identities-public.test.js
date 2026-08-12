import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isCodexThreadId,
  isGenesisRunId,
} from '../src/index/codex-identities.js';

test('Codex and Genesis execution identities have one shared bounded grammar', () => {
  assert.equal(isCodexThreadId('019abc-thread_id'), true);
  assert.equal(isCodexThreadId('a'.repeat(256)), true);
  assert.equal(isCodexThreadId(''), false);
  assert.equal(isCodexThreadId('a'.repeat(257)), false);
  assert.equal(isCodexThreadId('thread.id'), false);
  assert.equal(isCodexThreadId(null), false);

  assert.equal(isGenesisRunId('genesis-active-run-1'), true);
  assert.equal(isGenesisRunId(`genesis-${'a'.repeat(256)}`), true);
  assert.equal(isGenesisRunId('active-run-1'), false);
  assert.equal(isGenesisRunId('genesis-active_run'), false);
  assert.equal(isGenesisRunId(`genesis-${'a'.repeat(257)}`), false);
  assert.equal(isGenesisRunId(null), false);
});
