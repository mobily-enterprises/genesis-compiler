import { createHash } from 'node:crypto';
import { chmod, lstat, mkdir, realpath, unlink } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { isCodexThreadId, isGenesisRunId } from './codex-identities.js';
import { GenesisError } from './errors.js';
import { MAX_CODEX_APP_SERVER_RPC_TIMEOUT_MILLISECONDS, runModelRole } from './model-runner.js';
import { acquireRunLock } from './run-lock.js';

const PROTOCOL = 'genesis-active-run-v1';
export const MAX_GENESIS_SWAY_BYTES = 16 * 1024;
const MAX_CONTROL_BYTES = 20 * 1024;
const CONTROL_TIMEOUT = MAX_CODEX_APP_SERVER_RPC_TIMEOUT_MILLISECONDS + 5_000;

function error(code, message, details = undefined) {
  return new GenesisError(code, message, details);
}

function projectRoot(value) {
  if (typeof value !== 'string' || !value || value.includes('\0')) {
    throw error('GENESIS_ACTIVE_RUN_REQUEST_INVALID', 'Active-run control requires one project root.');
  }
  return path.resolve(value);
}

export function exactGenesisSwayGuidance(value) {
  if (
    typeof value !== 'string'
    || !value.trim()
    || value.includes('\0')
    || Buffer.byteLength(value, 'utf8') > MAX_GENESIS_SWAY_BYTES
  ) {
    throw error('GENESIS_SWAY_INVALID', 'Steering must be non-empty text no larger than 16 KiB.');
  }
  return value;
}

function endpoint(root) {
  const hash = createHash('sha256').update(root).digest('hex').slice(0, 32);
  const uid = typeof process.getuid === 'function' ? process.getuid() : 'user';
  const directory = path.join(os.tmpdir(), `genesis-active-${uid}`);
  return {
    directory,
    lockPath: path.join(directory, `${hash}.lock`),
    socketPath: path.join(directory, `${hash}.sock`),
  };
}

async function canonicalProject(value) {
  let root;
  try { root = await realpath(projectRoot(value)); } catch (cause) {
    throw error('GENESIS_ACTIVE_RUN_PROJECT_INVALID', 'Could not resolve the project root.', {
      cause: cause?.code || cause?.message,
    });
  }
  return { root, ...endpoint(root) };
}

function publicState(run) {
  const state = run?.state;
  if (!state || !isGenesisRunId(state.runId)) {
    throw error('GENESIS_ACTIVE_RUN_STATE_INVALID', 'The active run has invalid state.');
  }
  return Object.freeze({
    runId: state.runId,
    phase: state.phase,
    status: state.status,
    threadId: state.threadId,
    turnId: state.turnId,
    steerable: state.steerable === true,
    transportMode: state.transportMode,
  });
}

function responseError(cause) {
  return {
    code: cause?.code || 'GENESIS_ACTIVE_RUN_CONTROL_FAILED',
    message: cause instanceof Error ? cause.message : String(cause),
    ...(cause?.details === undefined ? {} : { details: cause.details }),
  };
}

function parseRequest(source) {
  let value;
  try { value = JSON.parse(source); } catch (cause) {
    throw error('GENESIS_ACTIVE_RUN_PROTOCOL_INVALID', 'Control request is malformed JSON.', {
      cause: cause.message,
    });
  }
  if (!value || value.protocol !== PROTOCOL || !['status', 'sway', 'interrupt'].includes(value.action)) {
    throw error('GENESIS_ACTIVE_RUN_PROTOCOL_INVALID', 'Control request is unsupported.');
  }
  if (value.action === 'sway') exactGenesisSwayGuidance(value.text);
  return value;
}

