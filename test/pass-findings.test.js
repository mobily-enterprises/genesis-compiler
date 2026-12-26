import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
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

// A finding whose test checks that a is 2: the test alone committed first, then the fix.
async function testThenFix(root) {
  await mkdir(path.join(root, 'test'), { recursive: true });
  await writeFile(path.join(root, 'test/a.check.mjs'), "import { a } from '../src/a.js';\nprocess.exit(a === 2 ? 0 : 1);\n");
  const untested = await commitAll(root, 'A test alone');
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  const fix = await commitAll(root, 'Fix a');
  return { untested, fix };
}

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
  const { n } = await addPassFinding({ ...at, summary: 'a must be 2', tests: ['test/a.check.mjs'] });
  const { untested, fix } = await testThenFix(root);
  const command = 'node test/a.check.mjs';
  // A commit whose test still fails on it fixes nothing; one whose test already passed before it proves nothing.
  await assert.rejects(checkPassFinding({ ...at, n, commit: untested, command }), refused('PASS_FIX_NOT_GREEN'));
  await writeFile(path.join(root, 'test/a.check.mjs'), "import { a } from '../src/a.js';\n// a is 2.\nprocess.exit(a === 2 ? 0 : 1);\n");
  const later = await commitAll(root, 'A comment');
  await assert.rejects(checkPassFinding({ ...at, n, commit: later, command }), refused('PASS_FIX_NOT_RED'));
  const checked = await checkPassFinding({ ...at, n, commit: fix, command });
  assert.equal(checked.state, 'proven');
  assert.deepEqual(checked.proof, {
    commit: fix, red: { exit: 1, ref: `genesis:${RUN_ID}:${n}:red` }, green: { exit: 0, ref: `genesis:${RUN_ID}:${n}:green` }, by: 'agent',
  });
  assert.equal((await git(root, ['worktree', 'list', '--porcelain'])).split('\n').filter((line) => line.startsWith('worktree ')).length, 1);
});

test('without --command a fix check runs the Stack\'s first Verification with the finding\'s tests, and needs one', async (t) => {
  const runner = "for (const file of process.argv.slice(process.argv.indexOf('--') + 1)) await import(`../${file}`);\n";
  const project = await passProject(t, { 'src/a.js': 'export const a = 1;\n', 'test/run.mjs': runner }, {
    commands: ['- Verify `tests`: `node` `test/run.mjs`'],
  });
  const { root, at } = project;
  await openReview(project);
  const { n } = await addPassFinding({ ...at, summary: 'a must be 2', tests: ['test/a.check.mjs'] });
  const { fix } = await testThenFix(root);
  const checked = await checkPassFinding({ ...at, n, commit: fix });
  assert.equal(checked.proof.red.exit, 1);
  assert.equal(checked.proof.green.exit, 0);

  const bare = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  await openReview(bare);
  const other = await addPassFinding({ ...bare.at, summary: 'a must be 2', tests: ['test/a.check.mjs'] });
  const fixed = await testThenFix(bare.root);
  await assert.rejects(checkPassFinding({ ...bare.at, n: other.n, commit: fixed.fix }), refused('PASS_FIX_COMMAND_REQUIRED'));
  // A test the commit does not hold cannot be laid on.
  const missing = await addPassFinding({ ...bare.at, summary: 'b', tests: ['test/none.mjs'] });
  await assert.rejects(checkPassFinding({ ...bare.at, n: missing.n, commit: fixed.fix, command: 'true' }), refused('PASS_FIX_TESTS_MISSING'));
});
