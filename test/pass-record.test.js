import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { migrate, recordPassDone } from '../src/index.js';
import { convertPassRecord, inspectPassRecord, passRecordStarts } from '../src/index/pass-record.js';
import { MASTER_PASS } from '../src/index/passes.js';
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
const readJson = async (root, file) => JSON.parse(await readFile(path.join(root, file), 'utf8'));
// `--commit` commits as the person would, with the repository's own identity; no machine-wide Git settings.
const OWN_GIT = { environment: { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } };

async function done(root, args, options) {
  const result = await runCliInProcess(['passes', 'done', ...args, '--project-root', root, '--json'], options);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

// Where a pass's run since its last one starts: its commit's short id and the commits since, or null.
async function since(root, id) {
  const { record } = await inspectPassRecord(root);
  return (await passRecordStarts(root, [[id, record[id] ?? null]])).get(id);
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

test('passes done records each pass at HEAD, or at --at, in genesis/passes.json, and the pass counts from that commit', async (t) => {
  const { root, first, head } = await committedProject(t);
  const at = await done(root, ['deslop', '--at', await short(root, first)]);
  assert.deepEqual(at, { status: 'recorded', recorded: ['deslop'], lastRun: at.lastRun, commit: first, committed: null, changedFiles: ['genesis/passes.json'] });
  assert.match(at.lastRun, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u);
  const several = await done(root, ['review', 'test-pass']);
  assert.equal(several.commit, head);
  assert.deepEqual(await readJson(root, 'genesis/passes.json'), {
    deslop: { commit: first, lastRun: at.lastRun, verified: null },
    review: { commit: head, lastRun: several.lastRun, verified: null },
    'test-pass': { commit: head, lastRun: several.lastRun, verified: null },
  });
  // The entry names its commit, so it counts from it before and after it is committed, whatever commit carries it.
  assert.deepEqual(await since(root, 'review'), { commit: await short(root, head), commitsSince: 0 });
  await commitAll(root, 'The records');
  assert.deepEqual(await since(root, 'deslop'), { commit: await short(root, first), commitsSince: 2 });
  assert.deepEqual(await since(root, 'review'), { commit: await short(root, head), commitsSince: 1 });
  assert.match((await runCliInProcess(['passes', 'done', 'ux-pass', '--project-root', root])).stdout,
    /^ux-pass: recorded \S+Z at [0-9a-f]{40} in genesis\/passes\.json$/mu);
});

test('passes done refuses an --at outside HEAD\'s history, a pass named twice or unknown, and the Master pass by hand', async (t) => {
  const { root, head } = await committedProject(t);
  const elsewhere = await git(root, ['commit-tree', `${head}^{tree}`, '-p', head, '-m', 'Another branch']);
  for (const at of ['0000000', 'no-such-branch', elsewhere]) {
    const refused = await runCliInProcess(['passes', 'done', 'deslop', '--at', at, '--project-root', root]);
    assert.equal(refused.code, 1, at);
    assert.match(refused.stderr, new RegExp(`^PASS_RECORD_COMMIT_INVALID: "${at}" is not a commit in HEAD's history`, 'u'), at);
  }
  for (const passes of [['deslop', 'deslop'], ['master-pass', 'review'], ['work']]) {
    const refused = await runCliInProcess(['passes', 'done', ...passes, '--project-root', root]);
    assert.equal(refused.code, 1, passes.join(' '));
    assert.match(refused.stderr, /^PASS_RECORD_PASSES_INVALID: /mu, passes.join(' '));
  }
  await assert.rejects(readFile(path.join(root, 'genesis/passes.json')), { code: 'ENOENT' });
});

test('a record of another shape, or of an id that is not a pass, is refused naming the file and the fix', async (t) => {
  const { root, head } = await committedProject(t);
  for (const record of [{ deslop: { commit: head } }, { deslop: { commit: head, lastRun: '2026-12-01T08:00:00Z', verified: 'yes' } }, { work: { commit: head, lastRun: '2026-12-01T08:00:00Z' } },
    { 'master-pass': { commit: head, lastRun: '2026-12-01T08:00:00Z' } }, []]) {
    await writeFile(path.join(root, 'genesis/passes.json'), JSON.stringify(record));
    await assert.rejects(inspectPassRecord(root), (error) => error.code === 'PASS_RECORD_INVALID' && error.message.includes('genesis/passes.json'), JSON.stringify(record));
  }
});

// 26 Dec 2026 (racing on sas): Vibe64's Save rewrote a pass's done commit, and recording refused the stored id. A stored
// id a Save rewrote stands for the commit in HEAD's history that carries the pass's entry, or, for --at, the commit the
// Save made of it.
test('a commit a Save rewrote counts from the commit that carries the entry, or for --at the commit the Save made of it', async (t) => {
  const { root, first } = await committedProject(t);
  await writeFile(path.join(root, 'src/work.js'), 'export const work = 2;\n');
  const done1 = await commitAll(root, 'Deslop work');
  const { committed } = await done(root, ['deslop', '--commit'], OWN_GIT);
  const saved = await save(root, first);
  assert.equal(await git(root, ['merge-base', '--is-ancestor', done1, 'HEAD']).catch(() => 'gone'), 'gone');
  assert.deepEqual(await since(root, 'deslop'), { commit: await short(root, saved), commitsSince: 0 });
  // --at a commit the Save rewrote: the commit the Save made of it, which has its tree.
  assert.equal((await done(root, ['speed-pass', '--at', committed])).commit, saved);
  await git(root, ['checkout', '--', '.']);
  // A Master pass is recorded alone, with the passes it ran, at its last pass's done commit, rewritten the same way.
  const master = await recordPassDone({ projectRoot: root, passes: ['deslop', 'review'], master: true, at: committed });
  assert.deepEqual(master.recorded, ['master-pass']);
  const record = await readJson(root, 'genesis/passes.json');
  assert.deepEqual(record['master-pass'], { commit: saved, lastRun: master.lastRun, passes: ['review', 'deslop'] });
  assert.equal(record.review, undefined);
  // An id neither HEAD's history nor a commit with its tree holds: refused.
  await assert.rejects(recordPassDone({ projectRoot: root, passes: ['quality-pass'], master: true, at: '0'.repeat(40) }), { code: 'PASS_RECORD_COMMIT_INVALID' });
});

// 26 Dec 2026 (security pass): finding the commit that carries an entry ran the textconv program of a diff driver the
// repository names for the record file, and searched its output. Genesis's search reads the record itself.
test('the commit that carries an entry is found with no textconv program the repository names', { skip: process.platform === 'win32' && 'the planted program is a shell script' }, async (t) => {
  const { root, first } = await committedProject(t);
  const marker = await plantTextconv(root, '*.json');
  await done(root, ['deslop', '--commit'], OWN_GIT);
  const saved = await save(root, first);
  assert.deepEqual(await since(root, 'deslop'), { commit: await short(root, saved), commitsSince: 0 });
  await assert.rejects(access(marker), { code: 'ENOENT' });
});

// 27 Dec 2026: Genesis 1.12.0 keeps the record in one file, every entry naming its commit; genesis/passes-added.json and
// entries holding only a time, as earlier releases wrote them, are converted once.
test('the record as earlier releases wrote it is converted once: one file, every entry given the commit that carries it', async (t) => {
  const { root, first, head } = await committedProject(t);
  await writeFile(path.join(root, 'genesis/passes.json'), `${JSON.stringify({ deslop: '2026-12-01T08:00:00Z', 'ux-pass': { commit: first, lastRun: '2026-12-02T08:00:00Z' } }, null, 2)}\n`);
  await writeFile(path.join(root, 'genesis/passes-added.json'), `${JSON.stringify({ review: { lastRun: '2026-12-03T08:00:00Z' }, 'master-pass': { lastRun: '2026-12-03T08:00:00Z', passes: ['review'] } }, null, 2)}\n`);
  const carrier = await commitAll(root, 'Records as 1.11 wrote them');
  // An entry no commit carries yet has no commit to take.
  const record = await readJson(root, 'genesis/passes.json');
  await writeFile(path.join(root, 'genesis/passes.json'), JSON.stringify({ ...record, 'speed-pass': { lastRun: '2026-12-04T08:00:00Z' } }));

  assert.deepEqual(await convertPassRecord(root), { changedFiles: ['genesis/passes.json', 'genesis/passes-added.json'] });
  assert.deepEqual(await readJson(root, 'genesis/passes.json'), {
    deslop: { commit: carrier, lastRun: '2026-12-01T08:00:00Z' },
    'master-pass': { commit: carrier, lastRun: '2026-12-03T08:00:00Z', passes: ['review'] },
    review: { commit: carrier, lastRun: '2026-12-03T08:00:00Z' },
    'ux-pass': { commit: first, lastRun: '2026-12-02T08:00:00Z' },
  });
  await assert.rejects(readFile(path.join(root, 'genesis/passes-added.json')), { code: 'ENOENT' });
  assert.deepEqual(await convertPassRecord(root), { changedFiles: [] }, 'once');
  assert.notEqual(head, carrier);
});

test('recording converts the record first and commits the conversion with it; genesis migrate converts it too', async (t) => {
  const { root, head } = await committedProject(t);
  await writeFile(path.join(root, 'genesis/passes-added.json'), `${JSON.stringify({ review: '2026-12-03T08:00:00Z' }, null, 2)}\n`);
  const carrier = await commitAll(root, 'A record as 1.10 wrote it');
  const result = await done(root, ['test-pass', '--commit'], OWN_GIT);
  assert.deepEqual(result.changedFiles, ['genesis/passes.json', 'genesis/passes-added.json']);
  assert.equal(await git(root, ['show', '--name-status', '--format=', 'HEAD']), 'D\tgenesis/passes-added.json\nA\tgenesis/passes.json');
  assert.deepEqual(Object.keys(await readJson(root, 'genesis/passes.json')), ['review', 'test-pass']);
  assert.equal((await readJson(root, 'genesis/passes.json')).review.commit, carrier);

  const other = await committedProject(t);
  await writeFile(path.join(other.root, 'genesis/passes-added.json'), `${JSON.stringify({ review: '2026-12-03T08:00:00Z' }, null, 2)}\n`);
  await commitAll(other.root, 'A record as 1.10 wrote it');
  const migrated = await migrate({ projectRoot: other.root });
  assert.ok(migrated.changedFiles.includes('genesis/passes-added.json'), migrated.changedFiles.join(', '));
  assert.ok((await readJson(other.root, 'genesis/passes.json')).review.commit);
  assert.notEqual(head, carrier);
});

// 28 Dec 2026 (review): a record as earlier releases wrote it was refused by every reader with "fix or remove the
// entry", steering an agent to delete the pass history, and passes-added.json was silently ignored. A reader names the
// one-time conversion instead.
test('a record not yet converted is refused by every reader, naming genesis migrate, never removing it', async (t) => {
  const { root, head } = await committedProject(t);
  for (const [file, record] of [
    ['genesis/passes.json', { deslop: '2026-12-01T08:00:00Z' }],
    ['genesis/passes.json', { deslop: { lastRun: '2026-12-01T08:00:00Z' } }],
    ['genesis/passes-added.json', { review: { commit: head, lastRun: '2026-12-01T08:00:00Z' } }],
  ]) {
    await writeFile(path.join(root, file), JSON.stringify(record));
    await assert.rejects(inspectPassRecord(root), (error) => error.code === 'PASS_RECORD_CONVERSION_REQUIRED'
      && error.message.includes('genesis migrate') && !/remove/u.test(error.message), JSON.stringify(record));
    await git(root, ['clean', '-qfd', 'genesis']);
    await git(root, ['checkout', '--', '.']);
  }
});

// 28 Dec 2026 (review): a refused `passes done` had already converted the record and deleted passes-added.json.
test('a refused passes done leaves the record exactly as it was', async (t) => {
  const { root } = await committedProject(t);
  const old = `${JSON.stringify({ review: '2026-12-03T08:00:00Z' }, null, 2)}\n`;
  await writeFile(path.join(root, 'genesis/passes-added.json'), old);
  await commitAll(root, 'A record as 1.10 wrote it');
  const refused = await runCliInProcess(['passes', 'done', 'deslop', '--at', 'no-such-commit', '--project-root', root]);
  assert.equal(refused.code, 1);
  assert.equal(await readFile(path.join(root, 'genesis/passes-added.json'), 'utf8'), old);
  await assert.rejects(readFile(path.join(root, 'genesis/passes.json')), { code: 'ENOENT' });
});

test('passes done --commit commits only the record, as one commit naming the passes and the commit they count from', async (t) => {
  const { root, first, head } = await committedProject(t);
  // Other work, staged or not, stays as it is.
  await writeFile(path.join(root, 'staged.js'), 'export const staged = 1;\n');
  await git(root, ['add', 'staged.js']);
  await writeFile(path.join(root, 'loose.js'), 'export const loose = 1;\n');
  const result = await done(root, ['test-pass', '--commit'], OWN_GIT);
  const record = await git(root, ['rev-parse', 'HEAD']);
  assert.deepEqual(result, {
    status: 'recorded', recorded: ['test-pass'], lastRun: result.lastRun, commit: head, committed: record, changedFiles: ['genesis/passes.json'],
  });
  assert.equal(await git(root, ['rev-parse', 'HEAD^']), head);
  assert.equal(await git(root, ['log', '-1', '--format=%s']), `Pass finished: Test pass at ${await short(root, head)} (focused tests only)`);
  assert.equal(await git(root, ['show', '--name-only', '--format=', 'HEAD']), 'genesis/passes.json');
  assert.equal(await git(root, ['status', '--porcelain']), 'A  staged.js\n?? loose.js');
  await done(root, ['deslop', 'review', '--at', first, '--commit'], OWN_GIT);
  assert.equal(await git(root, ['log', '-1', '--format=%s']), `Pass finished: Deslop, Review at ${await short(root, first)} (focused tests only)`);
});

test('passes done is refused outside a current Genesis project, writing no record', async (t) => {
  const root = await testProject(t, { stack: [], projectFormatVersion: 2 });
  await assert.rejects(recordPassDone({ projectRoot: root, passes: ['review'] }), (error) => {
    assert.equal(error.code, 'PASS_RECORD_PROJECT_REQUIRED');
    assert.match(error.message, /^Passes are recorded in a current Genesis project; this one is outdated \(next action: migrate\)\.$/u);
    return true;
  });
  await assert.rejects(readFile(path.join(root, 'genesis/passes.json')), { code: 'ENOENT' });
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
    (error) => error.code === 'PASS_RECORD_COMMIT_FAILED' && error.message.includes('genesis/passes.json')
      && error.message.includes('filter=planted'),
  );
  await assert.rejects(access(marker), { code: 'ENOENT' }, 'no clean filter ran');
  assert.equal(await git(root, ['rev-parse', 'HEAD']), head);
  assert.equal(await git(root, ['diff', '--cached', '--name-only']), '');
});

// 24 Dec 2026 (review): recording looked up each pass's commit again, though passes done at one commit share it.
// Recording and finding where each pass counts from look up each distinct commit once, and never walk the history
// before it: the same Git processes for one pass as for every pass at one commit, and over 2 old commits as over 300.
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
      const recorded = await countedWork(() => recordPassDone({ projectRoot: root, passes, at: head }));
      assert.deepEqual(recorded.result.recorded, passes);
      await commitAll(root, 'Passes finished');
      const { record } = await inspectPassRecord(root);
      const starts = await countedWork(() => passRecordStarts(root, Object.entries(record)));
      assert.deepEqual([...starts.result.values()].map((start) => start?.commitsSince), Object.keys(record).map(() => 1));
      work[`${passes.length} passes, ${history} commits`] = { record: recorded.git, starts: starts.git };
    }
  }
  t.diagnostic(`Git processes: ${JSON.stringify(work)}`);
  const counts = Object.values(work);
  assert.ok(counts[0].record > 0 && counts[0].starts > 0, JSON.stringify(counts[0]));
    assert.deepEqual(counts.slice(1), counts.slice(1).map(() => counts[0]), JSON.stringify(work));
});
