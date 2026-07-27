# Genesis

## Quick overview

Commands that inspect or change a project run from inside its Git worktree.
Use `--project-root /path/to/project` to operate elsewhere. Help, `stack list`,
`author-prompt`, and `agent-prompt` require no project.

To create a new application, the smallest starting point is a product request:

```bash
git init
genesis stack init
# Add "Make a web app" beneath ## Provided in genesis/stack.md
genesis init
```

For this release, an otherwise unconstrained web application selects the
registered `web-application` recipe: JSKIT with MySQL. Genesis expands that
recipe through the ordinary dependency graph and mechanically composes
`nodejs`, `jskit`, `mysql`, and `jskit-mysql`; no AI writes or merges those
known pieces. Explicit control remains available through `genesis stack list`
and `genesis stack add <piece...>`.

`init` resolves bare intent, constructs the application with the stack's real
tools, verifies it,
converts it into Program, and installs the complete result only after it
passes. Use `genesis init --dry-run` to preserve a validated candidate without
installing it; when bare intent first requires stack composition, the dry run
reports that composition and stops before construction. Use
`genesis init --resume` to continue or install the current application run,
and `genesis init --abort` to discard that run.

To proactively expand a short or incomplete stack into durable commands,
environment declarations, and architecture guidance:

```bash
genesis stack add jskit-mysql   # deterministic built-in pieces + dependencies
genesis seed-stack jskit-mysql  # research/refine with a durable disposable lab
genesis seed-stack --resume     # continue interrupted research
genesis seed-stack --abort      # discard interrupted private research
genesis stack resolve
genesis stack resolve --dry-run
```

`stack add` is mechanical for known pieces. An unknown piece fails without
changing the stack and names the explicit `genesis seed-stack <piece>` command
that can research it and produce a reusable contribution proposal. When
`stack resolve` or a new `init` sees only Provided, it first matches registered
aliases and recipes. Ambiguous prose goes to a bounded selector that can return
ids only. A genuinely unknown named technology then enters the same durable
research workflow; known pieces still use the mechanical composer. Once
Components exist, `stack resolve` self-heals only installed component or
Project blocks and never reinterprets Provided. Dry runs validate without
installing.

To adopt existing source:

```bash
# One deliberately chosen, self-contained public module:
genesis import src/calculate-total.js          # preview
genesis import src/calculate-total.js --write  # install

# A partial or complete existing codebase:
genesis convert src/                           # create a reviewable plan
genesis convert src/ --write                   # apply that saved plan
genesis convert --resume                       # resume interrupted application
genesis convert --abort                        # discard an untouched unfinished run
```

For normal development:

```bash
# Inspect one established realization without invoking Codex or changing files:
genesis realization genesis/orders.md
genesis status genesis/orders.md

# Reconcile whichever side changed. A primary implementation path also works:
genesis sync genesis/orders.md
genesis sync src/orders.js

# Force Program-to-implementation direction:
genesis compile genesis/orders.md

# Move a Program identity without changing its selected architecture:
genesis move genesis/orders.md genesis/sales-orders.md

# Propose changing the architecture of one module, then install that exact plan:
genesis rebind genesis/orders.md --target server/orders.py --environment server
genesis rebind genesis/orders.md --target server/orders.py --environment server --write

# Remove an established module explicitly:
genesis remove genesis/obsolete.md          # preview
genesis remove genesis/obsolete.md --write  # install

# Synchronize all established modules affected by the Git diff:
genesis sync --changed

# Deterministically validate Program, ownership, references, and projections:
genesis check
```

`sync` accepts a neutral or compatibility Program file or its owned primary
implementation. One resolver maps that identity through its committed
realization to an execution environment, exact owned files, and an installed
target adapter. It identifies private auxiliaries and their owner, refuses
unowned source, selects the direction from the accepted checkpoint and current
changes, validates an isolated candidate, and installs only the reconciled
module. Ordinary synchronization never changes the environment, target,
language, transport, package system, or ownership architecture. It never
commits.

To give another AI the canonical development or Program-authoring rules:

```bash
genesis agent-prompt
genesis author-prompt
```

Add `--dry-run` to supported mutating commands to generate and validate without
installing Program or implementation. Conversion planning never changes
`genesis/stack.md`; if it discovers missing context, it returns the proposed
stack diff and requires an explicit `genesis stack resolve` before replanning.
Add `--json` for one machine-readable result or `--jsonl` for streamed progress
followed by the result.

Genesis keeps readable **Program source** synchronized with persistent
**managed implementation**.

Program is source code, not documentation or a feature specification. It owns
the intentional public symbols, public data flow, cross-module calls,
observable behavior, effects, meaningful failures, and important reasons.
Managed implementation owns private helpers, algorithms, file decomposition,
target-language mechanics, optimisations, styling, and compatible refinements.
Both sides are precious.

The architectural rule is deliberately strict:

> A public symbol belongs in Program only when it crosses a genuine external
> boundary or is intentionally used by at least two distinct production
> Program modules. This includes functions, classes, values, commands,
> components, documents, and public class methods. Tests do not count as
> consumers.

A single-consumer helper normally belongs to its consumer's private managed
implementation even when the old JavaScript exported it.

Genesis separates six ideas that concrete compilers often collapse:

- **Program identity** is the stable, technology-independent readable module,
  such as `genesis/catalog-service.md`.
- **Execution environment** is where the module runs, such as `browser`,
  `server`, `command-line`, or `vibe64-host`.
- **Public boundary** is how outside consumers use it, such as a library,
  service, command, component, document, or plugin.
- **Realization binding** records the exact current primary and auxiliary
  implementation files.
- **Target adapter** recognizes and validates the bound primary technology.
- **Distribution unit** is the native deliverable—an npm package, executable,
  browser bundle, container, library, wheel, firmware image, or similar
  artifact. Genesis currently leaves its mechanics in stack and native
  manifests because the implemented proofs need no second distribution
  authority.

Architecture chooses a realization during initialization, conversion, an
explicit move from compatibility naming, or `rebind`. Normal `sync` follows
that reviewed choice. Native manifests such as `package.json`,
`pyproject.toml`, `Cargo.toml`, Makefiles, and container files remain native
structured source; Genesis does not invent a universal package manifest.

## The files Genesis manages

A module might look like:

```text
genesis/stack.md                      # Architecture and technology context
genesis/types.md                      # Shared semantic public data shapes
genesis/orders.md                     # Stable readable Program identity
src/orders.js                         # Current primary implementation
src/orders/format.js                  # Private auxiliary implementation
config/order-policies.js              # Framework-fixed private auxiliary

.genesis/ownership/orders.md.json     # Authoritative realization binding
.genesis/index/orders.md.json         # Deterministic semantic projection
.genesis/index/realizations.json      # Generated reverse realization index
.genesis/stack.json                   # Generated stack projection
```

The version-three realization record explicitly binds the neutral identity:

```json
{
  "schemaVersion": 3,
  "programFile": "genesis/orders.md",
  "environment": "server",
  "boundary": "shared",
  "boundaryEvidence": [
    {
      "kind": "production-consumers",
      "source": "src/checkout.js",
      "symbols": ["placeOrder"],
      "reason": "The checkout module directly consumes the public order operation."
    },
    {
      "kind": "production-consumers",
      "source": "src/reorders.js",
      "symbols": ["placeOrder"],
      "reason": "The reorder module directly consumes the public order operation."
    }
  ],
  "files": [
    { "path": "src/orders.js", "role": "primary" },
    { "path": "src/orders/format.js", "role": "auxiliary" },
    { "path": "config/order-policies.js", "role": "auxiliary" }
  ]
}
```

Genesis does not infer this architecture repeatedly. It uses the reviewed
realization metadata. There is exactly one `primary`; every other precious
managed source path has role `auxiliary`. Exact framework-owned paths may sit
anywhere within the project. The manifest does not copy behavior, hashes,
private helper names, or Program prose.

The optional top-level `boundary` records why conversion retained the module.
A materialized boundary requires ordered `boundaryEvidence` naming the reviewed
source that
justifies it:

- `external` means the module is independently entered through a process,
  package, framework, component, document, deployment, or comparable public
  boundary. It does not need artificial Program callers to justify its
  existence.
- `shared` means multiple production Program modules intentionally consume the
  module. Its actual Uses edges still justify its public symbols.

Transport evidence can additionally pair a `transport-client` and
`transport-server` across execution environments. Both records name the same
resource and exact Program symbols. URLs, serialization, client libraries, and
route mechanics remain realization details.

Schema versions one and two remain readable and migrate deterministically when
an accepted operation materializes current metadata. Target-bound Program such
as `genesis/src/orders.js.md` also remains supported: in the absence of
metadata, removing the final `.md` is a compatibility shorthand. A neutral
Program never guesses; without version-three realization metadata it fails
with `REALIZATION_MISSING`.

The conventional auxiliary root is mechanical. For `src/orders.js`, it is
`src/orders/`, and Genesis places newly allocated private implementation there
by default. It is not a compulsory relocation boundary. When a framework,
generator, or reviewed project contract requires an existing private support
file to remain elsewhere, the same manifest records that exact path as an
`auxiliary`; no extra `fixed` flag or second metadata structure is needed.
An exact path named by a framework manifest, generator record, lifecycle
validator, authoritative framework document, or project test is part of that
contract. Conversion preserves it even when imports could technically be
rewritten to accommodate a tidier-looking move.

The manifest's exact paths are authoritative for reverse lookup, snapshots,
write boundaries, context assembly, validation, and checkpoints. The
conventional root remains an allocation namespace and an ambiguity guard for
unlisted files. A shared operation that genuinely deserves its own public
module instead gets its own primary implementation and Program file.

The two generated JSON trees have different roles:

- `.genesis/ownership/` is durable authoritative realization metadata. It is required
  for reverse lookup and should be version-controlled with Program and
  implementation.
- `.genesis/index/` contains deterministic schema-version-three semantic
  projections and `realizations.json`, the aggregate Program/path/environment
  reverse index used by the City and file manager. It is reproducible and may
  be ignored by Git; `genesis check` rematerializes it.

Exact owned paths are intentionally absent from Program Markdown and its
semantic projection. Program owns meaning; realization metadata owns private
file decomposition.

## Technology context

Every Genesis project supplies:

```text
genesis/stack.md
```

This is bounded compiler context, not a Program module and not a package
manifest. It tells the architecture and translation agents what kind of
application they are building and which technologies, libraries, conventions,
runtime constraints, or project-specific implementation rules are available.
It is not listed repeatedly under each module's `Uses`.

`genesis/stack.md` is one fluid authoritative file. Reusable catalog pieces
seed it, but Genesis never rebuilds it from those pieces and discards later
project learning. Git records its history.

The canonical form is:

```markdown
# Stack

## Components

- `nodejs` from `builtin:nodejs` at `sha256:...`
- `example-web` from `local:example-web` at `sha256:...`; requires `nodejs`

## Provided

- A browser application for managing customer orders.

## Execution environments

### `browser`

- Kind: `browser`.
- Components: `example-web`.
- May use: `server` via `transport`.
- Runs with browser platform APIs.

### `server`

- Kind: `server`.
- Components: `nodejs`, `example-web`.
- Runs in a Node.js server process.

## Environment

### `example-web`

- `PUBLIC_ORIGIN` identifies the public application origin.

### Project

- `TENANT_ID` is supplied by the controlling application.

## Seeding

### `nodejs`

- Use the project-selected package manager and retain its lockfile.

### `example-web`

- Use the framework's native application generator.

## Development

### `example-web`

#### Genesis structure

- Routed pages and executable package boundaries are Program primaries.
- Single-consumer framework helpers remain private implementation.

### Project

- Keep the generated administrative shell.

## Commands

### `nodejs`

- Prepare `dependencies`: `npm` `ci`

### `example-web`

- Develop `application`: `npm` `run` `dev`
- Verify `tests`: `npm` `test`

## Context

### Project

- [Interface conventions](project:docs/interface.md)
```

The peer sections have distinct authority:

- `Components` is a deterministic ledger of installed piece ids, origins,
  initial seed hashes, dependencies, and conflicts.
- `Provided` is immutable user intent.
- `Execution environments` gives each runtime a stable project-local identity,
  kind, applicable components and constraints, and permitted dependency
  directions. A dependency can be `in-process` only within one environment;
  cross-environment interaction must name an explicit mode such as
  `transport`.
- `Environment` names runtime inputs and meanings. It may state supplied
  non-secret values; secret values normally stay outside committed stack
  source.
- `Seeding` tells a fresh agent how to use real generators, scaffolders,
  package lifecycle tools, retained output, and safe construction checks.
- `Development` records durable realization and Genesis ownership rules.
- `Commands` is the only source for preparation, development, and bounded
  verification argv.
- `Context` explicitly selects retained manuals or implementation guidance.

Reusable facts live beneath the component that owns them. Facts unique to the
application live beneath `### Project`. This makes stack self-healing precise:
Genesis can improve a component or Project block without rewriting user intent
or losing track of where the original seed came from.

### Stack-piece contract

Built-in pieces live in `stacks/pieces/`. A piece is reusable input to
composition, not a second source of truth for an installed project:

```markdown
# Stack piece: example-web

## Description

A Node.js web application with a browser interface.

## Requires

- `nodejs`

## Conflicts

- `incompatible-runtime`

## Environment

- `PUBLIC_ORIGIN` identifies the public application origin.

## Execution environments

### `browser`

- Kind: `browser`.

## Seeding

- Use the native generator and inspect its retained output.

## Development

### Genesis structure

- Routed pages are public Program boundaries.

## Commands

- Develop `application`: `npm` `run` `dev`
- Verify `tests`: `npm` `test`
```

`Description`, `Requires`, `Seeding`, and `Development` are compulsory.
`Description` is one concise plain-text paragraph used by catalog tools.
`Conflicts`, `Environment`, `Execution environments`, and `Commands` are
optional. Requirement and conflict entries are backticked piece ids, or the
sole `- Nothing.` line. Other contribution content remains natural Markdown.
Composition nests ordinary contributions under their piece id and merges
execution-environment contributions by stable environment identity while
retaining component provenance.

The initial catalog contains `nodejs`, `mysql`, `jskit`, and `jskit-mysql`.
Dependencies are resolved recursively, cycles and installed conflicts block,
and canonical dependency order makes identical inputs produce byte-identical
stack output.

```bash
genesis stack add jskit-mysql
genesis stack add jskit-mysql --dry-run
```

Known pieces are composed mechanically without Codex. Adding a piece migrates a
legacy stack into the composed form, preserves Provided and prior project
facts, installs each dependency once, refreshes `.genesis/stack.json`
atomically, and converges on a repeated invocation.

### Researching and self-healing stack

```bash
genesis seed-stack jskit-mysql
genesis seed-stack an-unknown-runtime
genesis seed-stack --resume
genesis stack resolve
```

`seed-stack` is the deliberate research path. It copies the complete
Git-visible project into a private durable candidate, permits real native
generators and authoritative documentation, and confines experiments to a
disposable lab. Known components may be strengthened in place. An unknown id
must produce a valid `stack-proposals/<id>.md` piece; Genesis parses it,
resolves its dependencies, composes it mechanically, and preserves a reviewable
contribution proposal in the run record. Explicit `stack add` never escalates
to this path. Intent-first `stack resolve` and `init` use it only after a
validated selector identifies a genuinely unknown named technology.

The run, Codex session id, event evidence, proposals, attempts, and diagnostics
live under the repository's private Git metadata. If the process stops or a
candidate fails validation, `seed-stack --resume` continues the same research
workspace rather than discarding it. Only the validated stack and projection
are installed; the validated stack candidate remains privately reviewable and
lab files never enter the project.

With a bare Provided-only stack, `stack resolve` first performs architecture
selection. The exact request `Make a web app` is resolved mechanically to the
registered `web-application` recipe. Other unambiguous registered names are
matched before AI. When prose remains ambiguous, a read-only selector may
choose only registered recipe ids, registered piece ids, or canonical unknown
technology names; it cannot edit stack Markdown. Known selections are composed
mechanically. Unknown names enter durable research and yield validated local
piece proposals before composition.

Once Components are installed, `stack resolve` is the narrower ongoing
curator. It may refine only blocks for installed components or Project, and
cannot add, remove, reorder, or alter ledger provenance. Atomic compilation and
conversion invoke the same curator when they report
`STACK_CONTEXT_INCOMPLETE`. Conversion then replans against the enriched
contract instead of letting every file agent rediscover the framework.

Context entries use exactly:

```markdown
- [Human-readable label](project:path/from/project/root)
```

Paths are canonical from the project root and never use `../..`. Each must be
an existing regular UTF-8 file outside `genesis/`, `.genesis/`, `.git/`, and
`node_modules/`. Paths and labels are unique. Genesis accepts at most 32 files,
512 KiB per file, and 4 MiB combined. A reference supplies read-only
realization guidance; it creates no Program behavior, symbol, type, or Uses
edge.

Command entries are `Prepare`, `Develop`, or `Verify`. Every backticked token
after the colon is exactly one argv value; shell expressions, combined
arguments, and trailing prose are invalid. Initialization runs Prepare and
Verify commands in a disposable copy and exposes Develop commands to a
controller without starting them.

Genesis deterministically materializes:

```text
.genesis/stack.json
```

Legacy stacks retain projection schema 1. Composed stacks use schema 3 and add
only the structural component ledger, block locations, and validated execution
environment graph needed by tools, alongside command declarations and source
hashes. Runtime Environment values, Context contents, inferred meaning, and
secrets are never duplicated into the projection.

A new project may begin with plain prose such as `Make a web app` or `A web app
for tracking household jobs.` The current registered web recipe selects JSKIT
and MySQL. A project agent can instead add known pieces explicitly, seed an
unknown stack, or allow initialization to place app-specific discoveries under
Project. Provided meaning and supplied environment declarations remain
protected.

Keep implementation composition out of Program when it is not part of the
public module graph. Program can say that it saves a profile without naming
the private database SDK selected by stack. Actual calls between public Program
modules still belong in Uses and in the operation's data flow.

## Program source in brief

A small module looks like:

```markdown
# Order placement

Validates and stores one customer order.

## Boundary

`library`

## Uses

- [`saveOrder()`](@/order-store.md#saveorder)

## Provides

### `placeOrder()`

#### Parameters

* `order`: the [Order] submitted by the customer

#### What it does

1. It rejects `order` when any required field is absent.
2. It passes `order` to `saveOrder()` and waits for storage to finish.
3. Storage failures pass to the caller so that success is never reported for
   an unrecorded order.

#### Returns

The [Stored order] returned by `saveOrder()`.
```

Important structural rules:

- Every file has exactly one H1 title, `## Uses`, and `## Provides`.
- A neutral implementation-bound module also has exactly one `## Boundary`
  before Uses. Its value is one of `library`, `service`, `command`,
  `component`, `document`, or `plugin`. Compatibility target-bound
  modules may omit it while migrating.
- With no public dependency, the complete Uses body is exactly
  `- Nothing outside this file.`
- Project Uses link through `@/`, which resolves from `genesis/`.
- Shared complex types use `[Type name]` and resolve implicitly through
  `genesis/types.md`; types are not repeated in Uses.
- Every function, method, and command has exactly `#### Parameters`,
  `#### What it does`, and `#### Returns`, in that order.
- Program names outside-module public operations but never private helpers or
  same-module calls.

`genesis author-prompt` prints the complete canonical rules, including classes,
commands, values, components, and documents.

## Before running project commands

- Project-operating commands require a root inside a Git worktree. It may be
  the repository root or a nested subtree. `genesis init` also works
  immediately after `git init`, before the repository has its first commit.
  Help, `stack list`, `author-prompt`, and `agent-prompt` are project-free.
- Other than `stack init`, project-operating commands require
  `genesis/stack.md`. `init` accepts either plain supplied context, the legacy
  structured form, or the composed Components/Provided/Execution
  environments/Environment/Seeding/Development/Commands form.
  Plain or incomplete context can be strengthened with `seed-stack` or the
  central curator before normal writing operations.
  Atomic agents consume the current stack and only its explicitly referenced
  Context files as read-only compiler context.
- Paths may be absolute or relative to `--project-root`.
- A path outside the project root or a symlink in a selected Program,
  implementation, ownership, or generated-projection path is refused rather
  than followed.
- Commands that need translation require the `codex` executable. Deterministic
  commands such as `status` and `check` do not invoke it.
- From this package checkout, the CLI can be run as
  `node bin/genesis.js ...`. Once its package bin is linked or installed, use
  `genesis ...`.

Installed target adapters currently recognize `.js`, `.mjs`, `.py`, `.vue`,
and `.html` primaries. Compatibility Program suffixes are therefore `.js.md`,
`.mjs.md`, `.py.md`, `.vue.md`, and `.html.md`. An unknown unbound source type
is retained source, not an invalid language. A reviewed realization whose
primary has no installed adapter fails precisely with
`TARGET_ADAPTER_UNAVAILABLE`.

## How Genesis resolves a supplied file

For a neutral Program input such as:

```text
genesis/orders.md
```

Genesis requires the committed version-three realization and resolves:

```text
genesis/orders.md
    → environment: server
    → primary: src/orders.js
    → auxiliaries: exact reviewed paths
    → adapter: javascript
```

