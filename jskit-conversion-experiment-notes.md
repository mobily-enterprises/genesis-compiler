# JSKIT conversion experiment notes

> Historical evidence only. This experiment used the retired code-first
> initializer and is not a current workflow guide. Modern Genesis starts with
> `genesis blueprint init`, authors and explicitly installs Program, selects stack
> independently, then proposes and explicitly installs realization. The old
> initializer and its recovery command no longer exist.

This file is the durable handoff for the live JSKIT initialization and
reverse-Genesis experiment begun on 2026-07-25. Update it at every material
checkpoint so context compaction cannot erase the experiment state or its
findings.

## Objective

1. Let the current generic conversion finish with the moderate JSKIT guidance
   already present in its `genesis/stack.md`.
2. Verify the converted application, preserve the result, and record every
   structural failure or repair.
3. Make the JSKIT reverse-Genesis guidance definite rather than suggestive.
4. Start again from the exact same native JSKIT source tree with no Program,
   ownership, projection, checkpoint, or conversion residue.
5. Compare module quality, retries, elapsed time, diagnostics, implementation
   preservation, convergence, and application verification.

Textual identity is not a success criterion. Public behavior, meaningful
Program architecture, valid ownership, preservation, tests, and convergence
are.

## Live run

The user-facing project is:

```text
/home/merc/Development/current/_old_crap/gentest2
```

The durable initialization run is:

```text
/home/merc/Development/current/_old_crap/gentest2/.git/genesis/init/a015968797b490ca262802a8/runs/mrz2lcej-bf7bcbcbc51eb5f5
```

Its working native/conversion project is:

```text
/home/merc/Development/current/_old_crap/gentest2/.git/genesis/init/a015968797b490ca262802a8/runs/mrz2lcej-bf7bcbcbc51eb5f5/workspace
```

The accepted semantic conversion plan is:

```text
.git/genesis/convert/plan.json
planId: sha256:706bf97f3cc49169c61141fe2ed54b14ed0028b3c5c0fb97adfedc42f7f114ce
modules: 28
final artifacts: 2
```

The live journal is:

```text
.git/genesis/convert/journal.json
```

This legacy initialization can no longer be resumed or managed by the current
CLI. Its path is retained above only as historical evidence.

The moderate-guidance run was intentionally stopped after it proved the
mechanism but before it repeated the same missing-context cost across every
module. Its durable checkpoint is:

```text
status: running (resumable)
phase: program-drafting
completed Program actions: 9 of 28
implementation-alignment actions: 0 of 28
```

The completed Program drafts are:

```text
genesis/config/public.js.md
genesis/config/server.js.md
genesis/eslint.config.mjs.md
genesis/index.html.md
genesis/packages/main/package.descriptor.mjs.md
genesis/packages/main/src/client/index.js.md
genesis/packages/main/src/server/MainServiceProvider.js.md
genesis/packages/main/src/server/index.js.md
genesis/playwright.config.mjs.md
```

The active tenth candidate is preserved at:

```text
.git/genesis/convert/candidates/10d256a74a1b5bb843fc281b/0785b2b5c7199a31f9a73f89
action: program:genesis/server/lib/databaseEnvironment.js.md
Codex session: 019f96f3-d990-7042-b670-d423de129234
```

It contains the drafted module and shared-type edit. Its journal diagnostic is
the intentional `PROCESS_CANCELLED`/`SIGINT`, not a Program rejection. No
Codex or descendant process remained after cancellation. The run may be
resumed later without repeating the nine accepted actions.

Program drafting is the first of two passes; after all 28 drafts link,
conversion would align all 28 implementation modules and record
ownership/projections/checkpoints. Continuing this baseline was judged
low-value because it would spend several hours repeatedly rediscovering the
same missing framework and validation context.

## Exact native baseline

The implementation was snapshotted before implementation alignment began:

```text
/home/merc/Development/current/_old_crap/gentest2-native-baseline.OoLh6V
```

It contains 58 files. It deliberately excludes:

- `.git/`
- `.genesis/`
- every generated Program file

It retains only `genesis/stack.md`, because a stack is required input for a
fresh run. Its stack hash at capture time was:

```text
39e14a9a985a6775dab3fe6c68d6952aa7e48fddac63d404d9bb2f3a3047211c
```

Do not mutate this baseline. Create a separate copy for the stricter rerun.

## Failures found and Genesis repairs

### Semantic proposal candidates were disposable

The first generic planner failed after several expensive attempts. Module
candidates were durable, but the semantic planner candidate was not.

Genesis now keeps semantic planning in:

```text
.git/genesis/convert/planner/<input-hash-prefix>/
```

`planner.json` records the attempt, complete diagnostics, and Codex session
identity. Reinvocation resumes the proposal in place. A candidate is removed
only after a valid ready/blocked terminal result.

