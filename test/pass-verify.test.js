import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  appendLedger, appendLines, appendStep, appendTicks, PASS_SCHEMA, passSteps, readSteps, runFolder, writeJson,
} from '../src/index/pass-state.js';
import { generatePrompt } from '../src/index.js';
import { passReviewPrompt, verifyPass } from '../src/index/pass-verify.js';
import { commitAll, git, passProject, refused, save } from './pass-helpers.js';

const PASSING = '- Verify `focused`: `node` `-e` `process.exit(0)`';
const FAILING = '- Verify `focused`: `node` `-e` `process.exit(3)`';

// An open deslop run over src/a.js, every file ticked, reviewed through HEAD unless `reviewed` is false, as
// the start, tick and step commands would leave it.
async function openRun(root, stateDir, { reviewed = true } = {}) {
  const folder = runFolder(stateDir, 'deslop');
  await mkdir(folder, { recursive: true });
  const head = await git(root, ['rev-parse', 'HEAD']);
  await appendStep(folder, 'started', 'agent', { scope: { kind: 'whole' } });
  await appendLedger(folder, [{ path: 'src/a.js', state: 'unread', info: '1-1' }]);
  await appendTicks(folder, [{ path: 'src/a.js', at: new Date().toISOString(), by: 'agent', blob: await git(root, ['rev-parse', 'HEAD:src/a.js']) }]);
  await appendStep(folder, 'read', 'agent', { files: 1 });
  if (reviewed) await appendStep(folder, 'reviewed', 'agent', { through: head });
  await writeJson(path.join(folder, 'run.json'), {
    schema: PASS_SCHEMA, runId: 'deslop-20261226T000000Z', pass: 'deslop', title: 'Deslop', scope: { kind: 'whole' },
    startCommit: head, startedAt: new Date().toISOString(), request: 'Deslop the whole app.', queueId: null,
  });
  return folder;
}

test('verify refuses before the review holds, and on a dirty tree, writing nothing', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' }, { commands: [PASSING] });
  const folder = await openRun(root, stateDir, { reviewed: false });
  await assert.rejects(verifyPass(at), refused('PASS_STEP_OUT_OF_ORDER'));
  await appendStep(folder, 'reviewed', 'agent', { through: await git(root, ['rev-parse', 'HEAD']) });
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  await assert.rejects(verifyPass(at), refused('PASS_DIRTY'));
  assert.equal((await readSteps(folder)).some(({ step }) => step === 'verified'), false);
});

test('a failing Verification is refused unproven and writes no marker', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' }, { commands: [FAILING] });
  const folder = await openRun(root, stateDir);
  const error = await verifyPass(at).catch((caught) => caught);
  assert.equal(refused('PASS_STEP_UNPROVEN')(error), true);
  assert.match(error.message, /focused/u);
  assert.equal(error.details.verification.status, 'failed');
  assert.equal((await readSteps(folder)).some(({ step }) => step === 'verified'), false);
});

test('a passing Verification writes the verified marker on HEAD and the tree it ran on', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' }, { commands: [PASSING] });
  const folder = await openRun(root, stateDir);
  const { verification, step } = await verifyPass(at);
  assert.equal(verification.status, 'passed');
  assert.equal(step.n, 5);
  const marker = (await readSteps(folder)).findLast(({ step: name }) => name === 'verified');
  assert.equal(marker.by, 'agent');
  assert.deepEqual(marker.evidence, {
    head: await git(root, ['rev-parse', 'HEAD']), tree: verification.evidence.codeHash, exit: 0, ref: 'genesis verify',
  });
  assert.equal((await passSteps(root, folder)).holds.verified, true);
});

test('the review prompt runs Review and Deslop over the changes since the run started', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  await openRun(root, stateDir);
  const start = await git(root, ['rev-parse', 'HEAD']);
  const nothing = await passReviewPrompt(at);
  assert.deepEqual(nothing, { from: start, through: start, prompts: [], nothing: true });

  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  const head = await commitAll(root, 'Change a');
  const short = await git(root, ['rev-parse', '--short', start]);
  const answer = await passReviewPrompt(at);
  assert.equal(answer.from, start);
  assert.equal(answer.through, head);
  assert.deepEqual(answer.prompts.map(({ task }) => task), ['review', 'deslop']);
  assert.equal(answer.prompts[0].request, `Review: the changes since base commit ${short}, judged against the whole app.`);
  assert.equal(answer.prompts[1].request, `Deslop: the changes since base commit ${short}, judged against the whole app.`);
  for (const { prompt } of answer.prompts) assert.match(prompt, new RegExp(`git diff ${short}`, 'u'));
});

