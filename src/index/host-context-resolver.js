import { GenesisError } from './errors.js';
import { HOST_CONTEXT_MAX_BYTES } from './host-context.js';
import { runProcess } from './process.js';

export const HOST_CONTEXT_RESOLVER_ENV = 'GENESIS_HOST_CONTEXT_RESOLVER';
export const HOST_CONTEXT_RESOLVER_DATA_ENV = 'GENESIS_HOST_CONTEXT_RESOLVER_DATA';
export const HOST_CONTEXT_INPUT_ENV = 'GENESIS_HOST_CONTEXT_INPUT';
export const SESSION_CONTEXT_INSTALLED_ENV = 'GENESIS_SESSION_CONTEXT_INSTALLED';

// The resolver's JSON answer carries a contribution of up to the session bound, which JSON escaping can grow sixfold
// (a control character becomes `\u0000`), so it follows that bound: one within it always arrives whole, and a larger
// one (up to that answer size) is cut by boundedHostContext rather than failing the render.
const RESOLVER_OUTPUT_MAX_BYTES = 6 * HOST_CONTEXT_MAX_BYTES.session + 1024;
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

async function runResolver({ command, input, projectRoot, environment }) {
  try {
    const { stdout } = await runProcess(command, [], {
      cwd: projectRoot,
      env: environment,
      input: `${JSON.stringify(input)}\n`,
      maxBytes: RESOLVER_OUTPUT_MAX_BYTES,
      timeoutMs: RESOLVER_TIMEOUT_MS,
    });
    return stdout.toString('utf8');
  } catch (error) {
    throw resolverError(`The configured host context resolver failed: ${error.message}`);
  }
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