For compatibility input such as `genesis/src/orders.js.md`, committed metadata
still wins. Only when it is absent may Genesis derive `src/orders.js` by
removing the final `.md`. `genesis move` can migrate that identity to a neutral
path without changing the realization.

For an implementation input, Genesis reads every valid realization and builds
one deterministic reverse index from its exact file entries:

1. One `primary` claim selects that claim's Genesis module.
2. One `auxiliary` claim fails with
   `IMPLEMENTATION_OWNED_AS_AUXILIARY`, identifies the exact owner and
   manifest, and tells the caller to synchronize the owner.
3. Multiple claims fail with `OWNERSHIP_CONFLICT`.
4. A compatible exact Program counterpart with missing metadata is an
   incomplete established module whose realization may be materialized.
5. An exact fixed-path auxiliary outside the conventional root resolves through
   its manifest in exactly the same way as a conventional auxiliary.
6. An unclaimed file inside an established module's conventional auxiliary root
   is refused because its ownership is ambiguous.
7. Any other unowned implementation is refused by `sync` and `status`.

For example:

```bash
genesis sync src/orders/format.js
```

does not synchronize `format.js` separately. It reports that the file is
private implementation owned by:

```text
genesis/src/orders.js.md
```

and directs the caller to synchronize that Program module.

Genesis trusts reviewed realization metadata for established modules. It can detect
malformed manifests, missing files, and conflicting claims; it cannot deduce
human architectural intent from an incorrect but internally consistent
manifest. New architecture therefore enters the project only through explicit
single-file `import`, reviewed project `convert`, initialization, a
developer-authored Program plus realization, or explicit `rebind`.

## How Genesis decides which side changed

Without `--base`, Genesis compares the complete current module against the last
applicable private accepted checkpoint. If no checkpoint applies, it compares
against `HEAD`. With `--base <revision>`, that Git commit replaces the private
checkpoint completely.

The compared module contains:

```text
Program
realization and selected execution environment
primary implementation
every owned auxiliary
reachable Program dependencies and retained inputs
applicable stack component/environment context
explicit compilation hints and referenced Context files
tracked executable/non-executable mode
```

Genesis then selects:

- `CREATE_PROGRAM` when only implementation exists.
- `CREATE_IMPLEMENTATION` when only Program exists.
- `PROGRAM_TO_IMPLEMENTATION` when Program or a reachable dependency changed.
- `IMPLEMENTATION_TO_PROGRAM` when the primary or an auxiliary changed.
- `RECONCILE_BOTH` when both semantic and implementation state changed.
- `NO_CHANGE` when neither side changed.

The selected mode is the direction that must be examined, not a promise that
the named destination will be rewritten. For example, an
`IMPLEMENTATION_TO_PROGRAM` change that only improves a private algorithm or
CSS can be accepted with Program unchanged. Likewise, compatible changes
already present on both sides can reconcile without another textual edit.

A side that existed at the selected baseline and is now missing is treated as
an explicit deletion or rename, not as an instruction to recreate it.
Deletion and renaming are not inferred automatically.

## Which command should I use?

| Situation | Command |
| --- | --- |
| Create a new empty stack skeleton without AI | `genesis stack init` |
| List bundled technology pieces and their dependencies | `genesis stack list` |
| Mechanically install known stack pieces and dependencies | `genesis stack add <piece...>` |
| Research, test, and strengthen known or unknown stack pieces | `genesis seed-stack [piece...]` |
| Expand or refresh durable technology and conversion context | `genesis stack resolve` |
| Create the minimum application from a supplied `genesis/stack.md` | `genesis init` |
| Inspect a module's environment, exact files, and target adapter | `genesis realization <Program-or-owned-file>` |
| An established module may have changed on either side | `genesis sync <Program-or-primary>` |
| You only want to inspect the required direction | `genesis status <Program-or-primary>` |
| One closed unowned implementation file is intentionally a new public module | `genesis import <implementation>` and then `--write` |
| Program is authoritative for this operation | `genesis compile <Program>` |
| Rename a Program identity, including migration from compatibility naming | `genesis move <module> <new-Program-path>` |
| Change a module's environment, target technology, or physical binding | `genesis rebind <module> --target <path> [--environment <id>]`, review, then `--write` |
| Preview and explicitly remove an established module | `genesis remove <module>` and then `--write` |
| Synchronize established modules touched in the current Git diff | `genesis sync --changed` |
| Adopt a partial or legacy tree while preserving its implementation | `genesis convert`, review, then `genesis convert --write` |
| Discard an untouched unfinished conversion run | `genesis convert --abort` |
| Validate Program structure, graph, golden rule, ownership, and projections | `genesis check` |
| Give a project AI the canonical Program-writing rules | `genesis author-prompt` |
| Give a chatty project AI the complete Genesis development workflow | `genesis agent-prompt` |

## The normal development loop

Genesis is intentionally a low-level synchronizer, not the conversational
agent that interprets a feature request. A developer or controlling project AI
owns that conversation and obtains the canonical workflow with:

```bash
genesis agent-prompt
```

For an ordinary change, that agent:

1. Reads the relevant Program, `genesis/types.md`, `genesis/stack.md`, and
   managed implementation.
2. Edits Program first when the intended behavior, public data flow, public
   boundary, externally meaningful failure, or reason changes.
3. Edits `genesis/types.md` when a shared complex public shape changes.
4. Edits `genesis/stack.md` when a project-wide technology constraint or
   accepted realization choice changes.
5. Edits managed implementation first only when correcting or refining how
   already-correct Program meaning is realized.
6. Runs `genesis sync` for every affected established module. Genesis uses the
   accepted checkpoint to determine whether meaning flowed from Program,
   implementation, or both.
7. Runs `genesis check`, the stack's declared Verify commands, and any required
   browser or other behavioral verification.
8. Routes anything learned by verification back to the source that owns it,
   synchronizes again, and stops only when another synchronization converges.

Genesis never needs a conversational approval response in this loop. The
controller edits ordinary project files and invokes deterministic CLI
commands. `init` is the one built-in operation that constructs a native
working project from the stack and then assimilates that implementation into
Program. `convert` separately creates a saved adoption plan that a human or
controller reviews before invoking `convert --write`.

## Commands

### `genesis stack init`

Creates the minimal stack skeleton:

```markdown
# Stack

## Provided
```

It creates `genesis/` when necessary, invokes no AI, and never overwrites an
existing stack. Repeating it against the exact empty skeleton converges.
`--dry-run` reports the file without creating it. The empty Provided section is
intentionally not a valid generation request; the developer or controlling
agent must describe the application before adding pieces or initializing it.

---

### `genesis stack list`

Lists every bundled stack piece in stable id order with its description,
dependencies, and conflicts. It requires no project and invokes no AI:

```bash
genesis stack list
genesis stack list --json
```

Interactive output color-codes piece ids, dependencies, conflicts, and the
summary for quick scanning. Redirected output remains plain unless
`FORCE_COLOR` explicitly enables color; `NO_COLOR` disables it. `--json`
always remains free of ANSI presentation escapes.

---

### `genesis stack add <piece...>`

Composes one or more known catalog pieces and their dependency closure into the
project stack:

```bash
genesis stack add jskit-mysql
```

The operation is deterministic and never invokes Codex. It validates cycles
and conflicts, preserves existing component and Project blocks, migrates legacy
stack content, installs the stack and projection atomically, and converges when
repeated. If any requested piece is unknown, it fails with
`STACK_PIECE_UNKNOWN`, changes nothing, and identifies the explicit
`genesis seed-stack <piece>` command.

---

### `genesis seed-stack [piece...]`

Runs durable technology research:

```bash
genesis seed-stack jskit-mysql
genesis seed-stack unfamiliar-framework
genesis seed-stack --resume
genesis seed-stack --abort
```

The candidate may use shell, network, authoritative documentation, native
generators, package tools, and a disposable research lab. It may refine
installed component or Project blocks. Unknown technologies must produce
structurally valid local piece proposals, which Genesis composes mechanically
and preserves under the private run record for possible contribution to the
built-in catalog.

An interruption or rejected candidate retains its workspace, attempts,
diagnostics, evidence, proposals, and session identity. `--resume` accepts no
piece ids and continues that exact run. `--abort` also accepts no piece ids; it
explicitly discards that unfinished private run without changing the project.
A successful run installs only `genesis/stack.md` and
`.genesis/stack.json`; research output is never copied into the project.

---

### `genesis stack resolve`

Explicitly expands or refreshes the supplied technology context:

```bash
genesis stack resolve
```

There are two paths:

- With only Provided and no Components, it performs intent selection. The
  registered `web-application` default handles `Make a web app`
  deterministically. Registered aliases are matched before AI. Ambiguous prose
  goes to a read-only selector that can return ids only; a genuinely unknown
  concrete technology enters durable `seed-stack` research. Every selected
  known piece is composed mechanically, and this first resolution returns
  without running the ongoing curator.
- With installed Components or prior project decisions, it runs the ongoing
  curator described below. It never reselects architecture from Provided.

Unlike implicit self-healing, the curation path runs even when
`genesis/stack.md` is already structured. It uses one central persistent
curator with the bounded
Git-visible project, installed-tool evidence, explicit Context files, and
authoritative documentation. The curator has a hard budget of twelve shell or
web commands and may fetch each documentation artifact only once.
Its local evidence boundary is the selected project: it must not search parent
directories, sibling or unrelated checkouts, host/package-manager caches,
another Genesis installation, or dependencies outside that root. When the
project does not retain the needed manual, it uses installed tool help or
fetches authoritative documentation for the exact version recorded by this
project's lock or generator evidence.

It preserves Provided verbatim, the exact Components ledger, supplied
Environment entries, and Context references, and may change only
`genesis/stack.md`. It resolves:

- missing Environment declarations, never values or secrets
- concise durable component or Project guidance
- the smallest non-redundant Prepare, Develop, and Verify argv set
- a complete Genesis structure contract for public roots, private support
  families, native generators, exact framework-fixed paths, and retained output

Package scripts are evidence, not automatic verification commands. The curator
omits an umbrella script when it duplicates listed component checks or requires
unsupplied services, credentials, database introspection, browser installation,
or deployment infrastructure.
The installed target-adapter catalog is included in the curator capsule. The
curator never promises a direct Program counterpart for a target Genesis
cannot currently compile. During conversion, other source still requires an
explicit reviewed retained/final disposition or exact auxiliary ownership; it
is not called an invalid language.

