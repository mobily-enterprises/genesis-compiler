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
  if (targets.length === 0) return ['- Nothing.'];
  return targets.flatMap((target, index) => {
    const tokens = (values) => Array.isArray(values)
      ? values.map((value) => `\`${value}\``).join(' ')
      : String(values);
    const lines = [
      ...(index > 0 ? [''] : []),
      `### Target \`${target.id}\`: ${target.label}`,
      ...(target.default ? ['- Default.'] : []),
      ...(target.workdir === undefined ? [] : [`- Workdir: \`${target.workdir}\``]),
      ...(target.preferredPort === undefined ? [] : [`- Preferred port: \`${target.preferredPort}\``]),
      ...(target.urlPath === undefined ? [] : [`- URL path: \`${target.urlPath}\``]),
      ...(target.readiness === undefined
        ? []
        : [`- Ready when: \`${target.readiness.method}\` \`${target.readiness.path}\` returns \`${target.readiness.status}\``]),
      ...(target.runtimeRequirements === undefined
        ? []
        : [`- Runtimes: ${tokens(target.runtimeRequirements)}`]),
      ...target.steps.map((step) => (
        `- ${step.role === 'server' ? 'Serve' : 'Prepare'} \`${step.label}\`: ${tokens(step.argv)}`
      )),
    ];
    if (target.previewIdentity) {
      const preview = target.previewIdentity;
      lines.push(
        '',
        '#### Preview identity',
        `- Command: ${tokens(preview.command)}`,
        `- Protocol: \`${preview.protocol}\``,
        `- Identity types: ${tokens(preview.identityTypes)}`,
        ...(preview.environment?.enabled
          ? [`- Enabled environment: \`${preview.environment.enabled}\``]
          : []),
        ...(preview.environment?.secret
          ? [`- Secret environment: \`${preview.environment.secret}\``]
          : []),
        ...(preview.runtimes === undefined ? [] : [`- Runtimes: ${tokens(preview.runtimes)}`]),
        ...(preview.timeoutMs === undefined ? [] : [`- Timeout ms: \`${preview.timeoutMs}\``]),
      );
    }
    return lines;
  });
}

function appTarget(overrides = {}) {
  return {
    id: 'app',
    label: 'Run app',
    default: true,
    preferredPort: 3000,
    readiness: { method: 'GET', path: '/api/health', status: 200 },
    runtimeRequirements: ['nodejs'],
    steps: [
      { label: 'Build', argv: ['npm', 'run', 'build'] },
      { label: 'Start', argv: ['npm', 'run', 'server', '--', '--host', '{host}', '--port', '{port}'], role: 'server' },
    ],
    ...overrides,
  };
}

function previewIdentityCapability(overrides = {}) {
  return {
    command: ['.vibe64/bin/preview-identity', '--session'],
    environment: {
      enabled: 'APP_PREVIEW_IDENTITY_ENABLED',
      secret: 'APP_PREVIEW_IDENTITY_SECRET',
    },
    identityTypes: ['email', 'user-id', 'email'],
    protocol: 'vibe64.preview-identity.command.v1',
    runtimes: ['nodejs', 'nodejs'],
    timeoutMs: 5_000,
    ...overrides,
  };
}

test('inspectLaunch returns a normalized technology-neutral launch recipe', async (t) => {
  const root = await testProject(t, { launch: launchLines([appTarget()]) });
  const launch = await inspectLaunch({ projectRoot: root, environment: {} });

  assert.equal(launch.status, 'ready');
  assert.deepEqual(launch.environmentDefaults, []);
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
    readiness: { kind: 'http', method: 'GET', path: '/api/health', status: 200 },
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
    'DB_HOST + DB_PORT + DB_NAME + DB_USER + DB_PASSWORD',
  ]);
  assert.doesNotMatch(JSON.stringify(launch), /do-not-return-this/u);
});

test('inspectLaunch returns normalized preview identity metadata without environment values', async (t) => {
  const root = await testProject(t, {
    launch: launchLines([appTarget({
      previewIdentity: previewIdentityCapability(),
    })]),
  });
  const launch = await inspectLaunch({
    projectRoot: root,
    environment: {
      APP_PREVIEW_IDENTITY_ENABLED: 'do-not-return-enabled',
      APP_PREVIEW_IDENTITY_SECRET: 'do-not-return-secret',
    },
  });

  assert.deepEqual(launch.targets[0].previewIdentity, {
    command: ['.vibe64/bin/preview-identity', '--session'],
    environment: {
      enabled: 'APP_PREVIEW_IDENTITY_ENABLED',
      secret: 'APP_PREVIEW_IDENTITY_SECRET',
    },
    identityTypes: ['email', 'user-id'],
    protocol: 'vibe64.preview-identity.command.v1',
    runtimes: ['nodejs'],
    timeoutMs: 5_000,
  });
  assert.doesNotMatch(JSON.stringify(launch), /do-not-return/u);
});

test('preview identity defaults optional execution metadata', () => {
  const [target] = parseStackLaunchLines(launchLines([appTarget({
    previewIdentity: previewIdentityCapability({
      environment: undefined,
      runtimes: undefined,
      timeoutMs: undefined,
    }),
  })])).targets;

  assert.deepEqual(target.previewIdentity.environment, { enabled: '', secret: '' });
  assert.deepEqual(target.previewIdentity.runtimes, []);
  assert.equal(target.previewIdentity.timeoutMs, 10_000);
});

