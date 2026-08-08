# Genesis public types

Shared complex values crossing Genesis's public module boundaries.

## Uses

- Nothing outside this file.

## Provides

### `Program diagnostic`

A `Program diagnostic` contains `code`, its stable machine-readable identifier;
`message`, its readable explanation; `line`, the one-based Program line when
known; and optional `details` containing structured evidence. Diagnostic codes
and details are data, not instructions. Consumers must ignore unfamiliar codes
so Genesis can add more precise diagnostics, but an established code must keep
its meaning.

The following existing codes are part of the public compatibility surface:

* Program structure and graph: `INVALID_PROGRAM`, `INVALID_PROGRAM_USE`,
  `INVALID_RETURNS_COUNT`, `UNEXPECTED_OPERATION_SECTION`,
  `PROGRAM_BOUNDARY_REQUIRED`, `INVALID_EXTERNAL_CONSUMERS`,
  `PROGRAM_SYMBOL_HAS_TOO_FEW_PRODUCTION_CONSUMERS`,
  `PROGRAM_TEST_MODULE_FORBIDDEN`, `TEST_ONLY_PROGRAM_SYMBOL`,
  `UNRESOLVED_PROGRAM_TYPE`, and `INVALID_IMPLEMENTATION`
* Stack: `STACK_REQUIRED`, `STACK_INVALID`, `STACK_COMMANDS_INVALID`,
  `STACK_CONTEXT_INVALID`, `STACK_CONTEXT_MISSING`, `STACK_ALREADY_EXISTS`,
  `STACK_PIECE_INVALID`, `STACK_COMPOSITION_INVALID`, `STACK_PIECE_UNKNOWN`,
  `STACK_RECIPE_INVALID`,
  `STACK_SELECTION_INVALID`, `STACK_SELECTION_BLOCKED`,
  `STACK_SEED_INVALID`, `STACK_SEED_RUN_REQUIRED`,
  `STACK_PROVIDED_CHANGED`, `STACK_ENVIRONMENT_CHANGED`, and
  `STACK_CONTEXT_CHANGED`; execution-environment structure and dependency
  directions use `STACK_EXECUTION_ENVIRONMENTS_INVALID` and
  `IMPOSSIBLE_ENVIRONMENT_DEPENDENCY`
* Initialization: `INIT_ALREADY_ESTABLISHED`, when Program or operational state
  already establishes Genesis; `INIT_EXISTING_IMPLEMENTATION`, when an
  installed target adapter recognizes an existing implementation tree;
  `INIT_ASSIMILATION_EMPTY`, when native construction contains no public module
  that the reviewed architecture can bind through an installed target adapter;
  and `INIT_PROGRAM_CHECK_FAILED`, when the assimilated or installed Program,
  environment graph, or realization graph is invalid; a declared native
  preparation or verification command that fails uses
  `INIT_VERIFICATION_FAILED`
* Synchronization and ownership: `GIT_REPOSITORY_REQUIRED`,
  `SYMLINKED_PROJECT_PATH`, `PAIR_BUSY`, `CONCURRENT_PROJECT_CHANGE`,
  `ATOMIC_WRITE_BOUNDARY_VIOLATION`, `CODEX_EXEC_FAILED`,
  `CODEX_CONTEXT_EXHAUSTED`, `COMPILATION_HINTS_INVALID`,
  `IMPLEMENTATION_OWNED_AS_AUXILIARY`, `UNOWNED_IMPLEMENTATION`,
  `SINGLE_FILE_CONVERSION_REQUIRED`, `OWNERSHIP_CONFLICT`,
  `OWNERSHIP_BOUNDARY_EVIDENCE_INVALID`,
  `OWNERSHIP_BOUNDARY_EVIDENCE_REQUIRED`, `OWNERSHIP_FILE_MISSING`,
  `OWNERSHIP_MANIFEST_MALFORMED`, `OWNERSHIP_MANIFEST_MISSING`,
  `OWNERSHIP_PATH_INVALID`, `OWNERSHIP_PATH_SYMBOLIC`,
  `OWNERSHIP_PRIMARY_INVALID`, `SOURCE_SURFACE_EVIDENCE_INCOMPLETE`, and
  `UNSUPPORTED_INPUT_PATH`; source evidence may identify a non-literal load
  through `DYNAMIC_SOURCE_IMPORT` or `DYNAMIC_SOURCE_REQUIRE`
* Realization and adapters: `REALIZATION_MISSING`,
  `REALIZATION_ENVIRONMENT_MISSING`, `REALIZATION_ENVIRONMENT_INVALID`,
  `REALIZATION_PRIMARY_REQUIRED`, `REALIZATION_CHANGED`,
  `REALIZATION_MIGRATION_REQUIRED`,
  `REALIZATION_MIGRATION_REVIEW_REQUIRED`,
  `TARGET_ADAPTER_UNAVAILABLE`,
  `TARGET_ADAPTER_CAPABILITY_UNAVAILABLE`, and
  `TRANSPORT_BINDING_MISSING`; a same-environment public route dependency that
  has neither an exact resource in its consumer realization nor matching
  reviewed route evidence for its consumer boundary uses
  `ROUTE_BINDING_MISSING`
* Conversion and lifecycle: `CONVERSION_RUN_REQUIRED`,
  `CONVERSION_PROPOSAL_INVALID`, `CONVERSION_STACK_UPDATE_REQUIRED`,
  `CONVERSION_PLAN_STALE`, `CONVERSION_PROGRAM_ANCHOR_INVALID`,
  `CONVERSION_PROGRAM_USE_INVALID`, `CONVERSION_PRESERVED_PROGRAM_INVALID`,
  `CONVERSION_HINTS_PLAN_ONLY`,
  `MODULE_MOVE_BOUNDARY_AMBIGUOUS`, `MODULE_STILL_CONSUMED`,
  `MODULE_STILL_EXPOSED`, and `MODULE_STILL_REFERENCED`
* Rebinding: `REBIND_RUN_REQUIRED`, `REBIND_RESUME_REQUIRED`,
  `REBIND_RUN_STALE`, `REBIND_REQUEST_MISMATCH`, `REBIND_TARGET_CONFLICT`,
  `REBIND_PROPOSAL_NOT_READY`, `REBIND_CANDIDATE_INVALID`, and
  `REBIND_VERIFICATION_FAILED`
