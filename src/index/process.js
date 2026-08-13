import { spawn } from 'node:child_process';
import { GenesisError } from './errors.js';

const MAX_DIAGNOSTIC_OUTPUT = 16_384;

export function processAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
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
  input,
  maxBytes = 32 * 1024 * 1024,
  code = 'PROCESS_EXEC_FAILED',
} = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const stdout = [];
    const stderr = [];
    let size = 0;
    let overflow = false;
    let settled = false;
    let inputError = null;
    const collect = (destination) => (chunk) => {
      size += chunk.length;
      if (size > maxBytes && !overflow) {
        overflow = true;
        child.kill('SIGKILL');
      }
      if (!overflow) destination.push(chunk);
    };
    child.stdout.on('data', collect(stdout));
    child.stderr.on('data', collect(stderr));
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(new GenesisError(code, `${command} could not be started: ${error.message}`, {
        command,
        args,
        cause: error.code,
      }));
    });
    child.on('close', (status, signal) => {
      if (settled) return;
      settled = true;
      const result = {
        status,
        signal,
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr),
        overflow,
        observedBytes: size,
      };
      if (inputError) {
        reject(new GenesisError(code, `${command} input or termination failed.`, {
          command,
          args,
          cause: inputError.message,
        }));
      } else if (status === 0 && !overflow) resolve(result);
      else reject(new GenesisError(code, `${command} exited unsuccessfully.`, {
        command,
        args,
        status,
        signal,
        overflow,
        observedBytes: size,
        stdout: boundedDiagnosticOutput(result.stdout),
        stderr: boundedDiagnosticOutput(result.stderr),
      }));
    });
    child.stdin.on('error', (error) => {
      if ((error?.code === 'EPIPE' && input === undefined) || settled) return;
      inputError = error;
      child.kill('SIGKILL');
    });
    if (input === undefined) child.stdin.end();
    else child.stdin.end(input);
  });
}

export async function runGit(cwd, args, options = {}) {
  return runProcess('git', [
    '-c', 'core.hooksPath=/dev/null',
    '-c', 'commit.gpgSign=false',
    '-c', 'core.fsmonitor=false',
    ...args,
  ], {
    cwd,
    env: cleanGitEnvironment({
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      ...options.env,
    }),
    input: options.input,
    maxBytes: options.maxBytes,
    code: options.code || 'GIT_EXEC_FAILED',
  });
}

export async function runGitText(cwd, args, options = {}) {
  const result = await runGit(cwd, args, options);
  return result.stdout.toString('utf8').trimEnd();
}
