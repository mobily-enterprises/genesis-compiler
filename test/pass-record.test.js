import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { generatePrompt, inspectPasses, logPassRunEvent, recordPassDone } from '../src/index.js';
import { inspectPassRecord, passRecordPath, passRecordStarts } from '../src/index/pass-record.js';
import { requestedPasses } from '../src/index/prompt.js';
import { MASTER_PASS, PASSES } from '../src/index/passes.js';
import { countedWork, plantTextconv, runCliInProcess, testProject } from './helpers.js';
import { save } from './pass-helpers.js';

const exec = promisify(execFile);
const git = async (root, args) => (await exec('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root })).stdout.trim();
const commitAll = async (root, message) => {
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '--allow-empty', '-m', message]);
  return git(root, ['rev-parse', 'HEAD']);
};
const short = (root, commit) => git(root, ['rev-parse', '--short', commit]);
const flat = (text) => text.replace(/\s+/gu, ' ');
const readJson = async (root, file) => JSON.parse(await readFile(path.join(root, file), 'utf8'));
// `--commit` commits as the person would, with the repository's own identity; no machine-wide Git settings.
const OWN_GIT = { environment: { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } };

async function succeeds(args, options) {
  const result = await runCliInProcess(args, options);
  assert.equal(result.code, 0, result.stderr);
  return result;
}

const done = async (root, args, options) => JSON.parse((await succeeds(['passes', 'done', ...args, '--project-root', root, '--json'], options)).stdout);

// A pass's run since its last completed one, as the listing offers it: its commit and the commits since, or null.
async function since(root, id) {
  const listing = await inspectPasses({ projectRoot: root });
  const runs = id === MASTER_PASS.task ? listing.master.runs : listing.passes.find((pass) => pass.id === id).runs;
  const run = runs.find((entry) => entry.id === 'since-last');
  return run ? { commit: run.commit, commitsSince: run.commitsSince } : null;
}

// A project with two commits, `first` and `head`, whose own Git settings name who commits.
async function committedProject(t) {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  await git(root, ['config', 'user.name', 'Genesis Test']);
  await git(root, ['config', 'user.email', 'genesis@example.test']);
  const first = await commitAll(root, 'A project');
  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'src/work.js'), 'export const work = 1;\n');
  const head = await commitAll(root, 'Later work');
  return { root, first, head };
}

test('a pass run ends with its report: no PASS RECORD step, and only its own last step, pass finish, records it', async (t) => {
  const { root, head } = await committedProject(t);
  // Every pass, and the Master pass, completed once, so each offers its run since then beside its whole run.
  const files = {};
  for (const id of [...PASSES.map(({ task }) => task), MASTER_PASS.task]) {
    (files[passRecordPath(id)] ??= {})[id] = {
      lastRun: '2026-12-13T08:00:00Z', commit: head, ...(id === MASTER_PASS.task ? { passes: ['deslop'] } : {}),
    };
  }
  for (const [file, record] of Object.entries(files)) await writeFile(path.join(root, file), JSON.stringify(record));
  await commitAll(root, 'The records');
  const listing = await inspectPasses({ projectRoot: root });
  const runs = [
    ...listing.passes.flatMap((pass) => pass.runs.map((run) => [pass.id, run])),
    ...listing.master.runs.map((run) => [MASTER_PASS.task, run]),
  ];
  assert.deepEqual([...new Set(runs.map(([, run]) => run.id))], ['whole', 'since-last']);
  assert.equal(runs.length, 2 * (PASSES.length + 1));
  for (const [task, run] of runs) {
    const { prompt } = await generatePrompt({ projectRoot: root, task, request: run.request });
    const name = `${task} ${run.id}`;
    assert.match(prompt, /\nPASS REPORT\n/u, name);
    assert.doesNotMatch(prompt, /PASS RECORD|passes done/u, name);
    // Until prompt.js substitutes the host's pass command, the prompt names it by its placeholder.
    assert.ok(flat(prompt).replaceAll('{passCommand}', 'genesis pass').includes('The report records nothing: a pass\'s '
      + 'own run is recorded only by its last step, `genesis pass finish`, once every step of that run holds, '
      + 'and no other run is recorded.'), name);
  }
});

test('passes done <pass> --at <commit> records exactly that commit, and the pass counts from it', async (t) => {
  const { root, first, head } = await committedProject(t);
  const recorded = await done(root, ['deslop', '--at', first]);
  assert.deepEqual(recorded, {
    status: 'recorded', recorded: ['deslop'], lastRun: recorded.lastRun, commit: first, committed: null,
    changedFiles: ['genesis/passes.json'],
  });
  assert.match(recorded.lastRun, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u);
  assert.deepEqual(await readJson(root, 'genesis/passes.json'), { deslop: { lastRun: recorded.lastRun, commit: first } });
  // Any name of the commit records its full id.
  assert.match(
    (await succeeds(['passes', 'done', 'review', '--at', await short(root, first), '--project-root', root])).stdout,
    new RegExp(`^review: recorded \\S+Z at ${first} in genesis/passes-added\\.json$`, 'mu'),
  );
  // Whichever commit carries the record, the pass counts from the commit --at named.
  await commitAll(root, 'The records');
  await commitAll(root, 'Even later work');
  assert.deepEqual(await since(root, 'review'), { commit: await short(root, first), commitsSince: 3 });
  assert.deepEqual(await since(root, 'deslop'), { commit: await short(root, first), commitsSince: 3 });
  assert.notEqual(head, first);
});

