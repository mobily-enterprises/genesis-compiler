# Genesis

Genesis keeps readable **Program source** synchronized with persistent
**managed implementation**.

Program is source code, not documentation or a feature specification. It owns
the intentional public symbols, public data flow, cross-module calls,
observable behavior, effects, meaningful failures, and important reasons.
Managed implementation owns private helpers, algorithms, file decomposition,
target-language mechanics, optimisations, styling, and compatible refinements.
Both sides are precious.

The architectural rule is deliberately strict:

> A callable belongs in Program only when it crosses a genuine external
> boundary or is intentionally used by at least two distinct production
> Program modules. Tests do not count as consumers.

A single-consumer helper normally belongs to its consumer's private managed
implementation even when the old JavaScript exported it.

## The files Genesis manages

A module might look like:

```text
genesis/stack.md                         # Application and technology context
genesis/types.md                         # Shared complex public data shapes
genesis/src/orders.js.md                 # Readable Program
src/orders.js                            # Primary implementation
src/orders/format.js                     # Private auxiliary implementation

.genesis/ownership/src/orders.js.md.json # Ownership inventory
.genesis/index/src/orders.js.md.json     # City/graph projection
.genesis/stack.json                      # Generated stack-command projection
```

The ownership manifest explicitly records:

```json
{
  "schemaVersion": 1,
  "genesisFile": "genesis/src/orders.js.md",
  "files": [
    { "path": "src/orders.js", "role": "primary" },
    { "path": "src/orders/format.js", "role": "auxiliary" }
  ]
}
```

Genesis does not infer this architecture repeatedly. It uses the reviewed
ownership metadata.

The auxiliary root is mechanical. For `src/orders.js`, it is `src/orders/`.
Every owned auxiliary must be a regular file below that directory. A shared
operation that genuinely deserves its own public module instead gets its own
primary implementation and Program file.

The two generated JSON trees have different roles:

- `.genesis/ownership/` is durable module-ownership metadata. It is required
  for reverse lookup and should be version-controlled with Program and
  implementation.
- `.genesis/index/` is the deterministic schema-version-2 semantic projection
  used by the City and other tools. It is reproducible from Program and may be
  ignored by Git; `genesis check` rematerializes it.

Ownership is intentionally absent from Program Markdown and from the semantic
projection. That keeps public meaning separate from target-specific private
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

The canonical form is:

```markdown
# Stack

## Provided

- A browser application for managing customer orders.
- It must run without a server after the initial download.

## Environment

- `PUBLIC_ORIGIN`: `https://orders.example.test`
- `SUPPORT_EMAIL`: `support@example.test`

## Decided

- Use Vue 3 single-file components with `<script setup>`.
- Store offline application data through IndexedDB.

### Context

- [Vue interface conventions](project:docs/vue-interface.md)
- [IndexedDB integration guide](project:docs/indexeddb.md)

### Commands

- Prepare `dependencies`: `npm` `install`
- Develop `application`: `npm` `run` `dev`
- Verify `tests`: `npm` `test`
- Verify `production build`: `npm` `run` `build`
```

`Provided` is the user's current constraint set. `Environment` is the
runtime-variable context supplied by the user or controlling application; it
may include values when the controller intentionally makes them available.
`Decided` contains the current technical choices needed to make those inputs
concrete. Provided and Environment override Decided when they conflict. The
three sections describe current truth, not an append-only decision log; Git
records their history.

Environment remains only in `genesis/stack.md`. It is passed to architecture,
conversion, and module-generation agents as bounded context, but is not copied
into `.genesis/stack.json`, another manifest, or generated configuration by
Genesis. A controller such as Vibe64 may populate it from the project's
environment. Because `genesis/stack.md` is normally committed, the controller
must not persist secret values there unless that is explicitly safe for the
project.

`### Context` is the explicit source for additional realization manuals,
custom-library guidance, and canonical implementation patterns. Every entry is
exactly:

```markdown
- [Human-readable label](project:path/from/project/root)
```

