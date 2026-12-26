import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import {
  abandonPass, addPassFinding, checkPassFinding, dismissPassFinding, finishPass, passQueueAdd, passQueueNext,
  passReviewPrompt, passStatus, setPassFiles, startPass, tickPassFiles, writePassStep,
} from '../src/index/pass-procedure.js';
import { runCliInProcess, testProject } from './helpers.js';

const exec = promisify(execFile);
const git = async (root, args) => (await exec('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root })).stdout.trim();
const commitAll = async (root, message) => {
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '--allow-empty', '-m', message]);
  return git(root, ['rev-parse', 'HEAD']);
};

// A committed project with two source files, a lockfile and Genesis's own files, and a state folder of its own.
async function passProject(t, files = { 'src/a.js': 'export const a = 1;\n', 'src/b.js': 'export const b = 2;\n' }) {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  await git(root, ['config', 'user.name', 'Genesis Test']);
  await git(root, ['config', 'user.email', 'genesis@example.test']);
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }
  await writeFile(path.join(root, 'package-lock.json'), '{}\n');
  await commitAll(root, 'A project');
  const stateDir = await mkdtemp(path.join(os.tmpdir(), 'genesis-pass-state-'));
  return { root, stateDir, at: { projectRoot: root, stateDir } };
}

const refused = (code) => (error) => {
  assert.equal(error.code, code, error.message);
  assert.equal(error.refused, true);
  return true;
};

// Every step but finish, by a host, on a project of one file with no findings.
async function throughVerified(at, root) {
  await tickPassFiles({ ...at, files: ['src/a.js'] });
  await writePassStep({ ...at, step: 'fixed' });
  const head = await git(root, ['rev-parse', 'HEAD']);
  await writePassStep({ ...at, step: 'reviewed', through: head });
  return writePassStep({ ...at, step: 'verified', head, tree: (await passStatus(at)).tree, exit: 0, ref: 'run-1', by: 'host:test' });
}

test('pass start lists the own source, leaves out by rule, and refuses a second run, a dirty tree and an unknown pass', async (t) => {
  const { root, stateDir, at } = await passProject(t);
  await assert.rejects(startPass({ ...at, pass: 'nonsense', scope: 'whole' }), refused('PASS_UNKNOWN'));
  await assert.rejects(startPass({ ...at, pass: 'deslop', scope: 'since-last' }), refused('PASS_NO_RECORD'));
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 3;\n');
  await assert.rejects(startPass({ ...at, pass: 'deslop', scope: 'whole' }), refused('PASS_DIRTY'));
  await git(root, ['checkout', '--', 'src/a.js']);

  const started = await startPass({ ...at, pass: 'deslop', scope: 'whole' });
  assert.equal(started.run.schema, 'genesis.pass.v1');
  assert.equal(started.run.request, 'Deslop the whole app.');
  assert.deepEqual(started.run.scope, { kind: 'whole' });
  assert.match(started.run.runId, /^deslop-\d{8}T\d{6}Z$/u);
  assert.match(started.prompt, /prompt --task deslop "Deslop the whole app\."/u);
  const leftOut = Object.fromEntries(started.ledger.leftOut.map(({ path: file, reason }) => [file, reason]));
  assert.equal(leftOut['package-lock.json'], 'lockfile');
  assert.equal(leftOut['genesis/blueprint.md'], 'genesis');
  const ledger = await readFile(path.join(stateDir, 'deslop/run/ledger.tsv'), 'utf8');
  assert.match(ledger, /^src\/a\.js\tunread\t$/mu);
  assert.match(ledger, /^package-lock\.json\tleft-out\tlockfile$/mu);
  assert.deepEqual(JSON.parse(await readFile(path.join(stateDir, 'deslop/run/steps.jsonl'), 'utf8').split('\n')[0]).step, 'started');

  const error = await startPass({ ...at, pass: 'deslop', scope: 'whole' }).catch((caught) => caught);
  assert.equal(error.code, 'PASS_RUN_OPEN');
  assert.match(error.message, /pass status/u);
  assert.match(error.message, /pass abandon deslop/u);
});

test('ticks: a path off the ledger is refused, the first tick counts, and the last settled line writes read', async (t) => {
  const { at } = await passProject(t);
  await startPass({ ...at, pass: 'deslop', scope: 'whole' });
  await assert.rejects(tickPassFiles({ ...at, files: ['src/none.js'] }), refused('PASS_NOT_IN_LEDGER'));
  const first = await tickPassFiles({ ...at, files: ['src/a.js'] });
  assert.deepEqual(first.ticked, ['src/a.js']);
  const again = await tickPassFiles({ ...at, files: ['src/a.js'], by: 'host:test' });
  assert.deepEqual(again, { ticked: [], already: ['src/a.js'], unread: 2 - 1 });
  assert.equal((await passStatus(at)).step.name, 'Read every file');

  // Left out by the agent, the file waits for a person, so the read step does not hold.
  await setPassFiles({ ...at, action: 'leave-out', files: ['src/b.js'], reason: 'a fixture', by: 'agent' });
  let status = await passStatus(at);
  assert.deepEqual(status.ledger.waiting, [{ path: 'src/b.js', reason: 'a fixture' }]);
  assert.equal(status.step.n, 2);
  await setPassFiles({ ...at, action: 'leave-out', files: ['src/b.js'], reason: 'a fixture', by: 'person' });
  status = await passStatus(at);
  assert.deepEqual(status.step, { n: 3, of: 6, name: 'Fix each finding' });
  assert.ok(status.steps.some(({ step }) => step === 'read'));

  // A file added afterwards is read again before the step holds.
  await setPassFiles({ ...at, action: 'add', files: ['package-lock.json'], by: 'agent' });
  assert.equal((await passStatus(at)).step.n, 2);
});

