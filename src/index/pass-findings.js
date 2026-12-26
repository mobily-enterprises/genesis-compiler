import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { commitCopy } from './breaks.js';
import {
  appendFinding, checkedBy, historyCommit, openRun, passContext, readFindings, refuse,
} from './pass-state.js';
import { gitOrEmpty, runGit, runPassingOutput } from './process.js';
import { readStack } from './stack.js';
import {
  FAILING_KEPT, namedResults, readTestReport, resolveTestCommand, testRun,
} from './test-results.js';

// A pass's findings: each one a defect the pass found, numbered in its run, with the test files that prove its fix.
// A finding is open until its fix is proven, red on the commit before the fix with the fix's tests laid on and green on
// the fix, or until it is dismissed with a reason. Genesis runs that check itself in throwaway copies of the two
// commits and judges it by the tests each run executed, never by its exit alone; or a host that ran them reports
// their exits and references, and its per-test results.

const nonEmpty = (value) => typeof value === 'string' && value.trim() !== '';
const pathList = (value) => Array.isArray(value) && value.every(nonEmpty);

// The run's finding `n`; refused when it has none such.
async function knownFinding(folder, n) {
  const finding = (await readFindings(folder)).get(n);
  if (!finding) refuse('PASS_FINDING_UNKNOWN', `This run has no finding ${JSON.stringify(n)}.`);
  return finding;
}

/**
 * Records an open finding: what is wrong, the files it concerns, and at least one test file that will prove its fix.
 * @returns {Promise<{ n: number }>} the finding's number, one more than the run's highest
 */
export async function addPassFinding({ pass = null, summary, tests, files = [], ...options } = {}) {
  const { stateRoot } = await passContext(options);
  const { folder } = await openRun(stateRoot, pass);
  if (!nonEmpty(summary) || !pathList(tests) || tests.length === 0 || !pathList(files)) {
    refuse('PASS_FINDING_INVALID', 'A finding needs a summary and at least one test file that proves its fix (--test), and its --file values are paths.');
  }
  const n = Math.max(0, ...(await readFindings(folder)).keys()) + 1;
  await appendFinding(folder, { n, summary, files, tests, state: 'open' });
  return { n };
}

/** Dismisses an open finding with the reason it is not one; a proven finding stays proven. */
export async function dismissPassFinding({ pass = null, n, reason, ...options } = {}) {
  const { stateRoot } = await passContext(options);
  const { folder } = await openRun(stateRoot, pass);
  if (!nonEmpty(reason)) refuse('PASS_REASON_REQUIRED', 'Dismissing a finding needs --reason, why it is not one.');
  const finding = await knownFinding(folder, n);
  if (finding.state === 'proven') refuse('PASS_FINDING_PROVEN', `Finding ${n}'s fix is proven, so it is not dismissed.`);
  const dismissed = { ...finding, state: 'dismissed', reason };
  await appendFinding(folder, dismissed);
  return dismissed;
}

// One run of the finding's tests in a copy of `commit`, `tests` laid on as `from` holds them when given, with the runner
// writing its report to a file of its own: its exit and its named results. The copy and the report are always removed.
async function runIn(root, commit, resolved, tests, { from = null } = {}) {
  const copy = await commitCopy(root, commit);
  const reports = await mkdtemp(path.join(os.tmpdir(), 'genesis-fix-report-'));
  try {
    if (from) await runGit(copy.root, ['checkout', from, '--', ...tests]);
    const out = path.join(reports, 'report');
    const { argv, env } = testRun(resolved, tests, out);
    // Its output goes to standard error, so a `--json` answer stays the one object on standard output.
    // A run started from inside a node:test run (NODE_TEST_CONTEXT) would report to its parent, not to its reporters.
    const { NODE_TEST_CONTEXT: _parent, ...environment } = process.env;
    const exit = await runPassingOutput(argv[0], argv.slice(1), { cwd: copy.root, env: { ...environment, ...env }, stdout: process.stderr });
    return { exit, ...namedResults(await readTestReport(resolved.runner.id, out, { root: copy.root }), tests) };
  } finally {
    await copy.remove();
    await rm(reports, { recursive: true, force: true });
  }
}

// A run's per-test record in a proof: its runner, counts and failing names.
const runRecord = (runner, { passed, failed, skipped, failing }) => ({ runner, passed, failed, skipped, failing });

// The per-test verdict on one side. Red holds when at least one named test executed and failed; green when every named
// file had a test that executed and every executed named test passed. A side on which none of the named tests executed
// is neither: the runner ran none of them.
function judge(side, runner, results, tests, where) {
  const executed = results.passed + results.failed;
  if (executed === 0) {
    refuse('PASS_FIX_NO_NAMED_TEST_RAN', `runner ${runner} ran none of ${tests.join(', ')} ${where}, so the run proves nothing.`, { runner, files: tests, side });
  }
  if (side === 'red' && results.failed === 0) {
    refuse('PASS_FIX_NOT_RED', `The finding's tests passed ${where} (${results.passed} passed, none failed), so they do not prove it.`);
  }
  if (side === 'green') {
    if (results.failed > 0) refuse('PASS_FIX_NOT_GREEN', `${results.failed} of the finding's tests failed ${where}: ${results.failing.join('; ')}.`);
    if (results.unran?.length > 0) {
      refuse('PASS_FIX_NO_NAMED_TEST_RAN', `runner ${runner} ran none of ${results.unran.join(', ')} ${where}, so the run proves nothing.`, { runner, files: results.unran, side });
    }
  }
}

const count = (value) => Number.isInteger(value) && value >= 0;

