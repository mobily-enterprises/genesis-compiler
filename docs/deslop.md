# Deslop

Deslop is an explicit, behavior-preserving cleanup operation over committed
work. It is not an automatic lifecycle phase and it never runs merely because
another agent turn finished.

## Ownership

Genesis owns the portable definition of Deslop, the Git scope it receives, and
the prompt and skill material that make the operation available in any
Genesis-enriched repository. A host such as Vibe64 may offer the operation at a
useful moment, but it must pass an exact committed scope to Genesis rather than
reimplementing Deslop semantics.

## Scope

- `deslop` targets the latest commit.
- `deslop the last N commits` targets the net surviving change across the last
  N first-parent commits.
- An explicit commit or commit range targets exactly that committed scope.
- Deslop starts only from a clean worktree so its reviewable result cannot be
  confused with pre-existing work.

Deslop reads the selected committed diff, the current source, its direct call
sites, relevant tests, and the affected Genesis Program and Stack guidance. It
may reorganize behavior already present in that scope. It must report defects,
missing behavior, contract mismatches, and test gaps instead of fixing them as
part of cleanup.

The cleanup result is ordinary uncommitted work. It is reviewed and committed
normally; Deslop never amends or silently rewrites the selected commits.

## Host integration

After a successful Save, Vibe64 may offer Deslop for the exact commit it just
created. Accepting the offer starts a visible ordinary agent turn with the
Genesis Deslop prompt for that commit. Declining has no persistent state and
does not affect future explicit Deslop requests.

## Implementation ledger

- [ ] Remove automatic Genesis authorization and follow-up-turn coordination.
- [ ] Replace automatic cleanup language with the explicit committed-scope
      Deslop contract.
- [ ] Make migration remove obsolete Genesis-owned hooks while preserving
      unrelated user hooks.
- [ ] Expose exact-scope Deslop prompting through the public Genesis package.
- [ ] Make ordinary Vibe64 follow-ups remain ordinary user prompts.
- [ ] Offer exact-commit Deslop after a successful Vibe64 Save.
- [ ] Replace obsolete tests and explanatory material in both repositories.
- [ ] Verify Genesis and Vibe64 behavior and review final diffs.
