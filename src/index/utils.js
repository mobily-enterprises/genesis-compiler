import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, mkdir, open, readlink, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { fail, GenesisError } from './errors.js';

const LINE_BREAK = /[\n\r\u2028\u2029]/u;

// A Markdown heading of exactly `level` `#`s, whitespace and a title: the
// title without the whitespace around it, or null for any other line. By
// hand: `^##\s+(.+?)\s*$` retries its trailing `\s*` at every character of a
// long run of spaces, quadratic in the line.
export function markdownHeading(line, level) {
  if (!line.startsWith('#'.repeat(level)) || !/\s/u.test(line[level] ?? '')) return null;
  const rest = line.slice(level);
  const title = rest.trim();
  if (title) return LINE_BREAK.test(title) ? null : title;
  // A title of whitespace only is its last character past the first that is
  // no line break, as the expression read it.
  for (let index = rest.length - 1; index >= 1; index -= 1) {
    if (!LINE_BREAK.test(rest[index])) return rest[index];
  }
  return null;
}

export function normalizeSource(source) {
  return String(source).replace(/\r\n?/gu, '\n');
}

// A CommonMark code fence's opening or closing line: three or more backticks or tildes, indented at most three spaces.
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)$/u;

// Whether each line is Markdown structure rather than fenced code: a `#` comment quoted in a code block is not a heading.
export function outsideFences(lines) {
  let fence = null;
  return lines.map((line) => {
    const match = FENCE_LINE.exec(line);
    if (fence === null) {
      if (match && !(match[1][0] === '`' && match[2].includes('`'))) fence = match[1];
      return fence === null;
    }
    if (match && match[1][0] === fence[0] && match[1].length >= fence.length && !match[2].trim()) fence = null;
    return false;
  });
}

/**
 * A project file's authored `## Project requirements` text, normalized: '' for `- Nothing.`, refused (with `code`)
 * when empty, over 64 KiB, or holding a Markdown heading outside fenced code, which would break the file's sections.
 * The engineering and collaboration approaches share it, so both accept and refuse the same requirements.
 */
export function normalizeRequirements(source, { code, path: sourcePath, subject }) {
  const requirements = normalizeSource(source).trim();
  if (!requirements) {
    throw new GenesisError(code, 'Project requirements must contain requirements or `- Nothing.`.', { path: sourcePath });
  }
  if (requirements === '- Nothing.') return '';
  if (Buffer.byteLength(requirements, 'utf8') > 64 * 1024) {
    throw new GenesisError(code, `Project ${subject} requirements exceed 64 KiB.`, { path: sourcePath });
  }
  const lines = requirements.split('\n');
  const structural = outsideFences(lines);
  if (lines.some((line, index) => structural[index] && /^#{1,6}(?:\s|$)/u.test(line))) {
    throw new GenesisError(
      code,
      `Project ${subject} requirements cannot contain Markdown headings outside fenced code blocks.`,
      { path: sourcePath },
    );
  }
  return requirements;
}

export function sha256(source) {
  return `sha256:${createHash('sha256').update(source).digest('hex')}`;
}

/**
 * What `compute(text)` returned for the latest texts seen at each key, so equal text at a key is computed once. The text
 * itself decides, by equality, never a digest or a time: a value never outlives the text it came from. A computation
 * that throws keeps nothing. At most `keys` keys are kept, the oldest dropped first, each with its `versions` latest
 * texts, such as two projects' different releases of one Stack package.
 */
export function textCache({ keys, versions = 2 }) {
  const entries = new Map();
  return (key, text, compute) => {
    const kept = entries.get(key) ?? [];
    const hit = kept.find((entry) => entry.text === text);
    if (hit) return hit.value;
    const value = compute(text);
    entries.delete(key);
    entries.set(key, [{ text, value }, ...kept].slice(0, versions));
    if (entries.size > keys) entries.delete(entries.keys().next().value);
    return value;
  };
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

export function stableJson(value, { space = 2 } = {}) {
  return `${JSON.stringify(stable(value), null, space)}\n`;
}

const omittedJson = value => value === undefined || typeof value === 'function' || typeof value === 'symbol';

/**
 * The text of stableJson(value, { space: 0 }) as consecutive parts. Members of
 * the top two object levels and elements of the top three array levels are
 * separate parts, so a large document is never copied or held whole.
 */
export function* stableJsonParts(value, depth = 0) {
  if (Array.isArray(value) && depth < 3) {
    yield '[';
    for (let index = 0; index < value.length; index++) {
      if (index) yield ',';
      if (omittedJson(value[index])) yield 'null';
      else yield* stableJsonParts(value[index], depth + 1);
    }
    yield ']';
  } else if (value && typeof value === 'object' && !Array.isArray(value) && depth < 2) {
    // The member order of the copy stable() builds, including integer-like keys.
    const sorted = Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
    let separator = '';
    yield '{';
    for (const [key, item] of Object.entries(sorted)) {
      if (omittedJson(item)) continue;
      yield `${separator}${JSON.stringify(key)}:`;
      separator = ',';
      yield* stableJsonParts(item, depth + 1);
    }
    yield '}';
  } else {
    yield JSON.stringify(stable(value));
  }
  if (depth === 0) yield '\n';
}

/** Orders text by its UTF-16 code units: the same on every host, whatever its locale (localeCompare is not). */
export function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function uniqueSorted(values = []) {
  return [...new Set(values)].sort();
}

/** Items as a sentence names them: `a`, `a and b`, `a, b and c`. */
export function spokenList(items) {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : String(items[0]);
}

// The temporary file writeFileAtomic writes beside its target before renaming it into place.
const ATOMIC_TEMPORARY = /\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/u;

export function isAtomicTemporary(name) {
  return ATOMIC_TEMPORARY.test(name);
}

/** The name of the file a writeFileAtomic temporary is renamed to, or `name` itself when it is no temporary. */
export function atomicTarget(name) {
  return name.replace(ATOMIC_TEMPORARY, '');
}

export async function writeFileAtomic(filePath, source, { mode = 0o666 } = {}) {
  const temporary = `${filePath}.${randomUUID()}.tmp`;
  await mkdir(path.dirname(filePath), { recursive: true });
  try {
    await writeFile(temporary, source, { flag: 'wx', mode });
    await rename(temporary, filePath);
  } finally {
    await rm(temporary, { force: true });
  }
}

function toPosix(value) {
  return path.sep === '/' ? value : value.split(path.sep).join('/');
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

// The refusal of a file that is no regular file: a FIFO, device or link where Genesis reads or writes one.
const notRegularFile = (filePath) => new GenesisError('FILE_NOT_REGULAR', `${filePath} is not a regular file; Genesis reads it only as one. Replace it with a regular file.`, { path: filePath });

/**
 * Refuses with `code` when `base`, or a folder between it and `folder`, is a link. Genesis writes and deletes in folders
 * of its own in the Git directory, which an agent can write, and a link planted there would lead it elsewhere. Folders
 * not there yet pass: the writer creates them as real folders.
 */
export async function refuseLinkedFolders(base, folder, code) {
  let current = base;
  for (const part of ['', ...path.relative(base, folder).split(path.sep).filter(Boolean)]) {
    current = path.join(current, part);
    let info;
    try { info = await lstat(current); }
    catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return; throw error; }
    if (info.isSymbolicLink()) {
      throw new GenesisError(code, `${current} is a link; Genesis writes and deletes in its own folders only, never where a link leads. Remove the link.`, { path: current });
    }
  }
}

/**
 * A file's text, read only when it is a regular file: opened without following a link and without waiting, so a FIFO,
 * device or link put in its place, as an agent writing the working tree could, is refused with FILE_NOT_REGULAR rather
 * than hanging the read or reading what it points at. A missing file fails as readFile does (ENOENT), and so does a
 * directory (EISDIR), which neither waits nor leads elsewhere, so each caller keeps its own answer for one. With
 * `maxBytes`, at most one byte more than that is read, and a longer file refused with FILE_TOO_LARGE, so a huge file
 * is never read whole; `encoding: null` gives the bytes.
 */
export async function readRegularFile(filePath, { maxBytes = null, encoding = 'utf8' } = {}) {
  let handle;
  try {
    handle = await open(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0) | (fsConstants.O_NONBLOCK || 0));
  } catch (error) {
    if (error?.code === 'ELOOP') throw notRegularFile(filePath);
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() && !info.isDirectory()) throw notRegularFile(filePath);
    if (maxBytes === null) return await handle.readFile(encoding);
    const chunks = [];
    let total = 0;
    for (;;) {
      const buffer = Buffer.alloc(Math.min(64 * 1024, maxBytes + 1 - total));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      chunks.push(buffer.subarray(0, bytesRead));
      total += bytesRead;
      if (total > maxBytes) {
        throw new GenesisError('FILE_TOO_LARGE', `${filePath} is larger than ${maxBytes} bytes; Genesis reads no more of it.`, { path: filePath, maxBytes });
      }
    }
    const bytes = Buffer.concat(chunks, total);
    return encoding === null ? bytes : bytes.toString(encoding);
  } finally {
    await handle.close().catch(() => {});
  }
}

