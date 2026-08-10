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
  `INVALID_TYPE_FIELDS`, `DUPLICATE_TYPE_FIELD`,
  `INVALID_TYPE_FIELD_TRAITS`,
  `SEMANTIC_DEFAULT_REFERENCE_INVALID`,
  `SEMANTIC_DEFAULT_REFERENCE_MISSING`, `SEMANTIC_DEFAULT_UNKNOWN`,
  `SEMANTIC_DEFAULT_AMBIGUOUS`, `SEMANTIC_DEFAULT_INAPPLICABLE`,
  `SEMANTIC_DEFAULT_OVERRIDE_INVALID`,
  `SEMANTIC_DEFAULT_CATALOG_INVALID`,
  `SEMANTIC_DEFAULT_CATALOG_MISMATCH`,
  `PROGRAM_SYMBOL_HAS_TOO_FEW_PRODUCTION_CONSUMERS`,
  `PROGRAM_TEST_MODULE_FORBIDDEN`, `TEST_ONLY_PROGRAM_SYMBOL`,
  `UNRESOLVED_PROGRAM_TYPE`, and `INVALID_IMPLEMENTATION`
* Stack: `STACK_REQUIRED`, `STACK_INVALID`, `STACK_COMMANDS_INVALID`,
  `STACK_CONTEXT_INVALID`, `STACK_CONTEXT_MISSING`, `STACK_ALREADY_EXISTS`,
  `STACK_PIECE_INVALID`, `STACK_COMPOSITION_INVALID`, `STACK_PIECE_UNKNOWN`,
  `STACK_CAPABILITY_INVALID`,
  `STACK_CAPABILITY_AMBIGUOUS`,
  `STACK_SEMANTIC_DEFAULT_UNKNOWN`, `STACK_BOUNDARY_HARNESS_INVALID`,
  `STACK_PROVIDED_CHANGED`, `STACK_ENVIRONMENT_CHANGED`, and
  `STACK_CONTEXT_CHANGED`; execution-environment structure and dependency
  directions use `STACK_EXECUTION_ENVIRONMENTS_INVALID` and
  `IMPOSSIBLE_ENVIRONMENT_DEPENDENCY`
* Blueprint and accepted Program provenance: `BLUEPRINT_REQUIRED` identifies an
  absent `genesis/blueprint.md`, while `BLUEPRINT_INVALID` identifies malformed
  Blueprint syntax or unsafe input and `BLUEPRINT_ALREADY_EXISTS` refuses
  replacement of any existing non-skeleton Blueprint during mechanical
  initialization.
  `PROGRAM_RECEIPT_INVALID` identifies a present
  `.genesis/program.json` that does not satisfy the accepted-receipt contract,
  and `PROGRAM_RECEIPT_UNSUPPORTED` identifies a well-formed receipt whose
  schema or Program-language version this Genesis release cannot interpret.
  A missing receipt or one made stale by an authoritative Program or Blueprint edit
  is reported as receipt state rather than invalid Program. A same-id catalog
  meaning mismatch uses `SEMANTIC_DEFAULT_CATALOG_MISMATCH`.
* Blueprint-to-Program authoring: `PROGRAM_AUTHORING_PATH_INVALID`,
  `PROGRAM_AUTHORING_INPUT_CHANGED`, `PROGRAM_AUTHORING_STATE_INVALID`,
  `PROGRAM_RECEIPT_REQUIRED`, and `PROGRAM_AUTHORING_REQUIRES_CONVERSION`
  identify ineligible, independently changed, or implementation-first public
  state. `PROGRAM_AUTHORING_REQUEST_INVALID` rejects invalid `write`/`abort`
  lifecycle input. `PROGRAM_PROPOSER_REQUEST_INVALID`,
  `PROGRAM_PROPOSER_INPUT_INVALID`, and `PROGRAM_PROPOSER_INPUT_CHANGED`
  protect the one frozen Blueprint/current-Program/asset identity;
  `PROGRAM_PROPOSER_SESSION_REQUIRED` and `PROGRAM_PROPOSER_SESSION_CHANGED`
  require all repair turns in one invocation to use the same model session.
  `PROGRAM_PROPOSAL_INVALID` rejects a malformed, unsafe, oversized, or
  incomplete whole-Program return. `PROGRAM_PATH_NOT_NEUTRAL` rejects a new
  proposal path that mirrors a native directory or filename suffix, and
  `PROGRAM_PROSE_NOT_NEUTRAL` rejects an explicit technology or native
  implementation prescription. `PROGRAM_CANDIDATE_INVALID` rejects a proposal
  that fails deterministic Program, graph, cycle, or semantic-default
  validation; and `PROGRAM_DIAGNOSTICS_TRUNCATED` marks the bounded final
  diagnostic entry. `READY_PROPOSAL_REQUIRED`, `READY_PROPOSAL_INVALID`,
  `READY_PROPOSAL_CONFLICT`, `READY_PROPOSAL_CONCURRENT_CHANGE`, and
  `READY_PROPOSAL_INSTALL_IN_PROGRESS` protect the one project-scoped private
  Program-or-Machine proposal slot. `PROGRAM_INSTALL_REQUIRED`,
  `PROGRAM_INSTALL_JOURNAL_INVALID`, `PROGRAM_INSTALL_CONFLICT`,
  `PROGRAM_INSTALL_IDENTITY_MISMATCH`, and
  `PROGRAM_INSTALL_CONCURRENT_CHANGE` protect exact roll-forward installation.
* Authority update and navigation: `UPDATE_REQUEST_INVALID`,
  `UPDATE_AUTHORITY_INVALID`, `BLUEPRINT_PROGRAM_CONFLICT`,
  `UPDATE_WRITE_BOUNDARY_INVALID`, and the Blueprint proposal and install
  diagnostics protect explicit no-merge reconciliation. `NEXT_REQUEST_INVALID`
  rejects a conflict choice outside the current conflict and
  `NEXT_STATE_INVALID` rejects any operation outside the closed action
  vocabulary returned by check.
* Machine provenance: `MACHINE_PROVENANCE_INVALID` rejects malformed semantic
  input or owned-file evidence, `OWNERSHIP_PROVENANCE_INVALID` rejects an
  incomplete version-five binding, and `SUBSTRATE_OWNERSHIP_OVERLAP` prevents a
  shared substrate path from becoming Program-owned.
* Direct proposal runner: `DIRECT_CODEX_ROLE_INVALID` rejects a malformed or
  unavailable same-user role invocation, and `DIRECT_CODEX_RESULT_INVALID`
  rejects a missing, symbolic, oversized, or malformed structured result.
  `DIRECT_CODEX_BUDGET_EXCEEDED` becomes one blocked proposal diagnostic with
  exact mode, byte/time budget, limit, and observed counts. Model-started,
  command/tool, and file-change counts are informational and never trigger that
  diagnostic. `PROMPT_RUNNER_INVALID` rejects a malformed public framework
  adapter or completion. The direct helper is shared by the single Program
  author and Machine builder; it adds no durable generation state or
  security authority.
* Machine construction: `REALIZATION_REQUEST_INVALID` rejects a
  malformed project, operand, or lifecycle request, including any retired
  resume or embedded-executor control. `REALIZATION_INPUT_INVALID`,
  `REALIZATION_INPUT_CHANGED`, `PROGRAM_RECEIPT_REQUIRED`,
  `STACK_PROJECTION_INVALID`, and `STACK_PROJECTION_STALE` protect the exact
  frozen Blueprint, accepted Program, stack, skill/profile knowledge, Machine bindings, and
  Git-visible source. `REALIZATION_BUILDER_REQUEST_INVALID`,
  `REALIZATION_BUILDER_INPUT_CHANGED`,
  `REALIZATION_BUILDER_CANDIDATE_STALE`,
  `REALIZATION_BUILDER_SESSION_REQUIRED`, and
  `REALIZATION_BUILDER_SESSION_CHANGED` keep all repair turns inside one
  invocation, one session, and one disposable candidate.
  `REALIZATION_BUILDER_RESULT_INVALID`,
  `REALIZATION_BUILDER_ROLE_FAILED`, `REALIZATION_PROPOSAL_INVALID`,
  `REALIZATION_CANDIDATE_INVALID`, `REALIZATION_VALIDATION_FAILED`, and
  `REALIZATION_DIAGNOSTICS_TRUNCATED` reject malformed, incomplete, unsafe,
  stale, or deterministically invalid builder output. Public verification uses
  `REALIZATION_PUBLIC_CONTRACT_INVALID`, `REALIZATION_PUBLIC_CONTRACT_FAILED`,
  `REALIZATION_PUBLIC_INVENTORY_UNAVAILABLE`,
  `REALIZATION_PUBLIC_INVENTORY_INVALID`,
  `REALIZATION_PUBLIC_INVENTORY_INCOMPLETE`,
  `REALIZATION_PUBLIC_INVENTORY_AMBIGUOUS`,
  `REALIZATION_PUBLIC_SURFACE_MISSING`,
  `REALIZATION_PUBLIC_SURFACE_UNREQUESTED`, and
  `REALIZATION_PUBLIC_SURFACE_AMBIGUOUS`; the registered JSKIT inventory
  adapter additionally reports `REALIZATION_JSKIT_INVENTORY_FAILED` when its
  exact startup or inventory operation fails.
  `REALIZATION_INSTALL_JOURNAL_INVALID`,
  `REALIZATION_INSTALL_CONCURRENT_CHANGE`, and
  `REALIZATION_INSTALL_IDENTITY_MISMATCH` protect installation of the exact
  ready Machine. Generic roll-forward installation additionally uses
  `PROJECT_INSTALL_REQUIRED`, `PROJECT_INSTALL_JOURNAL_INVALID`,
  `PROJECT_INSTALL_CONFLICT`, `PROJECT_INSTALL_IDENTITY_MISMATCH`, and
  `PROJECT_INSTALL_CONCURRENT_CHANGE`.