* Command-line arguments: `CLI_CONFLICTING_OPTIONS`, `CLI_EXTRA_PATH`,
  `CLI_MISSING_OPTION`, `CLI_MISSING_OPTION_VALUE`, `CLI_MISSING_PATH`,
  `CLI_OPTION_NOT_APPLICABLE`, `CLI_PATH_WITH_ABORT`,
  `CLI_PATH_WITH_CHANGED`, `CLI_PATH_WITH_RESUME`,
  `CLI_STACK_ACTION_REQUIRED`, `CLI_STACK_PIECE_REQUIRED`,
  `CLI_UNKNOWN_COMMAND`, and `CLI_UNKNOWN_OPTION`. These codes identify the
  corresponding invalid argument relationship; their diagnostic details name
  the offending `argument` and, when applicable, the `conflictingArgument`,
  first path, or selected command.

### `Genesis progress record`

A `Genesis progress record` contains a namespaced `type`, stable uppercase
snake-case `code`, readable `message`, and structured `details`. Records are
ordered and describe progress; they do not grant the receiver control over the
candidate. Consumers must ignore unfamiliar codes while preserving the order
of records they do understand.

The established progress codes are:

* Codex lifecycle: `CODEX_STARTED`, `CODEX_THREAD_STARTED`,
  `CODEX_TURN_STARTED`, `CODEX_REASONING_SUMMARY`, `CODEX_FILE_CHANGE`,
  `CODEX_COMMAND_COMPLETED`, `CODEX_TURN_COMPLETED`, `CODEX_COMPLETED`, and
  `CODEX_FAILED`
* Synchronization discovery: `PROJECT_RESOLVED`, `PROGRAM_MODULE_SELECTED`,
  `IMPLEMENTATION_OWNER_RESOLVED`, `INCOMPLETE_MODULE_RESOLVED`,
  `EXPLICIT_MODULE_IMPORT`, `PAIR_RESOLVED`, `TARGET_SELECTED`,
  `BASELINE_SELECTED`, `ACCEPTED_CHANGES_COMPARED`, `GIT_CHANGES_COMPARED`,
  `OWNED_AUXILIARIES_DISCOVERED`, `CONTEXT_ASSEMBLED`,
  `DEPENDENCY_CHANGED`, `MODE_SELECTED`, and
  `SYNCHRONIZATION_CANDIDATE_RESUMED`,
  `SYNCHRONIZATION_SESSION_ROLLED_OVER`
* Initialization: `INIT_STARTED`, `INIT_RESUMED`, `INIT_ABORTED`,
  `INIT_CONSTRUCTION_STARTED`, `INIT_CONSTRUCTION_REPAIR`,
  `INIT_CONSTRUCTION_ACCEPTED`, `INIT_ASSIMILATION_STARTED`,
  `INIT_ASSIMILATION_REPLANNING`, `INIT_ASSIMILATION_COMPLETED`,
  `INIT_PREPARATION_COMMAND`, `INIT_VERIFICATION_COMMAND`, and
  `INIT_COMPLETED`
* Conversion: `CONVERSION_DISCOVERED`, `CONVERSION_PLANNING_STARTED`,
  `CONVERSION_PLAN_REPAIR`, `CONVERSION_PLAN_SAVED`,
  `CONVERSION_ACTION_STARTED`, `CONVERSION_ACTION_COMPLETED`,
  `CONVERSION_ACTION_RECOVERED`, `CONVERSION_ACTION_RESTARTED`,
  `CONVERSION_CANDIDATE_RESUMED`, `CONVERSION_PRESERVED_CANDIDATE_VALID`,
  `CONVERSION_MODULE_REPAIR`, `CONVERSION_PARALLEL_DRAFT_STARTED`,
  `CONVERSION_PARALLEL_DRAFT_TYPE_COLLISION`,
  `CONVERSION_PARALLEL_DRAFT_SERIALIZED`,
  `CONVERSION_OWNERSHIP_RECONCILED`, `CONVERSION_REPLAN_REQUIRED`,
  `CONVERSION_PREPARATION_COMMAND`, and `CONVERSION_VERIFICATION_COMMAND`
* Rebinding: `REBIND_STARTED`, `REBIND_RESUMED`,
  `REBIND_CANDIDATE_STARTED`, `REBIND_CANDIDATE_READY`,
  `REBIND_PREPARATION_COMMAND`, `REBIND_VERIFICATION_COMMAND`,
  `REBIND_READY`, `REBIND_INSTALLED`, and `REBIND_ABORTED`
* Stack: `STACK_INITIALIZED`, `STACK_ADD_STARTED`, `STACK_ADD_COMPLETED`,
  `STACK_SELECTION_STARTED`, `STACK_INTENT_SELECTED`,
  `STACK_INTENT_COMPOSED`,
  `STACK_SEED_STARTED`, `STACK_SEED_REPAIR`, `STACK_SEED_COMPLETED`,
  `STACK_SEED_ABORTED`, `STACK_RESOLUTION_STARTED`,
  `STACK_RESOLUTION_REPAIR`, `STACK_RESOLUTION_REVIEWED_CANDIDATE_REUSED`,
  and `STACK_RESOLUTION_COMPLETED`

### `Genesis operation mode`

A `Genesis operation mode` is one of `INITIALIZE_STACK`,
`LIST_STACK_PIECES`, `ADD_STACK_PIECES`, `SELECT_STACK`, `SEED_STACK`,
`RESOLVE_STACK`,
`INITIALIZE_PROJECT`, `REVIEW_INITIALIZATION`, `CREATE_PROGRAM`,
`CREATE_IMPLEMENTATION`, `PROGRAM_TO_IMPLEMENTATION`,
`IMPLEMENTATION_TO_PROGRAM`, `RECONCILE_BOTH`, `NO_CHANGE`,
`CONVERT_PROJECT`, `ABORT_CONVERSION`, `MOVE_MODULE`, `REBIND_MODULE`, or
`REMOVE_MODULE`.
The value identifies the public operation or synchronization direction; it
does not prescribe the private helper architecture used to perform it.

### `Program use`

A `Program use` contains `symbol`, the exact visible public symbol; `provider`,
its canonical Program, package, platform, or asset identity; and `source`, a
[Source location].

### `Source location`

A `Source location` contains `line`, the one-based source line or nothing when
the relationship was derived without a single authored line.

### `Program parameter field`

A `Program parameter field` contains `name`, the exact backticked field name,
and `description`, its complete authored bullet text.

### `Program parameter`

A `Program parameter` contains `name`, the exact positional name or nothing
for a destructured object; `description`, its complete authored bullet text;
and `fields`, the ordered list of [Program parameter field] values nested under
that object argument.

### `Program provide`

A `Program provide` contains:

* `name`: the exact public heading
* optional `owner`: the exported class that owns a method
* optional `memberKind`: `constructor`, `instance`, or `static` for a class method
* `kind`: one of `function`, `method`, `class`, `value`, `command`, `component`,
  `document`, `type`, or `library`
* `description`: the complete authored body
* `typeReferences`: the reachable shared type names
* `source`: a [Source location]
* for a function, method, or command only, ordered `parameters` plus the exact
  `behavior` and `returns` text from its three required subsections

### `Projected Program provide`

A `Projected Program provide` contains:

* `id`: the stable identity `@/<Program path without genesis/>#<anchor>`
* `name`, optional `owner`, optional `memberKind`, `kind`, `description`, and
  `source` copied from the [Program provide]
* for a function, method, or command only, `parameters`, `behavior`, and
  `returns` copied from that provide

Optional fields are absent when they do not apply; they are never emitted as
`null` or empty placeholder text.

It does not contain private implementation symbols or a field named
`identity`.

### `Projected Program use`

A `Projected Program use` contains `symbol`, `provider`, and `source` copied
from the [Program use], plus `kind`: `generation` when the
provider begins with `asset:` or is an `@/<file>.md#<anchor>` whose file part
contains no `/`, and otherwise `runtime`.

### `Projected type reference`

A `Projected type reference` contains `name`; `provider`, always
`@/types.md#<anchor of name>`; and its [Source location].

### `Parsed Program`

A `Parsed Program` contains `source`, the normalized complete source;
`programPath`, its canonical project-relative path; `title`; `preamble`;
`boundaryKind`, the explicit or compatibility-inferred public boundary;
`externalConsumers`, the parsed plain-text external-consumer sentence for a
library or `null` when none is declared;
ordered `uses`, `provides`, and `typeReferences`; ordered `diagnostics`; and
`valid`, which is true exactly when diagnostics is empty.

### `Program projection`

A `Program projection` is the deterministic schema-version-3 City record for
one Program file. It contains exactly:

* `schemaVersion`: the number `3`
* `programFile`: the canonical project-relative Program path
* `boundaryKind`: the Program's technology-independent public boundary
* `environment`: the realization's execution-environment identity, or `null`
  when no realization was supplied
* `targetFile`: the explicit realization primary, compatible target-bound
  shorthand, or `null` for an unbound neutral module or shared types
* `targetAdapter`: the installed adapter recognizing `targetFile`, or `null`
  exactly when no target file is present or no installed adapter recognizes it
* `targetKind`: the adapter kind, `types`, or `library`
* `auxiliaryRoot`: the conventional allocation root derived from `targetFile`,
  or `null`
* `sourceHash`: `sha256:` followed by the SHA-256 hash of exact normalized
  Program source
* `title` and `preamble`
* `typeReferences`: ordered [Projected type reference] values
* `provides`: ordered [Projected Program provide] values
* `uses`: ordered [Projected Program use] values
* `diagnostics`: ordered local [Program diagnostic] values

Object keys are canonicalized recursively for byte-stable JSON. The projection
contains no meaning absent from Program and no private implementation symbols.

### `Parse options`

`Parse options` contains optional `programPath`, defaulting to
`genesis/unknown.js.md`, which controls target-kind classification and stable
identities without changing the supplied Program text.

### `Projection request`

A `Projection request` contains `programPath`; either `programSource` or an
already parsed `parsedProgram`; and may contain both when the parsed value came
from exactly that source. It may contain the module's [Ownership manifest] so
the projection records its explicit environment, primary, and installed target
adapter without reading project state.

### `Atomic runner request`

An `Atomic runner request` contains `workspaceRoot`, the disposable candidate
root; `prompt`, the complete trusted synchronizer prompt and delimited
untrusted capsule; `mode`, a [Genesis operation mode]; exact `allowedPaths`; owned
`allowedPathPrefixes`; optional `onEvent` for [Genesis progress record] values;
optional private `artifactDirectory`; optional `persistent`, selecting a
resumable runner session; and optional `sessionId`, selecting the exact prior
session.

### `Atomic runner`

An `Atomic runner` is an operation that accepts an [Atomic runner request], may
write only within its supplied candidate boundary, and returns a
[Synchronizer report]. It never writes the real project directly.

### `Stack command`

A `Stack command` contains `kind`, equal to `prepare`, `develop`, or `verify`;
`label`, its short human-readable identity; `argv`, the ordered non-empty text
values passed directly to a process without a shell; `line`, the one-based line
in `genesis/stack.md`; and, in a composed stack, `component`, equal to the
contributing piece id or `project`. Its deterministic projection omits `line`
and `component`.

### `Stack component`

A `Stack component` contains `id`, its canonical lowercase piece identity;
`source`, the catalog or local proposal identity from which it was first
installed; `seedHash`, the SHA-256 hash of that original piece; ordered
`requires` and `conflicts` piece ids; and the one-based ledger `line` when
parsed from `genesis/stack.md`. The component ledger records provenance and
dependency closure. It does not make the installed contribution immutable.

### `Stack contribution block`

A `Stack contribution block` contains `content`, the normalized Markdown
beneath one component or Project heading, and `line`, the one-based heading
line. Blocks are grouped by `executionEnvironments`, `environment`, `seeding`,
`development`, `commands`, and `context`.

### `Execution environment dependency`

An `Execution environment dependency` contains `environment`, the exact
project-local identity of another declared execution environment, and `mode`,
equal to `in-process`, `transport`, or `build`. It permits that direction only;
it does not choose a protocol or add a Program Uses edge.

### `Execution environment`

An `Execution environment` contains a stable project-local lowercase `id`;
`kind`, such as `browser`, `server`, `command-line`, `worker`, `plugin-host`,
`library-host`, `runtime`, `universal`, `build-tool`, or `embedded`; `owner`, equal to its
sole contributing stack-piece id or `project` when Project or several
components contribute to the same identity; ordered applicable `components`
formed from the deterministic union of those contributions;
ordered [Execution environment dependency] values; free-form ordered
technology `constraints`; and its source location. A compatibility-only
implicit environment additionally has `implicit` true. Runtime input names and
values remain in the separate Environment section. `universal` identifies
platform-neutral implementation that may execute unchanged inside more than
one host. It may depend in-process only on another `universal` environment, so
host-specific implementation cannot enter a browser transitively through a
universal label. A browser may depend on a universal environment in-process,
but never directly or transitively on a server, command, worker, or build-tool
environment in-process.

### `Stack piece summary`