/**
 * Appends `text` to a file, created when missing, in one write opened to append, so concurrent writers never
 * interleave; only to a regular file, opened without following a link and without waiting, so a link put in its place
 * (to ~/.bashrc, say) is never written through and a FIFO never waited on: either is refused with FILE_NOT_REGULAR.
 */
export async function appendRegularFile(filePath, text) {
  let handle;
  try {
    handle = await open(filePath, fsConstants.O_WRONLY | fsConstants.O_APPEND | fsConstants.O_CREAT
      | (fsConstants.O_NOFOLLOW || 0) | (fsConstants.O_NONBLOCK || 0), 0o666);
  } catch (error) {
    // ELOOP is a link; ENXIO a FIFO no one reads.
    if (['ELOOP', 'ENXIO'].includes(error?.code)) throw notRegularFile(filePath);
    throw error;
  }
  try {
    if (!(await handle.stat()).isFile()) throw notRegularFile(filePath);
    await handle.write(text);
  } finally {
    await handle.close().catch(() => {});
  }
}

/**
 * A working-tree file's state: its hash and Git mode, a link's target hash, or `special` for a FIFO, device or folder.
 * Opened without following a link and without waiting, and checked again once open, so a FIFO swapped in after the
 * check is answered as special rather than waited on.
 */
export async function pathState(filePath) {
  const special = { exists: true, special: true, mode: null, hash: null };
  let handle;
  try {
    const info = await lstat(filePath);
    if (info.isSymbolicLink()) {
      return { exists: true, symlink: true, mode: 0o120000, hash: sha256(await readlink(filePath)) };
    }
    if (!info.isFile()) return special;
    handle = await open(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0) | (fsConstants.O_NONBLOCK || 0));
    if (!(await handle.stat()).isFile()) return special;
    const content = await handle.readFile();
    return {
      exists: true,
      hash: sha256(content),
      mode: (info.mode & 0o111) === 0 ? 0o100644 : 0o100755,
    };
  } catch (error) {
    if (error?.code === 'ELOOP') return { exists: true, symlink: true, mode: null, hash: null };
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return { exists: false, hash: null, mode: null };
    throw error;
  } finally {
    await handle?.close().catch(() => {});
  }
}
