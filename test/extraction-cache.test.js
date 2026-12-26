import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { indexCodebase } from '../src/index.js';
import { astGrepCodeIndexers, extractCodeIndexes, extractorIdentity } from '../src/index/code-indexers/ast-grep.js';
import { EXTRACTION_CACHE_RETENTION_MS, EXTRACTION_PRUNE_INTERVAL_MS, extractionCachePath, extractionCacheRoot, extractionPruneMarker, loadExtractions, markExtractionsPruned, pruneExtractions, storeExtractions } from '../src/index/extraction-cache.js';
import { sha256 } from '../src/index/utils.js';
import { usageWebProject, withoutParsers } from './helpers.js';

test('call sites are extracted once per content and extractor identity', async t => {
  const root = await usageWebProject(t, 'python');
  const first = await indexCodebase({ projectRoot: root, callWeb: true });
  assert.deepEqual(first.callSites, { extracted: 5, cached: 0 });

  const unchanged = await indexCodebase({ projectRoot: root, callWeb: true });
  assert.deepEqual(unchanged.callSites, { extracted: 0, cached: 5 });
  assert.deepEqual(unchanged.callWeb, first.callWeb);

  await writeFile(path.join(root, 'pkg/other.py'), 'def format(value):\n    return repr(value)\n');
  assert.deepEqual((await indexCodebase({ projectRoot: root, callWeb: true })).callSites, { extracted: 1, cached: 4 });

  // Entries of another extractor identity are never read.
  const cache = await extractionCacheRoot(root, 'call-sites');
  await rename(path.join(cache, await extractorIdentity()), path.join(cache, 'other'));
  assert.deepEqual((await indexCodebase({ projectRoot: root, callWeb: true })).callSites, { extracted: 5, cached: 0 });

  // Source-only indexing neither reads nor writes call sites.
  assert.equal((await indexCodebase({ projectRoot: root })).callSites, undefined);
});

