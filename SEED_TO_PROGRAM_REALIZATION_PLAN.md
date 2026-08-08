# Seed-to-Program and Program-to-Realization Plan

## Status

This is the implementation plan for replacing Genesis's current new-project
initialization path. It does not change the established conversion or
synchronization model.

The verified baseline immediately before this plan is commit `eb4ae45` on
`genesis-next`.

## The correction

Genesis currently creates a native application first and then uses conversion
to derive Program from that implementation. That is the correct direction for
adopting an existing codebase, but it is the wrong direction for creating a new
Program-first project.

New-project creation must become two separate, independently reviewable
transactions:

```text
short product seed
        |
        v
minimum complete Program
        |
        |  human or controlling application accepts the Program
        v
accepted Program + selected stack
        |
        v
realization bindings + native substrate + managed implementation
        |
        v
behavioral verification through public boundaries
```

There must be a hard stop between the two transactions. Genesis must never
silently turn a seed into code and derive Program from the result.

## Non-negotiable invariants

1. Program is written before implementation for a new project.
2. Program authoring does not require a stack and does not inspect or create
   implementation.
3. Program describes product meaning. It contains no target language,
   framework scaffolding, private helper, native manifest, route wiring,
   serialization mechanism, CSS mechanism, or generator command merely because
   a realization uses it.
4. The initial seed is authoring input. Once Program is accepted, Program and
   shared types become authoritative for behavior; the seed remains provenance,
   not a competing source of truth.
5. Stack owns technology, execution environments, native tools, verification
   commands, and realization guidance. It does not own product behavior.
6. Realization metadata owns the stable mapping from neutral Program modules to
   concrete implementation files and environments.
7. Managed implementation becomes precious once installed. Ordinary sync
   evolves it minimally; it is not disposable generated output.
8. Existing implementation-first projects continue to use `convert`. New
   projects must not use conversion internally.
9. Realization may produce different files, helpers, algorithms, layouts, or
   private exports on different runs. Parity means observable conformance to
   accepted Program and applicable defaults, not source equality.
10. Program is frozen byte-for-byte during realization. A realization failure
    cannot be repaired by weakening or silently editing Program.
11. Both transactions are proposal-first, interruptible, resumable, abortable,
    and safe in an unborn Git repository.
12. No candidate is installed until all deterministic checks and the relevant
    independent review pass.
13. Every behavior-changing semantic default is referenced durably by Program.
    Private `.git` evidence may prove how Program was produced, but it may not
    supply meaning that disappears on clone.
14. A hand-authored or cloned semantically valid Program is realizable without
    a private Genesis acceptance marker. Running `realize` is the developer's
    explicit acceptance of the current Program tree.
15. Every generated or scaffolded production path is classified. Native
    substrate is not a loophole for leaving unexplained source outside Program
    ownership.

## Artifact authority

| Artifact | Meaning and authority |
| --- | --- |
| `genesis/seed.md` | Initial product request and retained provenance. It is authoritative only while producing the first accepted Program. |
| `genesis/*.md` | Authoritative Program modules after acceptance. |
| `genesis/types.md` | Authoritative shared semantic types. |
| `genesis/stack.md` | Selected technologies, platform constraints, tools, native workflows, and realization guidance. |
| `.genesis/program.json` | Durable generated receipt of accepted seed provenance, Program hashes, Program-language version, default references already present in Program, and every normalized seed-derived technology/platform constraint with its source span. It contains no product behavior absent from Program. |
| `.genesis/stack.json` | Deterministic projection of `stack.md`; generated and never edited. |
| `.genesis/ownership/**/*.json` | Authoritative realization bindings from neutral Program modules to exact implementation files and environments. |
| `.genesis/index/**` | Deterministic graph, Program, and realization indexes; generated and never edited. |
| Managed implementation | Precious realization state after installation. |
| Native manifests and retained configuration | Native ecosystem authority, such as `package.json`, lockfiles, build configuration, and generator state. |
| `.git/genesis/**` | Private proposals, frozen inputs, requirement ledgers, review evidence, sessions, journals, and accepted checkpoints. |

`genesis/seed.md` must be explicitly reserved as non-Program input. Program
discovery must not parse it as a module.

All non-Program names are held in one exported reserved-path catalog consumed
by graph discovery, planning, conversion, move/rebind/remove validation,
ownership path generation, and orphan projection cleanup. At minimum it
reserves `genesis/seed.md`, `genesis/stack.md`, and the dedicated role of
`genesis/types.md`; a planner cannot create a normal module at any of them.

## Public CLI workflow

### 1. Create the seed skeleton

```text
genesis seed init
```

This is completely mechanical. It creates only:

```markdown
# Seed

## Provided
```

at `genesis/seed.md`. It invokes no AI, selects no stack, and creates no Program,
ownership, implementation, or checkpoint.

The user or an outer conversational agent writes the short product request
under `## Provided`.

### 2. Propose Program

```text
genesis program
```

This starts a private, durable seed-to-Program proposal. It does not modify the
project tree. It returns a readable diff and a machine-readable proposal
identifier. If an unfinished proposal already exists, it returns
`PROGRAM_RESUME_REQUIRED`; only the explicit resume form continues it.

```text
genesis program --write
```

This installs only the already-ready proposal whose frozen inputs still match.
It must not invoke a fresh author or silently rebuild a different proposal.

```text
genesis program --resume
genesis program --abort
```

Resume continues the preserved private authoring/review sessions. Abort removes
only unfinished private work after proving that nothing from it was installed.

`program --write`, `program --resume`, and `program --abort` accept no operand.
They are mutually exclusive and reuse the frozen proposal scope. The command
accepts only `--project-root`, `--json`, and `--jsonl` in addition to its one
lifecycle option. `--dry-run` is inapplicable because proposal creation is
already non-writing.

On the first Program-authoring run, deterministic discovery refuses supported
production source or established ownership and directs the user to `convert`.
It may allow the seed, stack, documentation, assets, unsupported retained/final
artifacts, and explicitly classified inputs, but hiding an existing
implementation from the author is not enough to make the project seed-first.

### 3. Select technology independently

Stack selection may occur before or after Program authoring:

```text
genesis stack list
genesis stack add jskit-mysql
genesis stack resolve
genesis seed-stack <piece...>
```

`genesis program` must ignore stack content even when a stack already exists.
`stack resolve` may read a high-level platform fact from the seed, such as “web
application”, to choose a registered default recipe. It must not copy product
behavior into `stack.md`.

`stack add` and `stack resolve` may create `genesis/stack.md` when it is absent.
A composed stack may have an empty technology `## Provided`; its exact selected
Components remain sufficient mechanical authority. `stack init` is therefore
optional and exists for a user who wants to supply free-form technology or
platform constraints. Stack resolution reads platform/technology clauses from
the seed separately from stack Provided and transfers only those constraints,
never product behavior.

Each registered stack piece and resolved free-form stack decision projects
versioned capability facts used by [Stack constraint] predicates. Component ids
alone remain sufficient for explicit component requirements; broader claims
such as SQL persistence, browser execution, or a version range require matching
capability/version evidence.

A [Stack constraint] contains a mechanically assigned id, exact seed span,
predicate (`requires-component`, `forbids-component`, `requires-capability`,
`requires-platform`, or `compatible-version`), normalized subject, and optional
version range. A projected stack capability contains a stable id, version where
applicable, and exact component or reviewed stack decision that supplies it.
Normalization is an AI-assisted reviewed step; satisfaction after normalization
is deterministic.

