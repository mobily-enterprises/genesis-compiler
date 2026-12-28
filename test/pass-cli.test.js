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
  const early = await pass(['step', 'reviewed', '--through', await head()], 2);
  assert.equal(early.ok, false);
  assert.equal(early.code, 'PASS_STEP_OUT_OF_ORDER');
  assert.deepEqual(early.current, { n: 2, of: 4, name: 'Read every file' });
  const earlyText = await runCliInProcess(['pass', 'step', 'reviewed', '--through', await head(), ...at]);
  assert.equal(earlyText.code, 2);
  assert.match(earlyText.stderr, /^PASS_STEP_OUT_OF_ORDER: Step 2 of 4, Read every file, does not hold yet/u);
  assert.equal((await pass(['finish'], 2)).code, 'PASS_STEPS_MISSING');

  const status = await pass(['status']);
  assert.deepEqual(status.step, { n: 2, of: 4, name: 'Read every file' });
  const { unread } = status.ledger;
  assert.ok(unread.includes('src/a.js') && unread.includes('src/b.js'), unread.join(', '));
  // 28 Dec 2026 (Mobilynet): a report said 113 files waited for the person when none did, read from the ledger's
  // history. Status ends with one plain line that says what waits for the person, from the state as it is.
  assert.match(await text(['status']), /\nWaiting for you: none\n$/u);
  await pass(['leave-out', 'src/b.js', '--reason', 'a fixture']);
  assert.match(await text(['status']), /\nWaiting for you: src\/b\.js \(a fixture\)\n$/u);
  assert.deepEqual(await pass(['leave-out', 'src/b.js', '--reason', 'a fixture', '--by', 'person']),
    { leftOut: ['src/b.js'], waiting: [], already: [], unread: unread.length - 1 });
  assert.match(await text(['status']), /\nWaiting for you: none\n$/u);
  const toRead = unread.filter((file) => file !== 'src/b.js');
  assert.deepEqual(await pass(['tick', ...toRead]), { ticked: toRead, already: [], unread: 0 });
  assert.equal(await text(['tick', 'src/a.js']), 'Ticked 0, 1 already ticked; 0 unread\n');
  assert.deepEqual(await pass(['add', 'package-lock.json']), { added: ['package-lock.json'], already: [], unread: 1 });
  assert.deepEqual(await pass(['tick', 'package-lock.json', '--by', 'host:test']), { ticked: ['package-lock.json'], already: [], unread: 0 });
  assert.match(await text(['status']), /^deslop: Step 3 of 4: Review — \d+ of \d+ files read, 0 waiting, 0 findings\n/u);
  assert.deepEqual((await pass(['finding', 'b is unused', '--reason', 'loaded by name'])).finding,
    { n: 1, summary: 'b is unused', state: 'not-fixed', reason: 'loaded by name' });
  assert.equal((await pass(['finding', 'a', '--commit', await head()], 2)).code, 'PASS_FINDING_INVALID');

  // Nothing committed since the start leaves nothing to review; a commit gives the Review and Deslop prompts.
  assert.equal((await pass(['review'])).nothing, true);
  assert.match(await text(['review']), /^Nothing to review: no commit since the run started at [0-9a-f]{7}\.\n$/u);
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 3;\n');
  const fix = await commitAll(root, 'Change a');
  assert.equal(await text(['finding', 'a was 1', '--commit', fix]), `Finding 2: fixed in ${fix.slice(0, 7)}: a was 1\n`);
  assert.match(await text(['status']), /, 2 findings\n/u);
  const review = await pass(['review']);
  assert.deepEqual(review.prompts.map(({ task }) => task), ['review', 'deslop']);
  assert.equal(review.through, await head());
  const reviewText = await text(['review']);
  for (const { prompt } of review.prompts) assert.ok(reviewText.includes(prompt.trim()), 'each prompt is printed');
  assert.match(reviewText, /^Review: /mu);
  assert.match(reviewText, /^Deslop: /mu);
  assert.equal(await text(['step', 'reviewed', '--through', await head()]), 'Step reviewed written; now Step 4 of 4: Finish\n');

  const verified = await pass(['step', 'verified', '--head', await head(), '--tree', (await pass(['status'])).tree,
    '--exit', '0', '--ref', 'run-1', '--by', 'host:test']);
  assert.equal(verified.step.step, 'verified');
  assert.equal(verified.step.evidence.ref, 'run-1');
  assert.deepEqual(verified.current, { n: 4, of: 4, name: 'Finish' });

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
  const queued = await run(['queue', 'add', 'review', 'deslop', '--whole', '--json']);
  assert.equal(queued.code, 0, queued.stderr);
  assert.deepEqual(JSON.parse(queued.stdout).items.map(({ pass }) => pass), ['review', 'deslop']);
  assert.deepEqual(JSON.parse((await run(['queue', '--json'])).stdout).queue.items.map(({ state }) => state), ['queued', 'queued']);
  assert.equal((await run(['queue'])).stdout, 'Queue: review (queued), deslop (queued)\n');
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
    [['finding', 'a is wrong'], 'CLI_PASS_OPTION_REQUIRED'],
    [['finding', 'a is wrong', '--commit', 'abc1234', '--reason', 'both'], 'CLI_PASS_OPTION_REQUIRED'],
    [['finding', '--reason', 'no summary'], 'CLI_PASS_ACTION_REQUIRED'],
    [['finding', 'a', '--test', 'test/a.test.js', '--reason', 'r'], 'CLI_ARGUMENT_INVALID'],
    [['fix', 'add', 'a is wrong'], 'CLI_PASS_ACTION_REQUIRED'],
    [['step', 'fixed'], 'CLI_PASS_ACTION_REQUIRED'],
    [['step', 'reviewed'], 'CLI_PASS_OPTION_REQUIRED'],
    [['step', 'verified'], 'CLI_PASS_OPTION_REQUIRED'],
    [['step', 'verified', '--head', 'abc1234', '--tree', 'h', '--exit', 'zero', '--ref', 'v', '--by', 'host:test'], 'CLI_ARGUMENT_INVALID'],
    [['step', 'verified', '--checkpoint'], 'CLI_ARGUMENT_INVALID'],
    [['queue', 'add', 'review', '--whole', '--verify', 'end'], 'CLI_ARGUMENT_INVALID'],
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
    schema: 'genesis.pass.v2', runId: 'deslop-20261226T000000Z', pass: 'deslop', title: 'Deslop', scope: { kind: 'whole' },
    startCommit, startedAt: '2026-12-26T00:00:00.000Z', request: 'Deslop the whole app.', queueId: null,
  });
  await appendStep(folder, 'started', 'agent');

  const named = await runCliInProcess(['pass', 'status', '--project-root', root, '--state-dir', stateDir, '--json']);
  assert.equal(named.code, 0, named.stderr);
  assert.equal(JSON.parse(named.stdout).run.runId, 'deslop-20261226T000000Z');
  const environment = await runCliInProcess(['pass', 'status', 'deslop', '--project-root', root, '--json'], { environment: { GENESIS_PASS_STATE_DIR: stateDir } });
  assert.equal(environment.code, 0, environment.stderr);
  assert.deepEqual(JSON.parse(environment.stdout).step, { n: 2, of: 4, name: 'Read every file' });
  const text = await runCliInProcess(['pass', 'status', '--project-root', root, '--state-dir', stateDir]);
  assert.equal(text.code, 0, text.stderr);
  assert.equal(text.stdout, 'deslop: Step 2 of 4: Read every file — 0 of 0 files read, 0 waiting, 0 findings\nWaiting for you: none\n');

  // Neither names it: Git's own directory holds no run.
  const none = await runCliInProcess(['pass', 'status', '--project-root', root], { environment: { GENESIS_PASS_STATE_DIR: undefined } });
  assert.equal(none.code, 0, none.stderr);
  assert.equal(none.stdout, 'No pass run is open; start one with `genesis pass start <pass> --whole`.\nWaiting for you: none\n');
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
