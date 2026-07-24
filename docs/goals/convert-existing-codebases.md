# Goal: Convert existing codebases into Genesis projects

Implement the first complete Genesis v1 existing-codebase conversion workflow
in this repository:

`/home/merc/Development/current/genesis`

Use the current clean `main` branch as the foundation. The package is
`genesis-compiler`, the executable is `genesis`, and the repaired V2
synchronization engine must be preserved rather than replaced.

## Objective

Make Genesis able to inspect an existing or partially Genesis-compliant Git
repository, determine which implementation files remain unmanaged, propose the
smallest correct Genesis module architecture, and convert an explicitly
selected scope while preserving the existing implementation.

This is assimilation, not regeneration. Do not delete and recreate a working
implementation.

This goal is also distinct from the planned whole-codebase reconstruction mode
recorded in `TODO.md`. Reconstruction will use a complete legacy repository as
evidence to create a separate, newly organized Genesis-first codebase. That
stronger operation is deliberately outside this preservation-first converter.

## Fixed v1 model

- Human-authored readable source lives below `genesis/`.
- Tool-managed project metadata lives below `.genesis/`.
- Worktree-private checkpoints and conversion journals live below
  `.git/genesis/`.
- Rename the existing `program/` convention to `genesis/`.
- Rename generated `.program/` paths to `.genesis/`.
- `@/` resolves from the visible `genesis/` root.
- Target mapping remains concrete and mechanical:
  - `genesis/src/a.js.md` maps to `src/a.js`.
  - `genesis/src/a.mjs.md` maps to `src/a.mjs`.
  - `genesis/src/A.vue.md` maps to `src/A.vue`.
  - `genesis/public/a.html.md` maps to `public/a.html`.
- Do not implement `.gen.md`, arbitrary target selection, plugins, or
  architecture-independent compilation.
- Unsupported implementation types are preserved as final artifacts.

## Implementation ownership

Genesis Markdown must remain entirely free of private implementation details.
Do not add an `Owns` section.

Every target-bound Genesis module instead has a committed machine-readable
ownership manifest:

```text
genesis/src/index.js.md
→ .genesis/ownership/src/index.js.md.json
```

The minimal manifest records:

- its schema version;
- the Genesis module path;
- exactly one primary implementation path;
- zero or more exact auxiliary implementation paths; and
- each file's role as primary or auxiliary.

It must contain no behavior, symbols, descriptions, hashes, private function
names, or hidden semantic decisions.

Ownership rules:

- Paths are exact, normalized, project-relative paths. Globs, absolute paths,
  `..`, and symlink escapes are invalid.
- The primary path must equal the mechanical counterpart of the Genesis
  filename.
- One implementation file may have only one owner.
- Auxiliary files never receive separate Genesis modules merely because their
  extension is supported.
- Ownership changes are installed atomically with their implementation
  changes.
- Private file reorganizations update only implementation and ownership
  metadata, not Genesis Markdown.
- `.genesis/index/**/*.md.json` remains a pure deterministic projection of
  Markdown and must not contain ownership.
- The shared in-memory project index joins semantic projections and ownership
  manifests for the City, file manager, converter, and scheduler.

## Public architecture rule

A callable belongs in Genesis only when:

1. it is invoked externally through the package, command, framework, route, or
   application boundary; or
2. it is intentionally used by at least two independent production modules.

Tests do not make a symbol public. Single-consumer helpers, test-only exports,
unused exports, temporary helpers, private decomposition, algorithms, and
language mechanics remain implementation details.

## Conversion command

Implement:

```text
genesis convert [path...]
genesis convert [path...] --write
genesis convert --resume
```

The default command is non-writing. It creates and persists an exact,
reviewable plan and reports:

- complete Genesis modules;
- partial modules;
- owned primary files;
- owned auxiliaries;
- supported unowned files;
- unsupported final artifacts;
- tests;
- generated or ignored files;
- missing owned files;
- ownership conflicts;
- orphaned Genesis modules;
- proposed module boundaries;
- proposed public-surface reductions;
- required test migrations; and
- required implementation reorganizations.

Path arguments restrict the adoption scope, but conversion may inspect bounded
read-only evidence elsewhere to understand production consumers, tests,
package entrypoints, dependencies, and existing Genesis interfaces. Every
proposed write outside the selected physical scope must be explicitly reported
before `--write`.

The converter must never assume that every unowned supported file deserves its
own Genesis module. It must first determine whether the file is a public
module, private auxiliary, command or framework entrypoint, test, generated or
vendor file, final artifact, or unused code.

## Partial compliance

Handle these states deterministically:

- Valid Genesis, implementation, projection, and ownership: verify and
  preserve.
- Genesis plus implementation but missing ownership: classify as partial and
  propose ownership.
- Implementation only and unowned: classify and propose assimilation.
- Genesis only: propose creation of the missing implementation.
- Owned auxiliary: never create another Genesis module.
- Duplicate ownership: block.
- Missing owned file: emit an explicit diagnostic.
- Unsupported unowned file: preserve as a final artifact.
- Supported but intentionally unmanaged, vendor, or generated source: support
  a minimal explicit final-artifact exception mechanism.
- No actionable gaps: report convergence without invoking AI or changing
  state.

## AI responsibilities

Use deterministic tools for inventory, parsing, import and export graphs,
ownership validation, projections, Git state, and verification.

Use fresh, versioned, pinned Codex Sol/xhigh prompts only for semantic work that
deterministic tools cannot perform:

- proposing minimal public module boundaries;
- deciding which apparent exports are real public interfaces;
- proposing behavior-preserving implementation reorganization;
- migrating white-box tests to public behavior;
- authoring concise Genesis Markdown; and
- resolving conversion diagnostics.