Explicit `stack add` does not bypass seed constraints. It may compose any
requested pieces, but `realize` must prove that the resulting stack satisfies
every pending technology/platform constraint recorded from the seed. A missing
or contradictory constraint blocks before binding planning and names the seed
span and selected stack evidence.

### 4. Propose realization

```text
genesis realize
```

With no Program operand, this proposes realization of every unbound neutral
Program module. With one operand, it proposes that module and the necessary
unbound dependency closure:

```text
genesis realize genesis/books-service.md
```

Operand eligibility is deterministic:

- An unbound neutral Program starts targeted realization.
- An already-bound Program is refused with exact guidance to use `sync` for
  behavior evolution or `rebind` for architecture changes.
- A target-bound compatibility Program is refused with guidance to use
  `compile`.
- With no operand and no unbound modules, Genesis returns unchanged without AI.

It requires accepted Program and a complete stack. It creates the native
substrate, plans all bindings, compiles missing implementation, runs native
verification, and performs public-boundary conformance checks inside a private
candidate. It does not modify the project tree.

```text
genesis realize --write
genesis realize --resume
genesis realize --abort
```

Writing installs only the unchanged ready candidate. Resume continues the same
durable construction sessions and accepted phases. Abort discards only private
unfinished realization state.

Ordinary `realize [Program]` starts a proposal and reports
`REALIZATION_RESUME_REQUIRED` if one is active. `realize --write`, `--resume`,
and `--abort` accept no Program operand and reuse the frozen scope. They are
mutually exclusive, accept only `--project-root`, `--json`, and `--jsonl` in
addition to the lifecycle option, and do not accept `--dry-run`.

### 5. Evolve normally

After realization, ordinary development remains:

```text
genesis sync genesis/books-service.md
genesis sync src/books-service.js
genesis sync --changed
```

A newly added neutral Program module without a binding uses `genesis realize
genesis/new-module.md`, not `convert`.

`compile` remains target-bound compatibility and ordinary established-pair
direction enforcement. It cannot compile a new neutral module until `realize`
has selected and materialized that module's binding.

The frozen-conformance system must also improve successive development, not
only first realization. Before a Program-to-implementation sync, Genesis builds
a delta semantic brief from previous/current Program and durable default links,
maps it through the established binding, and verifies the affected public
boundary after compilation. An implementation-first defect repair uses the
current accepted Program/default expectations and may repair implementation
without changing Program when meaning was already correct. This evolution path
uses the same protected harness and resumable implementation session; it cannot
weaken expectations or promote implementation mechanics into Program.

### Existing implementation-first projects

Existing codebases continue to use:

```text
genesis import <single-primary-implementation>
genesis convert [path...]
genesis convert [path...] --write
```

Conversion remains preservation-first assimilation from implementation to
Program. It is intentionally a different operation from new-project authoring.

### Retiring the current `init`

Genesis is unreleased, so the misleading one-shot workflow should not be kept
as the primary interface. During migration, `genesis init` should fail with a
specific diagnostic:

```text
INIT_REPLACED_BY_SPLIT_WORKFLOW
Create or review Program with `genesis program`, then realize it with
`genesis realize`.
```

It must not become a convenience command that chains both phases, because that
would erase the required review boundary. Existing projects produced by the old
command remain valid established projects. Unfinished old init candidates
cannot be resumed into the new model because they already contain independently
invented implementation. During a migration window, `genesis init --abort`
remains functional solely to remove such a run; bare init and `init --resume`
return the replacement diagnostic. The public `initializeProject()` export is
removed or retained only as an explicit throwing migration stub, never as a
hidden chain of the new operations.

The current read-only command named `genesis realization <path>` should be
renamed to `genesis binding <path>` so it is not confused with `realize`. The
public library operation `inspectRealization()` can retain its name.

## Transaction A: seed to Program

### Allowed evidence

The Program planner and authors may receive:

- The exact seed.
- Existing Program and shared types only when extending an unaccepted proposal
  or checking convergence.
- The stack-independent semantic-default catalog.
- The Program authoring rules and schemas.

They must not receive:

- A reference implementation.
- A sibling or oracle codebase.
- Native framework source or generated scaffolding.
- The selected stack or target adapter.
- Tests inherited from an unrelated implementation.
- Previous conversion plans or implementation-shaped module inventories.

This evidence boundary must be enforced by a role-specific filesystem sandbox
or container, not merely requested in a prompt. The current unrestricted
Codex runner can read parent and sibling repositories even when its working
copy is sparse; Program planners, authors, reviewers, and the pre-implementation
verifier therefore need a runner profile containing only their allowed
evidence. Native substrate and implementation roles retain the tools, shell,
web, and package access their work requires.

### Phase A1: freeze the request

Mechanically record:

- Repository identity and explicit project root.
- Branch and HEAD, including a stable unborn-HEAD representation.
- Exact `genesis/seed.md` source and hash.
- Existing Program/type paths and hashes, normally empty on the first run.
- The Program-authoring asset and schema versions.

Changing any frozen input makes install fail without partial writes.

### Phase A2: build a requirement ledger

A persistent Program-planning agent classifies the seed into a small structured
ledger. Genesis assigns stable ids mechanically from normalized seed spans and
source order after classification; the AI does not invent ids. Each requirement
contains:

- The exact seed clause or span it came from.
- Its semantic category: capability, data, effect, failure, constraint,
  external boundary, reason, platform boundary, or technology choice.
- Its disposition, exactly one of `program-meaning`, `stack-constraint`, or
  `blocked-clarification`.
- For `stack-constraint`, one portable normalized [Stack constraint] predicate
  with its seed span. Registered predicates include required/forbidden stack
  component, required capability, execution platform, and compatible version
  range. Free-form technology prose must be normalized and reviewed during
  stack selection or remain blocked; prose is never compared mechanically by
  fuzzy text.
- Whether it is explicit or supplied by one named semantic default.
- Its expected public observability.
- Its status in the proposed Program/default or exact stack constraint.

The ledger is review/provenance evidence, not behavioral authority. It lives in
the private run and may be summarized in the durable acceptance receipt. A
cloned or directly authored Program remains valid without it. No requirement
may disappear merely because the planner chose a different module
decomposition. “Use JSKIT and MySQL” is a stack constraint and must not appear
in Program; “the browser exposes a book page” is observable product meaning and
must not disappear into stack.

### Phase A3: plan the minimum semantic graph

The planner proposes only:

- Neutral Program paths.
- Semantic boundary kinds.
- The minimum public Provides.
- Uses between those public Provides.
- Shared type obligations.
- Requirement ids covered by each module or type.
- Applied semantic-default ids.

It must not propose target files, environments, package manifests, framework
providers, routes used only for wiring, or private helpers.

The plan schema must not contain a `primary`, implementation file inventory, or
source snapshot. Those are conversion concepts.

“Only keep a shared operation when more than one Program module genuinely uses
it” remains the golden rule. An operation used by one module only is normally
private implementation and should not become a Program symbol.

Program-only minimality cannot depend on future ownership. The semantic rules
are:

- A command, service, public document, or externally loaded plugin is a genuine
  entry boundary when Program declares that role.
- A component is externally entered only when Program states its public browser
  address; otherwise it must have enough genuine production Program consumers
  to justify being a separate module.
- A library with fewer than two production Program consumers must state its
  real external distribution/consumer boundary; otherwise it is private
  implementation.
- A private helper, framework provider, and component used by only one parent
  never become Program merely to mirror source structure.

