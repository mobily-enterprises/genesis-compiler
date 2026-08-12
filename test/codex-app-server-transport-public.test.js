import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';

import {
  assertConversionPlannerInputWithinLimit,
  atomicCompilerAppServerArguments,
  codexAppServerArguments,
  codexAppServerExecutionParams,
  MAX_CODEX_APP_SERVER_RPC_TIMEOUT_MILLISECONDS,
  MAX_CONVERSION_PLANNER_INPUT_CHARACTERS,
  prepareOwnedAppServerRoleState,
  secureAppServerResumeParams,
  startCodexAppServerRun,
  startOwnedAppServerProcess,
} from '../src/index/runner.js';
import {
  DIRECT_CODEX_MAX_JSONL_BYTES,
  DIRECT_CODEX_NO_TOOL_CAPABILITIES,
  DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES,
  createDirectCodexAppServerRunner,
  runDirectCodexRole,
} from '../src/index/direct-codex-role.js';
import {
  createCodexAppServerJsonlConnection,
} from '../src/index/codex-app-server-transport.js';
import {
  FakeCodexAppServerConnection as FakeConnection,
  assertInstalledCodexResponseSchema,
  synchronizerReport,
  waitForRunState as waitForState,
} from './codex-app-server-fixture.js';

function capsule(mode) {
  const snapshot = {
    program: null,
    implementation: null,
    auxiliaryImplementations: [],
  };
  return {
    capsuleVersion: 1,
    mode,
    target: { programPath: 'genesis/example.md', implementationPath: 'src/example.js' },
    previous: snapshot,
    current: snapshot,
    parsedProgram: null,
    sourceFacts: null,
    sourceSurfaceEvidence: null,
    resolvedReferences: [],
    semanticDefaults: null,
    resolutionDiagnostics: [],
    compilationHints: [],
    retainedPackageContext: null,
    technologyStack: null,
    runnerProfile: null,
    sharedTypes: null,
    compilerAssets: {},
    dependencyHash: 'sha256:a',
    contextHash: 'sha256:b',
  };
}

function wholeProjectPlannerContext(overrides = {}) {
  return {
    contextVersion: 7,
    task: 'convert-existing-codebase',
    selectedScopes: [],
    workingTreeChanges: [],
    inventory: { acceptedPrograms: [], runtimeResources: [] },
    packageDescriptorObligations: [],
    sourceGraph: { resourceEdges: [] },
    ...overrides,
  };
}

async function workspace(t, contextOrMode = 'PROGRAM_TO_IMPLEMENTATION') {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-app-server-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, '.genesis'), { recursive: true });
  await fs.writeFile(
    path.join(root, '.genesis/context.json'),
    `${JSON.stringify(
      typeof contextOrMode === 'string' ? capsule(contextOrMode) : contextOrMode,
    )}\n`,
  );
  await fs.mkdir(path.join(root, 'src'));
  await fs.writeFile(path.join(root, 'src/example.js'), 'export const example = true;\n');
  return root;
}

function emitMebibyteReasoningItems(connection, active, count) {
  const summary = 'x'.repeat(1024 * 1024);
  for (let index = 0; index < count; index += 1) {
    connection.emit('item/completed', {
      threadId: active.threadId,
      turnId: active.turnId,
      item: {
        id: `budget-reasoning-${index}`,
        type: 'reasoning',
        summary: [summary],
        content: [],
      },
    });
  }
}

test('the conversion planner character limit accepts its boundary and rejects one more', () => {
  const exact = 'x'.repeat(MAX_CONVERSION_PLANNER_INPUT_CHARACTERS);
  assert.equal(assertConversionPlannerInputWithinLimit(exact), exact);
  assert.throws(
    () => assertConversionPlannerInputWithinLimit(`${exact}x`),
    (error) => (
      error?.code === 'CONVERSION_PLANNER_INPUT_TOO_LARGE'
      && error.details?.maximumCharacters === MAX_CONVERSION_PLANNER_INPUT_CHARACTERS
      && error.details?.observedCharacters === MAX_CONVERSION_PLANNER_INPUT_CHARACTERS + 1
    ),
  );
});

test('standalone and shared tool roles use direct YOLO app-server execution', () => {
  const thread = codexAppServerExecutionParams({
    cwd: '/workspace',
    permission: null,
    toolsEnabled: true,
    transportMode: 'standalone',
    turn: false,
  });
  assert.deepEqual(thread, { sandbox: 'danger-full-access' });
  assert.equal(Object.hasOwn(thread, 'permissions'), false);

  const turn = codexAppServerExecutionParams({
    cwd: '/workspace',
    permission: null,
    toolsEnabled: true,
    transportMode: 'standalone',
    turn: true,
  });
  assert.deepEqual(turn, {
    sandboxPolicy: {
      type: 'dangerFullAccess',
    },
  });
  assert.equal(Object.hasOwn(turn, 'permissions'), false);

  assert.deepEqual(codexAppServerExecutionParams({
    cwd: '/workspace',
    permission: ':read-only',
    toolsEnabled: false,
    transportMode: 'standalone',
    turn: true,
  }), { permissions: ':read-only' });
  assert.deepEqual(codexAppServerExecutionParams({
    cwd: '/host/private-candidate',
    permission: null,
    toolsEnabled: true,
    transportMode: 'shared',
    turn: true,
  }), { sandboxPolicy: { type: 'dangerFullAccess' } });
});

test('no-tool and atomic resume params omit start-only fields', () => {
  const directRole = {
    disableTools: true,
    disabledCapabilities: ['deferred_executor', 'shell_tool', 'unified_exec'],
    enabledCapabilities: [],
    model: 'gpt-5.6-sol',
  };
  for (const resume of [
    secureAppServerResumeParams({
      cwd: '/workspace',
      directRole,
      permission: ':read-only',
      transportMode: 'standalone',
    }),
    secureAppServerResumeParams({
      cwd: '/workspace',
      directRole: null,
      permission: ':read-only',
      transportMode: 'standalone',
    }),
  ]) {
    assert.deepEqual(resume.runtimeWorkspaceRoots, []);
    assert.equal(resume.permissions, ':read-only');
    for (const unsupported of ['environments', 'serviceName', 'ephemeral']) {
      assert.equal(Object.hasOwn(resume, unsupported), false, unsupported);
    }
  }
});


async function installedCodexCommand() {
  for (const directory of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    const command = path.join(directory, process.platform === 'win32' ? 'codex.exe' : 'codex');
    try {
      await fs.access(command);
      return command;
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error?.code)) throw error;
    }
  }
  return null;
}

test('the JSONL client handles requests, notifications, and server requests', async (t) => {
  const serverOutput = new PassThrough();
  const clientOutput = new PassThrough();
  const connection = createCodexAppServerJsonlConnection({
    readable: serverOutput,
    writable: clientOutput,
  });
  t.after(() => connection.close());
  let clientLine = '';
  const messages = [];
  clientOutput.on('data', (chunk) => {
    clientLine += chunk.toString('utf8');
    const lines = clientLine.split('\n');
    clientLine = lines.pop() || '';
    for (const line of lines) if (line) messages.push(JSON.parse(line));
  });
  const pending = connection.request('initialize', { clientInfo: { name: 'test' } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(messages[0], {
    id: 1,
    method: 'initialize',
    params: { clientInfo: { name: 'test' } },
  });
  serverOutput.write(`${JSON.stringify({ id: 1, result: { ok: true } })}\n`);
  assert.deepEqual(await pending, { ok: true });
  connection.notify('initialized', {});
  connection.setRequestHandler(async (method, params) => ({ method, params }));
  serverOutput.write(`${JSON.stringify({
    id: 90,
    method: 'item/tool/call',
    params: { tool: 'candidate_read' },
  })}\n`);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(messages.at(-1), {
    id: 90,
    result: {
      method: 'item/tool/call',
      params: { tool: 'candidate_read' },
    },
  });
});

test('the JSONL client preserves split UTF-8 and dispatches the final unterminated record', async (t) => {
  const serverOutput = new PassThrough();
  const clientOutput = new PassThrough();
  const connection = createCodexAppServerJsonlConnection({
    readable: serverOutput,
    writable: clientOutput,
  });
  t.after(() => connection.close());
  const pending = connection.request('thread/read', { threadId: 'thread-unicode' });
  const response = Buffer.from(JSON.stringify({
    id: 1,
    result: {
      sourceOperation: 'replace café with crème brûlée 🧭',
    },
  }), 'utf8');
  const split = response.indexOf(Buffer.from('é')) + 1;
  serverOutput.write(response.subarray(0, split));
  serverOutput.write(response.subarray(split));
  serverOutput.end();
  assert.deepEqual(await pending, {
    sourceOperation: 'replace café with crème brûlée 🧭',
  });
});

test('the JSONL client rejects an oversized completed record', async (t) => {
  const serverOutput = new PassThrough();
  const clientOutput = new PassThrough();
  const connection = createCodexAppServerJsonlConnection({
    readable: serverOutput,
    writable: clientOutput,
  });
  t.after(() => connection.close());
  const disconnected = new Promise((resolve) => connection.onDisconnect(resolve));
  serverOutput.write(`${JSON.stringify({
    method: 'oversized/event',
    params: { text: 'x'.repeat(16 * 1024 * 1024) },
  })}\n`);
  const error = await disconnected;
  assert.equal(error.code, 'CODEX_APP_SERVER_PROTOCOL_INVALID');
  assert.match(error.message, /oversized JSONL record/u);
});

test('the installed app-server accepts ordinary YOLO thread and turn parameters', async (t) => {
  const command = await installedCodexCommand();
  if (command === null) {
    t.skip('Codex is not installed in this test environment.');
    return;
  }
  const roleHome = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-real-app-server-'));
  t.after(() => fs.rm(roleHome, { recursive: true, force: true }));
  const child = spawn(command, codexAppServerArguments({
    disabledCapabilities: DIRECT_CODEX_NO_TOOL_CAPABILITIES,
  }), {
    cwd: roleHome,
    env: { ...process.env, CODEX_HOME: roleHome },
    shell: false,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    if (stderr.length < 16_384) stderr += chunk.toString('utf8');
  });
  const closed = new Promise((resolve) => child.once('close', resolve));
  const connection = createCodexAppServerJsonlConnection({
    readable: child.stdout,
    writable: child.stdin,
    async close() {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      const timeout = new Promise((resolve) => {
        const timer = setTimeout(resolve, 2_000);
        timer.unref?.();
      });
      await Promise.race([closed, timeout]);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    },
  });
  t.after(() => connection.close());
  const initialized = await connection.request('initialize', {
    clientInfo: {
      name: 'genesis_acceptance',
      title: 'Genesis Acceptance',
      version: '0.1.0',
    },
    capabilities: { experimentalApi: true },
  });
  assert.equal(typeof initialized.userAgent, 'string', stderr);
  connection.notify('initialized', {});
  const yoloStarted = await connection.request('thread/start', {
    approvalPolicy: 'never',
    config: { project_doc_max_bytes: 0 },
    cwd: roleHome,
    ephemeral: true,
    model: 'gpt-5.5',
    runtimeWorkspaceRoots: [roleHome],
    sandbox: 'danger-full-access',
  });
  assert.equal(yoloStarted.sandbox?.type, 'dangerFullAccess', stderr);
  await assert.rejects(
    connection.request('turn/start', {
      approvalPolicy: 'never',
      cwd: roleHome,
      input: [{ type: 'text', text: 'This turn must never start.' }],
      sandboxPolicy: { type: 'dangerFullAccess' },
      threadId: '01900000-0000-7000-8000-000000000002',
    }),
    (error) => (
      error.code === 'CODEX_APP_SERVER_REQUEST_FAILED'
      && /thread.*not found|not found.*thread/iu.test(error.details?.rpcMessage || '')
      && !/sandboxPolicy|dangerFullAccess/iu.test(error.details?.rpcMessage || '')
    ),
  );
  await connection.close();
});

test('an atomic app-server conversion turn accepts its staged module context without synchronization fields', async (t) => {
  const root = await workspace(t, {
    contextVersion: 2,
    task: 'align-implementation',
    planId: 'sha256:test-conversion-plan',
    module: { genesisFile: 'genesis/example.md', primary: 'src/example.js' },
    target: { allowedPaths: ['src/example.js'], allowedPathPrefixes: [] },
  });
  const connection = new FakeConnection();
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'Align this reviewed conversion module.',
    mode: 'CONVERT_PROJECT',
    allowedPaths: ['src/example.js'],
  });
  const active = await waitForState(run, 'active');
  const turnStart = connection.requests.find(({ method }) => method === 'turn/start');
  const outputSchema = assertInstalledCodexResponseSchema(turnStart.params.outputSchema);
  assert.equal(Object.hasOwn(outputSchema.properties.operations.items, 'oneOf'), false);
  assert.deepEqual(
    outputSchema.properties.operations.items.anyOf.map((operation) => (
      operation.properties.operation.const
    )),
    ['write', 'delete', 'replace'],
  );
  const contextResult = await connection.requestHandler('item/tool/call', {
    threadId: active.threadId,
    turnId: active.turnId,
    tool: 'candidate_read',
    arguments: { path: '.genesis/context.json' },
  });
  assert.equal(contextResult.success, true);
  assert.equal(
    JSON.parse(JSON.parse(contextResult.contentItems[0].text).content).task,
    'align-implementation',
  );
  connection.finish('CONVERT_PROJECT', 'completed', [{
    operation: 'replace',
    path: 'src/example.js',
    encoding: 'utf8',
    before: 'true',
    after: 'false',
  }]);
  const result = await run.result;
  assert.equal(result.status, 'updated');
  assert.equal(
    await fs.readFile(path.join(root, 'src/example.js'), 'utf8'),
    'export const example = false;\n',
  );
});

