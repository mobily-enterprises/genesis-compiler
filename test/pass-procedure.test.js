import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { tickPassFiles } from '../src/index/pass-files.js';
import { abandonPass, finishPass } from '../src/index/pass-finish.js';
import { passQueueAdd, passQueueNext } from '../src/index/pass-queue.js';
import { passStatus } from '../src/index/pass-state.js';
import { writePassStep } from '../src/index/pass-steps.js';
import { git, passProject, refused } from './pass-helpers.js';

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
  const finished = await finishPass(at);
  const added = JSON.parse(await readFile(path.join(root, 'genesis/passes-added.json'), 'utf8'));
  assert.deepEqual(added['master-pass'].passes, ['review']);
  assert.equal(added['master-pass'].commit, finished.recordCommit);
  assert.match(await git(root, ['log', '-1', '--format=%s']), /^Pass finished: Master pass/u);
});
