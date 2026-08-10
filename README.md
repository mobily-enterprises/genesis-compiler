# Genesis

## Start here

Genesis is a Git-aware, Program-first development tool. It turns concise
product prose into accepted readable Program, then realizes that Program as
persistent implementation. The shortest useful workflow is:

```text
describe the product in genesis/seed.md
    → review and install Program prose
    → select the technology stack independently
    → review and install its realization
    → grow the living seed for an intended product change
    → review and install the complete replacement Program
    → target-realize the affected Program closure
    → run the project's own behavioral verification
    → commit Program and implementation
```

The implementation is correct when its observable public behavior satisfies
the accepted Program prose and named semantic defaults, while its mechanics
conform to the independently selected stack. It does not need to reproduce a
reference implementation, file tree, helper decomposition, algorithm, or
formatting. Genesis deliberately has no universal interpreter for arbitrary
Program behavior: the selected stack's Verify command and project-owned tests
exercise specialized workflows. Existing-project synchronization and
conversion remain compatibility workflows described separately; they are not
the normal seed-to-Program realization loop.

> **Execution model:** Genesis is a code generator running with the invoking
> user's authority. Disposable workspaces, bounded candidate writes, direct-child
> lifecycle management, and registered cleanup protect transaction correctness
> and reproducibility; they are not a security boundary against code deliberately
> using that same user's permissions. Genesis adds no privilege, requires no
> root-owned cgroup, and does not claim to contain malicious same-user code.
> Normal lifecycles stop direct processes and perform exact registered cleanup;
> interruption reports the private run and resource identity for user-owned
> recovery.

### The actors: who is doing the work?

Genesis uses several different workers. They are intentionally separate:

| Actor | What it is responsible for |
| --- | --- |
| **You, or your project AI** | Understand the product request, decide whether meaning or implementation should change, edit the appropriate project source, review proposals and diffs, run Genesis, and commit accepted work. |
| **Genesis controller** | Ordinary deterministic JavaScript. It reads Git and metadata, resolves ownership, chooses a mode, assembles bounded context, validates results, installs files atomically, updates projections, and records private checkpoints. It does not invent behavior. |
| **A specialist Codex agent** | One pinned role with one narrow job: author one complete Program, build one complete realization, plan conversion, align implementation, or synchronize one module. Program uses `gpt-5.6-sol`; realization uses the ordinary-tool-capable `gpt-5.5`; both use high reasoning. Their built-in runners have shared time/output bounds but no tool-action quota. Established Atomic, conversion, and synchronization roles retain their documented xhigh profile. Stack selection is deterministic and explicit. Program and realization may each repair for at most three turns in one session; neither generation run resumes across commands. |
| **Native stack tools** | The real generator, package manager, compiler, test runner, browser tool, migration tool, or other executable selected by the stack. The realization builder follows the activated technology Agent Skill and may invoke its normal scaffolder in the disposable candidate. Prepare and Verify run only the argv written in `genesis/stack.md`. |
| **Git** | Supplies the accepted comparison base and changed-file evidence. Genesis stores private ready proposals and small install journals in Git metadata, but it never stages or commits the user's branch. |

When this manual says **mechanical** or **deterministic**, Genesis code performs
the operation without asking an LLM. When it says **agent**, Genesis starts or
resumes a specialist Codex session. Terminal messages beginning with
`Codex ...` describe AI activity; Genesis lifecycle, validation, and
installation messages describe controller activity. Prepare and Verify
messages name the native command being executed.

For example:

| Progress line | Who is acting |
| --- | --- |
| `Resolved ...`, `Selected ...`, `Validated ...`, `Installed ...` | Genesis controller code |
| `Codex started reasoning ...` | The current specialist agent |
| `Codex completed a candidate command ...` | A shell/native command launched by that agent inside its candidate |
| `Preparing ...` or `Verifying ...` with an argv | Genesis launching a native command declared by stack |
| `Repairing a rejected ...` | Genesis has rejected the previous candidate and is returning deterministic diagnostics to the same specialist role |

The installed prompts divide the AI work:

| Job | Instructions and evidence |
| --- | --- |
| Help a conversational project AI develop the application | `prompts/agent.txt`, printed by `genesis agent-prompt`. Genesis does not run that project AI itself. |
| Help an AI write Program correctly | `prompts/program-author.txt`, printed by `genesis author-prompt` and also included in conversion's Program-drafting pass. |
| Turn the living seed into Program | One `AUTHOR_PROGRAM` role uses `prompts/program-author.txt` and returns the complete replacement file set required by `schemas/program-proposal.schema.json`. Program authoring never reads stack or implementation. |
| Synchronize, import, compile, or build a rebind candidate | `prompts/atomic-base.txt` plus exactly one target prompt: `prompts/javascript.txt`, `prompts/python.txt`, `prompts/vue.txt`, or `prompts/html.txt`. The controller supplies one bounded snapshot of the private candidate; the default agent has no candidate mount or local tools. |
| Realize accepted Program | One `REALIZE_PROJECT` role uses `prompts/realization-builder.txt`, the selected technology's standards-compliant Agent Skill, and Genesis's technology profile. It returns only the selected modules' environments, primaries, and public surfaces through `schemas/realization-proposal.schema.json`; Genesis derives the file inventory and ownership bookkeeping. |
| Convert existing implementation | `prompts/conversion-planner.txt`, then `conversion-program.txt` plus the Program-author prompt, followed where necessary by `conversion-implementation.txt`. |

Known technology guidance is not rewritten by AI. Genesis reads the Markdown
fragments in `stacks/pieces/`, resolves their dependencies and conflicts in
code, and composes them into `genesis/stack.md`. Every AI result is still
checked by deterministic parsers, schemas, path boundaries, source analyzers,
Git-state checks, and applicable project verification before it can be
installed. The Codex runner requires every specialist to return the installed
structured result selected for its role. Atomic synchronization, stack,
conversion, and rebind jobs use `schemas/synchronizer-result.schema.json`;
Program authoring uses `schemas/program-proposal.schema.json`, and realization
uses `schemas/realization-proposal.schema.json`. A result describes
the candidate but never overrides what Genesis observes in its files.

### What happens when a command needs AI?

The ordinary sequence is:

1. **Genesis code resolves the target.** It identifies the Program module,
   realization, environment, exact owned files, Git base, and applicable stack
   context.
2. **Genesis code freezes the evidence.** It copies allowed project state into
   a private candidate and records hashes so a concurrent edit cannot be
   mistaken for agent output.
3. **Genesis code assembles the job.** It combines the installed role prompt
   with a bounded evidence capsule. For the default Atomic compiler, the
   controller appends a complete finite snapshot of the private candidate.
4. **The specialist agent works through its role boundary.** The default
   Atomic compiler has no candidate mount or model-controlled local tools and
   returns validated write/delete operations for the controller to apply.
   Other roles receive only the tools and evidence their contracts authorize.
5. **Genesis code distrusts the result.** It checks the structured report,
   changed paths, Program grammar and graph, target syntax and public surface,
   ownership, permissions, and current Git/input hashes.
6. **The same agent may repair a rejected candidate.** Program and realization
   each allow at most three turns in that invocation and stop when the same
   canonical failure repeats. Interrupted pre-ready generation starts fresh.
7. **Genesis code installs atomically.** Only a valid, still-current candidate
   reaches the real worktree. It then refreshes generated metadata and records
   the accepted private checkpoint.
8. **The developer or project AI verifies the application.** Structural
   acceptance is not a proof of every English behavior; the stack's native
   Verify commands and any required browser or integration checks still run.

Some commands skip the specialist-agent steps because their answer or rewrite
is deterministic. `status`, `binding`, `check`, `stack list`, `stack add`,
`stack init`, `move`, `remove`, and help do not start an agent merely because
Codex is installed; writing commands still perform their applicable validation
and guarded-install steps.

### Requirements and installation

Genesis itself requires:

- Node.js 22 or newer.
- Git.
- An installed and authenticated `codex` command for operations that translate,
  design, research, or reconcile source.
- Whatever native tools the selected stack requires. A stack may additionally
  need a package manager, compiler, browser, container runtime, database, or
  environment inputs.
- `python3` only when a realization uses the installed Python target adapter.

From a Genesis source checkout:

```bash
npm install
npm link
genesis --help
genesis help --verbose
```

`npm link` makes the checkout's `genesis` executable available globally. If
you do not want a global link, invoke it directly:

```bash
node /path/to/genesis-compiler/bin/genesis.js --help
```

After the package is published, the equivalent installation is:

```bash
npm install --global genesis-compiler
```

Project commands normally run from inside the target Git worktree. Use
`--project-root /path/to/project` when controlling another worktree. Help,
`stack list`, `author-prompt`, and `agent-prompt` require no project.

### Choose the right starting workflow

| Starting point | Use |
| --- | --- |
| Empty Git repository and a product request | `genesis seed init`, `genesis program`, select stack, then `genesis realize` |
| One deliberately public, self-contained implementation file | `genesis import <file>` |
| Existing partial or complete source tree | `genesis convert [path...]` |
| Established Genesis module | `genesis status`, then `genesis sync` |
| Program must drive implementation regardless of detected direction | `genesis compile <Program>` |
| Module must move to another language, runtime, or primary path | `genesis rebind` |
| Program identity or module lifecycle must change without architectural guessing | `genesis move` or `genesis remove` |

`import` and `convert` preserve existing source. New construction always uses
the separate seed, Program, stack, and realization transactions.

## Tutorial 1: create a new application

A new application is deliberately created in two reviewed transactions:
product prose becomes Program first; accepted Program becomes implementation
later. Technology selection sits between them but cannot change product
meaning.

### 1. Create the product seed

```bash
mkdir warehouse-app
cd warehouse-app
git init
genesis seed init
```

**Who:** Git creates the repository. Genesis controller code writes one fixed
Markdown skeleton; no AI runs. **What:** `genesis/seed.md` becomes the concise
human request from which public Program meaning will be proposed. **How:**
`seed init` atomically writes exactly:

```markdown
# Seed

## Provided
```

Describe the product beneath `## Provided`. Ordinary behavior should stay
short and rely on named semantic defaults rather than repeating universal form,
error, navigation, or CRUD conventions. For example:

```markdown
# Seed

## Provided

Make a web application for managing Books. A Book has a title, author, and
publication date. Users can list, view, create, edit, and delete Books.
```

Technology words may appear as preferences for the independent stack workflow,
but Genesis never parses them as stack authority. The seed remains product
authority. Do not put passwords or runtime secret values in it.

### 2. Propose and install Program

