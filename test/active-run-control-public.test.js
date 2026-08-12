import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  createProjectAppServerRunner,
  inspectProjectActiveRun,
  interruptProjectActiveRun,
  publishProjectAppServerRun,
  swayProjectActiveRun,
} from '../src/index/active-run-control.js';
import { GenesisError } from '../src/index/errors.js';
import {
  FakeCodexAppServerConnection,
  waitForRunState,
} from './codex-app-server-fixture.js';

const executeFile = promisify(execFile);
const executable = fileURLToPath(new URL('../bin/genesis.js', import.meta.url));

async function project(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-active-run-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

async function directRequest(root, mode, suffix) {
  const privateRoot = path.join(root, `.direct-${suffix}`);
  await fs.mkdir(privateRoot, { recursive: true });
  const outputSchemaPath = path.join(privateRoot, 'result.schema.json');
  await fs.writeFile(outputSchemaPath, '{}\n');
  return {
    mode,
    outputSchemaPath,
    prompt: `Complete ${mode}.`,
    resultPath: path.join(privateRoot, 'result.json'),
    roleStateDirectory: path.join(privateRoot, 'role-state'),
    workspaceRoot: root,
  };
}

async function waitForValue(read) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const value = read();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Timed out waiting for the app-server fixture value.');
}

function fakeRun(suffix = 'one') {
  const completion = Promise.withResolvers();
  const guidance = [];
  let state = Object.freeze({
    runId: `genesis-active-${suffix}`,
    phase: 'PROGRAM_TO_IMPLEMENTATION',
    status: 'active',
    threadId: `thread-${suffix}`,
    turnId: `turn-${suffix}`,
    steerable: true,
    transportMode: 'shared',
  });
  const subscribers = new Set();
  const setState = (changes) => {
    state = Object.freeze({ ...state, ...changes });
    for (const subscriber of subscribers) subscriber(state);
  };
  const run = {
    runId: state.runId,
    phase: state.phase,
    get state() {
      return state;
    },
    onState(listener) {
      subscribers.add(listener);
      listener(state);
      return () => subscribers.delete(listener);
    },
    result: completion.promise,
    async steer(text) {
      if (!state.steerable) {
        throw new GenesisError(
          'CODEX_APP_SERVER_NOT_STEERABLE',
          'No active steerable Genesis turn exists.',
          { ...state },
        );
      }
      guidance.push(text);
      return {
        runId: state.runId,
        phase: state.phase,
        threadId: state.threadId,
        turnId: state.turnId,
      };
    },
    async interrupt() {
      if (!state.steerable) {
        throw new GenesisError(
          'CODEX_APP_SERVER_NOT_INTERRUPTIBLE',
          'No active Genesis turn exists to interrupt.',
          { ...state },
        );
      }
      const accepted = {
        runId: state.runId,
        phase: state.phase,
        threadId: state.threadId,
        turnId: state.turnId,
      };
      setState({ status: 'interrupting', steerable: false });
      return accepted;
    },
  };
  return { completion, guidance, run, setState };
}

test('a project control socket exposes exact state and forwards one sway or interrupt', async (t) => {
  const projectRoot = await project(t);
  const fake = fakeRun('forward');
  const published = await publishProjectAppServerRun({ projectRoot, run: fake.run });
  t.after(async () => {
    fake.completion.resolve({ status: 'completed' });
    await published.result;
  });

  const inspected = await inspectProjectActiveRun({ projectRoot });
  assert.deepEqual(inspected.state, fake.run.state);

  const swayed = await swayProjectActiveRun({
    projectRoot,
    text: 'Keep categories optional.',
  });
  assert.deepEqual(fake.guidance, ['Keep categories optional.']);
  assert.equal(swayed.accepted.runId, 'genesis-active-forward');
  assert.equal(swayed.accepted.turnId, 'turn-forward');

  const interrupted = await interruptProjectActiveRun({ projectRoot });
  assert.equal(interrupted.accepted.turnId, 'turn-forward');
  assert.equal(interrupted.state.status, 'interrupting');
  assert.equal(interrupted.state.steerable, false);
});

test('only one app-server run may be published for a project', async (t) => {
  const projectRoot = await project(t);
  const first = fakeRun('first');
  const second = fakeRun('second');
  const published = await publishProjectAppServerRun({ projectRoot, run: first.run });
  t.after(async () => {
    first.completion.resolve({ status: 'completed' });
    second.completion.resolve({ status: 'completed' });
    await published.result;
  });

  await assert.rejects(
    publishProjectAppServerRun({ projectRoot, run: second.run }),
    (error) => error?.code === 'GENESIS_ACTIVE_RUN_EXISTS',
  );
  assert.equal((await inspectProjectActiveRun({ projectRoot })).state.runId, first.run.runId);
});