The parser and semantic graph implement these Program-level rules without
target, package, or ownership evidence. Public addressability such as
`/books/:bookId/edit` is Program meaning; router registration, file-route
mechanics, method tables, and transport adapters are realization.

### Phase A4: draft concise Program

Module authors contribute into one durable Program assembly workspace in
provider-before-consumer layers. Accepted drafts are merged serially, shared
type writes are serialized, and every later author sees the current accepted
providers and types. This prevents divergent `types.md` writes from isolated
module candidates. Authors may write only:

- Planned `genesis/*.md` modules.
- `genesis/types.md` when shared semantic types are required.

They must not write stack, ownership, target code, tests, manifests, assets, or
other project files.

Program should state essential meaning, data flow, meaningful public
composition, effects, failures, constraints, and reasons. It should not spell
out normal framework or form mechanics.

For example, an ordinary book-editing page should be able to say, in substance:

```markdown
# Edit Book page

## Boundary

`component`

## Uses

- [`getBook()`](@/books-service.md#getbook)
- [`updateBook()`](@/books-service.md#updatebook)
- [`BookDetailPage`](@/book-detail-page.md#bookdetailpage)

## Provides

### `EditBookPage`

The browser invokes this page at `/books/:bookId/edit`.

It is a [standard editing form](default:form.edit@1) for [Book].
```

The Program must identify the semantic type being edited. It need not repeat
ordinary loading, validation display, save/cancel navigation, all-field
selection, pending state, or error presentation when those are defined by the
applicable semantic default. It states only deviations, such as editing a
specific subset, joining fields from another type, or navigating somewhere
unusual.

### Phase A5: deterministic Program-only validation

Genesis needs a semantic check that validates:

- Markdown structure.
- Uses/Provides/type links.
- Stable ids and duplicate providers.
- The Program dependency graph.
- Boundary kinds.
- Public-symbol minimality rules that are mechanically provable.
- Requirement-ledger identity/location traceability when checking an authoring
  proposal; ordinary cloned/hand-authored Program does not require a ledger.
- Program-only projections.

It must not require:

- `stack.md`.
- Ownership manifests.
- Target adapters.
- Native package metadata.
- Implementation files.
- Transport realization evidence.

An unbound Program is valid but unrealized. The public check result should
distinguish the two states, for example:

```json
{
  "status": "ok",
  "program": "ok",
  "realization": "incomplete",
  "unboundModules": ["genesis/books-service.md"]
}
```

Existing ownership remains strictly validated whenever it is present. The
public contract is exact: `genesis check` validates semantic Program and any
stack or ownership that exists, reports unbound modules as incomplete, and
exits successfully when Program and all present metadata are valid. The
Program-authoring transaction uses the semantic subcheck and does not require or
interpret stack. `genesis check --realized` requires every Program module in
the whole public project to be bound, implemented, and fully accounted for;
the public command accepts no module scope. Realization may call a separate
internal scoped strict operation for a reviewed targeted closure.

Schema-version-three Program projections retain their stable shape with
`targetFile`, `targetAdapter`, and `environment` equal to `null` while unbound;
changing field presence requires an explicit future schema bump. Program-only
checking must not create ownership or the realization index. AI write
boundaries exclude `.genesis/index`; Genesis itself writes projections only
after a draft has validated.

### Phase A6: independent Program review

A fresh reviewer sees the seed, requirement ledger, proposed Program, types,
and semantic-default catalog. It does not see implementation or the author
session.

It checks:

- Every product-meaning seed clause is covered by Program or one named default,
  and every technology/platform clause is exactly classified as a pending stack
  constraint. A stack need not exist yet; satisfaction is checked only by stack
  selection and realization.
- No visible capability was invented.
- Public symbols and module boundaries are minimal and understandable.
- Data types and data flow are clear.
- The prose is concise and implementation-independent.
- External calls mention only meaningful public Program composition.
- Ordinary framework, error-display, form, CSS, and helper mechanics have not
  leaked into Program.
- Any ambiguity that would materially change behavior is blocked rather than
  guessed.

Review is not allowed to edit the candidate directly. Prose-only findings
return to the relevant preserved author session. A boundary, public-symbol, or
module-decomposition finding returns to the planner, which creates a new graph,
invalidates only affected drafts, and re-runs their authors. Deterministic
traceability proves hashes, ids, Program paths, Provides, and source locations;
the independent reviewer, not a string matcher, proves semantic coverage.

Program planning, drafting, and review have no arbitrary attempt cap. Their
durable sessions continue across context rollover and stop only on accepted
Program, a real ambiguity requiring user meaning, unavailable required
evidence/capability, or explicit abort. A rejected attempt preserves diagnostics
and accepted assembly work for resume rather than restarting the corpus.

### Phase A7: install and checkpoint

Once ready, `genesis program --write`:

1. Revalidates every frozen input.
2. Re-runs deterministic Program-only validation.
3. Installs Program/types/projections and `.genesis/program.json` atomically
   through the same crash-durable journal required for realization installation.
4. The durable receipt records the seed hash, accepted Program paths/hashes,
   Program-language/default-catalog versions, the default references
   deterministically present in Program, and every pending technology/platform
   constraint with its exact seed span. It may summarize other requirement
   provenance but contains no product behavior absent from Program.
5. Stores the full requirement ledger and review evidence privately in Git
   metadata.
6. Clears the active Program proposal.

It installs no implementation, native manifest, stack, ownership, or normal
synchronization checkpoint.

The receipt is normally committed when seed-review provenance and technology
constraints must survive cloning. Its lifecycle is exact:

- Matching receipt plus unchanged Program: `genesis program` converges without
  AI.
- Existing Program plus missing receipt: Program is already established;
  ordinary `program` returns `PROGRAM_ALREADY_ESTABLISHED` and never re-authors
  it from seed.
- Existing Program plus a stale receipt because Program evolved: Program remains
  authoritative; ordinary `program` returns `PROGRAM_ALREADY_ESTABLISHED` and
  never re-authors it from the old seed.
- Changed seed after acceptance: return `SEED_CHANGED_AFTER_ACCEPTANCE` with
  explicit guidance rather than silently restoring seed authority.

A future separate read-only provenance-review command may reconstruct a missing
or stale receipt. That is out of scope for version zero. A missing receipt never
makes hand-authored/cloned Program invalid or unrealizable; it only means
Genesis cannot claim prior seed-review provenance.

## Stack-independent semantic defaults

Concise Program is possible only if normal product behavior has a stable shared
meaning.

Genesis should ship a versioned semantic-default catalog separate from stack
pieces. Initial entries should cover at least:

- Standard create form.
- Standard edit form.
- Standard list page.
- Standard detail page.
- Standard destructive confirmation.
- Ordinary pending, validation, and recoverable-error presentation.
- Default field selection for a semantic type.
- Default post-save and cancel navigation when a detail boundary exists.

These are product semantics, not JavaScript, Vue, JSKIT, or MySQL guidance.
Stack pieces may contribute an optional mechanically composed `## Semantic
defaults` section explaining how that technology realizes named defaults; it
cannot redefine their behavior.

The Program remains readable prose, but behavior-changing default identity must
survive clone and catalog upgrades. A Markdown link provides compact durable
authority without adding a repetitive section:

```markdown
It is a [standard editing form](default:form.edit@1) for [Book].
```

The rendered prose stays natural, while the parser resolves one immutable
catalog id/version. Default definitions are never changed in place; an upgrade
edits the Program reference explicitly and is reviewed like any other behavior
change. Per-file projections and `.genesis/program.json` copy those references
deterministically but add no meaning. Missing, unknown, ambiguous, or
inapplicable references block Program review and checking.

