# Genesis near-term work

This file records near-term product work that is intentionally outside the
currently implemented scope. Historical experiment reports remain historical;
new conclusions belong here.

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

## Stack pieces and formal `seed-stack`

Status: implemented; real application re-seeding remains the immediate
acceptance test.

Genesis deliberately keeps one fluid authoritative `genesis/stack.md`. Catalog
pieces are deterministic seeds, not a second immutable file that would erase
knowledge learned by an application. The composed file has Components,
Provided, Environment, Seeding, Development, Commands, and optional Context
sections. Reusable facts live in their component block; application facts live
in Project. The ledger records origin, initial seed hash, requirements, and
conflicts.

Implemented:

- strict stack-piece Markdown parsing;
- deterministic recursive dependency ordering, cycle/conflict checks, legacy
  migration, composition, and atomic projection installation;
- built-in `nodejs`, `mysql`, `jskit`, and `jskit-mysql` pieces;
- `genesis stack add <piece...>` for zero-AI known composition;
- component/Project-aware stack self-healing without ledger mutation;
- durable `genesis seed-stack [piece...]` research with native generators,
  authoritative documentation, a disposable lab, persistent diagnostics and
  session state, and `--resume`;
- unknown-piece discovery through validated local piece proposals;
- durable private contribution proposals that can be reviewed for addition to
  the built-in Genesis catalog.

The successful JSKIT/Vue/MySQL research result remains preserved verbatim at
`stacks/incubating/jskit-vue-mysql/stack.md` as evidence for the extracted
pieces.

### Immediate acceptance work

Re-test seeding a fresh application using the LEGO-like pieces. Begin with a
small Provided statement, mechanically add `jskit-mysql`, run `seed-stack` so
the component guidance can be checked against the actual generator, then run
`init`. Compare the result with the prior successful native experiment. Keep
the generated project, research record, verification evidence, and any stack
refinements needed.

### Conservative upgrades — later

Do not overwrite fluid component blocks merely because the built-in catalog
seed hash changes. A future explicit upgrade operation must three-way reconcile
the originally installed seed, the current catalog piece, and the project's
current component block; preserve Project content; show removals and conflicts;
validate the complete stack; and make no change when provenance or intent is
ambiguous.

### Compact-surviving research note

The deterministic LEGO assembly is relatively straightforward. The existing
durable stack resolver already supplies much of the difficult self-healing
foundation. Unknown-technology research is the larger feature, but the
experiment we just completed is effectively its manual prototype.

We will continue soon after re-testing seeding of an app using the LEGO-like
stack pieces.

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