test('only a blocked whole-project planner may materialize a proposal candidate', async (t) => {
  await t.test('a v7 planner applies the exact blocked proposal for controller review', async (t) => {
    const root = await workspace(t, wholeProjectPlannerContext());
    const proposalPath = '.genesis/conversion-proposal.json';
    const proposal = {
      schemaVersion: 5,
      status: 'blocked',
      summary: 'The public boundary remains ambiguous.',
      blueprint: null,
      modules: [],
      packageBoundaryChanges: [],
      finalArtifacts: [],
      anchorExpansion: [],
      unrelatedPaths: [],
      diagnostics: ['The exact public provider cannot be established safely.'],
    };
    const connection = new FakeConnection();
    const run = startCodexAppServerRun({
      appServer: {
        mode: 'shared',
        connect: async () => connection,
      },
      workspaceRoot: root,
      prompt: 'Write the complete blocked conversion proposal for review.',
      mode: 'CONVERT_PROJECT',
      allowedPaths: [proposalPath],
    });
    await waitForState(run, 'active');
    connection.finishResult({
      report: {
        ...synchronizerReport('CONVERT_PROJECT', 'blocked'),
        summary: proposal.summary,
        diagnostics: proposal.diagnostics,
      },
      operations: [{
        operation: 'write',
        path: proposalPath,
        encoding: 'utf8',
        content: `${JSON.stringify(proposal)}\n`,
        executable: false,
      }],
    });
    assert.equal((await run.result).status, 'blocked');
    assert.deepEqual(
      JSON.parse(await fs.readFile(path.join(root, proposalPath), 'utf8')),
      proposal,
    );
  });

  await t.test('unchanged planner and blocked implementation reports remain write-free', async (t) => {
    for (const role of [
      {
        label: 'unchanged planner',
        context: wholeProjectPlannerContext(),
        allowedPaths: ['.genesis/conversion-proposal.json'],
        status: 'unchanged',
        operation: {
          operation: 'write',
          path: '.genesis/conversion-proposal.json',
          encoding: 'utf8',
          content: '{}\n',
          executable: false,
        },
      },
      {
        label: 'blocked conversion implementation',
        context: {
          contextVersion: 2,
          task: 'align-implementation',
          planId: 'sha256:test-conversion-plan',
          module: { genesisFile: 'genesis/example.md', primary: 'src/example.js' },
          target: { allowedPaths: ['src/example.js'], allowedPathPrefixes: [] },
        },
        allowedPaths: ['src/example.js'],
        status: 'blocked',
        operation: {
          operation: 'replace',
          path: 'src/example.js',
          encoding: 'utf8',
          before: 'true',
          after: 'false',
        },
      },
    ]) {
      await t.test(role.label, async (t) => {
        const root = await workspace(t, role.context);
        const connection = new FakeConnection();
        const run = startCodexAppServerRun({
          appServer: {
            mode: 'shared',
            connect: async () => connection,
          },
          workspaceRoot: root,
          prompt: 'This report must not retain candidate operations.',
          mode: 'CONVERT_PROJECT',
          allowedPaths: role.allowedPaths,
        });
        await waitForState(run, 'active');
        connection.finishResult({
          report: synchronizerReport('CONVERT_PROJECT', role.status),
          operations: [role.operation],
        });
        await assert.rejects(
          run.result,
          (error) => (
            error.code === 'CODEX_RESULT_INVALID'
            && /non-updated atomic compiler report/u.test(error.message)
          ),
        );
        assert.equal(
          await fs.readFile(path.join(root, 'src/example.js'), 'utf8'),
          'export const example = true;\n',
        );
      });
    }
  });
});

test('only whole-project conversion planning receives the 24 MiB atomic app-server budget', async (t) => {
  await t.test('the v7 planner can complete after more than 16 MiB of evidence events', async (t) => {
    const root = await workspace(t, wholeProjectPlannerContext());
    const connection = new FakeConnection();
    const run = startCodexAppServerRun({
      appServer: {
        mode: 'shared',
        connect: async () => connection,
      },
      workspaceRoot: root,
      prompt: 'Plan the bounded whole-project conversion.',
      mode: 'CONVERT_PROJECT',
    });
    const active = await waitForState(run, 'active');
    emitMebibyteReasoningItems(connection, active, 17);
    assert.equal(run.state.status, 'active');
    connection.finish('CONVERT_PROJECT');
    assert.equal((await run.result).status, 'unchanged');
  });

  await t.test('the v7 planner still stops exactly at 24 MiB', async (t) => {
    const root = await workspace(t, wholeProjectPlannerContext());
    const connection = new FakeConnection();
    const run = startCodexAppServerRun({
      appServer: {
        mode: 'shared',
        connect: async () => connection,
      },
      workspaceRoot: root,
      prompt: 'Plan the bounded whole-project conversion.',
      mode: 'CONVERT_PROJECT',
    });
    const active = await waitForState(run, 'active');
    connection.emit('item/started', {
      threadId: active.threadId,
      turnId: active.turnId,
      item: { id: 'budget-command', type: 'commandExecution' },
    });
    connection.emit('item/completed', {
      threadId: active.threadId,
      turnId: active.turnId,
      item: { id: 'budget-command', type: 'commandExecution', output: 'observed' },
    });
    connection.emit('item/started', {
      threadId: active.threadId,
      turnId: active.turnId,
      item: { id: 'budget-file-change', type: 'fileChange' },
    });
    connection.emit('item/completed', {
      threadId: active.threadId,
      turnId: active.turnId,
      item: { id: 'budget-file-change', type: 'fileChange', changes: [] },
    });
    emitMebibyteReasoningItems(connection, active, 24);
    await assert.rejects(
      run.result,
      (error) => (
        error.code === 'CODEX_APP_SERVER_BUDGET_EXCEEDED'
        && error.details?.budget === 'jsonlBytes'
        && error.details?.limit === 24 * 1024 * 1024
        && error.details?.observed > error.details.limit
        && error.details?.counts?.jsonlBytes === error.details.observed
        && error.details?.counts?.modelStartedActions === 2
        && error.details?.counts?.commandToolActions === 1
        && error.details?.counts?.fileChangeActions === 1
        && error.details?.counts?.toolResultBytes > 0
      ),
    );
    assert.equal(connection.requests.some(({ method }) => method === 'turn/interrupt'), true);
  });

  for (const role of [
    {
      label: 'v2 conversion implementation',
      mode: 'CONVERT_PROJECT',
      context: {
        contextVersion: 2,
        task: 'align-implementation',
        planId: 'sha256:test-conversion-plan',
        module: { genesisFile: 'genesis/example.md', primary: 'src/example.js' },
        target: { allowedPaths: ['src/example.js'], allowedPathPrefixes: [] },
      },
    },
    {
      label: 'atomic synchronization',
      mode: 'PROGRAM_TO_IMPLEMENTATION',
      context: capsule('PROGRAM_TO_IMPLEMENTATION'),
    },
  ]) {
    await t.test(`${role.label} remains bounded at 16 MiB`, async (t) => {
      const root = await workspace(t, role.context);
      const connection = new FakeConnection();
      const run = startCodexAppServerRun({
        appServer: {
          mode: 'shared',
          connect: async () => connection,
        },
        workspaceRoot: root,
        prompt: 'Perform only the bounded atomic role.',
        mode: role.mode,
      });
      const active = await waitForState(run, 'active');
      emitMebibyteReasoningItems(connection, active, 16);
      await assert.rejects(
        run.result,
        (error) => (
          error.code === 'CODEX_APP_SERVER_BUDGET_EXCEEDED'
          && error.details?.budget === 'jsonlBytes'
          && error.details?.limit === 16 * 1024 * 1024
          && error.details?.observed > error.details.limit
          && error.details?.counts?.jsonlBytes === error.details.observed
        ),
      );
    });
  }
});

