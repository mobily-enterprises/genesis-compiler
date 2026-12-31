import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { abandonPass, finishPass } from '../src/index/pass-finish.js';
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
    schema: 'genesis.pass.v2', runId: `${pass}-20261226T050000Z`, pass, title: 'Deslop', scope, startCommit,
    startedAt: '2026-12-26T05:00:00Z', request: 'Deslop the whole app.', queueId,
  };
  await writeJson(path.join(folder, 'run.json'), run);
  return { run, folder };
}

// Every step but finish on a run of one file with no findings: read and reviewed through HEAD.
async function throughReviewed(folder, root) {
  const head = await git(root, ['rev-parse', 'HEAD']);
  await appendTicks(folder, [{ path: 'src/a.js', at: new Date().toISOString(), by: 'agent', blob: await git(root, ['rev-parse', 'HEAD:src/a.js']) }]);
  await appendStep(folder, 'read', 'agent', { files: 1 });
  await appendStep(folder, 'reviewed', 'agent', { through: head });
}

// The whole Verification, by a host, on the code as it is: only when the person asked for it.
async function verifiedByHost(folder, root) {
  await appendStep(folder, 'verified', 'host:test', { head: await git(root, ['rev-parse', 'HEAD']), tree: await treeHash(root), exit: 0, ref: 'run-1' });
}

const stepsOf = async (folder) => (await readFile(path.join(folder, 'steps.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));

test('finish refuses until every marker holds, at any size, then records the pass and moves the run', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { run, folder } = await openRunOf(stateDir, root);
  const missing = await finishPass(at).catch((error) => error);
  assert.equal(missing.code, 'PASS_STEPS_MISSING');
  assert.equal(missing.refused, true);
  assert.deepEqual(missing.details.missing, ['read', 'reviewed']);
  // A run of one file with no findings still needs every marker.
  await appendTicks(folder, [{ path: 'src/a.js', at: new Date().toISOString(), by: 'agent', blob: 'x' }]);
  await appendStep(folder, 'read', 'agent', { files: 1 });
  assert.deepEqual((await finishPass(at).catch((error) => error)).details.missing, ['reviewed']);
  await throughReviewed(folder, root);

  // An uncommitted edit after the review is refused: the tree is not clean.
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 9;\n');
  const dirty = await finishPass(at).catch((error) => error);
  assert.equal(dirty.code, 'PASS_STEPS_MISSING');
  assert.deepEqual(dirty.details.missing, ['clean-tree']);
  await git(root, ['checkout', '--', 'src/a.js']);

  const head = await git(root, ['rev-parse', 'HEAD']);
  const finished = await finishPass(at);
  assert.equal(finished.recorded, true);
  assert.equal(finished.next, null);
  // 28 Dec 2026 (owner): a pass finishes after its review and focused tests; the whole Verification runs only when the
  // person asks, and the record says honestly which happened.
  assert.equal(await git(root, ['log', '-1', '--format=%s']), `Pass finished: Deslop at ${head.slice(0, 7)} (focused tests only)`);
  assert.equal(finished.recordCommit, await git(root, ['rev-parse', 'HEAD']));
  const record = JSON.parse(await readFile(path.join(root, 'genesis/passes.json'), 'utf8'));
  // 27 Dec 2026: every record names its done commit, the HEAD the pass was verified on, not only the time.
  assert.equal(finished.doneCommit, head);
  assert.deepEqual(record.deslop, { commit: head, lastRun: finished.recordedAt, verified: null, base: run.startCommit });
  assert.deepEqual(await readdir(path.join(stateDir, 'deslop/done')), [run.runId]);
  const last = (await stepsOf(path.join(stateDir, 'deslop/done', run.runId))).at(-1);
  assert.equal(last.step, 'finished');
  assert.deepEqual(last.evidence, { doneCommit: head, recordCommit: finished.recordCommit, at: finished.recordedAt });
  assert.equal((await passStatus(at)).run, null);
});

// 28 Dec 2026 (owner): "The user must be told as soon as the pass is over and be given the chance to make a plan for
// it." Finish answers the lines this run added to later.md, so the host shows them with the finish.
test('finish answers the later.md lines this pass added during its run, and no other', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { folder } = await openRunOf(stateDir, root);
  await throughReviewed(folder, root);
  const later = path.resolve(root, await git(root, ['rev-parse', '--git-path', 'genesis/later.md']));
  await mkdir(path.dirname(later), { recursive: true });
  const ours = '- Rotate the mail key — deferred because only the person holds it — src/a.js:1 (deslop pass, 2026-12-26)';
  await writeFile(later, [
    '- An old item — deferred because it is old — src/a.js:1 (deslop pass, 2026-12-25)',
    ours,
    '- Another pass\'s item — deferred because it is not ours — src/a.js:1 (review pass, 2026-12-26)',
    'Notes the person wrote',
    '',
  ].join('\n'));
  assert.deepEqual((await finishPass(at)).later, [ours]);
});

test('finish answers no later lines when later.md is missing', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { folder } = await openRunOf(stateDir, root);
  await throughReviewed(folder, root);
  assert.deepEqual((await finishPass(at)).later, []);
});

