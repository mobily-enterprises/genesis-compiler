import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';

const MAX_DIAGNOSTIC_OUTPUT = 16_384;
const DEFAULT_TERMINATION_GRACE_MS = 1_000;
const trustedGitRepository = new AsyncLocalStorage();

/** A host may explicitly trust one validated worktree for this async operation. */
export async function withTrustedGitRepository(repositoryRoot, operation) {
  if (typeof repositoryRoot !== 'string' || !path.isAbsolute(repositoryRoot) || repositoryRoot.includes('*')) {
    throw new TypeError('Git repository trust requires an explicit absolute worktree path without wildcards.');
  }
  if (typeof operation !== 'function') throw new TypeError('Git repository trust requires an operation.');
  const root = await realpath(repositoryRoot);
  if (root.includes('*')) throw new TypeError('Git repository trust does not accept wildcard paths.');
  return trustedGitRepository.run(root, operation);
}

function processTerminationError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function signalProcessTree(child, signal) {
  if (!Number.isSafeInteger(child?.pid) || child.pid < 1) return;
  try {
    if (process.platform === 'win32') child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch (error) {
    if (error?.code !== 'ESRCH') throw error;
  }
}

function executeFile(command, args, {
  maxBuffer,
  input,
  signal,
  terminationGraceMs = DEFAULT_TERMINATION_GRACE_MS,
  timeoutMs,
  ...options
}) {
  return new Promise((resolve, reject) => {
    const stdoutChunks = [];
    const stderrChunks = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let forcedError = null;
    let killTimer = null;
    let spawnError = null;
    let timeoutTimer = null;
    let settled = false;
    const cleanup = () => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      signal?.removeEventListener('abort', abort);
    };
    const child = spawn(command, args, {
      ...options,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const terminate = (error) => {
      if (settled || forcedError) return;
      forcedError = error;
      signalProcessTree(child, 'SIGTERM');
      killTimer = setTimeout(() => {
        if (!settled) signalProcessTree(child, 'SIGKILL');
      }, terminationGraceMs);
      killTimer.unref?.();
    };
    const collect = (chunks, chunk, stream) => {
      chunks.push(chunk);
      if (stream === 'stdout') stdoutBytes += chunk.length;
      else stderrBytes += chunk.length;
      if (Number.isFinite(maxBuffer) && Math.max(stdoutBytes, stderrBytes) > maxBuffer) {
        terminate(processTerminationError(
          'GENESIS_PROCESS_OUTPUT_LIMIT',
          `${command} exceeded its diagnostic output limit.`,
        ));
      }
    };
    child.stdout.on('data', (chunk) => collect(stdoutChunks, chunk, 'stdout'));
    child.stderr.on('data', (chunk) => collect(stderrChunks, chunk, 'stderr'));
    child.once('error', (error) => {
      spawnError = error;
    });
    child.once('close', (status, processSignal) => {
      settled = true;
      cleanup();
      const stdout = Buffer.concat(stdoutChunks);
      const stderr = Buffer.concat(stderrChunks);
      if (forcedError) {
        forcedError.stdout = stdout;
        forcedError.stderr = stderr;
        forcedError.signal = processSignal || null;
        reject(forcedError);
        return;
      }
      if (spawnError) {
        spawnError.stdout = stdout;
        spawnError.stderr = stderr;
        spawnError.signal = processSignal || null;
        reject(spawnError);
        return;
      }
      if (status !== 0) {
        const error = new Error(`${command} exited with status ${status ?? 'unknown'}.`);
        error.code = status;
        error.signal = processSignal || null;
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve({ stdout, stderr });
    });
    const abort = () => terminate(processTerminationError(
      'GENESIS_PROCESS_ABORTED',
      `${command} was cancelled.`,
    ));
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timeoutTimer = setTimeout(() => terminate(processTerminationError(
        'GENESIS_PROCESS_TIMEOUT',
        `${command} timed out after ${timeoutMs} ms.`,
      )), timeoutMs);
      timeoutTimer.unref?.();
    }
    child.stdin?.on('error', (error) => {
      if (error.code !== 'EPIPE') spawnError = error;
    });
    child.stdin?.end(input);
  });
}

function boundedDiagnosticOutput(buffer) {
  const source = buffer.toString('utf8');
  if (source.length <= MAX_DIAGNOSTIC_OUTPUT) return source;
  const marker = '\n... diagnostic output omitted ...\n';
  const available = MAX_DIAGNOSTIC_OUTPUT - marker.length;
  const head = Math.floor(available / 2);
  return `${source.slice(0, head)}${marker}${source.slice(-(available - head))}`;
}

function cleanGitEnvironment(overrides = {}) {
  const environment = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith('GIT_')) environment[key] = value;
  }
  return { ...environment, ...overrides };
}

export async function runProcess(command, args, {
  cwd,
  env = process.env,
  maxBytes = 32 * 1024 * 1024,
  code = 'PROCESS_EXEC_FAILED',
  input,
  signal,
  terminationGraceMs,
  timeoutMs,
} = {}) {
  try {
    const { stdout, stderr } = await executeFile(command, args, {
      cwd,
      detached: process.platform !== 'win32',
      env,
      encoding: 'buffer',
      maxBuffer: maxBytes,
      shell: false,
      input,
      signal,
      terminationGraceMs,
      timeoutMs,
      windowsHide: true,
    });
    return { status: 0, signal: null, stdout, stderr };
  } catch (error) {
    const stdout = Buffer.isBuffer(error.stdout) ? error.stdout : Buffer.from(error.stdout || '');
    const stderr = Buffer.isBuffer(error.stderr) ? error.stderr : Buffer.from(error.stderr || '');
    const diagnosticCode = error.code === 'GENESIS_PROCESS_ABORTED'
      ? 'PROCESS_ABORTED'
      : error.code === 'GENESIS_PROCESS_TIMEOUT'
        ? 'PROCESS_TIMEOUT'
        : code;
    throw new GenesisError(diagnosticCode, `${command} failed: ${error.message}`, {
      command,
      args,
      status: typeof error.code === 'number' ? error.code : null,
      signal: error.signal || null,
      cause: typeof error.code === 'string' ? error.code : undefined,
      stdout: boundedDiagnosticOutput(stdout),
      stderr: boundedDiagnosticOutput(stderr),
    });
  }
}

export async function runGit(cwd, args, options = {}) {
  const trustedRoot = trustedGitRepository.getStore();
  return runProcess('git', [
    '-c', 'core.hooksPath=/dev/null',
    '-c', 'commit.gpgSign=false',
    '-c', 'core.fsmonitor=false',
    ...(trustedRoot ? ['-c', `safe.directory=${trustedRoot}`] : []),
    ...args,
  ], {
    cwd,
    env: cleanGitEnvironment({
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      ...options.env,
    }),
    maxBytes: options.maxBytes,
    input: options.input,
    timeoutMs: options.timeoutMs,
    signal: options.signal,
    code: options.code || 'GIT_EXEC_FAILED',
  });
}

export async function runGitText(cwd, args, options = {}) {
  const result = await runGit(cwd, args, options);
  return result.stdout.toString('utf8').trimEnd();
}
