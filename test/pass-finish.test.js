import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { applyBreak } from '../src/index/breaks.js';
import { abandonPass, finishPass } from '../src/index/pass-finish.js';
import { writePassStep } from '../src/index/pass-steps.js';
import { recordProjectPassDone } from '../src/index/pass-record.js';
import {
  appendLedger, appendStep, appendTicks, passStatus, readQueue, runFolder, treeHash, writeJson, writeQueue,
} from '../src/index/pass-state.js';
import { commitAll, git, passProject, refused, save } from './pass-helpers.js';

// An open run of `pass` over src/a.js, as start leaves it: run.json last, src/a.js unread and the started marker.
async function openRunOf(stateDir, root, { pass = 'deslop', scope = { kind: 'whole' }, queueId = null } = {}) {
  const folder = runFolder(stateDir, pass);
  await mkdir(folder, { recursive: true });
  await appendLedger(folder, [{ path: 'src/a.js', state: 'unread', info: '' }]);
  const startCommit = await git(root, ['rev-parse', 'HEAD']);
  await appendStep(folder, 'started', 'agent', { scope, startCommit });
  const run = {
    schema: 'genesis.pass.v1', runId: `${pass}-20261226T050000Z`, pass, title: 'Deslop', scope, startCommit,
    startedAt: '2026-12-26T05:00:00Z', request: 'Deslop the whole app.', queueId,
  };
  await writeJson(path.join(folder, 'run.json'), run);
  return { run, folder };
}

// Every step but finish on a run of one file with no findings, the verification by a host on the code as it is.
async function throughVerified(folder, root) {
  const head = await git(root, ['rev-parse', 'HEAD']);
  await appendTicks(folder, [{ path: 'src/a.js', at: new Date().toISOString(), by: 'agent', blob: await git(root, ['rev-parse', 'HEAD:src/a.js']) }]);
  await appendStep(folder, 'read', 'agent', { files: 1 });
  await appendStep(folder, 'fixed', 'agent');
  await appendStep(folder, 'reviewed', 'agent', { through: head });
  await appendStep(folder, 'verified', 'host:test', { head, tree: await treeHash(root), exit: 0, ref: 'run-1' });
}

const stepsOf = async (folder) => (await readFile(path.join(folder, 'steps.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));

test('finish refuses until every marker holds, at any size, then records the pass and moves the run', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { run, folder } = await openRunOf(stateDir, root);
  const missing = await finishPass(at).catch((error) => error);
  assert.equal(missing.code, 'PASS_STEPS_MISSING');
  assert.equal(missing.refused, true);
  assert.deepEqual(missing.details.missing, ['read', 'fixed', 'reviewed', 'verified']);
  // A run of one file with no findings still needs every marker.
  await appendTicks(folder, [{ path: 'src/a.js', at: new Date().toISOString(), by: 'agent', blob: 'x' }]);
  await appendStep(folder, 'read', 'agent', { files: 1 });
  assert.deepEqual((await finishPass(at).catch((error) => error)).details.missing, ['fixed', 'reviewed', 'verified']);
  await throughVerified(folder, root);

  // An uncommitted edit after verification is refused: the tree is not clean and not the one verified.
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 9;\n');
  const dirty = await finishPass(at).catch((error) => error);
  assert.equal(dirty.code, 'PASS_STEPS_MISSING');
  assert.deepEqual(dirty.details.missing, ['verified', 'clean-tree']);
  await git(root, ['checkout', '--', 'src/a.js']);

  const head = await git(root, ['rev-parse', 'HEAD']);
  const finished = await finishPass(at);
  assert.equal(finished.recorded, true);
  assert.equal(finished.next, null);
  assert.equal(await git(root, ['log', '-1', '--format=%s']), `Pass finished: Deslop at ${head.slice(0, 7)}`);
  assert.equal(finished.recordCommit, await git(root, ['rev-parse', 'HEAD']));
  const record = JSON.parse(await readFile(path.join(root, 'genesis/passes.json'), 'utf8'));
  // 27 Dec 2026: every record names its done commit, the HEAD the pass was verified on, not only the time.
  assert.equal(finished.doneCommit, head);
  assert.deepEqual(record.deslop, { commit: head, lastRun: finished.recordedAt });
  assert.deepEqual(await readdir(path.join(stateDir, 'deslop/done')), [run.runId]);
  const last = (await stepsOf(path.join(stateDir, 'deslop/done', run.runId))).at(-1);
  assert.equal(last.step, 'finished');
  assert.deepEqual(last.evidence, { doneCommit: head, recordCommit: finished.recordCommit, at: finished.recordedAt });
  assert.equal((await passStatus(at)).run, null);
});

test('a ledger written before fix kinds and per-test proofs still reads and finishes', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { folder } = await openRunOf(stateDir, root);
  const head = await git(root, ['rev-parse', 'HEAD']);
  // Findings as a run wrote them before kinds: no kind, and a proof of exits and references alone.
  const old = [
    { n: 1, summary: 'a is wrong', files: ['src/a.js'], tests: ['test/a.test.js'], state: 'open' },
    { n: 1, summary: 'a is wrong', files: ['src/a.js'], tests: ['test/a.test.js'], state: 'proven',
      proof: { commit: head, red: { exit: 1, ref: 'r' }, green: { exit: 0, ref: 'g' }, by: 'host:test' } },
    { n: 2, summary: 'not one', files: [], tests: ['test/b.test.js'], state: 'dismissed', reason: 'not wrong' },
  ];
  await writeFile(path.join(folder, 'findings.jsonl'), `${old.map((line) => JSON.stringify(line)).join('\n')}\n`);
  await appendTicks(folder, [{ path: 'src/a.js', at: new Date().toISOString(), by: 'agent', blob: await git(root, ['rev-parse', 'HEAD:src/a.js']) }]);
  await appendStep(folder, 'read', 'agent', { files: 1 });
  const fixed = await writePassStep({ ...at, step: 'fixed' });
  assert.deepEqual(fixed.step.evidence, { findings: 2, proven: 1, dismissed: 1 });
  assert.deepEqual((await passStatus(at)).findings.map(({ state }) => state), ['proven', 'dismissed']);
  await appendStep(folder, 'reviewed', 'agent', { through: head });
  await appendStep(folder, 'verified', 'host:test', { head, tree: await treeHash(root), exit: 0, ref: 'run-1' });
  assert.equal((await finishPass(at)).recorded, true);
});

test('an applied break refuses finish and changes nothing', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { folder } = await openRunOf(stateDir, root);
  await throughVerified(folder, root);
  await applyBreak({ projectRoot: root, rootMode: 'directory', pass: 'deslop', id: 'a-one', file: 'src/a.js', find: 'a = 1', replace: 'a = 2' });
  const error = await finishPass(at).catch((caught) => caught);
  assert.equal(error.code, 'PASS_STEPS_MISSING');
  assert.ok(error.details.missing.includes('breaks'));
  assert.ok((await readFile(path.join(folder, 'run.json'), 'utf8')).length > 0);
  assert.equal((await stepsOf(folder)).at(-1).step, 'verified');
});