test('a pass verified at its done commit is recorded as verified there; a verification of older code is not', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { folder } = await openRunOf(stateDir, root);
  await throughReviewed(folder, root);
  await verifiedByHost(folder, root);
  const head = await git(root, ['rev-parse', 'HEAD']);
  const finished = await finishPass(at);
  assert.equal(await git(root, ['log', '-1', '--format=%s']), `Pass finished: Deslop at ${head.slice(0, 7)} (verified at ${head.slice(0, 7)})`);
  assert.deepEqual(JSON.parse(await readFile(path.join(root, 'genesis/passes.json'), 'utf8')).deslop, { commit: head, lastRun: finished.recordedAt, verified: head, base: head });

  // Verified, then a later commit reviewed again: the verification no longer covers the finished code.
  const again = await openRunOf(stateDir, root, { pass: 'ui-pass' });
  await verifiedByHost(again.folder, root);
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  await commitAll(root, 'After the verification');
  await throughReviewed(again.folder, root);
  await finishPass({ ...at, pass: 'ui-pass' });
  assert.equal(JSON.parse(await readFile(path.join(root, 'genesis/passes.json'), 'utf8'))['ui-pass'].verified, null);
});

test('a run since a commit the host chose finishes unrecorded', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  await recordProjectPassDone({ projectRoot: root, rootMode: 'directory', passes: ['deslop'], commitRecord: true });
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  const chosen = await commitAll(root, 'Later');
  const recordBefore = await readFile(path.join(root, 'genesis/passes.json'), 'utf8');
  const head = await git(root, ['rev-parse', 'HEAD']);
  const { run, folder } = await openRunOf(stateDir, root, { scope: { kind: 'since', since: chosen } });
  await throughReviewed(folder, root);

  const finished = await finishPass({ ...at, pass: 'deslop' });
  assert.deepEqual(finished, { doneCommit: null, recordCommit: null, recordedAt: null, recorded: false, later: [], next: null });
  assert.equal(await git(root, ['rev-parse', 'HEAD']), head);
  assert.equal(await readFile(path.join(root, 'genesis/passes.json'), 'utf8'), recordBefore);
  assert.deepEqual(await readdir(path.join(stateDir, 'deslop/done')), [run.runId]);
});

test('a run since the pass\'s own record is recorded, and its queue item is marked finished', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  // Recorded earlier, so the finish's record differs from it.
  const { commit } = await recordProjectPassDone({ projectRoot: root, rootMode: 'directory', passes: ['deslop'], commitRecord: true, now: new Date('2026-01-01T00:00:00Z') });
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  await commitAll(root, 'Later');
  const queue = { schema: 'genesis.pass-queue.v1', id: 'q1', request: 'Deslop.', scope: 'since-last', items: [{ pass: 'deslop', state: 'running', runId: 'deslop-20261226T050000Z' }] };
  await writeQueue(stateDir, queue);
  const { folder } = await openRunOf(stateDir, root, { scope: { kind: 'since', since: commit }, queueId: 'q1' });
  await throughReviewed(folder, root);

  const done = await git(root, ['rev-parse', 'HEAD']);
  const finished = await finishPass({ ...at, noNext: true });
  assert.equal(finished.recorded, true);
  // The queue's last pass finished, so the Master pass is recorded right after it.
  assert.equal(finished.recordCommit, await git(root, ['rev-parse', 'HEAD~1']));
  assert.match(await git(root, ['log', '-1', '--format=%s']), /^Pass finished: Master pass at /u);
  assert.deepEqual((await readQueue(stateDir)).items, [{ pass: 'deslop', state: 'finished', runId: 'deslop-20261226T050000Z', doneCommit: done, recordCommit: finished.recordCommit }]);
});

// 26 Dec 2026: Vibe64's Save folded the commit a run since the pass's record started from into one commit with later
// work. The run still counts from the pass's last record, so it is recorded.
test('a run since the pass\'s own record is recorded after a Save folds the commit it started from', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const base = await git(root, ['rev-parse', 'HEAD']);
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  await commitAll(root, 'Done');
  const { commit } = await recordProjectPassDone({ projectRoot: root, rootMode: 'directory', passes: ['deslop'], commitRecord: true, now: new Date('2026-01-01T00:00:00Z') });
  const { folder } = await openRunOf(stateDir, root, { scope: { kind: 'since', since: commit } });
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 3;\n');
  await commitAll(root, 'The run\'s work');
  await save(root, base);
  await throughReviewed(folder, root);
  const finished = await finishPass({ ...at, pass: 'deslop' });
  assert.equal(finished.recorded, true);
  assert.equal(finished.recordCommit, await git(root, ['rev-parse', 'HEAD']));
});

