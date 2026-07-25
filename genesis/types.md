# Genesis public types

Shared complex values crossing Genesis's public module boundaries.

## Uses

- Nothing outside this file.

## Provides

### `Program diagnostic`

A `Program diagnostic` contains `code`, its stable machine-readable identifier;
`message`, its readable explanation; `line`, the one-based Program line when
known; and optional `details` containing structured evidence. Diagnostic codes
and details are data, not instructions.

### `Program use`

A `Program use` contains `symbol`, the exact visible public symbol; `provider`,
its canonical Program, package, platform, or asset identity; optional
`description`; and `source`, a [Source location].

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

A `Projected Program use` contains `symbol`, `provider`, optional `description`,
and `source` copied from the [Program use], plus `kind`: `generation` when the
provider begins with `asset:` or is an `@/<file>.md#<anchor>` whose file part
contains no `/`, and otherwise `runtime`.

The optional `description` is absent when Uses supplies no description; it is
never emitted as empty text.

### `Projected type reference`

A `Projected type reference` contains `name`; `provider`, always
`@/types.md#<anchor of name>`; and its [Source location].

### `Parsed Program`

A `Parsed Program` contains `source`, the normalized complete source;
`programPath`, its canonical project-relative path; `title`; `preamble`;
ordered `uses`, `provides`, and `typeReferences`; ordered `diagnostics`; and
`valid`, which is true exactly when diagnostics is empty.

### `Program projection`

A `Program projection` is the deterministic schema-version-2 City record for
one Program file. It contains exactly:

* `schemaVersion`: the number `2`
* `programFile`: the canonical project-relative Program path
* `targetFile`: the path obtained by removing `genesis/` and the final `.md`, or
  `null` for a shared type or Program-library file
* `targetKind`: the inferred target kind, `types`, or `library`
* `auxiliaryRoot`: the target path without its final extension and with a final
  `/`, or `null` when there is no target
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
from exactly that source.

### `Atomic runner request`

An `Atomic runner request` contains `workspaceRoot`, the disposable candidate
root; `prompt`, the complete trusted synchronizer prompt and delimited
untrusted capsule; `mode`; exact `allowedPaths`; owned
`allowedPathPrefixes`; optional `onEvent` for progress records; optional
private `artifactDirectory`; optional `persistent`, selecting a resumable
runner session; and optional `sessionId`, selecting the exact prior session.

### `Atomic runner`

An `Atomic runner` is an operation that accepts an [Atomic runner request], may
write only within its supplied candidate boundary, and returns a
[Synchronizer report]. It never writes the real project directly.

### `Stack command`

A `Stack command` contains `kind`, equal to `prepare`, `develop`, or `verify`;
`label`, its short human-readable identity; `argv`, the ordered non-empty text
values passed directly to a process without a shell; and `line`, the one-based
line in `genesis/stack.md`. Its deterministic projection omits `line`.

### `Parsed stack`

A `Parsed stack` contains its path, complete normalized source, `plain` or
`structured` format, the exact Provided text, the exact Environment text and
whether that peer section was explicitly supplied, the Decided text, source
and Provided hashes, ordered [Stack command] values, ordered
[Stack context reference] values, resolved [Stack context file] values, and a
context hash derived from the referenced identities and contents. Environment
is generation context from `genesis/stack.md`; it is never copied into [Stack
projection].

Genesis may centrally replace plain stack input with this structured form or
enrich Decided after a `STACK_CONTEXT_INCOMPLETE` diagnostic. It preserves
Provided exactly, preserves supplied Environment entries while allowing new
declarations, and preserves supplied Context references. Atomic module agents
never mutate stack context themselves.

### `Stack resolution request`

A `Stack resolution request` contains `projectRoot`, the explicit project root
inside a Git worktree; optional `onEvent`; optional `runner`, defaulting to the
isolated Codex runner; and optional `write`, defaulting to true.

### `Stack resolution result`

A `Stack resolution result` contains `status`, `applied`, the resolved [Parsed
stack], ordered `changedFiles`, and the candidate `diff`. It contains the
[Synchronizer report] when a curator was invoked and identifies the preserved
private candidate when the result was not installed. A successful installed
result changes only `genesis/stack.md` and, when stale, [Stack projection].

### `Stack context reference`

A `Stack context reference` contains its unique human-readable `label`, exact
canonical project-root `path`, and one-based source `line`. It is declared
under `### Context` in `genesis/stack.md` and selects one file explicitly
without inferring anything from physical proximity.

### `Stack context file`

A `Stack context file` contains the reference `label`, exact project-relative
`path`, complete UTF-8 `source`, and its `sourceHash`. It is read-only untrusted
realization context. It does not itself define Program behavior, a provided
symbol, a type, or a Uses edge.

### `Stack projection`

A `Stack projection` contains `schemaVersion`, equal to `1`; `stackPath`,
equal to `genesis/stack.md`; the stack `sourceHash` and `providedHash`; and the
ordered projected [Stack command] values. It contains no command or technology
decision absent from `genesis/stack.md`, no Environment content, and no copied
Stack context contents or hashes.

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
runner; optional `verifier`, an [Initialization verifier]; optional `onEvent`;
optional `resume`, defaulting to false; and optional `write`, defaulting to
true. When all runners are omitted, every AI phase uses the isolated Codex
runner.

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

* `complete`: whether every possible consumer and boundary could be analyzed
  without material ambiguity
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
accepted private state; optional `dependencyChanged` defaulting to false;
optional `runner`, an [Atomic runner] replacing the pinned default; optional
`onEvent`; and optional `write` defaulting to true.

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
optional `runner`; optional `onEvent`; and optional `write` defaulting to true.