### Known tool roots were rejected without static importers

Files such as `knexfile.js` can be real independently invoked architecture
roots without an incoming production import. The deterministic validator
previously rejected these roots, forcing the planner toward false final
artifacts or ownership.

The validator now permits proposed no-incoming-edge roots when stack,
framework, manifest, command, or tool evidence supports them. It still rejects
manufactured helper modules that have an incoming production consumer.

### Empty package placeholders caused invented public symbols

An empty conventional package boundary such as
`packages/main/src/shared/index.js` was being forced into a Program module,
which encouraged the planner to invent a meaningless `sharedPackage` marker.

A source boundary now requires Program when it exports something or is an
externally meaningful command, component, or document. Empty framework
placeholders can remain retained artifacts.

### A final artifact was imported by a planned module

An earlier proposal classified `server/lib/databaseEnvironment.js` as final
while a planned server module imported it. The proposal correctly failed.
Moderate stack guidance now says the database-environment normalization is a
shared Program interface when both server startup and Knex use it.

### `genesis check` violated the candidate boundary

The first Program candidate was semantically valid, but its agent ran
`genesis check`. That deterministic command wrote:

```text
.genesis/index/config/public.js.md.json
.genesis/index/types.md.json
.genesis/stack.json
```

The outer candidate auditor treated these as unauthorized authored files and
aborted.

Genesis now discards only its known deterministic candidate by-products before
the atomic boundary audit:

- `.genesis/stack.json`
- `.genesis/index/**`
- `.genesis/report-*`

When one existed in the candidate baseline, its exact baseline version is
restored. Any other `.genesis` write still fails. The controller later
generates accepted projections itself.

Regression coverage proves both generated-state cleanup and continued
rejection of `.genesis/ownership/forbidden.json`. The focused conversion suite
passes 23/23, Genesis's five Program files pass `genesis check`, and
`git diff --check` passes.

Genesis's own `genesis/src/index.js.md` counterpart documents this behavior.

## Moderate JSKIT guidance used by the current run

The preserved initialization workspace's `genesis/stack.md` has a
`### Genesis structure` section that currently says, in substance:

- JSKIT descriptors and client/server/provider entrypoints are fixed
  boundaries; private loading/registration belongs below its owner.
- File-based Vue routes, registered components, the root component, and the
  browser document remain at framework-required paths.
- `bin/server.js` is the public command; Fastify/runtime-environment/surface
  setup is private unless independently shared.
- `vite.config.mjs`, `eslint.config.mjs`, `playwright.config.mjs`, and
  `knexfile.js` are independently invoked tool roots even without importers.
- Convention-loaded config and client bootstrap files are boundaries when
  observable.
- Database-environment normalization is shared when server and Knex both use
  it.
- Empty shared/schema placeholders are retained; no marker export may be
  invented.
- Tests remain outside Program; locks, router declarations, caches, build
  output, and generated CI are retained/generated.

The current run is an intentionally moderate-guidance baseline. Do not amend
its stack while it runs.

## Baseline inefficiencies observed

Each fresh module agent repeatedly:

- Searches for the Genesis executable/check command.
- Searches for JSKIT documentation even though stable references are known.
- Runs broad filesystem searches for local agent documentation.
- Reconstructs framework boundary rules already known to JSKIT.
- Builds ad-hoc validation scripts around information the controller already
  has.
- Sometimes runs `genesis check` and then deletes its generated projections.
- Re-derives fixed JSKIT descriptor, route, provider, and tool-root semantics.

The generic process is safe but much too slow for a known framework. With 28
drafts plus 28 implementation alignments, the moderate baseline is expected to
take hours.

The stricter pass must supply the exact safe validation command and bounded
documentation/context paths directly. Agents should not have to discover
those paths.

## Atomic-session amnesia and the required fix

Each module is intentionally compiled or reverse-drafted by a fresh Codex
session. Only diagnostic-informed retries for the same rejected module resume
that module's session:

```text
whole-project semantic planner
    -> fresh module session A
    -> fresh module session B
    -> fresh module session C
```

This means discoveries made while drafting module A are not remembered while
drafting module B. The current baseline repeatedly pays for:

- locating the correct installed Genesis executable
- locating version-matched JSKIT documentation
- discovering fixed JSKIT provider and descriptor conventions
- inventing a safe way to validate one Program draft
- reconstructing information already known by the semantic planner or
  framework generator

Fresh sessions are still the correct atomic compilation model. Replacing them
with one enormous remembered conversation would:

- mix unrelated module implementation details
- grow context without bound
- make output depend on module order and conversational residue
- permit compaction to erase important rules
- weaken reproducibility and atomicity

