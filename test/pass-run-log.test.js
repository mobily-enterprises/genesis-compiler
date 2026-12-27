import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fsPromises, { access, appendFile, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import test, { describe, it } from 'node:test';
import { promisify } from 'node:util';

import { inspectPassRun, logPassRunEvent, PASS_RUN_SCHEMA } from '../src/index.js';
import { foldPassRunEvents } from '../src/index/pass-run-log.js';
import { MASTER_PASS } from '../src/index/passes.js';
import { countedWork, plantTextconv, runCliInProcess, testProject } from './helpers.js';

const exec = promisify(execFile);
const git = async (root, args) => (await exec('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root })).stdout.trim();
const commit = async (root, file, text, message) => {
  await writeFile(path.join(root, file), text);
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', message]);
  return git(root, ['rev-parse', 'HEAD']);
};

const RUN_STATES = ['running', 'waiting-for-person', 'stopped', 'finished'];
const PASS_STATES = ['to-do', 'running', 'settled', 'questions', 'skipped'];
const isCommit = (value) => value === null || (/^[0-9a-f]{40,64}$/u.test(value.id) && value.id.startsWith(value.short));
const isTime = (value) => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/u.test(value);

// The documented schema, checked the way a host reading the status file would rely on it.
function assertStatus(status) {
  assert.equal(status.schema, PASS_RUN_SCHEMA);
  assert.ok(RUN_STATES.includes(status.state), status.state);
  assert.ok(isTime(status.startedAt) && isTime(status.updatedAt));
  assert.ok(isCommit(status.startCommit) && isCommit(status.headCommit));
  assert.ok(status.step === null || (typeof status.step.pass === 'string' && ['full', 'since'].includes(status.step.kind)));
  for (const key of ['passes', 'bounces', 'changes']) assert.ok(Array.isArray(status[key]), key);
  // 24 Dec 2026: no catch-ups, so no catch-up records.
  assert.equal(Object.hasOwn(status, 'catchUps'), false);
  for (const pass of status.passes) {
    assert.ok(PASS_STATES.includes(pass.state), pass.state);
    assert.ok(isCommit(pass.recordedCommit) && isCommit(pass.seenThrough));
    assert.ok(pass.behindBy === null || (Number.isInteger(pass.behindBy.commits) && Number.isInteger(pass.behindBy.lines)));
    for (const run of pass.runs) assert.ok(['full', 'since'].includes(run.kind) && isCommit(run.from) && isCommit(run.to) && !Object.hasOwn(run, 'round'));
  }
  for (const change of status.changes) assert.ok(isCommit(change.commit) && Array.isArray(change.files));
}

// 18 Dec 2026: a host needs to show a Master pass live (what each pass changed, where it stands, how far behind each
// pass is) without parsing the Markdown ledger. Every step is one event line; the status is folded from the events.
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
  let status = await log({ kind: 'settled', pass: 'security-pass', seenThrough: reviewFix });

  // Deslop changes code the review saw: the review stays at its own commit, behind by exactly that diff, until the
  // Master pass runs again; nothing catches it up within this run.
  status = await log({ kind: 'pass-start', pass: 'deslop', runKind: 'full', from: reviewFix });
  assert.deepEqual(status.step, { pass: 'deslop', kind: 'full' });
  const deslopFix = await commit(root, 'src/a.js', 'a tidied\n', 'Deslop tidy');
  await log({ kind: 'fix', pass: 'deslop', commit: deslopFix, subject: 'Deslop tidy', files: [{ path: 'src/a.js', added: 1, removed: 1 }] });
  // The text a person reads: the run's state and step, then each pass with the commit it saw through and how far behind.
  const reviewShort = await git(root, ['rev-parse', '--short', reviewFix]);
  const running = await runCliInProcess(['inspect', 'run', '--project-root', root]);
  assert.equal(running.stdout, `master-pass: running, deslop (full)\n  review: settled, seen through ${reviewShort}, behind 1 commit\n`
    + `  security-pass: settled, seen through ${reviewShort}, behind 1 commit\n  deslop: running\n`, running.stderr);
  status = await log({ kind: 'settled', pass: 'deslop', seenThrough: deslopFix });
  assert.deepEqual(status.passes.find(({ id }) => id === 'review').behindBy, { commits: 1, lines: 2 });
  assert.ok(status.passes.every(({ state }) => state === 'settled'));
  assert.deepEqual(status.passes.map(({ seenThrough }) => seenThrough.id), [reviewFix, reviewFix, deslopFix]);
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
  assert.equal(logged.stdout, 'review: start logged (running)\n');
  assert.equal((await inspectPassRun({ projectRoot: root, run: 'review' })).passes[0].id, 'review');
  assert.deepEqual(await inspectPassRun({ projectRoot: root, run: 'data-pass' }), { schema: PASS_RUN_SCHEMA, run: 'data-pass', state: 'none', checklist: null });
  assert.equal((await runCliInProcess(['inspect', 'run', '--run', 'data-pass', '--project-root', root])).stdout, 'data-pass: no run logged\n');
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
  // "11 of 11" for a catch-up not yet started. The checklist carries its request (here the `Deep run:` line Genesis
  // wrote before its ledger), so a host matches it to the run going on now.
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
  // A checklist file without its request line names no request.
  await writeFile(path.join(folder, 'data-pass.md'), '- [x] Part 1\n');
  assert.equal((await inspectPassRun({ projectRoot: root, run: 'data-pass' })).checklist.request, null);
  // 24 Dec 2026: a pass keeps a ledger, whose first line is `Request: ` and the run's request; a file written before,
  // with its `Deep run:` line, still names its request.
  await writeFile(path.join(folder, 'security-pass.md'), 'Request: Security pass the whole app.\n\nStarts at abc1234.\n\n- [x] `src/a.js`\n- [ ] `src/b.js`\n');
  assert.deepEqual((({ request, done, total }) => ({ request, done, total }))((await inspectPassRun({ projectRoot: root, run: 'security-pass' })).checklist),
    { request: 'Security pass the whole app.', done: 1, total: 2 });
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

// 20 Dec 2026: "settled" undercounted passes whose own run was done, and `behindBy` went stale between events. The
// status counts both honestly, measured against HEAD whenever it is read, with one plain line on where the run stands.
test('the status counts settled passes honestly against HEAD and says plainly where the run stands', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': 'a\n' } });
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', 'Start']);
  const start = await git(root, ['rev-parse', 'HEAD']);
  const log = async (event) => (await logPassRunEvent({ projectRoot: root, run: 'master-pass', event })).status;
  await log({ kind: 'start', request: 'Master pass the whole app.', startCommit: start, passes: ['review', 'test-pass', 'data-pass'] });
  let status = await log({ kind: 'pass-start', pass: 'review', runKind: 'full', from: start, itemsTotal: 4 });
  await log({ kind: 'item-done', pass: 'review', item: 'src/a.js' });
  status = await inspectPassRun({ projectRoot: root });
  assert.equal(status.current, 'pass 1 of 3: Review, 1 of 4 items');
  assert.deepEqual(status.running, [{ pass: 'review', kind: 'full' }]);
  await log({ kind: 'pass-end', pass: 'review', runKind: 'full', to: start, itemsTotal: 4, itemsDone: 4 });
  status = await log({ kind: 'settled', pass: 'review', seenThrough: start });
  assert.equal(status.current, 'between passes');
  for (const pass of ['test-pass', 'data-pass']) {
    await log({ kind: 'pass-start', pass, runKind: 'full', from: start, itemsTotal: 2 });
    await log({ kind: 'pass-end', pass, runKind: 'full', to: start, itemsTotal: 2, itemsDone: 2 });
  }
  const later = await commit(root, 'src/a.js', 'a changed\n', 'Data change');
  await log({ kind: 'settled', pass: 'test-pass', seenThrough: start });
  await log({ kind: 'settled', pass: 'data-pass', seenThrough: later });
  status = await inspectPassRun({ projectRoot: root });
  // Every pass's own run is done, one is settled at HEAD; behindBy is measured against HEAD whenever it is read.
  assert.deepEqual(status.counts, { passes: 3, fullRunDone: 3, settledAtHead: 1 });
  assert.equal(status.passes.find(({ id }) => id === 'review').behindBy.commits, 1);
  await commit(root, 'src/a.js', 'a changed again\n', 'Another change');
  status = await inspectPassRun({ projectRoot: root });
  assert.equal(status.passes.find(({ id }) => id === 'review').behindBy.commits, 2);
  assert.equal(status.counts.settledAtHead, 0);
});

// 26 Dec 2026 (security pass): measuring how far behind a pass is ran the textconv program of a diff driver the
// repository names, and counted the lines of its output. Genesis's count reads the files.
test('a pass\'s behindBy runs no textconv program the repository names, and counts the files\' own lines', { skip: process.platform === 'win32' && 'the planted program is a shell script' }, async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': 'a\n' } });
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', 'Start']);
  const start = await git(root, ['rev-parse', 'HEAD']);
  const marker = await plantTextconv(root, '*.js');
  const log = async (event) => (await logPassRunEvent({ projectRoot: root, run: 'review', event })).status;
  await log({ kind: 'start', request: 'Review the whole app.', startCommit: start, passes: ['review'] });
  await log({ kind: 'pass-start', pass: 'review', runKind: 'full', from: start });
  await log({ kind: 'pass-end', pass: 'review', runKind: 'full', to: start, itemsTotal: 1, itemsDone: 1 });
  await commit(root, 'src/a.js', 'a changed\n', 'A change');
  await commit(root, 'src/new.js', 'new\n', 'A new file');
  const status = await log({ kind: 'settled', pass: 'review', seenThrough: start });
  assert.deepEqual(status.passes[0].behindBy, { commits: 2, lines: 3 });
  assert.deepEqual((await inspectPassRun({ projectRoot: root, run: 'review' })).passes[0].behindBy, { commits: 2, lines: 3 });
  await assert.rejects(access(marker), { code: 'ENOENT' });
});

// 23 Dec 2026: a pass's run ended while another of its runs was open, and `pass-end` closed the pass's latest run
// whatever its kind, so the wrong run took the end, and the page data was patched by hand. A pass-end ends the open
// run of the kind it names, and is refused when the pass has no such run open.
test('pass-end ends the open run of the kind it names, and is refused when none is open', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': 'a\n' } });
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', 'Start']);
  const start = await git(root, ['rev-parse', 'HEAD']);
  const log = async (event) => (await logPassRunEvent({ projectRoot: root, run: 'master-pass', event })).status;
  const end = (runKind, itemsTotal) => ({ kind: 'pass-end', pass: 'review', runKind, to: start, itemsTotal, itemsDone: itemsTotal });
  await log({ kind: 'start', request: 'Master pass the whole app.', startCommit: start, passes: ['review', 'deslop'] });
  await log({ kind: 'pass-start', pass: 'review', runKind: 'full', from: start, itemsTotal: 4 });
  await log({ kind: 'pass-start', pass: 'review', runKind: 'since', from: start, itemsTotal: 2 });

  let status = await log(end('full', 4));
  const [full, since] = status.passes[0].runs;
  assert.deepEqual([full.kind, full.endedAt !== null, full.itemsDone], ['full', true, 4]);
  assert.deepEqual([since.kind, since.endedAt, since.itemsTotal], ['since', null, 2]);
  assert.deepEqual(status.running, [{ pass: 'review', kind: 'since' }]);

  // No full run is open any more, and Deslop has not started: each end is refused, plainly.
  const events = path.join(root, '.git/genesis/passes/master-pass.events.jsonl');
  const before = await readFile(events, 'utf8');
  for (const [event, message] of [
    [end('full', 4), /^review has no full run open to end; its open run is its since run\. A pass-end names the kind of the run it ends: full or since\.$/u],
    [{ ...end('full', 1), pass: 'deslop' }, /^deslop has no full run open to end; it has no open run\./u],
  ]) {
    await assert.rejects(logPassRunEvent({ projectRoot: root, run: 'master-pass', event }),
      (error) => error.code === 'PASS_RUN_EVENT_INVALID' && message.test(error.message), JSON.stringify(event));
  }
  assert.equal(await readFile(events, 'utf8'), before);

  status = await log(end('since', 2));
  assert.deepEqual(status.passes[0].runs.map(({ kind, endedAt, itemsDone }) => [kind, endedAt !== null, itemsDone]),
    [['full', true, 4], ['since', true, 2]]);
  assert.deepEqual(status.running, []);
});