Executable JavaScript or MJS configuration invoked by a framework or tool is a
Program primary. A fixed path controls placement; it does not make that
boundary private or final. A support file used only by that primary remains
private and may be recorded at its exact fixed path. When retained framework
or project evidence explicitly requires that path, the curator must name the
support file and owner rather than relying on a broad support-family rule.
Every implementation path still has exactly one owner. A helper directly
needed by two independent primaries becomes a justified shared Program module;
it is never described as private implementation owned by both.
Externally observable routes and handlers must be described by Program, but
their implementation files do not become separate modules when one command or
package is their sole production owner. Test imports never manufacture another
boundary.

The candidate is mechanically checked, then `genesis/stack.md` and
`.genesis/stack.json` are installed atomically. A failed candidate, diagnostics,
event evidence, and compatible runner session remain in private Git metadata.
If the curator prompt or result schema changes in a later Genesis release, the
candidate and evidence are retained while repair moves to a fresh compatible
session.

Use:

```bash
genesis stack resolve --dry-run
```

to inspect and preserve the candidate without changing the project.

---

### `genesis init`

Creates a minimum new application from the user-supplied technology context:

```bash
genesis init
```

With no `--project-root`, Genesis uses the current working directory. The
equivalent explicit form is:

```bash
genesis init --project-root "$PWD"
```

The command is deliberately non-interactive. It does not interview the user.
Before running it, a user or project agent writes:

```text
genesis/stack.md
```

That file may contain only a request beneath `## Provided`. Before native
construction, Genesis resolves a missing component ledger in this order:

1. Mechanically match registered technology aliases.
2. Apply a registered category recipe. For this release, `Make a web app`
   selects `web-application`, which composes JSKIT and MySQL plus dependencies.
3. If the prose is ambiguous, ask a bounded AI selector for ids only.
4. If and only if the selected concrete technology is unknown, run durable
   authoritative-documentation research to propose a local piece.
5. Feed all selected pieces through the same deterministic dependency resolver
   and composer.

Provided remains byte-identical. A stack that already has Components is never
silently reselected. With `--dry-run`, Genesis reports the mechanical stack
composition and stops before native construction when that composition has not
yet been installed.

Initialization is for a new application. It accepts the supplied stack, an
optional `genesis/types.md`, and the reproducible `.genesis/stack.json`
projection created by stack composition. It refuses a project that already
contains Program modules, any other Genesis operational metadata, or an
implementation target recognized by an installed target adapter. It does not
reject a supplied file merely because its suffix resembles source in a
language for which the current release has no adapter. Such a file remains
supplied input until native construction and assimilation give it a deliberate
disposition. This is an adapter capability boundary, not a declaration that
any language is invalid Genesis source. Use `sync` for an established module,
`import` for one explicitly chosen closed source module, or `convert` for an
existing recognized implementation tree.

Genesis then works in a durable private candidate:

1. It copies the supplied project into a run beneath the repository's private
   Git metadata. The real working tree remains untouched.
2. A persistent native-construction agent receives the complete stack and its
   explicitly referenced Context files. It may use the shell, live
   documentation, package managers, and any technology-native generator,
   scaffolder, migration command, or command sequence. When the selected
   technology has no generator, it creates the required files directly.
3. The constructor builds the actual implementation first. It may create
   package metadata, lockfiles, configuration, `.gitignore`, source, and other
   meaningful technology output. It may refine reusable component blocks or
   add necessary application facts beneath Project; it cannot alter the
   Components ledger, supplied Provided, supplied Environment meaning, or
   supplied Context references. It must not create Program modules or
   `.genesis/` operational metadata.
4. Genesis mechanically rejects deleted supplied inputs, invalid Git state,
   missing stack commands, premature Program, results containing no target that
   an installed adapter can currently assimilate, and source trees polluted by
   dependency or build output. A missing adapter is a current capability
   diagnostic; it does not make the implementation language invalid.
5. It runs every declared Prepare command followed by every Verify command in
   a disposable copy. Commands are executed as argv without a shell, so the
   stack—not Genesis source code—defines how any technology is prepared and
   verified.
6. A fresh read-only agent independently checks that the result genuinely uses
   the requested technologies and their real workflow rather than invented
   package names, APIs, or hand-written imitations of an available generator.
7. The existing whole-project conversion engine inspects the verified
   implementation and proposes the minimum public module architecture. It
   drafts and links every Program module first; only after that graph is valid
   does it align modules needing reviewed implementation or test changes.
   Identity-mapped modules with no requested implementation work are adopted
   deterministically with ownership and projections. It then verifies again
   and requires structural convergence. If planning proves that durable
   framework ownership guidance is missing, Genesis installs the validated
   curator change only inside this private initialization candidate and
   replans against the same native implementation. At most three distinct
   stack enrichments are accepted. Ordinary conversion of an established
   project remains preview-only and still requires explicit review.
8. Only then does Genesis atomically install the Program, managed
   implementation, retained files, ownership, and projections into the real
   project. It records accepted module checkpoints but never commits, stages,
   or pushes the project.

Native construction receives up to two diagnostic-informed repairs after its
first attempt, continuing the same Codex session and candidate. A block or
failure installs nothing. The candidate, raw Codex event stream, structured
reports, diagnostics, and conversion recovery state remain available beneath
the private initialization run.

Continue a preserved run with:

```bash
genesis init --resume
```

Explicitly discard it with:

```bash
genesis init --abort
```

Concurrent changes to the branch or any original project input prevent
installation.

Use:

```bash
genesis init --dry-run
```

to construct, verify, assimilate, and preserve the complete candidate without
installing it. A later `genesis init --resume` installs that already validated
candidate without repeating native construction.

---

### `genesis <file>`

A shorthand for:

```bash
genesis sync <file>
```

---

### `genesis sync <file>`

Synchronizes one established Genesis module.

It accepts either:

```bash
genesis sync genesis/orders.md
genesis sync src/orders.js
```

Compatibility input such as `genesis/src/orders.js.md` remains valid. It
applies the realization resolution and direction selection described above.
An unowned implementation input fails with `UNOWNED_IMPLEMENTATION` and
identifies `import` and `convert` as the explicit alternatives.

A per-module lock covers discovery, generation, installation, verification,
and checkpointing. Another live synchronization of the same module fails with
`PAIR_BUSY`; abandoned local locks can be recovered after their bounded stale
period.

If AI work is required, Genesis creates an isolated candidate, runs pinned
`gpt-5.6-sol` with xhigh reasoning, and gives it the complete selected module,
previous/current state, reachable public interfaces and types, retained inputs,
relevant native manifests, the selected execution environment and applicable
stack components, target instructions, explicit hints, and an exact write
boundary.
The default runner ignores ambient Codex rules and user configuration. It
disables apps, multi-agent delegation, goals, hooks, memories, and remote
plugins, but deliberately leaves shell tools and live web/documentation access
available. Native generators require them, and atomic translators may need
real package or framework evidence rather than guesses. It runs pinned
`gpt-5.6-sol` with xhigh reasoning in Codex danger-bypass mode inside the
candidate workspace. Genesis therefore does **not** provide an
operating-system security sandbox for the model. Mechanical write-boundary and
conformance checks prevent an invalid candidate from being installed, but they
cannot make an unsandboxed model process safe against arbitrary host access.
Use the prototype runner only in a trusted local environment.

Synchronization candidates are durable, not ephemeral. Genesis keeps an
unfinished candidate workspace, its isolated Git metadata, raw Codex events,
structured reports, accumulated validation diagnostics, and Codex thread
identity below the project's private Git directory. A Codex turn has no
Genesis-imposed wall-clock time limit. If it is interrupted, the runner fails,
or all in-process validation repairs are exhausted, Genesis installs nothing
and reports the preserved candidate directory. Repeating the same `sync` or
`compile` command against unchanged inputs automatically resumes that workspace
and Codex thread; no separate `--resume` flag is used for module
synchronization. A changed Program, implementation, dependency, stack, Git
context, operation, or selected mode invalidates the old run and starts a fresh
candidate. Successful completion, a valid blocked result, and a completed dry
run remove the private candidate.

If one Codex thread fills its model context window, Genesis does not discard
the candidate or ask that exhausted thread to continue. It records the
diagnostic, clears only the unusable thread identity, and starts a fresh pinned
Sol/xhigh thread in the same candidate workspace. The new thread receives the
current candidate and accumulated diagnostics. There is no fixed session-
rollover count; interruption remains under the caller's control.

If that agent reports
`STACK_CONTEXT_INCOMPLETE: <exact missing fact and affected paths>`, Genesis
does not let the file-level agent research or rewrite project-wide technology
context. It centrally curates `genesis/stack.md`, returns guidance to rerun the
module, and leaves the Program/implementation pair untouched in that attempt.

A controlling agent can add concise, already-known realization evidence:

```bash
genesis sync genesis/stock.md \
  --hint "JSKIT generated the stock feature package and its registered route." \
  --hint "Preserve the generator-owned package layout."
```

Hints are ordered, bounded context. They cannot override Program, stack,
realization metadata, or validation, and they are not architectural authority.
They apply to one-module `sync`, `import`, or `compile`, or to the planning pass
of `convert`; Genesis refuses them on `sync --changed` and when applying or
resuming an already reviewed conversion plan.

Deterministic validation checks, as applicable:

- Program Markdown structure and exact Uses/type resolution.
- JavaScript, Python, Vue, HTML, and embedded-script syntax.
- Exact public exports, public class members, callability, and parameter
  grouping.
- Relative imports and named exports across the primary and owned auxiliaries.
- Exact implementation bindings for declared Program Uses.
- Shared-type edits and direction-specific write boundaries.
- The runner's required structured report.

Selected structural failures receive the complete diagnostic and rejected
candidate for up to two repair attempts: three attempts total. Unsafe
out-of-boundary writes, Git changes, and concurrency failures stop immediately.

These checks establish structural conformance; they cannot prove arbitrary
English behavior. A successful single-module synchronization still requires
`genesis check` plus the project's normal behavioral, integration, and visual
verification. Pair synchronization deliberately does not enforce project-wide
golden-rule consumer counts while a Program graph may still be under
construction.

Only a validated candidate is eligible for installation. Before and during
installation Genesis rechecks the Git worktree/branch, pair, dependencies,
shared types, ownership, and every expected file state. It installs all
effective files atomically and rolls back ordinary partial installation
failures without overwriting a concurrent external edit.

Successful synchronization:

- Installs the minimal accepted changes.
- Preserves unrelated implementation details.
- Updates the deterministic projection.
- Updates authoritative realization metadata when required.
- Records a private accepted checkpoint.
- Does not create a Git commit.

`NO_CHANGE` invokes no AI, but it still validates the installed module. It may
refresh a stale projection, materialize missing compatibility realization metadata, correct a
provided command's executable bit, and record a checkpoint. Consequently,
`NO_CHANGE` means no semantic reconciliation is needed; it does not always
mean that no generated metadata changes.

