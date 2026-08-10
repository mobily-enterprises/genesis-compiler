# Genesis near-term work

This file records near-term product work that is intentionally outside the
currently implemented scope. Historical experiment reports remain historical;
new conclusions belong here.

## Current release sequence — do not skip

The former target-bound-first sequence was superseded on 2026-08-09 by the
active Program-first realization plan. The current release gate is:

1. **Phase 8:** prove that Genesis can author Program and realize a genuine
   JSKIT application through the separate reviewed transactions, then evolve
   it through successive Program-first, observable-behavior-verified changes.
   Executable implementation-first and both-changed synchronization remain
   structurally bounded recovery/evolution paths. Stack Verify and project
   tests own their behavioral acceptance; they are not substitutes for the
   Program-first Phase 8 acceptance claim.
2. Fix compiler or Program defects exposed by that application experiment and
   repeat it until realization converges.
3. Release neutral Program identities with explicit, stable realization
   bindings and the installed concrete target adapters proven by those tests.
   Additional adapters and explicit cross-language migration remain later
   work rather than a reason to destabilize ordinary synchronization.

Genesis self-hosting is useful future evidence, but it is not Phase 9 and is
not an initial-release gate. Do not spend initial-release generation time on a
new self-host run.

The broader roadmap in `neutral-future.todo` remains useful history and future
adapter work, but its neutral Program/binding foundation is now active. Do not
let unproven additional languages replace this empirical application evidence.

### Active Program-first split implementation — 2026-08-09

`BLUEPRINT_TO_PROGRAM_TO_MACHINE_PLAN.md` is the active implementation authority.
New-project construction now has two non-writing review boundaries:

1. `blueprint init` and `program` turn the complete current high-level product
   description into accepted Program prose;
   `program --write` installs only that ready proposal.
2. Independent stack selection precedes `realize`; `realize --write` installs
   only the structurally and mechanically verified ready implementation.

The CLI/library split is implemented in the working tree and remains subject
to the end-to-end acceptance gates. `realize [Program]`, its durable lifecycle
forms, and read-only `binding` replace the ambiguous old command surface. The
one-shot `init` command, public function, private run recovery, and constructor
and reviewer roles have been removed completely. The README and external agent
prompt must keep explaining who performs each phase, which prompt or
deterministic fragment it uses, and that implementation correctness means
observable agreement with accepted Program/default meaning rather than source
or tree identity.

### Phase 8 — live application acceptance (current gate)

Re-test a fresh application in the required direction. Begin with a concise
complete product description in `genesis/blueprint.md`; run `program`, review the complete Program,
and install only that proposal with `program --write`. Independently compose
the `jskit-mysql` stack from registered pieces. Then run `realize`, review the
proposed application against Program/default meaning, and install only that
proposal with `realize --write`. Compare its observable behavior with the
concise prose, not with the prior native experiment's file tree. Keep the
generated project, Program proposal, trusted public-boundary evidence, and any
stack correction needed; require one small Program-first extension to prove
that incremental realization converges.

The implementation is right when it does what the accepted prose and named
defaults say. Source parity, helper layout, and reference-tree identity are not
acceptance criteria.

### Future work — historical self-hosting evidence

This section records the July 2026 experiment. It is historical evidence, not
current release acceptance, and it must not be treated as a reason to run
self-hosting for the initial release.

Started on 2026-07-26 in the preserved disposable repository:

```text
/home/merc/Development/current/genesis-self-host-v0-2026-07-26.SdgxRH
```

Its original clean-generation baseline was
`7c6d7e3b205e7e45027ac9833f968eaea46b0065`. The current baseline is
`731400fd8ea720e0a506b3ef83090beee72c054d`: it additionally contains the
durable synchronization Program contract and public interruption/resumption
oracles. All 51 files declared by the four ownership manifests are absent,
while Program, ownership, stack, prompts, schemas, native manifests, tests,
assets, and other retained inputs remain. The source repository passed
199/199 tests before the experiment and 201 tests after the lifecycle repair.
Those are historical snapshots of that July worktree, not current-suite counts
or acceptance evidence. Update this section only with historical experiment
context needed to interpret the preserved run.

Parity in this experiment means equivalent public capabilities, observable
behavior, effects, failures, and consumer contracts. It explicitly does not
mean identical files, private helpers, algorithms, formatting, or internal
decomposition. A test that imports a private implementation helper is
implementation-specific evidence and must not automatically be treated as a
failure of a different valid realization.