`project:` paths are canonical project-root paths, so they never require
`../..` traversal. Each path must identify one existing regular UTF-8 project
file outside `genesis/`, `.genesis/`, `.git/`, and `node_modules/`. Paths and
labels cannot repeat. Genesis accepts at most 32 files, at most 512 KiB per
file, and at most 4 MiB combined.

Genesis supplies the exact explicitly referenced contents to initialization,
atomic synchronization, and conversion agents as read-only untrusted
realization context. A reference does not create Program behavior, a public
symbol, a type, or a `Uses` edge. Genesis never selects context from physical
proximity, similar names, or arbitrary neighboring files.

`### Commands` is the only source of truth for operating the chosen stack.
Each entry has one of three kinds:

- `Prepare` makes a clean checkout ready to run.
- `Develop` starts or otherwise exercises the application during development.
- `Verify` performs a bounded test, build, or other acceptance check.

The label is human-readable. Every backticked value after the colon is exactly
one process argument, beginning with the executable. Commands are argv, not
shell expressions: do not combine arguments in one backticked value or append
prose after the final value. A stack can contain several entries of each kind.

Genesis deterministically projects only the command declarations into:

```text
.genesis/stack.json
```

Genesis never edits that JSON directly and never infers commands from
`package.json`, Composer metadata, a Gemfile, source code, or a hard-coded list
of technologies. During initialization it executes Prepare commands followed
by Verify commands in a disposable copy. It records Develop commands for
Vibe64 or another controller without starting them.

Context contents are not copied into `.genesis/stack.json`. Their paths,
contents, and hashes are resolved directly from the declarations whenever
Genesis checks or synchronizes the project. Those hashes participate in module
checkpoints, so a referenced context change is detected without duplicating the
file.

A new project may initially contain only plain prose, even something as short
as:

```markdown
A web app for tracking household jobs.
```

`genesis init` may canonicalize that prose into `## Provided`, add
`## Environment`, and add the smallest necessary `## Decided` section, but it
must preserve the supplied meaning exactly. If Environment was supplied, it is
also immutable during initialization. Outside initialization, the user's
project agent or controlling application—not the low-level Genesis compiler—
edits stack context. A stack or explicitly referenced Context-file change is a
compiler context change: `genesis sync --changed` schedules every established
target-bound module so each can preserve or adapt its implementation.

Keep implementation composition out of Program when it is not part of the
public module graph. For example, a Program function can say that it saves a
profile without naming the private database SDK used to realize that behavior.
The stack may select that SDK once for the project. Actual calls between public
Program modules still belong in `Uses` and in the function's data flow.

## Program source in brief

A small module looks like:

```markdown
# Order placement

Validates and stores one customer order.

## Uses

- [`saveOrder()`](@/src/order-store.js.md#saveorder)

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

## Before running commands

- The project root must be inside a Git worktree. It may be the repository root
  or a nested subtree. `genesis init` also works immediately after `git init`,
  before the repository has its first commit.
- The project must contain `genesis/stack.md`. `init` accepts either plain
  supplied context or the structured `Provided`/`Environment`/`Decided` form;
  all other project operations consume the current stack and only its
  explicitly referenced Context files as read-only compiler context.
- Paths may be absolute or relative to `--project-root`.
- A path outside the project root or a symlink in a selected Program,
  implementation, ownership, or generated-projection path is refused rather
  than followed.
- Commands that need translation require the `codex` executable. Deterministic
  commands such as `status` and `check` do not invoke it.
- From this package checkout, the CLI can be run as
  `node bin/genesis.js ...`. Once its package bin is linked or installed, use
  `genesis ...`.

Currently supported target-bound Program suffixes are `.js.md`, `.mjs.md`,
`.vue.md`, and `.html.md`.

## How Genesis resolves a supplied file

For a Program input such as:

```text
genesis/src/orders.js.md
```

Genesis derives the primary counterpart mechanically:

```text
src/orders.js
```

For an implementation input, Genesis reads every valid ownership manifest and
builds a reverse index:

1. One `primary` claim selects that claim's Genesis module.
2. One `auxiliary` claim fails with
   `IMPLEMENTATION_OWNED_AS_AUXILIARY`, identifies the exact owner and
   manifest, and tells the caller to synchronize the owner.
3. Multiple claims fail with `OWNERSHIP_CONFLICT`.
4. An exact Program counterpart with missing ownership is treated as an
   incomplete established module whose metadata may be repaired.
5. An unclaimed file inside an established module's auxiliary root is refused
   because its ownership is ambiguous.
6. Any other unowned implementation is refused by `sync` and `status`.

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

Genesis trusts reviewed ownership for established modules. It can detect
malformed manifests, missing files, and conflicting claims; it cannot deduce
human architectural intent from an incorrect but internally consistent
manifest. New ownership therefore enters the project only through explicit
single-file `import`, reviewed project `convert`, or compilation of a
developer-authored Program module.

## How Genesis decides which side changed

Without `--base`, Genesis compares the complete current module against the last
applicable private accepted checkpoint. If no checkpoint applies, it compares
against `HEAD`. With `--base <revision>`, that Git commit replaces the private
checkpoint completely.

The compared module contains:

```text
Program
primary implementation
every owned auxiliary
reachable Program dependencies and retained inputs
explicitly referenced stack Context files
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
| Create the minimum application from a supplied `genesis/stack.md` | `genesis init` |
| An established module may have changed on either side | `genesis sync <Program-or-primary>` |
| You only want to inspect the required direction | `genesis status <Program-or-primary>` |
| One closed unowned implementation file is intentionally a new public module | `genesis import <implementation>` and then `--write` |
| Program is authoritative for this operation | `genesis compile <Program>` |
| Synchronize established modules touched in the current Git diff | `genesis sync --changed` |
| Adopt a partial or legacy tree while preserving its implementation | `genesis convert`, review, then `genesis convert --write` |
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
commands. `init` is the one built-in operation that asks an architecture model
to create initial Program; `convert` separately creates a saved adoption plan
that a human or controller reviews before invoking `convert --write`.

## Commands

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

The command is deliberately non-interactive. It does not interview the user or
choose a named stack preset. Before running it, a user or project agent writes:

```text
genesis/stack.md
```

Initialization is only for a new application. Apart from the supplied stack
and an optional `genesis/types.md`, it refuses a project that already contains
Program modules, Genesis operational metadata, or supported `.js`, `.mjs`,
`.vue`, or `.html` implementation. Use `sync` for an established module,
`import` for one explicitly chosen closed source module, or `convert` for an
existing implementation tree.

Genesis then works in a disposable candidate:

1. An isolated architecture pass reads the complete supplied stack and the
   canonical authoring rules.
2. It may create Program Markdown and `genesis/types.md`, create or update
   `package.json` and `.gitignore`, and create newly required retained JSON. It
   may add only necessary current choices under `## Decided`; it cannot change
   supplied `## Provided`, supplied `## Environment`, supplied `### Context`
   references, or other pre-existing retained project inputs. It creates the
   Environment heading when plain input did not contain one.
3. It must not create implementation in that pass. Genesis deterministically
   checks the complete proposed Program graph first.
4. Genesis orders the target-bound Program modules by their public
   dependencies and compiles each with the normal atomic synchronizer.
5. It requires the resulting stack to declare at least one Develop and one
   Verify command. It deterministically projects those commands, runs every
   declared Prepare command followed by every Verify command in a disposable
   verification copy, and passes each argv directly to a process without a
   shell. Genesis contains no npm-, Composer-, Artisan-, Bundler-, language-,
   or framework-specific verification logic.
6. Only after the complete candidate verifies does Genesis install its Program,
   managed implementation, retained project files, ownership, and projections
   into the real project as one guarded write set.
7. It records accepted module checkpoints but does not commit, stage, or push
   the project.