test('passes done refuses an --at that is not a commit in HEAD\'s history, naming the fix', async (t) => {
  const { root, head } = await committedProject(t);
  // A commit Git has whose history is not HEAD's.
  const elsewhere = await git(root, ['commit-tree', `${head}^{tree}`, '-p', head, '-m', 'Another branch']);
  for (const at of ['0000000', 'no-such-branch', elsewhere]) {
    const refused = await runCliInProcess(['passes', 'done', 'deslop', '--at', at, '--project-root', root]);
    assert.equal(refused.code, 1, at);
    assert.equal(refused.stderr.trim(), `PASS_RECORD_COMMIT_INVALID: "${at}" is not a commit in HEAD's history; `
      + 'name one that is with --at (git log lists them), or leave --at out to count from the commit that carries the record.', at);
  }
  await assert.rejects(readFile(path.join(root, 'genesis/passes.json')), { code: 'ENOENT' });
});

// 26 Dec 2026 (racing on sas): Vibe64's Save rewrote the UX pass's record commit, and the Master pass's record refused
// the stored id; it was unblocked by hand with --seen ux-pass=<the rewritten commit>. A stored id a Save rewrote stands
// for the commit in HEAD's history that carries the pass's entry, or, for --at, the commit the Save made of it.
test('passes done --seen or --at with a commit a Save rewrote counts from the rewritten commit; refused only when neither it nor the entry is in history, naming both', async (t) => {
  const { root, first } = await committedProject(t);
  const stale = (await done(root, ['ux-pass', '--commit'])).committed;
  const saved = await save(root, first);
  await writeFile(path.join(root, 'src/work.js'), 'export const work = 2;\n');
  const work = await commitAll(root, 'Deslop work');

  const master = await done(root, ['master-pass', 'ux-pass', 'deslop', '--seen', `ux-pass=${stale}`, '--seen', `deslop=${work}`, '--commit']);
  assert.deepEqual(master.recorded, ['master-pass', 'ux-pass', 'deslop']);
  const record = await readJson(root, 'genesis/passes.json');
  assert.equal(record['ux-pass'].commit, saved);
  assert.equal(record.deslop.commit, work);
  assert.equal((await readJson(root, 'genesis/passes-added.json'))['master-pass'].commit, work);
  // --at names one commit for every pass, and no entry: a commit a Save rewrote stands for the commit it made of it.
  assert.equal((await done(root, ['speed-pass', '--at', stale])).commit, saved);
  await git(root, ['checkout', '--', '.']);

  // Reading too: another Save rewrites the commits the entries name, and each pass counts from the commit that carries
  // its entry.
  const again = await save(root, first);
  assert.deepEqual(await since(root, 'ux-pass'), { commit: await short(root, again), commitsSince: 0 });

  // Neither the id nor the pass's entry in HEAD's history: refused, naming both.
  const refused = await runCliInProcess(['passes', 'done', 'quality-pass', '--seen', `quality-pass=${stale}`, '--project-root', root]);
  assert.equal(refused.code, 1);
  assert.equal(refused.stderr.trim(), `PASS_RECORD_COMMIT_INVALID: quality-pass's seen-through commit "${stale}" is not a commit in HEAD's history, `
    + 'and no commit in HEAD\'s history carries the quality-pass entry of genesis/passes.json; give quality-pass a commit '
    + 'that is with --seen quality-pass=<commit> (git log lists them), or leave it out.');
  const unknown = await runCliInProcess(['passes', 'done', 'quality-pass', '--seen', 'quality-pass=0000000', '--project-root', root]);
  assert.equal(unknown.code, 1);
  assert.match(unknown.stderr, /^PASS_RECORD_COMMIT_INVALID: quality-pass's seen-through commit "0000000" is not a commit in HEAD's history, and no commit/u);
  assert.equal((await readJson(root, 'genesis/passes.json'))['quality-pass'], undefined);
});

