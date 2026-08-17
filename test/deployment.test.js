import assert from 'node:assert/strict';
import test from 'node:test';

import { inspectDeployment } from '../src/index.js';
import {
  composeStackDeployment,
  parseStackDeploymentLines,
} from '../src/index/stack-deployment.js';
import { addStackPieces, readStack } from '../src/index/stack.js';
import { parseStackPieceSource } from '../src/index/stack-piece.js';
import { testProject } from './helpers.js';

function deploymentLines(overrides = {}) {
  const steps = overrides.steps || [
    ['Prepare', 'Install', ['npm', 'install']],
    ['Build', 'Build', ['npm', 'run', 'build']],
    ['Migrate', 'Migrate', ['npm', 'run', 'db:prepare']],
    ['Serve', 'Start', ['npm', 'start']],
  ];
  return [
    ...(overrides.workdir === undefined ? [] : [`- Workdir: \`${overrides.workdir}\``]),
    ...(overrides.runtimes === undefined
      ? ['- Runtimes: `nodejs`']
      : [`- Runtimes: ${overrides.runtimes.map((value) => `\`${value}\``).join(' ')}`]),
    ...(overrides.disposablePaths === undefined
      ? []
      : [`- Recreate on restore: ${overrides.disposablePaths.map((value) => `\`${value}\``).join(' ')}`]),
    ...(overrides.readiness === false
      ? []
      : ['- Ready when: `GET` `/api/health` returns `200`']),
    ...steps.map(([role, label, argv]) => (
      `- ${role} \`${label}\`: ${argv.map((value) => `\`${value}\``).join(' ')}`
    )),
  ];
}

test('inspectDeployment returns exact production argv plus declared host resources', async (t) => {
  const root = await testProject(t, {
    stack: ['jskit-mysql'],
    deployment: deploymentLines(),
  });
  const deployment = await inspectDeployment({ projectRoot: root });

  assert.equal(deployment.status, 'ready');
  assert.match(deployment.stackHash, /^sha256:[a-f0-9]{64}$/u);
  assert.match(deployment.recipeHash, /^sha256:[a-f0-9]{64}$/u);
  assert.equal(deployment.source, 'project');
  assert.deepEqual(deployment.runtimeRequirements, ['nodejs']);
  assert.deepEqual(deployment.artifact, { disposablePaths: [] });
  assert.deepEqual(deployment.resources.map(({ component, resource }) => ({
    component,
    id: resource.id,
    kind: resource.kind,
  })), [{ component: 'jskit-mysql', id: 'database', kind: 'mysql' }]);
  assert.deepEqual(deployment.steps.at(-1), {
    label: 'Start',
    argv: ['npm', 'start'],
    role: 'serve',
  });
  assert.deepEqual(deployment.readiness, {
    kind: 'http', method: 'GET', path: '/api/health', status: 200,
  });
});

test('JSKIT supplies one complete production recipe without framework inference', async (t) => {
  const root = await testProject(t, { stack: ['jskit'] });
  const deployment = await inspectDeployment({ projectRoot: root });

  assert.equal(deployment.status, 'ready');
  assert.equal(deployment.source, 'component:jskit');
  assert.deepEqual(deployment.artifact, { disposablePaths: ['node_modules'] });
  assert.deepEqual(deployment.steps.map(({ role, argv }) => ({ role, argv })), [
    { role: 'prepare', argv: ['npm', 'ci'] },
    { role: 'build', argv: ['npm', 'run', 'build'] },
    { role: 'migrate', argv: ['npm', 'run', 'db:prepare'] },
    { role: 'serve', argv: ['npm', 'start'] },
  ]);

  const genericRoot = await testProject(t, { stack: ['nodejs', 'php'] });
  const generic = await inspectDeployment({ projectRoot: genericRoot });
  assert.equal(generic.status, 'unconfigured');
  assert.deepEqual(generic.steps, []);
});

test('project Deployment is preserved by stack add and affects Stack identity', async (t) => {
  const root = await testProject(t, { deployment: deploymentLines({ workdir: 'app' }) });
  const before = await readStack(root);
  await addStackPieces({ pieces: ['vue'], projectRoot: root });
  const after = await readStack(root);
  assert.equal(after.deployment.source, 'project');
  assert.equal(after.deployment.workdir, 'app');
  assert.notEqual(after.identityHash, before.identityHash);
});

test('competing component Deployment recipes block instead of merging commands', () => {
  const piece = (id) => parseStackPieceSource(`# Stack piece: ${id}\n\n## Description\n\n${id}\n\n## Requires\n\n- Nothing.\n\n## Deployment\n\n${deploymentLines().join('\n')}\n`);
  const deployment = composeStackDeployment([piece('one'), piece('two')], null);
  assert.equal(deployment.steps.length, 0);
  assert.equal(deployment.diagnostics[0].code, 'STACK_DEPLOYMENT_AMBIGUOUS');
});

test('Deployment rejects shell source, traversal, missing health, and non-final servers', () => {
  const invalid = [
    ['- Runtimes: `nodejs`', '- Ready when: `GET` `/` returns `200`', '- Serve `Start`: `npm start`'],
    deploymentLines({ workdir: '../escape' }),
    deploymentLines({ readiness: false }),
    deploymentLines({ disposablePaths: ['../node_modules'] }),
    deploymentLines({ disposablePaths: ['node_modules'], steps: [
      ['Build', 'Build', ['npm', 'run', 'build']],
      ['Serve', 'Start', ['npm', 'start']],
    ] }),
    deploymentLines({ steps: [
      ['Serve', 'Start', ['npm', 'start']],
      ['Build', 'After start', ['npm', 'run', 'build']],
    ] }),
    deploymentLines({ steps: [
      ['Build', 'Build', ['npm', 'run', 'build']],
      ['Prepare', 'Install too late', ['npm', 'install']],
      ['Serve', 'Start', ['npm', 'start']],
    ] }),
  ];
  for (const lines of invalid) {
    assert.throws(() => parseStackDeploymentLines(lines), /Deployment|deployment/u);
  }
});

test('Deployment exposes only paths recreated by its Prepare phase', () => {
  const deployment = parseStackDeploymentLines(deploymentLines({
    disposablePaths: ['node_modules', 'packages/*/node_modules'],
  }));
  assert.deepEqual(deployment.artifact, {
    disposablePaths: ['node_modules', 'packages/*/node_modules'],
  });
  assert.throws(() => parseStackDeploymentLines([
    ...deploymentLines(),
    '- Recreate on restore: `node_modules`',
    '- Recreate on restore: `vendor`',
  ]), /Duplicate Deployment Recreate on restore/u);
});
