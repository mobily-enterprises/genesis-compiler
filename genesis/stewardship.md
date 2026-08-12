# Genesis stewardship library

Provides one technology-neutral lifecycle for compiling product authority, adopting valuable existing work, and keeping a managed Machine current.

## Boundary

`library`

External consumers: Embedding development environments invoke this lifecycle library to inspect and steward a project.

## Uses

- Nothing outside this file.

## Provides

### `inspectProject()`

#### Parameters

* `project`: the project to inspect

#### What it does

It performs a read-only inspection without invoking model assistance, changing project state, repairing derived information, or acquiring a caller-visible work identity.

It validates the complete Blueprint and Program authorities, named semantic defaults, explicit Stack choices, Program dependencies, Machine bindings, managed module source, separately managed shared source, public behavior evidence, recovery state, and current proposals. It reports Blueprint, Program, Stack, and Machine in dependency order, followed by ordered remaining work and one unambiguous current [Project action]. When the project is complete it reports completion and no action. When blocked it reports the reason and required correction or decision. When Blueprint and Program both changed, it reports two explicit authority-decision actions and selects neither.

Inspection derives its action from current evidence every time and never reads a stored workflow plan. Each module and applicable shared managed-source scope receives the closed `sourceStatus` vocabulary defined by [Managed source status]. Quality is reported as a [Quality currentness] discriminated value. Changed source, changed applicable quality guidance, or both make quality due; current quality contains exact evidence bound to the accepted source and current universal and Stack guidance; a source-neutral transition is not applicable.

It also reports any model-assisted work currently exposed for the project. At most one such activity is exposed, and its public description contains Genesis attribution and progress state but no lease, run token, thread identity, or private worker reasoning.

#### Returns

The current [Project status].

### `advanceProject()`

#### Parameters

* `project`: the project to advance
* `options`: an optional [Transition options] object defaulting to decision `continue` with no authority resolution, Stack choice, lent assistance, or event receiver

#### What it does

It begins by recomputing the same complete state as `inspectProject()`. It validates that every supplied decision, authority resolution, and Stack choice applies to that exact state, performs at most one current transition, and stops. It never follows a saved workflow sequence and exposes no state token.

A `continue` decision may initialize an absent Blueprint skeleton; propose Program from the complete changed Blueprint; propose Blueprint from the complete changed Program; present explicit Stack choices; propose Machine realization; assess or synchronize one due module in dependency order; repair derived information explicitly; or review or execute proven recoverable installation. A simultaneous Blueprint and Program change performs nothing until `resolveFrom` explicitly chooses the winner. Genesis never merges them. Program authoring receives only complete Blueprint authority and installed portable defaults, never Stack, Machine, tests, or implementation evidence. Program-to-Blueprint reconciliation likewise treats Program as the chosen authority. Updating either authored layer does not update Machine in that transition.

A reviewable proposal changes no public project state. While review is current, `continue` stops at its review action and requires the explicit applicable acceptance, installation, or rejection decision. This applies equally to recovery proposals. Acceptance or installation revalidates the exact authority, proposal, source, ownership, Stack, and recovery inputs. Rejection abandons only safe tentative work. Proposal, review, installation, Stack selection, and later realization are never collapsed.

Machine realization and synchronization preserve existing owned and unowned implementation unless accepted Program or reviewed architecture requires a change. Program changes direct Machine work. An implementation-only change is assessed against accepted Program and may be retained only when it conforms; behavior not authorized by Blueprint and Program blocks with guidance to update product authority first. Related modules are handled in dependency order. Stable Program identities, explicit Machine bindings, private auxiliaries, and separately managed shared infrastructure remain distinct.

Every transition that could accept changed managed Machine source enforces intrinsic quality stewardship after candidate source work and before final verification and acceptance. The review applies universal quality expectations and applicable Stack guidance to exactly the affected module-owned and shared managed source. It removes needless duplication and accidental complexity, improves clarity and maintainability, and identifies source that is difficult to reason about or plainly unsound while preserving accepted product meaning and reviewed architecture. It may leave good source unchanged, but it reports concrete findings and actions for every applicable scope. Genesis independently proves that no unauthorized source, Program, ownership, or architecture changed during the review.

A change to applicable quality guidance makes affected source visibly due even when source did not change. That guidance-only review completes before acceptance and produces evidence against the new guidance. A transition that changes no managed source and has no applicable guidance change records `not-applicable` with reason `source-neutral`. Quality is intrinsic and has no separately invocable or optional action. No Machine result is accepted unless every applicable module and shared scope has exact current [Quality evidence].

Before acceptance Genesis validates complete contracts, dependencies, Stack compatibility, ownership, public behavior, candidate changes, review scope, final verification, and exact input currentness. Tentative model work receives only role-required authority and isolated tentative source. Concurrent edits, changed authority, conflicting ownership, ambiguous evidence, and unexpected writes block. Multi-file installation is recoverable without treating partial installation as acceptance, and unsafe recovery produces actionable guidance.