test('call sites are read after the observation reader, and an entry spoiled meanwhile is extracted again', async t => {
  const root = await usageWebProject(t, 'python');
  const observation = () => ({ schema: 'genesis.architecture-observations.v1', adapter: 'fixture', inputs: [],
    capabilities: { pages: 'unconfigured', components: 'unconfigured', entryOperations: 'unconfigured', operationUses: 'unconfigured' },
    diagnostics: [], pages: [], registrations: [], components: [], componentUses: [], entryOperations: [], operationUses: [] });
  const first = await indexCodebase({ projectRoot: root, callWeb: true, observations: async () => observation() });
  assert.deepEqual(first.callSites, { extracted: 5, cached: 0 });

  // Every cached entry is spoiled while the reader runs. Values read before it
  // would hide that; read after it, each entry is extracted again.
  const cache = path.join(await extractionCacheRoot(root, 'call-sites'), await extractorIdentity());
  const spoiled = await indexCodebase({ projectRoot: root, callWeb: true, observations: async () => {
    for (const entry of await readdir(cache, { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) await writeFile(path.join(entry.parentPath, entry.name), '{"functions":');
    }
    return observation();
  } });
  assert.deepEqual(spoiled.callSites, { extracted: 5, cached: 0 });
  assert.deepEqual(spoiled.callWeb, first.callWeb);
  assert.deepEqual((await indexCodebase({ projectRoot: root, callWeb: true })).callSites, { extracted: 0, cached: 5 }, 'the re-extracted entries are stored again');
});

test('source extraction is reused per content, grammar and extractor identity', async t => {
  const broken = 'function broken( {\n';
  const root = await usageWebProject(t, 'javascript', { files: { 'broken.js': broken, 'copy/broken.js': broken, 'broken.ts': broken } });
  const first = await indexCodebase({ projectRoot: root });
  const unchanged = await indexCodebase({ projectRoot: root });
  assert.deepEqual(unchanged.machine, first.machine);
  assert.deepEqual(unchanged.diagnostics, first.diagnostics);
  // One entry serves identical content; each file still reports its own path.
  assert.deepEqual(unchanged.diagnostics.filter(entry => entry.code === 'CODE_INDEX_PARSE_RECOVERED').map(entry => entry.path).sort(), ['broken.js', 'broken.ts', 'copy/broken.js']);

  const cache = await extractionCacheRoot(root, 'extractions');
  assert.equal(cache, path.join(root, '.git/genesis-cache/extractions'));
  const version = await extractorIdentity();
  // Each grammar has its own entry, which stores no path.
  for (const variant of ['JavaScript', 'TypeScript']) {
    const stored = JSON.parse(await readFile(extractionCachePath(cache, { version, language: 'javascript', variant, hash: sha256(broken) }), 'utf8'));
    assert.ok(stored.diagnostics.length > 0 && stored.diagnostics.every(entry => entry.code === 'CODE_INDEX_PARSE_RECOVERED' && entry.path === ''));
  }

  // The next run reads the entry instead of parsing again.
  const location = extractionCachePath(cache, { version, language: 'javascript', variant: 'JavaScript', hash: sha256(await readFile(path.join(root, 'other.js'), 'utf8')) });
  const cached = JSON.parse(await readFile(location, 'utf8'));
  cached.record.functions[0].name = 'cachedFormat';
  await writeFile(location, JSON.stringify(cached));
  const names = result => result.functions.filter(entry => entry.path === 'other.js').map(entry => entry.name);
  assert.deepEqual(names(await indexCodebase({ projectRoot: root })), ['cachedFormat']);

  // Another extractor identity, or changed content, is extracted again.
  await rename(path.join(cache, version), path.join(cache, 'other'));
  assert.deepEqual(names(await indexCodebase({ projectRoot: root })), ['format']);
  await writeFile(location, JSON.stringify(cached));
  await writeFile(path.join(root, 'other.js'), 'export function format(value) { return String(value); }\n');
  assert.deepEqual(names(await indexCodebase({ projectRoot: root })), ['format']);
});

test('the cache lives in the Git common directory and prunes unused old entries', async t => {
  const root = await usageWebProject(t, 'shell');
  const cache = await extractionCacheRoot(root, 'call-sites');
  assert.equal(cache, path.join(root, '.git/genesis-cache/call-sites'));
  const entry = name => ({ path: name, location: extractionCachePath(cache, { version: 1, language: 'shell', variant: 'shell', hash: `sha256:${name}` }) });
  const [kept, recent, old] = ['kept.sh', 'recent.sh', 'old.sh'].map(entry);
  assert.match(path.relative(cache, kept.location), /^1\/shell\/[0-9a-f]{64}\.json$/u);
  for (const value of [kept, recent, old]) {
    await mkdir(path.dirname(value.location), { recursive: true });
    await writeFile(value.location, '{"functions":[]}');
  }
  // An old extractor version's last entry goes with the folders that held it.
  const retired = extractionCachePath(cache, { version: 0, language: 'shell', variant: 'shell', hash: 'sha256:retired.sh' });
  await mkdir(path.dirname(retired), { recursive: true });
  await writeFile(retired, '{"functions":[]}');
  const now = Date.now();
  const past = new Date(now - EXTRACTION_CACHE_RETENTION_MS - 60_000);
  for (const location of [kept.location, old.location, retired]) await utimes(location, past, past);
  assert.deepEqual(await pruneExtractions(cache, [kept.location], { now }), { removed: 2 });
  assert.deepEqual([(await readdir(path.dirname(kept.location))).sort(), (await readdir(cache)).sort()],
    [[path.basename(kept.location), path.basename(recent.location)].sort(), ['1']]);

  // Unreadable entries are extracted again rather than trusted; an entry that cannot be read for another reason fails.
  await writeFile(recent.location, '{"functions":');
  const loaded = await loadExtractions(cache, [kept, recent, old]);
  assert.deepEqual([...loaded.values.keys()], ['kept.sh']);
  assert.deepEqual(loaded.misses.map(value => value.path), ['old.sh', 'recent.sh']);
  await assert.rejects(loadExtractions(cache, [{ path: 'folder.sh', location: path.dirname(kept.location) }]), { code: 'EISDIR' });

  // A successful indexing run prunes what its snapshot does not use.
  await utimes(kept.location, past, past);
  await indexCodebase({ projectRoot: root, callWeb: true });
  assert.deepEqual((await readdir(path.dirname(kept.location))).includes(path.basename(kept.location)), false);
});

test('pruning and storing never go through a link planted in the cache, and pruning deletes only its own entries', async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'genesis-cache-links-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const cache = path.join(base, 'genesis-cache/call-sites');
  const outside = path.join(base, 'outside');
  const past = new Date(Date.now() - EXTRACTION_CACHE_RETENTION_MS - 60_000);
  const named = `${'a'.repeat(64)}.json`;
  // An old file named like an entry, in folders laid out like the cache's, outside it.
  const plant = async folder => {
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, named), 'keep');
    await utimes(path.join(folder, named), past, past);
  };
  await plant(path.join(outside, 'version/shell'));
  await plant(path.join(outside, 'language'));
  await mkdir(path.join(cache, '1/shell'), { recursive: true });
  // A version folder and a language folder that are links, and an entry that is a link, are neither entered nor deleted.
  await symlink(path.join(outside, 'version'), path.join(cache, '2'));
  await symlink(path.join(outside, 'language'), path.join(cache, '1/python'));
  await symlink(path.join(outside, 'language', named), path.join(cache, '1/shell', `${'b'.repeat(64)}.json`));
  // A file the cache never names is left, however old.
  await writeFile(path.join(cache, '1/shell/notes.txt'), 'mine');
  await utimes(path.join(cache, '1/shell/notes.txt'), past, past);
  assert.deepEqual(await pruneExtractions(cache, []), { removed: 0 });
  assert.deepEqual((await readdir(path.join(cache, '1/shell'))).sort(), [`${'b'.repeat(64)}.json`, 'notes.txt']);
  assert.equal(await readFile(path.join(outside, 'version/shell', named), 'utf8'), 'keep');
  assert.equal(await readFile(path.join(outside, 'language', named), 'utf8'), 'keep');

  // Storing under a linked folder is refused, and writes nothing there.
  const linkedEntry = extractionCachePath(cache, { version: 2, language: 'shell', variant: 'shell', hash: 'sha256:x' });
  await assert.rejects(storeExtractions(cache, [{ location: linkedEntry, value: {} }]), { code: 'EXTRACTION_CACHE_LINKED' });
  assert.deepEqual(await readdir(path.join(outside, 'version/shell')), [named]);

  // The pruned marker, swapped for a link, is replaced rather than written through.
  await writeFile(path.join(outside, 'marker'), 'keep');
  await symlink(path.join(outside, 'marker'), extractionPruneMarker(cache));
  await markExtractionsPruned(cache);
  assert.equal(await readFile(path.join(outside, 'marker'), 'utf8'), 'keep');

  // A linked cache root, or a linked cache folder holding it, is refused before anything is listed, stored or marked.
  for (const linked of [cache, path.dirname(cache)]) {
    await rm(path.join(base, 'genesis-cache'), { recursive: true, force: true });
    await mkdir(path.dirname(linked), { recursive: true });
    await symlink(path.join(outside, 'version'), linked);
    await assert.rejects(pruneExtractions(cache, []), { code: 'EXTRACTION_CACHE_LINKED' });
    await assert.rejects(storeExtractions(cache, [{ location: extractionCachePath(cache, { version: 1, language: 'shell', variant: 'shell', hash: 'sha256:y' }), value: {} }]), { code: 'EXTRACTION_CACHE_LINKED' });
    if (linked !== cache) await assert.rejects(markExtractionsPruned(cache), { code: 'EXTRACTION_CACHE_LINKED' });
    assert.deepEqual([await readdir(path.join(outside, 'version')), await readdir(path.join(outside, 'version/shell'))], [['shell'], [named]]);
  }
});

