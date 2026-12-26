import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  appendFinding, appendLedger, appendStep, appendTicks, passStatus, readSteps, runFolder, treeHash, writeJson, writeQueue,
} from '../src/index/pass-state.js';
import { writePassStep } from '../src/index/pass-steps.js';
import { commitAll, git, passProject, refused, save } from './pass-helpers.js';

// An open run of `pass` over `files`, as start would leave it: the ledger, the started marker, then run.json.
async function openTestRun({ root, stateDir }, { pass = 'deslop', files = ['src/a.js'], queueId = null } = {}) {
  const folder = runFolder(stateDir, pass);
  await mkdir(folder, { recursive: true });
  const startCommit = await git(root, ['rev-parse', 'HEAD']);
  await appendLedger(folder, files.map((file) => ({ path: file, state: 'unread', info: '' })));
  await appendStep(folder, 'started', 'agent', { scope: { kind: 'whole' } });
  const run = {
    schema: 'genesis.pass.v1', runId: `${pass}-20261226T000000Z`, pass, title: pass, scope: { kind: 'whole' }, startCommit,
    startedAt: new Date().toISOString(), request: `Run ${pass}.`, queueId,
  };
  await writeJson(path.join(folder, 'run.json'), run);
  return { folder, run };
}

// Every ledger path ticked and the read marker written, as tick would leave it.
async function readAll(root, folder, files = ['src/a.js']) {
  const at = new Date().toISOString();
  await appendTicks(folder, await Promise.all(files.map(async (file) => ({ path: file, at, by: 'agent', blob: await git(root, ['rev-parse', `HEAD:${file}`]) }))));
  await appendStep(folder, 'read', 'agent', { files: files.length });
}

const head = (root) => git(root, ['rev-parse', 'HEAD']);

test('steps keep their order and their proof: an open finding and a stale review are refused, findings reopen steps', async (t) => {
  const project = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { root, at } = project;
  const { folder, run } = await openTestRun(project);
  await assert.rejects(writePassStep({ ...at, step: 'read' }), refused('PASS_STEP_INVALID'));
  const early = await writePassStep({ ...at, step: 'fixed' }).catch((error) => error);
  assert.equal(early.code, 'PASS_STEP_OUT_OF_ORDER');
  assert.match(early.message, /Step 2 of 6, Read every file/u);
  assert.equal((await passStatus(at)).step.name, 'Read every file');

  await readAll(root, folder);
  assert.deepEqual((await passStatus(at)).step, { n: 3, of: 6, name: 'Fix each finding' });
  await appendFinding(folder, { n: 1, summary: 'a is wrong', files: ['src/a.js'], tests: ['test/a.test.js'], state: 'open' });
  await appendFinding(folder, { n: 2, summary: 'b is wrong', files: [], tests: ['test/b.test.js'], state: 'dismissed', reason: 'not so' });
  const unproven = await writePassStep({ ...at, step: 'fixed' }).catch((error) => error);
  assert.equal(unproven.code, 'PASS_STEP_UNPROVEN');
  assert.match(unproven.message, /\b1\b/u);
  assert.doesNotMatch(unproven.message, /\b2\b/u);
  assert.equal((await readSteps(folder)).some(({ step }) => step === 'fixed'), false, 'a refusal writes nothing');

  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  const fix = await commitAll(root, 'Fix a');
  await appendFinding(folder, { n: 1, summary: 'a is wrong', files: ['src/a.js'], tests: ['test/a.test.js'], state: 'proven', proof: { commit: fix } });
  const fixed = await writePassStep({ ...at, step: 'fixed' });
  assert.equal(fixed.step.step, 'fixed');
  assert.equal(fixed.step.by, 'agent');
  assert.deepEqual(fixed.step.evidence, { findings: 2, proven: 1, dismissed: 1 });
  assert.deepEqual(fixed.current, { n: 4, of: 6, name: 'Review and Deslop' });

  await assert.rejects(writePassStep({ ...at, step: 'verified', head: fix, tree: 'x', exit: 0, ref: 'v', by: 'host:test' }), refused('PASS_STEP_OUT_OF_ORDER'));
  await assert.rejects(writePassStep({ ...at, step: 'reviewed' }), refused('PASS_STEP_UNPROVEN'));
  await assert.rejects(writePassStep({ ...at, step: 'reviewed', through: 'nonsense' }), refused('PASS_COMMIT_INVALID'));
  const stale = await writePassStep({ ...at, step: 'reviewed', through: run.startCommit }).catch((error) => error);
  assert.equal(stale.code, 'PASS_STEP_UNPROVEN');
  assert.match(stale.message, new RegExp(`review through HEAD, ${fix.slice(0, 7)}`, 'u'));
  const reviewed = await writePassStep({ ...at, step: 'reviewed', through: fix.slice(0, 10) });
  assert.deepEqual(reviewed.step.evidence, { through: fix, from: run.startCommit });
  assert.deepEqual((await passStatus(at)).step, { n: 5, of: 6, name: 'Verification' });

  // A commit after the review leaves it stale; a finding of the review reopens the fix step, and dismissing it closes it.
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 3;\n');
  await commitAll(root, 'Later');
  assert.equal((await passStatus(at)).step.n, 4);
  await appendFinding(folder, { n: 3, summary: 'dead code', files: [], tests: ['test/c.test.js'], state: 'open' });
  assert.deepEqual((await passStatus(at)).step, { n: 3, of: 6, name: 'Fix each finding' });
  await assert.rejects(writePassStep({ ...at, step: 'reviewed', through: await head(root) }), refused('PASS_STEP_OUT_OF_ORDER'));
  await appendFinding(folder, { n: 3, summary: 'dead code', files: [], tests: ['test/c.test.js'], state: 'dismissed', reason: 'not dead' });
  assert.equal((await passStatus(at)).step.n, 4);
});