First material result: the clean compilation of `genesis/src/index.js.md`
reached the hard sixty-minute Codex limit after drafting a nearly complete
fresh compiler implementation. Genesis then deleted the candidate workspace,
retained no private run/session record, and left the target worktree unchanged.
This lost approximately one hour of valid work before mechanical validation.
Classification: compiler lifecycle defect, not a Program omission and not a
candidate implementation failure. Large atomic compilation must preserve its
candidate workspace, Codex session identity, events, diagnostics, and resume
state across timeout or interruption; a fixed one-hour ceiling must not make
completed work disposable.

Lifecycle repair implemented on 2026-07-26: ordinary module synchronization now
uses a context-bound private candidate below Git metadata, records the Codex
thread as soon as it is announced, imposes no wall-clock timeout, and preserves
the workspace, isolated Git state, raw events, reports, and accumulated
validation diagnostics on interruption or failure. Repeating the identical
command resumes automatically; changed context discards the stale run.
Successful, blocked, and completed dry-run candidates are removed. Public
simulated-Codex tests prove overflow preservation, signal-cancellation
preservation, exact workspace/thread resumption, convergence, and stale-context
invalidation. At that point the deterministic suite passed 201 tests; this is
a historical count, not current evidence. The next step recorded then was a
real clean self-host compilation. A new self-host attempt is deferred until
after the initial release and requires a separate future decision.

Second material result: the repaired real compile ran for approximately 101
minutes, safely beyond the removed one-hour limit. Sol produced `src/index.js`
plus 46 private modules, completed extensive syntax, linkage, Program,
projection, stack, Git-isolation, lifecycle, and representative integration
checks, and returned a valid structured report. Genesis preserved the complete
candidate but rejected it because the retained oracle ownership manifest still
required `src/index/stack-add.js`; the new implementation used a different
private decomposition. This is not by itself a parity failure. Clean generation
must permit a new private auxiliary inventory and replace stale realization
metadata after validation, while evolutionary synchronization must continue to
preserve extant owned implementation.

Genesis then correctly requested a diagnostic repair, but resuming the
101-minute Codex thread failed because that thread had exhausted its model
context window. The durable run remains intact at:

```text
/home/merc/Development/current/genesis-self-host-v0-2026-07-26.SdgxRH/.git/genesis/synchronization/1e2b285a478f190bb1b2590f41194b76fdf204d2e7ca6d113f0bf1a4dd6dce10
```

Required lifecycle rule: a context-exhausted Codex session is not a terminal
candidate failure. Genesis must retain the same workspace and accumulated
diagnostics, clear only the unusable thread identity, and continue in a fresh
pinned Sol/xhigh thread. This is session rollover, not candidate restart.

## Implemented foundation: strict single-file synchronization and import

This narrow behavior is now part of the synchronizer and is protected by
public black-box tests. Keep it stable while adding broader conversion modes.

### Existing Genesis module

- Supplying a target-bound Genesis Markdown file selects that module.
- Supplying an implementation primary resolves to its existing Genesis module.
- Supplying an owned auxiliary must refuse, identify its exact Genesis owner,
  and tell the caller to synchronize that owner.
- Multiple ownership claims must block.
- Reverse ownership resolution must use the committed ownership index rather
  than mechanically inventing a Markdown counterpart.

### Unowned implementation

- `genesis sync src/name.js` must not make an architectural assumption.
- `genesis import src/name.js` is the developer's explicit declaration that
  `src/name.js` is the primary of a new Genesis module.
- An existing mechanical Genesis counterpart with missing ownership is an
  incomplete module, not a new module.
- Single-file import must not silently claim a same-named directory or other
  unowned local implementation.
- When the selected file cannot be understood as a closed module without
  deciding ownership of additional unowned project files, single-file import
  must refuse and direct the developer to project-level conversion.

The deterministic suite uses small synthetic Git repositories whose correct
ownership is known exactly and simulated runners that never invoke an LLM.
Release validation also includes a disposable real pinned Sol/xhigh import.

Validation on 2026-07-24 used the real CLI against one committed standalone
JavaScript invoice module in a disposable repository. The first run rejected
all candidates because the Atomic prompt did not state the exact no-dependency
body required in a newly created `genesis/types.md`. After adding that canonical
structure to the general prompt, the unchanged fixture succeeded on its first
candidate. It created one Program module, two shared complex types, one
primary-only ownership manifest, and one deterministic projection; left the
JavaScript byte-identical; passed `genesis check` and runtime assertions; and
immediately reported `NO_CHANGE` through reverse ownership lookup.

