import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fsPromises, { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { inspectChanges } from '../src/index.js';
import { changedSince } from '../src/index/source-size.js';
import { countedWork, plantTextconv, runCliInProcess, testProject } from './helpers.js';

const exec = promisify(execFile);
const git = (root, args) => exec('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root });
const commitAll = async (root) => {
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', 'Snapshot']);
  return (await git(root, ['rev-parse', 'HEAD'])).stdout.trim();
};
const lines = (count, label) => Array.from({ length: count }, (_, index) => `${label} ${index + 1}`).join('\n') + '\n';

// 18 Dec 2026: a pass rerun since its own commit read every file the changes touched, so after a broad pass it cost a
// whole-app run. It now reads the changed ranges Genesis lists, each with its context, and covers the whole app only
// when the changes reach half the project's source lines.
// 29 Dec 2026 (whs2): 3,455 changed files and big data JSON files since the last Review made one `git diff` exceed
// the 32 MiB output buffer, so `inspect changes` and `pass start --since-last` failed with "git exceeded its diagnostic
// output limit". The diff is read as it comes, keeping only its file and hunk headers.
test('inspect changes reads a diff larger than any output buffer, keeping only its headers', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': lines(40, 'a') } });
  const base = await commitAll(root);
  // A generated data file of about 40 MiB, one long line among many, and an ordinary source edit.
  const row = `${'x'.repeat(90)}\n`;
  await mkdir(path.join(root, 'data'), { recursive: true });
  await writeFile(path.join(root, 'data/huge.json'), `${'y'.repeat(2 * 1024 * 1024)}\n${row.repeat(440_000)}`);
  const a = (await readFile(path.join(root, 'src/a.js'), 'utf8')).split('\n');
  a[19] = 'changed 20';
  await writeFile(path.join(root, 'src/a.js'), a.join('\n'));
  await commitAll(root);
  const changes = await inspectChanges({ projectRoot: root, since: base });
  assert.deepEqual(changes.files.map(({ path: file, ranges, changedLines }) => [file, ranges, changedLines]), [
    ['data/huge.json', [{ start: 1, end: 440_001 }], 440_001],
    ['src/a.js', [{ start: 10, end: 30 }], 1],
  ]);
  assert.equal(changes.share, changes.changedLines / changes.sourceLines);
  assert.equal(changes.changedLines, 440_002);
});

// 29 Dec 2026 (owner): every pass ends with its own Review and Deslop of its whole diff, so a Review since it last ran
// leaves out the lines a completed pass run already reviewed (its record's base..commit) and nobody changed since.
test('a Review since a commit leaves out what a pass run already reviewed, and reads hand edits, also inside a pass\'s span', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': lines(60, 'a') } });
  const base = await commitAll(root);
  const edit = async (changes) => {
    const text = (await readFile(path.join(root, 'src/a.js'), 'utf8')).split('\n');
    for (const [line, value] of Object.entries(changes)) text[Number(line) - 1] = value;
    await writeFile(path.join(root, 'src/a.js'), text.join('\n'));
    return commitAll(root);
  };
  const dataBase = base;
  const dataDone = await edit({ 10: 'data 10', 20: 'data 20' });
  const deslopDone = await edit({ 30: 'deslop 30' });
  await edit({ 50: 'by hand 50' });
  await edit({ 10: 'by hand again 10' });
  const entry = (commit, from) => ({ commit, lastRun: '2026-12-29T08:00:00Z', verified: null, base: from });
  await writeFile(path.join(root, 'genesis/passes.json'), JSON.stringify({ 'data-pass': entry(dataDone, dataBase), deslop: entry(deslopDone, dataDone) }));

  const all = await inspectChanges({ projectRoot: root, since: base });
  assert.equal(all.changedLines, 4);
  const review = await inspectChanges({ projectRoot: root, since: base, pass: 'review' });
  assert.deepEqual(review.files, [{ path: 'src/a.js', ranges: [{ start: 1, end: 20 }, { start: 40, end: 60 }], changedLines: 2 }]);
  assert.deepEqual(review.reviewed, [
    { pass: 'data-pass', base: dataBase, commit: dataDone, ranges: 1, lines: 1 },
    { pass: 'deslop', base: dataDone, commit: deslopDone, ranges: 1, lines: 1 },
  ]);
  assert.equal(review.changedLines, 2);
  assert.equal(review.share, 2 / review.sourceLines);
});