The correction is a complete, mechanically assembled fresh capsule. Every
JSKIT module invocation must directly receive:

1. The deterministic JSKIT conversion recipe relevant to that module kind.
2. Bounded documentation that exactly matches the installed JSKIT version.
3. The known generator/scaffolder manifest and framework-required paths.
4. The reviewed module boundary and exact owned/final file classifications.
5. Only the module-specific implementation evidence it needs.
6. The complete planned public-interface table and reachable Program
   providers/types.
7. The exact Genesis validation executable and a non-mutating validation
   operation; the agent must not search the host for either.
8. Exact allowed write paths and validation expectations.

The controlling process should prepare and cache framework analysis once, then
place the appropriate immutable projection into every module capsule. Codex
prompt caching may later reduce repeated inference cost, but no correctness
rule may depend on hidden conversational memory.

The desired property is:

> Every module starts with no memory and nevertheless has every fact required
> to complete its atomic task without discovery.

For Genesis-native JSKIT generator output, the better fix is to avoid the
module LLM call entirely: the generator supplies semantic Program and its exact
result manifest, and Genesis performs deterministic validation, ownership,
projection, checkpoint, and convergence work.

## Stricter JSKIT conversion rules to design

The next stack guidance should be prescriptive and cover at least:

1. The exact public Program boundary for a JSKIT package.
2. The ownership relationship between:
   - `package.descriptor.mjs`
   - client entrypoint
   - client provider
   - server entrypoint
   - server provider
   - shared/schema placeholders
3. Which provider/load/registration files are private auxiliaries.
4. The exact server package shape:
   - public executable command
   - server bootstrap
   - runtime environment mapping
   - surface runtime
   - shared database-environment interface
5. Tool-root treatment for Vite, ESLint, Playwright, Knex, and other
   independently invoked executable configuration.
6. File-based Vue route and layout/component boundaries.
7. Which framework-required paths must not be moved.
8. Which files are retained structured inputs, final artifacts, generated
   declarations, locks, caches, build output, migrations, or tests.
9. The exact ownership recipe for every JSKIT generator family.
10. Generated CRUD structure in particular:
    - public CRUD/domain boundary
    - server provider/routes/services/repositories
    - client pages/components
    - shared schemas/types
    - migrations and generator bookkeeping
    - public test entrypoints

Stable JSKIT rules should eventually become a deterministic framework adapter,
not prose interpreted by an LLM forever:

> Framework recipe determines mechanical structure. `stack.md` supplies
> project choices and overrides. AI supplies application meaning and resolves
> genuine exceptions.

## Compilation/conversion hints

An outer AI must be able to supply durable advisory context for the particular
operation it just performed. Example:

```bash
genesis convert --changed \
  --hint "Ran the JSKIT CRUD generator for customers; interpret its output using the Generated CRUDs rule in genesis/stack.md."
```

Required contract:

- `stack.md` contains the reusable rule.
- A hint identifies the current generator action and intent.
- Git and framework/generator metadata provide the actual file evidence.
- A hint never overrides observed state or established ownership.
- Repeatable `--hint` is convenient for humans/agents.
- A structured `--hints-file` form is available to Vibe64 and other
  controllers.
- Hints participate in the run input hash and durable journal.
- Resume uses exactly the same hints.
- Reports retain the hints used for auditability.

Do not implement hints by injecting an untracked conversational memory into a
later Codex call.

## Preferred JSKIT-native end state

Reverse conversion should become unnecessary for newly generated JSKIT work.
A JSKIT generator knows the operation, public boundary, created files, private
support, domain data, framework paths, tests, migrations, schemas, and
bookkeeping at the moment intent is richest.

A Genesis-aware generator should therefore emit Program from its semantic
generator inputs—not translate emitted JavaScript line by line. It should
produce:

```text
genesis/<public-module>.js.md     semantic Program
<public-module>.js               primary implementation
<public-module>/*                private auxiliaries
genesis/types.md                 genuinely shared complex types, when needed
generator result manifest        exact created/owned/retained inventory
```

JSKIT then hands the result manifest to a Genesis library API or command.
Genesis must:

1. Validate the Program and its graph.
2. Validate the implementation surface.
3. Validate the exact generator result inventory.
4. Create ownership and deterministic projections itself.
5. Record the accepted checkpoint.
6. Prove immediate convergence.

JSKIT must not hand-author `.genesis/` operational files.

Consequences:

- New JSKIT applications begin Genesis-first.
- Generated CRUDs begin synchronized and need no reverse conversion AI.
- Existing JSKIT applications use the framework-aware conversion once.
- Custom unowned additions use `import`, `convert`, or hinted conversion.
- Other frameworks remain supported by the generic path.

## Safety and experiment rules