test('a pass recorded without --at holds only its time, and counts from the commit that carries it', async (t) => {
  const { root } = await committedProject(t);
  const written = await done(root, ['deslop']);
  assert.deepEqual(written, {
    status: 'recorded', recorded: ['deslop'], lastRun: written.lastRun, commit: null, committed: null,
    changedFiles: ['genesis/passes.json'],
  });
  assert.deepEqual(await readJson(root, 'genesis/passes.json'), { deslop: { lastRun: written.lastRun } });
  // Not committed yet: no commit carries it, so it offers no run since it, and the listing says why.
  assert.equal(await since(root, 'deslop'), null);
  const uncommitted = (await inspectPasses({ projectRoot: root })).warnings.filter(({ code }) => code === 'PASS_RECORD_UNCOMMITTED');
  assert.deepEqual(uncommitted.map(({ message }) => message), ['The pass record\'s entries for deslop are not committed: '
    + 'each pass recorded without --at counts its run since its last completed one from the commit that carries its '
    + 'entry, so that run is offered once the entry is committed.']);
  // A record committed right after the work marks that commit; later commits count.
  const record = await commitAll(root, 'Pass finished: Deslop');
  assert.deepEqual(await since(root, 'deslop'), { commit: await short(root, record), commitsSince: 0 });
  assert.deepEqual((await inspectPasses({ projectRoot: root })).warnings, []);
  await writeFile(path.join(root, 'src/later.js'), 'export const later = 1;\n');
  await commitAll(root, 'Later work');
  await commitAll(root, 'More work');
  assert.deepEqual(await since(root, 'deslop'), { commit: await short(root, record), commitsSince: 2 });
  const listed = (await inspectPasses({ projectRoot: root })).passes.find(({ id }) => id === 'deslop').runs[1];
  assert.equal(listed.request, `Deslop: the changes since commit ${await short(root, record)}, judged against the whole app.`);
  // 21 Dec 2026: any commit now gives the pass's run since it, but only the run since its recorded commit records the
  // pass; a run since another commit, such as one a host chose, would claim changes it never read.
  for (const request of [listed.request, listed.request.replace('Deslop:', 'Deslop deeply:')]) {
    assert.deepEqual(await requestedPasses({ projectRoot: root, request }), { master: false, passes: ['deslop'] }, request);
  }
  const later = await git(root, ['rev-parse', '--short', 'HEAD']);
  for (const request of [`Deslop: the changes since commit ${later}, judged against the whole app.`,
    `Deslop deeply: the changes since commit ${later}, judged against the whole app.`]) {
    assert.equal(await requestedPasses({ projectRoot: root, request }), null, request);
  }
  // Recorded again, at a later time, it counts from the commit that carries the new entry. (Recorded within the same
  // second, the entry's text would not change, and it would still count from the first record's commit.)
  await recordPassDone({ projectRoot: root, passes: ['deslop'], now: new Date(Date.parse(written.lastRun) + 60_000) });
  const again = await commitAll(root, 'Pass finished: Deslop, again');
  assert.deepEqual(await since(root, 'deslop'), { commit: await short(root, again), commitsSince: 0 });
});

// 26 Dec 2026 (security pass): finding the commit that carries an entry ran the textconv program of a diff driver the
// repository names for the record file, and searched its output. Genesis's search reads the record itself.
test('the commit that carries an entry is found with no textconv program the repository names', { skip: process.platform === 'win32' && 'the planted program is a shell script' }, async (t) => {
  const { root } = await committedProject(t);
  const marker = await plantTextconv(root, '*.json');
  await done(root, ['deslop']);
  const record = await commitAll(root, 'Pass finished: Deslop');
  await commitAll(root, 'Later work');
  assert.deepEqual(await since(root, 'deslop'), { commit: await short(root, record), commitsSince: 1 });
  await assert.rejects(access(marker), { code: 'ENOENT' });
});

test('a squash that folds the work and its record into one commit marks that squash', async (t) => {
  const { root, head } = await committedProject(t);
  await writeFile(path.join(root, 'src/review-fix.js'), 'export const fixed = true;\n');
  await commitAll(root, 'The review fixes');
  await done(root, ['review', '--commit'], OWN_GIT);
  // A host's save folds the session's commits into one.
  await git(root, ['reset', '-q', '--soft', head]);
  const squash = await commitAll(root, 'Save: the review');
  assert.deepEqual(await since(root, 'review'), { commit: await short(root, squash), commitsSince: 0 });
  await commitAll(root, 'Later work');
  assert.deepEqual(await since(root, 'review'), { commit: await short(root, squash), commitsSince: 1 });
});

// Why a host keeps the boundary: the record marks the commit that carries it, so work folded into that commit after the
// pass finished counts as checked.
test('a record committed with later unrelated work marks that commit', async (t) => {
  const { root } = await committedProject(t);
  await done(root, ['deslop']);
  await writeFile(path.join(root, 'src/unrelated.js'), 'export const unrelated = 1;\n');
  const mixed = await commitAll(root, 'The record and later unrelated work');
  assert.deepEqual(await since(root, 'deslop'), { commit: await short(root, mixed), commitsSince: 0 });
});

// 24 Dec 2026 (test pass): no test caught a run since a commit HEAD's history no longer holds, or since an entry whose
// commit is null, as genesis-compiler 1.10.50 wrote when it knew none; either would count changes nobody read.
test('a pass offers no run since a commit HEAD\'s history dropped, nor since an entry whose commit is null', async (t) => {
  const { root, first, head } = await committedProject(t);
  await done(root, ['deslop', '--at', head]);
  assert.deepEqual(await since(root, 'deslop'), { commit: await short(root, head), commitsSince: 0 });
  // The history is rewritten under the record: the commit it names is no longer HEAD's.
  await git(root, ['reset', '-q', '--soft', first]);
  assert.equal(await since(root, 'deslop'), null);
  // A null commit, committed as Genesis writes a record: no run since it, even though a commit carries the entry.
  await writeFile(path.join(root, 'genesis/passes.json'), `${JSON.stringify({ deslop: { commit: null, lastRun: '2026-12-01T08:00:00Z' } }, null, 2)}\n`);
  await commitAll(root, 'A record that names no commit');
  assert.equal(await since(root, 'deslop'), null);
  assert.equal((await inspectPasses({ projectRoot: root })).passes.find(({ id }) => id === 'deslop').lastRun, '2026-12-01T08:00:00Z');
});

