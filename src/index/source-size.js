import { realpathSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';

import { extractionCacheRoot, refuseLinkedCacheFolders } from './extraction-cache.js';
import { isProjectContentPath } from './paths.js';
import { runGit } from './process.js';
import { gitVisibleFileChanges } from './project-files.js';
import { readRegularFile, textCache, writeFileAtomic } from './utils.js';

// Written by package managers, never the project's own source.
const LOCKFILES = new Set([
  'Cargo.lock', 'Gemfile.lock', 'Package.resolved', 'Pipfile.lock', 'Podfile.lock', 'bun.lock', 'bun.lockb',
  'composer.lock', 'go.sum', 'gradle.lockfile', 'mix.lock', 'npm-shrinkwrap.json', 'package-lock.json',
  'packages.lock.json', 'pnpm-lock.yaml', 'poetry.lock', 'pubspec.lock', 'uv.lock', 'yarn.lock',
]);
const BATCH = 32;

/** The folders the selected Stack discovers packages in, such as dependency folders it declares. */
export function stackPackageRoots(stack) {
  return stack.packageDiscovery.discoveries.flatMap((discovery) => discovery.manifests
    .map((manifest) => path.posix.join(path.posix.dirname(manifest), discovery.packageRoot)));
}

function lineCount(content) {
  let lines = 0;
  for (let index = content.indexOf(10); index !== -1; index = content.indexOf(10, index + 1)) lines += 1;
  return content.length > 0 && content.at(-1) !== 10 ? lines + 1 : lines;
}

// A file's line count, or null for a binary file, which is not source an agent reads line by line.
const fileLines = (content) => (content.includes(0) ? null : lineCount(content));
const REGULAR_FILE_MODES = new Set([0o100644, 0o100755]);
// Failures to keep the counts for the next listing, which then counts those files again.
const UNWRITABLE = new Set(['EACCES', 'EPERM', 'EROFS', 'ENOSPC', 'EDQUOT']);

// The counts files read so far, parsed, by their text: a listing parses the file again only when its text changed. Every
// listing shares them, so they are frozen; a listing's new counts stay its own (`added`) until it writes them.
const parsedLineCounts = textCache({ keys: 64, versions: 1 });

// Line counts by Git blob id, which names a file's content, so a count never goes stale. Kept in the Genesis cache of
// the project's repository (never listed by Git, shared by its worktrees): `{ "<blob id>": <lines> | null }`. A linked
// cache folder is refused before the read, as the write refuses it; a file there that is no regular file holds none.
async function readLineCounts(root) {
  const cacheRoot = await extractionCacheRoot(root, 'source-lines');
  const location = path.join(cacheRoot, 'lines.json');
  await refuseLinkedCacheFolders(cacheRoot, cacheRoot);
  let counts = {};
  try {
    const text = await readRegularFile(location);
    counts = parsedLineCounts(location, text, () => {
      const parsed = JSON.parse(text);
      return Object.freeze(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
    });
  } catch (error) {
    if (!(error instanceof SyntaxError) && !['ENOENT', 'ENOTDIR', 'FILE_NOT_REGULAR'].includes(error?.code)) throw error;
  }
  return { cacheRoot, location, counts, added: {}, used: new Set() };
}

// A content's known line count (null for a binary file), or undefined when it was never counted.
function knownLines({ counts, added }, oid) {
  if (Object.hasOwn(added, oid)) return added[oid];
  return Object.hasOwn(counts, oid) ? counts[oid] : undefined;
}

// Keeps the new counts, with the earlier ones while they are no more than the current source's, so the file follows
// the code while worktrees on other commits keep most of theirs.
async function writeLineCounts({ cacheRoot, location, counts: read, used, added }) {
  if (Object.keys(added).length === 0) return;
  await refuseLinkedCacheFolders(cacheRoot, cacheRoot);
  const counts = { ...read, ...added };
  const kept = Object.keys(counts).length - used.size <= used.size ? counts
    : Object.fromEntries([...used].map((oid) => [oid, counts[oid]]));
  try { await writeFileAtomic(location, JSON.stringify(kept)); }
  catch (error) {
    if (!UNWRITABLE.has(error?.code)) throw error;
  }
}

/**
 * Why a file named from the project's root is not its own source, or null when it is: `genesis` for Genesis's own
 * files, `lockfile` for a lockfile, `dependency` for a file in a folder the Stack discovers packages in (`packageRoots`,
 * from stackPackageRoots).
 */
export const sourceExclusion = (packageRoots) => (file) => {
  if (!isProjectContentPath(file)) return 'genesis';
  if (LOCKFILES.has(path.posix.basename(file))) return 'lockfile';
  if (packageRoots.some((directory) => file === directory || file.startsWith(`${directory}/`))) return 'dependency';
  return null;
};

/** Whether a file named from the project's root is its own source: sourceExclusion gives no reason to leave it out. */
export const ownSource = (packageRoots) => {
  const excluded = sourceExclusion(packageRoots);
  return (file) => excluded(file) === null;
};

// The line count of a file named from `root`, read now: null for a binary file, undefined for one gone or no longer a
// regular file, since a link or folder is not source an agent reads line by line either.
async function readLines(root, file) {
  const full = path.join(root, file);
  let info;
  try { info = await lstat(full); }
  catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return undefined;
    throw error;
  }
  return info.isFile() ? fileLines(await readFile(full)) : undefined;
}

// Runs `work` over `items`, BATCH at a time, so a long list never opens every file at once.
async function inBatches(items, work) {
  for (let index = 0; index < items.length; index += BATCH) await Promise.all(items.slice(index, index + BATCH).map(work));
}

/**
 * The repositories the app is built from beside the project's own (a host's copies of its connected repositories),
 * as the project's source names them, relative to its root: `../connected/<name>`.
 * @param {string} root
 * @param {string[]} connectedRoots absolute paths
 */
export function connectedSourceNames(root, connectedRoots = []) {
  if (!Array.isArray(connectedRoots) || connectedRoots.some((entry) => typeof entry !== 'string' || !path.isAbsolute(entry))) {
    throw new TypeError('connectedRoots lists the absolute roots of the repositories the app is built from.');
  }
  // `root` is resolved, so each repository is too: a host's folders behind a link keep their names (`../connected/kit`).
  return connectedRoots.map((entry) => path.relative(root, resolved(entry)).split(path.sep).join('/'));
}

function resolved(location) {
  try { return realpathSync(location); } catch (error) {
    if (error?.code === 'ENOENT') return location;
    throw error;
  }
}

/**
 * The project's own source, each file with its line count: its Git-visible text files outside Genesis's own files,
 * the Stack's package folders and lockfiles, for the share of it a run since a commit changes. Two Git processes, and
 * a read of each file changed since Git's index or whose content was never counted before: a file Git knows unchanged
 * is counted by its blob id, read only the first time that content is seen, so it costs what the changed files cost.
 * @returns {Promise<Map<string, number>>}
 */
export async function projectSourceLines(root, stack) {
  const lines = new Map();
  const cache = await readLineCounts(root);
  const { unchanged, changed } = await gitVisibleFileChanges(root, { includePath: ownSource(stackPackageRoots(stack)) });
  const reads = changed.map((file) => ({ file, oid: null }));
  for (const [file, { oid, mode }] of unchanged) {
    // A link or submodule is not source an agent reads line by line.
    if (!REGULAR_FILE_MODES.has(mode)) continue;
    cache.used.add(oid);
    const known = knownLines(cache, oid);
    if (known === undefined) reads.push({ file, oid });
    else if (known !== null) lines.set(file, known);
  }
  await inBatches(reads, async ({ file, oid }) => {
    const count = await readLines(root, file);
    if (count === undefined) return;
    if (oid) cache.added[oid] = count;
    if (count !== null) lines.set(file, count);
  });
  await writeLineCounts(cache);
  return new Map([...lines].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/**
 * The project's own source among `files` (named from `root`), each with its line count: a text file still there, read
 * once, never Genesis's own files, a lockfile, a package folder's file, a link or a binary file. It reads only those
 * files, so it costs what they cost, never the codebase.
 * @returns {Promise<Map<string, number>>}
 */
export async function sourceLinesOf(root, stack, files) {
  const lines = new Map();
  await inBatches(files.filter(ownSource(stackPackageRoots(stack))), async (file) => {
    const count = await readLines(root, file);
    if (count != null) lines.set(file, count);
  });
  return lines;
}

/** The number of files and lines among `sources`, of all of them or of only `files`. */
export function sourceSize(sources, files = [...sources.keys()]) {
  const sized = files.filter((file) => sources.has(file));
  return { files: sized.length, lines: sized.reduce((total, file) => total + sources.get(file), 0) };
}

/** The new files not yet committed, named from `root`, as Git shows them outside its ignored files. */
export async function untrackedFiles(root) {
  const { stdout } = await runGit(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', '.']);
  return stdout.toString('utf8').split('\0').filter(Boolean);
}

/**
 * The files the changes since `commit` touch, as `git diff <commit>` shows them, with the new files not yet committed,
 * named from `root` (a nested project's own).
 */
export async function changedSince(root, commit) {
  // A file moved unchanged is no change; a moved file that changed is named by its new path, as inspect changes names it.
  const { stdout } = await runGit(root, ['diff', '--name-status', '--find-renames', '-l0', '--relative', '-z', commit, '--']);
  const fields = stdout.toString('utf8').split('\0').filter(Boolean);
  const files = [];
  for (let index = 0; index < fields.length;) {
    const status = fields[index];
    if (/^[RC]/u.test(status)) {
      if (status !== 'R100') files.push(fields[index + 2]);
      index += 3;
    } else {
      files.push(fields[index + 1]);
      index += 2;
    }
  }
  return [...new Set([...files, ...await untrackedFiles(root)])];
}
