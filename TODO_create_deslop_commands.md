# TODO: Create controlled deslop commands

## Decision

Genesis should eventually provide two explicit implementation-refinement
operations:

```text
genesis deslop --changed
genesis deslop --all
```

The formal internal term may be *implementation refinement*, but `deslop` is
the intended concise CLI term.

Deslop must remain separate from ordinary compilation and synchronization.
`genesis sync` should continue to make the smallest correct change. It must not
silently expand every compilation into a broad refactor.

Both deslop scopes should preview by default. Installing the reviewed result
should be explicit:

```text
genesis deslop --changed
genesis deslop --changed --write

genesis deslop --all
genesis deslop --all --write
```

No scope should be implied by a bare `genesis deslop`; the caller must choose
`--changed` or `--all`.

## Why this is needed

Genesis already checks Program conformance, public surfaces, linkage, syntax,
native verification commands, and obvious runtime errors. Initialization also
has a constructor self-check and an independent read-only conformance review.

Those checks primarily establish correctness. They do not systematically find
implementation-quality problems such as:

- repeated helpers or configuration;
- unnecessary abstraction and indirection;
- framework APIs reimplemented by hand;
- awkward or non-idiomatic technology usage;
- public exports that have no genuine independent consumer;
- bloated modules or speculative extension points;
- duplicated resource, error, environment, or lifecycle handling;
- code that works but is needlessly difficult to reason about.

A generic instruction to “clean up the code” is not safe. Earlier experiments
showed that an unconstrained deslop pass can make code worse, introduce churn,
or change behavior. Genesis therefore needs bounded scope, technology-specific
guidance, frozen semantics, reviewable findings, and verification.

## Technology-specific `## Deslop` contributions

Each stack piece may provide an optional `## Deslop` section. This is the best
place to record the pitfalls and safe refinements particular to that
technology.

For example, a stack piece may describe:

- framework-native patterns that should be preferred;
- common accidental abstractions or duplicated plumbing;
- generated or framework-owned files that must not be edited;
- resource and lifecycle handling expected by that technology;
- implementation shapes that are technically valid but conventionally wrong;
- safe simplifications that preserve public behavior;
- technology-specific checks to perform while reviewing a refinement.

The stack-piece contract would therefore allow:

```markdown
# Stack piece: nodejs

...

## Deslop

- Keep the externally meaningful export surface minimal.
- Do not retain duplicate path, error, or process-lifecycle helpers.
- Use one consistent module system and the project's established conventions.
```

Mechanical stack composition would produce one project section with an
origin-labelled contribution from each installed technology:

```markdown
## Deslop

### `nodejs`

...

### `jskit`

...

### `mysql`

...

### `jskit-mysql`

...

### Project

...
```

This remains mechanically composed. AI does not merge or paraphrase the
pieces. During a deslop operation, the refinement agent receives only the
blocks applicable to the affected module's execution environment and selected
components.

The section boundaries are:

- `Development` explains architecture, ownership, module boundaries, and where
  implementation belongs.
- `Deslop` explains how to improve existing implementation without changing
  its meaning or public architecture.
- `Commands` explains how to prepare, run, and verify the project.

Native linting and formatting commands remain under `Commands`; `Deslop` must
not duplicate them as prose.

## `genesis deslop --changed`

This is the conservative everyday operation.

It should:

1. Determine the changed paths from Git relative to `HEAD`, or to an explicit
   `--base <revision>` when supplied. In an unborn repository, all current
   implementation paths are changed.
2. Map changed implementation through Genesis ownership metadata to its
   established Program modules.
3. Read each affected module completely, including its owned auxiliaries,
   Program, relevant types, applicable stack context, and the changed diff.
4. Audit only those changed modules and record concrete findings.
5. Permit writes only within the affected modules' reviewed implementation
   boundaries and only when required by a recorded finding.
6. Avoid unrelated cleanup in mature, unchanged modules.
7. Run deterministic Genesis validation and applicable stack verification.
8. Produce a complete preview; install only with `--write` after revalidating
   Git, Program, stack, ownership, implementation inputs, and the candidate.

Unowned changed production source must not be silently adopted or rewritten.
Genesis should report it and direct the developer to `import` or `convert` as
appropriate.

The changed mode may read surrounding implementation as evidence, but it must
not use that read access to broaden its write scope casually. A cross-module
problem that cannot be fixed inside the reviewed affected modules should be a
reported full-application finding rather than an opportunistic rewrite.

## `genesis deslop --all`

This is a deliberate whole-application operation.

It should not place the complete application and one large cleanup instruction
into a single agent turn. Instead it needs a durable two-stage workflow:

1. A read-only whole-project audit creates a frozen, machine-readable findings
   ledger. Each finding names its evidence, affected owned modules, applicable
   stack rule, risk, and intended invariant-preserving improvement.
2. Genesis applies accepted findings module by module through exact ownership
   boundaries, using bounded implementation agents and a durable journal.