## Compact stack and Agent Skills

Status: implemented; Phase 8 Program-first live-application realization is the
remaining acceptance test.

`genesis/stack.md` is only the small, reviewable technology component ledger.
`genesis stack init`, `stack list`, and `stack add` are deterministic and use no
AI. Hydrated commands, environments, capabilities, and hashes live in the
generated `.genesis/stack.json` projection rather than expanding the ledger.
Application meaning belongs only in the living Blueprint and Program.

During realization, each registered technology resolves one standards-compliant
Agent Skill plus a Genesis-only technology profile. The initial release uses
only exact registered local resources; it has no scanning, marketplace,
research, contribution, or stack-generation workflow. An unknown technology is
unsupported until its skill, profile, and deterministic stack piece are added
deliberately to their owning libraries.

## Very soon: whole-codebase Genesis reconstruction

Status: high-priority deferred mode. It is not part of the single-file work
above.

Genesis needs a separate operation for a wholly non-Genesis legacy codebase
whose existing physical structure cannot be trusted as its semantic
architecture.

This operation is distinct from:

- synchronization of an established Genesis module;
- explicit import of one closed implementation file; and
- the existing preservation-first `genesis convert`, which assimilates a
  project while preserving its precious implementation.

The reconstruction operation treats the complete legacy project as behavioral
and architectural evidence. It creates a **new, separate Genesis-first
codebase** with the same externally observable program, while allowing its
module boundaries, private file organization, helper decomposition, and tests
to be rebuilt.

### Read and write boundary

- The architectural planner may read the complete relevant legacy project:
  implementation, tests, manifests, configuration, routes, registrations,
  documentation, and retained structured inputs.
- It must exclude dependencies, secrets, runtime state, and generated output
  unless an explicitly reviewed reason requires them as evidence.
- Planning may write only its proposal.
- Reconstruction writes only to a separate destination. It must never
  restructure or overwrite the legacy project in place.

Full-project knowledge does not require concatenating every byte into one
prompt. A repository-aware planner may search and read the complete read-only
project, supported by deterministic inventories and source graphs. No source
file may be silently omitted merely because the original directory layout made
it inconvenient to discover.

### Required architectural work

The operation must:

1. Discover every real external boundary, including package exports, commands,
   framework entrypoints, routes, protocols, documents, and application
   startup behavior.
2. Determine the smallest comprehensible set of Genesis modules and public
   symbols.
3. Treat tests as behavioral evidence without preserving exports that exist
   only for white-box testing.
4. Keep a callable public only when it is externally invoked or intentionally
   shared by at least two independent production modules.
5. Classify every relevant legacy file as evidence for a public module,
   private implementation, a test, a retained artifact, generated/vendor
   material, unused code, or an unresolved item.
6. Produce a reviewable architecture proposal containing public modules,
   symbols, ownership, intended implementation layout, retained inputs, test
   strategy, uncertainties, and every proposed external-contract change.
7. Block rather than guess when the external contract or architectural intent
   cannot be established.
8. After review, author the complete Genesis source, ownership metadata,
   managed implementation, and public-facing tests in the new destination.
9. Build and exercise the reconstructed project, repairing implementation
   defects while reflecting genuine missing program meaning back into Genesis.
10. Compare externally observable behavior and exact public surfaces. Textual
    equality, original helper boundaries, and private file correspondence are
    not success criteria.

The first version should remain grounded in the currently supported concrete
targets, especially `.js.md` and `.mjs.md`. Architecture-independent targets,
general plugins, and `.gen.md` remain separate future work.

### Adversarial evaluation

Use deterministic synthetic repositories first so the intended public and
private architecture is objectively known. Include:

- flat and misleading directory layouts;
- distant single-consumer helpers;
- genuinely shared operations;
- forwarding exports and barrel files;
- test-only exports;
- cycles and dynamic registration;
- commands plus library entrypoints; and
- files that must cause a blocked architectural decision.

Then exercise the operation against a disposable copy of
`/home/merc/Development/current/json-rest-api`. That repository is a useful
real adversarial corpus because it has a forwarding package entrypoint, many
public plugins, deep helper trees, large implementation modules, and extensive
tests. Begin with proposal-only planning; never modify the original repository.

The command name and final user interface for reconstruction remain undecided.
Do not overload existing `sync`, `import`, or preservation-first `convert`
semantics merely to avoid adding a clearly distinct operation.