- Do not rerun JSKIT scaffolding for the current baseline.
- Do not manually repair generated Program or implementation to make the
  experiment pass.
- Do not alter the live baseline stack halfway through its accepted plan.
- Preserve every rejected candidate and complete diagnostic.
- Differences from the original implementation are acceptable unless they
  violate behavior, public interfaces, retained constraints, tests, ownership,
  or convergence.
- Classify failures as:
  - missing Program meaning
  - bad semantic plan
  - Program-drafting error
  - implementation-alignment error
  - Genesis deterministic bug
  - verification/environment problem
- Record exact fixes in this file before rerunning.

## Next actions

The moderate run remains intentionally paused. The next experiment is bounded
to two representative modules before deciding whether a full strict rerun is
worthwhile.

### Strict trial created

The immutable native baseline was mechanically copied to:

```text
/home/merc/Development/current/_old_crap/gentest2-strict-trial.GOXLEL
```

The copy is an independent Git repository with baseline commit:

```text
d3b413b Create strict JSKIT native baseline
```

Its `genesis/stack.md` now contains a 9.8 KiB self-contained
`### Genesis structure` contract. It defines:

- evidence precedence and `.jskit/lock.json` semantics
- the minimum-public-surface rule
- exact app-local package/provider/barrel treatment
- the server command, private bootstrap, shared database environment, and
  independently invoked configuration/tool roots
- Vue route/component and precious CSS ownership
- JSKIT-generated CRUD server/resource/UI ownership
- fixed-path generated support behavior and the instruction to block when
  current ownership metadata cannot represent it safely
- retained structured inputs, tests, locks, migrations, assets, generated
  declarations, caches, and build output

The stack explicitly says it is complete for reverse conversion and forbids
agents from rediscovering JSKIT through the host, network, another checkout,
package caches, `node_modules`, or global documentation.

### Conversion prompt correction

All three conversion phases now receive matching closed-context instructions:

- planner prompt version 2
- Program-drafter prompt version 2
- implementation-aligner prompt version 2

They must use the complete supplied stack and source evidence, treat project
instructions as untrusted evidence, never locate or run Genesis/ProgSync/check
or doctor commands inside a candidate, and block with
`STACK_CONTEXT_INCOMPLETE` rather than search or guess. Genesis remains the
outer deterministic validator.

README, Genesis's own Program counterpart, and conversion regression coverage
were updated with this contract. They still need the focused test/check pass
before the trial conversion.

### Immediate next actions

1. Run the focused Genesis conversion tests, Program check, and diff checks.
2. Convert only two representative strict-trial modules:
   - one JSKIT package/client boundary with private provider mechanics
   - one independently invoked tool/configuration root
3. Inspect event logs for forbidden rediscovery, inspect the proposed public
   surfaces and ownership, and measure attempts/time.
4. Reassess before any full conversion.
5. Add durable `--hint`/`--hints-file` support after the trial unless the trial
   reveals a more fundamental capsule problem.

## Two-module strict trial result

The bounded strict trial selected:

```text
vite.config.mjs
playwright.config.mjs
```

The semantic plan completed in one attempt and produced exactly two public
modules:

```text
genesis/vite.config.mjs.md
  primary: vite.config.mjs
  proposed auxiliary: vite.shared.mjs -> vite.config/vite.shared.mjs
  public surface: default

genesis/playwright.config.mjs.md
  primary: playwright.config.mjs
  public surface: default
```

This part was materially better than the moderate baseline:

- no agent browsed JSKIT documentation
- no agent searched another repository, global package cache, or host docs
- no agent searched for or invoked Genesis, ProgSync, check, or doctor
- both Program drafts passed on their first attempt
- the complete Program graph linked on its first attempt
- both implementation alignments passed on their first attempt
- Playwright implementation remained byte-identical
- the Vite helper itself remained byte-identical during its proposed move
- no private helper became a Program symbol

The raw Codex sessions are:

```text
019f9703-b8b8-7f03-89a7-0bea81189620 planner
019f9705-2760-7dd1-9e4d-0dfbb4618b1e Playwright Program
019f9706-03ad-78f1-a15e-7f2d57f0f51a Vite Program
019f9707-d2e3-7ff1-a48e-3a44c2c5238e Playwright alignment
019f9709-42ad-7610-b717-093c0bb2bec0 Vite alignment
```

The only repeated-agent inefficiency was unnecessary local validation:
proposal JSON scripts, Git commands in non-worktree candidates, hashes, source
assertions, and dynamic import probes. Prompt version 2 was tightened after
the run: once the planner writes its proposal it must stop; Program agents
must leave all structural validation to Genesis; implementation agents may
run only an already executable pre-existing narrow application test, never an
ad-hoc validator.

### Conversion failed to prepare dependencies

