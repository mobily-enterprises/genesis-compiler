import assert from 'node:assert/strict';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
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

  const skill = path.join(root, '.agents/skills/genesis-deslop/SKILL.md');
  await writeFile(skill, `${await readFile(skill, 'utf8')}\nProject cleanup advice.\n`);
  assert.equal((await check({ projectRoot: root })).verification, 'current');

  await mkdir(path.join(root, 'genesis/stack'), { recursive: true });
  await writeFile(path.join(root, 'genesis/stack/nodejs.md'), `# Stack customization: nodejs

## Add

### Guidance

Project implementation advice.
`);
  assert.equal(
    (await check({ projectRoot: root })).verification,
    'current',
    'Stack Guidance is prose, not verification evidence',
  );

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

test('verification waits for a declared workspace marker before resources or commands', async (t) => {
  const root = await testProject(t, { stack: ['jskit-mysql'] });
  let ran = false;
  const result = await verify({
    environment: {},
    processRunner: async () => { ran = true; },
    projectRoot: root,
  });

  assert.equal(result.status, 'unconfigured');
  assert.equal(ran, false);
  assert.deepEqual(result.commands, []);
  assert.deepEqual(result.diagnostics, [{
    code: 'STACK_WORKSPACE_SETUP_WAITING',
    message: 'Workspace setup is waiting for project path: package.json.',
    details: { paths: ['package.json'] },
  }]);
});

test('verification applies Stack defaults beneath explicit environment values', async (t) => {
  const root = await testProject(t, {
    stack: ['jskit-mysql'],
    files: { 'package.json': '{}\n' },
  });
  const environment = {
    DB_HOST: '127.0.0.1',
    DB_PORT: '3306',
    DB_NAME: 'catalogue',
    DB_USER: 'root',
    DB_PASSWORD: '',
  };
  const observed = [];
  const result = await verify({
    environment,
    processRunner: async (_command, _args, options) => observed.push(options.env),
    projectRoot: root,
  });

  assert.equal(result.status, 'passed');
  assert.equal(observed[0].DB_CLIENT, 'mysql2');
  assert.equal(observed[0].DB_HOST, '127.0.0.1');

  await verify({
    environment: { ...environment, DB_CLIENT: 'explicit' },
    processRunner: async (_command, _args, options) => observed.push(options.env),
    projectRoot: root,
  });
  assert.equal(observed[1].DB_CLIENT, 'explicit');
});

test('check validates Program structure without claiming semantic currency', async (t) => {
  const root = await testProject(t, { files: { 'src/value.js': 'export const value = 1;\n' } });
  const missing = await check({ projectRoot: root });
  assert.equal(missing.program, 'missing');
  assert.equal(missing.status, 'attention');

  await mkdir(path.join(root, 'genesis/program/example'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/example/read-value.md'), `# Read value

Provides one public value.

## Sources

- \`src/value.js\`

## Public contract

\`value\` is the exported value.

## Implementation map

- \`value\` — stores the exported value.
`);
  const result = await check({ projectRoot: root });
  assert.equal(result.program, 'valid');
  assert.equal(Object.hasOwn(result, 'programCurrent'), false);
  assert.deepEqual(result.subsystems, ['example']);
});

test('Program groups public operations by conceptual subsystem without source-file correspondence', async (t) => {
  const root = await testProject(t, {
    files: {
      'src/notes.js': 'export function listNotes() { return []; }\nexport function getNote() {}\n',
      'src/storage.js': 'export function readRows() { return []; }\n',
    },
  });
  await mkdir(path.join(root, 'genesis/program/notes'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/notes/list-notes.md'), `# List notes

Lists persistent notes.

## Sources

- \`src/notes.js\`
- \`src/storage.js\`

## Public contract

\`listNotes()\` returns the available notes.

## Implementation map

- \`readRows()\` — reads persisted rows.
`);
  await writeFile(path.join(root, 'genesis/program/notes/get-note.md'), `# Get note

Finds one note.

## Sources

- \`src/notes.js\`

## Public contract

\`getNote()\` returns the selected note when it exists.
`);

  const result = await check({ projectRoot: root });
  assert.equal(result.program, 'valid');
  assert.deepEqual(result.programFiles, [
    'genesis/program/notes/get-note.md',
    'genesis/program/notes/list-notes.md',
  ]);
  assert.deepEqual(result.subsystems, ['notes']);
});

test('Program modules require a subsystem directory and real cited source files', async (t) => {
  const root = await testProject(t, { files: { 'src/value.js': 'export const value = 1;\n' } });
  await mkdir(path.join(root, 'genesis/program'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/read-value.md'), `# Read value

## Sources

- \`src/value.js\`

## Public contract

Returns the value.
  `);
  const rootLevel = await check({ projectRoot: root });
  assert.equal(rootLevel.program, 'invalid');
  assert.equal(rootLevel.diagnostics[0].code, 'PROGRAM_INVALID');

  await rm(path.join(root, 'genesis/program/read-value.md'));
  await mkdir(path.join(root, 'genesis/program/example'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/example/value.js.md'), `# Read value

## Sources

- \`src/value.js\`

## Public contract

Returns the value.
`);
  const languageNamed = await check({ projectRoot: root });
  assert.equal(languageNamed.program, 'invalid');
  assert.equal(languageNamed.diagnostics[0].code, 'PROGRAM_INVALID');

  await rm(path.join(root, 'genesis/program/example/value.js.md'));
  await mkdir(path.join(root, 'genesis/program/example'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/example/read-value.md'), `# Read value

## Sources

- \`src/missing.js\`

## Public contract

  Returns the value.
`);
  const missingSource = await check({ projectRoot: root });
  assert.equal(missingSource.program, 'invalid');
  assert.equal(missingSource.diagnostics[0].code, 'PROGRAM_SOURCE_MISSING');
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

test('check reports every operational declaration without requiring a server or deployment', async (t) => {
  const libraryRoot = await testProject(t, { stack: ['nodejs'] });
  const library = await check({ projectRoot: libraryRoot, environment: {} });
  assert.equal(library.workspaceSetup, 'unconfigured');
  assert.equal(library.environment, 'unconfigured');
  assert.equal(library.launch, 'unconfigured');
  assert.equal(library.deployment, 'unconfigured');

  const serviceRoot = await testProject(t, {
    environmentDefaults: ['- Default `APP_MODE`: `development`'],
    workspaceSetup: ['- Prepare `Configure` with `cpp`: `cmake` `-S` `.` `-B` `build`'],
    launch: [
      '### Target `service`: Run service',
      '- Default.',
      '- Runtimes: `cpp`',
      '- Ready when: `GET` `/health` returns `200`',
      '- Serve `Start`: `build/service` `--host` `{host}` `--port` `{port}`',
    ],
    deployment: [
      '- Workdir: `.`',
      '- Runtimes: `cpp`',
      '- Ready when: `GET` `/health` returns `200`',
      '- Serve `Start`: `build/service`',
    ],
  });
  const service = await check({ projectRoot: serviceRoot, environment: {} });
  assert.equal(service.workspaceSetup, 'ready');
  assert.equal(service.environment, 'ready');
  assert.equal(service.launch, 'ready');
  assert.equal(service.deployment, 'ready');
});
