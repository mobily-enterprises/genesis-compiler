# Genesis existing-codebase conversion report

Date: 2026-07-24

## Result

The v1 existing-codebase converter satisfies the conversion goal against the
real `genesis-compiler` repository.

The final implementation:

- inventories complete, partial, owned, unowned, test, generated, retained,
  missing, conflicting, and orphaned project files deterministically;
- plans the smallest reviewed semantic architecture from external boundaries;
- preserves private implementation beneath exact committed ownership
  manifests;
- supports whole-project and path-scoped assimilation;
- applies one reviewed module at a time with guarded installation, journaling,
  resume, branch/base/input checks, and concurrent-change rejection;
- validates Program structure, public symbols, implementation linkage, shared
  types, ownership, projections, and tests;
- uses the pinned isolated `gpt-5.6-sol` runner at `xhigh` only for semantic
  planning and Program authorship; and
- converges without another AI call after successful conversion.

The final public library surface remains exactly:

```text
buildProgramProjection
checkProgram
convertProject
parseProgram
readProgramAuthorPrompt
statusFile
syncChanged
synchronizeFile
```

## Final test state

At commit `6c3a498`, the package suite passed:

```text
83 tests
0 failures
0 skipped
```

The suite uses simulated runners. No unit or black-box test calls an LLM.
Real Codex calls were confined to the disposable self-conversion experiments
described below.

## Self-conversion scenarios

### Existing Genesis repository

Starting point:

- independent clone of commit `6c3a498`;
- all committed Genesis source and ownership present;
- generated `.genesis/index/` absent, as it is ignored and reproducible.

Commands:

```text
genesis convert
genesis convert --write
genesis check
genesis convert --json
```

Observed result:

- planning selected four deterministic projection repairs;
- no AI process was invoked;
- conversion created the five semantic projections;
- no tracked file changed;
- the complete package test suite passed during conversion;
- all five Program files checked as valid; and
- the second conversion reported `converged` with no deterministic action,
  semantic proposal, diff, or AI call.

### Source-only legacy Genesis repository

Starting point:

- independent clone of commit `93ee191`;
- committed `genesis/` and `.genesis/` removed in a fixture commit;
- implementation, package files, prompts, schema, tests, retained documents,
  and dependencies preserved.

The successful planner produced exactly four modules on its first invocation:

1. `genesis/bin/genesis.js.md`, providing the `genesis` command;
2. `genesis/package.descriptor.mjs.md`, providing the default descriptor;
3. `genesis/src/cli.js.md`, providing `runCli()`; and
4. `genesis/src/index.js.md`, providing the eight package operations and
   owning every `src/index/*.js` file as private implementation.

The write accepted all four module candidates on their first invocation. No
AI repair was needed.

Observed result:

- five Program files were created, including `genesis/types.md`;
- four ownership manifests were created;
- 30 production implementation files were covered exactly once;
- implementation files and tests remained byte-identical;
- the public library exported exactly eight symbols;
- the generated Program used 12 shared complex types, all of which were
  referenced and none of which exposed a private helper;
- all semantic projections were deterministic and contained no ownership;
- `genesis check` reported all five files valid;
- the package suite passed all 82 assertions present at that commit; and
- the second conversion reported `converged` without AI.

The new Program was not expected to reproduce the pre-existing Program text.
Compared with the hand-evolved Program at the same point, the fresh
assimilation contained 688 inserted and 822 removed lines across the five
files. It was shorter overall, selected the same four module boundaries and
eight package operations, preserved the implementation, and passed the same
observable verification.

Approximate real-model time was several minutes for planning and roughly
fifteen minutes for all four module candidates plus verification. The large
library module dominated the run.

### Partially converted and scoped Genesis repository

Starting point:

- independent copy of the latest converter;
- descriptor and library Program/ownership retained;
- CLI and executable Program/ownership removed;
- every implementation file retained.

First, conversion was scoped to `src/cli.js`.

Observed result:

- the plan proposed only `genesis/src/cli.js.md`;
- the unselected executable remained pending rather than being exempted;
- conversion added only the CLI Program and ownership;
- the retained descriptor and library Program and ownership stayed
  byte-identical;
