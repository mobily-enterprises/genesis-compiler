import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFile, chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { addPassFinding, checkPassFinding, dismissPassFinding } from '../src/index/pass-findings.js';
import { appendStep, PASS_SCHEMA, runFolder, writeJson } from '../src/index/pass-state.js';
import { commitAll, git, passProject, refused } from './pass-helpers.js';

const RUN_ID = 'review-20261226T000000Z';

// An open review run, as the start step writes it: the started marker, then run.json last.
async function openReview({ root, stateDir }) {
  const folder = runFolder(stateDir, 'review');
  await mkdir(folder, { recursive: true });
  await appendStep(folder, 'started', 'agent', {});
  await writeJson(path.join(folder, 'run.json'), {
    schema: PASS_SCHEMA, runId: RUN_ID, pass: 'review', title: 'Review', scope: { kind: 'whole' },
    startCommit: await git(root, ['rev-parse', 'HEAD']), startedAt: '2026-12-26T00:00:00.000Z',
    request: 'Review the whole app.', queueId: null,
  });
  return folder;
}

const findingLines = async (folder) => (await readFile(path.join(folder, 'findings.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));

// A node:test file checking that a is 2.
const A_TEST = "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { a } from '../src/a.js';\n\ntest('a is 2', () => assert.equal(a, 2));\n";

// A finding whose test checks that a is 2: the test alone committed first, then the fix.
async function testThenFix(root, file = 'test/a.test.mjs') {
  await mkdir(path.join(root, 'test'), { recursive: true });
  await writeFile(path.join(root, file), A_TEST);
  const untested = await commitAll(root, 'A test alone');
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  const fix = await commitAll(root, 'Fix a');
  return { untested, fix };
}

const run = (runner, passed, failed, failing = [], skipped = 0) => ({ runner, passed, failed, skipped, failing });

test('findings are numbered, need a summary and a test, and are dismissed only with a reason', async (t) => {
  const project = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { at } = project;
  await assert.rejects(addPassFinding({ ...at, summary: 'a is wrong', tests: ['test/a.test.js'] }), refused('PASS_NO_RUN'));
  const folder = await openReview(project);
  await assert.rejects(addPassFinding({ ...at, summary: ' ', tests: ['test/a.test.js'] }), refused('PASS_FINDING_INVALID'));
  await assert.rejects(addPassFinding({ ...at, summary: 'a is wrong', tests: [] }), refused('PASS_FINDING_INVALID'));
  await assert.rejects(addPassFinding({ ...at, summary: 'a is wrong' }), refused('PASS_FINDING_INVALID'));

  assert.deepEqual(await addPassFinding({ ...at, summary: 'a is wrong', tests: ['test/a.test.js'], files: ['src/a.js'] }), { n: 1 });
  assert.deepEqual(await addPassFinding({ ...at, pass: 'review', summary: 'dead code', tests: ['test/b.test.js'] }), { n: 2 });
  assert.deepEqual((await findingLines(folder))[0], { n: 1, summary: 'a is wrong', files: ['src/a.js'], tests: ['test/a.test.js'], kind: 'behaviour', state: 'open' });

  await assert.rejects(dismissPassFinding({ ...at, n: 2 }), refused('PASS_REASON_REQUIRED'));
  await assert.rejects(dismissPassFinding({ ...at, n: 9, reason: 'no' }), refused('PASS_FINDING_UNKNOWN'));
  await dismissPassFinding({ ...at, n: 2, reason: 'not dead' });
  const lines = await findingLines(folder);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[2], { n: 2, summary: 'dead code', files: [], tests: ['test/b.test.js'], kind: 'behaviour', state: 'dismissed', reason: 'not dead' });
  assert.deepEqual(await addPassFinding({ ...at, summary: 'third', tests: ['test/c.test.js'] }), { n: 3 });
  await assert.rejects(checkPassFinding({ ...at, n: 2, commit: 'HEAD', redExit: 1, redRef: 'r', greenExit: 0, greenRef: 'g', by: 'host:test' }), refused('PASS_FINDING_DISMISSED'));
});

test('a host check needs a host, a red that failed and a green that passed, and a proven finding stays proven', async (t) => {
  const project = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { root, at } = project;
  const folder = await openReview(project);
  const { n } = await addPassFinding({ ...at, summary: 'a is wrong', tests: ['test/a.test.js'], files: ['src/a.js'] });
  const first = await git(root, ['rev-parse', 'HEAD']);
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  const fix = await commitAll(root, 'Fix a');
  const host = { ...at, n, commit: fix, redRef: 'r', greenRef: 'g', by: 'host:test' };
  await assert.rejects(checkPassFinding({ ...host, n: 7, redExit: 1, greenExit: 0 }), refused('PASS_FINDING_UNKNOWN'));
  await assert.rejects(checkPassFinding({ ...host, commit: 'abcdef1', redExit: 1, greenExit: 0 }), refused('PASS_COMMIT_INVALID'));
  await assert.rejects(checkPassFinding({ ...host, commit: first, redExit: 1, greenExit: 0 }), refused('PASS_COMMIT_INVALID'));
  await assert.rejects(checkPassFinding({ ...host, by: 'agent', redExit: 1, greenExit: 0 }), refused('PASS_BY_INVALID'));
  await assert.rejects(checkPassFinding({ ...host, redExit: 0, greenExit: 0 }), refused('PASS_FIX_NOT_RED'));
  await assert.rejects(checkPassFinding({ ...host, redExit: 1.5, greenExit: 0 }), refused('PASS_FIX_NOT_RED'));
  await assert.rejects(checkPassFinding({ ...host, redExit: 1, greenExit: 1 }), refused('PASS_FIX_NOT_GREEN'));
  await assert.rejects(checkPassFinding({ ...host, redRef: '', redExit: 1, greenExit: 0 }), refused('PASS_FIX_REF_REQUIRED'));
  assert.equal((await findingLines(folder)).length, 1, 'a refusal writes nothing');

  const checked = await checkPassFinding({ ...host, redExit: 1, greenExit: 0 });
  assert.deepEqual(checked, {
    n, summary: 'a is wrong', files: ['src/a.js'], tests: ['test/a.test.js'], kind: 'behaviour', state: 'proven',
    proof: { commit: fix, red: { exit: 1, ref: 'r' }, green: { exit: 0, ref: 'g' }, by: 'host:test' },
  });
  assert.deepEqual((await findingLines(folder)).at(-1), checked);
  await assert.rejects(dismissPassFinding({ ...at, n, reason: 'never mind' }), refused('PASS_FINDING_PROVEN'));
});

test('a fix check runs red on the commit before with its tests laid on, and green on the commit, in copies it removes', async (t) => {
  const project = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { root, at } = project;
  await openReview(project);
  const { n } = await addPassFinding({ ...at, summary: 'a must be 2', tests: ['test/a.test.mjs'] });
  const { untested, fix } = await testThenFix(root);
  const command = 'node --test';
  // A commit whose test still fails on it fixes nothing; one whose test already passed before it proves nothing.
  await assert.rejects(checkPassFinding({ ...at, n, commit: untested, command }), refused('PASS_FIX_NOT_GREEN'));
  await writeFile(path.join(root, 'test/a.test.mjs'), `${A_TEST}// a is 2.\n`);
  const later = await commitAll(root, 'A comment');
  await assert.rejects(checkPassFinding({ ...at, n, commit: later, command }), refused('PASS_FIX_NOT_RED'));
  const checked = await checkPassFinding({ ...at, n, commit: fix, command });
  assert.equal(checked.state, 'proven');
  // Each run's per-test results are recorded beside its exit.
  assert.deepEqual(checked.proof, {
    commit: fix,
    red: { exit: 1, ref: `genesis:${RUN_ID}:${n}:red`, ...run('node --test', 0, 1, ['a is 2']) },
    green: { exit: 0, ref: `genesis:${RUN_ID}:${n}:green`, ...run('node --test', 1, 0) },
    by: 'agent',
  });
  assert.equal((await git(root, ['worktree', 'list', '--porcelain'])).split('\n').filter((line) => line.startsWith('worktree ')).length, 1);
});

test('without --command a fix check runs the Stack\'s Test files entry or first Verification with the finding\'s tests, and needs one', async (t) => {
  const project = await passProject(t, { 'src/a.js': 'export const a = 1;\n' }, { commands: ['- Verify `tests`: `node` `--test`'] });
  const { root, at } = project;
  await openReview(project);
  const { n } = await addPassFinding({ ...at, summary: 'a must be 2', tests: ['test/a.test.mjs'] });
  const { fix } = await testThenFix(root);
  const checked = await checkPassFinding({ ...at, n, commit: fix });
  assert.deepEqual([checked.proof.red.failed, checked.proof.green.passed, checked.proof.green.runner], [1, 1, 'node --test']);

  // A Verification no runner takes (a script of the project's own) runs through its Test files entry.
  const entry = await passProject(t, { 'src/a.js': 'export const a = 1;\n', 'tooling/run.mjs': 'process.exit(0);\n' }, {
    commands: ['- Verify `tests`: `node` `tooling/run.mjs`'],
    sections: [{ name: 'Test files', lines: ['- Files of `tests`: `node` `--test` `--test-concurrency=1`'] }],
  });
  await openReview(entry);
  const viaEntry = await addPassFinding({ ...entry.at, summary: 'a must be 2', tests: ['test/a.test.mjs'] });
  const entryFix = await testThenFix(entry.root);
  assert.equal((await checkPassFinding({ ...entry.at, n: viaEntry.n, commit: entryFix.fix })).proof.green.passed, 1);
  // Without that entry it is refused by name, as is a --command that is a plain script.
  const plain = await passProject(t, { 'src/a.js': 'export const a = 1;\n', 'tooling/run.mjs': 'process.exit(0);\n' }, {
    commands: ['- Verify `tests`: `node` `tooling/run.mjs`'],
  });
  await openReview(plain);
  const unknown = await addPassFinding({ ...plain.at, summary: 'a must be 2', tests: ['test/a.test.mjs'] });
  const plainFix = await testThenFix(plain.root);
  await assert.rejects(checkPassFinding({ ...plain.at, n: unknown.n, commit: plainFix.fix }), refused('PASS_FIX_RUNNER_UNKNOWN'));
  await assert.rejects(checkPassFinding({ ...plain.at, n: unknown.n, commit: plainFix.fix, command: 'node test/a.test.mjs' }), refused('PASS_FIX_RUNNER_UNKNOWN'));

  // An npm script is read as its one command, the files after its `--`.
  const script = await passProject(t, {
    'src/a.js': 'export const a = 1;\n', 'package.json': JSON.stringify({ name: 'fixture', private: true, scripts: { test: 'node --test' } }),
  }, { commands: ['- Verify `tests`: `npm` `test`'] });
  await openReview(script);
  const viaScript = await addPassFinding({ ...script.at, summary: 'a must be 2', tests: ['test/a.test.mjs'] });
  const scriptFix = await testThenFix(script.root);
  const scripted = await checkPassFinding({ ...script.at, n: viaScript.n, commit: scriptFix.fix });
  assert.deepEqual([scripted.proof.red.failing, scripted.proof.green.passed], [['a is 2'], 1]);

  const bare = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  await openReview(bare);
  const other = await addPassFinding({ ...bare.at, summary: 'a must be 2', tests: ['test/a.test.mjs'] });
  const fixed = await testThenFix(bare.root);
  await assert.rejects(checkPassFinding({ ...bare.at, n: other.n, commit: fixed.fix }), refused('PASS_FIX_COMMAND_REQUIRED'));
  // A test the commit does not hold cannot be laid on.
  const missing = await addPassFinding({ ...bare.at, summary: 'b', tests: ['test/none.mjs'] });
  await assert.rejects(checkPassFinding({ ...bare.at, n: missing.n, commit: fixed.fix, command: 'true' }), refused('PASS_FIX_TESTS_MISSING'));
});

test('a run that executed none of the named tests is neither red nor green: zero ran, an empty file, a file with none at the fix', async (t) => {
  const project = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { root, at } = project;
  await openReview(project);
  const command = 'node --test';
  await mkdir(path.join(root, 'test'), { recursive: true });
  // Every test skipped, and a file of no test at all: node:test exits 0 for both and runs nothing named.
  await writeFile(path.join(root, 'test/skipped.test.mjs'), "import test from 'node:test';\ntest('a is 2', { skip: true }, () => {});\n");
  await writeFile(path.join(root, 'test/empty.test.mjs'), '');
  await writeFile(path.join(root, 'test/a.test.mjs'), A_TEST);
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  const fix = await commitAll(root, 'Fix a, with tests');
  for (const file of ['test/skipped.test.mjs', 'test/empty.test.mjs']) {
    const { n } = await addPassFinding({ ...at, summary: `a by ${file}`, tests: [file] });
    const error = await checkPassFinding({ ...at, n, commit: fix, command }).catch((caught) => caught);
    refused('PASS_FIX_NO_NAMED_TEST_RAN')(error);
    assert.equal(error.message.startsWith(`runner node --test ran none of ${file} on `), true, error.message);
  }
  // A name pattern that matches nothing runs none of the file's tests either.
  const { n: filtered } = await addPassFinding({ ...at, summary: 'a filtered', tests: ['test/a.test.mjs'] });
  await assert.rejects(checkPassFinding({ ...at, n: filtered, commit: fix, command: 'node --test --test-name-pattern=nothing' }), refused('PASS_FIX_NO_NAMED_TEST_RAN'));
  // Red from one named file, while another runs no test at the fix: green needs every named file to have run.
  const { n: both } = await addPassFinding({ ...at, summary: 'a and nothing', tests: ['test/a.test.mjs', 'test/empty.test.mjs'] });
  const error = await checkPassFinding({ ...at, n: both, commit: fix, command }).catch((caught) => caught);
  refused('PASS_FIX_NO_NAMED_TEST_RAN')(error);
  assert.deepEqual([error.details.side, error.details.files], ['green', ['test/empty.test.mjs']]);
});

test('a runner that writes no report is refused: Genesis can\'t tell which tests ran', async (t) => {
  // A stand-in `vitest` that runs nothing and writes no report, exiting 0 as a runner that found nothing may.
  const project = await passProject(t, { 'src/a.js': 'export const a = 1;\n', 'bin/vitest': '#!/bin/sh\nexit 0\n' });
  const { root, at } = project;
  await chmod(path.join(root, 'bin/vitest'), 0o755);
  await commitAll(root, 'An executable stand-in');
  await openReview(project);
  const { n } = await addPassFinding({ ...at, summary: 'a must be 2', tests: ['test/a.test.mjs'] });
  const { fix } = await testThenFix(root);
  await assert.rejects(checkPassFinding({ ...at, n, commit: fix, command: 'bin/vitest run' }), refused('PASS_FIX_RESULTS_UNREADABLE'));
});

test('a host\'s per-test results are judged as Genesis judges its own runs, and recorded', async (t) => {
  const project = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { root, at } = project;
  const folder = await openReview(project);
  const { n } = await addPassFinding({ ...at, summary: 'a is wrong', tests: ['test/a.test.js'] });
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  const fix = await commitAll(root, 'Fix a');
  const host = { ...at, n, commit: fix, redExit: 1, redRef: 'r', greenExit: 0, greenRef: 'g', by: 'host:test' };
  const results = (red, green) => ({ ...host, results: { red, green } });
  await assert.rejects(checkPassFinding(results(run('vitest', 0, 0), run('vitest', 1, 0))), refused('PASS_FIX_NO_NAMED_TEST_RAN'));
  await assert.rejects(checkPassFinding(results(run('vitest', 2, 1, ['x']), run('vitest', 0, 0, [], 3))), refused('PASS_FIX_NO_NAMED_TEST_RAN'));
  await assert.rejects(checkPassFinding(results(run('vitest', 2, 0), run('vitest', 2, 0))), refused('PASS_FIX_NOT_RED'));
  await assert.rejects(checkPassFinding(results(run('vitest', 0, 1, ['x']), run('vitest', 1, 1, ['y']))), refused('PASS_FIX_NOT_GREEN'));
  // The exit no longer decides: a red run that exited 0 yet failed a named test is red.
  for (const bad of [{ runner: 'vitest', passed: -1, failed: 1 }, { runner: '', passed: 0, failed: 1 }, { runner: 'vitest', passed: 0, failed: 1, failing: 'x' }, null]) {
    await assert.rejects(checkPassFinding(results(bad, run('vitest', 1, 0))), refused('PASS_FIX_RESULTS_INVALID'), JSON.stringify(bad));
  }
  await assert.rejects(checkPassFinding({ ...host, results: [] }), refused('PASS_FIX_RESULTS_INVALID'));
  await assert.rejects(checkPassFinding({ ...at, n, commit: fix, results: { red: run('vitest', 0, 1), green: run('vitest', 1, 0) } }), refused('PASS_FIX_RESULTS_INVALID'));
  assert.equal((await findingLines(folder)).length, 1, 'a refusal writes nothing');

  const checked = await checkPassFinding({ ...results(run('vitest', 0, 1, ['a is 2']), { runner: 'vitest', passed: 1, failed: 0 }), redExit: 0 });
  assert.deepEqual(checked.proof, {
    commit: fix, red: { exit: 0, ref: 'r', ...run('vitest', 0, 1, ['a is 2']) }, green: { exit: 0, ref: 'g', ...run('vitest', 1, 0) }, by: 'host:test',
  });
});

// A break patch of `file`, written with git diff from `text` and the file restored: the patch the agent keeps.
async function breakPatch(root, file, text) {
  const was = await readFile(path.join(root, file), 'utf8');
  await writeFile(path.join(root, file), text);
  const patch = await git(root, ['diff', '--', file]);
  await writeFile(path.join(root, file), was);
  const saved = path.join(root, '.git', `${path.basename(file)}-${Math.random().toString(16).slice(2)}.patch`);
  await writeFile(saved, `${patch}\n`);
  return saved;
}

test('a finding has a kind, behaviour by default; a coverage finding needs a break that changes none of its tests', async (t) => {
  const project = await passProject(t, { 'src/a.js': 'export const a = 2;\n', 'test/helper.js': 'export const h = 1;\n' }, {
    sections: [{ name: 'Test locations', lines: ['- `test/`'] }],
  });
  const { root, at } = project;
  const folder = await openReview(project);
  const finding = { ...at, summary: 'a stays 2', tests: ['test/a.test.mjs'] };
  await assert.rejects(addPassFinding({ ...finding, kind: 'speed' }), refused('PASS_FIX_KIND_INVALID'));
  await assert.rejects(addPassFinding({ ...finding, kind: 'coverage' }), refused('PASS_FIX_BREAK_REQUIRED'));
  const source = await breakPatch(root, 'src/a.js', 'export const a = 1;\n');
  await assert.rejects(addPassFinding({ ...finding, breakPatch: source }), refused('PASS_FIX_BREAK_INVALID'));
  await assert.rejects(addPassFinding({ ...finding, kind: 'harness', breakPatch: source }), refused('PASS_FIX_BREAK_INVALID'));
  await assert.rejects(addPassFinding({ ...finding, kind: 'coverage', breakPatch: path.join(root, 'none.patch') }), refused('PASS_FIX_BREAK_INVALID'));
  await writeFile(path.join(root, '.git/empty.patch'), 'not a patch\n');
  await assert.rejects(addPassFinding({ ...finding, kind: 'coverage', breakPatch: path.join(root, '.git/empty.patch') }), refused('PASS_FIX_BREAK_INVALID'));
  // A break of one of the finding's tests breaks the test, not the source, alone or beside another file.
  await writeFile(path.join(root, 'test/a.test.mjs'), A_TEST);
  await commitAll(root, 'A test');
  const ofTest = await breakPatch(root, 'test/a.test.mjs', A_TEST.replace('2', '1'));
  const ofHelper = await breakPatch(root, 'test/helper.js', 'export const h = 2;\n');
  const ofBoth = path.join(root, '.git/both.patch');
  await writeFile(ofBoth, `${await readFile(ofHelper, 'utf8')}${await readFile(ofTest, 'utf8')}`);
  for (const patch of [ofTest, ofBoth]) {
    await assert.rejects(addPassFinding({ ...finding, kind: 'coverage', breakPatch: patch }), (error) => {
      refused('PASS_FIX_BREAK_TOUCHES_TESTS')(error);
      assert.deepEqual(error.details, { files: ['test/a.test.mjs'] }, 'it names only the finding\'s tests');
      return true;
    });
  }
  assert.equal(await readFile(path.join(folder, 'findings.jsonl'), 'utf8').catch(() => ''), '', 'a refusal writes nothing');

  assert.deepEqual(await addPassFinding(finding), { n: 1 });
  assert.deepEqual(await addPassFinding({ ...finding, kind: 'harness' }), { n: 2 });
  assert.deepEqual(await addPassFinding({ ...finding, kind: 'coverage', breakPatch: source }), { n: 3 });
  // A file under the Stack's Test locations that is none of the finding's tests (a helper or proof script the tests
  // check) is the protected source, so its break is accepted.
  assert.deepEqual(await addPassFinding({ ...finding, kind: 'coverage', breakPatch: ofHelper }), { n: 4 });
  const lines = await findingLines(folder);
  assert.deepEqual(lines.map(({ kind }) => kind), ['behaviour', 'harness', 'coverage', 'coverage']);
  const text = await readFile(source, 'utf8');
  assert.deepEqual(lines[2].break, { sha256: `sha256:${createHash('sha256').update(text).digest('hex')}`, files: ['src/a.js'] });
  assert.equal(await readFile(path.join(folder, 'breaks/3.patch'), 'utf8'), text, 'the run keeps the break it recorded');
  assert.deepEqual(lines[3].break.files, ['test/helper.js']);
});

test('coverage: the break laid on the fix makes the new test fail, and without it the test passes', async (t) => {
  const project = await passProject(t, { 'src/a.js': 'export const a = 2;\n', 'src/b.js': 'export const b = 1;\n' });
  const { root, at } = project;
  await openReview(project);
  // The behaviour already holds: the fix is a commit of the test alone.
  await mkdir(path.join(root, 'test'), { recursive: true });
  await writeFile(path.join(root, 'test/a.test.mjs'), A_TEST);
  const fix = await commitAll(root, 'Cover a');
  const command = 'node --test';
  const add = async (text, file = 'src/a.js') => (await addPassFinding({
    ...at, summary: 'a stays 2', tests: ['test/a.test.mjs'], kind: 'coverage', breakPatch: await breakPatch(root, file, text),
  })).n;
  // A break that leaves the test passing proves nothing; one written against other text does not apply.
  await assert.rejects(checkPassFinding({ ...at, n: await add('export const b = 5;\n', 'src/b.js'), commit: fix, command }), refused('PASS_FIX_NOT_RED'));
  // A patch written against a = 3, which the fix never held.
  const stale = await breakPatch(root, 'src/a.js', 'export const a = 4;\n');
  await writeFile(stale, (await readFile(stale, 'utf8')).replace('-export const a = 2;', '-export const a = 3;'));
  const { n: notApplying } = await addPassFinding({ ...at, summary: 'a stays 2', tests: ['test/a.test.mjs'], kind: 'coverage', breakPatch: stale });
  await assert.rejects(checkPassFinding({ ...at, n: notApplying, commit: fix, command }), refused('PASS_FIX_BREAK_INVALID'));

  const n = await add('export const a = 1;\n');
  const checked = await checkPassFinding({ ...at, n, commit: fix, command });
  assert.equal(checked.kind, 'coverage');
  assert.deepEqual(checked.proof, {
    commit: fix, break: checked.break,
    red: { exit: 1, ref: `genesis:${RUN_ID}:${n}:red`, ...run('node --test', 0, 1, ['a is 2']) },
    green: { exit: 0, ref: `genesis:${RUN_ID}:${n}:green`, ...run('node --test', 1, 0) },
    by: 'agent',
  });
  assert.equal(await readFile(path.join(root, 'src/a.js'), 'utf8'), 'export const a = 2;\n', 'the break never reaches the working tree');
});

// A node:test file of the named tests, each passing or skipped.
const testsOf = (names, skipped = []) => `import test from 'node:test';\n${names.map((name) => `test('${name}', ${skipped.includes(name) ? '{ skip: true }, ' : ''}() => {});`).join('\n')}\n`;

test('harness: the same set of test names passes before and after, no more skipped, both times recorded', async (t) => {
  const project = await passProject(t, { 'src/a.js': 'export const a = 2;\n', 'test/a.test.mjs': testsOf(['x', 'y']) });
  const { root, at } = project;
  await openReview(project);
  const { n } = await addPassFinding({ ...at, summary: 'a faster harness', tests: ['test/a.test.mjs'], kind: 'harness' });
  const commitTests = async (text, message) => {
    await writeFile(path.join(root, 'test/a.test.mjs'), text);
    return commitAll(root, message);
  };
  const command = 'node --test';
  const kept = await commitTests(`// Shared setup, once.\n${testsOf(['x', 'y'])}`, 'A faster harness');
  const renamed = await commitTests(testsOf(['x', 'z']), 'Rename y');
  const dropped = await commitTests(testsOf(['x']), 'Drop z');
  await commitTests(testsOf(['x', 'y']), 'Bring y back');
  const skipped = await commitTests(testsOf(['x', 'y'], ['y']), 'Skip y');
  const refusal = async (commit, code) => {
    const error = await checkPassFinding({ ...at, n, commit, command }).catch((caught) => caught);
    refused(code)(error);
    return error;
  };
  assert.deepEqual((await refusal(renamed, 'PASS_FIX_TESTS_CHANGED')).details, { removed: ['y'], added: ['z'] });
  assert.deepEqual((await refusal(dropped, 'PASS_FIX_TESTS_CHANGED')).details, { removed: ['z'], added: [] });
  await refusal(skipped, 'PASS_FIX_MORE_SKIPPED');

  const checked = await checkPassFinding({ ...at, n, commit: kept, command });
  const { before, after, ...rest } = checked.proof;
  assert.deepEqual(rest, { commit: kept, by: 'agent' });
  for (const [side, record] of [['before', before], ['after', after]]) {
    assert.equal(typeof record.durationMs, 'number', side);
    assert.deepEqual({ ...record, durationMs: 0 }, {
      exit: 0, ref: `genesis:${RUN_ID}:${n}:${side}`, ...run('node --test', 2, 0), tests: ['x', 'y'], durationMs: 0,
    });
  }
});

test('a finding written before kinds is a behaviour fix and is proven as one', async (t) => {
  const project = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const { root, at } = project;
  const folder = await openReview(project);
  await appendFile(path.join(folder, 'findings.jsonl'), `${JSON.stringify({ n: 1, summary: 'a must be 2', files: [], tests: ['test/a.test.mjs'], state: 'open' })}\n`);
  const { fix } = await testThenFix(root);
  const checked = await checkPassFinding({ ...at, n: 1, commit: fix, command: 'node --test' });
  assert.equal(checked.kind, undefined, 'the old line is not rewritten with a kind');
  assert.deepEqual([checked.state, checked.proof.red.failed, checked.proof.green.passed], ['proven', 1, 1]);
});

test('a host proves coverage and harness fixes with its per-test results', async (t) => {
  const project = await passProject(t, { 'src/a.js': 'export const a = 2;\n' });
  const { root, at } = project;
  await openReview(project);
  const source = await breakPatch(root, 'src/a.js', 'export const a = 1;\n');
  const coverage = await addPassFinding({ ...at, summary: 'a stays 2', tests: ['test/a.test.js'], kind: 'coverage', breakPatch: source });
  const harness = await addPassFinding({ ...at, summary: 'faster', tests: ['test/a.test.js'], kind: 'harness' });
  await writeFile(path.join(root, 'test.txt'), 'x\n');
  const fix = await commitAll(root, 'A fix');
  const host = { ...at, commit: fix, redExit: 1, redRef: 'r', greenExit: 0, greenRef: 'g', by: 'host:test' };
  const digest = (await findingLines(path.join(at.stateDir, 'review', 'run'))).find(({ n }) => n === coverage.n).break.sha256;

  await assert.rejects(checkPassFinding({ ...host, n: coverage.n }), refused('PASS_FIX_RESULTS_REQUIRED'));
  await assert.rejects(checkPassFinding({ ...host, n: coverage.n, results: { break: 'sha256:0', red: run('vitest', 0, 1), green: run('vitest', 1, 0) } }), refused('PASS_FIX_BREAK_MISMATCH'));
  await assert.rejects(checkPassFinding({ ...host, n: coverage.n, results: { break: digest, red: run('vitest', 1, 0), green: run('vitest', 1, 0) } }), refused('PASS_FIX_NOT_RED'));
  const covered = await checkPassFinding({ ...host, n: coverage.n, results: { break: digest, red: run('vitest', 0, 1, ['a']), green: run('vitest', 1, 0) } });
  assert.equal(covered.proof.break.sha256, digest);
  assert.deepEqual(covered.proof.red, { exit: 1, ref: 'r', ...run('vitest', 0, 1, ['a']) });

  const side = (tests, extra = {}) => ({ ...run('vitest', tests.length, 0), tests, ...extra });
  await assert.rejects(checkPassFinding({ ...host, n: harness.n }), refused('PASS_FIX_RESULTS_REQUIRED'));
  await assert.rejects(checkPassFinding({ ...host, n: harness.n, results: { before: run('vitest', 1, 0), after: side(['a']) } }), refused('PASS_FIX_RESULTS_INVALID'));
  await assert.rejects(checkPassFinding({ ...host, n: harness.n, results: { before: side(['a', 'b']), after: side(['a', 'c']) } }), refused('PASS_FIX_TESTS_CHANGED'));
  await assert.rejects(checkPassFinding({ ...host, n: harness.n, results: { before: side(['a']), after: { ...side(['a']), skipped: 1 } } }), refused('PASS_FIX_MORE_SKIPPED'));
  await assert.rejects(checkPassFinding({ ...host, n: harness.n, results: { before: { ...side(['a']), failed: 1 }, after: side(['a']) } }), refused('PASS_FIX_NOT_GREEN'));
  const sped = await checkPassFinding({ ...host, n: harness.n, results: { before: side(['b', 'a'], { durationMs: 163000 }), after: side(['a', 'b'], { durationMs: 41000 }) } });
  assert.deepEqual(sped.proof, {
    commit: fix,
    before: { exit: 1, ref: 'r', ...run('vitest', 2, 0), tests: ['a', 'b'], durationMs: 163000 },
    after: { exit: 0, ref: 'g', ...run('vitest', 2, 0), tests: ['a', 'b'], durationMs: 41000 },
    by: 'host:test',
  });
});
