import assert from 'node:assert/strict';
import test from 'node:test';

import {
  authorProgram,
  convertProject,
  moveModule,
  nextProject,
  realizeProject,
  rebindModule,
  syncChanged,
  synchronizeFile,
  updateProject,
} from '../src/index.js';
import { selectPublicWorkflowRunners } from '../src/index/public-runner-selection.js';
import {
  FakeCodexAppServerConnection,
  waitForRunState,
} from './codex-app-server-fixture.js';
import { createGitProject } from './oracle-helpers.js';

const PROGRAM = `# Greeting service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`greet()\`

#### Parameters

* \`name\`: Name to greet.

#### What it does

It returns a greeting for \`name\`.

#### Returns

The greeting text.
`;

const PUBLIC_MODEL_WORKFLOWS = Object.freeze({
  authorProgram,
  convertProject,
  moveModule,
  nextProject,
  realizeProject,
  rebindModule,
  syncChanged,
  synchronizeFile,
  updateProject,
});

const PUBLIC_DESLOP_WORKFLOWS = Object.freeze({
  convertProject,
  moveModule,
  nextProject,
  realizeProject,
  rebindModule,
  syncChanged,
  synchronizeFile,
});

test('every public model-assisted workflow selects the project app-server boundary', () => {
  for (const [name, workflow] of Object.entries(PUBLIC_MODEL_WORKFLOWS)) {
    assert.match(
      String(workflow),
      /selectPublicWorkflowRunners/u,
      `${name} bypasses the public app-server runner selection`,
    );
    assert.match(String(workflow), /\bappServer\b/u, `${name} cannot share a host server`);
    assert.match(String(workflow), /\bonRun\b/u, `${name} cannot publish its active run`);
  }
  for (const [name, workflow] of Object.entries(PUBLIC_DESLOP_WORKFLOWS)) {
    assert.match(
      String(workflow),
      /deslop:\s*true/u,
      `${name} can fall through to the legacy Deslop default`,
    );
  }
  assert.match(String(synchronizeFile), /operation = 'sync'/u);
  assert.match(String(convertProject), /resume/u);
});

test('public workflows default every omitted role to one standalone project runner', () => {
  const calls = [];
  const shared = async () => ({ status: 'completed' });
  const onRun = () => {};
  const selected = selectPublicWorkflowRunners({
    deslop: true,
    onRun,
    projectRoot: '/project',
  }, {
    createRunner: (request) => {
      calls.push(request);
      return shared;
    },
  });

  assert.equal(selected.runner, shared);
  assert.equal(selected.deslopRunner, shared);
  assert.deepEqual(calls, [{
    appServer: { mode: 'standalone' },
    onRun,
    projectRoot: '/project',
  }]);
});

test('public workflows preserve a shared adapter and publish callback', () => {
  const sharedAdapter = {
    mode: 'shared',
    connect: async () => {},
  };
  const onRun = () => {};
  const shared = async () => ({ status: 'completed' });
  let observed = null;
  const selected = selectPublicWorkflowRunners({
    appServer: sharedAdapter,
    deslop: true,
    onRun,
    projectRoot: '/project',
  }, {
    createRunner: (request) => {
      observed = request;
      return shared;
    },
  });

  assert.equal(observed.appServer, sharedAdapter);
  assert.equal(observed.onRun, onRun);
  assert.equal(selected.runner, shared);
  assert.equal(selected.deslopRunner, shared);
});

test('public workflows preserve explicit role runners and default only omitted roles', () => {
  const primary = async () => ({ status: 'primary' });
  const deslop = async () => ({ status: 'deslop' });
  const fallback = async () => ({ status: 'fallback' });
  let calls = 0;
  const onlyDeslopDefaulted = selectPublicWorkflowRunners({
    deslop: true,
    projectRoot: '/project',
    runner: primary,
  }, {
    createRunner: () => {
      calls += 1;
      return fallback;
    },
  });
  assert.equal(onlyDeslopDefaulted.runner, primary);
  assert.equal(onlyDeslopDefaulted.deslopRunner, fallback);
  assert.equal(calls, 1);

  const fullyInjected = selectPublicWorkflowRunners({
    deslop: true,
    deslopRunner: deslop,
    projectRoot: '/project',
    runner: primary,
  }, {
    createRunner: () => {
      throw new Error('explicit runners must bypass the default factory');
    },
  });
  assert.equal(fullyInjected.runner, primary);
  assert.equal(fullyInjected.deslopRunner, deslop);
});

test('a Deslop-only workflow uses the same standalone publication boundary', () => {
  const fallback = async () => ({ status: 'completed' });
  const selected = selectPublicWorkflowRunners({
    deslop: true,
    primary: false,
    projectRoot: '/project',
  }, {
    createRunner: ({ appServer }) => {
      assert.deepEqual(appServer, { mode: 'standalone' });
      return fallback;
    },
  });
  assert.equal(selected.runner, undefined);
  assert.equal(selected.deslopRunner, fallback);
});

test('a public workflow can share a host server and exposes its exact run before activation', async (t) => {
  const projectRoot = await createGitProject(t, {
    'genesis/blueprint.md': '# Blueprint\n\nCreate a small greeting application.\n',
    'genesis/stack.md': '# Stack\n\n## Components\n\nSTACK_TECHNOLOGY_SENTINEL\n',
  });
  const connection = new FakeCodexAppServerConnection();
  const published = Promise.withResolvers();
  const pending = authorProgram({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    onRun: async (run, request) => published.resolve({ request, run }),
    projectRoot,
  });
  const { request, run } = await published.promise;
  assert.equal(request.mode, 'AUTHOR_PROGRAM');
  const active = await waitForRunState(run, 'active');
  assert.equal(active.runId, run.runId);
  assert.equal(active.transportMode, 'shared');
  connection.finishResult({
    schemaVersion: 3,
    strategy: 'incremental',
    operations: [{
      action: 'write',
      path: 'genesis/greeting.md',
      source: PROGRAM,
    }],
  });
  const result = await pending;
  assert.equal(result.status, 'ready', JSON.stringify(result.diagnostics));
  assert.equal(result.generation.modelTurns, 1);
});