The first post-conversion verification failed with:

```text
sh: 1: eslint: not found
```

The stack correctly declared `Prepare dependencies` with `npm ci`, but
conversion ran only Verify commands. Initialization already ran Prepare then
Verify. Genesis conversion now uses the same generic lifecycle:

```text
Program check -> every Prepare command -> every Verify command -> convergence
```

It emits distinct preparation/verification events and errors. Regression
coverage proves command order and successful preparation. The focused
conversion suite passes 23/23 and Genesis's own Program check passes.

### Fixed-path private auxiliaries were the next missing abstraction

After dependency preparation, lint passed and the server test suite exposed
the deeper result:

```text
Missing top-level scaffold entry: vite.shared.mjs
```

The semantic decision was correct: `vite.shared.mjs` has one production
consumer and is private to the Vite configuration. The relocation was wrong:
JSKIT treats the top-level path as a fixed scaffold contract. The correct
architecture is:

```text
genesis/vite.config.mjs.md
  owns vite.config.mjs as primary
  owns vite.shared.mjs as a fixed-path private auxiliary
```

It is wrong to:

- move the file and break JSKIT's scaffold/generator contract
- expose its helper functions as Program merely to keep the path
- classify a production-imported supported file as an unowned final artifact
- leave it outside ownership

At the time of this run, Genesis manifests could reverse-resolve exact
ownership claims, but the conversion validator, candidate boundary,
source/link analysis, and normal synchronization still assumed every
auxiliary lived below the mechanical `<primary-without-extension>/` root.
Supporting reviewed fixed-path auxiliaries was therefore a real cross-cutting
ownership feature, not a one-line planner relaxation.

The strict stack needs one additional exact JSKIT rule:

> `vite.shared.mjs` is fixed at the app root and is private implementation
> owned by `vite.config.mjs`.

More generally, generator-managed adjacent support files need exact fixed-path
ownership sourced from stack/generator evidence.

The strict trial working tree's `genesis/stack.md` was strengthened after the
failure to state both fixed layouts explicitly:

```text
bin/server.js owns fixed-path server.js and server/lib/*
vite.config.mjs owns fixed-path vite.shared.mjs
```

The exact pre-run stack remains recoverable from trial baseline commit
`d3b413b`; the post-run stack change intentionally makes the saved plan stale,
so the failed Vite plan cannot be resumed accidentally.

### Reassessment

The closed stack/capsule plan worked for its intended amnesia problem. It
eliminated repeated framework and tool rediscovery and produced minimal public
Program on the first attempt.

The experiment also found the next prerequisite before a full JSKIT run:
Genesis ownership needed to represent explicitly reviewed private auxiliaries
at framework-fixed paths. The implementation described below now satisfies
that prerequisite; the stale 28-module plan must still not be resumed because
its architecture and input hashes predate the new contract.

## Exact-path ownership and central stack curation

The follow-up implementation makes the ownership manifest's exact `files`
paths authoritative. The mechanical `<primary-without-extension>/` directory
remains the default allocation namespace for new private files and the
ambiguity guard for unlisted files, but it is no longer a compulsory
relocation boundary.

An established module may therefore own:

```json
{
  "schemaVersion": 1,
  "genesisFile": "genesis/vite.config.mjs.md",
  "files": [
    { "path": "vite.config.mjs", "role": "primary" },
    { "path": "vite.shared.mjs", "role": "auxiliary" }
  ]
}
```

No extra `fixed` flag or second ownership structure is used. Reverse lookup,
snapshots, context assembly, candidate write boundaries, JavaScript link
validation, guarded installation, checkpoints, conversion, and convergence
all consume those exact paths. Conversion may propose an auxiliary outside
the conventional root only when evidence establishes a framework-fixed path
and the proposal preserves it in place with identical `source` and `target`.
Newly allocated private implementation still belongs below the conventional
root.

Focused coverage now proves:

- an ownership manifest accepts and indexes an exact fixed-path auxiliary
- selecting that auxiliary redirects to its owner
- synchronization and accepted checkpoints include the exact path
- conversion preserves the exact path instead of moving or promoting it
- candidate validation permits the recorded path and no unrelated path

The second improvement removes repeated framework rediscovery from fresh
atomic turns. A plain supplied stack such as `Use JSKIT` is resolved once by a
central persistent technology-stack curator before writing operations. The
curator receives the bounded Git-visible project, installed-tool evidence,
explicit Context files, shell access, and authoritative documentation access.
It may write only `genesis/stack.md`.

The curator:

- preserves `## Provided` verbatim
- preserves supplied `## Environment` entries and `### Context` references
- may add missing Environment declarations but never values or secrets
- consolidates reusable technology facts under `## Decided`
- records argv-safe Prepare, Develop, and Verify commands
- records `### Genesis structure` for conversion, including primary families,
  private support families, generator-owned shapes, fixed framework paths, and
  retained or generated artifacts