- implementation and tests stayed byte-identical;
- Program checking and the complete package suite passed.

Because Genesis does not create commits, the accepted scoped result was
committed in the disposable repository before beginning a new whole-project
plan. Attempting the second `--write` before that commit correctly produced
`CONVERSION_DIRTY_WORKTREE`.

Whole-project conversion then proposed and added only the remaining executable
command module.

Final result:

- all five Program files checked as valid;
- all 30 production implementation files had one non-overlapping owner;
- all five projections were current and ownership-free;
- the public export surface and CLI help remained correct;
- no retained or implementation file changed; and
- another whole-project conversion converged without AI.

## Defect and repair ledger

The experiments deliberately treated every plausible-but-wrong result as a
failure. These were the substantive findings, in discovery order.

### Planner could not read its context

Early source-only attempts assumed the isolated model could inspect
`.genesis/context.json`. The production runner intentionally supplies no shell
or filesystem tools, so the planner returned an evidence-limited blocked
proposal.

Classification: converter/context defect.

Repair:

- embed the complete bounded deterministic planning context directly in the
  prompt;
- state that the mirror file is optional rather than required; and
- test planning with a runner that has no ambient capabilities.

Commit: `15878b7`.

### Blocked proposal was validated as a ready proposal

The first blocked response was incorrectly required to contain ordinary
module boundaries, causing a useless repair invocation.

Classification: proposal-schema defect.

Repair: validate the blocked shape separately and accept a precise,
write-free blocked result in one attempt.

Commit: `a27adbd`.

### Planner confused retained inventory with proposed exemptions

One planner repeated `.gitignore` as a proposed final artifact even though it
was already a deterministically classified unsupported retained file.

Classification: prompt/category defect.

Repair: distinguish inventory final artifacts from the proposal list. The
proposal may contain only supported selected source deliberately left
unmanaged.

Commits: `a27adbd`, `15878b7`, and the later scoped refinement `6c3a498`.

### Candidate lacked read-only dependency linkage

A valid CLI candidate could not be checked because its imported library
implementation was absent from the candidate workspace. The model did not
need or receive authority to edit that dependency; validation needed it as
read-only evidence.

Classification: candidate-context defect.

Repair: materialize inspected linkage evidence in the isolated candidate while
keeping the reviewed writable boundary unchanged.

Commit: `d8c1c61`.

### Shared-type diagnostics arrived one at a time

A large module candidate added two speculative implementation types. Validation
reported only the first, causing sequential repairs and wasting model calls.

Classification: validation and prompt defect.

Repair:

- aggregate every unrelated added, changed, or removed shared type into one
  diagnostic;
- instruct the module author to add a type only when the completed Program
  contains its exact bracketed reference; and
- add a regression with two unrelated candidate types.

Commit: `542ee76`.

### A fresh retry could not see the rejected candidate

After shared-type rejection, the next isolated Codex invocation received the
original source and diagnostics but not the candidate written by the previous
invocation. It appended duplicate Program functions while attempting to
repair an unseen file.

Classification: retry-state defect.

Repair:

- embed the exact current rejected writable files on every retry;
- identify the candidate attempt;
- require in-place repair rather than appending definitions;
- apply the same hardening to ordinary synchronization retries; and
- test both conversion and synchronization with fresh stateless runners.

Commit: `542ee76`.

### File decomposition was mistaken for semantic architecture

One otherwise valid planner pass proposed about twenty Genesis modules because
many private `src/index/*.js` files import one another. That interpreted
“independent production module” as “existing JavaScript file,” making the
architecture circular: files were split first and their shared helpers were
then used to justify the split.

Classification: architectural prompt and validation defect.

Repair:

- seed architecture from actual package, command, framework, route, document,
  and application boundaries;
- stop dependency traversal at other independent boundaries;
- treat all files in one boundary closure as one module before considering a
  shared module;
- require each symbol of a non-external proposed module to be consumed through
  at least two independent boundary closures; and
- aggregate every unjustified shared-module violation.