// 24 Dec 2026: the owner removed catch-ups from the Master pass, so the run log keeps no catch-up records: catch-up
// events and catch-up runs are refused. A run logged before, with catch-ups in it, still folds, its catch-up records
// left out and its catch-up runs kept as the runs they were.
test('the run log refuses catch-up records, and still reads a run logged with them before', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': 'a\n' } });
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', 'Start']);
  const start = await git(root, ['rev-parse', 'HEAD']);
  const log = async (event) => (await logPassRunEvent({ projectRoot: root, run: 'master-pass', event })).status;
  await log({ kind: 'start', request: 'Master pass the whole app.', startCommit: start, passes: ['review', 'deslop'] });
  await log({ kind: 'pass-start', pass: 'review', runKind: 'full', from: start });
  await log({ kind: 'settled', pass: 'review', seenThrough: start });
  for (const event of [
    { kind: 'catch-up-start', after: 'review', round: 1, passes: ['review'] },
    { kind: 'catch-up-end', after: 'review', round: 1, changed: false },
    { kind: 'pass-start', pass: 'deslop', runKind: 'catch-up', from: start, round: 1 },
    { kind: 'pass-start', pass: 'deslop', runKind: 'full', from: start, round: 1 },
  ]) {
    await assert.rejects(log(event), { code: 'PASS_RUN_EVENT_INVALID' }, JSON.stringify(event));
  }

  // A run logged by Genesis 1.10.66 or earlier, catch-ups and all, stored as Genesis stored it.
  const at = { id: start, short: await git(root, ['rev-parse', '--short', start]) };
  const old = [
    { kind: 'start', request: 'Master pass the whole app.', startCommit: at, passes: ['review', 'deslop'] },
    { kind: 'pass-start', pass: 'review', runKind: 'full', from: at },
    { kind: 'settled', pass: 'review', seenThrough: at },
    { kind: 'catch-up-start', after: 'review', round: 1, passes: ['review'] },
    { kind: 'pass-start', pass: 'review', runKind: 'catch-up', from: at, round: 1, itemsTotal: 2 },
    { kind: 'item-done', pass: 'review', item: 'src/a.js:1-1' },
    { kind: 'pass-end', pass: 'review', runKind: 'catch-up', to: at, itemsTotal: 2, itemsDone: 2 },
    { kind: 'catch-up-end', after: 'review', round: 1, changed: false },
  ].map((event, index) => ({ seq: index + 1, at: '2026-12-23T10:00:00Z', ...event }));
  await writeFile(path.join(root, '.git/genesis/passes/master-pass.events.jsonl'), old.map((event) => `${JSON.stringify(event)}\n`).join(''));
  const status = await inspectPassRun({ projectRoot: root });
  assert.equal(Object.hasOwn(status, 'catchUps'), false);
  const review = status.passes.find(({ id }) => id === 'review');
  assert.equal(review.state, 'running');
  assert.deepEqual(review.runs.map(({ kind, endedAt, itemsDone }) => [kind, endedAt !== null, itemsDone]), [['full', true, 0], ['catch-up', true, 2]]);
  assert.deepEqual(status.running, []);
  assert.equal(status.current, 'between passes');
});