test('concurrent stale-lock recovery publishes exactly one active run', async (t) => {
  const projectRoot = await project(t);
  const canonicalRoot = await fs.realpath(projectRoot);
  const identity = createHash('sha256').update(canonicalRoot).digest('hex').slice(0, 32);
  const uid = typeof process.getuid === 'function' ? process.getuid() : 'user';
  const directory = path.join(os.tmpdir(), `genesis-active-${uid}`);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  await fs.writeFile(path.join(directory, `${identity}.lock`), `${JSON.stringify({
    schemaVersion: 1,
    token: 'a'.repeat(48),
    host: os.hostname(),
    pid: 2_147_483_647,
    processIdentity: null,
    startedAt: 0,
    runId: 'stale-active-run',
  })}\n`, { flag: 'wx', mode: 0o600 });

  const first = fakeRun('stale-first');
  const second = fakeRun('stale-second');
  const outcomes = await Promise.allSettled([
    publishProjectAppServerRun({ projectRoot, run: first.run }),
    publishProjectAppServerRun({ projectRoot, run: second.run }),
  ]);
  assert.equal(outcomes.filter(({ status }) => status === 'fulfilled').length, 1);
  const rejected = outcomes.find(({ status }) => status === 'rejected');
  assert.equal(rejected.reason?.code, 'GENESIS_ACTIVE_RUN_EXISTS');
  const winner = outcomes.find(({ status }) => status === 'fulfilled').value;
  assert.ok([
    'genesis-active-stale-first',
    'genesis-active-stale-second',
  ].includes((await inspectProjectActiveRun({ projectRoot })).state.runId));
  first.completion.resolve({ status: 'completed' });
  second.completion.resolve({ status: 'completed' });
  await winner.result;
});

test('publishing validates the complete attributed handle before reserving control', async (t) => {
  const projectRoot = await project(t);
  const fake = fakeRun('validated');
  await assert.rejects(
    publishProjectAppServerRun({
      projectRoot,
      run: {
        ...fake.run,
        onState: null,
      },
    }),
    (error) => error?.code === 'GENESIS_ACTIVE_RUN_HANDLE_INVALID',
  );

  const published = await publishProjectAppServerRun({ projectRoot, run: fake.run });
  fake.completion.resolve({ status: 'completed' });
  await published.result;
});

test('a separate Genesis CLI process can sway the published turn', async (t) => {
  const projectRoot = await project(t);
  const fake = fakeRun('process');
  const published = await publishProjectAppServerRun({ projectRoot, run: fake.run });
  t.after(async () => {
    fake.completion.resolve({ status: 'completed' });
    await published.result;
  });

  const executed = await executeFile(process.execPath, [
    executable,
    'sway',
    'Keep categories optional.',
    '--project-root',
    projectRoot,
    '--json',
  ], { encoding: 'utf8' });
  assert.equal(executed.stderr, '');
  assert.equal(JSON.parse(executed.stdout).accepted.turnId, 'turn-process');
  assert.deepEqual(fake.guidance, ['Keep categories optional.']);
});

test('a sway arriving after the exact turn ends fails without starting another turn', async (t) => {
  const projectRoot = await project(t);
  const fake = fakeRun('late');
  const published = await publishProjectAppServerRun({ projectRoot, run: fake.run });
  fake.setState({ status: 'completed', steerable: false });

  await assert.rejects(
    swayProjectActiveRun({ projectRoot, text: 'This is too late.' }),
    (error) => {
      assert.equal(error?.code, 'CODEX_APP_SERVER_NOT_STEERABLE');
      assert.equal(error?.details?.turnId, 'turn-late');
      return true;
    },
  );
  assert.deepEqual(fake.guidance, []);

  fake.completion.resolve({ status: 'completed' });
  await published.result;
  await assert.rejects(
    inspectProjectActiveRun({ projectRoot }),
    (error) => error?.code === 'GENESIS_ACTIVE_RUN_NOT_FOUND',
  );
});

