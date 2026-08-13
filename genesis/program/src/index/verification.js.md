# Explicit verification

Source: `src/index/verification.js`
Subsystem: `src/index`

Runs the checks declared by the selected Stack only when a person or host asks
for verification.

## Public contract

`verifyProject()` first reports missing Stack-declared environment inputs, then
runs each verification command directly without a shell. A complete successful
run records the exact code hash, Stack hash, and command list. A failed run
clears prior passing evidence and returns the concrete diagnostic.
