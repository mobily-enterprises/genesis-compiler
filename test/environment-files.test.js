import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { inspectEnvironment } from '../src/index.js';
import { addStackPieces, readStack } from '../src/index/stack.js';
import { parseStackEnvironmentFileLines } from '../src/index/stack-environment-files.js';
import { testProject } from './helpers.js';

test('JSKIT declares its environment requirements without reading or writing values', async (t) => {
  const root = await testProject(t, { stack: ['jskit'] });

  assert.deepEqual(await inspectEnvironment({ environment: {}, projectRoot: root }), {
    status: 'ready',
    stackHash: (await readStack(root)).identityHash,
    components: ['nodejs', 'jskit'],
    files: [{
      format: 'dotenv',
      path: '.env',
      source: 'component:jskit',
    }],
    resources: [],
    diagnostics: [],
  });
  await assert.rejects(() => readFile(path.join(root, '.env'), 'utf8'), { code: 'ENOENT' });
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
    status: 'unconfigured',
    stackHash: (await readStack(disabled)).identityHash,
    components: ['nodejs', 'jskit'],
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

  const ready = await inspectEnvironment({
    environment: { DATABASE_URL: 'mysql://user:super-secret@example.test/database' },
    projectRoot: root,
  });
  assert.equal(ready.status, 'ready');
  assert.deepEqual(ready.diagnostics, []);
  assert.equal(JSON.stringify(ready).includes('super-secret'), false);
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
