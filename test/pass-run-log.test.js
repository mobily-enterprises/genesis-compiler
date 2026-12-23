import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { inspectPassRun, logPassRunEvent, PASS_RUN_SCHEMA } from '../src/index.js';
import { runCliInProcess, testProject } from './helpers.js';

const exec = promisify(execFile);
const git = async (root, args) => (await exec('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root })).stdout.trim();
const commit = async (root, file, text, message) => {
  await writeFile(path.join(root, file), text);
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', message]);
  return git(root, ['rev-parse', 'HEAD']);
};

const RUN_STATES = ['running', 'waiting-for-person', 'stopped', 'finished'];
const PASS_STATES = ['to-do', 'running', 'catching-up', 'settled', 'questions', 'skipped'];
const isCommit = (value) => value === null || (/^[0-9a-f]{40,64}$/u.test(value.id) && value.id.startsWith(value.short));
const isTime = (value) => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/u.test(value);

// The documented schema, checked the way a host reading the status file would rely on it.
function assertStatus(status) {
  assert.equal(status.schema, PASS_RUN_SCHEMA);
  assert.ok(RUN_STATES.includes(status.state), status.state);
  assert.ok(isTime(status.startedAt) && isTime(status.updatedAt));
  assert.ok(isCommit(status.startCommit) && isCommit(status.headCommit));
  assert.ok(status.step === null || (typeof status.step.pass === 'string' && ['full', 'since', 'catch-up'].includes(status.step.kind)));
  for (const key of ['passes', 'catchUps', 'bounces', 'changes']) assert.ok(Array.isArray(status[key]), key);
  for (const pass of status.passes) {
    assert.ok(PASS_STATES.includes(pass.state), pass.state);
    assert.ok(isCommit(pass.recordedCommit) && isCommit(pass.seenThrough));
    assert.ok(pass.behindBy === null || (Number.isInteger(pass.behindBy.commits) && Number.isInteger(pass.behindBy.lines)));
    for (const run of pass.runs) assert.ok(['full', 'since', 'catch-up'].includes(run.kind) && isCommit(run.from) && isCommit(run.to));
  }
  for (const change of status.changes) assert.ok(isCommit(change.commit) && Array.isArray(change.files));
}

// 18 Dec 2026: a host needs to show a Master pass live (what each pass changed, where it stands, which pass catches up
// on what) without parsing the Markdown ledger. Every step is one event line; the status is folded from the events.
test('a pass run logs one event line per step and keeps a status a host reads, in its documented schema', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': 'a\n', 'src/b.js': 'b\n' } });
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', 'Start']);
  const start = await git(root, ['rev-parse', 'HEAD']);
  const events = async () => (await readFile(path.join(root, '.git/genesis/passes/master-pass.events.jsonl'), 'utf8')).split('\n').filter(Boolean);
  const log = async (event) => {
    const before = event.kind === 'start' ? 0 : (await events()).length;
    const { status } = await logPassRunEvent({ projectRoot: root, run: 'master-pass', event });
    assert.equal((await events()).length, before + 1, event.kind);
    const written = await inspectPassRun({ projectRoot: root });
    assertStatus(written);
    return written;
  };

  await log({ kind: 'start', request: 'Master pass the whole app.', startCommit: start, passes: ['review', 'security-pass', 'deslop'], recorded: { review: start } });
  await log({ kind: 'pass-start', pass: 'review', runKind: 'full', from: start });
  await log({ kind: 'item-done', pass: 'review', item: 'Part 1: src' });
  const reviewFix = await commit(root, 'src/a.js', 'a reviewed\n', 'Review fix');
  await log({ kind: 'fix', pass: 'review', commit: reviewFix, subject: 'Review fix', files: [{ path: 'src/a.js', added: 1, removed: 1 }] });
  await log({ kind: 'pass-end', pass: 'review', runKind: 'full', to: reviewFix, itemsTotal: 1, itemsDone: 1, tests: { ran: 3, passed: 3, failed: 0 } });
  await log({ kind: 'settled', pass: 'review', seenThrough: reviewFix });
  await log({ kind: 'pass-start', pass: 'security-pass', runKind: 'full', from: start });
  await log({ kind: 'settled', pass: 'security-pass', seenThrough: reviewFix });

  // Deslop changes code the review cares about: the review catches up on exactly that diff, from its seen-through commit.
  await log({ kind: 'pass-start', pass: 'deslop', runKind: 'full', from: start });
  const deslopFix = await commit(root, 'src/a.js', 'a tidied\n', 'Deslop tidy');
  await log({ kind: 'fix', pass: 'deslop', commit: deslopFix, subject: 'Deslop tidy', files: [{ path: 'src/a.js', added: 1, removed: 1 }] });
  let status = await log({ kind: 'settled', pass: 'deslop', seenThrough: deslopFix });
  assert.deepEqual(status.passes.find(({ id }) => id === 'review').behindBy, { commits: 1, lines: 2 });
  await log({ kind: 'catch-up-start', after: 'deslop', round: 1, passes: ['review', 'security-pass'] });
  status = await log({ kind: 'pass-start', pass: 'review', runKind: 'catch-up', from: reviewFix, round: 1 });
  assert.deepEqual(status.step, { pass: 'review', kind: 'catch-up', round: 1 });
  assert.equal(status.passes.find(({ id }) => id === 'review').runs.at(-1).from.id, reviewFix);
  await log({ kind: 'pass-end', pass: 'review', runKind: 'catch-up', to: deslopFix, itemsTotal: 1, itemsDone: 1 });
  await log({ kind: 'settled', pass: 'review', seenThrough: deslopFix });
  await log({ kind: 'settled', pass: 'security-pass', seenThrough: deslopFix });
  status = await log({ kind: 'catch-up-end', after: 'deslop', round: 1, changed: false });
  assert.deepEqual(status.catchUps.map(({ after, round, passes, changed }) => ({ after, round, passes, changed })),
    [{ after: 'deslop', round: 1, passes: ['review', 'security-pass'], changed: false }]);
  assert.ok(status.passes.every(({ state, seenThrough, behindBy }) => state === 'settled' && seenThrough.id === deslopFix && behindBy.commits === 0));
  assert.deepEqual(status.changes.map(({ pass, subject }) => [pass, subject]), [['review', 'Review fix'], ['deslop', 'Deslop tidy']]);
  assert.equal(status.passes[0].recordedCommit.id, start);

  // A bounce waits for the person, naming both passes and the lines; a stop ends the run.
  status = await log({ kind: 'bounce', passes: ['security-pass', 'deslop'], files: [{ path: 'src/a.js', lines: [1] }], question: 'Keep the check Deslop removes?' });
  assert.equal(status.state, 'waiting-for-person');
  assert.deepEqual(status.bounces[0].passes, ['security-pass', 'deslop']);
  status = await log({ kind: 'end', state: 'stopped' });
  assert.equal(status.state, 'stopped');

  // An invalid event changes neither file.
  const statusText = await readFile(path.join(root, '.git/genesis/passes/master-pass.json'), 'utf8');
  const lines = (await events()).length;
  for (const event of [{ kind: 'settled', pass: 'review' }, { kind: 'nonsense' }, { kind: 'settled', pass: 'review', seenThrough: start, extra: 1 },
    { kind: 'settled', pass: 'review', seenThrough: 'deadbeefdeadbeef' }, { kind: 'settled', pass: 'ux-pass', seenThrough: start }]) {
    await assert.rejects(logPassRunEvent({ projectRoot: root, run: 'master-pass', event }), { code: 'PASS_RUN_EVENT_INVALID' }, JSON.stringify(event));
  }
  assert.equal((await events()).length, lines);
  assert.equal(await readFile(path.join(root, '.git/genesis/passes/master-pass.json'), 'utf8'), statusText);
  // Neither file is ever committed: they live in Git's own directory.
  assert.equal(await git(root, ['status', '--porcelain']), '');

  // A host reads the same status through the command line.
  const cli = await runCliInProcess(['inspect', 'run', '--project-root', root, '--json']);
  assert.equal(cli.code, 0, cli.stderr);
  const read = JSON.parse(cli.stdout);
  assert.equal(read.inspection, 'run');
  assert.equal(read.state, 'stopped');
  const logged = await runCliInProcess(['passes', 'log', 'review', JSON.stringify({ kind: 'start', request: 'Review the whole app deeply.', startCommit: start, passes: ['review'] }), '--project-root', root]);
  assert.equal(logged.code, 0, logged.stderr);
  assert.equal((await inspectPassRun({ projectRoot: root, run: 'review' })).passes[0].id, 'review');
  assert.deepEqual(await inspectPassRun({ projectRoot: root, run: 'data-pass' }), { schema: PASS_RUN_SCHEMA, run: 'data-pass', state: 'none', checklist: null });
});

// 20 Dec 2026: a host showing a Master pass had to read each pass's checklist file itself to show its progress. The
// run's status now carries each pass's checklist, read from that file, which stays the source.
test('inspect run gives each pass\'s checklist items and counts, read from its checklist file', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': 'a\n' } });
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', 'Start']);
  const start = await git(root, ['rev-parse', 'HEAD']);
  const folder = path.join(root, '.git/genesis/passes');
  await logPassRunEvent({ projectRoot: root, run: 'master-pass', event: { kind: 'start', request: 'Master pass the whole app.', startCommit: start, passes: ['review', 'deslop'] } });
  await writeFile(path.join(folder, 'review.md'), [
    'Deep run: Review the whole app deeply.', '', 'Starts at abc1234.', '',
    '- [x] Part 1: config, scripts and docs', '  Files: `docs/`',
    '- [~] Part 2a: server: processing lots', '  Files: `src/`',
    '- [ ] The cross-subsystem item', '',
  ].join('\n'));
  const status = await inspectPassRun({ projectRoot: root });
  // 21 Dec 2026: between catch-up rounds a pass's checklist file still held the last round's ticks, and a page read
  // "11 of 11" for a catch-up not yet started. The checklist carries its `Deep run:` request, so a host matches it to
  // the run going on now.
  assert.deepEqual(status.passes.find(({ id }) => id === 'review').checklist, {
    request: 'Review the whole app deeply.',
    items: [
      { text: 'Part 1: config, scripts and docs', mark: 'done', done: true },
      { text: 'Part 2a: server: processing lots', mark: 'built', done: false },
      { text: 'The cross-subsystem item', mark: 'to-do', done: false },
    ],
    done: 1,
    total: 3,
  });
  // A checklist file without its `Deep run:` line names no request.
  await writeFile(path.join(folder, 'data-pass.md'), '- [x] Part 1\n');
  assert.equal((await inspectPassRun({ projectRoot: root, run: 'data-pass' })).checklist.request, null);
  // A pass with no checklist file, such as one whose checklist is the host's own plan, has none.
  assert.equal(status.passes.find(({ id }) => id === 'deslop').checklist, null);
  // A single pass's run gives its checklist too, logged or not.
  assert.equal((await inspectPassRun({ projectRoot: root, run: 'review' })).checklist.total, 3);
  const cli = JSON.parse((await runCliInProcess(['inspect', 'run', '--project-root', root, '--json'])).stdout);
  assert.equal(cli.passes[0].checklist.done, 1);
});

