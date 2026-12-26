import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { appendStep, writeJson } from '../src/index/pass-state.js';
import { runCliInProcess } from './helpers.js';
import { git, passProject } from './pass-helpers.js';

// `genesis pass ...` maps its command line onto the pass procedure's operations, and answers a refusal with exit 2
// and, with --json, one `{ ok: false, code, message }` object. The operations record the options they were given in
// `globalThis.passCliCalls`, answer `globalThis.passCliResult`, and refuse with `globalThis.passCliRefusal`.

const reset = () => {
  globalThis.passCliCalls = [];
  delete globalThis.passCliRefusal;
  delete globalThis.passCliResult;
};

// A folder of no project: the stubbed operations need none.
async function emptyFolder(t) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'genesis-pass-cli-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

test('each pass command reaches its operation with its options mapped, and --state-dir with them', async (t) => {
  const empty = await emptyFolder(t);
  const stateDir = path.join(empty, 'state');
  const cases = [
    [['start', 'deslop', '--whole'], 'startPass', { pass: 'deslop', scope: 'whole' }],
    [['start', 'deslop', '--since', 'abc1234', '--request', 'Deslop src.'], 'startPass', { pass: 'deslop', scope: 'since', since: 'abc1234', request: 'Deslop src.' }],
    [['start', 'review', '--since-last'], 'startPass', { pass: 'review', scope: 'since-last' }],
    [['tick', 'src/a.js', 'src/b.js', '--by', 'person', '--pass', 'deslop'], 'tickPassFiles', { files: ['src/a.js', 'src/b.js'], by: 'person', pass: 'deslop' }],
    [['tick', 'src/a.js'], 'tickPassFiles', { files: ['src/a.js'], by: undefined, pass: undefined }],
    [['add', 'package-lock.json', '--by', 'agent'], 'setPassFiles', { action: 'add', files: ['package-lock.json'], by: 'agent' }],
    [['leave-out', 'src/b.js', '--reason', 'a fixture', '--by', 'host:test'], 'setPassFiles', { action: 'leave-out', files: ['src/b.js'], reason: 'a fixture', by: 'host:test' }],
    [['fix', 'add', 'a is wrong', '--test', 'test/a.test.js', '--test', 'test/b.test.js', '--file', 'src/a.js'], 'addPassFinding', { summary: 'a is wrong', tests: ['test/a.test.js', 'test/b.test.js'], files: ['src/a.js'] }],
    [['fix', 'add', 'dead code', '--test', 'test/b.test.js'], 'addPassFinding', { summary: 'dead code', tests: ['test/b.test.js'], files: [] }],
    [['fix', 'check', '2', '--commit', 'abc1234', '--command', 'node test/a.check.mjs'], 'checkPassFinding', { n: 2, commit: 'abc1234', command: 'node test/a.check.mjs' }],
    [['fix', 'check', '1', '--commit', 'abc1234', '--red-exit', '1', '--red-ref', 'r', '--green-exit', '0', '--green-ref', 'g', '--by', 'host:test'],
      'checkPassFinding', { n: 1, commit: 'abc1234', redExit: 1, redRef: 'r', greenExit: 0, greenRef: 'g', by: 'host:test' }],
    [['fix', 'dismiss', '3', '--reason', 'not dead'], 'dismissPassFinding', { n: 3, reason: 'not dead' }],
    [['step', 'fixed'], 'writePassStep', { step: 'fixed' }],
    [['step', 'reviewed', '--through', 'abc1234'], 'writePassStep', { step: 'reviewed', through: 'abc1234' }],
    [['step', 'verified', '--head', 'abc1234', '--tree', 'hash', '--exit', '0', '--ref', 'run-1', '--by', 'host:test'],
      'writePassStep', { step: 'verified', head: 'abc1234', tree: 'hash', exit: 0, ref: 'run-1', by: 'host:test', checkpoint: false }],
    [['step', 'verified', '--checkpoint'], 'writePassStep', { step: 'verified', checkpoint: true }],
    [['review'], 'passReviewPrompt', {}],
    [['verify'], 'verifyPass', {}],
    [['finish'], 'finishPass', { noNext: false }],
    [['finish', '--no-next'], 'finishPass', { noNext: true }],
    [['abandon', 'deslop', '--reason', 'wrong scope'], 'abandonPass', { pass: 'deslop', reason: 'wrong scope' }],
    [['queue', 'add', 'review', 'deslop', '--since-last', '--verify', 'end', '--request', 'A Master pass.'],
      'passQueueAdd', { passes: ['review', 'deslop'], scope: 'since-last', verify: 'end', request: 'A Master pass.' }],
    [['queue', 'add', 'review', '--whole'], 'passQueueAdd', { passes: ['review'], scope: 'whole', verify: undefined }],
    [['queue'], 'passQueue', {}],
    [['queue', 'next'], 'passQueueNext', {}],
    [['queue', 'clear'], 'passQueueClear', {}],
  ];
  for (const [args, name, expected] of cases) {
    reset();
    const result = await runCliInProcess(['pass', ...args, '--project-root', empty, '--state-dir', stateDir, '--json']);
    const label = args.join(' ');
    assert.equal(result.code, 0, `${label}: ${result.stderr}`);
    // One JSON result, the operation's own (the review prompt's text is answered as `{ prompt }`).
    const answer = JSON.parse(result.stdout);
    assert.equal(name === 'passReviewPrompt' ? answer.prompt.stub : answer.stub, name, label);
    assert.equal(globalThis.passCliCalls.length, 1, label);
    const [{ name: called, options }] = globalThis.passCliCalls;
    assert.equal(called, name, label);
    assert.equal(options.projectRoot, empty, label);
    assert.equal(options.stateDir, stateDir, label);
    for (const [key, value] of Object.entries(expected)) assert.deepEqual(options[key], value, `${label}: ${key}`);
  }
  // Without --state-dir the operation is given none, so GENESIS_PASS_STATE_DIR or Git's own directory decides.
  reset();
  assert.equal((await runCliInProcess(['pass', 'step', 'fixed', '--project-root', empty])).code, 0);
  assert.equal(globalThis.passCliCalls[0].options.stateDir, undefined);
  reset();
});

