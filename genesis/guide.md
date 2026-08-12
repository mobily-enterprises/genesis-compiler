# Genesis lifecycle and integration guide

Teaches direct and embedded use of Genesis without assigning ownership of the host environment to Genesis.

## Boundary

`document`

## Uses

- [`adoptProject()`](@/stewardship.md#adoptproject)
- [`advanceProject()`](@/stewardship.md#advanceproject)
- [`changeModule()`](@/stewardship.md#changemodule)
- [`correctCurrentWork()`](@/stewardship.md#correctcurrentwork)
- [`inspectProject()`](@/stewardship.md#inspectproject)
- [`stopCurrentWork()`](@/stewardship.md#stopcurrentwork)

## Provides

### `GenesisGuide`

The guide introduces the authority order: Blueprint is the complete living product description, Program is its complete technology-independent contract, Stack is the explicit technology choice and constraint set, and Machine is the managed realization. None silently becomes authority for another, and proposal, review, acceptance, and later work remain separate transitions.

For a new product, the guide teaches a person to write the complete Blueprint, call `inspectProject()`, execute its one current [Project action] through `advanceProject()`, review the proposed Program, accept or reject it explicitly, select from the reported [Stack choice] values, and separately propose and review Machine realization. Program authoring sees only Blueprint and installed portable defaults; it neither selects Stack nor creates Machine source.

For an established product, the guide teaches how to choose an application or feature scope for `adoptProject()`, review the proposed complete Blueprint, Program, ownership, unresolved gaps, and adoption effects, and preserve existing implementation unless the accepted proposal explicitly changes it. It explains interruption recovery, input-currentness checks, dependency ordering, and why missing technology evidence blocks instead of being guessed.

For continuing stewardship, the guide explains the [Project status] returned by `inspectProject()`: ordered [Layer state] values, remaining work, one current action, explicit authored-authority choices, available Stack choices, current [Review proposal] values, module bindings, shared managed source, source status, quality currentness, recovery state, and blockers. A complete project has no invented next work. An implementation-only change is assessed against accepted Program; genuinely new behavior must first enter Blueprint and Program.

The module tutorial covers status, move, rebind, and removal through `changeModule()`. It explains that a move changes the Program identity and updates the explicit Program-to-Machine binding relationship to that new identity while preserving the Machine target, execution environment, and all managed source. It cannot request or imply a realization change; changing the Machine target, environment, or managed source requires a separately reviewed rebind, which retains required compatibility. Removal is blocked until product and implementation consumers are gone. Unmanaged files and shared Stack-managed source are never deleted as collateral.

Every Machine-accepting transition includes intrinsic quality stewardship. After applicable source work and before final verification, Genesis reviews only affected managed module and shared source against universal expectations and applicable Stack guidance, preserves accepted product meaning and architecture, reports concrete findings and improvements, and independently verifies the review boundary. A guidance-only change makes affected quality evidence due again. A source-neutral transition records quality as not applicable rather than performing ceremony.

For recovery, the guide teaches how to inspect before acting, review and accept or reject only the exact current [Review proposal], execute only proven recoverable installation state, and respond to concurrent edits or changed authority without overwriting them. Failure, interruption, unavailable or exhausted assistance, and unsafe evidence produce actionable [Genesis diagnostic] values without partial acceptance.

For embedding, the guide defines a host-neutral loop: call `inspectProject()`, display its one current action or explicit choices, call `advanceProject()` at most once, consume ordered Genesis-attributed [Genesis event] values while it runs, display the structured result and review boundary, and inspect again. A structured command failure is a [Command failure], not a fabricated transition or project status. The host may supply [Lent isolated assistance], but Genesis still restricts its authority, isolates tentative work, validates every proposed change, and remains responsible for acceptance.

Lent assistance may use the host's existing service, but every Genesis worker uses a context distinct from the lender's outer user interaction. It receives none of that interaction's conversation, memory, unrelated permissions, integrations, or tentative work. Direct and embedded use expose the same progress, correction, stopping, review, recovery, and final outcomes.

While model-assisted work is active, the host may call `correctCurrentWork()` with only the project and user guidance or call `stopCurrentWork()` with only the project. Genesis privately snapshots the exact current work and delivers the request only if that same work remains current. A late request returns an exact-current failure and never changes a later step. The host observes the same current activity and event stream as the standalone entrypoint without receiving an internal work identity.