// A Save rewrites a pass run's commits into one (same tree, new parent): its span is then the commit the Save made,
// found as the commit that carries the entry, from the saved version the run grew from.
test('a pass run\'s reviewed span holds after a Save rewrote its base and its commit', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': lines(60, 'a') } });
  const saved = await commitAll(root);
  const edit = async (line, value) => {
    const text = (await readFile(path.join(root, 'src/a.js'), 'utf8')).split('\n');
    text[line - 1] = value;
    await writeFile(path.join(root, 'src/a.js'), text.join('\n'));
    return commitAll(root);
  };
  const runBase = await edit(5, 'before the run 5');
  const done = await edit(30, 'pass 30');
  await writeFile(path.join(root, 'genesis/passes.json'), `${JSON.stringify({ deslop: { base: runBase, commit: done, lastRun: '2026-12-29T08:00:00Z', verified: null } }, null, 2)}\n`);
  await commitAll(root);
  const rewritten = (await git(root, ['commit-tree', 'HEAD^{tree}', '-p', saved, '-m', 'Save'])).stdout.trim();
  await git(root, ['reset', '-q', '--soft', rewritten]);
  await edit(50, 'by hand 50');
  const review = await inspectChanges({ projectRoot: root, since: saved, pass: 'review' });
  assert.deepEqual(review.files.map(({ ranges }) => ranges), [[{ start: 40, end: 60 }]]);
  assert.deepEqual(review.reviewed.map(({ pass, base, commit, lines: left }) => [pass, base, commit, left]), [['deslop', saved, rewritten, 2]]);
});

// 29 Dec 2026 (operator): whs2's next Review would blame about 1,461 changed files. A review's blames run in a bounded
// pool, one per changed file, so the Git processes follow the changed files and the time is known.
// 29 Dec 2026 (vibe64-next): a commit moved every file (public/X -> X, about 4,700 paths, contents unchanged), and the
// diff, read without renames, made each a new file: the share reached 100% and every pass fell back to the whole app.
// A moved file is followed, and only its changed lines are read.
test('a run since a commit follows moved files: a move alone reads nothing, a changed line in a moved file reads only that line', async (t) => {
  const files = Object.fromEntries(Array.from({ length: 6 }, (_, index) => [`public/src/f${index}.js`, lines(40, `f${index}`)]));
  const root = await testProject(t, { files });
  const base = await commitAll(root);
  await git(root, ['mv', 'public/src', 'src']);
  const moved = path.join(root, 'src/f0.js');
  await writeFile(moved, (await readFile(moved, 'utf8')).replace('f0 20\n', 'changed 20\n'));
  await commitAll(root);
  for (const pass of [null, 'review']) {
    const changes = await inspectChanges({ projectRoot: root, since: base, pass });
    assert.deepEqual(changes.files, [{ path: 'src/f0.js', ranges: [{ start: 10, end: 30 }], changedLines: 1 }], String(pass));
    assert.deepEqual(changes.deleted, [], String(pass));
    assert.equal(changes.changedLines, 1);
    assert.equal(changes.fallback, false);
  }
  // The Master pass's size and the Program a run over changes carries follow the same files.
  assert.deepEqual(await changedSince(root, base), ['src/f0.js']);
});

