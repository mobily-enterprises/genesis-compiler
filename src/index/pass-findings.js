import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { commitCopy } from './breaks.js';
import {
  appendFinding, checkedBy, historyCommit, openRun, passContext, readFindings, refuse,
} from './pass-state.js';
import { gitOrEmpty, runGit, runPassingOutput } from './process.js';
import { readStack } from './stack.js';
import { inspectProjectTests, atTestLocation } from './test-locations.js';
import { sha256 } from './utils.js';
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

/** The kinds of fix a finding proves: a behaviour fixed, a test covering behaviour that already held, a harness change. */
export const FIX_KINDS = Object.freeze(['behaviour', 'coverage', 'harness']);

// A finding's kind: one written before kinds existed is a behaviour fix.
const kindOf = (finding) => finding.kind ?? 'behaviour';

// The files a patch changes, from its `diff --git a/<x> b/<y>` lines, else its `---`/`+++` lines; /dev/null is none.
function patchFiles(text) {
  const files = new Set();
  for (const [, from, to] of text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)) { files.add(from); files.add(to); }
  if (files.size === 0) {
    for (const [, file] of text.matchAll(/^(?:---|\+\+\+) (?:[ab]\/)?(\S+)/gmu)) if (file !== '/dev/null') files.add(file);
  }
  return [...files].sort();
}

const breakFile = (folder, n) => path.join(folder, 'breaks', `${n}.patch`);

// A coverage finding's break, read from `file`: refused when it is no patch or touches a test file, a test of the
// finding's or any file under the Stack's `## Test locations`.
async function readBreak(root, file, tests, stackPackages) {
  let text;
  try { text = await readFile(path.resolve(root, file), 'utf8'); } catch {
    refuse('PASS_FIX_BREAK_INVALID', `--break ${file} is no file Genesis can read; give the patch that breaks the protected source.`);
  }
  const files = patchFiles(text);
  if (files.length === 0) refuse('PASS_FIX_BREAK_INVALID', `--break ${file} is no patch: it changes no file (write it with git diff).`);
  const { locations } = await inspectProjectTests({ projectRoot: root, stackPackages });
  const touched = files.filter((changed) => tests.includes(changed) || atTestLocation(locations, changed));
  if (touched.length > 0) {
    refuse('PASS_FIX_BREAK_TOUCHES_TESTS', `--break ${file} changes ${touched.join(', ')}, a test file; a break changes only the source the tests protect.`, { files: touched });
  }
  return { text, files };
}

/**
 * Records an open finding: what is wrong, the files it concerns, at least one test file that will prove its fix, and
 * its kind: `behaviour` (the default, a defect fixed), `coverage` (a test for behaviour that already held, with
 * `breakPatch`, the patch that breaks the source it protects) or `harness` (a harness, speed or isolation change).
 * @returns {Promise<{ n: number }>} the finding's number, one more than the run's highest
 */
