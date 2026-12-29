import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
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

/**
 * Genesis's own starter: Node's spawn in this process, each command leading its own process group (outside Windows),
 * behind the handle every starter returns (see setProcessStarter).
 */
function startOwnProcess(command, args, { cwd, env, input, stdio }) {
  const handle = new EventEmitter();
  const child = spawn(command, args, {
    cwd,
    detached: process.platform !== 'win32',
    env,
    shell: false,
    stdio,
    windowsHide: true,
  });
  Object.defineProperty(handle, 'pid', { enumerable: true, get: () => child.pid });
  handle.kill = (signal) => child.kill(signal);
  child.stdout.on('data', (chunk) => handle.emit('stdout', chunk));
  child.stderr.on('data', (chunk) => handle.emit('stderr', chunk));
  child.on('error', (error) => handle.emit('error', error));
  child.once('close', (status, signal) => handle.emit('close', status, signal));
  child.stdin?.on('error', (error) => {
    if (error.code !== 'EPIPE') handle.emit('error', error);
  });
  child.stdin?.end(input);
  return handle;
}

let startProcess = startOwnProcess;

/**
 * Sets the function every command Genesis runs is started with, for this whole process: Git, a Stack's Verification
 * commands, the code indexing worker, parser installs, Codex, a host context resolver and a deliberate break's command.
 * A host whose process is large passes a starter that starts commands from a small process of its own, since starting
 * one from a large process stalls it while its memory map is copied. `null` restores Genesis's own starter, Node's spawn in this process. Returns the
 * starter it replaces (null for Genesis's own), so a caller can restore it.
 *
 * Genesis calls `starter(command, args, { cwd, env, stdio, input })`:
 * - `cwd` is an absolute directory and `env` the command's complete environment;
 * - `stdio` is `[stdin, 'pipe', 'pipe']`, stdin `'pipe'` when the command gets `input` (a string or bytes, written and
 *   then ended) and `'ignore'` otherwise; `input` is present only with a piped stdin.
 * The starter returns a handle at once and may throw instead for a call it refuses. The handle is an EventEmitter:
 * - `'stdout'` and `'stderr'`, each with a chunk of output as a Buffer;
 * - `'error'` with an Error when the command cannot start (the command may still `'close'`), carrying the system's
 *   code, such as ENOENT; a starter may report a failed write of the command's input the same way, as Genesis's own
 *   does unless the command stopped reading (EPIPE), and otherwise the command's exit status decides;
 * - `'close'` once, with the exit status (null when a signal ended it) and the signal (or null), after its output;
 * - `kill(signal)` sends the command a signal, `'SIGTERM'` or `'SIGKILL'`;
 * - `pid`, once the command started, if the starter knows it.
 * Genesis keeps the run's own rules on every starter: output limits, timeouts, cancellation, the termination grace and
 * its errors. It ends a command by signalling its process group (`-pid`) when the handle reports a pid that leads one,
 * as Genesis's own starter starts each command outside Windows, so what the command started ends with it; otherwise
 * through `kill(signal)`.
 * @param {((command: string, args: string[], options: { cwd: string, env: object, stdio: string[],
 *   input?: string | Uint8Array }) => EventEmitter) | null} starter
 */
export function setProcessStarter(starter) {
  if (starter !== null && typeof starter !== 'function') {
    throw new TypeError('A process starter is a function, or null for Genesis\'s own.');
  }
  const previous = startProcess === startOwnProcess ? null : startProcess;
  startProcess = starter ?? startOwnProcess;
  return previous;
}

// Ends a command with what it started: its process group when it leads one, else the command alone.
function signalCommand(child, signal) {
  if (process.platform !== 'win32' && Number.isSafeInteger(child.pid) && child.pid > 0) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // No such group (the command leads none, or it has ended), or none Genesis may signal: signal the command.
    }
  }
  try {
    child.kill(signal);
  } catch {
    // A command that has already ended cannot be signalled.
  }
}