* Synchronization and ownership: `GIT_REPOSITORY_REQUIRED`,
  `SYMLINKED_PROJECT_PATH`, `PAIR_BUSY`, `CONCURRENT_PROJECT_CHANGE`,
  `ATOMIC_WRITE_BOUNDARY_VIOLATION`, `CODEX_EXEC_FAILED`,
  `CODEX_CONTEXT_EXHAUSTED`, `COMPILATION_HINTS_INVALID`,
  `ATOMIC_COMPILER_SANDBOX_UNAVAILABLE` refuses the default compiler before a
  model turn when its outer Linux filesystem boundary is unavailable;
  `ATOMIC_RUNNER_REQUEST_INVALID` and `ATOMIC_RUNNER_BOUNDARY_INVALID` reject
  malformed session or finite write authority; `ATOMIC_RUNNER_WORKSPACE_INVALID`
  and `ATOMIC_RUNNER_WORKSPACE_CHANGED` reject a symbolic, special, replaced,
  or otherwise unstable private candidate root;
  `ATOMIC_RUNNER_GATEWAY_FAILED` rejects a controller inventory or operation
  result that cannot be proved against that root;
  `ATOMIC_RUNNER_CONTEXT_TOO_LARGE` fails closed rather than silently omitting
  candidate evidence from the no-tools model envelope; and
  `ATOMIC_RUNNER_OPERATIONS_INVALID` rejects malformed, duplicate, oversized,
  non-canonical, or unsupported controller-applied candidate operations,
  `BLUEPRINT_BOOTSTRAP_REQUIRES_CONVERT` directs an implementation-first project
  without accepted Blueprint/Program authority to conversion, and
  `BLUEPRINT_UPDATE_REQUIRED` refuses synchronization when accepted Blueprint
  and Program authority is stale, or when the Machine exposes product meaning
  that must first be added to Blueprint and recompiled as one complete Program;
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
  has neither an exact resource in its consumer Machine binding nor matching
  reviewed route evidence for its consumer boundary uses
  `ROUTE_BINDING_MISSING`
* Conversion and lifecycle: `CONVERSION_RUN_REQUIRED`,
  `CONVERSION_PROPOSAL_INVALID`,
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
  `CLI_BLUEPRINT_ACTION_REQUIRED`, `CLI_STACK_ACTION_REQUIRED`,
  `CLI_STACK_PIECE_REQUIRED`,
  `CLI_UNKNOWN_COMMAND`, and `CLI_UNKNOWN_OPTION`. These codes identify the
  corresponding invalid argument relationship; their diagnostic details name
  the offending `argument` and, when applicable, the `conflictingArgument`,
  first path, or selected command.
For semantic fields, `INVALID_TYPE_FIELDS` identifies a misplaced, repeated,
empty, or malformed Fields section; `DUPLICATE_TYPE_FIELD` identifies the
repeated name; and `INVALID_TYPE_FIELD_TRAITS` identifies an unknown,
misordered, or contradictory trait set. For defaults,
`SEMANTIC_DEFAULT_REFERENCE_INVALID` identifies invalid link grammar, subject
syntax, or a supplied resolved-default collection whose count, source order,
authored facts, or collective resolution fields do not match parsed Program;
`SEMANTIC_DEFAULT_REFERENCE_MISSING` identifies an override or derived record
with no matching authored reference;
`SEMANTIC_DEFAULT_UNKNOWN` identifies an id absent from the installed catalog;
`SEMANTIC_DEFAULT_AMBIGUOUS` identifies competing exclusive entries or a
non-unique derived destination; `SEMANTIC_DEFAULT_INAPPLICABLE` identifies the
wrong boundary, Provide kind, subject, or field shape; and
`SEMANTIC_DEFAULT_OVERRIDE_INVALID` identifies an unavailable slot or invalid
value. `SEMANTIC_DEFAULT_CATALOG_INVALID` covers schema, duplicate ids, unknown
includes, cycles, and inconsistent hashes;
`SEMANTIC_DEFAULT_CATALOG_MISMATCH` means a durable receipt proves different
meaning for the same immutable id.

For stack authority, capability invalidity identifies malformed ids, versions,
or provenance and capability ambiguity identifies incompatible facts for one
identity.
`STACK_SEMANTIC_DEFAULT_UNKNOWN` rejects guidance for an id absent from the
installed catalog, while `STACK_BOUNDARY_HARNESS_INVALID` rejects an
unsupported heading, kind, or malformed contribution. These diagnostics never
let stack prose redefine Program or catalog meaning.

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
* Blueprint: `BLUEPRINT_INITIALIZED`, `BLUEPRINT_PROGRAM_AUTHORITY_SELECTED`,
  and `BLUEPRINT_PROGRAM_AUTHORITY_RETAINED`
* Program authoring: `PROGRAM_PROPOSAL_READY`, `PROGRAM_PROPOSAL_BLOCKED`,
  `PROGRAM_UNCHANGED`, `PROGRAM_INSTALLED`, and `PROGRAM_ABORTED`
* Conversion: `CONVERSION_DISCOVERED`, `CONVERSION_PLANNING_STARTED`,
  `CONVERSION_PLAN_REPAIR`, `CONVERSION_PLAN_SAVED`,
  `CONVERSION_ACTION_STARTED`, `CONVERSION_ACTION_COMPLETED`,
  `CONVERSION_ACTION_RECOVERED`, `CONVERSION_ACTION_RESTARTED`,
  `CONVERSION_CANDIDATE_RESUMED`, `CONVERSION_PRESERVED_CANDIDATE_VALID`,
  `CONVERSION_MODULE_REPAIR`, `CONVERSION_PARALLEL_DRAFT_STARTED`,
  `CONVERSION_PARALLEL_DRAFT_TYPE_COLLISION`,
  `CONVERSION_PARALLEL_DRAFT_SERIALIZED`,
  `CONVERSION_OWNERSHIP_RECONCILED`,
  `CONVERSION_PREPARATION_COMMAND`, and `CONVERSION_VERIFICATION_COMMAND`
* Rebinding: `REBIND_STARTED`, `REBIND_RESUMED`,
  `REBIND_CANDIDATE_STARTED`, `REBIND_CANDIDATE_READY`,
  `REBIND_PREPARATION_COMMAND`, `REBIND_VERIFICATION_COMMAND`,
  `REBIND_READY`, `REBIND_INSTALLED`, and `REBIND_ABORTED`
* Stack: `STACK_INITIALIZED`, `STACK_ADD_STARTED`, and `STACK_ADD_COMPLETED`
* Machine construction: `REALIZATION_PROPOSAL_READY`,
  `REALIZATION_PROPOSAL_BLOCKED`, `REALIZATION_UNCHANGED`,
  `REALIZATION_INSTALLED`, and `REALIZATION_ABORTED`



### `Genesis operation mode`

A `Genesis operation mode` is one of `INITIALIZE_BLUEPRINT`, `AUTHOR_PROGRAM`, `REALIZE_PROJECT`, `INITIALIZE_STACK`,
`LIST_STACK_PIECES`, `ADD_STACK_PIECES`,
`CREATE_PROGRAM`, `CREATE_IMPLEMENTATION`, `PROGRAM_TO_IMPLEMENTATION`,
`IMPLEMENTATION_TO_PROGRAM`, `RECONCILE_BOTH`, `NO_CHANGE`,
`MACHINE_ASSESSMENT`, `BLUEPRINT_UPDATE_REQUIRED`,
`CONVERT_PROJECT`, `ABORT_CONVERSION`, `MOVE_MODULE`, `REBIND_MODULE`, or
`REMOVE_MODULE`.
The value identifies the public operation or synchronization direction; it
does not prescribe the private helper architecture used to perform it.
`MACHINE_ASSESSMENT` is the public mode when an implementation-only change is
assessed against a frozen accepted Blueprint and Program.
`BLUEPRINT_UPDATE_REQUIRED` is the read-only status mode when that authority is
missing or stale. In either authority mode, `detectedMode` retains the ordinary
change direction that led to the public result.

### `Program use`

