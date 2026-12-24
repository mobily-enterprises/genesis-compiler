import { createHash } from 'node:crypto';
import { access, mkdir, readFile, readdir, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { runGitText } from './process.js';
import { compareText, writeFileAtomic } from './utils.js';

export const EXTRACTION_CACHE_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
// Pruning reads every entry every worktree left, so it runs at most this often.
export const EXTRACTION_PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const STORE_BATCH = 64;

// Git never lists its own directory, so worktrees of one repository share
// these entries without an ignore line. Each kind of extraction has its own root.
export async function extractionCacheRoot(projectRoot, kind) {
  const common = await runGitText(projectRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  return path.join(common, 'genesis-cache', kind);
}

/** One entry per extractor version, language and parsed content. */
export function extractionCachePath(root, { version, language, variant, hash }) {
  const key = createHash('sha256').update(`${variant}\n${hash}`).digest('hex');
  return path.join(root, String(version), language, `${key}.json`);
}

/** Reads cached extractions; unreadable or missing entries are extracted again. */
export async function loadExtractions(root, entries) {
  const values = new Map();
  const misses = [];
  for (let index = 0; index < entries.length; index += STORE_BATCH) {
    await Promise.all(entries.slice(index, index + STORE_BATCH).map(async entry => {
      try { values.set(entry.path, JSON.parse(await readFile(entry.location, 'utf8'))); }
      catch (error) {
        if (!(error instanceof SyntaxError) && !['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
        misses.push(entry);
      }
    }));
  }
  return { values, misses: misses.sort((left, right) => compareText(left.path, right.path)) };
}

/** Entries without a cache file. Only presence is checked; nothing is read. */
export async function absentExtractions(entries) {
  const absent = [];
  for (let index = 0; index < entries.length; index += STORE_BATCH) {
    await Promise.all(entries.slice(index, index + STORE_BATCH).map(async entry => {
      try { await access(entry.location); }
      catch (error) {
        if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
        absent.push(entry);
      }
    }));
  }
  return absent.sort((left, right) => compareText(left.path, right.path));
}

export async function storeExtractions(entries) {
  for (let index = 0; index < entries.length; index += STORE_BATCH) {
    await Promise.all(entries.slice(index, index + STORE_BATCH).map(({ location, value }) => writeFileAtomic(location, JSON.stringify(value))));
  }
}

/** The file whose modification time is the cache's last pruning; `root` is one kind's root. */
export function extractionPruneMarker(root) {
  return path.join(path.dirname(root), 'pruned');
}

/** Whether the cache holding `root` was last pruned at least a prune interval ago, or never. */
export async function extractionPruneDue(root, { now = Date.now() } = {}) {
  try { return now - (await stat(extractionPruneMarker(root))).mtimeMs >= EXTRACTION_PRUNE_INTERVAL_MS; }
  catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return true; throw error; }
}

export async function markExtractionsPruned(root) {
  await mkdir(path.dirname(extractionPruneMarker(root)), { recursive: true });
  await writeFile(extractionPruneMarker(root), '');
}

/** Deletes entries this snapshot does not use once they are older than the retention period. */
export async function pruneExtractions(root, referenced, { now = Date.now(), retentionMs = EXTRACTION_CACHE_RETENTION_MS } = {}) {
  const keep = new Set(referenced);
  let removed = 0;
  async function visit(directory, depth) {
    let names;
    try { names = await readdir(directory); }
    catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return; throw error; }
    if (depth < 2) {
      for (const name of names) await visit(path.join(directory, name), depth + 1);
    } else {
      const unused = names.map(name => path.join(directory, name)).filter(location => !keep.has(location));
      for (let index = 0; index < unused.length; index += STORE_BATCH) {
        await Promise.all(unused.slice(index, index + STORE_BATCH).map(async location => {
          try {
            if (now - (await stat(location)).mtimeMs > retentionMs) { await rm(location, { force: true }); removed++; }
          } catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error; }
        }));
      }
    }
    if (depth > 0) await rmdir(directory).catch(() => {});
  }
  await visit(root, 0);
  return { removed };
}