// 20 Dec 2026: a running pass's item total arrived only with its end, so a page showed "0 of ?" for every run in
// progress. pass-start may carry it, and items-total sets or changes it mid-run.
test('a running pass reports its item total as soon as its checklist exists', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': 'a\n' } });
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', 'Start']);
  const start = await git(root, ['rev-parse', 'HEAD']);
  const log = (event) => logPassRunEvent({ projectRoot: root, run: 'master-pass', event });
  await log({ kind: 'start', request: 'Master pass the whole app.', startCommit: start, passes: ['review', 'deslop'] });
  let { status } = await log({ kind: 'pass-start', pass: 'review', runKind: 'full', from: start, itemsTotal: 5 });
  assert.deepEqual([status.passes[0].runs[0].itemsDone, status.passes[0].runs[0].itemsTotal], [0, 5]);
  await log({ kind: 'items-total', pass: 'review', itemsTotal: 7 });
  ({ status } = await log({ kind: 'item-done', pass: 'review', item: 'Part 1' }));
  assert.deepEqual([status.passes[0].runs[0].itemsDone, status.passes[0].runs[0].itemsTotal, status.passes[0].runs[0].endedAt], [1, 7, null]);
  await assert.rejects(log({ kind: 'items-total', pass: 'deslop', itemsTotal: 3 }), { code: 'PASS_RUN_EVENT_INVALID' });
});