A `Program use` contains `symbol`, the exact visible public symbol; `provider`,
its canonical Program, package, platform, or asset identity; and `source`, a
[Source location].

### `Source location`

A `Source location` contains `line`, the one-based source line or nothing when
the relationship was derived without a single authored line.

### `Source position`

A `Source position` contains one-based `line` and `column` values.

### `Source range`

A `Source range` contains `start` and `end` [Source position] values. The end
position is exclusive. The containing record supplies the canonical source
path.

### `Source span`

A `Source span` contains `path`, the canonical project-relative source path;
`start` and `end` [Source position] values delimiting the exact authored text;
and `text`, those exact source bytes decoded as UTF-8. The end position is
exclusive. A span is evidence of the authored clause; it is never an inferred
replacement for that clause.

### `Program parameter field`

A `Program parameter field` contains `name`, the exact backticked field name,
and `description`, its complete authored bullet text.

### `Program parameter`

A `Program parameter` contains `name`, the exact positional name or nothing
for a destructured object; `description`, its complete authored bullet text;
and `fields`, the ordered list of [Program parameter field] values nested under
that object argument.

### `Semantic type field`

A `Semantic type field` contains `name`, the exact backticked field name;
`description`, the complete authored field description; boolean `identity`;
boolean `generated`; `access`, equal to `editable` or `read-only`; and `source`,
its [Source location]. The authored trait list uses canonical order: optional
`identity`, then optional `generated`, then exactly one of `editable` or
`read-only`. Parsed and projected values do not retain a redundant traits
array. `generated` requires read-only access. An identity may be editable when
product meaning permits a caller to supply it, but an editing default still
excludes identity fields. Default-writable status is derived from editable
access and is never persisted as another field.

Structured fields are authored only beneath a type Provide in
`genesis/types.md`, using at most one `#### Fields` section and one non-empty
top-level bullet per field:

```markdown
#### Fields

* `id` (`identity`, `read-only`): Stable identity.
* `title` (`editable`): Required title.
* `slug` (`generated`, `read-only`): Generated slug.
```

Names are unique and preserve source order. An absent Fields section remains a
valid legacy semantic type, but a semantic default whose applicability requires
structured fields cannot apply to it. Structured fields describe product data,
not database columns or native storage layout.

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
* for a type only, optional ordered `fields` of [Semantic type field] values,
  absent when no Fields section was authored
* for a function, method, or command only, ordered `parameters` plus the exact
  `behavior` and `returns` text from its three required subsections

### `Projected Program provide`

A `Projected Program provide` contains:

* `id`: the stable identity `@/<Program path without genesis/>#<anchor>`
* `name`, optional `owner`, optional `memberKind`, `kind`, `description`, and
  `source` copied from the [Program provide]
* for a type only, optional ordered `fields` copied from that provide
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

### `Semantic default subject`

A `Semantic default subject` contains `name`, the exact shared semantic type;
`provider`, its canonical `@/types.md#<anchor>` identity; and `source`, the
[Source range] of the authored type reference. The subject is bound only by the
immediate plain-text phrase ` for [Type]` following a semantic-default link.
Other type references in the Provide retain their ordinary meaning and do not
become the default subject by proximity or uniqueness.

### `Semantic default overrides`

`Semantic default overrides` contains only authored deviations from one named
default. It may contain ordered `fields`; `afterSave`; and `onCancel`.
`afterSave` and `onCancel` are either `stay` or the canonical identity of one
project Provide linked identically from Uses. Absent slots retain catalog
meaning; they are not emitted as nulls.

Overrides use one section immediately within the same Provide:

```markdown
#### Overrides for `form.edit@1`

* Fields: `title`, `author`
* After save: [`BookListPage`](@/book-list-page.md#booklistpage)
* On cancel: stay
```

There is at most one override section per referenced id and at most one value
for each catalog-allowed slot. Fields are non-empty, unique, declared on the
subject type, and eligible under that default. A navigation destination is
exactly `stay` or one canonical Program link; natural-language approximation
does not silently become a machine override.

### `Semantic default reference`

A `Semantic default reference` contains `id`; the authored link `label`;
`provide`, the stable identity of the enclosing Provide; `subject`, equal to a
[Semantic default subject] when the catalog entry declares an authored
semantic-type subject and otherwise explicitly `null`; `source`, its [Source
range]; and optional [Semantic default overrides]. The only authoritative link
form is one single-line inline Markdown link whose destination is
`default:<lowercase-dot-id>@<positive-integer-version>`, for example:

```markdown
It is a [standard editing form](default:form.edit@1) for [Book].
```

The destination, not its readable label, supplies identity. It must occur in
the narrowest enclosing Provide body. Links in code spans or fenced code are
inert. Reference-style, multiline, titled, escaped, query-bearing, or
fragment-bearing variants do not declare defaults. A default-like malformed
link is diagnosed rather than ignored. The same id cannot occur twice on one
Provide, and two entries in the same catalog exclusive group on one Provide
are ambiguous.

### `Semantic default entry`

A `Semantic default entry` contains exactly:

* immutable `id` and readable `title`
* `exclusiveGroup`, a stable group identity or `null`
* `appliesTo`, containing ordered `boundaryKinds`, ordered `provideKinds`,
  `subject`, equal to `semantic-type`, `inherited`, or `none`;
  `requiresStructuredFields`; and non-negative `minimumFields`,
  `minimumIdentityFields`, and `minimumEditableFields`
* ordered `includes` of other immutable semantic-default ids
* `fieldSelection`, either `null` or `mode`, equal to `all-declared` or
  `default-writable`, plus boolean `excludeIdentity`
* `navigation`, either `null` or `afterSave` and `onCancel`, both equal to
  `unique-used-detail-if-present`
* ordered `overrideSlots`, drawn only from `fields`, `afterSave`, and `onCancel`
* ordered `assertions`, each containing a stable entry-local `key` and concise
  technology-independent product-semantic `text`

Applicability and include expansion are deterministic. Includes must exist and
form an acyclic graph; repeated includes, override slots, or assertion keys are
invalid. Applicability lists are non-empty and contain no duplicates, and every
entry has at least one assertion. A resolved entry's `semanticHash` is a
`sha256:` hash of its recursively canonicalized own fields and complete ordered
include closure. Changing meaning under an existing id is forbidden; changed
meaning receives a new versioned id and requires an explicit Program edit.
`semantic-type` requires the adjacent authored subject, `inherited` receives
the including entry's subject during include expansion, and `none` has no
subject. Minimums are checked against declared structured fields rather than
native schema.

### `Semantic default catalog`

A `Semantic default catalog` contains exactly `schemaVersion`, equal to `1`;
positive integer `catalogVersion`; and ordered [Semantic default entry] values.
The installed catalog version one defines `form.create@1`, `form.edit@1`,
`page.list@1`, `page.detail@1`, `confirmation.destructive@1`,
`presentation.pending@1`, `presentation.validation@1`, and
`presentation.recoverable-error@1`.

The create form selects editable non-generated fields; an editable identity may
participate. The edit form requires an identity and selects all and only
editable fields other than identity, generated, and read-only fields. Both
require at least one selected field and apply only to a component or
document boundary and Provide. Form semantics include loading where applicable,
validation of stated invariants, one pending submission, and recoverable-error
presentation through their named included defaults. Default save and cancel
navigation selects the one Used `page.detail@1` Provide for the same subject
when exactly one exists; none adds no destination assertion, while several are
ambiguous unless explicitly overridden. List and detail defaults expose only
declared semantic fields. Destructive confirmation preserves the subject on
cancel and removes it once on confirmation. None of these defaults invents
persistence, authentication, tenancy, native routes, database shape, or
framework layout.

The catalog is an installed Genesis asset and is independent of every stack.
Its entries are portable product semantics. A stack may explain how selected
technology realizes an entry, but cannot add to, remove from, override, or
reinterpret its assertions, applicability, field selection, navigation, or
include closure.

### `Resolved semantic default`

A `Resolved semantic default` contains every field of its authored [Semantic
default reference], with absent subject normalized to explicit `null`; the
entry `semanticHash`; `includedDefaults`, ordered immutable ids;
`selectedFields`, ordered exact semantic field names; optional `navigation`
containing resolved `afterSave` and `onCancel` destinations; and ordered
`assertions`, each retaining the catalog id, assertion key, and text that
supplied it. Field selection operates on declared semantic fields only:
“all fields” never means native database columns. Explicit overrides replace
only their named allowed slots.

The resolution contains only deterministic consequences of Program and the
immutable catalog. It contains no technology, UI toolkit mechanics, storage
schema, authentication, routing implementation, or other stack-derived product
meaning.

### `Projected semantic default reference`

A `Projected semantic default reference` contains `id`, `label`, `provide`,
`subject`, `source`, and optional `overrides` copied from the authored
reference. After graph resolution it additionally contains `semanticHash`,
ordered `includedDefaults`, ordered `selectedFields`, optional resolved
`navigation`, and ordered `assertions` copied from its [Resolved semantic
default]. Those resolution fields are collectively present after graph
resolution and collectively absent from a direct local projection that has not
received resolved defaults. It is deterministic derived data, not additional
authority.