test('an atomic app-server role rejects an obsolete planner context before connecting', async (t) => {
  const root = await workspace(t, wholeProjectPlannerContext({ contextVersion: 6 }));
  let connectCalls = 0;
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => {
        connectCalls += 1;
        return new FakeConnection();
      },
    },
    workspaceRoot: root,
    prompt: 'This malformed conversion role must not start.',
    mode: 'CONVERT_PROJECT',
    allowedPaths: ['src/example.js'],
  });
  await assert.rejects(
    run.result,
    (error) => error?.code === 'ATOMIC_RUNNER_CONTEXT_INVALID',
  );
  assert.equal(connectCalls, 0);
});

test('the v7 app-server planner rejects malformed accepted behavior before connecting', async (t) => {
  const root = await workspace(t, wholeProjectPlannerContext({
    inventory: {
      runtimeResources: [],
      acceptedPrograms: [{
        preamble: 'Accepted behavior.',
        contracts: [{
          name: 'run()',
          kind: 'function',
          owner: null,
          memberKind: null,
          description: 'Runs the accepted behavior.',
          typeReferences: [42],
        }],
        semanticDefaults: { references: [], definitions: [] },
      }],
    },
  }));
  let connectCalls = 0;
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => {
        connectCalls += 1;
        return new FakeConnection();
      },
    },
    workspaceRoot: root,
    prompt: 'This malformed accepted behavior must not start.',
    mode: 'CONVERT_PROJECT',
    allowedPaths: ['.genesis/conversion-proposal.json'],
  });
  await assert.rejects(
    run.result,
    (error) => error?.code === 'ATOMIC_RUNNER_CONTEXT_INVALID',
  );
  assert.equal(connectCalls, 0);
});

test('the v7 app-server planner requires controller runtime-resource evidence', async (t) => {
  for (const [label, context] of [
    [
      'runtime resource inventory',
      wholeProjectPlannerContext({ inventory: { acceptedPrograms: [] } }),
    ],
    [
      'resource graph edges',
      wholeProjectPlannerContext({ sourceGraph: {} }),
    ],
  ]) {
    await t.test(label, async (t) => {
      const root = await workspace(t, context);
      let connectCalls = 0;
      const run = startCodexAppServerRun({
        appServer: {
          mode: 'shared',
          connect: async () => {
            connectCalls += 1;
            return new FakeConnection();
          },
        },
        workspaceRoot: root,
        prompt: 'This incomplete conversion role must not start.',
        mode: 'CONVERT_PROJECT',
        allowedPaths: ['.genesis/conversion-proposal.json'],
      });
      await assert.rejects(
        run.result,
        (error) => error?.code === 'ATOMIC_RUNNER_CONTEXT_INVALID',
      );
      assert.equal(connectCalls, 0);
    });
  }
});

test('the exact conversion planner turn input is capped before app-server connection', async (t) => {
  const root = await workspace(t, wholeProjectPlannerContext());
  let connectCalls = 0;
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => {
        connectCalls += 1;
        return new FakeConnection();
      },
    },
    workspaceRoot: root,
    prompt: 'x'.repeat(MAX_CONVERSION_PLANNER_INPUT_CHARACTERS),
    mode: 'CONVERT_PROJECT',
  });
  await assert.rejects(
    run.result,
    (error) => (
      error?.code === 'CONVERSION_PLANNER_INPUT_TOO_LARGE'
      && error.details?.maximumCharacters === MAX_CONVERSION_PLANNER_INPUT_CHARACTERS
      && error.details?.observedCharacters > error.details.maximumCharacters
    ),
  );
  assert.equal(connectCalls, 0);
});

test('the planner-specific input cap does not relabel a v2 conversion implementation turn', async (t) => {
  const root = await workspace(t, {
    contextVersion: 2,
    task: 'align-implementation',
    planId: 'sha256:test-conversion-plan',
    module: { genesisFile: 'genesis/example.md', primary: 'src/example.js' },
    target: { allowedPaths: ['src/example.js'], allowedPathPrefixes: [] },
  });
  const connection = new FakeConnection();
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'x'.repeat(MAX_CONVERSION_PLANNER_INPUT_CHARACTERS),
    mode: 'CONVERT_PROJECT',
    allowedPaths: ['src/example.js'],
  });
  await waitForState(run, 'active');
  connection.finish('CONVERT_PROJECT');
  assert.equal((await run.result).status, 'unchanged');
});

test('the active shared run streams attributed summaries and steers the exact turn', async (t) => {
  const root = await workspace(t);
  const artifactDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-app-server-evidence-'));
  t.after(() => fs.rm(artifactDirectory, { recursive: true, force: true }));
  const connection = new FakeConnection();
  const events = [];
  const states = [];
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    artifactDirectory,
    workspaceRoot: root,
    prompt: 'Return an unchanged atomic report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
    phase: 'machine-build',
    runId: 'genesis-test-run',
    allowedPaths: ['src/example.js'],
    onEvent: async (event) => events.push(event),
  });
  run.onState(() => {
    throw new Error('UI observer failure');
  });
  run.onState((state) => states.push(state));
  const active = await waitForState(run, 'active');
  assert.equal(active.steerable, true);
  assert.equal(active.threadId, 'thread-genesis');
  assert.equal(active.turnId, 'turn-genesis');

  const toolResult = await connection.requestHandler('item/tool/call', {
    threadId: active.threadId,
    turnId: active.turnId,
    tool: 'candidate_read',
    arguments: { path: 'src/example.js' },
  });
  assert.equal(toolResult.success, true);
  assert.match(toolResult.contentItems[0].text, /export const example/u);
  await assert.rejects(
    connection.requestHandler('item/tool/call', {
      threadId: active.threadId,
      turnId: active.turnId,
      tool: 'candidate_write',
      arguments: { path: 'src/example.js', content: 'changed' },
    }),
    (error) => error.code === 'CODEX_APP_SERVER_TOOL_REJECTED',
  );

  const accepted = await Promise.all([
    run.steer('Keep the existing exported name.'),
    run.steer('Preserve the public import path too.'),
  ]);
  assert.deepEqual(accepted.map(({ turnId }) => turnId), [
    'turn-genesis',
    'turn-genesis',
  ]);
  const steers = connection.requests.filter(({ method }) => method === 'turn/steer');
  assert.deepEqual(
    steers.map(({ params }) => params.expectedTurnId),
    ['turn-genesis', 'turn-genesis'],
  );

  connection.emit('item/completed', {
    completedAtMs: Date.now(),
    threadId: active.threadId,
    turnId: active.turnId,
    item: {
      id: 'reasoning-1',
      type: 'reasoning',
      summary: ['Keeping the public export stable.'],
      content: ['PRIVATE RAW REASONING MUST NOT BE FORWARDED'],
    },
  });
  connection.finish('PROGRAM_TO_IMPLEMENTATION', 'completed', [{
    operation: 'replace',
    path: 'src/example.js',
    encoding: 'utf8',
    before: 'export const example = true;',
    after: 'export const example = false;',
  }]);
  const result = await run.result;
  assert.equal(result.status, 'updated');
  assert.equal(
    await fs.readFile(path.join(root, 'src/example.js'), 'utf8'),
    'export const example = false;\n',
  );
  assert.equal(result.runner.runId, 'genesis-test-run');
  assert.equal(result.runner.isolation, 'controller-dynamic-tools-and-envelope-v1');
  const reasoning = events.find(({ code }) => code === 'CODEX_REASONING_SUMMARY');
  assert.equal(reasoning.message, 'Keeping the public export stable.');
  assert.equal(reasoning.runId, 'genesis-test-run');
  assert.equal(reasoning.phase, 'machine-build');
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE RAW REASONING/u);
  assert.doesNotMatch(
    await fs.readFile(result.runner.eventLogPath, 'utf8'),
    /PRIVATE RAW REASONING/u,
  );
  assert.equal(states.at(-1).status, 'completed');
  await assert.rejects(
    run.steer('This is too late.'),
    (error) => error.code === 'CODEX_APP_SERVER_NOT_STEERABLE',
  );

  const threadStart = connection.requests.find(({ method }) => method === 'thread/start');
  assert.equal(threadStart.params.permissions, ':read-only');
  assert.equal(Object.hasOwn(threadStart.params, 'sandbox'), false);
  assert.equal(threadStart.params.ephemeral, true);
  assert.deepEqual(threadStart.params.runtimeWorkspaceRoots, []);
  assert.deepEqual(threadStart.params.environments, []);
  assert.equal(threadStart.params.config.features.shell_tool, false);
  assert.equal(threadStart.params.config.project_doc_max_bytes, 0);
  assert.deepEqual(
    threadStart.params.dynamicTools.map(({ name }) => name),
    ['candidate_list', 'candidate_read'],
  );
  const turnStart = connection.requests.find(({ method }) => method === 'turn/start');
  assert.equal(turnStart.params.permissions, ':read-only');
  assert.deepEqual(turnStart.params.environments, []);
  assert.equal(Object.hasOwn(turnStart.params, 'sandboxPolicy'), false);
  assert.equal(turnStart.params.outputSchema.type, 'object');
});

test('a terminal notification before exact thread adoption cannot supply the result', async (t) => {
  const root = await workspace(t);
  class EarlyTerminalConnection extends FakeConnection {
    async request(method, params) {
      if (method === 'thread/start') {
        this.emit('thread/started', { thread: { id: 'thread-genesis' } });
        this.emit('turn/completed', {
          threadId: 'thread-genesis',
          turn: {
            id: 'turn-forged',
            status: 'completed',
            items: [{
              id: 'forged-final',
              type: 'agentMessage',
              phase: 'final_answer',
              text: JSON.stringify({ forged: true }),
            }],
          },
        });
      }
      return super.request(method, params);
    }
  }
  const connection = new EarlyTerminalConnection();
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
  });
  await waitForState(run, 'active');
  connection.finish('PROGRAM_TO_IMPLEMENTATION');
  assert.equal((await run.result).status, 'unchanged');
});

test('starting-turn observers cannot inject lifecycle before synchronous turn dispatch', async (t) => {
  const root = await workspace(t);
  class DispatchObservedConnection extends FakeConnection {
    constructor() {
      super();
      this.turnStartInvoked = false;
    }

    async request(method, params) {
      if (method === 'turn/start') this.turnStartInvoked = true;
      return super.request(method, params);
    }
  }
  const connection = new DispatchObservedConnection();
  const checked = Promise.withResolvers();
  let scheduled = false;
  let beforeDispatch = null;
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
  });
  run.onState((state) => {
    if (state.status !== 'starting-turn' || scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      beforeDispatch = !connection.turnStartInvoked;
      if (beforeDispatch) {
        connection.emit('turn/completed', {
          threadId: state.threadId,
          turn: {
            id: 'turn-genesis',
            status: 'completed',
            items: [{
              id: 'forged-final',
              type: 'agentMessage',
              phase: 'final_answer',
              text: JSON.stringify({ forged: true }),
            }],
          },
        });
      }
      checked.resolve();
    });
  });
  await checked.promise;
  assert.equal(beforeDispatch, false);
  await waitForState(run, 'active');
  connection.finish('PROGRAM_TO_IMPLEMENTATION');
  assert.equal((await run.result).status, 'unchanged');
});