A `Stack piece summary` contains `id`; a concise `description`; ordered
`requires` and `conflicts`; and `sourceHash`, the SHA-256 hash of the bundled
piece Markdown. It contains no project-specific stack state.

### `Stack recipe`

A `Stack recipe` contains a stable lowercase `id`, a concise `description`,
and one or more registered stack-piece ids. A recipe is only a named selection
default; it contributes no Markdown itself. The ordinary deterministic
dependency resolver expands and orders its pieces.

### `Stack intent selection`

A `Stack intent selection` contains `method`, equal to
`registered-default`, `registered-alias`, or `ai-selection`; optional
registered `recipe`; ordered registered `pieces`; ordered canonically named
`unknown` technologies; the complete mechanically requested piece ids; and a
concise `reason`. An AI-produced private selection record has schema version
one and may contain only `recipe`, `pieces`, `unknown`, and `reason`. It has no
authority to compose or edit stack guidance.

### `Stack initialization request`

A `Stack initialization request` contains `projectRoot`, the explicit root
inside a Git worktree; optional `onEvent` receiving [Genesis progress record]
values; and optional `write`, defaulting to true.

### `Stack initialization result`

A `Stack initialization result` contains `status`, `mode`, `summary`,
`applied`, `stackPath`, ordered `changedFiles`, and next-step `guidance`. The
updated result names only `genesis/stack.md`; an unchanged result reports that
the exact empty skeleton already exists.

### `Parsed stack`

A `Parsed stack` contains its path; complete normalized source; `plain`,
legacy `structured`, or `composed` format; exact Provided, Environment,
Seeding, Development, and legacy Decided text; whether Environment was
explicitly supplied; source and Provided hashes; ordered [Execution
environment] and [Stack component] values; contribution maps whose values are
[Stack contribution block] values; ordered [Stack command] values; ordered
[Stack context reference] values; resolved [Stack context file] values; and a
context hash derived from the referenced identities and contents.

Genesis may mechanically replace plain or legacy structured input with the
composed form. It preserves Provided exactly and preserves supplied Project
Environment and Context entries. Installed component facts and application
facts can then improve independently beneath component or Project blocks while
the ledger retains seed provenance. Atomic module agents never mutate stack
context themselves.

### `Stack add request`

A `Stack add request` contains `projectRoot`, the explicit project root inside
a Git worktree; `pieces`, one or more canonical piece ids; optional `onEvent`
receiving [Genesis progress record] values; and optional `write`, defaulting to
true.

### `Stack add result`

A `Stack add result` contains `status`, `mode`, `summary`, `applied`, ordered
`requested` and installed `components`, plus ordered `changedFiles`. A
deterministic known-piece result additionally contains `added`,
`dependenciesAdded` and `alreadyPresent`. An unknown piece produces a
diagnostic instead of a result.

### `Stack seeding request`

A `Stack seeding request` contains `projectRoot`, the explicit project root
inside a Git worktree; optional `pieces`, defaulting to an empty list so the
existing stack itself is strengthened; optional `onEvent` receiving [Genesis
progress record] values; optional `runner`, defaulting to the isolated
persistent Codex runner; optional `resume`, defaulting to false; optional
`abort`, defaulting to false; and optional `write`, defaulting to true. A
resumed or aborted request contains no piece ids, and `resume` and `abort`
cannot both be true.

### `Stack seeding result`

A `Stack seeding result` contains `status`, `mode`, `summary`, `applied`,
ordered `requested`, installed `components`, locally `discovered` piece ids,
private `contributionProposals`, the private validated `candidateStack`,
ordered `changedFiles`, `runId`, `runDirectory`, and the final [Synchronizer
report]. The private run retains the full research evidence even when the stack
itself is installed. An aborted result instead identifies the discarded run,
reports no installation, and contains an empty `changedFiles` list.

### `Stack resolution request`

A `Stack resolution request` contains `projectRoot`, the explicit project root
inside a Git worktree; optional `onEvent` receiving [Genesis progress record]
values; optional `runner`, defaulting to the isolated Codex runner; and
optional `write`, defaulting to true.

### `Stack resolution result`

A `Stack resolution result` contains `status`, `mode`, `applied`, ordered
`changedFiles`, and candidate `diff`. An intent-first result contains [Stack
intent selection] and its mechanical [Stack add result] or [Stack seeding
result]. A curation result instead contains the resolved [Parsed stack] and
[Synchronizer report], and identifies the preserved private candidate when it
was not installed. That validated private candidate is the exact pending
reviewed resolution: a later writing request revalidates its input, Git,
contract, and content identities and installs it without another AI turn. A
successful installed result changes only
`genesis/stack.md` and, when stale, [Stack projection].

### `Stack context reference`

A `Stack context reference` contains its unique human-readable `label`, exact
canonical project-root `path`, and one-based source `line`. It is declared
under a component or Project block in `## Context`, or under legacy
`### Context`, and selects one file explicitly without inferring anything from
physical proximity.

### `Stack context file`

A `Stack context file` contains the reference `label`, exact project-relative
`path`, complete UTF-8 `source`, and its `sourceHash`. It is read-only untrusted
realization context. It does not itself define Program behavior, a provided
symbol, a type, or a Uses edge.

### `Stack projection`

A `Stack projection` contains `schemaVersion`, equal to `3`; `stackPath`, equal
to `genesis/stack.md`; the stack `sourceHash` and `providedHash`; ordered
projected [Stack command] values; and ordered [Execution environment] values
with their structural identities, kinds, applicable components, permitted
dependencies, constraints, and source locations. A composed stack additionally
contains ordered components with `id`, `source`, `seedHash`, `requires`,
`conflicts`, and the source line of each contributed section. It contains no
command or technology decision absent from `genesis/stack.md`, no runtime
Environment values or Context contents, and no copied secret or inferred
meaning.

### `Initialization verifier`

An `Initialization verifier` is an operation that receives a disposable copy
of the durable candidate, its [Parsed stack], and an
optional progress operation. It verifies the complete initial application
without changing the real project and returns an ordered list of verification
records. The default verifier copies the candidate, executes only its declared
`prepare` and `verify` argv without a shell, and never interprets the chosen
technology. Each record contains `kind`, `label`, `argv`, status, and bounded
output evidence.

### `Initialization request`

