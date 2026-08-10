import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  compareText,
  countOccurrences,
  createProgressEmitter,
  deepFreeze,
  isNonArrayObject,
  materializeGeneratedFile,
} from '../src/index/utils.js';

test('shared value helpers preserve their small exact contracts', () => {
  assert.deepEqual(['z', 'a', 'm'].sort(compareText), ['a', 'm', 'z']);
  assert.equal(countOccurrences('aaaa', 'aa'), 2);
  assert.equal(countOccurrences('anything', ''), 0);
  assert.equal(isNonArrayObject({}), true);
  assert.equal(isNonArrayObject([]), false);
  assert.equal(isNonArrayObject(null), false);

  const bytes = new Uint8Array([1, 2]);
  const value = deepFreeze({ child: [{ value: 1 }], bytes });
  assert.equal(Object.isFrozen(value), true);
  assert.equal(Object.isFrozen(value.child), true);
  assert.equal(Object.isFrozen(value.child[0]), true);
  assert.equal(Object.isFrozen(bytes), false);
});

test('shared progress emitters preserve frozen and mutable event forms', async () => {
  const events = [];
  await createProgressEmitter('test.frozen', { freeze: true })(
    (event) => events.push(event),
    'STARTED',
    'Started.',
    { attempt: 1 },
  );
  await createProgressEmitter('test.mutable')(
    (event) => events.push(event),
    'FINISHED',
    'Finished.',
  );

  assert.deepEqual(events.map(({ type, code }) => ({ type, code })), [
    { type: 'test.frozen', code: 'STARTED' },
    { type: 'test.mutable', code: 'FINISHED' },
  ]);
  assert.equal(Object.isFrozen(events[0]), true);
  assert.equal(Object.isFrozen(events[0].details), true);
  assert.equal(Object.isFrozen(events[1]), false);
});

test('shared generated-file materialization creates parents, bytes, and mode', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-utils-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  await materializeGeneratedFile(root, {
    relative: 'nested/generated.txt',
    content: 'generated\n',
    mode: 0o755,
  });

  const generated = path.join(root, 'nested/generated.txt');
  assert.equal(await fs.readFile(generated, 'utf8'), 'generated\n');
  assert.equal((await fs.stat(generated)).mode & 0o777, 0o755);
});
