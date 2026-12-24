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
- `packages/genesis-stack/stacks/pieces/redis.md`
- `packages/genesis-stack/stacks/pieces/jskit-redis.md`
- `packages/genesis-stack/stacks/pieces/bucket.md`
- `packages/genesis-stack/stacks/pieces/jskit-bucket.md`

## Public contract

`listStackPieces()` returns each installed component's id, description,
optional Guidance, dependencies, conflicts, optional Agent Skill directory,
declared resources and structural indexers. Each piece gives its resources
twice: `resources`, their ids, and `resourceDeclarations`, each resource as
`stack add` writes it into a project, with its id, kind and environment
alternatives (the Env names each one binds, which may stay empty, which is
preferred) and any optional bindings. A host can therefore offer a resource of
a given kind, and name the Env names an application will receive, before
anything is selected. The CLI renders the same catalog through
`genesis stack list`, naming each piece's resources with their kinds. The
project whose recorded packages it reads is found as every project operation
finds it (`rootMode`); outside any Git worktree the given folder is read. Before
the first selection, the CLI reads the
explicitly installed first-party catalog if available; it does not scan npm or
hard-code component ids. Every Stack package, the first-party catalog included,
is read beside the running Genesis first, whatever copy a project installs; a
project's `node_modules` supplies only a package installed nowhere beside
Genesis, and Genesis's own source repository, and `genesis-stack`'s, read their
own copies first. Consumer-owned sections remain opaque and are not
projected as operation-specific fields.
Curated framework pieces carry bounded authoritative documentation entry points
in their ordinary Description and Guidance prose without requiring a generic
technology Skill.
The `redis` and `bucket` pieces are technology guidance for Redis-compatible
servers and S3-compatible object storage, and show how a project without a
framework integration declares such a resource itself. `jskit-redis` declares
JSKIT realtime's `redis` resource (`REALTIME_REDIS_URL`) and `jskit-bucket`
the `files` bucket of JSKIT's `runtime.storage` (`JSKIT_STORAGE_DRIVER` and the
`JSKIT_STORAGE_S3_*` settings, the endpoint allowed to stay empty). Neither
proposes an Environment default: the environment supplies every value, and
without a bucket's settings the application keeps its default storage.
JSKIT also proposes an opaque `Resource estimates` section for its `app` and
`test-app` outputs and preparation. Node and Vue provide adoption guidance without another competing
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
The prose of the Django, Express, Next.js, Rails and Spring Boot pieces and
their database integrations names no host: each one's own test refuses
`vibe64`, `preview` and `managed` there. A piece whose technology a host
connects, packages or previews may say what that host does and quote the
host-owned lines it proposes: each package-ecosystem language piece and
Laravel name Vibe64 as the host that performs its connected package type's
treatment and describe that treatment, which `package.test.js` requires;
Node and Python quote a publishing `## Packaging` declaration, and Next.js
and JSKIT a phone one; and JSKIT gives its `#### Preview identity` block and
the Vibe64 command that runs its browser suite against `test-app`. Technology run conventions live in ordinary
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
open-ended name none. A step that prepares the development database (its
migrations or seed data) is written `Prepare database`, so a staging host,
whose database comes from its own data and the Deployment's Migrate, leaves it
out. `packages/genesis-stack/test/package.test.js` holds every
piece's declarations in one table.

## Implementation map

- `readStackCatalog()` — loads and validates explicitly selected npm Stack packages; it reads every piece on each
  call and parses one again only when its text differs from the text it was parsed from, which it compares rather
  than hashes.
- `stackPackageDirectory()` — finds a Stack package beside the running Genesis first, and the project's copy only for one Genesis has none of.
- `installedFirstPartyStackPackages()` — exposes the one optional first-party bootstrap catalog only when installed.
- `parseStackPieceSource()` — interprets the concise component Markdown format.
- `parseStackEnvironmentFileLines()` — validates optional host projection declarations.
- `opaqueStackSections()` — preserves every non-Genesis section for its consumer.