// 24 Dec 2026 (review): how findings, questions, answers, skipped passes and the whole-suite question fold into the
// status a host shows had no test. Folding is pure: the same events, as stored, always give the same status.
describe('the status folds each kind of event a host shows', () => {
  const start = { id: 'a'.repeat(40), short: 'aaaaaaa' };
  let seq = 0;
  const stored = (event) => { seq += 1; return { seq, at: `2026-12-24T10:00:${String(seq).padStart(2, '0')}Z`, ...event }; };
  const opening = () => [
    stored({ kind: 'start', request: 'Master pass the whole app.', startCommit: start, passes: ['review', 'ui-pass', 'deslop'] }),
    stored({ kind: 'pass-start', pass: 'review', runKind: 'full', from: start }),
  ];
  const fold = (events) => foldPassRunEvents('master-pass', events);
  const passOf = (status, id) => status.passes.find((pass) => pass.id === id);

  it('a finding counts on its pass\'s current run', () => {
    const events = [...opening(), stored({ kind: 'finding', pass: 'review', item: 'src/a.js', summary: 'A refusal says nothing.' }),
      stored({ kind: 'finding', pass: 'review', item: 'src/b.js', summary: 'A list never ends.' })];
    assert.equal(passOf(fold(events), 'review').runs.at(-1).findings, 2);
  });

  it('a question waits for the person until every question is answered, and an answer resumes where the pass was', () => {
    const asked = [...opening(),
      stored({ kind: 'question', pass: 'review', text: 'Keep the old export?' }),
      stored({ kind: 'question', pass: 'review', text: 'Rename the screen?' }),
      stored({ kind: 'question', pass: 'deslop', text: 'Merge the helpers?' })];
    let status = fold(asked);
    assert.equal(status.state, 'waiting-for-person');
    assert.equal(status.current, 'waiting for the person');
    assert.deepEqual([passOf(status, 'review').state, passOf(status, 'deslop').state], ['questions', 'questions']);
    assert.deepEqual(passOf(status, 'review').questions.map(({ text, answer }) => [text, answer]),
      [['Keep the old export?', null], ['Rename the screen?', null]]);

    // The first answer goes to the first open question; the pass and the run still wait for the rest.
    const first = [...asked, stored({ kind: 'answer', pass: 'review', text: 'Keep it.' })];
    status = fold(first);
    assert.deepEqual(passOf(status, 'review').questions.map(({ answer }) => answer), ['Keep it.', null]);
    assert.equal(passOf(status, 'review').questions[0].answeredAt, first.at(-1).at);
    assert.deepEqual([passOf(status, 'review').state, status.state], ['questions', 'waiting-for-person']);

    // Every question of a pass answered: a pass with a run runs again, one with none is to do; the run waits for the
    // other pass's question.
    status = fold([...first, stored({ kind: 'answer', pass: 'review', text: 'Rename it.' })]);
    assert.deepEqual([passOf(status, 'review').state, status.state], ['running', 'waiting-for-person']);
    status = fold([...first, stored({ kind: 'answer', pass: 'review', text: 'Rename it.' }), stored({ kind: 'answer', pass: 'deslop', text: 'Merge them.' })]);
    assert.deepEqual([passOf(status, 'review').state, passOf(status, 'deslop').state, status.state], ['running', 'to-do', 'running']);
  });

  it('a skipped pass keeps its reason', () => {
    const status = fold([...opening(), stored({ kind: 'skipped', pass: 'ui-pass', reason: 'The software has no screens.' })]);
    assert.equal(passOf(status, 'ui-pass').state, 'skipped');
    assert.equal(passOf(status, 'ui-pass').skipped, 'The software has no screens.');
  });

  it('the whole-suite question keeps whether it was asked, the answer and the result', () => {
    assert.equal(fold(opening()).wholeSuite, null);
    assert.deepEqual(fold([...opening(), stored({ kind: 'whole-suite', asked: true, answer: 'Yes, run it.', result: '412 passed, 0 failed' })]).wholeSuite,
      { asked: true, answer: 'Yes, run it.', result: '412 passed, 0 failed' });
    assert.deepEqual(fold([...opening(), stored({ kind: 'whole-suite', asked: false })]).wholeSuite, { asked: false, answer: null, result: null });
  });
});