test('a run since a commit the host chose finishes unrecorded', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const first = await git(root, ['rev-parse', 'HEAD']);
  await recordProjectPassDone({ projectRoot: root, rootMode: 'directory', passes: ['deslop'], commitRecord: true });
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  await commitAll(root, 'Later');
  const recordBefore = await readFile(path.join(root, 'genesis/passes.json'), 'utf8');
  const head = await git(root, ['rev-parse', 'HEAD']);
  const { run, folder } = await openRunOf(stateDir, root, { scope: { kind: 'since', since: first } });
  await throughVerified(folder, root);

  const finished = await finishPass({ ...at, pass: 'deslop' });
  assert.deepEqual(finished, { doneCommit: null, recordCommit: null, recordedAt: null, recorded: false, next: null });
  assert.equal(await git(root, ['rev-parse', 'HEAD']), head);
  assert.equal(await readFile(path.join(root, 'genesis/passes.json'), 'utf8'), recordBefore);
  assert.deepEqual(await readdir(path.join(stateDir, 'deslop/done')), [run.runId]);
});

test('a run since the pass\'s own record is recorded, and its queue item is marked finished', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  // Recorded earlier, so the finish's record differs from it.
  const { committed } = await recordProjectPassDone({ projectRoot: root, rootMode: 'directory', passes: ['deslop'], commitRecord: true, now: new Date('2026-01-01T00:00:00Z') });
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  await commitAll(root, 'Later');
  const queue = { schema: 'genesis.pass-queue.v1', id: 'q1', request: 'Deslop.', scope: 'since-last', verify: 'each', items: [{ pass: 'deslop', state: 'running', runId: 'deslop-20261226T050000Z' }] };
  await writeQueue(stateDir, queue);
  const { folder } = await openRunOf(stateDir, root, { scope: { kind: 'since', since: committed }, queueId: 'q1' });
  await throughVerified(folder, root);

  const done = await git(root, ['rev-parse', 'HEAD']);
  const finished = await finishPass({ ...at, noNext: true });
  assert.equal(finished.recorded, true);
  assert.equal(finished.recordCommit, await git(root, ['rev-parse', 'HEAD']));
  assert.deepEqual((await readQueue(stateDir)).items, [{ pass: 'deslop', state: 'finished', runId: 'deslop-20261226T050000Z', doneCommit: done, recordCommit: finished.recordCommit }]);
});

// 26 Dec 2026: Vibe64's Save folded the commit a run since the pass's record started from into one commit with later
// work. The run still counts from the pass's last record, the entry that commit carried, so it is recorded.
test('a run since the pass\'s own record is recorded after a Save folds the commit it started from', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const base = await git(root, ['rev-parse', 'HEAD']);
  const { committed } = await recordProjectPassDone({ projectRoot: root, rootMode: 'directory', passes: ['deslop'], commitRecord: true, now: new Date('2026-01-01T00:00:00Z') });
  const { folder } = await openRunOf(stateDir, root, { scope: { kind: 'since', since: committed } });
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  await commitAll(root, 'The run\'s work');
  await save(root, base);
  await throughVerified(folder, root);
  const finished = await finishPass({ ...at, pass: 'deslop' });
  assert.equal(finished.recorded, true);
  assert.equal(finished.recordCommit, await git(root, ['rev-parse', 'HEAD']));
});