// 27 Dec 2026: with fix proofs gone, the review is the pass's honesty check: it reads the whole diff, tests included,
// and checks each recorded fix against its commit.
test('the review prompt is the honesty check: it names every changed file, tests included, and each recorded finding', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n', 'test/old.test.js': 'old\n' });
  const folder = await openRun(root, stateDir);
  await mkdir(path.join(root, 'test'), { recursive: true });
  await writeFile(path.join(root, 'test/a.test.js'), 'a is 2\n');
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  await git(root, ['rm', '-q', 'test/old.test.js']);
  const fix = await commitAll(root, 'Fix a');
  await appendLines(path.join(folder, 'findings.jsonl'), [
    JSON.stringify({ n: 1, summary: 'a was 1', state: 'fixed', commit: fix }),
    JSON.stringify({ n: 2, summary: 'b is unused', state: 'not-fixed', reason: 'loaded by name' }),
  ]);

  const [review, deslop] = (await passReviewPrompt(at)).prompts;
  const section = review.prompt.slice(review.prompt.indexOf('PASS REVIEW'));
  assert.notEqual(review.prompt.indexOf('PASS REVIEW'), -1);
  for (const line of ['A test/a.test.js', 'M src/a.js', 'D test/old.test.js', `1. Fixed in ${fix.slice(0, 7)}: a was 1`, '2. Not fixed: b is unused (loaded by name)']) {
    assert.ok(section.includes(line), line);
  }
  assert.match(section, /weaken/u);
  assert.match(section, /delete/u);
  assert.match(section, /fails without/u);
  assert.equal(deslop.prompt.includes('PASS REVIEW'), false, 'the honesty check is the review\'s');
});

// 28 Dec 2026 (review): any pass took the base-commit request, a run with no ledger that skipped reading every file.
// Only the review and Deslop of a pass run's own changes use it.
test('only the review and Deslop take a request over a base commit', async (t) => {
  const { root } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const base = await git(root, ['rev-parse', '--short', 'HEAD']);
  for (const [task, title] of [['review', 'Review'], ['deslop', 'Deslop'], ['security-pass', 'Security pass']]) {
    const { prompt } = await generatePrompt({ projectRoot: root, task, request: `${title}: the changes since base commit ${base}, judged against the whole app.` });
    assert.equal(prompt.includes('\nPASS RUN\n'), task !== 'security-pass', task);
    assert.equal(prompt.includes('\nPASS LEDGER\n'), false, task);
  }
});

// 26 Dec 2026: Vibe64's Save rewrites the commits since the last Save into one (same tree, new parent), so a run's start
// commit may leave HEAD's history mid-run. Its review starts from the commit the Save made of it, or, when the Save
// folded it together with later work, from the saved version the run grew from: never fewer changes than the run made.
test('a run whose start commit a Save rewrote reviews from the commit the Save made of it, or from the version it grew from', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  const base = await git(root, ['rev-parse', 'HEAD']);
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  await commitAll(root, 'Before the run');
  const folder = await openRun(root, stateDir);
  // Saved right at the start: the Save's commit holds the start's tree.
  const saved = await save(root, base);
  assert.deepEqual(await passReviewPrompt(at), { from: saved, through: saved, prompts: [], nothing: true });

  // The run's work and its start folded into one commit: the review covers everything since the saved version.
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 3;\n');
  await commitAll(root, 'The run\'s work');
  const folded = await save(root, base);
  const answer = await passReviewPrompt(at);
  assert.deepEqual([answer.from, answer.through], [base, folded]);
  assert.equal(answer.prompts[0].request, `Review: the changes since base commit ${await git(root, ['rev-parse', '--short', base])}, judged against the whole app.`);

  // A start commit neither HEAD's history nor any commit sharing its tree or history holds: refused, naming it.
  const missing = '0'.repeat(40);
  const run = JSON.parse(await readFile(path.join(folder, 'run.json'), 'utf8'));
  await writeJson(path.join(folder, 'run.json'), { ...run, startCommit: missing });
  const error = await passReviewPrompt(at).catch((caught) => caught);
  assert.equal(refused('PASS_COMMIT_INVALID')(error), true);
  assert.match(error.message, new RegExp(`start commit ${missing}`, 'u'));
});