### `Accepted Program file`

An `Accepted Program file` contains `path`, one canonical `genesis/*.md` path,
and `contentHash`, equal to `sha256:` followed by the SHA-256 hash of that
file's exact accepted bytes. Records are ordered by path.

### `Accepted Program default reference`

An `Accepted Program default reference` contains `programFile`; `provide`;
`id`; `semanticHash`; `subject`, containing only `name` and `provider` or
explicitly `null`; and the exact [Source range] of the accepted link. It copies
identity and integrity evidence already present in Program and catalog, never
behavioral prose. `programFile` supplies the range's source path.

### `Accepted Program receipt`

An `Accepted Program receipt` is the generated `.genesis/program.json`
schema-version-two record. It contains exactly:

* `schemaVersion`: the number `2`
* `programLanguageVersion`: the number `2`
* `defaultCatalogVersion`: the positive catalog version used for acceptance,
  initially `1`
* `blueprint`: `path`, always `genesis/blueprint.md`, and `contentHash` of its exact
  accepted bytes
* ordered [Accepted Program file] `programFiles`
* ordered [Accepted Program default reference] `defaultReferences`

The receipt proves accepted Blueprint provenance, Program identity, and default
identity. It contains no product behavior absent from Program and no technology
or Machine choice. It is generated and never edited. Its absence never
invalidates hand-authored or cloned Program. An authoritative Program edit
makes only its Program provenance stale; a Blueprint edit makes Blueprint
provenance stale. Neither grants an old Blueprint authority to rewrite Program.

### `Accepted Program receipt state`

An `Accepted Program receipt state` contains `path`; `status`, equal to
`absent`, `current`, `program-stale`, `blueprint-stale`,
`program-and-blueprint-stale`, `catalog-mismatch`, or `invalid`; `present`; `valid`;
`programCurrent`; `blueprintCurrent`; `catalogCurrent`; the parsed [Accepted Program
receipt] or `null`; and ordered diagnostics. Missing receipt is valid absence,
not invalid Program: `present` is false, `valid` is true, the receipt is null,
and the three current-state fields are null. A malformed present receipt has
`valid` false, a null receipt, null current-state fields, and
`PROGRAM_RECEIPT_INVALID`. A valid present receipt has boolean current-state
fields. `status` reports the corresponding state; catalog mismatch takes
precedence over stale hashes, and combined Program/Blueprint staleness is explicit.
Program or Blueprint staleness is reported without mutation.
`catalogCurrent` becomes false only when a referenced immutable id's current
semantic hash differs; adding unrelated catalog entries does not stale the
receipt. Stale Program or Blueprint provenance does not invalidate authoritative
Program. Malformed receipt metadata and catalog mismatch make the overall
project check invalid while leaving its separate semantic `program` status
unchanged.

### `Parsed Program`

A `Parsed Program` contains `source`, the normalized complete source;
`programPath`, its canonical project-relative path; `title`; `preamble`;
`boundaryKind`, the explicit or compatibility-inferred public boundary;
`externalConsumers`, the parsed plain-text external-consumer sentence for a
library or `null` when none is declared;
ordered `uses`, `provides`, `typeReferences`, and `defaultReferences`; ordered
`diagnostics`; and `valid`, which is true exactly when diagnostics is empty.
Structured type Fields, compact semantic-default links, and exact override
sections constitute Program-language version two. A version-one Program that
uses none of them remains a valid version-two subset without migration.

### `Program projection`

A `Program projection` is the deterministic schema-version-4 City record for
one Program file. It contains exactly:

* `schemaVersion`: the number `4`
* `programFile`: the canonical project-relative Program path
* `boundaryKind`: the Program's technology-independent public boundary
* `environment`: the Machine binding's execution-environment identity, or `null`
  when no binding was supplied
* `targetFile`: the explicit Machine primary, compatible target-bound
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
* `defaultReferences`: ordered [Projected semantic default reference] values,
  including an empty list when Program names no defaults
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
from exactly that source. It may contain ordered `resolvedDefaults`, each
matching one parsed default reference exactly, so graph-aware callers include
the collective resolution facts; without them a direct local projection keeps
only authored reference facts. It may contain `binding`, the module's [Machine
binding], so the projection records its explicit environment, primary, and
installed target adapter without reading project state.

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
[Synchronizer report]. It never writes the real project directly. The default
runner does not mount `workspaceRoot` into the model namespace. Controller code
supplies a bounded complete regular-file snapshot, disables every
model-controlled local file/process/code/application/plugin/browser/network
capability, validates one schema-constrained ordered operation envelope as a
whole, and only then applies authorized candidate-relative UTF-8 changes. Its
outer Linux sandbox contains only runtime/model transport, candidate-private
role state and authentication, the response schema, and one report file. A
custom injected runner retains this public contract but is not silently granted
the default runner's isolation guarantee. It is trusted in-process replacement
code and must settle every subprocess it starts before resolving; Genesis
cannot fence an arbitrary raw spawn hidden inside the callback.

### `Prompt runner handoff`

A `Prompt runner handoff` is the frozen value supplied by
`definePromptRunner()` to a framework handler. Its core fields are absolute
`workspaceRoot`, `outputSchemaPath`, and `resultPath`; complete `prompt`;
`mode`, equal to `AUTHOR_PROGRAM` or `REALIZE_PROJECT`; positive `turn`;
nullable prior `sessionId`; and the exact frozen `inputIdentity`. It also
contains absolute `allowedOutputPaths` and frozen `availableBounds` for
exactly `jsonlBytes` and `modelMilliseconds`. Those bounds describe the
remaining built-in-runner hard allowance and are advisory to an injected
framework, which owns its own execution policy. Tool-result bytes are
informational telemetry, not an available bound.

### `Prompt runner completion`

A `Prompt runner completion` contains exactly `result`, the JSON-shaped value
required by the supplied output schema; `sessionId`, one stable non-empty
framework session identity used again on a repair turn; and optional `usage`, a
JSON-shaped token-usage observation. The adapter reports supplied usage as a
normal completed-turn event and returns the result to the controller. Usage,
elapsed time, reported output bytes, and action counts never give the framework
acceptance authority.

### `Prompt runner`

A `Prompt runner` is either the existing raw Program/Machine runner
callback or the callback returned by `definePromptRunner(handler)`. A handler
must finish its agent turn and settle subprocesses before resolving; this is a
synchronous handoff, not a resumable CLI lifecycle. During Machine construction it may
edit only the disposable `workspaceRoot`; Program returns prose through the
structured result. Genesis subsequently validates the returned schema,
candidate bytes, frozen input identity, and installation plan exactly as it
does for the built-in runner.

### `Stack command`

A `Stack command` contains `kind`, equal to `prepare`, `develop`, or `verify`;
`label`, its short human-readable identity; `argv`, the ordered non-empty text
values passed directly to a process without a shell; `line`, the one-based line
in `genesis/stack.md`; and, in a composed stack, `component`, equal to the
contributing piece id or `project`. Its deterministic projection omits `line`
and `component`.

### `Stack capability source`

A `Stack capability source` contains `kind`, equal to `component` or `project`;
`component`, the exact installed piece id when kind is `component` and absent
otherwise; `decisionId`, equal to `sha256:` plus the SHA-256 hash of the
canonical capability line when kind is `project` and absent otherwise; and
`line`, the one-based capability line in `genesis/stack.md`. It identifies exact
component or reviewed Project authority rather than merely similar free-form
prose.

### `Stack capability`

A `Stack capability` contains `id`; `kind`; `subject`; `version`, an exact
SemVer value or `null`; and its [Stack capability source]. Its canonical id is
exactly one of `capability:<lowercase-dot-or-hyphen-id>`,
`platform:<lowercase-dot-or-hyphen-id>`, or
`technology:<lowercase-dot-or-hyphen-id>`; `kind` is the prefix and `subject`
is the suffix.

Capabilities are authored beneath a stack piece or Project `## Capabilities`
contribution, one per bullet:

```markdown
- `technology:jskit`
- `platform:web`
- `platform:browser`
- `capability:web-application`
- `technology:nodejs` version `22.14.0`
```

These are exact facts of the selected stack. A component ledger proves its own
component identity, but free-form Provided, Environment, Development, Context,
or Blueprint prose proves no capability, platform, technology, or version. Generic
pieces must not claim a runtime version they do not actually select.

### `Stack component`

A `Stack component` contains `id`, its canonical lowercase piece identity;
`source`, the catalog or local proposal identity from which it was first
installed; `seedHash`, the SHA-256 hash of that original piece; ordered
`requires` and `conflicts` piece ids; optional `substrateStrategy`, one
versioned strategy identity; and the one-based ledger `line` when parsed from
`genesis/stack.md`. The component ledger records provenance and dependency
closure. It does not make the installed contribution immutable.

### `Stack substrate selection`