test('a Review since a commit blames each changed file once, whatever its count: 60 files and 300', async (t) => {
  const work = {};
  for (const count of [60, 300]) {
    const files = Object.fromEntries(Array.from({ length: count }, (_, index) => [`src/f${index}.js`, lines(30, `f${index}`)]));
    const root = await testProject(t, { files });
    const base = await commitAll(root);
    // A pass run changes the first half; then a hand edit touches every file.
    for (let index = 0; index < count / 2; index += 1) await writeFile(path.join(root, `src/f${index}.js`), lines(30, `f${index}`).replace(`f${index} 5\n`, 'pass 5\n'));
    const done = await commitAll(root);
    for (let index = 0; index < count; index += 1) {
      const file = path.join(root, `src/f${index}.js`);
      await writeFile(file, (await readFile(file, 'utf8')).replace(`f${index} 25\n`, 'hand 25\n'));
    }
    await commitAll(root);
    await writeFile(path.join(root, 'genesis/passes.json'), JSON.stringify({ deslop: { commit: done, lastRun: '2026-12-29T08:00:00Z', verified: null, base } }));
    const started = performance.now();
    const counted = await countedWork(() => inspectChanges({ projectRoot: root, since: base, pass: 'review' }));
    const ms = Math.round(performance.now() - started);
    const blames = counted.processes.filter(({ command, args }) => command === 'git' && args.includes('blame')).length;
    assert.equal(blames, count);
    assert.deepEqual(counted.result.reviewed.map(({ pass, lines: left }) => [pass, left]), [['deslop', count / 2]]);
    assert.equal(counted.result.changedLines, count);
    work[count] = { blames, others: counted.git - blames, ms };
  }
  t.diagnostic(`inspect changes --pass review: ${JSON.stringify(work)}`);
  // Everything but the blames costs the same at both sizes.
  assert.equal(work[60].others, work[300].others, JSON.stringify(work));
});

test('inspect changes lists each changed range with its context, and falls back to the whole app at half the source', async (t) => {
  const root = await testProject(t, { files: {
    'src/big.js': lines(300, 'line'),
    'src/small.js': lines(20, 'small'),
    'src/gone.js': 'gone\n',
    'src/naïve.js': lines(5, 'naive'),
    'test/big.test.js': lines(10, 'check'),
  } });
  const stack = path.join(root, 'genesis/stack.md');
  await writeFile(stack, `${await readFile(stack, 'utf8')}\n## Test locations\n\n- \`test/\`\n`);
  const base = await commitAll(root);

  // Three separate edits in a large file, a deletion-only edit, a removed file, a lockfile and a declared test file.
  const big = (await readFile(path.join(root, 'src/big.js'), 'utf8')).split('\n');
  big[49] = 'changed 50';
  big[149] = 'changed 150';
  big[249] = 'changed 250';
  await writeFile(path.join(root, 'src/big.js'), big.join('\n'));
  const small = (await readFile(path.join(root, 'src/small.js'), 'utf8')).split('\n');
  small.splice(4, 1);
  await writeFile(path.join(root, 'src/small.js'), small.join('\n'));
  await git(root, ['rm', '-q', 'src/gone.js']);
  // Git quotes a path with characters outside ASCII unless told not to; such a file is still in the inventory.
  await writeFile(path.join(root, 'src/naïve.js'), lines(5, 'naive').replace('naive 3', 'changed 3'));
  await writeFile(path.join(root, 'package-lock.json'), '{}\n');
  await writeFile(path.join(root, 'test/big.test.js'), lines(11, 'check'));
  await commitAll(root);

  const changes = await inspectChanges({ projectRoot: root, since: base, pass: 'review' });
  assert.deepEqual(changes.files, [
    { path: 'src/big.js', ranges: [{ start: 40, end: 60 }, { start: 140, end: 160 }, { start: 240, end: 260 }], changedLines: 3 },
    { path: 'src/naïve.js', ranges: [{ start: 1, end: 5 }], changedLines: 1 },
    { path: 'src/small.js', ranges: [{ start: 1, end: 15 }], changedLines: 1 },
  ]);
  assert.deepEqual(changes.deleted, ['src/gone.js']);
  assert.equal(changes.since, base);
  assert.equal(changes.threshold, 0.5);
  assert.equal(changes.fallback, false);
  assert.equal(changes.changedLines, 5);
  // Without the review, the declared test file is source the run reads.
  assert.ok((await inspectChanges({ projectRoot: root, since: base })).files.some(({ path: file }) => file === 'test/big.test.js'));

  const plain = await runCliInProcess(['inspect', 'changes', '--since', base, '--pass', 'review', '--project-root', root]);
  assert.equal(plain.code, 0, plain.stderr);
  assert.match(plain.stdout, /^src\/big\.js:40-60\nsrc\/big\.js:140-160\nsrc\/big\.js:240-260\nsrc\/naïve\.js:1-5\nsrc\/small\.js:1-15\nshare: [\d.]+% of [\d,]+ source lines \(whole app at 50%\)\n$/u);
  const json = JSON.parse((await runCliInProcess(['inspect', 'changes', '--since', base, '--project-root', root, '--json'])).stdout);
  assert.equal(json.inspection, 'changes');

  // Rewriting half the source or more makes the run cover the whole app.
  const sinceSmall = (await git(root, ['rev-parse', 'HEAD'])).stdout.trim();
  await writeFile(path.join(root, 'src/big.js'), lines(300, 'rewritten'));
  await commitAll(root);
  assert.equal((await inspectChanges({ projectRoot: root, since: sinceSmall })).fallback, true);
  assert.match((await runCliInProcess(['inspect', 'changes', '--since', sinceSmall, '--project-root', root])).stdout,
    /\nshare: [\d.]+% of [\d,]+ source lines \(whole app at 50%: this run covers the whole app\)\n$/u);

  // 21 Dec 2026: a new file not yet committed was missing from the listing, since `git diff <commit>` leaves out
  // untracked files, so a run over the changes never read it. It is listed whole, like a committed new file.
  await writeFile(path.join(root, 'src/fresh.js'), lines(4, 'fresh'));
  assert.deepEqual((await inspectChanges({ projectRoot: root, since: sinceSmall })).files.find(({ path: file }) => file === 'src/fresh.js'),
    { path: 'src/fresh.js', ranges: [{ start: 1, end: 4 }], changedLines: 4 });

  await assert.rejects(inspectChanges({ projectRoot: root, since: 'deadbeef' }), { code: 'CHANGES_COMMIT_INVALID' });
  // A real commit outside HEAD's history is refused too: the changes since it are not this branch's.
  const aside = (await git(root, ['commit-tree', 'HEAD^{tree}', '-m', 'Aside'])).stdout.trim();
  await assert.rejects(inspectChanges({ projectRoot: root, since: aside }), { code: 'CHANGES_COMMIT_INVALID' });
  const missing = await runCliInProcess(['inspect', 'changes', '--project-root', root]);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /requires --since <commit>/u);
});

