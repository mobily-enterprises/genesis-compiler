import { createHash, randomBytes } from 'node:crypto';
import {
  chmod,
  lstat,
  mkdir,
  realpath,
  unlink,
} from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { isCodexThreadId, isGenesisRunId } from './codex-identities.js';
import {
  createDirectCodexAppServerRunner,
  isDirectCodexAppServerMode,
} from './direct-codex-role.js';
import { GenesisError } from './errors.js';
import { acquirePrivateRunLock } from './private-run-lock.js';
import {
  isAtomicCodexAppServerMode,
  MAX_CODEX_APP_SERVER_RPC_TIMEOUT_MILLISECONDS,
  startCodexAppServerRun,
} from './runner.js';

const CONTROL_PROTOCOL = 'genesis-active-run-v1';
export const MAX_GENESIS_SWAY_BYTES = 16 * 1024;
const MAX_CONTROL_BYTES = 20 * 1024;
// A control client must outlive the longest permitted app-server RPC. Ending
// the socket first would let `sway` report a timeout even though the exact-turn
// request could still be accepted later by the app-server.
const CONTROL_TIMEOUT_MILLISECONDS = MAX_CODEX_APP_SERVER_RPC_TIMEOUT_MILLISECONDS + 5_000;
function controlError(code, message, details = undefined) {
  return new GenesisError(code, message, details);
}

function exactProjectRoot(projectRoot) {
  if (typeof projectRoot !== 'string' || !projectRoot || projectRoot.includes('\0')) {
    throw controlError(
      'GENESIS_ACTIVE_RUN_REQUEST_INVALID',
      'Genesis active-run control requires one project root.',
    );
  }
  return path.resolve(projectRoot);
}

export function exactGenesisSwayGuidance(text) {
  if (
    typeof text !== 'string'
    || !text.trim()
    || text.includes('\0')
    || Buffer.byteLength(text, 'utf8') > MAX_GENESIS_SWAY_BYTES
  ) {
    throw controlError(
      'GENESIS_SWAY_INVALID',
      'Genesis sway guidance must be non-empty text no larger than 16 KiB.',
    );
  }
  return text;
}

function projectEndpoint(canonicalRoot) {
  const identity = createHash('sha256').update(canonicalRoot).digest('hex').slice(0, 32);
  const uid = typeof process.getuid === 'function' ? process.getuid() : 'user';
  const directory = path.join(os.tmpdir(), `genesis-active-${uid}`);
  return Object.freeze({
    directory,
    lockPath: path.join(directory, `${identity}.lock`),
    socketPath: path.join(directory, `${identity}.sock`),
  });
}

async function canonicalProject(projectRoot) {
  const requested = exactProjectRoot(projectRoot);
  let canonicalRoot;
  try {
    canonicalRoot = await realpath(requested);
  } catch (error) {
    throw controlError(
      'GENESIS_ACTIVE_RUN_PROJECT_INVALID',
      'Genesis active-run control could not resolve the project root.',
      { projectRoot: requested, cause: error?.code || error?.message || String(error) },
    );
  }
  return Object.freeze({
    canonicalRoot,
    ...projectEndpoint(canonicalRoot),
  });
}

async function privateRuntimeDirectory(directory) {
  try {
    await mkdir(directory, { mode: 0o700 });
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
  }
  const info = await lstat(directory);
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  if (
    !info.isDirectory()
    || info.isSymbolicLink()
    || (uid !== null && info.uid !== uid)
    || (info.mode & 0o077) !== 0
  ) {
    throw controlError(
      'GENESIS_ACTIVE_RUN_DIRECTORY_UNSAFE',
      'Genesis refused an unsafe active-run control directory.',
      { directory },
    );
  }
}

function publicState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    throw controlError(
      'GENESIS_ACTIVE_RUN_STATE_INVALID',
      'The active Genesis run did not expose valid state.',
    );
  }
  const value = {
    runId: state.runId ?? null,
    phase: state.phase ?? null,
    status: state.status ?? null,
    threadId: state.threadId ?? null,
    turnId: state.turnId ?? null,
    steerable: state.steerable === true,
    transportMode: state.transportMode ?? null,
  };
  return Object.freeze(value);
}

