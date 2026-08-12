# Stack-piece Deslop authority

Every package-owned Stack piece must contain one non-empty `## Deslop` section
in canonical order after `## Development` and before `## Semantic defaults`.
The section describes technology-specific ways to simplify Program-owned
Machine source without changing accepted product meaning or public
architecture.

A piece with no additional technology rules must say:

```markdown
## Deslop

- Nothing beyond the universal policy.
```

Useful guidance names established technology facilities that generated code
should prefer, duplication or accidental abstractions common to that stack,
and framework-managed files or lifecycle mechanisms that must remain
protected. It must not restate lint commands, prescribe product behavior,
weaken the universal policy, introduce quality scores, or authorize edits to
Blueprint, Program, Stack, tests, locks, generated projections, or substrate.

The project `genesis/stack.md` contains only the compact component ledger and
the existing narrow Project-owned Machine facts. It cannot contain a Project
Deslop override. Genesis resolves Deslop guidance from the installed component
manifests, selects only components applicable to an affected execution
environment, and adds the universal `genesis-deslop@1` policy.

Deslop is a mandatory phase of the Machine operation, not a command that a
developer or integration must remember to run. After realization,
synchronization/compilation, conversion, rebind, or a source-rewriting module
move has constructed or reconciled its private Machine candidate, Genesis runs
one schema-constrained `DESLOP_MACHINE` role before deterministic validation
and acceptance. A Machine assessment triggered by modified owned bytes follows
the same rule. If the operation has no existing Program-owned source to inspect,
the controller records `not-applicable` and starts no quality turn.

The module role receives the exact existing primary and source-like auxiliary
paths owned by the affected Program modules as its write set. It may inspect nearby
candidate source as read-only evidence, but may not edit Blueprint, Program,
Stack, tests, native manifests, locks, generated projections, or shared
substrate. The controller compares the
complete before/after file state, rejects an unreported or out-of-scope write,
and requires every changed file to be justified by a concrete finding. Correct
code can complete with no findings and no changes; the policy does not require
churn.

A substrate strategy may separately opt its `container` kind into shared-source
quality by declaring `editableSharedKinds: ['container']` in its installed
strategy implementation. The absence of that declaration is fail-closed. A
`ledger` or `projection` kind can never be opted in. Genesis treats every
source-like eligible container in the strategy's exact inventory as one coarse
shared Machine unit: it performs a complete-Program semantic assessment first,
then a distinct shared-only Deslop pass. Both roles receive only the relevant
substrate owner's component/dependency policy closure and never receive the
Blueprint. This capability belongs to strategy code because that code proves
the inventory and transition; it is not a project-level Stack override.

A stack piece should therefore describe stack-specific quality decisions, not
orchestration. Do not tell the role when to run, how to discover changed files,
how to install its result, or how to bypass verification. Genesis owns that
order mechanically. A single Machine operation may publish its construction
and Deslop model runs sequentially, but only one exact run/turn is active and
steerable at a time.

The resolved in-memory Stack context exposes:

```js
{
  deslop: {
    schemaVersion: 1,
    universal: { id, contentHash, content },
    components: [{ component, contentHash, content }]
  }
}
```

The generated `.genesis/stack.json` schema version 8 records only the
identities and content hashes. The prose remains package authority rather than
copied project state. The applicable module Deslop authority participates in
each Machine module's v5 Program revision, so changing one component's rules
makes only modules using that component outdated. Shared quality has its own
receipt and policy hash; changing the substrate owner's applicable policy makes
the one shared unit outdated without broadening any Program module's write set.
