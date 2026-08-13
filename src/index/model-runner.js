import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';

import {
  createCodexAppServerJsonlConnection,
  validateCodexAppServerConnection,
} from './codex-app-server-transport.js';
import { isCodexThreadId, isGenesisRunId } from './codex-identities.js';
import { GenesisError } from './errors.js';
import { redactSensitiveCommandText } from './sensitive-argv.js';

export const MAX_CODEX_APP_SERVER_RPC_TIMEOUT_MILLISECONDS = 60_000;
const DEFAULT_RPC_TIMEOUT_MILLISECONDS = 60_000;
const MAX_STDERR_BYTES = 16 * 1024;
const MAX_STEER_BYTES = 16 * 1024;

function exactText(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    throw new GenesisError('CODEX_APP_SERVER_REQUEST_INVALID', `${label} must be non-empty text.`);
  }
  return value;
}

function bounded(value, maximum = MAX_STDERR_BYTES) {
  const source = String(value || '');
  if (Buffer.byteLength(source, 'utf8') <= maximum) return source;
  return source.slice(-maximum);
}

function progressText(value) {
  if (typeof value === 'string') return value.trim();
  if (!Array.isArray(value)) return '';
  return value.map((entry) => (
    typeof entry === 'string' ? entry : entry?.text || entry?.summary || ''
  )).filter(Boolean).join('\n').trim();
}

function progressEvent(message, { phase, runId }) {
  const params = message?.params && typeof message.params === 'object' ? message.params : {};
  const common = {
    type: 'genesis.codex.progress',
    runId,
    phase,
    details: {
      runId,
      phase,
      threadId: params.threadId || params.thread?.id || null,
      turnId: params.turnId || params.turn?.id || null,
    },
  };
  if (message?.method === 'thread/started') {
    return { ...common, code: 'CODEX_THREAD_STARTED', message: 'Codex created or resumed its session.' };
  }
  if (message?.method === 'turn/started') {
    return { ...common, code: 'CODEX_TURN_STARTED', message: 'Codex started the phase.' };
  }
  if (message?.method === 'turn/completed') {
    return { ...common, code: 'CODEX_TURN_COMPLETED', message: 'Codex completed the phase.' };
  }
  if (!['item/started', 'item/completed'].includes(message?.method)) return null;
  const item = params.item;
  if (item?.type === 'reasoning' && message.method === 'item/completed') {
    const text = progressText(item.text || item.summary || item.content);
    return text ? { ...common, code: 'CODEX_REASONING_SUMMARY', message: text } : null;
  }
  if (['fileChange', 'file_change'].includes(item?.type) && message.method === 'item/completed') {
    const paths = Array.isArray(item.changes)
      ? item.changes.map((change) => change?.path).filter((file) => typeof file === 'string').slice(0, 100)
      : [];
    return {
      ...common,
      code: 'CODEX_FILE_CHANGE',
      message: paths.length ? `Codex changed: ${paths.join(', ')}.` : 'Codex changed project files.',
      details: { ...common.details, paths },
    };
  }
  if (['commandExecution', 'command_execution'].includes(item?.type) && message.method === 'item/completed') {
    const command = bounded(redactSensitiveCommandText(item.command), 4096).trim();
    return {
      ...common,
      code: 'CODEX_COMMAND_COMPLETED',
      message: command ? `Codex completed: ${command}` : 'Codex completed a command.',
      details: { ...common.details, status: item.status || null },
    };
  }
  return null;
}

function stateValue({ phase, runId, status, threadId, transportMode, turnId }) {
  return Object.freeze({
    runId,
    phase,
    status,
    threadId,
    turnId,
    steerable: status === 'active' && threadId !== null && turnId !== null,
    transportMode,
  });
}

function finalSource(turn) {
  const messages = (turn?.items || []).filter((item) => (
    ['agentMessage', 'agent_message'].includes(item?.type) && typeof item.text === 'string'
  ));
  const final = [...messages].reverse().find(({ phase }) => phase === 'final_answer') || messages.at(-1);
  if (!final) {
    throw new GenesisError('CODEX_RESULT_MISSING', 'Codex did not return its final structured result.');
  }
  return final.text;
}

function executionParams(turn) {
  return turn
    ? { sandboxPolicy: { type: 'dangerFullAccess' } }
    : { sandbox: 'danger-full-access' };
}