A `Stack substrate selection` contains exactly `component`, the one selected
stack component, and `strategy`, one lowercase versioned identity ending in a
positive `@<version>`. At most one component may select project-wide substrate
authority. The identity names deterministic controller code; it is neither
model guidance nor public extension API in the initial release. Its version
must change whenever inventory discovery or transition-validation semantics
change.

### `Substrate manifest`

A `Substrate manifest` is generated authority at
`.genesis/substrate.json` conforming to `Stack-managed substrate manifest
schema`. It contains exactly `schemaVersion`, equal to `1`; the selected
versioned `strategy`; and an ASCII-sorted complete list of unique files. Each
file contains only one safe implementation `path` and structural `kind`, equal
to `container`, `ledger`, or `projection`. It contains no Program ownership,
record hashes, generator receipt, product behavior, or model judgment.

### `Substrate inventory`

A `Substrate inventory` is the complete controller-side observation returned
by the selected strategy for one exact project tree. It contains its strategy,
`complete` equal to true, an exact inventory hash, and sorted unique files.
Each file contains its path, kind, and full content hash. A container may also
contain sorted stable records with ids and hashes plus a hash of everything
outside those records. Ledgers and projections remain whole-file identities
unless their strategy supplies a narrower fail-closed representation. Every
inventoried path must be a Git-visible regular file matching the captured hash
and mode. Ordinary Program implementation, route-page source, and arbitrary
lock-managed targets are outside substrate unless the strategy explicitly and
narrowly classifies them as a shared integration seam.

### `Substrate transition`

A `Substrate transition` is controller evidence for one exact before/after
candidate pair. It binds the versioned strategy, internal `additive-realization`
operation, selected Program paths, stack-projection hash, old and new inventory
hashes, exact changed substrate paths, and next [Substrate manifest]. The
strategy must attest exactly the observed changes within the union of the old
and new inventories. Additive Machine construction retains every old path and kind,
cannot adopt an unregistered pre-existing path, and preserves every unrelated
stable record or remainder required by the strategy. No substrate path may be
Program-owned, no Program primary may enter substrate, and no dirty inventoried
or proposed path may be overwritten.

### `Stack contribution block`

A `Stack contribution block` contains `content`, the normalized Markdown
beneath one component or Project heading, and `line`, the one-based heading
line. Blocks are grouped by `capabilities`, `executionEnvironments`,
`environment`, `seeding`, `development`, `semanticDefaults`,
`boundaryHarness`, `commands`, and `context`.

A version-two stack piece uses canonical section order Description, Requires,
Conflicts, optional Capabilities, Execution environments, Environment,
Seeding, Development, optional Semantic defaults, optional Boundary harness,
and Commands. Semantic-default and boundary-harness entries use third-level
headings in a piece and fourth-level headings beneath the contributing
component in a composed stack. Mechanical composition orders the top-level
sections as Components, Provided, Capabilities, Execution environments,
Environment, Seeding, Development, Semantic defaults, Boundary harness,
Commands, and Context; omitted groups contribute nothing.

Capabilities and Semantic defaults constitute stack-piece language version two.
Structured Boundary harness entries constitute version three. Earlier pieces
without a Boundary harness remain valid subsets; prose-only harness entries do
not, because executable lifecycle authority must be mechanically unambiguous.

### `Stack semantic-default guidance`

`Stack semantic-default guidance` contains `id`, one exact id from the
installed [Semantic default catalog]; `content`, the normalized Machine
guidance beneath that id's heading; `line`; and `component`, equal to the
contributing piece id or `project`. It explains how the Machine implements
portable default semantics. It is neither a semantic-default entry nor
Program authority and cannot redefine product behavior.

### `Stack boundary-harness guidance`

`Stack boundary-harness guidance` contains `kind`, equal to `command`,
`component`, `document`, `library`, `plugin`, or `service`; normalized technology-specific
`content`; parsed schema-version-one `mechanics` with a content-derived
`mechanicsHash`; `line`; and contributing `component` or `project`. `content`
is exactly one fenced `json genesis-boundary-harness` object. The mechanics name
one versioned adapter; `role`, equal to `primary` or `resource`; one invocation
kind; disposable lifecycle; zero or more exact resources; and exhaustive
inventory strategy. A primary owns the public host.
A resource contribution cannot start one and is mechanically merged into the
one compatible primary before stack-owned public verification. They explain
only mechanical invocation of a public boundary; they create no Program
boundary, behavior, expected value, or assertion.

A `document` harness normally preserves document invocation. The registered
JSKIT web document primary is the narrow exception: its exact adapter declares
browser invocation for the accepted document locator while the Program
boundary remains `document`. This adapter-specific projection does not license
another stack to reinterpret documents or bypass missing harness capability.

Lifecycle start names exact argv, inherited Environment input names, reviewed
non-secret constants or Genesis workspace/host/port/base-URL tokens, a
Genesis-allocated loopback listener, and bounded HTTP readiness. Setup, reset,
and cleanup are exact idempotent argv without a shell; cleanup always runs.
`nativeSurfaces` permits only reviewed stack-native operational boundaries; an
HTTP identity is the exact uppercase method, one space, and normalized route
template, such as `GET /api/health`. The inventory strategy must
enumerate actual native framework registries rather than infer completeness
from source filenames.

A `mysql-schema` resource using `mysql-schema@1` names only declared host,
port, database, account, and credential Environment inputs; requires
`callerDatabaseDisposable` false; derives `genesis_{{runId}}`; and supplies one
exact idempotent migration argv whose database input is `{{schema}}`. Its
trusted adapter creates or resets only that unpredictable schema, never the
caller's named database, retains it across the ordered verification batch, and
drops it during guaranteed cleanup. Secret input values are neither recorded
nor passed in process argv or public transcripts.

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
`requires` and `conflicts`; ordered `capabilities`, each containing only the
declared capability `id` and exact `version` or `null`; ordered
`semanticDefaults` catalog ids; ordered `boundaryHarness` kinds; optional
`substrateStrategy`; and `sourceHash`, the SHA-256 hash of the bundled piece
Markdown. It contains no project-specific stack state or composed-stack
provenance.

### `Blueprint initialization request`

A `Blueprint initialization request` contains `projectRoot`, the explicit root
inside a Git worktree, including an unborn repository with no HEAD; optional
`onEvent` receiving [Genesis progress record] values; and optional `write`,
defaulting to true.

### `Blueprint initialization result`

A `Blueprint initialization result` contains `status`, mode
`INITIALIZE_BLUEPRINT`, `summary`, `applied`, `blueprintPath`, ordered
`changedFiles`, and next-step `guidance`. The updated result names only
`genesis/blueprint.md`; an unchanged result reports that
the exact empty skeleton already exists.

### `Whole Program proposal`

A `Whole Program proposal` is the only structured `AUTHOR_PROGRAM` return. It
contains exactly `schemaVersion`, equal to `2`; `strategy`, equal to
`incremental` or `replacement`; and ordered `operations`. Each operation is
exactly one of:

* `replace`, containing `path`, a non-empty exact `before` segment, and its
  replacement `after` segment
* `write`, containing `path` and the complete `source` of a new file
* `delete`, containing only the removed file's `path`

For `incremental`, omitted accepted files retain their exact bytes. An existing
file changes only through one or more smallest exact replacements, ordered for
that path, whose `before` text occurs exactly once in the prospective file at
that point. `write` is valid only for a new file and `delete` only for a removed
file. An empty initial baseline therefore contains only writes. For
`replacement`, permitted only when Blueprint explicitly wins a simultaneous
authority conflict, the accepted Program is discarded and operations contain
one complete write for every final Program file.

Operations are ASCII-sorted by path, with replacements for one path retaining
their application order. Paths are canonical discoverable lowercase Markdown
paths below `genesis/` and may not name reserved Blueprint or stack inputs. The
resulting Program contains one to 64 files; every resulting source is normalized
non-empty UTF-8 no larger than 256 KiB, and the complete envelope is no larger
than 1 MiB. The AI supplies no status, intermediate-role metadata, target,
stack choice, implementation path, or project-installation choice.

Genesis validates every operation against the frozen accepted baseline and
assembles the resulting complete Program privately before applying the ordinary
Program parser, public graph, dependency-cycle, and immutable semantic-default
validators. Incremental omissions are byte-preserving; replacement requires the
complete final set. The structured return is therefore a candidate, not
acceptance authority.

### `Program generation summary`

A `Program generation summary` contains exactly the measurements reported by
the current `authorProgram()` invocation:

* `attempts`: nonnegative whole-Program proposal attempts
* `modelTurns`: measured model turns, equal to the attempt count for the
  default proposer
* `repairCount`: `max(0, attempts - 1)`
* `firstProposalPassed`: `null` when no model was called, `true` for one
  successful first proposal, and `false` after any repair turn
* `tokenUsage`: `null` when no completed turn supplied measurable usage;
  otherwise nonnegative `measuredTurns`, `inputTokens`, `cachedInputTokens`,
  `outputTokens`, and `reasoningOutputTokens`
