import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { gitOrEmpty, runGitText, runProcess } from '../src/index/process.js';
import { initGitRepository } from './helpers.js';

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

test('a signal aborted before the command starts cancels it, even one that would succeed', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-process-preaborted-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await assert.rejects(
    runProcess(process.execPath, ['-e', ''], { cwd: root, signal: AbortSignal.abort(), terminationGraceMs: 50 }),
    (error) => error?.code === 'PROCESS_ABORTED',
  );
});

test('a failed command\'s diagnostic output keeps its head and its tail, within the limit', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-process-diagnostic-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const error = await runProcess(process.execPath, [
    '-e', 'process.stdout.write("short"); process.stderr.write("a".repeat(10000) + "b".repeat(10000)); process.exit(1)',
  ], { cwd: root }).catch((caught) => caught);
  assert.equal(error.code, 'PROCESS_EXEC_FAILED');
  assert.equal(error.details.status, 1);
  assert.equal(error.details.stdout, 'short');
  const marker = '\n... diagnostic output omitted ...\n';
  const head = Math.floor((16_384 - marker.length) / 2);
  assert.equal(error.details.stderr, `${'a'.repeat(head)}${marker}${'b'.repeat(16_384 - marker.length - head)}`);
});

test('Git commands ignore the Git environment and global configuration they inherit', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-process-git-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const [own, other] = ['own', 'other'].map((name) => path.join(root, name));
  for (const repository of [own, other]) {
    await mkdir(repository);
    await initGitRepository(repository);
  }
  const globalConfig = path.join(root, 'global.gitconfig');
  await writeFile(globalConfig, '[genesis]\n\tprobe = leaked\n');
  const names = ['GIT_DIR', 'GIT_CONFIG_GLOBAL'];
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  Object.assign(process.env, { GIT_DIR: path.join(other, '.git'), GIT_CONFIG_GLOBAL: globalConfig });
  assert.equal(await runGitText(own, ['rev-parse', '--absolute-git-dir']), path.join(await realpath(own), '.git'));
  assert.equal(await gitOrEmpty(own, ['config', '--get', 'genesis.probe']), '');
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
