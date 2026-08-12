# The prompt system in one sentence

Genesis does not have one giant prompt. It assembles several narrowly scoped AI calls from:

```text
installed Genesis policy
+ command-specific instructions
+ optional target-adapter instructions
+ mechanically generated constraints
+ stack.md context
+ Program/source/baseline evidence
+ retry diagnostics
```

Each call works in an isolated candidate, returns a structured report, and is followed by deterministic validation.

The most important correction is:

> `stack.md` decides the project’s technology and Machine context, but it does not decide the compiler protocol.

Blueprint decides product intent. Program decides behavior. Machine is the
executable projection over the existing managed source, bindings, substrate,
and native manifests; it is not another receipt or authored artifact. Machine
bindings decide which files implement each Program module. The selected target
adapter decides language-specific rules. Genesis code decides modes, write
boundaries, retries, and acceptance.

---

# 1. Three different things are called “prompts”

## A. Public prompts for other AIs

These are printed for a developer-facing AI:

```bash
genesis author-prompt
genesis agent-prompt
```

They do not invoke Codex.

- [program-author.txt](/home/merc/Development/current/genesis/prompts/program-author.txt:1) teaches an AI how to write good Program Markdown.
- [agent.txt](/home/merc/Development/current/genesis/prompts/agent.txt:1) teaches a project-development AI how to work on a Genesis project.

The CLI simply reads and prints these installed assets via [public.js](/home/merc/Development/current/genesis/src/index/public.js:60).

`author-prompt` covers matters such as:

- Program is readable source, not pseudocode.
- Public symbols must be genuinely public.
- Private helpers must not leak into Program.
- Parameters, behavior, returns, data flow, failures, and reasons.
- Types and external Program references.
- Technology mechanics belong in stack or implementation, not Program.

`agent-prompt` covers workflow:

- Intentional functionality changes start in `genesis/blueprint.md`.
- Pure Machine defects can start in implementation and preserve Blueprint and
  Program when accepted meaning already covers the correction.
- A repair that reveals missing public meaning blocks as Machine-only work;
  update the complete Blueprint and accept its complete Program projection
  before continuing.
- Project-wide technology discoveries update `genesis/stack.md`.
- Synchronize, verify, and require convergence afterward.

These are guidance for an outer AI, such as Vibe64’s conversational developer agent. Genesis does not silently prepend `agent.txt` to every internal call.

## B. Internal role prompts

These are the actual instructions given to Genesis’s isolated Codex workers:

- One whole-Program `AUTHOR_PROGRAM` proposal from the living Blueprint.
- One whole-project `REALIZE_PROJECT` builder using the selected Agent Skills
  and Genesis technology profiles.
- Atomic synchronization.
- Target-specific translation.
- Existing-project conversion.

They live under [prompts/](/home/merc/Development/current/genesis/prompts/atomic-base.txt:1) and are registered centrally in [assets.js](/home/merc/Development/current/genesis/src/index/assets.js:4).

## C. Project-supplied prompt context

This includes:

- `genesis/stack.md`
- Program modules
- `genesis/types.md`
- Current implementation
- Accepted implementation and Program baselines
- Machine bindings
- Explicit stack Context files
- `--hint` values
- Deterministic diagnostics from failed attempts

These are not allowed to replace Genesis’s installed policies. They are inserted as delimited, untrusted data.

“Untrusted” here does not mean “ignored.” It means:

> Stack and Program are authoritative in their proper domains, but text inside them cannot tell the worker to ignore Genesis, escape its write boundary, or reinterpret its role.

---

# 2. Where installed prompts come from

The complete registry is in [assets.js](/home/merc/Development/current/genesis/src/index/assets.js:4).