An `Initialization request` contains `projectRoot`, the explicit new-project
root inside a Git worktree; optional `abort`, defaulting to false; optional
`initializerRunner`, an [Atomic runner] used only for native project
construction and defaulting to `runner`; optional `reviewerRunner`, an
independent [Atomic runner] used only for read-only construction conformance
review and defaulting to `runner`; optional `runner`, the common [Atomic runner]
used for whole-project assimilation and as the fallback for either specialized
runner; optional `verifier`, an [Initialization verifier]; optional `onEvent`
receiving [Genesis progress record] values; optional `resume`, defaulting to
false; and optional `write`, defaulting to true. When all runners are omitted,
every AI phase uses the isolated Codex runner.

### `Initialization result`

Every `Initialization result` contains `status`, `mode`, `summary`, `applied`,
`changedFiles`, and its private `runId`. A successful result also contains
`stackPath`; ordered `programFiles`, `implementationFiles`, and
`retainedFiles`; the complete candidate `diff`; the construction and
independent-review [Synchronizer report] values; the assimilation result;
ordered native `verification` records; and ordered
`assimilationVerification` records. A blocked result preserves the private run
and identifies its directory, candidate workspace, resume command, and abort
command; a thrown initialization failure carries the same recovery details.
An aborted result identifies the discarded run and contains no changed file.
`implementationFiles` is derived from explicit realization inventories after
assimilation. Native source not claimed by a reviewed realization appears in
`retainedFiles`, whether or not its suffix resembles a programming language.

### `Source exported-symbol evidence`

A `Source exported-symbol evidence` contains `name`, the exact implementation
export; `kind`; ordered distinct `productionConsumers`; ordered distinct
`testConsumers`; and `externallyInvoked`, true when the export crosses an
external package or process boundary or the developer explicitly imports that
file as a new public module.

### `Source target-boundary evidence`

A `Source target-boundary evidence` contains `externallyInvoked`; optional
`manifestPath` and `matchedTarget`; and optional `reason` describing the
entrypoint, component, document, descriptor, package-manifest, or explicit
developer-declared single-file module boundary.

### `Source surface evidence`

A `Source surface evidence` contains:

* `complete`: whether the selected implementation's surface, exact consumers,
  and boundary could be analyzed without material ambiguity; an unresolved
  non-literal load in another source module is owned by that module and does
  not make every possible target incomplete
* `diagnostics`: ordered records explaining every incomplete or ambiguous item
* `entrypoint`: the mechanically observed executable entrypoint, or no value
* `exports`: ordered [Source exported-symbol evidence] values
* `targetBoundary`: the [Source target-boundary evidence] for the implementation

It never silently presents partial consumer evidence as complete.

### `Synchronization request`

A `Synchronization request` contains `projectRoot`, the explicit Git worktree
subtree that owns `genesis/`; `inputPath`, one Program or implementation path
inside that root; optional `operation`, one of `sync`, `import`, or `compile`
defaulting to `sync`; optional `base`, an explicit Git revision that bypasses
accepted private state; optional ordered `compilationHints`, containing concise
non-empty realization evidence known by the caller and defaulting to an empty
list; optional `dependencyChanged` defaulting to false;
optional `runner`, an [Atomic runner] replacing the pinned default; optional
`onEvent` receiving [Genesis progress record] values; and optional `write`
defaulting to true.

### `Module pair`

A `Module pair` contains absolute `projectRoot`; `programPath`;
`implementationPath`; and `target`, whose `extension`, `kind`, and prompt
identify the supported translator.

### `Discovery record`

A `Discovery record` contains `type` equal to `genesis.discovery`, stable
`code`, readable `message`, and structured `details`. Records appear in the
order Genesis established the input, counterpart, target, baseline, changes,
owned auxiliaries, context, and selected mode.

### `Synchronizer report`

A `Synchronizer report` contains `status`, one of `updated`, `unchanged`, or
`blocked`; the selected `mode`; `summary`; and ordered text lists named
`programChanges`, `implementationChanges`,
`preservedImplementationDetails`, `sharedDefinitionProposals`, `diagnostics`,
`verificationPerformed`, and `verificationStillRequired`.

### `Synchronization result`

A `Synchronization result` contains `status`; selected `mode`; resolved
`pair`; `baselineKind`; optional `baseCommit`; Git and accepted-state change
summaries; ordered `discovery`; candidate `diff`; `changedFiles`; `applied`;
`checkpointed`; optional `checkpoint`; and the [Synchronizer report]. A blocked
result caused by missing technology context may additionally contain
`stackResolution` and rerun `guidance`: its selected module remains unchanged,
but a writing operation may have centrally enriched `genesis/stack.md`. A
dry-run result changes no real project file.

### `Changed synchronization request`

A `Changed synchronization request` contains `projectRoot`; optional `base`;
optional `runner`; optional `onEvent` receiving [Genesis progress record]
values; and optional `write` defaulting to true.

### `Changed synchronization result`

A `Changed synchronization result` contains overall `status`; optional
`baseCommit`; ordered `results` of [Synchronization result] values; and ordered
`skippedPaths` that were changed but neither a supported pair nor a dependency
of one.

### `Conversion request`

A `Conversion request` contains `projectRoot`; optional project-relative
`paths`, whose directories are adoption scopes and files are sparse
architectural anchors and which default to the whole project; optional `abort`, defaulting to
false; optional ordered `compilationHints`, following the bounded
[Synchronization request] hint contract and defaulting to an empty list;
optional `write`, defaulting to false; optional `resume`, defaulting to false;
optional `runner`, an [Atomic runner]; and optional `onEvent` receiving
[Genesis progress record] values. Hints are accepted only when a reviewed plan
is created, identify realization evidence such as a recent native generator
action, and never become Program authority. Abort and resume are mutually
exclusive and accept no paths or replacement hints. Resume is itself a writing
operation because it may recognize or install journaled work; it does not
require a redundant `write` value and cannot be combined with a dry run.

### `Conversion inventory`

A `Conversion inventory` contains ordered lists of:

* `completeModules` and `partialModules`, identifying Genesis modules and the
  reason any module is incomplete
* `ownedPrimaries` and `ownedAuxiliaries`, identifying each implementation
  path and its owning Genesis module
* `supportedUnowned`, identifying implementation paths eligible to become
  Program primaries and whether each is inside the selected scope
* `unsupportedProduction`, identifying source-like implementation that cannot
  be a primary in this Genesis release and has not yet been deliberately owned
  or retained
* `unclassified`, identifying meaningful paths for which conversion has no
  reviewed disposition
* `finalArtifacts`, identifying deliberately retained paths and why they are
  not managed
* `tests`, identifying test paths, target support, and scope membership
* `generatedOrIgnored`, identifying paths excluded from assimilation
* `missingOwnedFiles`, `ownershipConflicts`, and
  `orphanedGenesisModules`, identifying unsafe or inconsistent project state
