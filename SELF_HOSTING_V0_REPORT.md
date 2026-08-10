# Genesis v0 self-hosting release-gate report

Date: 2026-07-26

> Historical evidence only. This report describes the retired v0 surface and
> is not a current release gate or interface contract.

## Result

The Genesis v0 self-hosting experiment passed the current public release
gates after a finite, documented set of Program-aligned implementation
repairs.

This is stronger than a source-code comparison:

- the generated package exposes exactly the same seventeen public library
  operations as the mature package;
- the generated executable, CLI module, Vibe64 descriptor, Program parser,
  synchronizer, conversion workflow, initialization workflow, stack
  workflows, lifecycle operations, package artifact, and structural checker
  all pass black-box tests;
- the generated implementation passes the current mature public
  synchronization contract, including requirements added after the
  clean-generation fixture was frozen; and
- implementation parity was judged by observable contracts, not by reproducing
  private helper names, algorithms, or source layout.

It is not evidence that an LLM is a deterministic or infallible compiler. The
opposite is one of the experiment's clearest findings: the generated
implementation contained genuine defects and had to remain editable,
testable, and synchronizable as precious project state.

## Artifacts

Mature implementation and current Program:

```text
/home/merc/Development/current/genesis
```

Preserved self-hosted implementation:

```text
/home/merc/Development/current/genesis-self-host-v0-2026-07-26.SdgxRH
```

The generated fixture began from:

```text
731400f fixture: update durable synchronization specification
7c6d7e3 fixture: remove managed implementation for clean generation
7a0fd34 fixture: retained Genesis Program and original implementation
```

The retained inputs included Program, stack, prompts, schemas, package
metadata, public tests, and ownership metadata. The managed implementation was
removed before generation.

## Generation conditions

Every real generation turn used:

```text
model: gpt-5.6-sol
reasoning effort: xhigh
wall-clock timeout: none
```

The generation path used durable private candidate directories. Interruption
or an ordinary runner failure preserved the candidate and session identity;
an identical command could resume it. The final implementation also supports
rolling a context-exhausted thread into a fresh Sol/xhigh thread while keeping
the same candidate workspace.

Final verification placed `/usr/bin/false` at the front of `PATH` as `codex`.
Consequently, a test that accidentally attempted a live model call would fail
instead of consuming an LLM turn or hiding missing test isolation.

## Scale

After the final Program update:

| Measure | Generated | Mature |
| --- | ---: | ---: |
| Program Markdown files under `genesis/` | 6 | 6 |
| Program Markdown lines | 2,272 | 2,272 |
| Managed JavaScript/MJS files in `src/` and `bin/` | 50 | 50 |
| Managed JavaScript/MJS lines | 11,578 | 23,070 |
| Private `src/index/*.js` files | 47 | 47 |
| Public library operations | 17 | 17 |

The matching private file count is not proof that Program requires the mature
decomposition. The frozen fixture retained a legacy ownership inventory, and
the then-current generated validator required every missing auxiliary filename
to be recreated. That unintentionally constrained the first clean generation.

The current Program and both implementations now use the corrected rule:

- a still-existing owned auxiliary is precious and mandatory;
- an absent legacy auxiliary filename is not architecture;
- clean generation records the candidate's actual private inventory; and
- evolutionary synchronization continues to enforce exact established
  ownership.

Therefore, a future clean generation may legitimately choose fewer, more, or
different private files while preserving the same public modules.

## Exact public surface

Both implementations export exactly:

```text
addStack
buildProgramProjection
checkProgram
convertProject
initializeProject
initializeStack
listStackPieces
moveModule
parseProgram
readAgentPrompt
readProgramAuthorPrompt
removeModule
resolveStack
seedStack
statusFile
syncChanged
synchronizeFile
```

The generated CLI module exports only `runCli()`. The executable has the
expected Node shebang and mode `0755`.

This exact-export rule is intentional. Tests do not justify exposing private
helpers, and private decomposition is not part of functional parity.

## Test evolution

The pristine generated implementation first passed 59 of the 116 assertions
in the retained public suite.

As genuine defects were isolated and repaired, observed checkpoints were:

```text
59 / 116
88 / 116
106 / 116
116 / 116
```

The test architecture was then corrected:

- six suites that imported the mature implementation's private helpers were
  moved to `test/oracle-private/`;
- their historical source was retained as research evidence;
- they are not executed by `npm test`;
- no private generated helper was exported to satisfy them; and
- architecture-neutral black-box contracts were added through public
  operations and observable files.

After adding those contracts, the generated suite passed 122 of 122
assertions. Two later Program requirements—context rollover and clean handling
of absent legacy auxiliaries—were then brought from the current mature Program
into the fixture, implemented, and added to the generated public suite. A final
black-box self-sync exposed and guarded one multi-symbol provider-linking
defect.