`sync` writes by default. Use `--dry-run` to generate and validate without
installation or checkpointing. The dry run still returns the complete
candidate diff.

---

### `genesis realization <file>`

Resolves architecture without invoking Codex or writing:

```bash
genesis realization genesis/orders.md
genesis realization src/orders.js
genesis realization src/orders/format.js
```

The result names the selected Program, caller-supplied role, execution
environment, primary, ordered exact auxiliaries, target adapter, realization
path and schema, compatibility status, and normalized manifest. An auxiliary
resolves to its owner for inspection; `sync` still requires the owning module
rather than treating that private file as an independent Program.

This command is the read-only answer to “what owns this file?” and “what will
compile this Program?” City and file-manager integrations consume the same
resolver and generated reverse index.

---

### `genesis status <file>`

Determines what `sync` would need to do without invoking Codex or modifying
anything.

```bash
genesis status genesis/orders.md
genesis status src/orders.js
```

It uses the same ownership resolution as `sync`, so:

- Owned primaries resolve to their Program module.
- Auxiliaries are refused and identify their owner; `status` does not
  automatically switch to that owner.
- Ambiguous ownership blocks.
- Unowned implementation files block.

Ordinary text output reports the resolved Program path, synchronization status,
and selected mode. `--json` exposes the complete evidence, including:

- Resolved Program and implementation pair.
- Whether the baseline came from accepted private state or Git.
- The base commit when applicable.
- Changes against both the accepted baseline and current `HEAD`.
- Dependency/context discovery.
- Selected synchronization mode.
- Whether the module is already reconciled.

`status` invokes no runner, changes no file, does not refresh projections, and
records no checkpoint. A pending result is diagnostic information rather than
a command failure, so it still exits successfully.

---

### `genesis import <implementation>`

Explicitly declares that an unowned implementation file should become a new
Genesis module.

```bash
genesis import src/calculate-total.js
```

This is intentionally different from `sync`: the command itself is the
developer's architectural decision that this file is a primary module **and
that its current exported surface is intentionally public**. `import` does not
redesign a file whose exports still include private or test-only helpers.
Minimize that surface first or use project conversion.

“Intentionally public” must eventually be justified by a genuine external
boundary or two distinct production Program consumers. `import` can establish
the pair before the rest of that graph exists, but a subsequent
`genesis check` reports any export that still violates the golden rule.

The input must be an implementation path, not a Program path.

Genesis still verifies that it is suitable for single-file import. It refuses
when:

- Another module already owns it.
- It lies inside another module's private auxiliary root.
- A same-named auxiliary directory already contains files.
- It depends on scattered, unowned local implementation files.
- A local or dynamically selected import cannot be resolved unambiguously.
- A non-relative dependency is neither a runtime built-in nor declared by the
  nearest package manifest.
- It imports a symbol not publicly provided by an established Genesis module.
- Its architecture cannot be understood without deciding ownership for more
  files.

Declared packages, Node built-ins, and established Genesis modules are valid
dependencies.

A successful import can create:

```text
genesis/src/calculate-total.js.md
genesis/types.md
.genesis/ownership/src/calculate-total.js.md.json
.genesis/index/src/calculate-total.js.md.json
```

Only public complex shapes needed by this module may be added to
`genesis/types.md`; primitive aliases and private temporary shapes remain
prose or implementation detail. The existing implementation is an input to
assimilation and is not edited in `CREATE_PROGRAM` mode.

Import previews by default:

```bash
genesis import src/calculate-total.js
```

This preview still invokes the isolated runner and validates its candidate, but
changes neither the working tree nor private accepted state.

Installation is explicit:

```bash
genesis import src/calculate-total.js --write
```

For ambiguous or multi-file architecture, use `genesis convert`.

---

### `genesis compile <Program>`

Enforces Program-to-implementation direction.

```bash
genesis compile genesis/orders.md
```

The input must be an established Program file. A neutral identity resolves
through its explicit realization; a compatibility target-bound identity may
use its legacy shorthand when no manifest exists.

If the implementation has never existed at the selected baseline, Genesis
generates it from scratch:

```text
genesis/orders.md
    → committed environment and realization
    → installed adapter
    → src/orders.js or server/orders.py
    → exact auxiliaries, when private support is useful
```

If implementation existed at the baseline and is now absent, Genesis reports
`EXPLICIT_DELETION_REQUIRED` instead of silently undoing a deletion.

If the implementation already exists, Genesis makes the smallest change
necessary while preserving:

- Private structure.
- Algorithms.
- Optimisations.
- Formatting.
- Framework mechanics.
- Styling and visual refinements.

`compile` refuses if synchronization requires:

- Updating Program from implementation.
- Reconciling changes made independently on both sides.

Use `sync` for those cases.

Compilation may update the primary, exact auxiliaries already recorded in
ownership, and new regular private files below its deterministic auxiliary
root. It cannot edit Program or `genesis/types.md` in this direction.
It cannot change the committed realization or execution environment; use
`rebind` for that architectural operation.

`compile` writes by default; `--dry-run` previews the complete candidate
without installing or checkpointing it.

---

### `genesis move <module> <new-Program-path>`

Explicitly renames one established module:

```bash
genesis move genesis/orders.md genesis/sales-orders.md
genesis move genesis/src/orders.js.md genesis/orders.md
```

The first argument resolves through ownership and may be the Program file or
owned primary. An auxiliary identifies its owner but is not itself a movable
module. The destination must be an absent safe `genesis/...md` identity.

A neutral destination changes only Program identity: the exact environment,
primary, auxiliaries, target adapter, package entries, and implementation
imports remain in place. Moving a compatibility `.js.md`, `.mjs.md`, `.py.md`,
`.vue.md`, or `.html.md` identity to a neutral name is the deterministic,
previewable migration path; Genesis adds the previously inferred public
Boundary and materializes version-three realization metadata.

A target-bound destination explicitly requests compatibility filename
semantics. Genesis then requires the same installed adapter and that adapter's
explicit path-reference-rewrite capability, moves the primary to the
mechanically selected path, relocates conventional auxiliaries, and preserves
reviewed fixed-path auxiliaries. Both forms rewrite exact Program Uses. Only a
physical move rewrites statically resolvable implementation and native
package-manifest targets. The current Python adapter deliberately lacks that
rewrite capability, so a Python physical rename blocks before changing files;
moving its Program identity to a neutral name remains safe. Ambiguous,
dynamic, incompatible, or adapter-unsupported references block instead of
being guessed.

The complete graph, ownership, package exposure, imports, paths, and input
states are validated before one atomic installation. The old projection,
ownership path, and checkpoint identity are replaced without touching
unrelated modules or Git history. `move` writes by default; use `--dry-run` for
the complete preview.

---

### `genesis rebind <module> --target <implementation>`

Changes one established module's architecture explicitly:

```bash
# Build and verify a proposal; the current project stays untouched.
genesis rebind genesis/catalog-service.md \
  --target server/catalog.py \
  --environment server

# Install only that exact ready proposal after review.
genesis rebind genesis/catalog-service.md \
  --target server/catalog.py \
  --environment server \
  --write
```

Planning resolves the current Program and realization, validates the requested
declared environment and target adapter, freezes Program, stack, native
manifests, dependencies, consumers, owned files, Git branch and base, and
creates a durable isolated candidate. The candidate receives the existing
implementation as precious migration evidence, but the established project is
not modified. Genesis runs adapter validation, the complete Program graph, and
the stack's declared Prepare and Verify commands. Compiling is not enough:
the proposal must preserve public consumers and behavioral contracts.

The proposal records the old and requested realizations, created/retained/
eventually removable files, affected consumers and native manifests,
verification evidence, and any compatibility facade required by an existing
consumer. A Node caller may therefore retain a small JavaScript facade while a
server module moves to Python.

`--write` never generates unseen replacement code. It accepts only the
unchanged ready proposal matching the same request, revalidates all frozen
inputs, installs the candidate and version-three realization atomically, runs
post-installation verification, and preserves recovery material until success.
The old implementation remains untouched on any planning or validation
failure.

Interrupted work is explicit:

```bash
genesis rebind --resume
genesis rebind --abort
```

Resume continues the same candidate and Codex session. Abort discards only the
private run and changes no project file. Ordinary `sync` never invokes
`rebind`.

---

### `genesis remove <module>`

Previews explicit removal of one established module:

```bash
genesis remove genesis/obsolete.md
genesis remove src/obsolete.js
```

It resolves through ownership and inventories the Program, primary, exact
auxiliaries, generated metadata, private checkpoint, Program consumers,
statically resolvable implementation and test imports, and ancestor package
exposure. Removal blocks while any Program still uses the module, any
implementation or test imports an owned file, or a retained package manifest
still exposes its primary—even when legacy ownership did not record package
evidence. Genesis reports exact importers, specifiers, and targets; it never
rewrites consumers or package data implicitly.

The default is intentionally read-only. After reviewing the exact deletion
set, run the operation again with:

```bash
genesis remove genesis/obsolete.md --write
```

Genesis recomputes and validates the deletion set against current ownership and
consumers; it does not trust stale output from the earlier preview. Only the
Program, primary, exact owned auxiliaries, ownership manifest, projection, and
module checkpoint are removed. Unowned files that merely sit below the
conventional auxiliary directory are preserved.

---

### `genesis sync --changed`

Synchronizes all affected established modules one at a time.

```bash
genesis sync --changed
```

This is a **Git worktree batch selector**, not a scan of every accepted
checkpoint. By default it finds staged, unstaged, deleted, renamed, and
non-ignored untracked paths that differ from `HEAD`. With
`--base <revision>`, it finds paths changed since that revision. Each selected
module then performs its own normal accepted-checkpoint comparison.

Therefore, a clean worktree produces no batch work even if a much older
private checkpoint exists. To process already committed changes, supply the
commit before those changes through `--base`.

Changed paths are mapped through ownership:

```text
Changed primary
    → owning module

Changed auxiliary
    → owning module

Changed Program
    → that module and affected consumers

Changed genesis/stack.md
    → every implementation-bound established module

Changed stack Context file
    → modules whose selected environment/context includes it

Changed genesis/types.md
    → modules referencing shared types

Changed referenced asset
    → modules using that asset

Changed package.json
    → modules in the affected package context
```

Every changed implementation-bound Program provider schedules its transitive Program
consumers; Genesis does not first try to prove that the Markdown diff changed
only prose. If implementation-to-Program synchronization changes a public
Program boundary during the batch, newly affected consumers are appended once.

Modules run one at a time in deterministic Program-path order. Processing
stops after a semantically blocked module so later modules are not reconciled
against an unresolved boundary.

Ownership is checked before suffix support, so a changed owned CSS, JSON, or
other auxiliary schedules its owning module even though that file could not be
a Program primary. Changed test files, generated projections, unowned
unsupported files, and unrelated paths are skipped and reported. A changed
unowned supported production implementation blocks the entire batch before AI
runs; Genesis will not silently promote it into a module.