test('call sites of a file whose parser was unavailable are extracted again', async t => {
  const root = await usageWebProject(t, 'python');
  const offline = await withoutParsers(t, () => indexCodebase({ projectRoot: root, callWeb: true }));
  assert.ok(offline.diagnostics.some(entry => entry.code === 'PARSER_NOT_INSTALLED'));
  assert.deepEqual(offline.callSites, { extracted: 0, cached: 0 }, 'nothing is cached without a parser');
  const online = await indexCodebase({ projectRoot: root, callWeb: true });
  assert.deepEqual(online.callSites, { extracted: 5, cached: 0 });
  assert.ok(online.callWeb.functions.some(entry => entry.name === 'greet'));
});

test('a source that is too large or not UTF-8 is skipped once per content, and says why', async t => {
  const latin1 = Buffer.from('export const café = 1;\n', 'latin1');
  const large = `export const data = "${'x'.repeat(4 * 1024 * 1024)}";\n`;
  const root = await usageWebProject(t, 'javascript');
  await writeFile(path.join(root, 'latin1.js'), latin1);
  await writeFile(path.join(root, 'large.js'), large);
  const skipped = result => result.diagnostics.filter(entry => ['large.js', 'latin1.js'].includes(entry.path)).map(entry => [entry.path, entry.code]).sort();
  const first = await indexCodebase({ projectRoot: root });
  assert.deepEqual(skipped(first), [['large.js', 'CODE_INDEX_FILE_TOO_LARGE'], ['latin1.js', 'CODE_INDEX_SOURCE_NOT_UTF8']]);
  // Each outcome follows from the content, so it is cached and the next run reads neither file again.
  const cache = await extractionCacheRoot(root, 'extractions');
  const version = await extractorIdentity();
  for (const [content, code] of [[latin1, 'CODE_INDEX_SOURCE_NOT_UTF8'], [large, 'CODE_INDEX_FILE_TOO_LARGE']]) {
    const stored = JSON.parse(await readFile(extractionCachePath(cache, { version, language: 'javascript', variant: 'JavaScript', hash: sha256(content) }), 'utf8'));
    assert.deepEqual([stored.record, stored.diagnostics.map(entry => entry.code)], [null, [code]]);
  }
  assert.deepEqual(skipped(await indexCodebase({ projectRoot: root })), skipped(first));
});

