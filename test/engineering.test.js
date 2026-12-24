import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  inspectEngineering,
  listEngineeringProfiles,
  setEngineeringProfile,
} from '../src/index.js';
import { parseEngineeringSource } from '../src/index/engineering.js';
import { testProject } from './helpers.js';

test('engineering catalog exposes versioned profiles and one universal gate', async () => {
  const profiles = await listEngineeringProfiles();

  assert.deepEqual(profiles.map(({ id }) => id), [
    'focused.v1',
    'durable.v1',
    'high-assurance.v1',
  ]);
  assert.match(profiles[0].description, /Small, direct changes/u);
  assert.match(profiles[2].guidance, /threat model/u);
  const baseline = await readFile(new URL('../profiles/engineering/baseline.md', import.meta.url), 'utf8');
  // 6,656 until the rules on fixing one mismatch after another together and on a test slow to get ready added 226;
  // 6,882 until the "Your own test loop" section, which took in the focused-checks rule and two new ones, and the
  // "Sanity checks" heading brought it to 7,599; 7,879 with the rule for testing after each pass; 7,976 with timings
  // taken from one whole parallel run per part on the test machine; 8,926 with running a slow or failing suite whole
  // before fixing it and the rules on repeated test work, when the largest session guide measured (public Vibe64's)
  // went from 24,831 to 25,790 characters of its 36,000; 9,362 with the rule that a task's copies are removed and
  // share installed dependencies, which adds 436 characters to every session guide. The cap then sat at the baseline's
  // own length, and rules had been cut to stay under it (the whole suite's OK in full, a missing tool as a defect and
  // the detach examples, cut to fit 6,656 characters, and "expanding only when needed", cut to fit 7,976). They are
  // back, at 9,835 characters, and the cap is 11,000, about 10% above it, which the owner approved on 30 Nov 2026 for
  // richer guidance rather than squeezing it: the largest session guide measured stays well under its 36,000. 10,810
  // with the rule that every suite, browser tests included, runs under per-test and per-file time limits; 10,961 with
  // the rule that a test script names no test folder or file (10 Dec 2026), its detail in the sanity checks guide.
  // 10,999 with the rule that a fix goes in the layer that implements the behavior (16 Dec 2026), merged into the
  // ownership rule and paid for by tightening the history rules' wording, so the owner's 11,000 holds.
  assert.ok(baseline.length <= 11000,
    'every session guide carries the baseline under its 36,000-character cap beside the host; details belong in the sanity checks guide');
});

