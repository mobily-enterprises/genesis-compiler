import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  DIRECT_CODEX_MAX_JSONL_BYTES,
  DIRECT_CODEX_NO_TOOL_CAPABILITIES,
  DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES,
  DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS,
  DIRECT_CODEX_REALIZATION_MAX_MILLISECONDS,
  createDirectCodexAppServerRunner,
  createDirectCodexOutputMonitor,
  runDirectCodexRole,
} from '../src/index/direct-codex-role.js';
import { GenesisError } from '../src/index/errors.js';
import { runProcess } from '../src/index/process.js';

function started(type, id = null) {
  return JSON.stringify({
    type: 'item.started',
    item: { type, ...(id === null ? {} : { id }) },
  });
}

function flagValues(args, flag) {
  return args.flatMap((value, index) => (
    value === flag && typeof args[index + 1] === 'string' ? [args[index + 1]] : []
  ));
}

test('the direct output monitor parses split JSONL and observes activity without action caps', () => {
  const monitor = createDirectCodexOutputMonitor({
    mode: 'REALIZE_PROJECT',
  });
  const source = Buffer.from([
    JSON.stringify({ type: 'item.started', item: { type: 'reasoning', text: 'Think 🧭' } }),
    started('command_execution'),
    started('file_change'),
    started('mcp_tool_call'),
    JSON.stringify({ type: 'item.completed', item: { type: 'agent_message' } }),
  ].join('\r\n'), 'utf8');
  const emoji = source.indexOf(Buffer.from('🧭'));
  for (const chunk of [
    source.subarray(0, 7),
    source.subarray(7, emoji + 1),
    source.subarray(emoji + 1, emoji + 3),
    source.subarray(emoji + 3),
  ]) monitor.observe(chunk);

  assert.equal(monitor.finish(), 3);
  assert.deepEqual(monitor.counts, {
    modelStartedActions: 3,
    commandToolActions: 2,
    fileChangeActions: 1,
    toolResultBytes: 0,
    jsonlBytes: source.length,
  });
});

test('duplicate canonical item starts count once while anonymous starts count conservatively', () => {
  const monitor = createDirectCodexOutputMonitor({
    mode: 'REALIZE_PROJECT',
  });
  monitor.observe(Buffer.from([
    started('command_execution', 'item-1'),
    started('command_execution', 'item-1'),
    JSON.stringify({
      type: 'item.started',
      item_id: 'item-2',
      item: { type: 'mcp_tool_call' },
    }),
    started('file_change'),
    '',
  ].join('\n')));
  assert.equal(monitor.finish(), 3);
  assert.deepEqual(monitor.counts, {
    modelStartedActions: 3,
    commandToolActions: 2,
    fileChangeActions: 1,
    toolResultBytes: 0,
    jsonlBytes: Buffer.byteLength([
      started('command_execution', 'item-1'),
      started('command_execution', 'item-1'),
      JSON.stringify({
        type: 'item.started',
        item_id: 'item-2',
        item: { type: 'mcp_tool_call' },
      }),
      started('file_change'),
      '',
    ].join('\n')),
  });
});

test('tool-result bytes are deduplicated informational telemetry without a separate cap', () => {
  const completed = JSON.stringify({
    type: 'item.completed',
    item: { id: 'large-result', type: 'command_execution', output: 'x'.repeat(300_000) },
  });
  const resultMonitor = createDirectCodexOutputMonitor({ mode: 'REALIZE_PROJECT' });
  resultMonitor.observe(Buffer.from(`${completed}\n${completed}\n`));
  assert.equal(resultMonitor.finish(), 0);
  assert.equal(resultMonitor.counts.toolResultBytes, Buffer.byteLength(completed));
  assert.equal(resultMonitor.counts.jsonlBytes, 2 * (Buffer.byteLength(completed) + 1));
});