// 24 Dec 2026 (review): every logged step measured each settled pass against HEAD again, two Git processes a pass,
// though passes that found nothing settle at the commit the one before them did. A read of the run measures each
// distinct seen-through commit once (a step such as item-done measures none, the test below), and neither grows with
// the events logged: the same Git processes after 2 events as after 200, and with one settled pass as with ten settled
// at one commit.
test('logging a step and inspecting the run cost the same Git processes after 2 events as after 200, and for one settled pass as for ten at one commit', async (t) => {
  const passes = MASTER_PASS.order;
  const running = passes.at(-1);
  const work = {};
  for (const events of [2, 200]) {
    for (const settled of [passes.slice(0, 1), passes.slice(0, -1)]) {
      const root = await testProject(t, { files: { 'src/a.js': 'a\n' } });
      const start = await commit(root, 'src/b.js', 'b\n', 'Start');
      const log = (event) => logPassRunEvent({ projectRoot: root, run: 'master-pass', event });
      await log({ kind: 'start', request: 'Master pass the whole app.', startCommit: start, passes });
      for (const pass of settled) await log({ kind: 'settled', pass, seenThrough: start });
      await log({ kind: 'pass-start', pass: running, runKind: 'full', from: start, itemsTotal: events + 1 });
      // The rest of the run's steps, as logging them stores them, written at once.
      const { event: stored } = await log({ kind: 'item-done', pass: running, item: 'src/a.js' });
      const lines = Array.from({ length: events - 1 }, (_, index) => `${JSON.stringify({ ...stored, seq: stored.seq + index + 1 })}\n`);
      await appendFile(path.join(root, '.git/genesis/passes/master-pass.events.jsonl'), lines.join(''));
      await commit(root, 'src/a.js', 'a changed\n', 'Later work');
      const step = await countedWork(() => log({ kind: 'item-done', pass: running, item: 'src/b.js' }));
      const read = await countedWork(() => inspectPassRun({ projectRoot: root }));
      const pass = read.result.passes.find(({ id }) => id === running);
      assert.deepEqual([pass.runs[0].itemsDone, read.result.counts.passes, read.result.passes[0].behindBy.commits], [events + 1, passes.length, 1]);
      work[`${events} events, ${settled.length} settled`] = { step: step.git, read: read.git };
    }
  }
  t.diagnostic(`Git processes: ${JSON.stringify(work)}`);
  const counts = Object.values(work);
  assert.ok(counts[0].step > 0 && counts[0].read > 0, JSON.stringify(counts[0]));
  assert.deepEqual(counts.slice(1), counts.slice(1).map(() => counts[0]), JSON.stringify(work));
});