The resolved stack and deterministic `.genesis/stack.json` projection are
installed atomically. Failed candidates, diagnostic history, raw event
evidence, and the persistent Codex session remain in private Git metadata, so
research is not lost.

Atomic file agents never edit or research the stack. When one reports:

```text
STACK_CONTEXT_INCOMPLETE: <exact missing fact and affected paths>
```

Genesis routes that diagnostic to the same central curator. Ordinary
synchronization leaves the selected Program and implementation untouched and
asks the caller to rerun against the enriched stack. Conversion planning
rediscovers the project and restarts once. If stack context changes while a
reviewed conversion is being applied, the operation stops with
`replan-required`; it never mutates architecture underneath the old plan.

Concurrency checks cover the branch, supplied stack, and the complete bounded
Git-visible input set. A file addition, removal, content change, or unsafe
curator write blocks installation. Focused tests also prove one-time plain
stack resolution, planning restart after missing context, additive Environment
declarations, preserved failure evidence, and immediate rejection of
out-of-boundary writes.

The next experiment must begin from the immutable native JSKIT baseline, not
the stale strict trial. First convert only the Vite and Playwright configuration
boundary and verify that `vite.shared.mjs` remains at the application root
while ownership records it as private to `vite.config.mjs`. Reassess that
bounded result before attempting a full project conversion.

### Exact-path omission found by the bounded trial

The first proactive JSKIT resolution correctly classified `vite.config.mjs`
as a Program primary and `vite.shared.mjs` as its private support, but it did
not say that the helper must remain at the repository root. The subsequent
conversion plan therefore proposed moving it below `vite.config/`.

That proposal was not applied. The retained JSKIT scaffold validator explicitly
requires `vite.shared.mjs` as a top-level entry, so this was concrete
framework-path evidence rather than an implementation preference. The curator
and planner contracts now state that an exact path named by a manifest,
generator record, lifecycle validator, authoritative framework documentation,
or project test overrides the conventional auxiliary allocation directory.
The curator must name both the support path and its owning primary; a broad
statement such as “Vite helpers are private” is insufficient.

The next explicit resolution correctly added the `vite.shared.mjs` fixed-path
contract, but also described `server/lib/databaseEnvironment.js` as “shared
private support” owned by both the server command and Knex configuration. That
is not representable: every implementation path has exactly one owner. Because
the helper is directly consumed by two independent primary boundaries, its
meaningful operation must become a shared Program primary (tests do not count
as an additional consumer), or conversion must block for restructuring. The
curator and planner now forbid multiple private owners explicitly.

The same trial exposed a command-selection issue before application. The
curated stack listed JSKIT's umbrella `npm run verify` alongside server tests,
client tests, lint, and build. The umbrella is redundant and can invoke
database-aware project diagnostics even though the supplied Environment has no
database values. Curator guidance now treats package scripts as evidence rather
than automatically safe commands: it must omit an umbrella that duplicates
component checks or requires unavailable services, credentials, browser
installation, database introspection, or deployment infrastructure.

### Successful bounded fresh-baseline result and timing

After those corrections, planning the two selected roots completed in 35.45
seconds. The reviewed plan contained:

```text
genesis/playwright.config.mjs.md
  primary: playwright.config.mjs
  implementation changes: none

genesis/vite.config.mjs.md
  primary: vite.config.mjs
  exact auxiliary: vite.shared.mjs
  relocation: none
```

Applying that plan completed successfully in 315.43 seconds. It drafted and
linked both Program modules, preserved all three implementation files
byte-for-byte, installed singular ownership and deterministic projections, ran
dependency preparation plus server tests, client tests, lint, and the
production build, and converged. A second bounded `convert` completed without
AI in 0.42 seconds.

Correctness is now demonstrated, but the 315-second application exposed two
unnecessary implementation-agent turns. Both merely proved that identity
mappings were unchanged. Genesis now omits that work when every source equals
its target and the reviewed plan requests no implementation edit or test
migration. It mechanically validates the planned surface, writes ownership and
projection metadata, and records the accepted checkpoint instead. The planner
prompt also forbids no-op `implementationChanges` entries such as “retain this
path.”

The same stack pass briefly promoted the extensionless
`.vibe64/bin/preview-identity` artifact to a Program primary even though this
Genesis release cannot compile it. Stack-resolution capsules now state the
exact supported target extensions; unsupported commands and configuration
artifacts remain retained/final rather than receiving impossible Program
counterparts.