test('a partial hard-bound failure retains informational tool-result telemetry', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-direct-partial-output-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, 'result.schema.json'), '{}\n');
  const completed = `${JSON.stringify({
    type: 'item.completed',
    item: { id: 'partial-result', type: 'command_execution', output: 'seen' },
  })}\n`;

  await assert.rejects(
    runDirectCodexRole({
      failureCode: 'TEST_DIRECT_CODEX_FAILED',
      maxJsonlBytes: Buffer.byteLength(completed) + 1,
      mode: 'REALIZE_PROJECT',
      outputSchemaPath: 'result.schema.json',
      prompt: 'Exercise partial informational telemetry.',
      resultPath: 'result.json',
      roleStateDirectory: path.join(root, 'role-state'),
      workspaceRoot: root,
      processRunner: async (_command, _args, options) => {
        options.onStdoutChunk(Buffer.from(completed));
        throw new GenesisError('TEST_DIRECT_CODEX_FAILED', 'bounded output', {
          overflow: true,
          observedBytes: Buffer.byteLength(completed) + 2,
        });
      },
    }),
    (error) => (
      error.code === 'DIRECT_CODEX_BUDGET_EXCEEDED'
      && error.details.budget === 'jsonlBytes'
      && error.details.counts.toolResultBytes === Buffer.byteLength(completed.trimEnd())
    ),
  );
});

test('a direct role never stops on action count and reports activity', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-direct-partial-budget-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, 'result.schema.json'), '{}\n');
  const output = Buffer.from([
    started('command_execution'),
    started('file_change'),
    started('web_search'),
    '',
  ].join('\n'));

  const returned = await runDirectCodexRole({
      failureCode: 'TEST_DIRECT_CODEX_FAILED',
      mode: 'REALIZE_PROJECT',
      outputSchemaPath: 'result.schema.json',
      prompt: 'Exercise informational activity observation.',
      resultPath: 'result.json',
      roleStateDirectory: path.join(root, 'role-state'),
      workspaceRoot: root,
      processRunner: async (_command, _args, options) => {
        options.onStdoutChunk(output);
        await writeFile(path.join(root, 'result.json'), '{"ok":true}\n');
        return { status: 0, signal: null, stdout: output, stderr: Buffer.alloc(0) };
      },
    });
  assert.equal(returned.ok, true);
  assert.deepEqual(returned.runner, {
    sessionId: null,
    modelStartedActions: 3,
    commandToolActions: 2,
    fileChangeActions: 1,
    toolResultBytes: 0,
    jsonlBytes: output.length,
  });
});

