---
name: genesis-deslop
description: Deslop the agent's own task changes, explicitly selected commits or the whole app through a behavior-preserving cleanup pass. Use when asked to Deslop, simplify current work, remove repeated helpers, clarify ownership, or align changed code with established project and technology patterns.
---

# Genesis Deslop

Simplify the selected code without changing what it does. Run it only when
asked.

Run Genesis operations as the "Run Genesis commands" section of
`.agents/skills/genesis-project/SKILL.md` says.
Follow the configured Collaboration approach for user-facing updates.

## Start

If the task already holds `GENESIS CONTEXT` whose task is `deslop`, follow
it. Otherwise run the Genesis `prompt --task deslop` operation once: with no
request for a bare `Deslop`, `Deslop the whole app.` for the whole app, or,
when the user names a count, commit or range,
pass that exact request as one safely quoted argument. Follow the printed
prompt in this same turn; do not generate it again.

The scope is the one `PASS RUN` states; a prompt printed by a pass's review
step covers that run's whole diff. Otherwise:

- With no stated scope, select only your own changes for the current task,
  including preceding turns: staged and unstaged edits,
  new untracked files, and already-committed task changes. Tell them apart by
  task and edit history, confirmed against the diffs; neither the dirty diff,
  the latest commit nor a Git author proves ownership. Preserve changes by the
  user or other agents, including edits in the same files. If ownership cannot
  be established, clean only what is clearly yours and list the rest under
  "Decisions taken". With no changes of your own, report that there is
  nothing to deslop.
- An explicit commit, count or range takes precedence over that default,
  regardless of who authored it. "The last commit" is `HEAD` against its first
  parent; "the last N commits" is the net surviving change from the first
  parent before them through `HEAD`; a named commit is that commit against its
  first parent (a root commit uses Git's root diff); an explicit commit range means exactly that range.
- The whole app is the project's own source in every subsystem, never
  generated output, vendored code, dependencies, lockfiles or `.genesis/`.
  Retained migration history is part of it: read like any other file, never
  changed. Work through it as `PASS LEDGER` says, its files shared along the
  Program's subsystem map.

Never stop to ask: `PASS REPORT` says what to do instead. Report the pass's
state only from the Genesis `pass status` operation.

A dirty worktree is allowed. Preserve the
existing index and unrelated work; never stage, stash or discard to clean up.
Leave overlapping edits you cannot separate safely, and list them under
"Decisions taken".

## What to clean

Read the engineering approach (`genesis/engineering.md` when invoked
directly). Find existing functions with `.genesis/machine-city.json` or the
Genesis `index <name-or-path>` operation, and confirm each duplicate in source
and its call sites.

Within the scope leave no
repeated helpers, no code that is unclear or hard to reason about, and no code
that goes against established patterns in the codebase: remove needless
wrappers, abandoned scaffolding, parallel plumbing and speculative
abstractions, and give each job one clear owner. Aim for a small, obvious
design a junior
programmer can follow, not tiny files or extra indirection.

Before editing, list the behaviors of the code in scope with the test that
covers each, as the refactor rule and the "Refactors
keep behavior" section of
`.agents/skills/genesis-project/references/sanity-checks.md` say. After
cleanup, walk the list again: every item must still hold and keep its test,
asserting no less. A behavior no
test covers is a test gap, fixed as below, never permission to drop it.

Cleanup is not a second implementation pass. It may reorganize behavior; it
may not complete, correct, or extend
behavior. A real defect found within the scope (wrong or missing behavior, a
contract mismatch, a test gap) is fixed as a separate fix, not a cleanup: its
own test, seen to fail first, then the fix, kept apart from the cleanups and
reported as a fix. Never alter a test to accommodate a cleanup.

Apply the selected Stack's Deslop guidance and the relevant official
technology skills. Stack guidance enriches this contract; it never widens the
scope or loosens the behavior-preserving rule.

## Fix now or leftover

A fix-now finding is serious and a leftover is minor polish, as `PASS LEDGER`
draws the line. For this pass:

- Fix now: two copies of one rule that already disagree, so one screen accepts
  what another refuses.
- Fix now: a helper left half-removed that a still-reachable path calls and
  crashes on.
- Leftover: a local variable named after what it held before a refactor.

## Boundaries

- Edit or delete implementation and test files when that is the clearest
  cleanup. Update only the Program citations a move or rename makes stale;
  never change the Blueprint or a public contract to excuse a cleanup.
- Do not edit `.genesis/`, Git metadata, dependencies, generated output,
  retained migrations or external resources, and do not start a second
  architecture or unrelated rewrites.
- With a `PASS RUN` section, commit as you go and record each fix as a
  finding; without one, leave the changes uncommitted for review.
- Never amend or rewrite the selected commits.

## Report

The resolved scope and any commit identities, what became simpler, the
behaviors checked before and after, the files changed, the checks run, each
defect fixed apart from the cleanups with its test, and what lies outside this
scope.

## Checklist items

Add to the `PASS LEDGER` checklist:

- what each file read in full shows: code harder to follow than it needs to
  be, parts too big to hold in mind at once, and one job written in different
  words, each fix naming the behaviors checked before and after;
- the cross-subsystem item: helpers and logic duplicated across subsystems,
  and a pattern one subsystem follows that another ignores.
