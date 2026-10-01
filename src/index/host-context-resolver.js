import { execFile } from 'node:child_process';

import { GenesisError } from './errors.js';

export const HOST_CONTEXT_RESOLVER_ENV = 'GENESIS_HOST_CONTEXT_RESOLVER';
export const HOST_CONTEXT_RESOLVER_DATA_ENV = 'GENESIS_HOST_CONTEXT_RESOLVER_DATA';
export const HOST_CONTEXT_INPUT_ENV = 'GENESIS_HOST_CONTEXT_INPUT';
export const SESSION_CONTEXT_INSTALLED_ENV = 'GENESIS_SESSION_CONTEXT_INSTALLED';

const RESOLVER_OUTPUT_MAX_BYTES = 64 * 1024;
const RESOLVER_TIMEOUT_MS = 30_000;

function resolverError(message) {
  return new GenesisError('HOST_CONTEXT_RESOLVER_FAILED', message);
}

function configuredResolver(environment) {
  const command = String(environment[HOST_CONTEXT_RESOLVER_ENV] || '').trim();
  return command || null;
}

function resolverData(environment) {
  const source = String(environment[HOST_CONTEXT_RESOLVER_DATA_ENV] || '').trim();
  if (!source) return null;
  try {
    return JSON.parse(source);
  } catch {
    throw resolverError(`${HOST_CONTEXT_RESOLVER_DATA_ENV} must contain JSON.`);
  }
}

function runResolver({ command, input, projectRoot, environment }) {
  const source = `${JSON.stringify(input)}\n`;
  return new Promise((resolve, reject) => {
    const child = execFile(command, [], {
      cwd: projectRoot,
      encoding: 'utf8',
      env: environment,
      maxBuffer: RESOLVER_OUTPUT_MAX_BYTES,
      timeout: RESOLVER_TIMEOUT_MS,
      windowsHide: true,
    }, (error, stdout) => {
      if (error) {
        reject(resolverError(`The configured host context resolver failed: ${error.message}`));
        return;
      }
      resolve(stdout);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(source);
  });
}

export async function resolveConfiguredHostContext({
  environment = process.env,
  projectRoot,
  providerSessionId = null,
  parentSessionIds = [],
  scope = 'session',
} = {}) {
  const command = configuredResolver(environment);
  if (!command) return null;
  const output = await runResolver({
    command,
    environment,
    projectRoot,
    input: {
      scope,
      providerSessionId: providerSessionId || null,
      ...(parentSessionIds.length ? { parentSessionIds } : {}),
      data: resolverData(environment),
    },
  });
  let result;
  try { result = JSON.parse(output); } catch {
    throw resolverError('The host context resolver must return a JSON delivery result.');
  }
  if (!result || typeof result !== 'object' || Array.isArray(result) ||
      !['unclaimed', 'contribution', 'delivery'].includes(result.kind) ||
      Object.keys(result).some((key) => !['kind', 'text'].includes(key)) ||
      (result.kind === 'unclaimed' ? Object.hasOwn(result, 'text') : typeof result.text !== 'string') ||
      (result.kind === 'delivery' && scope !== 'session')) {
    throw resolverError('Invalid host context delivery result.');
  }
  return result.kind === 'unclaimed' ? null : result;
}
