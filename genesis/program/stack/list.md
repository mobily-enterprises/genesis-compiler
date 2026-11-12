# List Stack components

Lists technology-guidance components from explicitly supplied or
project-recorded Stack packages. The naked CLI also uses an explicitly
installed first-party catalog to bootstrap an unconfigured project.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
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
`maven`, Kotlin `gradle`, C# `nuget`); C/C++ and shell propose none. The
consuming host owns these defaults and the distinction between inspectable
metadata and a complete executable recipe; Genesis does not interpret either.
Existing project sections win. A current-format project missing this newly
proposed section keeps reading its Stack; the proposal stays pending until the
project explicitly reconciles its selected Stack, never a runtime default.
Piece prose stays host-neutral: it names opaque sections as host-owned without
explaining any host's grammar. Technology run conventions live in ordinary
Guidance: JSKIT's test-database identities and incremental browser-test
startup, and its production mode (`NODE_ENV=production`), which its proposed
`Deployment` sets on the Serve step only because JSKIT never sets it and
installation must keep build tools, with `AUTH_LOCAL_SESSION_SECRET` listed as a
generated secret so its production value is never committed; Laravel's environment-supplied `APP_KEY`, migration in its proposed
Workspace setup, production deployment order and loopback-proxy trust; Node
and Vite binding to a supplied host and port behind a proxy; and a short
web-process rule for each package-ecosystem language. Laravel also proposes an
opaque `Deployment` section in that order, serving through `php artisan serve`
on the host-supplied `HOST` and `PORT`; existing Laravel projects receive it as
a pending proposal. Node and Vue propose no run section: a generic Node project
has no reliable development command, and a Vue proposal would compete with the
framework that owns the process. Changed proposal bodies reach only new
selections: an established JSKIT project keeps its own `Deployment` until it
adds production mode or the generated secret itself, as its Adoption guidance says.
Proposed Workspace setup steps that install dependencies or prepare a database
name the files their command reads after `from`; steps whose reads are
open-ended name none. `packages/genesis-stack/test/package.test.js` holds every
piece's declarations in one table.

## Implementation map

- `readStackCatalog()` — loads and validates explicitly selected npm Stack packages.
- `installedFirstPartyStackPackages()` — exposes the one optional first-party bootstrap catalog only when installed.
- `parseStackPieceSource()` — interprets the concise component Markdown format.
- `parseStackEnvironmentFileLines()` — validates optional host projection declarations.
- `opaqueStackSections()` — preserves every non-Genesis section for its consumer.