* `activity`: `null` without a generated proposal; otherwise informational
  nonnegative `modelStartedActions`, `commandToolActions`, and
  `fileChangeActions` observations, which have no limits and never block
* `modelMilliseconds`: nonnegative measured model-call time
* `deterministicToolMilliseconds`: nonnegative measured proposer time outside
  model calls
* `budget`: `null` when no model was called; otherwise exact `limits` and
  `observed` counts for the built-in runner's proposal-wide wall-clock and raw
  JSONL bounds

Ready-proposal reuse, accepted unchanged state, `write`, and `abort` all report
zero attempts and model turns, zero repair and timings, a null first-proposal
value, and null token usage. A freshly generated ready or blocked result reports
only the work performed in that invocation; generation history is not persisted
as a resumable Program run. The default author uses `gpt-5.6-sol` at high
reasoning with local tools disabled; all repair turns share fifteen wall-clock
minutes and 2 MiB of raw JSONL. It has no action-count guard. Exhaustion of a
built-in bound is one ordinary blocked diagnostic. A custom runner owns its
execution limits and its reported counts remain informational.

### `Program authoring request`

A `Program authoring request` contains the explicit `projectRoot`; optional
`onEvent` receiving [Genesis progress record] values; optional [Prompt runner];
and optional `abort` and `write` booleans defaulting to false. The lifecycle
booleans are mutually exclusive. Ordinary invocation proposes without
installing. `write` loads and installs the current ready Program proposal
without invoking AI; `abort` discards a generating or ready Program proposal
only when no installation journal exists. There is no `resume` field. Program
and Machine construction share one project-scoped private proposal slot and lock, so a
current proposal of the other kind conflicts instead of being replaced.

### `Program authoring result`

A `Program authoring result` contains `status`, mode `AUTHOR_PROGRAM`, a concise
`summary`, boolean `applied`, ordered proposed or installed `programFiles`,
ordered `changedFiles`, readable candidate `diff`, ordered diagnostics,
lifecycle `guidance`, and a [Program generation summary]. It contains no run
id, role, phase, model session, or event-log path.

`ready` has `applied` false, shows the complete private candidate diff, and may
represent either fresh generation or zero-model reuse. `updated` has `applied`
true after exact roll-forward installation and an empty diff. `blocked` has
`applied` false and reports bounded deterministic proposal diagnostics.
`aborted` has `applied` false after discarding private proposal state.
`unchanged` has `applied` false, no changed files or diff, and no model call;
it describes either already accepted Blueprint/Program convergence, an absent
proposal on abort, or a ready proposal that was already installed exactly.

### `Project action`

A `Project action` contains stable `id`, exact ordered command `argv`, and
`reviewRequired`. An authority-choice action additionally contains its explicit
`direction`. Arguments are data for direct process invocation and never a shell
command string.

### `Project update state`

A `Project update state` is the deterministic read-only workflow projection.
It contains `schemaVersion` `1`; `outcome`, equal to `done`, `command`,
`decision`, or `blocked`; ordered Blueprint, Program, and Machine `layers`;
ordered `steps`, each with an order, layer, and [Project action]; optional
`nextAction`, whose argv is exactly `genesis next` and which embeds the one
underlying operation; optional readable `nextCommand`; and `choices`. Choices
exist only when Blueprint and Program both changed and contain exact stateless
`genesis next --resolve-from blueprint` and `genesis next --resolve-from
program` actions. It is derived on every check and stores no workflow state.

The Machine layer contains ordered per-module binding facts. Each binding has
summary `status`; explicit `inputStatus` and `outputStatus` when proven; Program
and binding paths; and available provenance. A missing binding is `unbound`, a
legacy binding is `unproven`, a semantic input mismatch is `outdated`, an exact
owned-file hash or mode mismatch is `modified`, malformed evidence is
`invalid`, and matching v5 evidence is `current`.

### `Project authority update request`

A `Project authority update request` contains `projectRoot`; optional
`resolveFrom`, equal to `blueprint` or `program`; optional [Prompt runner] and
progress receiver; and mutually exclusive `write` and `abort`, defaulting to
false. Resolution is accepted only for simultaneous Blueprint and Program
staleness. There is no merge or resume field.

### `Project authority update result`

A `Project authority update result` contains status, mode `UPDATE_PROJECT`,
selected `direction`, summary, application state, Blueprint and Program paths,
exact changed files and diff, diagnostics, guidance, Machine status
`not-updated`, ordered [Project action] values, optional next action, and
generation summary. A conflict is blocked with two explicit proposal choices
and no model call or write. Ready and installed results preserve the selected
direction across the private proposal and guarded journal.

### `Next project request`

A `Next project request` contains `projectRoot`, optional conflict-only
`resolveFrom`, optional [Prompt runner], and optional progress receiver. It has
no write, resume, abort, dry-run, plan, or state-token field.

### `Next project result`

A `Next project result` contains status, mode `NEXT_PROJECT`, the complete
current [Project update state], nullable executed `transition`, and nullable
underlying operation `result`. One invocation executes at most the transition
selected by the fresh update state and never chains a subsequent step.

### `Whole Machine proposal`

A `Whole Machine proposal` is the only structured `REALIZE_PROJECT`
return. It contains exactly `schemaVersion`, equal to `1`, and `modules`.
Each module contains exactly its canonical `programPath`, one registered
`environment`, one `primary`, and complete sorted public `surfaces`.
Each surface contains a supported kind, stable identity, and sorted exact
accepted Program Provide ids. The AI supplies no source bytes, installation
instruction, auxiliary inventory, boundary evidence, lifecycle state, or
intermediate-role artifact. Genesis observes candidate files and hashes
independently, derives required transport boundary evidence from exact
cross-environment Uses and one unique provider HTTP surface, and assigns
remaining added or changed unowned ordinary implementation files to one
deterministic selected Program owner (`server`, then `command-line`, then
`build`, then ASCII Program path). A separately selected [Substrate transition]
accounts only for exact stack-managed shared containers, ledgers, and
projections. That controller-enriched manifest, rather than model bookkeeping,
is written to ownership metadata. Its derived auxiliary inventory shares the
frozen 20,000-file project limit. Unchanged pre-existing unowned files remain
unowned.

### `Machine generation summary`

A `Machine generation summary` contains `modelTurns`, `repairCount`,
`firstProposalPassed`, nullable measured `tokenUsage`, informational `activity`
counts for `modelStartedActions`, `commandToolActions`, `fileChangeActions`, and
deduplicated completed `toolResultBytes`, plus `modelMilliseconds`,
`deterministicToolMilliseconds`, and nullable `budget` with exact built-in
proposal-wide byte/time limits and observed counts. A fresh builder
uses at most three model turns; the second identical canonical failure stops
early. Ready-proposal reuse, accepted unchanged state, `write`, and `abort`
report zero model turns and repair count, null first-proposal and token-usage
values, and zero timings. Generation history and model sessions are not
persisted. The default `gpt-5.5` high-reasoning turns share 18 wall-clock
minutes and 2 MiB of raw JSONL. They have no model-started, command/tool,
file-change, or tool-result-content quota; those observations are informational
only. The initial model-visible task
view is capped at 48 KiB while the controller-side input identity still binds
the complete receipt, stack projection, knowledge, ownership, and Git-visible
tree. A repair receives only the remaining built-in allowance; exhaustion is
one ordinary blocked diagnostic. A custom runner owns its time and output
policy, and Genesis never rejects its result for elapsed time or reported
byte/action observations.

### `Machine construction request`

A `Machine construction request` contains explicit `projectRoot`; optional
`programPaths`, equal to an empty list for every unbound module or one
canonical neutral Program path for targeted Machine construction; optional `onEvent`
receiving [Genesis progress record] values; an optional replacement [Prompt
runner] for the single builder; and optional `abort` and `write` booleans
defaulting to false. The lifecycle booleans are mutually exclusive and accept
  no Program operand. There is no `resume`, runtime-root,
role, phase, or candidate-recovery field. Program and Machine construction share one
project-scoped private ready-proposal slot and lock.

### `Machine construction result`

A `Machine construction result` contains `status`, mode `REALIZE_PROJECT`,
a concise `summary`, boolean `applied`, nullable private proposal `runId`,
current `phase`, ordered `selectedModules`, ordered `changedFiles`,
readable candidate `diff`, ordered diagnostics, lifecycle `guidance`, and a
[Machine generation summary].

`ready` has `applied` false and presents a complete private implementation
diff for either fresh generation or zero-model reuse. `updated` has
`applied` true after exact roll-forward installation. `blocked` has
`applied` false and bounded deterministic diagnostics; no failed generation
session is resumable. `aborted` discards the current private proposal.
`unchanged` reports already-bound Program or an absent proposal on abort
without invoking a model. `write` installs implementation, exact ownership
manifests, the exact [Substrate manifest] when selected, and the complete
Machine-binding index only after current input and plan identities still match. A
proven legacy-auxiliary substrate migration is a zero-model, metadata-only
`ready` result with `selectedModules` empty; its diff contains only ownership,
substrate-manifest, and Machine-binding-index metadata.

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
environment], [Stack component], and [Stack capability] values; contribution
maps whose values are [Stack contribution block] values; ordered [Stack
semantic-default guidance] and [Stack boundary-harness guidance] values;
an optional [Stack substrate selection];
ordered [Stack command] values; ordered [Stack context reference] values;
resolved [Stack context file] values; and a context hash derived from the
referenced identities and contents.

