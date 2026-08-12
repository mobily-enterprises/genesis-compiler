# Genesis public types

Shared semantic values crossing Genesis lifecycle boundaries.

## Boundary

`library`

## Uses

- Nothing outside this file.

## Provides

### `Genesis diagnostic`

A `Genesis diagnostic` contains `code`, a stable machine-readable identity; `message`, a concise readable explanation; structured `details`; and optional actionable `guidance`. An established code keeps its meaning. Consumers may preserve but need not understand unfamiliar codes.

### `Project action`

A `Project action` contains `phase`, `subject`, ordered `arguments` for direct invocation, readable `summary`, and `reviewRequired`. `phase` is exactly one of `initialize`, `propose`, `review`, `install`, `accept`, `reject`, `choose`, `assess`, `synchronize`, `recover`, `repair`, `decide`, `correct`, `stop`, or `complete`. `subject` is exactly one of `blueprint`, `blueprint-from-program`, `program`, `machine`, `adoption`, `module-move`, `module-rebind`, `module-removal`, `stack`, `module`, `recovery`, `derived-information`, `authority`, `active-work`, or `project`.

Only these phase-and-subject combinations are valid:

* `initialize` with `blueprint`.
* `propose`, `review`, `install`, or `reject` with `blueprint-from-program`, `program`, or `machine`.
* `propose`, `accept`, or `reject` with `adoption`, `module-move`, `module-rebind`, or `module-removal`.
* `choose` with `stack`.
* `assess` or `synchronize` with `module`.
* `review`, `accept`, `reject`, or `recover` with `recovery`.
* `repair` with `derived-information`.
* `decide` with `authority`.
* `correct` or `stop` with `active-work`.
* `complete` with `project`.

No other combination is representable. A review action may have no invocation arguments because it identifies a human review boundary; every executable action has a complete unambiguous argument list. `reviewRequired` is true exactly when execution would cross a proposal review or acceptance boundary.

### `Layer state`

A `Layer state` contains `layer`, exactly `blueprint`, `program`, `stack`, or `machine`; `status`, exactly `absent`, `current`, `changed`, `conflict`, `incomplete`, or `blocked`; a concise `summary`; and ordered [Genesis diagnostic] values. The four project layer states occur once each in Blueprint, Program, Stack, then Machine order.

### `Review proposal`

A `Review proposal` contains `subject`, one reviewable [Project action] subject; a concise `summary`; ordered exact proposed `changes`; ordered [Genesis diagnostic] values; and the complete ordered [Project action] values currently available to review, accept or install, and reject it. It represents only the exact proposal current under freshly inspected inputs and exposes no proposal, run, worker, or installation identity.

### `Recovery state`

A `Recovery state` has exactly one of these shapes:

* `status` `settled`, `action` and `proposal` both `null`, and empty `diagnostics`.
* `status` `review-required`, `action` containing the current recovery review, accept, or reject [Project action], `proposal` containing the current [Review proposal], and ordered `diagnostics`.
* `status` `recoverable`, `action` containing one executable recovery [Project action], `proposal` `null`, and ordered `diagnostics`.
* `status` `blocked`, `action` and `proposal` both `null`, and one or more [Genesis diagnostic] values in `diagnostics`.

No other combination is valid. Recovery never treats a partial installation as accepted work.

### `Stack choice`

A `Stack choice` contains stable `id`, readable `description`, required and conflicting choice ids, and the exact [Project action] that selects it. It states an available explicit technology choice without supplying product meaning.

### `Managed source status`

A `Managed source status` is exactly `absent`, `incomplete`, `modified`, `outdated`, `unproven`, or `current`.

`absent` means no required managed realization exists. `incomplete` means only part of its required owned source or binding exists. `modified` means a complete managed source set differs from its last exact accepted source evidence. `outdated` means source still matches that evidence but accepted semantic or Stack inputs have changed. `unproven` means complete source exists but exact evidence is absent or too old to establish either `modified`, `outdated`, or `current`. `current` means exact evidence proves that current accepted inputs and every owned source value agree.

