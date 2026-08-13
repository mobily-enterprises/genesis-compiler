const SECRET = '<redacted:sensitive-argument>';
const NAME = /(?:password|passwd|passphrase|token|secret|credential|api[-_]?key|private[-_]?key|access[-_]?key|client[-_]?secret|(?:db|database)[-_](?:host|port|name|user|username|uri|url))/iu;

/** Keep command progress useful without printing common credential arguments. */
export function redactSensitiveCommandText(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(
      /(^|[\s;&|])([A-Za-z_][A-Za-z0-9_]*)(=)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s;&|]*)/gu,
      (match, prefix, name, equals) => (NAME.test(name) ? `${prefix}${name}${equals}${SECRET}` : match),
    )
    .replace(
      /((?:^|\s)--?[A-Za-z0-9_-]+)(=|\s+)([^\s]+)/gu,
      (match, name, separator) => (NAME.test(name) ? `${name}${separator}${SECRET}` : match),
    )
    .replace(/([a-z][a-z0-9+.-]*:\/\/)([^/@\s]+)@/giu, `$1${SECRET}@`)
    .replace(/([?&][^=]*(?:password|token|secret|key)[^=]*=)([^&#\s]*)/giu, `$1${SECRET}`);
}