function threadParams({ cwd }) {
  return {
    approvalPolicy: 'never',
    cwd,
    developerInstructions: 'Work directly in this project. Use ordinary local tools and network access as needed. Do not request approval.',
    ...executionParams(false),
    runtimeWorkspaceRoots: [cwd],
    serviceName: 'genesis_companion',
  };
}

function resumeParams({ cwd, threadId }) {
  const { serviceName, ...params } = threadParams({ cwd });
  return { ...params, threadId };
}

function turnParams({ cwd, outputSchema, prompt, threadId }) {
  return {
    approvalPolicy: 'never',
    cwd,
    input: [{ type: 'text', text: prompt }],
    outputSchema,
    ...executionParams(true),
    runtimeWorkspaceRoots: [cwd],
    summary: 'detailed',
    threadId,
  };
}

async function settle(promise, milliseconds) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(false), milliseconds);
  });
  return Promise.race([Promise.resolve(promise).then(() => true), timeout])
    .finally(() => clearTimeout(timer));
}

export function standaloneModelLaunch(workspaceRoot) {
  return Object.freeze({
    command: 'codex',
    args: Object.freeze(['app-server', '--listen', 'stdio://']),
    options: Object.freeze({ cwd: path.resolve(workspaceRoot), env: process.env }),
  });
}

function startOwnedConnection({ cwd }) {
  const launch = standaloneModelLaunch(cwd);
  const child = spawn(launch.command, launch.args, {
    ...launch.options,
    shell: false,
    detached: process.platform !== 'win32',
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr = bounded(`${stderr}${chunk.toString('utf8')}`);
  });
  const closed = new Promise((resolve) => child.once('close', resolve));
  let requestedClose = false;
  const connection = createCodexAppServerJsonlConnection({
    readable: child.stdout,
    writable: child.stdin,
    disconnectError: () => new GenesisError(
      'CODEX_APP_SERVER_START_FAILED',
      'Codex app-server exited before the phase completed.',
      { exitCode: child.exitCode, signal: child.signalCode, stderr: bounded(stderr).trim() },
    ),
    async close() {
      requestedClose = true;
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      if (!await settle(closed, 2_000) && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await settle(closed, 2_000);
      }
    },
  });
  child.once('error', (error) => child.stdout.destroy(new GenesisError(
    'CODEX_APP_SERVER_START_FAILED',
    `Codex app-server could not be started: ${error.message}`,
    { cause: error.code },
  )));
  child.once('exit', () => {
    if (!requestedClose) child.stdout.destroy();
  });
  return connection;
}

function timeout(promise, milliseconds, operation) {
  let timer;
  const expired = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new GenesisError(
      'CODEX_APP_SERVER_TIMEOUT',
      `Codex app-server ${operation} did not complete within ${milliseconds}ms.`,
      { operation, timeoutMilliseconds: milliseconds },
    )), milliseconds);
  });
  return Promise.race([Promise.resolve(promise), expired]).finally(() => clearTimeout(timer));
}

