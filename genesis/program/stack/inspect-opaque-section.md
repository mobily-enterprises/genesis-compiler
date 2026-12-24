# Inspect an opaque Stack section

Returns exact consumer-owned Stack data without teaching Genesis what that
data means.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
- `src/index/stack.js`
- `src/index/stack-piece.js`
- `src/index/stack-section.js`
- Main: `src/index/stack-section-inspection.js`
- `src/index/git.js`

## Public contract

`inspectStackSection()` and `genesis inspect section <name>` return one exact
project-owned section with its source, lines, content hash,
Stack hash, and diagnostics (empty for a project section; an undecided
competing section is unconfigured and carries its
`STACK_SECTION_DECISION_PENDING` decision, quoting each proposal). A Genesis-owned name (`Components`, `Stack packages`,
`Resources`, `Environment defaults`, `Environment files`, `Verification`) is
refused with `STACK_SECTION_INVALID`, never reported unconfigured. Genesis treats the body as an
opaque value. The consumer that chose the section name owns its schema,
validation, execution, and evidence of success.

`inspectStackSections({ names, ...options })` returns an ordered array of the
same section projections from one fresh Stack read and one root discovery.
Names must be distinct and nonempty. Missing sections remain unconfigured,
and every result shares the same Stack hash. A later call rereads current files.

The library accepts `rootMode: "directory"` with an explicit absolute
`projectRoot` for read-only source snapshots without Git metadata. It reads the
exact directory through the same Stack parser, catalogue and projection; it
does not discover a containing repository or run any declared operation. The
default `rootMode: "repository"` and CLI retain Git discovery and ownership
checks. Unknown modes and missing, relative or non-directory snapshot roots
fail explicitly; there is no fallback after repository discovery fails.
Environment and project-format inspection share this root resolution and
accept the same `rootMode`, so a host that already knows the root can inspect
all three without starting Git.

During selection, an existing project section wins; otherwise a proposal
supersedes those of selected components it transitively requires, and exactly
one remaining proposal may be materialized. Remaining competing proposals are
never merged: selection leaves the section for the project to decide, and
inspection reports it unconfigured with that pending decision until it is
authored; the rest of the Stack stays readable. Ordinary inspection never falls back to the
catalog, and an absent section is honestly unconfigured.

## Implementation map

- `opaqueStackSections()` — separates consumer sections from Genesis-owned Stack grammar without parsing their bodies.
- `composeStackSections()` — applies project precedence, requirement precedence, and generic ambiguity diagnostics by exact section name.
- `inspectProjectStackSection()` — emits the stable `genesis.stack-section.v1` projection.
- `inspectProjectStackSections()` — reads related sections together through that same owner.
- `inspectionRoot()` — resolves the repository or explicit directory root shared with environment and format inspection.