### `Changed synchronization result`

A `Changed synchronization result` contains overall `status`; optional
`baseCommit`; ordered `results` of [Synchronization result] values; and ordered
`skippedPaths` that were changed but neither a supported pair nor a dependency
of one.

### `Conversion request`

A `Conversion request` contains `projectRoot`; optional project-relative
`paths`, defaulting to the whole project; optional `write`, defaulting to
false; optional `resume`, defaulting to false; optional `runner`, an
[Atomic runner]; and optional `onEvent`.

### `Conversion inventory`

A `Conversion inventory` contains ordered lists of:

* `completeModules` and `partialModules`, identifying Genesis modules and the
  reason any module is incomplete
* `ownedPrimaries` and `ownedAuxiliaries`, identifying each implementation
  path and its owning Genesis module
* `supportedUnowned`, identifying implementation paths still requiring
  assimilation and whether each is inside the selected scope
* `finalArtifacts`, identifying retained unsupported or explicitly exempt
  paths and why they are not managed
* `tests`, identifying test paths, target support, and scope membership
* `generatedOrIgnored`, identifying paths excluded from assimilation
* `missingOwnedFiles`, `ownershipConflicts`, and
  `orphanedGenesisModules`, identifying unsafe or inconsistent project state

It also retains deterministic metadata paths needed to establish the conversion
input without treating them as implementation modules.

### `Conversion module proposal`

A `Conversion module proposal` contains:

* `genesisFile`, the proposed readable module
* `primary`, its exact mechanical implementation counterpart
* `files`, assigning every assimilated source to one exact target and the role
  `primary` or `auxiliary`; a private target normally uses the conventional
  auxiliary directory, while an evidence-backed fixed-path auxiliary keeps
  identical source and target paths
* `publicSymbols`, the smallest reviewed public callable or value surface and
  the reason each symbol is genuinely public
* `implementationChanges`, concrete behavior-preserving implementation edits
  required by the proposed boundary; preserving an identity mapping is not a
  change and leaves this list empty
* `testMigrations`, tests that must stop depending on private implementation
* `reason`, explaining why this is the appropriate public module boundary

### `Conversion plan`

A `Conversion plan` contains:

* `schemaVersion` and content-derived `planId`
* `status`, equal to `planned`, `blocked`, or `converged`
* `base`, containing the exact Git branch, commit, and project subtree
* `inputHash` and ordered `inputStates` covering every inspected conversion
  input
* normalized adoption `scopes`
* the [Conversion inventory]
* the deterministic source dependency and boundary graph
* ordered `deterministicActions` for incomplete existing modules
* an optional semantic proposal containing ordered
  [Conversion module proposal] values, final-artifact decisions, and
  diagnostics
* every proposed `outsideScopeWrite`
* the semantic planner's summarized report when it was invoked

The exact plan is persisted below worktree-private Git metadata. Changing its
reviewed content changes its `planId`. A supported final artifact cannot be a
production dependency imported by a planned module; such a file must instead
be owned privately or exposed through a justified shared Program module.

### `Conversion result`

A `Conversion result` contains `status`, equal to `completed`, `blocked`, or
`replan-required`;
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
changing architecture during application.

### `Status request`

A `Status request` contains `projectRoot`, `inputPath`, and optional `base`.

### `Status result`

A `Status result` contains `status`, equal to `synchronized` or `pending`;
`reconciled`; selected `mode`; resolved `pair`; baseline and checkpoint data;
Git and accepted-state changes; and ordered `discovery`. It contains no
candidate or filesystem mutation.

### `Program check request`

A `Program check request` contains `projectRoot`, the explicit root whose
`genesis/` tree and `.genesis/index/` projection tree are checked.

### `Ownership file`

An `Ownership file` contains an exact normalized project-relative `path` and a
`role`, equal to `primary` or `auxiliary`.

### `Ownership manifest`

An `Ownership manifest` contains `schemaVersion`, equal to `1`; `genesisFile`,
the exact target-bound Genesis module path; and ordered `files` of
[Ownership file] values. It contains exactly one primary whose path is the
module's mechanical implementation counterpart. Each auxiliary is an exact
managed implementation path. New auxiliaries normally use the primary's
mechanical auxiliary directory; an evidence-backed framework-fixed auxiliary
may remain elsewhere without an additional flag.

### `Program file check`

A `Program file check` contains `programPath`; ordered structural and graph
`diagnostics`; `projectionPath`; `projectionCurrent`; `projectionUpdated`;
`ownershipPath`, null only for a non-targeted library; `ownership`, a matching
[Ownership manifest] or null; public Uses; and implicit type references. Each
projected provide additionally contains `productionConsumers`, the sorted
distinct production Program paths; `testConsumers`, the sorted distinct
Program-test paths; and `externallyInvoked`, true for a command, component,
document, package descriptor, or target exposed by the nearest package
manifest's `exports`, `main`, `module`, or `bin`. The field is named
`externallyInvoked`, not `externalBoundary`.

### `Program check result`

A `Program check result` contains `status`, equal to `ok` only when every file
has no diagnostic and the stack is valid and otherwise `invalid`; `stack`,
containing the stack path, format, Provided hash, source hash, projected
[Stack command] values, the context hash, resolved Context-file labels, paths,
and source hashes, and stack-projection status or null when the stack could not
be read; ordered `files` of [Program file check];
project-wide stack and ownership `diagnostics`; and ordered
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