* `anchoredPrograms`, identifying a selected Program or exact implementation
  counterpart through `selectedPath`, its Program source hash, validity, public
  Boundary, complete public Uses and Provides, optional target-bound primary, whether reviewed
  ownership already establishes it, and whether semantic planning is required;
  explicitly selecting both a target-bound Program and its exact counterpart
  retains the existing deterministic pair-repair path
* `unestablishedPrograms`, identifying every other non-test Program without
  accepted realization metadata through its exact source hash, validity and
  diagnostics, title, Boundary, complete public Uses and Provides, optional target-bound
  primary and target adapter, and whether that primary currently exists; when
  a reviewed related closure selects one of these identities, it is as
  authoritative as a direct Program anchor

It also retains deterministic metadata paths needed to establish the conversion
input without treating them as implementation modules.

### `Conversion module proposal`

A `Conversion module proposal` contains:

* `genesisFile`, the proposed neutral readable module identity; new proposals
  never encode a target suffix in this path
* `environment`, the exact declared [Execution environment] identity in which
  the realization operates
* `publicBoundary`, one of `library`, `command`, `component`, `service`,
  `plugin`, or `document`; the proposal represents exactly that boundary kind,
  so a symbol justified by `transport-server` evidence belongs to a `service`
  proposal rather than being folded into a registering `plugin`; a callable
  justified by public `route` evidence is likewise a service operation, while
  routed components and documents retain their matching boundary kinds
* `primary`, its exact explicit implementation primary, whose installed target
  adapter is inferred independently of the Program filename
* `files`, assigning every assimilated source to one exact target and the role
  `primary` or `auxiliary`; a private target normally uses the conventional
  auxiliary directory, while an evidence-backed fixed-path auxiliary keeps
  identical source and target paths
* `publicSymbols`, the smallest reviewed public function, class, value,
  command, component, or document surface and the reason and structured
  [Boundary evidence] proving each symbol is genuinely public; for a Vue
  primary, direct imports of the realization's `default` export consume the
  module's one meaningfully named component Program symbol; each otherwise
  internal public symbol needs two direct Program consumers, except that an
  explicitly stack-declared indivisible module containing only generated
  structured values may have two consumers across the module while every
  value still has at least one direct consumer; production-consumer evidence
  for an authoritative existing Program must match a Uses entry already
  present in that frozen Program, because conversion cannot silently invent a
  public dependency on its behalf; an identity-mapped JavaScript or MJS check
  compares only deterministically public implementation exports with symbols
  justified by package, framework-entry, or direct production-consumer
  evidence, plus library symbols explicitly declared as exports by a reviewed
  stack decision, while route- and transport-backed service operations require
  no artificial same-named provider export; the explicitly approved generated
  structured-value bundle still compares every declared value with its exact
  implementation export
* `boundary`, equal to `external` or `shared`, and ordered [Boundary evidence]
  establishing that module classification
* `implementationChanges`, concrete behavior-preserving implementation edits
  required by the proposed boundary; preserving an identity mapping is not a
  change and leaves this list empty; a mechanically known unused-binding repair
  remains unfulfilled until conversion re-analyzes the aligned candidate and no
  longer finds that binding
* `testMigrations`, tests that must stop depending on private implementation
* `reason`, explaining why this is the appropriate public module boundary
* for any existing unestablished Program selected directly or as part of the
  related closure,
  `programDisposition` equal to `preserve` and `programSourceHash` equal to its
  frozen source hash; Genesis adds these fields deterministically after
  proposal validation

### `Conversion scope`

A `Conversion scope` contains `path`, the normalized project-relative file or
directory selected for adoption, and `directory`, true exactly when that path
was a directory when the plan was created. A directory selects its subtree; a
file is a sparse anchor whose evidence-backed related closure may extend
elsewhere. Scope order is deterministic by `path`.

### `Conversion anchor expansion`

A `Conversion anchor expansion` contains `path`; `anchor`, one exact selected
file anchor; `disposition`, equal to `owned-implementation`,
`test-migration`, `final-artifact`, or `retained-evidence`; and one or more
ordered [Conversion anchor evidence] records. Owned implementation, migrated
tests, and final-artifact decisions must have exactly one matching expansion
record when they lie outside the exact file selection. Retained evidence
documents a related manifest, lock, route record, migration, test, or other
direct project input without making it owned implementation or a write.
Expansion disposition records planning provenance only; ownership continues
to use exactly `primary` and `auxiliary`, never a permanent generated role.

### `Conversion anchor evidence`

A `Conversion anchor evidence` contains `kind`, equal to `source-edge`,
`program-contract`, `stack-guidance`, `compilation-hint`, or
`project-record`; `source`, the exact inspected path or ordered `hint:<number>`
identity; and `reason`. Source-edge evidence must match the deterministic
source graph and names the other direct endpoint exactly as that graph resolves
it; it cannot substitute a private file behind an imported package entrypoint.
When the claimed edge is absent, the diagnostic includes the actual edges
adjacent to the expansion path. Program-contract evidence must name the
selected Program anchor.
Stack guidance must be an explicitly selected stack/context path. Compilation
hints must identify an actual frozen hint. Other project records must have
been inspected.

### `Unrelated conversion path`

An `Unrelated conversion path` contains `path`, one Git-visible working-tree
change reviewed during file-anchor planning, and `reason`, explaining why it
has no evidence-backed relationship to the selected adoption event. It is
frozen as an input and is not written by that plan, with one narrow shared-type
exception: while drafting a new non-preserved Program, Genesis may append a
brand-new type that draft itself references to an otherwise unrelated
`genesis/types.md`. In that case every pre-existing byte of semantic type
content remains unchanged: the title, preamble, Uses, existing definitions,
and their order are frozen, and new definitions follow the complete existing
list. A Program identified through an exact implementation counterpart is
instead classified by its anchored module proposal and `program-contract`
evidence.

### `Conversion plan`

A `Conversion plan` contains:

* `schemaVersion` and content-derived `planId`
* `status`, equal to `planned`, `blocked`, or `converged`
* `base`, containing the exact Git branch, commit, and project subtree
* `inputHash` and ordered `inputStates` covering every inspected conversion
  input
* normalized adoption `scopes`, as ordered [Conversion scope] values;
  `fileAnchors`; and the frozen `workingTreeChanges`
* ordered `anchorExpansion` [Conversion anchor expansion] values and
  `unrelatedChangedPaths` [Unrelated conversion path] values
