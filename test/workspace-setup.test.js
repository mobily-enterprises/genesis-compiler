import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { inspectWorkspaceSetup, prepareWorkspace } from '../src/index.js';
import { addStackPieces, readStack } from '../src/index/stack.js';
import { parseStackPieceSource } from '../src/index/stack-piece.js';
import {
  composeStackWorkspaceSetup,
  parseStackWorkspaceSetupLines,
} from '../src/index/stack-workspace-setup.js';
import { testProject } from './helpers.js';

const JSKIT_SETUP = [{
  label: 'Install dependencies',
  argv: ['npm', 'install'],
  runtimeRequirements: ['nodejs'],
  workdir: '.',
  readyWhen: 'package.json',
}];
const JSKIT_DATABASE_SETUP = {
  label: 'Prepare database',
  argv: ['npm', 'run', 'db:prepare'],
  runtimeRequirements: ['nodejs'],
  workdir: '.',
  runWhen: 'scripts/prepare-database.js',
};

test('JSKIT supplies exact workspace preparation without requiring database resources', async (t) => {
  const root = await testProject(t, {
    stack: ['jskit-mysql'],
    files: { 'package.json': '{}\n' },
  });
  const setup = await inspectWorkspaceSetup({
    projectRoot: root,
    environment: { DB_PASSWORD: 'must-never-be-returned' },
  });

  assert.equal(setup.status, 'ready');
  assert.match(setup.recipeHash, /^sha256:[a-f0-9]{64}$/u);
  assert.equal(setup.source, 'component:jskit');
  assert.deepEqual(setup.components, ['nodejs', 'jskit', 'mysql', 'jskit-mysql']);
  assert.deepEqual(setup.runtimeRequirements, ['nodejs']);
  assert.deepEqual(setup.steps, JSKIT_SETUP);
  assert.deepEqual(setup.diagnostics, []);
  assert.doesNotMatch(JSON.stringify(setup), /must-never-be-returned/u);
});

test('JSKIT adds database preparation only when the application declares its entrypoint', async (t) => {
  const root = await testProject(t, {
    stack: ['jskit-mysql'],
    files: {
      'package.json': '{}\n',
      'scripts/prepare-database.js': 'export {};\n',
    },
  });

  const setup = await inspectWorkspaceSetup({ projectRoot: root });
  assert.equal(setup.status, 'ready');
  assert.deepEqual(setup.steps, [...JSKIT_SETUP, JSKIT_DATABASE_SETUP]);
});