When several facts exist, classification uses the order `absent`, `incomplete`, `modified`, `outdated`, `unproven`, then `current`, choosing the first applicable value. This gives module and shared `sourceStatus` one stable, closed meaning.

### `Quality evidence`

A `Quality evidence` contains `scope`, the exact module-owned or shared managed-source scope; `sourceIdentity`, the exact accepted source-set identity; `universalGuidanceIdentity`, the exact universal quality-guidance identity; `stackGuidanceIdentity`, the exact applicable Stack-guidance identity or `null` when none applies; ordered concrete `findings`; ordered `actions`, including unchanged good source; `boundaryVerification`, proving that only authorized affected managed source changed; and `finalVerification`, proving the reviewed candidate was verified.

The evidence is current only while every identity exactly matches the accepted scope, source, and guidance it proves. It grants no authority to alter Program meaning, ownership, or architecture.

### `Quality currentness`

A `Quality currentness` is a mechanically discriminated value with exactly one of these shapes:

* `status` `current`, `reason` `evidence-current`, and `evidence` containing non-null exact current [Quality evidence].
* `status` `due`, `reason` equal to `source-changed`, `guidance-changed`, `source-and-guidance-changed`, or `unproven`, and `evidence` equal to `null`.
* `status` `not-applicable`, `reason` `source-neutral`, and `evidence` equal to `null`.

No other status, reason, or evidence combination is valid. In particular, stale evidence is never carried by a due value or described as current.

### `Module status`

A `Module status` contains stable `programIdentity`; its public dependencies; Machine binding summary; `sourceStatus`, one [Managed source status]; `quality`, one [Quality currentness]; `currentReview`, containing one [Review proposal] or `null`; `recovery`, one [Recovery state]; and ordered [Genesis diagnostic] `blockers`. Private helpers and native file decomposition are absent.

### `Shared source status`

A `Shared source status` contains stable managed `identity`; `sourceStatus`, one [Managed source status]; `quality`, one [Quality currentness]; the Program modules or Stack-wide capability it supports; `currentReview`, containing one [Review proposal] or `null`; `recovery`, one [Recovery state]; and ordered [Genesis diagnostic] `blockers`. It is separate from every module-owned source status and cannot be forced into one module's ownership.

### `Current activity`

A `Current activity` contains a Genesis-authored public `summary`, `state` equal to `active` or `stopping`, and the latest public progress position. It contains no worker identity, lease, thread, hidden reasoning, or caller control token. At most one current activity exists for a project.

### `Project status`

A `Project status` contains `layers`, exactly four ordered [Layer state] values for Blueprint, Program, Stack, and Machine; ordered `remainingActions` of [Project action] values; `nextAction`, containing one unambiguous [Project action] or `null`; `authorityChoices`, containing exactly two authority-decision [Project action] values only during a Blueprint and Program conflict; available [Stack choice] values; ordered [Module status] values; ordered applicable [Shared source status] values; `currentActivity`, containing one [Current activity] or `null`; `recovery`, one [Recovery state]; ordered `currentReviews` of [Review proposal] values; ordered [Genesis diagnostic] `blockers`; and boolean `complete`.

`complete` is true exactly when Blueprint and Program authority are mutually current, every required Stack choice is settled, every public Program module and every applicable shared managed-source scope has `sourceStatus` `current` with exact proof, every applicable quality value is `current` with exact [Quality evidence], recovery is settled, and no blocker, unresolved decision, proposal review, or acceptance review remains. When `complete` is true, `remainingActions`, `authorityChoices`, Stack choices, `currentReviews`, and `blockers` are empty and `nextAction` is `null`. Otherwise Genesis reports ordered remaining work and either one current action, exactly two authority choices, or blockers.

### `Genesis event`

A `Genesis event` contains namespaced `type`, stable `code`, Genesis `attribution`, concise model-authored or deterministic `summary`, structured `details`, and an ordering position. Events describe discovery, progress, proposals, quality review, verification, recovery, and completion. They never contain hidden chain-of-thought, never grant control authority, and retain one order across standalone and embedded use.

