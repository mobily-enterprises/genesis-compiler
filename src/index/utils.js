import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  open,
  realpath,
  readdir,
  rm,
  rmdir,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import { fail } from './errors.js';
import {
  conventionalAuxiliaryRoot,
  INSTALLED_TARGET_EXTENSIONS,
  targetDescriptor,
} from './target-adapters.js';

export const textDecoder = new TextDecoder('utf-8', { fatal: true });
export const SUPPORTED_TARGET_EXTENSIONS = INSTALLED_TARGET_EXTENSIONS;

export function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  if (ArrayBuffer.isView(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

export function isNonArrayObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function countOccurrences(source, fragment) {
  if (fragment.length === 0) return 0;
  let count = 0;
  let offset = 0;
  while (true) {
    const found = source.indexOf(fragment, offset);
    if (found === -1) return count;
    count += 1;
    offset = found + fragment.length;
  }
}

export function createProgressEmitter(type, { freeze = false } = {}) {
  return async function emit(onEvent, code, message, details = {}) {
    if (!onEvent) return;
    const eventDetails = freeze ? Object.freeze({ ...details }) : details;
    const event = { type, code, message, details: eventDetails };
    await onEvent(freeze ? Object.freeze(event) : event);
  };
}

export async function materializeGeneratedFile(root, generated) {
  const absolute = path.join(root, generated.relative);
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, generated.content);
  await chmod(absolute, generated.mode ?? 0o644);
}

export function isSupportedTargetPath(file) {
  return SUPPORTED_TARGET_EXTENSIONS.some((extension) => file.endsWith(extension));
}

export function normalizeSource(source) {
  return String(source).replace(/\r\n?/g, '\n');
}

export function normalizeCompilationHints(value = []) {
  if (
    !Array.isArray(value)
    || value.length > 32
    || value.some((hint) => (
      typeof hint !== 'string'
      || hint.trim().length === 0
      || Buffer.byteLength(hint, 'utf8') > 16 * 1024
    ))
  ) {
    fail(
      'COMPILATION_HINTS_INVALID',
      'Compilation hints must be an ordered list of at most 32 non-empty strings, each no larger than 16 KiB.',
      { compilationHints: value },
    );
  }
  return value.map((hint) => hint.trim());
}

export function sha256(source) {
  return `sha256:${createHash('sha256').update(source).digest('hex')}`;
}

export function stableObject(value) {
  if (Array.isArray(value)) return value.map(stableObject);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, stableObject(value[key])]),
    );
  }
  return value;
}

export function stableJson(value) {
  return `${JSON.stringify(stableObject(value), null, 2)}\n`;
}

/**
 * Removes one already-resolved private transaction tree after making its
 * read-only evidence directories owner-removable. Symbolic links and special
 * entries are unlinked as entries and are never traversed.
 */
export async function removePrivateTree(root) {
  let info;
  try {
    info = await lstat(root);
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return;
    throw error;
  }
  if (!info.isDirectory() || info.isSymbolicLink()) {
    await rm(root, { force: true });
    return;
  }
  await chmod(root, 0o700);
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const child = path.join(root, entry.name);
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      await removePrivateTree(child);
    } else {
      await rm(child, { force: true });
    }
  }
  await rmdir(root);
}