Semantic types must identify any identity, read-only, generated, or explicitly
editable fields needed by a default. “All fields” means all default-writable
semantic fields, never every database column. A form default cannot apply to a
command or service boundary, and default detail navigation applies only when an
appropriate detail Program boundary exists.

The catalog and parser are installed Genesis assets, included by `package.json`
and the installed-asset catalog, and supplied to target compilation and later
synchronization as well as initial author/reviewer prompts.

The verifier must distinguish four kinds of expectation:

1. Behavior explicitly stated by Program.
2. Behavior supplied by a named, versioned semantic default.
3. Stack-native quality and verification constraints.
4. Unspecified behavior, which must not be asserted.

## Transaction B: Program to realization

### Allowed evidence

The realization transaction may receive:

- The semantically valid current Program and types. A hand-authored or cloned
  Program does not need private authoring evidence.
- Selected stack and referenced stack context.
- Native retained inputs already present.
- Existing implementation when evolving or completing a partially realized
  project.
- Installed target-adapter rules.

Program paths are mounted or copied as a frozen read-only set. Any candidate
change to them fails the transaction.

### Phase B1: freeze accepted meaning

Mechanically record:

- Every Program/type path, source, and hash.
- Stack source, projection, component versions, context files, and hashes.
- Semantic-default versions accepted with Program.
- Native retained input state.
- Branch and HEAD, including unborn HEAD.
- Existing ownership and implementation state if present.

Before any binding work, mechanically compare every durable seed-derived
technology/platform constraint with selected stack components, Provided facts,
and resolved context. Unsatisfied or contradictory constraints block with exact
seed and stack evidence. If a seed exists but its receipt is missing, a bounded
stack-constraint review must classify only its technology/platform clauses and
either prove the selected stack or propose stack/receipt changes; it must never
re-author established Program. A hand-authored Program with no seed remains
fully realizable from its explicit stack.

Mechanical comparison uses normalized [Stack constraint] predicates against
versioned capabilities projected by registered stack components and reviewed
free-form stack decisions. If a free-form requirement or stack statement cannot
be normalized to that contract, stack selection blocks for review instead of
claiming satisfaction from similar prose.

The stack is immutable for the lifetime of this proposal. If construction
discovers missing durable technology guidance, realization returns a proposed
stack correction and stops. The user applies/reviews that correction through
the stack workflow and starts a new realization; the constructor never
self-edits a frozen stack.

### Phase B2: freeze semantic expectations

Before any implementation exists, a fresh verifier reads only accepted Program,
types, immutable semantic defaults, and optional seed-provenance evidence. The
seed may explain traceability but may not add an expectation absent from
accepted Program/defaults. It does not receive stack, bindings, implementation,
or a reference application.

It creates a small machine-readable semantic brief containing:

- Every provided public boundary.
- Normal cases.
- Important edge cases explicitly stated by Program.
- Meaningful failures and effects.
- Defaults used, with ids and versions.
- Coverage links to exact Program spans or default references.

Every behavioral assertion has exactly one authority reference: an accepted
Program span or accepted semantic-default id/version. Every technology-quality
assertion later has one stack/context reference. An assertion with neither is
invalid; reference implementation source and inherited white-box tests are
never authorities.

The semantic brief is hashed and stored privately. The implementation agent may
receive it but cannot change it. If the verifier finds ambiguity, realization
blocks and directs the user back to Program; it does not invent an expectation.

### Phase B3: reserve provisional bindings

Before a native generator can occupy product paths, a project-level planner
proposes for every selected neutral Program module:

- Execution environment.
- Installed target adapter.
- Exact reserved primary path.
- Known framework-fixed or conventional auxiliary reservations.
- Required generic host/boundary kind.
- Public boundary evidence.
- Cross-environment client/server transport evidence.
- Native entrypoint or package exposure requirement where applicable.
- Provider-before-consumer dependencies.

This provisional plan detects path collisions, missing adapters, forbidden
environment edges, ambiguous native entrypoints, and missing paired transport
evidence before scaffolding. It supplies reservations to the substrate
constructor without supplying product prose.

For a first whole-project realization, substrate may need creation. Targeted
realization inside an established project reuses the current substrate and may
augment it only when the reviewed binding plan proves that one required host
capability is absent; it never reruns the whole native scaffolder.

### Phase B4: construct native substrate only

The adapted native constructor may use real framework tools, generators,
documentation, package managers, and stack commands. It creates only the
technology substrate needed to host the accepted Program, such as:

- Native package manifests and lockfiles.
- Framework bootstrap and retained configuration.
- Build, development, and verification wiring.
- Generator-owned package structure.
- Runtime entrypoints required regardless of product capabilities.

It must not independently invent or implement product behavior. Product modules
come only from Program compilation.

The constructor receives only stack, required execution-environment kinds,
required generic host/boundary kinds, and reserved product paths. It does not
receive full Program prose. A generator-created placeholder at a reserved path
must be explicitly classified as disposable, adopted as reviewed substrate, or
removed before compile; otherwise it would incorrectly turn
`CREATE_IMPLEMENTATION` into an implementation-first conflict.

The stack's Seeding and Native Generators guidance determines whether the
substrate comes from scaffolding commands, manual creation, or a mixture. The
constructor remains technology-agnostic: it executes reviewed stack guidance
and tools rather than containing JSKIT-, Laravel-, Ruby-, Node-, or C-specific
verification logic.

This phase runs only substrate-specific preparation and sanity checks. Full
stack Verify may legitimately fail before product modules exist and is deferred
until compilation.

### Phase B5: inventory substrate, finalize bindings, and plan execution

After scaffolding, Genesis inventories every emitted path and classifies it as:

- Retained native substrate/configuration.
- Planned Program primary or auxiliary.
- Disposable generator placeholder.
- Test or fixture.
- Deterministic generated output.
- Explicit retained/final artifact.
- Non-installable dependency, tool cache, log, temporary file, ignored output,
  or runtime state.

No generated production source remains unowned merely because a framework made
it. Ephemeral/dependency/cache/runtime classes are excluded from the candidate
promotion set and cleaned when needed; they never become owned or final
artifacts. Extend the final-artifact/source-inventory machinery so a clean first
realization accounts for every emitted path without attempting to install an
unbounded `node_modules`, cache, log, or runtime tree.

The binding planner then validates/finalizes its reservations against the real
substrate. The complete final plan must detect:

- Multiple ownership.
- Target path collisions.
- Missing adapters.
- Forbidden environment dependencies.
- Ambiguous native entrypoints.
- Missing paired transport evidence.
- Unaccounted scaffold files that would be overwritten.

An unknown target is not invalid Program. It blocks realization with
`TARGET_ADAPTER_UNAVAILABLE` and identifies the required capability.

All ownership manifests and provisional transport evidence must be materialized
inside the private whole-project candidate before the first module compilation,
so ordinary resolver and linker logic can resolve neutral dependencies.

Only now can Genesis create a separate execution map. It maps every already
frozen semantic expectation to the selected command, package consumer, HTTP
boundary, browser address, fixture/setup step, or other invocation mechanism.
It may add mechanics but cannot add, remove, or weaken an expected behavior.
The semantic brief and execution map have independent hashes.

Define a real boundary-harness contract. Stack pieces may supply startup,
readiness, base-address, fixture/reset, teardown, browser, and disposable-data
instructions; target adapters may supply library-consumer mechanics. For
version zero, a fresh isolated verifier agent may execute that declared harness,
but it cannot inspect private implementation to manufacture expectations.

