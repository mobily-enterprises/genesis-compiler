import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { recordPassFinding } from '../src/index/pass-findings.js';
import { appendLines, appendStep, passStatus, runFolder, writeJson } from '../src/index/pass-state.js';
import { commitAll, git, passProject, refused } from './pass-helpers.js';

// An open review run, as start writes it: the started marker, then run.json last.
async function openReview({ root, stateDir }, schema = 'genesis.pass.v2') {
  const folder = runFolder(stateDir, 'review');
  await mkdir(folder, { recursive: true });
  await appendStep(folder, 'started', 'agent', {});
  await writeJson(path.join(folder, 'run.json'), {
    schema, runId: 'review-20261226T000000Z', pass: 'review', title: 'Review', scope: { kind: 'whole' },
    startCommit: await git(root, ['rev-parse', 'HEAD']), startedAt: '2026-12-26T00:00:00.000Z',
    request: 'Review the whole app.', queueId: null,
  });
  return folder;
}

const lines = async (folder, file) => (await readFile(path.join(folder, file), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));

test('a finding is a record: fixed in a commit the run made, or not fixed with a reason, numbered in order', async (t) => {
  const project = await passProject(t);
  const { root, at } = project;
  const folder = await openReview(project);
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  const fix = await commitAll(root, 'Fix a');

  const fixed = await recordPassFinding({ ...at, summary: '  a was 1; the total needs 2  ', commit: fix.slice(0, 9) });
  assert.deepEqual(fixed.finding, { n: 1, summary: 'a was 1; the total needs 2', state: 'fixed', commit: fix });
  const kept = await recordPassFinding({ ...at, summary: 'b is unused', reason: ' the plugin API loads it by name ' });
  assert.deepEqual(kept.finding, { n: 2, summary: 'b is unused', state: 'not-fixed', reason: 'the plugin API loads it by name' });
  assert.deepEqual(await lines(folder, 'findings.jsonl'), [fixed.finding, kept.finding]);
  assert.deepEqual((await passStatus(at)).findings, [fixed.finding, kept.finding]);
});

test('a finding needs a summary and exactly one of a commit made since the run started or a reason, writing nothing otherwise', async (t) => {
  const project = await passProject(t);
  const { root, at } = project;
  const before = await git(root, ['rev-parse', 'HEAD']);
  const folder = await openReview(project);
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  const fix = await commitAll(root, 'Fix a');

  await assert.rejects(recordPassFinding({ ...at, summary: ' ', commit: fix }), refused('PASS_FINDING_INVALID'));
  await assert.rejects(recordPassFinding({ ...at, summary: 'a' }), refused('PASS_FINDING_INVALID'));
  await assert.rejects(recordPassFinding({ ...at, summary: 'a', commit: fix, reason: 'both' }), refused('PASS_FINDING_INVALID'));
  await assert.rejects(recordPassFinding({ ...at, summary: 'a', reason: '  ' }), refused('PASS_FINDING_INVALID'));
  // The run's start commit, and one before it, are not a fix the run made; neither is a commit Git does not have.
  for (const commit of [before, 'f'.repeat(40), '--all']) {
    const error = await recordPassFinding({ ...at, summary: 'a', commit }).catch((caught) => caught);
    assert.equal(refused('PASS_FINDING_INVALID')(error), true);
    assert.match(error.message, /since the run started/u);
  }
  await assert.rejects(readFile(path.join(folder, 'findings.jsonl')), { code: 'ENOENT' });
});

// 28 Dec 2026 (review): two agents recording findings at once both took the next number, and the second hid the first.
test('findings recorded at once are all kept, numbered by their order', async (t) => {
  const project = await passProject(t);
  const { at } = project;
  const folder = await openReview(project);
  await appendLines(path.join(folder, 'findings.jsonl'), [
    JSON.stringify({ n: 1, summary: 'a', state: 'not-fixed', reason: 'one' }),
    JSON.stringify({ n: 1, summary: 'b', state: 'not-fixed', reason: 'two' }),
  ]);
  assert.deepEqual((await passStatus(at)).findings.map(({ n, summary }) => [n, summary]), [[1, 'a'], [2, 'b']]);
  assert.equal((await recordPassFinding({ ...at, summary: 'c', reason: 'three' })).finding.n, 3);
});

// 27 Dec 2026: 1.12.0 removed fix proofs. Open runs, such as those Vibe64 held when it updated, are converted once.
test('a run stored before 1.12.0 converts once: proven findings fixed, the others not fixed, and its fixed marker dropped', async (t) => {
  const project = await passProject(t);
  const { root, at } = project;
  const folder = await openReview(project, 'genesis.pass.v1');
  await appendStep(folder, 'read', 'agent', { files: 0 });
  await appendStep(folder, 'fixed', 'agent', {});
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  const fix = await commitAll(root, 'Fix a');
  await appendLines(path.join(folder, 'findings.jsonl'), [
    { n: 1, summary: 'a is wrong', tests: ['test/a.test.js'], files: [], kind: 'coverage', state: 'proven', proof: { commit: fix, red: { exit: 1, ref: 'r' }, green: { exit: 0, ref: 'g' }, by: 'host:v' } },
    { n: 2, summary: 'b is dead', tests: ['test/b.test.js'], files: [], state: 'dismissed', reason: 'b is loaded by name' },
    { n: 3, summary: 'c is slow', tests: ['test/c.test.js'], files: [], state: 'open' },
  ].map((line) => JSON.stringify(line)));

  const status = await passStatus(at);
  assert.deepEqual(status.findings, [
    { n: 1, summary: 'a is wrong', state: 'fixed', commit: fix },
    { n: 2, summary: 'b is dead', state: 'not-fixed', reason: 'b is loaded by name' },
    { n: 3, summary: 'c is slow', state: 'not-fixed', reason: 'open when Genesis 1.12.0 removed fix proofs' },
  ]);
  assert.equal(status.run.schema, 'genesis.pass.v2');
  assert.deepEqual(status.steps.map(({ step }) => step), ['started', 'read']);
  assert.deepEqual(status.step, { n: 3, of: 5, name: 'Review' });
  // Rewritten in place, once: the files hold the new shape, and a second read changes nothing.
  assert.deepEqual(await lines(folder, 'findings.jsonl'), status.findings);
  assert.equal(JSON.parse(await readFile(path.join(folder, 'run.json'), 'utf8')).schema, 'genesis.pass.v2');
  assert.deepEqual((await passStatus(at)).findings, status.findings);
});
