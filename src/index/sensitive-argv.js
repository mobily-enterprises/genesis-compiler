export const SENSITIVE_ARGUMENT_REDACTION = '<redacted:sensitive-argument>';

const SENSITIVE_NAME = /(?:^|[-_])(?:password|passwd|passphrase|token|secret|credential|api[-_]?key|private[-_]?key|access[-_]?key|client[-_]?secret)(?:$|[-_])/iu;
const DATABASE_CONNECTION_NAME = /^(?:db|database)[-_](?:host|port|name|user|username|password|passwd|uri|url)$/iu;
const URI_USERINFO = /([a-z][a-z0-9+.-]*:\/\/)([^/@\s]+)@/giu;
const SENSITIVE_QUERY = /([?&](?:password|passwd|passphrase|token|secret|credential|api[-_]?key|access[-_]?key|client[-_]?secret)=)([^&#\s]*)/giu;

function normalizedName(value) {
  return value
    .replace(/^--?/u, '')
    .replace(/=$/u, '')
    .trim();
}

export function isSensitiveArgumentName(value) {
  if (typeof value !== 'string' || !value) return false;
  const name = normalizedName(value);
  return SENSITIVE_NAME.test(name) || DATABASE_CONNECTION_NAME.test(name);
}

function redactEmbedded(value) {
  if (value === SENSITIVE_ARGUMENT_REDACTION) return value;
  let redacted = value.replace(
    URI_USERINFO,
    `$1${SENSITIVE_ARGUMENT_REDACTION}@`,
  );
  redacted = redacted.replace(
    SENSITIVE_QUERY,
    `$1${SENSITIVE_ARGUMENT_REDACTION}`,
  );
  const assignment = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/su.exec(redacted);
  if (assignment && isSensitiveArgumentName(assignment[1])) {
    return `${assignment[1]}=${SENSITIVE_ARGUMENT_REDACTION}`;
  }
  return redacted;
}

/**
 * Canonicalizes process argv before it enters a durable report. Flag names and
 * every non-sensitive argument remain exact; only sensitive values change.
 */
export function redactSensitiveArgv(value) {
  if (!Array.isArray(value)) return value;
  const result = [];
  let redactNext = false;
  for (const argument of value) {
    if (typeof argument !== 'string') {
      result.push(argument);
      redactNext = false;
      continue;
    }
    if (redactNext) {
      result.push(SENSITIVE_ARGUMENT_REDACTION);
      redactNext = false;
      continue;
    }
    const equals = /^(--?[^=]+)=(.*)$/su.exec(argument);
    if (equals && isSensitiveArgumentName(equals[1])) {
      result.push(`${equals[1]}=${SENSITIVE_ARGUMENT_REDACTION}`);
      continue;
    }
    const embedded = redactEmbedded(argument);
    result.push(embedded);
    if (/^--?[^=]+$/u.test(argument) && isSensitiveArgumentName(argument)) {
      redactNext = true;
    }
  }
  return Object.freeze(result);
}

export function argvIsCanonicallyRedacted(value) {
  if (!Array.isArray(value)) return false;
  const redacted = redactSensitiveArgv(value);
  return redacted.length === value.length
    && redacted.every((entry, index) => entry === value[index]);
}

/** Redacts bounded command progress text before it can become a run event. */
export function redactSensitiveCommandText(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(
      /(^|[\s;&|])([A-Za-z_][A-Za-z0-9_]*)(=)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s;&|]*)/gu,
      (match, prefix, name, equals) => (
        isSensitiveArgumentName(name)
          ? `${prefix}${name}${equals}${SENSITIVE_ARGUMENT_REDACTION}`
          : match
      ),
    )
    .replace(
      /((?:^|\s)--?[A-Za-z0-9_-]*(?:password|passwd|passphrase|token|secret|credential|api[-_]?key|private[-_]?key|access[-_]?key|client[-_]?secret)[A-Za-z0-9_-]*)(=|\s+)([^\s]+)/giu,
      `$1$2${SENSITIVE_ARGUMENT_REDACTION}`,
    )
    .replace(
      /((?:^|\s)--?(?:db|database)[-_](?:host|port|name|user|username|password|passwd|uri|url))(=|\s+)([^\s]+)/giu,
      `$1$2${SENSITIVE_ARGUMENT_REDACTION}`,
    )
    .replace(URI_USERINFO, `$1${SENSITIVE_ARGUMENT_REDACTION}@`)
    .replace(SENSITIVE_QUERY, `$1${SENSITIVE_ARGUMENT_REDACTION}`);
}

export function substituteReplaySensitiveArgv(value, replacements) {
  if (!Array.isArray(value) || replacements === null || typeof replacements !== 'object') {
    throw new TypeError('Replay argv substitution requires argv and a replacement map.');
  }
  const result = [];
  let sensitiveName = null;
  for (const argument of value) {
    if (sensitiveName !== null) {
      if (argument !== SENSITIVE_ARGUMENT_REDACTION) {
        throw new TypeError('A replay-sensitive value is not canonically redacted.');
      }
      const replacement = replacements[sensitiveName];
      if (typeof replacement !== 'string' || !replacement) {
        throw new TypeError(`No controller replay value exists for ${sensitiveName}.`);
      }
      result.push(replacement);
      sensitiveName = null;
      continue;
    }
    const equals = /^(--?[^=]+)=(.*)$/su.exec(argument);
    if (equals && isSensitiveArgumentName(equals[1])) {
      if (equals[2] !== SENSITIVE_ARGUMENT_REDACTION) {
        throw new TypeError('A replay-sensitive equals value is not canonically redacted.');
      }
      const name = normalizedName(equals[1]);
      const replacement = replacements[name];
      if (typeof replacement !== 'string' || !replacement) {
        throw new TypeError(`No controller replay value exists for ${name}.`);
      }
      result.push(`${equals[1]}=${replacement}`);
      continue;
    }
    result.push(argument);
    if (isSensitiveArgumentName(argument)) sensitiveName = normalizedName(argument);
  }
  if (sensitiveName !== null) {
    throw new TypeError(`Sensitive flag ${sensitiveName} has no value.`);
  }
  return result;
}