// 21 Dec 2026: the person asked whether a pass's ranges stay right when it runs a week after another pass and moves
// lines with its own fixes. This plays such a run with Git and checks every listing against the files on disk: each
// changed line (marked CHANGE or FIX) is inside a listed range, and each listed range holds a changed line.
test('ranges listed again at each step of a run are where the changed lines are in the files then', async (t) => {
  const root = await testProject(t, { files: {
    'src/a.js': lines(300, 'a'),
    'src/b.js': lines(100, 'b'),
    'src/gone.js': 'gone\n',
  } });
  const base = await commitAll(root);
  const file = (name) => path.join(root, 'src', name);
  const edit = async (name, change) => {
    const text = (await readFile(file(name), 'utf8')).split('\n');
    change(text);
    await writeFile(file(name), text.join('\n'));
  };
  // Every changed line, found in the files as they are now, against every range Genesis lists now.
  const check = async (step) => {
    const listing = await inspectChanges({ projectRoot: root, since: base });
    const marked = new Map();
    for (const name of ['a.js', 'b.js', 'c.js']) {
      const text = await readFile(file(name), 'utf8').catch(() => null);
      if (text === null) continue;
      const at = text.split('\n').flatMap((line, index) => (/CHANGE|FIX/u.test(line) ? [index + 1] : []));
      if (at.length) marked.set(`src/${name}`, at);
    }
    const listed = new Map(listing.files.map(({ path: name, ranges }) => [name, ranges]));
    assert.deepEqual([...listed.keys()].sort(), [...marked.keys()].sort(), `${step}: the files listed are the files changed`);
    for (const [name, at] of marked) {
      const ranges = listed.get(name);
      for (const line of at) assert.ok(ranges.some(({ start, end }) => start <= line && line <= end), `${step}: ${name}:${line} is in a listed range`);
      for (const { start, end } of ranges) assert.ok(at.some((line) => start <= line && line <= end), `${step}: ${name}:${start}-${end} holds a changed line`);
    }
    assert.deepEqual(listing.deleted, ['src/gone.js'], step);
    return listing;
  };

  // A week of other work: an edit, five lines added above it, an edit in another file, a removed file.
  await edit('a.js', (text) => { text[99] = 'CHANGE edited 100'; });
  await edit('a.js', (text) => { text.splice(19, 0, ...Array.from({ length: 5 }, (_, n) => `CHANGE added ${n + 1}`)); });
  await edit('b.js', (text) => { text[49] = 'CHANGE edited b50'; });
  await git(root, ['rm', '-q', 'src/gone.js']);
  await commitAll(root);
  const first = await check('the pass starts');
  assert.deepEqual(first.files.find(({ path: name }) => name === 'src/a.js').ranges, [{ start: 10, end: 34 }, { start: 95, end: 115 }]);

  // The pass's own fix adds three lines near the top: the edit at 105 moves to 108, and the listing follows it.
  await edit('a.js', (text) => { text.splice(9, 0, 'FIX one', 'FIX two', 'FIX three'); });
  await commitAll(root);
  const second = await check('after the pass commits a fix');
  assert.ok(second.files.find(({ path: name }) => name === 'src/a.js').ranges.some(({ start, end }) => start <= 108 && 108 <= end));

  // An edit not yet committed, and a new file not yet committed, are changes too.
  await edit('a.js', (text) => { text[280] = 'CHANGE not committed'; });
  await writeFile(file('c.js'), 'CHANGE new one\nCHANGE new two\n');
  await check('with work not yet committed');

  // A fix that puts b.js back as it was leaves nothing there to read.
  await edit('b.js', (text) => { text[49] = 'b 50'; });
  const last = await check('after a fix undoes a change');
  assert.equal(last.files.some(({ path: name }) => name === 'src/b.js'), false);
});