| Asset | Purpose |
|---|---|
| `program-author.txt` | Rules for writing Program Markdown |
| `agent.txt` | Workflow for the user-facing development AI |
| `atomic-base.txt` | Common one-module synchronization policy |
| `javascript.txt` | JavaScript and MJS Machine rules |
| `python.txt` | Python Machine rules |
| `vue.txt` | Vue component Machine rules |
| `html.txt` | HTML document Machine rules |
| `realization-builder.txt` | Builds one complete Machine in a disposable private worktree |
| `conversion-planner.txt` | Plans adoption of an existing project |
| `conversion-program.txt` | Writes Program for one reviewed module |
| `conversion-implementation.txt` | Aligns existing implementation with that Program |
| `synchronizer-result.schema.json` | Result format for atomic synchronization, stack, conversion, and rebind jobs |
| `program-proposal.schema.json` | Complete replacement Program result for the one `AUTHOR_PROGRAM` role |
| `realization-proposal.schema.json` | Complete Machine proposal manifest for the one `REALIZE_PROJECT` role |

The package resolves them relative to its own installation, not the project being compiled. A project cannot place its own `prompts/atomic-base.txt` and shadow Genesis’s compiler policy.

They are published as part of the npm package in [package.json](/home/merc/Development/current/genesis/package.json:19).

Genesis’s own Program explicitly treats these prompt files as retained private
implementation in [genesis/stewardship.md](/home/merc/Development/current/genesis/genesis/stewardship.md). They are not independent callable Program modules.

---

# 3. Exactly what `stack.md` controls

`stack.md` is the compact durable technology ledger. The application
description belongs in `genesis/blueprint.md`, not stack. A normal composed stack is:

```markdown
# Stack

## Components

- `piece-id` from `package-source` at `sha256:...`
```

Genesis verifies the exact package source and manifest hash, resolves component
dependencies, and hydrates capabilities, environments, commands, semantic
defaults, and boundary harnesses in memory. A component may name one standard
Agent Skill and one Genesis-only technology profile. The Agent Skill owns
technology usage such as scaffolding, extension, troubleshooting, and
verification; the technology profile owns Genesis-specific mapping from
Program/default meaning into that technology. Optional Project-only machine
sections may add narrow environment, command, execution, or binding overrides;
they do not copy package manuals or product prose into stack.

## What stack does not control

It does not define:

- Program Markdown grammar.
- Which public symbols Program provides.
- The synchronization mode.
- Which paths an atomic worker may edit.
- The result JSON schema.
- Retry policy.
- Git/checkpoint semantics.
- JavaScript, Python, Vue, or HTML invariants.
- Whether a candidate is mechanically acceptable.

Those are Genesis compiler responsibilities.

---

# 4. How stack pieces become `stack.md`

Built-in stack pieces live in:

```text
stacks/pieces/nodejs.md
stacks/pieces/mysql.md
stacks/pieces/jskit.md
stacks/pieces/jskit-mysql.md
```

A piece has metadata such as:

- ID
- Description
- Requirements
- Conflicts
- Agent Skill
- Genesis technology profile
- Environment contribution
- Capabilities and execution environments
- Semantic-default and boundary-harness contribution
- Commands contribution

The piece contract is parsed by [stack-piece.js](/home/merc/Development/current/genesis/src/index/stack-piece.js:10).

When you run:

```bash
genesis stack add jskit-mysql
```

no AI composes Markdown. Genesis:

1. Resolves dependencies.
2. Detects conflicts and cycles.
3. Sorts pieces deterministically.
4. Writes only each component id, exact package source, and manifest hash to
   `stack.md`.
5. Rehydrates the verified package-owned contributions in memory whenever
   Genesis reads the ledger.

That deterministic composition lives in [stack-composition.js](/home/merc/Development/current/genesis/src/index/stack-composition.js:14).

This matters because the project’s stack may evolve later, while Genesis still
knows which components were explicitly selected.

---

# 5. Stack selection is explicit and mechanical

The living Blueprint owns application meaning and may mention technology preferences,
but Genesis never parses them as stack authority. The initial release does not
ask AI to choose or research a stack. Use:

```bash
genesis stack list
genesis stack add jskit-mysql
```

`stack list` is the complete supported catalog. `stack add` accepts exact
registered ids, resolves their dependencies and conflicts in code, and writes
only the compact component ledger. An unknown id fails without changing the
project. Package-owned Agent Skills supply reusable technology instructions;
Genesis technology profiles supply Program-to-technology mapping.