The next real planner produced the intended four-module plan on its first
attempt.

Commit: `93ee191`.

### Scoped planning tried to exempt an unselected file

The first partial-tree planner correctly selected the CLI but proposed the
out-of-scope executable as a permanent final artifact. Being unselected means
“leave pending,” not “declare unmanaged.”

Classification: scoped-planning and validation defect.

Repair:

- permit proposed final artifacts only inside the selected scope;
- instruct the planner to leave unselected supported source pending; and
- add a black-box regression.

Commit: `6c3a498`.

### Experiment harness mistakes

Two operational mistakes were also observed and were not converter defects:

- a symlinked `node_modules` appeared as an unsafe worktree entry in an early
  clone; Genesis correctly stopped with `CONVERSION_DIRTY_WORKTREE`;
- one fixture-removal shell command initially omitted an explicit clone
  working directory and created a local deletion commit in the development
  repository. The exact commit was immediately reverted, the accidental
  commit pair was removed from local history, every source file was verified,
  and all subsequent fixture commands used explicit repository roots.

Neither affected a final self-conversion result.

## Safety evidence

The public test suite covers:

- ownership traversal, invalid primary, symlink, duplicate, missing-file, and
  malformed-schema rejection;
- ownership-free semantic projections;
- complete conversion inventory;
- tests not promoting private helpers;
- single-consumer helper ownership;
- unsupported final-artifact byte preservation;
- dry planning without project or accepted-state mutation;
- reviewed-plan consumption;
- interruption and post-install/pre-journal recovery;
- branch, base, input, and concurrent-edit rejection;
- live locks, abandoned locks, and PID reuse;
- candidate-local hostile Git configuration;
- atomic multi-file rejection and rollback;
- stateful diagnostic retries;
- source-only and missing-implementation creation;
- scoped final-artifact isolation;
- shared semantic-boundary validation; and
- no-change convergence.

## Remaining limitations

These are v1 boundaries, not hidden success claims:

- Concrete targets are inferred from `.js.md`, `.mjs.md`, `.vue.md`, and
  `.html.md`. Architecture-independent `.gen.md`, arbitrary targets, and
  plugins are intentionally deferred.
- Static source evidence is strongest for JavaScript imports and exports.
  Dynamic, ambient, generated, or framework-hidden boundaries can require a
  blocked diagnostic rather than a guess.
- One embedded module/candidate context is bounded to 16 MiB.
- Project verification currently runs Genesis checking and a non-empty
  `npm test` script when present. It is not yet a general build-system
  abstraction.
- Sol/xhigh planning and authorship are slow and not deterministic. Plans
  remain reviewable, candidates remain structurally validated, and tests remain
  mandatory; this is not a formal proof of semantic equivalence.
- Sequential conversion plans require a clean compatible Git base. Genesis
  never creates branches or commits, so a developer must commit or otherwise
  establish a clean base between independently reviewed scoped migrations.
- Unsupported source, data, assets, JSON, prompts, schemas, and other retained
  artifacts are preserved rather than translated in v1.

## Explicit future work

Clean whole-project regeneration and implementation comparison remain
deferred. A future isolated command should:

- generate into a separate location without overwriting precious
  implementation;
- run public tests and verification;
- compare observable behavior, exact public surfaces, ownership inventories,
  and predetermined performance or size criteria; and
- treat private decomposition differences as acceptable by default.

This goal does not implement `.gen.md`, arbitrary realization selection,
general technology plugins, or a separate deslop subsystem.

## Delivery commits

```text
678a8e6 docs: define existing-codebase conversion goal
7dc5de4 refactor: move Genesis source and metadata roots
faf3992 feat: add explicit implementation ownership
14737df feat: convert existing codebases into Genesis
a27adbd fix: make conversion boundaries deterministic
15878b7 fix: embed bounded evidence for isolated conversion
d8c1c61 fix: retain read-only linkage evidence during conversion
542ee76 fix: make diagnostic retries stateful
93ee191 fix: plan semantic boundaries before file modules
6c3a498 fix: preserve unselected source during conversion
```
