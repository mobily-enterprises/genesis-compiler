# Reconcile and simplify a completed Codex turn

Automatically gives completed code-changing Codex work separate explanation
and behavior-preserving cleanup turns without starting another agent process.

## Sources

- `src/cli.js`
- `src/index/codex-hooks.js`
- `src/index/code-index.js`
- `src/index/stack.js`
- `prompts/reconcile.txt`
- `prompts/deslop.txt`

## Public contract

The hooks installed by `genesis init` record the Git-visible project state when
a user prompt begins. When the turn stops, unchanged turns finish normally.
Changed turns first receive a reconciliation continuation that may update the
non-technical Blueprint and affected Program explanations from the actual
changes and effective general Guidance from selected Stack components. They then
receive a distinct Deslop continuation containing the `genesis-deslop` skill
entrypoint, the same general Guidance, effective cleanup-only Deslop guidance,
and applicable technology skill catalog. Genesis, Agent Skill,
Codex configuration, and verification metadata do not themselves trigger the
flow. A persisted four-phase sequence refreshes both derived City projections
after reconciliation and after Deslop without another model turn, then ends and
cannot recursively schedule more work.

## Implementation map

- `recordCodexTurn()` — stores a small per-session baseline below Git metadata.
- `completeCodexTurn()` — advances the bounded implementation, reconciliation, Deslop, and done phases.
- `discardCodexTurn()` — removes an unfinished session baseline when Codex closes it.
- `reconciliationContinuation()` — supplies changed paths, the explanation-only reconciliation contract, and optional general Stack Guidance.
- `deslopContinuation()` — combines the cleanup skill entrypoint with optional general Guidance, Deslop guidance, and technology-skill enrichment.