function executeFile(command, args, {
  cwd,
  env,
  maxBuffer,
  input,
  onStdout,
  signal,
  terminationGraceMs = DEFAULT_TERMINATION_GRACE_MS,
  timeoutMs,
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
    const piped = input !== undefined && input !== null;
    const child = startProcess(command, [...args], {
      cwd: path.resolve(cwd ?? process.cwd()),
      env,
      stdio: [piped ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      ...(piped ? { input } : {}),
    });
    const terminate = (error) => {
      if (settled || forcedError) return;
      forcedError = error;
      signalCommand(child, 'SIGTERM');
      killTimer = setTimeout(() => {
        if (!settled) signalCommand(child, 'SIGKILL');
      }, terminationGraceMs);
      killTimer.unref?.();
    };
    const collect = (chunks, chunk, stream) => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      chunks.push(bytes);
      if (stream === 'stdout') stdoutBytes += bytes.length;
      else stderrBytes += bytes.length;
      if (Number.isFinite(maxBuffer) && Math.max(stdoutBytes, stderrBytes) > maxBuffer) {
        terminate(processTerminationError(
          'GENESIS_PROCESS_OUTPUT_LIMIT',
          `${command} exceeded its diagnostic output limit.`,
        ));
      }
    };
    // A caller that reads standard output as it comes takes each chunk itself: nothing of it is kept or bounded here.
    child.on('stdout', (chunk) => {
      if (!onStdout) return collect(stdoutChunks, chunk, 'stdout');
      try { onStdout(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); } catch (error) { terminate(error); }
    });
    child.on('stderr', (chunk) => collect(stderrChunks, chunk, 'stderr'));
    child.on('error', (error) => {
      spawnError ??= error;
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

/**
 * Runs a command through the process starter, passing its output on to this process's as it comes, and resolves to its
 * exit status (1 when a signal ended it). Its standard output goes to `stdout`, this process's by default. An interrupt or termination of this process is passed on to what the command
 * started, so the caller's own cleanup still runs once the command ends.
 */
export function runPassingOutput(command, args, { cwd, env = process.env, stdout = process.stdout } = {}) {
  return new Promise((resolve, reject) => {
    const child = startProcess(command, [...args], { cwd: path.resolve(cwd ?? process.cwd()), env, stdio: ['ignore', 'pipe', 'pipe'] });
    const forward = (signal) => signalCommand(child, signal);
    process.on('SIGINT', forward);
    process.on('SIGTERM', forward);
    let spawnError = null;
    child.on('stdout', (chunk) => stdout.write(chunk));
    child.on('stderr', (chunk) => process.stderr.write(chunk));
    child.on('error', (error) => { spawnError ??= error; });
    child.once('close', (status, signal) => {
      process.off('SIGINT', forward);
      process.off('SIGTERM', forward);
      if (spawnError) reject(spawnError);
      else resolve(status ?? (signal ? 1 : 0));
    });
  });
}

export async function runProcess(command, args, {
  cwd,
  env = process.env,
  maxBytes = 32 * 1024 * 1024,
  code = 'PROCESS_EXEC_FAILED',
  input,
  onStdout,
  signal,
  terminationGraceMs,
  timeoutMs,
} = {}) {
  try {
    const { stdout, stderr } = await executeFile(command, args, {
      cwd,
      env,
      maxBuffer: maxBytes,
      input,
      onStdout,
      signal,
      terminationGraceMs,
      timeoutMs,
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

/** The options every Genesis Git call runs with, so that no hook, signing or fsmonitor program the configuration names runs. */
export const GIT_SAFETY_CONFIG = Object.freeze([
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'commit.gpgSign=false',
  '-c', 'core.fsmonitor=false',
]);

export async function runGit(cwd, args, options = {}) {
  const trustedRoot = trustedGitRepository.getStore();
  return runProcess('git', [
    ...GIT_SAFETY_CONFIG,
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
    onStdout: options.onStdout,
    timeoutMs: options.timeoutMs,
    signal: options.signal,
    code: options.code || 'GIT_EXEC_FAILED',
  });
}

export async function runGitText(cwd, args, options = {}) {
  const result = await runGit(cwd, args, options);
  return result.stdout.toString('utf8').trimEnd();
}

/**
 * Git's output, as runGitText gives it, or '' where Git fails, as for a repository without commits or a commit it does
 * not have.
 */
export function gitOrEmpty(cwd, args) {
  return runGitText(cwd, args).catch((error) => {
    if (error?.code === 'GIT_EXEC_FAILED') return '';
    throw error;
  });
}
