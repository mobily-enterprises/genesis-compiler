import assert from 'node:assert/strict';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { check, verify } from '../src/index.js';
import { GenesisError } from '../src/index/errors.js';
import { testProject } from './helpers.js';

test('verification records only exact successful code, Stack, and commands', async (t) => {
  const root = await testProject(t, {
    commands: ['- Verify `focused`: `node` `test.js`'],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  const observed = [];
  const result = await verify({
    projectRoot: root,
    processRunner: async (command, args, options) => {
      observed.push({ command, args, cwd: options.cwd });
    },
  });
  assert.equal(result.status, 'passed');
  assert.deepEqual(observed, [{ command: 'node', args: ['test.js'], cwd: root }]);

  const evidence = JSON.parse(await readFile(path.join(root, '.genesis/verification.json'), 'utf8'));
  assert.deepEqual(evidence.commands, [{ label: 'focused', argv: ['node', 'test.js'] }]);
  assert.equal((await check({ projectRoot: root })).verification, 'current');

  await writeFile(path.join(root, 'src/value.js'), 'export const value = 2;\n');
  assert.equal((await check({ projectRoot: root })).verification, 'stale');
});

test('failed verification clears prior passing evidence', async (t) => {
  const root = await testProject(t, {
    commands: ['- Verify `focused`: `node` `test.js`'],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  await verify({ projectRoot: root, processRunner: async () => {} });
  const result = await verify({
    projectRoot: root,
    processRunner: async () => {
      throw new GenesisError('VERIFICATION_FAILED', 'focused check failed');
    },
  });
  assert.equal(result.status, 'failed');
  await assert.rejects(access(path.join(root, '.genesis/verification.json')));
});

test('check validates Program structure without claiming semantic currency', async (t) => {
  const root = await testProject(t, { files: { 'src/value.js': 'export const value = 1;\n' } });
  const missing = await check({ projectRoot: root });
  assert.equal(missing.program, 'missing');
  assert.equal(missing.status, 'attention');

  await mkdir(path.join(root, 'genesis/program/src'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/src/value.js.md'), `# Value

Source: \`src/value.js\`
Subsystem: \`src\`

Provides one public value.

## Public contract

\`value\` is the exported value.
`);
  const result = await check({ projectRoot: root });
  assert.equal(result.program, 'valid');
  assert.equal(Object.hasOwn(result, 'programCurrent'), false);
  assert.deepEqual(result.subsystems, ['src']);
});

test('check rejects malformed verification evidence instead of calling it stale', async (t) => {
  const root = await testProject(t, {
    commands: ['- Verify `focused`: `node` `test.js`'],
  });
  await mkdir(path.join(root, '.genesis'), { recursive: true });
  await writeFile(path.join(root, '.genesis/verification.json'), JSON.stringify({
    schemaVersion: 1,
    codeHash: 'not-a-hash',
    stackHash: 'not-a-hash',
    commands: [null],
  }));
  const result = await check({ projectRoot: root });
  assert.equal(result.status, 'invalid');
  assert.equal(result.verification, 'invalid');
});

test('missing generic Stack resources are reported but are not model failures', async (t) => {
  const root = await testProject(t, { stack: ['nodejs', 'jskit', 'mysql', 'jskit-mysql'] });
  const result = await check({ projectRoot: root, environment: {} });
  assert.equal(result.status, 'attention');
  assert.equal(result.resources, 'missing');
  assert.equal(result.diagnostics[0].code, 'STACK_RESOURCE_MISSING');
});