### `Lent isolated assistance`

A `Lent isolated assistance` supplies capabilities for Genesis to create one isolated model-assisted worker, perform bounded role work in isolated tentative state, receive ordered [Genesis event] values, deliver correction to the exact current worker, request that worker to stop, and close it before the transition settles.

The worker context is always newly distinct from the lender's outer user interaction. The lender may use the same underlying service, but the worker must not inherit the outer conversation or history, memory, unrelated permissions, integrations, host tentative work, or another worker's tentative state. Genesis supplies only the authority and capabilities required for the current role, validates all returned proposals, and retains private coordination identity. Unavailable, exhausted, stopped, or failed assistance returns an actionable lifecycle outcome without partial acceptance.

### `Transition options`

A `Transition options` contains `decision`, equal to `continue`, `accept`, or `reject` and defaulting to `continue`; optional `resolveFrom`, equal to `blueprint` or `program`; ordered `stackChoices`, defaulting to empty; optional `assistance`, containing [Lent isolated assistance]; and optional `onEvent`, receiving ordered [Genesis event] values.

`resolveFrom` is valid only for the current simultaneous authored-authority conflict. Choices and decisions must apply to the freshly inspected state. The options contain no proposal, workflow, worker, run, thread, lease, or state identity.

### `Adoption options`

An `Adoption options` contains ordered `selection`, defaulting to the complete project; `decision`, equal to `propose`, `accept`, or `reject` and defaulting to `propose`; optional `assistance`, containing [Lent isolated assistance]; and optional `onEvent`, receiving ordered [Genesis event] values. It contains no adoption-plan or worker identity.

### `Module change`

A `Module change` contains `kind`, exactly `move`, `rebind`, or `remove`; `module`, the stable selected Program identity; optional `newProgramIdentity`, required only for `move`; optional `machineTarget` and `environment`, permitted only for `rebind`; and no additional change fields. Removal has no destination. A move updates the explicit Program-to-Machine binding relationship to `newProgramIdentity` while preserving the existing Machine target, execution environment, and all managed source. It cannot request or imply a realization change. Any change to Machine target, environment, or managed source is a separate reviewed rebind. The value requests review and never itself authorizes installation.

### `Transition result`

A `Transition result` contains `status`, exactly `ready-for-review`, `accepted`, `rejected`, `updated`, `unchanged`, `blocked`, `stopped`, or `failed`; `action`, the one attempted [Project action]; boolean `applied`; `proposal`, containing the complete [Review proposal] exactly when status is `ready-for-review` and otherwise `null`; ordered exact `changes`; ordered [Genesis event] values; ordered per-scope [Quality currentness] values; verification evidence; ordered [Genesis diagnostic] values in `diagnostics`; `recovery`, one [Recovery state]; and `nextStatus`, the freshly derived [Project status].

A proposal has `applied` false. `accepted` and `updated` are reported only after exact-current installation and required quality and final verification. Blocked, stopped, failed, and rejected work cannot be represented as partial acceptance.

### `Guidance outcome`

A `Guidance outcome` contains `status`, equal to `delivered`, `stopping`, `no-active-work`, or `work-changed`; a Genesis-attributed `summary`; and ordered [Genesis diagnostic] values. `delivered` applies only to correction, and `stopping` only to interruption. `no-active-work` and `work-changed` are clear late-delivery failures and never start or affect another transition.

### `Command failure`

A `Command failure` contains `kind`, exactly `argument-error`, `project-selection-error`, or `execution-error`; `command`, the selected command identity or `null` when it could not be resolved; `arguments`, the exact ordered command arguments; `projectSelection`, the requested project selection or `null` when none was supplied or resolved; and one or more ordered [Genesis diagnostic] values. It contains no attempted [Project action] or [Project status].

### `Command terminal result`

A `Command terminal result` is exactly one complete [Project status], [Transition result], [Guidance outcome], or [Command failure]. Its shape is selected by the command outcome; a pre-action failure is always represented by [Command failure].