Use:

```bash
genesis sync --changed --dry-run
```

to evaluate the batch without installing changes.

---

### `genesis convert [path...]`

Creates a reviewed, preservation-first adoption plan for an existing or
partially compliant codebase.

Examples:

```bash
genesis convert
genesis convert src/
genesis convert src/server src/client
genesis convert src/stock \
  --hint "JSKIT generated the stock CRUD through its native package command."
```

Without paths, it considers the project.

Paths define the **adoption scope**, not a hard read boundary. Genesis may use
bounded callers, dependencies, tests, manifests, and existing Program outside
that scope as evidence, while the plan reports every proposed write outside
the selected scope.

It inventories:

- Complete Genesis modules.
- Partial modules.
- Owned primaries and auxiliaries.
- Unowned implementation files recognized by installed target adapters.
- Other production source retained for architecture review rather than
  rejected as an unsupported language.
- Meaningful files whose disposition remains unclassified.
- Tests.
- Reviewed retained/final artifacts.
- Generated and ignored files.
- Missing owned files.
- Ownership conflicts.
- Orphaned Genesis modules.

It invokes the isolated AI planner only when selected adoption candidates need
an architectural decision. Missing projections, missing ownership, and other
deterministic repairs do not require AI.

Repeated `--hint` values identify bounded recent realization evidence such as
the exact native generator or feature family that produced an unowned file
set. Genesis stores the normalized ordered hints in the reviewed plan and gives
them to the planner and later module actions. Agents must verify them against
the source, stack, manifests, and generator records; a hint cannot establish a
public boundary or become Program. `convert --write` and `convert --resume`
reuse the reviewed hints and reject replacements.

The planner must:

- Account for every selected implementation, retained source, and unclassified
  file exactly once.
- Partition mixed browser, server, command, build, and other runtimes through
  declared execution environments.
- Propose neutral Program identities and version-three realizations containing
  one environment, one installed-adapter primary, and exact auxiliaries.
- Preserve genuine package, command, component, document, and process
  boundaries.
- Minimize public modules and public symbols.
- Keep test-only and single-consumer helpers private.
- Permit an otherwise internal shared module only when it serves at least two
  independent production boundary modules.
- Propose exact primary and auxiliary mappings, relocations, and test
  migrations.
- Identify independent files that must intentionally remain unmanaged as
  retained/final artifacts. An unknown suffix is not automatically invalid or
  automatically final.
- Treat a source root with no production importer as an independent tool or
  framework boundary only when stack, manifest, command, or framework evidence
  establishes that it is invoked externally. This supports conventional
  entrypoints without making every unreferenced file public.
- Reject a final artifact imported by planned production source. Such a file
  must be private implementation owned by that module or a justified shared
  Program module.
- Return a blocked plan rather than guess when evidence is insufficient.

Before semantic planning, Genesis previews the central stack curator. If the
curator would change `genesis/stack.md`, conversion stops with the complete
candidate diff and requires the developer or controller to run and review
`genesis stack resolve` before planning again.
The planner, Program-drafting pass, and implementation-alignment pass receive
`genesis/stack.md` and its explicitly referenced Context files. Whole-project
planning may inspect broad source evidence because it is selecting
architecture, but physical proximity alone never establishes a boundary,
ownership, or convention. Conversion can preserve an existing implementation,
but it may not silently invent a different framework or library environment
from the supplied project context.

Planning does not modify Program, implementation, or `genesis/stack.md`. If
the semantic planner identifies missing stack context, Genesis runs one
preview-only curator pass with the exact diagnostics and stops with
`CONVERSION_STACK_UPDATE_REQUIRED`; it neither installs that stack candidate
nor restarts architecture planning against unreviewed context. The validated
conversion plan is saved privately as `genesis/convert/plan.json` below the
active worktree's Git directory. The plan records the branch, `HEAD`, project
subtree, selected scopes, exact input states, deterministic inventory, source
graph, semantic proposal, and a content-derived plan ID.

Running `genesis convert --dry-run` has the same non-installing planning
direction as running it without `--write`; both may replace the private saved
plan, but neither changes stack, Program, or implementation. A converged scope
performs no AI call and produces a converged plan.

This command assimilates and preserves an existing implementation. It is not
the deferred clean-room reconstruction command that would create a separately
re-architected codebase from legacy evidence.

---

### `genesis convert --write`

Applies the previously reviewed conversion plan.

```bash
genesis convert --write
```

This does not create a new plan and immediately trust it. It loads the plan
saved by a prior non-writing `genesis convert`. If paths are supplied again,
they must resolve to the same reviewed scopes.

It requires:

- The same repository, branch, HEAD, and project subtree.
- Unchanged reviewed inputs.
- A clean starting worktree.
- A non-blocked saved plan.

It executes the plan in ordered, journaled phases:

1. Repair deterministic metadata or already established partial modules.
2. Draft every new Program module against one exact linker table containing
   all reviewed public providers, already established Genesis providers, and
   every implementation classification. Independent modules in the same
   dependency layer may be drafted in two isolated candidates at once. Two is
   the hard worker limit; installation and journal advancement remain serial
   and path-stable. If both drafts change `genesis/types.md`, the later draft is
   discarded and regenerated serially against the accepted type registry.
3. Link and validate the complete Program graph before implementation moves.
4. Align each module that has reviewed implementation moves, code edits, or
   test migrations with the fixed Program. When every source already equals
   its target and the plan requests no implementation or test change, adopt
   the precious implementation deterministically without another AI turn.
5. Establish ownership and projections, then record intentional final
   artifacts.

The Program pass cannot edit implementation. A project-relative `Uses` link
must name an exact provider approved by the plan or an already established
module. It cannot name a private auxiliary, final artifact, self-call, or
invented module. The implementation pass cannot edit Program. If either pass
discovers that the reviewed architecture itself is impossible, it reports a
plan conflict instead of silently changing module boundaries.

For newly assimilated modules Genesis preserves the mature implementation,
moves only reviewed files, and exposes exactly the reviewed public surface.
New or relocated private files normally go below the primary's conventional
auxiliary root. A reviewed fixed-path auxiliary remains at its exact path and
is recorded directly in the same version-three realization. During conversion,
the reviewed file list is the complete ownership list: Genesis does not sweep an
entire conventional auxiliary directory into the module. A nested primary may
therefore coexist below another primary's conventional root without becoming
its auxiliary. When this narrows an older accepted snapshot, Genesis refreshes
that private checkpoint only if Program, primary, and every still-owned
auxiliary are unchanged; unrelated implementation drift remains pending.
Candidate Program, exports, parameter grouping, realization/environment mappings, affected
tests, input states, and Git context are validated before each atomic
installation.

The semantic planner and every later AI action receive a durable private
candidate and a persistent Codex session. A rejected candidate receives its
complete mechanical diagnostics,
including the allowed providers, observed classification, and required
correction. Its files and session identity remain beneath the private Git
directory. Nothing from that candidate is installed until it validates.
Before resuming its Codex session, Genesis mechanically validates the preserved
candidate against the current contract. If it is already valid—for example
because a deterministic validator defect was corrected—Genesis installs it
without spending another AI turn.

Implementation conformance follows public meaning rather than requiring one
JavaScript import shape. Genesis can confirm a reviewed dependency through a
direct binding, an explicit forwarding export, declarative framework metadata
that names the provider-owned path and symbol, an exact cross-process command
resource, or a command's use of a built document. These alternatives require
corroborating Program and implementation evidence; they are not fuzzy
name-matching escapes.

Afterwards it:

- Runs the complete structural Program check.
- Runs every `Prepare` command and then every `Verify` command declared in
  `genesis/stack.md`, so verification does not assume a pre-existing
  dependency tree or generated development prerequisites. It does not infer a
  package manager, framework, or test command from implementation files.
- Re-inventories the selected scope.
- Succeeds only when no installed-adapter implementation remains unowned, no
  other production source or meaningful file remains unclassified, and no
  deterministic action or ownership conflict remains in scope.

It records each completed action and resulting input hash in
`genesis/convert/journal.json` below the active Git directory. Conversion
changes remain ordinary uncommitted working-tree changes; Genesis never
commits them.

---

### `genesis convert --resume`

Resumes an interrupted conversion:

```bash
genesis convert --resume
```

It examines the journal and actual file states before continuing. It resumes
the saved scopes without accepting new paths. It never repeats an action
already recorded as complete.

For an interrupted active action, it resumes only when it can prove that the
action was fully installed or that none of its writes was installed. A fully
installed action whose journal update was interrupted is recognized and
recorded rather than run again. When nothing was installed, `--resume` first
mechanically revalidates the preserved candidate. A valid candidate is
installed without invoking Codex. An invalid but repairable candidate
continues the same Codex session with its accumulated diagnostics; Genesis
does not regenerate the module from a blank workspace.

It blocks on a changed branch/base, changed reviewed inputs, mixed installation
state, external modifications, or any otherwise unsafe recovery state.

When conversion reached native verification and an owned implementation defect
was repaired separately through ordinary Genesis synchronization, resume may
accept that exact repair instead of discarding completed adoption work. It does
so only when every established module is reconciled, the complete read-only
Program check passes, no conversion gap remains, and every changed path is
owned or was written by the journal. Any unrelated input change still blocks.

Initialization adds one safe migration path for an older preserved conversion
plan that violates the current ownership contract: `genesis init --resume`
replans the already constructed native candidate and continues from there. It
does not rerun the framework generator or discard the native application.

---

### `genesis convert --abort`

Discards an unfinished private conversion plan and its recovery material only
when Genesis can prove that no conversion action reached the project:

```bash
genesis convert --abort
```

It accepts no adoption paths, `--write`, `--resume`, or `--dry-run`. Genesis
examines the journal and every prepared write. It removes the private plan,
journal, and candidates only when no action was completed and each prepared
write is still wholly uninstalled. A completed action, fully installed
prepared action, mixed installation state, or externally modified target
blocks abort with exact recovery evidence. Abort never hides a partially
converted project.

---

### `genesis check`

Performs deterministic project-wide structural validation without invoking an
LLM.

```bash
genesis check
```

It checks:

- The presence and structure of `genesis/stack.md`, without treating it as a
  Program provider or generating a City projection for it.
- The legacy stack contract or the canonical composed section order, component
  ledger, seed identities, dependency closure, conflicts, and component or
  Project contribution blocks.
- Named execution environments, kinds, applicable installed components,
  constraints, and permitted dependency directions.
- The exact stack-command grammar, while regenerating its deterministic
  `.genesis/stack.json` operational projection.