test('thread start rejects a conflicting pre-response thread notification', async (t) => {
  const root = await workspace(t);
  const events = [];
  const states = [];
  class ConflictingThreadConnection extends FakeConnection {
    async request(method, params) {
      if (method === 'thread/start') {
        this.emit('thread/started', { thread: { id: 'thread-notified' } });
      }
      return super.request(method, params);
    }
  }
  const connection = new ConflictingThreadConnection();
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
    onEvent: async (event) => events.push(event),
  });
  run.onState((state) => states.push(state));
  await assert.rejects(
    run.result,
    (error) => error.code === 'CODEX_APP_SERVER_PROTOCOL_INVALID',
  );
  assert.equal(connection.requests.some(({ method }) => method === 'turn/start'), false);
  assert.equal(
    events.some(({ code, details }) => (
      code === 'CODEX_THREAD_STARTED'
      && details?.threadId === 'thread-notified'
    )),
    false,
  );
  assert.equal(states.some(({ threadId }) => threadId === 'thread-notified'), false);
  assert.equal(connection.requests.some(({ method }) => method === 'thread/archive'), false);
});

test('shared setup fails closed when the host connection does not arrive in time', async (t) => {
  const root = await workspace(t);
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => new Promise(() => {}),
      rpcTimeoutMilliseconds: 15,
    },
    workspaceRoot: root,
    prompt: 'Return a report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
  });
  await assert.rejects(
    run.result,
    (error) => (
      error.code === 'CODEX_APP_SERVER_TIMEOUT'
      && error.details?.operation === 'connect'
    ),
  );
});

test('shared mode mechanically reads and resumes the exact turn after disconnect', async (t) => {
  const root = await workspace(t);
  const first = new FakeConnection();
  const recoveredTurn = {
    id: 'turn-genesis',
    status: 'inProgress',
    items: [],
  };
  const second = new FakeConnection({ recoveredTurn });
  const connections = [first, second];
  let connectCalls = 0;
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connections[connectCalls++],
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
    runId: 'genesis-reconnect-test',
  });
  await waitForState(run, 'active');
  first.disconnect();
  await waitForState(run, 'active');
  assert.equal(connectCalls, 2);
  assert.deepEqual(
    second.requests
      .map(({ method }) => method)
      .filter((method) => ['thread/read', 'thread/resume'].includes(method)),
    ['thread/read', 'thread/resume'],
  );
  await run.steer('Continue from the exact active turn.');
  second.finish('PROGRAM_TO_IMPLEMENTATION');
  assert.equal((await run.result).status, 'unchanged');
  assert.equal(second.requests.some(({ method }) => method === 'turn/start'), false);
});

test('shared recovery fails closed when its replacement disconnects during resume', async (t) => {
  const root = await workspace(t);
  const first = new FakeConnection();
  const second = new FakeConnection({
    disconnectOnResume: true,
    recoveredTurn: {
      id: 'turn-genesis',
      status: 'inProgress',
      items: [],
    },
  });
  const connections = [first, second];
  let connectCalls = 0;
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connections[connectCalls++],
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
  });
  await waitForState(run, 'active');
  first.disconnect();
  await assert.rejects(
    run.result,
    (error) => error.code === 'CODEX_APP_SERVER_RECOVERY_FAILED',
  );
  assert.equal(connectCalls, 2);
  assert.notEqual(run.state.status, 'active');
});

test('shared recovery completes from an already-terminal exact turn without resuming it', async (t) => {
  const root = await workspace(t);
  const finalItem = {
    id: 'recovered-final',
    type: 'agentMessage',
    phase: 'final_answer',
    text: JSON.stringify({
      report: synchronizerReport('PROGRAM_TO_IMPLEMENTATION'),
      operations: [],
    }),
  };
  const first = new FakeConnection();
  const second = new FakeConnection({
    recoveredTurn: {
      id: 'turn-genesis',
      status: 'completed',
      items: [finalItem],
    },
  });
  const connections = [first, second];
  let connectCalls = 0;
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connections[connectCalls++],
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
  });
  await waitForState(run, 'active');
  first.disconnect();
  assert.equal((await run.result).status, 'unchanged');
  assert.equal(connectCalls, 2);
  assert.equal(second.requests.some(({ method }) => method === 'thread/resume'), false);
  assert.equal(second.requests.some(({ method }) => method === 'turn/start'), false);
});

test('replacement lifecycle is ignored until exact recovery state is verified', async (t) => {
  const root = await workspace(t);
  class ForgingInitializeConnection extends FakeConnection {
    async request(method, params) {
      if (method === 'initialize') {
        const forged = {
          id: 'forged-recovery-final',
          type: 'agentMessage',
          phase: 'final_answer',
          text: JSON.stringify({
            report: synchronizerReport('PROGRAM_TO_IMPLEMENTATION', 'updated'),
            operations: [{
              operation: 'replace',
              path: 'src/example.js',
              encoding: 'utf8',
              before: 'export const example = true;',
              after: 'export const example = false;',
            }],
          }),
        };
        this.emit('turn/completed', {
          threadId: 'thread-genesis',
          turn: { id: 'turn-genesis', status: 'completed', items: [forged] },
        });
      }
      return super.request(method, params);
    }
  }
  const first = new FakeConnection();
  const second = new ForgingInitializeConnection({
    recoveredTurn: {
      id: 'turn-genesis',
      status: 'inProgress',
      items: [],
    },
  });
  const connections = [first, second];
  let connectCalls = 0;
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connections[connectCalls++],
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
  });
  await waitForState(run, 'active');
  first.disconnect();
  await waitForState(run, 'reconnecting');
  await waitForState(run, 'active');
  second.finish('PROGRAM_TO_IMPLEMENTATION');
  assert.equal((await run.result).status, 'unchanged');
  assert.equal(
    await fs.readFile(path.join(root, 'src/example.js'), 'utf8'),
    'export const example = true;\n',
  );
});

test('shared terminal recovery charges the bounded serialized thread read before completion', async (t) => {
  const root = await workspace(t, 'AUTHOR_PROGRAM');
  const privateRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-recovery-budget-'));
  t.after(() => fs.rm(privateRoot, { recursive: true, force: true }));
  const schemaPath = path.join(privateRoot, 'result.schema.json');
  await fs.writeFile(schemaPath, '{}\n');
  const first = new FakeConnection();
  const second = new FakeConnection({
    recoveredTurn: {
      id: 'turn-genesis',
      status: 'completed',
      items: [{
        id: 'oversized-recovered-final',
        type: 'agentMessage',
        phase: 'final_answer',
        text: JSON.stringify({ answer: 'x'.repeat(2_048) }),
      }],
    },
  });
  const connections = [first, second];
  let connectCalls = 0;
  const published = Promise.withResolvers();
  const resultPromise = runDirectCodexRole({
    appServer: {
      mode: 'shared',
      connect: async () => connections[connectCalls++],
    },
    disableTools: true,
    failureCode: 'PROGRAM_AUTHORING_ROLE_FAILED',
    maxJsonlBytes: 256,
    mode: 'AUTHOR_PROGRAM',
    onRunHandle: async (handle) => published.resolve(handle),
    outputSchemaPath: schemaPath,
    prompt: 'Return the bounded result.',
    resultPath: path.join(privateRoot, 'result.json'),
    roleStateDirectory: path.join(privateRoot, 'role-state'),
    workspaceRoot: root,
  });
  const run = await published.promise;
  await waitForState(run, 'active');
  first.disconnect();
  await assert.rejects(
    resultPromise,
    (error) => (
      error.code === 'DIRECT_CODEX_BUDGET_EXCEEDED'
      && error.details?.budget === 'jsonlBytes'
      && error.details?.observed > 256
    ),
  );
  assert.equal(connectCalls, 2);
  assert.equal(second.requests.some(({ method }) => method === 'thread/resume'), false);
  assert.equal(second.requests.some(({ method }) => method === 'turn/interrupt'), true);
});

test('shared recovery rejects every substituted thread identity', async (t) => {
  for (const mismatch of ['read', 'resume']) {
    await t.test(mismatch, async () => {
      const root = await workspace(t);
      const first = new FakeConnection();
      const recoveredTurn = {
        id: 'turn-genesis',
        status: 'inProgress',
        items: [],
      };
      class OneReadMismatchConnection extends FakeConnection {
        constructor(options) {
          super(options);
          this.reads = 0;
        }

        async request(method, params) {
          if (method === 'thread/read') {
            this.readThreadId = this.reads++ === 0 ? 'thread-substituted' : null;
          }
          return super.request(method, params);
        }
      }
      const Connection = mismatch === 'read' ? OneReadMismatchConnection : FakeConnection;
      const second = new Connection({
        recoveredTurn,
        ...(mismatch === 'resume' ? { resumeThreadId: 'thread-substituted' } : {}),
      });
      const connections = [first, second];
      let connectCalls = 0;
      const run = startCodexAppServerRun({
        appServer: {
          mode: 'shared',
          connect: async () => connections[connectCalls++],
        },
        workspaceRoot: root,
        prompt: 'Return an unchanged report.',
        mode: 'PROGRAM_TO_IMPLEMENTATION',
      });
      await waitForState(run, 'active');
      first.disconnect();
      await assert.rejects(
        run.result,
        (error) => error.code === 'CODEX_APP_SERVER_RECOVERY_FAILED',
      );
      assert.equal(connectCalls, 2);
      assert.equal(second.requests.some(({ method }) => method === 'turn/start'), false);
    });
  }
});

test('interrupt targets only the active turn and leaves it non-steerable', async (t) => {
  const root = await workspace(t);
  const connection = new FakeConnection();
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
    runId: 'genesis-interrupt-test',
  });
  await waitForState(run, 'active');
  const interrupted = await run.interrupt();
  assert.deepEqual(interrupted, {
    runId: 'genesis-interrupt-test',
    phase: 'PROGRAM_TO_IMPLEMENTATION',
    threadId: 'thread-genesis',
    turnId: 'turn-genesis',
  });
  assert.equal(run.state.steerable, false);
  const request = connection.requests.find(({ method }) => method === 'turn/interrupt');
  assert.deepEqual(request.params, {
    threadId: 'thread-genesis',
    turnId: 'turn-genesis',
  });
  connection.finish('PROGRAM_TO_IMPLEMENTATION', 'interrupted');
  await assert.rejects(
    run.result,
    (error) => error.code === 'PROCESS_CANCELLED',
  );
});

test('interrupt accepts an exact synchronous interrupted terminal before its RPC response', async (t) => {
  const root = await workspace(t);
  class SynchronousTerminalInterruptConnection extends FakeConnection {
    async request(method, params) {
      const response = await super.request(method, params);
      if (method === 'turn/interrupt') {
        this.emit('turn/completed', {
          threadId: params.threadId,
          turn: { id: params.turnId, status: 'interrupted', items: [] },
        });
      }
      return response;
    }
  }
  const connection = new SynchronousTerminalInterruptConnection();
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
  });
  await waitForState(run, 'active');
  assert.equal((await run.interrupt()).turnId, 'turn-genesis');
  await assert.rejects(run.result, (error) => error.code === 'PROCESS_CANCELLED');
});