### Phase B6: compile through a realization coordinator

Reuse the mature validation and generation portions of per-module
synchronization in provider-before-consumer layers, but do not assume the
current `synchronize()` lifecycle is sufficient unchanged:

```text
synchronize({ operation: "compile" })
```

Each new module naturally selects `CREATE_IMPLEMENTATION`. Existing managed
modules may select the normal Program-to-implementation mode when explicitly in
the realization closure. The coordinator must add a transaction mode that:

- Suppresses real-project module checkpoints until whole-project acceptance.
- Retains each module candidate and runner session through behavioral review.
- Removes the current fixed three-attempt limit for this durable transaction.
- Can request an implementation-only repair against frozen Program even when
  ordinary pair discovery would say `NO_CHANGE`.
- Finalizes or discards all retained module sessions together.

There is one authoritative private whole-project realization workspace. Each
module agent works in a child candidate based on the current workspace
generation. After deterministic module validation, Genesis promotes only that
module's exact permitted writes into the whole-project workspace, journals the
new workspace generation, and retains the agent/session plus its accepted
module snapshot. Later provider layers and consumers are forked from that
updated generation, so they see accepted provider output without touching the
real project. A behavioral repair reopens the owning retained session against
the latest compatible workspace generation, revalidates its exact write set,
promotes the repaired snapshot, and invalidates/rechecks only downstream
workspace generations that consumed the old one. Disjoint same-layer
promotions use compare-and-swap generation checks; overlap or stale input
serializes/retries rather than merging by guess.

Do not use `sync --changed` for initial realization. Native substrate files are
initially unowned, and Git-change scheduling is the wrong source of truth for a
known binding plan.

Parallel execution is allowed only within one dependency layer after Genesis
has mechanically proved that candidates have disjoint exact write sets and
neither consumes the other's pending output. Start serially. Add bounded
parallelism only after deterministic scheduling tests prove it safe.

Every compilation candidate receives complete diagnostic-informed repair in
the same preserved implementation session. It cannot edit Program, stack,
frozen semantic expectations, execution map, verifier harness, existing tests,
or another module's owned files.

Targeted realization treats unrelated unbound neutral modules as pending rather
than invalid. Its strict check is scoped to the selected dependency closure.
When a new provider is Used by an edited established consumer, the reviewed
closure includes that changed bound consumer and any mechanically affected
transitive consumers; Genesis reports the closure before work and never silently
chooses between realization and later synchronization.

Before a bound consumer enters that closure, Genesis inspects its accepted pair
state. An unchanged or Program-only consumer may enter the
Program-to-implementation transaction. An implementation-only or both-changed
consumer blocks targeted realization and must be reconciled through ordinary
`sync` first, so realization cannot overwrite precious implementation work.

### Phase B7: native, surface, and behavioral verification

Genesis performs both kinds of verification:

1. Exact stack Prepare and Verify commands, executed as argv without shell
   interpretation.
2. Fresh black-box behavioral checks from the frozen semantic brief through the
   separately frozen execution map.
3. A public-surface inventory proving that every externally reachable command,
   package export, service route, routed page, document, or plugin boundary is
   a Program Provide or a named stack-native operational boundary. Retained
   non-product artifacts may remain on disk, and a static resource may be
   served when required by one of those boundaries, but classification alone
   cannot authorize an independently reachable capability.

Public-boundary executors should be technology-shaped but contract-driven:

- Temporary consumer programs for exported libraries.
- Process execution and exit/output checks for commands.
- HTTP requests for services.
- Browser interaction for web interfaces.
- Database observation where persistence is part of Program.
- Later, compiled consumer programs for C libraries and equivalent native
  boundaries.

The executor may inspect stack instructions to run the project. It works in a
separate write-isolated verifier workspace and must not derive expected behavior
from implementation source or a reference application. The implementation
agent cannot edit its scripts, fixtures, observations, semantic brief, or
execution map. Database/native data uses a disposable namespace with explicit
setup and cleanup so acceptance cannot mutate unrelated external state.

Failures return exact observations and expected Program/default facts to the
same implementation repair session. Expectations remain frozen. The loop has
no arbitrary attempt count; it is interruptible and resumable, and it stops
only on success, a genuine semantic ambiguity, an unavailable external
capability, or explicit abort.

### Phase B8: install and checkpoint

Once the complete candidate passes:

1. Revalidate branch, HEAD, Program, stack, retained inputs, ownership baseline,
   and implementation baseline.
2. Re-run strict scoped/whole realized-project structural checks plus complete
   ownership, final-artifact, and production-source inventory validation.
3. Install substrate, bindings, implementation, projections, and retained
   native changes atomically.
4. Record accepted synchronization checkpoints only after the whole project is
   installed.
5. Preserve verification evidence privately.
6. Clear the active realization proposal.

Current `guardedInstall()` provides in-process rollback but not crash-durable
recovery. Before this workflow relies on it, add a persistent installation
journal (or adapt the conversion journal) recording every original, candidate,
stage, backup, permission, and replacement state. Fsync the journal before the
first rename and advance it after every replacement. Resume recovers only
states it can prove after SIGKILL or power loss. No partial candidate may be
accepted as a project.

An unchanged rerun must report convergence and invoke no AI.

## Durable private state

Use two independent namespaces below the existing repository-root plus subtree
project key so separate project roots in one Git worktree cannot block or
corrupt each other:

```text
.git/genesis/program/<project-key>/
  active.json
  runs/<run-id>/
    state.json
    workspace/
    artifacts/
      requirements.json
      program-plan.json
      review.json
      events.jsonl
    result.json
  checkpoints/

.git/genesis/realize/<project-key>/
  active.json
  runs/<run-id>/
    state.json
    workspace/
    artifacts/
      semantic-brief.json
      provisional-bindings.json
      substrate-report.json
      realization-plan.json
      substrate-inventory.json
      execution-map.json
      verification.json
      review.json
      events.jsonl
    result.json
  checkpoints/
```

Each state transition is journaled. Stable phases allow resume without
repeating accepted work:

```text
Program:
  planning -> drafting -> semantic-check -> review -> ready -> installed

Realization:
  semantic-brief -> provisional-bindings -> substrate -> final-bindings
  -> execution-map -> compiling -> native-verify -> surface-verify
  -> behavior-verify -> ready -> installed
```

The run retains exact candidate/session identities and accumulated diagnostics.
Context exhaustion starts a continuation in the same durable transaction; it
does not discard completed artifacts or weaken the governing prompt.

## Mechanical work versus AI work

| Work | Owner |
| --- | --- |
| Create seed skeleton | Deterministic Genesis code |
| Freeze hashes, Git identity, allowed paths, and candidate state | Deterministic Genesis code |
| Classify seed clauses | Program-planning AI; Genesis assigns stable span-derived ids |
| Propose minimum semantic graph | Program-planning AI, deterministic structural validation |
| Draft concise Program modules | Program-authoring AI, strict write boundary |
| Parse/link/index Program | Deterministic Genesis code |
| Review seed coverage and Program minimality | Fresh independent AI reviewer |
| Compose registered stack pieces | Deterministic Genesis code |
| Research an unknown stack piece | Durable stack-curation AI, then deterministic composition |
| Run native generators | Substrate-construction AI following stack guidance |
| Validate exact generator writes and retained files | Deterministic Genesis code |
| Propose neutral-to-target bindings | Realization-planning AI, schema-validated |
| Validate ownership/environment/transport graph | Deterministic Genesis code |
| Classify every substrate path | Deterministic inventory plus schema-validated planner decisions where intent is required |
| Compile each Program module | Existing target-aware compiler agent and adapter |
| Run Prepare/Verify argv | Deterministic Genesis code |
| Derive frozen semantic brief | Fresh evidence-isolated verifier AI before implementation |
| Map frozen expectations to concrete invocation | Binding-aware verifier after the realization plan; cannot change expectations |
| Exercise public boundaries | Contract-driven executors; AI only where UI interpretation is unavoidable |
| Install/rollback/checkpoint | Deterministic Genesis code |