test('direct Program and realization calls wire high reasoning and their hard process caps', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-direct-codex-role-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const inheritedMarker = process.env.GENESIS_DIRECT_ROLE_TEST_ENV;
  process.env.GENESIS_DIRECT_ROLE_TEST_ENV = 'inherited-by-direct-role';
  t.after(() => {
    if (inheritedMarker === undefined) delete process.env.GENESIS_DIRECT_ROLE_TEST_ENV;
    else process.env.GENESIS_DIRECT_ROLE_TEST_ENV = inheritedMarker;
  });
  await mkdir(path.join(root, 'schema'));
  await writeFile(path.join(root, 'schema/result.json'), '{}\n');

  for (const input of [
    {
      disableTools: true,
      mode: 'AUTHOR_PROGRAM',
      model: 'gpt-5.6-sol',
      timeout: DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS,
      maxBytes: DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES,
    },
    {
      disableTools: false,
      mode: 'REALIZE_PROJECT',
      model: 'gpt-5.5',
      timeout: DIRECT_CODEX_REALIZATION_MAX_MILLISECONDS,
      maxBytes: DIRECT_CODEX_MAX_JSONL_BYTES,
    },
  ]) {
    let invocation;
    const resultPath = `${input.mode.toLowerCase()}.json`;
    const sessionId = `${input.mode.toLowerCase().replaceAll('_', '-')}-session`;
    const stdout = Buffer.from([
      JSON.stringify({ type: 'thread.started', thread_id: sessionId }),
      JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1 } }),
      '',
    ].join('\n'));
    const returned = await runDirectCodexRole({
      ...input,
      failureCode: `${input.mode}_FAILED`,
      outputSchemaPath: 'schema/result.json',
      prompt: 'Return the result.',
      resultPath,
      roleStateDirectory: path.join(root, `${input.mode}-state`),
      workspaceRoot: root,
      processRunner: async (command, args, options) => {
        invocation = { command, args, options };
        options.onStdoutChunk(stdout.subarray(0, 11));
        options.onStdoutChunk(stdout.subarray(11));
        await writeFile(path.join(root, resultPath), '{"ok":true}\n');
        return { status: 0, signal: null, stdout, stderr: Buffer.alloc(0) };
      },
    });

    assert.equal(returned.ok, true);
    if (process.platform === 'linux') {
      assert.equal(invocation.command, '/usr/bin/setpriv');
      assert.deepEqual(invocation.args.slice(0, 5), [
        '--pdeathsig',
        'TERM',
        '--',
        'codex',
        'exec',
      ]);
    } else {
      assert.equal(invocation.command, 'codex');
      assert.equal(invocation.args[0], 'exec');
    }
    assert.equal(invocation.options.timeout, input.timeout);
    assert.equal(invocation.options.maxBytes, input.maxBytes);
    assert.equal(invocation.options.detached, process.platform !== 'win32');
    assert.equal(invocation.options.cwd, root);
    assert.equal(invocation.options.env.GENESIS_DIRECT_ROLE_TEST_ENV, 'inherited-by-direct-role');
    assert.equal(
      invocation.options.env.CODEX_HOME,
      path.join(root, `${input.mode}-state`),
    );
    assert.equal(flagValues(invocation.args, '--model')[0], input.model);
    assert.equal(invocation.args.includes('model_reasoning_effort="high"'), true);
    assert.equal(invocation.args.some((value) => value.includes('xhigh')), false);
    assert.equal(invocation.args.includes('--strict-config'), true);
    assert.equal(invocation.args.includes('--dangerously-bypass-approvals-and-sandbox'), true);
    assert.equal(invocation.args.includes('app-server'), false);
    const configs = new Set(flagValues(invocation.args, '--config'));
    for (const config of [
      'include_apps_instructions=false',
      'include_collaboration_mode_instructions=false',
      'skills.include_instructions=false',
      'orchestrator.mcp.enabled=false',
    ]) assert.equal(configs.has(config), true, config);
    const disabled = flagValues(invocation.args, '--disable');
    const expectedDisabled = DIRECT_CODEX_NO_TOOL_CAPABILITIES.filter((capability) => (
      input.disableTools || !['deferred_executor', 'shell_tool', 'unified_exec'].includes(capability)
    ));
    assert.deepEqual(disabled, expectedDisabled);
    assert.deepEqual(
      flagValues(invocation.args, '--enable'),
      input.disableTools ? [] : ['deferred_executor', 'shell_tool', 'unified_exec'],
    );
    assert.equal(returned.runner.modelStartedActions, 0);
  }

  assert.equal(DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS, 30 * 60 * 1000);
  assert.equal(DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES, 24 * 1024 * 1024);
  assert.equal(DIRECT_CODEX_REALIZATION_MAX_MILLISECONDS, 18 * 60 * 1000);
  assert.equal(DIRECT_CODEX_MAX_JSONL_BYTES, 8 * 1024 * 1024);

  for (const input of [
    {
      disableTools: true,
      maxJsonlBytes: DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES + 1,
      maxMilliseconds: DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS,
      mode: 'AUTHOR_PROGRAM',
    },
    {
      disableTools: false,
      maxJsonlBytes: DIRECT_CODEX_MAX_JSONL_BYTES + 1,
      maxMilliseconds: DIRECT_CODEX_REALIZATION_MAX_MILLISECONDS,
      mode: 'REALIZE_PROJECT',
    },
  ]) {
    await assert.rejects(
      runDirectCodexRole({
        ...input,
        failureCode: `${input.mode}_FAILED`,
        outputSchemaPath: 'schema/result.json',
        prompt: 'Do not start an over-budget role.',
        processRunner: async () => assert.fail('invalid budget must not start Codex'),
        resultPath: 'invalid-budget.json',
        roleStateDirectory: path.join(root, `${input.mode}-invalid-state`),
        workspaceRoot: root,
      }),
      (error) => error.code === 'DIRECT_CODEX_ROLE_INVALID',
    );
  }
  for (const gate of [
    'artifact',
    'current_time_reminder',
    'default_mode_request_user_input',
    'enable_mcp_apps',
    'multi_agent_v2',
    'request_permissions_tool',
    'skill_mcp_dependency_install',
  ]) assert.equal(DIRECT_CODEX_NO_TOOL_CAPABILITIES.includes(gate), true, gate);
});