test('passes done records several passes, or the Master pass and each pass it names, at one commit', async (t) => {
  const { root, first, head } = await committedProject(t);
  // An entry of another pass stays as it is.
  const security = { lastRun: '2026-12-01T08:00:00Z', commit: head };
  await writeFile(path.join(root, 'genesis/passes.json'), JSON.stringify({ 'security-pass': security }));
  const master = await done(root, ['master-pass', '--at', first, 'deslop', 'review']);
  const { lastRun } = master;
  assert.deepEqual(master, {
    status: 'recorded', recorded: ['master-pass', 'review', 'deslop'], lastRun, commit: first, committed: null,
    changedFiles: ['genesis/passes.json', 'genesis/passes-added.json'],
  });
  assert.deepEqual(await readJson(root, 'genesis/passes.json'), { deslop: { lastRun, commit: first }, 'security-pass': security });
  assert.deepEqual(await readJson(root, 'genesis/passes-added.json'), {
    'master-pass': { lastRun, commit: first, passes: ['review', 'deslop'] },
    review: { lastRun, commit: first },
  });
  for (const id of ['deslop', 'review', 'master-pass']) assert.deepEqual(await since(root, id), { commit: await short(root, first), commitsSince: 1 }, id);
  // Without --at, each entry holds its time and counts from the commit that carries it.
  const several = await done(root, ['ux-pass', 'test-pass']);
  assert.deepEqual(several.recorded, ['ux-pass', 'test-pass']);
  assert.deepEqual((await readJson(root, 'genesis/passes.json'))['ux-pass'], { lastRun: several.lastRun });
  assert.deepEqual((await readJson(root, 'genesis/passes-added.json'))['test-pass'], { lastRun: several.lastRun });
  const masterAgain = await done(root, ['master-pass', 'security-pass']);
  assert.deepEqual(await readJson(root, 'genesis/passes-added.json').then((record) => record['master-pass']), { lastRun: masterAgain.lastRun, passes: ['security-pass'] });
  const record = await commitAll(root, 'The records');
  for (const id of ['ux-pass', 'test-pass', 'security-pass', 'master-pass']) assert.deepEqual(await since(root, id), { commit: await short(root, record), commitsSince: 0 }, id);
  // The Master pass comes first, with at least one pass; a pass is named once.
  for (const passes of [['master-pass'], ['deslop', 'master-pass', 'review'], ['deslop', 'deslop'], ['master-pass', 'review', 'review']]) {
    const refused = await runCliInProcess(['passes', 'done', ...passes, '--project-root', root]);
    assert.equal(refused.code, 1, passes.join(' '));
    assert.match(refused.stderr, /^PASS_RECORD_PASSES_INVALID: /mu, passes.join(' '));
  }
});