test('written builds prune both caches at most once a prune interval, with or without the call web', async t => {
  const root = await usageWebProject(t, 'python');
  const past = new Date(Date.now() - EXTRACTION_CACHE_RETENTION_MS - 60_000);
  const plant = async kind => {
    const location = extractionCachePath(await extractionCacheRoot(root, kind), { version: 'old', language: 'python', variant: 'python', hash: `sha256:${kind}` });
    await mkdir(path.dirname(location), { recursive: true });
    await writeFile(location, '{}');
    await utimes(location, past, past);
    return location;
  };
  const present = location => readFile(location).then(() => true, () => false);
  await indexCodebase({ projectRoot: root });
  const unused = [await plant('extractions'), await plant('call-sites')];
  // Pruned a moment ago: the next build walks neither cache.
  await indexCodebase({ projectRoot: root });
  assert.deepEqual(await Promise.all(unused.map(present)), [true, true]);
  // A prune interval later, a build without the call web prunes both.
  const marker = extractionPruneMarker(await extractionCacheRoot(root, 'extractions'));
  const due = new Date(Date.now() - EXTRACTION_PRUNE_INTERVAL_MS - 60_000);
  await utimes(marker, due, due);
  await indexCodebase({ projectRoot: root });
  assert.deepEqual(await Promise.all(unused.map(present)), [false, false]);
});

test('extraction runs in bounded worker batches, and a failed batch loses only its own files', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-batches-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cacheRoot = path.join(root, '.cache');
  const sources = { 'a.js': 'export function a() {}\n', 'b.js': 'export function b() {}\n', 'c.js': 'export function c() {}\n' };
  for (const [file, source] of Object.entries(sources)) await writeFile(path.join(root, file), source);
  const files = names => names.map(name => ({ path: name, hash: sha256(sources[name]), mode: 0o100644 }));
  const extract = (names, batch) => extractCodeIndexes({ indexers: ['javascript'], files: files(names), projectRoot: root, cacheRoot, batch });
  const indexed = result => result.contributions.flatMap(contribution => contribution.files.map(file => file.path)).sort();
  const location = name => extractionCachePath(cacheRoot, { version, language: 'javascript', variant: 'JavaScript', hash: sha256(sources[name]) });
  const version = await extractorIdentity();
  const cached = name => readFile(location(name)).then(() => true, () => false);

  // One file per worker: every file is still indexed and cached.
  const split = await extract(['a.js', 'b.js'], { files: 1 });
  assert.deepEqual([indexed(split), split.diagnostics], [['a.js', 'b.js'], []]);
  assert.deepEqual([await cached('a.js'), await cached('b.js')], [true, true]);

  // A worker whose output passes its limit fails; the cached files stay and the failed one is named and not cached.
  const failed = await extract(['a.js', 'b.js', 'c.js'], { outputBytes: 16 });
  assert.deepEqual(indexed(failed), ['a.js', 'b.js']);
  assert.deepEqual(failed.diagnostics.map(entry => [entry.code, entry.path]), [['CODE_INDEXER_FAILED', 'c.js']]);
  assert.match(failed.diagnostics[0].message, /This file was not indexed\./u);
  assert.equal(await cached('c.js'), false);
  assert.deepEqual(indexed(await extract(['a.js', 'b.js', 'c.js'])), ['a.js', 'b.js', 'c.js']);
});

