import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { check, inspectEnvironment, verify } from '../src/index.js';
import { addStackPieces, readStack } from '../src/index/stack.js';
import {
  composeStackEnvironmentDefaults,
  parseStackEnvironmentDefaultLines,
  withStackEnvironmentDefaults,
} from '../src/index/stack-environment-defaults.js';
import { parseStackEnvironmentFileLines } from '../src/index/stack-environment-files.js';
import { runCliInProcess, testProject } from './helpers.js';

test('JSKIT declares its environment requirements without reading or writing values', async (t) => {
  const root = await testProject(t, { stack: ['jskit'] });

  assert.deepEqual(await inspectEnvironment({ environment: {}, projectRoot: root }), {
    contract: 'genesis.environment.v2',
    status: 'ready',
    stackHash: (await readStack(root)).identityHash,
    components: ['nodejs', 'jskit'],
    environmentDefaults: [],
    files: [{
      format: 'dotenv',
      path: '.env',
      source: 'project',
    }],
    resources: [],
    diagnostics: [],
  });
  await assert.rejects(() => readFile(path.join(root, '.env'), 'utf8'), { code: 'ENOENT' });
});

test('environment inspection of an explicit directory root reads that directory without Git', async (t) => {
  const root = await testProject(t, { stack: ['jskit'] });
  const expected = await inspectEnvironment({ environment: {}, projectRoot: root });
  await rm(path.join(root, '.git'), { recursive: true });
  assert.deepEqual(await inspectEnvironment({ environment: {}, projectRoot: root, rootMode: 'directory' }), expected);
  await assert.rejects(inspectEnvironment({ environment: {}, projectRoot: root }), { code: 'GIT_REPOSITORY_REQUIRED' });
  for (const input of [
    { rootMode: 'unknown', projectRoot: root },
    { rootMode: 'directory' },
    { rootMode: 'directory', projectRoot: 'relative' },
    { rootMode: 'directory', projectRoot: path.join(root, 'genesis/stack.md') },
  ]) await assert.rejects(inspectEnvironment({ environment: {}, ...input }), TypeError);
});

test('a project may replace or disable component environment files', async (t) => {
  const replaced = await testProject(t, {
    stack: ['jskit'],
    environmentFiles: ['- Dotenv `.env.local`'],
  });
  assert.deepEqual((await inspectEnvironment({ projectRoot: replaced })).files, [{
    format: 'dotenv',
    path: '.env.local',
    source: 'project',
  }]);

  const disabled = await testProject(t, {
    stack: ['jskit'],
    environmentFiles: ['- Nothing.'],
  });
  assert.deepEqual(await inspectEnvironment({ projectRoot: disabled }), {
    contract: 'genesis.environment.v2',
    status: 'unconfigured',
    stackHash: (await readStack(disabled)).identityHash,
    components: ['nodejs', 'jskit'],
    environmentDefaults: [],
    files: [],
    resources: [],
    diagnostics: [],
  });
});

test('environment inspection reports resource inputs without exposing their values', async (t) => {
  const root = await testProject(t, { stack: ['jskit-mysql'] });
  const missing = await inspectEnvironment({ environment: {}, projectRoot: root });

  assert.equal(missing.status, 'missing-inputs');
  assert.equal(missing.resources[0].resource.id, 'database');
  assert.equal(missing.resources[0].resource.kind, 'mysql');
  assert.equal(missing.diagnostics.length, 1);
  assert.deepEqual(missing.environmentDefaults, [{
    name: 'DB_CLIENT',
    value: 'mysql2',
    sources: ['project'],
  }]);

  const ready = await inspectEnvironment({
    environment: { DATABASE_URL: 'mysql://user:super-secret@example.test/database' },
    projectRoot: root,
  });
  assert.equal(ready.status, 'ready');
  assert.deepEqual(ready.diagnostics, []);
  assert.equal(JSON.stringify(ready).includes('super-secret'), false);
});