test('a host verification must name HEAD, the code as it is, exit 0, a reference and the host', async (t) => {
  const project = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { root, at } = project;
  const { folder } = await openTestRun(project);
  await readAll(root, folder);
  await writePassStep({ ...at, step: 'fixed' });
  const commit = await head(root);
  await writePassStep({ ...at, step: 'reviewed', through: commit });
  const tree = await treeHash(root);
  const host = { ...at, step: 'verified', head: commit, tree, exit: 0, ref: 'run-1', by: 'host:test' };

  const unproven = async (fields, pattern) => {
    const error = await writePassStep({ ...host, ...fields }).catch((caught) => caught);
    assert.equal(error.code, 'PASS_STEP_UNPROVEN', error.message);
    assert.match(error.message, pattern);
  };
  await unproven({ head: '0'.repeat(40) }, /HEAD/u);
  await unproven({ tree: 'x' }, /tree/u);
  await unproven({ exit: 1 }, /exit/u);
  await unproven({ ref: undefined }, /ref/u);
  await unproven({ by: 'agent' }, /host:<name>/u);
  assert.equal((await readSteps(folder)).some(({ step }) => step === 'verified'), false, 'a refusal writes nothing');

  const verified = await writePassStep(host);
  assert.deepEqual(verified.step.evidence, { head: commit, tree, exit: 0, ref: 'run-1' });
  assert.equal(verified.step.by, 'host:test');
  assert.deepEqual(verified.current, { n: 6, of: 6, name: 'Finish' });
  // An uncommitted edit after verification leaves it stale.
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 9;\n');
  assert.equal((await passStatus(at)).step.n, 5);
});

test('a checkpoint verifies every pass of a verify: end queue but its last', async (t) => {
  const project = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { root, stateDir, at } = project;
  const queue = {
    schema: 'genesis.pass-queue.v1', id: 'q1', request: 'Run a Master pass.', scope: 'whole', verify: 'end',
    items: [
      { pass: 'review', state: 'running', runId: 'review-20261226T000000Z' },
      { pass: 'deslop', state: 'queued', runId: null },
    ],
  };
  await writeQueue(stateDir, queue);
  const review = await openTestRun(project, { pass: 'review', queueId: 'q1' });
  await readAll(root, review.folder);
  await writePassStep({ ...at, step: 'fixed' });
  await writePassStep({ ...at, step: 'reviewed', through: await head(root) });
  const checkpoint = await writePassStep({ ...at, step: 'verified', checkpoint: true });
  assert.deepEqual(checkpoint.step.evidence, { checkpoint: true, head: await head(root) });
  assert.equal(checkpoint.current.n, 6);

  // The queue's last pass verifies for real; so does a run of a verify: each queue, or of none.
  await writeQueue(stateDir, { ...queue, items: [{ ...queue.items[0], state: 'finished' }, { pass: 'deslop', state: 'running', runId: 'deslop-20261226T000000Z' }] });
  const deslop = await openTestRun(project, { pass: 'deslop', queueId: 'q1' });
  await readAll(root, deslop.folder);
  await writePassStep({ ...at, pass: 'deslop', step: 'fixed' });
  await writePassStep({ ...at, pass: 'deslop', step: 'reviewed', through: await head(root) });
  const last = await writePassStep({ ...at, pass: 'deslop', step: 'verified', checkpoint: true }).catch((error) => error);
  assert.equal(last.code, 'PASS_STEP_UNPROVEN');
  assert.match(last.message, /a checkpoint is for every pass of a verify: end queue but its last/u);
  await writeQueue(stateDir, { ...queue, verify: 'each' });
  await assert.rejects(writePassStep({ ...at, pass: 'review', step: 'verified', checkpoint: true }), refused('PASS_STEP_UNPROVEN'));
});

// 26 Dec 2026: a Save mid-run folded the run's start commit and its work into one commit; the review marker names the
// saved version the run grew from as where the review began, never a commit HEAD's history no longer holds.
test('the review marker of a run whose start commit a Save folded away names the version the run grew from', async (t) => {
  const project = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { root, at } = project;
  const base = await head(root);
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  await commitAll(root, 'Before the run');
  const { folder } = await openTestRun(project);
  await readAll(root, folder);
  await writePassStep({ ...at, step: 'fixed' });
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 3;\n');
  await commitAll(root, 'The run\'s work');
  const saved = await save(root, base);
  const reviewed = await writePassStep({ ...at, step: 'reviewed', through: saved });
  assert.deepEqual(reviewed.step.evidence, { through: saved, from: base });
});
