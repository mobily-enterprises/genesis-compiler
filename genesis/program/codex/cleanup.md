# Reconcile and simplify a completed Codex turn

Automatically gives completed code-changing Codex work separate explanation
and behavior-preserving cleanup turns without starting another agent process.

## Sources

- `src/cli.js`
- `src/index/codex-hooks.js`
- `src/index/stack.js`
- `prompts/reconcile.txt`
- `prompts/deslop.txt`

## Public contract

The hooks installed by `genesis init` record the Git-visible project state when
a user prompt begins. When the turn stops, unchanged turns finish normally.
Changed turns first receive a reconciliation continuation that may update the
non-technical Blueprint and affected Program explanations from the actual
changes. They then receive a distinct Deslop continuation containing the
default cleanup instructions and effective guidance from selected Stack
components, including matching project additions or overrides. Genesis, Codex
configuration, and verification metadata do not themselves trigger the flow.
A persisted four-phase sequence ends after Deslop and cannot recursively
schedule more work.

## Implementation map

- `recordCodexTurn()` — stores a small per-session baseline below Git metadata.
- `completeCodexTurn()` — advances the bounded implementation, reconciliation, Deslop, and done phases.
- `discardCodexTurn()` — removes an unfinished session baseline when Codex closes it.
- `reconciliationContinuation()` — supplies changed paths and the explanation-only reconciliation contract.
- `deslopContinuation()` — combines the default cleanup contract with optional Stack enrichment.