test('abandon needs a pass, a reason and an open run, and moves the run aside without a record', async (t) => {
  const { root, stateDir, at } = await passProject(t);
  await assert.rejects(abandonPass({ ...at, pass: 'deslop', reason: 'none open' }), refused('PASS_NO_RUN'));
  await writeQueue(stateDir, { schema: 'genesis.pass-queue.v1', id: 'q1', request: 'Deslop.', scope: 'whole', verify: 'each', items: [{ pass: 'deslop', state: 'running', runId: 'deslop-20261226T050000Z' }] });
  const { run } = await openRunOf(stateDir, root, { queueId: 'q1' });
  await assert.rejects(abandonPass({ ...at, pass: 'deslop' }), refused('PASS_REASON_REQUIRED'));
  await assert.rejects(abandonPass({ ...at, reason: 'wrong scope' }), refused('PASS_REASON_REQUIRED'));
  await abandonPass({ ...at, pass: 'deslop', reason: 'wrong scope' });
  assert.deepEqual(await readdir(path.join(stateDir, 'deslop/done')), [run.runId]);
  const last = (await stepsOf(path.join(stateDir, 'deslop/done', run.runId))).at(-1);
  assert.equal(last.step, 'abandoned');
  assert.deepEqual(last.evidence, { reason: 'wrong scope' });
  assert.equal((await readQueue(stateDir)).items[0].state, 'abandoned');
  await assert.rejects(readFile(path.join(root, 'genesis/passes.json')), { code: 'ENOENT' });
  assert.equal((await passStatus(at)).run, null);
});

test('a run.json naming another pass, or an id start never writes, is refused before anything moves', async (t) => {
  const { root, stateDir, at } = await passProject(t);
  const { run, folder } = await openRunOf(stateDir, root);
  for (const changed of [{ pass: 'review' }, { pass: 'nonsense' }, { runId: '../../../outside' }, { runId: 'deslop-x' }, { runId: 7 }, { runId: 'review-20261226T050000Z' }]) {
    await writeJson(path.join(folder, 'run.json'), { ...run, ...changed });
    await assert.rejects(abandonPass({ ...at, pass: 'deslop', reason: 'Testing.' }), refused('PASS_STATE_INVALID'), JSON.stringify(changed));
    await assert.rejects(passStatus(at), refused('PASS_STATE_INVALID'), JSON.stringify(changed));
  }
  assert.deepEqual(await readdir(stateDir), ['deslop']);
  assert.deepEqual(await readdir(path.join(stateDir, 'deslop')), ['run']);
  // A folder no pass of this Genesis has, holding a run, is refused too.
  await mkdir(runFolder(stateDir, 'nonsense'), { recursive: true });
  await writeJson(path.join(runFolder(stateDir, 'nonsense'), 'run.json'), { ...run, pass: 'nonsense', runId: 'nonsense-20261226T050000Z' });
  await writeJson(path.join(folder, 'run.json'), run);
  await assert.rejects(passStatus(at), refused('PASS_STATE_INVALID'));
});

test('finish and abandon refuse a done folder that is a link, moving nothing where it points', async (t) => {
  const { root, stateDir, at } = await passProject(t);
  const { folder } = await openRunOf(stateDir, root);
  const elsewhere = await mkdtemp(path.join(os.tmpdir(), 'genesis-elsewhere-'));
  t.after(() => rm(elsewhere, { recursive: true, force: true }));
  await symlink(elsewhere, path.join(stateDir, 'deslop/done'));
  await assert.rejects(abandonPass({ ...at, pass: 'deslop', reason: 'wrong scope' }), refused('PASS_STATE_INVALID'));
  await throughVerified(folder, root);
  await assert.rejects(finishPass(at), refused('PASS_STATE_INVALID'));
  assert.deepEqual(await readdir(elsewhere), []);
  assert.equal((await stepsOf(folder)).at(-1).step, 'verified');
});

// 27 Dec 2026: run ids name their start to the second, so a second run of a pass started in the same second as one
// already in done/ failed its move there with ENOTEMPTY. Each run keeps a folder of its own.
test('two runs of a pass with the same id each keep their own done folder', async (t) => {
  const { root, stateDir, at } = await passProject(t);
  const { run } = await openRunOf(stateDir, root);
  await abandonPass({ ...at, pass: 'deslop', reason: 'first' });
  await openRunOf(stateDir, root);
  await abandonPass({ ...at, pass: 'deslop', reason: 'second' });
  const done = (await readdir(path.join(stateDir, 'deslop/done'))).sort();
  assert.deepEqual(done, [run.runId, `${run.runId}-2`]);
  const reasons = await Promise.all(done.map(async (name) => (await stepsOf(path.join(stateDir, 'deslop/done', name))).at(-1).evidence.reason));
  assert.deepEqual(reasons, ['first', 'second']);
});