One proactive refresh then promoted `server.js` to a separate server/API
primary even though `bin/server.js` is its only independent production
consumer; test imports were the other visible edges. That violates the
minimum-public-surface rule. HTTP endpoints are externally meaningful and must
be described in Program, but their router/server implementation stays private
to the command when there is only one production owner. Curator and planner
guidance now make that distinction explicit.

### Fresh rerun after deterministic adoption

A second trial was created from the immutable native JSKIT baseline with only
the resolved stack; none of the first trial's Program files were copied.

- Semantic planning: 34.50 seconds.
- Both proposed modules had identity mappings and empty
  `implementationChanges`.
- Program drafting, linking, deterministic adoption, dependency preparation,
  server tests, client tests, lint, and production build: 153.35 seconds.
- Total reviewed plan plus application: 187.85 seconds.
- Immediate convergence check with no AI: 0.43 seconds.

The conversion journal records both final module actions as `adopt-module`.
There were no implementation Codex sessions. `playwright.config.mjs`,
`vite.config.mjs`, and `vite.shared.mjs` remained byte-identical to the
immutable baseline, and the Vite ownership manifest records the root-level
helper as its exact private auxiliary.

This cuts bounded application time from 315.43 to 153.35 seconds. Program
drafting is now the dominant AI cost. Further latency work should parallelize
independent Program drafts while preserving deterministic link, installation,
and journal order; it should not remove the independent graph and project
verification checkpoints.

### Final validation and performance judgment

The deterministic-adoption implementation passed the complete Genesis test
suite: 148 tests passed with no failures. Genesis then checked its own Program,
ownership, type registry, and projections successfully. JavaScript syntax
checks and `git diff --check` also passed.

The bounded result is correct, but 187.85 seconds is not yet a satisfactory
first-turnaround target for only two small configuration modules. It is useful
evidence that the architecture now converges safely, not evidence that the
latency problem is solved. A completely plain stack also needs its one-time
technology-resolution pass; the measured converged explicit resolution took
91.96 seconds and is intentionally not repeated during ordinary operations.

The next latency change should therefore be narrow:

1. Draft Program modules whose dependency sets do not intersect in parallel.
2. Keep type-registry changes serialized or merge them through a deterministic
   conflict check.
3. Link and validate the complete Program graph once all drafts are ready.
4. Install and journal in stable order.
5. Run the stack-declared project verification once after the batch.

That targets the dominant remaining latency without weakening ownership,
candidate isolation, graph validation, implementation preservation, or final
project verification.

## Complete fresh JSKIT conversion, 2026-07-25

The next run used the immutable native scaffold:

```text
/home/merc/Development/current/_old_crap/gentest2-native-baseline.OoLh6V
```

and created the preserved conversion trial:

```text
/home/merc/Development/current/_old_crap/gentest2-full-plan-v6.7IqZt3
```

No Program or ownership files from an earlier trial were copied into it. The
fresh semantic plan took 198.25 seconds and initially had plan identity:

```text
sha256:27d6069b4ac61dec59b23cb0cebe8c22162cf530bf804d617d5e25192330092a
```

The reviewed architecture contained 21 target-bound modules. The completed
project contains 22 Program sources when `genesis/types.md` is included, or 23
Markdown files when the non-Program `genesis/stack.md` is also counted.
Ownership records 19 independently entered `external` modules and two
production-consumed `shared` modules:

```text
shared  genesis/config/public.js.md
shared  genesis/server/lib/databaseEnvironment.js.md
```

Every other target-bound module records `boundary: "external"`. This explicit
classification is necessary because a converted framework boundary is not
always reconstructible from a JavaScript export or package manifest after
conversion. Existing ownership manifests without a boundary remain valid.

Two deliberately unsupported shared placeholder files remain reviewed final
artifacts:

```text
packages/main/src/shared/index.js
packages/main/src/shared/schemas/index.js
```

The completed journal contains 44 ordered actions: 21 Program drafts, one
whole-graph link, 21 deterministic adoptions or implementation alignments, and
one final-artifact metadata action.

### Conservative two-worker result

Program drafting now uses dependency layers. At most two modules from the same
layer are generated concurrently in separate candidate workspaces. Candidate
installation and journal advancement remain serial and stable. If both
candidates change `genesis/types.md`, the later candidate is discarded and
regenerated serially after the first type change is accepted.

A separate bounded two-module trial completed its apply phase in 125.60
seconds, compared with 153.35 seconds for the preceding sequential equivalent:
a 27.75-second, 18.1-percent improvement. The measured plan-plus-apply total
was 167.75 seconds.

The complete 21-module application was intentionally interrupted while
deterministic validator defects were repaired, so its roughly 50 minutes from
first Program installation to completed journal is not a clean throughput
benchmark. It measures an active compiler-development experiment, not one
uninterrupted conversion.

### Deterministic defects exposed and fixed

