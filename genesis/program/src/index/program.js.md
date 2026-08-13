# Program inspection

Source: `src/index/program.js`
Subsystem: `src/index`

Checks the small structural convention used by explanatory Program modules.

## Public contract

`inspectProgram()` reports Program as missing, valid, or structurally invalid.
Each module must mirror one existing source file, name its source directory as
its subsystem, and contain a public-contract section. Inspection does not judge
whether the prose is complete, current, or semantically correct.
