import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { testProject } from './helpers.js';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../bin/genesis.js', import.meta.url));

test('CLI exposes prompt generation and deterministic project operations', async () => {
  const { stdout } = await exec(process.execPath, [cli, '--help']);
  for (const command of ['genesis init', 'genesis adopt', 'codex install', 'stack add', 'context', 'index', 'inspect', 'prepare', 'prompt', 'verify', 'check']) {
    assert.match(stdout, new RegExp(command.replace(' ', '\\s+'), 'u'));
  }
  assert.match(stdout, /never starts or manages an AI agent/u);
  assert.match(stdout, /start\|adopt\|work\|deslop/u);
  assert.match(stdout, /blueprint\|describe\|review/u);
});

test('CLI exposes portable Stack inspectors without executing host-owned behavior', async (t) => {
  const root = await testProject(t, {
    environmentDefaults: ['- Default `CATALOG_DRIVER`: `native`'],
    workspaceSetup: ['- Prepare `Compile` with `cpp`: `cmake` `--build` `build`'],
    launch: [
      '### Target `catalog`: Run catalogue server',
      '',
      '- Default.',
      '- Preferred port: `8080`',
      '- Ready when: `GET` `/health` returns `204`',
      '- Runtimes: `cpp`',
      '- Serve `Start`: `build/catalog-server` `--host` `{host}` `--port` `{port}`',
    ],
    deployment: [
      '- Workdir: `.`',
      '- Runtimes: `cpp`',
      '- Ready when: `GET` `/health` returns `204`',
      '- Serve `Start`: `build/catalog-server`',
    ],
  });

  const expected = {
    workspace: ['ready', 'Compile'],
    environment: ['ready', 'CATALOG_DRIVER'],
    launch: ['ready', 'catalog-server'],
    deployment: ['ready', 'catalog-server'],
  };
  for (const [inspection, [status, evidence]] of Object.entries(expected)) {
    const result = await exec(process.execPath, [
      cli, 'inspect', inspection, '--project-root', root, '--json',
    ]);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.inspection, inspection);
    assert.equal(parsed.status, status);
    assert.match(result.stdout, new RegExp(evidence, 'u'));
  }
  await assert.rejects(readFile(path.join(root, 'prepared.txt'), 'utf8'));
});

test('CLI lists a project-recorded Stack catalog without host flags', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  const { stdout } = await exec(process.execPath, [
    cli, 'stack', 'list', '--project-root', root, '--json',
  ]);
  const result = JSON.parse(stdout);

  assert.equal(result.status, 'ok');
  assert.equal(result.pieces.length, 17);
  assert.equal(result.pieces.some(({ id }) => id === 'cpp'), true);
  assert.equal(result.pieces.some(({ id }) => id === 'jskit'), true);
  assert.equal(result.pieces.some(({ id }) => id === 'java'), true);
});

test('CLI prepares a workspace from the exact Stack recipe', async (t) => {
  const root = await testProject(t, {
    workspaceSetup: [
      '- Prepare `Record setup` with `nodejs`: `node` `scripts/record-setup.mjs`',
    ],
    files: {
      'scripts/record-setup.mjs': "import { writeFile } from 'node:fs/promises';\nawait writeFile('prepared.txt', process.env.GENESIS_PREPARE_PROOF || 'missing');\n",
    },
  });
  const { stdout, stderr } = await exec(process.execPath, [
    cli, 'prepare', '--project-root', root,
  ], {
    env: { ...process.env, GENESIS_PREPARE_PROOF: 'ready' },
  });

  assert.match(stderr, /Preparing: Record setup\./u);
  assert.match(stdout, /Prepared the workspace with 1 command\./u);
  assert.match(stdout, /Record setup: node scripts\/record-setup\.mjs/u);
  assert.match(stdout, /prepare: passed/u);
  assert.equal(await readFile(path.join(root, 'prepared.txt'), 'utf8'), 'ready');
});

test('CLI writes both City projections and queries existing functions', async (t) => {
  const root = await testProject(t, {
    files: { 'src/notes.js': 'export function listNotes() {}\nfunction normalizeNote() {}\n' },
  });

  const { stdout } = await exec(process.execPath, [
    cli, 'index', '--project-root', root, 'normalize',
  ]);

  assert.match(stdout, /Indexed 2 functions in 1 file/u);
  assert.match(stdout, /Machine City: \.genesis\/machine-city\.json/u);
  assert.match(stdout, /Program City: \.genesis\/program-city\.json/u);
  assert.match(stdout, /internal normalizeNote\(\) — src\/notes\.js:2/u);
  assert.equal(JSON.parse(await readFile(path.join(root, '.genesis/machine-city.json'), 'utf8')).functions.length, 2);
});

test('CLI adopt initializes an existing project and returns its operational adoption prompt', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-adopt-cli-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await exec('git', ['init', '--quiet'], { cwd: root });
  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'src/notes.js'), 'export function listNotes() { return []; }\n');

  const { stdout } = await exec(process.execPath, [
    cli, 'adopt', '--project-root', root, 'This is a personal notes application.',
  ]);

  assert.match(stdout, /^Adopted Genesis in this existing project\./u);
  assert.match(stdout, /Follow the generated adoption prompt now/u);
  assert.match(stdout, /This is a personal notes application\./u);
  assert.match(stdout, /Import the codebase's factual\s+product and operational contracts/u);
  assert.match(stdout, /genesis prompt --task adopt/u);
  assert.match(stdout, /application-owned Preview identity helper/u);
  assert.match(stdout, /Do not install dependencies, prepare a database/u);
  assert.equal(await readFile(path.join(root, 'src/notes.js'), 'utf8'), 'export function listNotes() { return []; }\n');
  assert.equal(await readFile(path.join(root, 'genesis/blueprint.md'), 'utf8'), '# Blueprint\n\n');
});

test('CLI prints a directly usable prompt and accepts an improvement request', async (t) => {
  const root = await testProject(t, { blueprint: 'People can keep notes.' });
  const { stdout } = await exec(process.execPath, [
    cli, 'prompt', '--project-root', root, 'Add title filtering.',
  ]);
  assert.match(stdout, /^Read and follow `\.agents\/skills\/genesis-project\/SKILL\.md`/u);
  assert.match(stdout, /Add title filtering\./u);
  assert.match(stdout, /People can keep notes\./u);
});

test('missing Stack resources remain visible in prompts and block only verification', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs', 'jskit', 'mysql', 'jskit-mysql'],
    files: { 'package.json': '{}\n' },
  });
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
    cli, 'verify', '--project-root', path.join(root, 'src'),
  ]);
  assert.match(stderr, /Verifying: focused/u);
  assert.match(stdout, /verify: passed/u);
  const evidence = JSON.parse(await readFile(path.join(root, '.genesis/verification.json'), 'utf8'));
  assert.equal(evidence.commands[0].label, 'focused');
});