function responseError(error) {
  return {
    code: typeof error?.code === 'string' ? error.code : 'GENESIS_ACTIVE_RUN_CONTROL_FAILED',
    message: error instanceof Error ? error.message : String(error),
    ...(error?.details && typeof error.details === 'object'
      ? { details: structuredClone(error.details) }
      : {}),
  };
}

function writeResponse(socket, value) {
  if (!socket.destroyed) socket.end(`${JSON.stringify(value)}\n`);
}

function parseControlRequest(line) {
  let value;
  try {
    value = JSON.parse(line);
  } catch (error) {
    throw controlError(
      'GENESIS_ACTIVE_RUN_PROTOCOL_INVALID',
      'Genesis active-run control received malformed JSON.',
      { cause: error.message },
    );
  }
  if (
    !value
    || typeof value !== 'object'
    || Array.isArray(value)
    || value.protocol !== CONTROL_PROTOCOL
    || !['status', 'sway', 'interrupt'].includes(value.action)
  ) {
    throw controlError(
      'GENESIS_ACTIVE_RUN_PROTOCOL_INVALID',
      'Genesis active-run control received an unsupported request.',
    );
  }
  if (value.action === 'sway') exactGenesisSwayGuidance(value.text);
  if (value.action !== 'status') {
    const expected = value.expected;
    if (
      !expected
      || typeof expected !== 'object'
      || Array.isArray(expected)
      || !isGenesisRunId(expected.runId)
      || !isCodexThreadId(expected.threadId)
      || !isCodexThreadId(expected.turnId)
    ) {
      throw controlError(
        'GENESIS_ACTIVE_RUN_PROTOCOL_INVALID',
        'Genesis active-run control requires the exact expected run, thread, and turn.',
      );
    }
  }
  return value;
}

function serveSocket(socket, currentRun) {
  // Client disconnects and transport errors are ordinary request failures;
  // without a listener Node would surface them as uncaught server errors.
  socket.on('error', () => {});
  socket.setEncoding('utf8');
  socket.setTimeout(CONTROL_TIMEOUT_MILLISECONDS, () => socket.destroy());
  let source = '';
  let handled = false;
  const respond = async () => {
    if (handled) return;
    const newline = source.indexOf('\n');
    if (newline === -1) return;
    handled = true;
    try {
      const request = parseControlRequest(source.slice(0, newline));
      const run = currentRun();
      if (!run) {
        throw controlError(
          'GENESIS_ACTIVE_RUN_STARTING',
          'The Genesis AI run is starting and is not steerable yet.',
        );
      }
      const state = publicState(run.state);
      if (
        request.action !== 'status'
        && (
          request.expected.runId !== state.runId
          || request.expected.threadId !== state.threadId
          || request.expected.turnId !== state.turnId
        )
      ) {
        throw controlError(
          'GENESIS_ACTIVE_RUN_CHANGED',
          'The active Genesis turn changed before the control request arrived.',
          { expected: request.expected, observed: state },
        );
      }
      let result;
      if (request.action === 'status') {
        result = { state };
      } else if (request.action === 'sway') {
        const accepted = await run.steer(request.text);
        result = { accepted, state: publicState(run.state) };
      } else {
        const accepted = await run.interrupt();
        result = { accepted, state: publicState(run.state) };
      }
      writeResponse(socket, { protocol: CONTROL_PROTOCOL, ok: true, result });
    } catch (error) {
      writeResponse(socket, {
        protocol: CONTROL_PROTOCOL,
        ok: false,
        error: responseError(error),
      });
    }
  };
  socket.on('data', (chunk) => {
    source += chunk;
    if (Buffer.byteLength(source, 'utf8') > MAX_CONTROL_BYTES) {
      handled = true;
      writeResponse(socket, {
        protocol: CONTROL_PROTOCOL,
        ok: false,
        error: responseError(controlError(
          'GENESIS_ACTIVE_RUN_PROTOCOL_INVALID',
          'Genesis active-run control request exceeded its size limit.',
        )),
      });
      return;
    }
    void respond();
  });
}