test('check and environment inspection take only the Env their caller passes, call the inputs unknown without one, and the CLI passes its own', async (t) => {
  const root = await testProject(t, { stack: ['jskit-mysql'] });
  // Genesis's own process environment is not the Env the project's commands receive: without one, nothing is missing.
  const inspected = await inspectEnvironment({ projectRoot: root });
  assert.equal(inspected.status, 'unknown');
  assert.deepEqual(inspected.diagnostics, []);
  assert.equal(inspected.resources[0].resource.id, 'database');
  const checked = await check({ projectRoot: root });
  assert.equal(checked.resources, 'unknown');
  assert.equal(checked.environment, 'unknown');
  assert.equal(checked.diagnostics.some(({ code }) => code === 'STACK_RESOURCE_MISSING'), false);
  // An Env the caller passes is checked.
  assert.equal((await inspectEnvironment({ environment: {}, projectRoot: root })).status, 'missing-inputs');
  assert.equal((await check({ environment: {}, projectRoot: root })).resources, 'missing');
  // A Stack that declares no resource has no input to be unsure of.
  const plain = await testProject(t, { stack: ['nodejs'], environmentDefaults: ['- Default `APP_MODE`: `development`'] });
  assert.equal((await inspectEnvironment({ projectRoot: plain })).status, 'ready');
  assert.equal((await check({ projectRoot: plain })).resources, 'inputs-present');

  // The CLI runs in the shell whose commands it checks, so it passes that Env.
  const unset = Object.fromEntries(['DATABASE_URL', 'DB_CLIENT', 'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']
    .map((name) => [name, undefined]));
  const supplied = { ...unset, DATABASE_URL: 'mysql://user:super-secret@example.test/database' };
  const cli = async (args, environment) => {
    const result = await runCliInProcess([...args, '--project-root', root, '--json'], { environment });
    assert.equal(result.code, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  assert.equal((await cli(['check'], unset)).resources, 'missing');
  const missingInputs = await cli(['inspect', 'environment'], unset);
  assert.equal(missingInputs.status, 'missing-inputs');
  // As text: the status, the components, the public defaults, the environment files, the resources and what is missing.
  assert.deepEqual([missingInputs.environmentDefaults.length, missingInputs.files.length, missingInputs.resources.length, missingInputs.diagnostics.length > 0],
    [1, 1, 1, true]);
  const text = await runCliInProcess(['inspect', 'environment', '--project-root', root], { environment: unset });
  assert.equal(text.stdout, [
    'Environment: missing-inputs',
    'Components:', ...missingInputs.components.map((component) => `  - ${component}`),
    'Public defaults:', '  - DB_CLIENT=mysql2',
    'Environment files:', '  - dotenv: .env',
    'Resources:', `  - database (mysql, ${missingInputs.resources[0].component})`,
    ...missingInputs.diagnostics.map(({ code, message }) => `${code}: ${message}`), '',
  ].join('\n'));
  assert.equal((await cli(['check'], supplied)).resources, 'inputs-present');
  assert.equal((await cli(['inspect', 'environment'], supplied)).status, 'ready');
});

test('database integration defaults complete the selected driver without overriding the host', async (t) => {
  const mysql = await testProject(t, { stack: ['jskit-mysql'] });
  const supplied = {
    DB_HOST: '127.0.0.1',
    DB_PORT: '3306',
    DB_NAME: 'catalogue',
    DB_USER: 'root',
    DB_PASSWORD: '',
  };
  assert.equal((await inspectEnvironment({ environment: supplied, projectRoot: mysql })).status, 'ready');

  const postgresql = await testProject(t, { stack: ['jskit-postgresql'], files: { 'package.json': '{}\n' } });
  const inspected = await inspectEnvironment({ environment: {
    ...supplied,
    DB_CLIENT: 'custom-driver',
  }, projectRoot: postgresql });
  assert.equal(inspected.status, 'ready');
  assert.deepEqual(inspected.environmentDefaults, [{
    name: 'DB_CLIENT',
    value: 'pg',
    sources: ['project'],
  }]);
  // The commands run with the default where the host gives none, and with the host's own value where it does.
  for (const [environment, client] of [[supplied, 'pg'], [{ ...supplied, DB_CLIENT: 'custom-driver' }, 'custom-driver']]) {
    const seen = [];
    await verify({ environment, processRunner: async (_command, _args, options) => seen.push(options.env.DB_CLIENT), projectRoot: postgresql });
    assert.ok(seen.length > 0 && seen.every((value) => value === client), `${client}: ${seen}`);
  }
});

test('stack add preserves project environment files and they affect Stack identity', async (t) => {
  const root = await testProject(t, {
    environmentFiles: ['- Dotenv `.env.local`'],
  });
  await addStackPieces({ pieces: ['mysql'], projectRoot: root });
  assert.match(await readFile(path.join(root, 'genesis/stack.md'), 'utf8'), /## Environment files\n\n- Dotenv `\.env\.local`/u);
  const before = (await readStack(root)).identityHash;

  const stackPath = path.join(root, 'genesis/stack.md');
  const source = await readFile(stackPath, 'utf8');
  await writeFile(stackPath, source.replace('.env.local', '.env'));
  assert.notEqual((await readStack(root)).identityHash, before);
});

test('environment files reject unsafe paths, duplicates, and unknown syntax', () => {
  for (const lines of [
    ['- Dotenv `../.env`'],
    ['- Dotenv `/tmp/.env`'],
    ['- Dotenv `.`'],
    ['- Dotenv `.env`', '- Dotenv `.env`'],
    ['- File `.env`'],
  ]) {
    assert.throws(
      () => parseStackEnvironmentFileLines(lines),
      { code: 'STACK_ENVIRONMENT_FILES_INVALID' },
    );
  }
});

test('environment defaults are strict, composable public constants', () => {
  assert.deepEqual(parseStackEnvironmentDefaultLines([
    '- Default `DB_CLIENT`: `mysql2`',
  ]), [{ name: 'DB_CLIENT', value: 'mysql2' }]);
  assert.deepEqual(withStackEnvironmentDefaults(
    { DB_HOST: 'localhost', DB_CLIENT: 'explicit' },
    [{ name: 'DB_CLIENT', value: 'mysql2' }],
  ), { DB_CLIENT: 'explicit', DB_HOST: 'localhost' });

  for (const lines of [
    ['- Default `1INVALID`: `value`'],
    ['- Default `EMPTY`: ``'],
    ['- Set `DB_CLIENT`: `mysql2`'],
    ['- Default `DB_CLIENT`: `mysql2`', '- Default `DB_CLIENT`: `pg`'],
  ]) {
    assert.throws(
      () => parseStackEnvironmentDefaultLines(lines),
      { code: 'STACK_ENVIRONMENT_DEFAULTS_INVALID' },
    );
  }

  assert.throws(
    () => composeStackEnvironmentDefaults([
      { id: 'mysql', environmentDefaults: [{ name: 'DB_CLIENT', value: 'mysql2' }] },
      { id: 'postgresql', environmentDefaults: [{ name: 'DB_CLIENT', value: 'pg' }] },
    ]),
    { code: 'STACK_ENVIRONMENT_DEFAULTS_INVALID' },
  );
});