The architecture candidate and each module candidate can receive up to two
diagnostic-informed repairs after their first attempt. A semantic block returns
without installing a partial application. Concurrent changes to the branch or
any original project input also prevent installation.

Use:

```bash
genesis init --dry-run
```

to generate, compile, and verify the complete candidate without changing the
project or recording accepted state.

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
genesis sync genesis/src/orders.js.md
genesis sync src/orders.js
```

It applies the ownership resolution and direction selection described above.
An unowned implementation input fails with `UNOWNED_IMPLEMENTATION` and
identifies `import` and `convert` as the explicit alternatives.

A per-module lock covers discovery, generation, installation, verification,
and checkpointing. Another live synchronization of the same module fails with
`PAIR_BUSY`; abandoned local locks can be recovered after their bounded stale
period.

If AI work is required, Genesis creates an isolated candidate, runs pinned
`gpt-5.6-sol` with xhigh reasoning, and gives it the complete selected module,
previous/current state, reachable public interfaces and types, retained inputs,
the parsed technology stack, target instructions, and an exact write boundary.
The default runner ignores ambient Codex rules and user configuration and
disables shell, web, apps, multi-agent, goals, hooks, memories, and remote
plugins. It currently uses
Codex danger-bypass mode inside the disposable candidate workspace; Genesis
therefore does **not** provide an operating-system security sandbox for the
model. Post-generation validation prevents unapproved candidate changes from
being installed into the project, but it cannot turn an unsandboxed model
process into a safe boundary against arbitrary host access. The prototype
runner should be used only in a trusted local environment.

Deterministic validation checks, as applicable:

- Program Markdown structure and exact Uses/type resolution.
- JavaScript, Vue, HTML, and embedded-script syntax.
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
- Updates ownership metadata.
- Records a private accepted checkpoint.
- Does not create a Git commit.

`NO_CHANGE` invokes no AI, but it still validates the installed module. It may
refresh a stale projection, create missing ownership metadata, correct a
provided command's executable bit, and record a checkpoint. Consequently,
`NO_CHANGE` means no semantic reconciliation is needed; it does not always
mean that no generated metadata changes.

`sync` writes by default. Use `--dry-run` to generate and validate without
installation or checkpointing. The dry run still returns the complete
candidate diff.

---

### `genesis status <file>`

Determines what `sync` would need to do without invoking Codex or modifying
anything.

```bash
genesis status genesis/src/orders.js.md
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
genesis compile genesis/src/orders.js.md
```

The input must be a target-bound Program file.

If the implementation has never existed at the selected baseline, Genesis
generates it from scratch:

```text
genesis/src/orders.js.md
    ↓
