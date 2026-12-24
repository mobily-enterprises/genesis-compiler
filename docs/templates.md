# Project opening and templates

The official JSKIT choices are **Basic app**, **App with no users, but a database**,
**App with users** and **Accounts hub**, each a folder of the `main` branch of the
JSKIT seed repository: Basic is `jskit/public` (folder `public`), Database is
`jskit/database` (folder `database`), adding MySQL without login, Accounts is
`jskit/accounts` (folder `accounts`), and Accounts hub is `jskit/accounts-hub`
(folder `accounts-hub`), an OpenID Connect hub that gives an owner's other apps
one sign-in. These are
complete starter projects with ready tests; importing source still runs no
setup commands.

Django, Rails, Spring Boot, Express and Next.js each also have one official **Basic app**: `django/basic`,
`rails/basic`, `spring-boot/basic`, `express/basic` and `nextjs/basic`. Each is
the `basic` branch of its `vibe64-dev/seed-<technology>` repository and stores
notes from one form: SQLite for Django, Rails, Express and Next.js, and
MySQL/MariaDB for Spring Boot. Only the Rails starter has sign-in, with a seeded
development account. The catalogue lists JSKIT first, then the frameworks.

`genesis init` installs the portable Genesis documents, workflow skills, and
agent integration in an ordinary Git repository. It preserves existing source.
Initialization is a decision to use Genesis; it is not evidence that an existing
application has been described or that an application has been created.

`genesis inspect project --json` is a read-only opening inspection shared by
the CLI, session guidance, and hosts:

The diagnostics list reports each identical failure once, even when separate
inspectors encounter it. Distinct failures remain available for repair.

| State | Evidence | Next step |
| --- | --- | --- |
| `new` | No content beyond known bootstrap files | Choose a template or create through conversation |
| `adoption` | Existing content with no Genesis, or initialized documents that still lack product/Stack description | Ask what the project does and what should run; work backwards from existing code into its documents |
| `ready` | Current format, valid core declarations and any present Program, existing source, product and Stack description | Continue ordinary work |
| `attention` | Unversioned/old/invalid/newer Genesis, malformed declarations, or broken Program source references | Use the specific diagnostic and `nextAction` for migration, repair, or a compiler update |

`genesis/version` is the format sentinel. Existing Genesis documents without it
are an unversioned migration case, never an empty project. The supported format
is independent of the npm package version. A Stack description can use selected
components or authored project contracts when no catalogue technology matches.

The exact bootstrap allowlist is `GENESIS_BOOTSTRAP_PATHS` in
`src/index/project-inspection.js`: the core Markdown documents (Blueprint,
subsystems, Stack, collaboration and engineering) and version, the derived
Cities and call web, Genesis's Codex, Claude Code and OpenCode integration
files, its managed skills manifest, and each core Genesis skill
(`CORE_SKILL_NAMES`) with its files and relative Claude discovery link. Whole `.agents/`, `.codex/`, or `genesis/` directories are not
exempt. A README, `.gitignore`, application manifest, unfamiliar source file, or
custom agent tool counts as existing content, except a `.gitignore` containing
only lines Genesis writes (its derived-artifact lines and the managed-copies
block). Ignored files also count, except
installed `node_modules` dependencies. Source recognition does not depend on a
language detector or an AI model.

OpenCode's ignored plugin-install metadata also leaves a blank project eligible:
its exact generated `.opencode/.gitignore`, plugin-only package manifest and
matching npm lockfile. These files are read, not deleted or repaired. Tracked or
customized manifests and other OpenCode files still count as existing content.

Opening a session does not run verification, rebuild the source index, install
dependencies, prepare a database, or start the application. The inspection is
repeated as a small read when opening/resuming a session and when a host refreshes
its setup view. There is no persistent “ready” flag that can misclassify a later
Git import. Program source references are structural evidence; prose accuracy
still requires review against the implementation during relevant work.

## Choose a starter

Install the optional catalogue alongside the compiler:

```sh
npm install --global genesis-compiler genesis-stack
git init
genesis init
genesis templates list
genesis templates apply official:jskit/public
```

