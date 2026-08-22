# List Stack components

Lists technology-guidance components from explicitly supplied or
project-recorded Stack packages.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/stack-catalog.js`
- `src/index/stack-piece.js`

## Public contract

`listStackPieces()` returns each installed component's id, description,
optional Guidance, dependencies, conflicts, optional Agent Skill directory,
declared resources and structural indexers. The CLI renders the same catalog
through `genesis stack list`. Consumer-owned sections remain opaque and are not
projected as operation-specific fields.

## Implementation map

- `readStackCatalog()` — loads and validates explicitly selected npm Stack packages.
- `parseStackPieceSource()` — interprets the concise component Markdown format.
- `parseStackEnvironmentFileLines()` — validates optional host projection declarations.
- `opaqueStackSections()` — preserves every non-Genesis section for its consumer.
