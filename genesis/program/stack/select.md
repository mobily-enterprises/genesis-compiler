# Select Stack components

Records the technology guidance and checks that apply to the current project.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/stack.js`
- `src/index/stack-composition.js`
- `src/index/stack-environment-defaults.js`
- `src/index/stack-piece.js`
- `src/index/stack-section.js`
- `src/index/stack-verification.js`
- `src/index/agent-skills.js`
- `src/index/code-index.js`

## Public contract

`addStack()` selects requested components and their dependency closure in
`genesis/stack.md` without discarding project Verification, opaque
consumer-owned sections, or matching customization files.
Unknown, cyclic, or conflicting selections fail with a concrete diagnostic. The
CLI exposes the operation as `genesis stack add`. A matching
`genesis/stack/<component>.md` may add to or override only the selected
component's Description, Guidance, Adoption, Post-change, and Deslop prose.
Effective Post-change prose composes dependency-first in deterministic selected
Stack order for one optional consumer turn; it remains instructional prose and
does not change verification identity. Selection also synchronizes the complete
authoritative Agent Skill directories declared by selected pieces; unmanaged
and locally customized project skills are preserved. Selection also refreshes
both derived City files so newly selected structural indexers become available
immediately.

## Implementation map

- `resolveStackPieces()` — computes dependency closure and detects conflicts.
- `parseStackVerificationLines()` — validates shell-free Genesis Verification data.
- `composeStackEnvironmentDefaults()` — composes public integration constants and rejects conflicts.
- `composeStackSections()` — transports arbitrary consumer sections with project replacement and generic ambiguity diagnostics.
- `parseStackPieceCustomizationSource()` — reads the bounded Add and Override Markdown sections.
- `readStack()` — resolves and composes the stored selection, Verification, declarations, opaque extensions, and effective prose without hashing prose as evidence.
- `syncProjectSkills()` — updates only the selected skill copies Genesis owns.
- `buildProjectIndex()` — applies the selected indexer set to the derived City projections.