```bash
genesis program
```

**Who:** Genesis code freezes the seed, current accepted Program when present,
the authoring policy, proposal schema, and immutable semantic-default catalog.
One `AUTHOR_PROGRAM` specialist returns the complete replacement Program.
**What:** the command produces a private reviewable proposal and complete diff,
but changes no project file. **How:** the role uses `program-author.txt` and
must return every Program file that should survive, including unchanged files,
through `program-proposal.schema.json`. It cannot read stack, implementation,
generator output, ownership, tests, or realization metadata.

Read the proposed modules. They should say only essential public meaning:
boundaries, public operations or components, semantic data flow, effects,
meaningful failures, constraints, and important reasons. Equivalent prose is
fine; private files, framework mechanics, validation boilerplate, layout, and
algorithms do not belong there.

For example, once [Book] is a shared type, ordinary editing behavior can stay
this short in an accepted Program component:

```markdown
### `EditBookPage`

It is a [standard editing form](default:form.edit@1) for [Book].
```

The versioned default supplies normal loading; every default-writable,
non-identity field declared by [Book]; validation; save; cancellation;
navigation; and failure behavior. Generated, read-only, and identity fields
are not silently made editable. Program adds prose only for an intentional
field subset, unusual navigation, or other product-specific meaning.

Install only that exact accepted proposal:

```bash
genesis program --write
genesis check
```

**Who:** Genesis controller code revalidates frozen inputs and performs the
write; no fresh AI role runs during `--write`. **What:** accepted Program,
optional shared types, projections, and a receipt are installed. No stack or
implementation is created. **How:** a crash-durable journal installs only the
reviewed bytes.

Genesis parses every returned module and deterministically validates paths,
size bounds, the complete public graph, dependency cycles, and named defaults.
It may return compact diagnostics for repair in the same session, with three
model turns maximum. The built-in Program role receives no local tools; its
turns share eight minutes of model time and a 2 MiB raw JSONL bound. If
generation is interrupted, run `genesis program`
again; the initial release starts generation fresh rather than resuming a model
session. An unchanged ready proposal is reused with zero model turns and remains
available to `genesis program --write`. Discard a generating or ready Program
proposal with `genesis program --abort` while no installation journal exists.

`genesis/seed.md` is living product prose, not a one-use bootstrap file. Edit it
as the application description grows. If the accepted Program and default
catalog are still current, the next ordinary `genesis program` call proposes a
complete replacement and its diff may add, update, or delete Program modules.

### 3. Select the technology independently

Choose registered pieces explicitly:

```bash
genesis stack list
genesis stack add jskit-mysql
```

For the current web stack, `jskit-mysql` mechanically adds JSKIT, MySQL, and
their Node.js dependency. To start an explicit empty ledger, run
`genesis stack init`, then add registered technology with `genesis stack add`.
Product behavior is never copied into stack. The initial release rejects an
unknown piece and points back to `genesis stack list`; it does not guess or
research an unregistered technology.

Stack Environment declares input names and meaning, never secret values. Supply
actual values through the process environment or deployment platform.

### 4. Propose and install the realization

```bash
genesis realize
```

With one eligible neutral module, use
`genesis realize genesis/books-service.md`. With no operand, Genesis realizes
the complete unbound Program closure.

**Who:** Genesis freezes seed, accepted Program and defaults, the compact stack,
activated Agent Skills, Genesis technology profiles, existing ownership, and
Git-visible source. One `REALIZE_PROJECT` builder works in a disposable private
Git worktree. **What:** it creates one complete implementation and ownership
proposal without changing the real project. **How:** for a fresh application it
uses the technology's normal scaffolder; incrementally it reuses installed
substrate and realizes only the selected unowned closure. Genesis validates the
manifest, paths, ownership, declared public surfaces, Program coverage,
registered runtime inventory, exact Program-Provide/default-to-surface bindings,
and stack Prepare/Verify commands before a proposal can become ready. For the registered Node inventory,
a public command is one single-token executable identity with that exact root
`package.json#bin` key and an owned JavaScript target. `package.json#scripts`
entries are lifecycle conveniences and never public command surfaces.

The correctness rule is directional: the implementation is accepted when its
observable public behavior satisfies the prose and named defaults. It need not
match another file tree, helper decomposition, algorithm, formatting, or
reference implementation. Genesis does not turn arbitrary Program prose into a
global behavioral test or impose a stock CRUD workflow. Realization checks only
mechanically derivable structure, bindings, complete registered public-surface
inventory, and the selected stack's Prepare/Verify contract. Specialized
behavior remains the responsibility of the project's tests and the selected
technology's verification commands.

Review the proposal, then install that exact candidate:

```bash
genesis realize --write
genesis check --realized
```

**Who:** Genesis controller code revalidates every frozen identity and performs
the small roll-forward install; `--write` starts no AI role. **What:** exact
bindings, implementation, and realization indexes are installed in a fixed
order. **How:** the ready proposal and install plan must still match the current
project byte for byte; interruption continues only the journaled file install.

There is no realization-generation resume. After an interrupted pre-ready
attempt, run `genesis realize` to start fresh; `genesis realize --abort`
discards a private ready proposal. The proposal command is already non-writing,
so it has no `--dry-run` form.

### 5. Inspect, verify, and commit

```bash
genesis binding genesis/books-service.md
genesis status genesis/books-service.md
genesis check --realized
git status --short
git diff
```

**Who:** Genesis code performs `binding`, `status`, and `check` without
AI. Native tools perform the exact Verify commands declared by stack. You or
the project AI reviews the result and decides whether to commit. **What:**
structural validity, observable application behavior, and human acceptance
remain distinct checks. **How:** ownership manifests resolve exact files;
Program parsing and graph validation check meaning; stack argv and trusted
adapters exercise the application.

A normal commit includes Program, shared types, stack, managed implementation,
ownership, native manifests, lockfiles, migrations, tests, and retained source.
Generated `.genesis/index/` projections and `.genesis/stack.json` are
reproducible and normally need not be committed. Genesis never stages, commits,
changes `HEAD`, creates a branch, or pushes.

## Tutorial 2: make an intentional behavior change

Assume realization or conversion created:

```text
genesis/orders.md
.genesis/ownership/orders.md.json
src/orders.js
```

### 1. Grow the living seed and replace Program

Edit `genesis/seed.md` so its application description includes the intended
behavior, public data, effects, failures, constraints, and reasons. Then ask
Genesis for one complete replacement Program and install only the reviewed
proposal:

```bash
genesis program
genesis program --write
```

**Who:** You or the conversational project AI edits the living description;
the one `AUTHOR_PROGRAM` role proposes the complete Program; Genesis code
validates and installs it. **What:** Program and `genesis/types.md` are an
accepted, replaceable projection of the exact seed, not the first file to
hand-edit for an ordinary product change. **How:** the current accepted Program
is preservation evidence, so the complete review diff can remain small while
still adding, updating, or deleting any affected module.

For an AI developing the whole project, print the current workflow contract:

```bash
genesis agent-prompt
```

`genesis author-prompt` prints the Program-language contract used by the
whole-Program role and compatibility authoring workflows. It is not a reason to
bypass the living seed with a direct Program edit.

### 2. Add a new module when the feature needs one

Changing an existing module is preferred when the behavior belongs there. When
the accepted whole-Program diff genuinely adds a new public boundary, keep its
neutral identity and realize only that new unowned closure.

The new Program keeps a neutral identity such as `genesis/tax.md`. Stack
selection, native scaffolding, and unrelated implementation do not rerun.
Target only the new unowned module:

```bash
genesis realize genesis/tax.md
genesis realize --write
```

Genesis selects its required unowned provider closure, freezes the existing
stack, Agent Skills, technology profile, substrate, ownership, and source, and
asks the one builder to realize only that closure. Existing owned modules remain
precious. The candidate must pass the same ownership, public-surface, runtime-
inventory, public-contract, and stack-command checks as a fresh realization.

Tax calculation is a Program module only if it is a genuine external boundary
or intentionally serves at least two production Program modules. Otherwise it
belongs inside its consumer's private implementation. Established bound-module
changes continue through ordinary `sync`; only a deliberate architecture
change uses `rebind`.

### 3. Inspect the direction without invoking AI

```bash
genesis binding genesis/orders.md
genesis status genesis/orders.md
```

**Who:** Genesis controller code only. **What:** `binding` answers “which
files and environment implement this module?”; `status` answers “which side
changed, and what synchronization mode would be required?” **How:** both read
the Program, schema-v3 ownership, Git baseline or private checkpoint, file
hashes, dependencies, and stack context. They invoke no prompt, Codex session,
or native test command.

`binding` shows the environment, primary, auxiliaries, adapter, and
authoritative ownership record. `status` compares current and accepted state
and reports the required synchronization mode.

### 4. Synchronize

```bash
genesis sync genesis/orders.md
```

**Who:** Genesis code resolves the module, computes the mode, builds the
candidate, validates it, and installs it. When semantic translation is needed,
one atomic Codex agent proposes operations only for that module's candidate. **What:** the
currently supported executable path carries accepted Program meaning into the
implementation without regenerating or discarding unrelated precious
implementation. **How:** the agent receives `atomic-base.txt`, the one matching
target prompt, and a controller-generated bounded snapshot containing
`.genesis/context.json`, previous/current state, Program, reachable public
dependencies, types, applicable stack, retained inputs, hints, and the exact
write boundary. It has no candidate mount, shell, file tool, code tool, or
model-visible gateway. Genesis validates its complete operation envelope
before applying any change. Deterministic analyzers can return diagnostics to
the same durable agent session. If that agent proves stack context is missing,
the operation stops with the exact missing fact. The developer selects a
registered component with `genesis stack list` and `genesis stack add`; the
module agent is not allowed to research or rewrite project-wide technology.

A primary implementation path selects the same module:

```bash
genesis sync src/orders.js
```

Genesis preserves private structure and makes the smallest acceptable change.
For `PROGRAM_TO_IMPLEMENTATION`, the controller freezes Program, ownership,
stack, and the exact candidate write boundary before compilation. It validates
the resulting Program/implementation structure and installs only that bounded
candidate. It does not interpret arbitrary Program behavior or run a generic
public-boundary oracle.

If an executable module selects `IMPLEMENTATION_TO_PROGRAM` or
`RECONCILE_BOTH`, ordinary `sync` still selects one exact structural direction,
preserves the accepted binding, and validates the complete candidate within the
same module boundary. Behavioral acceptance remains the project's job: run the
selected stack's Verify command and the project's own tests after reviewing the
diff.

