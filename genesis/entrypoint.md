# Genesis standalone entrypoint

Presents the shared Genesis lifecycle to people and automation through one cohesive command.

## Boundary

`command`

## Uses

- [`GenesisGuide`](@/guide.md#genesisguide)
- [`adoptProject()`](@/stewardship.md#adoptproject)
- [`advanceProject()`](@/stewardship.md#advanceproject)
- [`changeModule()`](@/stewardship.md#changemodule)
- [`correctCurrentWork()`](@/stewardship.md#correctcurrentwork)
- [`inspectProject()`](@/stewardship.md#inspectproject)
- [`stopCurrentWork()`](@/stewardship.md#stopcurrentwork)

## Provides

### `genesis`

#### Parameters

* `arguments`: the ordered command arguments supplied by the invoker

#### What it does

With no lifecycle command, `help`, or `guide`, it presents `GenesisGuide`, with concise command usage first and expanded teaching on request.

It accepts one project selection, defaulting to the current project, and these lifecycle commands:

* `status` invokes `inspectProject()`.
* `next` invokes `advanceProject()` with decision `continue`; optional `--from blueprint` or `--from program` resolves only a current authored-authority conflict, and repeatable `--stack <choice>` supplies explicit current Stack choices.
* `accept` and `reject` invoke `advanceProject()` with the corresponding decision for the exact reviewed Program, Machine, reconciliation, recovery, or module proposal current when the command runs.
* `stack` displays the currently applicable choices returned by `inspectProject()` without selecting one.
* `adopt [selection...]`, `adopt --accept`, and `adopt --reject` invoke `adoptProject()` for proposal, acceptance, or rejection.
* `module status <module>` displays that module from `inspectProject()`. `module move <module> <new-program-identity>`, `module rebind <module> <machine-target> [--environment <identity>]`, and `module remove <module>` invoke `changeModule()` and produce a reviewable proposal. The global `accept` and `reject` commands accept or reject the exact current module proposal.
* `correct <guidance>` invokes `correctCurrentWork()` with the complete remaining text as one correction.
* `stop` invokes `stopCurrentWork()`.

Every lifecycle command recomputes current state when invoked. No command accepts or exposes a work lease, run identity, thread identity, saved workflow plan, proposal identity, or caller-managed state token.

The mutually exclusive global options `--json` and `--jsonl` are accepted for every lifecycle command. With neither option, output presents concise Genesis-attributed progress, proposals, diagnostics, quality findings, recovery guidance, and the final outcome. With `--json`, no values are streamed; after completion it emits one object containing exact fields `type`, equal to `genesis.result`; `command`, the selected command identity or `null` when command resolution failed; `events`, every ordered [Genesis event] accumulated during the command; `result`, the complete [Command terminal result]; and `status`, the numeric process status. With `--jsonl`, it emits each ordered [Genesis event] as one value while work is active, followed by exactly one terminal object containing `type`, equal to `genesis.result`; `command`; the complete final `result`; and numeric `status`. No event follows that terminal object.

Invalid arguments, ambiguous project selection, and other failures before a Project action is selected return a [Command failure] without inventing an attempted action or [Project status]. Late correction or stop attempts return their ordinary [Guidance outcome] and never start another transition.

#### Returns

Numeric status `0` for a successful, unchanged, ready-for-review, accepted, or rejected result; `2` for a blocked result or required review decision; and `1` for invalid input or execution failure.