test('a sway snapshot cannot cross into a successor turn during handoff', async (t) => {
  const projectRoot = await project(t);
  const fake = fakeRun('handoff');
  let stateReads = 0;
  const run = {
    runId: fake.run.runId,
    phase: fake.run.phase,
    get state() {
      const snapshot = fake.run.state;
      stateReads += 1;
      if (stateReads === 2) {
        fake.setState({
          phase: 'DESLOP_MACHINE',
          threadId: 'thread-successor',
          turnId: 'turn-successor',
        });
      }
      return snapshot;
    },
    onState: fake.run.onState,
    result: fake.run.result,
    steer: fake.run.steer,
    interrupt: fake.run.interrupt,
  };
  const published = await publishProjectAppServerRun({ projectRoot, run });
  t.after(async () => {
    fake.completion.resolve({ status: 'completed' });
    await published.result;
  });

  await assert.rejects(
    swayProjectActiveRun({ projectRoot, text: 'Apply this only to the first turn.' }),
    (error) => {
      assert.equal(error?.code, 'GENESIS_ACTIVE_RUN_CHANGED');
      assert.equal(error?.details?.expected?.turnId, 'turn-handoff');
      assert.equal(error?.details?.observed?.turnId, 'turn-successor');
      return true;
    },
  );
  assert.deepEqual(fake.guidance, []);
});

test('control commands fail clearly when the project has no active run', async (t) => {
  const projectRoot = await project(t);
  for (const operation of [
    () => inspectProjectActiveRun({ projectRoot }),
    () => swayProjectActiveRun({ projectRoot, text: 'Please adjust this.' }),
    () => interruptProjectActiveRun({ projectRoot }),
  ]) {
    await assert.rejects(operation, (error) => {
      assert.equal(error?.code, 'GENESIS_ACTIVE_RUN_NOT_FOUND');
      assert.match(error.message, /No active Genesis AI run/u);
      return true;
    });
  }
});

test('the project runner publishes, steers, and cleans sequential direct roles', async (t) => {
  const projectRoot = await project(t);
  const connections = [
    new FakeCodexAppServerConnection(),
    new FakeCodexAppServerConnection(),
    new FakeCodexAppServerConnection(),
  ];
  const published = [];
  const pendingRuns = [];
  let connectCalls = 0;
  const runner = createProjectAppServerRunner({
    appServer: {
      mode: 'shared',
      connect: async () => connections[connectCalls++],
    },
    onRun: async (run, request) => published.push({ request, run }),
    projectRoot,
  });
  t.after(async () => {
    connections.forEach((connection, index) => {
      connection.finishResult({ summary: `cleanup-${index}` });
    });
    await Promise.allSettled(pendingRuns);
  });

  for (const [index, mode] of [
    'REALIZE_PROJECT',
    'DESLOP_MACHINE',
    'ASSESS_SHARED_MACHINE',
  ].entries()) {
    const pending = runner(await directRequest(projectRoot, mode, index));
    pendingRuns.push(pending);
    const entry = await waitForValue(() => published[index]);
    const active = await waitForRunState(entry.run, 'active');
    assert.equal(active.phase, mode);
    assert.deepEqual(
      (await inspectProjectActiveRun({ projectRoot })).state,
      entry.run.state,
    );
    if (index === 0) {
      await entry.run.steer('Keep the reviewed public behavior unchanged.');
      assert.equal(
        connections[index].requests.find(({ method }) => method === 'turn/steer')
          .params.expectedTurnId,
        active.turnId,
      );
    }
    connections[index].finishResult({ summary: `${mode} complete.` });
    assert.deepEqual(await pending, { summary: `${mode} complete.` });
    await assert.rejects(
      inspectProjectActiveRun({ projectRoot }),
      (error) => error?.code === 'GENESIS_ACTIVE_RUN_NOT_FOUND',
    );
  }
  assert.equal(connectCalls, 3);
});