// 24 Dec 2026 (review, the owner's answer to question 20): `item-done` is logged once per file a pass reads, and each
// logged step measured `behindBy` for every distinct seen-through commit, up to about 22 Git processes per file late in
// a Master pass. A logged step writes the status without measuring it, whatever the passes settled at; `settled`,
// `pass-end` and `end` measure it; `inspect run` measures it against HEAD on each read.
test('a logged step measures behindBy only on settled, pass-end and end, and inspect run on each read', async (t) => {
  const passes = MASTER_PASS.order;
  const running = passes.at(-1);
  const work = {};
  for (const commits of [1, 5]) {
    const root = await testProject(t, { files: { 'src/a.js': 'a\n' } });
    const start = await commit(root, 'src/b.js', 'b\n', 'Start');
    const log = async (event) => (await logPassRunEvent({ projectRoot: root, run: 'master-pass', event })).status;
    const written = async () => JSON.parse(await readFile(path.join(root, '.git/genesis/passes/master-pass.json'), 'utf8'));
    await log({ kind: 'start', request: 'Master pass the whole app.', startCommit: start, passes });
    // Each of the first passes settled at a commit of its own.
    for (const [index, pass] of passes.slice(0, commits).entries()) {
      await log({ kind: 'settled', pass, seenThrough: await commit(root, 'src/a.js', `a ${index}\n`, `Work ${index}`) });
      assert.equal((await written()).passes.find(({ id }) => id === pass).behindBy.commits, 0, 'settled measures');
    }
    await log({ kind: 'pass-start', pass: running, runKind: 'full', from: start, itemsTotal: 2 });
    await commit(root, 'src/c.js', 'c\n', 'Later work');
    const step = await countedWork(() => log({ kind: 'item-done', pass: running, item: 'src/a.js' }));
    assert.ok((await written()).passes.every(({ behindBy }) => behindBy === null), 'a step writes no behindBy');
    const read = await inspectPassRun({ projectRoot: root });
    assert.deepEqual(read.passes.slice(0, commits).map(({ behindBy }) => behindBy.commits), Array.from({ length: commits }, (_, index) => commits - index));
    work[commits] = step.git;
    const end = await commit(root, 'src/a.js', 'a done\n', 'Done');
    await log({ kind: 'pass-end', pass: running, runKind: 'full', to: end, itemsTotal: 2, itemsDone: 2 });
    assert.equal((await written()).passes[0].behindBy.commits, commits + 1, 'pass-end measures');
    await commit(root, 'src/c.js', 'c later\n', 'After the pass');
    await log({ kind: 'end', state: 'finished' });
    assert.equal((await written()).passes[0].behindBy.commits, commits + 2, 'end measures');
  }
  t.diagnostic(`Git processes per item-done step: ${JSON.stringify(work)}`);
  assert.equal(work[5], work[1], JSON.stringify(work));
});

