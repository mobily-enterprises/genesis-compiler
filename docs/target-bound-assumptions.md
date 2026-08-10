# Target-bound implementation map

This inventory records where version zero derives architecture from a Program
filename. It is a migration map: each item must either be routed through the
realization resolver or explicitly remain a compatibility shorthand.

## Counterpart and target selection

- `src/index/utils.js` owns the legacy extension list, `targetDetails()`, and
  `pairFromInput()`.
- `src/index/sync.js` resolves Program and implementation inputs, selects target
  prompts, discovers conventional auxiliaries, and schedules changed modules.
- `src/index/lifecycle.js` derives move destinations and target compatibility.
- `src/index/conversion-apply.js` repeatedly reconstructs pairs and conventional
  auxiliary roots while applying a conversion plan.
- `src/index/conversion-plan.js` requires a mechanical
  `genesis/<implementation>.md` identity.
- `src/index/conversion-contract.js` derives implementation paths from Program
  paths.

## Program graph and generated metadata

- `src/index/graph.js` attaches a mechanically derived target to every Program
  module.
- `src/index/project-index.js` joins Program, ownership, and semantic graph
  state, but currently assumes only target-bound modules can have ownership.
- `src/index/ownership.js` schema versions one and two require the primary file
  to be the mechanical filename counterpart.
- `src/index/projection.js` derives target identity directly from Program
  filenames.
- `src/index/check.js` consumes the graph/ownership join and writes per-Program
  projections.
- `src/index/validate.js` uses target derivation while resolving some Program
  references.

## Discovery, realization, and conversion

- `src/index/conversion-inventory.js` classifies supported-looking files using
  the global extension list.
- `src/index/realization-input.js` freezes neutral Program, stack knowledge,
  ownership, and source; `src/index/realization-builder.js` creates one
  complete implementation manifest; and `src/index/realization-candidate.js`
  validates and materializes its exact bindings without deriving them from a
  Program filename.
- The compact registered stack workflow is product-neutral and has no stack
  selector, resolver, or seeding agent that consumes implementation suffixes.
- Realization, conversion, and synchronization contracts describe `.js.md`,
  `.mjs.md`, `.vue.md`, and `.html.md` as installed target forms rather than
  the only valid implementation languages.

## Target-specific mechanics

- JavaScript/MJS, Vue, and HTML prompt selection is distributed through
  `src/index/runner.js`, `src/index/context.js`, and synchronization validation.
- JavaScript public-surface analysis lives in `src/index/source.js`.
- Vue and HTML structural checks live in `src/index/validate.js`.
- Target-specific prompt assets live in `prompts/javascript.txt`,
  `prompts/vue.txt`, and `prompts/html.txt`.

These mechanics become installed target adapters. Atomic installation,
concurrency checks, checkpointing, candidate repair, precious-implementation
preservation, and Program semantics remain adapter-independent.

## Environment and package assumptions

- `src/index/stack.js` rehydrates exact package-owned execution environments
  and project environment declarations from the compact component ledger.
- `src/index/context.js` supplies one broad project stack to a compiler
  candidate.
- `src/index/graph.js` discovers native package exposure relative to the
  mechanically selected target.
- `package.json` and `package.descriptor.mjs` constrain the current Genesis
  distribution and Vibe64 consumers, but remain native retained inputs.

## Compatibility destination

Legacy target-bound names remain valid shorthand:

```text
genesis/src/orders.js.md -> src/orders.js
```

Neutral Program requires explicit realization metadata:

```text
genesis/orders.md -> environment server -> src/orders.js
```

Every public command and API must use one resolver for both forms. No public
operation may independently strip `.md`, prepend `genesis/`, or infer an
established module solely from an implementation suffix once that resolver is
available.
