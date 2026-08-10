# Historical target-bound version-zero contract

> This document records the retired target-bound baseline. It is evidence
> about that tag, not a compatibility promise for the current Program-first
> interface. `BLUEPRINT_TO_PROGRAM_TO_MACHINE_PLAN.md` supersedes it.

This document recorded the public behavior that the language-independent
migration measured, not the private file structure of that JavaScript
implementation.

The baseline is the local tag `genesis-target-bound-v0-baseline`. Its complete
test suite, public-only test suite, and deterministic Program check were the
evidence used around those historical migration milestones.

## Public library

The tagged target-bound baseline exported exactly these seventeen operations:

- `addStack`
- `buildProgramProjection`
- `checkProgram`
- `convertProject`
- `initializeProject`
- `initializeStack`
- `listStackPieces`
- `moveModule`
- `parseProgram`
- `readAgentPrompt`
- `readProgramAuthorPrompt`
- `removeModule`
- `resolveStack`
- `seedStack`
- `statusFile`
- `syncChanged`
- `synchronizeFile`

The `./cli` package subpath exposes the standalone command-line entry point.
Later migrations changed this surface. The list remains here only to make
historical results reproducible; it does not prescribe current exports.

## Command boundaries

Version zero provides:

- Stack creation, listing, deterministic composition, research, and resolution.
- Durable native project initialization with resume and abort.
- Explicit single-file import.
- Preservation-first whole-project conversion with review, write, resume, and
  abort.
- Explicit module move and removal.
- Read-only module status.
- Automatic one-module synchronization.
- Forced Program-to-implementation compilation.
- Changed-module batch synchronization.
- Deterministic Program checking and graph projection.
- Canonical Program-author and project-agent prompts.

The exact prose, ANSI colors, private helper decomposition, and internal command
names are not compatibility requirements. Exit behavior, machine-readable
results, stable diagnostic and progress codes, write boundaries, atomicity,
resumability, and externally observable effects are.

## Native package and integration boundaries

Genesis is currently distributed as the npm package `genesis-compiler`, with
the `genesis` executable, a Node ESM library root, and a `./cli` subpath. Its
Vibe64 package descriptor provides `library.genesis` and must remain loadable by
the current Vibe64 runtime.

These are real consumer constraints, not claims that Program itself is
JavaScript-specific. A later realization may retain a small JavaScript facade
while moving private implementation elsewhere.

## Preserved evidence

- `SELF_HOSTING_V0_REPORT.md` records the first successful Genesis self-host.
- `docs/self-conversion-report.md` records preservation-first conversion.
- `jskit-conversion-experiment-notes.md` records the JSKIT conversion work.
- `stacks/incubating/jskit-vue-mysql/stack.md` preserves the stack produced by
  the successful JSKIT experiment.
- `genesis-target-bound-v0-baseline` identifies the exact source baseline.

The neutral self-host, neutral JSKIT proof, and second-target proof must each
produce a new immutable fixture and a defect/repair ledger. Generated
implementations are judged by this contract and their Program, not by
byte-for-byte similarity to the baseline implementation.

## Verification

Run:

```sh
npm test
npm run test:public
node ./bin/genesis.js check --project-root .
git diff --check
```

`npm run test:public` is the parity gate for independently generated
realizations. It invokes only tests that enter through the package root, the
public CLI, or the Vibe64 descriptor. Files that import `src/index/*` directly
are deliberately excluded even when they test important hardening behavior:
they belong to this JavaScript realization's complete regression suite, not the
cross-realization oracle. The complete suite remains a hardening and regression
gate, but private architecture must never become a required clone target.