The first-party JSKIT repository is
the [JSKIT seed repository](https://github.com/vibe64-dev/seed-jskit), whose `main` branch holds each starter in a folder. `public` supplies
an adaptive public app; `accounts` adds local accounts, private Home and MySQL;
`accounts-hub` is an OpenID Connect hub for one sign-in across apps.
The framework starters live in `seed-django`, `seed-rails`, `seed-spring-boot`,
`seed-express` and `seed-nextjs`, each on its `basic` branch. Each branch is a complete, current Genesis project with actual application
source, dependency lockfile, setup/run contracts and focused checks.

Applying fetches the explicitly named branch once, resolves its commit and reads
its ordinary Git blobs into a temporary project. Both scratch repositories, the
fetched source and the prepared project, live inside the destination's Git-local
`genesis-template.lock` directory (`git rev-parse --git-path genesis-template.lock`),
never in the system temporary directory or the work tree. Every Git command
therefore runs inside the destination repository, which hosts that confine Git
to the project accept, and the scratch is removed with the lock when the
operation succeeds or fails. A linked worktree keeps its lock and scratch in its
own private Git directory. Genesis rejects arbitrary links,
submodules, unsafe paths, dependencies and private dotenv files in the template.
The only link exception is the exact generated Claude skill discovery link
`.claude/skills/<name>` → `../../.agents/skills/<name>`. Incoming discovery links
are omitted and regenerated from the canonical skill directories by initialization.
Existing exact generated links are preserved and checked again before copying;
links with another target remain rejected. A bare destination receives the same
generated links without following links supplied by a template.
It validates the prepared project before changing the destination. A project
lock serializes competing imports; the source and authored bootstrap files are
checked again immediately before the copy. An ordinary copy failure rolls back
written files. `SIGINT` and `SIGTERM` let the CLI finish that cleanup. If a process
is forcibly killed, inspect any partial work and the Git-local
`genesis-template.lock` before removing the abandoned lock, and the scratch inside
it, and retrying; Genesis never treats partial application code as an empty
destination.

The destination keeps its Git history, remotes, branch, meaningful Blueprint,
collaboration/engineering choices, and authored Stack operation sections.
An empty bootstrap subsystem map yields to the starter's authored map, keeping
the imported Program connected to its source. A nonempty destination map remains
authored project context; incompatible declarations fail validation before copying.
Template Stack components/packages are combined with existing selections;
existing complete operation sections take precedence. When the starter's Stack
predates a section its selected components now propose, Genesis adopts the
current proposal, as `genesis migrate` would, so a new project never starts with
pending proposals. A section whose proposals compete still fails validation
before copying. No dependency command,
database command, agent, or Git commit runs during import. The result reports
the resolved source repository, branch, folder (when the template names one) and commit; no provenance ledger is
written to the project. Review the ordinary diff and commit it, or save it through the host.

The application declares its actual operations in `genesis/stack.md`. CLI users
provide the declared runtimes and resources and execute those commands themselves
or with their agent. A host can provide runtimes, resource bindings, workspace
preparation and preview routing through its own facilities.

## Supply catalogues

A catalogue repository has `genesis.templates.json` at its branch root:

```json
{
  "schemaVersion": 1,
  "templates": [{
    "id": "jskit/public",
    "technology": "jskit",
    "name": "Company JSKIT app",
    "description": "The company's public application starter.",
    "repository": "https://github.com/example/seed-jskit.git",
    "branch": "public"
  }]
}
```

A template can also name a `"folder"` of its branch, such as `"folder":
"accounts"`, so one repository and branch can hold several starters, each in a
folder of its own. Only that folder's files are read, checked and copied, and
they land at the project's root: the other starters beside it never arrive. A
folder is a relative path of plain names (no `.`, `..` or `.git`), and one with
no files on the branch is refused before anything is copied. The result's
source names the folder too.

Add explicit sources to either command, repeating the option for more sources:

```sh
genesis templates list --template-source company=https://github.com/example/starters.git#main
genesis templates apply company:jskit/public --template-source company=https://github.com/example/starters.git#main
```

Repositories use HTTPS; explicit local absolute paths are also accepted for
offline use and testing. The catalogue's technology matches a selected Stack
component in its template. Skills do not trigger template selection: one complete
template may select several components such as JSKIT, Node and MySQL.

An installed Stack package may ship the same file and declare
`"genesis": { "templates": { "namespace": "company", "path": "genesis.templates.json" } }`
in its package.json, alongside `stackPieces`. Project-recorded Stack packages
and explicit `--stack-package` packages contribute their catalogue data, each
read from where its Stack pieces are: beside Genesis first, so the official
catalogue is always the running Genesis's own.
Namespaces must be unique. Competing providers remain separate choices, such as
`official:jskit/public` and `company:jskit/public`. An ambiguous unqualified ID
is rejected; source order never chooses a winner.

The JavaScript API exposes `inspectProject`, `listTemplates`, and `applyTemplate`.
Catalogue options accept `stackPackages` and `templateSources`; explicit source
records contain `namespace`, `repository`, and `branch`. Hosts configure those
sources themselves and accept only a selected template ID from their browser.