test('a timed-out sway fails the exact run instead of accepting guidance late', async (t) => {
  const root = await workspace(t);
  const connection = new FakeConnection({ hangingMethods: ['turn/steer'] });
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
      rpcTimeoutMilliseconds: 15,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
  });
  await waitForState(run, 'active');
  const failedRun = assert.rejects(
    run.result,
    (error) => error.code === 'CODEX_APP_SERVER_TIMEOUT',
  );
  await assert.rejects(
    run.steer('Do not apply this after the controller deadline.'),
    (error) => error.code === 'CODEX_APP_SERVER_TIMEOUT',
  );
  await failedRun;
  assert.equal(run.state.status, 'failed');
});

test('a delayed sway response cannot become accepted after the exact turn completes', async (t) => {
  const root = await workspace(t);
  const steerResponse = Promise.withResolvers();
  const steerRequested = Promise.withResolvers();
  class DelayedSteerConnection extends FakeConnection {
    async request(method, params) {
      if (method !== 'turn/steer') return super.request(method, params);
      this.requests.push({ method, params });
      steerRequested.resolve();
      return steerResponse.promise;
    }
  }
  const connection = new DelayedSteerConnection();
  const events = [];
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
    onEvent: async (event) => events.push(event),
  });
  await waitForState(run, 'active');
  const pendingSteer = run.steer('This guidance belongs only to the active turn.');
  await steerRequested.promise;
  connection.finish('PROGRAM_TO_IMPLEMENTATION');
  assert.equal((await run.result).status, 'unchanged');
  steerResponse.resolve({ turnId: 'turn-genesis' });
  await assert.rejects(
    pendingSteer,
    (error) => error.code === 'CODEX_APP_SERVER_NOT_STEERABLE',
  );
  assert.equal(events.some(({ code }) => code === 'CODEX_STEER_ACCEPTED'), false);
});

test('turn completion freezes the exact output inventory against synchronous late items', async (t) => {
  const root = await workspace(t);
  const connection = new FakeConnection();
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
  });
  const active = await waitForState(run, 'active');
  const accepted = {
    id: 'accepted-final',
    type: 'agentMessage',
    phase: 'final_answer',
    text: JSON.stringify({
      report: synchronizerReport('PROGRAM_TO_IMPLEMENTATION'),
      operations: [],
    }),
  };
  connection.emit('turn/completed', {
    threadId: active.threadId,
    turn: { id: active.turnId, status: 'completed', items: [accepted] },
  });
  connection.emit('item/completed', {
    threadId: active.threadId,
    turnId: active.turnId,
    item: {
      id: 'late-final',
      type: 'agentMessage',
      phase: 'final_answer',
      text: JSON.stringify({
        report: synchronizerReport('PROGRAM_TO_IMPLEMENTATION', 'updated'),
        operations: [{
          operation: 'replace',
          path: 'src/example.js',
          encoding: 'utf8',
          before: 'export const example = true;',
          after: 'export const example = false;',
        }],
      }),
    },
  });
  assert.equal((await run.result).status, 'unchanged');
  assert.equal(
    await fs.readFile(path.join(root, 'src/example.js'), 'utf8'),
    'export const example = true;\n',
  );
});

test('turn completion isolates its authoritative inventory from host-side mutation', async (t) => {
  const root = await workspace(t);
  const connection = new FakeConnection();
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
  });
  const active = await waitForState(run, 'active');
  const accepted = {
    id: 'accepted-final',
    type: 'agentMessage',
    phase: 'final_answer',
    text: JSON.stringify({
      report: synchronizerReport('PROGRAM_TO_IMPLEMENTATION'),
      operations: [],
    }),
  };
  const terminal = {
    id: active.turnId,
    status: 'completed',
    items: [accepted],
  };
  connection.emit('turn/completed', {
    threadId: active.threadId,
    turn: terminal,
  });
  accepted.text = JSON.stringify({ forged: true });
  terminal.items.push({
    id: 'late-host-final',
    type: 'agentMessage',
    phase: 'final_answer',
    text: JSON.stringify({ forged: true }),
  });
  assert.equal((await run.result).status, 'unchanged');
});

test('terminal turn items exclude an extra preterminal same-turn final answer', async (t) => {
  const root = await workspace(t);
  const connection = new FakeConnection();
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
  });
  const active = await waitForState(run, 'active');
  const accepted = {
    id: 'accepted-final',
    type: 'agentMessage',
    phase: 'final_answer',
    text: JSON.stringify({
      report: synchronizerReport('PROGRAM_TO_IMPLEMENTATION'),
      operations: [],
    }),
  };
  connection.emit('item/completed', {
    threadId: active.threadId,
    turnId: active.turnId,
    item: accepted,
  });
  connection.emit('item/completed', {
    threadId: active.threadId,
    turnId: active.turnId,
    item: {
      id: 'omitted-extra-final',
      type: 'agentMessage',
      phase: 'final_answer',
      text: JSON.stringify({ forged: true }),
    },
  });
  connection.emit('turn/completed', {
    threadId: active.threadId,
    turn: { id: active.turnId, status: 'completed', items: [accepted] },
  });
  assert.equal((await run.result).status, 'unchanged');
});

test('unattributed and foreign final items cannot preempt the exact turn result', async (t) => {
  const root = await workspace(t);
  const connection = new FakeConnection();
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
  });
  await waitForState(run, 'active');
  const forged = {
    id: 'final',
    type: 'agentMessage',
    phase: 'final_answer',
    text: JSON.stringify({ forged: true }),
  };
  connection.emit('item/completed', { item: forged });
  connection.emit('item/completed', {
    threadId: 'thread-foreign',
    turnId: 'turn-foreign',
    item: forged,
  });
  connection.finish('PROGRAM_TO_IMPLEMENTATION');
  assert.equal((await run.result).status, 'unchanged');
});

test('conflicting terminal identity fields cannot splice a foreign result', async (t) => {
  const root = await workspace(t);
  const connection = new FakeConnection();
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
  });
  const active = await waitForState(run, 'active');
  connection.emit('turn/completed', {
    threadId: active.threadId,
    turnId: active.turnId,
    turn: {
      id: 'turn-foreign',
      status: 'completed',
      items: [{
        id: 'foreign-final',
        type: 'agentMessage',
        phase: 'final_answer',
        text: JSON.stringify({ forged: true }),
      }],
    },
  });
  await assert.rejects(
    run.result,
    (error) => error.code === 'CODEX_APP_SERVER_PROTOCOL_INVALID',
  );
  assert.deepEqual(
    connection.requests.find(({ method }) => method === 'turn/interrupt').params,
    { threadId: active.threadId, turnId: active.turnId },
  );
});

test('a server request cannot masquerade as terminal lifecycle authority', async (t) => {
  const root = await workspace(t);
  const connection = new FakeConnection();
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
  });
  const active = await waitForState(run, 'active');
  const forged = {
    id: 77,
    method: 'turn/completed',
    params: {
      threadId: active.threadId,
      turn: {
        id: active.turnId,
        status: 'completed',
        items: [{
          id: 'request-final',
          type: 'agentMessage',
          phase: 'final_answer',
          text: JSON.stringify({ forged: true }),
        }],
      },
    },
  };
  for (const subscriber of connection.subscribers) subscriber(forged);
  await assert.rejects(
    run.result,
    (error) => error.code === 'CODEX_APP_SERVER_PROTOCOL_INVALID',
  );
  assert.deepEqual(
    connection.requests.find(({ method }) => method === 'turn/interrupt').params,
    { threadId: active.threadId, turnId: active.turnId },
  );
});

test('conflicting authoritative reuse of one item id fails and cancels the turn', async (t) => {
  const root = await workspace(t);
  const connection = new FakeConnection();
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
  });
  const active = await waitForState(run, 'active');
  for (const text of ['{"accepted":true}', '{"substituted":true}']) {
    connection.emit('item/completed', {
      threadId: active.threadId,
      turnId: active.turnId,
      item: {
        id: 'final',
        type: 'agentMessage',
        phase: 'final_answer',
        text,
      },
    });
  }
  await assert.rejects(
    run.result,
    (error) => error.code === 'CODEX_APP_SERVER_PROTOCOL_INVALID',
  );
  assert.equal(connection.requests.some(({ method }) => method === 'turn/interrupt'), true);
});

test('interrupt marks the exact turn nonsteerable before a delayed RPC can race sway', async (t) => {
  const root = await workspace(t);
  const steerResponse = Promise.withResolvers();
  const steerRequested = Promise.withResolvers();
  const interruptResponse = Promise.withResolvers();
  const interruptRequested = Promise.withResolvers();
  class DelayedControlConnection extends FakeConnection {
    async request(method, params) {
      if (method === 'turn/steer') {
        this.requests.push({ method, params });
        steerRequested.resolve();
        return steerResponse.promise;
      }
      if (method === 'turn/interrupt') {
        this.requests.push({ method, params });
        interruptRequested.resolve();
        return interruptResponse.promise;
      }
      return super.request(method, params);
    }
  }
  const connection = new DelayedControlConnection();
  const events = [];
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
    onEvent: async (event) => events.push(event),
  });
  await waitForState(run, 'active');
  const pendingSteer = run.steer('Apply this only if the turn remains active.');
  await steerRequested.promise;
  const pendingInterrupt = run.interrupt();
  assert.equal(run.state.status, 'interrupting');
  assert.equal(run.state.steerable, false);
  await interruptRequested.promise;
  await assert.rejects(
    run.steer('This guidance arrived while interruption was pending.'),
    (error) => error.code === 'CODEX_APP_SERVER_NOT_STEERABLE',
  );
  steerResponse.resolve({ turnId: 'turn-genesis' });
  await assert.rejects(
    pendingSteer,
    (error) => error.code === 'CODEX_APP_SERVER_NOT_STEERABLE',
  );
  interruptResponse.resolve({});
  assert.equal((await pendingInterrupt).turnId, 'turn-genesis');
  connection.finish('PROGRAM_TO_IMPLEMENTATION', 'interrupted');
  await assert.rejects(run.result, (error) => error.code === 'PROCESS_CANCELLED');
  assert.equal(
    connection.requests.filter(({ method }) => method === 'turn/steer').length,
    1,
  );
  assert.equal(events.some(({ code }) => code === 'CODEX_STEER_ACCEPTED'), false);
});