Final generated result:

```text
125 tests
125 passed
0 failed
0 skipped
```

Final mature result:

```text
204 tests
204 passed
0 failed
0 skipped
```

The current mature `synchronization-public.test.js`, copied into a disposable
generated-package workspace without changing its imports, also passed:

```text
31 tests
31 passed
0 failed
```

This cross-version run is significant because it includes all three public
synchronization regressions added after the fixture snapshot:

- absent legacy auxiliary ownership;
- refusal to absorb an existing unowned auxiliary sibling; and
- context-exhaustion rollover into a fresh session.

## Why six tests were not compatibility gates

The archived suites contain 21 direct references to private files below
`src/index/`. Examples include private Git, checkpoint, ownership, conversion,
candidate, stack, and utility helpers.

Those files are not exported by the npm package and are not public Program
symbols. Requiring an independently generated implementation to expose them
would:

- freeze accidental mature decomposition;
- convert tests into architecture specifications;
- violate the public-symbol golden rule;
- make implementation parity mean textual or structural cloning; and
- reward adding needless exports.

The valid rule is:

> A compatibility test may use the seventeen public library operations, the
> public CLI entrypoint, the installed executable, the external package
> descriptor, and observable files, diagnostics, processes, and results.

The archived suites remain useful when maintaining the mature implementation,
but they cannot judge a clean implementation with different internals.

## Final evidence matrix

| Gate | Evidence | Result |
| --- | --- | --- |
| Generated package tests | `PATH=<false-codex> npm test` | 125/125 pass |
| Mature package tests | same guarded command in the mature repository | 204/204 pass |
| Current synchronization contracts on generated code | mature public synchronization suite in a disposable generated copy | 31/31 pass |
| Syntax | `node --check` over every generated JS/MJS file | 50/50 pass |
| Program structure and graph | `genesis check --project-root . --json` | `ok`, 5 files, 0 diagnostics |
| Public API | sorted runtime export comparison | exact 17/17 match |
| CLI source entry | runtime import | only `runCli()` |
| Basic help | installed executable | exit 0, 41 lines |
| Verbose help | generated executable | exit 0, 98 lines |
| Author prompt | generated executable | exit 0, 323 lines |
| Agent prompt | generated executable | exit 0, 112 lines |
| Descriptor | runtime import plus descriptor public test | exact expected shape |
| Executable | file inspection and packaged command | Node shebang, mode 0755 |
| npm contents | `npm pack --dry-run --json` | 81 entries, no tests or reports |
| npm consumer | install produced tarball in a clean temporary package | 17 API exports, CLI import, and command help pass |
| Whitespace integrity | `git diff --check` | pass |
| Live-model isolation | false `codex` executable at front of test `PATH` | no final test invoked Codex |

The npm artifact includes:

- `bin/genesis.js`;
- `src/index.js` and `src/cli.js`;
- all four target-bound Program modules and `genesis/types.md`;
- the ownership manifests;
- all packaged prompts;
- `schemas/synchronizer-result.schema.json`;
- the four built-in stack pieces;
- the Vibe64 package descriptor; and
- the retained package README.

Tests, oracle-private evidence, this report, and other research notes are not
published by the package's `files` allowlist.

## Defect and repair ledger

### Forwarded exports lost callable evidence

Observed failure:

The generated JavaScript analyzer recognized a forwarded name but discarded
the original local/source binding needed to follow it. Public functions
forwarded through a private barrel could therefore fail surface validation.

Classification:

Generated realization defect. Program already described forwarded public
exports.

Repair:

Preserve the forwarding source and original local symbol while inheriting
callable details from the resolved declaration.

### Runtime Uses were checked too narrowly

Observed failure:

Program Uses realized through exact declarative metadata, command resources,
built documents, provider auxiliaries, or Vue composition could be rejected
unless they resembled one direct JavaScript import.

Classification:

Generated validation defect. Program already allowed these evidence forms.

Repair:

Carry exact provider target files and Program source through reference
resolution, then validate direct, declarative, command, document, and component
bindings without fuzzy name matching.

### Multiple Uses from one provider overwrote one another

Observed failure:

After the first preservation commit, synchronizing Genesis itself reached the
CLI module and rejected its import of `addStack()` from `src/index.js`. The
generated linker had received all declared Uses, but constructed its provider
map with one entry per provider path. Each later symbol from that same provider
replaced the preceding symbols. After that was corrected, synchronization
advanced to the executable and exposed a second boundary error: resolving the
CLI's own `runCli()` export recursively revalidated the CLI's legitimate
dependency on the separate library module as though that library were private
CLI ownership.

Classification:

Generated linkage defect. Program already declared every CLI Use and the
provider's public surface.

Repair:

Merge all externally supplied symbols by resolved provider path rather than
replacing the provider entry. Provider export resolution follows the provider's
exact owned files but does not recursively claim or revalidate dependencies
owned by other Program modules; those modules retain their own validation
boundary. A new public black-box contract imports two functions from one
established Program module whose implementation itself uses another Program
module, and requires `NO_CHANGE`. Genesis's four real self-hosted modules are
also synchronized after the final artifact commit as the end-to-end
regression.

### `NO_CHANGE` and status semantics diverged

Observed failure:

Some already-conforming pairs were reported as pending or routed toward
translation because the generated realization did not preserve the full
accepted/checkpoint semantics.

Classification:

Generated synchronization defect.

Repair:

Align no-change validation, accepted state, dependency context, checkpointing,
and status reporting with the public contract.

### Legacy ownership migration was mishandled

Observed failure:

Version-one ownership state and rewritten version-two boundary evidence were
not consistently distinguished.

Classification:

Generated ownership defect.

Repair:

Keep unchanged readable version-one state compatible while requiring evidence
for new or rewritten version-two boundaries.

### Runner progress was inferred from the wrong JSON shape

Observed failure:

The generated runner looked for simplified progress records rather than
Codex's nested JSON-lines event shape.

Classification:

Generated runner defect.

Repair:

Parse thread, turn, reasoning, file-change, and command-completion events from
their actual nested fields; bound and serialize progress; ignore malformed
noise; never treat the unvalidated final response as progress.

### Candidate continuation was incomplete

Observed failure:

Failure, interruption, session persistence, module-scoped cleanup, context
invalidation, and cancellation did not initially preserve precisely the
candidate state required by the Program.

Classification:

Generated lifecycle defect.

Repair:

Persist candidate identity, runner evidence, diagnostics, and session state
under private Git metadata; reuse only identical context; remove only
module-stale candidates; kill complete process groups on cancellation; and
clean successful runs.

### Context exhaustion was reported as an ordinary runner failure

Observed failure:

The current mature public contract failed because generated `runCodex()` mapped
structured context exhaustion to `CODEX_EXEC_FAILED` and preserved an unusable
thread instead of continuing.

Classification:

Program drift plus generated implementation defect. The current mature Program
had gained this requirement after the fixture snapshot.

Program-first repair:

The exact mature Program paragraphs and public diagnostic/progress codes were
added to the fixture's `genesis/src/index.js.md` and `genesis/types.md`.

Implementation repair:

Recognize structured `error` and `turn.failed` context-window messages as
`CODEX_CONTEXT_EXHAUSTED`; retain the candidate and accumulated diagnostics;
clear only the exhausted thread identity; emit
`SYNCHRONIZATION_SESSION_ROLLED_OVER`; and start a fresh pinned thread without
consuming one of the three candidate-validation attempts. There is no
wall-clock timeout or fixed rollover count.

### Clean generation required obsolete filenames

Observed failure:

A legacy ownership manifest named an absent auxiliary. The generated validator
rejected a valid clean implementation because it did not recreate that private
filename.

Classification:

Program drift plus generated implementation defect. The precise clean/evolution
distinction was added to the mature Program after the fixture snapshot.

Program-first repair:

The current mature clean-generation ownership rules were added to the fixture
Program before final acceptance.

Implementation repair:

During `CREATE_IMPLEMENTATION`, validate the actual conventional auxiliary
tree, every still-present exact auxiliary, and any legacy fixed-path auxiliary
the candidate really creates. Continue to require the exact established
inventory in evolutionary modes.

### Existing unowned siblings could be absorbed

Observed failure:

The conventional auxiliary root is an allocation namespace, but both the
generated implementation and the mature compiler had paths by which a
candidate could modify and then claim a pre-existing unowned sibling.

Classification:

Real compiler defect present in both realizations. Program already stated exact
ownership.

Repair:

Mechanically reject any candidate write to a pre-existing file below the
auxiliary root unless the selected ownership manifest already lists it. The
failure is `ATOMIC_WRITE_BOUNDARY_VIOLATION` and includes the forbidden paths.
The mature compiler, generated compiler, prompt, and public regression tests
were all updated.

### Unknown stack discovery stopped at a proposal

Observed failure:

The generated stack seeder could obtain a valid unknown technology proposal
but did not deterministically compose that proposal into `genesis/stack.md`.

Classification:

Generated workflow defect.

Repair:

Validate the discovered piece, resolve its dependency closure, compose it with
`local:<id>` provenance, preserve evidence and contribution proposals, and
install the resulting stack and projection atomically.

### Package descriptor was not recognized as externally invoked

Observed failure:

`genesis/package.descriptor.mjs.md` could fail the one-consumer public-symbol
check even though a framework loads its target directly.

Classification:

Generated checker defect.

Repair:

Recognize root and nested package descriptors as external framework
boundaries. The black-box checker regression passes.

### The atomic compiler prompt permitted incomplete audits

Observed weakness:

The model could stop after satisfying the first mechanical export mismatch,
forget earlier requirements after compaction, or interpret the allowed
auxiliary prefix as permission to claim existing files.

Classification:

Compiler-prompt weakness, not Program meaning.

Repair:

The packaged atomic prompt now requires:

- a persistent requirement ledger covering every public symbol and numbered
  behavior clause;
- reconstruction of that ledger after compaction or resume;
- an end-of-turn reread of the complete Program;
- preservation of every earlier diagnostic;
- explicit separation between an allocation namespace and exact existing
  ownership; and
- architecture-neutral public verification without exporting private helpers
  or editing tests to bless the candidate.

## Acceptable implementation differences

The following are not defects when public behavior remains conformant:

- private function names;
- private file boundaries;
- helper count;
- algorithms and data structures;
- formatting;
- internal result assembly;
- cache layout;
- diagnostic prose not declared stable;
- test-only convenience helpers from the mature implementation; and
- a different implementation of preview or journal internals that returns the
  same public result and preserves the same safety properties.

The generated implementation is approximately half the mature implementation's
line count. That is expected for a first realization. It has not accumulated
the same history, optimization, diagnostics, or defensive refinements.

## Genuine parity requirements

The following are not optional differences:

- the seventeen public operations and their declared contracts;
- CLI and descriptor boundaries;
- Program structure and deterministic projections;
- exact ownership and non-overlapping write authority;
- no unreviewed promotion of private implementation;
- atomic install and concurrent-change rejection;
- checkpoint correctness;
- resumable candidates and safe cancellation;
- target and linkage validation;
- stack-driven initialization, seeding, and conversion;
- public diagnostic/progress codes declared stable;
- package contents and executable behavior; and
- convergence after accepted synchronization.

## Research conclusions

### Program was a viable source

Six concise Program files were sufficient to guide the generation of a working
package containing fifty implementation files and seventeen public operations.
The final implementation is not a textual clone and is substantially smaller,
yet it passes the public contracts.

### The AI compiler was useful but fallible

The model produced a large amount of coherent implementation, but genuine
mistakes remained in export analysis, runtime-evidence validation, persistence,
ownership, stack composition, checking, and two later Program requirements.

This means:

> AI generation is not a reason to make implementation disposable.

The reliable model is:

```text
Program
+ managed implementation
+ retained native inputs
+ exact ownership
+ accepted checkpoints
+ deterministic validation
+ application tests
= mature project state
```

Program changes should normally flow into implementation. Concrete realization
repairs may begin in implementation when Program already states the intended
meaning. If a repair reveals missing public meaning, that meaning must be
written back into Program without copying implementation mechanics.

### Three-way history is necessary

Because both Program and implementation contain precious knowledge, Genesis
needs the accepted prior Program and implementation state to distinguish:

- a Program change;
- an implementation refinement;
- compatible changes on both sides;
- a semantic conflict; and
- a pair that is already reconciled.

The experiment directly supports the three-way synchronization design rather
than a disposable description-to-code generator.

### Public-only tests are architectural protection

Tests that import private implementation can accidentally force a new
implementation to reproduce mature internal architecture. Moving those tests
out of the release gate improved the experiment rather than lowering its
standard: their meaningful behavior was replaced by black-box lifecycle,
checkpoint, conversion, ownership, checking, and stack contracts.

## Residual risks, not hidden failures

No currently known public v0 contract is failing.

The following remain research risks:

1. The enhanced requirement-ledger prompt has not yet been evaluated by
   deleting the final implementation and repeating the entire expensive
   generation from zero. The current experiment instead repaired the retained
   generated implementation, which is the intended evolutionary workflow.
2. The first generation's private filename choices were constrained by legacy
   ownership. The compiler now permits a genuinely fresh decomposition, but
   that freedom has not yet been measured in another full self-host run.
3. The six oracle-private suites retain assertions about mature helpers that
   have no public equivalent. Their important system properties have black-box
   coverage, but their private implementation assertions are deliberately not
   portability requirements.
4. Passing the public contracts is strong evidence, not a mathematical proof
   that every possible application input has been explored.

None of these justifies blocking the preserved v0 experiment artifact. They
are explicit candidates for the next clean-generation and long-running
evolution experiments.

## Release-gate verdict

The preserved generated package is a working self-hosted Genesis v0
implementation under the current public Program and release tests.

It demonstrates the central thesis while also falsifying the unsafe stronger
claim that an LLM can be trusted as a perfect one-shot compiler. The correct
product is the synchronizing, validating, history-aware system built around
the model—not the raw model invocation alone.