// 20 Dec 2026: with two catch-ups running at once the status kept one `step`, so a page read the run as being on the
// wrong pass; and "settled" undercounted passes whose own run was done, while `behindBy` went stale between events.
test('a catch-up round shows each pass\'s state, several runs at once, a plain current line and honest counts', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': 'a\n' } });
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', 'Start']);
  const start = await git(root, ['rev-parse', 'HEAD']);
  const log = async (event) => (await logPassRunEvent({ projectRoot: root, run: 'master-pass', event })).status;
  await log({ kind: 'start', request: 'Master pass the whole app.', startCommit: start, passes: ['review', 'test-pass', 'data-pass'] });
  for (const pass of ['review', 'test-pass', 'data-pass']) {
    await log({ kind: 'pass-start', pass, runKind: 'full', from: start, itemsTotal: 2 });
    await log({ kind: 'pass-end', pass, runKind: 'full', to: start, itemsTotal: 2, itemsDone: 2 });
    await log({ kind: 'settled', pass, seenThrough: start });
  }
  const later = await commit(root, 'src/a.js', 'a changed\n', 'Data change');
  await log({ kind: 'catch-up-start', after: 'data-pass', round: 1, passes: ['review', 'test-pass', 'data-pass'] });
  await log({ kind: 'pass-start', pass: 'review', runKind: 'catch-up', from: start, round: 1, itemsTotal: 4 });
  let status = await log({ kind: 'pass-start', pass: 'test-pass', runKind: 'catch-up', from: start, round: 1 });
  await log({ kind: 'item-done', pass: 'review', item: 'src/a.js:1-1' });
  status = await inspectPassRun({ projectRoot: root });
  assert.deepEqual(status.running.map(({ pass, kind }) => [pass, kind]), [['review', 'catch-up'], ['test-pass', 'catch-up']]);
  assert.deepEqual(status.catchUps[0].entries.map(({ pass, state, itemsDone, itemsTotal }) => [pass, state, itemsDone, itemsTotal]),
    [['review', 'running', 1, 4], ['test-pass', 'running', 0, null], ['data-pass', 'waiting', 0, null]]);
  assert.equal(status.current, 'catch-up round 1 after Data pass: 0 of 3 catch-ups done');
  assert.deepEqual(status.step, { pass: 'test-pass', kind: 'catch-up', round: 1 });
  await log({ kind: 'settled', pass: 'review', seenThrough: later });
  status = await inspectPassRun({ projectRoot: root });
  assert.equal(status.current, 'catch-up round 1 after Data pass: 1 of 3 catch-ups done');
  // Every pass's own run is done, one is settled at HEAD; behindBy is measured against HEAD whenever it is read.
  assert.deepEqual(status.counts, { passes: 3, fullRunDone: 3, settledAtHead: 1 });
  assert.equal(status.passes.find(({ id }) => id === 'data-pass').behindBy.commits, 1);
  await commit(root, 'src/a.js', 'a changed again\n', 'Another change');
  status = await inspectPassRun({ projectRoot: root });
  assert.equal(status.passes.find(({ id }) => id === 'data-pass').behindBy.commits, 2);
  assert.equal(status.counts.settledAtHead, 0);
  // Between catch-up rounds, a full run reads as its place among the passes.
  await log({ kind: 'catch-up-end', after: 'data-pass', round: 1, changed: true });
  for (const pass of ['test-pass', 'data-pass']) await log({ kind: 'settled', pass, seenThrough: later });
  status = await log({ kind: 'pass-start', pass: 'data-pass', runKind: 'since', from: later, itemsTotal: 5 });
  assert.equal(status.current, 'pass 3 of 3: Data pass, 0 of 5 items');
});

