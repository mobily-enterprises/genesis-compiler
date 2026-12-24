import { GENESIS_CONTRACTS } from './contracts.js';
import { GenesisError } from './errors.js';
import { normalizeSource, sha256, stableJson } from './utils.js';

// The host's contribution to the session and turn context lanes, and the turn lane itself. The turn lane composes only
// that contribution, and `genesis hook turn` runs it on every agent turn, so this module imports nothing that reads the
// project; the session lane (session-context.js) adds the project's guidance.
// The session's 64 KiB (32 KiB until 30 Nov 2026, when the owner chose richer host guidance over squeezing it; 40 KiB
// until 10 Dec 2026, when the owner lifted Vibe64's host guidance cap for its test machine rules; 48 KiB until
// 24 Dec 2026, when Vibe64's session guidance reached 43,246 bytes and its guard for 4 KiB of spare room failed, so the
// owner chose more spare room) keeps a host's rules in its always-loaded guidance rather than moved out to fit.
export const HOST_CONTEXT_MAX_BYTES = Object.freeze({
  session: 64 * 1024,
  turn: 512,
});

/**
 * The host's normalized contribution within its lane's bound. Over it, the contribution is cut after its last whole
 * line that fits with a closing line that says so, and a HOST_CONTEXT_TRUNCATED warning gives the sizes: an oversized
 * contribution never costs the project its Genesis guidance, and the agent knows guidance is missing.
 * @param {string} text the normalized, trimmed contribution
 * @param {'session' | 'turn'} scope
 * @returns {{ output: string, warnings: Array<{ code: string, message: string }> }}
 */
export function boundedHostContext(text, scope) {
  const limit = HOST_CONTEXT_MAX_BYTES[scope];
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes <= limit) return { output: text, warnings: [] };
  const lines = text.split('\n');
  let kept = 0;
  let keptBytes = 0;
  const marker = (left) => `[The host's guidance ends here: Genesis left out its last ${left} of ${bytes} bytes, over the `
    + `${limit} a ${scope} takes.]`;
  while (kept < lines.length) {
    const next = keptBytes + (kept ? 1 : 0) + Buffer.byteLength(lines[kept], 'utf8');
    if (next + 1 + Buffer.byteLength(marker(bytes - next), 'utf8') > limit) break;
    keptBytes = next;
    kept += 1;
  }
  return {
    output: [...lines.slice(0, kept), marker(bytes - keptBytes)].join('\n'),
    warnings: [{
      code: 'HOST_CONTEXT_TRUNCATED',
      message: `The registered host driver's ${scope} contribution is ${bytes} bytes, over the ${limit} Genesis takes: `
        + `Genesis kept its first ${keptBytes} bytes, whole lines, and left out the rest.`,
    }],
  };
}

/** The host's contribution to a lane, within its bound (boundedHostContext), with any warning about it. */
export async function hostContextContribution({ hostDriver, hostDriverInput, scope }) {
  if (hostDriver === undefined || hostDriver === null) {
    if (hostDriverInput !== undefined) {
      throw new GenesisError(
        'HOST_CONTEXT_INVALID',
        'Host context input requires an explicitly registered host driver.',
      );
    }
    return { output: '', warnings: [] };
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
  return boundedHostContext(normalizeSource(value).trim(), scope);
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
  const { output, warnings } = await hostContextContribution({
    hostDriver,
    hostDriverInput,
    scope: 'turn',
  });
  return {
    ...composedContext(GENESIS_CONTRACTS.turnContext, output),
    trust: 'untrusted',
    ...(warnings.length ? { warnings } : {}),
  };
}