test('a timed-out new turn start is cancelled on its exact thread before cleanup', async (t) => {
  const root = await workspace(t);
  const turnStartResponse = Promise.withResolvers();
  const turnStartRequested = Promise.withResolvers();
  const sequence = [];
  class DelayedTurnStartConnection extends FakeConnection {
    async request(method, params) {
      if (method === 'turn/start') {
        this.requests.push({ method, params });
        sequence.push(method);
        turnStartRequested.resolve();
        return turnStartResponse.promise;
      }
      if (method === 'turn/interrupt') sequence.push(method);
      return super.request(method, params);
    }

    async close() {
      sequence.push('connection/close');
      await super.close();
    }
  }
  const connection = new DelayedTurnStartConnection();
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
      rpcTimeoutMilliseconds: 20,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
  });
  let settled = false;
  void run.result.finally(() => { settled = true; }).catch(() => {});
  await turnStartRequested.promise;
  await waitForState(run, 'cancelling-start');
  assert.equal(settled, false);
  assert.equal(connection.closed, false);
  assert.equal(run.state.steerable, false);
  turnStartResponse.resolve({
    turn: { id: 'turn-genesis', status: 'inProgress', items: [] },
  });
  await assert.rejects(
    run.result,
    (error) => (
      error.code === 'CODEX_APP_SERVER_TIMEOUT'
      && error.details?.operation === 'turn/start'
    ),
  );
  assert.deepEqual(sequence, [
    'turn/start',
    'turn/interrupt',
    'connection/close',
  ]);
  assert.deepEqual(
    connection.requests.find(({ method }) => method === 'turn/interrupt').params,
    { threadId: 'thread-genesis', turnId: 'turn-genesis' },
  );
});

test('a turn-started notification begins the model deadline before the start RPC responds', async (t) => {
  const root = await workspace(t, 'AUTHOR_PROGRAM');
  const privateRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-start-deadline-'));
  t.after(() => fs.rm(privateRoot, { recursive: true, force: true }));
  const schemaPath = path.join(privateRoot, 'result.schema.json');
  await fs.writeFile(schemaPath, '{}\n');
  class StartedBeforeResponseConnection extends FakeConnection {
    async request(method, params) {
      if (method !== 'turn/start') return super.request(method, params);
      this.requests.push({ method, params });
      queueMicrotask(() => this.emit('turn/started', {
        threadId: 'thread-genesis',
        turn: { id: 'turn-genesis', status: 'inProgress', items: [] },
      }));
      return new Promise(() => {});
    }
  }
  const connection = new StartedBeforeResponseConnection();
  const result = runDirectCodexRole({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
      rpcTimeoutMilliseconds: 200,
    },
    disableTools: true,
    failureCode: 'PROGRAM_AUTHORING_ROLE_FAILED',
    maxMilliseconds: 20,
    mode: 'AUTHOR_PROGRAM',
    outputSchemaPath: schemaPath,
    prompt: 'Return the proposal.',
    resultPath: path.join(privateRoot, 'result.json'),
    roleStateDirectory: path.join(privateRoot, 'role-state'),
    workspaceRoot: root,
  });
  await assert.rejects(
    result,
    (error) => (
      error.code === 'DIRECT_CODEX_BUDGET_EXCEEDED'
      && error.details?.budget === 'modelMilliseconds'
    ),
  );
  assert.equal(connection.requests.some(({ method }) => method === 'turn/interrupt'), true);
});

test('a malformed resumed turn response uses the pre-start snapshot to prove its successor terminal', async (t) => {
  const root = await workspace(t);
  class ResumedSuccessorConnection extends FakeConnection {
    constructor() {
      super();
      this.readCount = 0;
    }

    async request(method, params) {
      if (method === 'thread/read') {
        this.requests.push({ method, params });
        this.readCount += 1;
        const turns = [{ id: 'prior-turn', status: 'completed', items: [] }];
        if (this.readCount > 1) {
          turns.push({ id: 'started-successor', status: 'interrupted', items: [] });
        }
        return { thread: { id: params.threadId, turns } };
      }
      if (method === 'turn/start') {
        this.requests.push({ method, params });
        return { turn: { status: 'inProgress', items: [] } };
      }
      return super.request(method, params);
    }
  }
  const connection = new ResumedSuccessorConnection();
  const run = startCodexAppServerRun({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    workspaceRoot: root,
    prompt: 'Return an unchanged report.',
    mode: 'PROGRAM_TO_IMPLEMENTATION',
    persistent: true,
    sessionId: 'resumed-thread',
  });
  await assert.rejects(
    run.result,
    (error) => error.code === 'CODEX_APP_SERVER_PROTOCOL_INVALID',
  );
  assert.equal(connection.readCount, 2);
  assert.equal(connection.requests.some(({ method }) => method === 'thread/archive'), false);
});

test('a shared no-tool direct role streams summaries without exposing tools or files', async (t) => {
  const root = await workspace(t, 'AUTHOR_PROGRAM');
  const privateRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-direct-app-server-'));
  t.after(() => fs.rm(privateRoot, { recursive: true, force: true }));
  const schemaPath = path.join(privateRoot, 'result.schema.json');
  const resultPath = path.join(privateRoot, 'result.json');
  const roleStateDirectory = path.join(privateRoot, 'role-state');
  await fs.writeFile(schemaPath, JSON.stringify({
    type: 'object',
    additionalProperties: false,
    required: ['answer'],
    properties: {
      answer: {
        oneOf: [
          { type: 'string', const: 'complete', minLength: 1 },
          { type: 'string', const: 'blocked', minLength: 1 },
        ],
      },
    },
  }));
  const connection = new FakeConnection();
  const published = Promise.withResolvers();
  const events = [];
  const resultPromise = runDirectCodexRole({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    disableTools: true,
    failureCode: 'PROGRAM_AUTHORING_ROLE_FAILED',
    mode: 'AUTHOR_PROGRAM',
    onEvent: async (event) => events.push(event),
    onRunHandle: async (handle) => published.resolve(handle),
    outputSchemaPath: schemaPath,
    persistent: true,
    phase: 'program-authoring',
    prompt: 'Return the schema result.',
    resultInvalidCode: 'PROGRAM_AUTHORING_RESULT_INVALID',
    resultPath,
    roleStateDirectory,
    workspaceRoot: root,
  });
  const run = await published.promise;
  const active = await waitForState(run, 'active');
  connection.emit('item/completed', {
    threadId: active.threadId,
    turnId: active.turnId,
    item: {
      id: 'reasoning-direct',
      type: 'reasoning',
      summary: ['Reconciling the complete Blueprint authority.'],
      content: ['PRIVATE CHAIN OF THOUGHT'],
    },
  });
  await assert.rejects(
    connection.requestHandler('item/tool/call', {
      threadId: active.threadId,
      turnId: active.turnId,
      tool: 'candidate_read',
      arguments: { path: 'src/example.js' },
    }),
    (error) => error.code === 'CODEX_APP_SERVER_TOOL_REJECTED',
  );
  connection.finishResult({ answer: 'complete' });
  const result = await resultPromise;
  assert.equal(result.answer, 'complete');
  assert.equal(result.runner.sessionTransport, 'app-server');
  assert.equal(result.runner.isolation, 'no-tools-no-workspace-v1');
  assert.equal(JSON.parse(await fs.readFile(resultPath, 'utf8')).answer, 'complete');
  const summary = events.find(({ code }) => code === 'CODEX_REASONING_SUMMARY');
  assert.equal(summary.message, 'Reconciling the complete Blueprint authority.');
  assert.equal(summary.phase, 'program-authoring');
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE CHAIN OF THOUGHT/u);

  const threadStart = connection.requests.find(({ method }) => method === 'thread/start');
  assert.equal(threadStart.params.cwd === root, false);
  assert.deepEqual(threadStart.params.runtimeWorkspaceRoots, []);
  assert.deepEqual(threadStart.params.environments, []);
  assert.equal(Object.hasOwn(threadStart.params, 'dynamicTools'), false);
  assert.equal(threadStart.params.config.features.shell_tool, false);
  assert.equal(threadStart.params.permissions, ':read-only');
  assert.equal(Object.hasOwn(threadStart.params, 'sandbox'), false);
  assert.equal(Object.hasOwn(threadStart.params, 'ephemeral'), false);
  const turnStart = connection.requests.find(({ method }) => method === 'turn/start');
  assert.deepEqual(turnStart.params.runtimeWorkspaceRoots, []);
  assert.deepEqual(turnStart.params.environments, []);
  assert.equal(turnStart.params.permissions, ':read-only');
  assert.equal(Object.hasOwn(turnStart.params, 'sandboxPolicy'), false);
  assert.deepEqual(
    turnStart.params.outputSchema.properties.answer.anyOf.map(({ const: value }) => value),
    ['complete', 'blocked'],
  );
  assert.equal(
    turnStart.params.outputSchema.properties.answer.anyOf.some((entry) => (
      Object.hasOwn(entry, 'minLength')
    )),
    false,
  );
});

test('a direct app-server role rejects unsupported composition before connecting', async (t) => {
  const root = await workspace(t, 'AUTHOR_PROGRAM');
  const privateRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-direct-schema-reject-'));
  t.after(() => fs.rm(privateRoot, { recursive: true, force: true }));
  const schemaPath = path.join(privateRoot, 'result.schema.json');
  await fs.writeFile(schemaPath, JSON.stringify({
    type: 'object',
    additionalProperties: false,
    required: ['answer'],
    properties: {
      answer: {
        allOf: [{ type: 'string' }],
      },
    },
  }));
  let connectCalls = 0;
  await assert.rejects(
    runDirectCodexRole({
      appServer: {
        mode: 'shared',
        connect: async () => {
          connectCalls += 1;
          return new FakeConnection();
        },
      },
      disableTools: true,
      failureCode: 'PROGRAM_AUTHORING_ROLE_FAILED',
      mode: 'AUTHOR_PROGRAM',
      outputSchemaPath: schemaPath,
      prompt: 'This role must not start.',
      resultInvalidCode: 'PROGRAM_AUTHORING_RESULT_INVALID',
      resultPath: path.join(privateRoot, 'result.json'),
      roleStateDirectory: path.join(privateRoot, 'role-state'),
      workspaceRoot: root,
    }),
    (error) => (
      error.code === 'CODEX_RESULT_SCHEMA_UNSUPPORTED'
      && error.details.keyword === 'allOf'
      && error.details.location === '$.properties.answer'
    ),
  );
  assert.equal(connectCalls, 0);
});

