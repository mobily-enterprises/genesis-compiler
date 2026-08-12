import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import {
  codexAppServerExecutionParams,
  secureAppServerThreadParams,
  secureAppServerTurnParams,
  standaloneDirectToolAppServerLaunch,
} from '../src/index/runner.js';

const DIRECT_ROLE = Object.freeze({
  disableTools: false,
  disabledCapabilities: Object.freeze(['code_mode_host']),
  enabledCapabilities: Object.freeze(['shell_tool', 'unified_exec']),
  model: 'gpt-5.5',
});

test('standalone tool realization launches ordinary Codex in the candidate with inherited env', () => {
  const workspaceRoot = path.resolve('/tmp/genesis-yolo-candidate');
  const inheritedEnv = { PATH: '/normal/bin', DATABASE_URL: 'mysql://test' };
  const launch = standaloneDirectToolAppServerLaunch({
    env: inheritedEnv,
    workspaceRoot,
  });

  assert.equal(launch.invocation.command, 'codex');
  assert.deepEqual(launch.invocation.args, ['app-server', '--listen', 'stdio://']);
  assert.equal(launch.processOptions.cwd, workspaceRoot);
  assert.equal(launch.processOptions.env, inheritedEnv);
  assert.equal(launch.invocation.args.includes('exec-server'), false);
  assert.equal(launch.invocation.args.some((value) => /bwrap|relay|networkless/u.test(value)), false);
});

test('standalone no-tool Program authoring launches the same ordinary Codex app-server', () => {
  const workspaceRoot = path.resolve('/tmp/genesis-program-authoring');
  const inheritedEnv = { PATH: '/usr/local/bin:/usr/bin', CODEX_HOME: '/normal/codex-home' };
  const directRole = {
    disableTools: true,
    disabledCapabilities: ['shell_tool', 'unified_exec'],
    enabledCapabilities: [],
    model: 'gpt-5.6-sol',
  };
  const launch = standaloneDirectToolAppServerLaunch({
    env: inheritedEnv,
    workspaceRoot,
  });
  const thread = secureAppServerThreadParams({
    cwd: workspaceRoot,
    directRole,
    permission: null,
    persistent: false,
    transportMode: 'standalone',
  });
  const turn = secureAppServerTurnParams({
    cwd: workspaceRoot,
    directRole,
    outputSchema: { type: 'object' },
    permission: null,
    prompt: 'Author the Program.',
    threadId: 'thread-program',
    transportMode: 'standalone',
  });

  assert.equal(launch.invocation.command, 'codex');
  assert.deepEqual(launch.invocation.args, ['app-server', '--listen', 'stdio://']);
  assert.equal(launch.invocation.args.includes('shell_tool'), false);
  assert.equal(launch.invocation.args.includes('unified_exec'), false);
  assert.equal(launch.invocation.args.includes('--strict-config'), false);
  assert.equal(launch.processOptions.cwd, workspaceRoot);
  assert.equal(launch.processOptions.env, inheritedEnv);
  assert.equal(thread.cwd, workspaceRoot);
  assert.equal(thread.sandbox, 'danger-full-access');
  assert.equal(Object.hasOwn(thread, 'permissions'), false);
  assert.deepEqual(thread.environments, []);
  assert.deepEqual(thread.runtimeWorkspaceRoots, []);
  assert.deepEqual(turn.sandboxPolicy, { type: 'dangerFullAccess' });
  assert.equal(Object.hasOwn(turn, 'permissions'), false);
  assert.deepEqual(turn.environments, []);
  assert.deepEqual(turn.runtimeWorkspaceRoots, []);
  assert.equal(
    launch.invocation.args.some((value) => /bwrap|codex\.js|\/runtime\//u.test(value)),
    false,
  );
});

test('standalone tool realization uses local YOLO tools without a split environment', () => {
  const cwd = path.resolve('/tmp/genesis-yolo-candidate');
  const common = {
    cwd,
    directRole: DIRECT_ROLE,
    permission: null,
    transportMode: 'standalone',
  };
  const thread = secureAppServerThreadParams({ ...common, persistent: true });
  const turn = secureAppServerTurnParams({
    ...common,
    outputSchema: { type: 'object' },
    prompt: 'Build it.',
    threadId: 'thread-direct',
  });

  assert.equal(thread.cwd, cwd);
  assert.equal(Object.hasOwn(thread, 'environments'), false);
  assert.deepEqual(thread.runtimeWorkspaceRoots, [cwd]);
  assert.equal(thread.sandbox, 'danger-full-access');
  assert.match(thread.developerInstructions, /ordinary local tools and network access/u);
  assert.equal(Object.hasOwn(turn, 'environments'), false);
  assert.deepEqual(turn.runtimeWorkspaceRoots, [cwd]);
  assert.deepEqual(turn.sandboxPolicy, { type: 'dangerFullAccess' });
  assert.deepEqual(codexAppServerExecutionParams({
    cwd,
    permission: null,
    toolsEnabled: true,
    transportMode: 'standalone',
    turn: true,
  }), { sandboxPolicy: { type: 'dangerFullAccess' } });
});
