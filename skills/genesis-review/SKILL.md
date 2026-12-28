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
user's exact request for a section, commits or the current work. When the user
asks for the changes since the last completed review, pass that run's request
from `genesis inspect passes --json` exactly. Follow the printed prompt in this
same turn.

The scope is the one `PASS RUN` states; a prompt printed by a pass's review
step covers that run's whole diff, and its `PASS REVIEW` section says what to
check. Otherwise: the work as it stands (Blueprint, code and Program, and the
tests of what changed) by default, or a named section, commits or the current
changes with their tests. When it is unclear, take the likeliest reading. Keep
unrelated uncommitted work and the index as they are.

Work through the scope as `PASS LEDGER` says; it holds the whole procedure.
Without that section, leave the changes uncommitted for review.

Never stop to ask. At each choice, take your recommended option, list it
under "Decisions taken" in the report, and go on; the person can overrule it
afterwards. What only the person can do (a secret, a payment, an action on
their own computer) goes in `later.md` in the pass's folder and holds nothing
up. Report the pass's state only from the Genesis `pass status` operation.

## Fixing

The prompt says what a review judges. It fixes what it finds within the
scope: for each defect it writes the test that fails because of it, sees it
fail, then fixes the code. A missing test for a protection that already holds
is seen failing by breaking the code by hand, then reverting it.

In a pass run, record each finding with
`genesis pass finding "<what and why>" --commit <sha>` when fixed, or
`genesis pass finding "<what>" --reason "<why not fixed>"` when not.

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
write or check a finding's or a changed behavior's test. When the project
declares no test locations, the ledger keeps them and the report says so.
