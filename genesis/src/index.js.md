# Genesis library

Synchronizes readable Program modules with persistent managed implementation
while keeping private realization out of the public Program graph.

## Uses

- [`spawn()`](package:npm/node:child_process#spawn) runs Git, Codex, and target checks without a shell.
- [`Program authoring prompt`](asset:prompts/program-author.txt)
- [`Atomic synchronizer prompt`](asset:prompts/atomic-base.txt)
- [`JavaScript target instructions`](asset:prompts/javascript.txt)
- [`HTML target instructions`](asset:prompts/html.txt)
- [`Vue target instructions`](asset:prompts/vue.txt)
- [`Project-agent workflow prompt`](asset:prompts/agent.txt)
- [`Initialization instructions`](asset:prompts/init.txt)
- [`Initialization review instructions`](asset:prompts/init-review.txt)
- [`Conversion planning instructions`](asset:prompts/conversion-planner.txt)
- [`Conversion Program instructions`](asset:prompts/conversion-program.txt)
- [`Conversion implementation instructions`](asset:prompts/conversion-implementation.txt)
- [`Stack resolution instructions`](asset:prompts/stack-resolver.txt)
- [`Synchronizer result schema`](asset:schemas/synchronizer-result.schema.json)

## Provides

### `parseProgram()`

#### Parameters

* `programSource`: complete Program Markdown as text
* an optional [Parse options] object containing the following field and defaulting to an empty object:
  * `programPath`: the canonical Program path, defaulting to `genesis/unknown.js.md`

#### What it does

1. It normalizes line endings and recognizes Markdown headings only outside
   CommonMark fenced code. An opening run of at least three backticks or tildes
   may be followed immediately by an information string such as `markdown`; a
   closing fence uses the same marker and at least the opening length. Neither
   headings nor type syntax inside the complete fence are parsed. Every section
   scan ends at the next heading of equal or higher level, or at the finite end
   of the source when there is no such heading; no scan reads beyond the final
   source line. It requires exactly one H1 title, one `## Uses`, and one
   `## Provides`.
2. It parses Uses as either the sole sentence `- Nothing outside this file.` or
   unique Markdown links with backticked symbols. An exact link may occur only
   once, and one visible symbol may name only one provider; repeating the same
   symbol with another provider is ambiguous and invalid. Project providers must be
   `@/<file>.md#<anchor>` without traversal; package and platform providers must
   have an anchor; asset identities must be relative and traversal-free. Types
   are rejected from Uses because `[Type name]` resolves implicitly.
3. It parses top-level provided symbols from exact backticked H3 headings under
   Provides. An exported class is declared by the canonical linked-list form
   defined in `Program authoring prompt`, receives exactly one matching
   level-two class section, and owns exactly one constructor plus its public
   level-three instance and explicitly prefixed static methods. Constructors,
   instance methods, and static methods remain distinct public member kinds.
   Kind is derived in this order: `genesis/types.md` provides types; `.vue.md`
   provides a component; `.html.md` provides a document; a path below
   `genesis/bin/` ending in `.js.md` or `.mjs.md` provides a command when its
   symbol is the target filename without the JavaScript extension; a symbol
   ending in `()` is a function; and remaining symbols are values or root
   Program-library definitions. A remaining symbol is a `library` only when
   its file has no implementation target and is itself a root Program library;
   a remaining symbol in any targeted file is a `value`. Command recognition
   occurs before generic
   JavaScript classification: `genesis/bin/example.js.md` providing `example`
   is a command, not an exported JavaScript value.
4. Every function, method, and command must contain exactly one
   `#### Parameters`, `#### What it does`, and `#### Returns` section in that
   order. Parameters is either `No parameters.` or one bullet per argument;
   nested bullets are allowed only beneath an argument described as an object
   containing those exact fields. Positional and nested field names must be
   backticked. Each present valid section is retained even when another section
   is missing. A missing or repeated required section produces
   `INVALID_PARAMETERS_COUNT`, `INVALID_WHAT_IT_DOES_COUNT`, or
   `INVALID_RETURNS_COUNT`; any other level-four operation section produces
   `UNEXPECTED_OPERATION_SECTION`; and incorrect ordering produces
   `INVALID_OPERATION_SECTION_ORDER`.
5. It discovers each distinct `[Type name]` reference outside Markdown links,
   inline code spans, and fenced code, retains source lines, rejects empty or
   duplicate public identities, and emits diagnostics in source order without
   interpreting behavior prose. The following source contains only the type
   reference `Result`:

   ```markdown
   A [Result]; the literal syntax `[Not a type]` and [`link`](@/other.md#link).
   ```

#### Returns

A [Parsed Program]. Invalid Program returns `valid` as false with complete
diagnostics; malformed authored input is not thrown as a parser exception.

### `buildProgramProjection()`

#### Parameters

* a [Projection request] object containing:
  * `parsedProgram`: an optional already parsed [Parsed Program], defaulting to absent
  * `programPath`: the canonical project-relative Program path
  * `programSource`: the complete Program Markdown, required when `parsedProgram` is absent

#### What it does

It uses the supplied parsed Program or calls the module's own Program parser on
the supplied source. It deterministically creates the schema-version-2 City
record, infers the target by removing the final `.md`, derives the private
auxiliary root by removing the target's final extension, assigns stable
`@/file.md#anchor` identities, separates runtime Uses from implicit type
references, preserves function parameters, behavior, and returns as distinct
fields, omits optional fields rather than emitting them as `null` or empty text,
includes local diagnostics and source locations, and hashes the exact
normalized Program source with SHA-256. Object keys and arrays have stable
ordering for identical Program input. A symbol anchor removes a trailing `()`,
normalizes Unicode with NFKD, lowercases it, replaces each run outside ASCII
letters and digits with one `-`, and trims leading or trailing `-`; the special
symbol `*` has anchor `all-exports`.

#### Returns

The [Program projection] for the requested module. It does not read or write a
projection file.

### `readProgramAuthorPrompt()`

#### Parameters

No parameters.

#### What it does

It reads `Program authoring prompt` as UTF-8 text so another AI can be
instructed to apply the same module, data-flow, type, and golden-rule
constraints. A read failure passes to the caller.

#### Returns

The complete Program-authoring prompt text without modification.

### `readAgentPrompt()`

#### Parameters

No parameters.

#### What it does

It reads `Project-agent workflow prompt` as UTF-8 text so a conversational
project agent can follow the canonical source-ownership and synchronization
workflow. A read failure passes to the caller.

#### Returns

The complete project-agent workflow prompt text without modification.

### `resolveStack()`

#### Parameters

* a [Stack resolution request] object containing:
  * `onEvent`: an optional operation receiving ordered progress records
  * `projectRoot`: the explicit project root inside a Git worktree
  * `runner`: an optional [Atomic runner], defaulting to the isolated Codex runner
  * `write`: whether the validated stack and projection are installed, defaulting to true

#### What it does

1. It explicitly invokes the same central technology-stack curator used by
   automatic missing-context repair, even when `genesis/stack.md` is already
   structured. It receives the bounded Git-visible project, installed-tool
   evidence, explicit Context files, and authoritative documentation access.
   Its hard discovery budget is twelve shell or web commands and one fetch of
   any documentation artifact.
2. The curator may write only `genesis/stack.md`. It preserves Provided
   exactly, preserves supplied Environment entries and Context references,
   adds only missing Environment declarations, and consolidates durable
   technology decisions, the smallest non-redundant argv-safe Commands set,
   and one complete `### Genesis structure` conversion contract. Executable
   JavaScript or MJS configuration invoked by a framework or tool is recorded
   as an external Program primary; fixed placement does not make that boundary
   private or final, and its single-consumer support may remain exact-path
   private implementation.
3. It validates the complete stack mechanically, rejects every other candidate
   write, and confirms that the Git context and bounded inputs did not change.
   A compatible failed session resumes against its preserved candidate and
   diagnostics; a curator-prompt or result-schema change starts a fresh
   compatible session against that same evidence.
4. With `write` true, it atomically installs `genesis/stack.md` and its
   deterministic `.genesis/stack.json` projection. With `write` false, it
   preserves and reports the validated private candidate without changing the
   project.

#### Returns

A [Stack resolution result].

### `initializeProject()`

#### Parameters

* an [Initialization request] object containing:
  * `abort`: whether to discard the active private initialization run, defaulting to false
  * `initializerRunner`: an optional [Atomic runner] used only for native project construction, defaulting to `runner`
  * `onEvent`: an optional operation receiving ordered progress records
  * `projectRoot`: the explicit root of the new project inside a Git worktree
  * `resume`: whether to continue the active private initialization run, defaulting to false
  * `reviewerRunner`: an optional independent [Atomic runner] used only for construction conformance review, defaulting to `runner`
  * `runner`: an optional common [Atomic runner] used for whole-project assimilation and as the fallback for either specialized runner, defaulting to the isolated Codex runner
  * `verifier`: an optional [Initialization verifier], defaulting to technology-agnostic execution of the stack's declared Prepare and Verify argv in a disposable copy
  * `write`: whether the complete verified candidate is installed, defaulting to true

#### What it does

1. It requires `genesis/stack.md` and, apart from that stack and optional
   `genesis/types.md`, refuses initialization when the project already contains
   a Program module, Genesis operational metadata, or a supported JavaScript,
   Vue, or HTML implementation. It directs an established project to
   synchronization, explicit single-file import, or project conversion rather
   than reinterpreting existing source. With `abort` true it instead removes
   the active private run and returns without invoking AI or changing the
   project.
2. It creates a durable private run tied to the current repository, subtree,
   branch, and Git base, then copies every non-operational supplied file into
   that run without changing the real project. With `resume` true it requires
   the same branch and base, reloads the preserved candidate and accepted
   phase, and continues without repeating completed work.
3. It invokes `initializerRunner` persistently with `Initialization
   instructions`, the complete supplied stack, and every explicitly referenced
   Context file. The constructor uses the real generator, scaffolder, package
   manager, migration tool, documentation, or command sequence selected by
   that context; when no native generator exists it may create files directly.
   It builds the actual working implementation before Program. It may create
   source, package metadata, lockfiles, configuration, and other meaningful
   technology output, and may add necessary current choices beneath
   `## Decided`. It must preserve supplied Provided and Environment meaning,
   every supplied Context reference, and every supplied file. It may not create
   Program modules or Genesis operational metadata.
4. It rejects deleted inputs, malformed or changed stack authority, missing
   Develop or Verify commands, invalid candidate Git state, dependency or build
   output presented as source, or a result with no implementation suffix
   supported by this Genesis release. It supplies each complete failure
   diagnostic back to the same construction session for at most three total
   attempts. The candidate, raw Codex events, structured reports, diagnostics,
   and session identity remain in the private run after failure.
5. It passes a disposable source copy and parsed stack to `verifier`. The
   default runs the declared Prepare commands followed by the declared Verify
   commands as exact argv without a shell and contains no package-manager,
   framework, language, build-system, or test-runner knowledge. It then invokes
   `reviewerRunner` with `Initialization review instructions` to independently
   confirm that the candidate genuinely uses the selected technologies and
   their native workflow. The reviewer is read-only; any candidate write made
   during review rejects the result.
6. It uses the module's whole-project conversion behavior to inspect the
   verified implementation and select the minimum public module architecture.
   It first drafts and links the complete Program graph without changing
   implementation, then aligns only reviewed implementation and test changes.
   It adopts identity-mapped modules with no requested implementation work
   deterministically, creates ownership and projections, verifies the
   assimilated project, and requires structural convergence. Conversion candidates,
   complete diagnostics, and Codex session identities persist inside the
   initialization run so an interrupted or rejected action resumes in place.
   When a preserved older plan violates the current source-ownership contract,
   resume creates a corrected plan from the already constructed application
   instead of reconstructing it.
7. With `write` false, it preserves the ready run and returns its complete diff
   and evidence without installing or checkpointing anything. Otherwise it
   confirms that Git context and every supplied input remain unchanged,
   installs the complete candidate through the guarded multi-file installer,
   rechecks the installed Program, and records accepted checkpoints for all
   target-bound modules. It never stages or commits the real project. A block
   or failure installs nothing and identifies `genesis init --resume` and
   `genesis init --abort`.
8. It emits ordered construction, verification, review, assimilation,
   installation, and bounded Codex progress through `onEvent`.
   Progress-handler failure stops the operation rather than silently losing the
   caller's control channel.

#### Returns

An [Initialization result] describing the private run, Program,
implementation, retained files, construction and review reports, native and
assimilation verification, complete diff, and whether the verified candidate
was installed.

### `synchronizeFile()`

#### Parameters

* a [Synchronization request] object containing:
  * `base`: an optional explicit Git revision, defaulting to private accepted state and then HEAD
  * `dependencyChanged`: whether a reachable dependency changed, defaulting to false
  * `inputPath`: the selected Program or implementation path
  * `onEvent`: an optional operation receiving ordered progress records
  * `operation`: `sync`, `import`, or `compile`, defaulting to `sync`
  * `projectRoot`: the explicit project root inside a Git worktree
  * `runner`: an optional [Atomic runner], defaulting to the isolated Codex runner
  * `write`: whether accepted writes are installed, defaulting to true

#### What it does

1. It resolves the input to one Program/implementation pair, infers the
   JavaScript, Vue, or HTML target from the final implementation extension, and
   requires an explicit project root inside a Git worktree plus
   `genesis/stack.md` as bounded technology context.

   * A Program input selects its mechanical implementation and existing
     ownership.
   * An implementation input is first looked up in the complete committed
     ownership index. An owned primary selects its Genesis module. An owned
     auxiliary fails with `IMPLEMENTATION_OWNED_AS_AUXILIARY`, identifies its
     exact owner and manifest, and never receives a separate Program
     counterpart. Conflicting claims fail with `OWNERSHIP_CONFLICT`.
   * An implementation whose mechanical Program counterpart already exists but
     lacks ownership is treated as an incomplete existing module whose metadata
     may be repaired.
   * `sync` never turns an unowned implementation into a new Program module. It
     fails with `UNOWNED_IMPLEMENTATION` and directs the caller to explicit
     `import` or project conversion.
   * `import` of an unowned implementation is the developer's explicit
     declaration that the selected file and its exported surface form a new
     public module. Before invoking AI, it requires a closed single-file
     boundary. Existing files below the would-be auxiliary root, unresolved or
     dynamically selected local dependencies, non-relative dependencies that
     are neither runtime built-ins nor declared packages, imports of another
     module's private auxiliary, and imports of other unowned supported
     implementation fail with `SINGLE_FILE_CONVERSION_REQUIRED`. Imports of an
     established module must name symbols on that module's public Genesis
     surface. The diagnostic lists the evidence and directs the caller to
     project conversion. It never silently claims a same-named directory or
     another existing implementation file.

   A missing side of an established or explicitly imported pair is created from
   the existing side; a side that existed at the accepted baseline and
   disappeared requires an explicit deletion or rename instead of being
   inferred. A root outside Git fails with `GIT_REPOSITORY_REQUIRED`; any
   symlink in the selected module path fails with `SYMLINKED_PROJECT_PATH`
   before the linked target is read or changed. `projectRoot` may be the
   worktree root or a nested subtree; every Git-tree and checkpoint path is
   prefixed by that subtree's repository-relative path while every reported
   module path remains relative to `projectRoot`.
   After those read-only safety checks, a writing operation with a plain stack
   invokes `Stack resolution instructions` in one durable
   private candidate. The curator receives the bounded Git-visible project,
   shell/tool evidence, and authoritative documentation access, but may write
   only `genesis/stack.md`. Its discovery turn permits at most twelve shell or
   web commands and one fetch of any documentation artifact. It preserves
   Provided exactly, preserves supplied Environment entries and Context
   references, may add missing Environment declarations, and consolidates
   current technology facts beneath Decided.
   Its input is limited to fifty thousand files and one GiB; concurrent
   additions, removals, or changes block installation. A failed resolution
   retains its candidate, diagnostics, raw runner evidence, and session below
   private Git metadata. It resumes that session while the curator prompt and
   result schema are unchanged. If either compiler contract changes, it keeps
   the candidate and evidence but starts a fresh session against them so a
   stale output schema cannot trap repair. After a successful resolution it
   rediscovers the pair before acquiring the module lock.
2. It serializes the pair for the duration of discovery, candidate generation,
   installation, verification, and checkpointing. A concurrent live owner
   fails with `PAIR_BUSY`; claims abandoned by a crashed process are recovered
   after a bounded stale interval instead of permanently blocking the pair. It
   compares the current Program, primary target, and every exact auxiliary in
   established ownership with the last applicable private checkpoint. Only a
   manifestless partial module falls back to every regular file below the
   deterministic conventional auxiliary root. An exact
   checkpoint remains applicable across a branch switch; otherwise it is used
   only when its branch history continues. An explicit `base` uses that Git
   revision instead; when it is present, no private-checkpoint fact, including
   a recorded dependency or context hash, affects the selected baseline or
   mode. File comparison uses Git-tracked modes: every regular file with no
   executable bit is normalized to `0644`, and every regular file with any
   executable bit is normalized to `0755`. Differences such as filesystem mode
   `0664` versus Git mode `0644` are not changes. Content, existence, and this
   normalized tracked mode are compared independently.
3. It selects exactly one mode: `CREATE_PROGRAM` when only implementation
   exists; `CREATE_IMPLEMENTATION` when only Program exists;
   `PROGRAM_TO_IMPLEMENTATION` when only Program differs from the accepted
   baseline; `IMPLEMENTATION_TO_PROGRAM` when only the primary implementation
   or any owned auxiliary differs; `RECONCILE_BOTH` when both Program and
   implementation differ; and `NO_CHANGE` when neither differs. A dependency
   is changed only when its current existence, content, or normalized tracked
   mode differs from its corresponding accepted or Git-baseline state; merely
   discovering a dependency does not make it changed. A changed
   reachable Program dependency or retained package interface forces
   `PROGRAM_TO_IMPLEMENTATION` when implementation is otherwise unchanged and
   `RECONCILE_BOTH` when implementation also changed. An auxiliary-only
   realization refinement therefore selects `IMPLEMENTATION_TO_PROGRAM`, not
   `RECONCILE_BOTH`.
4. It reads `Atomic synchronizer prompt`, all target instructions, and
   `Synchronizer result schema` relative to the installed Genesis package that
   provides this function. These compiler-owned assets never resolve relative
   to the request's `projectRoot`; that root is the unrelated project being
   synchronized and need not contain Genesis prompts or schemas. It assembles
   a closed capsule containing those exact assets, complete previous and current
   Program, primary implementation, owned auxiliaries, mechanically extracted
   public source facts, reachable Uses and complex types, retained package
   context including package entrypoints, the parsed Provided, Environment, and
   Decided technology stack, its explicitly referenced Context files, source
   and context hashes, runner identity, and exact write paths. Context files
   participate in guarded candidate inputs and dependency hashing. Stack
   selects available realization mechanisms but creates no implicit Program
   Uses and does not make private framework operations part of the public
   module graph. Physical proximity never selects additional context. When
   Program may be recovered from implementation, the capsule also
   identifies each implementation export's distinct production
   consumers, test-only consumers, and external package or process boundary.
   Its `sourceSurfaceEvidence` is a [Source surface evidence], so incomplete or
   ambiguous consumer analysis is represented explicitly instead of being
   silently omitted.
   It obtains that evidence from tracked and non-ignored untracked source
   without supplying consumer implementations to the Atomic runner. Missing or
   ambiguous public providers or source-surface evidence block rather than
   being guessed. For an explicit new-module import, its exported surface is
   marked as developer-declared external behavior and the capsule supplies the
   public Genesis interfaces of every established local module it imports.
   Package boundary evidence expands `*` patterns in manifest targets,
   including targets nested inside conditional export objects.
   Malformed Program, unresolved required Uses or types, and incomplete source
   evidence may block synchronization. Golden-module policy diagnostics such as
   too few production consumers or a test Program module remain deterministic
   `checkProgram()` findings; they do not prevent an otherwise valid individual
   pair from synchronizing while a project graph is still being assembled.
5. For a mode requiring translation, it gives the capsule to the supplied
   [Atomic runner]. Without one, it calls `spawn()` without a shell in the
   disposable candidate workspace, feeds the prompt through standard input,
   and invokes `codex` with these arguments in order:

   * `exec --model gpt-5.6-sol --config model_reasoning_effort="xhigh"`
   * `--config model_reasoning_summary="detailed" --config hide_agent_reasoning=false`
   * `--ephemeral --ignore-user-config --ignore-rules` for an ordinary fresh translation; durable initialization, conversion, and stack curation omit `--ephemeral` so diagnostic-informed retries can resume the same session
   * `--dangerously-bypass-approvals-and-sandbox`
   * one `--disable` pair for each of `apps`, `multi_agent`, `goals`, `hooks`,
     `memories`, and `remote_plugin`
   * `--config web_search="live" --json`
   * `--output-schema` followed by the installed package path of
     `Synchronizer result schema`
   * `--output-last-message` followed by a temporary report path
   * `--cd` followed by the candidate workspace, then `-`

   It never supplies `--sandbox` or `--skip-git-repo-check`. Danger bypass is a
   deliberate prototype runner choice because the supported workspace sandbox
   is not reliable in every host environment. An ordinary translation keeps
   its structured result inside the disposable workspace and removes it after
   reading it. Durable initialization calls instead retain the result and raw
   JSON event stream in their private Git-metadata run.
   On platforms with
   process groups it starts Codex as the group leader. It accepts at most 16 MiB
   across standard output and error and allows at most sixty minutes. Exceeding
   either limit immediately sends `SIGKILL` to the complete group and does not
   return failure until the group has closed, so no descendant survives. It
   also handles `SIGINT` or `SIGTERM` received while Codex is active by killing
   the complete Codex group, waiting for it to close, and then reporting
   `PROCESS_CANCELLED` with the received signal, so cancellation leaves no
   detached descendant. These temporary parent-signal handlers exist only for
   the Codex execution; concurrent Git and target-check subprocesses do not add
   their own process signal handlers. It reports a timeout as `CODEX_TIMEOUT`;
   a nonzero exit or output overflow as
   `CODEX_EXEC_FAILED`; and a missing or malformed final report as
   `CODEX_RESULT_MISSING` or `CODEX_RESULT_INVALID`. It validates the final
   report with `Synchronizer result schema`. When `onEvent` is present, it
   parses Codex JSON lines and forwards at most 256 bounded turn, reasoning
   summary, candidate-file, and command-completion records in order. It ignores
   malformed runner noise and never forwards the unvalidated final response as
   progress.
   If an atomic report is blocked with
   `STACK_CONTEXT_INCOMPLETE: <exact missing fact and affected paths>`, it does
   not ask that file-level agent to research or edit project-wide context. It
   invokes the central persistent stack curator with the diagnostic. A writing
   operation atomically installs only the validated stack update and its
   deterministic projection; a dry run preserves only the proposed private
   candidate. The selected Program and implementation remain untouched, and
   the result tells the caller to rerun the same module against the enriched
   stack.
6. It permits candidate writes only to the selected Program file, primary
   target, controlled shared `genesis/types.md` when appropriate, exact
   auxiliaries already recorded by ownership, and regular files below the
   conventional auxiliary root. The conventional root is the allocation
   namespace for new private files; an established framework-fixed auxiliary
   remains at its exact manifest path. Before enforcing that boundary, it
   discards only Genesis's known deterministic validation by-products:
   `.genesis/stack.json`, files below `.genesis/index/`, and temporary
   `.genesis/report-*` files. If one of those files existed in the candidate
   baseline, it restores the exact baseline version. The controlling operation
   later generates the accepted projections itself. No other `.genesis` path
   receives this treatment. It rejects deletion, symlinks, writes elsewhere,
   mismatched reports, malformed Program, unparseable targets
   (including invalid JavaScript in an embedded HTML script),
   incorrect public exports or argument grouping, unresolved Program Uses,
   unrelated shared-type edits, and candidates that omit stated Program
   behavior. A primary JavaScript target may directly declare a public symbol
   or forward it from one of its owned auxiliary files; forwarded functions are
   resolved through that file so their callability and parameter grouping can
   be checked. A write outside the boundary fails immediately with
   `ATOMIC_WRITE_BOUNDARY_VIOLATION`, includes the sorted offending paths in
   `details.forbidden`, and is never retried.
   `CREATE_PROGRAM`, `IMPLEMENTATION_TO_PROGRAM`, and `RECONCILE_BOTH` may
   create `genesis/types.md` when absent or update only shared complex types
   referenced by the selected module; implementation-directed modes cannot
   edit shared types. Every structural rejection identifies the exact observed
   and required public facts. In particular, a missing expected export uses
   `PAIR_SURFACE_MISMATCH` and a message containing
   `Program provides <symbol>, but implementation does not export it`; it does
   not report only that the surfaces differ. Extra exports, wrong callability,
   and wrong argument grouping likewise name the affected symbols and include
   structured expected and actual evidence. Before installation it also links
   every relative JavaScript import within the primary target and every exact
   owned auxiliary without executing the candidate: every target must exist and
   every named import must be exported by that target. Exact retained asset
   targets supplied through Uses participate in this link graph even when they
   are outside the auxiliary root; a relative import of a retained JSON asset
   resolves to that supplied file and may use its default JSON value after the
   file parses successfully. An exact project Use similarly validates its
   provider read-only and follows relative forwarding exports recursively
   through that provider's owned auxiliary files; a public barrel still exports
   a symbol whose declaration lives in its private auxiliary tree. A failure
   states whether the target is unresolved or the named symbol is not exported;
   names the importer, requested symbol or specifier, and intended provider;
   includes those same values as structured evidence; and is repairable in the
   same candidate workspace. The explanatory wording is not otherwise
   prescribed.
   Every Git operation ignores inherited `GIT_*` routing variables. Candidate
   baseline commits additionally use an invocation-local identity with signing
   and hooks disabled, so host Git configuration cannot redirect or prevent an
   otherwise valid synchronization.
7. Only candidate failures with code `INVALID_IMPLEMENTATION`,
   `INVALID_PROGRAM`, `IMPLEMENTATION_MODE_MISMATCH`,
   `PAIR_SURFACE_MISMATCH`, or `UNSUPPORTED_VUE_SCRIPT` are repairable. Their
   complete structured diagnostic is appended and the rejected candidate
   remains in the same disposable workspace for repair, for up to three total
   attempts. The retry explicitly says `Repair that candidate in place` and
   `Re-audit the complete Program`, warns that the first mismatch is not proof
   of full coverage, retains every earlier diagnostic, and includes the exact
   failure code and messages such as `Program provides greet()` so the runner
   can correct the candidate without reconstructing it. Every other failure
   passes to the caller immediately.
8. It deterministically prepares the module's committed ownership manifest,
   recording its mechanical primary and the exact private auxiliary files
   retained or created by the candidate. A first explicit single-file import
   records only the selected primary; it does not infer ownership from
   neighboring paths. New private files use the conventional auxiliary root;
   existing evidence-backed framework-fixed private files may remain elsewhere
   and require no additional manifest flag. Unless `write` is false, it installs all effective writes,
   that ownership manifest, and deterministic projections as one guarded
   operation. It first confirms that the real pair, owned
   auxiliaries, prior ownership, and writable shared types still equal the
   snapshot captured before the Atomic runner began. That expected shared-type
   snapshot is never refreshed after candidate generation; a concurrent edit
   made while the runner works therefore aborts the entire installation before
   any write.
   An ordinary staging or installation failure restores displaced files in
   reverse order; a concurrent edit is never overwritten. If another process
   recreates a target after its original was displaced, Genesis retains both
   the external replacement and the original at the reported recovery path.
   Unsafe incomplete recovery is reported with its recovery paths rather than
   hidden.
9. It re-reads and validates the complete installed module, then records exact
   Program, primary, auxiliary, permission, context, Git-branch, and runner
   state in the single worktree-private ref `refs/worktree/genesis/state`.
   Checkpoint updates preserve other modules through compare-and-swap retries
   and never change HEAD, the project index, branch history, or ordinary push
   contents. If that ref already contains a missing, malformed, unsupported, or
   non-commit object, Genesis treats its state as inapplicable but still uses
   the exact raw object as the compare-and-swap expected value. It atomically
   replaces that object and uses it as a commit parent only when Git confirms
   that it is a commit.
10. `NO_CHANGE` invokes no AI, but still validates conformance, refreshes a
   stale projection or missing ownership manifest, and ensures a Program
   command is executable. A dry run produces the complete candidate diff and
   report, including every created file and content or executable-mode change,
   but changes neither project files nor accepted state. Every path, mode,
   baseline, change source, and decision is recorded as ordered discovery
   evidence.

These guarantees exist so large batches can be synchronized file-atomically
without losing either public meaning or mature private implementation work.

#### Returns

A [Synchronization result]. A semantic conflict returns `blocked`; invalid
inputs, unsafe candidates, concurrent changes, Git failures, and incomplete
recovery fail with a stable diagnostic code and structured evidence.

### `syncChanged()`

#### Parameters

* a [Changed synchronization request] object containing:
  * `base`: an optional explicit Git revision
  * `onEvent`: an optional operation receiving ordered progress records
  * `projectRoot`: the explicit project root inside a Git worktree
  * `runner`: an optional [Atomic runner], defaulting to the isolated Codex runner
  * `write`: whether accepted writes are installed, defaulting to true

#### What it does

1. It obtains tracked and untracked paths changed from the requested Git base,
   ignoring generated `.genesis/index/` projections. It maps supported Program
   and implementation paths to unique established module pairs through the
   ownership index. A changed supported implementation with no established
   owner or Program counterpart fails with `UNOWNED_IMPLEMENTATION`; batch
   synchronization never imports it implicitly. Owned auxiliaries schedule
   their owners rather than receiving separate Program counterparts. It records
   unrelated or unsupported paths separately.
2. It parses the Program graph without AI. Changes to a Program provider,
   `types.md`, a retained asset, package context, `genesis/stack.md`, or an
   explicitly referenced Stack context file schedule affected target-bound
   modules. A stack or Stack context-file change schedules every target-bound
   module because it changes their shared realization context. A `types.md`
   change schedules target-bound
   modules that contain at least one implicit shared-type reference, not modules
   with no type reference. A retained asset change schedules only modules that
   use that exact asset. A retained package-context change schedules every
   target-bound module in that package. Type, runtime, and generation
   dependencies remain distinct graph relationships.
3. It calls the module's own single-file synchronization behavior for each
   queued pair in deterministic order, passing through `runner`, `onEvent`,
   `base`, and `write`. When a synchronization changes a Program boundary, its
   newly affected consumers are appended once. Processing stops after a blocked
   result so later modules are not reconciled against an unresolved boundary.

#### Returns

A [Changed synchronization result] whose status is `blocked` when any processed
module blocked, otherwise `updated` when any module updated, and otherwise
`unchanged`.

### `statusFile()`

#### Parameters

* a [Status request] object containing:
  * `base`: an optional explicit Git revision
  * `inputPath`: the selected Program or implementation path
  * `projectRoot`: the explicit project root inside a Git worktree

#### What it does

It performs the same path resolution, Git/checkpoint baseline selection,
primary and owned-auxiliary comparison, context closure, mode selection, and
discovery reporting as synchronization, but invokes no runner, changes no file,
does not refresh projections, and records no checkpoint.

#### Returns

A [Status result] with `reconciled` true exactly when the selected mode is
`NO_CHANGE`.

### `convertProject()`

#### Parameters

* a [Conversion request] object containing:
  * `onEvent`: an optional operation receiving ordered progress records
  * `paths`: an optional list of project-relative adoption scopes, defaulting to the whole project
  * `projectRoot`: the explicit project root inside a Git worktree
  * `resume`: whether to resume the unfinished reviewed plan, defaulting to false
  * `runner`: an optional [Atomic runner], defaulting to the isolated Codex runner
  * `write`: whether to apply the reviewed plan, defaulting to false

#### What it does

1. It reads the supplied stack. Plain input first invokes one central,
   persistent technology-stack curator with the bounded Git-visible project,
   installed tool evidence, and authoritative documentation access. The
   curator writes only `genesis/stack.md`, preserves user-owned Provided and
   supplied Environment/Context entries, and establishes reusable Commands and
   `### Genesis structure` guidance. Its validated update and deterministic
   stack projection are installed atomically; failures retain their candidate,
   diagnostics, event evidence, and runner session privately. Exact support
   paths required by manifests, generator records, lifecycle validators,
   authoritative framework contracts, or project tests are recorded with
   their owning primary and override conventional auxiliary allocation. It
   never assigns one implementation path to several owners: a helper directly
   required by two independent primary modules becomes a shared Program
   primary or produces a blocking architecture diagnostic. Externally
   observable routes and handlers remain behavior of their sole command or
   package primary unless another independent production boundary or published
   interface consumes their implementation; test imports do not promote it.
   Its executable
   command set excludes redundant umbrella scripts and any check that requires
   unsupplied services, credentials, database introspection, browser
   installation, or deployment infrastructure. It then
   deterministically inventories Git-visible implementation, tests,
   generated or ignored paths, Genesis modules, semantic projections,
   ownership manifests, and explicit final-artifact exceptions. It classifies
   complete and partial modules, owned primaries and auxiliaries, supported
   unowned files, unsupported retained artifacts, missing owned files,
   ownership conflicts, and orphaned Genesis modules. Optional `paths`
   restrict which implementation may be adopted while allowing bounded
   read-only dependency and consumer evidence elsewhere. It requires and parses
   `genesis/stack.md`; that stack and every explicitly referenced Context file
   are inspected conversion inputs.
2. Without `write` or `resume`, it invokes `Conversion planning instructions`
   only when scoped supported files require semantic decisions. The isolated
   planner must account for every selected source file, minimize public module
   boundaries, keep test-only and single-consumer helpers private, identify
   required test migrations, and report every proposed write outside the
   selected scope. A supported file imported by planned production source
   cannot be left as a final artifact: it must belong to a private owner or a
   justified shared Program module. The planner receives the parsed Provided,
   Environment, and Decided stack context plus the exact explicit Context files
   so it preserves the project's selected technology environment without
   placing private library mechanics into Program. It may inspect broad source
   evidence because project conversion is choosing architecture, but physical
   proximity alone never establishes a boundary, ownership, or convention. It
   treats an optional `### Genesis structure` subsection in the stack's
   decided context as the selected technology-specific conversion contract for
   primary, auxiliary, fixed-path, generator-owned, and retained-artifact
   conventions without treating it as an ownership manifest. Together with
   the rest of the stack and explicitly selected Context files, that subsection
   is the complete technology guidance for each isolated conversion turn.
   Agents use the supplied project source, manifests, locks, and generator
   records as evidence, but do not search the host, network, package caches,
   `node_modules`, another repository, or project agent instructions to
   rediscover framework rules. Missing required stack guidance blocks with an
   exact `STACK_CONTEXT_INCOMPLETE` diagnostic rather than being guessed. On
   the first such diagnostic, it invokes the central curator with the missing
   fact, rediscovers the project, and restarts semantic planning once. If the
   enriched context is still insufficient, the saved plan remains blocked.
   It may recognize a source root with no production importer as an independently
   invoked tool or framework boundary only when stack, manifest, command, or
   framework evidence establishes that role.
   The proposal is developed in a durable private candidate and persistent
   Codex session so a rejected plan can be repaired on a later invocation.
   It saves the exact reviewable plan below the current worktree's private Git
   metadata. A converged or deterministically partial project invokes no
   planning AI.
3. With `write`, it requires the compatible saved plan, unchanged branch and
   base commit, matching inspected inputs, and a clean starting worktree.
   Existing partial modules first receive deterministic repair or ordinary
   synchronization. For newly planned modules it then uses `Conversion Program
   instructions` to draft every complete Program file against the plan's exact
   provider table, which includes reviewed new providers and already
   established Program providers, plus every implementation classification.
   Project Uses may name only entries in that table; types remain implicit, and
   private auxiliaries, final artifacts, self-calls, and invented modules are
   rejected with complete correction data.
4. After all drafts exist, it validates the complete Program graph as one
   linker step. A module whose source and target paths are identical and whose
   reviewed plan requests no implementation or test change is adopted
   deterministically: Genesis validates its planned surface, writes ownership
   and projection metadata, and records its checkpoint without invoking an
   implementation agent. Only modules with actual reviewed moves, code edits,
   or test migrations use `Conversion implementation instructions` to align
   implementation independently with the fixed Program. This
   pass preserves the mature implementation, moves only reviewed files,
   exposes only the reviewed public surface, updates only approved tests, and
   creates exact ownership and deterministic projection metadata atomically.
   It may reorganize newly allocated JavaScript private files below the public
   primary's conventional auxiliary directory. A reviewed fixed-path auxiliary
   keeps identical source and target paths and is recorded directly in the same
   ownership manifest. Unsupported exceptions are recorded without changing
   their bytes.
   The controlling Genesis process performs deterministic proposal, Program,
   ownership, candidate-boundary, and convergence validation; atomic
   conversion agents do not locate or invoke Genesis, ProgSync, doctor
   commands, or ad-hoc replacement validators inside their candidates.
5. It records every accepted draft, graph link, deterministic adoption,
   implementation alignment, and resulting project state in a private
   conversion journal. Each AI action has
   a durable candidate and Codex session. A rejected candidate receives its
   complete diagnostics and remains inspectable; `resume` continues that same
   candidate after the last completed attempt rather than discarding it.
   Already completed actions are not repeated, and a fully installed action
   whose journal advance was interrupted is recognized from exact file states.
   Incompatible branch, base, inputs, plan, mixed installation state, or
   concurrent edits block rather than being overwritten.
   If an action reports missing stack context, it centrally curates the stack
   but stops the old conversion with `replan-required`; it never changes the
   reviewed architecture halfway through plan application.
6. After all actions, it runs the module's own Program checker, every Prepare
   command, and then every Verify command declared in `genesis/stack.md`,
   passing each declared argv directly to a process without a shell. Preparing
   first makes verification independent of a pre-existing dependency tree or
   generated development prerequisites. It does not inspect package metadata
   or infer a package manager, language, framework, build system, or test
   runner. It then inventories the scope again and succeeds only when no
   supported unowned file, deterministic action, or ownership conflict
   remains. A later planning run over that converged state performs no AI call
   and proposes no change.

#### Returns

Without `write`, a [Conversion plan]. With `write` or `resume`, a
[Conversion result]. Blocking semantic proposals return a blocked plan;
missing context discovered while applying a plan returns `replan-required`
after updating stack.md;
invalid ownership, stale review state, unsafe candidates, verification
failures, and incomplete convergence fail with stable diagnostic evidence.

### `checkProgram()`

#### Parameters

* a [Program check request] object containing:
  * `projectRoot`: the explicit root whose `genesis/` tree is checked

#### What it does

1. It requires and validates `genesis/stack.md` without treating it as a
   Program module or City provider. It recognizes peer `## Provided`, optional
   pre-initialization `## Environment`, and `## Decided` sections in that
   order. Environment remains only in the stack source and bounded AI context.
   It parses any canonical `### Commands` section and materializes its
   byte-stable [Stack projection] at `.genesis/stack.json`; that projection
   contains no Environment content. It then finds every other Markdown file
   below `genesis/` in stable path order and parses it without AI. Its
   projection path removes the leading `genesis/`
   from the Program path, prefixes `.genesis/index/`, and appends `.json`.
   Thus `genesis/src/name.js.md` maps exactly to
   `.genesis/index/src/name.js.md.json`, and `genesis/types.md` maps to
   `.genesis/index/types.md.json`; no City projection is created for
   `genesis/stack.md`, and `.genesis/index/genesis/` is never created.
   It validates the canonical `### Context` entries under Decided and resolves
   only their exact `project:` paths. Every target must remain inside the
   project, be a unique regular UTF-8 file within the count and size limits,
   and avoid operational, Program, Git, and dependency directories. Context
   contents are never copied into `.genesis/stack.json`.
   It refuses a symlink anywhere in the projection path and never follows one
   while reading, writing, or removing projections.
   It materializes each byte-stable projection when absent or stale and removes
   only projection files at that exact mapping whose Program source no longer
   exists.
2. For every target-bound module, it joins the committed ownership manifest
   from `.genesis/ownership/` without adding ownership to the semantic
   projection. It reports missing or malformed manifests, invalid mechanical
   primaries, missing or symbolic owned files, and any implementation path
   claimed by more than one module.
3. It validates every project Uses link against the exact provided identity and
   resolves every implicit type reference through `genesis/types.md`.
4. It builds production and test consumer sets separately. A path containing a
   `test` or `tests` segment, or whose target name contains `.test.` or `.spec.`,
   is a Program test and receives `PROGRAM_TEST_MODULE_FORBIDDEN`. Tests never
   count as production consumers. A callable that is not an external package,
   command, framework, document, or component boundary receives
   `PROGRAM_SYMBOL_HAS_TOO_FEW_PRODUCTION_CONSUMERS` when used by fewer than two
   distinct production Program modules; a callable used by tests but no
   production module instead receives `TEST_ONLY_PROGRAM_SYMBOL`.
5. It identifies external boundaries from commands, framework/document kinds,
   package descriptors, and the nearest package manifest's `exports`, `main`,
   `module`, and `bin` targets. Package target patterns containing `*` match the
   corresponding implementation segment, including nested conditional export
   objects. It attaches consumer and external-boundary data
   to the returned provided symbols so the City can display runtime, type, and
   generation edges without interpreting English. An unresolved project Use
   receives `UNRESOLVED_PROGRAM_USE`; an implicit type absent from
   `genesis/types.md` receives `UNRESOLVED_PROGRAM_TYPE`.

#### Returns

A [Program check result]. Checking may update or remove generated projection
files but never changes Program, implementation, package data, tests, or
accepted synchronization state and never invokes AI.
