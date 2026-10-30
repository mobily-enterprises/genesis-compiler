import assert from 'node:assert/strict';
import { mkdir, readdir, rename, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { indexCodebase } from '../src/index.js';
import { CALL_SITE_EXTRACTOR_VERSION } from '../src/index/code-indexers/ast-grep.js';
import { CALL_SITE_CACHE_RETENTION_MS, callSiteCachePath, callSiteCacheRoot, loadCallSites, pruneCallSites } from '../src/index/call-site-cache.js';
import { usageWebProject } from './helpers.js';

test('call sites are extracted once per content and extractor version', async t => {
  const root = await usageWebProject(t, 'python');
  const first = await indexCodebase({ projectRoot: root, callWeb: true });
  assert.deepEqual(first.callSites, { extracted: 5, cached: 0 });

  const unchanged = await indexCodebase({ projectRoot: root, callWeb: true });
  assert.deepEqual(unchanged.callSites, { extracted: 0, cached: 5 });
  assert.deepEqual(unchanged.callWeb, first.callWeb);

  await writeFile(path.join(root, 'pkg/other.py'), 'def format(value):\n    return repr(value)\n');
  assert.deepEqual((await indexCodebase({ projectRoot: root, callWeb: true })).callSites, { extracted: 1, cached: 4 });

  // Entries of another extractor version are never read.
  const cache = await callSiteCacheRoot(root);
  await rename(path.join(cache, String(CALL_SITE_EXTRACTOR_VERSION)), path.join(cache, String(CALL_SITE_EXTRACTOR_VERSION - 1)));
  assert.deepEqual((await indexCodebase({ projectRoot: root, callWeb: true })).callSites, { extracted: 5, cached: 0 });

  // Source-only indexing neither reads nor writes the cache.
  assert.equal((await indexCodebase({ projectRoot: root })).callSites, undefined);
});

test('the cache lives in the Git common directory and prunes unused old entries', async t => {
  const root = await usageWebProject(t, 'shell');
  const cache = await callSiteCacheRoot(root);
  assert.equal(cache, path.join(root, '.git/genesis-cache/call-sites'));
  const entry = name => ({ path: name, location: callSiteCachePath(cache, { version: 1, language: 'shell', variant: 'shell', hash: `sha256:${name}` }) });
  const [kept, recent, old] = ['kept.sh', 'recent.sh', 'old.sh'].map(entry);
  assert.match(path.relative(cache, kept.location), /^1\/shell\/[0-9a-f]{64}\.json$/u);
  for (const value of [kept, recent, old]) {
    await mkdir(path.dirname(value.location), { recursive: true });
    await writeFile(value.location, '{"functions":[]}');
  }
  const now = Date.now();
  const past = new Date(now - CALL_SITE_CACHE_RETENTION_MS - 60_000);
  for (const value of [kept, old]) await utimes(value.location, past, past);
  assert.deepEqual(await pruneCallSites(cache, [kept.location], { now }), { removed: 1 });
  assert.deepEqual((await readdir(path.dirname(kept.location))).sort(), [path.basename(kept.location), path.basename(recent.location)].sort());

  // Unreadable entries are extracted again rather than trusted.
  await writeFile(recent.location, '{"functions":');
  const loaded = await loadCallSites(cache, [kept, recent, old]);
  assert.deepEqual([...loaded.values.keys()], ['kept.sh']);
  assert.deepEqual(loaded.misses.map(value => value.path), ['old.sh', 'recent.sh']);

  // A successful indexing run prunes what its snapshot does not use.
  await utimes(kept.location, past, past);
  await indexCodebase({ projectRoot: root, callWeb: true });
  assert.deepEqual((await readdir(path.dirname(kept.location))).includes(path.basename(kept.location)), false);
});