`--dry-run` generates and validates a candidate diff without installing it:

```bash
genesis sync genesis/orders.md --dry-run
```

A completed synchronization dry run is intentionally disposable; a later
writing synchronization may require another AI turn. Use `status` when you
only need the inexpensive direction check.

### 5. Verify and require convergence

```bash
genesis check
genesis status genesis/orders.md
```

**Who:** Genesis code checks structure and convergence. The selected stack's
own tools check the application. You or the project AI interprets failures and
edits the source that owns the missing fact. **What:** this proves both that
the Program graph is sound and that the actual application still works.
**How:** `check` is deterministic; ordinary `sync` does not silently choose or
run arbitrary project tests, so run the exact Verify argv in
`genesis/stack.md`. A final `status` must be `NO_CHANGE`.

Run the stack's native Verify commands, inspect the accepted Program and the
resulting implementation diff, and then repeat `sync` or `status`. A completed
supported forward synchronization must report `NO_CHANGE` without invoking AI
or writing files.

For a Git-diff-driven batch:

```bash
genesis sync --changed
```

Changed dependencies and cross-environment contracts schedule affected
consumers in dependency order. A changed unowned production file blocks the
batch instead of being promoted into architecture. Each selected module keeps
the same structural write, ownership, and binding boundary as an individual
sync; the batch neither invents architecture nor substitutes for stack Verify
and project tests.

## Tutorial 3: handle an implementation defect

When Program already describes the correct behavior but its realization is
wrong, the desired product result is still code that does what that prose says.
Ordinary sync selects the direction from accepted and current file state, then
lets one bounded Atomic turn reconcile the exact owned module. A
realization-only repair may preserve Program byte-for-byte.

Inspect without invoking AI:

```bash
genesis status src/orders.js
```

Run `sync` to reconcile the owned change. Its structurally valid Program
candidate may be unchanged or refined, and the controller preserves the exact
binding and write boundary. Run stack Verify and project tests against the
result. A defect repair whose
accepted Program already states the intended result does not require a seed or
Program change. If investigation instead reveals a genuine intentional product
change or missing product meaning, update `genesis/seed.md` and install a
reviewed complete `genesis program` proposal before reconciling; do not
hand-patch Program around the repair. Private algorithms, framework
workarounds, CSS mechanics, and helper decomposition never justify a Program
diff. A project-wide technology decision belongs in the compact stack, not in
every Program module.

## Tutorial 4: adopt existing source

Start by creating and resolving a stack that describes the architecture already
present. Do not use `init`.

### One deliberately public file

Use `import` only when the file can stand as one self-contained public module:

**Who:** You explicitly declare the architectural intent by choosing
`import`. Genesis code proves the file is closed enough for single-file
adoption; an atomic agent writes Program. **What:** existing implementation is
preserved and gains a Program counterpart, shared types when required, and
realization metadata. **How:** source analysis supplies export and consumer
evidence; the agent receives `atomic-base.txt` plus the target prompt in
`CREATE_PROGRAM` mode. The first command is a preview, and `--write` installs
only a valid candidate.

```bash
genesis import src/calculate-total.js
genesis import src/calculate-total.js --write
```

The first command previews Program, types, realization metadata, and
projections. That preview candidate is disposable; the `--write` command runs a
fresh validated import against current inputs and installs its result. Import
refuses files that are already owned, lie inside another module's private root,
or depend on scattered unowned local source whose architecture requires a
broader decision.

### A partial or complete codebase

```bash
genesis convert src/
```

**Who:** Genesis code inventories files and builds the source graph. A
conversion-planner agent proposes architecture only when semantic judgement is
needed. During `--write`, separate Program-drafter and
implementation-alignment agents handle one reviewed module at a time, while
native tools verify the result. **What:** the existing working implementation
is assimilated rather than thrown away and regenerated. **How:**
`conversion-planner.txt` sees deterministic inventory and evidence;
`conversion-program.txt` plus `program-author.txt` writes readable Program;
`conversion-implementation.txt` performs only reviewed source/test alignment.
A journal, mechanical graph checks, exact write boundaries, and stack Prepare
and Verify commands guard every installed action. Conversion requires an
explicit compact registered stack before planning. Missing technology facts
stop with an actionable diagnostic; conversion never researches or rewrites
the stack.

Conversion inventories the selected scope and bounded architectural evidence,
then saves a reviewable preservation-first plan without changing Program or
implementation. Review the proposed public modules, environments, exact
ownership, relocations, retained artifacts, and test migrations.

When a native framework command just generated one feature family, pass one
representative file rather than reconstructing every emitted path:

```bash
genesis convert packages/stock/index.js \
  --hint "JSKIT generated the stock CRUD package."
genesis convert --write
```

**Genesis code** freezes the complete Git-visible change set. The planner uses
the selected file, imports, routes, manifests, locks, tests, migrations, stack
guidance, and the bounded hint to identify only the related closure. It marks
other dirty paths unrelated or blocks when membership is ambiguous. If the
generator also emitted the exact Program counterpart, that Program is
authoritative and remains byte-for-byte unchanged. No native framework
integration with Genesis is required. Generation provenance is planning
evidence, not a permanent ownership role: adopted implementation is still
recorded only as a primary or auxiliary, while manifests, locks, migrations,
tests, and other direct project records remain retained source or reviewed
final artifacts.

Apply only the unchanged reviewed plan:

```bash
genesis convert src/ --write
```

For the whole project, omit the scope:

```bash
genesis convert
genesis convert --write
```

If conversion reports missing durable stack guidance, add the exact registered
component with `genesis stack add` or author a compatible Project-only machine
declaration, then plan again. The initial release never researches or invents a
stack component and never changes the stack as part of conversion.

An interrupted application resumes through its recovery journal:

```bash
genesis convert --resume
```

Abort is allowed only while Genesis can prove no conversion action reached the
project:

```bash
genesis convert --abort
```

## Tutorial 5: change architecture explicitly

Ordinary synchronization never changes language, environment, primary path,
transport, framework, or package system. Use `rebind` for that operation.

**Who:** You or the project AI chooses the new target and environment.
Genesis code freezes that explicit decision. The ordinary atomic compiler agent
builds the alternative realization; native stack tools verify it. **What:** a
module changes realization without changing Program meaning or immediately
discarding the old implementation. **How:** rebind creates schema-v3 ownership
for the proposed target in a private workspace, then invokes the normal
`compile` path with `atomic-base.txt`, the new target prompt, and two explicit
compatibility hints. The controller checks Program equality, consumers,
manifests, file boundaries, and stack verification before offering `--write`.

Preview and verify a new realization:

```bash
genesis rebind genesis/catalog-service.md \
  --target server/catalog.py \
  --environment server
```

The established implementation remains untouched. Inspect the exact proposal,
public consumers, native manifests, compatibility facades, candidate diff, and
verification evidence. Install only that same ready proposal:

```bash
genesis rebind genesis/catalog-service.md \
  --target server/catalog.py \
  --environment server \
  --write
```

Use `genesis rebind --resume` or `genesis rebind --abort` for an unfinished
private run.

A neutral Program identity can move without changing implementation:

```bash
genesis move genesis/orders.md genesis/sales-orders.md
```

**Who:** Genesis code performs `move` and `remove`; no AI decides or executes
these lifecycle choices. **What:** `move` rewrites one stable identity and its
references, while `remove` proves the module is no longer consumed or exposed
before deletion. **How:** deterministic parsers, ownership lookup, source
rewrites, exact previews, Git-state checks, and atomic installation are used.
The command itself is the user's explicit architectural decision.

Removal previews by default and writes only after all consumers and exposures
are absent:

```bash
genesis remove genesis/obsolete.md
genesis remove genesis/obsolete.md --write
```

## Recovery, automation, and safe operation

**Who:** Genesis controller code owns private proposals, install journals, and
machine output. **What:** a reviewed ready proposal can be installed without
another model call, while interrupted Program or realization generation is
simply restarted. **How:** exact input and plan hashes live beneath the
repository's private Git directory. `--write` revalidates them and rolls only a
partially applied file-install journal forward; `--abort` discards a private
proposal that has not begun installation.

| Situation | Action |
| --- | --- |
| Interrupted or rejected one-module `sync`/`compile` | Repeat the exact command against unchanged inputs; Genesis resumes the candidate automatically |
| Interrupted Program generation | Run `genesis program` again; generation starts fresh |
| Interrupted realization generation | Run `genesis realize` again; generation starts fresh |
| Interrupted Program or realization installation | Repeat the matching `--write`; the exact journal rolls forward with zero model turns |
| Interrupted conversion | `genesis convert --resume` |
| Interrupted rebind | `genesis rebind --resume` |
| Need to discard safe unfinished work | Use the corresponding `--abort` form |
| Need read-only direction information | `genesis status <module>` |
| Need read-only architecture information | `genesis binding <module>` |
| Need deterministic Program validation | `genesis check` |

Use `--json` for one machine-readable result. Use `--jsonl` when a controlling
application needs ordered progress records followed by exactly one
`genesis.result` or `genesis.error` record. Expected blocked operations and
invalid Program checks exit with status `2`; invocation or execution failures
exit with status `1`.

For live Program-first acceptance, preserve the completed `genesis program
--json` and `genesis realize --json` results. A Program result's `generation`
summary reports `attempts`, `modelTurns`, `repairCount`,
`firstProposalPassed`, nullable measured `tokenUsage`, informational `activity`,
`modelMilliseconds`, and `deterministicToolMilliseconds` for that invocation.
Realization activity includes deduplicated completed tool-result bytes as
telemetry, never as a quota. Ready-proposal reuse,
accepted unchanged state, write, and abort report zero model work. Realization
uses the same bounded, non-resumable generation contract.

Compilation hints can pass concise, already-known realization evidence:

```bash
genesis sync genesis/stock.md \
  --hint "The native generator created the stock package and registered route."
```

Hints cannot override Program, stack, realization metadata, or validation.
They are appropriate for recent generator work; they are not a place to put a
feature request.

The sections below explain the file formats, architecture model, complete
command behavior, options, persistent state, public library API, and installed
target adapters in detail.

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
  manifests because current workflows need no second distribution authority.

Architecture chooses a realization during `realize`, conversion, an
explicit move from compatibility naming, or `rebind`. Normal `sync` follows
that reviewed choice. Native manifests such as `package.json`,
`pyproject.toml`, `Cargo.toml`, Makefiles, and container files remain native
structured source; Genesis does not invent a universal package manifest.
One narrow reviewed exception is an exact Project `package.json#bin` command
binding: the normalized plan hashes that mapping and the controller creates or
minimally merges the root manifest before compilation. The manifest remains
native generated metadata and never becomes a Program-owned auxiliary.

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

