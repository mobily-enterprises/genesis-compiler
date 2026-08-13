import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { testProject } from './helpers.js';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../bin/genesis.js', import.meta.url));

test('CLI exposes only the small local companion command set', async () => {
  const { stdout } = await exec(process.execPath, [cli, '--help']);
  for (const command of ['blueprint init', 'stack add', 'realize', 'program', 'check', 'sway', 'interrupt']) {
    assert.match(stdout, new RegExp(command.replace(' ', '\\s+'), 'u'));
  }
  for (const retired of ['convert', 'sync', 'rebind', 'stack init', 'genesis next', '--write', '--in-place']) {
    assert.equal(stdout.includes(retired), false, retired);
  }
  assert.match(stdout, /local Git worktree/u);
});

test('missing Stack resource blocks in CLI before Codex starts', async (t) => {
  const root = await testProject(t, { stack: ['nodejs', 'jskit', 'mysql', 'jskit-mysql'] });
  const env = { ...process.env };
  for (const name of ['DATABASE_URL', 'DB_CLIENT', 'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) delete env[name];
  const result = await exec(process.execPath, [cli, 'realize', '--project-root', root, '--json'], {
    env,
  }).catch((error) => error);
  assert.equal(result.code, 2);
  const value = JSON.parse(result.stdout);
  assert.equal(value.phase, 'preflight');
  assert.equal(Object.hasOwn(value, 'applied'), false);
  assert.match(value.summary, /DATABASE_URL OR DB_CLIENT/u);
  await assert.rejects(readFile(path.join(root, '.genesis/run.json'), 'utf8'));
});

test('CLI rejects session reuse without an addressable shared app-server', async (t) => {
  const root = await testProject(t);
  const result = await exec(process.execPath, [
    cli, 'program', '--project-root', root, '--codex-session', 'thread-one', '--json',
  ]).catch((error) => error);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /requires --codex-app-server/u);
});
