import { spawn } from 'node:child_process';

import { GenesisError } from './errors.js';

const MAX_DIAGNOSTIC_OUTPUT = 16_384;

function boundedDiagnosticOutput(buffer) {
  const source = buffer.toString('utf8');
  if (source.length <= MAX_DIAGNOSTIC_OUTPUT) return source;
  const marker = '\n... diagnostic output omitted ...\n';
  const available = MAX_DIAGNOSTIC_OUTPUT - marker.length;
  const head = Math.floor(available / 2);
  return `${source.slice(0, head)}${marker}${source.slice(-(available - head))}`;
}

export function cleanGitEnvironment(overrides = {}) {
  const environment = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith('GIT_')) environment[key] = value;
  }
  return { ...environment, ...overrides };
}

export function runProcess(command, args, {
  cwd,
  env = process.env,
  input,
  maxBytes = 32 * 1024 * 1024,
  timeout = 0,
  detached = false,
  code = 'PROCESS_EXEC_FAILED',
} = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached,
      windowsHide: true,
    });
    const stdout = [];
    const stderr = [];
    let size = 0;
    let overflow = false;
    let timedOut = false;
    let settled = false;
    let killError = null;
    let inputError = null;
    const kill = () => {
      try {
        if (detached && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch (error) {
        if (error?.code !== 'ESRCH') killError = error;
      }
    };
    const timer = timeout > 0
      ? setTimeout(() => {
        timedOut = true;
        kill();
      }, timeout)
      : null;
    const collect = (destination) => (chunk) => {
      size += chunk.length;
      if (size > maxBytes && !overflow) {
        overflow = true;
        kill();
        return;
      }
      if (!overflow) destination.push(chunk);
    };
    child.stdout.on('data', collect(stdout));
    child.stderr.on('data', collect(stderr));
    child.on('error', (error) => {
      if (timer) clearTimeout(timer);
      if (settled) return;
      settled = true;
      reject(new GenesisError(code, `${command} could not be started: ${error.message}`, {
        command,
        args,
        cause: error.code,
      }));
    });
    child.on('close', (status, signal) => {
      if (timer) clearTimeout(timer);
      if (settled) return;
      settled = true;
      const result = {
        status,
        signal,
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr),
        overflow,
        timedOut,
      };
      if (killError || inputError) {
        reject(new GenesisError(code, `${command} input or termination failed.`, {
          command,
          args,
          cause: (killError || inputError).message,
        }));
      } else if (status === 0 && !overflow && !timedOut) resolve(result);
      else reject(new GenesisError(code, `${command} exited unsuccessfully.`, {
        command,
        args,
        status,
        signal,
        overflow,
        timedOut,
        stdout: boundedDiagnosticOutput(result.stdout),
        stderr: boundedDiagnosticOutput(result.stderr),
      }));
    });
    child.stdin.on('error', (error) => {
      if ((error?.code === 'EPIPE' && input === undefined) || settled) return;
      inputError = error;
      kill();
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

export async function gitVisibleFiles(context) {
  const result = await runGit(context.repositoryRoot, [
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
    '--',
    context.subtree ? `:(top,literal)${context.subtree}` : '.',
  ]);
  const prefix = context.subtree ? `${context.subtree}/` : '';
  return result.stdout.toString('utf8')
    .split('\0')
    .filter(Boolean)
    .map((file) => (
      prefix && file.startsWith(prefix) ? file.slice(prefix.length) : file
    ))
    .filter((file) => !prefix || !file.startsWith(`${context.subtree}/`))
    .sort();
}

export async function runGitText(cwd, args, options = {}) {
  const result = await runGit(cwd, args, options);
  return result.stdout.toString('utf8').trimEnd();
}
