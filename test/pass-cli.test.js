import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { appendStep, writeJson } from '../src/index/pass-state.js';
import { runCliInProcess } from './helpers.js';
import { commitAll, git, passProject } from './pass-helpers.js';

// `genesis pass ...` maps its command line onto the pass procedure's operations, answers each with one JSON object
// with --json and a short line without, and a refusal with exit 2 and `{ ok: false, code, message }`.

// A folder of no project: a command line the CLI refuses never reaches one.
async function emptyFolder(t) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'genesis-pass-cli-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

test('one pass run through the CLI, start to finish, each answer one JSON object and each refusal exit 2', async (t) => {
  const { root, stateDir } = await passProject(t);
  const at = ['--project-root', root, '--state-dir', stateDir];
  const pass = async (args, code = 0) => {
    const result = await runCliInProcess(['pass', ...args, ...at, '--json']);
    assert.equal(result.code, code, `${args.join(' ')}: ${result.stdout}${result.stderr}`);
    return JSON.parse(result.stdout);
  };
  const text = async (args) => {
    const result = await runCliInProcess(['pass', ...args, ...at]);
    assert.equal(result.code, 0, `${args.join(' ')}: ${result.stderr}`);
    return result.stdout;
  };
  const head = () => git(root, ['rev-parse', 'HEAD']);

  const started = await pass(['start', 'deslop', '--whole']);
  assert.equal(started.run.pass, 'deslop');
  assert.deepEqual(started.run.scope, { kind: 'whole' });
  assert.match(started.prompt, /^genesis prompt --task deslop /u);
  // Out of order: refused with exit 2, changing nothing, as one object with --json and CODE: message without.
  const early = await pass(['step', 'fixed'], 2);
  assert.equal(early.ok, false);
  assert.equal(early.code, 'PASS_STEP_OUT_OF_ORDER');
  assert.deepEqual(early.current, { n: 2, of: 6, name: 'Read every file' });
  const earlyText = await runCliInProcess(['pass', 'step', 'fixed', ...at]);
  assert.equal(earlyText.code, 2);
  assert.match(earlyText.stderr, /^PASS_STEP_OUT_OF_ORDER: Step 2 of 6, Read every file, does not hold yet/u);
  assert.equal((await pass(['finish'], 2)).code, 'PASS_STEPS_MISSING');

  const status = await pass(['status']);
  assert.deepEqual(status.step, { n: 2, of: 6, name: 'Read every file' });
  const { unread } = status.ledger;
  assert.ok(unread.includes('src/a.js') && unread.includes('src/b.js'), unread.join(', '));
  assert.deepEqual(await pass(['leave-out', 'src/b.js', '--reason', 'a fixture', '--by', 'person']),
    { leftOut: ['src/b.js'], waiting: [], already: [], unread: unread.length - 1 });
  const toRead = unread.filter((file) => file !== 'src/b.js');
  assert.deepEqual(await pass(['tick', ...toRead]), { ticked: toRead, already: [], unread: 0 });
  assert.equal(await text(['tick', 'src/a.js']), 'Ticked 0, 1 already ticked; 0 unread\n');
  assert.deepEqual(await pass(['add', 'package-lock.json']), { added: ['package-lock.json'], already: [], unread: 1 });
  assert.deepEqual(await pass(['tick', 'package-lock.json', '--by', 'host:test']), { ticked: ['package-lock.json'], already: [], unread: 0 });
  assert.match(await text(['status']), /^deslop: Step 3 of 6: Fix each finding — \d+ of \d+ files read, 0 waiting\n/u);

  assert.deepEqual(await pass(['fix', 'add', 'a is wrong', '--test', 'test/a.test.js', '--file', 'src/a.js']), { n: 1 });
  assert.match(await text(['status']), /, 1 open finding\n/u);
  const dismissed = await pass(['fix', 'dismiss', '1', '--reason', 'not wrong']);
  assert.equal(dismissed.state, 'dismissed');
  assert.deepEqual(dismissed.tests, ['test/a.test.js']);
  const fixed = await pass(['step', 'fixed']);
  assert.equal(fixed.step.step, 'fixed');
  assert.deepEqual(fixed.current, { n: 4, of: 6, name: 'Review and Deslop' });

  // Nothing committed since the start leaves nothing to review; a commit gives the Review and Deslop prompts.
  assert.equal((await pass(['review'])).nothing, true);
  assert.match(await text(['review']), /^Nothing to review: no commit since the run started at [0-9a-f]{7}\.\n$/u);
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 3;\n');
  await commitAll(root, 'Change a');
  const review = await pass(['review']);
  assert.deepEqual(review.prompts.map(({ task }) => task), ['review', 'deslop']);
  assert.equal(review.through, await head());
  const reviewText = await text(['review']);
  for (const { prompt } of review.prompts) assert.ok(reviewText.includes(prompt.trim()), 'each prompt is printed');
  assert.match(reviewText, /^Review: /mu);
  assert.match(reviewText, /^Deslop: /mu);
  assert.equal(await text(['step', 'reviewed', '--through', await head()]), 'Step reviewed written; now Step 5 of 6: Verification\n');

  const verified = await pass(['step', 'verified', '--head', await head(), '--tree', (await pass(['status'])).tree,
    '--exit', '0', '--ref', 'run-1', '--by', 'host:test']);
  assert.equal(verified.step.step, 'verified');
  assert.equal(verified.step.evidence.ref, 'run-1');
  assert.deepEqual(verified.current, { n: 6, of: 6, name: 'Finish' });

  const finished = await pass(['finish']);
  assert.equal(finished.recorded, true);
  assert.equal(finished.recordCommit, await head());
  assert.equal(finished.next, null);
  assert.deepEqual((await pass(['status'])).run, null);
  assert.equal((await readdir(path.join(stateDir, 'deslop', 'done'))).length, 1);
  assert.equal(await text(['queue', 'next']), 'The queue has no pass left to start.\n');
});

