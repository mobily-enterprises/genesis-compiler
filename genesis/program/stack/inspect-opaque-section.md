# Inspect an opaque Stack section

Returns exact consumer-owned Stack data without teaching Genesis what that
data means.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/stack.js`
- `src/index/stack-piece.js`
- `src/index/stack-section.js`
- `src/index/stack-section-inspection.js`

## Public contract

`inspectStackSection()` and `genesis inspect section <name>` return one exact
project or selected-component section with its source, lines, content hash,
Stack hash, and generic composition diagnostics. Genesis treats the body as an
opaque value. The consumer that chose the section name owns its schema,
validation, execution, and evidence of success.

A project section replaces component defaults with the same name. Without a
project declaration, exactly one component may provide the section; competing
component declarations are blocked rather than merged. An absent section is
honestly unconfigured.

## Implementation map

- `opaqueStackSections()` — separates consumer sections from Genesis-owned Stack grammar without parsing their bodies.
- `composeStackSections()` — applies project precedence and generic ambiguity diagnostics by exact section name.
- `inspectProjectStackSection()` — emits the stable `genesis.stack-section.v1` projection.