test('engineering selection preserves project requirements and is idempotent', async (t) => {
  const root = await testProject(t);
  await writeFile(path.join(root, 'genesis/engineering.md'), `# Engineering approach

## Profile

- \`focused.v1\`

## Project requirements

- Support offline field work.
`);

  const selected = await setEngineeringProfile({ projectRoot: root, profile: 'durable.v1' });
  const repeated = await setEngineeringProfile({ projectRoot: root, profile: 'durable.v1' });
  const source = await readFile(path.join(root, 'genesis/engineering.md'), 'utf8');
  const inspection = await inspectEngineering({ projectRoot: root });

  assert.equal(selected.status, 'updated');
  assert.deepEqual(selected.changedFiles, ['genesis/engineering.md']);
  assert.equal(repeated.status, 'unchanged');
  assert.match(source, /- `durable\.v1`/u);
  assert.match(source, /Support offline field work/u);
  assert.equal(inspection.contract, 'genesis.engineering.v1');
  assert.equal(inspection.profile.id, 'durable.v1');
  assert.match(inspection.guidance, /smallest targeted change/u);
  assert.match(inspection.guidance, /current longevity or operational requirement/u);
  assert.match(inspection.guidance, /count a list's, batch's or write's queries or storage calls at a few rows and at a realistic number/u);
  assert.match(inspection.guidance, /they are not targets, and code is never bent to reach a number/u);
  assert.match(inspection.guidance, /rather than by replaying migrations/u);
  assert.match(inspection.guidance, /files run in parallel within the machine's test budget/u);
  // To fix a suite, run it whole first and read that run; then repeated work is found and cut where it hides: per
  // variant, before each test's first check, in a real install, in the slowest file, package after package, and in
  // checks run twice.
  assert.match(inspection.guidance, /To fix a slow or failing suite, first run it whole, keeping each file's and test's time, and read that run \(one parallel run per part on the project's test machine, never single files in turn\)/u);
  for (const rule of [
    'Repeated work is cost. A test that covers several widths, locales, themes, roles or providers runs its behavior once and repeats only the checks that depend on the variant',
    "a parametrized test's variants share the setup they don't change",
    "A test's fixed cost before its first check (app start, page load, sign-in, fixture build) is paid once per file or worker when it is most of the test's time",
    'instead of a real install, clone or build per test',
    "A file's tests run in turn, so the slowest file bounds the run: split one that holds a large share of the wall time at its real seams",
    "every package's test files share one parallel pool, never package after package",
    'A check that passed on the exact tree is never run again, and a preliminary check never repeats what the run after it covers',
  ]) {
    assert.ok(inspection.guidance.includes(rule), rule);
  }
  assert.match(inspection.guidance, /edit a generated file instead of its source/u);
  assert.match(inspection.guidance, /stop a process by name or pattern \(`pkill`, `killall`, `kill \$\(pgrep \.\.\.\)`\) instead of the pid you started/u);
  assert.match(inspection.guidance, /\.agents\/skills\/genesis-project\/references\/sanity-checks\.md/u);
  assert.match(inspection.guidance, /Before changing code, list what it does/u);
  assert.match(inspection.guidance, /A failing test is a defect to explain/u);
  assert.match(inspection.guidance, /A final run is one run of the whole suite on the tree that is pushed/u);
  // A failure is never waved through as pre-existing or environmental, and the whole suite waits for the person's OK.
  assert.match(inspection.guidance, /never noise, "pre-existing" or "environmental": do not rerun it/u);
  assert.match(inspection.guidance, /Run the whole suite or other broad checks only on the person's OK at the end, and as project policy says\./u);
  assert.match(inspection.guidance, /never detach it without a way to follow and stop it/u);
  // What a cap once cut: the OK asked for once the work is done, a missing tool as a defect, the detach examples, and
  // failure output expanded only when needed.
  assert.match(inspection.guidance, /Ask for that explicit OK once the work is complete and its focused checks pass, saying what will run and roughly how long; a final check waits for it too, and never repeat such a run just because an item finishes or a session resumes\./u);
  assert.match(inspection.guidance, /A missing tool or an environment's refusal is a defect to fix too: report it, naming what is missing\./u);
  assert.match(inspection.guidance, /Run it in this session, never under `nohup`, `setsid` or a background service of your own that outlives it\./u);
  assert.match(inspection.guidance, /failure excerpts, expanding only when needed; never load full passing reports into context/u);
  assert.match(inspection.guidance, /send one input that breaks each/u);
  assert.match(inspection.guidance, /Never, whatever the context: cap a read its callers treat as complete, or narrow a broad or capped read in code;/u);
  assert.match(inspection.guidance, /A read asks the store for exactly the rows the code uses: filters, sorting, limits, existence checks and counts go in the query, and pickers and lookups search on the server\./u);
  assert.doesNotMatch(inspection.guidance, /fails above a fixed query or time budget/u);
  assert.match(inspection.guidance, /A time limit catches a hang; it does not fix slowness/u);
  // Browser tests ran for months with no time limit at 20 s to 2 min each: every suite has both limits, from measured
  // need, with written exceptions and its slowest tests printed, as the guide's section of that name says.
  assert.ok(inspection.guidance.includes('- Every suite, browser tests included, runs under per-test and per-file (or whole-run) time limits set from measured need and prints its slowest tests. A test that truly needs longer gets a written exception holding its measured time and reason, never a raise that hides slowness: the guide\'s "Tests: time limits".\n- A time limit catches a hang;'));
  // A check failing on one mismatch after another is fixed a round at a time, and a test slow to get ready is measured
  // before it runs again, not rerun one fix at a time.
  assert.match(inspection.guidance, /When a check fails on one mismatch after another, find them all, from the code under test or every failure of one run, and fix them together before rerunning\./u);
  assert.match(inspection.guidance, /slower than its work needs, as when one test takes minutes to get ready, measure where the time goes before its next run and fix the cause; never raise a time limit/u);
  // A task's copies never fill a disk: one project's agent made a worktree per task, each installing its own
  // dependencies, removed none, and its 120 copies took 73 GB and filled the machine's disk. The rule is
  // stack-neutral and sits among the agent's working rules, after the time-limit rule.
  const taskCopies = "- A copy made for a task (a worktree, a clone, a scratch build or install) is removed as soon as its work lands or is dropped; its branch stays. Copies share the project's installed dependencies instead of each installing its own; before making another, remove those you no longer need and check the disk has room. A project's own working state stays the size its work needs: copies left behind fill the disk and stop everything on it.";
  assert.ok(inspection.guidance.includes(`shrink realistic data or coverage to make it pass.\n${taskCopies}\n- For browser verification,`), taskCopies);
  // The agent's own test loop has its own section right after the complexity rules, led by its first rule: all of a
  // step's changes, then one run of the narrowest test; one batch of failing proofs; one prepared setup reused. A slow
  // or flaky check of its own is fixed first or reported, and no pass is lightened.
  // 16 Dec 2026: twice an agent named the wrong layer for a fix (a host-side path for compaction a dependency's
  // assistant core owns; a scoped read in a framework whose scoping is its data layer's, the framework's calls being
  // pass-throughs), each about to copy a lower layer's logic higher up. The rule sits right after ownership boundaries.
  assert.ok(inspection.guidance.includes("- Prefer direct control flow, existing ownership boundaries, and established project or technology seams. Fix behavior where it is implemented, traced by following the call, owned dependencies included; never wrap or copy a lower layer's behavior higher up.\n- Do not overengineer"));
  assert.match(inspection.guidance, /## Universal complexity gate\n\n- Every implementation must be easy to reason about/u);
  assert.match(inspection.guidance, /stop before writing it\.[^\n]*\n\n### Your own test loop\n\n- Make all of a step's changes, then run once, never after each small edit: even fast tests take ages rerun at every change\. While iterating, run only the narrowest test that covers the change, and its browser or wider checks once, when the step is done\. Run the whole suite or other broad checks only on the person's OK at the end, and as project policy says\./u);
  assert.match(inspection.guidance, /See each new test fail once, all in one run: break several behaviors or revert the fix once\. Reuse one started server, prepared database and fixtures across runs, preserving required coverage and isolation\.\n/u);
  // The one rule for testing during passes: lint and the tests covering a pass's changes in one run after each pass,
  // the database tests too after a Data pass, and the whole suite once, at the end.
  assert.match(inspection.guidance, /isolation\.\n- After each pass, run lint and only the tests that cover what it changed, batched into one run; after a Data pass, the database tests too, since it changes queries and migrations\. The whole suite runs once, at the end: after a Master pass's last pass, or at a single pass's end\.\n/u);
  assert.match(inspection.guidance, /- A check you rerun that takes minutes, runs files one at a time, rebuilds its database each run or reruns for a flaky helper or the environment is a defect, as in the suite: fix it first, timed before and after, or, outside the task, tell the person at once with its cause and numbers, never paying it silently run after run\. Never skip, shorten or lighten a pass, plan step or requested check to save time\.\n\n### Sanity checks\n\n- A request, job or test costs/u);
  // History an agent can use: an agent spent hours on "Command failed with ENOENT: git … diff --name-only", called it
  // environmental and stopped, though the same class had been fixed the day before under a commit that named neither
  // symptom nor cause. Search history by the failure's own words first; a fix commit tells its story; a class that
  // comes back gets a guard. They sit right after the failing-test rule.
  const history = [
    "- Before diagnosing, search commits for a failure's own words (`git log -i --grep`) and code it names (`git log -S`), here and in connected repositories: a fix found gives the cause and where its class was fixed.",
    "- A fix commit's subject says what changed; its body gives the symptom word for word (the exact error text), the cause, and the class: what else could fail the same way, and what was checked or fixed.",
    "- A failure class that returns gets a guard: a check that fails when it does, naming the fix; history explains, the guard prevents.",
  ].join('\n');
  assert.ok(inspection.guidance.includes(`A skipped test records its reason and the run that covers it.\n${history}\n`), history);
  assert.match(inspection.guidance, /Support offline field work/u);
});

test('the sanity checks guide shows a fix commit that tells its story, with no project names', async () => {
  const guide = await readFile(new URL('../skills/genesis-project/references/sanity-checks.md', import.meta.url), 'utf8');
  const section = guide.slice(guide.indexOf('## Failing tests are bugs'), guide.indexOf('## Tests: time'));
  assert.ok(section.replace(/\s+/gu, ' ').includes("search the history: `git log -i --grep` for the failure's own words and `git log -S` for a code string it names, in the repository and each connected one."));
  assert.match(section, /A fix commit's body, so the next person finds it by the error's own words:\n\n```text\n/u);
  for (const part of ['Symptom: ', 'Cause: ', 'Class: ', 'Guard: ']) assert.ok(section.includes(`\n${part}`), part);
});

test('the sanity checks guide holds the test time limits section the baseline names', async () => {
  const guide = await readFile(new URL('../skills/genesis-project/references/sanity-checks.md', import.meta.url), 'utf8');
  const section = guide.slice(guide.indexOf('## Tests: time limits'), guide.indexOf('## Tests: your own loop'));
  for (const rule of [
    'every suite, unit and browser alike, runs with a time limit for each test and one for each file',
    'has a written exception holding its measured time and the reason',
    'the list is expected to shrink',
    'Every run prints its slowest tests, or its saved report lists them.',
    'set from measured need with room for a loaded machine (a few times the measured time, never ten)',
    'A runner with no per-test limit uses its narrowest bound',
    'a test that signs out, ends or changes its session signs in on its own',
    'state saved once per worker and role, each worker with its own account',
    'A whole run noticeably slower than the last passing one says so and names the files and tests that grew',
    'Browser tests build their data directly',
    'Browser tests took 20 s to 2 min each with no time limit',
    'a reason that says where the time goes and why the test needs it',
  ]) assert.ok(section.replace(/\s+/gu, ' ').includes(rule), rule);
});

// 24 Dec 2026 (review): the guide is read one section at a time, and two checks started the declared checks or the
// whole suite without the person's OK the baseline requires.
test('the sanity checks guide starts no whole suite or declared final check without the person\'s OK', async () => {
  const guide = await readFile(new URL('../skills/genesis-project/references/sanity-checks.md', import.meta.url), 'utf8');
  const owner = guide.slice(guide.indexOf('## Data: one owner per table'), guide.indexOf('## Data: one source for each fact')).replace(/\s+/gu, ' ');
  assert.ok(owner.includes('Run the project\'s lint and focused checks and read what they report; the whole suite and the declared final checks run only on the person\'s OK, as the baseline says.'));
  const time = guide.slice(guide.indexOf('## Tests: time'), guide.indexOf('## Tests: time limits')).replace(/\s+/gu, ' ');
  assert.ok(time.includes('prove each fix against its numbers. That whole run happens once, on the person\'s OK, as the baseline says (outside a Master pass, a Test pass\'s own measurement is that run).'));
});

test('the sanity checks guide keeps tests off the machine they run on and their databases off the disk', async () => {
  const guide = await readFile(new URL('../skills/genesis-project/references/sanity-checks.md', import.meta.url), 'utf8');
  const section = guide.slice(guide.indexOf('## Tests: each owns what it uses'), guide.indexOf('## Tests: nothing hangs or lingers'));
  for (const rule of [
    "reads a home folder or settings gets the test's own, never the account's",
    'start programs from the PATH, never at a fixed path such as `/usr/bin/git`',
    'A skip caused by the environment is a failure.',
    'A disposable test database server runs without durability',
    'as an ordinary account, never root',
    'a file skipped on one (as root, a tool missing) is never proved there',
  ]) assert.ok(section.replace(/\s+/gu, ' ').includes(rule), rule);
});

test('missing engineering file safely defaults to focused without writing', async (t) => {
  const root = await testProject(t);
  await rm(path.join(root, 'genesis/engineering.md'));

  const inspection = await inspectEngineering({ projectRoot: root });

  assert.equal(inspection.status, 'defaulted');
  assert.equal(inspection.profile.id, 'focused.v1');
  await assert.rejects(readFile(path.join(root, 'genesis/engineering.md'), 'utf8'));
});

test('engineering grammar rejects ambiguous or unknown selections', async (t) => {
  assert.throws(
    () => parseEngineeringSource('# Engineering approach\n\n## Profile\n\nfocused.v1\n\n## Project requirements\n\n- Nothing.\n'),
    (error) => error.code === 'ENGINEERING_INVALID',
  );
  const root = await testProject(t);
  const before = await readFile(path.join(root, 'genesis/engineering.md'), 'utf8');
  await assert.rejects(
    setEngineeringProfile({ projectRoot: root, profile: 'enterprise.v1' }),
    (error) => error.code === 'ENGINEERING_PROFILE_UNKNOWN',
  );
  assert.equal(await readFile(path.join(root, 'genesis/engineering.md'), 'utf8'), before);
});

test('engineering selection repairs a recorded profile this Genesis does not know, keeping the requirements', async (t) => {
  const root = await testProject(t);
  await writeFile(path.join(root, 'genesis/engineering.md'), [
    '# Engineering approach', '', '## Profile', '', '- `unknown.v1`', '', '## Project requirements', '',
    '- Support offline field work.', '',
  ].join('\n'));
  await assert.rejects(inspectEngineering({ projectRoot: root }), (error) => error.code === 'ENGINEERING_PROFILE_UNKNOWN');

  const selected = await setEngineeringProfile({ projectRoot: root, profile: 'durable.v1' });

  assert.equal(selected.status, 'updated');
  const source = await readFile(path.join(root, 'genesis/engineering.md'), 'utf8');
  assert.match(source, /- `durable\.v1`/u);
  assert.match(source, /Support offline field work/u);
  assert.equal((await inspectEngineering({ projectRoot: root })).profile.id, 'durable.v1');
});