// 24 Dec 2026 (review): Git ends a `---`/`+++` name that holds a space with a tab, and quotes one that holds a quote or
// a backslash, so such a changed file was left out of the listing, and a removed one listed with the tab.
test('inspect changes lists a changed or removed file whatever its name holds', { skip: process.platform === 'win32' && 'Windows file names cannot hold a quote or a backslash' }, async (t) => {
  const root = await testProject(t, { files: {
    'src/my file.js': lines(40, 'spaced'),
    'src/say "hi".js': lines(5, 'quoted'),
    'src/old file.js': 'old\n',
    // Git writes a control character in a name as an octal escape.
    'src/bell\x01.js': lines(5, 'bell'),
  } });
  const base = await commitAll(root);
  await writeFile(path.join(root, 'src/my file.js'), lines(40, 'spaced').replace('spaced 20\n', 'changed 20\n'));
  await writeFile(path.join(root, 'src/say "hi".js'), lines(5, 'quoted').replace('quoted 3\n', 'changed 3\n'));
  await writeFile(path.join(root, 'src/bell\x01.js'), lines(5, 'bell').replace('bell 2\n', 'changed 2\n'));
  await git(root, ['rm', '-q', 'src/old file.js']);
  await commitAll(root);
  const changes = await inspectChanges({ projectRoot: root, since: base });
  assert.deepEqual(changes.files, [
    { path: 'src/bell\x01.js', ranges: [{ start: 1, end: 5 }], changedLines: 1 },
    { path: 'src/my file.js', ranges: [{ start: 10, end: 30 }], changedLines: 1 },
    { path: 'src/say "hi".js', ranges: [{ start: 1, end: 5 }], changedLines: 1 },
  ]);
  assert.deepEqual(changes.deleted, ['src/old file.js']);
});

