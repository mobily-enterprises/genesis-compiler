# Reconcile and simplify a completed Codex turn

Automatically gives completed code-changing Codex work bounded optional
post-change, explanation, cleanup, and final-summary turns without starting
another agent process.

## Sources

- `src/cli.js`
- `src/index/codex-hooks.js`
- `src/index/code-index.js`
- `src/index/engineering.js`
- `src/index/stack.js`
- `prompts/reconcile.txt`
- `prompts/deslop.txt`
- `prompts/final-summary.txt`
- `skills/genesis-deslop/SKILL.md`

## Public contract

The hooks installed by `genesis init` record the Git-visible project state when
a user prompt begins. When the turn stops, unchanged turns finish normally.
Changed turns first receive one composed Post-change continuation when the
selected Stack supplies any such prose. That bounded code-changing step receives
the effective engineering approach and general Guidance, never cleanup-only
Deslop guidance, and is skipped
entirely when empty. A reconciliation continuation then may update the
non-technical Blueprint and affected Program explanations from the complete
actual change set. A distinct Deslop continuation contains the
`genesis-deslop` skill entrypoint, general Guidance, effective cleanup-only
Deslop guidance, the same engineering approach, and applicable technology skill catalog. Genesis refreshes
both derived City projections after reconciliation and after Deslop. Changed
paths bound where cleanup may occur but never authorize another implementation:
Deslop may reorganize behavior already present, while newly discovered defects,
missing behavior, contract mismatches, and test gaps remain unchanged and are
reported as follow-up findings. One final context-only continuation asks for a
concise user-facing account and explicitly forbids repository inspection,
tools, commands, tests, and edits. Genesis, Agent Skill, Codex configuration,
and verification metadata do not themselves trigger the flow. Persisted phases
advance only through this fixed order, and the Stop after the summary always
ends rather than recursively scheduling work.

## Implementation map

- `recordCodexTurn()` — stores a small per-session baseline below Git metadata.
- `completeCodexTurn()` — advances the bounded implementation, optional Post-change, reconciliation, Deslop, summary, and done phases.
- `discardCodexTurn()` — removes an unfinished session baseline when Codex closes it.
- `postChangeContinuation()` — combines all effective Post-change prose into one code-changing turn with general Stack Guidance.
- `reconciliationContinuation()` — supplies changed paths, the explanation-only reconciliation contract, and optional general Stack Guidance.
- `deslopContinuation()` — combines the cleanup skill entrypoint with optional general Guidance, Deslop guidance, and technology-skill enrichment.
- `finalSummaryContinuation()` — supplies the context-only, no-tools user-summary contract.
