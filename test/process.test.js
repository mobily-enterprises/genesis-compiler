import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { runProcess } from '../src/index/process.js';

test('processes without input receive EOF instead of inheriting an open pipe', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-process-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const script = path.join(root, 'stdin.mjs');
  await writeFile(script, `
let ended = false;
const timeout = setTimeout(() => {
  if (!ended) {
    process.stderr.write('stdin remained open');
    process.exit(2);
  }
}, 250);
process.stdin.resume();
process.stdin.once('end', () => {
  ended = true;
  clearTimeout(timeout);
  process.stdout.write('stdin closed');
});
`);

  const result = await runProcess(process.execPath, [script], { cwd: root });

  assert.equal(result.status, 0);
  assert.equal(result.stdout.toString('utf8'), 'stdin closed');
});