// 24 Dec 2026 (review): with no context lines, an added line "++ more" is printed "+++ more" and a removed line
// "-- note" "--- note", and both were read as a file's header, so the file's later changes were lost.
test('inspect changes takes no changed line for a file header', async (t) => {
  const sql = lines(60, 'sql').replace('sql 10\n', '-- note\n');
  const root = await testProject(t, { files: { 'src/query.sql': sql, 'src/after.js': lines(5, 'after') } });
  const base = await commitAll(root);
  await writeFile(path.join(root, 'src/query.sql'), sql.replace('-- note\n', '++ more\n').replace('sql 50\n', 'changed 50\n'));
  await writeFile(path.join(root, 'src/after.js'), lines(5, 'after').replace('after 2\n', 'changed 2\n'));
  const changes = await inspectChanges({ projectRoot: root, since: base });
  assert.deepEqual(changes.files, [
    { path: 'src/after.js', ranges: [{ start: 1, end: 5 }], changedLines: 1 },
    { path: 'src/query.sql', ranges: [{ start: 1, end: 20 }, { start: 40, end: 60 }], changedLines: 2 },
  ]);
  assert.deepEqual(changes.deleted, []);
});

// 24 Dec 2026 (review): removed files were listed whatever they were, a lockfile and Genesis's own files among them,
// while only the project's own source counts.
test('inspect changes lists only removed files of the project\'s own source', async (t) => {
  const root = await testProject(t, { files: {
    'src/gone.js': 'gone\n',
    'genesis/notes.md': 'notes\n',
    'package-lock.json': '{}\n',
  } });
  const base = await commitAll(root);
  await git(root, ['rm', '-q', 'src/gone.js', 'genesis/notes.md', 'package-lock.json']);
  await commitAll(root);
  assert.deepEqual((await inspectChanges({ projectRoot: root, since: base })).deleted, ['src/gone.js']);
});

// 24 Dec 2026 (test pass): the review leaves out the declared test files, but it judged a removed one by the files
// still on disk, so a removed test file was listed for the review to read.
test('the review lists no removed declared test file', async (t) => {
  const root = await testProject(t, { files: { 'src/gone.js': 'gone\n', 'test/gone.test.js': 'check\n', 'test/kept.test.js': 'check\n' } });
  const stack = path.join(root, 'genesis/stack.md');
  await writeFile(stack, `${await readFile(stack, 'utf8')}\n## Test locations\n\n- \`test/\`\n`);
  const base = await commitAll(root);
  await git(root, ['rm', '-q', 'src/gone.js', 'test/gone.test.js']);
  await commitAll(root);
  assert.deepEqual((await inspectChanges({ projectRoot: root, since: base, pass: 'review' })).deleted, ['src/gone.js']);
  assert.deepEqual((await inspectChanges({ projectRoot: root, since: base })).deleted, ['src/gone.js', 'test/gone.test.js']);
});

// Genesis's own files (its Agent Skill copies and Codex hooks, tracked or not) and a folder the Stack discovers
// packages in are never the project's own source, changed or removed; a file removed but not yet committed is removed.
test('inspect changes leaves out Genesis\'s own files and package folders, and lists a removal not yet committed', async (t) => {
  const own = ['.agents/skills/genesis-project/SKILL.md', '.codex/hooks.json', 'node_modules/kit/index.js'];
  const root = await testProject(t, {
    sections: [{ name: 'Package discovery', lines: ['### Discovery `npm`: Direct dependencies', '- Adapter: `npm`', '- Manifest: `package.json`', '- Package root: `node_modules`'] }],
    files: { 'package.json': '{"dependencies":{"kit":"*"}}\n', '.codex/hooks.json': '{}\n', 'node_modules/kit/index.js': lines(5, 'kit'), 'src/kept.js': lines(5, 'kept'), 'src/dropped.js': lines(5, 'dropped'), 'src/removed.js': 'removed\n' },
  });
  await git(root, ['add', '--force', ...own]);
  const base = await commitAll(root);
  for (const file of own) await writeFile(path.join(root, file), lines(3, 'changed'));
  await writeFile(path.join(root, 'src/kept.js'), lines(5, 'kept').replace('kept 2\n', 'changed 2\n'));
  await git(root, ['rm', '-q', 'src/removed.js']);
  await commitAll(root);
  await rm(path.join(root, 'src/dropped.js'));
  const changes = await inspectChanges({ projectRoot: root, since: base });
  assert.deepEqual(changes.files, [{ path: 'src/kept.js', ranges: [{ start: 1, end: 5 }], changedLines: 1 }]);
  assert.deepEqual(changes.deleted, ['src/dropped.js', 'src/removed.js']);
  await git(root, ['rm', '-q', '--force', ...own]);
  assert.deepEqual((await inspectChanges({ projectRoot: root, since: base })).deleted, ['src/dropped.js', 'src/removed.js']);
});

