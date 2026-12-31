---
name: genesis-review
description: Review the work against what the software should do, through an explicitly requested review of the whole app, the changes since its last run, a section or the current work, judging the tests of what changes (the suite is the Test pass's), gaps between intent, code and explanation, and costs that grow with the data, fixing each defect after its failing test. Use when asked for a review or to check the work against the Blueprint.
---

# Genesis review

Judge the work against what the software should do, and the tests of the
behavior it changes against the work; the Test pass judges the suite itself.
Run it only when asked.

Run Genesis operations as the "Run Genesis commands" section of
`.agents/skills/genesis-project/SKILL.md` says.
Follow the configured Collaboration approach for user-facing updates.

## Start

If the task already holds `GENESIS CONTEXT` whose task is `review`, follow
it. Otherwise run the Genesis `prompt --task review` operation once: with no
request for a bare `Review`, `Review the whole app.` for the whole app, or the
user's exact request for a section, commits or the current work. For the
changes since the last completed review, instead start the run with the Genesis
`pass start review --since-last` operation, which finds where the last review
finished, and run the prompt operation it prints. Follow the printed prompt in
this same turn.

The scope is the one `PASS RUN` states; a prompt printed by a pass's review
step covers that run's whole diff, and its `PASS REVIEW` section says what to
check. Otherwise: the work as it stands (Blueprint, code and Program, and the
tests of what changed) by default, or a named section, commits or the current
changes with their tests. When it is unclear, take the likeliest reading. Keep
unrelated uncommitted work and the index as they are.

Work through the scope as `PASS LEDGER` says; it holds the whole procedure.
With a `PASS RUN` section, commit as you go and record each fix as a finding;
without one, leave the changes uncommitted for review.

Never stop to ask: `PASS REPORT` says what to do instead. Report the pass's
state only from the Genesis `pass status` operation.

## Fixing

A missing test for a protection that already holds is seen failing by
breaking the code by hand, then reverting it. Record each finding as
`PASS LEDGER` says.

## Fix now or leftover

A fix-now finding is serious and a leftover is minor polish, as `PASS LEDGER`
draws the line. For this pass:

- Fix now: an operation the Blueprint says refuses a closed order, but the
  code saves it.
- Fix now: a page whose query reads every tenant's rows to show one person's.
- Leftover: a Program explanation whose wording lags a rename but still says
  what happens.

## Boundaries

- Run the focused tests for the scope. Report what actually ran and what was
  not verified; never report an unrun check as passing.
- Never amend or rewrite selected commits.

## Report

The scope, each finding with its test and fix or its reason, the tests run and
written, and what was not verified.

## Checklist items

Add to the `PASS LEDGER` checklist:

- every behavior the source exposes (operation, screen, command or job), each
  with the test that would fail without it, or the missing test written;
- every list, batch and write path, with its query or call counts at a few rows
  and at a realistic number;
- the Blueprint, Program and `genesis/subsystems.md` entries against the code;
- the cross-subsystem item: the same behavior tested in different ways or not
  at all, a table with more than one owner, and work over a whole population
  done inside a request.

The ledger leaves out the project's test files, as the project declares
them: the files the Genesis `inspect tests` operation lists from the Stack's
`## Test locations`, never a guess from names. A test file is opened only to
write or check a finding's or a changed behavior's test, or a test the diff
changes. When the project declares no test locations, the ledger keeps them
and the report says so.