test('a failed read, a changed source or an unavailable parser is not cached and is tried again', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-retry-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cacheRoot = path.join(root, '.cache');
  const sources = { 'gone.js': 'export function gone() {}\n', 'moving.js': 'export function moving() {}\n', 'tool.py': 'def tool():\n    return 1\n' };
  const files = Object.entries(sources).map(([name, source]) => ({ path: name, hash: sha256(source), mode: 0o100644 }));
  // gone.js is not there to read, and moving.js no longer has the content its hash was taken from.
  await writeFile(path.join(root, 'moving.js'), 'export function moved() {}\n');
  await writeFile(path.join(root, 'tool.py'), sources['tool.py']);
  const extract = () => extractCodeIndexes({ indexers: ['javascript', 'python', 'cobol'], files, projectRoot: root, cacheRoot });
  const outcomes = result => result.diagnostics.map(entry => `${entry.code} ${entry.path ?? ''}`.trim()).sort();
  const stored = async () => (await readdir(cacheRoot, { recursive: true }).catch(() => [])).filter(name => name.endsWith('.json')).length;

  const first = await withoutParsers(t, extract);
  assert.deepEqual(outcomes(first), ['CODE_INDEXER_UNAVAILABLE', 'CODE_INDEX_FILE_READ_FAILED gone.js', 'CODE_INDEX_SOURCE_CHANGED moving.js', 'PARSER_NOT_INSTALLED tool.py']);
  assert.match(first.diagnostics.find(entry => entry.code === 'CODE_INDEXER_UNAVAILABLE').message, /cobol/u);
  assert.equal(await stored(), 0, 'none of these outcomes is cached');

  // Once each cause is gone, the next run extracts all three files and caches them.
  await writeFile(path.join(root, 'gone.js'), sources['gone.js']);
  await writeFile(path.join(root, 'moving.js'), sources['moving.js']);
  const second = await extract();
  assert.deepEqual(outcomes(second), ['CODE_INDEXER_UNAVAILABLE']);
  assert.deepEqual(second.contributions.flatMap(contribution => contribution.files.flatMap(file => file.functions.map(entry => entry.name))).sort(), ['gone', 'moving', 'tool']);
  assert.equal(await stored(), 3);
});

test('a worker collects garbage after each 512 Ki characters of source it reads', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-collect-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  // Three of these pass 512 Ki characters; two do not.
  const source = `// ${'x'.repeat(200 * 1024)}\n`;
  const names = Array.from({ length: 7 }, (_, index) => `f${index}.js`);
  for (const name of names) await writeFile(path.join(root, name), source);
  const files = names.map(name => ({ path: name, hash: sha256(source), mode: 0o100644 }));
  const parsedFiles = [];
  const collections = [];
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'gc');
  globalThis.gc = () => collections.push(parsedFiles.length);
  try {
    // A stub parser: what is counted is the source read, whatever its parse gives.
    await astGrepCodeIndexers.get('javascript').extract({ files, projectRoot: root, parse: (_parser, text) => { parsedFiles.push(text.length); throw new Error('Not parsed in this test.'); } });
  } finally {
    if (saved) Object.defineProperty(globalThis, 'gc', saved); else delete globalThis.gc;
  }
  assert.equal(parsedFiles.length, 7);
  assert.deepEqual(collections, [3, 6]);
});