function serve(socket, currentRun) {
  socket.on('error', () => {});
  socket.setEncoding('utf8');
  socket.setTimeout(CONTROL_TIMEOUT, () => socket.destroy());
  let source = '';
  let handled = false;
  socket.on('data', (chunk) => {
    if (handled) return;
    source += chunk;
    if (Buffer.byteLength(source, 'utf8') > MAX_CONTROL_BYTES) {
      handled = true;
      socket.end(`${JSON.stringify({ protocol: PROTOCOL, ok: false, error: responseError(error(
        'GENESIS_ACTIVE_RUN_PROTOCOL_INVALID',
        'Control request is too large.',
      )) })}\n`);
      return;
    }
    const newline = source.indexOf('\n');
    if (newline === -1) return;
    handled = true;
    void (async () => {
      try {
        const request = parseRequest(source.slice(0, newline));
        const run = currentRun();
        if (!run) throw error('GENESIS_ACTIVE_RUN_STARTING', 'The Genesis run is still starting.');
        const before = publicState(run);
        let result;
        if (request.action === 'status') result = { state: before };
        else if (!before.steerable) {
          throw error(
            request.action === 'sway'
              ? 'CODEX_APP_SERVER_NOT_STEERABLE'
              : 'CODEX_APP_SERVER_NOT_INTERRUPTIBLE',
            'No active Genesis turn can receive that request.',
          );
        } else {
          const accepted = request.action === 'sway'
            ? await run.steer(request.text)
            : await run.interrupt();
          result = { accepted, state: publicState(run) };
        }
        socket.end(`${JSON.stringify({ protocol: PROTOCOL, ok: true, result })}\n`);
      } catch (cause) {
        socket.end(`${JSON.stringify({ protocol: PROTOCOL, ok: false, error: responseError(cause) })}\n`);
      }
    })();
  });
}

function listen(server, socketPath) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('listening', resolve);
    server.listen(socketPath);
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server.listening) resolve();
    else server.close(resolve);
  });
}

async function removeSocket(socketPath) {
  let info;
  try { info = await lstat(socketPath); } catch (cause) {
    if (cause?.code === 'ENOENT') return;
    throw cause;
  }
  if (!info.isSocket()) {
    throw error('GENESIS_ACTIVE_RUN_SOCKET_UNSAFE', 'Refused a non-socket control endpoint.');
  }
  await unlink(socketPath);
}

function rawRequest(socketPath, request, timeout = CONTROL_TIMEOUT) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    let source = '';
    let finished = false;
    const settle = (cause, value) => {
      if (finished) return;
      finished = true;
      socket.destroy();
      if (cause) reject(cause);
      else resolve(value);
    };
    socket.setEncoding('utf8');
    socket.setTimeout(timeout, () => settle(error(
      'GENESIS_ACTIVE_RUN_CONTROL_TIMEOUT',
      'Active-run control did not respond in time.',
    )));
    socket.once('connect', () => socket.write(`${JSON.stringify(request)}\n`));
    socket.on('data', (chunk) => {
      source += chunk;
      const newline = source.indexOf('\n');
      if (newline === -1) return;
      try { settle(null, JSON.parse(source.slice(0, newline))); } catch (cause) {
        settle(error('GENESIS_ACTIVE_RUN_PROTOCOL_INVALID', 'Control response is malformed.', {
          cause: cause.message,
        }));
      }
    });
    socket.once('error', (cause) => settle(cause));
    socket.once('end', () => {
      if (!finished) settle(error('GENESIS_ACTIVE_RUN_PROTOCOL_INVALID', 'Control response was empty.'));
    });
  });
}