test('standalone tool profiles retain the app-server handle path', async () => {
  const appServer = Object.freeze({ mode: 'standalone' });
  const observed = [];
  const published = [];
  const runner = createDirectCodexAppServerRunner({
    appServer,
    onRunHandle: (handle, request) => published.push({ handle, request }),
  }, {
    runRole: async (request) => {
      observed.push(request);
      const handle = Object.freeze({ mode: request.mode });
      await request.onRunHandle(handle);
      return Object.freeze({ ok: true });
    },
  });

  for (const mode of [
    'REALIZE_PROJECT',
    'ASSESS_SHARED_MACHINE',
    'DESLOP_MACHINE',
  ]) {
    const returned = await runner({
      mode,
      prompt: `Run ${mode} directly.`,
    });

    assert.equal(returned.ok, true);
  }

  assert.deepEqual(observed.map(({ mode }) => mode), [
    'REALIZE_PROJECT',
    'ASSESS_SHARED_MACHINE',
    'DESLOP_MACHINE',
  ]);
  for (const request of observed) {
    assert.equal(request.appServer, appServer);
    assert.equal(request.disableTools, false);
    assert.equal(typeof request.onRunHandle, 'function');
  }
  assert.deepEqual(
    published.map(({ handle, request }) => [handle.mode, request.mode]),
    observed.map(({ mode }) => [mode, mode]),
  );
});

test('standalone Program authority profiles route through the no-tool app-server path', async () => {
  const appServer = Object.freeze({ mode: 'standalone' });
  const observed = [];
  const runner = createDirectCodexAppServerRunner({
    appServer,
    onRunHandle: () => {},
  }, {
    runRole: async (request) => {
      observed.push(request);
      return Object.freeze({ ok: true });
    },
  });

  for (const mode of ['AUTHOR_PROGRAM', 'RECONCILE_BLUEPRINT_FROM_PROGRAM']) {
    assert.equal((await runner({ mode, prompt: `Run ${mode} directly.` })).ok, true);
  }

  assert.deepEqual(observed.map(({ mode }) => mode), [
    'AUTHOR_PROGRAM',
    'RECONCILE_BLUEPRINT_FROM_PROGRAM',
  ]);
  for (const request of observed) {
    assert.equal(request.appServer, appServer);
    assert.equal(request.disableTools, true);
    assert.equal(typeof request.onRunHandle, 'function');
  }
});

async function processIsAbsent(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    if (error?.code === 'ESRCH') return true;
    throw error;
  }
}