Genesis may read legacy expanded stack input for compatibility, but current
composition writes the compact exact component ledger and rehydrates verified
package-owned facts in memory. Atomic module agents never mutate stack context
themselves. The exact empty `# Stack` / `## Components` ledger is valid
zero-authority input. Missing stack is likewise permitted to `stack add`, which
begins from that synthetic empty input. Product request prose belongs in the
living `genesis/blueprint.md`, never in stack.

### `Stack add request`

A `Stack add request` contains `projectRoot`, the explicit project root inside
a Git worktree; `pieces`, one or more canonical piece ids; optional `onEvent`
receiving [Genesis progress record] values; and optional `write`, defaulting to
true.

### `Stack add result`

A `Stack add result` contains `status`, `mode`, `summary`, `applied`, ordered
`requested` and installed `components`, plus ordered `changedFiles`. A
deterministic known-piece result additionally contains `added`,
`dependenciesAdded`, and `alreadyPresent`. An unknown piece produces a
diagnostic instead of a result. A missing stack may be created as the same
deterministic composition; stack initialization is not a prerequisite.

### `Stack context reference`

A `Stack context reference` contains its unique human-readable `label`, exact
canonical project-root `path`, and one-based source `line`. It is declared
under a component or Project block in `## Context`, or under legacy
`### Context`, and selects one file explicitly without inferring anything from
physical proximity.

### `Stack context file`

A `Stack context file` contains the reference `label`, exact project-relative
`path`, complete UTF-8 `source`, and its `sourceHash`. It is read-only untrusted
Machine context. It does not itself define Program behavior, a provided
symbol, a type, or a Uses edge.

### `Stack projection`

A current compact-ledger `Stack projection` contains `schemaVersion`, equal to
`6`, or `7` when one [Stack substrate selection] is present; `stackPath`, equal
to `genesis/stack.md`; the stack `sourceHash` and
`providedHash`; ordered
projected [Stack command] values; ordered [Stack capability] values; and ordered
[Execution environment] values with their structural identities, kinds,
applicable components, permitted dependencies, constraints, and source
locations. It also contains ordered `semanticDefaults` records with `id`,
`component`, and `line`, and ordered `boundaryHarness` records with `kind`,
`component`, and `line`; neither record copies guidance prose. A composed or
compact stack additionally contains ordered components with `id`, `source`,
`seedHash`, `manifestHash`, `requires`, `conflicts`, `agentSkill`,
`technologyProfile`, and optional `substrateStrategy`. For a component selecting model-operated technology,
`agentSkill` freezes its exact package name and version, directory and SKILL.md
paths, SKILL.md hash, complete bounded skill-directory manifest and hash;
`technologyProfile` freezes its exact package name and version, path, and
content hash. The projection also contains their collective `knowledgeHash`.
Schema version seven additionally contains top-level `substrate`, the exact
[Stack substrate selection]. Instructions, resource contents, package roots,
and absolute paths are omitted.
Legacy expanded schema-version-five projections remain readable but are not
accepted as current authority for a new Machine. Legacy expanded components
also retain the source line of each copied contribution. For a compact ledger,
commands, capabilities, environments, semantic-default identities, and
boundary-harness identities are hydrated from exact package-owned component
manifests rather than copied into `genesis/stack.md`. The projection contains no
runtime Environment values or Context contents and no copied secret or inferred
product meaning.
Semantic-default and boundary-harness guidance remains Machine guidance:
the projection cannot turn it into product semantics or a Program expectation.

### `Source exported-symbol evidence`

A `Source exported-symbol evidence` contains `name`, the exact implementation
export; `kind`; ordered distinct `productionConsumers`; ordered distinct
`testConsumers`; and `externallyInvoked`, true when the export crosses an
external package or process boundary or explicit boundary analysis identifies
it as a candidate for complete conversion.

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
non-empty Machine evidence known by the caller and defaulting to an empty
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

A `Synchronization result` contains `status`; public `mode`; optional
`detectedMode`; resolved `pair`; `baselineKind`; optional `baseCommit`; Git and accepted-state change
summaries; ordered `discovery`; candidate `diff`; `changedFiles`; `applied`;
`checkpointed`; optional `checkpoint`; and the [Synchronizer report]. A blocked
result caused by missing technology context leaves the selected module and
stack unchanged and identifies the exact registered component or Project-only
declaration the developer must supply. A dry-run result changes no real project
file. When accepted Blueprint and Program authority freezes an
implementation-only change, `mode` and the report's mode are
`MACHINE_ASSESSMENT`, while `detectedMode` is `IMPLEMENTATION_TO_PROGRAM`.
The Machine may be retained or repaired to conform to Program; new product
meaning blocks with `BLUEPRINT_UPDATE_REQUIRED` and cannot rewrite Program.
Otherwise `detectedMode` is absent and `mode` is the selected synchronization
direction. Missing authority for a reverse synchronization returns a blocked
ordinary-direction result with that diagnostic; stale accepted authority fails
with the same diagnostic before a candidate can run.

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
is created, identify Machine evidence such as a recent native generator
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
  accepted Machine-binding metadata through its exact source hash, validity and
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
  the Machine operates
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
  primary, direct imports of the Machine's `default` export consume the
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
* an optional semantic proposal containing `blueprint`, the complete canonical
  high-level description of the current application for a ready proposal;
  ordered [Conversion module proposal] values; final-artifact decisions; and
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
use schema version four and neutral Program identities except when preserving
the exact identity of a supplied Program anchor. Preserved schema-version-one
and schema-version-two proposals are readable migration input only when no
evidence-backed file-anchor expansion is needed: Genesis supplies the
compatibility `project` environment and infers its public boundary where
required, and never emits either older version. When a proposed
consumer and provider inhabit environments joined through `transport`, their
module proposals carry matching `transport-client` and `transport-server`
[Boundary evidence] with one exact resource identity and the corresponding
used and provided symbols. The resource remains Machine-binding metadata rather
than Program text.

### `Conversion result`

A `Conversion result` contains `status`, equal to `completed`, `blocked`, or
`aborted`;
the consumed `planId`; ordered per-action `results`; completed verification
evidence; final convergence counts and input identity; and a summarized private
journal containing its status and completed action identities. A blocked result
identifies the action that could not produce an acceptable candidate without
installing that candidate. Rejected or interrupted AI actions retain a private
candidate directory, accumulated diagnostics, attempt count, and resumable
runner-session identity until the action succeeds or the conversion is
explicitly abandoned. Missing project-wide technology context blocks without
changing the explicit stack; the developer must update it and create a fresh
plan. An aborted result identifies the
discarded private plan and run and contains no project changed paths. A
completed journal whose plan identity differs from the current untouched plan
does not prevent that current plan from being aborted.
A completed conversion with a semantic proposal installs its complete Blueprint
and schema-version-two accepted Program receipt as the final guarded authority
action before verification. The receipt must report current Blueprint, Program,
and semantic-default catalog state.

### `Boundary evidence`

A `Boundary evidence` contains `kind`, one of `package-export`, `command`,
`framework-entry`, `route`, `document`, `component`, `production-consumers`,
`program-contract`, `transport-client`, `transport-server`, or
`explicit-decision`; `source`, the
exact project path, transport resource, or reviewed decision identity
supporting it; optional `resource`, used only by `route` evidence to name the
exact public route template realized by that evidence; optional `method`, used
only with `route` evidence to retain its fixed uppercase HTTP method; optional
ordered `provideIds`, used with route-family evidence to retain the exact
canonical Program Provide ids realized by that method and template; optional
`symbols`, the exact
provided symbols it justifies or, for `transport-client`, the exact local used
symbols it binds; and `reason`, a concise explanation. Route evidence that
binds one Program module's route navigation to another Program module contains
both `resource` and the provided symbol. Route-family evidence additionally
contains `method` and non-empty `provideIds`; one record is retained for each
exact accepted method-and-template operation and names only the canonical
Program Provide ids and corresponding symbols it realizes. A transport-client and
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
`programFile`; `publicBoundary`; `current` and `requested` Machine-binding
summaries containing environment, primary, auxiliaries, and target adapter;
ordered `programConsumers`, `implementationConsumers`, `nativeManifests`,
`compatibilityFacades`, and `verificationContracts`; ordered `createdFiles`,
`changedFiles`, `retainedFiles`, and `eventualRemovalCandidates`; the complete
candidate `diff`; and ordered stack-command `verification` evidence. It is
validated private evidence, not a second authoritative Machine binding.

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