test('the project runner resumes a supplied session only for its first role', async (t) => {
  const projectRoot = await project(t);
  const sessionId = 'existing-codex-thread';
  assert.throws(
    () => createProjectAppServerRunner({
      projectRoot,
      sessionId: 'not a thread id',
    }),
    (error) => error?.code === 'GENESIS_APP_SERVER_SELECTION_INVALID',
  );
  assert.throws(
    () => createProjectAppServerRunner({
      appServer: { mode: 'standalone' },
      projectRoot,
      sessionId,
    }),
    (error) => error?.code === 'GENESIS_APP_SERVER_SELECTION_INVALID',
  );

  const connections = [
    new FakeCodexAppServerConnection(),
    new FakeCodexAppServerConnection(),
  ];
  const published = [];
  let connectCalls = 0;
  const runner = createProjectAppServerRunner({
    appServer: {
      mode: 'shared',
      connect: async () => connections[connectCalls++],
    },
    onRun: async (run, request) => published.push({ request, run }),
    projectRoot,
    sessionId,
  });

  const firstPending = runner(await directRequest(
    projectRoot,
    'REALIZE_PROJECT',
    'existing-session',
  ));
  const first = await waitForValue(() => published[0]);
  await waitForRunState(first.run, 'active');
  assert.equal(first.request.sessionId, sessionId);
  assert.equal(
    connections[0].requests.filter(({ method }) => method === 'thread/resume').length,
    1,
  );
  assert.equal(
    connections[0].requests.find(({ method }) => method === 'thread/resume').params.threadId,
    sessionId,
  );
  assert.equal(
    connections[0].requests.some(({ method }) => method === 'thread/start'),
    false,
  );
  connections[0].finishResult(
    { summary: 'The existing session completed the first role.' },
    'completed',
    { threadId: sessionId },
  );
  await firstPending;

  const secondPending = runner(await directRequest(
    projectRoot,
    'DESLOP_MACHINE',
    'fresh-session',
  ));
  const second = await waitForValue(() => published[1]);
  await waitForRunState(second.run, 'active');
  assert.equal(second.request.sessionId, undefined);
  assert.equal(
    connections[1].requests.filter(({ method }) => method === 'thread/start').length,
    1,
  );
  assert.equal(
    connections[1].requests.some(({ method }) => method === 'thread/resume'),
    false,
  );
  connections[1].finishResult({ summary: 'The later role used a fresh session.' });
  await secondPending;
  assert.equal(connectCalls, 2);
});

test('the project runner rejects an unknown role before opening an app-server connection', async (t) => {
  const projectRoot = await project(t);
  let connectCalls = 0;
  const runner = createProjectAppServerRunner({
    appServer: {
      mode: 'shared',
      connect: async () => {
        connectCalls += 1;
        return new FakeCodexAppServerConnection();
      },
    },
    projectRoot,
  });
  await assert.rejects(
    runner({
      mode: 'UNKNOWN_ROLE',
      prompt: 'This unsupported request must not start.',
      workspaceRoot: projectRoot,
    }),
    (error) => (
      error?.code === 'GENESIS_APP_SERVER_REQUEST_INVALID'
      && error.details?.mode === 'UNKNOWN_ROLE'
    ),
  );
  assert.equal(connectCalls, 0);
});

test('a hanging shared connection close cannot retain the completed result or project control', async (t) => {
  const projectRoot = await project(t);
  class HangingCloseConnection extends FakeCodexAppServerConnection {
    async close() {
      this.closeStarted = true;
      return new Promise(() => {});
    }
  }
  const connection = new HangingCloseConnection();
  const published = Promise.withResolvers();
  const runner = createProjectAppServerRunner({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
      rpcTimeoutMilliseconds: 15,
    },
    onRun: async (run) => published.resolve(run),
    projectRoot,
  });
  const pending = runner(await directRequest(projectRoot, 'DESLOP_MACHINE', 'hanging-close'));
  const run = await published.promise;
  await waitForRunState(run, 'active');
  connection.finishResult({ summary: 'The candidate is already clear.' });
  await assert.rejects(
    pending,
    (error) => (
      error?.code === 'CODEX_APP_SERVER_TIMEOUT'
      && error.details?.operation === 'connection/close'
    ),
  );
  assert.equal(connection.closeStarted, true);
  await assert.rejects(
    inspectProjectActiveRun({ projectRoot }),
    (error) => error?.code === 'GENESIS_ACTIVE_RUN_NOT_FOUND',
  );
});

test('a losing direct-role publication starts no shared turn', async (t) => {
  const projectRoot = await project(t);
  const blocker = fakeRun('blocker');
  const published = await publishProjectAppServerRun({ projectRoot, run: blocker.run });
  t.after(async () => {
    blocker.completion.resolve({ status: 'completed' });
    await published.result;
  });
  let connectCalls = 0;
  const runner = createProjectAppServerRunner({
    appServer: {
      mode: 'shared',
      connect: async () => {
        connectCalls += 1;
        return new FakeCodexAppServerConnection();
      },
    },
    projectRoot,
  });
  await assert.rejects(
    runner(await directRequest(projectRoot, 'AUTHOR_PROGRAM', 'loser')),
    (error) => error?.code === 'GENESIS_ACTIVE_RUN_EXISTS',
  );
  assert.equal(connectCalls, 0);
});