export function symbolAnchor(symbol) {
  if (symbol === '*') return 'all-exports';
  return symbol
    .replace(/\(\)$/, '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function provideImplementationName(provide) {
  if (provide?.kind === 'component') return 'default';
  const name = provide?.name || '';
  return (
    (provide?.kind === 'function' || provide?.kind === 'method')
    && name.endsWith('()')
  )
    ? name.slice(0, -2)
    : name;
}

export function provideIsModuleExport(provide) {
  return !provide?.owner;
}

export function toPosix(value) {
  return value.split(path.sep).join('/');
}

export function fromPosix(value) {
  return value.split('/').join(path.sep);
}

export function normalizeRelative(value) {
  if (String(value).includes('\\') && path.sep !== '\\') {
    fail('PROJECT_PATH_OUTSIDE_ROOT', `Path is not canonical: ${value}`, { path: value });
  }
  const normalized = path.posix.normalize(toPosix(value).replace(/^\.\//, ''));
  if (
    normalized === '..'
    || normalized.startsWith('../')
    || path.posix.isAbsolute(normalized)
    || normalized.includes('\0')
  ) {
    fail('PROJECT_PATH_OUTSIDE_ROOT', `Path is outside the project root: ${value}`, { path: value });
  }
  return normalized === '.' ? '' : normalized;
}

export function relativeInside(root, input) {
  const absoluteRoot = path.resolve(root);
  const absoluteInput = path.isAbsolute(input) ? path.resolve(input) : path.resolve(root, input);
  const relative = path.relative(absoluteRoot, absoluteInput);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    fail('PROJECT_PATH_OUTSIDE_ROOT', `Path is outside the project root: ${input}`, { path: input });
  }
  return toPosix(relative);
}

export function targetDetails(programPath) {
  const canonical = normalizeRelative(programPath);
  const withoutRoot = canonical.startsWith('genesis/') ? canonical.slice('genesis/'.length) : canonical;
  if (canonical === 'genesis/types.md') {
    return { targetFile: null, targetKind: 'types', auxiliaryRoot: null };
  }
  if (!canonical.endsWith('.md')) {
    return { targetFile: null, targetKind: 'library', auxiliaryRoot: null };
  }
  const candidate = withoutRoot.slice(0, -3);
  const target = targetDescriptor(candidate);
  if (!target) return { targetFile: null, targetKind: 'library', auxiliaryRoot: null };
  return {
    targetFile: candidate,
    targetKind: target.kind,
    auxiliaryRoot: conventionalAuxiliaryRoot(candidate),
  };
}

export function pairFromInput(projectRoot, inputPath) {
  const relative = relativeInside(projectRoot, inputPath);
  let programPath;
  let implementationPath;
  if (relative.startsWith('genesis/') && relative.endsWith('.md')) {
    const details = targetDetails(relative);
    if (!details.targetFile) {
      fail('UNSUPPORTED_PROGRAM_TARGET', `Program file has no supported implementation target: ${relative}`, {
        inputPath: relative,
      });
    }
    programPath = relative;
    implementationPath = details.targetFile;
  } else if (isSupportedTargetPath(relative) && !relative.startsWith('.genesis/')) {
    implementationPath = relative;
    programPath = `genesis/${relative}.md`;
  } else {
    fail('UNSUPPORTED_INPUT_PATH', `Path is not a supported Program or implementation file: ${relative}`, {
      inputPath: relative,
    });
  }
  const target = targetDescriptor(implementationPath, { required: true });
  const targetKind = target.kind;
  return {
    projectRoot: path.resolve(projectRoot),
    programPath,
    implementationPath,
    auxiliaryRoot: conventionalAuxiliaryRoot(implementationPath),
    targetKind,
    target,
  };
}

export async function pathState(filePath, includeContent = true) {
  let handle;
  try {
    const info = await lstat(filePath);
    if (info.isSymbolicLink()) {
      return { exists: true, symlink: true, mode: null, hash: null };
    }
    if (!info.isFile()) {
      return {
        exists: true,
        special: true,
        mode: null,
        hash: null,
      };
    }
    handle = await open(
      filePath,
      fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0),
    );
    const observed = await handle.stat();
    if (!observed.isFile()) {
      return {
        exists: true,
        special: true,
        mode: null,
        hash: null,
      };
    }
    const content = await handle.readFile();
    const result = {
      exists: true,
      hash: sha256(content),
      mode: (observed.mode & 0o111) === 0 ? 0o100644 : 0o100755,
    };
    if (includeContent) result.content = content.toString('base64');
    return result;
  } catch (error) {
    if (error?.code === 'ELOOP') {
      return { exists: true, symlink: true, mode: null, hash: null };
    }
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      return { exists: false, hash: null, mode: null };
    }
    throw error;
  } finally {
    await handle?.close().catch(() => {});
  }
}

export function stateIdentity(state) {
  return {
    exists: Boolean(state?.exists),
    ...(state?.symlink ? { symlink: true } : {}),
    ...(state?.special ? { special: true } : {}),
    hash: state?.hash ?? null,
    mode: state?.mode ?? null,
  };
}

export function statesEqual(left, right) {
  return Boolean(left?.exists) === Boolean(right?.exists)
    && Boolean(left?.symlink) === Boolean(right?.symlink)
    && Boolean(left?.special) === Boolean(right?.special)
    && (!left?.exists || (left.hash === right.hash && left.mode === right.mode));
}

