import assert from 'node:assert/strict';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  check,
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
  // 10,997 with the whole suite run once at the end, a pass (or work left running) running it without asking (28 Dec 2026).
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
  // A failure is never waved through as pre-existing or environmental. 28 Dec 2026: the whole suite runs once, at the
  // end: a pass (or work the person left running) runs it as its final check without asking, other work on the OK.
  assert.match(inspection.guidance, /never noise, "pre-existing" or "environmental": do not rerun it/u);
  assert.match(inspection.guidance, /Run the whole suite or other broad checks once, at the end, as project policy says: a pass, or work left running, runs it as its final check without asking; other work asks the person's explicit OK once its focused checks pass, saying what will run and how long\./u);
  assert.match(inspection.guidance, /never detach it without a way to follow and stop it/u);
  // What a cap once cut: the OK asked for once the work is done, a missing tool as a defect, the detach examples, and
  // failure output expanded only when needed.
  assert.match(inspection.guidance, /Never repeat such a run just because an item finishes or a session resumes\./u);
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
  assert.match(inspection.guidance, /stop before writing it\.[^\n]*\n\n### Your own test loop\n\n- Make all of a step's changes, then run once, never after each small edit: even fast tests take ages rerun at every change\. While iterating, run only the narrowest test that covers the change, and its browser or wider checks once, when the step is done\. Run the whole suite or other broad checks once, at the end, as project policy says: a pass, or work left running, runs it as its final check without asking; other work asks the person's explicit OK once its focused checks pass, saying what will run and how long\./u);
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

// Moved from the Codex hook configuration test (24 Dec 2026, review), whose name pointed away from this text.
test('the project skill and its sanity checks guide hold their technology, environment, data and test rules', async () => {
  const projectSkill = await readFile(new URL('../skills/genesis-project/SKILL.md', import.meta.url), 'utf8');
  const sanityChecks = await readFile(new URL('../skills/genesis-project/references/sanity-checks.md', import.meta.url), 'utf8');
  assert.match(projectSkill, /Run the Genesis `stack list` operation as the first technology action/u);
  assert.match(projectSkill, /Would you like me to add it to this project and prepare\s+the app with its official guidance/u);
  assert.match(projectSkill, /Do not run `stack add <piece\.\.\.>`\s+without that confirmation/u);
  assert.match(projectSkill, /synchronize any authoritative Agent Skill declared by that\s+component/u);
  assert.match(projectSkill, /load the applicable installed skill if present/u);
  assert.match(projectSkill, /Never\s+infer an installation command from a component id/u);
  assert.match(projectSkill, /^- An application that must run untrusted code, such as commands a user or an\n\s+AI submits, declares the sandbox capability it needs through its hosting\n\s+platform's own mechanism; that capability takes effect only once the person\n\s+who owns the deployment approves it\. Never loosen a platform's sandbox or\n\s+security settings, declare a runtime, permission or capability the platform\n\s+does not provide, or switch application features off to make a build or\n\s+deploy pass\. Explain the failure and ask the person to decide\.$/mu);
  assert.match(projectSkill, /^- When an application needs host-level preparation beyond its package\n\s+manager, such as system packages, devices or host permissions, put it in one\n\s+script per hosting environment, `scripts\/hosting\/<host>\.sh`, selected by the\n\s+`HOSTING_SCRIPT` environment variable and run from the hosting platform's\n\s+preparation step\./mu);
  assert.match(projectSkill, /never add one to starters or templates\.$/mu);
  assert.match(projectSkill, /do not invent one/u);
  assert.doesNotMatch(projectSkill, /\bJSKIT\b/u);
  assert.match(projectSkill, /\[the sanity checks guide\]\(references\/sanity-checks\.md\)/u);
  assert.match(sanityChecks, /^## Never do these$/mu);
  assert.match(sanityChecks, /^## How you work$/mu);
  assert.match(sanityChecks, /Edit a generated file instead of its source/u);
  assert.match(sanityChecks, /^- Stop a process by name or pattern .+\n\s+instead of the pid you started or the project's stop command: the match also\n\s+stops other projects' servers on the same machine\.$/mu);
  assert.match(sanityChecks, /^- Send real email, messages or payments from anywhere but production:\n\s+development logs them, and staging sends them only to test addresses and the\n\s+provider's sandbox, unless the host says real people use that staging copy\.$/mu);
  assert.doesNotMatch(sanityChecks, /side-effects setting/u);
  assert.match(sanityChecks, /^- Keep a workaround after its cause is fixed: the behavior it changed \(a page\n\s+made public\) stays wrong\. Mark each with a comment naming its cause; once\n\s+that is fixed, remove it, restore the intended behavior and check it\.$/mu);
  assert.match(sanityChecks, /^- Narrow a broad or capped read in code: a broad one reads what it discards, a\s+capped one loses every match past the cap\.$/mu);
  assert.match(sanityChecks, /^## Data: each read asks for the rows it uses$/mu);
  assert.match(sanityChecks, /^## Data: one source for each fact$/mu);
  assert.match(sanityChecks, /Copies are made on purpose:\s+you know why each exists and what keeps it in step with its source, or why it\s+may drift\./u);
  assert.match(sanityChecks, /Send the largest real document, library and generated items\s+included, through the real path/u);
  assert.match(sanityChecks, /^## Data: batches and background work$/mu);
  assert.match(sanityChecks, /^## Data: two changes at once$/mu);
  assert.match(sanityChecks, /An ordinary edit \(a form saving a record, a name or a description, settings,\s+a saved game\) is a plain write, and the last save wins/u);
  assert.match(sanityChecks, /An explicit lock is for a race that would silently leave wrong data\s+that\s+matters: stock or quantities, money or balances, sequential document\s+numbers, a capacity limit \(two bookings of the last place\), or a\s+check-then-act on a shared resource/u);
  assert.match(sanityChecks, /An ordinary edit needs neither a lock nor a\s+two-writer test\./u);
  assert.doesNotMatch(sanityChecks, /Run two writers on the same records/u);
  // A slow or failing suite is fixed from one whole run of it, and the repeated work that run shows is cut.
  const flatSanity = sanityChecks.replace(/\s+/gu, ' ');
  for (const phrase of [
    'Work is not repeated: a behavior checked at several widths, locales, themes, roles or providers runs once, with only the checks that vary repeated',
    "A test's fixed cost before its first check is paid once per file or worker",
    'never by a real install, clone or build per test',
    "No file holds a large share of the run's wall time, and the files of every package share one pool",
    "**Check:** to fix a slow or failing suite, first run it whole, keeping each file's and test's time and the full output, and read that run; fix from its evidence, never from guesses or partial runs, and prove each fix against its numbers",
    "Rank the run's time by file and by parametrized test",
    'A browser suite ran 108 behaviors in full at two or three widths',
    'One parametrized test rebuilt its whole setup for each variant and took 46% of all browser time',
    'Agents reran checks that had already passed on the same tree',
  ]) {
    assert.ok(flatSanity.includes(phrase), phrase);
  }
  assert.match(sanityChecks, /^## Running on more than one server$/mu);
  assert.match(sanityChecks, /Files the app writes \(uploads, exports, generated images\) go to object\s+storage/u);
  assert.match(sanityChecks, /Sessions and rate-limit counters live in the database or a shared store/u);
  assert.match(sanityChecks, /A scheduled job runs once, under a lock/u);
  assert.match(sanityChecks, /\(expand, then contract\)/u);
  assert.match(sanityChecks, /When the app can run on one server only[\s\S]+?tell the person plainly/u);
  assert.match(sanityChecks, /^## Environments$/mu);
  assert.match(sanityChecks, /One setting names the environment[\s\S]+?every\s+decision\s+that\s+depends\s+on\s+where\s+the\s+software\s+runs\s+reads\s+only\s+it/u);
  assert.match(sanityChecks, /The build or optimisation mode[\s\S]+?never decides behaviour/u);
  assert.match(sanityChecks, /Automated test runs use the framework's own test name[\s\S]+?the test runner sets it/u);
  assert.match(sanityChecks, /Staging acts like production but reaches no one real/u);
  // A staging copy that real people already use (an app with no production yet) is the host's word, and it changes
  // only who receives email and messages.
  assert.match(sanityChecks, /While real people already use a staging copy[\s\S]+?the host says so[\s\S]+?only email and\s+messages then reach the people they are for/u);
  assert.doesNotMatch(sanityChecks, /never reaches real people/u);
  assert.match(sanityChecks, /Each environment has its own data, buckets, keys and sender accounts/u);
  assert.match(sanityChecks, /A missing or unknown environment name refuses to start/u);
  assert.match(sanityChecks, /walk what it would send and where/u);
  assert.match(sanityChecks, /`NODE_ENV` served as the environment switch/u);
  assert.match(projectSkill, /Search the changed reads, pickers and\s+lookups included, for rows filtered, found, sliced or tested in code and for a\s+capped read used as if complete/u);
  assert.doesNotMatch(sanityChecks, /\bJSKIT\b|\bGenesis\b/u);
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
// whole suite mid-work. 28 Dec 2026: they run once, at the end, as the baseline says (a pass without asking).
test('the sanity checks guide starts the whole suite and declared final checks only once, at the end', async () => {
  const guide = await readFile(new URL('../skills/genesis-project/references/sanity-checks.md', import.meta.url), 'utf8');
  const owner = guide.slice(guide.indexOf('## Data: one owner per table'), guide.indexOf('## Data: one source for each fact')).replace(/\s+/gu, ' ');
  assert.ok(owner.includes('Run the project\'s lint and focused checks and read what they report; the whole suite and the declared final checks run once, at the end, as the baseline says.'));
  const time = guide.slice(guide.indexOf('## Tests: time'), guide.indexOf('## Tests: time limits')).replace(/\s+/gu, ' ');
  assert.ok(time.includes('prove each fix against its numbers. That whole run happens once, at the end, as the baseline says; a Test pass makes its own runs before and after only outside a Master pass, and none inside one.'));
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

test('check asks a project without an engineering file to record the default approach', async (t) => {
  const root = await testProject(t);
  await rm(path.join(root, 'genesis/engineering.md'));

  const result = await check({ projectRoot: root });

  assert.equal(result.engineering, 'defaulted');
  assert.notEqual(result.status, 'ok');
  assert.ok(result.guidance.includes('Run genesis init or genesis engineering set focused.v1 to record the default engineering approach.'),
    result.guidance);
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

// 24 Dec 2026 (test pass): the file's grammar refusals had no test, so a parser that took a second title, a repeated or
// unknown section, stray text or a malformed profile id would have passed, and a broken file read as the default. Each
// refusal is its own subtest, so one run names every one that stops refusing.
const engineeringFile = ({ before = '', title = '# Engineering approach\n\n', profile = '- `focused.v1`', requirements = '- Nothing.', after = '' } = {}) =>
  `${before}${title}## Profile\n\n${profile}\n\n## Project requirements\n\n${requirements}\n${after}`;

test('the engineering file refuses a missing or second title, a repeated or unknown section, stray text and a bad profile id', async (t) => {
  for (const [name, source, code, message] of [
    ['no title', engineeringFile({ title: '' }), 'ENGINEERING_INVALID', /needs exactly one `# Engineering approach` title/u],
    ['a second title', engineeringFile({ after: '\n# Engineering approach\n' }), 'ENGINEERING_INVALID', /needs exactly one `# Engineering approach` title/u],
    ['a repeated section', engineeringFile({ after: '\n## Profile\n\n- `durable.v1`\n' }), 'ENGINEERING_INVALID', /^Duplicate engineering section: Profile\.$/u],
    ['text before the title', engineeringFile({ before: 'A preface.\n\n' }), 'ENGINEERING_INVALID', /contains content outside an engineering section/u],
    ['text before the first section', engineeringFile({ title: '# Engineering approach\n\nAn introduction.\n\n' }), 'ENGINEERING_INVALID', /contains content outside an engineering section/u],
    ['an unknown section', engineeringFile({ after: '\n## Notes\n\n- Extra.\n' }), 'ENGINEERING_INVALID', /needs only Profile and Project requirements sections/u],
    ['no Project requirements', '# Engineering approach\n\n## Profile\n\n- `focused.v1`\n', 'ENGINEERING_INVALID', /needs only Profile and Project requirements sections/u],
    ['two profiles', engineeringFile({ profile: '- `focused.v1`\n- `durable.v1`' }), 'ENGINEERING_INVALID', /exactly one bullet containing a backticked profile id/u],
    ['a malformed profile id', engineeringFile({ profile: '- `Focused`' }), 'ENGINEERING_PROFILE_INVALID', /lowercase name followed by a version/u],
  ]) {
    await t.test(name, () => assert.throws(() => parseEngineeringSource(source), (error) => error.code === code && message.test(error.message)));
  }
});

test('a broken engineering file is refused, never read as the default, and a project without one gets it from selection', async (t) => {
  const root = await testProject(t);
  const location = path.join(root, 'genesis/engineering.md');
  await t.test('a broken file is refused and selecting a profile leaves it untouched', async () => {
    const broken = engineeringFile({ after: '\n## Notes\n\n- Extra.\n' });
    await writeFile(location, broken);
    await assert.rejects(inspectEngineering({ projectRoot: root }), { code: 'ENGINEERING_INVALID' });
    await assert.rejects(setEngineeringProfile({ projectRoot: root, profile: 'durable.v1' }), { code: 'ENGINEERING_INVALID' });
    await assert.rejects(setEngineeringProfile({ projectRoot: root, profile: 'Durable' }), { code: 'ENGINEERING_PROFILE_INVALID' });
    assert.equal(await readFile(location, 'utf8'), broken);
  });
  await t.test('without a file, selecting a profile writes one with no requirements', async () => {
    await rm(location, { force: true });
    const created = await setEngineeringProfile({ projectRoot: root, profile: 'durable.v1' });
    assert.equal(created.status, 'updated');
    assert.deepEqual(created.changedFiles, ['genesis/engineering.md']);
    assert.equal(await readFile(location, 'utf8'), '# Engineering approach\n\n## Profile\n\n- `durable.v1`\n\n## Project requirements\n\n- Nothing.\n');
  });
});

// 24 Dec 2026 (review, owner's answer to question 12): engineering requirements took Markdown headings collaboration
// refused; both now refuse a heading line outside fenced code and keep a `#` line inside it.
test('engineering requirements refuse Markdown headings outside fenced code and keep `#` lines inside it', () => {
  const source = (requirements) => engineeringFile({ requirements });
  for (const heading of ['# Injected title', '### Deeper section', '###### Deepest']) {
    assert.throws(
      () => parseEngineeringSource(source(`- Keep it small.\n${heading}\nDo something else.`)),
      (error) => error.code === 'ENGINEERING_INVALID' && /cannot contain Markdown headings/u.test(error.message),
    );
  }
  const fenced = '- Run the setup:\n\n```sh\n# install first\n## still a comment\nnpm ci\n```';
  assert.equal(parseEngineeringSource(source(fenced)).requirements, fenced);
});

// A heading line is project text, so it is read in time that grows with it: `## a`, 60 000 spaces and a letter took
// about 4 s a line, as `^##\s+(.+?)\s*$` retried its trailing `\s*` at every space.
test('engineering headings of 60 000 spaces are read in linear time', () => {
  const started = Date.now();
  let refusal;
  try { parseEngineeringSource(engineeringFile({ after: `\n${Array.from({ length: 4 }, (_, index) => `## a${' '.repeat(60_000)}b${index}`).join('\n')}\n` })); } catch (error) { refusal = error; }
  assert.ok(Date.now() - started < 2000, `read in ${Date.now() - started} ms`);
  assert.equal(refusal?.code, 'ENGINEERING_INVALID');
});

// 24 Dec 2026 (test pass): no test held requirements to their 64 KiB cap, which engineering and collaboration share.
test('engineering requirements are refused past 64 KiB and kept at it', () => {
  const source = (requirements) => engineeringFile({ requirements });
  const atCap = `- ${'a'.repeat(64 * 1024 - 2)}`;
  assert.equal(parseEngineeringSource(source(atCap)).requirements, atCap);
  assert.throws(
    () => parseEngineeringSource(source(`${atCap}a`)),
    { code: 'ENGINEERING_INVALID', message: 'Project engineering requirements exceed 64 KiB.' },
  );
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

// 24 Dec 2026 (review): the passes read these sections of the sanity checks guide one at a time, and nothing pinned
// that they exist or what each asks for.
test('the sanity checks guide holds each section the passes read, with its rule and outer limit', async () => {
  const guide = await readFile(new URL('../skills/genesis-project/references/sanity-checks.md', import.meta.url), 'utf8');
  for (const [name, rule] of [
    ['Data: one owner per table', 'every table has one owner, a repository or resource module, and every query of the table goes through it'],
    ['Data: loading a dataset', 'a list, page or report takes about as many queries for 10 rows as for 200.'],
    ['Tests: scripts leave where the tests are to the runner', 'a project\'s test scripts leave where the tests are to the runner\'s own configuration'],
    ['Tests that prove behavior', 'a test drives the real path, passes after a behavior-preserving refactor and fails when the behavior breaks.'],
    ['Screens in use', 'a screen renders what is visible, loads what its first view needs, and feedback never covers the next action.'],
    ['State and workflow', 'A step that moves a status writes only while the status it read still holds, so of two at once one wins and the other is refused.'],
    ['Production settings', 'production fails closed.'],
    ['AI features', 'the assistant can see and do no more than its user.'],
  ]) {
    const start = guide.indexOf(`\n## ${name}\n`);
    assert.notEqual(start, -1, name);
    const section = guide.slice(start + 1, guide.indexOf('\n## ', start + 1)).replace(/\s+/gu, ' ');
    assert.ok(section.includes(rule), `${name}: ${rule}`);
    assert.ok(section.includes('**Outer limit:**'), `${name}: outer limit`);
  }
});

// 24 Dec 2026 (review): skills and prompts send the agent to sections by name; a renamed section would leave them
// pointing at nothing, silently.
test('every section a skill or prompt cites, in the sanity checks guide or the engineering approach, exists', async () => {
  const own = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
  const headings = (text, marks) => new Set([...text.matchAll(new RegExp(`^${marks} (.+)$`, 'gmu'))].map(([, name]) => name));
  const guideSections = headings(await own('skills/genesis-project/references/sanity-checks.md'), '##');
  const baselineSections = headings(await own('profiles/engineering/baseline.md'), '###');
  const files = [
    ...(await readdir(new URL('../skills/', import.meta.url))).map((skill) => `skills/${skill}/SKILL.md`),
    'skills/genesis-project/references/sanity-checks.md',
    ...(await readdir(new URL('../prompts/', import.meta.url))).map((name) => `prompts/${name}`),
    ...(await readdir(new URL('../profiles/engineering/', import.meta.url))).map((name) => `profiles/engineering/${name}`),
  ];
  const cited = { guide: new Set(), baseline: new Set() };
  for (const file of files) {
    for (const paragraph of (await own(file)).split(/\n\s*\n/u)) {
      const flat = paragraph.replace(/\s+/gu, ' ');
      const citesGuide = /sanity-checks\.md|sanity checks guide/u.test(flat);
      for (const match of flat.matchAll(/"([^"]+)"/gu)) {
        const name = match[1];
        if (/(?:engineering approach|baseline)'s $/u.test(flat.slice(0, match.index))) {
          cited.baseline.add(name);
          assert.ok(baselineSections.has(name), `${file} cites the engineering approach's "${name}"`);
        } else if (/^[A-Z]/u.test(name) && (citesGuide || /^(?:Data|Tests)\b/u.test(name))) {
          cited.guide.add(name);
          assert.ok(guideSections.has(name), `${file} cites the sanity checks guide's "${name}"`);
        }
      }
    }
  }
  // The extraction itself still finds the citations: 22 guide sections and the baseline's test loop.
  assert.equal(cited.guide.size, 22, [...cited.guide].join(', '));
  assert.deepEqual([...cited.baseline], ['Your own test loop']);
});

// 24 Dec 2026 (review): the project skill's verification and subsystem rules had no test.
test('the project skill keeps browser specs with the change, classifies a failing spec, and leaves host resources to the host', async () => {
  const skill = await readFile(new URL('../skills/genesis-project/SKILL.md', import.meta.url), 'utf8');
  const section = (name) => {
    const start = skill.indexOf(`\n## ${name}\n`);
    assert.notEqual(start, -1, name);
    const end = skill.indexOf('\n## ', start + 1);
    return skill.slice(start, end === -1 ? undefined : end).replace(/\s+/gu, ' ');
  };
  const verify = section('Verify and report');
  for (const rule of [
    'A change to user-visible behavior ships with the browser specs that cover it updated and run in the same change, before pushing.',
    'When an existing spec fails, first classify it as outdated (the behavior changed on purpose) or as a regression.',
    'Fix regressions in the product, and change a spec only for an intended change, naming the change that made it outdated.',
    'Test resources a managed host supplies, such as a login state, base URL, browser, or ports, are the host\'s contract.',
    'report the host defect with evidence and stop; never compensate in the project by rewriting cookies or adding its own login or browser.',
  ]) assert.ok(verify.includes(rule), rule);
  const subsystems = section('Subsystem maintenance');
  for (const rule of [
    'Maintain `genesis/subsystems.md` in the same implementation turn when a change adds, removes, or changes a subsystem responsibility, Program membership, or data ownership/use.',
    'Require one Source Directory per subsystem and declare each Program module exactly once; Program folder names do not determine membership.',
    'Initialization can create the empty file, but only the agent authors its meaning.',
  ]) assert.ok(subsystems.includes(rule), rule);
});
