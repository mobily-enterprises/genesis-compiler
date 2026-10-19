# List Stack components

Lists technology-guidance components from explicitly supplied or
project-recorded Stack packages. The naked CLI also uses an explicitly
installed first-party catalog to bootstrap an unconfigured project.

## Sources

- `src/index.js`
- `src/cli.js`
- Main: `src/index/stack-catalog.js`
- `src/index/stack-piece.js`
- `packages/genesis-stack/stacks/pieces/jskit.md`
- `packages/genesis-stack/stacks/pieces/vue.md`
- `packages/genesis-stack/stacks/pieces/nodejs.md`
- `packages/genesis-stack/stacks/pieces/laravel.md`

## Public contract

`listStackPieces()` returns each installed component's id, description,
optional Guidance, dependencies, conflicts, optional Agent Skill directory,
declared resources and structural indexers. The CLI renders the same catalog
through `genesis stack list`. Before the first selection, the CLI reads the
explicitly installed first-party catalog if available; it does not scan npm or
hard-code component ids. Consumer-owned sections remain opaque and are not
projected as operation-specific fields.
Curated framework pieces carry bounded authoritative documentation entry points
in their ordinary Description and Guidance prose without requiring a generic
technology Skill.
JSKIT also proposes an opaque `Resource estimates` section for its app output
and preparation. Node and Vue provide adoption guidance without another competing
section. The consumer owns memory grammar and policy; Genesis continues to return
only static text and its normal composition diagnostics.
Each package-ecosystem language piece, and Laravel, separately proposes a
default-only `Connected development` section (Node `npm`, PHP and Laravel
`composer`, Python `pip`, Ruby `bundler`, Go `gomod`, Rust `cargo`, Java
`maven`, Kotlin `gradle`, C# `nuget`); C/C++ and shell propose none. Vibe64
owns these defaults and the distinction between inspectable metadata and a
complete executable recipe; Genesis does not interpret either. Existing project
sections win. A current-format project missing this newly proposed section must
explicitly reconcile its selected Stack rather than inherit a runtime default.

## Implementation map

- `readStackCatalog()` — loads and validates explicitly selected npm Stack packages.
- `installedFirstPartyStackPackages()` — exposes the one optional first-party bootstrap catalog only when installed.
- `parseStackPieceSource()` — interprets the concise component Markdown format.
- `parseStackEnvironmentFileLines()` — validates optional host projection declarations.
- `opaqueStackSections()` — preserves every non-Genesis section for its consumer.
