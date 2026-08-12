# Blueprint-to-Program-to-Machine Plan

## Status

This document is the authoritative initial-release plan for Blueprint-authoritative
project creation in Genesis. It supersedes the earlier multi-role,
transition-by-transition recovery design.

The first live Book trial showed that the earlier architecture was not
sustainable: six short Program files required 53 model turns and 6,217,333
tokens. Most work was orchestration churn rather than product creation.

The initial release therefore has these mandatory decisions:

1. `genesis/blueprint.md` is the living description of the application. It grows and
   is refined as the application changes.
2. `genesis/stack.md` remains, but contains technology selection and execution
   facts only. It contains no application description.
3. Technology operating knowledge uses the
   [Agent Skills](https://agentskills.io) standard. Genesis does not invent a
   private skill format.
4. Genesis has a separate package-owned technology-profile layer for mapping
   neutral Program meaning to a selected technology. This layer is
   Genesis-specific and is not an Agent Skill.
5. Program creation is one whole-Program author/repair loop.
6. Machine construction is one whole-closure builder/repair loop.
7. Failed Machine construction retains one non-installable workspace and its
   Codex thread identity. An unchanged invocation resumes it; changed inputs
   archive it and start fresh. Program authoring retains only ready proposals.
8. `genesis check` derives one structured Blueprint -> Program -> Machine state;
   `genesis next` recomputes it and performs exactly one transition.
9. Blueprint/Program divergence never invokes a merge. Simultaneous divergence
   requires an explicit complete winner, and Machine is never resolution
   authority.
10. Machine binding currency comes from version-five semantic-input and exact
    owned-file provenance, not Git history or dirty-worktree inference.

Genesis is a code generator used by a trusted developer with that developer's
permissions. Its controls protect review boundaries, the real project, and
repeatability. They are not a security boundary against intentionally
malicious code running as the same user.

## Goal

```text
living application Blueprint
      genesis/blueprint.md
               |
               v
     one complete Program proposal
               |
               | explicit acceptance
               v
accepted Program at an exact Blueprint hash
               +
  selected technology in genesis/stack.md
               +
  standard Agent Skills for using that technology
               +
  Genesis-only technology profiles for mapping Program to it
               |
               v
      one complete Machine proposal
               |
               | deterministic checks + explicit acceptance
               v
          installed project
```

The decisive oracle is Blueprint -> accepted Program -> observable Machine
behavior. Generated source need not resemble a previous implementation.

## The five knowledge layers

### 1. Living product Blueprint: `genesis/blueprint.md`

The Blueprint is the human-readable, current description of the application. It is
not discarded after bootstrap and is not merely provenance.

- The user edits or extends it when product intent changes.
- It describes users, capabilities, workflows, information, constraints, and
  desired experience.
- It may mention a preferred technology, but that mention is only a suggestion
  to the separate stack workflow.
- It contains no generated source or framework instructions.

The Blueprint is the primary narrative source of product intent. Program is the
accepted, structured projection of that intent at one exact Blueprint hash.

Changing the Blueprint marks the Program receipt stale. Running `genesis program`
then proposes a complete updated Program while using the current accepted
Program to preserve unaffected meaning and produce a small reviewable diff.

### 2. Neutral product contract: Program

`genesis/*.md` and `genesis/types.md` are the precise, modular, technology-
neutral contract derived from the living Blueprint.

Program owns named product behavior, data meaning, dependencies, public
capabilities, and semantic defaults. It does not own framework commands,
package layouts, database implementation, or file placement.

Program is never silently changed when the Blueprint changes. The complete proposed
Program diff requires explicit human or controlling-application acceptance.

### 3. Technology selection: `genesis/stack.md`

The stack file records only the selected component ledger and genuinely
project-specific technology overrides. The selected package-owned component
manifests answer:

- Which technology components and versions/capabilities are selected?
- Which execution environments exist?
- Which environment-variable names are supported?
- Which Prepare, Develop, and Verify commands are authoritative?
- Which registered Agent Skill and Genesis technology profile each component
  requires?

The stack contains no copied component manuals, application description,
feature list, page description, domain model, or Program grouping advice. The
current project-specific `## Provided` application prose moves to
`genesis/blueprint.md` and is removed from the stack format. Environment, command,
skill, and profile facts are resolved from the exact selected component
manifests into `.genesis/stack.json` instead of expanding hundreds of catalog
lines into every project's `stack.md`.

Registered stack composition remains deterministic. Selecting a registered
component resolves exact local skill/profile names and hashes; it does not ask
another model to rediscover the technology.

### 4. Reusable technology operation: Agent Skills

Genesis consumes standards-compliant Agent Skill directories. Each skill has a
required `SKILL.md` with Agent Skills frontmatter and may have standard
`references/`, `scripts/`, and `assets/` directories.

An Agent Skill contains reusable, non-Genesis-specific operating knowledge:

- How to inspect the technology and its project metadata.
- How to scaffold, add packages or features, and use native tooling.
- How to run development, preparation, tests, lint, and builds.
- Common diagnostics and safe repair procedures.

An Agent Skill must not contain:

- The current application's Blueprint.
- Program module grouping rules.
- Genesis ownership, binding, or semantic-default rules.
- A Book-specific or other project-specific design.

JSKIT already publishes the `@jskit-ai/agent-docs` package and that package
already distributes standard skills. The canonical new generic skill is
therefore owned by JSKIT at:

```text
jskit-ai/packages/agent-docs/skills/jskit/SKILL.md
jskit-ai/packages/agent-docs/skills/jskit/references/...
```

It must validate with the Agent Skills reference validator and remain useful to
an agent outside Genesis. JSKIT publishes it through the existing
`@jskit-ai/agent-docs` package. Genesis's registered JSKIT component pins an
exact package version and skill path, and its small Agent Skills client loads
that directory directly. The Agent Skills specification defines the skill
directory format; it does not require Genesis to copy the directory into a
second discovery root. There is no marketplace client, fuzzy skill search,
remote installer, managed skill copy, or ambient user-skill dependency in the
initial release.

There is one `jskit` skill. Its activation description covers scaffolding,
packages, bundles, generators, implementation, diagnostics, verification, and
review. Its body routes those tasks to concise instructions and on-demand
references. The existing narrower `jskit-review` content is folded into
`jskit`; Genesis does not choose among multiple JSKIT skills.

Stack components whose operation requires model guidance reference a
package-owned skill and Genesis profile by exact name. The compact built-in
`nodejs` skill/profile pair is always activated when Node.js is selected,
including as a JSKIT dependency. This uniform rule avoids adding durable
"requested versus dependency" provenance merely to suppress a small knowledge
asset. Infrastructure-only pieces such as the MySQL service may remain
fact-only when the operated JSKIT component owns their use. Genesis validates
and loads only the selected skills. It first reads skill
metadata, then the selected `SKILL.md`, and exposes referenced resources only
when required. This preserves Agent Skills progressive disclosure and avoids
loading every technology guide into every model call.

Skill directory hashes are frozen with a Machine proposal so a changed
skill makes that proposal stale instead of silently changing its meaning.

### 5. Genesis-only technology mapping: technology profiles

Package-owned profiles live separately. The initial release needs two:

```text
technology-profiles/nodejs.md
technology-profiles/jskit.md
```

A technology profile explains how Genesis maps neutral Program concepts to one
technology. Examples include:

- Which Program modules naturally group into a JSKIT page, package, service,
  shared contract, or command.
- How Program Uses edges map to in-process, build, or transport dependencies.
- Which Program boundary kinds can inhabit which stack environments.
- Which framework-native public surfaces are expected.
- Which generated sample surfaces must be removed.
- Which implementation paths may remain private support of one Program owner.

This material is intentionally useless outside Genesis. It is not a skill and
must not be placed in `SKILL.md`.

The existing large JSKIT stack piece is split as follows:

| Current content | Destination |
| --- | --- |
| Component identity, capabilities, environments, env names, commands | stack piece / `stack.md` projection |
| Generic JSKIT CLI and lifecycle instructions | `skills/jskit/` |
| Program grouping, ownership, binding, and surface mapping | `technology-profiles/jskit.md` |
| Application/product description | `genesis/blueprint.md` only |

## Core invariants

1. Blueprint is the living application description and Program records the exact
   Blueprint hash it formalizes.
2. Program remains implementation- and stack-neutral.
3. Stack remains product-neutral.
4. Technology operation comes from standards-compliant Agent Skills.
5. Genesis-specific Program-to-technology mapping comes only from technology
   profiles, never from a reusable skill.
6. Program authoring and Machine construction each have one model role, one repair loop, and a
   hard maximum of three total turns.
7. There is a hard review stop before Program installation and another before
   implementation installation.
8. `program --write` and `realize --write` install only an already-ready,
   unchanged proposal and invoke no model.
9. Program, Blueprint snapshot, stack, selected skill hashes, and selected profile
   hashes are frozen while realizing Machine.
10. Installed implementation is precious and never treated as disposable
    generator output.
11. Unchanged operations converge without model calls.
12. There is no generation resume in the initial release.
13. Only the small installation journal may recover after interruption because
    it protects the real project from partial promotion.
14. Program ownership and stack-managed substrate authority are disjoint for
    every path. A versioned strategy may classify only exact shared containers,
    native ledgers, and derived projections, never ordinary product source.
15. A substrate strategy version changes whenever its inventory or transition
    semantics change.
16. Proposal generation and reviewed installation are always separate
    invocations. No operation chains Program work into Machine work.
17. `check` is read-only. Derived projection repair is the explicit
    `check --write` transition.
18. `next` stores no plan or state token and accepts no expected-state token;
    every call re-derives current facts and executes at most one operation.
19. When only Program changed, recovery freezes that complete valid Program and
    proposes one full Blueprint. When only Blueprint changed, it proposes one
    complete Program. When both changed, only explicit `blueprint` or `program`
    selection may proceed; neither path merges.
20. Version-five Program input identity includes the selected module, its
    reachable Program dependency closure, referenced shared types, resolved
    defaults, selected environment, and relevant Stack authority. It excludes
    unrelated Program and stack-managed substrate. Machine output identity is
    the exact hash and regular-file mode of every owned file.

## Deliberate initial-release non-goals

- Separate AI classifiers, planners, per-module authors, checkers, or reviewers.
- Separate AI behavior-contract, binding-planning, substrate-review, or
  conformance-review phases.
- Resuming model sessions or generation phases after interruption.
- Per-child receipts, guardians, process-group proofs, root-owned cgroups, or
  hostile same-user containment.
- Native-generator distribution replay and per-file provenance ledgers.
- A skill marketplace, remote skill installation, fuzzy skill selection, or a
  Genesis-specific skill syntax.
- Genesis self-hosting as a release gate.
- Three complete expensive Book runs as a release gate.
- A stored navigator plan, state/expected-state token, automatic transition
  chaining, or Blueprint/Program merge engine.
- Git history, timestamps, or dirty-worktree state as proof that a Machine
  binding is current.

## Public artifacts

| Artifact | Authority |
| --- | --- |
| `genesis/blueprint.md` | Living application description and primary narrative intent. |
| `genesis/*.md`, `genesis/types.md` | Accepted structured product contract for an exact Blueprint hash. |
| `genesis/stack.md` | Compact selected-component ledger and project-specific technology overrides; no product prose. |
| Versioned package `skills/<name>/SKILL.md` | Standards-compliant reusable technology instructions owned and published by the selected technology. |
| `technology-profiles/<name>.md` | Genesis-only Program-to-technology mapping. |
| `.genesis/program.json` | Blueprint hash, Program hashes, catalog/default versions. |
| `.genesis/stack.json` | Deterministic stack, skill, and profile projection. |
| `.genesis/substrate.json` | Generated exact path-and-kind authority for the selected versioned stack substrate strategy. |
| `.genesis/ownership/**/*.json` | Accepted Program-to-implementation ownership/bindings; version five binds the selective Program revision and exact owned-file hash/mode evidence. |
| Machine | Executable projection over existing managed source, bindings, substrate, and native manifests. |
| `.git/genesis/**` | Private current Program, authority-update, or Machine proposal, exact candidate/proposal identity, diff, diagnostics, usage, and install journal. Read-only inspection never creates it. |

`genesis/blueprint.md` and `genesis/stack.md` are reserved non-Program documents.

## Minimal CLI workflow

### Blueprint

```text
genesis blueprint init
```

This creates a minimal editable Blueprint and invokes no model.

The user then keeps this file current as the application grows.

### Program

```text
genesis program
genesis program --abort
genesis program --write
```

- `program` proposes the complete Program for the current Blueprint.
- It may use the current accepted neutral Program to preserve unaffected
  meaning, but never reads stack or implementation.
- `--write` installs an already-ready unchanged proposal with no model call.
- `--abort` discards the current unfinished or ready private proposal.
- There is no `program --resume` in the initial release.

If generation is interrupted before ready, the next `program` invocation moves
the abandoned private attempt aside and starts from turn one. A ready proposal
may be installed later with `--write`; retaining a complete ready proposal is
not phase resume.

### Blueprint/Program authority reconciliation

```text
genesis update
genesis update --resolve-from blueprint|program
genesis update --abort
genesis update --write
```

- Current authority returns unchanged.
- Blueprint-only divergence infers Blueprint and proposes a complete Program.
- Program-only divergence infers Program, freezes the complete valid Program,
  and proposes a complete full-application Blueprint from Program alone.
- Simultaneous divergence performs no model call or write until the caller
  explicitly selects `blueprint` or `program`. Genesis never merges, and
  Machine never influences the choice.
- Generation and installation are separate. `--write` installs only the exact
  reviewed current proposal and stops before Machine; `--abort` only discards
  safe private update work.

### Whole-project state and one-step navigation

```text
genesis check
genesis check --write
genesis next
genesis next --resolve-from blueprint|program
```

`check` invokes no model and is read-only by default. Its schema-version-one
`update` result contains exactly three ordered layers (Blueprint, Program,
Machine), an outcome of `done`, `command`, `decision`, or `blocked`, and
ordered steps. Every operation exposes stable `id`, full argv, and
`reviewRequired`; conflicts expose two structured choices and no default.
`check --write` is only the deterministic `repair-generated-state` operation
for stale projections and indexes.

For each Machine module, version-five evidence distinguishes Program input
`current`/`outdated` from Machine output `current`/`modified`; missing evidence
is incomplete, legacy evidence is unproven, and invalid evidence blocks. The
Machine layer also reports substrate status. These facts are content-derived,
not Git-derived. Legacy bindings migrate only through an explicit verified
synchronization or realization that validates and records exact version-five
evidence.

`next` reruns `check`, executes at most its one selected operation, and stops.
It neither stores nor consumes a workflow plan/state token, never chains
generation into installation, and never continues from Program into Machine.
Its `--resolve-from` form is accepted only for a current simultaneous conflict.

### Stack

```text
genesis stack list
genesis stack add jskit-mysql
```

Registered composition resolves the component's exact Agent Skill and
technology profile. Unknown technologies are unsupported in the initial
release rather than triggering another research agent.

### Machine

```text
genesis realize
genesis realize genesis/new-module.md
genesis realize --in-place
genesis realize --abort
genesis realize --write
```

- No operand realizes all unbound Program modules.
- One operand realizes that module and its mechanically affected closure.
- `--write` installs an already-ready unchanged proposal with no model call.
- `--in-place` edits an initially clean current worktree directly and needs no
  later `--write`.
- `--abort` deletes retained realization state; it never reverts in-place Git
  changes.
- There is no separate `realize --resume` flag: the ordinary matching command
  resumes automatically.

A controlled failed realization is retained as `failed`, never `ready`, with
its frozen input, diagnostic, workspace, and Codex thread identity. Unchanged
Program and Stack resume that workspace and exact thread when possible; an
unavailable thread rolls over to a fresh thread in the same workspace. Changed
inputs archive the old attempt and start fresh. Only the newest failed attempt
is retained by default. A hard-killed unclassified attempt remains `abandoned`
for diagnosis and is never installable.

## Transaction A: Blueprint to Program

### One whole-Program role

One schema-constrained role receives:

- Exact current Blueprint bytes.
- Current accepted Program/types, if present, solely to preserve unaffected
  neutral meaning.
- Program Markdown syntax and path rules.
- Immutable semantic-default definitions.
- A compact deterministic diagnostic plus the previous candidate identity and
  path list on a repair turn. The same preserved model session already has the
  candidate bytes; Genesis does not resend the whole Program.

It never receives stack, skills, profiles, source code, manifests, ownership,
implementation tests, or reference projects.

It returns the complete sorted Program file set in one response. There is no
classifier, semantic graph planner, per-module author, checker, or model
reviewer.

### Deterministic checks and review

Genesis validates the whole proposed Program once:

- Path, size, encoding, and Markdown shape.
- Types, Uses, Provides, defaults, and links.
- Unique providers and dependency cycles.
- Stack neutrality and absence of implementation paths.
- Program projections and exact Blueprint hash.

The complete deterministic diagnostic returns to the same role/session. The
budget is three total turns; the same canonical failure twice stops early.

Human review of the complete Program diff decides Blueprint coverage, useful
decomposition, clarity, and whether product meaning was invented or lost.

`program --write` revalidates inputs and installs the Program plus its receipt
through the small install journal.

## Transaction B: Program to Machine

Machine is the executable projection of accepted Program under the selected
stack. It is the existing managed source, bindings, substrate, and native
manifests viewed as one runnable result. It is not a new authored document,
receipt, index, or competing authority.

### Frozen builder input

One Machine builder receives:

- The accepted Blueprint snapshot as product context.
- Accepted Program/types/defaults as the precise behavioral contract.
- Selected stack facts and commands.
- The activated standard Agent Skills for selected components.
- The selected Genesis technology profiles.
- The complete private implementation candidate.
- Existing ownership and the affected implementation closure for incremental
  work.
- The selected versioned substrate strategy, generated manifest, and complete
  exact inventory of current shared integration seams.
- One deterministic structural, binding, stack-command, or surface-inventory
  diagnostic on repair turns.

Skill and profile content is read-only. Blueprint, Program, and stack are
read-only.

### Native tools and one builder

For a fresh project, the builder follows the selected Agent Skill to run the
technology's normal scaffolder and lifecycle commands in the private candidate.
For an established project it reuses the installed substrate.

The Genesis technology profile tells the builder how to group Program modules,
select environments, and assign public/private ownership. The skill tells it
how to operate the technology. Neither contains the application's prose.

The builder edits all affected implementation and returns only the small part
that requires implementation judgment: each selected Program path, its
execution environment, one primary path, and its complete public surfaces. It
does not enumerate scaffold/support files or author boundary evidence.

The controller inventories the candidate itself. It preserves each declared
primary, derives transport boundary evidence from exact cross-environment
Program Uses and one unique provider HTTP surface, and assigns remaining added
or changed unowned ordinary implementation files to one deterministic selected
Program owner. A selected substrate strategy separately discovers the complete
set of shared integration containers, native ledgers, and derived projections.
It attests the exact before/after transition, including protected existing
  records or remainders; additive Machine construction must retain every prior path and
kind. Every inventory file must match the frozen Git-visible regular file
identity. No Program owner and substrate manifest may claim the same path, a
new inventory cannot absorb an unrelated pre-existing file, and dirty paths
cannot be overwritten. Unchanged pre-existing unowned files remain unowned,
and existing owned files remain protected. The derived ordinary auxiliary and
substrate inventories share the frozen 20,000-file project limit; they are not
model-response limits. The controller then deterministically checks:

- Bounded paths and candidate-only writes.
- One owner for every declared primary and every added or changed installed
  implementation path.
- Valid Program dependencies and environment selection.
- Adapter compatibility and generated metadata.
- No ambiguous public command, export, HTTP route, or browser route.
- No unrequested public scaffold surface.

There is no separate binding planner, substrate reviewer, execution mapper, or
conformance reviewer.

### Verification and execution bounds

Genesis runs:

1. Program/ownership/source structural checks.
2. Exact stack Prepare and Verify commands.
3. Exhaustive public-surface inventory.
4. Exact Provide/default-to-surface reachability and command registration.

Failures return to the same builder. Three structured responses remain the
deterministic repair limit. They are not a tool-action quota: one framework
turn may contain as many model/tool cycles as its owner permits.

- The built-in Program runner uses `gpt-5.6-sol` at high reasoning, disables
  tools, gives each of its at most three turns no fixed model-time deadline,
  and bounds each response to 24 MiB of raw JSONL.
- The built-in `REALIZE_PROJECT` runner uses `gpt-5.5` at high reasoning and shares
  8 MiB of raw JSONL across its responses, with no fixed model-time deadline.
- Neither built-in role has a model-started, command/tool, file-change, or
  tool-result-content limit. Action counts and deduplicated completed
  tool-result bytes may be observed as informational activity only.
- A framework-supplied prompt runner owns its execution policy. Genesis exposes
  only the built-in runner's remaining raw-JSONL bound as advisory
  `availableBounds`, but does not reject a framework result for elapsed time,
  reported output bytes, action counts, or tool-result-byte telemetry.
- The Machine builder's model-visible task view is at most 48 KiB. It contains only
  the selected Program closure, applicable semantic defaults, compact stack
  facts, activated Agent Skill/profile instructions, and relevant existing
  ownership. The controller still binds the proposal to the complete receipt,
  stack projection, knowledge hashes, ownership, and Git-visible project state.
- Within that bounded view, the builder batches related reads and follows exact
  commands already named by the activated Skill/profile. Generic help/list/show
  and tool-source inspection do not reconfirm a frozen operating lane.

The Program raw-JSONL bound applies separately to each response. The Machine
builder's raw-JSONL bound covers the initial call and every repair call together
and never resets inside one proposal. Exceeding the applicable bound returns a
bounded blocked proposal; it never publishes ready state.

Codex's strict typed configuration and finite capability gates are the best
supported tool-surface approximation: Program disables every recognized local
capability, while realizing Machine enables only ordinary shell and unified execution.
The streamed counters and process-group termination above are the hard
controller authority; capability flags are not treated as a security boundary.

The builder stops at implementation. It may scaffold, inspect, generate, and
install required packages in the private candidate, but it does not run broad
tests, lint, builds, migrations, servers, browsers, or exploratory review.
Genesis owns the deterministic Prepare, Verify, public-inventory, and binding
checks listed above. Repeated identical failures still stop early.
When a native command fails, the repair diagnostic includes one bounded,
sensitive-value-redacted output tail. The builder repairs from that evidence;
it does not spend its construction budget rerunning controller verification.

`realize --write` revalidates all frozen hashes and promotes the verified
candidate through the install journal. An unchanged rerun uses no model.

## Initial-release interruption model

Generation recovery is deliberately absent.

- One canonical project lock prevents two live Genesis writers.
- A dead owner makes its private attempt abandoned.
- The next invocation atomically detaches that attempt to a uniquely named
  abandoned directory and starts a clean attempt.
- No model session, phase, role attempt, candidate tool process, or diagnostic
  chain is resumed.
- Normal shutdown terminates known children. After a hard crash, unknown
  same-user survivors are reported when observable; Genesis makes no
  containment claim.
- Abandoned directories are best-effort cleanup/manual-debug artifacts and are
  never inputs to a new proposal.
- There is no child-receipt tree, guardian, durable process-group protocol, or
  cgroup integration.

Installation is the sole exception. Once real-project promotion begins, a
small fsynced journal records exact staged writes and deletions so the next
`--write` can roll that exact promotion forward. It neither calls a model nor
attempts a general rollback. This is project-integrity recovery, not
model-generation resume.

This does not turn navigation into recovery state. `next` always recomputes
current public facts, and each proposal installer independently revalidates its
frozen input, candidate manifest, proposal identity, and journal. A generating
or invalid private proposal blocks navigation; a stale ready proposal is
discarded as one separate transition; an install journal resumes only its exact
install.

## Existing projects and incremental work

- Editing the living Blueprint and accepting a new whole-Program proposal updates
  product intent.
- Direct Program divergence cannot silently become accepted meaning. If only
  Program changed, `update` proposes the corresponding complete Blueprint for
  review while freezing Program. If Blueprint also changed, the user must
  select one complete winner explicitly; there is no merge and no Machine vote.
- An established Machine-only fix preserves Blueprint and Program byte-for-byte
  when accepted Program already states the corrected meaning.
- If a repair reveals missing public meaning, Machine-only work blocks. Update
  the complete Blueprint and accept its complete Program projection before
  continuing; do not patch one Program module around the repair.
- A new unbound Program module uses targeted `realize`.
- Targeted Machine construction reuses installed stack, substrate, bindings, and
  unrelated implementation.
- Established bound Program/implementation evolution may continue to use
  `sync` initially; its later lifecycle simplification is separate. Ordinary
  sync preserves structural direction, ownership, and write-boundary checks,
  but does not create a separate behavior contract, invocation plan, or generic
  behavioral observations. Stack Verify and project tests own behavioral
  acceptance.
- Import and conversion may bootstrap Blueprint and Program together from
  reviewed implementation evidence. After adoption, intentional product changes
  return to the ordinary Blueprint-to-Program-to-Machine flow.
- Existing unrelated dirty files are frozen as proposal input and must remain
  byte- and mode-identical; tracked deletions or any attempted overwrite block.
- Machine construction rejects deletion of every frozen baseline path. Files created and
  removed wholly inside the disposable attempt need no ownership record.

For the initial release, ordinary scaffold/support source is still assigned to
one deterministic selected Program owner. Shared integration seams instead use
one stack-managed substrate manifest with a provider-specific, fail-closed
strategy. The abstraction is generic, but the registry is internal and
built-in for this release; it is not yet a public custom-adapter API.

The built-in `jskit-substrate@1` strategy accepts an empty non-JSKIT baseline
and the one fixed, fully inspected first JSKIT bootstrap. Once installed it
accepts only protected placement/topology record additions with recognized
stable markers and typed-router regeneration justified by changed route-page
inputs. It fails closed on later `.jskit/lock.json`, `package.json`, or
`package-lock.json` evolution and on every newly adopted substrate path. Adding
such lifecycle support requires a deliberately reviewed strategy semantic
change and therefore a new strategy id version.

The first incremental acceptance case starts with the installed Book app, adds
an About page to the living Blueprint, accepts the resulting small Program diff, and
realizes only About's affected closure. The About page file becomes the new
Program primary. JSKIT's native generator may add one stable placement record
to `src/placement.js` and regenerate `src/typed-router.d.ts`; the versioned
JSKIT substrate strategy attests exactly those shared changes while preserving
Book's existing placement records and route declarations. About never owns the
router or placement container, Book keeps its original primary and ownership,
and unrelated files remain byte-identical. Stack selection, native application
scaffolding, and unrelated Machine modules do not rerun.

## Usage reporting

Every proposal reports:

- Model turns.
- Repair count.
- Input, cached input, output, and reasoning tokens.
- Informational observed model-started, command/tool, and file-change activity,
  plus deduplicated completed tool-result bytes, when the runner supplies it.
- Model and deterministic-tool time.
- Whether the first proposal passed.

Defaults:

- Program: at most three structured responses; every built-in turn has its own
  thirty-minute/24-MiB boundary and disables tools.
- Machine construction: at most three structured responses; the built-in runner shares
  an eighteen-minute/8-MiB-JSONL boundary.
- Same canonical failure twice: stop.
- Write, abort, install recovery, and unchanged checks: zero model turns.

There is no automatic retry beyond the finite controller-owned turn count.

## Shortest implementation path

### 1. Freeze this architecture

- Update this plan and public docs to the five-layer model.
- Remove application prose from the stack contract.
- Define the minimal exact stack -> skill/profile references.
- Mark generation resume and the old Phase 8/9 orchestration gates as
  superseded for the initial release.

Gate: one concise, non-contradictory public contract.

### 2. Add Agent Skills support and the Node.js and JSKIT skills

- Implement a bounded validator/reader for the selected component's exact
  versioned package skill directory.
- Validate required Agent Skills frontmatter and referenced local resources.
- Bind selected skill hashes into the stack projection and proposal identity.
- Create the reusable `jskit` skill in JSKIT's existing
  `packages/agent-docs/skills/` source and publish it with
  `@jskit-ai/agent-docs`.
- Fold the narrower review workflow into `jskit` so Genesis activates only one
  JSKIT skill.
- Create the concise reusable `nodejs` skill in Genesis for standalone command
  and library Machine construction.
- Validate both skills with the Agent Skills reference validator.
- Map neutral Node.js command and library boundaries in
  `technology-profiles/nodejs.md`.
- Move Genesis-specific JSKIT mapping into
  `technology-profiles/jskit.md`.
- Shrink the JSKIT stack piece to component/environment/command facts and exact
  skill/profile references.

Gate: a non-Genesis agent can use the JSKIT skill, while only Genesis consumes
the JSKIT technology profile.

### 3. Collapse Program creation

- Replace classifier/planner/per-module-author/checker/reviewer orchestration
  with one whole-Program proposal role.
- Reuse existing Program parser, graph, defaults, diff, and install journal.
- Store only a ready Program proposal, not resumable Program phase state.
- Delete obsolete prompts, schemas, roles, diagnostics, and tests.

Gate: the Book Blueprint reaches a reviewable valid Program in at most three turns.

### 4. Collapse Machine construction

- Replace semantic/binding/substrate/map/review model roles with one builder.
- Feed the builder Blueprint + Program + stack + activated skills + technology
  profiles.
- Retain deterministic ownership, public-surface closure, binding, and stack
  Prepare/Verify checks.
- Make targeted Machine construction reuse existing substrate.

Gate: a fresh Book app reaches a reviewable valid implementation in at most
three turns, and a new page is materially cheaper.

### 5. Remove generation recovery

- Remove `program --resume` and `realize --resume` from CLI and public API.
- Delete role-session replay, phase resumption, child receipts, guardians,
  recovery migrations, and their complexity-only tests.
- On dead owner, detach the old private attempt and start fresh.
- Keep only live-writer exclusion, ready proposal installation, and the small
  real-project install journal.

Gate: a hard-killed generation can be abandoned and restarted without reboot,
receipt repair, or special recovery authority.

### 6. Delete obsolete surface and test the product

- Remove old modules, schemas, prompts, package assets, exports, and docs rather
  than keeping two architectures.
- Run focused tests after each deletion, then the full public/package suite.

Use one fresh Book project for release/live acceptance. The behavior exercise
below is acceptance evidence, not policy embedded in the shipped generic
verifier:

1. Write the living Book Blueprint.
2. Generate and accept Program in at most three turns.
3. Select JSKIT/MySQL; resolve the standard JSKIT skill and Genesis profiles.
4. Generate, verify, review, and install the Book app in at most three turns.
5. Record live evidence for list, detail, create, edit, delete, validation,
   pending behavior, recoverable failure, persistence, and absence of sample
   routes.
6. Extend the Blueprint with one page, accept the Program diff, and target-realize
   only the affected closure.
7. Prove unchanged convergence with zero model turns.
8. Prove a hard-killed pre-ready attempt is abandoned and restarted, not
   resumed.

As separate release/live acceptance evidence, run one small Node command app
whose only public surface is the single-token `greet` executable registered by
that exact root `package.json#bin` key, and invoke `greet` intentionally. The
shipped generic verifier proves registration and ownership but never invokes a
public command. An npm script is a developer lifecycle command and does not
satisfy this gate. Self-hosting and a second web stack are future evidence, not
initial-release gates.

## Completion criteria

The initial release is complete when:

- Blueprint is demonstrably the living application description.
- Program is a reviewable neutral projection at an exact Blueprint hash.
- Stack contains no product description.
- Every selected model-operated technology resolves an exact
  standards-compliant Agent Skill and Genesis technology profile. Selected
  Node.js always resolves its compact pair; infrastructure-only fact pieces are
  covered by the operated component's knowledge.
- JSKIT's published `skills/jskit/SKILL.md` passes the Agent Skills validator
  and contains no Genesis- or app-specific mapping.
- Genesis's `skills/nodejs/SKILL.md` passes the same validator and contains no
  Genesis- or app-specific mapping.
- Program authoring and Machine construction each use one role and at most three turns.
- `check` exposes ordered Blueprint, Program, Machine, per-binding, and
  substrate state without Git provenance; `check --write` is the sole explicit
  derived-projection repair.
- `next` re-derives state and executes exactly one transition with no stored
  plan, expected-state token, or chaining.
- Blueprint/Program conflicts require an explicit complete winner, never merge,
  and every generated proposal stops for separate review before installation.
- Version-five bindings prove selective Program/Stack/default input currency
  and exact owned Machine file hash/mode output currency; legacy bindings are
  unproven until explicit verified migration.
- No generation resume, child-receipt, guardian, or cgroup path remains in the
  initial-release workflow.
- Ready proposals install with no model call and partial installation cannot
  leave a silently accepted project.
- Every installed Program module has one valid binding/owner.
- Every shared substrate path is exactly inventoried by the selected versioned
  strategy and is absent from Program ownership.
- Every reachable public surface is Program-authorized or stack-native.
- A release/live acceptance record demonstrates the Book behavior checklist and
  one incremental page; the shipped generic verifier does not encode that
  product-specific workflow.
- The same release/live record demonstrates a small command app as a second
  binding shape and an intentional `greet` invocation; the shipped verifier does
  not execute it.
- Unchanged reruns invoke no model.
- No acceptance assertion depends on private source-tree similarity.

The final definition of success is:

> A developer keeps one understandable application brief current. Genesis
> turns it into a reviewable neutral Program, then uses a selected stack,
> standard reusable Agent Skills, and small Genesis-only technology profiles to
> generate working code in a bounded number of turns. If generation is
> interrupted, it starts again instead of maintaining a second operating
> system for recovery.
