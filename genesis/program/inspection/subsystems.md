# Inspect authored subsystems

Connect architectural responsibilities to operations and declared data without
making a host infer ownership from source directories or database names.

## Sources

- `src/index/subsystems.js`
- `src/index/program.js`
- `src/index.js`
- `src/cli.js`

## Public contract

`inspectSubsystems({ projectRoot })` and `genesis inspect subsystems --json`
return the `genesis.subsystems.v0` declaration, status, normalized entries and
identity. A missing map is explicit and preserves existing Program access with unassigned
operations. The next implementation prompt asks the agent to author the map. Invalid grammar, duplicate ownership,
undeclared resources and invalid cross-subsystem data use fail with a diagnostic.
No database connection or application command is executed. Program inspection
checks that every declared operation exists and every module has one owner.
Responsibility descriptions and Program contracts retain their authored Markdown,
including paragraph breaks, list indentation, and code-block spacing, so hosts
can render them without reconstructing their structure.