- The canonical `## Context` block grammar and every referenced file's containment,
  existence, regular-file status, UTF-8 content, uniqueness, and size limits.
- Canonical Program Markdown structure and operation sections.
- Unique `Provides` identities and exact project `Uses` links.
- Implicit `[Type]` references against `genesis/types.md`.
- Production, test, type, runtime, and generation dependency edges.
- Explicit realization and public Boundary for every neutral
  implementation-bound Program module, plus compatible target-bound shorthand.
- Realization schema migration, declared environments, exactly one primary,
  installed target-adapter availability, and exact auxiliaries.
- Missing, symbolic, or non-regular owned files.
- Multiple ownership claims and orphaned ownership manifests.
- Cross-environment Uses, including matching transport evidence where a direct
  in-process dependency is impossible.

It also enforces the golden module rule from the Program graph:

- A Program file classified as a test is forbidden.
- Tests never count as production consumers.
- Every public function, class, value, component, document, command, and
  class-owned public method that is not a genuine external boundary must be
  used by at least two distinct production Program modules.
- A public symbol used only by tests receives `TEST_ONLY_PROGRAM_SYMBOL`.
- Another unjustified public symbol receives
  `PROGRAM_SYMBOL_HAS_TOO_FEW_PRODUCTION_CONSUMERS`.

External boundaries are recognized from reviewed realization evidence, Program
kind, commands, components, documents, package descriptors, and the nearest
package manifest's `exports`, `main`, `module`, and `bin` targets, including
wildcard export targets. New realization manifests cannot assert
`boundary: "external"` without that evidence.

It also regenerates deterministic City/graph projections:

```text
genesis/orders.md
    ↓
.genesis/index/orders.md.json
.genesis/index/realizations.json
```

The aggregate realization index provides deterministic reverse lookup by
Program and implementation path. `check` removes projection files whose
Program source no longer exists. All index files are derived and
non-authoritative.

`check` does not:

- Compare Program behavior with implementation behavior.
- Validate implementation exports or target syntax.
- Synchronize or compile implementations.
- Run Codex.
- Build the application.
- Run application tests.

Those implementation checks occur while synchronizing a selected module.
`check` may update or remove only generated projection files; it never changes
Program, implementation, realization metadata, package data, tests, or private accepted
state.

An invalid check exits with status `2` after reporting all collected
diagnostics.

---

### `genesis author-prompt`

Prints the complete default instructions for an AI authoring Program modules:

```bash
genesis author-prompt
```

This allows another agent to obtain the canonical rules directly rather than
relying on remembered instructions.

It covers:

- The public-symbol golden rule.
- Parameters, behavior, and returns format.
- Data-flow precision.
- External call references.
- Shared complex types.
- Reasons for important behavior.
- The prohibition against exposing private helpers.
- Canonical `Uses` and `Provides` structure.

It requires no project and invokes no AI. It prints the installed prompt
verbatim; `--json` emits that text as a JSON string.

---

### `genesis agent-prompt`

Prints the canonical low-level workflow for the external AI that talks to the
user and develops a Genesis-managed project:

```bash
genesis agent-prompt
```

It tells that agent which source owns each kind of change:

- Features, intended behavior, and public composition change Program first.
- Shared complex public shapes change `genesis/types.md`.
- Technology constraints and accepted project-wide choices change
  `genesis/stack.md`.
- Concrete realization defects whose Program meaning is already correct
  change managed implementation first.

After every direct implementation change, the prompt requires a semantic
promotion audit:

- Leave Program unchanged when it already states the required observable
  behavior and the repair changes only its realization.
- Update Program when the repair changes or reveals missing public behavior,
  data flow, public composition, effects, meaningful failures, constraints, or
  reasons.
- Update `genesis/stack.md` when the repair reveals a project-wide technology
  decision.
- Never copy private helpers, algorithms, framework workarounds, CSS mechanics,
  or temporary structures into Program merely because a repair used them.

It then requires synchronization, a second unchanged synchronization that
converges without another patch, structural checks, and the project's normal
behavioral or browser verification before declaring the change complete.
Genesis itself remains non-interactive; this prompt is the contract between
the low-level CLI and a conversational controller such as Vibe64.

It requires no project and invokes no AI. It prints the installed prompt
verbatim; `--json` emits that text as a JSON string.

---

### `genesis --help`

Displays current command syntax and options without requiring a Git project.
The concise output points to:

```bash
genesis help --verbose
```

Verbose help explains every command in approximate workflow order—stack
preparation, initialization or adoption, ordinary synchronization and
validation, then agent instructions. Resume and abort forms stay beside their
parent operation. It then provides miniature tutorials for creating and
changing a new Genesis project and for adopting an existing project.
`genesis --help --verbose` is an equivalent spelling. Interactive verbose help
color-codes headings, command signatures, and example shell commands.
Redirected output stays plain unless `FORCE_COLOR` explicitly enables color;
`NO_COLOR` disables it.

## Common options

| Option | Accepted by | Exact effect |
| --- | --- | --- |
| `--project-root <path>` | `init`, `stack init`, `stack add`, `seed-stack`, `stack resolve`, `sync`, `status`, `realization`, `import`, `compile`, `move`, `rebind`, `remove`, `convert`, `check` | Uses that explicit project root instead of the current directory. |
| `--base <revision>` | `sync`, `status`, `import`, `compile`, `sync --changed` | Resolves the revision to a commit. For one module it replaces private accepted state as the comparison baseline; for `--changed` it selects changed paths from that commit. |
| `--hint <text>` | One-module `sync`, `import`, `compile`; planning-only `convert` | Appends one ordered bounded realization fact to the atomic compiler or conversion capsule. Repeat it as needed. It is refused for `sync --changed` and for conversion write/resume/abort. |
| `--target <path>` | New `rebind` proposal or matching `rebind --write` | Selects the requested exact primary implementation; it never changes architecture during ordinary sync. |
| `--environment <id>` | New `rebind` proposal or matching `rebind --write` | Selects a declared environment, defaulting to the current environment when omitted. |
| `--dry-run` | `init`, `stack init`, `stack add`, `seed-stack`, `stack resolve`, `sync`, `import`, `compile`, `move`, `convert` | Prevents the command's normal project installation and accepted checkpointing. Stack initialization reports its skeleton without writing it. Stack research and resolution preserve their validated private records. When bare intent first requires stack composition, initialization reports that composition and stops; with an already established stack it constructs, verifies, assimilates, and preserves its durable private candidate. Movement returns its exact rewrite preview; conversion remains plan-only and never installs a proposed stack update. |
| `--write` | `import`, `rebind`, `remove`, `convert` | Installs a single-file import, the unchanged ready rebind proposal, an explicitly previewed removal, or a reviewed conversion plan. Ordinary synchronization, compilation, movement, stack operations, and initialization already write by default. |
| `--json` | Every operational command | Emits one complete result on standard output or one structured failure diagnostic on standard error, with no interleaved progress prose. |
| `--jsonl` | `init`, `stack init`, `stack list`, `stack add`, `seed-stack`, `stack resolve`, `sync`, `status`, `realization`, `import`, `compile`, `move`, `rebind`, `remove`, `sync --changed`, `convert`, `check` | Emits ordered progress records followed by exactly one `genesis.result` record on standard output. A failure emits one `genesis.error` record. It cannot be combined with `--json`. |
| `--changed` | `sync` only | Selects a Git-diff-driven batch and cannot be combined with a module path. |
| `--resume` | `init`, `seed-stack`, `convert`, `rebind` | Continues the exact active durable run and candidate session. Resume forms accept no module or technology operands. Conversion resumption is a writing operation and cannot be combined with `--dry-run`. |
| `--abort` | `init`, `seed-stack`, `convert`, `rebind` | Explicitly discards safe unfinished private work without changing the project. Conversion abort additionally proves that no planned action is present in the project. |
| `-h`, `--help` | CLI | Displays help. |
| `--verbose` | Help only | Expands help with command explanations and miniature tutorials. |

`--write` and `--dry-run` cannot be combined. Unsupported options, missing
option values, extra paths, and inapplicable combinations fail before any
project operation begins.

In human-output mode, lifecycle progress goes to standard error and results,
diffs, and diagnostics go to standard output. With `--jsonl`, model reasoning
summaries, candidate-file activity, verification phases, and Genesis lifecycle
events are streamed as bounded structured records. Genesis does not expose
private chain-of-thought; it forwards only the progress summaries emitted by
the pinned Codex process.

## Exit status

- `0`: the operation completed, was unchanged/converged, or `status` reported
  a pending synchronization.
- `2`: synchronization/conversion returned a semantic `blocked` result,
  conversion requires replanning after stack curation, or `check` found an
  invalid Program tree.
- `1`: argument validation, environment, Git, candidate validation,
  concurrency, installation, verification, or another execution failure.

## Persistent state and Git

| Location | Purpose | Commit it? |
| --- | --- | --- |
| `genesis/stack.md` | The fluid composed technology contract: component seed provenance, user intent, environment names, seeding and development guidance, commands, and Project learning. Do not commit unsafe secret values. | Yes, subject to that secret-value rule. |
| Stack Context files | Explicit project-local manuals, library guidance, and canonical realization patterns referenced from `genesis/stack.md`. | Yes. |
| Other `genesis/**/*.md` | Authoritative readable Program modules, shared libraries, and complex types. | Yes. |
| Target files and exact owned auxiliaries | Precious managed implementation. New private files normally use the conventional auxiliary root; framework-fixed paths may remain elsewhere. | Yes. |
| `.genesis/ownership/**/*.md.json` | Authoritative versioned realization: stable Program identity, selected environment, exactly one primary, exact auxiliaries, and reviewed boundary evidence. | Yes. |
| `.genesis/index/**/*.md.json` and `.genesis/index/realizations.json` | Deterministic semantic City projections and aggregate reverse realization index regenerated by `check` or synchronization. | Normally no; they are reproducible cache. |
| `.genesis/stack.json` | Deterministic projection of stack source hashes, component provenance, execution-environment graph, and Prepare, Develop, and Verify argv. It duplicates no runtime Environment values or Context contents. | Normally no; it is reproducible cache. |
| `.genesis/final-artifacts.json` | Exact reviewed files/directories intentionally retained outside Genesis conversion. | Yes, when used. |
| `refs/worktree/genesis/state` | Per-worktree accepted snapshots, dependency/context hashes, and module checkpoints. | No; it is a private Git ref and is not ordinary branch or push history. |
| `<git-dir>/genesis/synchronization/` | Unfinished atomic module candidates, isolated candidate Git metadata, raw Codex events, reports, validation diagnostics, and resumable Codex thread identities. Successful, blocked, or completed dry-run candidates are removed. | No; private operational state. |
| `<git-dir>/genesis/init/` | Durable initialization candidates, raw Codex events, structured reports, diagnostics, and the active-run pointer. Completed runs retain evidence but remove their candidate workspace. | No; private operational and audit state. |
| `<git-dir>/genesis/convert/` | Reviewed conversion plan, phased recovery journal, rejected per-action candidates, accumulated diagnostics, and resumable Codex session identities. | No; private operational and diagnostic state. |
| `<git-dir>/genesis/rebind/` | Frozen proposal inputs, durable alternative realization, verification evidence, recovery journal, diagnostics, and resumable Codex session identity. | No; private operational and diagnostic state. |
| `<git-dir>/genesis/stack-resolution/` | Durable stack-curation candidates, raw Codex evidence, accumulated diagnostics, and resumable sessions retained on failure or preview. | No; private operational and diagnostic state. |
| `<git-dir>/genesis/stack-seeding/` | Durable known- or unknown-technology research, disposable candidates, native-tool evidence, contribution proposals, diagnostics, and resumable sessions. | No; private operational and diagnostic state. |
| `<git-dir>/genesis/locks/` | Per-module process locks. | No; temporary operational state. |