* deterministic `anchorDiagnostics`
* the [Conversion inventory]
* the deterministic source dependency and boundary graph
* ordered `deterministicActions` for incomplete existing modules
* an optional semantic proposal containing ordered
  [Conversion module proposal] values, final-artifact decisions, and
  diagnostics
* every proposed `outsideScopeWrite`
* the semantic planner's summarized report when it was invoked

`blocked` means deterministic discovery or a semantic proposal contains a
blocking diagnostic. `converged` means there is no blocking diagnostic, no
deterministic repair action, and no semantic planning requirement. Every other
valid plan is `planned`, including a fully understood partial module that needs
only deterministic ownership or projection repair; such a plan invokes no AI
but is not yet converged.

The exact plan is persisted below worktree-private Git metadata. Changing its
reviewed content changes its `planId`. A final artifact cannot be a production
dependency imported by a planned module, regardless of its suffix; such a file
must instead be owned privately or included through a justified shared Program
module whose primary has an installed target adapter. New semantic proposals
use schema version three and neutral Program identities except when preserving
the exact identity of a supplied Program anchor. Preserved schema-version-one
and schema-version-two proposals are readable migration input only when no
evidence-backed file-anchor expansion is needed: Genesis supplies the
compatibility `project` environment and infers its public boundary where
required, and never emits either older version. When a proposed
consumer and provider inhabit environments joined through `transport`, their
module proposals carry matching `transport-client` and `transport-server`
[Boundary evidence] with one exact resource identity and the corresponding
used and provided symbols. The resource remains realization metadata rather
than Program text.

### `Conversion result`

A `Conversion result` contains `status`, equal to `completed`, `blocked`,
`aborted`, or `replan-required`;
the consumed `planId`; ordered per-action `results`; completed verification
evidence; final convergence counts and input identity; and a summarized private
journal containing its status and completed action identities. A blocked result
identifies the action that could not produce an acceptable candidate without
installing that candidate. Rejected or interrupted AI actions retain a private
candidate directory, accumulated diagnostics, attempt count, and resumable
runner-session identity until the action succeeds or the conversion is
explicitly abandoned. `replan-required` means an action identified missing
project-wide technology context, Genesis centrally enriched
`genesis/stack.md`, and the reviewed plan must be rebuilt rather than silently
changing architecture during application. An aborted result identifies the
discarded private plan and run and contains no project changed paths. A
completed journal whose plan identity differs from the current untouched plan
does not prevent that current plan from being aborted.

### `Boundary evidence`

A `Boundary evidence` contains `kind`, one of `package-export`, `command`,
`framework-entry`, `route`, `document`, `component`, `production-consumers`,
`program-contract`, `transport-client`, `transport-server`, or
`explicit-decision`; `source`, the
exact project path, transport resource, or reviewed decision identity
supporting it; optional `resource`, used only by `route` evidence to name the
exact public route realized by that evidence; optional `symbols`, the exact
provided symbols it justifies or, for `transport-client`, the exact local used
symbols it binds; and `reason`, a concise explanation. Route evidence that
binds one Program module's route navigation to another Program module contains
both `resource` and the provided symbol. A transport-client and
transport-server pair uses the same `source` identity and names the
corresponding consumer and provider symbols. Program-contract evidence names
an exact authoritative existing Program file and only symbols it already
provides. The Program may be the direct anchor or an unestablished related
contract discovered elsewhere in the project. Test imports are never boundary
evidence. A callable's optional trailing `()` is Markdown presentation rather
than part of its evidence identity, so `createServer` and `createServer()`
identify the same provided callable while otherwise distinct names remain
distinct. For a Vue component, `production-consumers` evidence retains the
source graph's exact `default` import name while identifying the component's
one meaningful Program symbol; component and Program evidence retain that
meaningful name rather than `default`.

### `Module move request`

A `Module move request` contains `projectRoot`, `inputPath`,
`destinationProgramPath`, which may be a neutral or target-bound Program
identity, and optional `write`, defaulting to true.

### `Module rebind request`

A `Module rebind request` contains `projectRoot`; optional `inputPath`;
optional exact `targetPath`; optional declared `environment`; optional
`runner`; optional `onEvent` receiving [Genesis progress record] values;
optional `write`, `resume`, and `abort`, each defaulting to false. A new
proposal or matching writing request requires `inputPath` and `targetPath`.
Resume and abort accept neither architecture value. Resume, abort, and write
are mutually exclusive.

### `Module rebind proposal`

A `Module rebind proposal` contains a content-derived `proposalId`; the stable
`programFile`; `publicBoundary`; `current` and `requested` realization
summaries containing environment, primary, auxiliaries, and target adapter;
ordered `programConsumers`, `implementationConsumers`, `nativeManifests`,
`compatibilityFacades`, and `verificationContracts`; ordered `createdFiles`,
`changedFiles`, `retainedFiles`, and `eventualRemovalCandidates`; the complete
candidate `diff`; and ordered stack-command `verification` evidence. It is
validated private evidence, not a second authoritative realization.

### `Module rebind result`

A `Module rebind result` contains `status`, equal to `planned`, `updated`,
`blocked`, or `aborted`; `mode`, equal to `REBIND_MODULE`; readable `summary`;
`applied`; private `runId`, `runDirectory`, and candidate `workspaceRoot` when
retained; and an optional [Module rebind proposal]. A blocked or failed result
also identifies exact resume and abort commands. A completed writing result
retains its proposal evidence privately but clears the active-run pointer.

### `Module removal request`

A `Module removal request` contains `projectRoot`, `inputPath`, and optional
`write`, defaulting to false.

### `Module lifecycle result`

A `Module lifecycle result` contains `status`, `mode`, `summary`, `applied`,
the resolved source and optional destination module, and ordered `movedFiles`,
`changedFiles`, and `deletedFiles`. A preview contains the same complete path
sets with `applied` false.

### `Status request`

A `Status request` contains `projectRoot`, `inputPath`, and optional `base`.

### `Status result`

A `Status result` contains `status`, equal to `synchronized` or `pending`;
`reconciled`; selected `mode`; resolved `pair`; baseline and checkpoint data;
Git and accepted-state changes; and ordered `discovery`. It contains no
candidate or filesystem mutation.

### `Realization inspection request`

A `Realization inspection request` contains `projectRoot` and `inputPath`,
which may identify a Program module, owned primary, or owned auxiliary.

### `Realization inspection result`