export async function addPassFinding({
  pass = null, summary, tests, files = [], kind = 'behaviour', breakPatch = null, stackPackages = [], ...options
} = {}) {
  const { root, stateRoot } = await passContext(options);
  const { folder } = await openRun(stateRoot, pass);
  if (!nonEmpty(summary) || !pathList(tests) || tests.length === 0 || !pathList(files)) {
    refuse('PASS_FINDING_INVALID', 'A finding needs a summary and at least one test file that proves its fix (--test), and its --file values are paths.');
  }
  if (!FIX_KINDS.includes(kind)) refuse('PASS_FIX_KIND_INVALID', `--kind is ${FIX_KINDS.join(', ')}, not ${JSON.stringify(kind)}.`);
  const given = breakPatch !== null && breakPatch !== undefined;
  if (kind === 'coverage' && !nonEmpty(breakPatch)) {
    refuse('PASS_FIX_BREAK_REQUIRED', 'A coverage finding needs --break <patch>: the patch that breaks the source its tests protect, so they are seen to fail.');
  }
  if (kind !== 'coverage' && given) refuse('PASS_FIX_BREAK_INVALID', `--break proves a coverage finding, not a ${kind} one.`);
  const broken = kind === 'coverage' ? await readBreak(root, breakPatch, tests, stackPackages) : null;
  const n = Math.max(0, ...(await readFindings(folder)).keys()) + 1;
  const finding = { n, summary, files, tests, kind, state: 'open' };
  if (broken) {
    // The break is kept in the run, so the check runs exactly the patch recorded here.
    await mkdir(path.dirname(breakFile(folder, n)), { recursive: true });
    await writeFile(breakFile(folder, n), broken.text);
    finding.break = { sha256: sha256(broken.text), files: broken.files };
  }
  await appendFinding(folder, finding);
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

// One run of the finding's tests in a copy of `commit`, `tests` laid on as `from` holds them when given and the break
// `patch` applied when given, with the runner writing its report to a file of its own: its exit, its time and its named
// results. The copy and the report are always removed.
async function runIn(root, commit, resolved, tests, { from = null, patch = null } = {}) {
  const copy = await commitCopy(root, commit);
  const reports = await mkdtemp(path.join(os.tmpdir(), 'genesis-fix-report-'));
  try {
    if (from) await runGit(copy.root, ['checkout', from, '--', ...tests]);
    if (patch) {
      const applies = await runGit(copy.copy, ['apply', '--check', patch]).then(() => true, () => false);
      if (!applies) refuse('PASS_FIX_BREAK_INVALID', `The finding's break does not apply cleanly to ${commit.slice(0, 12)}; write it against the fix commit.`);
      await runGit(copy.copy, ['apply', patch]);
    }
    const out = path.join(reports, 'report');
    const { argv, env } = testRun(resolved, tests, out);
    // A run started from inside a node:test run (NODE_TEST_CONTEXT) would report to its parent, not to its reporters.
    const { NODE_TEST_CONTEXT: _parent, ...environment } = process.env;
    const started = performance.now();
    // Its output goes to standard error, so a `--json` answer stays the one object on standard output.
    const exit = await runPassingOutput(argv[0], argv.slice(1), { cwd: copy.root, env: { ...environment, ...env }, stdout: process.stderr });
    const durationMs = Math.round(performance.now() - started);
    return { exit, durationMs, ...namedResults(await readTestReport(resolved.runner.id, out, { root: copy.root }), tests) };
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

// A host's per-test results for one side, `{ runner, passed, failed, skipped, failing }`, checked for shape; a harness
// side also gives `tests`, the names of the tests it ran, and may give `durationMs`.
function hostRun(value, side, { names = false } = {}) {
  const shaped = value && typeof value === 'object' && !Array.isArray(value)
    && nonEmpty(value.runner) && count(value.passed) && count(value.failed) && (value.skipped === undefined || count(value.skipped))
    && (value.failing === undefined || pathList(value.failing))
    && (!names || pathList(value.tests)) && (value.durationMs === undefined || count(value.durationMs));
  if (!shaped) {
    refuse('PASS_FIX_RESULTS_INVALID', `--results ${side} is { "runner", "passed", "failed", "skipped", "failing": [...]${names ? ', "tests": [...], "durationMs"' : ''} }, `
      + 'its counts whole numbers of tests.');
  }
  const run = { runner: value.runner, passed: value.passed, failed: value.failed, skipped: value.skipped ?? 0, failing: (value.failing ?? []).slice(0, FAILING_KEPT) };
  return names ? { ...run, tests: [...new Set(value.tests)].sort(), ...(value.durationMs === undefined ? {} : { durationMs: value.durationMs }) } : run;
}

// A harness change keeps the same tests: the same set of names at the fix as before it, and no more of them skipped.
function sameTests(before, after) {
  const was = new Set(before.tests);
  const now = new Set(after.tests);
  const removed = [...was].filter((name) => !now.has(name));
  const added = [...now].filter((name) => !was.has(name));
  if (removed.length > 0 || added.length > 0) {
    const listed = (label, names) => (names.length ? `${label} ${names.slice(0, FAILING_KEPT).join('; ')}` : null);
    refuse('PASS_FIX_TESTS_CHANGED', `A harness change keeps the same tests, and this one ${[listed('lost', removed), listed('gained', added)].filter(Boolean).join(' and ')}.`, {
      removed: removed.slice(0, FAILING_KEPT), added: added.slice(0, FAILING_KEPT),
    });
  }
  if (after.skipped > before.skipped) {
    refuse('PASS_FIX_MORE_SKIPPED', `A harness change skips no more tests, and this one skips ${after.skipped} where ${before.skipped} were skipped before it.`);
  }
}

// A harness side's record: its counts, every test name it ran, and its time.
const harnessRecord = (runner, results) => ({
  ...runRecord(runner, results), tests: [...new Set(results.tests.map(({ name }) => name))].sort(), durationMs: results.durationMs,
});

// A coverage finding's recorded break: its file in the run, refused when it is gone or no longer the patch recorded.
async function recordedBreak(folder, finding) {
  const file = breakFile(folder, finding.n);
  const text = await readFile(file, 'utf8').catch(() => null);
  if (text === null || sha256(text) !== finding.break?.sha256) {
    refuse('PASS_FIX_BREAK_INVALID', `Finding ${finding.n}'s break is not the patch recorded with it; add the finding again with its --break.`);
  }
  return file;
}

// The tests `commit` does not hold, of `tests`.
async function missingAt(root, commit, tests) {
  const missing = [];
  for (const file of tests) if (!await gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', `${commit}:${file}`])) missing.push(file);
  return missing;
}

/**
 * Proves finding `n`'s fix, `commit`, a commit in HEAD's history with a parent, by its kind, each run judged by the
 * tests it executed, read from the runner's own report, never by its exit alone:
 * - behaviour: at least one of the finding's tests executes and fails on the commit before it with the tests as
 *   `commit` holds them laid on (red), and every one of its test files has tests that execute and pass on `commit`
 *   (green);
 * - coverage: with the finding's break applied to `commit`, at least one of its tests executes and fails (red); without
 *   it, every file's tests execute and pass (green);
 * - harness: the tests execute and pass on the commit before it and on `commit` (before, after), the same set of test
 *   names on both, no more skipped after; both times are recorded, never judged.
 * Genesis runs them itself, each in a copy of its own, with `command` or the Stack's command for named test files. A
 * host that ran them gives their exits and references (`redExit`, `redRef`, `greenExit`, `greenRef`; for a harness fix
 * the runs before and after) with `by` `host:<name>`, and its per-test `results`, judged the same way: optional for a
 * behaviour fix (`{ red, green }`), required for coverage (`{ break: <sha256>, red, green }`) and harness (`{ before,
 * after }`, each with `tests`, the names it ran, and `durationMs`).
 * @returns {Promise<object>} the finding as now written, proven with its proof
 */
export async function checkPassFinding({
  pass = null, n, commit, command = null, redExit, redRef, greenExit, greenRef, results, by = 'agent', stackPackages = [], ...options
} = {}) {
  const { root, stateRoot } = await passContext(options);
  const { run, folder } = await openRun(stateRoot, pass);
  const finding = await knownFinding(folder, n);
  if (finding.state === 'dismissed') refuse('PASS_FINDING_DISMISSED', `Finding ${n} is dismissed; add a new finding for the defect instead.`);
  const kind = kindOf(finding);
  const fix = await historyCommit(root, commit, '--commit');
  const parent = await gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', `${fix}^1^{commit}`]);
  if (!parent && kind !== 'coverage') refuse('PASS_COMMIT_INVALID', `--commit ${fix} has no parent to run the ${kind === 'harness' ? 'before' : 'red'} check on.`);
  const before = `on ${parent.slice(0, 12)}, before the fix`;
  const after = `on the fix, ${fix.slice(0, 12)}`;
  const broken = `on the fix, ${fix.slice(0, 12)}, with its break applied`;
  const { tests } = finding;
  const kindFields = kind === 'coverage' ? { break: finding.break } : {};

  let proof;
  if (redExit !== undefined && redExit !== null) {
    if (!/^host:[\w.-]+$/u.test(by)) refuse('PASS_BY_INVALID', `A check with the exits a host ran is by host:<name>, not ${JSON.stringify(by)}.`);
    if ((results === undefined || results === null) && kind === 'behaviour') {
      // Exits alone, as a host reported them before per-test results: the exit is the verdict.
      if (!Number.isInteger(redExit) || redExit === 0) refuse('PASS_FIX_NOT_RED', `The red run exited ${JSON.stringify(redExit)}; a fix is proven only by tests that failed without it.`);
      if (greenExit !== 0) refuse('PASS_FIX_NOT_GREEN', `The green run exited ${JSON.stringify(greenExit)}; the tests must pass on the fix.`);
      if (!nonEmpty(redRef) || !nonEmpty(greenRef)) refuse('PASS_FIX_REF_REQUIRED', 'A host\'s check names the red and green runs it reports (--red-ref, --green-ref).');
      proof = { commit: fix, red: { exit: redExit, ref: redRef }, green: { exit: 0, ref: greenRef }, by };
    } else {
      if (!nonEmpty(redRef) || !nonEmpty(greenRef)) refuse('PASS_FIX_REF_REQUIRED', 'A host\'s check names the red and green runs it reports (--red-ref, --green-ref).');
      if (!Number.isInteger(redExit) || !Number.isInteger(greenExit)) refuse('PASS_FIX_RESULTS_INVALID', 'The red and green runs\' exits are whole numbers.');
      if (results === undefined || results === null) {
        refuse('PASS_FIX_RESULTS_REQUIRED', `A host proves a ${kind} fix with its per-test results (--results), not its exits alone.`);
      }
      if (typeof results !== 'object' || Array.isArray(results)) refuse('PASS_FIX_RESULTS_INVALID', '--results is one JSON object.');
      if (kind === 'harness') {
        const was = hostRun(results.before, 'before', { names: true });
        const now = hostRun(results.after, 'after', { names: true });
        judge('green', was.runner, was, tests, before);
        judge('green', now.runner, now, tests, after);
        sameTests(was, now);
        proof = { commit: fix, ...kindFields, before: { exit: redExit, ref: redRef, ...was }, after: { exit: greenExit, ref: greenRef, ...now }, by };
      } else {
        if (kind === 'coverage' && results.break !== finding.break.sha256) {
          refuse('PASS_FIX_BREAK_MISMATCH', `--results break is ${JSON.stringify(results.break ?? null)}, not the sha256 of finding ${n}'s break, ${finding.break.sha256}.`);
        }
        const red = hostRun(results.red, 'red');
        const green = hostRun(results.green, 'green');
        judge('red', red.runner, red, tests, kind === 'coverage' ? broken : before);
        judge('green', green.runner, green, tests, after);
        proof = { commit: fix, ...kindFields, red: { exit: redExit, ref: redRef, ...red }, green: { exit: greenExit, ref: greenRef, ...green }, by };
      }
    }
  } else {
    if (results !== undefined && results !== null) refuse('PASS_FIX_RESULTS_INVALID', '--results comes with a host\'s exits and references (--red-exit, --red-ref, --green-exit, --green-ref).');
    const checker = checkedBy(by, ['agent']);
    const missing = await missingAt(root, fix, tests);
    if (missing.length > 0) refuse('PASS_FIX_TESTS_MISSING', `--commit ${fix} does not hold ${missing.join(', ')}, of the finding's tests.`, { missing });
    if (kind === 'harness') {
      const absent = await missingAt(root, parent, tests);
      if (absent.length > 0) refuse('PASS_FIX_TESTS_MISSING', `${parent.slice(0, 12)}, before the fix, does not hold ${absent.join(', ')}; a harness change keeps the same test files.`, { missing: absent });
    }
    const patch = kind === 'coverage' ? await recordedBreak(folder, finding) : null;
    const resolved = await resolveTestCommand({ root, stack: await readStack(root, { stackPackages }), command });
    const runner = resolved.runner.id;
    const ref = (side) => `genesis:${run.runId}:${n}:${side}`;
    if (kind === 'harness') {
      const was = await runIn(root, parent, resolved, tests);
      judge('green', runner, was, tests, before);
      const now = await runIn(root, fix, resolved, tests);
      judge('green', runner, now, tests, after);
      const wasRecord = harnessRecord(runner, was);
      const nowRecord = harnessRecord(runner, now);
      sameTests(wasRecord, nowRecord);
      proof = {
        commit: fix, ...kindFields, before: { exit: was.exit, ref: ref('before'), ...wasRecord }, after: { exit: now.exit, ref: ref('after'), ...nowRecord }, by: checker,
      };
    } else {
      const red = kind === 'coverage'
        ? await runIn(root, fix, resolved, tests, { patch })
        : await runIn(root, parent, resolved, tests, { from: fix });
      judge('red', runner, red, tests, kind === 'coverage' ? broken : before);
      const green = await runIn(root, fix, resolved, tests);
      judge('green', runner, green, tests, after);
      proof = {
        commit: fix,
        ...kindFields,
        red: { exit: red.exit, ref: ref('red'), ...runRecord(runner, red) },
        green: { exit: green.exit, ref: ref('green'), ...runRecord(runner, green) },
        by: checker,
      };
    }
  }
  const proven = { ...finding, state: 'proven', proof };
  await appendFinding(folder, proven);
  return proven;
}
