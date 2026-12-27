---
name: genesis-review
description: Review the work against what the software should do, through an explicitly requested review of the whole app, the changes since its last run, a section or the current work, judging the tests of what changes (the suite is the Test pass's), gaps between intent, code and explanation, and costs that grow with the data, fixing each defect after its failing test. Use when asked for a review or to check the work against the Blueprint.
---

# Genesis review

Judge the work against what the software should do, and the tests of the
behavior it changes against the work; the Test pass judges the suite itself.
Say plainly what was and was not verified. A review is explicit:
never run it merely because implementation finished.

Run Genesis operations as the "Run Genesis commands" section of
`.agents/skills/genesis-project/SKILL.md` says, resolving the invocation once,
before the first one.

Follow the configured Collaboration approach for user-facing updates, including
its technical depth and response length. Report concrete progress,
findings, or blockers; do not announce that you are following guidance.


## Load the effective project instructions once

A review request may arrive as a complete Genesis-generated prompt or as a
direct request such as `Review` or `Review the Orders section`.

If the current task already contains `GENESIS CONTEXT` whose task is `review`,
continue with it directly. Do not generate another prompt.

Otherwise, before resolving scope, run the Genesis `prompt --task review`
operation once using the invocation rule above. For a bare `Review` request,
pass no request argument. When the user names a section, commits or the
current work, pass that exact request as one safely quoted argument. Treat the
printed prompt as the instructions for this same turn; do not dispatch it to
another agent and do not generate it again.

When the user asks for a review pass or for the whole app, pass the pass's
request, `Review the whole app.`, exactly; Genesis then adds the
pass's `PASS RUN` and `PASS LEDGER` sections. When the user asks for the
changes since the last completed review, pass that run's request from
`genesis inspect passes --json` exactly.

## Resolve the scope

Inspect `git status --short` and the staged and unstaged diffs before editing.
A dirty worktree is allowed. Preserve the existing index and unrelated work; do
not stage, stash, commit, or discard changes as a prerequisite.

When the prompt has a `PASS RUN` section, the request is one of the pass's own
runs (the whole app, or the changes since a commit, judged against the whole
app: since its last completed run, since the last completed Master pass, or
since a commit the request names) or a run over the changes since a base commit
the request names, and its scope is the one that section states, whatever the
defaults below say. Each of the pass's own runs also has a `PASS LEDGER`
section; follow it with "Pass ledger" below.

- **The work (default).** The relationship between the Blueprint, the code and
  the Program as they stand now, and the tests that prove what changed.
- **The whole app.** Every behavior the project's own source exposes, each with
  the test that proves it.
- **A section or the changes.** A named area, explicit commits, or the current
  task's changes: the behavior they create or change and its tests.

If the scope is ambiguous, ask which section or changes.

## Boundaries

- The prompt says what a review judges. It fixes what it finds within the
  scope: for each defect it writes the test that fails because of it, sees it
  fail, then fixes the code.
- Run the focused tests relevant to the scope; the whole suite waits for the
  person's OK at the end. Report what actually ran and what was not verified,
  and never report an unrun check as passing.

Leave the review as ordinary uncommitted work for a later normal commit. Never
amend or rewrite selected commits. End the report with one line: how many test
runs the review made, their total time and its longest single run.

The review records itself only with its own last step: it ends with its report,
and it is finished once the Genesis `pass finish` operation records it, when
every step its `PASS LEDGER` names holds; a run without that section is never
recorded. The whole suite runs once, at the end, only with the person's OK, as
`PASS REPORT` says; until the end, run focused checks only. Work as the
engineering approach's "Your own test loop" says: fix in groups, run the narrow
files that cover each group once, then lint and the tests covering the pass's
changes in one run, and leave the full run to the pass's end.

Break the product on purpose only through the Genesis `break` operation, as
`PASS REPORT` says.

## Pass ledger

When the prompt has a `PASS LEDGER` section, follow it: it says what the pass
reads, what counts as read, the ledger, evidence, commits and report for every
pass. This pass adds to the checklist these items:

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

In a pass run too, each defect gets its failing test first, then its fix.
A missing test written for behaviour that already works is a commit of the
test alone, and it is provable: record it with `pass fix add --kind coverage
--break <patch>`, the patch breaking the source the test protects, and `pass
fix check` sees the test fail with the break applied and pass without it.