function listen(server, socketPath) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(socketPath);
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server?.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
}

async function removeStaleSocket(socketPath) {
  let info;
  try {
    info = await lstat(socketPath);
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    throw error;
  }
  if (!info.isSocket()) {
    throw controlError(
      'GENESIS_ACTIVE_RUN_SOCKET_UNSAFE',
      'Genesis refused a non-socket active-run control endpoint.',
      { socketPath },
    );
  }
  await unlink(socketPath);
}

function rawRequest(socketPath, request, timeout = CONTROL_TIMEOUT_MILLISECONDS) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    let source = '';
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error);
      else resolve(value);
    };
    socket.setEncoding('utf8');
    socket.setTimeout(timeout, () => finish(controlError(
      'GENESIS_ACTIVE_RUN_CONTROL_TIMEOUT',
      'Genesis active-run control did not respond in time.',
    )));
    socket.once('connect', () => {
      socket.write(`${JSON.stringify(request)}\n`);
    });
    socket.on('data', (chunk) => {
      source += chunk;
      if (Buffer.byteLength(source, 'utf8') > MAX_CONTROL_BYTES) {
        finish(controlError(
          'GENESIS_ACTIVE_RUN_PROTOCOL_INVALID',
          'Genesis active-run control returned an oversized response.',
        ));
        return;
      }
      const newline = source.indexOf('\n');
      if (newline === -1) return;
      let value;
      try {
        value = JSON.parse(source.slice(0, newline));
      } catch (error) {
        finish(controlError(
          'GENESIS_ACTIVE_RUN_PROTOCOL_INVALID',
          'Genesis active-run control returned malformed JSON.',
          { cause: error.message },
        ));
        return;
      }
      finish(null, value);
    });
    socket.once('error', (error) => finish(error));
    socket.once('end', () => {
      if (!settled) finish(controlError(
        'GENESIS_ACTIVE_RUN_PROTOCOL_INVALID',
        'Genesis active-run control closed without a response.',
      ));
    });
  });
}

async function endpointIsLive(socketPath) {
  try {
    await rawRequest(socketPath, {
      protocol: CONTROL_PROTOCOL,
      action: 'status',
    }, 500);
    return true;
  } catch (error) {
    if (['ECONNREFUSED', 'ENOENT', 'ENOTSOCK'].includes(error?.code)) return false;
    return true;
  }
}

async function reserveControl(projectRoot, runId) {
  const project = await canonicalProject(projectRoot);
  await privateRuntimeDirectory(project.directory);
  const ownership = await acquirePrivateRunLock({
    lockPath: project.lockPath,
    runId,
    concurrentCode: 'GENESIS_ACTIVE_RUN_EXISTS',
    concurrentMessage: 'Another Genesis AI run is already active for this project.',
  });
  let run = null;
  let closed = false;
  let server = null;
  let endpointOwned = false;
  try {
    if (await endpointIsLive(project.socketPath)) {
      throw controlError(
        'GENESIS_ACTIVE_RUN_EXISTS',
        'Another Genesis AI run is already active for this project.',
        { projectRoot: project.canonicalRoot },
      );
    }
    await removeStaleSocket(project.socketPath);
    server = net.createServer((socket) => serveSocket(socket, () => run));
    await listen(server, project.socketPath);
    endpointOwned = true;
    await chmod(project.socketPath, 0o600);
  } catch (error) {
    await closeServer(server).catch(() => {});
    if (endpointOwned) {
      await unlink(project.socketPath).catch((unlinkError) => {
        if (unlinkError?.code !== 'ENOENT') throw unlinkError;
      });
    }
    await ownership.release().catch(() => {});
    if (error?.code === 'EADDRINUSE') {
      throw controlError(
        'GENESIS_ACTIVE_RUN_EXISTS',
        'Another Genesis AI run became active for this project.',
        { projectRoot: project.canonicalRoot },
      );
    }
    throw error;
  }
  return Object.freeze({
    canonicalRoot: project.canonicalRoot,
    socketPath: project.socketPath,
    attach(value) {
      const state = value?.state;
      if (
        run !== null
        || !value
        || typeof value !== 'object'
        || !isGenesisRunId(value.runId)
        || typeof value.phase !== 'string'
        || !value.phase
        || !value.result
        || typeof value.result.then !== 'function'
        || typeof value.onState !== 'function'
        || typeof value.steer !== 'function'
        || typeof value.interrupt !== 'function'
        || state?.runId !== value.runId
        || state?.phase !== value.phase
      ) {
        throw controlError(
          'GENESIS_ACTIVE_RUN_HANDLE_INVALID',
          'Genesis could not publish the supplied app-server run handle.',
        );
      }
      publicState(state);
      run = value;
    },
    async close() {
      if (closed) return;
      closed = true;
      try {
        await closeServer(server);
        try {
          await unlink(project.socketPath);
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error;
        }
      } finally {
        await ownership.release();
      }
    },
  });
}

