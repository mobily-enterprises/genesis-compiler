# genesis-stack

The optional first-party technology catalog for `genesis-compiler`.

This one package contains the complete curated set of Genesis Stack pieces for
the supported languages, databases, UI libraries, and frameworks. It is kept
separate from the compiler so Genesis remains usable without any technology
catalog or framework dependency.

Install both packages when you want the curated catalog:

```bash
npm install --global genesis-compiler genesis-stack
```

Select from it explicitly the first time:

```bash
genesis stack list --stack-package genesis-stack
genesis stack add --stack-package genesis-stack cpp
genesis stack add --stack-package genesis-stack jskit jskit-mysql
```

Genesis records `genesis-stack` in `genesis/stack.md`, materializes the selected
pieces' missing operation proposals as project-owned contracts, and returns a
one-time preparation prompt. Later commands and other hosts resolve the same
catalog without another flag, while catalog upgrades cannot silently rewrite
the established project operations.

The package contains static Markdown declarations and a JSON starter catalogue,
and has no framework dependencies. Genesis reads its manifest and Stack pieces; it never imports or
executes catalog code. Framework pieces such as JSKIT and Vue link to their
authoritative documentation in ordinary Stack guidance. Each piece's
"Sanity checks with <stack>" guidance says how to apply Genesis's
stack-neutral sanity checks with that stack's own tools, such as its strict
loading mode, query-count assertion, query-side filters and parallel test
runner; it names a
framework default only where official documentation confirms it.
Each piece with a test runner adds "Test time limits with <stack>" guidance
that applies the guide's "Tests: time limits" section with that runner's own
settings: a per-test limit that stops a hang from outside the test where the
runner can, a per-file or whole-run bound, where measured exceptions are
recorded, the slowest tests printed every run, a report of each test's time to
compare with the last passing run, and browser tests that build their data
directly and start signed in; the jskit piece points at JSKIT's own runner.
Each framework piece's "Running on more than one server with <stack>" guidance
names the switches that apply the guide's section of that name (object
storage, a shared Redis, shared sessions, scheduled jobs that run once); the
language pieces point server processes at that section, and the database
pieces add what a second copy needs from them, SQLite saying it keeps an app on
one server. Each framework piece's "Environments with <stack>" guidance maps
the guide's "Environments" section onto that framework: where the environment
name lives (`APP_ENV`, Spring profiles, ASP.NET Core's own setting), how its
build mode stays separate, which test name its test runner sets, and how
staging's mail reaches test addresses, or the people it is for once the host
says real people use that staging copy;
the language pieces point deployed processes at that section.

Genesis still supports optional Agent Skills generically. A Stack piece from
any resolvable package may declare one when selecting that piece should install
that skill. Documentation alone does not require a skill declaration or a
catalog dependency.

With Genesis 1.4 or newer, `genesis templates list` also lists the starters
in `genesis.templates.json`. The JSKIT ones come first, each a folder of
`main` in the [JSKIT seed repository](https://github.com/vibe64-dev/seed-jskit)
(reading folders needs genesis-compiler 1.10.49 or newer: an older one copies
every starter's folder): `official:jskit/public`, `official:jskit/database`,
`official:jskit/accounts` and `official:jskit/accounts-hub`.
Then each framework component has one Basic app, from the `basic` branch of its
`vibe64-dev/seed-<technology>` repository: `official:django/basic`,
`official:rails/basic`, `official:spring-boot/basic`, `official:express/basic`
and `official:nextjs/basic`. Apply one to an empty
Git/Genesis bootstrap project with `genesis templates apply <id>`. Template IDs
name complete applications; selecting a Skill never silently chooses a starter.

New curated technologies should normally contribute a piece to this catalog.
Do not add technology-specific knowledge or dependencies to
`genesis-compiler`, and do not create one catalog package per framework unless
the single-catalog model becomes genuinely unworkable.

The `sqlite` piece covers persistent filenames, transactions, migrations and
consistent backups. `laravel-sqlite` adds Laravel's `DB_DATABASE` filename
binding and `DB_CONNECTION=sqlite` default. Hosts own provisioning; applications
own schema changes and preservation of existing data during adoption.

The `redis` and `bucket` pieces cover Redis-compatible servers (live updates,
caches and other short-lived shared state) and S3-compatible object storage.
`jskit-redis` declares the `redis` resource JSKIT realtime reads as
`REALTIME_REDIS_URL`, and `jskit-bucket` the `files` bucket of JSKIT's
`runtime.storage`: `JSKIT_STORAGE_DRIVER` and the `JSKIT_STORAGE_S3_*`
settings, the endpoint allowed to stay empty for AWS. Neither proposes a
default; the environment supplies every value, and without a bucket's
settings a JSKIT app keeps its own default storage. Other frameworks declare
these resources in the project Stack, as the `redis` and `bucket` pieces show.

The `django`, `rails`, `spring-boot`, `express` and `nextjs` pieces require
their language piece, link the framework's official documentation, and propose
its conventional Workspace setup, Outputs, Verification and Deployment for
review during adoption. Their database integrations (`django-*` and `rails-*`
for PostgreSQL, MySQL and SQLite; `spring-boot-*` for PostgreSQL and MySQL)
bind the framework's own configuration names without a password default.
Express and Next.js have no framework ORM, so their applications declare
database Resources in the project Stack. `express` and `nextjs` conflict because
both propose how to run the same Node.js process. No starter templates exist for
these frameworks yet.

A proposed Workspace setup step that installs dependencies or prepares a
database names the files its command reads after `from` (manifests, lockfiles,
migration folders and database configuration), so the host may skip it while
those files are unchanged. A step whose reads are open-ended names none and
runs every time: a build, a virtual environment, Bundler's local configuration,
and Django's `migrate`, whose installed apps can bring migrations of their own.

## Resource-estimate proposals

JSKIT proposes a host's optional `Resource estimates` section for its concrete
`app` output and Workspace setup. The startup, running and preparation values
are initial planning estimates, not measured minima, reservations or memory
limits. The consuming host owns the grammar, admission, learned consumption
and owner settings; Genesis only materializes and transports the exact text.

Node and Vue contribute adoption guidance without competing section proposals.
Their estimates must not be added to JSKIT's for the same process tree. A
project's complete reviewed section wins; a catalog upgrade never rewrites it.
Projects with different output ids or commands must review the proposal during
preparation. A project can omit estimates and use its host's generic starting
policy. Neither the catalog nor the project stores host observations or limits.

## Connected package defaults

Each package-ecosystem language piece proposes a host's opaque
`Connected development` section containing only
`- Default package type: \`<type>\``:

| Piece | Default |
| --- | --- |
| `nodejs` | `npm` |
| `php` | `composer` |
| `python` | `pip` |
| `ruby` | `bundler` |
| `go` | `gomod` |
| `rust` | `cargo` |
| `java` | `maven` |
| `kotlin` | `gradle` |
| `csharp` | `nuget` |
| `laravel` | `composer` |

Laravel requires `php` and `nodejs`, so its proposal supersedes theirs; npm
front-end repositories can still declare an explicit `npm` type per connection.
`cpp` and `shell` propose no default: their connections use an explicit
`custom` type with a project script. Selecting several unrelated languages
leaves the section as a project decision: `genesis stack add` succeeds, reports
`STACK_SECTION_AMBIGUOUS` with each proposal, and the project authors one
section choosing its default.

A host can inspect this default without treating it as a prepared development
recipe; the consuming host owns the grammar. The project must add its real source-map, preparation and verification
declarations before connected development can run; no repositories or commands
are inferred from selecting a language. A project-owned section wins unchanged,
including an explicit different default.

For an existing current-format project whose selected catalog gains this
proposal, the Stack still reads normally and Genesis reports the missing
section as a pending proposal (`STACK_SECTION_PROPOSALS_PENDING`) until it is
adopted. Explicitly reconcile the already-selected Stack with
`genesis stack add <component>`, then review the materialized contract. Older project
formats use the normal `genesis migrate` workflow. Catalog updates never install
a hidden runtime default or rewrite an existing project section.
