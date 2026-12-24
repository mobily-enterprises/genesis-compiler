import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { runProcess } from '../src/index/process.js';

async function waitFor(check, timeoutMs = 2_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail('Timed out waiting for process state.');
}

function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error?.code === 'ESRCH') return false;
    throw error;
  }
}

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

test('timeouts terminate the finite command and its descendants', { skip: process.platform === 'win32' }, async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-process-timeout-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pidsPath = path.join(root, 'pids.json');
  const script = path.join(root, 'tree.mjs');
  await writeFile(script, `
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const descendant = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(pidsPath)}, JSON.stringify([process.pid, descendant.pid]));
setInterval(() => {}, 1000);
`);

  await assert.rejects(
    runProcess(process.execPath, [script], {
      cwd: root,
      terminationGraceMs: 50,
      timeoutMs: 2_000,
    }),
    (error) => error?.code === 'PROCESS_TIMEOUT',
  );
  const pids = JSON.parse(await readFile(pidsPath, 'utf8'));
  await waitFor(() => pids.every((pid) => !processExists(pid)));
});

test('AbortSignal cancels a finite command', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-process-abort-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const controller = new AbortController();
  const promise = runProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    cwd: root,
    signal: controller.signal,
    terminationGraceMs: 50,
  });
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(promise, (error) => error?.code === 'PROCESS_ABORTED');
});

test('a command whose output passes its limit is stopped and refused, naming the limit', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-process-limit-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const command = ['-e', 'process.stdout.write("x".repeat(64 * 1024))'];
  assert.equal((await runProcess(process.execPath, command, { cwd: root })).status, 0);
  await assert.rejects(
    runProcess(process.execPath, command, { cwd: root, maxBytes: 1024, code: 'LIMITED_EXEC_FAILED' }),
    (error) => error?.code === 'LIMITED_EXEC_FAILED' && error.details.cause === 'GENESIS_PROCESS_OUTPUT_LIMIT'
      && error.message.includes('exceeded its diagnostic output limit'),
  );
});