async function reserve(projectRootValue, runId) {
  const project = await canonicalProject(projectRootValue);
  await mkdir(project.directory, { recursive: true, mode: 0o700 });
  await chmod(project.directory, 0o700);
  const lock = await acquireRunLock({
    lockPath: project.lockPath,
    runId,
    concurrentCode: 'GENESIS_ACTIVE_RUN_EXISTS',
    concurrentMessage: 'Another Genesis AI run is active for this project.',
  });
  let run = null;
  let server;
  try {
    await removeSocket(project.socketPath);
    server = net.createServer((socket) => serve(socket, () => run));
    await listen(server, project.socketPath);
    await chmod(project.socketPath, 0o600);
  } catch (cause) {
    await closeServer(server).catch(() => {});
    await lock.release().catch(() => {});
    if (cause?.code === 'EADDRINUSE') {
      throw error('GENESIS_ACTIVE_RUN_EXISTS', 'Another Genesis AI run is active for this project.');
    }
    throw cause;
  }
  let closed = false;
  return Object.freeze({
    attach(value) {
      if (run !== null || !value?.result || typeof value.steer !== 'function') {
        throw error('GENESIS_ACTIVE_RUN_HANDLE_INVALID', 'Could not publish the model run.');
      }
      publicState(value);
      run = value;
    },
    async close() {
      if (closed) return;
      closed = true;
      await closeServer(server);
      await unlink(project.socketPath).catch((cause) => {
        if (cause?.code !== 'ENOENT') throw cause;
      });
      await lock.release();
    },
  });
}

function controlled(run, reservation) {
  return Object.freeze({
    runId: run.runId,
    phase: run.phase,
    get state() { return run.state; },
    onState: (listener) => run.onState(listener),
    steer: (text) => run.steer(text),
    interrupt: () => run.interrupt(),
    result: Promise.resolve(run.result).finally(() => reservation.close()),
  });
}

export async function publishProjectAppServerRun({ projectRoot: root, run }) {
  const reservation = await reserve(root, run?.runId || 'invalid-run');
  try {
    reservation.attach(run);
    return controlled(run, reservation);
  } catch (cause) {
    await reservation.close();
    throw cause;
  }
}

export function createProjectAppServerRunner({
  appServer = { mode: 'standalone' },
  onRun = null,
  projectRoot: root,
  sessionId = null,
} = {}) {
  const canonicalRoot = projectRoot(root);
  if (
    !appServer
    || !['standalone', 'shared'].includes(appServer.mode)
    || (onRun !== null && typeof onRun !== 'function')
    || (sessionId !== null && (appServer.mode !== 'shared' || !isCodexThreadId(sessionId)))
  ) {
    throw error('GENESIS_APP_SERVER_SELECTION_INVALID', 'Model-runner selection is invalid.');
  }
  let firstSession = sessionId;
  return async function projectRunner(request) {
    const selectedSession = request.sessionId ?? firstSession;
    firstSession = null;
    return runModelRole({
      ...request,
      appServer,
      sessionId: selectedSession,
      workspaceRoot: canonicalRoot,
      onRunHandle: async (raw) => {
        const published = await publishProjectAppServerRun({ projectRoot: canonicalRoot, run: raw });
        void published.result.catch(() => {});
        if (onRun) await onRun(published, request);
        return published;
      },
    });
  };
}

async function requestActive({ action, projectRoot: root, text = undefined }) {
  const project = await canonicalProject(root);
  let response;
  try {
    response = await rawRequest(project.socketPath, {
      protocol: PROTOCOL,
      action,
      ...(action === 'sway' ? { text: exactGenesisSwayGuidance(text) } : {}),
    });
  } catch (cause) {
    if (['ENOENT', 'ECONNREFUSED', 'ENOTSOCK'].includes(cause?.code)) {
      throw error('GENESIS_ACTIVE_RUN_NOT_FOUND', 'No active Genesis AI run exists for this project.');
    }
    throw cause;
  }
  if (response?.protocol !== PROTOCOL || response.ok !== true) {
    throw error(
      response?.error?.code || 'GENESIS_ACTIVE_RUN_CONTROL_FAILED',
      response?.error?.message || 'Active-run control failed.',
      response?.error?.details,
    );
  }
  return Object.freeze(response.result);
}

export const inspectProjectActiveRun = ({ projectRoot: root }) => requestActive({ action: 'status', projectRoot: root });
export const swayProjectActiveRun = ({ projectRoot: root, text }) => requestActive({ action: 'sway', projectRoot: root, text });
export const interruptProjectActiveRun = ({ projectRoot: root }) => requestActive({ action: 'interrupt', projectRoot: root });