function controlledHandle(run, reservation) {
  const result = Promise.resolve(run.result).finally(() => reservation.close());
  return Object.freeze({
    runId: run.runId,
    phase: run.phase,
    get state() {
      return run.state;
    },
    onState(listener) {
      return run.onState(listener);
    },
    steer(text) {
      return run.steer(text);
    },
    interrupt() {
      return run.interrupt();
    },
    result,
  });
}

/**
 * Publishes an existing app-server handle as the sole active run for a project.
 * Integrations in the same process can use the returned direct handle; other
 * processes use the sway/status/interrupt client functions below.
 */
export async function publishProjectAppServerRun({ projectRoot, run }) {
  const reservation = await reserveControl(projectRoot, run?.runId || 'invalid-active-run');
  try {
    reservation.attach(run);
    return controlledHandle(run, reservation);
  } catch (error) {
    await reservation.close();
    throw error;
  }
}

async function startControlledProjectRun(options, beforeActivation = null) {
  const projectRoot = exactProjectRoot(options.projectRoot);
  const runId = options.runId || `genesis-${process.pid}-${randomBytes(8).toString('hex')}`;
  const reservation = await reserveControl(projectRoot, runId);
  const activation = Promise.withResolvers();
  let run;
  try {
    run = startCodexAppServerRun({ ...options, activation: activation.promise, runId });
    reservation.attach(run);
  } catch (error) {
    await reservation.close();
    throw error;
  }
  const controlled = controlledHandle(run, reservation);
  try {
    if (beforeActivation) await beforeActivation(controlled);
    activation.resolve();
    return controlled;
  } catch (error) {
    activation.reject(error);
    await controlled.result.catch(() => {});
    throw error;
  }
}

/** Starts and publishes one standalone or shared app-server turn. */
export function startProjectAppServerRun(options = {}) {
  return startControlledProjectRun(options);
}

/**
 * Creates one runner callback for every model-assisted Genesis role. Each run
 * is published before activation, and the optional integration callback sees
 * the same controlled handle used by the project sway socket.
 */