// 18 Dec 2026: a Master pass recorded every pass at one shared mark, so the review was recorded as having seen
// changes later passes made after it. Each pass now counts from the commit it saw through; a Master pass that stopped
// partway records only the passes that settled, and leaves the others' entries as they were.
test('a Master pass records each pass at its own seen-through commit, and only the passes that settled', async (t) => {
  const { root, first, head } = await committedProject(t);
  const old = { review: { lastRun: '2026-12-12T02:55:20Z' }, 'security-pass': { lastRun: '2026-12-01T08:00:00Z', commit: first } };
  await writeFile(path.join(root, 'genesis/passes.json'), JSON.stringify({ 'security-pass': old['security-pass'] }));
  await writeFile(path.join(root, 'genesis/passes-added.json'), JSON.stringify({ review: old.review }));
  const log = (event) => logPassRunEvent({ projectRoot: root, run: 'master-pass', event });
  await log({ kind: 'start', request: 'Master pass the whole app.', startCommit: first, passes: ['review', 'security-pass', 'deslop'] });
  await log({ kind: 'settled', pass: 'review', seenThrough: head });
  await log({ kind: 'settled', pass: 'security-pass', seenThrough: first });

  // Deslop never settled: it and the Master pass keep the entries they had, and each settled pass has its own commit.
  const partial = await done(root, ['master-pass', 'review', 'security-pass', 'deslop']);
  assert.deepEqual([partial.recorded, partial.notRecorded], [['review', 'security-pass'], ['deslop']]);
  assert.deepEqual((await readJson(root, 'genesis/passes-added.json')).review, { lastRun: partial.lastRun, commit: head });
  assert.deepEqual((await readJson(root, 'genesis/passes.json'))['security-pass'], { lastRun: partial.lastRun, commit: first });
  assert.equal((await readJson(root, 'genesis/passes.json')).deslop, undefined);
  assert.equal((await readJson(root, 'genesis/passes-added.json'))['master-pass'], undefined);

  // Once every pass settled, the Master pass is recorded too, at the last pass's commit.
  await log({ kind: 'settled', pass: 'deslop', seenThrough: head });
  const whole = await done(root, ['master-pass', 'review', 'security-pass', 'deslop']);
  assert.deepEqual(whole.recorded, ['master-pass', 'review', 'security-pass', 'deslop']);
  assert.deepEqual((await readJson(root, 'genesis/passes-added.json'))['master-pass'], { lastRun: whole.lastRun, commit: head, passes: ['review', 'security-pass', 'deslop'] });
  assert.deepEqual((await readJson(root, 'genesis/passes.json'))['security-pass'], { lastRun: whole.lastRun, commit: first });

  // --seen names each pass's commit itself, and is refused beside --at or for a pass it does not record. As text, the
  // pass it does not record is named apart.
  const namedText = await succeeds(['passes', 'done', 'ux-pass', 'quality-pass', '--seen', `ux-pass=${first}`, '--project-root', root]);
  assert.match(namedText.stdout, /^ux-pass: recorded \S+Z\b.*\nquality-pass: not recorded, with no seen-through commit; it keeps its entry\n$/u);
  const pluralText = await succeeds(['passes', 'done', 'ux-pass', 'quality-pass', 'data-pass', '--seen', `ux-pass=${first}`, '--project-root', root]);
  assert.match(pluralText.stdout, /\nquality-pass, data-pass: not recorded, with no seen-through commit; they keep their entries\n$/u);
  const named = await done(root, ['ux-pass', 'quality-pass', '--seen', `ux-pass=${first}`]);
  assert.deepEqual([named.recorded, named.notRecorded], [['ux-pass'], ['quality-pass']]);
  assert.deepEqual((await readJson(root, 'genesis/passes.json'))['ux-pass'], { lastRun: named.lastRun, commit: first });
  for (const args of [['ux-pass', '--seen', `ux-pass=${first}`, '--at', first], ['ux-pass', '--seen', `data-pass=${first}`], ['ux-pass', '--seen', 'ux-pass']]) {
    const refused = await runCliInProcess(['passes', 'done', ...args, '--project-root', root]);
    assert.equal(refused.code, 1, args.join(' '));
  }
  // A record written before this change, a bare time (mercbot's review), is read and used as before.
  await writeFile(path.join(root, 'genesis/passes-added.json'), JSON.stringify({ review: old.review }));
  await commitAll(root, 'Old record');
  assert.equal((await inspectPasses({ projectRoot: root })).passes.find(({ id }) => id === 'review').lastRun, old.review.lastRun);
});

test('passes done --request records the passes a run request ran, recognised as its prompt recognises them', async (t) => {
  const { root, first } = await committedProject(t);
  // A pass's whole run, alone or after a host's framing.
  let result = await done(root, ['--request', '[Host role: Senior.]\nPerform the plan.\n\nSecurity pass the whole app deeply.', '--at', first]);
  assert.deepEqual([result.status, result.recorded, result.commit], ['recorded', ['security-pass'], first]);
  // Its run since its last completed one, as the listing offers it.
  const sinceLast = (await inspectPasses({ projectRoot: root })).passes.find(({ id }) => id === 'security-pass').runs[1];
  assert.equal(sinceLast.id, 'since-last');
  assert.deepEqual((await done(root, ['--request', sinceLast.request])).recorded, ['security-pass']);
  // A Master pass's run records it with the passes its request selects, in the Master order, and each of them.
  const { master } = await inspectPasses({ projectRoot: root });
  result = await done(root, ['--request', master.runs[0].selectedRequest.replace('{passes}', 'deslop, review')]);
  assert.deepEqual(result.recorded, ['master-pass', 'review', 'deslop']);
  assert.deepEqual((await readJson(root, 'genesis/passes-added.json'))['master-pass'].passes, ['review', 'deslop']);
  // Without names, every pass it runs but those that run only when named.
  result = await done(root, ['--request', 'Master pass the whole app.']);
  assert.deepEqual(result.recorded, ['master-pass', ...master.passes]);
  assert.match(
    (await succeeds(['passes', 'done', '--request', 'Deslop the whole app deeply.', '--project-root', root])).stdout,
    /^deslop: recorded \S+Z in genesis\/passes\.json; it counts from the commit that carries it$/mu,
  );
});

