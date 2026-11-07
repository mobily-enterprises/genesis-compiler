import { GENESIS_CONTRACTS } from './contracts.js';
import { GenesisError } from './errors.js';
import { normalizeSource, sha256, stableJson } from './utils.js';

// The host's contribution to the session and turn context lanes, and the turn lane itself. The turn lane composes only
// that contribution, and `genesis hook turn` runs it on every agent turn, so this module imports nothing that reads the
// project; the session lane (session-context.js) adds the project's guidance.
const HOST_CONTEXT_MAX_BYTES = Object.freeze({
  session: 24 * 1024,
  turn: 512,
});

export async function hostContextContribution({ hostDriver, hostDriverInput, scope }) {
  if (hostDriver === undefined || hostDriver === null) {
    if (hostDriverInput !== undefined) {
      throw new GenesisError(
        'HOST_CONTEXT_INVALID',
        'Host context input requires an explicitly registered host driver.',
      );
    }
    return '';
  }
  if (typeof hostDriver !== 'function') {
    throw new GenesisError('HOST_CONTEXT_INVALID', 'The registered host driver must be a function.');
  }
  if (
    !hostDriverInput
    || typeof hostDriverInput !== 'object'
    || Array.isArray(hostDriverInput)
    || hostDriverInput.scope !== scope
  ) {
    throw new GenesisError(
      'HOST_CONTEXT_INVALID',
      `The ${scope} context lane requires host input with scope \`${scope}\`.`,
    );
  }
  const value = await hostDriver(hostDriverInput);
  if (typeof value !== 'string') {
    throw new GenesisError('HOST_CONTEXT_INVALID', 'The registered host driver must return plain text.');
  }
  const output = normalizeSource(value).trim();
  if (Buffer.byteLength(output, 'utf8') > HOST_CONTEXT_MAX_BYTES[scope]) {
    throw new GenesisError(
      'HOST_CONTEXT_INVALID',
      `The registered host driver's ${scope} contribution exceeds ${HOST_CONTEXT_MAX_BYTES[scope]} bytes.`,
    );
  }
  return output;
}

export function composedContext(contract, output) {
  return {
    contract,
    status: 'ready',
    output,
    identity: sha256(stableJson({ contract, output })),
  };
}

export async function projectTurnContext({ hostDriver, hostDriverInput } = {}) {
  const output = await hostContextContribution({
    hostDriver,
    hostDriverInput,
    scope: 'turn',
  });
  return {
    ...composedContext(GENESIS_CONTRACTS.turnContext, output),
    trust: 'untrusted',
  };
}
