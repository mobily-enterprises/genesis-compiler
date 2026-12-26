import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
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
  assert.deepEqual((await findingLines(folder))[0], { n: 1, summary: 'a is wrong', files: ['src/a.js'], tests: ['test/a.test.js'], state: 'open' });

  await assert.rejects(dismissPassFinding({ ...at, n: 2 }), refused('PASS_REASON_REQUIRED'));
  await assert.rejects(dismissPassFinding({ ...at, n: 9, reason: 'no' }), refused('PASS_FINDING_UNKNOWN'));
  await dismissPassFinding({ ...at, n: 2, reason: 'not dead' });
  const lines = await findingLines(folder);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[2], { n: 2, summary: 'dead code', files: [], tests: ['test/b.test.js'], state: 'dismissed', reason: 'not dead' });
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
    n, summary: 'a is wrong', files: ['src/a.js'], tests: ['test/a.test.js'], state: 'proven',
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