// 24 Dec 2026 (test pass): no test refused a run Genesis does not know, an event before the run's start or a message
// that is not text, or proved that a run's fixes add up per file and that a new start begins the run's files afresh.
// Each step is a subtest, so a break of one fails that step and the rest still run.
// 26 Dec 2026 (security pass): an event kind named like a property every object inherits (`toString`, `constructor`,
// `__proto__`) was looked up among the kinds as if Genesis knew it, and logged with no field checked.
test('the run log refuses an event kind named like an inherited property, writing nothing', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': 'a\n' } });
  const start = await commit(root, 'src/b.js', 'b\n', 'Start');
  await logPassRunEvent({ projectRoot: root, run: 'review', event: { kind: 'start', request: 'Review the whole app.', startCommit: start, passes: ['review'] } });
  const files = ['review.events.jsonl', 'review.json'].map((name) => path.join(root, '.git/genesis/passes', name));
  const before = await Promise.all(files.map((file) => readFile(file, 'utf8')));
  for (const kind of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    await assert.rejects(logPassRunEvent({ projectRoot: root, run: 'review', event: { kind, pass: 'review' } }),
      (error) => error.code === 'PASS_RUN_EVENT_INVALID' && error.message.startsWith(`${JSON.stringify(kind)} is not an event kind`), kind);
  }
  assert.deepEqual(await Promise.all(files.map((file) => readFile(file, 'utf8'))), before);
});