export function startModelRun({
  activation = null,
  appServer = { mode: 'standalone' },
  onEvent = null,
  outputSchema,
  phase,
  prompt,
  runId = `genesis-${process.pid}-${randomBytes(8).toString('hex')}`,
  sessionId = null,
  workspaceRoot,
} = {}) {
  exactText(workspaceRoot, 'Codex workspace root');
  exactText(prompt, 'Codex prompt');
  exactText(phase, 'Codex phase');
  if (!isGenesisRunId(runId) || (sessionId !== null && !isCodexThreadId(sessionId))) {
    throw new GenesisError('CODEX_APP_SERVER_REQUEST_INVALID', 'Codex run or thread identity is invalid.');
  }
  if (!appServer || !['standalone', 'shared'].includes(appServer.mode)) {
    throw new GenesisError('CODEX_APP_SERVER_REQUEST_INVALID', 'Codex app-server mode must be standalone or shared.');
  }
  if (appServer.mode === 'shared' && typeof appServer.connect !== 'function') {
    throw new GenesisError('CODEX_APP_SERVER_TRANSPORT_INVALID', 'Shared mode requires a connection factory.');
  }
  const rpcTimeout = appServer.rpcTimeoutMilliseconds ?? DEFAULT_RPC_TIMEOUT_MILLISECONDS;
  if (!Number.isSafeInteger(rpcTimeout) || rpcTimeout < 10 || rpcTimeout > MAX_CODEX_APP_SERVER_RPC_TIMEOUT_MILLISECONDS) {
    throw new GenesisError('CODEX_APP_SERVER_REQUEST_INVALID', 'RPC timeout must be 10–60000 milliseconds.');
  }
  const cwd = path.resolve(workspaceRoot);
  if (!outputSchema || typeof outputSchema !== 'object' || Array.isArray(outputSchema)) {
    throw new GenesisError('CODEX_RESULT_SCHEMA_UNSUPPORTED', 'Model role requires one result schema object.');
  }
  const format = structuredClone(outputSchema);
  let state = stateValue({
    phase,
    runId,
    status: 'starting',
    threadId: sessionId,
    transportMode: appServer.mode,
    turnId: null,
  });
  const listeners = new Set();
  const setState = (status, changes = {}) => {
    state = stateValue({ ...state, ...changes, status });
    for (const listener of listeners) {
      try { listener(state); } catch { /* UI observers do not control work. */ }
    }
  };
  let connection = null;
  let unsubscribe = null;
  let unsubscribeDisconnect = null;
  let completed = false;
  const turnCompletion = Promise.withResolvers();
  void turnCompletion.promise.catch(() => {});
  let emitQueue = Promise.resolve();
  const emit = (event) => {
    if (!event || !onEvent) return;
    emitQueue = emitQueue.then(() => onEvent(Object.freeze(event)));
  };
  const request = (method, params) => timeout(connection.request(method, params), rpcTimeout, method);
  const fail = (error) => {
    if (completed) return;
    completed = true;
    setState('failed');
    turnCompletion.reject(error);
  };
  const handleMessage = (message) => {
    const params = message?.params || {};
    const threadId = params.threadId || params.thread?.id || null;
    const turnId = params.turnId || params.turn?.id || null;
    if (state.threadId && threadId && threadId !== state.threadId) return;
    if (state.turnId && turnId && turnId !== state.turnId) return;
    if (message?.method === 'thread/started' && state.threadId === null && isCodexThreadId(threadId)) {
      setState(state.status, { threadId });
    }
    if (message?.method === 'turn/started' && isCodexThreadId(turnId)) {
      setState(state.status === 'starting-turn' ? 'active' : state.status, { turnId });
    }
    emit(progressEvent(message, { phase, runId }));
    if (message?.method === 'turn/completed' && params.turn && !completed) {
      completed = true;
      setState(params.turn.status === 'interrupted' ? 'interrupted' : 'completing', {
        turnId: params.turn.id || state.turnId,
      });
      turnCompletion.resolve(params.turn);
    }
  };

  const result = (async () => {
    if (activation) await activation;
    connection = validateCodexAppServerConnection(
      appServer.mode === 'standalone'
        ? startOwnedConnection({ cwd })
        : await timeout(appServer.connect({ reconnect: false, runId, phase, threadId: sessionId, turnId: null }), rpcTimeout, 'connect'),
    );
    connection.setRequestHandler(async (method) => {
      throw new GenesisError('CODEX_APP_SERVER_REQUEST_UNSUPPORTED', `Unsupported app-server request: ${method}.`);
    });
    unsubscribe = connection.subscribe(handleMessage);
    unsubscribeDisconnect = connection.onDisconnect((error) => fail(error));
    await request('initialize', {
      clientInfo: { name: 'genesis_companion', title: 'Genesis Companion', version: '0.2.0' },
      capabilities: { experimentalApi: true },
    });
    connection.notify('initialized', {});
    let started;
    if (sessionId === null) {
      started = await request('thread/start', threadParams({ cwd }));
    } else {
      try {
        started = await request('thread/resume', resumeParams({
          cwd,
          threadId: sessionId,
        }));
      } catch (error) {
        throw new GenesisError(
          'CODEX_APP_SERVER_SESSION_RESUME_FAILED',
          'Genesis could not resume the saved Codex thread.',
          { sessionId, cause: error.code || error.message },
        );
      }
    }
    const threadId = started?.thread?.id;
    if (
      !isCodexThreadId(threadId)
      || (sessionId !== null && threadId !== sessionId)
      || (state.threadId !== null && state.threadId !== threadId)
    ) {
      throw new GenesisError('CODEX_APP_SERVER_SESSION_RESUME_FAILED', 'Codex returned a different thread identity.', {
        expectedThreadId: sessionId,
        observedThreadId: threadId || null,
      });
    }
    setState('starting-turn', { threadId });
    emit(progressEvent({ method: 'thread/started', params: { thread: { id: threadId } } }, { phase, runId }));
    if (sessionId !== null) await request('thread/read', { threadId, includeTurns: true });
    const turn = await request('turn/start', turnParams({
      cwd, outputSchema: format, prompt, threadId,
    }));
    const turnId = turn?.turn?.id;
    if (!isCodexThreadId(turnId)) {
      throw new GenesisError('CODEX_APP_SERVER_PROTOCOL_INVALID', 'Codex did not return a turn identity.');
    }
    if (!completed) setState('active', { turnId });
    const completedTurn = await turnCompletion.promise;
    if (completedTurn.status === 'interrupted') {
      throw new GenesisError('PROCESS_CANCELLED', 'Codex turn was interrupted.', { turnId });
    }
    if (completedTurn.status !== 'completed') {
      throw new GenesisError('CODEX_ROLE_FAILED', completedTurn.error?.message || 'Codex turn failed.', {
        status: completedTurn.status || null,
        turnId,
      });
    }
    await emitQueue;
    let value;
    try { value = JSON.parse(finalSource(completedTurn)); } catch (error) {
      throw new GenesisError('CODEX_RESULT_INVALID', 'Codex final result was not valid JSON.', { cause: error.message });
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new GenesisError('CODEX_RESULT_INVALID', 'Codex final result must be one object.');
    }
    Object.defineProperty(value, 'runner', {
      enumerable: false,
      value: Object.freeze({ runId, phase, sessionId: threadId, turnId, transportMode: appServer.mode }),
    });
    setState('completed');
    return value;
  })().catch((error) => {
    if (!['failed', 'interrupted'].includes(state.status)) setState('failed');
    throw error;
  }).finally(async () => {
    unsubscribe?.();
    unsubscribeDisconnect?.();
    connection?.setRequestHandler(null);
    await connection?.close().catch(() => {});
  });

  return Object.freeze({
    runId,
    phase,
    get state() { return state; },
    onState(listener) {
      if (typeof listener !== 'function') throw new TypeError('State listener must be a function.');
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
    result,
    async steer(text) {
      const guidance = exactText(text, 'Genesis steering input');
      if (Buffer.byteLength(guidance, 'utf8') > MAX_STEER_BYTES || !state.steerable) {
        throw new GenesisError('CODEX_APP_SERVER_NOT_STEERABLE', 'No active Genesis turn can receive guidance.');
      }
      const expected = state;
      const accepted = await request('turn/steer', {
        threadId: expected.threadId,
        expectedTurnId: expected.turnId,
        input: [{ type: 'text', text: guidance }],
      });
      if (state !== expected || accepted?.turnId !== expected.turnId) {
        throw new GenesisError('CODEX_APP_SERVER_NOT_STEERABLE', 'The active Genesis turn changed before steering was accepted.');
      }
      return Object.freeze({ runId, phase, threadId: expected.threadId, turnId: expected.turnId });
    },
    async interrupt() {
      if (!state.steerable) {
        throw new GenesisError('CODEX_APP_SERVER_NOT_INTERRUPTIBLE', 'No active Genesis turn can be interrupted.');
      }
      const { threadId, turnId } = state;
      await request('turn/interrupt', { threadId, turnId });
      setState('interrupting');
      return Object.freeze({ runId, phase, threadId, turnId });
    },
  });
}

export async function runModelRole({
  appServer,
  onEvent,
  onRunHandle,
  outputSchema,
  phase,
  prompt,
  sessionId = null,
  workspaceRoot,
} = {}) {
  const activation = Promise.withResolvers();
  const handle = startModelRun({
    activation: activation.promise,
    appServer,
    onEvent,
    outputSchema,
    phase,
    prompt,
    sessionId,
    workspaceRoot,
  });
  let published = handle;
  try {
    if (onRunHandle) published = await onRunHandle(handle);
    activation.resolve();
  } catch (error) {
    activation.reject(error);
    await handle.result.catch(() => {});
    throw error;
  }
  const [authoritative, observed] = await Promise.all([handle.result, published.result]);
  if (authoritative !== observed) {
    throw new GenesisError('CODEX_APP_SERVER_HANDLE_INVALID', 'Published run replaced the model result.');
  }
  return authoritative;
}
