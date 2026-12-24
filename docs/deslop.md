# Deslop

Deslop is an explicit, behavior-preserving cleanup operation over the agent's
own task changes or an explicitly selected scope. It never runs merely because
another agent turn finished.

## Ownership

Genesis owns the portable definition of Deslop, the Git scope it receives, and
the prompt and skill material that make the operation available in any
Genesis-enriched repository. A host may offer the operation at a
useful moment. A bare request uses the existing agent's task context; an offer
for a saved commit passes that exact scope. The host does not reimplement
Deslop semantics, and Genesis does not infer edit ownership from Git authors.

Selected Stack components may enrich Deslop with technology-specific cleanup
guidance. Their contributions compose on top of the Genesis contract: they may
make the review more precise for the selected technologies, but they cannot
weaken its behavior-preserving boundary, expand its Git scope, or turn cleanup
into another implementation pass.

## Scope

- `deslop` targets only changes made by the invoking agent for the current
  task, including preceding turns, staged and unstaged edits, new untracked
  files, and already-committed task changes.
- The agent establishes ownership from task and edit history and confirms it
  against current source and diffs. The entire dirty diff, latest commit, and
  Git author identity are not substitutes for that history.
- If ownership is unclear, the agent asks which changes to clean up. If it has
  made no changes for the task, it reports nothing to deslop instead of
  silently selecting somebody else's work or the latest commit.
- `deslop the last commit` targets `HEAD` against its first parent.
- `deslop the last N commits` targets the net surviving change across the last
  N first-parent commits.
- An explicit commit or commit range targets exactly that committed scope and
  takes precedence over the default, regardless of authorship. A root commit
  uses Git's root-diff form.
- `Deslop the whole app.`, the Deslop pass over the whole app, targets
  the project's own source in every subsystem, whoever changed it, read file by
  file with a checklist; generated output, build artifacts, vendored or copied
  third-party code, dependency directories and lockfiles are never part of it.
  The pass's other run, the changes since its last completed run, reads every
  range those changes touch, as `genesis inspect changes --since` lists it, and
  judges them against the whole app. Only these
  runs are the Deslop pass and are recorded; see [Passes](passes.md).
- A dirty worktree is allowed. Deslop preserves existing staging and unrelated
  work, including edits in the same files, without stashing or committing as a
  prerequisite. If an overlap cannot be separated safely, it asks about that
  overlap instead of treating all uncommitted work as a blocker.

Deslop reads the selected changes, the current source, its direct call
sites, relevant tests, and the affected Genesis Program and Stack guidance. Its
cleanups may reorganize behavior already present in that scope, never change
it. A defect, missing behavior, contract mismatch or test gap it finds is fixed
as a separate fix with its own test, seen to fail first, never folded into a
cleanup.

When an agent receives a direct request such as `Deslop`, the installed
`genesis-deslop` skill generates the canonical `deslop` prompt once and follows
it in the same turn. A host or person may instead provide that generated prompt
directly. The one-time generation step resolves and composes the selected
Stack's `Deslop` prose and project customizations; a prompt already carrying
Genesis Deslop context is never generated again.

Outside the Deslop pass's own runs, which commit as they go, the cleanup result
is ordinary uncommitted work. It is reviewed and committed normally; Deslop
never amends or silently rewrites the selected commits.

## Host integration

After a successful save, a host may offer Deslop for the exact commit it just
created. Accepting the offer starts a visible ordinary agent turn with the
Genesis Deslop prompt for that commit. Declining has no persistent state and
does not affect future explicit Deslop requests.

