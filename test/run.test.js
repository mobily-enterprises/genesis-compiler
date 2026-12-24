import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { TEST_FILES, TEST_TIMEOUT_MS, testArguments, testBudget } from './run.js';

const run = fileURLToPath(new URL('./run.js', import.meta.url));

// 24 Dec 2026: `npm test` named its folders in the package script, so `npm test -- <file>` ran every file as well, and
// it ran at Node's default concurrency with no per-test limit, against the Node.js piece's own rules.
test('the suite runs every test file of both packages only when no file is named', () => {
  const all = testArguments([], {}, 8);
  assert.deepEqual(all.slice(-2), ['test/*.test.js', 'packages/genesis-stack/test/*.test.js']);
  assert.deepEqual(TEST_FILES, ['test/*.test.js', 'packages/genesis-stack/test/*.test.js']);
  const named = testArguments(['--test-name-pattern=x', 'test/one.test.js'], {}, 8);
  assert.deepEqual(named.slice(-2), ['--test-name-pattern=x', 'test/one.test.js']);
  assert.ok(!named.some((argument) => TEST_FILES.includes(argument)), named.join(' '));
  assert.ok(named.includes(`--test-timeout=${TEST_TIMEOUT_MS}`));
  assert.equal(TEST_TIMEOUT_MS, 60_000);
});

test('the file concurrency is the host budget, else half the CPUs, at least 1', () => {
  assert.equal(testBudget({ V64_TEST_CONCURRENCY: '3' }, 16), 3);
  assert.equal(testBudget({}, 8), 4);
  assert.equal(testBudget({}, 1), 1);
  assert.equal(testBudget({ V64_TEST_CONCURRENCY: '0' }, 6), 3);
  assert.equal(testBudget({ V64_TEST_CONCURRENCY: 'many' }, 6), 3);
  assert.ok(testArguments([], { V64_TEST_CONCURRENCY: '5' }, 8).includes('--test-concurrency=5'));
});

test('a named file runs alone, a failed test fails the run, and the run ends with its slowest tests', async (t) => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'genesis-run-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'sample.test.js');
  await writeFile(file, "import test from 'node:test';\ntest('passes', () => {});\ntest('fails', () => { throw new Error('no'); });\n");
  const ran = await promisify(execFile)(process.execPath, [run, file], { cwd: folder, env: { PATH: process.env.PATH } })
    .then(() => ({ code: 0 }), (error) => error);
  assert.equal(ran.code, 1, ran.stderr);
  assert.match(ran.stdout, /^ℹ tests 2$/mu);
  assert.match(ran.stdout, /^ℹ fail 1$/mu);
  assert.match(ran.stdout, /\nSlowest tests:\n {2}\d+\.\d s {2}sample\.test\.js: (passes|fails)\n {2}\d+\.\d s {2}sample\.test\.js: (passes|fails)\n/u);
});
