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
user prompt begins. Session guidance requires Codex to register every Git
repository immediately before its first edit only when the user requested
implementation. Registration is silent internal Genesis bookkeeping rather
than a request for user permission: successful registration is not announced
or included in progress or final summaries, while a failure is surfaced. The
authorization command confirms whether each repository was newly registered or
already registered and rejects a missing active implementation turn instead of
silently continuing.

The same session guidance makes Genesis command execution project-local. When
`genesis-compiler` is installed in the repository, agents use
`npm exec --no -- genesis <arguments>` so the pinned version runs without a
package fetch. Bare `genesis` is used only when that executable is already on
`PATH`; workflow instructions never install or update Genesis merely to run an
operation.

Authorization is turn-scoped. Each repository is registered once before its
first edit, not again during the same active turn, and is registered again for a
later user-requested code-changing turn. Repeated prompt submission within the
same active turn preserves its authorization and original repository baselines.
A later question, explanation, review, or diagnosis-only turn does not inherit
that authority and starts no follow-up work. When implementation is interrupted,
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
explanations from the completed implementation scope and any paths added by the
bounded Post-change step. A distinct Deslop continuation
loads and applies each repository's `genesis-deslop` skill, general Guidance,
effective cleanup-only Deslop guidance, engineering approach, and applicable
technology skill catalog. Both continuations explicitly group changed paths and
guidance by repository. The Deslop response is the concise, self-contained
user-facing completion for the original request.

Genesis refreshes both derived City projections after reconciliation and after
Deslop. Genesis freezes each repository's changed paths and their state when the
implementation completes. When Post-change runs, it receives its own baseline;
paths added during that bounded step join the frozen scope before reconciliation.
Files that appear later are ignored. If a frozen path changes before Deslop, it
is removed from the editable cleanup scope and listed separately for the agent
to report without editing. This guards phase-to-phase ownership without trying
to infer which process authored changes inside a phase.

Changed paths bound where cleanup may occur but never authorize another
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
- `registeredRepositories()` and `changedRepositories()` — retain per-repository baselines and select only registered repositories changed since the relevant implementation or Post-change baseline.
- `freezeChangedRepositories()` — records the owned paths and their content state at an implementation or Post-change boundary.
- `cleanupScopeRepositories()` — removes later-drifted owned paths from the editable Deslop scope while retaining them for an explicit report.
- `completeCodexTurn()` — defers pending interrupted work during unmarked turns and advances authorized repository changes through optional Post-change, reconciliation, Deslop, and done phases.
- `discardCodexTurn()` — removes an unfinished session baseline when Codex closes it.
- `postChangeContinuation()` — combines all effective per-repository Post-change prose into one code-changing turn with general Stack Guidance.
- `reconciliationContinuation()` — groups changed paths and explanation guidance for every affected repository.
- `deslopContinuation()` — groups every affected repository's cleanup skill entrypoint, optional Guidance, Deslop guidance, technology-skill enrichment, and the final user-facing response contract.
