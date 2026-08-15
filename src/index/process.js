import { execFile } from 'node:child_process';

import { GenesisError } from './errors.js';

const MAX_DIAGNOSTIC_OUTPUT = 16_384;

function executeFile(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, options, (error, stdout, stderr) => {
      if (error) {
        reject(error);
        return;
      }
      resolve({ stdout, stderr });
    });
    child.stdin?.end();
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
} = {}) {
  try {
    const { stdout, stderr } = await executeFile(command, args, {
      cwd,
      env,
      encoding: 'buffer',
      maxBuffer: maxBytes,
      shell: false,
      windowsHide: true,
    });
    return { status: 0, signal: null, stdout, stderr };
  } catch (error) {
    const stdout = Buffer.isBuffer(error.stdout) ? error.stdout : Buffer.from(error.stdout || '');
    const stderr = Buffer.isBuffer(error.stderr) ? error.stderr : Buffer.from(error.stderr || '');
    throw new GenesisError(code, `${command} failed: ${error.message}`, {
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
    maxBytes: options.maxBytes,
    code: options.code || 'GIT_EXEC_FAILED',
  });
}

export async function runGitText(cwd, args, options = {}) {
  const result = await runGit(cwd, args, options);
  return result.stdout.toString('utf8').trimEnd();
}