export function createProjectAppServerRunner({
  appServer = { mode: 'standalone' },
  onRun = null,
  projectRoot,
  sessionId = null,
} = {}) {
  const root = exactProjectRoot(projectRoot);
  if (
    !appServer
    || !['standalone', 'shared'].includes(appServer.mode)
    || (onRun !== null && typeof onRun !== 'function')
    || (sessionId !== null && (
      appServer.mode !== 'shared'
      || !isCodexThreadId(sessionId)
    ))
  ) {
    throw controlError(
      'GENESIS_APP_SERVER_SELECTION_INVALID',
      'Genesis app-server execution requires a supported server, an optional shared-server Codex session, and an optional run callback.',
    );
  }
  let firstSessionId = sessionId;
  const directRunner = createDirectCodexAppServerRunner({
    appServer,
    onRunHandle: async (raw, request) => {
      const controlled = await publishProjectAppServerRun({ projectRoot: root, run: raw });
      // If an integration callback rejects, the direct-role activation gate
      // rejects too. Observe this derived cleanup promise even though no
      // controlled handle will be returned to the direct-role adapter.
      void controlled.result.catch(() => {});
      if (onRun) await onRun(controlled, request);
      return controlled;
    },
  });
  return async function projectAppServerRunner(request) {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      throw controlError(
        'GENESIS_APP_SERVER_REQUEST_INVALID',
        'Genesis app-server execution requires one role request.',
      );
    }
    const direct = isDirectCodexAppServerMode(request.mode);
    if (!direct && !isAtomicCodexAppServerMode(request.mode)) {
      throw controlError(
        'GENESIS_APP_SERVER_REQUEST_INVALID',
        'Genesis app-server execution received an unsupported role mode.',
        { mode: request.mode || null },
      );
    }
    // The caller-supplied thread seeds only the first model role. Controllers
    // remain free to pass the returned thread back on their own repair request;
    // later, distinct phases that supply no thread start a fresh one.
    const roleRequest = firstSessionId === null
      ? request
      : { ...request, sessionId: firstSessionId };
    firstSessionId = null;
    if (direct) return directRunner(roleRequest);
    const run = await startControlledProjectRun({
      ...roleRequest,
      appServer,
      phase: roleRequest.phase || roleRequest.mode,
      projectRoot: root,
    }, async (controlled) => {
      if (onRun) await onRun(controlled, roleRequest);
    });
    return run.result;
  };
}

async function requestActiveRun({ action, projectRoot, text = undefined }) {
  const project = await canonicalProject(projectRoot);
  let expected = null;
  if (action !== 'status') {
    const statusResponse = await requestControl(project, {
      protocol: CONTROL_PROTOCOL,
      action: 'status',
    });
    expected = statusResponse.state || null;
    if (
      !isGenesisRunId(expected?.runId)
      || !isCodexThreadId(expected?.threadId)
      || !isCodexThreadId(expected?.turnId)
      || expected?.steerable !== true
    ) {
      throw controlError(
        action === 'sway'
          ? 'CODEX_APP_SERVER_NOT_STEERABLE'
          : 'CODEX_APP_SERVER_NOT_INTERRUPTIBLE',
        action === 'sway'
          ? 'No exact active Genesis turn exists to receive sway guidance.'
          : 'No exact active Genesis turn exists to interrupt.',
        expected || undefined,
      );
    }
  }
  return requestControl(project, {
    protocol: CONTROL_PROTOCOL,
    action,
    ...(action === 'sway' ? { text: exactGenesisSwayGuidance(text) } : {}),
    ...(expected === null ? {} : {
      expected: {
        runId: expected.runId,
        threadId: expected.threadId,
        turnId: expected.turnId,
      },
    }),
  });
}

async function requestControl(project, request) {
  let response;
  try {
    response = await rawRequest(project.socketPath, request);
  } catch (error) {
    if (['ENOENT', 'ECONNREFUSED', 'ENOTSOCK'].includes(error?.code)) {
      throw controlError(
        'GENESIS_ACTIVE_RUN_NOT_FOUND',
        'No active Genesis AI run exists for this project.',
        { projectRoot: project.canonicalRoot },
      );
    }
    throw error;
  }
  if (response?.protocol !== CONTROL_PROTOCOL || typeof response.ok !== 'boolean') {
    throw controlError(
      'GENESIS_ACTIVE_RUN_PROTOCOL_INVALID',
      'Genesis active-run control returned an unsupported response.',
    );
  }
  if (!response.ok) {
    throw controlError(
      response.error?.code || 'GENESIS_ACTIVE_RUN_CONTROL_FAILED',
      response.error?.message || 'Genesis active-run control failed.',
      response.error?.details,
    );
  }
  return Object.freeze(structuredClone(response.result));
}

export function inspectProjectActiveRun({ projectRoot }) {
  return requestActiveRun({ action: 'status', projectRoot });
}

export function swayProjectActiveRun({ projectRoot, text }) {
  return requestActiveRun({ action: 'sway', projectRoot, text });
}

export function interruptProjectActiveRun({ projectRoot }) {
  return requestActiveRun({ action: 'interrupt', projectRoot });
}

export const ACTIVE_RUN_CONTROL_PROTOCOL = CONTROL_PROTOCOL;