The writers are deliberately constrained:

| Source | Who may change it, and how |
| --- | --- |
| `genesis/seed.md` | The user or project AI edits this living application description whenever intentional product meaning changes. `genesis program` reads it but never rewrites it. |
| `genesis/stack.md` | The user selects registered technology components. `genesis stack add` writes the compact component ledger. Optional `### Project` machine facts may appear only under Capabilities, Execution environments, Environment, or Commands; product prose and reusable guidance do not belong here. |
| Program modules and `genesis/types.md` | In the living-seed workflow, `genesis program --write` installs the reviewed complete projection; the user/project AI does not edit one module first for an ordinary product change. Atomic implementation-to-Program/reconciliation and reviewed import/conversion remain explicit compatibility writers. |
| Primary and auxiliary implementation | The user/project AI may repair realization directly. Reviewed realization, atomic synchronization, compilation, conversion alignment, or rebind may change it inside an exact candidate write boundary. |
| Native manifests, migrations, data, tests, and assets | Native generators, the project AI, or ecosystem tools maintain them as direct project source. Genesis reads them as evidence and changes them only when a reviewed workflow explicitly permits it. |
| `.genesis/ownership/` | Genesis controller code writes it after reviewed realization, import, compile, conversion, move, rebind, or accepted synchronization. Users and project agents do not hand-edit it. |
| `.genesis/index/` and `.genesis/stack.json` | Deterministic Genesis code generates them from authoritative Markdown and ownership. AI never authors them. |
| Private records below the Git directory | Genesis controller code owns candidates, journals, hashes, and session ids. They are operational recovery state, not project source. |

The version-four realization record explicitly binds the neutral identity and
the complete accepted public-surface ledger:

```json
{
  "schemaVersion": 4,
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
  "publicSurfaces": [
    {
      "kind": "package-export",
      "identity": "./orders",
      "provideIds": ["@/orders.md#placeorder"]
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
private helper names, or Program prose. `publicSurfaces` records only the
canonical public identities and exact Program Provides already accepted by
deterministic realization verification. The JSON above shows what Genesis
materializes; it is not an instruction to maintain the file by hand.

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

Genesis keeps product meaning and technology knowledge in separate layers:

| Layer | Authority |
| --- | --- |
| `genesis/seed.md` | The living description of this application and how it should grow. |
| Ordinary `genesis/*.md` Program | Reviewable technology-neutral public behavior accepted at an exact seed hash. |
| `genesis/stack.md` | A compact ledger of selected component ids, exact sources, and content hashes, plus narrowly allowed `### Project` machine facts. |
| Package `skills/<name>/SKILL.md` | Standards-compliant reusable instructions for operating a selected technology. |
| Genesis `technology-profiles/<name>.md` | Genesis-only mapping from neutral Program boundaries into that technology. |

Application description belongs only in the seed and accepted Program. It is
not copied into stack, a technology skill, or a Genesis profile.

### Compact stack ledger

A newly composed stack is intentionally small:

```markdown
# Stack

## Components

- `nodejs` from `builtin:nodejs` at `sha256:...`
- `jskit` from `builtin:jskit` at `sha256:...`; requires `nodejs`
- `mysql` from `builtin:mysql` at `sha256:...`
- `jskit-mysql` from `builtin:jskit-mysql` at `sha256:...`; requires `jskit`, `mysql`
```

The component line is durable authority. Genesis verifies its exact catalog
source and hash, resolves dependencies and conflicts, and rehydrates the
package-owned execution environments, environment names, semantic-default
support, boundary mechanics, and Prepare/Develop/Verify argv in memory. That
knowledge appears in the deterministic `.genesis/stack.json` projection; the
large manuals are not copied into every project stack.

A project may add only `### Project` machine facts beneath `## Capabilities`,
`## Execution environments`, `## Environment`, or `## Commands`. Product
behavior belongs in seed and Program; reusable operating instructions belong
in an Agent Skill; Genesis grouping and ownership guidance belongs in a
technology profile. New compact stacks contain no `## Provided`, `## Seeding`,
`## Development`, broad `## Context`, or copied component bodies. Existing
expanded stacks remain readable only for migration compatibility.

Known pieces are selected mechanically:

```bash
genesis stack init
genesis stack add jskit-mysql
```

`stack add` resolves the complete dependency closure and never invokes AI.
Technology selection is explicit in the initial release: list registered
pieces, then add one or more exact ids. Unknown technology is unsupported.

### Agent Skills

A stack piece may declare exactly one package-owned Agent Skill. Standalone
Node.js command and library work uses Genesis's compact standard skill at
`skills/nodejs/`; because the ledger does not retain a separate
requested-versus-dependency provenance bit, that small skill/profile pair is
also activated when JSKIT selects Node.js as a dependency:

```text
skills/nodejs/SKILL.md
skills/nodejs/agents/openai.yaml
```

JSKIT's own source is the versioned `@jskit-ai/agent-docs` package at:

```text
skills/jskit/SKILL.md
skills/jskit/agents/openai.yaml
skills/jskit/references/app-operations.md
skills/jskit/references/crud-operations.md
skills/jskit/references/ui-operations.md
```

The skill follows the Agent Skills standard: a `SKILL.md` file with exact
frontmatter, concise operating instructions, and bounded local references. It
teaches scaffolding, package and bundle operations, native commands,
verification, extension, troubleshooting, review, and cleanup. It contains no
Genesis ownership rules and no application-specific description.

Genesis validates the selected package identity, skill name, frontmatter,
relative references, regular-file boundaries, size limits, and every content
hash. The complete activated skill resource set is frozen into realization
input identity. An ambient skill directory cannot shadow the selected
component's exact package skill.

### Genesis technology profiles

The profile is deliberately separate from the Agent Skill.
`technology-profiles/nodejs.md` maps neutral command and library boundaries to
root `package.json#bin` and `package.json#exports` contracts. For JSKIT,
`technology-profiles/jskit.md` explains only how Genesis maps neutral Program
boundaries, Provides, Uses, execution environments, ownership, routes, semantic
defaults, and public surfaces into JSKIT. It does not teach general JSKIT
operation and is useless to a non-Genesis agent.

The one realization builder receives both sources:

- The Agent Skill says how to operate the technology and use its normal
  scaffolders.
- The Genesis profile says how this compiler groups Program modules and records
  bindings and public surfaces.
- Seed and Program alone say what this application must do.
- The compact stack alone selects the technology and its exact lifecycle
  commands.

This separation makes the technology guidance reusable, keeps project prompts
small, and prevents `stack.md` from becoming a second application
specification.

### Stack-piece contract

Built-in pieces live in `stacks/pieces/`. A piece declares reusable
technology facts: description, dependencies and conflicts, optional exact Agent
Skill and Genesis technology-profile ids, capabilities, execution environments,
environment names, semantic-default support, boundary mechanics, and lifecycle
commands. It must contain no product request and no app-specific mapping.

Genesis validates piece grammar, dependency cycles, conflicts, skill/profile
references, command argv, and structured mechanics before composition. The
component seed hash binds that exact source. Updating a package skill or
technology profile changes stack knowledge and therefore invalidates any stale
ready realization proposal without rewriting the compact ledger.

## Program source in brief

**Who:** For intentional product work, the user or project AI grows the living
seed and one `AUTHOR_PROGRAM` role proposes the complete replacement Program.
Conversion's Program drafter can create Program from a reviewed existing-code
architecture, and atomic implementation-to-Program/reconciliation remains a
compatibility workflow. **What:** Program is the accepted, replaceable,
technology-neutral projection of product meaning. **How:** every Program writer
follows `program-author.txt`; Genesis code then parses headings, links Uses,
resolves `[Type]` references, and enforces the public-symbol rule without asking
an LLM to interpret the format.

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
  the repository root or a nested subtree. `genesis seed init`, `program`, and
  `realize` also work immediately after `git init`, before the repository has
  its first commit.
  Help, `stack list`, `author-prompt`, and `agent-prompt` are project-free.
- Program authoring requires a seed but deliberately does not require stack.
  Realization and established implementation operations require the compact
  `genesis/stack.md` component ledger. Compatible legacy forms remain readable
  only for migration. Add technology through exact registered piece ids; the
  initial release does not research an unknown component.
  Atomic agents consume resolved package-owned component facts and permitted
  Project machine declarations. Only a compatible legacy expanded stack may
  contribute explicitly referenced Context files; do not add them to a new
  compact stack.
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

**Who:** Genesis controller code only. **What:** turn any accepted Program or
implementation path into exactly one established module and caller role.
**How:** read authoritative realization manifests first, use compatibility
filename inference only when permitted, build a reverse path index, and refuse
auxiliary, ambiguous, or unowned inputs before any atomic agent is started.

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
manifest. New architecture therefore enters the project only through reviewed
`realize`, explicit single-file `import`, reviewed project `convert`, the
documented target-bound `compile` followed by `move`/`rebind` when needed, or
explicit `rebind`.

## How Genesis decides which side changed

**Who:** Genesis controller code only. **What:** select the semantic direction
before deciding whether an agent is needed. **How:** compare the accepted
snapshot with current Program, complete owned implementation, dependencies,
types, applicable stack context, permissions, and any explicit Git base. The
six mode names below are deterministic facts placed into the atomic agent's
capsule.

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
explicit compilation hints and compatible legacy Context files, when present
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
the named destination will be rewritten. Ordinary synchronization freezes the
selected Program/implementation state, exact binding, stack context, and write
boundary, then validates the resulting structure. Candidate public identities
must remain compatible with the accepted binding; changing that architecture
requires the explicit rebind workflow. Behavioral meaning is verified by stack
Verify and project tests rather than a universal synchronization oracle.

A side that existed at the selected baseline and is now missing is treated as
an explicit deletion or rename, not as an instruction to recreate it.
Deletion and renaming are not inferred automatically.

## Which command should I use?

| Situation | Command |
| --- | --- |
| Create a new product-request skeleton without AI | `genesis seed init` |
| Propose Program from seed, review it, then install it | `genesis program`, then `genesis program --write` |
| Create a new empty stack skeleton without AI | `genesis stack init` |
| List bundled technology pieces and their dependencies | `genesis stack list` |
| Mechanically install known stack pieces and dependencies | `genesis stack add <piece...>` |
| Propose implementation from accepted Program, review it, then install it | `genesis realize [Program]`, then `genesis realize --write` |
| Inspect a module's environment, exact files, and target adapter | `genesis binding <Program-or-owned-file>` |
| Synchronize an established Program and implementation in the direction selected from their current changes | `genesis sync <Program-or-primary>` |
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

The command above only prints `agent.txt`. The host—Vibe64, another CLI agent,
or the developer—must actually supply that text to its conversational AI. That
outer AI edits ordinary project files and invokes Genesis. Genesis starts a
separate specialist atomic agent only after `sync`, `compile`, or `import`
needs translation; the two agents are not one continuing conversation.

For an ordinary currently supported change, that agent:

1. Reads the living seed, relevant accepted Program, compact stack, and managed
   implementation.
2. Edits `genesis/seed.md` when intended behavior, public data, a public
   boundary, externally meaningful failure, constraint, or reason changes.
3. Runs `genesis program`, reviews the complete Program/types diff, and installs
   that exact ready proposal with `genesis program --write`. It does not patch
   one Program module or `genesis/types.md` first.
4. Selects a registered technology change with `genesis stack add`, or edits
   only an allowed `### Project` machine fact under Capabilities, Execution
   environments, Environment, or Commands.
5. Runs `genesis status` and reviews the selected direction. Established
   executable modules support `PROGRAM_TO_IMPLEMENTATION`,
   `IMPLEMENTATION_TO_PROGRAM`, `RECONCILE_BOTH`, and `NO_CHANGE`; a change to
   the accepted physical binding or environment still requires explicit
   `genesis rebind` rather than ordinary synchronization.
6. Runs `genesis sync` for every affected established module. Sync validates
   exact direction, structure, ownership, and candidate write boundaries; it
   does not create a separate behavior contract, invocation plan, or behavioral
   observations.
7. Runs `genesis check`, the stack's declared Verify commands, and any required
   browser or other behavioral verification.
8. Routes anything learned by verification back to the source that owns it,
   synchronizes again, and stops only when another synchronization converges.

Genesis never needs a conversational approval response in this loop. The
controller edits ordinary project files and invokes deterministic CLI
commands. Initial and subsequent intentional product work both flow from the
living seed through a reviewed complete Program proposal. New construction is
split further: stack selection is independent, and `realize` produces a
reviewed implementation whose observable behavior must satisfy Program.
`convert` separately creates a saved adoption plan that a human or controller
reviews before invoking `convert --write`.

## Commands

Each section starts by naming the worker. “Genesis code” means deterministic
controller logic. “Agent” means an automatically invoked specialist Codex
session. “Project AI” means the separate conversational agent operated by the
developer or host application.

### `genesis stack init`

**Who:** Genesis code only. **What:** create the smallest editable stack file.
**How:** install a fixed Markdown skeleton through the guarded file installer;
no prompt, Codex process, catalog lookup, or technology decision is involved.

Creates the minimal stack skeleton:

```markdown
# Stack

## Components
```

It creates `genesis/` when necessary, invokes no AI, and never overwrites an
existing stack. Repeating it against the exact empty ledger converges.
`--dry-run` reports the file without creating it. Product description remains
in `genesis/seed.md`; choose registered components explicitly with `stack add`.

---

### `genesis stack list`

**Who:** Genesis code only. **What:** show which premade technology fragments
this installation knows. **How:** read and validate `stacks/pieces/*.md`, sort
their ids, and render their descriptions, dependencies, and conflicts; no
project and no AI are used.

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

**Who:** Genesis code only. **What:** add explicitly named known technology
pieces. **How:** resolve the catalog dependency graph, reject unknown ids,
cycles, or conflicts, write the compact exact component ledger, and derive its
hydrated projection. No prompt or Codex session is used.

Composes one or more known catalog pieces and their dependency closure into the
project stack:

```bash
genesis stack add jskit-mysql
```

The operation is deterministic and never invokes Codex. It validates cycles
and conflicts, preserves compatible project-only machine blocks, requires
manual separation when a legacy stack still mixes product or reusable prose,
installs the compact stack and projection atomically, and converges when
  repeated. If any requested piece is unknown, it fails with
  `STACK_PIECE_UNKNOWN`, changes nothing, and identifies `genesis stack list`
  as the complete set supported by the initial release.

---

### `genesis seed init`

**Who:** Genesis controller code only. **What:** create the minimal
`genesis/seed.md` request skeleton. **How:** one deterministic guarded write;
no AI, stack selection, or implementation work.

```bash
genesis seed init
```

It never overwrites an existing seed. Use `--dry-run` to preview the skeleton.
The developer or outer project AI supplies concise product meaning beneath
`## Provided`.

---

### `genesis program`

**Who:** deterministic controller code plus one `AUTHOR_PROGRAM` AI role.
**What:** propose the complete replacement public Program from the living seed
without selecting technology or creating code. **How:** the controller freezes
seed/current-Program/default authority, requires one bounded whole-Program
schema return, and validates every module, type, graph edge, dependency cycle,
and named default.

```bash
genesis program
genesis program --write
```

The ordinary command is non-writing. A valid proposal is kept privately and an
unchanged ordinary call reuses it with no model turn. One proposal invocation
has at most three high-reasoning turns in the same session. The built-in runner
shares an eight-minute wall-clock bound and 2 MiB of raw JSONL, with tools
disabled.
`--write` installs only the exact
ready proposal and starts no AI; a small journal rolls an interrupted install
forward on the next `--write`. Model generation itself is not resumable:
interruption before ready starts fresh on the next ordinary command.
`program --abort` discards generating or ready private work only before an
install journal exists. Lifecycle forms accept no path and cannot be combined.

---

### `genesis realize [Program]`

**Who:** deterministic controller code, one `REALIZE_PROJECT` builder, and
native stack commands. **What:** propose code and exact bindings from accepted
Program, then install only after review. **How:** Genesis freezes seed, Program,
defaults, stack, activated Agent Skills, technology profiles, ownership,
stack-managed substrate authority, and source. The builder edits one disposable
private worktree and returns one small proposal: each selected Program path,
its environment, one primary, and its public surfaces. Genesis inventories the
candidate, derives transport boundary evidence from exact cross-environment
Program Uses and one unique provider HTTP surface, and assigns remaining
ordinary auxiliaries to one deterministic selected Program owner. A selected
versioned substrate strategy separately attests the exact shared containers,
native ledgers, and derived projections changed by native tooling. Program
ownership and substrate authority are disjoint, existing substrate paths and
records are retained, and dirty or unrelated source cannot be adopted or
overwritten. Unchanged pre-existing unowned files remain unowned.
Deterministic checks validate coverage, derived ownership, surfaces, paths, and
Prepare/Verify results. Node command registrations are checked
before those lifecycle commands: only an exact single-token
`package.json#bin` identity with an owned JavaScript target is public, never an
npm script.

The built-in builder's at most three high-reasoning turns share one 18-minute
wall-clock bound and 2 MiB of raw JSONL. A repair receives only the remaining
byte/time allowance. There is no model-started, command/tool, file-change, or
tool-result-content quota. Action counts and deduplicated completed tool-result
bytes are informational telemetry only. Exhausting a built-in time or raw-JSONL
bound returns one bounded diagnostic and can never publish a ready proposal.

A failed native Prepare or Verify command contributes one bounded,
sensitive-value-redacted output tail to the repair diagnostic. The builder
repairs from that evidence instead of rerunning controller-owned verification.

The initial model-visible task view is capped at 48 KiB and contains only the
selected Program closure, applicable defaults, compact stack facts, activated
skill/profile instructions, and relevant ownership. Genesis still hashes the
complete receipt, stack projection, knowledge, ownership, and Git-visible tree
into the controller-side input identity, so omitted duplicate metadata cannot
make a stale proposal current.

The direct runner uses strict typed configuration and disables every recognized
capability except realization's explicit ordinary shell and unified-execution
tools. That finite tool profile is the best interface the installed Codex CLI
supports; streamed byte bounds, wall-clock termination, and same-group cleanup
remain built-in-runner mechanics, not a malicious-code security boundary.

```bash
genesis realize
genesis realize genesis/books-service.md
genesis realize --write
```

No operand selects the whole unbound Program. One operand selects one eligible
neutral module and its required closure. An already-bound module directs the
caller to `sync` or `rebind`; target-bound compatibility uses `compile`.
The ordinary command changes no project file. `--write` installs only the
unchanged ready candidate and starts no fresh AI.

Generation is not resumable. After interruption, repeat the ordinary command
to start one fresh attempt. `realize --abort` discards the current private
proposal and accepts no Program operand. Realization has no `--dry-run`: its
ordinary proposal is already non-writing.

---

### `genesis <file>`

**Who:** Genesis argument-parsing code. **What:** provide a short spelling for
ordinary synchronization. **How:** dispatch the unchanged input to
`genesis sync <file>`; any later AI work is exactly the sync flow described
below.

A shorthand for:

```bash
genesis sync <file>
```

---

### `genesis sync <file>`

**Who:** Genesis code always performs resolution, comparison, validation, and
installation. One atomic synchronizer agent is invoked only when the selected
supported mode requires translation. **What:** currently, apply accepted
Program meaning to one established module and all implementation it owns.
**How:** code builds a three-way capsule and starts the agent with
`atomic-base.txt`, the selected target prompt, and one bounded candidate
snapshot. The no-tools agent returns only a schema-constrained report and
candidate operations; the controller validates the whole list against the
exact write boundary before applying it. Target analyzers check structural
linkage and syntax before guarded installation and checkpointing. Behavioral
verification belongs to the selected stack's Verify command and project tests.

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

For ordinary executable synchronization, Genesis freezes the accepted Program,
exact binding, applicable stack context, and write boundary before the Atomic
runner. It rechecks authority, structure, and exact bytes during installation.
Implementation-first and both-changed modes use the same bounded candidate and
structural validation. Ordinary sync never manufactures a new binding to make
changed public identities executable, and it never creates a behavioral oracle
to guess whether arbitrary behavior is correct.

A per-module lock covers discovery, generation, installation, verification,
and checkpointing. Another live synchronization of the same module fails with
`PAIR_BUSY`; abandoned local locks can be recovered after their bounded stale
period.

If AI work is required, Genesis creates an isolated candidate and runs pinned
`gpt-5.6-sol` with xhigh reasoning. The controller inventories the complete
selected module, previous/current state, reachable public interfaces and types,
retained inputs, relevant native manifests, selected execution environment,
applicable stack components, target instructions, explicit hints, and exact
write boundary into a bounded prompt snapshot. The candidate itself is never
mounted in the model namespace.
The default runner ignores ambient Codex rules and user configuration and
disables every model-controlled local file, shell, code, application, plugin,
browser, network, delegation, and permission-request capability. The model
returns one schema-constrained report plus a finite ordered operation list.
Genesis validates the whole list before applying any UTF-8 candidate write or
authorized deletion; a rejected path reveals no host content and applies
nothing. Codex transport, its authentication file, private candidate-specific
role state, the response schema, and one report file are contained by a
separately probed outer Linux bubblewrap. Authentication is usable by the Codex
transport process but unreachable through model tools or model-launched
processes because those capabilities do not exist. If the outer boundary is
unavailable, Atomic compilation fails closed before a model turn.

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
context. It stops and tells the developer which registered component or
Project-only declaration is missing. The Program/implementation pair remains
untouched until the developer updates the explicit stack and reruns the module.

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

These checks establish structural conformance only. Ordinary synchronization
does not interpret general Program prose, generate behavioral expectations, or
exercise public workflows. A successful single-module synchronization still
requires `genesis check`, the selected stack's Verify command, and the
project's normal behavioral, integration, and visual verification. Pair
synchronization deliberately does not enforce project-wide golden-rule
consumer counts while a Program graph may still be under construction.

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

### `genesis binding <file>`

**Who:** Genesis code only. **What:** explain the established module-to-files
binding. **How:** parse ownership manifests, build reverse claims, resolve the
declared execution environment and target adapter, and return normalized
metadata. It reads no prompt, invokes no Codex agent, and writes nothing.

Resolves architecture without invoking Codex or writing:

```bash
genesis binding genesis/orders.md
genesis binding src/orders.js
genesis binding src/orders/format.js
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

**Who:** Genesis code only. **What:** determine what a later sync would need to
do. **How:** resolve ownership, load the private checkpoint or requested Git
base, compare Program and every owned implementation file, hash reachable
dependencies and applicable stack context, and select a mode. It does not run
the atomic prompt, native tools, or installation.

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

**Who:** You make the architectural declaration by choosing `import`; Genesis
code proves the file is eligible; one atomic synchronizer agent drafts Program.
**What:** turn one closed, unowned implementation file into a public Genesis
module without restructuring a wider subsystem. **How:** deterministic source
and consumer analysis supplies boundary evidence, then `atomic-base.txt` plus
the file's target prompt runs in `CREATE_PROGRAM` mode. Preview is the default;
`--write` installs only the validated Program, types, realization, and
projection.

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
changes neither the working tree nor private accepted state. The candidate is
not a saved approval artifact; a later `--write` performs and validates a new
import run. Rebind and conversion are different: their previewed proposal or
plan is deliberately saved for exact later application.

Installation is explicit:

```bash
genesis import src/calculate-total.js --write
```

For ambiguous or multi-file architecture, use `genesis convert`.

---

### `genesis compile <Program>`

**Who:** Genesis code forces the allowed direction; an atomic synchronizer
agent writes implementation when work is required. **What:** realize current
Program without accepting an implementation-originated meaning change.
**How:** the same bounded capsule, `atomic-base.txt`, and selected target prompt
are used as sync, but the controller permits only
`CREATE_IMPLEMENTATION`, `PROGRAM_TO_IMPLEMENTATION`, or `NO_CHANGE` and
rejects reconciliation in the opposite direction.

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

Use ordinary `sync`, rather than `compile`, for those executable reverse and
reconciliation modes. It preserves the accepted physical binding and applies
the same exact structural candidate boundary in either direction.

Compilation may update the primary, exact auxiliaries already recorded in
ownership, and new regular private files below its deterministic auxiliary
root. It cannot edit Program or `genesis/types.md` in this direction.
It cannot change the committed realization or execution environment; use
`rebind` for that architectural operation.

`compile` writes by default; `--dry-run` previews the complete candidate
without installing or checkpointing it.

---

### `genesis move <module> <new-Program-path>`

**Who:** Genesis code only; the command itself records your explicit rename
decision. **What:** change Program identity, and when explicitly requested by a
compatible target-bound destination, move its physical realization too.
**How:** ownership and source analyzers compute exact Program links, imports,
package targets, paths, projections, and checkpoints to rewrite. The complete
preview is validated and installed atomically without a prompt or Codex agent.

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

**Who:** You or the project AI selects the new target and environment. Genesis
code freezes and validates that decision; the normal atomic compiler agent
creates the candidate; native stack tools verify it. **What:** change one
module's implementation technology or location while preserving Program
meaning and the old implementation as compatibility evidence. **How:** a
private schema-v3 realization is compiled through `atomic-base.txt` plus the
new target prompt and explicit migration hints. The controller checks Program
identity, consumers, manifests, exact files, and stack commands before it
offers the same candidate for `--write`.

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

**Who:** Genesis code only; you authorize deletion by repeating the preview
with `--write`. **What:** remove one genuinely unused established module.
**How:** deterministic Program-graph, import, ownership, package-exposure, and
checkpoint analysis builds the exact deletion set. No AI rewrites callers or
decides that an exposure is safe to remove.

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

**Who:** Genesis code selects and orders modules. Each selected module then
uses its own ordinary sync flow and, only if needed, its own atomic Codex
session. **What:** reconcile the established modules affected by the current
Git diff. **How:** changed paths are mapped through exact ownership and Program
dependencies, then processed one at a time in dependency-safe deterministic
order. Agents do not share memory; every module receives its complete bounded
capsule, atomic prompt, and target prompt.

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

**Who:** Genesis code performs inventory and source-graph analysis. A
conversion-planner agent is invoked only for unresolved architectural
decisions. **What:** create, but do not apply, a complete adoption plan for
existing or partially compliant source. **How:** the planner receives
`conversion-planner.txt`, the deterministic inventory, required external
boundaries, selected stack/context, and ordered hints. It may write only its
proposal in the isolated candidate, cannot browse or install tools, and must
block when evidence or stack guidance is insufficient. Genesis validates and
saves the resulting plan privately. The planner runs only after the compact
registered stack validates; missing technology facts stop before any model
turn and direct the developer to `genesis stack list` and `genesis stack add`.

Creates a reviewed, preservation-first adoption plan for an existing or
partially compliant codebase.

Examples:

```bash
genesis convert
genesis convert src/
genesis convert src/server src/client
genesis convert src/stock \
  --hint "JSKIT generated the stock CRUD through its native package command."
genesis convert genesis/stock.md \
  --hint "JSKIT generated the stock CRUD and supplied this Program contract."
```

Without paths, it considers the project.

Directory paths define an **adoption scope**. File paths are **sparse
architectural anchors**. Genesis does not require the caller to reconstruct
every path created by a generator: from one anchor it may discover an
evidence-backed family containing a primary elsewhere, private support,
registration, routes, tests, migrations, native manifests, and generator lock
records.

Both forms are adoption selections rather than hard read boundaries. Genesis
may use bounded callers, dependencies, tests, manifests, and existing Program
elsewhere as evidence. For a file-anchor plan, every related path outside the
exact anchor carries structured relationship evidence, and every concurrent
Git-visible change is classified as related or explicitly unrelated. A
related retained record can remain direct project source without becoming
owned implementation; a related path deliberately classified outside managed
implementation becomes a reviewed final artifact. Unrelated files remain
untouched; an ambiguous possible relationship blocks instead of being guessed.

There is one deliberate fast path: explicitly selecting both a target-bound
Program such as `genesis/src/orders.js.md` and its exact counterpart
`src/orders.js` retains deterministic incomplete-pair repair. To ask Genesis
to discover a broader native-generator family, pass one representative anchor
instead of enumerating the pair.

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

When an unestablished `genesis/...md` file already exists, it remains
authoritative whenever the reviewed related closure uses it—not only when the
caller selected that Program or its exact target-bound counterpart. Genesis
inventories every such readable contract with its hash, validity, Boundary,
public surface, and optional primary. The planner retains its exact identity,
boundary, and public symbols; application preserves its bytes and binds the
discovered implementation family through realization metadata. Genesis does
not redraft or silently repair it. A mismatch blocks so the developer can
deliberately correct the Program, implementation, or reviewed architecture.
The framework does not need to invoke Genesis internally.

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
- Permit an otherwise internal callable or ordinary-value module only when
  every public symbol serves at least two independent production Program
  modules. A stack-declared indivisible generator bundle containing only
  structured values may remain one shared module when at least two Program
  modules directly import the bundle and every value has a direct consumer.
  This exception never applies to functions.
- Treat one-leading-slash imports in JavaScript, Vue, and HTML as
  project-root-relative only when the normalized target is an exact visible
  project file; ignore query strings and fragments, and never treat `//` or
  traversal as local evidence.
- Internalize or remove unconsumed helper exports from a genuine external
  primary instead of copying implementation conveniences into Program.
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

Before semantic planning, compatibility conversion may inspect whether its
technology context is incomplete. If so, conversion stops before planning;
the developer must add an exact registered component or compatible
Project-only machine declaration, then retry.
The planner, Program-drafting pass, and implementation-alignment pass receive
the resolved compact component knowledge and allowed Project machine facts. A
compatible legacy expanded stack may additionally supply its explicit Context
files. Whole-project planning may inspect broad source evidence because it is
selecting architecture, but physical proximity alone never establishes a
boundary, ownership, or convention. Conversion can preserve an existing
implementation, but it may not silently invent a different framework or
library environment from the supplied project context.

Planning does not modify Program, implementation, or `genesis/stack.md`. If
the semantic planner identifies missing stack context, conversion stops with
the exact missing fact and affected paths. The developer may add a registered
component with `genesis stack add` or author a compatible Project-only machine
declaration, then create a fresh plan. The validated
conversion plan is saved privately as `genesis/convert/plan.json` below the
active worktree's Git directory. The plan records the branch, `HEAD`, project
subtree, selected scopes and file anchors, exact input states, working-tree
change set, deterministic inventory, source graph, evidence-backed anchor
expansion, explicitly unrelated changes, semantic proposal, and a
content-derived plan ID.

Running `genesis convert --dry-run` has the same non-installing planning
direction as running it without `--write`; both may replace the private saved
plan, but neither changes stack, Program, or implementation. A converged scope
performs no AI call and produces a converged plan.

This command assimilates and preserves an existing implementation. It is not
the deferred clean-room reconstruction command that would create a separately
re-architected codebase from legacy evidence.

---

### `genesis convert --write`

**Who:** Genesis code executes the reviewed journal. Program-drafter agents and
implementation-alignment agents handle only modules needing semantic work;
native stack tools verify the converted project. **What:** apply exactly the
saved architecture without asking another agent to redesign it. **How:**
Program passes use `conversion-program.txt` plus `program-author.txt`;
implementation passes use `conversion-implementation.txt`. Deterministic
actions avoid AI, at most two independent Program drafts run concurrently,
shared-type writes serialize, and every action is mechanically validated and
journaled before installation.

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
- A clean starting worktree for whole-project and directory-scope conversion.
  A schema-version-three plan whose selections are all file anchors may begin
  from the exact dirty state it reviewed, because generated output and
  unrelated concurrent work are both frozen and classified in that plan.
- A non-blocked saved plan.

It executes the plan in ordered, journaled phases:

1. **Genesis code** repairs deterministic metadata or already established
   partial modules.
2. **Program-drafter agents** draft every new Program module that does not
   already exist against one exact linker table containing
   all reviewed public providers, already established Genesis providers, and
   every implementation classification. Independent modules in the same
   dependency layer may be drafted in two isolated candidates at once. Two is
   the hard worker limit; installation and journal advancement remain serial
   and path-stable. If both drafts change `genesis/types.md`, the later draft is
   discarded and regenerated serially against the accepted type registry.
   Every existing related Program selected by the reviewed proposal skips this
   phase and remains byte-for-byte unchanged, whether or not it was the
   caller's anchor.
3. **Genesis code** links and validates the complete Program graph before any
   implementation move.
4. **Implementation-alignment agents** align modules that have reviewed moves,
   code edits, or test migrations with the fixed Program. When every source
   already equals its target and the plan requests no implementation or test
   change, **Genesis code** adopts the precious implementation without another
   AI turn.
5. **Genesis code** establishes ownership and projections, then records
   intentional final artifacts.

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

**Who:** Genesis recovery code decides whether continuation is safe. It resumes
the same specialist Codex session only when a preserved candidate still needs
repair. **What:** continue the exact reviewed conversion rather than restart
completed work. **How:** compare the journal's before/after states with actual
files; record already installed actions, install mechanically valid preserved
candidates, or pass accumulated diagnostics back to the original module agent.
Changed or mixed state blocks.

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

When conversion reached native verification, resume may accept an exact owned
repair only after ordinary synchronization has reconciled it under applicable
structural authority. For a reconciled repair, every established module must be
current, the complete read-only Program check and selected stack verification
must pass, no conversion gap may remain, and every changed path must be owned
or written by the journal. Any unrelated input change still blocks.

Code-first initialization is outside this workflow. New construction uses the
separate Program and realization transactions.

---

### `genesis convert --abort`

**Who:** Genesis code only. **What:** discard private conversion planning and
candidate state when none of it reached the project. **How:** inspect the
journal and every prepared file's before/after state; remove private records
only when the project is provably untouched. No prompt or agent is invoked.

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

**Who:** Genesis code only. **What:** validate the complete readable Program,
stack, ownership, environments, and generated indexes. **How:** deterministic
Markdown parsers, graph linking, ownership and adapter validators, source
analysis, and stable JSON projection builders run locally. `check` invokes no
Codex agent and no application test command.

Performs deterministic project-wide structural validation without invoking an
LLM.

```bash
genesis check
```

It checks:

- The presence and structure of `genesis/stack.md`, without treating it as a
  Program provider or generating a City projection for it.
- The legacy compatibility contract or the compact component ledger, package
  manifest identities, dependency closure, conflicts, and allowed Project
  machine blocks.
- Named execution environments, kinds, applicable installed components,
  constraints, and permitted dependency directions.
- The exact stack-command grammar, while regenerating its deterministic
  `.genesis/stack.json` operational projection.
- For compatible legacy expanded stacks only, referenced Context-file
  containment, existence, regular-file status, UTF-8 content, uniqueness, and
  size limits.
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

**Who:** Genesis code reads a packaged text file; a developer or external
project AI decides what to do with it. **What:** expose the canonical rules for
writing Program Markdown. **How:** print `prompts/program-author.txt` exactly.
This command does not start Codex, inspect a project, or edit a file.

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

**Who:** Genesis code reads a packaged text file; the host application,
developer, or conversational project AI consumes it. **What:** teach that
outside AI how to develop a Genesis-managed project correctly. **How:** print
`prompts/agent.txt` exactly. Genesis itself remains non-interactive and does
not start or steer that project AI.

Prints the canonical low-level workflow for the external AI that talks to the
user and develops a Genesis-managed project:

```bash
genesis agent-prompt
```

It tells that agent which source owns each kind of meaning:

- Features, intended behavior, shared public data, and public composition change
  the living `genesis/seed.md`, then one reviewed complete `genesis program`
  proposal replaces Program and `genesis/types.md` together.
- Registered technology changes use `genesis stack add`; the compact stack may
  otherwise contain only allowed Project machine facts.
- Private algorithms and framework mechanics remain implementation concerns;
  they do not become Program merely to force a synchronization direction.

The semantic promotion audit still distinguishes implementation mechanics from
missing product meaning:

- Leave Program unchanged when it already states the required observable
  behavior and the repair changes only its realization.
- Update the living seed and install a complete reviewed Program proposal when
  the repair changes or reveals missing product meaning.
- Select a registered stack component or add an allowed Project machine fact
  when the repair reveals a project-wide technology decision.
- Never copy private helpers, algorithms, framework workarounds, CSS mechanics,
  or temporary structures into Program merely because a repair used them.

That classification governs reverse synchronization. For a module with
registered executable surfaces, direct implementation-first or both-changed
work freezes the old meaning and the first valid candidate Program separately;
one exact implementation must pass their union through the accepted public
binding. After that freeze, repairs are implementation-only and cannot revise
the candidate Program. Living-seed-to-whole-Program authoring is the normal loop
for intentional product changes.

For a supported forward change, it then requires synchronization, a second
unchanged synchronization that converges without another patch, structural
checks, and the project's normal behavioral or browser verification before
declaring the change complete.
Genesis itself remains non-interactive; this prompt is the contract between
the low-level CLI and a conversational controller such as Vibe64.

It requires no project and invokes no AI. It prints the installed prompt
verbatim; `--json` emits that text as a JSON string.

---

### `genesis --help`

**Who:** Genesis CLI code only. **What:** explain syntax, workflow order, and
examples. **How:** render its built-in command catalog, with ANSI presentation
only for an interactive color terminal. No project, prompt, or AI is involved.

Displays current command syntax and options without requiring a Git project.
The concise output points to:

```bash
genesis help --verbose
```

Verbose help explains every command in approximate workflow order—seed,
reviewed Program, stack selection, reviewed realization or adoption, ordinary
synchronization and validation, then agent instructions. Lifecycle forms stay
beside their parent operation. It then provides miniature tutorials for creating and
changing a new Genesis project and for adopting an existing project.
`genesis --help --verbose` is an equivalent spelling. Interactive verbose help
color-codes headings, command signatures, and example shell commands.
Redirected output stays plain unless `FORCE_COLOR` explicitly enables color;
`NO_COLOR` disables it.

## Common options

**Who:** Genesis argument-parsing code reads these options before it selects a
worker. **What:** they change the scope, direction, installation policy, or
output format of the requested operation. **How:** the parser rejects
unsupported combinations before a controller, specialist agent, or native
tool starts; an option never grants an agent a wider write boundary than the
underlying command.

| Option | Accepted by | Exact effect |
| --- | --- | --- |
| `--project-root <path>` | `seed init`, `program`, `realize`, stack operations, `sync`, `status`, `binding`, `import`, `compile`, `move`, `rebind`, `remove`, `convert`, `check` | Uses that explicit project root instead of the current directory. |
| `--base <revision>` | `sync`, `status`, `import`, `compile`, `sync --changed` | Resolves the revision to a commit. For one module it replaces private accepted state as the comparison baseline; for `--changed` it selects changed paths from that commit. |
| `--hint <text>` | One-module `sync`, `import`, `compile`; planning-only `convert` | Appends one ordered bounded realization fact to the atomic compiler or conversion capsule. Repeat it as needed. It is refused for `sync --changed` and for conversion write/resume/abort. |
| `--target <path>` | New `rebind` proposal or matching `rebind --write` | Selects the requested exact primary implementation; it never changes architecture during ordinary sync. |
| `--environment <id>` | New `rebind` proposal or matching `rebind --write` | Selects a declared environment, defaulting to the current environment when omitted. |
| `--dry-run` | `seed init`, `stack init`, `stack add`, `sync`, `import`, `compile`, `move`, `convert` | Prevents the command's normal project installation and accepted checkpointing. Program and realization proposals are already non-writing and therefore do not accept it. |
| `--write` | `program`, `realize`, `import`, `rebind`, `remove`, `convert` | Installs only an already-ready Program or realization proposal, a single-file import, an unchanged ready rebind proposal, an explicitly previewed removal, or a reviewed conversion plan. |
| `--json` | Every operational command | Emits one complete result on standard output or one structured failure diagnostic on standard error, with no interleaved progress prose. |
| `--jsonl` | Every operational command except text-only prompt output | Emits ordered progress records followed by exactly one `genesis.result` record on standard output. A failure emits one `genesis.error` record. It cannot be combined with `--json`. |
| `--changed` | `sync` only | Selects a Git-diff-driven batch and cannot be combined with a module path. |
| `--resume` | `convert`, `rebind` | Continues the exact active durable run and candidate session. Program and realization generation deliberately do not support resume. Conversion resumption is a writing operation and cannot be combined with `--dry-run`. |
| `--abort` | `program`, `realize`, `convert`, `rebind` | Explicitly discards safe unfinished private work without changing the project. |
| `-h`, `--help` | CLI | Displays help. |
| `--verbose` | Help only | Expands help with command explanations and miniature tutorials. |

`--write` and `--dry-run` cannot be combined. Unsupported options, missing
option values, extra paths, and inapplicable combinations fail before any
project operation begins.

Options do not silently change who performs the work. In particular,
`--dry-run` prevents installation; it does not turn an AI-backed operation
into a cheap deterministic inspection. A dry-run `sync`, `compile`, or
`import` may still start Codex and native tools. Use
`status` or `binding` when only deterministic inspection
is needed. `--json` and `--jsonl` change presentation, not the underlying
workers or validation.

In human-output mode, lifecycle progress goes to standard error and results,
diffs, and diagnostics go to standard output. With `--jsonl`, model reasoning
summaries, candidate-file activity, verification phases, and Genesis lifecycle
events are streamed as bounded structured records. Genesis does not expose
private chain-of-thought; it forwards only the progress summaries emitted by
the pinned Codex process.

## Exit status

**Who:** Genesis CLI code chooses the process status from the validated
controller result or caught diagnostic; a specialist agent cannot choose it.
**What:** the status lets a person, shell script, or host application
distinguish success, an expected semantic block, and an execution failure.
**How:** human, JSON, and JSONL output all map the same final result to the
codes below.

- `0`: the operation completed, was unchanged/converged, or `status` reported
  a pending synchronization.
- `2`: synchronization/conversion returned a semantic `blocked` result or
  `check` found an invalid Program tree.
- `1`: argument validation, environment, Git, candidate validation,
  concurrency, installation, verification, or another execution failure.

## Persistent state and Git

**Who:** Genesis controller code writes and reads every generated or private
record in this table. The user or project AI authors the committed sources
named in the first rows and reviews all resulting worktree changes. Specialist
agents write only inside isolated candidates; they never update private Git
refs or operational records directly. **What:** the records separate durable
project authority from reproducible indexes and private operational work.
**How:** guarded installation moves accepted candidate files into the
worktree, while Git objects and files beneath the actual Git directory retain
checkpoints, locks, journals, and unfinished work without polluting branch
history.

| Location | Purpose | Commit it? |
| --- | --- | --- |
| `genesis/seed.md` | The living product description. Edit it as the application grows; it remains the input to future complete Program proposals. | Yes. |
| `genesis/stack.md` | The compact technology-component ledger plus optional `### Project` facts only under Capabilities, Execution environments, Environment, or Commands. Product/app prose belongs in seed, not stack. | Yes. |
| Legacy Stack Context files | Compatibility-only project facts referenced by an older expanded stack. New compact stacks use Agent Skills for reusable technology guidance and Genesis profiles for Program mapping. | Yes, while the legacy stack remains. |
| Other discoverable `genesis/**/*.md` | The accepted readable Program projection, including shared types. Intentional product changes replace it through `genesis program --write`; compatibility conversion and synchronization retain their explicit writers. | Yes. |
| Target files and exact owned auxiliaries | Precious managed implementation. New private files normally use the conventional auxiliary root; framework-fixed paths may remain elsewhere. | Yes. |
| `.genesis/ownership/**/*.md.json` | Authoritative versioned realization: stable Program identity, selected environment, exactly one primary, exact auxiliaries, and reviewed boundary evidence. | Yes. |
| `.genesis/index/**/*.md.json` and `.genesis/index/realizations.json` | Deterministic semantic City projections and aggregate reverse realization index regenerated by `check` or synchronization. | Normally no; they are reproducible cache. |
| `.genesis/stack.json` | Deterministic projection of stack source hashes, package-owned skill/profile knowledge, component provenance, execution-environment graph, and Prepare, Develop, and Verify argv. | Normally no; it is reproducible cache. |
| `.genesis/final-artifacts.json` | Exact reviewed files/directories intentionally retained outside Genesis conversion. | Yes, when used. |
| `refs/worktree/genesis/state` | Per-worktree accepted snapshots, dependency/context hashes, and module checkpoints. | No; it is a private Git ref and is not ordinary branch or push history. |
| `<git-dir>/genesis/synchronization/` | Unfinished atomic module candidates, isolated candidate Git metadata, raw Codex events, reports, validation diagnostics, and resumable Codex thread identities. Successful, blocked, or completed dry-run candidates are removed. | No; private operational state. |
| `<git-common-dir>/genesis/proposals/<project-identity>/` | The one project-scoped current Program-or-realization proposal: frozen input identity, exact candidate manifest, installation-plan identity, and small roll-forward install journal. Model-generation sessions and failed pre-ready attempts are not resumed. | No; private operational state. |
| `<git-dir>/genesis/convert/` | Reviewed conversion plan, phased recovery journal, rejected per-action candidates, accumulated diagnostics, and resumable Codex session identities. | No; private operational and diagnostic state. |
| `<git-dir>/genesis/rebind/` | Frozen proposal inputs, durable alternative realization, verification evidence, recovery journal, diagnostics, and resumable Codex session identity. | No; private operational and diagnostic state. |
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

An embedding application takes the role played by the CLI and developer in the
tutorial. Deterministic functions run entirely in Genesis code. AI-backed
functions use the same installed prompts and isolated Codex runner as the CLI
unless the caller supplies a replacement runner. Realization accepts only its
project, optional single Program scope, lifecycle action, event callback, and
optional builder runner; stack-specific operation comes from activated skills
and profiles rather than embedding callbacks.
Replacing a runner changes who executes the prompt turn, not its capsule,
candidate boundary, result contract, or mechanical validation. A framework
handler runs synchronously inside that callback; Genesis has no one-shot
`--prompt` command that would strand a private workspace or pretend generation
can resume later.

The package's main export exposes the same engine for embedding:

```js
import {
  addStack,
  authorProgram,
  buildProgramProjection,
  checkProgram,
  convertProject,
  definePromptRunner,
  initializeSeed,
  initializeStack,
  inspectRealization,
  listStackPieces,
  moveModule,
  parseProgram,
  readAgentPrompt,
  readProgramAuthorPrompt,
  realizeProject,
  rebindModule,
  removeModule,
  statusFile,
  syncChanged,
  synchronizeFile
} from "genesis-compiler";
```

- `parseProgram(source, options)` parses Program deterministically and returns
  diagnostics rather than asking AI to interpret malformed structure.
- `buildProgramProjection(request)` creates the schema-version-four projection in
  memory without writing it.
- `readProgramAuthorPrompt()` returns the installed authoring prompt.
- `readAgentPrompt()` returns the installed external project-agent workflow.
- `definePromptRunner(handler)` adapts a framework-owned agent executor to the
  Program/realization runner callback. Each call receives one frozen handoff
  containing absolute workspace/schema/result paths, the complete prompt,
  mode, turn, prior session id, frozen input identity, and advisory
  `availableBounds` containing only the built-in runner's remaining
  `jsonlBytes` and `modelMilliseconds` hard bounds. The handler completes that
  turn and returns its structured result plus a stable session id; Genesis
  still validates the result and candidate mechanically. Framework execution
  limits remain framework-owned.
- `initializeSeed(request)` creates the minimal product-request skeleton
  deterministically and never overwrites an existing seed.
- `authorProgram(request)` asks one `AUTHOR_PROGRAM` role for the complete
  replacement Program and validates it mechanically. It makes at most three
  same-session turns. Its built-in runner shares eight wall-clock minutes and
  2 MiB of raw JSONL with tools disabled and no action-count guard; an unchanged
  ready proposal or accepted Program uses zero
  model turns. `write: true` installs only the ready proposal with roll-forward
  journal recovery, while `abort: true` discards pre-install private Program
  work. The request has no `resume` field; interrupted generation restarts.
- `listStackPieces()` returns the validated built-in stack-piece catalog with
  each piece's id, description, dependencies, conflicts, and source hash.
- `initializeStack(request)` creates the minimal `genesis/stack.md` skeleton
  without AI and never overwrites a nonempty stack; library writes default to
  `true`.
- `addStack(request)` mechanically composes known pieces and their dependency
  closure; an unknown piece fails explicitly and changes nothing.
- `realizeProject(request)` asks one `REALIZE_PROJECT` builder to implement the
  selected closure and return only environments, primaries, and public surfaces
  from the frozen seed, Program, stack, skills, profile, ownership, and source.
  Genesis derives the exact file ownership and transport evidence. It accepts
  zero or one Program path, makes at most three turns, and its built-in runner
  shares the 18-minute and raw-JSONL bounds described above without an action or
  tool-result-content quota. It has no resume control. `write: true` installs
  only the ready proposal; `abort: true` discards it.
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

Program authoring, realization, synchronization, and conversion accept an
optional role runner. For Program and realization, callers may pass either the
existing raw callback or the callback returned by `definePromptRunner()`.
Tests and embedding applications can replace that boundary; otherwise Genesis
uses the installed default. A custom callback receives advisory built-in bounds
but Genesis does not reject its result for elapsed time, reported output bytes,
or observed action/tool-result telemetry. Realization-specific technology
knowledge comes only from the exact activated Agent Skill and Genesis technology
profile frozen into its input identity.

## Verification suites

**Who:** Node's test runner and the repository's native test code execute these
suites; no Genesis compiler agent writes or repairs source during the test
command. **What:** they distinguish portable public behavior from checks of
this particular JavaScript realization. **How:** package scripts select the
public, structural, adapter, implementation, or complete test set shown below.

Genesis separates behavioral parity from checks coupled to this JavaScript
realization:

```bash
npm run test:public
npm run test:program-structure
npm run test:adapters
npm run test:implementation
npm test
```

- `test:public` is the complete public-contract regression suite. It enters only through the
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

**Who:** Initialization, reviewed conversion, or a project architect chooses
the environments and realization bindings. Atomic module agents merely follow
those choices. **What:** one Program graph can span browser, server, command,
or other runtimes without pretending every call is in-process. **How:** stack
declares permitted environment edges, ownership binds each Program to a target
adapter, and paired transport evidence lets deterministic validation connect
the semantic Use while keeping routes and serialization out of Program.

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

For every installed target, two pieces work together. The specialist atomic
agent receives the target's prompt and writes candidate source; Genesis
controller code runs that adapter's deterministic analyzer and public-surface
checks. The prompt does not certify its own output.

Genesis currently ships installed target adapters for:

- JavaScript `.js` and `.mjs`, using `prompts/javascript.txt` for generation
  and the JavaScript source analyzer for deterministic validation.
- Python `.py`, using `prompts/python.txt` and the system `python3` AST without
  executing project source.
- Vue single-file components `.vue`, using `prompts/vue.txt` and the Vue
  structural analyzer.
- HTML documents and fragments `.html`, using `prompts/html.txt` and the HTML
  structural analyzer.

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
relationship. A compact stack resolves package-owned component knowledge and
only its narrow Project machine facts; it has no broad Context-file extension.
Compatible legacy expanded stacks may retain explicit Context references, but
physical neighbors never become context. The compiler receives only the
selected environment and applicable bounded technology facts.

Genesis intentionally does not yet add a universal distribution-unit manifest:
the neutral self-host, JSKIT proof, and Python rebind are expressible with
stack, realizations, and native manifests. Distribution metadata should be
introduced only when a concrete delivery operation cannot be represented by
those existing authorities.

> Genesis changes only an established module selected through explicit
> realization metadata or documented compatibility shorthand. Ordinary sync
> never chooses architecture. When ownership is missing or ambiguous, it
> refuses rather than deciding that a support file is a public module.
