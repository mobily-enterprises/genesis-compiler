# Reconcile and simplify a completed Codex turn

Automatically gives explicitly authorized, completed code-changing Codex work
bounded optional post-change, explanation, and cleanup turns without starting
another agent process.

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

The hooks installed by `genesis init` record the Git-visible project state when
a user prompt begins. Session guidance requires Codex to mark the turn before
editing only when the user requested implementation. Unmarked and unchanged
turns finish normally, so unrelated checkout changes cannot start follow-up
work for a question, explanation, review, or diagnosis-only request.

An authorized changed turn first receives one composed Post-change continuation
when the selected Stack supplies any such prose. That bounded code-changing
step receives the effective engineering approach and general Guidance, never
cleanup-only Deslop guidance, and is skipped entirely when empty. A
reconciliation continuation then may update the non-technical Blueprint and
affected Program explanations from the complete actual change set. A distinct
Deslop continuation contains the `genesis-deslop` skill entrypoint, general
Guidance, effective cleanup-only Deslop guidance, the same engineering approach,
and applicable technology skill catalog. Its response is the concise,
self-contained user-facing completion for the original request.

Genesis refreshes both derived City projections after reconciliation and after
Deslop. Changed paths bound where cleanup may occur but never authorize another
implementation: Deslop may reorganize behavior already present, while newly
discovered defects, missing behavior, contract mismatches, and test gaps remain
unchanged and are reported as follow-up findings. Genesis, Agent Skill, Codex
configuration, and verification metadata do not themselves trigger the flow.
Persisted phases advance only through the fixed implementation, optional
Post-change, reconciliation, and Deslop order; the Stop after Deslop clears the
sequence rather than scheduling another model turn.

## Implementation map

- `recordCodexTurn()` — stores a small per-session baseline below Git metadata.
- `authorizeCodexTurn()` — marks the current per-session turn as a user-requested implementation before project edits begin.
- `completeCodexTurn()` — ignores unmarked turns and advances authorized changes through optional Post-change, reconciliation, Deslop, and done phases.
- `discardCodexTurn()` — removes an unfinished session baseline when Codex closes it.
- `postChangeContinuation()` — combines all effective Post-change prose into one code-changing turn with general Stack Guidance.
- `reconciliationContinuation()` — supplies changed paths, the explanation-only reconciliation contract, and optional general Stack Guidance.
- `deslopContinuation()` — combines the cleanup skill entrypoint with optional general Guidance, Deslop guidance, technology-skill enrichment, and the final user-facing response contract.