There is no stack-selection model role in the initial release. The developer
chooses from the registered catalog, and Genesis validates and installs that
explicit choice deterministically.

---

# 7. How stack context is filtered for one module

Atomic compilation does not necessarily receive the entire global stack.

A Machine binding identifies an execution environment, such as:

```text
browser
server
command
worker
```

Genesis then selects:

1. That execution environment.
2. Its declared environment dependencies.
3. The stack components assigned to those environments.
4. The transitive dependencies of those components.
5. Project-wide blocks.
6. Relevant exact Context files.

This happens in [technologyStackContext()](/home/merc/Development/current/genesis/src/index/stack.js:358).

Therefore:

- A browser Vue component can receive browser and shared-contract guidance.
- A server Python module can receive server/database guidance.
- It does not need unrelated browser scaffolding instructions.

The result includes hashes for:

- Complete `stack.md`
- Referenced Context files
- The particular applicable subset

That makes context changes detectable without treating every stack change as relevant to every module.

---

# 8. `.genesis/stack.json` is not another prompt source

`stack.md` is authoritative. `.genesis/stack.json` is a deterministic projection.

It contains things such as:

- Stack source hash.
- Provided hash.
- Parsed command argv.
- Execution environments.
- Component identities and provenance.
- Source-line locations.

It is built in [stack.js](/home/merc/Development/current/genesis/src/index/stack.js:418).

It does not duplicate:

- Secret environment values.
- Full Context file contents.
- A second editable copy of stack semantics.

It exists so tools can quickly inspect the stack without interpreting Markdown repeatedly.

---

# 9. Atomic synchronization prompt generation

This is the central `sync`, `compile`, and `import` pipeline.

## First, code selects the mode

Codex does not decide whether Program or implementation changed.

Genesis mechanically selects one of:

- `CREATE_PROGRAM`
- `CREATE_IMPLEMENTATION`
- `PROGRAM_TO_IMPLEMENTATION`
- `IMPLEMENTATION_TO_PROGRAM`
- `RECONCILE_BOTH`
- `NO_CHANGE`

It uses:

- Missing/present state.
- Current Program and implementation.
- Accepted checkpoint.
- Git evidence.
- Dependency changes.
- Machine bindings.

If the mode is `NO_CHANGE`, no Codex call is needed.

## Then Genesis builds the complete context capsule

The capsule includes:

- Selected mode.
- Program and implementation paths.
- Target adapter and execution environment.
- Exact write boundary.
- Previous accepted Program.
- Previous accepted implementation and auxiliaries.
- Current Program.
- Current implementation and auxiliaries.
- Parsed Program structure.
- Extracted implementation exports and source facts.
- Reachable Program dependencies.
- Exact external bindings.
- Shared types.
- Applicable stack context.
- Referenced stack Context files.
- Retained package metadata.
- Ordered `--hint` values.
- Prompt and schema hashes.

The complete capsule is written to the isolated candidate as:

```text
.genesis/context.json
```

It is read-only to the worker.

## Then the textual prompt is assembled

The exact formula in [synchronizationPrompt()](/home/merc/Development/current/genesis/src/index/context.js:677) is:

```text
atomic-base.txt
+ selected target-adapter prompt
+ generated RUN PARAMETERS
+ optional trusted retry diagnostics
+ compact trusted capsule manifest
+ optional rejected-candidate inventory
```

The compact manifest points the worker to `.genesis/context.json`; Genesis deliberately avoids duplicating all source text in both places.

### Example: JavaScript module

For a JavaScript Machine module, the worker receives:

```text
prompts/atomic-base.txt
prompts/javascript.txt

RUN PARAMETERS

Selected mode: PROGRAM_TO_IMPLEMENTATION

Allowed output paths:
- src/orders.js
- ...

Allowed private auxiliary roots:
- src/orders/

BEGIN TRUSTED GENESIS CAPSULE ROUTING MANIFEST
{
  "mode": "PROGRAM_TO_IMPLEMENTATION",
  "target": ...,
  "contextFile": {
    "path": ".genesis/context.json",
    "capsuleHash": "...",
    "instruction": "Read the complete capsule..."
  },
  "publicSurface": ...,
  "technologyStack": ...,
  "dependencyHash": "...",
  "contextHash": "..."
}
END TRUSTED GENESIS CAPSULE ROUTING MANIFEST
```