Genesis never changes `HEAD`, stages files, creates a branch commit, or pushes.
Its private accepted checkpoint is a Git commit object reachable only through
the worktree-private `refs/worktree/genesis/state` ref. That commit contains a
small schema marker and one content-addressed state blob per module, so reading
or updating one module does not deserialize or rewrite one project-wide JSON
blob. Each module has its own bounded state size; valid legacy aggregate
checkpoints are read and migrated on the next accepted write. This provides a
three-way baseline without polluting project history.

## Library API

The package's main export exposes the same engine for embedding:

```js
import {
  addStack,
  buildProgramProjection,
  checkProgram,
  convertProject,
  initializeProject,
  initializeStack,
  inspectRealization,
  listStackPieces,
  moveModule,
  parseProgram,
  readAgentPrompt,
  readProgramAuthorPrompt,
  rebindModule,
  removeModule,
  resolveStack,
  seedStack,
  statusFile,
  syncChanged,
  synchronizeFile
} from "genesis-compiler";
```

- `parseProgram(source, options)` parses Program deterministically and returns
  diagnostics rather than asking AI to interpret malformed structure.
- `buildProgramProjection(request)` creates the schema-version-three projection in
  memory without writing it.
- `readProgramAuthorPrompt()` returns the installed authoring prompt.
- `readAgentPrompt()` returns the installed external project-agent workflow.
- `listStackPieces()` returns the validated built-in stack-piece catalog with
  each piece's id, description, dependencies, conflicts, and source hash.
- `initializeStack(request)` creates the minimal `genesis/stack.md` skeleton
  without AI and never overwrites a nonempty stack; library writes default to
  `true`.
- `addStack(request)` mechanically composes known pieces and their dependency
  closure; an unknown piece fails and directs the caller to explicit
  `seedStack`.
- `seedStack(request)` researches or strengthens stack context in a durable
  private run; `resume: true` continues that exact run and `abort: true`
  explicitly discards it.
- `resolveStack(request)` explicitly expands and validates durable stack
  context within installed component or Project blocks; library writes default
  to `true`.
- `initializeProject(request)` natively constructs, verifies, independently
  reviews, assimilates, and optionally installs the minimum application from
  `genesis/stack.md`; library writes default to `true`.
- `inspectRealization(request)` returns the authoritative environment, primary,
  auxiliaries, adapter, and normalized realization without AI or writes.
- `synchronizeFile(request)` performs `sync`, `import`, or `compile`;
  library writes default to `true`; `compilationHints` supplies an optional
  ordered list of bounded realization evidence.
- `moveModule(request)` explicitly renames an established module and rewrites
  its exact owned paths and references; library writes default to `true`.
- `rebindModule(request)` plans one durable alternative realization by default;
  `write: true` installs only the same unchanged ready proposal,
  `resume: true` continues it, and `abort: true` discards private work.
- `removeModule(request)` previews exact removal of an unreferenced established
  module; library writes default to `false`.
- `syncChanged(request)` performs changed-module batch synchronization;
  library writes default to `true`.
- `statusFile(request)` returns the complete read-only mode/discovery result.
- `checkProgram(request)` checks the Program tree and materializes projections.
- `convertProject(request)` plans by default; `write: true` applies the saved
  reviewed plan, `resume: true` resumes it as a writing operation, and
  `abort: true` safely discards only untouched unfinished work.
  `compilationHints` may supply ordered bounded evidence only while creating
  that reviewed plan.

Initialization accepts separate optional native-construction and conformance
review runners, the conversion planner and Program/implementation runners, and an optional
verifier. A verifier receives the parsed stack and a disposable copy of the
durable candidate; the
default knows no technologies and executes only the stack's declared Prepare
and Verify argv. `resume: true` continues the active private run; `abort: true`
discards it. Synchronization and conversion also accept an optional runner.
For initialization, the common `runner` is also the fallback when either
specialized runner is omitted. Tests and embedding applications can replace
these boundaries; otherwise Genesis invokes the isolated Codex runner.

## Verification suites

Genesis separates behavioral parity from checks coupled to this JavaScript
realization:

```bash
npm run test:public
npm run test:program-structure
npm run test:adapters
npm run test:implementation
npm test
```

- `test:public` is the cross-realization oracle. It enters only through the
  package root, public `./cli` subpath, executable, or Vibe64 descriptor and
  checks observable behavior, stable diagnostics, safety, resumption, and
  convergence. It does not prescribe private filenames or helper layout.
- `test:program-structure` checks deterministic Program, stack, environment,
  realization, and graph rules.
- `test:adapters` runs the common installed-target-adapter contract.
- `test:implementation` exercises internal JavaScript decomposition and
  hardening. An alternative realization need not reproduce that private
  structure.
- `npm test` remains the complete regression gate and runs every suite.

## Mixed-environment example

A full-stack project can keep two stable Program modules:

```text
genesis/catalog-ui.md         # Boundary: component
genesis/catalog-service.md    # Boundary: service

.genesis/ownership/catalog-ui.md.json
    environment: browser
    primary: src/catalog/Catalog.vue

.genesis/ownership/catalog-service.md.json
    environment: server
    primary: server/catalog.py
    auxiliary: server/catalog.js   # compatibility facade, if a Node consumer needs it
```

`stack.md` permits `browser` to use `server` via `transport`. The UI Program
says that it requests catalogue entries from the service and reports
unavailability; it does not say `fetch`, `/api/catalog`, or JSON. Matching
`transport-client` and `transport-server` evidence binds that semantic edge to
one exact resource and the participating symbols. The Vue and Python adapters
realize the mechanics, and a change to their shared semantic type schedules
both sides.

Rebinding the service from JavaScript to Python changes only its realization,
not `genesis/catalog-service.md`. The old implementation is preserved until
the proposal passes the same public service contract. Ordinary synchronization
afterward follows Python and cannot silently switch it back.

## Current scope

Genesis currently ships installed target adapters for:

- JavaScript `.js` and `.mjs`.
- Python `.py`, analyzed through the system `python3` AST without executing
  project source.
- Vue single-file components `.vue`.
- HTML documents and fragments `.html`.

A neutral Program can bind to any of those exact primaries:

```text
genesis/catalog-service.md
    → .genesis/ownership/catalog-service.md.json
    → environment server
    → server/catalog.py
    → python adapter
```

Compatibility names remain valid:

```text
genesis/src/orders.js.md → src/orders.js
genesis/server/job.py.md → server/job.py
genesis/src/App.vue.md    → src/App.vue
genesis/index.html.md     → index.html
```

Adapter details:

- `.mjs` is ESM. A `.js` realization preserves the existing or
  nearest-package
  module system, including CommonJS.
- JavaScript primaries expose exactly the Program `Provides` surface. Private
  owned auxiliary files may export internally without adding Program symbols,
  whether they use the conventional root or an exact reviewed fixed path.
- Python primaries expose exactly Program through explicit `__all__`, or
  otherwise their non-underscore top-level functions, classes, and assigned
  values. Argument grouping, defaults, public class members, relative owned
  imports, syntax, and command shebang are checked mechanically. If the system
  `python3` analyzer is unavailable, Genesis reports
  `TARGET_ADAPTER_CAPABILITY_UNAVAILABLE`; it does not mislabel the source as
  invalid Python.
- A command realization has one Program command boundary and a portable
  executable shebang.
- Vue supports a complete single-file component using `<script setup>` or no
  script. Its provided component name is the reviewed semantic public name,
  not necessarily the filename stem. Template, styles, and recognized custom
  blocks are included. Ordinary non-setup `<script>` is currently unsupported
  and blocks.
- HTML supports one complete document or declared fragment. Separate scripts
  or styles are normally allocated beneath that document's auxiliary root;
  existing reviewed fixed-path auxiliaries remain in place.

There is not yet an installed adapter for C, C++, Rust/WASM, TypeScript,
Ruby, PHP, or other targets. This does not make those languages invalid.
Unowned source remains retained source. A reviewed realization that explicitly
binds to such a target reports `TARGET_ADAPTER_UNAVAILABLE` until the required
adapter is installed. Genesis has no `managedExtensions` list and does not make
every source-looking file a Program module.

Existing JSON, CSS, assets, native manifests, generator records, and other
files remain direct structured source, retained inputs, or exact auxiliaries
according to reviewed architecture. They do not require meaningless `.json.md`
or `.css.md` counterparts. Deterministic build output remains build output.

Shared complex types live semantically in `genesis/types.md`; they are not
repeated in Uses. Each adapter realizes those types as its environment needs.
JavaScript or Python need not create a separate type artifact merely because
Program names a type. A transport may add runtime validation or a schema when
the selected stack and public contract require it.

Cross-environment Program Uses stay semantic. Stack selects allowed transport,
while matching realization evidence proves the client/server resource and
symbols. Fetch calls, route paths, serialization, and compatibility glue stay
out of Program.

`genesis/stack.md` is mandatory compiler context but is neither a Program
library nor a City node. Its technology choices remain private realization
context unless Program independently exposes a genuine public module
relationship. Only files explicitly listed beneath `## Context` extend that
context; physical neighbors never do. The compiler receives only the selected
environment and applicable component/context subset.

Genesis intentionally does not yet add a universal distribution-unit manifest:
the neutral self-host, JSKIT proof, and Python rebind are expressible with
stack, realizations, and native manifests. Distribution metadata should be
introduced only when a concrete delivery operation cannot be represented by
those existing authorities.

> Genesis changes only an established module selected through explicit
> realization metadata or documented compatibility shorthand. Ordinary sync
> never chooses architecture. When ownership is missing or ambiguous, it
> refuses rather than deciding that a support file is a public module.