export async function listRegularFiles(root, relativePrefix = '') {
  const absolute = path.join(root, fromPosix(relativePrefix));
  let entries;
  try {
    entries = await readdir(absolute, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return [];
    throw error;
  }
  const files = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const relative = relativePrefix
      ? `${relativePrefix.replace(/\/$/, '')}/${entry.name}`
      : entry.name;
    if (entry.isSymbolicLink()) {
      files.push({ path: relative, symlink: true });
    } else if (entry.isDirectory()) {
      files.push(...await listRegularFiles(root, relative));
    } else if (entry.isFile()) {
      files.push({ path: relative, symlink: false });
    } else {
      files.push({ path: relative, symlink: false, special: true });
    }
  }
  return files;
}

export async function ensureNoSymlink(root, relativePath, code = 'SYMLINKED_PROJECT_PATH') {
  const segments = normalizeRelative(relativePath).split('/').filter(Boolean);
  let cursor = path.resolve(root);
  for (const segment of segments) {
    cursor = path.join(cursor, segment);
    try {
      const info = await lstat(cursor);
      if (info.isSymbolicLink()) {
        fail(code, `A selected project path is symbolic: ${relativePath}`, {
          path: relativePath,
          symlink: toPosix(path.relative(root, cursor)),
        });
      }
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return;
      throw error;
    }
  }
}

export async function readRegularFileInside(
  root,
  relativePath,
  code = 'SYMLINKED_PROJECT_PATH',
  maxBytes = Number.POSITIVE_INFINITY,
) {
  const canonical = normalizeRelative(relativePath);
  await ensureNoSymlink(root, canonical, code);
  const absolute = path.join(path.resolve(root), fromPosix(canonical));
  let handle;
  try {
    handle = await open(
      absolute,
      fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0),
    );
    const [resolvedRoot, resolvedFile] = await Promise.all([
      realpath(path.resolve(root)),
      realpath(absolute),
    ]);
    const containment = path.relative(resolvedRoot, resolvedFile);
    if (
      containment === '..'
      || containment.startsWith(`..${path.sep}`)
      || path.isAbsolute(containment)
    ) {
      fail(code, `A selected project path resolves outside its root: ${canonical}`, {
        path: canonical,
        resolvedPath: resolvedFile,
      });
    }
    const info = await handle.stat();
    if (!info.isFile()) {
      fail(code, `A selected project path is not a regular file: ${canonical}`, {
        path: canonical,
      });
    }
    if (info.size > maxBytes) {
      fail(code, `A selected project file exceeds its size limit: ${canonical}`, {
        path: canonical,
        size: info.size,
        maxBytes,
      });
    }
    return await handle.readFile();
  } catch (error) {
    if (error?.code === 'ELOOP') {
      fail(code, `A selected project path is symbolic: ${canonical}`, {
        path: canonical,
      });
    }
    throw error;
  } finally {
    await handle?.close().catch(() => {});
  }
}

export async function ensureDirectory(filePath) {
  await mkdir(path.dirname(filePath), { recursive: true });
}

export async function exists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return false;
    throw error;
  }
}

export function decodeStateContent(state) {
  if (!state?.exists || typeof state.content !== 'string') return null;
  return Buffer.from(state.content, 'base64');
}

export function isProgramTest(programPath) {
  const segments = programPath.split('/');
  const target = segments.at(-1) || '';
  return segments.some((segment) => segment === 'test' || segment === 'tests')
    || target.includes('.test.')
    || target.includes('.spec.');
}

export function wildcardMatch(pattern, candidate) {
  const parts = pattern
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  const escaped = parts.reduce((result, part, index) => {
    if (index === 0) return part;
    return `${result}${index === 1 ? '(?<wildcard>.*)' : '\\k<wildcard>'}${part}`;
  }, '');
  return new RegExp(`^${escaped}$`).test(candidate);
}

export function flattenManifestTargets(value, output = []) {
  if (typeof value === 'string') output.push(value);
  else if (Array.isArray(value)) {
    for (const item of value) flattenManifestTargets(item, output);
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) flattenManifestTargets(item, output);
  }
  return output;
}