test('a malformed pass command line is refused by the CLI before any operation runs', async (t) => {
  const empty = await emptyFolder(t);
  const cases = [
    [[], 'CLI_PASS_ACTION_REQUIRED'],
    [['nonsense'], 'CLI_PASS_ACTION_REQUIRED'],
    [['start', 'deslop'], 'CLI_PASS_SCOPE_REQUIRED'],
    [['start', 'deslop', '--whole', '--since-last'], 'CLI_PASS_SCOPE_REQUIRED'],
    [['start', '--whole'], 'CLI_PASS_ACTION_REQUIRED'],
    [['status', 'deslop', 'review'], 'CLI_PASS_ACTION_REQUIRED'],
    [['tick'], 'CLI_PASS_ACTION_REQUIRED'],
    [['leave-out', 'src/a.js'], 'CLI_PASS_OPTION_REQUIRED'],
    [['fix', 'add', 'a is wrong'], 'CLI_PASS_OPTION_REQUIRED'],
    [['fix', 'check', '1'], 'CLI_PASS_OPTION_REQUIRED'],
    [['fix', 'check', 'one', '--commit', 'abc1234'], 'CLI_ARGUMENT_INVALID'],
    [['fix', 'check', '1', '--commit', 'abc1234', '--red-exit', '1'], 'CLI_PASS_OPTION_REQUIRED'],
    [['fix', 'check', '1', '--commit', 'abc1234', '--command', 'x', '--red-exit', '1', '--red-ref', 'r', '--green-exit', '0', '--green-ref', 'g', '--by', 'host:test'], 'CLI_OPTION_NOT_APPLICABLE'],
    [['fix', 'dismiss', '1'], 'CLI_PASS_OPTION_REQUIRED'],
    [['step', 'reviewed'], 'CLI_PASS_OPTION_REQUIRED'],
    [['step', 'verified'], 'CLI_PASS_OPTION_REQUIRED'],
    [['step', 'verified', '--head', 'abc1234', '--tree', 'h', '--exit', 'zero', '--ref', 'v', '--by', 'host:test'], 'CLI_ARGUMENT_INVALID'],
    [['step', 'verified', '--checkpoint', '--head', 'abc1234'], 'CLI_OPTION_NOT_APPLICABLE'],
    [['step', 'started'], 'CLI_PASS_ACTION_REQUIRED'],
    [['abandon', 'deslop'], 'CLI_PASS_OPTION_REQUIRED'],
    [['queue', 'add', 'review'], 'CLI_PASS_SCOPE_REQUIRED'],
    [['queue', 'add', 'review', '--since', 'abc1234'], 'CLI_OPTION_NOT_APPLICABLE'],
    [['queue', 'next', 'extra'], 'CLI_PASS_ACTION_REQUIRED'],
    [['status', '--reason', 'why'], 'CLI_OPTION_NOT_APPLICABLE'],
    [['review', '--by', 'person'], 'CLI_OPTION_NOT_APPLICABLE'],
    [['finish', '--no-such-option'], 'CLI_ARGUMENT_INVALID'],
  ];
  for (const [args, code] of cases) {
    reset();
    const result = await runCliInProcess(['pass', ...args, '--project-root', empty, '--json']);
    const label = args.join(' ') || '(none)';
    assert.equal(result.code, 1, label);
    assert.equal(JSON.parse(result.stderr).code, code, `${label}: ${result.stderr}`);
    assert.deepEqual(globalThis.passCliCalls, [], label);
  }
});