A `Status result` contains `status`, equal to `synchronized`, `pending`, or
`blocked`; `reconciled`; public `mode`; optional `detectedMode`; resolved
`pair`; baseline and checkpoint data; Git and accepted-state changes; ordered
`discovery`; and optional ordered `diagnostics`. It contains no candidate or
filesystem mutation. `MACHINE_ASSESSMENT` exposes an accepted implementation-
only change while keeping Blueprint and Program frozen;
`BLUEPRINT_UPDATE_REQUIRED` blocks when accepted authority is missing or stale.
For either public authority mode, `detectedMode` records the underlying ordinary
change direction. It is absent when the public and detected modes are equal.

### `Binding inspection request`

A `Binding inspection request` contains `projectRoot` and `inputPath`,
which may identify a Program module, owned primary, or owned auxiliary.

### `Binding inspection result`

A `Binding inspection result` contains `status`, equal to `resolved`;
`selectedPath`; `role`, equal to `program`, `primary`, or `auxiliary`;
`programFile`; the complete selected [Execution environment]; `primary`;
ordered `auxiliaries`; `targetAdapter`; `bindingPath`;
`bindingSchemaVersion`; `implicit`; and `binding`, the validated authoritative
[Machine binding] or `null` for compatibility shorthand. It is read-only
generated information, not a second authority.

### `Program check request`

A `Program check request` contains `projectRoot`, the explicit root whose
`genesis/` tree and `.genesis/index/` projection tree are checked; optional
`realized`, defaulting to false; and optional `write`, defaulting to false.
Ordinary checking is read-only. `write` explicitly repairs only deterministic
projections and indexes. With `realized`, every non-type Program module must
have a current proven Machine binding and existing owned implementation and the
whole derived workflow must be complete.

### `Ownership file`

An `Ownership file` contains an exact normalized project-relative `path` and a
`role`, equal to `primary` or `auxiliary`. In a version-five [Machine binding]
it additionally contains exact `contentHash` and full regular-file `mode`.
The path is always interpreted as a
literal filename, never as a glob or pattern. Canonical framework filename
syntax such as the dynamic-route segment `[bookId]` is therefore valid; path
normalization, traversal, symbolic-link, and managed-tree protections still
apply.

### `Machine binding`

A `Machine binding` is the authoritative ownership manifest stored in the
existing `.genesis/ownership/` tree. Current Machine construction,
synchronization, conversion, move, and rebind producers write `schemaVersion`
`5`; versions `1` through `4` remain readable legacy state. It contains
`programFile`, the stable Program module path; `environment`, a stable
lowercase project-local execution-environment identity; an optional
`boundary`, equal to `external` or `shared`; ordered `boundaryEvidence` in
versions `2` through `5`, required when `boundary` is present; and ordered
`files` of [Ownership file] values. Versions `4` and `5` additionally require
ordered `publicSurfaces`. Each public surface contains exactly its `kind`, canonical
`identity`, and sorted nonempty exact Program `provideIds`; public identities
cannot repeat within one manifest.
`external` records a reviewed process, package, framework, component, document,
deployment, or comparable independently entered boundary. `shared` records a
module intentionally consumed by several production Program modules.
Version-one through version-four manifests remain readable for
deterministic migration and established-project compatibility. Their
target-bound `genesisFile` and mechanical primary normalize to the current
Program path, explicit primary, and default `project` environment. A legacy
bare boundary requires reviewed evidence before it can be rewritten. A
version-three manifest has no durable public-surface ledger. Version five adds
`programRevision`, a canonical per-module semantic input hash derived from the
selected Program module, its transitive Program dependency closure, referenced
assets and shared types, resolved semantic defaults, its environment, and
relevant Stack authority. Every version-five file entry records exact content
hash and full regular mode. This distinguishes outdated inputs from modified
owned outputs without consulting Git. An explicit verified no-change
synchronization can upgrade a legacy binding once and then converges.

It contains exactly one explicit primary; a neutral Program path never implies
that primary. Each auxiliary is an exact precious managed implementation path.
New auxiliaries normally use the primary's conventional auxiliary directory;
an evidence-backed framework-fixed auxiliary may remain elsewhere without an
additional flag. Retained native manifests, structured data, assets, secrets,
runtime state, and deterministic build output are not made precious auxiliaries
merely because they are near a module. During conversion, the reviewed ordered
file list is complete and does not implicitly claim other files below the
conventional auxiliary directory. A path in the current [Substrate manifest]
cannot also appear in ownership. When a selected strategy first proves that an
existing substrate seam is only a legacy auxiliary, a metadata-only migration
removes that exact auxiliary claim before installing substrate authority; a
legacy primary can never migrate this way.

### `Machine binding index`

A `Machine binding index` is the derived, non-authoritative JSON object written to
`.genesis/index/realizations.json`. It contains `schemaVersion`, equal to `2`;
ordered `modules`; and ordered `files`.

Each module record contains exactly `programFile`, `environment`, `primary`,
ordered `auxiliaries`, `targetAdapter`, `bindingPath`, and `implicit`.
`targetAdapter` may be null only when no installed adapter recognizes retained
binding state; `implicit` is true only for target-bound compatibility
shorthand. Module records are ordered by `programFile`.

Each file record contains exactly `path`, `programFile`, and `role`, where
`role` is `primary` or `auxiliary`. File records are ordered by `path`, then
`programFile`, then `role`. The index contains no behavior, hashes, inferred
ownership, or architecture absent from [Machine binding] values. It may be
discarded and regenerated byte-identically.

### `Program file check`

A `Program file check` contains `programPath`; ordered structural and graph
`diagnostics`; `projectionPath`; `projectionCurrent`; `projectionUpdated`;
`bindingPath`, null only for shared semantic types; `binding`, a matching
[Machine binding] or null; public Uses; implicit type references; and
ordered resolved semantic-default references. Each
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
present stack or Machine-binding artifact are valid and, when requested, Machine
is complete, and otherwise `invalid`; `program`, equal to `ok` or `invalid` for
semantic Program validity; `machine`, equal to `complete`, `incomplete`, or
`invalid`; ordered `unboundModules`; `programReceipt`, an [Accepted Program
receipt state]; `update`, the [Project update state]; `stack`, null when no stack exists or it could not be read and
otherwise containing the stack path, format, Provided hash, source hash,
projected [Stack command] and [Stack capability] values, the context hash,
resolved Context-file labels, paths, and source hashes, and stack-projection
status; `substrate`, null before substrate inspection and otherwise containing
the selected strategy and component, manifest path, exact inventory hash, and
whether a legacy metadata migration is required; ordered `files` of [Program
file check];
project-wide stack and ownership `diagnostics`; `bindingIndex`, containing
the path, current-state flag, and update flag for the deterministic aggregate
Program-to-file and file-to-Program lookup, or null when no authoritative
Machine binding exists; and ordered
`removedProjectionPaths` for orphaned generated projections removed during the
explicit writing check. `projectionUpdated`, binding-index `updated`, and
removed paths remain false or empty during ordinary read-only inspection.

### `Vibe64 package descriptor`

A `Vibe64 package descriptor` contains exactly:

* `packageVersion`: `1`
* `packageId`: `genesis-compiler`
* `version`: `0.1.0`
* `kind`: `runtime`
* `description`: exactly `Owns Blueprint-to-Program compilation and
  Program-to-Machine realization, deterministic project checking,
  Blueprint/Program reconciliation, structured update and stateless one-step
  navigation, Git-aware synchronization and conversion, and the standalone
  genesis CLI.`
* `dependsOn`: an empty list
* `capabilities`: an object whose `provides` is the one-item list
  `library.genesis` and whose `requires` is an empty list
* `runtime`: an object whose `server` and `client` each contain an empty
  `providers` list
* `metadata`: an object containing:
  * `apiSummary`: an object containing:
    * `surfaces`: in order:
      * an object containing `subpath` equal to `.` and `summary` exactly
        `Exposes deterministic project checking, Blueprint/Program
        reconciliation, structured update and stateless one-step navigation
        APIs alongside Program, Machine binding, synchronization, and
        conversion.`
      * an object containing `subpath` equal to `./cli` and `summary` exactly
        `Exposes command-line checking, update, and stateless one-step next
        workflows through the standalone Genesis entrypoint.`
    * `containerTokens`: an object whose `server` and `client` are empty lists
  * `jskit`: an object whose `scaffoldShape` is `library-v1`, whose
    `scaffoldMode` is `manual`, and whose `lane` is `default`
* `mutations`: an object containing:
  * `dependencies`: an object whose `runtime` maps `@babel/parser` to
    `^7.29.3`, `@jskit-ai/agent-docs` to exact version `0.1.114`,
    `@vue/compiler-dom` to `^3.5.34`, `@vue/compiler-sfc` to `^3.5.34`, and
    `yaml` to `^2.9.0`, and whose `dev` is empty
  * `packageJson`: an object containing an empty `scripts` object
  * `procfile`: an empty object
  * `files`: an empty list
  * `text`: an empty list

No synonymous legacy descriptor fields are present.