// 26 Dec 2026 (security pass): the events were read without following a link, then appended to with appendFile, which
// follows one, so a link put in the file's place between the read and the append was written through.
test('the run log appends no event through a link put in the events file\'s place after it was read', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': 'a\n' } });
  const start = await commit(root, 'src/b.js', 'b\n', 'Start');
  await logPassRunEvent({ projectRoot: root, run: 'review', event: { kind: 'start', request: 'Review the whole app.', startCommit: start, passes: ['review'] } });
  const eventsFile = path.join(root, '.git/genesis/passes/review.events.jsonl');
  const outside = path.join(root, '.git/outside.jsonl');
  await writeFile(outside, 'kept\n');
  // The link goes in as the log makes its folder, after its read of the events and before its append, as an agent
  // racing the command could put it: a link there before the read is refused by the read itself.
  const { mkdir } = fsPromises;
  let armed = true;
  fsPromises.mkdir = async (folder, ...rest) => {
    if (armed && String(folder).endsWith(path.join('genesis', 'passes'))) {
      armed = false;
      await rm(eventsFile);
      await symlink(outside, eventsFile);
    }
    return mkdir(folder, ...rest);
  };
  syncBuiltinESMExports();
  t.after(() => { fsPromises.mkdir = mkdir; syncBuiltinESMExports(); });
  await assert.rejects(logPassRunEvent({ projectRoot: root, run: 'review', event: { kind: 'pass-start', pass: 'review', runKind: 'full', from: start } }),
    { code: 'FILE_NOT_REGULAR' });
  assert.equal(armed, false, 'the link went in');
  assert.equal(await readFile(outside, 'utf8'), 'kept\n');
});