test('inspectLaunch distinguishes an unconfigured Stack from a blocked target', async (t) => {
  const root = await testProject(t, { stack: ['jskit-mysql'], launch: ['- Nothing.'] });
  const launch = await inspectLaunch({ projectRoot: root, environment: {} });
  assert.equal(launch.status, 'unconfigured');
  assert.deepEqual(launch.targets, []);
  assert.equal(launch.diagnostics[0].code, 'STACK_RESOURCE_MISSING');
});

test('JSKIT supplies build then start while generic languages do not guess Launch', async (t) => {
  const jskitRoot = await testProject(t, { stack: ['jskit'] });
  const jskitLaunch = await inspectLaunch({ projectRoot: jskitRoot, environment: {} });
  assert.equal(jskitLaunch.status, 'ready');
  assert.deepEqual(jskitLaunch.targets, [{
    id: 'app',
    label: 'Run app',
    default: true,
    workdir: '.',
    preferredPort: 3000,
    urlPath: '/',
    readiness: { kind: 'http', method: 'GET', path: '/api/health', status: 200 },
    runtimeRequirements: ['nodejs'],
    steps: [
      { label: 'Build', argv: ['npm', 'run', 'build'], role: 'prepare' },
      { label: 'Start', argv: ['npm', 'start'], role: 'server' },
    ],
    source: 'component:jskit',
    available: true,
    disabledReason: null,
  }]);

  const genericRoot = await testProject(t, { stack: ['nodejs', 'php'] });
  const genericLaunch = await inspectLaunch({ projectRoot: genericRoot, environment: {} });
  assert.equal(genericLaunch.status, 'unconfigured');
  assert.deepEqual(genericLaunch.targets, []);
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

test('readable Launch preserves multiple ordered targets and rejects ambiguous defaults', () => {
  const targets = parseStackLaunchLines(launchLines([
    appTarget(),
    appTarget({
      id: 'admin',
      label: 'Run admin',
      default: false,
      preferredPort: 3100,
      runtimeRequirements: ['nodejs'],
      steps: [{ label: 'Start admin', argv: ['npm', 'run', 'admin'], role: 'server' }],
    }),
  ])).targets;
  assert.deepEqual(targets.map(({ id, default: isDefault }) => ({ id, default: isDefault })), [
    { id: 'app', default: true },
    { id: 'admin', default: false },
  ]);

  assert.throws(
    () => parseStackLaunchLines(launchLines([
      appTarget(),
      appTarget({ id: 'admin', label: 'Run admin' }),
    ])),
    (error) => error.code === 'STACK_LAUNCH_INVALID' && /at most one default/u.test(error.message),
  );
  assert.throws(
    () => parseStackLaunchLines(launchLines([
      appTarget(),
      appTarget({ default: false, label: 'Run another app' }),
    ])),
    (error) => error.code === 'STACK_LAUNCH_INVALID' && /duplicate target id/u.test(error.message),
  );
});

test('Launch rejects ambiguous or unsafe process declarations', () => {
  const invalidTargets = [
    appTarget({ workdir: '../outside' }),
    appTarget({ urlPath: 'https://example.invalid/' }),
    appTarget({ preferredPort: 80 }),
    appTarget({ runtimeRequirements: ['Node.js'] }),
    appTarget({ readiness: undefined }),
    appTarget({ readiness: { method: 'GET', path: 'health', status: 200 } }),
    appTarget({ readiness: { method: 'GET', path: '/health', status: 500 } }),
    appTarget({ steps: [{ label: 'Start', argv: 'npm start', role: 'server' }] }),
    appTarget({ steps: [{ label: 'Start', argv: ['npm', 'start', '{unknown}'], role: 'server' }] }),
    appTarget({ steps: [
      { label: 'Start one', argv: ['npm', 'start'], role: 'server' },
      { label: 'Start two', argv: ['npm', 'start'], role: 'server' },
    ] }),
    appTarget({ steps: [{ label: 'Build', argv: ['npm', 'run', 'build'] }] }),
  ];
  for (const target of invalidTargets) {
    assert.throws(
      () => parseStackLaunchLines(launchLines([target])),
      (error) => error.code === 'STACK_LAUNCH_INVALID',
    );
  }
});

test('Launch rejects the retired fenced JSON representation', () => {
  assert.throws(
    () => parseStackLaunchLines([
      '```json genesis-launch',
      '{"version":1,"targets":[]}',
      '```',
    ]),
    (error) => error.code === 'STACK_LAUNCH_INVALID',
  );
});

test('Launch rejects unsafe or unsupported preview identity declarations', () => {
  const invalidCapabilities = [
    previewIdentityCapability({ command: ['node', 'preview-identity.js'] }),
    previewIdentityCapability({ command: ['.vibe64/bin/preview-identity', '{host}'] }),
    previewIdentityCapability({ command: ['.vibe64/bin/preview-identity', 'line\nbreak'] }),
    previewIdentityCapability({ identityTypes: [] }),
    previewIdentityCapability({ identityTypes: ['account-name'] }),
    previewIdentityCapability({ protocol: 'another.protocol' }),
    previewIdentityCapability({ environment: { secret: 'PATH' } }),
    previewIdentityCapability({ timeoutMs: 30_001 }),
  ];
  for (const previewIdentity of invalidCapabilities) {
    assert.throws(
      () => parseStackLaunchLines(launchLines([appTarget({ previewIdentity })])),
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