## Existing machinery to retain

The split is primarily an orchestration correction. Retain and reuse:

- `runner.js`: durable Codex sessions, event artifacts, progress, and context
  continuation, after adding role-specific evidence isolation.
- `candidate.js`: isolated candidates, write inspection, diffs, and input
  currency checks.
- `install.js`: staged writes and in-process guarded rollback, after adding a
  crash-durable journal.
- `verification.js`: exact technology-neutral stack command execution.
- `parser.js`, `projection.js`, `graph.js`, and the semantic parts of
  `check.js`.
- Types, Uses, Provides, target-adapter registry, execution environments, and
  stack catalog/composition/resolution.
- `sync.js` validation, discovery, candidate generation, and its
  `CREATE_IMPLEMENTATION` path, behind a realization-specific transaction
  coordinator rather than unchanged public `synchronize()` lifecycle.
- Git baselines, private checkpoints, pair locks, process-instance identity,
  branch guards, and candidate-safe Git configuration.
- Schema-v3 ownership and the realization index.
- `rebind` patterns that materialize a requested realization before ordinary
  compilation.
- Provider-before-consumer scheduling already used by conversion and changed
  synchronization.

## Machinery to adapt

- Generalize the candidate/tree portions of `initialization-candidate.js` and
  `initialization-tree.js` into transaction-neutral helpers.
- Split the durable init run state into Program and realization run stores.
- Add actual role-specific runner isolation; a sparse candidate plus
  `--dangerously-bypass-approvals-and-sandbox` is not an evidence boundary.
- Narrow `initialization-construction.js` to substrate construction. It receives
  only stack, host/environment requirements, and reserved paths—not product
  prose—and may not invent product modules. Defer complete verification and do
  not reuse `init-review` unchanged.
- Extract Program drafting/retry/validation from `conversion-apply.js` without
  its implementation snapshots or conversion schema.
- Extract provider-layer scheduling into a reusable realization scheduler.
- Add a realization repair API that retains module sessions, suppresses early
  checkpoints, removes the fixed retry cap, and can repair implementation from
  a frozen behavioral failure even when ordinary status is `NO_CHANGE`.
- Extract the useful rebind pattern of materializing bindings and then invoking
  ordinary compile, without requiring an old realization.
- Extend ownership construction so the whole binding plan can exist
  provisionally inside the realization candidate.
- Add a semantic project-index/check path that does not call ownership indexing;
  present malformed ownership still fails, absent ownership is incompleteness,
  and strict realization remains a separate path.
- Make `readProgramGraph()` exclude reserved non-Program documents such as
  `seed.md` and `stack.md` explicitly rather than by accidental special cases.
- Make public-boundary analysis accept semantic boundary decisions before a
  target/package realization exists.
- Adapt stack intent/recipes/resolution to classify technology clauses from
  `seed.md` separately from `stack.md ## Provided`, allow empty Provided in a
  composed stack, and add optional semantic-default/harness contributions.
- Extend source/final-artifact inventory to classify every substrate write and
  mechanically inventory external public surfaces.
- Add the portable semantic-default parser/catalog, accepted Program receipt,
  semantic brief, execution-map, and boundary-harness machinery.

## Machinery to remove from the new-project path

Retain the following for adoption, but never call them from seed-first project
creation:

- `initialization-assimilation.js`.
- The conversion proposal schema and implementation inventory.
- `constructNativeProject() -> assimilateNativeProject()` orchestration.
- Current init prompts that forbid Program during construction and derive it
  afterward.

`convert` itself remains a first-class command.

## Prompt and schema split

Add or refactor these roles:

- `prompts/program-planner.txt`: seed to minimum semantic graph and requirement
  ledger.
- `prompts/program-author.txt`: stack-independent concise Program drafting;
  remove synchronization and realization assumptions.
- `prompts/program-reviewer.txt`: independent seed coverage, minimality,
  semantic-default, and implementation-leak review.
- `prompts/substrate-constructor.txt`: native substrate only, using real stack
  tools and generators.
- `prompts/realization-planner.txt`: environment, adapter, path, ownership, and
  transport bindings.
- Existing target-specific compiler prompts: retain for module compilation.
- `prompts/verification-planner.txt`: accepted Program/defaults to frozen
  semantic expectations only.
- `prompts/execution-mapper.txt`: finalized bindings/stack to an invocation map
  for already-frozen expectations.
- `prompts/conformance-reviewer.txt`: public observations against the frozen
  semantic brief and execution map.

Retire or rewrite `prompts/init-review.txt`. Adapt `stack-selector.txt`,
`stack-resolver.txt`, and `stack-seeder.txt` because technology intent may now
come from classified seed clauses rather than stack Provided. Split common
Program Markdown syntax from mode-specific authority rules so conversion may
retain framework-evidence guidance without leaking it into seed-first Program
authoring.

Each prompt receives only its role's evidence. Shared safety instructions should
be supplied from one canonical asset rather than duplicated until they drift.

Add schemas for:

- Requirement ledger.
- Normalized Stack constraint and projected stack capabilities.
- Neutral Program plan.
- Program review report.
- Accepted Program receipt.
- Semantic-default catalog and references.
- Realization plan.
- Frozen semantic brief.
- Execution map and boundary-harness report.
- Substrate inventory.
- Behavioral verification report.
- Program and realization durable run state/results.

Extend runner modes and the public operation-mode type with distinct Program
planning, Program authoring, Program review, substrate construction,
realization planning, verification planning, and conformance review modes.

## Documentation and Program sources to update

Program remains the source of truth for Genesis itself. Update Program before
or with implementation in every implementation phase.

At minimum, update:

- `genesis/library.md`: replace `initializeProject()` with the two public
  operations and their exact contracts.
- `genesis/cli.md`: new commands, proposal/write/resume/abort rules, help order,
  diagnostics, JSON/JSONL behavior, and retired init guidance.
- `genesis/command.md`: executable command behavior and migration cleanup.
- `genesis/types.md`: seed, ledger, plan, review, realization, verification,
  result, diagnostic, and progress types.
- `genesis/stack.md`: remove old-init realization guidance and describe how
  Genesis itself is prepared, verified, and later self-realized under the split
  workflow.
- `prompts/program-author.txt`: remove stack and implementation assumptions.
- `prompts/init.txt`: retire or turn into a migration diagnostic asset.
- `README.md`: tutorial begins with seed, stops at Program review, then selects
  stack and realizes.
- `prompts/agent.txt`: features edit Program; implementation-only repairs still
  follow the established meaning test.
- `schemas/synchronizer-result.schema.json` and new operation schemas.
- CLI help and prompt guide.
- `src/index/public.js`, `src/index.js`, `src/cli.js`, and
  `src/index/assets.js`: public exports, CLI routing, and installed assets.
- New seed, Program-run, realization-run/planner/scheduler/repair,
  semantic-default, substrate-inventory, execution-map, and
  boundary-verification modules.