// 23 Dec 2026: a pass's full run ended while its catch-up run was open, and `pass-end` closed the pass's latest run
// whatever its kind, so the catch-up took the full run's end, the full run stayed open, and the page data was patched
// by hand. A pass-end ends the open run of the kind it names, and is refused when the pass has no such run open.
test('pass-end ends the open run of the kind it names, and is refused when none is open', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': 'a\n' } });
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', 'Start']);
  const start = await git(root, ['rev-parse', 'HEAD']);
  const log = async (event) => (await logPassRunEvent({ projectRoot: root, run: 'master-pass', event })).status;
  const end = (runKind, itemsTotal) => ({ kind: 'pass-end', pass: 'review', runKind, to: start, itemsTotal, itemsDone: itemsTotal });
  await log({ kind: 'start', request: 'Master pass the whole app.', startCommit: start, passes: ['review', 'deslop'] });
  await log({ kind: 'pass-start', pass: 'review', runKind: 'full', from: start, itemsTotal: 4 });
  await log({ kind: 'pass-start', pass: 'review', runKind: 'catch-up', from: start, round: 1, itemsTotal: 2 });

  let status = await log(end('full', 4));
  const [full, catchUp] = status.passes[0].runs;
  assert.deepEqual([full.kind, full.endedAt !== null, full.itemsDone], ['full', true, 4]);
  assert.deepEqual([catchUp.kind, catchUp.endedAt, catchUp.itemsTotal], ['catch-up', null, 2]);
  assert.deepEqual(status.running, [{ pass: 'review', kind: 'catch-up', round: 1 }]);

  // No full run is open any more, no since run ever was, and Deslop has not started: each end is refused, plainly.
  const events = path.join(root, '.git/genesis/passes/master-pass.events.jsonl');
  const before = await readFile(events, 'utf8');
  for (const [event, message] of [
    [end('full', 4), /^review has no full run open to end; its open run is its catch-up run\./u],
    [end('since', 4), /^review has no since run open to end; its open run is its catch-up run\./u],
    [{ ...end('full', 1), pass: 'deslop' }, /^deslop has no full run open to end; it has no open run\./u],
  ]) {
    await assert.rejects(logPassRunEvent({ projectRoot: root, run: 'master-pass', event }),
      (error) => error.code === 'PASS_RUN_EVENT_INVALID' && message.test(error.message), JSON.stringify(event));
  }
  assert.equal(await readFile(events, 'utf8'), before);

  status = await log(end('catch-up', 2));
  assert.deepEqual(status.passes[0].runs.map(({ kind, endedAt, itemsDone }) => [kind, endedAt !== null, itemsDone]),
    [['full', true, 4], ['catch-up', true, 2]]);
  assert.deepEqual(status.running, []);
});