test('a refusal exits 2: one { ok: false, code, message } object with --json, CODE: message without', async (t) => {
  const empty = await emptyFolder(t);
  reset();
  globalThis.passCliRefusal = { code: 'PASS_STEPS_MISSING', message: 'Read every file first.', details: { missing: ['read'] } };
  const json = await runCliInProcess(['pass', 'finish', '--project-root', empty, '--json']);
  assert.equal(json.code, 2, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), { ok: false, code: 'PASS_STEPS_MISSING', message: 'Read every file first.', missing: ['read'] });
  assert.equal(json.stderr, '');
  const text = await runCliInProcess(['pass', 'finish', '--project-root', empty]);
  assert.equal(text.code, 2);
  assert.equal(text.stdout, '');
  assert.equal(text.stderr, 'PASS_STEPS_MISSING: Read every file first.\n');
  reset();
});

test('--state-dir and GENESIS_PASS_STATE_DIR reach the pass state, and status reads as one line', async (t) => {
  const { root, stateDir } = await passProject(t);
  const folder = path.join(stateDir, 'deslop', 'run');
  await mkdir(folder, { recursive: true });
  const startCommit = await git(root, ['rev-parse', 'HEAD']);
  await writeJson(path.join(folder, 'run.json'), {
    schema: 'genesis.pass.v1', runId: 'deslop-20261226T000000Z', pass: 'deslop', title: 'Deslop', scope: { kind: 'whole' },
    startCommit, startedAt: '2026-12-26T00:00:00.000Z', request: 'Deslop the whole app.', queueId: null,
  });
  await appendStep(folder, 'started', 'agent');

  const named = await runCliInProcess(['pass', 'status', '--project-root', root, '--state-dir', stateDir, '--json']);
  assert.equal(named.code, 0, named.stderr);
  assert.equal(JSON.parse(named.stdout).run.runId, 'deslop-20261226T000000Z');
  const environment = await runCliInProcess(['pass', 'status', 'deslop', '--project-root', root, '--json'], { environment: { GENESIS_PASS_STATE_DIR: stateDir } });
  assert.equal(environment.code, 0, environment.stderr);
  assert.deepEqual(JSON.parse(environment.stdout).step, { n: 2, of: 6, name: 'Read every file' });
  const text = await runCliInProcess(['pass', 'status', '--project-root', root, '--state-dir', stateDir]);
  assert.equal(text.code, 0, text.stderr);
  assert.equal(text.stdout, 'deslop: Step 2 of 6: Read every file — 0 of 0 files read, 0 waiting\n');

  // Neither names it: Git's own directory holds no run.
  const none = await runCliInProcess(['pass', 'status', '--project-root', root], { environment: { GENESIS_PASS_STATE_DIR: undefined } });
  assert.equal(none.code, 0, none.stderr);
  assert.match(none.stdout, /^No pass run is open; start one with `genesis pass start <pass> --whole`\.\n$/u);
});

test('--state-dir applies only to pass', async (t) => {
  const empty = await emptyFolder(t);
  for (const args of [['inspect', 'tests'], ['passes', 'done', 'deslop'], ['check']]) {
    const result = await runCliInProcess([...args, '--state-dir', empty, '--project-root', empty, '--json']);
    assert.equal(result.code, 1, args.join(' '));
    assert.deepEqual(JSON.parse(result.stderr), { code: 'CLI_OPTION_NOT_APPLICABLE', message: 'Option --state-dir applies only to pass.' });
  }
  const { stdout } = await runCliInProcess(['--help']);
  assert.match(stdout, /^ +genesis pass start <pass> \(--whole \| --since <commit> \| --since-last\)/mu);
  assert.match(stdout.split('\nOptions:\n')[1].split('\n\n')[0], /--state-dir <dir>/u);
});