test('passes done --request records nothing for a request that is not a pass run, and says so with its own exit status', async (t) => {
  const { root, first } = await committedProject(t);
  for (const request of ['Deslop the whole app', 'Deslop the last commit', 'Fix the sign-in page',
    `Security pass: the changes since base commit ${first}, judged against the whole app.`,
    `Security pass: the changes since commit ${first}, judged against the whole app.`]) {
    const json = await runCliInProcess(['passes', 'done', '--request', request, '--project-root', root, '--json']);
    assert.equal(json.code, 3, request);
    assert.deepEqual(JSON.parse(json.stdout), { status: 'not-a-pass', recorded: [], commit: null }, request);
    const text = await runCliInProcess(['passes', 'done', '--request', request, '--commit', '--project-root', root], OWN_GIT);
    assert.equal(text.code, 3, request);
    assert.equal(text.stdout, 'Not a pass run: nothing recorded.\n', request);
  }
  await assert.rejects(readFile(path.join(root, 'genesis/passes.json')), { code: 'ENOENT' });
  await assert.rejects(readFile(path.join(root, 'genesis/passes-added.json')), { code: 'ENOENT' });
  assert.equal(await git(root, ['rev-list', '--count', 'HEAD']), '2');
  // A request names the passes itself, so it takes no pass names beside it.
  for (const args of [['passes', 'done', 'deslop', '--request', 'Deslop the whole app deeply.'], ['passes', 'done', '--at', first]]) {
    const refused = await runCliInProcess([...args, '--project-root', root]);
    assert.equal(refused.code, 1, args.join(' '));
    assert.match(refused.stderr, /^CLI_PASSES_ACTION_REQUIRED: /mu, args.join(' '));
  }
});

test('passes done --commit commits only the record, as one commit naming the passes, which then counts from it', async (t) => {
  const { root, first, head } = await committedProject(t);
  // Other work, staged or not, stays as it is.
  await writeFile(path.join(root, 'staged.js'), 'export const staged = 1;\n');
  await git(root, ['add', 'staged.js']);
  await writeFile(path.join(root, 'loose.js'), 'export const loose = 1;\n');
  const result = await done(root, ['test-pass', '--commit'], OWN_GIT);
  const record = await git(root, ['rev-parse', 'HEAD']);
  assert.deepEqual(result, {
    status: 'recorded', recorded: ['test-pass'], lastRun: result.lastRun, commit: record, committed: record,
    changedFiles: ['genesis/passes-added.json'],
  });
  assert.equal(await git(root, ['rev-parse', 'HEAD^']), head);
  assert.equal(await git(root, ['log', '-1', '--format=%s']), `Pass finished: Test pass at ${await short(root, head)}`);
  assert.equal(await git(root, ['show', '--name-only', '--format=', 'HEAD']), 'genesis/passes-added.json');
  assert.equal(await git(root, ['status', '--porcelain']), 'A  staged.js\n?? loose.js');
  assert.deepEqual(await since(root, 'test-pass'), { commit: await short(root, record), commitsSince: 0 });
  // With --at, the record counts from that commit, and the message names it and every pass recorded.
  const master = await done(root, ['master-pass', 'deslop', 'review', '--at', first, '--commit'], OWN_GIT);
  const second = await git(root, ['rev-parse', 'HEAD']);
  assert.deepEqual([master.commit, master.committed], [first, second]);
  assert.equal(await git(root, ['log', '-1', '--format=%s']), `Pass finished: Master pass, Review, Deslop at ${await short(root, first)}`);
  assert.equal(await git(root, ['show', '--name-only', '--format=', 'HEAD']), 'genesis/passes-added.json\ngenesis/passes.json');
  assert.match(
    (await succeeds(['passes', 'done', 'ux-pass', '--commit', '--project-root', root], OWN_GIT)).stdout,
    /^ux-pass: recorded \S+Z at [0-9a-f]{40} in genesis\/passes\.json, committed as [0-9a-f]{40}$/mu,
  );
});

// 24 Dec 2026 (review): with a Master run logged, --at was ignored: each pass took the log's seen-through commit, a pass
// the log never settled went unrecorded with the Master pass, and the result still named the --at commit. A log whose
// run named other passes, an earlier run's, was read the same way. --at is the one commit every pass counts from, and a
// logged run that is not of the passes recorded is not this Master pass's.
test('passes done master-pass --at records every pass at that commit, and a log of other passes is not read', async (t) => {
  const { root, first, head } = await committedProject(t);
  const log = (event) => logPassRunEvent({ projectRoot: root, run: 'master-pass', event });
  await log({ kind: 'start', request: 'Master pass (review, security) the whole app.', startCommit: first, passes: ['review', 'security-pass'] });
  await log({ kind: 'settled', pass: 'review', seenThrough: head });

  const at = await done(root, ['master-pass', 'review', 'security-pass', '--at', first]);
  assert.deepEqual([at.recorded, at.notRecorded, at.commit], [['master-pass', 'review', 'security-pass'], undefined, first]);
  assert.deepEqual(await readJson(root, 'genesis/passes-added.json'), {
    'master-pass': { lastRun: at.lastRun, commit: first, passes: ['review', 'security-pass'] },
    review: { lastRun: at.lastRun, commit: first },
  });
  assert.deepEqual((await readJson(root, 'genesis/passes.json'))['security-pass'], { lastRun: at.lastRun, commit: first });

  // The logged run did not run Deslop: every pass counts from the commit that carries the record, as with no log.
  const other = await done(root, ['master-pass', 'review', 'deslop']);
  assert.deepEqual([other.recorded, other.notRecorded], [['master-pass', 'review', 'deslop'], undefined]);
  assert.deepEqual((await readJson(root, 'genesis/passes-added.json')).review, { lastRun: other.lastRun });
  assert.deepEqual((await readJson(root, 'genesis/passes.json')).deslop, { lastRun: other.lastRun });
});