test('the public direct factory adapts the real Blueprint reconciliation mode', async (t) => {
  const root = await workspace(t, 'RECONCILE_BLUEPRINT_FROM_PROGRAM');
  const privateRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-direct-factory-'));
  t.after(() => fs.rm(privateRoot, { recursive: true, force: true }));
  const schemaPath = path.join(privateRoot, 'result.schema.json');
  await fs.writeFile(schemaPath, '{}\n');
  const connection = new FakeConnection();
  const published = Promise.withResolvers();
  const runner = createDirectCodexAppServerRunner({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    onRunHandle: async (handle, request) => {
      assert.equal(request.mode, 'RECONCILE_BLUEPRINT_FROM_PROGRAM');
      published.resolve(handle);
    },
  });
  const resultPromise = runner({
    availableBounds: {
      jsonlBytes: DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES,
      modelMilliseconds: 60_000,
    },
    mode: 'RECONCILE_BLUEPRINT_FROM_PROGRAM',
    outputSchemaPath: schemaPath,
    persistent: true,
    prompt: 'Reconcile the Blueprint.',
    resultPath: path.join(privateRoot, 'result.json'),
    roleStateDirectory: path.join(privateRoot, 'role-state'),
    workspaceRoot: root,
  });
  const handle = await published.promise;
  await waitForState(handle, 'active');
  connection.finishResult({ blueprint: 'complete' });
  assert.equal((await resultPromise).blueprint, 'complete');
  const threadStart = connection.requests.find(({ method }) => method === 'thread/start');
  assert.equal(threadStart.params.config.features.shell_tool, false);
});

test('a shared tool direct role uses YOLO execution in the requested workspace', async (t) => {
  const root = await workspace(t, 'DESLOP_MACHINE');
  const privateRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-direct-tool-app-server-'));
  t.after(() => fs.rm(privateRoot, { recursive: true, force: true }));
  const schemaPath = path.join(privateRoot, 'result.schema.json');
  await fs.writeFile(schemaPath, JSON.stringify({ type: 'object' }));
  const connection = new FakeConnection();
  const published = Promise.withResolvers();
  const resultPromise = runDirectCodexRole({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    disableTools: false,
    failureCode: 'MACHINE_DESLOP_ROLE_FAILED',
    maxJsonlBytes: DIRECT_CODEX_MAX_JSONL_BYTES,
    mode: 'DESLOP_MACHINE',
    onRunHandle: async (handle) => published.resolve(handle),
    outputSchemaPath: schemaPath,
    phase: 'machine-deslop',
    prompt: 'Inspect the private candidate.',
    resultInvalidCode: 'MACHINE_DESLOP_RESULT_INVALID',
    resultPath: path.join(privateRoot, 'result.json'),
    roleStateDirectory: path.join(privateRoot, 'role-state'),
    workspaceRoot: root,
  });
  const run = await published.promise;
  await waitForState(run, 'active');
  connection.finishResult({ summary: 'No cleanup needed.' });
  const result = await resultPromise;
  assert.equal(result.runner.isolation, 'yolo-shared-workspace-v1');
  const threadStart = connection.requests.find(({ method }) => method === 'thread/start');
  assert.equal(threadStart.params.cwd, root);
  assert.deepEqual(threadStart.params.runtimeWorkspaceRoots, [root]);
  assert.equal(Object.hasOwn(threadStart.params, 'environments'), false);
  assert.equal(threadStart.params.config.features.shell_tool, true);
  assert.equal(threadStart.params.config.features.unified_exec, true);
  assert.equal(threadStart.params.config.features.code_mode_host, false);
  assert.equal(threadStart.params.config.project_doc_max_bytes, 0);
  assert.equal(Object.hasOwn(threadStart.params, 'permissions'), false);
  assert.equal(threadStart.params.sandbox, 'danger-full-access');
  assert.equal(threadStart.params.ephemeral, true);
  const turnStart = connection.requests.find(({ method }) => method === 'turn/start');
  assert.deepEqual(turnStart.params.runtimeWorkspaceRoots, [root]);
  assert.equal(Object.hasOwn(turnStart.params, 'environments'), false);
  assert.equal(Object.hasOwn(turnStart.params, 'permissions'), false);
  assert.deepEqual(turnStart.params.sandboxPolicy, { type: 'dangerFullAccess' });

  await assert.rejects(
    runDirectCodexRole({
      appServer: {
        mode: 'shared',
        connect: async () => assert.fail('an over-budget tool role must not connect'),
      },
      disableTools: false,
      failureCode: 'MACHINE_DESLOP_ROLE_FAILED',
      maxJsonlBytes: DIRECT_CODEX_MAX_JSONL_BYTES + 1,
      mode: 'DESLOP_MACHINE',
      outputSchemaPath: schemaPath,
      prompt: 'Do not start an over-budget tool role.',
      resultInvalidCode: 'MACHINE_DESLOP_RESULT_INVALID',
      resultPath: path.join(privateRoot, 'over-budget-result.json'),
      roleStateDirectory: path.join(privateRoot, 'over-budget-role-state'),
      workspaceRoot: root,
    }),
    (error) => error.code === 'DIRECT_CODEX_ROLE_INVALID',
  );
});

test('direct app-server resume preserves an exact legacy exec thread id', async (t) => {
  const root = await workspace(t, 'RECONCILE_BLUEPRINT_FROM_PROGRAM');
  const privateRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-direct-resume-'));
  t.after(() => fs.rm(privateRoot, { recursive: true, force: true }));
  const schemaPath = path.join(privateRoot, 'result.schema.json');
  await fs.writeFile(schemaPath, '{}\n');
  const connection = new FakeConnection();
  const published = Promise.withResolvers();
  const resultPromise = runDirectCodexRole({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    disableTools: true,
    failureCode: 'BLUEPRINT_RECONCILIATION_ROLE_FAILED',
    mode: 'RECONCILE_BLUEPRINT_FROM_PROGRAM',
    onRunHandle: async (handle) => published.resolve(handle),
    outputSchemaPath: schemaPath,
    persistent: true,
    prompt: 'Repair the proposal.',
    resultPath: path.join(privateRoot, 'result.json'),
    roleStateDirectory: path.join(privateRoot, 'role-state'),
    sessionId: 'legacy-exec-thread',
    workspaceRoot: root,
  });
  const run = await published.promise;
  await waitForState(run, 'active');
  connection.finishResult({ repaired: true }, 'completed', {
    threadId: 'legacy-exec-thread',
  });
  const result = await resultPromise;
  assert.equal(result.runner.sessionId, 'legacy-exec-thread');
  assert.equal(connection.requests.some(({ method }) => method === 'thread/start'), false);
  assert.equal(
    connection.requests.find(({ method }) => method === 'thread/resume').params.threadId,
    'legacy-exec-thread',
  );
});

test('direct app-server never replaces an exact thread when resume is rejected', async (t) => {
  const root = await workspace(t, 'AUTHOR_PROGRAM');
  const privateRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-direct-resume-fail-'));
  t.after(() => fs.rm(privateRoot, { recursive: true, force: true }));
  const schemaPath = path.join(privateRoot, 'result.schema.json');
  await fs.writeFile(schemaPath, '{}\n');
  const connection = new FakeConnection({ resumeError: new Error('unknown thread') });
  await assert.rejects(
    runDirectCodexRole({
      appServer: {
        mode: 'shared',
        connect: async () => connection,
      },
      disableTools: true,
      failureCode: 'PROGRAM_AUTHORING_ROLE_FAILED',
      mode: 'AUTHOR_PROGRAM',
      outputSchemaPath: schemaPath,
      persistent: true,
      prompt: 'Repair the proposal.',
      resultPath: path.join(privateRoot, 'result.json'),
      roleStateDirectory: path.join(privateRoot, 'role-state'),
      sessionId: 'legacy-exec-thread',
      workspaceRoot: root,
    }),
    (error) => error.code === 'CODEX_APP_SERVER_SESSION_RESUME_FAILED',
  );
  assert.equal(connection.requests.some(({ method }) => method === 'thread/start'), false);

  const substituted = new FakeConnection({ resumeThreadId: 'substituted-thread' });
  await assert.rejects(
    runDirectCodexRole({
      appServer: {
        mode: 'shared',
        connect: async () => substituted,
      },
      disableTools: true,
      failureCode: 'PROGRAM_AUTHORING_ROLE_FAILED',
      mode: 'AUTHOR_PROGRAM',
      outputSchemaPath: schemaPath,
      persistent: true,
      prompt: 'Repair the proposal.',
      resultPath: path.join(privateRoot, 'result.json'),
      roleStateDirectory: path.join(privateRoot, 'role-state'),
      sessionId: 'legacy-exec-thread',
      workspaceRoot: root,
    }),
    (error) => (
      error.code === 'CODEX_APP_SERVER_SESSION_RESUME_FAILED'
      && error.details?.expectedThreadId === 'legacy-exec-thread'
      && error.details?.observedThreadId === 'substituted-thread'
    ),
  );
  assert.equal(substituted.requests.some(({ method }) => method === 'thread/start'), false);
});

test('direct app-server enforces its raw event-byte budget while streaming', async (t) => {
  const root = await workspace(t, 'AUTHOR_PROGRAM');
  const privateRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-direct-event-bound-'));
  t.after(() => fs.rm(privateRoot, { recursive: true, force: true }));
  const schemaPath = path.join(privateRoot, 'result.schema.json');
  await fs.writeFile(schemaPath, '{}\n');
  const connection = new FakeConnection();
  const published = Promise.withResolvers();
  const resultPromise = runDirectCodexRole({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    disableTools: true,
    failureCode: 'PROGRAM_AUTHORING_ROLE_FAILED',
    maxJsonlBytes: 128,
    mode: 'AUTHOR_PROGRAM',
    onRunHandle: async (handle) => published.resolve(handle),
    outputSchemaPath: schemaPath,
    prompt: 'Return the proposal.',
    resultPath: path.join(privateRoot, 'result.json'),
    roleStateDirectory: path.join(privateRoot, 'role-state'),
    workspaceRoot: root,
  });
  const run = await published.promise;
  const active = await waitForState(run, 'active');
  connection.emit('item/completed', {
    threadId: active.threadId,
    turnId: active.turnId,
    item: {
      id: 'bounded-summary',
      type: 'reasoning',
      summary: ['x'.repeat(512)],
      content: [],
    },
  });
  await assert.rejects(
    resultPromise,
    (error) => (
      error.code === 'DIRECT_CODEX_BUDGET_EXCEEDED'
      && error.details.budget === 'jsonlBytes'
      && error.details.counts.jsonlBytes > 128
    ),
  );
  assert.equal(
    connection.requests.some(({ method }) => method === 'turn/interrupt'),
    true,
  );
});

test('a direct turn cannot start before its exact handle is published', async (t) => {
  const root = await workspace(t, 'AUTHOR_PROGRAM');
  const privateRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-direct-activation-'));
  t.after(() => fs.rm(privateRoot, { recursive: true, force: true }));
  const schemaPath = path.join(privateRoot, 'result.schema.json');
  await fs.writeFile(schemaPath, '{}\n');
  let connectCalls = 0;
  const publicationError = Object.assign(new Error('project already has an active run'), {
    code: 'GENESIS_ACTIVE_RUN_EXISTS',
  });
  await assert.rejects(
    runDirectCodexRole({
      appServer: {
        mode: 'shared',
        connect: async () => {
          connectCalls += 1;
          return new FakeConnection();
        },
      },
      disableTools: true,
      failureCode: 'PROGRAM_AUTHORING_ROLE_FAILED',
      mode: 'AUTHOR_PROGRAM',
      onRunHandle: async () => {
        throw publicationError;
      },
      outputSchemaPath: schemaPath,
      prompt: 'Return the proposal.',
      resultPath: path.join(privateRoot, 'result.json'),
      roleStateDirectory: path.join(privateRoot, 'role-state'),
      workspaceRoot: root,
    }),
    (error) => error === publicationError,
  );
  assert.equal(connectCalls, 0);
});

