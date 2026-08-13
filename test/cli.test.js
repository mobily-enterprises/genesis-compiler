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

test('CLI exposes prompt generation and deterministic project operations', async () => {
  const { stdout } = await exec(process.execPath, [cli, '--help']);
  for (const command of ['blueprint init', 'stack add', 'prompt', 'verify', 'check']) {
    assert.match(stdout, new RegExp(command.replace(' ', '\\s+'), 'u'));
  }
  assert.match(stdout, /never starts or manages an AI agent/u);
});

test('CLI prints a directly usable prompt and accepts an improvement request', async (t) => {
  const root = await testProject(t, { blueprint: 'People can keep notes.' });
  const { stdout } = await exec(process.execPath, [
    cli, 'prompt', '--project-root', root, 'Add title filtering.',
  ]);
  assert.match(stdout, /^You are implementing/u);
  assert.match(stdout, /Add title filtering\./u);
  assert.match(stdout, /People can keep notes\./u);
});

test('missing Stack resources remain visible in prompts and block only verification', async (t) => {
  const root = await testProject(t, { stack: ['nodejs', 'jskit', 'mysql', 'jskit-mysql'] });
  const env = { ...process.env };
  for (const name of ['DATABASE_URL', 'DB_CLIENT', 'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) delete env[name];

  const prompt = await exec(process.execPath, [cli, 'prompt', '--project-root', root, '--json'], { env });
  const promptResult = JSON.parse(prompt.stdout);
  assert.equal(promptResult.status, 'ready');
  assert.equal(promptResult.warnings[0].code, 'STACK_RESOURCE_MISSING');

  const verification = await exec(process.execPath, [cli, 'verify', '--project-root', root, '--json'], { env })
    .catch((error) => error);
  assert.equal(verification.code, 2);
  assert.equal(JSON.parse(verification.stdout).status, 'blocked');
  await assert.rejects(readFile(path.join(root, '.genesis/verification.json'), 'utf8'));
});

test('CLI verify runs declared commands and records passing evidence', async (t) => {
  const root = await testProject(t, {
    commands: ['- Verify `focused`: `node` `-e` `process.exit(0)`'],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  const { stdout, stderr } = await exec(process.execPath, [
    cli, 'verify', '--project-root', root,
  ]);
  assert.match(stderr, /Verifying: focused/u);
  assert.match(stdout, /verify: passed/u);
  const evidence = JSON.parse(await readFile(path.join(root, '.genesis/verification.json'), 'utf8'));
  assert.equal(evidence.commands[0].label, 'focused');
});
