# Check project structure and evidence

Reports mechanically observable Genesis state without claiming that prose and
software are semantically correct.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/check.js`
- `src/index/program.js`
- `src/index/project-state.js`
- `src/index/stack-preflight.js`

## Public contract

`check()` reports Blueprint and Stack validity, Program structural state,
declared environment-input presence, and verification evidence as current,
stale, missing, invalid, or unconfigured. Optional missing or stale material
requires attention; malformed required structure is invalid.

## Implementation map

- `inspectProgram()` — validates operation-module shape and cited source existence.
- `inspectVerification()` — compares recorded evidence with current code and Stack.
- `invalidResult()` — returns a bounded structural diagnostic for early failures.
