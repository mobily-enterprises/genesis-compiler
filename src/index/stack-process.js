import path from 'node:path';

export function parseBacktickedArguments(source) {
  const matches = [...source.matchAll(/`([^`\r\n]+)`/gu)];
  if (matches.length === 0 || matches.map((match) => match[0]).join(' ') !== source) return null;
  return matches.map((match) => match[1]);
}

export function isSafeProcessExecutable(command, { allowPlaceholders = false } = {}) {
  return typeof command === 'string'
    && Boolean(command)
    && !/[\s\0]/u.test(command)
    && (allowPlaceholders || !/[{}]/u.test(command))
    && !path.isAbsolute(command)
    && !command.split(/[\\/]/u).includes('..');
}

export function isCanonicalProjectWorkdir(value) {
  return typeof value === 'string'
    && Boolean(value)
    && !/[\0\r\n\\]/u.test(value)
    && !path.posix.isAbsolute(value)
    && path.posix.normalize(value) === value
    && !value.split('/').some((part) => !part || part === '..');
}