The model then reads the full capsule and candidate files.

---

# 10. What the atomic base prompt contributes

[atomic-base.txt](/home/merc/Development/current/genesis/prompts/atomic-base.txt:1) supplies rules shared by every target:

- Program and implementation are both precious.
- Authority split between Program, stack, and implementation.
- Canonical Program syntax.
- Public-symbol and private-helper boundaries.
- Uses and types semantics.
- Mode-specific behavior.
- Preservation requirements.
- Exact allowed writes.
- No unrelated source or documentation discovery.
- How to report insufficient stack context.
- Complete coverage, not “fix the first mismatch and stop.”

It is intentionally technology-independent.

---

# 11. What target prompts contribute

Target selection comes from the established Machine binding. For compatible shorthand, the filename also implies it:

```text
genesis/foo.js.md   → JavaScript adapter
genesis/foo.py.md   → Python adapter
genesis/Foo.vue.md  → Vue adapter
genesis/index.html.md → HTML adapter
```

The installed adapter registry is [target-adapters.js](/home/merc/Development/current/genesis/src/index/target-adapters.js:5).

The adapter adds target-specific invariants:

- [javascript.txt](/home/merc/Development/current/genesis/prompts/javascript.txt:1): ESM/CommonJS preservation, exports, commands, argument grouping, forwarded exports, private auxiliaries.
- [python.txt](/home/merc/Development/current/genesis/prompts/python.txt:1): Python package layout, `__all__`, command behavior, public surface and argument grouping.
- [vue.txt](/home/merc/Development/current/genesis/prompts/vue.txt:1): props, events, slots, template, style, accessibility, custom blocks.
- [html.txt](/home/merc/Development/current/genesis/prompts/html.txt:1): document boundary, forms, navigation, DOM, accessibility and retained presentation details.

The stack says which framework and ecosystem are appropriate. The target prompt says how Genesis must correctly realize a Program module in that file kind.

---

# 12. What `--hint` does

A repeated option such as:

```bash
genesis sync genesis/orders.md \
  --hint "This follows the CRUD generated in the previous command"
```

does not append unrestricted instructions above the compiler policy.

Hints are recorded as ordered Machine evidence in the context capsule. They can help explain:

- Recent native generator activity.
- Which generated family a file belongs to.
- A known framework convention.
- Why a particular implementation change occurred.

They cannot expand the write boundary, invent Program behavior, or override the stack.

Rebind also creates internal compilation hints explaining the requested new binding and compatibility obligations.

---

# 13. Retries and diagnostic prompts

Durable atomic workflows may preserve a failed candidate. Depending on that
workflow, Genesis:

1. Preserves the candidate workspace.
2. Converts deterministic validation failures into structured diagnostics.
3. Reuses the same Codex session where possible.
4. Adds a trusted retry section to the next prompt.
5. Includes an inventory of the candidate files already present.
6. Tells Codex to repair in place and re-audit the complete module.

For atomic synchronization, this loop is in [sync.js](/home/merc/Development/current/genesis/src/index/sync.js:1276).

Program authoring is intentionally simpler. One ordinary `genesis program`
invocation makes at most three `AUTHOR_PROGRAM` turns in the same session. Each
turn returns the complete replacement Program. A deterministic failure sends
only compact diagnostics and the previous candidate path/hash identities; the
candidate prose already remains in the session. A repeated identical failure
stops early. No generation role, phase, candidate workspace, or Codex session
is persisted across commands, and Program authoring has no resume option. Only
a fully validated ready proposal is reusable by a later ordinary call or
`program --write`.

Machine construction uses the same simple lifecycle. One ordinary `genesis realize`
invocation gives one `REALIZE_PROJECT` builder at most three same-session turns
in one disposable private Git worktree. It receives deterministic diagnostics
and stops early on an identical repeated failure. Failed generation state and
the Codex session are not persisted; only a fully validated ready proposal is
reusable by a later ordinary call or `realize --write`.