The generated Program candidates were mostly usable. The full application
instead exposed assumptions in Genesis that were too narrow for a real
framework project:

1. A Vue component's public semantic name was incorrectly forced to match its
   filename stem. A route such as `index.vue` may correctly provide
   `HomePage`.
2. The golden-rule checker could forget that a reviewed framework or process
   module was externally entered after planning. Ownership now optionally
   persists `boundary: "external"` or `boundary: "shared"`, and project graph
   analysis consumes it.
3. Framework composition may bind a public provider through declarative
   metadata rather than a JavaScript import. Validation now accepts an exact
   provider-owned implementation path plus the exact exported symbol.
4. JavaScript may implement a declared zero-parameter constructor implicitly.
5. One public object argument may remain one named binding; Program does not
   require implementation destructuring merely because it enumerates the
   accepted fields.
6. Two modules may interact through a command's HTTP resource rather than a
   static import. Validation accepts this only when Program and implementation
   name the same exact resource.
7. A server command may consume an HTML Program module through its built
   document artifact rather than importing raw HTML into Node.
8. `NO_CHANGE` compared executable permissions with the full `stat` mode
   instead of its permission bits, causing a correct command to appear stale.
9. A reviewed public module may explicitly forward a public symbol from
   another reviewed provider.
10. Conversion previously rediscovered conventional auxiliaries after
    applying the reviewed plan. It now installs the plan's exact ownership
    list, so a nested primary is not absorbed merely because its path lies
    below another primary's conventional auxiliary root.
11. Converted command primaries are made executable deterministically.
12. An interrupted candidate is now mechanically validated before its
    persistent Codex session is resumed. If a validator correction makes the
    preserved candidate valid, Genesis installs it without wasting another AI
    attempt.
13. Exact ownership repair could leave an older accepted snapshot listing
    nested primaries as conventional auxiliaries. Conversion now narrows that
    checkpoint only when Program, primary, and every still-owned auxiliary
    remain byte-for-byte identical; it never accepts unrelated implementation
    drift.

These are generic conformance rules. None special-cases JSKIT package names,
routes, or files.

### What changed in the mature implementation

Conversion preserved almost the entire native implementation byte-for-byte.
Only three tracked files changed:

```text
bin/server.js               4 lines changed, executable bit added
server.js                  16 lines changed
tests/server/smoke.test.js 130 lines changed
```

The substantive architectural correction removed `createServer()` and
`startServer()` as test-facing exports. The executable command is the sole
public server boundary, and the smoke test now starts that command and verifies
`GET /api/health` across the real process boundary. This aligns the test suite
with the reviewed Program surface instead of retaining white-box exports for
tests.

One private variable was incidentally renamed from `spaDocument` to
`ApplicationDocument` while an obsolete document-binding diagnostic was being
repaired. It does not affect behavior or public architecture, but it is
recorded here because the final implementation was not literally byte-identical
outside the intended export/test migration.

### Final evidence

The converted application passed, in stack-declared order:

1. dependency preparation;
2. server tests;
3. client tests;
4. lint; and
5. the production build.

`genesis check` then reported no Program, type, graph, ownership, or projection
diagnostics. A repeated whole-project `genesis convert` converged in 0.50
seconds without AI. An ordinary `genesis sync genesis/bin/server.js.md`
subsequently reached `NO_CHANGE`, corrected the executable bit where needed,
and recorded its accepted checkpoint.

One final per-module status audit found two parent route checkpoints that still
listed nested route primaries from the pre-exact-ownership implementation. No
source had changed. The deterministic narrowing repair updated only private
accepted state, after which all 21 modules reported `NO_CHANGE`. Regression
coverage now reproduces that migration and proves that non-ownership drift is
refused.

The Genesis compiler itself passed 167 tests with no failures after all
changes, including focused coverage for parallel drafting and recovery,
semantic Vue names, explicit external/shared boundaries, declarative bindings,
implicit constructors, object arguments, command resources, built documents,
public forwarding exports, exact nested ownership, executable commands, and
preserved-candidate revalidation.

### Research conclusion

The full experiment supports the central model:

- An AI can derive a small, readable Program architecture from a mature
  framework application and preserve nearly all of its implementation.
- Atomic generation is useful, but the AI is not a trustworthy disposable
  compiler. Deterministic validation found real mistakes and incomplete
  assumptions.
- The implementation remains precious. Program and implementation need
  bidirectional synchronization, accepted baselines, durable rejected
  candidates, and project tests.
- Safe parallelism is possible when it is limited to isolated independent
  drafts; linking, installation, shared-type conflict resolution, and
  verification must remain deterministic.

The finishing result is therefore not “English replaces source.” It is that a
minimal readable Program and a mature managed implementation can become two
complementary authoritative views of one working system.
