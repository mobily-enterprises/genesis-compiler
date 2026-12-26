import { commitCopy } from './breaks.js';
import {
  appendFinding, checkedBy, historyCommit, openRun, passContext, readFindings, refuse,
} from './pass-state.js';
import { gitOrEmpty, runGit, runPassingOutput } from './process.js';
import { readStack } from './stack.js';

// A pass's findings: each one a defect the pass found, numbered in its run, with the test files that prove its fix.
// A finding is open until its fix is proven, red on the commit before the fix with the fix's tests laid on and green on
// the fix, or until it is dismissed with a reason. Genesis runs that check itself in throwaway copies of the two
// commits, or a host that ran them reports their exits and references.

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

// The command a fix check runs: the one given, through `sh -c`, else the Stack's first Verification with `--` and the
// finding's tests; refused when there is neither.
async function fixCommand(root, command, tests, stackPackages) {
  if (command !== null && command !== undefined) {
    if (!nonEmpty(command)) refuse('PASS_FIX_COMMAND_REQUIRED', '--command is the command that runs the finding\'s tests.');
    return ['sh', '-c', command];
  }
  const verification = (await readStack(root, { stackPackages })).verificationCommands?.[0];
  if (!verification) refuse('PASS_FIX_COMMAND_REQUIRED', 'The Stack declares no Verification command; give the one that runs the finding\'s tests with --command.');
  return [...verification.argv, '--', ...tests];
}

// The exit of `argv` in a copy of `commit`, `tests` laid on as `from` holds them when given; the copy is always removed.
async function exitIn(root, commit, argv, { tests = [], from = null } = {}) {
  const copy = await commitCopy(root, commit);
  try {
    if (from) await runGit(copy.root, ['checkout', from, '--', ...tests]);
    // Its output goes to standard error, so a `--json` answer stays the one object on standard output.
    return await runPassingOutput(argv[0], argv.slice(1), { cwd: copy.root, stdout: process.stderr });
  } finally {
    await copy.remove();
  }
}

/**
 * Proves finding `n`'s fix, `commit`, a commit in HEAD's history with a parent: the finding's tests fail on the
 * commit before it with the tests as `commit` holds them laid on (red), and pass on `commit` (green). A host that ran
 * both gives their exits and references (`redExit`, `redRef`, `greenExit`, `greenRef`) with `by` `host:<name>`;
 * otherwise Genesis runs them itself, `command` or the Stack's first Verification, each in a copy of its own.
 * @returns {Promise<object>} the finding as now written, proven with its proof
 */
export async function checkPassFinding({
  pass = null, n, commit, command = null, redExit, redRef, greenExit, greenRef, by = 'agent', stackPackages = [], ...options
} = {}) {
  const { root, stateRoot } = await passContext(options);
  const { run, folder } = await openRun(stateRoot, pass);
  const finding = await knownFinding(folder, n);
  if (finding.state === 'dismissed') refuse('PASS_FINDING_DISMISSED', `Finding ${n} is dismissed; add a new finding for the defect instead.`);
  const fix = await historyCommit(root, commit, '--commit');
  const parent = await gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', `${fix}^1^{commit}`]);
  if (!parent) refuse('PASS_COMMIT_INVALID', `--commit ${fix} has no parent to run the red check on.`);

  let proof;
  if (redExit !== undefined && redExit !== null) {
    if (!/^host:[\w.-]+$/u.test(by)) refuse('PASS_BY_INVALID', `A check with the exits a host ran is by host:<name>, not ${JSON.stringify(by)}.`);
    if (!Number.isInteger(redExit) || redExit === 0) refuse('PASS_FIX_NOT_RED', `The red run exited ${JSON.stringify(redExit)}; a fix is proven only by tests that failed without it.`);
    if (greenExit !== 0) refuse('PASS_FIX_NOT_GREEN', `The green run exited ${JSON.stringify(greenExit)}; the tests must pass on the fix.`);
    if (!nonEmpty(redRef) || !nonEmpty(greenRef)) refuse('PASS_FIX_REF_REQUIRED', 'A host\'s check names the red and green runs it reports (--red-ref, --green-ref).');
    proof = { commit: fix, red: { exit: redExit, ref: redRef }, green: { exit: 0, ref: greenRef }, by };
  } else {
    const checker = checkedBy(by, ['agent']);
    const missing = [];
    for (const file of finding.tests) if (!await gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', `${fix}:${file}`])) missing.push(file);
    if (missing.length > 0) refuse('PASS_FIX_TESTS_MISSING', `--commit ${fix} does not hold ${missing.join(', ')}, of the finding's tests.`, { missing });
    const argv = await fixCommand(root, command, finding.tests, stackPackages);
    const red = await exitIn(root, parent, argv, { tests: finding.tests, from: fix });
    if (red === 0) refuse('PASS_FIX_NOT_RED', `The finding's tests passed on ${parent.slice(0, 12)}, before the fix, so they do not prove it.`);
    const green = await exitIn(root, fix, argv);
    if (green !== 0) refuse('PASS_FIX_NOT_GREEN', `The finding's tests exited ${green} on the fix, ${fix.slice(0, 12)}.`);
    proof = {
      commit: fix, red: { exit: red, ref: `genesis:${run.runId}:${n}:red` }, green: { exit: 0, ref: `genesis:${run.runId}:${n}:green` }, by: checker,
    };
  }
  const proven = { ...finding, state: 'proven', proof };
  await appendFinding(folder, proven);
  return proven;
}