Model-assisted transitions emit concise ordered [Genesis event] values through the supplied receiver. Events contain Genesis attribution and useful progress summaries rather than hidden chain-of-thought. Genesis either uses its own isolated assistance or supplied [Lent isolated assistance]. Even when lent assistance uses the lender's existing service, Genesis requires a new worker context distinct from the lender's outer interaction and excludes that interaction's conversation, memory, unrelated permissions, integrations, and tentative work. Tentative work remains isolated from the public project. At most one model-assisted operation is exposed for the project. Genesis privately retains any coordination identity the worker needs; callers never receive or manage it.

#### Returns

A [Transition result] containing the one attempted action, review state, exact changes, ordered events, quality currentness and evidence, verification, diagnostics, recovery guidance, and freshly derived next status.

### `adoptProject()`

#### Parameters

* `project`: the established project to adopt
* `options`: an optional [Adoption options] object defaulting to the complete project, decision `propose`, no lent assistance, and no event receiver

#### What it does

With decision `propose`, it studies the selected application scope and meaningful relationships needed to understand it. It uses explicit Stack context to interpret Machine evidence but never lets technology or existing source invent product meaning. It proposes one complete Blueprint, one complete technology-neutral Program, stable Program-to-Machine bindings, classification of module-owned source and separately managed shared source, unresolved gaps, required source or test changes, and a recoverable adoption plan.

The proposal distinguishes public product behavior from private helpers, tests, assets, generated material, runtime state, and unresolved evidence. It minimizes Program boundaries according to genuine external entry and shared production use. Existing implementation is precious and remains unchanged unless the reviewed proposal names an exact necessary change. Missing or conflicting technology context, ambiguous public behavior, or incomplete ownership evidence blocks rather than being guessed.

Decision `accept` installs only the exact current reviewed proposal after rechecking every inspected input. Decision `reject` abandons only safe tentative adoption work. No caller supplies a plan identity or work token. Interrupted installation continues only from states Genesis can prove and never repeats an accepted action.

If adoption changes managed Machine source, or applicable quality guidance changed for adopted source, it applies the same intrinsic module and shared-source quality review, scope validation, final verification, and current evidence required by `advanceProject()` before acceptance. Source-neutral adoption records quality as not applicable. Adoption never exposes quality as an optional operation.

Model-assisted planning and source work use the same isolated worker-context requirement, ordered Genesis-attributed events, single-current-work rule, live correction and stopping behavior, and authority restrictions as `advanceProject()`.

#### Returns

A [Transition result] containing the complete review proposal or the accepted, rejected, blocked, stopped, or failed adoption outcome.

### `changeModule()`

#### Parameters

* `project`: the project containing the module
* `change`: the requested [Module change]
* `options`: an optional [Transition options] object defaulting to decision `continue` with no lent assistance or event receiver

#### What it does

It recomputes the selected module's Program identity, dependencies, production and implementation consumers, Machine binding, owned source, shared-source relationships, quality state, and current recovery evidence.

A move changes the Program identity and updates the explicit Program-to-Machine binding relationship to that new identity while preserving accepted behavior, the existing Machine target, execution environment, and all managed source. It updates exact Program dependencies and implementation relationships without inferring meaning from filenames. A move cannot request or imply a realization change. Any change to the Machine target, execution environment, or managed source requires a separate reviewed rebind. A rebind proposes a different explicit Machine realization while preserving required public compatibility and accepted Program behavior. A removal blocks until no product, implementation, test, package, or other reviewed consumer remains, and it never removes unmanaged source as collateral.

The first invocation produces a complete reviewable proposal and changes nothing. An explicit `accept` revalidates and installs only that proposal; `reject` safely abandons it. No operation accepts an unseen architectural or destructive change, and no caller-managed proposal token is used.

Any accepted module transition that changes managed source, or whose applicable quality guidance changed, applies the same intrinsic automatic quality review, affected-source boundary validation, final verification, and current [Quality evidence] required by `advanceProject()`. A source-neutral metadata-only change with no guidance change records quality as not applicable. Changed behavior not already authorized by Blueprint and Program is refused.

#### Returns

A [Transition result] containing the proposal or completed module transition and the freshly derived project status.

### `correctCurrentWork()`

#### Parameters

* `project`: the project whose current work may be corrected
* `guidance`: non-empty user guidance for the active model-assisted work

#### What it does

Genesis privately snapshots the exact model-assisted work current for the project, then attempts to deliver `guidance`. Delivery succeeds only if that same work is still current at the delivery point. The guidance may affect only that tentative work and can never start, alter, or spill into a later transition.

If there is no active work, it reports `no-active-work`. If the work changes or ends between the private snapshot and delivery, it reports `work-changed`. The caller supplies no work identity, lease, run token, thread identity, or state token.

#### Returns

A [Guidance outcome] with status `delivered`, `no-active-work`, or `work-changed`.

### `stopCurrentWork()`

#### Parameters

* `project`: the project whose current work may be stopped

#### What it does

Genesis privately snapshots the exact model-assisted work current for the project, then attempts to request its interruption. Delivery succeeds only if that same work is still current. A successful request makes the active transition produce its ordinary stopped, recoverable outcome and cannot stop a later transition.

If there is no active work, it reports `no-active-work`. If the work changes or ends before delivery, it reports `work-changed`. The caller supplies no internal work identity or control token.

#### Returns

A [Guidance outcome] with status `stopping`, `no-active-work`, or `work-changed`.
