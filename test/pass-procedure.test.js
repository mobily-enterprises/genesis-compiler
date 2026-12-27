import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { tickPassFiles } from '../src/index/pass-files.js';
import { abandonPass, finishPass } from '../src/index/pass-finish.js';
import { passQueueAdd, passQueueNext } from '../src/index/pass-queue.js';
import { passStatus } from '../src/index/pass-state.js';
import { writePassStep } from '../src/index/pass-steps.js';
import { passReviewPrompt } from '../src/index/pass-verify.js';
import { git, passProject, refused, save } from './pass-helpers.js';

// The procedure end to end, through every piece: a queue whose finishes start the next pass and whose last records the
// Master pass. Each piece's own refusals are tested in its own file.

const head = (root) => git(root, ['rev-parse', 'HEAD']);

// Reads every file of the ledger, writes fixed and reviews through HEAD.
async function readFixReview(at, root) {
  await tickPassFiles({ ...at, files: (await passStatus(at)).ledger.unread });
  await writePassStep({ ...at, step: 'fixed' });
  await writePassStep({ ...at, step: 'reviewed', through: await head(root) });
}

const verifiedByHost = async (at, root) => writePassStep({
  ...at, step: 'verified', head: await head(root), tree: (await passStatus(at)).tree, exit: 0, ref: 'v', by: 'host:test',
});

test('the queue runs in the Master order, each finish starting the next; an abandoned pass leaves the Master pass unrecorded', async (t) => {
  const { root, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  await passQueueAdd({ ...at, passes: ['deslop', 'review'], scope: 'whole', verify: 'end' });
  const queue = await passQueueAdd({ ...at, passes: ['review', 'security-pass'], scope: 'whole' });
  assert.deepEqual(queue.items.map(({ pass }) => pass), ['review', 'security-pass', 'deslop']);
  const first = await passQueueNext(at);
  assert.equal(first.run.pass, 'review');
  assert.equal(first.run.queueId, queue.id);

  await readFixReview(at, root);
  // A Master pass verifies once, at its end: every pass but the last takes a checkpoint.
  await writePassStep({ ...at, step: 'verified', checkpoint: true });
  const finished = await finishPass(at);
  assert.equal(finished.next.pass, 'security-pass');
  assert.equal((await passStatus(at)).run.pass, 'security-pass');
  // Abandoning stops the queue until its next is asked for.
  await abandonPass({ ...at, pass: 'security-pass', reason: 'not tonight' });
  assert.equal((await passStatus(at)).run, null);
  assert.equal((await passQueueNext(at)).run.pass, 'deslop');
  await readFixReview(at, root);
  await assert.rejects(writePassStep({ ...at, step: 'verified', checkpoint: true }), refused('PASS_STEP_UNPROVEN'));
  await verifiedByHost(at, root);
  assert.equal((await finishPass(at)).next, null);
  const added = JSON.parse(await readFile(path.join(root, 'genesis/passes-added.json'), 'utf8'));
  assert.ok(added.review);
  assert.equal(added['master-pass'], undefined);
  assert.ok(JSON.parse(await readFile(path.join(root, 'genesis/passes.json'), 'utf8')).deslop);
  assert.deepEqual(await passQueueNext(at), { next: null });
});

test('a verify: end queue whose every pass finished records the Master pass with them', async (t) => {
  const { root, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  await passQueueAdd({ ...at, passes: ['review'], scope: 'whole', verify: 'end' });
  await passQueueNext(at);
  await readFixReview(at, root);
  await verifiedByHost(at, root);
  const done = await git(root, ['rev-parse', 'HEAD']);
  const finished = await finishPass(at);
  const added = JSON.parse(await readFile(path.join(root, 'genesis/passes-added.json'), 'utf8'));
  assert.deepEqual(added['master-pass'].passes, ['review']);
  // 27 Dec 2026: each pass, and the Master pass with them, counts from the commit the pass was verified on.
  assert.equal(finished.doneCommit, done);
  assert.equal(added['master-pass'].commit, done);
  assert.equal(added.review.commit, done);
  assert.match(await git(root, ['log', '-1', '--format=%s']), /^Pass finished: Master pass/u);
});

// 26 Dec 2026 (racing on sas): Vibe64's Save rewrote the UX pass's record commit (same tree, new parent) before the
// Deslop pass finished, and recording the Master pass refused the stored id as not in HEAD's history, so the queue
// never completed. A stored id a Save rewrote stands for the commit in HEAD's history that carries the pass's entry.
test('a Save that rewrites a finished pass\'s record commit, and the next run\'s start, leaves the queue to record the Master pass at the rewritten commit', async (t) => {
  const { root, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const base = await head(root);
  await passQueueAdd({ ...at, passes: ['deslop', 'review'], scope: 'whole', verify: 'end' });
  assert.equal((await passQueueNext(at)).run.pass, 'review');
  await readFixReview(at, root);
  await writePassStep({ ...at, step: 'verified', checkpoint: true });
  const first = await finishPass(at);
  assert.equal(first.next.pass, 'deslop');
  assert.equal((await passStatus(at)).run.startCommit, first.recordCommit);

  const saved = await save(root, base);
  assert.notEqual(saved, first.recordCommit);
  // The open run started at the commit the Save rewrote: it reviews from the commit the Save made of it.
  assert.deepEqual(await passReviewPrompt(at), { from: saved, through: saved, prompts: [], nothing: true });
  await readFixReview(at, root);
  await verifiedByHost(at, root);
  const last = await finishPass(at);
  assert.equal(last.recorded, true);
  const added = JSON.parse(await readFile(path.join(root, 'genesis/passes-added.json'), 'utf8'));
  assert.deepEqual(added['master-pass'].passes, ['review', 'deslop']);
  // 27 Dec 2026: each pass counts from its done commit, the commit it was verified on: the review's is the saved
  // version it ran on, still in HEAD's history; the Master pass's is the last pass's.
  assert.equal(first.doneCommit, base);
  assert.equal(added['master-pass'].commit, last.doneCommit);
  assert.equal(added.review.commit, base);
  assert.equal(JSON.parse(await readFile(path.join(root, 'genesis/passes.json'), 'utf8')).deslop.commit, last.doneCommit);
  assert.match(await git(root, ['log', '-1', '--format=%s']), /^Pass finished: Master pass/u);
});