test('steps keep their order and their proof: an open finding, an unproven fix and a stale review are refused', async (t) => {
  const { root, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  await startPass({ ...at, pass: 'deslop', scope: 'whole' });
  await assert.rejects(writePassStep({ ...at, step: 'fixed' }), refused('PASS_STEP_OUT_OF_ORDER'));
  await tickPassFiles({ ...at, files: ['src/a.js'] });
  const { n } = await addPassFinding({ ...at, summary: 'a is wrong', tests: ['test/a.test.js'], files: ['src/a.js'] });
  assert.equal(n, 1);
  await assert.rejects(writePassStep({ ...at, step: 'fixed' }), refused('PASS_STEP_UNPROVEN'));

  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  const fix = await commitAll(root, 'Fix a');
  const host = { ...at, n, commit: fix, redRef: 'r', greenRef: 'g', by: 'host:test' };
  await assert.rejects(checkPassFinding({ ...host, redExit: 0, greenExit: 0 }), refused('PASS_FIX_NOT_RED'));
  await assert.rejects(checkPassFinding({ ...host, redExit: 1, greenExit: 1 }), refused('PASS_FIX_NOT_GREEN'));
  await checkPassFinding({ ...host, redExit: 1, greenExit: 0 });
  await writePassStep({ ...at, step: 'fixed' });

  await assert.rejects(writePassStep({ ...at, step: 'verified', head: fix, tree: 'x', exit: 0, ref: 'v', by: 'host:test' }), refused('PASS_STEP_OUT_OF_ORDER'));
  await writePassStep({ ...at, step: 'reviewed', through: fix });
  assert.equal((await passStatus(at)).step.n, 5);
  assert.match(await passReviewPrompt(at), new RegExp(`${fix.slice(0, 7)}|base commit`, 'u'));
  // A commit after the review leaves it stale; a finding of the review reopens the fix step.
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 3;\n');
  await commitAll(root, 'Later');
  assert.equal((await passStatus(at)).step.n, 4);
  const second = await addPassFinding({ ...at, summary: 'dead code', tests: ['test/b.test.js'] });
  assert.equal((await passStatus(at)).step.n, 3);
  await dismissPassFinding({ ...at, n: second.n, reason: 'not dead' });
  assert.equal((await passStatus(at)).step.n, 4);
});

test('a fix check runs red on the commit before with its tests laid on, and green on the commit', async (t) => {
  const { root, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  await startPass({ ...at, pass: 'review', scope: 'whole' });
  const { n } = await addPassFinding({ ...at, summary: 'a must be 2', tests: ['test/a.check.mjs'] });
  await mkdir(path.join(root, 'test'), { recursive: true });
  await writeFile(path.join(root, 'test/a.check.mjs'), "import { a } from '../src/a.js';\nprocess.exit(a === 2 ? 0 : 1);\n");
  const untested = await commitAll(root, 'A test alone');
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 2;\n');
  const fix = await commitAll(root, 'Fix a');
  const command = 'node test/a.check.mjs';
  // A commit whose test already passed before it proves nothing.
  await assert.rejects(checkPassFinding({ ...at, n, commit: untested, command }), refused('PASS_FIX_NOT_RED'));
  const checked = await checkPassFinding({ ...at, n, commit: fix, command });
  assert.equal(checked.state, 'proven');
  assert.equal(checked.proof.red.exit, 1);
  assert.equal(checked.proof.green.exit, 0);
  assert.equal(checked.proof.by, 'agent');
});

test('finish refuses until every marker holds, at any size, then records the pass and moves the run', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  await startPass({ ...at, pass: 'deslop', scope: 'whole' });
  const missing = await finishPass(at).catch((error) => error);
  assert.equal(missing.code, 'PASS_STEPS_MISSING');
  assert.deepEqual(missing.details.missing, ['read', 'fixed', 'reviewed', 'verified']);
  await throughVerified(at, root);
  // An uncommitted edit after verification is refused, and so is a tree that changed since.
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 9;\n');
  await assert.rejects(finishPass(at), refused('PASS_STEPS_MISSING'));
  await git(root, ['checkout', '--', 'src/a.js']);

  const finished = await finishPass(at);
  assert.equal(finished.next, null);
  assert.match(await git(root, ['log', '-1', '--format=%s']), /^Pass finished: Deslop at [0-9a-f]{7}$/u);
  assert.equal(finished.recordCommit, await git(root, ['rev-parse', 'HEAD']));
  const record = JSON.parse(await readFile(path.join(root, 'genesis/passes.json'), 'utf8'));
  assert.equal(record.deslop.lastRun, finished.recordedAt);
  const done = await readdir(path.join(stateDir, 'deslop/done'));
  assert.equal(done.length, 1);
  assert.deepEqual((await passStatus(at)).run, null);
});

test('abandon moves the run aside without a record', async (t) => {
  const { root, stateDir, at } = await passProject(t);
  await startPass({ ...at, pass: 'deslop', scope: 'whole' });
  await assert.rejects(abandonPass({ ...at, pass: 'deslop' }), refused('PASS_REASON_REQUIRED'));
  await abandonPass({ ...at, pass: 'deslop', reason: 'wrong scope' });
  const [runId] = await readdir(path.join(stateDir, 'deslop/done'));
  const steps = await readFile(path.join(stateDir, 'deslop/done', runId, 'steps.jsonl'), 'utf8');
  assert.match(steps, /"step":"abandoned"/u);
  await assert.rejects(readFile(path.join(root, 'genesis/passes.json')), { code: 'ENOENT' });
});

test('the queue runs in the Master order, each finish starting the next, and its last records the Master pass', async (t) => {
  const { root, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  await passQueueAdd({ ...at, passes: ['deslop', 'review'], scope: 'whole', verify: 'end' });
  const merged = await passQueueAdd({ ...at, passes: ['review', 'security-pass'], scope: 'whole' });
  assert.deepEqual(merged.items.map(({ pass }) => pass), ['review', 'security-pass', 'deslop']);
  assert.equal(merged.verify, 'end');
  const first = await passQueueNext(at);
  assert.equal(first.run.pass, 'review');
  assert.equal(first.run.queueId, merged.id);

  const step = async () => {
    await tickPassFiles({ ...at, files: ['src/a.js'] });
    await writePassStep({ ...at, step: 'fixed' });
    await writePassStep({ ...at, step: 'reviewed', through: await git(root, ['rev-parse', 'HEAD']) });
  };
  await step();
  // A Master pass verifies once, at its end: every pass but the last takes a checkpoint.
  await writePassStep({ ...at, step: 'verified', checkpoint: true });
  const next = await finishPass(at);
  assert.equal(next.next.pass, 'security-pass');
  await abandonPass({ ...at, pass: 'security-pass', reason: 'not tonight' });
  assert.equal((await passStatus(at)).run, null);
  assert.equal((await passQueueNext(at)).run.pass, 'deslop');
  await step();
  await assert.rejects(writePassStep({ ...at, step: 'verified', checkpoint: true }), refused('PASS_STEP_UNPROVEN'));
  await writePassStep({ ...at, step: 'verified', head: await git(root, ['rev-parse', 'HEAD']), tree: (await passStatus(at)).tree, exit: 0, ref: 'v', by: 'host:test' });
  const last = await finishPass(at);
  assert.equal(last.next, null);
  // One pass was abandoned, so the Master pass is not recorded: only the passes that finished are.
  const record = JSON.parse(await readFile(path.join(root, 'genesis/passes-added.json'), 'utf8'));
  assert.ok(record.review);
  assert.equal(record['master-pass'], undefined);
  assert.deepEqual((await passQueueNext(at)), { next: null });
});

test('a queue whose every pass finished records the Master pass with them', async (t) => {
  const { root, at } = await passProject(t, { 'src/a.js': 'export const a = 1;\n' });
  await passQueueAdd({ ...at, passes: ['review'], scope: 'whole', verify: 'end' });
  await passQueueNext(at);
  await throughVerified(at, root);
  await finishPass(at);
  const record = JSON.parse(await readFile(path.join(root, 'genesis/passes-added.json'), 'utf8'));
  assert.deepEqual(record['master-pass'].passes, ['review']);
});

test('the CLI refuses with exit 2 and one JSON object, naming GENESIS_PASS_COMMAND', async (t) => {
  const { root, stateDir } = await passProject(t);
  const args = ['pass', 'step', 'fixed', '--project-root', root, '--state-dir', stateDir, '--json'];
  await runCliInProcess(['pass', 'start', 'deslop', '--whole', '--project-root', root, '--state-dir', stateDir, '--json']);
  const result = await runCliInProcess(args, { environment: { GENESIS_PASS_COMMAND: 'host-helper pass' } });
  assert.equal(result.code, 2, result.stderr);
  const answer = JSON.parse(result.stdout);
  assert.equal(answer.ok, false);
  assert.equal(answer.code, 'PASS_STEP_OUT_OF_ORDER');
  const status = await runCliInProcess(['pass', 'status', '--project-root', root, '--json'], { environment: { GENESIS_PASS_STATE_DIR: stateDir } });
  assert.equal(status.code, 0, status.stderr);
  const read = JSON.parse(status.stdout);
  assert.equal(read.step.name, 'Read every file');
  assert.equal(read.ledger.unreadCount, 2);
  assert.match(JSON.stringify(read), /host-helper pass|genesis pass/u);
});