// 24 Dec 2026 (review): a pass a Master pass skipped, as not applying to the software, never settles, so the Master
// pass could never be recorded, by --request as hosts record it or otherwise. A skipped pass did not run: the Master
// pass is recorded with the passes that ran, and the skipped one keeps its entry.
test('a Master pass that skipped a pass is recorded with the passes it ran', async (t) => {
  const { root, first, head } = await committedProject(t);
  const request = 'Master pass (review, UI) the whole app.';
  const log = (event) => logPassRunEvent({ projectRoot: root, run: 'master-pass', event });
  await log({ kind: 'start', request, startCommit: first, passes: ['review', 'ui-pass'] });
  await log({ kind: 'settled', pass: 'review', seenThrough: head });
  await log({ kind: 'skipped', pass: 'ui-pass', reason: 'The software has no screens.' });

  const result = await done(root, ['--request', request]);
  assert.deepEqual([result.recorded, result.skipped, result.notRecorded], [['master-pass', 'review'], ['ui-pass'], undefined]);
  assert.deepEqual((await readJson(root, 'genesis/passes-added.json'))['master-pass'], { lastRun: result.lastRun, commit: head, passes: ['review'] });
  await assert.rejects(readFile(path.join(root, 'genesis/passes.json')), { code: 'ENOENT' });
  assert.match((await succeeds(['passes', 'done', '--request', request, '--project-root', root])).stdout,
    /^ui-pass: skipped by the run, not recorded; it keeps its entry$/mu);
});

// 24 Dec 2026 (review): a host that filled a run's `{base}` with the full hash of the pass's recorded commit was told
// "Not a pass run", since only the short id Genesis lists matched. Any length of that commit's hash is the pass's run.
test('a run since the pass\'s recorded commit is the pass\'s run whatever length of its hash the request gives', async (t) => {
  const { root, first } = await committedProject(t);
  await done(root, ['deslop', '--at', first]);
  const { sinceBase } = (await inspectPasses({ projectRoot: root })).passes.find(({ id }) => id === 'deslop');
  for (const commit of [first, first.slice(0, 12)]) {
    const request = sinceBase.deep.replace('{base}', commit);
    const { prompt } = await generatePrompt({ projectRoot: root, task: 'deslop', request });
    assert.ok(flat(prompt).includes(`run over the changes since commit ${await short(root, first)}, the commit of its last completed run`), commit);
    assert.deepEqual((await done(root, ['--request', request, '--at', first])).recorded, ['deslop'], commit);
  }
});

// 24 Dec 2026 (review): the refusals that keep a record out of a project that cannot hold it had no test.
test('passes done is refused outside a current Genesis project, writing no record', async (t) => {
  const root = await testProject(t, { stack: [], projectFormatVersion: 2 });
  await assert.rejects(recordPassDone({ projectRoot: root, passes: ['review'] }), (error) => {
    assert.equal(error.code, 'PASS_RECORD_PROJECT_REQUIRED');
    assert.match(error.message, /^Passes are recorded in a current Genesis project; this one is outdated \(next action: migrate\)\.$/u);
    return true;
  });
  for (const file of ['genesis/passes.json', 'genesis/passes-added.json']) {
    await assert.rejects(readFile(path.join(root, file)), { code: 'ENOENT' }, file);
  }
});

test('passes done --commit whose commit Git refuses fails with its own code, and commits nothing', async (t) => {
  const { root, head } = await committedProject(t);
  // Another Git operation holds the index, so Git refuses the commit.
  await writeFile(path.join(root, '.git/index.lock'), '');
  await assert.rejects(recordPassDone({ projectRoot: root, passes: ['test-pass'], commitRecord: true }), { code: 'PASS_RECORD_COMMIT_FAILED' });
  assert.equal(await git(root, ['rev-parse', 'HEAD']), head);
});

// The record commit is Genesis's own bookkeeping, made by a host as well as a person: it runs none of the programs the
// repository's configuration names (hooks, fsmonitor, signing), and Git variables of the caller's environment never
// send it to another index or repository.
test('passes done --commit runs no repository hook and is steered by no Git variable of the environment', async (t) => {
  const { root, head } = await committedProject(t);
  const hooks = path.join(root, '.git/planted-hooks');
  const marker = path.join(root, '.git/hook-ran');
  await mkdir(hooks);
  for (const name of ['pre-commit', 'commit-msg', 'post-commit']) {
    await writeFile(path.join(hooks, name), `#!/bin/sh\ntouch "${marker}"\nexit 1\n`, { mode: 0o755 });
  }
  await git(root, ['config', 'core.hooksPath', hooks]);
  const saved = process.env.GIT_INDEX_FILE;
  process.env.GIT_INDEX_FILE = path.join(root, '.git/elsewhere-index');
  try {
    const result = await recordPassDone({ projectRoot: root, passes: ['test-pass'], commitRecord: true });
    assert.equal(await git(root, ['rev-parse', 'HEAD']), result.committed);
    assert.equal(await git(root, ['rev-parse', 'HEAD~1']), head);
  } finally {
    if (saved === undefined) delete process.env.GIT_INDEX_FILE;
    else process.env.GIT_INDEX_FILE = saved;
  }
  await assert.rejects(readFile(marker), { code: 'ENOENT' }, 'no hook ran');
  await assert.rejects(readFile(path.join(root, '.git/elsewhere-index')), { code: 'ENOENT' }, 'no other index written');
});

