import { createHash } from 'node:crypto';
import { lstat, readFile, readlink } from 'node:fs/promises';
import path from 'node:path';

import { runGit, runGitText } from './process.js';
import { pathState } from './utils.js';
import { inspectProjectContent } from './project-inspection.js';

/** Git-visible paths: tracked and untracked files that are not ignored or deleted, sorted. */
export async function visiblePaths(projectRoot) {
  const [visible, deleted] = await Promise.all([
    runGit(projectRoot, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.']),
    runGit(projectRoot, ['ls-files', '-z', '--deleted', '--', '.']),
  ]);
  const absent = new Set(deleted.stdout.toString('utf8').split('\0').filter(Boolean));
  return [...new Set(visible.stdout.toString('utf8').split('\0').filter(Boolean))]
    .filter((file) => !absent.has(file) && file !== '.git' && !file.startsWith('.git/'))
    .sort();
}

const STATE_BATCH = 32;

/** Hashable states for ordinary Git-visible files, excluding ignored output. */
export async function gitVisibleFileStates(projectRoot, { includePath = () => true } = {}) {
  const files = (await visiblePaths(projectRoot)).filter(includePath);
  // Entries keep path order while a bounded batch of files is read at once.
  const states = new Map(files.map(file => [file, null]));
  for (let index = 0; index < files.length; index += STATE_BATCH) {
    await Promise.all(files.slice(index, index + STATE_BATCH).map(async file => states.set(file, await pathState(path.join(projectRoot, file)))));
  }
  return states;
}

// The Git object id of `content`, a blob in the repository's object format.
function blobId(format, content) {
  return createHash(format).update(`blob ${content.length}\0`).update(content).digest('hex');
}

// Where the path starts in each kind of `git status --porcelain=v2` entry: ordinary, renamed and unmerged.
const STATUS_PATH_FIELD = { 1: 8, 2: 9, u: 10 };

/**
 * The Git-visible files at `projectRoot` (a repository root) that `includePath` accepts, as Git's status sees them:
 * `unchanged`, each file whose working copy Git knows matches its index entry, with that entry's `{ oid, mode }`,
 * which Git keeps current from the file's metadata without reading it; and `changed`, the others (modified, added,
 * untracked, deleted or unmerged), sorted. Paths are relative to `projectRoot`, which may be a folder inside its
 * repository (a nested project). Three Git processes, whatever the size of the codebase.
 * @returns {Promise<{ unchanged: Map<string, { oid: string, mode: number }>, changed: string[] }>}
 */
export async function gitVisibleFileChanges(projectRoot, { includePath = () => true } = {}) {
  const [index, status, prefix] = await Promise.all([
    runGit(projectRoot, ['ls-files', '-z', '--stage', '--', '.']),
    // Status compares the index with the working tree; it never rewrites the index here.
    runGit(projectRoot, ['status', '--porcelain=v2', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=all', '--', '.'], {
      env: { GIT_OPTIONAL_LOCKS: '0' },
    }),
    // Status names paths from the repository's root, while ls-files names them from projectRoot.
    runGitText(projectRoot, ['rev-parse', '--show-prefix']),
  ]);
  const relative = (file) => file.slice(prefix.length);
  const unchanged = new Map();
  for (const entry of index.stdout.toString('utf8').split('\0')) {
    const tab = entry.indexOf('\t');
    if (tab < 0) continue;
    const [mode, oid] = entry.slice(0, tab).split(' ');
    const file = entry.slice(tab + 1);
    if (includePath(file)) unchanged.set(file, { oid, mode: Number.parseInt(mode, 8) });
  }
  const changed = new Set();
  const entries = status.stdout.toString('utf8').split('\0');
  for (let position = 0; position < entries.length; position += 1) {
    const entry = entries[position];
    if (entry.startsWith('? ')) changed.add(relative(entry.slice(2)));
    else if (Object.hasOwn(STATUS_PATH_FIELD, entry[0])) {
      const fields = entry.split(' ');
      // An ordinary entry whose working tree matches the index keeps the index's identity.
      if (entry[0] !== '1' || fields[1][1] !== '.') changed.add(relative(fields.slice(STATUS_PATH_FIELD[entry[0]]).join(' ')));
      if (entry[0] === '2') position += 1;
    }
  }
  for (const file of changed) unchanged.delete(file);
  return { unchanged, changed: [...changed].filter(includePath).sort() };
}

/**
 * The identity of each ordinary Git-visible file at `projectRoot` (a repository root), as `git add` would record it:
 * `{ oid, mode }`, or both null for a folder or special file. A file Git's status shows unchanged takes its index entry,
 * which Git keeps current from the file's metadata without reading it; a changed or untracked file is hashed by
 * `git hash-object` as Git would store it, so staging or committing a file never changes its identity. The work follows
 * the changed files, never the size of the codebase. Sorted by path, like `visiblePaths()`.
 * @returns {Promise<Map<string, { oid: string | null, mode: number | null }>>}
 */
export async function gitVisibleFileIdentities(projectRoot, { includePath = () => true } = {}) {
  const { unchanged: identities, changed } = await gitVisibleFileChanges(projectRoot, { includePath });
  const hashed = [];
  let format = null;
  for (const file of changed) {
    const location = path.join(projectRoot, file);
    let info;
    try { info = await lstat(location); }
    catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes(error?.code)) continue;
      throw error;
    }
    if (info.isSymbolicLink()) {
      format ??= await runGitText(projectRoot, ['rev-parse', '--show-object-format']);
      identities.set(file, { oid: blobId(format, await readlink(location, { encoding: 'buffer' })), mode: 0o120000 });
    } else if (!info.isFile()) identities.set(file, { oid: null, mode: null });
    else {
      identities.set(file, { oid: null, mode: (info.mode & 0o111) === 0 ? 0o100644 : 0o100755 });
      hashed.push(file);
    }
  }
  // One process hashes every changed file through the repository's own attributes and filters, by path, one per line.
  const [lineSafe, other] = [hashed.filter((file) => !file.includes('\n')), hashed.filter((file) => file.includes('\n'))];
  if (lineSafe.length) {
    const { stdout } = await runGit(projectRoot, ['hash-object', '--stdin-paths'], { input: `${lineSafe.join('\n')}\n` });
    stdout.toString('utf8').trim().split('\n').forEach((oid, position) => { identities.get(lineSafe[position]).oid = oid; });
  }
  for (const file of other) {
    identities.get(file).oid = await runGitText(projectRoot, ['hash-object', '--stdin', `--path=${file}`], {
      input: await readFile(path.join(projectRoot, file)),
    });
  }
  return new Map([...identities].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)));
}

/** New or existing, from Git-visible (and, only when needed, ignored) paths; Genesis bootstrap files and dependencies are not content. */
export async function classifyProjectKind({ projectRoot } = {}) {
  const { kind } = await inspectProjectContent(projectRoot, { kindOnly: true });
  return kind === 'existing' ? 'existing' : 'new';
}