// A change that holds no line to read, such as a mode change or a binary file, lists nothing, committed or new.
test('inspect changes lists no mode change and no binary file', async (t) => {
  const root = await testProject(t, { files: { 'src/run.sh': lines(5, 'echo'), 'src/logo.png': Buffer.from([0x89, 0x50, 0x00, 0x0a]) } });
  const base = await commitAll(root);
  await chmod(path.join(root, 'src/run.sh'), 0o755);
  await writeFile(path.join(root, 'src/logo.png'), Buffer.from([0x89, 0x50, 0x00, 0x0b]));
  await commitAll(root);
  await writeFile(path.join(root, 'src/new.png'), Buffer.from([0x00, 0x01, 0x0a]));
  const changes = await inspectChanges({ projectRoot: root, since: base });
  assert.deepEqual(changes.files, []);
  assert.equal(changes.changedLines, 0);
});

// 26 Dec 2026 (security pass): a diff driver the repository's attributes and config name ran its textconv program on
// every `inspect changes`, and the ranges listed were those of the program's output. Genesis's diff reads the files.
test('inspect changes runs no textconv program the repository names, and lists the ranges of the files themselves', { skip: process.platform === 'win32' && 'the planted program is a shell script' }, async (t) => {
  const root = await testProject(t, { files: { 'src/big.js': lines(100, 'line') } });
  const base = await commitAll(root);
  const marker = await plantTextconv(root, '*.js');
  const big = lines(100, 'line').split('\n');
  big[49] = 'changed 50';
  await writeFile(path.join(root, 'src/big.js'), big.join('\n'));
  await commitAll(root);
  const changes = await inspectChanges({ projectRoot: root, since: base });
  assert.deepEqual(changes.files, [{ path: 'src/big.js', ranges: [{ start: 40, end: 60 }], changedLines: 1 }]);
  await assert.rejects(fsPromises.access(marker), { code: 'ENOENT' });
  // The diff a person reads still converts: the program is planted as Git runs it.
  await git(root, ['diff', base, '--']);
  await fsPromises.access(marker);
});

// The line counts kept in the repository's Genesis cache: a corrupt file is counted again, an unwritable one leaves
// the listing as it is, and counts of content no longer in the source are dropped once they outnumber the current.
test('inspect changes keeps its line counts whatever their file holds or allows', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': lines(10, 'a'), 'src/b.js': lines(20, 'b') } });
  const base = await commitAll(root);
  await writeFile(path.join(root, 'src/a.js'), lines(10, 'a').replace('a 5\n', 'changed 5\n'));
  await commitAll(root);
  const cache = path.join((await git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).stdout.trim(), 'genesis-cache/source-lines/lines.json');
  const expected = { path: 'src/a.js', ranges: [{ start: 1, end: 10 }], changedLines: 1 };
  const first = await inspectChanges({ projectRoot: root, since: base });
  assert.deepEqual(first.files, [expected]);
  await writeFile(cache, '{"truncated": ');
  const corrupt = await inspectChanges({ projectRoot: root, since: base });
  assert.deepEqual([corrupt.files, corrupt.sourceLines], [[expected], first.sourceLines]);
  const current = JSON.parse(await readFile(cache, 'utf8'));
  const stale = Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`stale-${index}`, 1]));
  await writeFile(cache, JSON.stringify({ ...current, ...stale }));
  // A new count is written, and the stale ones, more than the current, go.
  await writeFile(path.join(root, 'src/c.js'), lines(3, 'c'));
  await commitAll(root);
  const grown = await inspectChanges({ projectRoot: root, since: base });
  assert.equal(grown.sourceLines, first.sourceLines + 3);
  const kept = JSON.parse(await readFile(cache, 'utf8'));
  assert.deepEqual(Object.keys(kept).filter((oid) => oid.startsWith('stale-')), []);
  assert.ok(Object.keys(current).every((oid) => Object.hasOwn(kept, oid)), 'the current source keeps its counts');
  // A cache that cannot be written leaves the listing as it is.
  await rm(cache);
  await writeFile(path.join(root, 'src/d.js'), lines(2, 'd'));
  await commitAll(root);
  const { rename } = fsPromises;
  fsPromises.rename = async function readOnlyRename(from, to, ...rest) {
    if (String(to) === cache) throw Object.assign(new Error('read-only file system'), { code: 'EROFS' });
    return rename.call(this, from, to, ...rest);
  };
  syncBuiltinESMExports();
  try {
    assert.equal((await inspectChanges({ projectRoot: root, since: base })).sourceLines, first.sourceLines + 5);
  } finally {
    fsPromises.rename = rename;
    syncBuiltinESMExports();
  }
  await assert.rejects(readFile(cache), { code: 'ENOENT' });
});

