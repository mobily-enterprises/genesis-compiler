---
name: genesis-test-pass
description: Make a project's test suite prove what the software does, quickly, through an explicitly requested test pass over the whole app, a named section, or the agent's own changes, covering correctness (each behavior has a test that fails without it, nothing weakened, meaningful assertions at the cheapest level), isolation (each file owns its data, ports and files, and no test reaches a development or production database or a real outside service, proved with outbound network refused), speed (preparation once per run, files in parallel within the machine's test budget, no fixed sleeps), the run itself (one parallel run per part, scripts that fail on any failed part and name it) and the guidance that says exactly how the suite runs, each behavior fix's test seen failing first and each speed change measured before and after. Use when asked for a test pass, or to check, fix, isolate or speed up a project's tests.
---

# Genesis test pass

Make the test suite something everyone can trust: each behavior has a test
that fails without it, each file runs beside any other, the suite is as fast
as its work allows, every run names every failure, and the project's guidance
says exactly how the suite runs. Run it only when asked.

Run Genesis operations as the "Run Genesis commands" section of
`.agents/skills/genesis-project/SKILL.md` says.
Follow the configured Collaboration approach for user-facing updates.

## Start

If the task already holds `GENESIS CONTEXT` whose task is `test-pass`, follow
it. Otherwise run the Genesis `prompt --task test-pass` operation once: with no
request for a bare `Test pass`, `Test pass the whole app.` for the whole app,
or the user's exact request for a section, commits or their own changes. Follow
the printed prompt in this same turn.

The scope is the one `PASS RUN` states. Without that section: the whole app by
default (every part of the suite, every test file and helper, fixtures, the
scripts, configuration and continuous integration that run them, and all
guidance on tests), a named section (its tests, the behavior they prove and the
harness they use), or your own changes or named commits. When it is unclear,
take the likeliest reading. Keep unrelated uncommitted work and the index as
they are.

Work through the scope as `PASS LEDGER` says; it holds the whole procedure.
With a `PASS RUN` section, commit as you go and record each fix as a finding;
without one, leave the changes uncommitted for review.

Never stop to ask: `PASS REPORT` says what to do instead. Report the pass's
state only from the Genesis `pass status` operation.

The review judges the work against what the software should do; this pass
judges the suite.

## Read first

The engineering approach's "Your own test loop" and its rules on tests, and
these sections of `.agents/skills/genesis-project/references/sanity-checks.md`:
"Refactors keep behavior", "Failing tests are bugs", "Tests: time", "Tests:
time limits", "Tests: your own loop", "Tests: scripts leave where the tests are
to the runner", "Tests: each owns what it uses", "Tests: nothing hangs or
lingers", "Tests that prove behavior" and "Data: loading a dataset".

The Stack's test pass guidance names its runner and test budget, test
databases and snapshot, browser harness, migration history check and
mechanical checks. An item it names a check for is shown by that check passing.

## Map the suite

Write down: each part of the suite (command, runner, files at a time and where
that number comes from, what it prepares and how); each test file, its part
and what it proves; what runs the parts together and each continuous
integration job; and every piece of guidance on tests (agent instructions such
as `AGENTS.md`, the Stack's verification, docs, package scripts, test
configurations).

Keep the Stack's `## Test locations` (in `genesis/stack.md`) matching this map: one entry per folder or file that holds tests, each `` - `test/` `` or `` - `path/to/file.test.js` ``, or `- Nothing.`. It is how the review and the host know which files are tests; the Genesis `inspect tests` operation lists them.

Run the Stack's mechanical checks first; each finding is an item, and every
one passes at the end.

## Measure the run

The whole runs before and after the fixes are this pass's own work, made only
outside a Master pass: the one exception to a pass never running the whole
suite. Run each part once, whole, its files in parallel at the machine's real
budget, on the host's test machine (and its browser runner for browser tests)
where it has them, bounded by a time limit, its full output in a file. This is
the baseline: each part's wall time, each file's time, the slowest files and
tests, each preparation phase, and the counts passed, failed and skipped. From
it, rank time by file and by parametrized test, list tests repeated per
variant (width, locale, theme, role, provider), and note each test's time
before its first check. A wall time near the plain sum of file times means the
files ran one after another: find why.

After the fixes, run each part again and compare per file and in total. This
measurement before and after is part of the pass; during the work, run only
focused checks. Never take a baseline from single-file runs or from a loaded
machine.

Inside a Master pass, make no whole run: work from the suite's last whole run
where one is kept, and measure each change with focused runs of the files it
touches, before and after.

## Each test proves a behavior

- **It fails without its behavior.** Name, for each behavior in scope, the test
  that fails when it breaks. Where in doubt, break the behavior by hand (revert
  the line, return the wrong value, drop the check), see which tests fail, and
  revert. A behavior no test catches gets one, seen failing first.
- **Nothing weakened.** No test skipped, focused, retried, given a raised time
  limit or loosened (an assertion widened, a check removed, an error
  swallowed). Restore each one and fix the defect it hid. A skip that must stay
  states its reason and the run that covers it.
- **Meaningful assertions.** Assert what a person or caller gets: the value,
  the state, the refusal and its message. Not "it ran", "truthy", "did not
  throw", an unread snapshot or internal calls.
- **No tests of mocks.** Drive the real code; doubles only at the edges
  (outside services, the clock), answering like the real thing, refusals
  included.
- **The cheapest level.** Rules in unit tests; data, access and refusals in
  server tests; a component's states in component tests; a browser test only
  for what needs a browser (flows across screens, navigation, layout, focus,
  real sign-in). Move a check down when it can, seen failing once there.
- **No duplicates.** Two tests proving the same thing the same way become one,
  at the cheapest level, never dropping a behavior only one proves.
- **Not mostly setup.** Move a lone check to where its setup is already paid,
  or to a cheaper level.
- **What a person finds.** Browser tests find elements by role and accessible
  name, label or the product's words, never structure, generated classes or
  library text.

## Each file owns what it uses

- Each file creates its own data and takes system-picked ports, its own
  temporary folders and caches, and a database or schema no other file, run or
  person uses. Names come from the run, never fixed in a test, script or
  configuration, and never the app's own database name. Where isolation is in
  doubt, run the file twice, beside another, reversed and shuffled.
- A test reads the database the run gave it, never one found through the
  environment or the developer's configuration.
- No test reaches a development or production database or a real outside
  service (sign-in, email, payments, AI, cloud). Stub at the seam the project
  uses. Test processes get a test-only environment, never the shell's whole
  environment.
- Show it with one run of each part with outbound network refused (beyond the
  test machine's own services); inside a Master pass, a run of the files in
  scope. A test that then fails reached out: stub it.
- A file that truly holds a machine-wide resource runs alone and says why, in
  the form the runner reads.

## Each run takes the time its work needs

- **Prepare once per run.** Databases, fixtures, builds and servers are built
  once per run from a stored schema and seed checked by a digest, kept where a
  dependency reinstall does not delete them. What files only read is shared
  read-only; a file that writes makes its own copy.
- **Migration history is one separate check.** No test file replays it; it
  runs once from empty, and its seed rows match on every replay.
- **Servers and builds once.** A server starts once per file or run, never per
  test; a build runs once and is reused while its inputs are unchanged (a
  generated file never written among its own inputs). Browser tests run on the
  built app, never a development server.
- **Variants repeat only what varies.** Run the behavior once and repeat only
  the variant-dependent checks; variants share unchanged setup.
- **Pay the cost before the first check once** per file or worker: app start,
  page load, sign-in, fixture builds.
- **No installs, clones or builds per test.**
- **Split the file or part that bounds the run** at its real seams, never into
  chunks by count.
- **One pool across packages,** never package after package.
- **Nothing runs twice** in one run: no suite, build or check repeated, no
  preliminary check the run repeats, no rerun of a check that passed on the
  same tree.
- **Parallel within the test budget.** The runner sizes concurrency from the
  machine's budget; nothing hard-codes a worker count. Isolate shared things
  instead of running files one at a time.
- **Wait for events, not time.** Each fixed sleep becomes a wait for its
  condition with a limit that only catches a hang; the software's own delays
  run on a fake clock. A window proving something does not happen is the one
  fixed wait that stays, and says so.
- **Load what a test needs with its file,** outside its timed body.
- **Counts at two sizes.** Each list, batch and write path compares its query
  counts at a few rows and a realistic number; a count that grows with the rows
  is a product defect, fixed as the data pass says.
- **Readable output.** A passing run prints counts, slowest files and
  failures, not every log line.
- **Time limits from measured need,** for each test and each file, every part
  printing its slowest tests. A test that needs longer has a written exception
  with its measured time and reason. A limit far above need is a finding too.

Never raise a limit, add retries, or shrink data or coverage to get faster.

## Every run reports every failure

- **One parallel run per part,** reporting each file's time; never a loop over
  files.
- **A failed part fails the run.** The whole-run script runs every part, exits
  non-zero when any fails, and names it. Watch for pipes that lose the status,
  `|| true`, a captured status never returned, and background parts never
  waited for. Show it: make one part fail by hand, run the whole-run script
  with each part given one file, see it exit non-zero naming that part, and
  revert.
- **Each part fails on any failed test:** failed, cancelled or timed-out tests,
  a file that fails to load, and a file the pattern leaves out.
- **A part runs only the files it is given.** Its script names no test folder;
  the runner's configuration says where tests are, so one named file runs
  alone through the same script.

## The guidance says how the suite runs

- **One account.** Agent instructions, the Stack's verification, package
  scripts, test configurations and continuous integration name the same
  commands and parts, matching how the suite really runs. Fix whichever
  disagrees.
- **No rotten instructions.** Remove dead commands and paths, and anything
  that leads an agent wrong: a development server for checks, the whole suite
  after each change, single files timed in turn, retrying or loosening a
  failing test, fixed sleeps, shared database names or ports, a hard-coded
  worker count, migrations per test, pointing tests at development or
  production.
- **Short and the project's own.** Link what the platform or Stack already
  says instead of copying it.
- **Current tooling.** The Stack's test tooling at its current release, with
  what the update breaks fixed.
- **Agent skills.** Genesis's skill copies are ignored and regenerated with
  `genesis skills sync`, never hand-edited or tracked. Where agents start
  without `genesis` on `PATH`, the project declares and installs the
  `genesis-compiler` its hooks load.

## Fixing

- A behavior fix gets a test that fails first. A new test of a protection that
  already held is seen failing by breaking the code by hand and reverting it.
- Record each finding as `PASS LEDGER` says.
- A harness, speed or isolation change keeps the same tests passing; report
  times before and after in absolute numbers ("163 s to 41 s").
- Fix the cause where it belongs (the shared harness, runner configuration,
  scripts, guidance), and keep it guarded by a check where one can be.

## Fix now or leftover

A fix-now finding is serious and a leftover is minor polish, as `PASS LEDGER`
draws the line. For this pass:

- Fix now: a test that passes whether or not the behaviour it names works.
- Fix now: a test that reaches a real outside service, or hangs until its
  limit.
- Leftover: a test name that describes the code rather than the behaviour.

## Boundaries

- **Never weaken anything to pass or to get faster.** When a better suite needs
  a trade (less coverage, a slow check moved out of the main run), make no
  trade: list it under "Outside this scope" with the recommended answer.
- Change the tests, harness, scripts, configuration and guidance, never what
  the software does. A product defect a test exposes is a fix of its own, with
  its own test.
- Use databases and copies the run creates and drops; never a development or
  production database, deployment or real outside service.
- Stay within the machine's test budget; never fill a shared machine with
  repeated whole runs.
- **Fix at the owner.** When the runner, framework, a library or the host
  causes a finding, report the change it needs under "Outside this scope".
- Do not edit `.genesis/`, Git metadata, dependency folders, generated output,
  retained migrations or external resources.

## Report

The scope, the suite's map, each part's run before and after (its wall time,
each file's time, the slowest files and parametrized tests, the minutes
repeated across variants and spent before tests' first checks, the test
counts, and whether it ran in parallel), each finding and its fix,
the run with outbound network refused, the failing part the whole-run script
named, each guidance change, the checks run (partial runs called partial), and
what lies outside this scope.

## Checklist items

Add to the `PASS LEDGER` checklist:

- what every test file shows: what it proves, its level, its time, what it owns
  and shares, and every test weakened, skipped, retried, loosened, duplicated
  or mostly setup;
- every part of the suite: its command, preparation, concurrency and time, and
  the whole-run script with one part failed by hand;
- every piece of guidance on tests, every Stack mechanical check's findings,
  and the run with outbound network refused;
- the cross-subsystem item: the same behavior tested in several places or not
  at all, the same setup built in several places, and helpers that repeat the
  harness.