// A host's per-test results for one side, `{ runner, passed, failed, skipped, failing }`, checked for shape.
function hostRun(value, side) {
  const shaped = value && typeof value === 'object' && !Array.isArray(value)
    && nonEmpty(value.runner) && count(value.passed) && count(value.failed) && (value.skipped === undefined || count(value.skipped))
    && (value.failing === undefined || pathList(value.failing));
  if (!shaped) {
    refuse('PASS_FIX_RESULTS_INVALID', `--results ${side} is { "runner", "passed", "failed", "skipped", "failing": [...] }, its counts whole numbers of tests.`);
  }
  return { runner: value.runner, passed: value.passed, failed: value.failed, skipped: value.skipped ?? 0, failing: (value.failing ?? []).slice(0, FAILING_KEPT) };
}

/**
 * Proves finding `n`'s fix, `commit`, a commit in HEAD's history with a parent: at least one of the finding's tests
 * executes and fails on the commit before it with the tests as `commit` holds them laid on (red), and every one of
 * its test files has tests that execute and pass on `commit` (green). Genesis runs both itself, each in a copy of its
 * own, with `command` or the Stack's command for named test files, reading each run's per-test results from the
 * runner's own report. A host that ran both gives their exits and references (`redExit`, `redRef`, `greenExit`,
 * `greenRef`) with `by` `host:<name>`, and its per-test `results` (`{ red, green }`, each `{ runner, passed, failed,
 * skipped, failing }`), which are judged the same way when given.
 * @returns {Promise<object>} the finding as now written, proven with its proof
 */
export async function checkPassFinding({
  pass = null, n, commit, command = null, redExit, redRef, greenExit, greenRef, results, by = 'agent', stackPackages = [], ...options
} = {}) {
  const { root, stateRoot } = await passContext(options);
  const { run, folder } = await openRun(stateRoot, pass);
  const finding = await knownFinding(folder, n);
  if (finding.state === 'dismissed') refuse('PASS_FINDING_DISMISSED', `Finding ${n} is dismissed; add a new finding for the defect instead.`);
  const fix = await historyCommit(root, commit, '--commit');
  const parent = await gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', `${fix}^1^{commit}`]);
  if (!parent) refuse('PASS_COMMIT_INVALID', `--commit ${fix} has no parent to run the red check on.`);
  const before = `on ${parent.slice(0, 12)}, before the fix`;
  const after = `on the fix, ${fix.slice(0, 12)}`;

  let proof;
  if (redExit !== undefined && redExit !== null) {
    if (!/^host:[\w.-]+$/u.test(by)) refuse('PASS_BY_INVALID', `A check with the exits a host ran is by host:<name>, not ${JSON.stringify(by)}.`);
    if (results === undefined || results === null) {
      // Exits alone, as a host reported them before per-test results: the exit is the verdict.
      if (!Number.isInteger(redExit) || redExit === 0) refuse('PASS_FIX_NOT_RED', `The red run exited ${JSON.stringify(redExit)}; a fix is proven only by tests that failed without it.`);
      if (greenExit !== 0) refuse('PASS_FIX_NOT_GREEN', `The green run exited ${JSON.stringify(greenExit)}; the tests must pass on the fix.`);
      if (!nonEmpty(redRef) || !nonEmpty(greenRef)) refuse('PASS_FIX_REF_REQUIRED', 'A host\'s check names the red and green runs it reports (--red-ref, --green-ref).');
      proof = { commit: fix, red: { exit: redExit, ref: redRef }, green: { exit: 0, ref: greenRef }, by };
    } else {
      if (!nonEmpty(redRef) || !nonEmpty(greenRef)) refuse('PASS_FIX_REF_REQUIRED', 'A host\'s check names the red and green runs it reports (--red-ref, --green-ref).');
      if (!Number.isInteger(redExit) || !Number.isInteger(greenExit)) refuse('PASS_FIX_RESULTS_INVALID', 'The red and green runs\' exits are whole numbers.');
      if (typeof results !== 'object' || Array.isArray(results)) refuse('PASS_FIX_RESULTS_INVALID', '--results is one JSON object, { "red": {...}, "green": {...} }.');
      const red = hostRun(results.red, 'red');
      const green = hostRun(results.green, 'green');
      judge('red', red.runner, red, finding.tests, before);
      judge('green', green.runner, green, finding.tests, after);
      proof = { commit: fix, red: { exit: redExit, ref: redRef, ...red }, green: { exit: greenExit, ref: greenRef, ...green }, by };
    }
  } else {
    if (results !== undefined && results !== null) refuse('PASS_FIX_RESULTS_INVALID', '--results comes with a host\'s exits and references (--red-exit, --red-ref, --green-exit, --green-ref).');
    const checker = checkedBy(by, ['agent']);
    const missing = [];
    for (const file of finding.tests) if (!await gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', `${fix}:${file}`])) missing.push(file);
    if (missing.length > 0) refuse('PASS_FIX_TESTS_MISSING', `--commit ${fix} does not hold ${missing.join(', ')}, of the finding's tests.`, { missing });
    const resolved = await resolveTestCommand({ root, stack: await readStack(root, { stackPackages }), command });
    const runner = resolved.runner.id;
    const red = await runIn(root, parent, resolved, finding.tests, { from: fix });
    judge('red', runner, red, finding.tests, before);
    const green = await runIn(root, fix, resolved, finding.tests);
    judge('green', runner, green, finding.tests, after);
    proof = {
      commit: fix,
      red: { exit: red.exit, ref: `genesis:${run.runId}:${n}:red`, ...runRecord(runner, red) },
      green: { exit: green.exit, ref: `genesis:${run.runId}:${n}:green`, ...runRecord(runner, green) },
      by: checker,
    };
  }
  const proven = { ...finding, state: 'proven', proof };
  await appendFinding(folder, proven);
  return proven;
}