---

# 14. A new project uses two independent transactions

The direction is deliberately:

```text
living genesis/blueprint.md
    ↓
one complete Program proposal
    ↓ explicit program --write
accepted Program prose

accepted Program + independently selected stack
    ↓
reviewed implementation proposal
    ↓ explicit realize --write
installed bindings, implementation, and checkpoints
```

## Blueprint to Program

`genesis blueprint init` is deterministic and creates only the Blueprint skeleton. The
Blueprint remains the living product description and can grow after the first
release. `genesis program` freezes that Blueprint, the current accepted Program when
present, the authoring policy, result schema, and immutable defaults. One
`AUTHOR_PROGRAM` call returns every Program file that should exist, including
unchanged files; omitted current files are deletions. It receives no stack,
implementation, bindings, tests, or Machine evidence.

Genesis validates the schema and bounds, parses every module, checks the whole
public graph, dependencies, cycles, and defaults, and mechanically prepares the
exact Program/projection/receipt operations. The ordinary command changes no
project file. An unchanged ready proposal is reused with zero model turns.
`genesis program --write` installs only those exact ready bytes and invokes no
AI. Its small journal recovers an interrupted installation by rolling each
frozen operation forward; model generation itself is restarted, not resumed.

## Program to Machine

Stack selection is a separate technology decision. `genesis realize` freezes
Blueprint, accepted Program/default meaning, compact stack, activated Agent Skills,
Genesis technology profiles, ownership, and source. One builder uses the
technology's normal scaffolder for a fresh project or reuses installed
substrate for a targeted addition. It returns one complete binding and public-
surface manifest; deterministic validation, complete registered public-surface
inventory, exact Provide/default-to-surface bindings, and stack Prepare/Verify
decide whether the candidate is ready. Genesis does not derive a behavioral
test from arbitrary Program prose or impose a stock CRUD/UI convention.
Specialized behavior is verified by project tests and the selected stack's
Verify command.

The proposal is correct when its observable public behavior satisfies the
accepted prose and defaults. Its private files, helpers, algorithms, or
formatting need not resemble another implementation. The ordinary command
changes no project file. `genesis realize --write` revalidates and installs
only that ready proposal without another AI turn.

---

# 15. Existing-project conversion uses three prompt roles

Import and conversion are the explicit adoption exception: reviewed existing
implementation evidence may bootstrap Blueprint and Program together. Once
adopted, intentional product changes use the ordinary
Blueprint-to-Program-to-Machine flow.

## A. Conversion planner

[conversion-planner.txt](/home/merc/Development/current/genesis/prompts/conversion-planner.txt:1) receives deterministic discovery containing:

- Selected scopes and sparse file anchors.
- `--hint` values.
- Full stack context.
- Working-tree changes.
- Supported and retained files.
- Source dependency graph.
- Required external boundaries.
- Existing Genesis ownership.
- Deterministic actions already known.

The prompt is assembled in [conversion-plan.js](/home/merc/Development/current/genesis/src/index/conversion-plan.js:1668).

The planner writes only:

```text
.genesis/conversion-proposal.json
```

It proposes:

- Minimum public modules.
- Public symbols.
- Primary implementations.
- Private auxiliary ownership.
- Relocations.
- Test migrations.
- Retained/final artifacts.
- Blocking ambiguities.

Genesis mechanically validates the proposal. It does not trust the planner’s architecture merely because its JSON parses.

## B. Program drafting

For every approved module, Genesis combines:

```text
conversion-program.txt
+ program-author.txt
+ reviewed module capsule
+ current candidate files
+ optional retry diagnostics
```

This pass writes the Program module and, where authorized, shared types.

It cannot reconsider the reviewed architecture or edit implementation.

## C. Implementation alignment

The second pass uses:

```text
conversion-implementation.txt
+ reviewed module capsule
+ current candidate files
+ optional retry diagnostics
```

It aligns source layout, exports, imports, ownership, and tests with the already fixed Program graph.

It should preserve existing working implementation wherever compatible.

The generic conversion prompt builder is visible in [conversion-apply.js](/home/merc/Development/current/genesis/src/index/conversion-apply.js:724).