test('a run abandoned and a queue through the CLI', async (t) => {
  const { stateDir, root } = await passProject(t);
  const at = ['--project-root', root, '--state-dir', stateDir];
  const run = async (args) => runCliInProcess(['pass', ...args, ...at]);
  const queued = await run(['queue', 'add', 'review', 'deslop', '--whole', '--verify', 'end', '--json']);
  assert.equal(queued.code, 0, queued.stderr);
  assert.deepEqual(JSON.parse(queued.stdout).items.map(({ pass }) => pass), ['review', 'deslop']);
  assert.deepEqual(JSON.parse((await run(['queue', '--json'])).stdout).queue.items.map(({ state }) => state), ['queued', 'queued']);
  assert.equal((await run(['queue'])).stdout, 'Queue: review (queued), deslop (queued); verify end\n');
  const next = await run(['queue', 'next']);
  assert.equal(next.code, 0, next.stderr);
  assert.match(next.stdout, /^review: started review-\d{8}T\d{6}Z\ngenesis prompt --task review /u);
  const abandoned = await run(['abandon', 'review', '--reason', 'not tonight', '--json']);
  assert.equal(JSON.parse(abandoned.stdout).run.pass, 'review');
  assert.equal((await run(['abandon', 'review', '--reason', 'again'])).code, 2);
  assert.equal((await run(['queue', 'clear'])).stdout, 'The queue is cleared.\n');
  const empty = await run(['queue']);
  assert.equal(empty.code, 0, empty.stderr);
  assert.equal(empty.stdout, 'The queue is empty.\n');
  assert.deepEqual(JSON.parse((await run(['queue', '--json'])).stdout), { queue: null });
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
    [['fix', 'check', '1', '--commit', 'abc1234', '--results', '{}'], 'CLI_PASS_OPTION_REQUIRED'],
    [['fix', 'check', '1', '--commit', 'abc1234', '--red-exit', '1', '--red-ref', 'r', '--green-exit', '0', '--green-ref', 'g', '--by', 'host:test', '--results', '{red'], 'CLI_ARGUMENT_INVALID'],
    [['fix', 'check', '1', '--commit', 'abc1234', '--kind', 'harness'], 'CLI_OPTION_NOT_APPLICABLE'],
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
  // An operation that ran would fail in a folder of no project with a code of its own, not the CLI's.
  const stateDir = path.join(empty, 'state');
  for (const [args, code] of cases) {
    const result = await runCliInProcess(['pass', ...args, '--project-root', empty, '--state-dir', stateDir, '--json']);
    const label = args.join(' ') || '(none)';
    assert.equal(result.code, 1, label);
    assert.equal(result.stdout, '', label);
    assert.equal(JSON.parse(result.stderr).code, code, `${label}: ${result.stderr}`);
  }
  assert.deepEqual(await readdir(empty), []);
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

test('a fix check with a host\'s per-test results through the CLI', async (t) => {
  const { root, stateDir } = await passProject(t);
  const at = ['--project-root', root, '--state-dir', stateDir];
  const pass = (args) => runCliInProcess(['pass', ...args, ...at]);
  assert.equal((await pass(['start', 'deslop', '--whole'])).code, 0);
  assert.equal((await pass(['fix', 'add', 'a is wrong', '--test', 'test/a.test.js'])).code, 0);
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 3;\n');
  const fix = await commitAll(root, 'Fix a');
  const host = ['fix', 'check', '1', '--commit', fix, '--red-exit', '1', '--red-ref', 'r', '--green-exit', '0', '--green-ref', 'g', '--by', 'host:test'];
  const results = (red, green) => ['--results', JSON.stringify({ red, green })];
  const none = await pass([...host, ...results({ runner: 'vitest', passed: 0, failed: 0 }, { runner: 'vitest', passed: 1, failed: 0 }), '--json']);
  assert.equal(none.code, 2);
  assert.equal(JSON.parse(none.stdout).code, 'PASS_FIX_NO_NAMED_TEST_RAN');
  const proven = await pass([...host, ...results({ runner: 'vitest', passed: 0, failed: 1, failing: ['a is 3'] }, { runner: 'vitest', passed: 1, failed: 0 })]);
  assert.equal(proven.code, 0, proven.stderr);
  assert.equal(proven.stdout, 'Finding 1: proven (red: 1 failed, 0 passed; green: 0 failed, 1 passed)\n');
  // Kinds: harness is taken, coverage needs its break (a file named from the current directory).
  assert.deepEqual(JSON.parse((await pass(['fix', 'add', 'faster', '--test', 'test/a.test.js', '--kind', 'harness', '--json'])).stdout), { n: 2 });
  const breakless = await pass(['fix', 'add', 'a stays', '--test', 'test/a.test.js', '--kind', 'coverage', '--json']);
  assert.equal(breakless.code, 2);
  assert.equal(JSON.parse(breakless.stdout).code, 'PASS_FIX_BREAK_REQUIRED');
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 4;\n');
  await writeFile(path.join(stateDir, 'a.patch'), `${await git(root, ['diff'])}\n`);
  await git(root, ['checkout', '--', 'src/a.js']);
  const covered = await pass(['fix', 'add', 'a stays', '--test', 'test/a.test.js', '--kind', 'coverage', '--break', path.relative(process.cwd(), path.join(stateDir, 'a.patch')), '--json']);
  assert.equal(covered.code, 0, covered.stdout);
  assert.deepEqual(JSON.parse(covered.stdout), { n: 3 });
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