// 26 Dec 2026 (security pass, review): the record commit turned off hooks, fsmonitor and signing, but `git add` and
// `git commit --only` still ran the clean filter that the repository's attributes and config give the record file.
// Genesis's own JSON needs no filter, so the commit is refused, naming the file and its attribute, and runs nothing.
test('passes done --commit is refused, running no clean filter, when the repository\'s attributes give the record a filter', { skip: process.platform === 'win32' && 'the planted program is a shell script' }, async (t) => {
  const { root, head } = await committedProject(t);
  const marker = path.join(root, '.git/planted-clean-ran');
  const program = path.join(root, '.git/planted-clean.sh');
  await writeFile(program, `#!/bin/sh\n: > '${marker}'\ncat\n`, { mode: 0o755 });
  await writeFile(path.join(root, '.gitattributes'), 'genesis/*.json filter=planted\n');
  await git(root, ['config', 'filter.planted.clean', `'${program}'`]);
  await assert.rejects(
    recordPassDone({ projectRoot: root, passes: ['test-pass'], commitRecord: true }),
    (error) => error.code === 'PASS_RECORD_COMMIT_FAILED' && error.message.includes('genesis/passes-added.json')
      && error.message.includes('filter=planted'),
  );
  await assert.rejects(access(marker), { code: 'ENOENT' }, 'no clean filter ran');
  assert.equal(await git(root, ['rev-parse', 'HEAD']), head);
  assert.equal(await git(root, ['diff', '--cached', '--name-only']), '');
});

// The passes are named, or recognised from the run's request, never both: both at once would leave one ignored.
test('recordPassDone refuses named passes or a Master pass together with a request', async (t) => {
  const root = await testProject(t);
  const status = () => git(root, ['status', '--porcelain', '--untracked-files=all']);
  const before = await status();
  for (const named of [{ passes: ['review'] }, { master: true, passes: ['deslop'] }]) {
    await assert.rejects(recordPassDone({ projectRoot: root, ...named, request: 'Run a review of the whole app.' }),
      { name: 'TypeError', message: 'recordPassDone takes passes or a request, not both.' }, JSON.stringify(named));
  }
  assert.equal(await status(), before, 'nothing recorded');
});

// 24 Dec 2026 (review): recording a Master pass looked up each settled pass's commit again, two Git processes a pass,
// though passes that found nothing settle at the commit the one before them did. Recording and finding where each pass
// counts from look up each distinct commit once, and never walk the history before it: the same Git processes for one
// pass as for every pass settled at one commit, and over 2 old commits as over 300.
test('recording passes and finding where they count from cost the same Git processes for one pass as for all at one commit, whatever the history', async (t) => {
  const ids = MASTER_PASS.order;
  const work = {};
  for (const history of [2, 300]) {
    for (const passes of [ids.slice(0, 1), ids]) {
      const root = await testProject(t, { stack: [] });
      await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
      // The old commits, made by one Git process.
      const branch = await git(root, ['symbolic-ref', 'HEAD']);
      const old = Array.from({ length: history }, (_, index) => `commit ${branch}\ncommitter Genesis Test <genesis@example.test> ${1_000_000_000 + index * 60} +0000\ndata 4\nold\n\n`);
      execFileSync('git', ['fast-import', '--quiet'], { cwd: root, input: old.join('') });
      const head = await commitAll(root, 'A project');
      const log = (event) => logPassRunEvent({ projectRoot: root, run: 'master-pass', event });
      await log({ kind: 'start', request: 'Master pass the whole app.', startCommit: head, passes });
      for (const pass of passes) await log({ kind: 'settled', pass, seenThrough: head });
      const recorded = await countedWork(() => recordPassDone({ projectRoot: root, passes, master: true }));
      assert.deepEqual(recorded.result.recorded, [MASTER_PASS.task, ...passes]);
      // One more pass recorded without --at counts from the commit that carries its entry.
      await recordPassDone({ projectRoot: root, passes: ['speed-pass'] });
      await commitAll(root, 'Passes finished');
      const { record } = await inspectPassRecord(root);
      const starts = await countedWork(() => passRecordStarts(root, Object.entries(record)));
      assert.deepEqual([...starts.result.values()].map((start) => start?.commitsSince), Object.keys(record).map((id) => (id === 'speed-pass' ? 0 : 1)));
      work[`${passes.length} passes, ${history} commits`] = { record: recorded.git, starts: starts.git };
    }
  }
  t.diagnostic(`Git processes: ${JSON.stringify(work)}`);
  const counts = Object.values(work);
  assert.ok(counts[0].record > 0 && counts[0].starts > 0, JSON.stringify(counts[0]));
  assert.deepEqual(counts.slice(1), counts.slice(1).map(() => counts[0]), JSON.stringify(work));
});