The full operation should be interruptible, resumable, and abortable. Resume
must reuse the frozen audit, candidate state, and diagnostics rather than
restarting with a new interpretation. Independent modules may later be
processed concurrently only when their complete write sets do not overlap.

Project-wide duplication and inappropriate shared abstractions can be found by
the audit. Any resulting edit must still have an explicit owner and reviewed
write set. Internal files may be reorganized only inside that contract, with
ownership metadata updated atomically when necessary.

## Immutable safety contract

Both modes must enforce all of the following:

- Program meaning is frozen.
- `Uses`, `Provides`, types, public boundaries, routes, commands, transport
  contracts, observable effects, and meaningful failures cannot be weakened or
  silently changed.
- Public exports cannot be added or removed merely to make an implementation
  look cleaner.
- Program and stack files are read-only inputs to the refinement operation.
- Tests and verification expectations cannot be edited or weakened.
- Retained data, migrations, native lock state, framework-owned projections,
  generated artifacts, and other protected files remain governed by the
  applicable stack rules.
- Every implementation edit must address a concrete frozen finding.
- Speculative abstractions, anticipated future requirements, formatting-only
  churn, and unrelated rewrites are forbidden.
- The resulting candidate must satisfy deterministic Program, ownership,
  linkage, target-adapter, and source-boundary checks.
- All applicable stack verification commands must pass.
- Installation is atomic and concurrency-safe.
- Re-running the same deslop scope on unchanged inputs must converge without
  further edits.

An implementation problem that reveals missing public behavior is not a
deslop repair. It requires an intentional Program change followed by ordinary
synchronization.

## Candidate and review model

Deslop should use the same safety principles as other Genesis mutations:

- work in an isolated candidate;
- retain a frozen input capsule and findings ledger;
- provide verbose, actionable diagnostics to repair attempts;
- never let the implementation agent weaken the audit expectations;
- independently review that the candidate addresses its findings without
  semantic drift;
- show the exact proposed paths and diff before installation;
- revalidate the working project immediately before an atomic write;
- record accepted checkpoints only after successful installation and
  verification.

The operation should preserve the precious managed implementation. “Full app”
means a full audit, not permission to regenerate the application wholesale.

## Required Genesis changes

Implementation must remain Program-first in the Genesis compiler itself.
Before changing JavaScript, update the applicable `genesis/*.md` modules and
shared types to describe the new public operations and behavior.

The implementation will need at least:

1. An optional `Deslop` contribution in the stack-piece parser and composed
   stack contract.
2. Deterministic composition, parsing, projection line locations, and
   environment-specific context selection for Deslop blocks.
3. Technology-specific Deslop contributions for the bundled `nodejs`, `jskit`,
   `mysql`, and `jskit-mysql` pieces.
4. CLI and public-library operations for changed and full scopes.
5. A read-only audit prompt and a separate bounded repair prompt.
6. A validated findings schema.
7. Durable full-application run state, resume, abort, and recovery behavior.
8. Exact ownership-based write-boundary calculation.
9. Preview and `--write` installation flows.
10. Deterministic candidate checks, independent review, stack-command
    verification, and convergence checks.
11. Human, JSON, and JSONL progress/results suitable for a controlling UI.
12. README tutorial coverage and complete Program-first conformance tests.

## Experiment order

Do not implement deslop before observing the current Program-first realization
result. The immediate experiment should remain:

1. Put the complete current book-application description in `genesis/blueprint.md`, generate and
   review its concise Program with `genesis program`, then explicitly install
   that prose with `genesis program --write`.
2. Compose the JSKIT/MySQL stack independently, run `genesis realize`, review
   the implementation proposal, and install only that proposal with
   `genesis realize --write`.
3. Inspect and run the untouched realized application.
4. Preserve that raw result as a baseline.
5. Record concrete implementation-quality findings without repairing them.
6. Implement the deslop stack contract and commands from this document.
7. Exercise `--changed` and `--all` against preserved copies or branches of the
   same raw baseline.
8. Compare behavior, verification, implementation quality, diff size, and
   convergence.

This ordering keeps three questions independent:

1. Did concise Program intent produce the requested working application?
2. What implementation-quality problems genuinely remained?
3. Did the bounded technology-aware deslop operation improve them without
   changing behavior?

## Success criteria

The feature is ready only when tests prove that:

- per-technology Deslop blocks compose deterministically and remain
  attributable to their origins;
- changed scope excludes unrelated mature modules;
- full scope finds cross-module issues without using an unbounded write turn;
- Program, stack, tests, public surfaces, and protected native artifacts cannot
  be changed;
- rejected candidates receive sufficient diagnostics for bounded repair;
- interruption and resume preserve the exact audit and candidate;
- successful candidates pass all applicable verification;
- installation is atomic;
- repeated unchanged runs converge;
- a real freshly initialized application improves measurably without semantic
  or functional regression.