// The Git directory is the agent's to write: a link planted for the line counts' folder would have the listing
// replace a lines.json wherever it points.
test('inspect changes refuses to keep its line counts through a linked cache folder', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': lines(10, 'a') } });
  const base = await commitAll(root);
  await writeFile(path.join(root, 'src/a.js'), lines(10, 'a').replace('a 5\n', 'changed 5\n'));
  await commitAll(root);
  const outside = await mkdtemp(path.join(os.tmpdir(), 'genesis-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, 'lines.json'), 'keep');
  const folder = path.join((await git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).stdout.trim(), 'genesis-cache');
  await mkdir(folder, { recursive: true });
  await symlink(outside, path.join(folder, 'source-lines'));
  await assert.rejects(inspectChanges({ projectRoot: root, since: base }), { code: 'EXTRACTION_CACHE_LINKED' });
  assert.equal(await readFile(path.join(outside, 'lines.json'), 'utf8'), 'keep');
});

// 24 Dec 2026 (review): inspect changes' processes and reads at a few changed files and at a realistic number. It
// takes one Git diff and one walk of the source whatever the files changed, and reads a file only when its content
// was never counted or it changed since Git's index: once counted, only the uncommitted change.
test('inspect changes starts the same Git processes for 3 changed files as for 300, and reads only what is uncommitted once counted', async (t) => {
  const work = {};
  for (const count of [3, 300]) {
    const files = {};
    for (let index = 0; index < count; index += 1) files[`src/part${index}.js`] = lines(20, `part ${index}`);
    const root = await testProject(t, { files });
    const base = await commitAll(root);
    for (let index = 0; index < count; index += 1) await writeFile(path.join(root, `src/part${index}.js`), lines(20, `part ${index}`).replace(' 10\n', ' ten\n'));
    await commitAll(root);
    await writeFile(path.join(root, 'src/part0.js'), lines(21, 'part 0'));
    const inspect = () => countedWork(() => inspectChanges({ projectRoot: root, since: base, pass: 'review' }), { under: path.join(root, 'src') });
    const first = await inspect();
    const warm = await inspect();
    assert.equal(warm.result.files.length, count);
    assert.deepEqual(warm.result.files[1].ranges, [{ start: 1, end: 20 }]);
    work[count] = { git: [first.git, warm.git], read: [new Set(first.reads).size, warm.reads] };
  }
  t.diagnostic(`inspect changes at 3 and 300 changed files: ${JSON.stringify(work)}`);
  assert.ok(work[3].git[0] > 0, JSON.stringify(work[3]));
  assert.deepEqual(work[300].git, work[3].git);
  // Each file is counted once; then only the uncommitted change is read.
  assert.deepEqual([work[3].read[0], work[300].read[0]], [3, 300]);
  assert.deepEqual([work[3].read[1], work[300].read[1]], [['part0.js'], ['part0.js']]);
});