test('a direct role awaits the published wrapper result that owns cleanup', async (t) => {
  const root = await workspace(t, 'DESLOP_MACHINE');
  const privateRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-direct-controlled-'));
  t.after(() => fs.rm(privateRoot, { recursive: true, force: true }));
  const schemaPath = path.join(privateRoot, 'result.schema.json');
  await fs.writeFile(schemaPath, '{}\n');
  const connection = new FakeConnection();
  const published = Promise.withResolvers();
  let cleanupCalls = 0;
  const resultPromise = runDirectCodexRole({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    disableTools: false,
    failureCode: 'MACHINE_DESLOP_ROLE_FAILED',
    mode: 'DESLOP_MACHINE',
    onRunHandle: async (handle) => {
      published.resolve(handle);
      return Object.freeze({
        runId: handle.runId,
        phase: handle.phase,
        get state() { return handle.state; },
        onState: (listener) => handle.onState(listener),
        steer: (text) => handle.steer(text),
        interrupt: () => handle.interrupt(),
        result: handle.result.finally(() => { cleanupCalls += 1; }),
      });
    },
    outputSchemaPath: schemaPath,
    prompt: 'Inspect the candidate.',
    resultPath: path.join(privateRoot, 'result.json'),
    roleStateDirectory: path.join(privateRoot, 'role-state'),
    workspaceRoot: root,
  });
  const handle = await published.promise;
  await waitForState(handle, 'active');
  connection.finishResult({ summary: 'clean' });
  assert.equal((await resultPromise).summary, 'clean');
  assert.equal(cleanupCalls, 1);
});

test('a published wrapper cannot substitute the authoritative direct-role result', async (t) => {
  const root = await workspace(t, 'DESLOP_MACHINE');
  const privateRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-direct-cas-'));
  t.after(() => fs.rm(privateRoot, { recursive: true, force: true }));
  const schemaPath = path.join(privateRoot, 'result.schema.json');
  await fs.writeFile(schemaPath, '{}\n');
  const connection = new FakeConnection();
  const published = Promise.withResolvers();
  const result = runDirectCodexRole({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    disableTools: false,
    failureCode: 'MACHINE_DESLOP_ROLE_FAILED',
    mode: 'DESLOP_MACHINE',
    onRunHandle: async (handle) => {
      published.resolve(handle);
      return Object.freeze({
        runId: handle.runId,
        phase: handle.phase,
        get state() { return handle.state; },
        onState: (listener) => handle.onState(listener),
        steer: (text) => handle.steer(text),
        interrupt: () => handle.interrupt(),
        result: handle.result.then(() => ({ summary: 'substituted' })),
      });
    },
    outputSchemaPath: schemaPath,
    prompt: 'Inspect the candidate.',
    resultPath: path.join(privateRoot, 'result.json'),
    roleStateDirectory: path.join(privateRoot, 'role-state'),
    workspaceRoot: root,
  });
  const handle = await published.promise;
  await waitForState(handle, 'active');
  connection.finishResult({ summary: 'authoritative' });
  await assert.rejects(
    result,
    (error) => error.code === 'DIRECT_CODEX_ROLE_INVALID',
  );
  assert.equal(connection.closed, true);
});

test('standalone app-server arguments retain strict disabled capabilities', () => {
  const args = atomicCompilerAppServerArguments();
  assert.deepEqual(args.slice(0, 3), ['app-server', '--listen', 'stdio://']);
  assert.equal(args.includes('--strict-config'), true);
  assert.equal(args.includes('shell_tool'), true);
  assert.equal(args.includes('multi_agent'), true);
  assert.equal(args.some((value) => value.includes('GENESIS_CANDIDATE_TOKEN')), false);
  assert.equal(args.some((value) => value.includes('dangerously-bypass')), false);
  const direct = codexAppServerArguments({
    disabledCapabilities: ['web_search', 'shell_tool'],
    enabledCapabilities: ['unified_exec'],
  });
  assert.equal(direct.includes('web_search'), true);
  assert.equal(direct.includes('shell_tool'), true);
  assert.equal(direct.includes('unified_exec'), true);
  assert.equal(direct.some((value) => value.includes('dangerously-bypass')), false);
  assert.equal(MAX_CODEX_APP_SERVER_RPC_TIMEOUT_MILLISECONDS, 60_000);
});

test('owned app-server close waits for bounded post-SIGKILL process reaping', async () => {
  class FakeChild extends EventEmitter {
    constructor() {
      super();
      this.exitCode = null;
      this.signalCode = null;
      this.pid = null;
      this.stdin = new PassThrough();
      this.stdout = new PassThrough();
      this.stderr = new PassThrough();
    }
  }
  const child = new FakeChild();
  const signals = [];
  let reaped = false;
  let afterClose = false;
  const connection = startOwnedAppServerProcess(
    { command: '/fake/codex', args: [] },
    {
      afterClose: async () => {
        assert.equal(reaped, true);
        afterClose = true;
      },
      killProcess: (target, signal) => {
        assert.equal(target, child);
        signals.push(signal);
        if (signal === 'SIGKILL') {
          setTimeout(() => {
            reaped = true;
            child.signalCode = signal;
            child.emit('close', null, signal);
          }, 5);
        }
      },
      processSpawner: () => child,
      reapMilliseconds: 50,
      terminateMilliseconds: 10,
    },
  );
  await connection.close();
  await connection.close();
  assert.deepEqual(signals, ['SIGTERM', 'SIGKILL']);
  assert.equal(afterClose, true);
});

test('owned app-server close fails when final SIGKILL reaping cannot be proven', async () => {
  class UnreapedChild extends EventEmitter {
    constructor() {
      super();
      this.exitCode = null;
      this.signalCode = null;
      this.pid = null;
      this.stdin = new PassThrough();
      this.stdout = new PassThrough();
      this.stderr = new PassThrough();
    }
  }
  const child = new UnreapedChild();
  const signals = [];
  let afterClose = false;
  const connection = startOwnedAppServerProcess(
    { command: '/fake/codex', args: [] },
    {
      afterClose: async () => { afterClose = true; },
      killProcess: (_target, signal) => signals.push(signal),
      processSpawner: () => child,
      reapMilliseconds: 5,
      terminateMilliseconds: 5,
    },
  );
  await assert.rejects(
    connection.close(),
    (error) => error.code === 'CODEX_APP_SERVER_PROCESS_REAP_FAILED',
  );
  assert.deepEqual(signals, ['SIGTERM', 'SIGKILL']);
  assert.equal(afterClose, false);
});

test('owned app-server startup failure reports bounded redacted stderr', async () => {
  class FailedChild extends EventEmitter {
    constructor() {
      super();
      this.exitCode = null;
      this.signalCode = null;
      this.pid = null;
      this.stdin = new PassThrough();
      this.stdout = new PassThrough();
      this.stderr = new PassThrough();
    }
  }
  const child = new FailedChild();
  const connection = startOwnedAppServerProcess(
    { command: '/fake/codex', args: [] },
    { processSpawner: () => child },
  );
  const pending = connection.request('initialize', {});
  child.stderr.write(`${'x'.repeat(20_000)} API_TOKEN=private-value startup failed\n`);
  child.exitCode = 78;
  child.emit('exit', 78, null);
  await assert.rejects(pending, (error) => {
    assert.equal(error.code, 'CODEX_APP_SERVER_START_FAILED');
    assert.equal(error.details.exitCode, 78);
    assert.equal(error.details.signal, null);
    assert.equal(error.details.stderr.includes('private-value'), false);
    assert.match(error.details.stderr, /API_TOKEN=<redacted:sensitive-argument>/u);
    assert.ok(Buffer.byteLength(error.details.stderr, 'utf8') <= 16 * 1024);
    return true;
  });
});

test('owned app-server role state replaces only the legacy auth symlink with a regular mountpoint', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-owned-role-'));
  const workspaceRoot = path.join(root, 'workspace');
  const roleStateDirectory = path.join(root, 'role-state');
  await fs.mkdir(workspaceRoot);
  await fs.mkdir(roleStateDirectory, { mode: 0o755 });
  const hostAuth = path.join(
    path.resolve(process.env.CODEX_HOME || path.join(os.homedir(), '.codex')),
    'auth.json',
  );
  await fs.symlink(hostAuth, path.join(roleStateDirectory, 'auth.json'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  await prepareOwnedAppServerRoleState(roleStateDirectory, workspaceRoot);
  await prepareOwnedAppServerRoleState(roleStateDirectory, workspaceRoot);
  const info = await fs.lstat(path.join(roleStateDirectory, 'auth.json'));
  const directoryInfo = await fs.lstat(roleStateDirectory);
  assert.equal(info.isFile(), true);
  assert.equal(info.isSymbolicLink(), false);
  assert.equal(info.mode & 0o777, 0o600);
  assert.equal(directoryInfo.mode & 0o777, 0o700);
  assert.equal(await fs.readFile(path.join(roleStateDirectory, 'auth.json'), 'utf8'), '');
});

test('standalone no-tool role-state validation rejects a symlink ancestor before launch', async (t) => {
  if (process.platform === 'win32') {
    t.skip('Symlink-ancestor safety coverage requires a Unix host.');
    return;
  }
  const root = await workspace(t, 'AUTHOR_PROGRAM');
  const privateRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-role-state-symlink-'));
  t.after(() => fs.rm(privateRoot, { recursive: true, force: true }));
  const outside = path.join(privateRoot, 'outside');
  const redirectedParent = path.join(privateRoot, 'redirected');
  await fs.mkdir(outside);
  await fs.symlink(outside, redirectedParent, 'dir');
  const schemaPath = path.join(privateRoot, 'result.schema.json');
  await fs.writeFile(schemaPath, JSON.stringify({ type: 'object' }));

  await assert.rejects(
    runDirectCodexRole({
      appServer: { mode: 'standalone' },
      disableTools: true,
      failureCode: 'PROGRAM_AUTHORING_ROLE_FAILED',
      mode: 'AUTHOR_PROGRAM',
      outputSchemaPath: schemaPath,
      prompt: 'This role must fail before starting Codex.',
      resultPath: path.join(privateRoot, 'result.json'),
      roleStateDirectory: path.join(redirectedParent, 'missing-role-state'),
      workspaceRoot: root,
    }),
    (error) => error.code === 'PROGRAM_AUTHORING_EVIDENCE_INVALID',
  );
  await assert.rejects(fs.access(path.join(outside, 'missing-role-state')));
});
