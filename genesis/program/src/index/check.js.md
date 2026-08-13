# Project inspection

Source: `src/index/check.js`
Subsystem: `src/index`

Combines Genesis's mechanical observations into one read-only project status.

## Public contract

`checkProject()` reports Blueprint and Stack validity, Program structural state,
declared environment-input presence, and verification-evidence state. Missing
or stale optional material produces attention rather than a semantic failure.
The result directs people to the review prompt for judgments about whether the
product intent, code, explanation, and tests actually make sense together.