src/orders.js
src/orders/*.js, when private auxiliaries are useful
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

Compilation may update the primary and regular files below its deterministic
auxiliary root. It cannot edit Program or `genesis/types.md` in this direction.

`compile` writes by default; `--dry-run` previews the complete candidate
without installing or checkpointing it.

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
    → every target-bound module

Changed stack Context file
    → every target-bound module

Changed genesis/types.md
    → modules referencing shared types

Changed referenced asset
    → modules using that asset

Changed package.json
    → modules in the affected package context
```

Every changed target-bound Program provider schedules its transitive Program
consumers; Genesis does not first try to prove that the Markdown diff changed
only prose. If implementation-to-Program synchronization changes a public
Program boundary during the batch, newly affected consumers are appended once.

Modules run one at a time in deterministic Program-path order. Processing
stops after a semantically blocked module so later modules are not reconciled
against an unresolved boundary.

Changed test files, generated projections, unsupported files, and unrelated
paths are skipped and reported. A changed unowned supported production
implementation blocks the entire batch before AI runs; Genesis will not
silently promote it into a module.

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
- Supported but unowned implementation files.
- Tests.
- Retained/final artifacts.
- Generated and ignored files.
- Missing owned files.
- Ownership conflicts.
- Orphaned Genesis modules.

It invokes the isolated AI planner only when selected supported implementation
needs an architectural decision. Missing projections, missing ownership, and
other deterministic repairs do not require AI.

The planner must:

- Account for every selected supported implementation file exactly once.
- Preserve genuine package, command, component, document, and process
  boundaries.
- Minimize public modules and public symbols.
- Keep test-only and single-consumer helpers private.
- Permit an otherwise internal shared module only when it serves at least two
  independent production boundary modules.
- Propose exact primary and auxiliary mappings, relocations, and test
  migrations.
- Identify supported files that must intentionally remain unmanaged as final
  artifacts.
- Return a blocked plan rather than guess when evidence is insufficient.

The planner and each conversion-module pass receive `genesis/stack.md`
and its explicitly referenced Context files. Whole-project planning may inspect
broad source evidence because it is selecting architecture, but physical
proximity alone never establishes a boundary, ownership, or convention.
Conversion can preserve an existing implementation, but it may not silently
invent a different framework or library environment from the supplied project
context.

Planning does not modify the working tree. The validated plan is saved
privately as `genesis/convert/plan.json` below the active worktree's Git
directory. The plan records the branch, `HEAD`, project subtree, selected
scopes, exact input states, deterministic inventory, source graph, semantic
proposal, and a content-derived plan ID.

Running `genesis convert --dry-run` has the same non-installing planning
direction as running it without `--write`; both may replace the private saved
plan. A converged scope performs no AI call and produces a converged plan.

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

It executes the plan action by action, maintaining a private recovery journal.
Depending on the reviewed plan, it may:

- Create Program modules.
- Establish ownership.
- Move private files beneath their owning module.
- Migrate tests to public entry points.
- Record intentional final artifacts.
- Repair missing projections or ownership metadata.

For newly assimilated modules it preserves the mature implementation, moves
only reviewed files, and exposes exactly the reviewed public surface.
Candidate Program, exports, parameter grouping, ownership mappings, affected
tests, input states, and Git context are validated before each atomic
installation. A rejected conversion candidate receives complete diagnostics
for bounded repair.

Afterwards it:

- Runs the complete structural Program check.
- Runs every `Verify` command declared in `genesis/stack.md`, without inferring
  a package manager, framework, or test command from implementation files.
- Re-inventories the selected scope.
- Succeeds only when no supported unowned file, deterministic action, or
  ownership conflict remains.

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
recorded rather than run again.

It blocks on a changed branch/base, changed reviewed inputs, mixed installation
state, external modifications, or any otherwise unsafe recovery state.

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
- The order of its `## Provided`, optional pre-initialization
  `## Environment`, and `## Decided` sections. Initialization always
  materializes all three.
- The exact stack-command grammar, while regenerating its deterministic
  `.genesis/stack.json` operational projection.
- The canonical `### Context` grammar and every referenced file's containment,
  existence, regular-file status, UTF-8 content, uniqueness, and size limits.
- Canonical Program Markdown structure and operation sections.
- Unique `Provides` identities and exact project `Uses` links.
- Implicit `[Type]` references against `genesis/types.md`.
- Production, test, type, runtime, and generation dependency edges.
- Missing ownership for every target-bound Program module.
- Ownership manifest schemas and mechanical primaries.
- Missing, symbolic, or non-regular owned files.
- Multiple ownership claims and orphaned ownership manifests.

It also enforces the golden module rule from the Program graph:

- A Program file classified as a test is forbidden.
- Tests never count as production consumers.
- A function or public method that is not a genuine external boundary must be
  used by at least two distinct production Program modules.
- A callable used only by tests receives `TEST_ONLY_PROGRAM_SYMBOL`.
- Another unjustified callable receives
  `PROGRAM_SYMBOL_HAS_TOO_FEW_PRODUCTION_CONSUMERS`.

External boundaries are recognized from Program kind, commands, components,
documents, package descriptors, and the nearest package manifest's `exports`,
`main`, `module`, and `bin` targets, including wildcard export targets.

It also regenerates deterministic City/graph projections:

```text
genesis/src/orders.js.md
    ↓
.genesis/index/src/orders.js.md.json
```

and removes projection files whose Program source no longer exists.

`check` does not:

- Compare Program behavior with implementation behavior.
- Validate implementation exports or target syntax.
- Synchronize or compile implementations.
- Run Codex.
- Build the application.
- Run application tests.

Those implementation checks occur while synchronizing a selected module.
`check` may update or remove only generated projection files; it never changes
Program, implementation, ownership, package data, tests, or private accepted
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

## Common options

| Option | Accepted by | Exact effect |
| --- | --- | --- |
| `--project-root <path>` | `init`, `sync`, `status`, `import`, `compile`, `convert`, `check` | Uses that explicit project root instead of the current directory. |
| `--base <revision>` | `sync`, `status`, `import`, `compile`, `sync --changed` | Resolves the revision to a commit. For one module it replaces private accepted state as the comparison baseline; for `--changed` it selects changed paths from that commit. |
| `--dry-run` | `init`, `sync`, `import`, `compile`, `convert` | Prevents project installation and accepted checkpointing. Initialization still generates and verifies its complete disposable candidate; conversion remains plan-only. |
| `--write` | `sync`, `import`, `compile`, `convert` | Required by CLI `import` and conversion application. It is redundant for ordinary `sync` and `compile`, which already write by default. |
| `--json` | Every operational command | Emits one complete result on standard output or one structured failure diagnostic on standard error, with no interleaved progress prose. |
| `--jsonl` | `init`, `sync`, `status`, `import`, `compile`, `sync --changed`, `convert`, `check` | Emits ordered progress records followed by exactly one `genesis.result` record on standard output. A failure emits one `genesis.error` record. It cannot be combined with `--json`. |
| `--changed` | `sync` only | Selects a Git-diff-driven batch and cannot be combined with a module path. |
| `--resume` | `convert` only | Resumes the reviewed conversion journal and accepts no paths. |
| `-h`, `--help` | CLI | Displays help. |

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
- `2`: synchronization/conversion returned a semantic `blocked` result, or
  `check` found an invalid Program tree.
- `1`: argument validation, environment, Git, candidate validation,
  concurrency, installation, verification, or another execution failure.

## Persistent state and Git

| Location | Purpose | Commit it? |
| --- | --- | --- |
| `genesis/stack.md` | Supplied requirements and Environment context, plus current accepted technical decisions. Do not commit unsafe secret values. | Yes, subject to that secret-value rule. |
| Stack Context files | Explicit project-local manuals, library guidance, and canonical realization patterns referenced from `genesis/stack.md`. | Yes. |
| Other `genesis/**/*.md` | Authoritative readable Program modules, shared libraries, and complex types. | Yes. |
| Target files and owned auxiliary roots | Precious managed implementation. | Yes. |
| `.genesis/ownership/**/*.md.json` | Exact Program-to-primary/auxiliary ownership used for reverse lookup. | Yes. |
| `.genesis/index/**/*.md.json` | Deterministic City/graph projection regenerated by `check` or synchronization. | Normally no; it is reproducible cache. |
| `.genesis/stack.json` | Deterministic Prepare, Develop, and Verify argv projected only from `genesis/stack.md`. | Normally no; it is reproducible cache. |
| `.genesis/final-artifacts.json` | Exact reviewed files/directories intentionally retained outside Genesis conversion. | Yes, when used. |
| `refs/worktree/genesis/state` | Per-worktree accepted snapshots, dependency/context hashes, and module checkpoints. | No; it is a private Git ref and is not ordinary branch or push history. |
| `<git-dir>/genesis/convert/` | Reviewed conversion plan and recovery journal. | No; private operational state. |
| `<git-dir>/genesis/locks/` | Per-module process locks. | No; temporary operational state. |

Genesis never changes `HEAD`, stages files, creates a branch commit, or pushes.
Its private accepted checkpoint is a Git commit object reachable only through
the worktree-private `refs/worktree/genesis/state` ref. This provides a
three-way baseline without polluting project history.

## Library API

The package's main export exposes the same engine for embedding:

```js
import {
  buildProgramProjection,
  checkProgram,
  convertProject,
  initializeProject,
  parseProgram,
  readAgentPrompt,
  readProgramAuthorPrompt,
  statusFile,
  syncChanged,
  synchronizeFile
} from "genesis-compiler";
```

- `parseProgram(source, options)` parses Program deterministically and returns
  diagnostics rather than asking AI to interpret malformed structure.
- `buildProgramProjection(request)` creates the schema-version-2 projection in
  memory without writing it.
- `readProgramAuthorPrompt()` returns the installed authoring prompt.
- `readAgentPrompt()` returns the installed external project-agent workflow.
- `initializeProject(request)` creates, compiles, verifies, and optionally
  installs the minimum application from `genesis/stack.md`; library writes
  default to `true`.
- `synchronizeFile(request)` performs `sync`, `import`, or `compile`;
  library writes default to `true`.
- `syncChanged(request)` performs changed-module batch synchronization;
  library writes default to `true`.
- `statusFile(request)` returns the complete read-only mode/discovery result.
- `checkProgram(request)` checks the Program tree and materializes projections.
- `convertProject(request)` plans by default; `write: true` applies the saved
  reviewed plan and `resume: true` resumes it.

Initialization accepts separate optional architecture and module runners plus
an optional verifier. A verifier receives the parsed stack and disposable
candidate; the default knows no technologies and executes only the stack's
declared Prepare and Verify argv. Synchronization and conversion accept an
optional runner. Tests and embedding applications can replace these
boundaries; otherwise Genesis invokes the isolated Codex runner.

## Current scope

Genesis currently compiles:

- `.js.md` → `.js`
- `.mjs.md` → `.mjs`
- `.vue.md` → `.vue`
- `.html.md` → `.html`

Target details:

- `.mjs` is ESM. A `.js` target preserves the existing or nearest-package
  module system, including CommonJS.
- JavaScript primaries expose exactly the Program `Provides` surface. Private
  owned auxiliary files may export internally without adding Program symbols.
- A command below `genesis/bin/` is named by the implementation filename stem
  and is made executable deterministically.
- Vue supports a complete single-file component using `<script setup>` or no
  script. Template, styles, and recognized custom blocks are included.
  Ordinary non-setup `<script>` is currently unsupported and blocks.
- HTML supports one complete document or declared fragment. Separate scripts
  or styles may be managed only beneath that document's auxiliary root.

Not currently target-bound:

- `.cjs.md`, `.ts.md`, `.tsx.md`, `.c.md`, and other language targets.
- Independent `.css.md` or `.json.md` modules.
- Arbitrary user-defined `.gen.md` target selection.

Existing JSON, CSS, assets, manifests, and other unsupported files can remain
retained inputs or reviewed final artifacts. A Vue or HTML module may own CSS
or JavaScript beneath its auxiliary root without giving those files separate
Program counterparts.

Shared complex types live in `genesis/types.md`. Root Program libraries without
an implementation suffix can provide reusable semantic or generation concepts
and are indexed by `check`; they are not directly compilable implementation
modules. At present, `sync --changed` has dedicated propagation for
`genesis/types.md`, retained assets, package context, and target-bound Program
providers; other non-target root Program-library changes must be followed by
explicit synchronization of their target-bound consumers.

`genesis/stack.md` is mandatory compiler context but is neither a Program
library nor a City node. Its technology choices remain private realization
context unless Program independently exposes a genuine public module
relationship. Only files explicitly listed beneath `### Context` extend that
context; physical neighbors never do. A changed stack or referenced Context
file schedules every target-bound module.

> Genesis changes only an established module selected through explicit
> ownership. When ownership is missing or ambiguous, it refuses rather than
> deciding that a support file is a public module.