test('abandon needs a pass, a reason and an open run, and moves the run aside without a record', async (t) => {
  const { root, stateDir, at } = await passProject(t);
  await assert.rejects(abandonPass({ ...at, pass: 'deslop', reason: 'none open' }), refused('PASS_NO_RUN'));
  await writeQueue(stateDir, { schema: 'genesis.pass-queue.v1', id: 'q1', request: 'Deslop.', scope: 'whole', items: [{ pass: 'deslop', state: 'running', runId: 'deslop-20261226T050000Z' }] });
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
  await throughReviewed(folder, root);
  await assert.rejects(finishPass(at), refused('PASS_STATE_INVALID'));
  assert.deepEqual(await readdir(elsewhere), []);
  assert.equal((await stepsOf(folder)).at(-1).step, 'reviewed');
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

// 31 Dec 2026: Vibe64 finished a Deslop pass with 14 groups unlanded on branches. Finish holds the run while a branch
// or worktree holds commits made since the run started that HEAD lacks, naming them; older commits never count.
test('finish refuses while a branch holds commits made since the run started that HEAD lacks', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  await git(root, ['branch', 'old']);
  await git(root, ['switch', '-q', 'old']);
  await git(root, ['commit', '-q', '--allow-empty', '-m', 'Before the run'], { GIT_COMMITTER_DATE: '2026-12-25T00:00:00Z' });
  await git(root, ['switch', '-q', '-']);
  const { folder } = await openRunOf(stateDir, root);
  await git(root, ['switch', '-q', '-c', 'side']);
  await writeFile(path.join(root, 'src/b.js'), 'export const b = 2;\n');
  await commitAll(root, 'Unlanded work');
  await git(root, ['switch', '-q', '-']);
  await throughReviewed(folder, root);

  const unlanded = await finishPass(at).catch((error) => error);
  assert.equal(unlanded.code, 'PASS_WORK_UNLANDED');
  assert.equal(unlanded.refused, true);
  assert.match(unlanded.message, /side holds 1 commits/u);
  assert.deepEqual(unlanded.details.unlanded, [{ ref: 'side', commits: 1 }]);
  assert.equal((await passStatus(at)).run.pass, 'deslop');
  await assert.rejects(readFile(path.join(root, 'genesis/passes.json')), { code: 'ENOENT' });

  await git(root, ['merge', '-q', '--no-edit', 'side']);
  await throughReviewed(folder, root);
  assert.equal((await finishPass(at)).recorded, true);
});

// 31 Dec 2026 (review): finish counted the commits of every local branch, one Git call each, so a project with 40
// branches paid 40 calls. Branches HEAD already holds are left out in the query: the calls follow the unmerged ones.
test('finish counts commits only on branches HEAD lacks: the Git calls do not grow with merged branches', { skip: process.platform === 'win32' && 'the recording git is a shell script' }, async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { folder } = await openRunOf(stateDir, root);
  await git(root, ['switch', '-q', '-c', 'side']);
  await commitAll(root, 'Unlanded work');
  await git(root, ['switch', '-q', '-']);
  await throughReviewed(folder, root);

  const bin = await mkdtemp(path.join(os.tmpdir(), 'genesis-finish-bin-'));
  t.after(() => rm(bin, { recursive: true, force: true }));
  const trace = path.join(bin, 'trace');
  const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;
  const realGit = await new Promise((resolve, reject) => execFile('sh', ['-c', 'command -v git'], (error, stdout) => (error ? reject(error) : resolve(stdout.trim()))));
  await writeFile(path.join(bin, 'git'), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${quote(trace)}\nexec ${quote(realGit)} "$@"\n`);
  await chmod(path.join(bin, 'git'), 0o755);
  const head = await git(root, ['rev-parse', 'HEAD']);
  const counts = async (merged) => {
    const updates = Array.from({ length: merged }, (_, n) => `create refs/heads/merged-${merged}-${n} ${head}\n`).join('');
    await new Promise((resolve, reject) => execFile('git', ['update-ref', '--stdin'], { cwd: root }, (error) => (error ? reject(error) : resolve())).stdin.end(updates));
    await writeFile(trace, '');
    const saved = process.env.PATH;
    process.env.PATH = `${bin}${path.delimiter}${saved}`;
    try {
      assert.equal((await finishPass(at).catch((error) => error)).code, 'PASS_WORK_UNLANDED');
    } finally {
      process.env.PATH = saved;
    }
    return (await readFile(trace, 'utf8')).split('\n').filter((line) => / rev-list --count /u.test(line)).length;
  };
  const few = await counts(2);
  assert.equal(few, 1);
  assert.equal(await counts(30), few);
});

test('finish refuses while a detached worktree holds commits made since the run started that HEAD lacks', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { folder } = await openRunOf(stateDir, root);
  const outside = await mkdtemp(path.join(os.tmpdir(), 'genesis-worktree-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const tree = path.join(outside, 'helper');
  await git(root, ['worktree', 'add', '-q', '--detach', tree, 'HEAD']);
  await writeFile(path.join(tree, 'src/c.js'), 'export const c = 3;\n');
  await commitAll(tree, 'A helper\'s unlanded work');
  await throughReviewed(folder, root);

  const unlanded = await finishPass(at).catch((error) => error);
  assert.equal(unlanded.code, 'PASS_WORK_UNLANDED');
  assert.deepEqual(unlanded.details.unlanded, [{ ref: await realpath(tree), commits: 1 }]);
  await git(root, ['worktree', 'remove', '--force', tree]);
  assert.equal((await finishPass(at)).recorded, true);
});

