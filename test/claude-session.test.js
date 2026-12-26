import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { claudeSessionRenderFile, readClaudeSessionRender, writeClaudeSessionRender } from '../src/index/claude-session.js';
import { initGitRepository } from './helpers.js';

// 24 Dec 2026 (review question 2): Claude's session parts each rendered the whole guide at once and kept their own
// slice. Part 1 now renders it once into a file of the session, which the other parts read, checked by its hash.
async function renderFolder(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-claude-session-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, file: path.join(root, 'claude-session', 'session-1.json') };
}

test('a session render lives in the Git directory under the session id, and only a plain id has one', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-claude-session-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal(await claudeSessionRenderFile(root, 'abc'), null, 'outside Git');
  await initGitRepository(root);
  const file = await claudeSessionRenderFile(root, '3f2a-9c.e_1');
  assert.equal(path.relative(await realpath(root), file), path.join('.git', 'genesis', 'claude-session', '3f2a-9c.e_1.json'));
  for (const id of [null, '', '..', '../escape', 'a/b', '.hidden', 'x'.repeat(129)]) {
    assert.equal(await claudeSessionRenderFile(root, id), null, String(id));
  }
});

test('the other parts read the render part 1 wrote, whole and fresh, and wait for it while it is not there', async (t) => {
  const { file } = await renderFolder(t);
  const since = Date.now() - 1000;
  assert.deepEqual(await readClaudeSessionRender(file, { since, waitMs: 0 }), { status: 'timeout' });
  // A part already waiting takes the render as soon as part 1 writes it.
  const waiting = readClaudeSessionRender(file, { since, waitMs: 20_000 });
  await writeClaudeSessionRender(file, { text: 'The guide 🐕', hostCharacters: 3 });
  assert.deepEqual(await waiting, { status: 'read', text: 'The guide 🐕', hostCharacters: 3 });
  // A render from an earlier start of the same session is not this start's.
  assert.deepEqual(await readClaudeSessionRender(file, { since: Date.now() + 60_000, waitMs: 0 }), { status: 'timeout' });
  // A render whose text does not match its hash is refused at once, never sliced.
  const record = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, JSON.stringify({ ...record, text: 'Another guide' }));
  assert.deepEqual(await readClaudeSessionRender(file, { since, waitMs: 20_000 }), { status: 'mismatch' });
});

test('a render with no whole count of host characters is refused at once', async (t) => {
  const { file } = await renderFolder(t);
  const since = Date.now() - 1000;
  await writeClaudeSessionRender(file, { text: 'The guide', hostCharacters: 3 });
  const record = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, JSON.stringify({ ...record, hostCharacters: '3' }));
  assert.deepEqual(await readClaudeSessionRender(file, { since, waitMs: 20_000 }), { status: 'mismatch' });
});

test('a file that is not a render yet is waited for like a missing one, never an error', async (t) => {
  const { file } = await renderFolder(t);
  await writeClaudeSessionRender(file, { text: 'The guide', hostCharacters: 0 });
  await writeFile(file, '{"hash":');
  assert.deepEqual(await readClaudeSessionRender(file, { since: Date.now() - 1000, waitMs: 0 }), { status: 'timeout' });
});

test('writing a render removes the session renders older than a day', async (t) => {
  const { file } = await renderFolder(t);
  await writeClaudeSessionRender(file, { text: 'old', hostCharacters: 0 });
  const old = path.join(path.dirname(file), 'old-session.json');
  const recent = path.join(path.dirname(file), 'recent-session.json');
  await writeFile(old, '{}');
  await writeFile(recent, '{}');
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  await utimes(old, twoDaysAgo, twoDaysAgo);
  await writeClaudeSessionRender(file, { text: 'new', hostCharacters: 0 });
  assert.deepEqual((await readdir(path.dirname(file))).sort(), ['recent-session.json', 'session-1.json']);
});

// The Git directory is the agent's to write: its cleanup deletes only old renders, never through a link.
test('writing a render deletes only old session renders, and refuses a linked folder', async (t) => {
  const { root, file } = await renderFolder(t);
  const folder = path.dirname(file);
  const outside = path.join(root, 'outside');
  await mkdir(outside);
  await mkdir(folder);
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  const old = async (location, make) => { await make(location); await utimes(location, twoDaysAgo, twoDaysAgo); };
  await old(path.join(outside, 'kept.json'), (location) => writeFile(location, 'keep'));
  // A link named like a render, a file not named like one and a folder are left, however old.
  await symlink(path.join(outside, 'kept.json'), path.join(folder, 'linked-session.json'));
  await old(path.join(folder, 'notes.txt'), (location) => writeFile(location, 'mine'));
  await old(path.join(folder, 'folder.json'), (location) => mkdir(location));
  await old(path.join(folder, 'old-session.json'), (location) => writeFile(location, '{}'));
  await writeClaudeSessionRender(file, { text: 'new', hostCharacters: 0 });
  assert.deepEqual((await readdir(folder)).sort(), ['folder.json', 'linked-session.json', 'notes.txt', 'session-1.json']);
  assert.equal(await readFile(path.join(outside, 'kept.json'), 'utf8'), 'keep');

  // A linked render folder is refused before anything is written or deleted where it points.
  await rm(folder, { recursive: true });
  await symlink(outside, folder);
  await assert.rejects(writeClaudeSessionRender(file, { text: 'new', hostCharacters: 0 }), { code: 'CLAUDE_SESSION_LINKED' });
  assert.deepEqual(await readdir(outside), ['kept.json']);
});