async function readProcessPair(file) {
  try {
    const values = (await readFile(file, 'utf8')).trim().split(' ').map(Number);
    if (values.length === 2 && values.every(Number.isSafeInteger)) return values;
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  return null;
}

test('controller death terminates the real Codex shim and its forwarded descendant', async (t) => {
  if (process.platform !== 'linux') {
    t.skip('Linux setpriv supplies the direct-role parent-death signal.');
    return;
  }
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-direct-parent-death-'));
  const bin = path.join(root, 'bin');
  const pidFile = path.join(root, 'codex-pids');
  const schemaFile = path.join(root, 'result.schema.json');
  const fakeCodex = path.join(bin, 'codex');
  let controller = null;
  let shimPid = null;
  let descendantPid = null;
  t.after(() => rm(root, { recursive: true, force: true }));

  await mkdir(bin);
  await writeFile(schemaFile, '{}\n');
  await writeFile(fakeCodex, [
    '#!/usr/bin/env node',
    "const { spawn } = require('node:child_process');",
    "const { writeFileSync } = require('node:fs');",
    "const descendant = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
    'let stopping = false;',
    "process.on('SIGTERM', () => {",
    '  if (stopping) return;',
    '  stopping = true;',
    "  descendant.kill('SIGTERM');",
    '});',
    "descendant.on('close', () => process.exit(0));",
    "writeFileSync(process.env.GENESIS_FAKE_CODEX_PIDS, `${process.pid} ${descendant.pid}\\n`);",
    'setInterval(() => {}, 1000);',
    '',
  ].join('\n'));
  await chmod(fakeCodex, 0o755);

  const moduleUrl = new URL('../src/index/direct-codex-role.js', import.meta.url).href;
  const controllerSource = [
    `import { runDirectCodexRole } from ${JSON.stringify(moduleUrl)};`,
    'await runDirectCodexRole({',
    "  disableTools: true,",
    "  failureCode: 'TEST_DIRECT_CODEX_FAILED',",
    "  mode: 'AUTHOR_PROGRAM',",
    `  outputSchemaPath: ${JSON.stringify(schemaFile)},`,
    "  prompt: 'Wait for controller termination.',",
    "  resultPath: 'result.json',",
    `  roleStateDirectory: ${JSON.stringify(path.join(root, 'role-home'))},`,
    `  workspaceRoot: ${JSON.stringify(root)},`,
    '});',
  ].join('\n');
  const output = [];
  let controllerClose = null;
  try {
    controller = spawn(process.execPath, ['--input-type=module', '-e', controllerSource], {
      cwd: root,
      env: {
        ...process.env,
        GENESIS_FAKE_CODEX_PIDS: pidFile,
        PATH: `${bin}${path.delimiter}${process.env.PATH || ''}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    controller.stdout.on('data', (chunk) => output.push(chunk));
    controller.stderr.on('data', (chunk) => output.push(chunk));
    const closed = new Promise((resolve) => {
      controller.once('close', (status, signal) => {
        controllerClose = { status, signal };
        resolve(controllerClose);
      });
    });

    const startupDeadline = Date.now() + 5_000;
    let processPair = null;
    while (Date.now() < startupDeadline && processPair === null && controllerClose === null) {
      processPair = await readProcessPair(pidFile);
      if (processPair === null) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.notEqual(
      processPair,
      null,
      `fake Codex did not start before controller exit: ${Buffer.concat(output).toString('utf8')}`,
    );
    [shimPid, descendantPid] = processPair;
    assert.equal(await processIsAbsent(shimPid), false);
    assert.equal(await processIsAbsent(descendantPid), false);

    process.kill(controller.pid, 'SIGKILL');
    assert.deepEqual(await closed, { status: null, signal: 'SIGKILL' });

    const cleanupDeadline = Date.now() + 5_000;
    while (
      Date.now() < cleanupDeadline
      && (!await processIsAbsent(shimPid) || !await processIsAbsent(descendantPid))
    ) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(await processIsAbsent(shimPid), true, `Codex shim ${shimPid} survived`);
    assert.equal(
      await processIsAbsent(descendantPid),
      true,
      `Codex descendant ${descendantPid} survived`,
    );
  } finally {
    if (controller && controllerClose === null) controller.kill('SIGKILL');
    for (const pid of [shimPid, descendantPid]) {
      if (!Number.isSafeInteger(pid) || await processIsAbsent(pid)) continue;
      try {
        process.kill(pid, 'SIGKILL');
      } catch (error) {
        if (error?.code !== 'ESRCH') throw error;
      }
    }
  }
});

test('stdout budget stop kills the detached direct child and its same-group descendant', async (t) => {
  if (process.platform === 'win32') {
    t.skip('Windows has no negative-PID process-group signal.');
    return;
  }
  const stop = new GenesisError('TEST_STDOUT_OBSERVER_STOP', 'Stop after first output chunk.');
  let pending = '';
  let directPid = null;
  let descendantPid = null;
  try {
    await assert.rejects(
      runProcess(process.execPath, [
        '--input-type=module',
        '-e',
        [
          "import { spawn } from 'node:child_process';",
          "const descendant = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
          "process.stdout.write(`${process.pid} ${descendant.pid}\\n`);",
          'setInterval(() => {}, 1000);',
        ].join('\n'),
      ], {
        detached: true,
        timeout: 5_000,
        onStdoutChunk(chunk) {
          pending += chunk.toString('utf8');
          const newline = pending.indexOf('\n');
          if (newline === -1) return;
          [directPid, descendantPid] = pending.slice(0, newline).split(' ').map(Number);
          throw stop;
        },
      }),
      (error) => error === stop,
    );
    assert.equal(Number.isSafeInteger(directPid), true);
    assert.equal(Number.isSafeInteger(descendantPid), true);
    const deadline = Date.now() + 5_000;
    while (
      Date.now() < deadline
      && (!await processIsAbsent(directPid) || !await processIsAbsent(descendantPid))
    ) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(await processIsAbsent(directPid), true, `direct child ${directPid} survived`);
    assert.equal(
      await processIsAbsent(descendantPid),
      true,
      `same-group descendant ${descendantPid} survived`,
    );
  } finally {
    for (const pid of [directPid, descendantPid]) {
      if (!Number.isSafeInteger(pid) || await processIsAbsent(pid)) continue;
      try {
        process.kill(pid, 'SIGKILL');
      } catch (error) {
        if (error?.code !== 'ESRCH') throw error;
      }
    }
  }
});