- `package.json` package files when the catalog adds a top-level asset tree.
- `.genesis/ownership/library.md.json` for every new private source module.
- `stacks/pieces/nodejs.md`, `mysql.md`, `jskit.md`, `jskit-mysql.md`, and any
  later pieces that provide semantic-default or boundary-harness realization
  guidance.
- `TODO.md`, whose code-first init and target-bound-first sequence becomes
  stale. Keep `neutral-future.todo` only as completed historical context.
- `genesis/vibe64-integration.md` and the package descriptor only if the
  advertised public capability summary changes.

Program/spec updates are not deferred to a cleanup phase. Each implementation
slice begins by changing the relevant Genesis Program contract and types, then
changes code and tests atomically. The later documentation phase only finishes
tutorial/help migration.

The separate deslop work remains in `TODO_create_deslop_commands.md` and is out
of scope until the corrected direction works end to end. Its test order must be
updated so it no longer depends on the retired monolithic init.

## The test oracle: prose → code → behavior

The decisive test is intentionally simple:

1. Start with product prose and no product implementation.
2. Genesis turns that seed into concise, accepted Program prose.
3. Stop and inspect the prose. At this point there must still be no product
   code.
4. Freeze the Program/default meaning.
5. Genesis creates code from that prose.
6. Exercise the resulting application through its public boundaries.

The generated code is right when it does what the accepted prose says. That is
the whole oracle.

It does not need to reproduce an earlier implementation, file tree, module
count, private export list, helper graph, algorithm, formatting style, or exact
visual arrangement. A radically different implementation is equally correct
when it satisfies the same Program/default behavior and stack constraints. A
source-level difference is not a defect; an observable mismatch with prose is.

Conversely, passing tests inherited from a reference implementation is not
proof unless every assertion can be traced to accepted Program, a durable
semantic-default reference, or a real stack-quality constraint. The test suite
must be derived before seeing generated implementation and must test meaning,
not resemblance.

Every live acceptance report must therefore show, in order:

- The original seed prose.
- The accepted Program prose and defaults.
- The frozen behavior assertions and their prose/default sources.
- The generated realization.
- Public observations proving or disproving those assertions.
- Any private implementation differences, labelled only as allowed realization
  variance unless they cause a behavioral or stack-contract failure.

## Implementation phases and gates

### Phase 0: protect the baseline

- Baseline commit: `eb4ae45`.
- Keep the current conversion and sync suites passing throughout.
- Do not rewrite conversion to implement new-project creation.

Gate: current established-project operations remain behaviorally unchanged.

### Phase 1: permit valid Program-only projects

1. Reserve `genesis/seed.md` outside Program discovery.
2. Separate semantic Program checking from realization completeness.
3. Allow neutral projections without target/environment fields.
4. Report unbound modules as incomplete realization, not invalid Program.
5. Add a strict realized-project check for realization finalization.

Tests:

- Empty/unborn Git repository.
- Program with no stack or ownership is semantically valid.
- Malformed Uses/types still fail.
- Existing but invalid ownership still fails.
- Program-only checking creates no ownership or realization index.
- Strict check fails on an unbound module.

Gate: a complete neutral Program can exist as a first-class valid project state.

### Phase 2: portable semantic defaults and separated stack authority

1. Define immutable default ids and compact Program links.
2. Add the catalog/parser/projection and accepted Program receipt schema.
3. Package the catalog as installed assets and compiler context.
4. Add optional stack-piece semantic-default and boundary-harness guidance.
5. Permit composed stacks with empty technology Provided.
6. Let `stack add`/`stack resolve` create a missing stack and classify
   technology clauses from seed separately.

Tests:

- A terse standard edit form covers all and only writable semantic fields.
- Explicit field subsets and unusual navigation override defaults.
- Default links survive clone and reproduce the same semantic brief.
- Catalog upgrades never reinterpret an old link and require an explicit
  Program change.
- Missing, unknown, ambiguous, and inapplicable defaults block.
- `stack add jskit-mysql` works without prior `stack init` and preserves empty
  technology Provided.
- A seed mixing product behavior with JSKIT/MySQL keeps technology out of
  Program and later proves the exact stack constraints.
- Explicit stack addition cannot bypass an incompatible normalized seed
  constraint; unnormalizable free-form technology intent blocks for review.

Gate: concise Program has portable, versioned meaning before Program authoring
relies on it.

### Phase 3: seed skeleton and Program proposal transaction

1. Implement `genesis seed init` and the new-project eligibility guard.
2. Add the project-keyed private Program run store and lifecycle.
3. Add mechanically identified ledger and neutral graph schemas.
4. Implement layered assembly, serialized types, deterministic checks,
   independent review, and reviewer-triggered replanning.
5. Implement proposal-only default and explicit `--write` with the portable
   receipt.
6. Add role-specific evidence isolation, resume, abort, stale-input refusal,
   and convergence.

Tests use scripted runners, not an LLM:

- Existing production source/ownership directs the first run to `convert`.
- Candidate attempts to read outside its evidence sandbox or write code, stack,
  manifest, ownership, or index files are rejected.
- Different valid Program decompositions are accepted.
- Requirement omission, invented behavior, and leaked technology are rejected.
- Boundary/minimality review can replan and redraft only affected modules.
- Concurrent module drafts cannot race or diverge shared types.
- Program install and receipt are atomic.
- SIGKILL/power loss at every Program-install journal transition recovers or
  blocks from exact durable evidence without a partial Program/receipt pair.
- Interrupt after planning, one draft, check, and review; resume does not repeat
  accepted work.
- Repeated author/reviewer rejection crosses context windows without losing
  accepted drafts or stopping at a fixed attempt count.
- Changing seed while paused blocks stale resume.
- Repeated unchanged Program proposal invokes no AI.
- Hand-authored Program without a receipt still passes semantic check and can be
  realized.

Gate: seed produces reviewable Program and absolutely no implementation.

### Phase 4: semantic brief and boundary-harness contracts

1. Build the independent semantic brief before implementation.
2. Enforce one Program-span/default authority per behavior assertion.
3. Add the later binding-aware execution-map schema.
4. Define stack/adapter boundary-harness inputs for commands, libraries, HTTP,
   browser, fixtures, readiness, teardown, and isolated data.
5. Enforce verifier workspace and expectation integrity.

Tests:

- Unspecified behavior does not appear in expectations.
- A stack fact cannot invent product behavior.
- An execution map can change invocation mechanics but not expectations.
- Implementation agents cannot edit brief, map, harness, fixture, or observed
  expectation files.
- A verifier cannot inspect a sibling/reference implementation.
- An ambiguous product boundary such as only “book tracker” does not infer a web
  UI from a preselected JSKIT stack.

Gate: behavior is frozen independently of implementation, while invocation is
deferred until bindings exist.

### Phase 5: project-level realization transaction

1. Add project-keyed realization run store and lifecycle.
2. Add provisional reservations before substrate construction.
3. Adapt substrate construction to receive no product prose and defer full
   verification.
4. Inventory every generator write; finalize bindings and execution map.
5. Materialize complete provisional ownership/transport state.
6. Add the realization coordinator/repair API around existing compilation.
7. Run stack, public-surface, and behavioral verification.
8. Add crash-durable installation recovery and whole-project checkpoints.
9. Implement targeted realization and affected-consumer closure.

Tests use scripted runners initially:

- No stack blocks with actionable stack commands.
- Missing adapter or incapable selected stack blocks without invalidating or
  editing Program.
- Missing stack guidance proposes a correction and requires a fresh proposal;
  realization never self-edits its frozen stack.
- Program mutation is rejected.
- Reserved paths prevent scaffold collisions; placeholders are explicitly
  removed/classified before `CREATE_IMPLEMENTATION`.