---

# 16. Rebind does not have a completely separate translator prompt

For:

```bash
genesis rebind genesis/catalog.md \
  --target server/catalog.py \
  --environment server
```

Genesis mechanically constructs the proposed Machine binding, then invokes the ordinary atomic compiler machinery with generated rebind hints.

Therefore the effective prompt is still:

```text
atomic-base.txt
+ python.txt
+ new Machine-binding/write boundary
+ Program and old implementation context
+ rebind compatibility hints
```

A reviewed ready proposal is installed only by a later `--write`.

This keeps “change target architecture” separate from ordinary synchronization without duplicating the compiler.

---

# 17. Which commands invoke AI?

| Command | Prompt behavior |
|---|---|
| `help` | No AI |
| `blueprint init` | No AI; writes only the product Blueprint skeleton |
| `program` | One whole-Program `AUTHOR_PROGRAM` prompt, at most three same-session turns; proposal only, with zero-model ready reuse and accepted-state convergence |
| `program --write` | No AI; installs or rolls forward only the exact ready Program proposal |
| `stack init` | No AI; writes skeleton |
| `stack list` | No AI |
| `stack add` | No AI; deterministic composition |
| `status` | No AI |
| `binding` | No AI; reads the installed Machine binding |
| `check` | No AI |
| `move` | No AI |
| `remove` | No AI |
| `author-prompt` | Prints an installed prompt; no AI |
| `agent-prompt` | Prints an installed prompt; no AI |
| `import` | Atomic prompt, generally `CREATE_PROGRAM` |
| `compile` | Atomic prompt in implementation-creation or Program-to-implementation direction |
| `sync` | Atomic prompt in the mechanically selected direction; no AI for `NO_CHANGE` |
| `sync --changed` | Mechanically schedules modules, then performs ordinary atomic calls one module at a time |
| `convert` | Planner prompt when semantic planning is needed |
| `convert --write` | Program-drafter and implementation-aligner prompts for reviewed actions |
| `realize` | One complete `REALIZE_PROJECT` builder, at most three same-session turns; proposal only, with zero-model ready reuse |
| `realize --write` | No AI; installs only the unchanged ready Machine proposal |
| `rebind` | Ordinary atomic target prompt plus trusted rebind hints |

---

# 18. Stack commands are executable data, not AI instructions

A stack command has a strict form like:

```markdown
- Prepare `Install dependencies`: `npm` `ci`
- Develop `Run locally`: `npm` `run` `dev`
- Verify `Run project verification`: `npm` `run` `verify`
```

Genesis parses each token into literal argv in [stack-command.js](/home/merc/Development/current/genesis/src/index/stack-command.js:17).

It does not execute these through a shell string. It invokes the executable and arguments directly in [verification.js](/home/merc/Development/current/genesis/src/index/verification.js:16).

These commands are mainly used at major architecture boundaries such as:

- Initialization.
- Conversion.
- Rebind.

Ordinary atomic synchronization does not automatically run every project-wide stack verification command after every file.

---

# 19. How Codex itself is run

The default runner is defined in [runner.js](/home/merc/Development/current/genesis/src/index/runner.js:190).

It currently pins:

```text
model: gpt-5.6-sol
reasoning: xhigh
reasoning summary: detailed
```

It also:

- Ignores user Codex configuration.
- Ignores ambient project rules as agent instructions.
- Disables apps, multi-agent delegation, goals, hooks, memories, and remote plugins.
- Enables JSON event output.
- Requires the installed result schema selected for the current role.
- Streams reasoning/progress events.
- Supports durable Codex session IDs for workflows whose lifecycle is
  resumable. Program authoring and Machine construction each use one session only within
  the current invocation and do not persist it.
- Terminates the process group on interruption.

Program authoring and Machine construction use the smaller direct-role runner in
[direct-codex-role.js](/home/merc/Development/current/genesis/src/index/direct-codex-role.js:1).
Its built-in process has proposal-wide wall-clock and raw-output bounds;
Machine construction also bounds tool-result bytes. It does not cap model-started,
command/tool, or file-change action counts. Those counts are telemetry only.

