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
    disabledCapabilities: DIRECT_ROLE.disabledCapabilities,
    enabledCapabilities: DIRECT_ROLE.enabledCapabilities,
    env: inheritedEnv,
    workspaceRoot,
  });

  assert.equal(launch.invocation.command, 'codex');
  assert.equal(launch.invocation.args[0], 'app-server');
  assert.equal(launch.processOptions.cwd, workspaceRoot);
  assert.equal(launch.processOptions.env, inheritedEnv);
  assert.equal(launch.invocation.args.includes('exec-server'), false);
  assert.equal(launch.invocation.args.some((value) => /bwrap|relay|networkless/u.test(value)), false);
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
