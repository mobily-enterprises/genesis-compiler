import assert from 'node:assert/strict';
import test from 'node:test';

import { runModelRole, standaloneModelLaunch, startModelRun } from '../src/index/model-runner.js';

const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'summary', 'diagnostic'],
  properties: {
    status: { type: 'string', enum: ['completed', 'blocked'] },
    summary: { type: 'string' },
    diagnostic: { type: 'string' },
  },
};

class Connection {
  constructor({ failResume = false, thread = 'thread-one' } = {}) {
    this.failResume = failResume;
    this.thread = thread;
    this.requests = [];
    this.listeners = new Set();
    this.disconnect = new Set();
    this.closed = false;
  }

  async request(method, params) {
    this.requests.push({ method, params });
    if (method === 'initialize') return {};
    if (method === 'thread/resume' && this.failResume) throw new Error('missing thread');
    if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: this.thread } };
    if (method === 'thread/read') return { thread: { id: this.thread } };
    if (method === 'turn/start') {
      queueMicrotask(() => this.emit({
        method: 'turn/completed',
        params: {
          threadId: this.thread,
          turnId: 'turn-one',
          turn: {
            id: 'turn-one',
            status: 'completed',
            items: [{
              type: 'agentMessage',
              phase: 'final_answer',
              text: JSON.stringify({
                status: 'completed', summary: 'done', diagnostic: '',
              }),
            }],
          },
        },
      }));
      return { turn: { id: 'turn-one' } };
    }
    if (method === 'turn/steer') return { turnId: 'turn-one' };
    if (method === 'turn/interrupt') return {};
    throw new Error(method);
  }

  notify() {}
  subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  onDisconnect(listener) { this.disconnect.add(listener); return () => this.disconnect.delete(listener); }
  setRequestHandler() {}
  async close() { this.closed = true; }
  emit(message) { for (const listener of this.listeners) listener(message); }
}

test('standalone launch is exactly plain Codex in the project environment', () => {
  const launch = standaloneModelLaunch('/tmp/project');
  assert.equal(launch.command, 'codex');
  assert.deepEqual(launch.args, ['app-server', '--listen', 'stdio://']);
  assert.equal(launch.options.cwd, '/tmp/project');
  assert.equal(launch.options.env, process.env);
});

test('shared run resumes the exact thread with direct local danger-full-access', async () => {
  const connection = new Connection({ thread: 'thread-existing' });
  const result = await runModelRole({
    appServer: { mode: 'shared', connect: async () => connection },
    outputSchema: schema,
    phase: 'build',
    prompt: 'Build it.',
    sessionId: 'thread-existing',
    workspaceRoot: '/tmp/project',
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.runner.sessionId, 'thread-existing');
  assert.equal(connection.requests.some(({ method }) => method === 'thread/start'), false);
  const resume = connection.requests.find(({ method }) => method === 'thread/resume');
  assert.equal(resume.params.threadId, 'thread-existing');
  assert.equal(resume.params.cwd, '/tmp/project');
  assert.equal(resume.params.sandbox, 'danger-full-access');
  assert.equal(Object.hasOwn(resume.params, 'serviceName'), false);
  const turn = connection.requests.find(({ method }) => method === 'turn/start');
  assert.deepEqual(turn.params.sandboxPolicy, { type: 'dangerFullAccess' });
  assert.equal(connection.closed, true);
});

test('missing existing thread fails explicitly for companion fallback', async () => {
  const connection = new Connection({ failResume: true, thread: 'thread-existing' });
  await assert.rejects(
    runModelRole({
      appServer: { mode: 'shared', connect: async () => connection },
      outputSchema: schema, phase: 'build', prompt: 'Build it.',
      sessionId: 'thread-existing', workspaceRoot: '/tmp/project',
    }),
    (error) => error.code === 'CODEX_APP_SERVER_SESSION_RESUME_FAILED',
  );
});

test('active handle steers and interrupts the exact turn', async () => {
  const connection = new Connection();
  let resolveTurn;
  connection.request = async function request(method, params) {
    this.requests.push({ method, params });
    if (method === 'initialize') return {};
    if (method === 'thread/start') return { thread: { id: 'thread-one' } };
    if (method === 'turn/start') {
      resolveTurn = () => this.emit({
        method: 'turn/completed',
        params: { threadId: 'thread-one', turnId: 'turn-one', turn: { id: 'turn-one', status: 'interrupted', items: [] } },
      });
      return { turn: { id: 'turn-one' } };
    }
    if (method === 'turn/steer') return { turnId: 'turn-one' };
    if (method === 'turn/interrupt') { queueMicrotask(resolveTurn); return {}; }
    throw new Error(method);
  };
  const handle = startModelRun({
    appServer: { mode: 'shared', connect: async () => connection },
    outputSchema: schema, phase: 'build', prompt: 'Build it.',
    workspaceRoot: '/tmp/project',
  });
  while (!handle.state.steerable) await new Promise((resolve) => setImmediate(resolve));
  await handle.steer('Use the generator.');
  await handle.interrupt();
  await assert.rejects(handle.result, (error) => error.code === 'PROCESS_CANCELLED');
  const steer = connection.requests.find(({ method }) => method === 'turn/steer');
  assert.equal(steer.params.expectedTurnId, 'turn-one');
});
