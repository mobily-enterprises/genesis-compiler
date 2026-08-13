import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, open, readlink } from 'node:fs/promises';
import path from 'node:path';

import { fail } from './errors.js';

export function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value) || ArrayBuffer.isView(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

export function normalizeSource(source) {
  return String(source).replace(/\r\n?/gu, '\n');
}

export function sha256(source) {
  return `sha256:${createHash('sha256').update(source).digest('hex')}`;
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

export function stableJson(value) {
  return `${JSON.stringify(stable(value), null, 2)}\n`;
}

export function toPosix(value) {
  return value.split(path.sep).join('/');
}

export function normalizeRelative(value) {
  const source = String(value);
  if ((path.sep !== '\\' && source.includes('\\')) || source.includes('\0')) {
    fail('PROJECT_PATH_OUTSIDE_ROOT', `Path is not canonical: ${value}`, { path: value });
  }
  const normalized = path.posix.normalize(toPosix(source).replace(/^\.\//u, ''));
  if (
    normalized === '..'
    || normalized.startsWith('../')
    || path.posix.isAbsolute(normalized)
  ) {
    fail('PROJECT_PATH_OUTSIDE_ROOT', `Path is outside the project root: ${value}`, { path: value });
  }
  return normalized === '.' ? '' : normalized;
}

export async function pathState(filePath, includeContent = true) {
  let handle;
  try {
    const info = await lstat(filePath);
    if (info.isSymbolicLink()) {
      return { exists: true, symlink: true, mode: 0o120000, hash: sha256(await readlink(filePath)) };
    }
    if (!info.isFile()) return { exists: true, special: true, mode: null, hash: null };
    handle = await open(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0));
    const content = await handle.readFile();
    const result = {
      exists: true,
      hash: sha256(content),
      mode: (info.mode & 0o111) === 0 ? 0o100644 : 0o100755,
    };
    if (includeContent) result.content = content.toString('base64');
    return result;
  } catch (error) {
    if (error?.code === 'ELOOP') return { exists: true, symlink: true, mode: null, hash: null };
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return { exists: false, hash: null, mode: null };
    throw error;
  } finally {
    await handle?.close().catch(() => {});
  }
}

export function statesEqual(left, right) {
  return Boolean(left?.exists) === Boolean(right?.exists)
    && Boolean(left?.symlink) === Boolean(right?.symlink)
    && Boolean(left?.special) === Boolean(right?.special)
    && (!left?.exists || (left.hash === right.hash && left.mode === right.mode));
}