test('the run log refuses what it cannot place, adds a run\'s fixes up per file, and a new start begins afresh', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': 'a\n', 'src/b.js': 'b\n' } });
  const start = await commit(root, 'src/c.js', 'c\n', 'Start');
  const eventsFile = path.join(root, '.git/genesis/passes/master-pass.events.jsonl');
  const log = async (event, run = 'master-pass') => (await logPassRunEvent({ projectRoot: root, run, event })).status;
  const refused = (event, message, run) => assert.rejects(log(event, run),
    (error) => error.code === 'PASS_RUN_EVENT_INVALID' && message.test(error.message), JSON.stringify(event));

  await t.test('a run Genesis does not know', () => refused({ kind: 'start', request: 'Master pass the whole app.', startCommit: start, passes: ['review'] },
    /^"nonsense" is not a run; use master-pass or a pass id\.$/u, 'nonsense'));
  await t.test('an event before the run\'s start, writing nothing', async () => {
    await refused({ kind: 'settled', pass: 'review', seenThrough: start }, /^The master-pass run has no start event yet; log start first\.$/u);
    await assert.rejects(readFile(eventsFile, 'utf8'), { code: 'ENOENT' });
  });
  await t.test('an event that is no object', async () => {
    for (const event of [null, [], 'settled']) await refused(event, /^An event is a JSON object with a kind\.$/u);
  });

  await log({ kind: 'start', request: 'Master pass the whole app.', startCommit: start, passes: ['review', 'deslop'] });
  await log({ kind: 'pass-start', pass: 'review', runKind: 'full', from: start });
  await t.test('a message that is not text, and one that is, kept', async () => {
    await refused({ kind: 'item-done', pass: 'review', item: 'src/a.js', message: 3 }, /^An event's message is a string\.$/u);
    const { event } = await logPassRunEvent({ projectRoot: root, run: 'master-pass', event: { kind: 'item-done', pass: 'review', item: 'src/a.js', message: 'Read in full.' } });
    assert.equal(event.message, 'Read in full.');
  });
  await t.test('a bounce naming a pass not of the run', () => refused(
    { kind: 'bounce', passes: ['review', 'ux-pass'], files: [{ path: 'src/a.js', lines: [1] }], question: 'Keep it?' },
    /^ux-pass is not a pass of this run; its passes are review, deslop\.$/u));

  const first = await commit(root, 'src/a.js', 'a fixed\nmore\n', 'First fix');
  await log({ kind: 'fix', pass: 'review', commit: first, subject: 'First fix', files: [{ path: 'src/a.js', added: 2, removed: 1 }] });
  const second = await commit(root, 'src/b.js', 'b fixed\n', 'Second fix');
  const status = await log({ kind: 'fix', pass: 'review', commit: second, subject: 'Second fix',
    files: [{ path: 'src/a.js', added: 1, removed: 0 }, { path: 'src/b.js', added: 1, removed: 1 }] });
  await t.test('a run\'s fixes add up per file, and each change keeps its own files', () => {
    const [run] = status.passes[0].runs;
    assert.equal(run.fixes, 2);
    assert.deepEqual(run.commits.map(({ id }) => id), [first, second]);
    assert.deepEqual(run.files, [{ path: 'src/a.js', added: 3, removed: 1 }, { path: 'src/b.js', added: 1, removed: 1 }]);
    assert.deepEqual(status.changes.map(({ files }) => files), [
      [{ path: 'src/a.js', added: 2, removed: 1 }], [{ path: 'src/a.js', added: 1, removed: 0 }, { path: 'src/b.js', added: 1, removed: 1 }]]);
  });
  await t.test('a pass behind by more than one commit reads in the plural', async () => {
    await log({ kind: 'settled', pass: 'review', seenThrough: start });
    const shown = await runCliInProcess(['inspect', 'run', '--project-root', root]);
    assert.match(shown.stdout, /^ {2}review: settled, seen through [0-9a-f]+, behind 2 commits$/mu, shown.stderr);
  });

  await t.test('a new start begins the run\'s files afresh', async () => {
    const restarted = await log({ kind: 'start', request: 'Master pass the whole app.', startCommit: second, passes: ['deslop'] });
    assert.equal((await readFile(eventsFile, 'utf8')).split('\n').filter(Boolean).length, 1);
    assert.deepEqual([restarted.startCommit.id, restarted.passes.map(({ id }) => id), restarted.changes], [second, ['deslop'], []]);
  });
});
