# Check project structure and evidence

Reports mechanically observable Genesis state without claiming that prose and
software are semantically correct.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/check.js`
- `src/index/engineering.js`
- `src/index/program.js`
- `src/index/project-state.js`
- `src/index/stack-preflight.js`
- `src/index/agent-skills.js`

## Public contract

`check()` reports Blueprint, engineering approach, and Stack validity, Program structural state,
selected Agent Skill state, declared environment-input presence, and
verification evidence as current, stale, missing, invalid, or unconfigured.
It also reports whether consumer-owned Stack sections compose unambiguously,
without validating their private schemas.
Optional missing or stale material requires attention; malformed required
structure is invalid.

## Implementation map

- `inspectProgram()` — validates operation-module shape and cited source existence.
- `inspectProjectSkills()` — validates selected project skill structure and ownership state.
- `inspectVerification()` — compares recorded evidence with current code and Stack.
- `invalidResult()` — returns a bounded structural diagnostic for early failures.