- Every substrate path and externally reachable boundary is accounted for.
- Dependency/cache/log/runtime output is excluded or cleaned before promotion
  and never becomes Program ownership or a retained final artifact.
- Binding collisions and cross-environment missing transport fail before
  compile.
- Providers compile before consumers.
- Behavioral failure returns to the same retained module session even after a
  structurally successful compile and has no fixed retry cap.
- Real-project checkpoints are absent until the whole candidate passes.
- Unrelated unbound modules do not break targeted realization; changed bound
  consumers enter the displayed closure.
- Interrupt/resume at semantic brief, reservations, generator, substrate,
  final bindings, one module, execution map, verification, and durable install.
- SIGKILL/power-loss journal states recover only when provable.
- Aborted/failed realization leaves accepted Program intact.
- Concurrent Program/stack/branch/input changes install nothing.
- Unchanged rerun converges without AI.

Gate: accepted Program is realized without reverse conversion.

### Phase 6: CLI/docs migration and regression cleanup

1. Finish commands and verbose tutorial in actual workflow order.
2. Retire monolithic init while retaining legacy abort temporarily.
3. Rename read-only realization inspection to binding inspection.
4. Finish README, agent prompt, author prompt, result schemas, ANSI terminal
   output, JSON/JSONL, package assets/exports, and exact public-export tests.
5. Reclassify old init tests as conversion/adoption tests where their behavior
   remains valuable.

Gate: no public documentation or prompt describes code-first initialization as
new-project creation, and all established conversion/sync tests remain green.

### Phase 7: correct-direction integration tests

Add at least:

- `test/program-authoring-public.test.js`.
- `test/realization-public.test.js`.
- Explicit live acceptance tests outside normal unit CI.

Fixtures:

- Minimal command.
- Web CRUD with terse standard-form prose.
- Explicit default override.
- Browser-to-server interaction.
- Same accepted Program under two compatible realization stacks where
  practical.
- Program evolution after realization.

Gate: tests assert behavior and authority boundaries, never a reference source
tree.

### Phase 8: live no-oracle acceptance

Use a brand-new empty Git repository with no inherited implementation or tests.
The user remains in control and Genesis stops after every visible phase.

1. Create a short book-application seed.
2. Run `genesis program`; stop.
3. Confirm the proposal contains concise Program/types only.
4. Confirm no implementation, native manifest, ownership, binding, or stack was
   created by Program authoring.
5. Review and install Program.
6. Freeze its hash and semantic brief.
7. Mechanically select JSKIT/MySQL.
8. Run `genesis realize`; stop and review the candidate.
9. Install it.
10. Exercise exactly the behaviors in the frozen brief through the public
    UI/service boundaries. Persistence/reload is asserted only when Program or
    a named default says data is durable; choosing MySQL alone does not invent
    that product meaning.
11. Confirm JSKIT/MySQL stack constraints are genuinely honored without
    asserting private schema or source layout.
12. Run exact stack verification and strict Genesis check.
13. Rerun realization/sync and require convergence without AI.
14. Add one neutral Program feature and realize/sync it.
15. Interrupt and resume each transaction at least once.
16. Verify that unrequested scaffold pages, commands, exports, and routes are
    not publicly exposed unless they are named stack-native operations. Include
    a scaffolded sample page that is correctly classified as a retained file
    but still rejected while it remains routed/reachable.

Run held-out default cases, each traceable to a Program link:

- All and only default-writable semantic fields.
- One explicit field-subset override.
- Default save/cancel destination and one unusual explicit override.
- Destructive confirmation where cancel preserves and confirm removes.
- An explicit type invariant producing validation feedback.
- Recoverable service/database failure and recovery.
- Pending/double-submit behavior only if its named default promises it.

Also run a clean-clone realization with committed Program/default authority but
without private proposal evidence, a selected-stack incapability case, and a
realization abort that leaves Program usable.

Do not delete the acceptance project. Preserve its seed, accepted Program,
implementation, private evidence where safe, and a generation report so the
user can inspect and run the actual app.

Repeat representative live runs three times. Record first-pass result,
automatic repair count, time, and token use. An automatic diagnostic-informed
repair is success-with-retries. Any human edit to generated implementation means
that trial failed.

Gate: the application does what accepted Program/default links say. Different
internal implementation is explicitly acceptable.

### Phase 9: neutrality and self-hosting evidence

After the book application succeeds:

1. Realize the same frozen neutral Program in a second clean project with a
   compatible different binding where practical. Both must pass the same
   semantic brief despite different code. Report private-tree differences as
   allowed realization variance, not failures; different code is permitted but
   never required.
2. Run Genesis's own Program through the new workflow later. Audit existing
   tests first: keep only assertions traceable to Program, named defaults, or a
   true public boundary. White-box and implementation-shaped assertions are not
   an oracle.

Gate: Genesis demonstrates that neutral Program constrains behavior without
constraining private realization.

## Failure and resume matrix

Program transaction must cover:

- Interrupt after request freeze.
- Interrupt after ledger.
- Interrupt after graph planning.
- Interrupt after each drafted module.
- Interrupt before and after review.
- Seed change while paused.
- Program baseline change while paused.
- Abort before install.
- Concurrent change during install.
- SIGKILL/power loss after every Program-install journal transition.

Realization transaction must cover:

- Interrupt after semantic brief.
- Interrupt after provisional reservations.
- Interrupt during native generator execution.
- Interrupt after substrate.
- Interrupt after final binding/inventory plan.
- Interrupt after execution map.
- Interrupt after one compiled module.
- Interrupt during native verification.
- Interrupt during behavioral repair.
- Program, stack, branch, native input, or ownership change while paused.
- Generator leaves a partially written private workspace.
- SIGKILL/power loss after every atomic-install journal transition.
- Abort with real tree untouched.

Resume examines actual artifact and file state. It continues only when an
interrupted action is proven fully installed in the private candidate or not
installed at all. Mixed or externally modified state blocks with exact recovery
guidance.

## Acceptance criteria for the whole change

The work is complete only when all of these are true:

- New-project Program is created before code.
- Program authoring succeeds without a stack.
- Program-only state passes semantic checks.
- Program authoring creates no implementation or realization metadata.
- Every product-meaning seed clause is covered by Program or one named semantic
  default; every technology/platform clause is satisfied by exact stack
  authority; unresolved clauses block.
- Default meaning and Program acceptance are reproducible after clone without
  private `.git` evidence.
- Hand-authored valid Program can be realized without a private receipt.
- Program prose is concise and contains no unjustified public symbol or
  implementation detail.
- Realization freezes Program byte-for-byte.
- Every selected neutral module receives one valid binding and exact owner.
- Every substrate source path and externally reachable public surface is
  classified.
- Every public boundary is exercised through observable behavior.
- Exact stack Prepare/Verify commands pass in a clean checkout.
- Strict realized-project checking passes.
- Interrupted work resumes without loss or repetition.
- Crash-interrupted installation is recovered from a durable journal or blocks
  with exact untouched/recovery paths; it never guesses.
- Unchanged reruns converge without AI.
- Existing conversion and normal sync behavior remain intact, and successive
  Program changes use the same frozen delta-conformance mechanism.
- No test requires identical implementation files, private exports, helper
  decomposition, algorithms, formatting, or visuals not stated by Program or a
  named default.

The decisive definition of success is:

> Starting from short product prose, Genesis first produces an understandable,
> implementation-independent Program. After that Program is accepted, Genesis
> produces a project that demonstrably does what the Program means.