Do not rely on conversational memory. Persist prompt versions, plans,
decisions, completed modules, evidence, and pending work in the conversion
journal.

Unit tests must use simulated runners and must never call a real LLM.

## Write and resume safety

- Planning may inspect a dirty repository read-only.
- `--write` requires a compatible reviewed plan and a safe Git starting state.
- Genesis must not create, switch, commit, merge, or delete user branches.
- It must not auto-commit ordinary project history.
- Record the starting branch and commit and reject incompatible resume
  attempts.
- Apply one coherent module migration at a time using existing guarded
  candidate installation and private accepted checkpoints.
- Preserve successfully accepted modules across interruption.
- Never mark a partially migrated module complete.
- Do not overwrite concurrent user edits.
- Produce clear discovery and progress logs.
- Re-running conversion after success must converge to no changes and no AI
  call.

## JavaScript v1 organization

For JavaScript and MJS, use the established convention:

```text
src/name.js             public primary module
src/name/*.js           private owned implementation
```

The converter may reorganize existing JavaScript into that form when necessary,
but only through a reviewed plan and with behavior-preserving tests. Other
supported technologies retain their existing built-in handler rules. Do not
design a general plugin system.

## Library design

Keep the public API minimal. Add at most one public project-level operation such
as `convertProject()`. All scanning, planning, ownership, journal, and migration
helpers remain private under the existing owned implementation structure.

## Preserve existing behavior

- Preserve the current atomic import, compile, synchronization, check,
  projection, prompt, Git checkpoint, locking, rollback, and validation
  behavior.
- Preserve the pinned isolated runner and its safety hardening.
- Do not publish npm packages.
- Keep `package.json` private until a separate release task.
- Do not modify Vibe64 or Vibe64 Online copies. Work only in the standalone
  Genesis repository.

## Tests and acceptance

Add public black-box tests proving:

1. `program/` and `.program/` have been completely migrated to `genesis/` and
   `.genesis/`.
2. Ownership manifests are deterministic and reject traversal, symlinks,
   duplicate claims, invalid primaries, missing files, and malformed schemas.
3. Semantic `.md.json` projections remain ownership-free.
4. Whole-project discovery correctly classifies complete, partial, unowned,
   auxiliary, final, test, generated, missing, and conflicting files.
5. A partially compliant tree converts only what remains.
6. A scoped subtree conversion does not silently mutate unrelated modules.
7. Tests cannot force a helper into the public Genesis surface.
8. A single-consumer helper becomes a private owned auxiliary rather than a
   Genesis module.
9. Unsupported final artifacts remain byte-identical.
10. Dry planning changes no project file or private accepted state.
11. `--write` consumes the reviewed compatible plan.
12. An interrupted run resumes without repeating accepted modules.
13. A changed branch, base, plan input, or concurrent file blocks unsafe resume
    or application.
14. A successful second conversion produces no changes and no AI call.
15. All existing Genesis package tests continue to pass.

## Mandatory self-conversion

Whenever evaluating whether `genesis convert` actually works, use the real
source code of `genesis-compiler` from:

`/home/merc/Development/current/genesis`

Do not use a toy application as the principal integration proof.

Never run destructive conversion experiments directly against the active
development worktree. At a verified commit, create a disposable independent
Git clone or snapshot of Genesis and run the experiments there with the pinned
Sol/xhigh runner.

Maintain these self-conversion scenarios:

### Existing partial Genesis project

Run conversion against an exact copy of the normal Genesis repository.

It must preserve existing Genesis Markdown and implementation, create or repair
only missing ownership or conversion metadata, pass the complete Genesis test
suite, and converge on the second run.

### Source-only legacy project

In a disposable copy, remove the `genesis/` source and `.genesis/` metadata
while preserving the actual Genesis implementation, prompts, schemas, package
files, and tests.

Run `genesis convert --write`.

This is the principal proof that Genesis can assimilate a real existing
codebase. It must discover a minimal public architecture, avoid exposing
private helpers, produce readable Genesis files, assign exact ownership,
migrate tests only where necessary, and leave a working Genesis compiler.

### Partially converted project

In a disposable copy, retain only some Genesis modules and ownership manifests.

Run scoped and whole-project conversion. It must preserve compliant modules and
convert only missing or inconsistent areas.

### Convergence

Run `genesis convert` again after every successful scenario. It must report no
remaining work, perform no AI call, and create no diff.

For every self-conversion scenario:

- run the complete public Genesis test suite;
- check the exact public export surface;
- check CLI behavior;
- check ownership completeness and non-overlap;
- check semantic projections;
- record all AI repairs and classify whether each revealed a converter defect,
  prompt defect, Genesis omission, or ordinary implementation choice;
- preserve a concise report in the Genesis repository; and
- remove disposable clones after retaining the report and necessary
  diagnostics.

Small synthetic fixtures remain appropriate for traversal, symlink, conflict,
interruption, malformed-schema, and race-condition tests. They are supporting
tests, not evidence that real conversion works.

## Deferred, not implemented

Do not implement clean whole-project regeneration or generation comparison in
this goal. Record a concise explicit future requirement:

A later isolated command will regenerate implementation from Genesis source,
run public tests and verification, and compare observable behavior, public
surfaces, ownership inventories, performance or size criteria, and other
predetermined evidence. It must not overwrite the precious current
implementation, and private decomposition differences are not failures by
default.

Do not implement `.gen.md`, arbitrary realization selection, general
technology plugins, or a separate deslop subsystem.

## Delivery

Work persistently through implementation, tests, self-conversion, and cleanup.
Inspect changes for duplicated helpers, accidental public exports,
implementation leakage into Genesis Markdown, and needless abstraction.

Commit verified work in coherent commits. Finish with a concise report
containing commands, results, remaining limitations, and commit hashes.
