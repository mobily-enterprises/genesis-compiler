# Reconcile and simplify a completed Codex turn

Automatically follows explicitly authorized, completed code-changing Codex work
across one or more Git repositories with bounded optional post-change,
explanation, and cleanup turns without starting another agent process.

## Sources

- `src/cli.js`
- `src/index/codex-hooks.js`
- `src/index/code-index.js`
- `src/index/engineering.js`
- `src/index/stack.js`
- `prompts/reconcile.txt`
- `prompts/deslop.txt`
- `skills/genesis-deslop/SKILL.md`

## Public contract

The hooks installed by `genesis init` record Git-visible project state when a
user prompt begins. Session guidance requires Codex to mark every Git repository
it will edit only when the user requested implementation. The authorization
command confirms whether each repository was newly registered or already
registered and rejects a missing active implementation turn instead of silently
continuing.

Authorization is turn-scoped. Repeated prompt submission within the same active
turn preserves its authorization and original repository baselines. A later
question, explanation, review, or diagnosis-only turn does not inherit that
authority and starts no follow-up work. When implementation is interrupted,
however, its changed repository baselines remain pending through those unmarked
turns so a later explicitly authorized implementation continuation cannot erase
the cleanup obligation. Unmarked and unchanged work still finishes normally,
so unrelated checkout changes cannot independently start the sequence.

An authorized changed turn first receives one composed Post-change continuation
when any changed registered repository supplies such prose. That bounded
code-changing step receives each repository's effective engineering approach
and general Guidance, never cleanup-only Deslop guidance, and is skipped
entirely when empty. A reconciliation continuation then loads each repository's
Program skill and may update its non-technical Blueprint and affected Program
explanations from the complete actual change set. A distinct Deslop continuation
loads and applies each repository's `genesis-deslop` skill, general Guidance,
effective cleanup-only Deslop guidance, engineering approach, and applicable
technology skill catalog. Both continuations explicitly group changed paths and
guidance by repository. The Deslop response is the concise, self-contained
user-facing completion for the original request.

Genesis refreshes both derived City projections after reconciliation and after
Deslop. Changed paths bound where cleanup may occur but never authorize another
implementation: Deslop may reorganize behavior already present, while newly
discovered defects, missing behavior, contract mismatches, and test gaps remain
unchanged and are reported as follow-up findings. Genesis, Agent Skill, Codex
configuration, and verification metadata do not themselves trigger the flow.
Persisted phases advance only through the fixed implementation, optional
Post-change, reconciliation, and Deslop order; the Stop after Deslop clears the
session coordination state rather than scheduling another model turn.

## Implementation map

- `recordCodexTurn()` — stores the coordinator baseline, preserves same-turn authority, and carries interrupted repository baselines into later unmarked turns.
- `readHookLocator()` and `writeHookLocator()` — connect authorization from another repository to the session coordinator's Git-local state.
- `authorizeCodexTurn()` — registers the current repository and marks the current turn as a user-requested implementation before project edits begin.
- `registeredRepositories()` and `changedRepositories()` — retain per-repository baselines and select only registered repositories changed since authorization.
- `completeCodexTurn()` — defers pending interrupted work during unmarked turns and advances authorized repository changes through optional Post-change, reconciliation, Deslop, and done phases.
- `discardCodexTurn()` — removes an unfinished session baseline when Codex closes it.
- `postChangeContinuation()` — combines all effective per-repository Post-change prose into one code-changing turn with general Stack Guidance.
- `reconciliationContinuation()` — groups changed paths and explanation guidance for every affected repository.
- `deslopContinuation()` — groups every affected repository's cleanup skill entrypoint, optional Guidance, Deslop guidance, technology-skill enrichment, and the final user-facing response contract.