// 23 Dec 2026: a pass caught up on its own fixes, a 1,192-file diff review, reading "this one included" as the pass
// just finished catching up on what it changed itself. Its own changes are checked by its run's one review of its diffs;
// a catch-up runs a finished pass again only over commits other than its own fixes since its seen-through commit.
test('a catch-up round runs a pass again only over other passes\' commits, never its own fixes', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': 'a\n' } });
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', 'Start']);
  const start = await git(root, ['rev-parse', 'HEAD']);
  const log = async (event) => (await logPassRunEvent({ projectRoot: root, run: 'master-pass', event })).status;
  const refused = (event, message) => assert.rejects(logPassRunEvent({ projectRoot: root, run: 'master-pass', event }),
    (error) => error.code === 'PASS_RUN_EVENT_INVALID' && message.test(error.message), JSON.stringify(event));
  const fixed = async (pass, text, subject) => {
    const made = await commit(root, 'src/a.js', text, subject);
    await log({ kind: 'fix', pass, commit: made, subject, files: [{ path: 'src/a.js', added: 1, removed: 1 }] });
    return made;
  };
  await log({ kind: 'start', request: 'Master pass the whole app.', startCommit: start, passes: ['review', 'security-pass', 'deslop'] });
  await log({ kind: 'pass-start', pass: 'review', runKind: 'full', from: start });
  await log({ kind: 'pass-end', pass: 'review', runKind: 'full', to: start, itemsTotal: 1, itemsDone: 1 });
  await log({ kind: 'settled', pass: 'review', seenThrough: start });
  await log({ kind: 'pass-start', pass: 'security-pass', runKind: 'full', from: start });
  await log({ kind: 'pass-start', pass: 'deslop', runKind: 'full', from: start });
  // Deslop settles where it started, before its own fixes: its own commits are all it is behind by.
  const tidy = await fixed('deslop', 'a tidied\n', 'Deslop tidy');
  await log({ kind: 'pass-end', pass: 'deslop', runKind: 'full', to: tidy, itemsTotal: 1, itemsDone: 1 });
  await log({ kind: 'settled', pass: 'deslop', seenThrough: start });

  const round = (round, passes) => ({ kind: 'catch-up-start', after: 'deslop', round, passes });
  await refused(round(1, ['review', 'deslop']),
    /^deslop has nothing to catch up on: every commit since its seen-through commit [0-9a-f]{7,} is its own fix\. A catch-up runs a pass again only over other passes' changes, never its own, which its run's review of its diffs checks\.$/u);
  await refused(round(1, ['review', 'security-pass']), /^security-pass has not settled yet: a catch-up runs again only a pass that has, from its seen-through commit\.$/u);
  await log({ kind: 'settled', pass: 'deslop', seenThrough: tidy });
  await refused(round(1, ['deslop']), /^deslop has nothing to catch up on: its seen-through commit [0-9a-f]{7,} is HEAD\./u);
  await log(round(1, ['review']));
  await log({ kind: 'pass-start', pass: 'review', runKind: 'catch-up', from: start, round: 1 });
  const reviewed = await fixed('review', 'a reviewed\n', 'Review catch-up fix');
  await log({ kind: 'pass-end', pass: 'review', runKind: 'catch-up', to: reviewed, itemsTotal: 1, itemsDone: 1 });
  await log({ kind: 'settled', pass: 'review', seenThrough: reviewed });
  await log({ kind: 'catch-up-end', after: 'deslop', round: 1, changed: true });
  // The next round runs Deslop again over the review's catch-up fix, which is not its own.
  const status = await log(round(2, ['deslop']));
  assert.deepEqual(status.catchUps.map(({ round: number, passes }) => [number, passes]), [[1, ['review']], [2, ['deslop']]]);
});