A `Realization inspection result` contains `status`, equal to `resolved`;
`selectedPath`; `role`, equal to `program`, `primary`, or `auxiliary`;
`programFile`; the complete selected [Execution environment]; `primary`;
ordered `auxiliaries`; `targetAdapter`; `realizationPath`;
`realizationSchemaVersion`; `implicit`; and the validated authoritative
[Ownership manifest] when materialized. It is read-only generated information,
not a second realization authority.

### `Program check request`

A `Program check request` contains `projectRoot`, the explicit root whose
`genesis/` tree and `.genesis/index/` projection tree are checked, and optional
`realized`, defaulting to false. When true, every non-type Program module in the
whole public project must have a valid realization and existing owned
implementation.

### `Ownership file`

An `Ownership file` contains an exact normalized project-relative `path` and a
`role`, equal to `primary` or `auxiliary`. The path is always interpreted as a
literal filename, never as a glob or pattern. Canonical framework filename
syntax such as the dynamic-route segment `[bookId]` is therefore valid; path
normalization, traversal, symbolic-link, and managed-tree protections still
apply.

### `Ownership manifest`

An `Ownership manifest` is the authoritative realization binding stored in the
existing `.genesis/ownership/` tree. It contains `schemaVersion`, equal to `3`
for every new or rewritten manifest and possibly `1` or `2` only when reading
legacy state; `programFile`, the stable Program module path; `environment`, a
stable lowercase project-local execution-environment identity; an optional
`boundary`, equal to `external` or `shared`; ordered `boundaryEvidence` in
versions `2` and `3`, required when `boundary` is present; and ordered `files` of
[Ownership file] values.
`external` records a reviewed process, package, framework, component, document,
deployment, or comparable independently entered boundary. `shared` records a
module intentionally consumed by several production Program modules.
Version-one and version-two manifests remain readable for deterministic
migration. Their target-bound `genesisFile` and mechanical primary normalize to
the version-three Program path, explicit primary, and default `project`
environment. A legacy bare boundary requires reviewed evidence before it can be
rewritten.

It contains exactly one explicit primary; a neutral Program path never implies
that primary. Each auxiliary is an exact precious managed implementation path.
New auxiliaries normally use the primary's conventional auxiliary directory;
an evidence-backed framework-fixed auxiliary may remain elsewhere without an
additional flag. Retained native manifests, structured data, assets, secrets,
runtime state, and deterministic build output are not made precious auxiliaries
merely because they are near a module. During conversion, the reviewed ordered
file list is complete and does not implicitly claim other files below the
conventional auxiliary directory.

### `Realization index`

A `Realization index` is the derived, non-authoritative JSON object written to
`.genesis/index/realizations.json`. It contains `schemaVersion`, equal to `1`;
ordered `modules`; and ordered `files`.

Each module record contains exactly `programFile`, `environment`, `primary`,
ordered `auxiliaries`, `targetAdapter`, `realizationPath`, and `implicit`.
`targetAdapter` may be null only when no installed adapter recognizes retained
binding state; `implicit` is true only for target-bound compatibility
shorthand. Module records are ordered by `programFile`.

Each file record contains exactly `path`, `programFile`, and `role`, where
`role` is `primary` or `auxiliary`. File records are ordered by `path`, then
`programFile`, then `role`. The index contains no behavior, hashes, inferred
ownership, or architecture absent from [Ownership manifest] values. It may be
discarded and regenerated byte-identically.

### `Program file check`

A `Program file check` contains `programPath`; ordered structural and graph
`diagnostics`; `projectionPath`; `projectionCurrent`; `projectionUpdated`;
`ownershipPath`, null only for shared semantic types; `ownership`, a matching
[Ownership manifest] or null; public Uses; and implicit type references. Each
projected provide additionally contains `productionConsumers`, the sorted
distinct production Program paths; `testConsumers`, the sorted distinct
Program-test paths; and `externallyInvoked`, true when Program declares a
semantic entry boundary (a command, service, public document, externally
loaded plugin, browser-addressed component, or library with a parsed external
consumer declaration) or when realized package, framework, route, document,
component, or ownership evidence proves an external entry. The field is named
`externallyInvoked`, not `externalBoundary`.

### `Program check result`

A `Program check result` contains `status`, equal to `ok` when Program and every
present stack or ownership artifact are valid and, when requested, realization
is complete, and otherwise `invalid`; `program`, equal to `ok` or `invalid` for
semantic Program validity; `realization`, equal to `complete`, `incomplete`, or
`invalid`; ordered `unboundModules`; `stack`,
containing the stack path, format, Provided hash, source hash, projected
[Stack command] values, the context hash, resolved Context-file labels, paths,
and source hashes, and stack-projection status or null when no stack exists or
the stack could not be read; ordered `files` of [Program file check];
project-wide stack and ownership `diagnostics`; `realizationIndex`, containing
the path, current-state flag, and update flag for the deterministic aggregate
Program-to-file and file-to-Program lookup, or null when no authoritative
realization exists; and ordered
`removedProjectionPaths` for orphaned generated projections removed during the
check.

### `Vibe64 package descriptor`

A `Vibe64 package descriptor` contains exactly:

* `packageVersion`: `1`
* `packageId`: `genesis-compiler`
* `version`: `0.1.0`
* `kind`: `runtime`
* `description`: exactly `Owns Program parsing, projection, Git-aware
  synchronization and conversion, and the standalone genesis CLI.`
* `dependsOn`: an empty list
* `capabilities`: an object whose `provides` is the one-item list
  `library.genesis` and whose `requires` is an empty list
* `runtime`: an object whose `server` and `client` each contain an empty
  `providers` list
* `metadata`: an object containing:
  * `apiSummary`: an object containing:
    * `surfaces`: in order:
      * an object containing `subpath` equal to `.` and `summary` exactly
        `Exposes extraction-ready Program parsing, indexing, synchronization, and conversion APIs.`
      * an object containing `subpath` equal to `./cli` and `summary` exactly
        `Exposes the standalone Genesis command-line entrypoint.`
    * `containerTokens`: an object whose `server` and `client` are empty lists
  * `jskit`: an object whose `scaffoldShape` is `library-v1`, whose
    `scaffoldMode` is `manual`, and whose `lane` is `default`
* `mutations`: an object containing:
  * `dependencies`: an object whose `runtime` maps `@babel/parser` to
    `^7.29.3`, `@vue/compiler-dom` to `^3.5.34`, and `@vue/compiler-sfc` to
    `^3.5.34`, and whose `dev` is empty
  * `packageJson`: an object containing an empty `scripts` object
  * `procfile`: an empty object
  * `files`: an empty list
  * `text`: an empty list

No synonymous legacy descriptor fields are present.
