import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { inspectLaunch } from '../src/index.js';
import { addStackPieces, readStack } from '../src/index/stack.js';
import { composeStackLaunchTargets, parseStackLaunchLines } from '../src/index/stack-launch.js';
import { parseStackPieceSource } from '../src/index/stack-piece.js';
import { testProject } from './helpers.js';

function launchLines(targets) {
  return [
    '```json genesis-launch',
    JSON.stringify({ version: 1, targets }, null, 2),
    '```',
  ];
}

function appTarget(overrides = {}) {
  return {
    id: 'app',
    label: 'Run app',
    default: true,
    preferredPort: 3000,
    runtimeRequirements: ['nodejs'],
    steps: [
      { label: 'Build', argv: ['npm', 'run', 'build'] },
      { label: 'Start', argv: ['npm', 'run', 'server', '--', '--host', '{host}', '--port', '{port}'], role: 'server' },
    ],
    ...overrides,
  };
}

test('inspectLaunch returns a normalized technology-neutral launch recipe', async (t) => {
  const root = await testProject(t, { launch: launchLines([appTarget()]) });
  const launch = await inspectLaunch({ projectRoot: root, environment: {} });

  assert.equal(launch.status, 'ready');
  assert.match(launch.stackHash, /^sha256:[a-f0-9]{64}$/u);
  assert.deepEqual(launch.components, ['nodejs']);
  assert.deepEqual(launch.runtimeRequirements, ['nodejs']);
  assert.deepEqual(launch.resources, []);
  assert.deepEqual(launch.diagnostics, []);
  assert.deepEqual(launch.targets, [{
    id: 'app',
    label: 'Run app',
    default: true,
    workdir: '.',
    preferredPort: 3000,
    urlPath: '/',
    runtimeRequirements: ['nodejs'],
    steps: [
      { label: 'Build', argv: ['npm', 'run', 'build'], role: 'prepare' },
      { label: 'Start', argv: ['npm', 'run', 'server', '--', '--host', '{host}', '--port', '{port}'], role: 'server' },
    ],
    source: 'project',
    available: true,
    disabledReason: null,
  }]);
});

test('inspectLaunch reports declared missing resources without exposing environment values', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs', 'jskit-mysql'],
    launch: launchLines([appTarget()]),
  });
  const launch = await inspectLaunch({
    projectRoot: root,
    environment: { DB_PASSWORD: 'do-not-return-this' },
  });

  assert.equal(launch.status, 'blocked');
  assert.equal(launch.targets[0].available, false);
  assert.match(launch.targets[0].disabledReason, /requires database/u);
  assert.equal(launch.diagnostics[0].code, 'STACK_RESOURCE_MISSING');
  assert.deepEqual(launch.diagnostics[0].details.alternatives, [
    'DATABASE_URL',
    'DB_CLIENT + DB_HOST + DB_PORT + DB_NAME + DB_USER + DB_PASSWORD',
  ]);
  assert.doesNotMatch(JSON.stringify(launch), /do-not-return-this/u);
});

test('inspectLaunch distinguishes an unconfigured Stack from a blocked target', async (t) => {
  const root = await testProject(t, { stack: ['jskit-mysql'] });
  const launch = await inspectLaunch({ projectRoot: root, environment: {} });
  assert.equal(launch.status, 'unconfigured');
  assert.deepEqual(launch.targets, []);
  assert.equal(launch.diagnostics[0].code, 'STACK_RESOURCE_MISSING');
});

test('project Launch replaces optional component targets while component targets compose otherwise', () => {
  const component = parseStackPieceSource(`# Stack piece: example

## Description

Example runtime.

## Requires

- Nothing.

## Launch

${launchLines([appTarget({ runtimeRequirements: ['example'] })]).join('\n')}
`);
  const [componentTarget] = composeStackLaunchTargets([component], null);
  assert.equal(componentTarget.source, 'component:example');
  assert.deepEqual(componentTarget.runtimeRequirements, ['example']);

  const projectLaunch = parseStackLaunchLines(launchLines([appTarget({
    id: 'project-app',
    label: 'Run project app',
  })]));
  const targets = composeStackLaunchTargets([component], projectLaunch);
  assert.deepEqual(targets.map(({ id, source }) => ({ id, source })), [
    { id: 'project-app', source: 'project' },
  ]);
});

test('Launch rejects ambiguous or unsafe process declarations', () => {
  const invalidTargets = [
    appTarget({ workdir: '../outside' }),
    appTarget({ urlPath: 'https://example.invalid/' }),
    appTarget({ preferredPort: 80 }),
    appTarget({ steps: [{ label: 'Start', argv: 'npm start', role: 'server' }] }),
    appTarget({ steps: [{ label: 'Start', argv: ['npm', 'start', '{unknown}'], role: 'server' }] }),
    appTarget({ steps: [
      { label: 'Start one', argv: ['npm', 'start'], role: 'server' },
      { label: 'Start two', argv: ['npm', 'start'], role: 'server' },
    ] }),
  ];
  for (const target of invalidTargets) {
    assert.throws(
      () => parseStackLaunchLines(launchLines([target])),
      (error) => error.code === 'STACK_LAUNCH_INVALID',
    );
  }
});

test('Launch permits literal structured arguments without treating them as substitutions', () => {
  const [target] = parseStackLaunchLines(launchLines([appTarget({
    steps: [{ label: 'Start', argv: ['server', '--options', '{"watch":false}'], role: 'server' }],
  })])).targets;
  assert.equal(target.steps[0].argv[2], '{"watch":false}');
});

test('component Launch collisions are rejected instead of inferred', () => {
  const target = appTarget();
  assert.throws(
    () => composeStackLaunchTargets([
      { id: 'one', launchTargets: [target] },
      { id: 'two', launchTargets: [target] },
    ], null),
    (error) => error.code === 'STACK_LAUNCH_INVALID' && /duplicate launch target app/u.test(error.message),
  );
});

test('stack add preserves project Launch and Launch changes alter Stack identity', async (t) => {
  const initialLaunch = launchLines([appTarget()]);
  const root = await testProject(t, { launch: initialLaunch });
  const firstHash = (await readStack(root)).identityHash;

  await addStackPieces({ pieces: ['mysql'], projectRoot: root });
  const source = await readFile(path.join(root, 'genesis/stack.md'), 'utf8');
  assert.ok(source.includes(initialLaunch.join('\n')));

  const changedLaunch = launchLines([appTarget({ preferredPort: 4000 })]);
  await writeFile(path.join(root, 'genesis/stack.md'), source.replace(
    initialLaunch.join('\n'),
    changedLaunch.join('\n'),
  ));
  assert.notEqual((await readStack(root)).identityHash, firstHash);
});