test('standalone preparation executes exact argv in order with Stack defaults and workdirs', async (t) => {
  const root = await testProject(t, {
    stack: ['jskit-mysql'],
    workspaceSetup: [
      '- Prepare `First` with `cpp`: `first-tool` `--compile`',
      '- Prepare `Second` with `cpp` in `server`: `second-tool` `--serve`',
    ],
    files: { 'server/.keep': '' },
  });
  const calls = [];
  const result = await prepareWorkspace({
    projectRoot: root,
    environment: { CALLER_VALUE: 'kept' },
    processRunner: async (command, args, options) => {
      calls.push({ command, args, options });
      return { status: 0, signal: null, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
    },
  });

  assert.equal(result.status, 'passed');
  assert.deepEqual(result.commands, [
    { label: 'First', argv: ['first-tool', '--compile'], workdir: '.' },
    { label: 'Second', argv: ['second-tool', '--serve'], workdir: 'server' },
  ]);
  assert.deepEqual(calls.map(({ command, args, options }) => ({
    command,
    args,
    cwd: options.cwd,
    caller: options.env.CALLER_VALUE,
    client: options.env.DB_CLIENT,
  })), [
    { command: 'first-tool', args: ['--compile'], cwd: root, caller: 'kept', client: 'mysql2' },
    { command: 'second-tool', args: ['--serve'], cwd: path.join(root, 'server'), caller: 'kept', client: 'mysql2' },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /CALLER_VALUE|kept/u);
});

test('standalone preparation stops at the first failed command', async (t) => {
  const root = await testProject(t, {
    workspaceSetup: [
      '- Prepare `First` with `cpp`: `first-tool`',
      '- Prepare `Second` with `cpp`: `second-tool`',
    ],
  });
  const calls = [];
  const result = await prepareWorkspace({
    projectRoot: root,
    processRunner: async (command) => {
      calls.push(command);
      throw Object.assign(new Error('compiler unavailable'), { code: 'ENOENT' });
    },
  });

  assert.equal(result.status, 'failed');
  assert.deepEqual(calls, ['first-tool']);
  assert.deepEqual(result.commands, []);
  assert.match(result.summary, /compiler unavailable/u);
});

test('JSKIT setup stays unconfigured until its project marker exists', async (t) => {
  const root = await testProject(t, { stack: ['jskit'] });

  const waiting = await inspectWorkspaceSetup({ projectRoot: root });
  assert.equal(waiting.status, 'unconfigured');
  assert.equal(waiting.recipeHash, '');
  assert.deepEqual(waiting.steps, JSKIT_SETUP);
  assert.deepEqual(waiting.diagnostics, [{
    code: 'STACK_WORKSPACE_SETUP_WAITING',
    message: 'Workspace setup is waiting for project path: package.json.',
    details: { paths: ['package.json'] },
  }]);

  await writeFile(path.join(root, 'package.json'), '{}\n');
  const ready = await inspectWorkspaceSetup({ projectRoot: root });
  assert.equal(ready.status, 'ready');
  assert.match(ready.recipeHash, /^sha256:[a-f0-9]{64}$/u);
  assert.deepEqual(ready.diagnostics, []);
});

test('generic Node.js and PHP do not guess a package installer', async (t) => {
  const root = await testProject(t, { stack: ['nodejs', 'php'] });
  const setup = await inspectWorkspaceSetup({ projectRoot: root, environment: {} });

  assert.equal(setup.status, 'unconfigured');
  assert.equal(setup.recipeHash, '');
  assert.equal(setup.source, null);
  assert.deepEqual(setup.runtimeRequirements, []);
  assert.deepEqual(setup.steps, []);
  assert.deepEqual(setup.diagnostics, []);
});

test('project Workspace setup replaces the component recipe as one ordered unit', async (t) => {
  const workspaceSetup = [
    '- Prepare `Install backend` with `composer` in `backend`: `composer` `install` `--no-interaction`',
    '- Prepare `Install frontend` with `nodejs` in `frontend`: `npm` `install`',
  ];
  const root = await testProject(t, { stack: ['jskit'], workspaceSetup });
  const setup = await inspectWorkspaceSetup({ projectRoot: root, environment: {} });

  assert.equal(setup.status, 'ready');
  assert.match(setup.recipeHash, /^sha256:[a-f0-9]{64}$/u);
  assert.equal(setup.source, 'project');
  assert.deepEqual(setup.runtimeRequirements, ['composer', 'nodejs']);
  assert.deepEqual(setup.steps, [
    {
      label: 'Install backend',
      argv: ['composer', 'install', '--no-interaction'],
      runtimeRequirements: ['composer'],
      workdir: 'backend',
    },
    {
      label: 'Install frontend',
      argv: ['npm', 'install'],
      runtimeRequirements: ['nodejs'],
      workdir: 'frontend',
    },
  ]);

  const source = await readFile(path.join(root, 'genesis/stack.md'), 'utf8');
  await addStackPieces({ pieces: ['mysql'], projectRoot: root });
  assert.match(await readFile(path.join(root, 'genesis/stack.md'), 'utf8'), /## Workspace setup/u);
  assert.ok((await readFile(path.join(root, 'genesis/stack.md'), 'utf8')).includes(workspaceSetup.join('\n')));
  const extendedStack = await inspectWorkspaceSetup({ projectRoot: root });
  assert.equal(extendedStack.recipeHash, setup.recipeHash);
  assert.notEqual(extendedStack.stackHash, setup.stackHash);

  await writeFile(
    path.join(root, 'genesis/stack.md'),
    source.replace('`npm` `install`', '`npm` `ci`'),
  );
  assert.notEqual((await readStack(root)).identityHash, setup.stackHash);
  assert.notEqual((await inspectWorkspaceSetup({ projectRoot: root })).recipeHash, setup.recipeHash);
});

test('a project may explicitly disable a component Workspace setup default', async (t) => {
  const root = await testProject(t, {
    stack: ['jskit'],
    workspaceSetup: ['- Nothing.'],
  });
  const setup = await inspectWorkspaceSetup({ projectRoot: root });

  assert.equal(setup.status, 'unconfigured');
  assert.equal(setup.recipeHash, '');
  assert.equal(setup.source, 'project');
  assert.deepEqual(setup.steps, []);
});

test('competing component recipes are blocked rather than merged', () => {
  const first = parseStackPieceSource(`# Stack piece: first

## Description

First concrete technology.

## Requires

- Nothing.

## Workspace setup

- Prepare \`Install first\` with \`first\`: \`first-install\`
`);
  const second = parseStackPieceSource(`# Stack piece: second

## Description

Second concrete technology.

## Requires

- Nothing.

## Workspace setup

- Prepare \`Install second\` with \`second\`: \`second-install\`
`);
  const setup = composeStackWorkspaceSetup([second, first], null);

  assert.equal(setup.source, null);
  assert.deepEqual(setup.steps, []);
  assert.deepEqual(setup.diagnostics[0], {
    code: 'STACK_WORKSPACE_SETUP_AMBIGUOUS',
    message: 'Selected Stack components provide competing Workspace setup recipes: component:first, component:second. Add one project ## Workspace setup section to choose the exact recipe.',
    details: { sources: ['component:first', 'component:second'] },
  });
});

test('Workspace setup rejects shell strings, traversal, unsafe executables, and malformed runtimes', () => {
  const invalidEntries = [
    '- Prepare `Install` with `nodejs`: `npm install`',
    '- Prepare `Install` with `nodejs`: npm install',
    '- Prepare `Install` with `nodejs` in `../outside`: `npm` `install`',
    '- Prepare `Install` with `Node.js`: `npm` `install`',
    '- Prepare `Install` with `nodejs`: `/usr/bin/npm` `install`',
    '- Prepare `Install` with `nodejs` when `../package.json` exists: `npm` `install`',
  ];
  for (const entry of invalidEntries) {
    assert.throws(
      () => parseStackWorkspaceSetupLines([entry]),
      (error) => error.code === 'STACK_WORKSPACE_SETUP_INVALID',
    );
  }
});