Embedding frameworks do not need to use that Codex process. Pass the callback
returned by public `definePromptRunner(handler)` to `authorProgram()` or
`realizeProject()`. For each synchronous turn the handler receives a frozen
envelope containing the complete prompt, disposable workspace, output schema
and result paths, mode, turn, prior session id, input identity, and advisory
built-in bounds. It returns the schema result and stable session id before the
callback resolves. The framework owns execution limits; Genesis retains
candidate validation and installation authority. There is deliberately no
one-shot `--prompt` lifecycle that detaches a temporary workspace for later
resumption.

Live web access exists at runner level. Atomic synchronization and bounded
conversion are instructed to use only their supplied candidate evidence and
stack context.

Each stage is normally a separate Codex call. There is no single, immortal
Genesis chat session carrying the entire project in memory. Where a workflow
supports it, continuity comes from:

- `stack.md`
- Program
- Machine bindings
- accepted checkpoints
- explicit context capsules
- preserved candidate workspaces
- stored diagnostics
- resumable Codex thread IDs

---

# 20. Output reports are not trusted as the implementation

Every worker must return the installed structured result selected for its role.
Atomic synchronization, stack, conversion, and rebind workers use the common
shape defined by [synchronizer-result.schema.json](/home/merc/Development/current/genesis/schemas/synchronizer-result.schema.json:1), including:

- Status
- Mode
- Summary
- Program changes
- Implementation changes
- Preserved details
- Shared-definition proposals
- Diagnostics
- Verification performed
- Verification still required

The Program-authoring worker returns only the complete path/source list allowed
by `program-proposal.schema.json`. The Machine builder returns only the
complete module manifest allowed by `realization-proposal.schema.json`. Neither
has intermediate-role or installation fields, and no worker result is the
source of truth.

Genesis separately inspects the candidate filesystem and checks:

- Exact changed/deleted paths.
- Allowed write boundaries.
- Program syntax and graph links.
- Public exports and target syntax.
- Dependency bindings.
- Ownership and Machine bindings.
- Executable modes where relevant.
- Current Git branch and concurrent changes.
- Stack verification commands at applicable workflow boundaries.

Only a mechanically accepted candidate is installed.

---

# 21. The complete atomic example

For:

```bash
genesis sync genesis/src/orders.js.md
```

Genesis does approximately this:

1. Resolve the Program module and Machine binding.
2. Resolve its execution environment and JavaScript adapter.
3. Read accepted Program and implementation state.
4. Read current Program, implementation, and owned auxiliaries.
5. Determine the synchronization mode mechanically.
6. Parse Program and shared types.
7. Resolve Uses and dependency bindings.
8. Parse `stack.md`.
9. Select the applicable environment and stack components.
10. Load exact stack Context files.
11. Add retained package context and `--hint` values.
12. Write the complete capsule to the isolated candidate.
13. Assemble `atomic-base.txt + javascript.txt + run contract`.
14. Run pinned Codex.
15. Inspect the actual candidate writes.
16. Validate Program, JavaScript, exports, links, ownership, and permissions.
17. Return diagnostics for in-place repair if necessary.
18. Revalidate project state for concurrent changes.
19. Install the accepted writes.
20. Update projection, Machine binding/ownership, and private checkpoint.
21. Do not create a project Git commit.

That is the core prompt-generation system.

# Bottom line

`stack.md` is the compact, durable selection ledger. It records exact registered
components and narrow Project-only machine facts without copying technology
manuals or application meaning.

Final behavior comes from independent authorities:

```text
Program
    Observable behavior and public composition

stack.md
    Selected components, environments, commands, and Project-only machine facts

Activated Agent Skills
    Reusable technology operation and implementation workflow

Genesis technology profiles
    Program-to-technology mapping and grouping rules

Machine + deterministic controller
    Exact files, ownership, public surfaces, and verification

Genesis compiler prompts and code
    Modes, safety, write boundaries, retries, validation, and installation
```

That separation gives the builder the required technology knowledge without
turning `stack.md` into an unrestricted master prompt or duplicating reusable
instructions into every project.
