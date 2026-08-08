# Genesis library

Synchronizes readable Program modules with persistent managed implementation
while keeping private realization out of the public Program graph.

## Boundary

`library`

## Uses

- [`spawn()`](package:npm/node:child_process#spawn)
- [`Program authoring prompt`](asset:prompts/program-author.txt)
- [`Atomic synchronizer prompt`](asset:prompts/atomic-base.txt)
- [`JavaScript target instructions`](asset:prompts/javascript.txt)
- [`Python target instructions`](asset:prompts/python.txt)
- [`HTML target instructions`](asset:prompts/html.txt)
- [`Vue target instructions`](asset:prompts/vue.txt)
- [`Project-agent workflow prompt`](asset:prompts/agent.txt)
- [`Initialization instructions`](asset:prompts/init.txt)
- [`Initialization review instructions`](asset:prompts/init-review.txt)
- [`Conversion planning instructions`](asset:prompts/conversion-planner.txt)
- [`Conversion Program instructions`](asset:prompts/conversion-program.txt)
- [`Conversion implementation instructions`](asset:prompts/conversion-implementation.txt)
- [`Stack selection instructions`](asset:prompts/stack-selector.txt)
- [`Stack resolution instructions`](asset:prompts/stack-resolver.txt)
- [`Stack seeding instructions`](asset:prompts/stack-seeder.txt)
- [`Node.js stack piece`](asset:stacks/pieces/nodejs.md)
- [`MySQL stack piece`](asset:stacks/pieces/mysql.md)
- [`JSKIT stack piece`](asset:stacks/pieces/jskit.md)
- [`JSKIT MySQL stack piece`](asset:stacks/pieces/jskit-mysql.md)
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
   `## Provides`. A neutral Program identity additionally requires exactly one
   `## Boundary` before Uses whose complete body is one of `library`,
   `command`, `component`, `service`, `plugin`, or `document`. Target-bound
   compatibility names may omit it and infer a matching boundary; an explicit
   command, component, or document boundary cannot contradict that shorthand.
2. It parses Uses as either the sole sentence `- Nothing outside this file.` or
   unique Markdown links with backticked symbols occupying the complete list
   item; trailing description or other text is invalid. An exact link may occur
   only once, and one visible symbol may name only one provider; repeating the
   same symbol with another provider is ambiguous and invalid. Project providers must be
   `@/<file>.md#<anchor>` without traversal; package and platform providers must
   have an anchor; asset identities must be relative and traversal-free. Types
   are rejected from Uses because `[Type name]` resolves implicitly.
3. It parses top-level provided symbols from exact backticked H3 headings under
   Provides. An exported class is declared by the canonical linked-list form
   defined in `Program authoring prompt`, receives exactly one matching
   level-two class section, and owns exactly one constructor plus its public
   level-three instance and explicitly prefixed static methods. Constructors,
   instance methods, and static methods remain distinct public member kinds.
   Kind is derived in this order: `genesis/types.md` provides types; a
   `component`, `document`, or `command` boundary provides that boundary kind;
   a symbol ending in `()` is a function; and remaining symbols are values or root
   Program-library definitions. A remaining symbol is a `library` only when
   its file has no implementation target and is itself a root Program library;
   a remaining symbol in any targeted file is a `value`. Command recognition
   occurs before generic
   JavaScript classification: `genesis/bin/example.js.md` is a command
   boundary, not an exported JavaScript value. A command, component, or document
   boundary provides exactly one symbol of its corresponding kind.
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
  * `realization`: an optional [Ownership manifest], defaulting to absent

#### What it does

It uses the supplied parsed Program or calls the module's own Program parser on
the supplied source. It deterministically creates the schema-version-3 City
record. It records the Program's public boundary; when a realization is
supplied it selects its explicit primary, environment, and installed target
adapter, otherwise it retains target-bound shorthand or no target for a neutral
module. It derives the conventional private auxiliary root from the selected
primary, assigns stable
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

### `inspectRealization()`

#### Parameters

* a [Realization inspection request] object containing:
  * `inputPath`: a neutral or target-bound Program path, owned primary, or owned auxiliary
  * `projectRoot`: the explicit project root inside a Git worktree

#### What it does

It resolves `inputPath` through the same authoritative realization resolver
used by status and synchronization. It validates the Program identity,
environment, exact primary and auxiliary ownership, reverse claims, and
installed target adapter. A target-bound module without materialized metadata
may use its compatibility shorthand. A neutral Program without a realization,
an unowned implementation, an ambiguous claim, an undeclared environment, or a
bound target with no installed adapter fails with its stable diagnostic. It
does not invoke AI, generate projections, checkpoint, or change any file.

#### Returns

A [Realization inspection result] identifying the selected path and role,
Program identity, execution environment, primary and auxiliaries, target
adapter, realization path and schema, and whether the binding is compatibility-
implicit.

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

### `initializeStack()`

#### Parameters

* a [Stack initialization request] object containing:
  * `onEvent`: an optional operation receiving ordered progress records
  * `projectRoot`: the explicit project root inside a Git worktree
  * `write`: whether the skeleton is installed, defaulting to true

#### What it does

1. It validates the Git project and serializes the operation with every other
   stack write.
2. When `genesis/stack.md` is absent, it prepares exactly `# Stack`, a blank
   line, and `## Provided`. With `write` false it reports that candidate without
   changing the project; otherwise it installs the file atomically with normal
   non-executable permissions.
3. It converges when that exact empty skeleton already exists. Any other file,
   directory, or symbolic path at `genesis/stack.md` is refused and never
   overwritten. It invokes no AI and creates no stack projection because an
   empty Provided section is deliberately incomplete.
4. Its guidance directs the developer to describe the application and run
   `genesis init`, which can select a registered default automatically. It
   identifies `genesis stack add <piece...>` as the separate explicit mechanism
   for choosing registered pieces.

#### Returns

A [Stack initialization result].

### `listStackPieces()`

#### Parameters

No parameters.

#### What it does

1. It reads every bundled stack piece, including the initial `Node.js stack
   piece`, `MySQL stack piece`, `JSKIT stack piece`, and `JSKIT MySQL stack
   piece`.
2. It validates every piece against the stack-piece Markdown contract and
   returns its ids, descriptions, dependencies, conflicts, and source hashes in
   stable id order. Invalid or duplicate catalog content fails rather than
   being omitted.

#### Returns

A list of [Stack piece summary] values.

### `addStack()`

#### Parameters

* a [Stack add request] object containing:
  * `onEvent`: an optional operation receiving ordered progress records
  * `pieces`: one or more stack-piece ids
  * `projectRoot`: the explicit project root inside a Git worktree
  * `write`: whether the validated stack and projection are installed, defaulting to true

#### What it does

1. It validates and deduplicates the requested piece ids, reads
   `genesis/stack.md`, and resolves every known piece's complete dependency
   closure from the built-in catalog. Dependencies are ordered before their
   consumers, lexical order breaks independent ties, and missing dependencies,
   cycles, or conflicts block composition with exact diagnostics.
2. For known pieces it performs no AI call. It migrates plain or legacy stack
   input to the composed form, preserves Provided plus existing component and
   Project content, records each new component's source, original seed hash,
   requirements, and conflicts, and nests its Execution environments,
   Environment, Seeding, Development, and Commands contribution under that
   component id. Contributions with the same execution-environment identity
   form one environment only when their kinds agree. Genesis deterministically
   unions their applicable components, constraints, and dependency directions;
   contradictory kinds or different modes for the same dependency block
   composition.
3. It validates the complete composed stack and atomically installs
   `genesis/stack.md` with its [Stack projection]. With `write` false it reports
   the same candidate without installation. Repeating the same request
   converges without duplicating components or blocks.
4. If any requested id has no built-in piece, it fails deterministically with
   `STACK_PIECE_UNKNOWN`, leaves the stack untouched, and identifies the exact
   `genesis seed-stack <piece>` command for explicit AI research. Mechanical
   stack composition never escalates into an AI operation implicitly.

#### Returns

A [Stack add result].

### `seedStack()`

#### Parameters

* a [Stack seeding request] object containing:
  * `abort`: whether to discard the active private research run, defaulting to false
  * `onEvent`: an optional operation receiving ordered progress records
  * `pieces`: optional requested piece ids, defaulting to an empty list
  * `projectRoot`: the explicit project root inside a Git worktree
  * `resume`: whether to continue the active private research run, defaulting to false
  * `runner`: an optional [Atomic runner], defaulting to the persistent isolated Codex runner
  * `write`: whether the validated stack and projection are installed, defaulting to true

#### What it does

1. With `abort` true it accepts no piece ids or `resume`, discards the active
   private research run, and returns without changing the project. Otherwise it
   creates or resumes one Git-private durable research run tied to the
   repository, project subtree, branch, base, and complete Git-visible input
   hash. A resumed request accepts no new piece ids and continues its preserved
   candidate, Codex session, diagnostics, and attempt count.
2. It mechanically precomposes every known requested piece and gives
   `Stack seeding instructions`, the full Git-visible project, installed-tool
   evidence, shell and documentation access, and a disposable experiment
   directory to one persistent runner. The runner may improve installed
   component or Project blocks. For every unknown id it must create a separate
   stack-piece proposal rather than inventing ledger provenance.
3. It mechanically parses every proposal, resolves the complete dependency
   closure, protects Provided, supplied Project Environment, Context
   references, and the existing component ledger, and requires non-empty
   Seeding, Development, and Genesis-structure guidance. Candidate writes
   outside the stack, proposal directory, or disposable research directory are
   rejected.
4. A repairable failure is supplied to the same research session for at most
   three attempts. The candidate, raw events, structured reports, diagnostics,
   and proposals remain below private Git metadata if research stops or fails,
   and `resume` continues them instead of restarting discovery.
5. Before installation it confirms that Git context and every original input
   are unchanged. It preserves validated unknown-piece proposals in the private
   run for later catalog contribution, preserves the complete validated stack
   candidate for review, removes disposable laboratory files, and atomically
   installs only `genesis/stack.md` and its [Stack projection]. It never commits
   the project.

#### Returns

A [Stack seeding result].

### `resolveStack()`

#### Parameters

* a [Stack resolution request] object containing:
  * `onEvent`: an optional operation receiving ordered progress records
  * `projectRoot`: the explicit project root inside a Git worktree
  * `runner`: an optional [Atomic runner], defaulting to the isolated Codex runner
  * `write`: whether the validated stack and projection are installed, defaulting to true

#### What it does

1. When the stack contains only a user request and no installed Components, it
   resolves that intent before curation. It preserves Provided byte-for-byte
   and first matches registered technology aliases and registered recipes
   mechanically. The current `web-application` recipe is selected for an
   otherwise unconstrained request such as `Make a web app`; it requests
   `jskit-mysql`, whose ordinary dependency closure installs `nodejs`,
   `jskit`, `mysql`, and `jskit-mysql`. The registered recipe and its pieces
   are data owned by Genesis, not prose generated by an agent.
2. When the request is not mechanically unambiguous, it invokes one bounded
   read-only selector with `Stack selection instructions`. The selector may
   return only a registered recipe id, registered piece ids, and canonically
   named technologies that the catalog genuinely lacks. It writes one
   validated private selection record and cannot write `genesis/stack.md`,
   piece content, source, or project metadata. Capabilities such as search,
   authentication, or reporting are product requirements, not automatically
   unknown technologies.
3. Known selections are passed to the same deterministic dependency resolver
   and composer as `addStack()`. When the selector names an unknown technology,
   only that name enters the durable `seedStack()` research workflow; its
   validated proposal then enters the same composer. AI never merges or
   rewrites known stack-piece content. The first successful intent resolution
   returns after composition. Once the stack has Components, later calls do
   not reinterpret Provided or silently replace the selected architecture.
4. For an established composition or a legacy stack that already contains
   decisions, it explicitly invokes the same central technology-stack curator
   used by automatic missing-context repair. It receives the bounded
   Git-visible project, installed-tool
   evidence, explicit Context files, and authoritative documentation access.
   Its hard discovery budget is twelve shell or web commands and one fetch of
   any documentation artifact. Local source evidence is restricted to the
   selected project root and its explicit Context files. The curator never
   searches or reads a parent directory, sibling or unrelated checkout, host
   package cache, another Genesis installation, or dependencies outside the
   selected project. When the project does not retain sufficient
   documentation, it uses installed tool help or fetches authoritative
   documentation for the exact locked technology version instead of borrowing
   another project's state.
5. The curator may write only `genesis/stack.md`. It preserves Provided
   exactly, the complete Components ledger, supplied Project execution-
   environment declarations, supplied Project Environment entries, and Context
   references. It may refine only blocks belonging to an installed component
   or Project. In addition to adding missing architecture and Environment
   declarations, it removes or revises a durable realization rule only when
   bounded project evidence or a compiler diagnostic proves that rule
   contradictory, obsolete, or impossible under the installed target-adapter
   contract. It never resolves that conflict by changing user-supplied product
   requirements. It consolidates durable Seeding and Development guidance, the
   smallest non-redundant argv-safe Commands set, and one complete
   Genesis-structure conversion contract. Executable
   JavaScript or MJS configuration invoked by a framework or tool is recorded
   as an external Program primary; fixed placement does not make that boundary
   private or final, and its single-consumer support may remain exact-path
   private implementation.
6. It validates the complete stack mechanically, rejects every other candidate
   write, and confirms that the Git context and bounded inputs did not change.
   A compatible failed session resumes against its preserved candidate and
   diagnostics; a curator-prompt or result-schema change starts a fresh
   compatible session against that same evidence.
7. A validated dry-run candidate is recorded as the pending reviewed stack
   resolution in private Git state together with its exact input, Git context,
   curator contract, reasons, and candidate hash. A subsequent explicit
   writing call revalidates all of those facts and installs those exact
   reviewed bytes without invoking the curator again. A stale, missing,
   modified, cross-branch, or different-contract candidate is never reused.
8. With `write` true, it atomically installs `genesis/stack.md` and its
   deterministic `.genesis/stack.json` projection. With `write` false, it
   reports either the deterministic composition or the validated private
   curator candidate without changing the project. A dry-run that first
   selects Components does not continue into curation against an uninstalled
   composition.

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

1. It requires `genesis/stack.md`. For a new invocation whose stack contains
   Provided but no Components or prior project decisions, it first performs
   the same intent selection and deterministic composition as
   `resolveStack()`. Thus `Make a web app` selects the registered
   `web-application` recipe without invoking an AI selector, while a genuinely
   unknown explicitly named technology enters durable stack research before
   construction. This preliminary stack installation is authoritative
   project preparation and is not part of the private application candidate.
   With `write` false, Genesis reports the proposed stack composition and stops
   before native construction so the real stack remains untouched. Resume and
   abort never reinterpret stack intent.
2. Apart from that stack, optional
   `genesis/types.md`, and the deterministic `.genesis/stack.json` projection,
   refuses initialization when the project already contains a Program module,
   other Genesis operational metadata, or an implementation target already
   recognized by an installed target adapter. It does not reject a supplied
   file merely because its suffix resembles source in a language for which this
   release has no target adapter; construction preserves that input and
   assimilation gives it a deliberate disposition. This is a current adapter
   capability boundary, not a declaration that any language is invalid
   Genesis source. It directs an established project to synchronization,
   explicit single-file import, or project conversion rather than
   reinterpreting recognized existing source. With `abort` true it instead
   removes the active private run and returns without invoking AI or changing
   the project.
3. It creates a durable private run tied to the current repository, subtree,
   branch, and Git base, then copies every non-operational supplied file into
   that run without changing the real project. A newly initialized Git
   repository with no `HEAD` commit is valid; initialization and its accepted
   checkpoints do not require the user to manufacture a first project commit.
   With `resume` true it requires the same branch and base, reloads the
   preserved candidate and accepted phase, and continues without repeating
   completed work.
4. It invokes `initializerRunner` persistently with `Initialization
   instructions`, the complete supplied stack, and every explicitly referenced
   Context file. The constructor uses the real generator, scaffolder, package
   manager, migration tool, documentation, or command sequence selected by
   that context. When no native generator exists for a step, or every available
   generator for that step necessarily introduces product behavior forbidden
   by Provided requirements, it may create the minimum required files directly
   through the selected technology's documented public interfaces. It records
   the incompatibility and does not imitate generator-owned output or bypass a
   compatible lifecycle command merely for convenience.
   The candidate workspace and explicit Context files are its only local
   project authority. It never searches or reads a parent directory, sibling
   or unrelated checkout, prior Genesis candidate or proof, another Genesis
   installation, host package cache, or dependencies outside the candidate as
   architecture or source evidence. A package manager may use its normal
   download cache, and an exact selected package may provide bundled
   documentation after installation; the constructor does not inspect cache
   contents as a substitute for package selection. Missing evidence is obtained
   from installed tool help or authoritative documentation for the exact
   selected version.
   It builds the actual working implementation before Program. It may create
   source, package metadata, lockfiles, configuration, and other meaningful
   technology output, and may add necessary current choices to the appropriate
   installed component or Project block. It must preserve supplied Provided and
   Project Environment meaning, the complete component ledger, every supplied
   Context reference, and every supplied file. It may not create Program
   modules or Genesis operational metadata. The physical path of Genesis's
   private candidate is compiler machinery, never an application constraint.
   When a native development or verification tool refuses to operate beneath a
   Git control directory or another compiler-owned path, construction exercises
   that tool from a disposable presentation copy. It never adds an allowlist,
   path exception, loader setting, or other lasting application configuration
   solely to accommodate the private candidate location.
5. It rejects deleted inputs, malformed or changed stack authority, missing
   Develop or Verify commands, invalid candidate Git state, or dependency and
   build output presented as source. Installed target adapters are reported to
   the constructor as later assimilation capabilities, never as permission to
   replace the selected stack with a language Genesis happens to compile
   today. Native construction may therefore succeed with source whose suffix
   has no installed adapter. Such an unbound file remains retained source;
   assimilation must either bind a genuine public module through an installed
   adapter or block with a precise capability diagnostic. It supplies each
   complete failure diagnostic back to the same construction session for at
   most three total attempts. The candidate, raw Codex events, structured
   reports, diagnostics, and session identity remain in the private run after
   failure. Supplied runtime secret values may never enter retained source. A
   clearly synthetic credential created by the native workflow solely for a
   disposable local or CI service is a test fixture rather than a supplied
   secret and may remain when the service cannot operate without it. It must
   not equal a supplied value, grant access outside that disposable service, or
   become an application default.
6. It passes a disposable source copy and parsed stack to `verifier`. The
   default runs the declared Prepare commands followed by the declared Verify
   commands as exact argv without a shell and contains no package-manager,
   framework, language, build-system, or test-runner knowledge. It then invokes
   `reviewerRunner` with `Initialization review instructions` to independently
   confirm that the candidate genuinely uses the selected technologies and
   their native workflow. The reviewer is read-only; any candidate write made
   during review rejects the result.
7. It uses the module's whole-project conversion behavior to inspect the
   verified implementation and select the minimum public module architecture.
   The reviewed plan assigns each module a neutral Program identity, an
   explicit public boundary, one declared execution environment, one primary
   recognized by an installed target adapter, and any exact private auxiliary
   paths. It first drafts and links the complete Program graph without changing
   implementation, then aligns only reviewed implementation and test changes.
   It adopts identity-mapped modules with no requested implementation work
   deterministically, creates version-three realization bindings and
   projections, verifies the assimilated project, and requires structural
   convergence. Unknown unbound source remains retained/final source rather
   than being called an invalid language. Conversion candidates, complete
   diagnostics, and Codex session identities persist inside the initialization
   run so an interrupted or rejected action resumes in place. When a preserved
   older plan violates the current source-ownership contract, resume creates a
   corrected plan from the already constructed application instead of
   reconstructing it.
   When semantic planning reports `CONVERSION_STACK_UPDATE_REQUIRED`,
   initialization treats the validated stack proposal as part of its still
   private, whole-application candidate: it installs only that proposed
   `genesis/stack.md` and deterministic projection inside the private
   workspace, then replans against the same verified native implementation.
   It performs at most three stack-enrichment cycles, requires each cycle to
   produce a new validated stack source, and preserves all construction,
   planning, curator, and diagnostic evidence. If the curator cannot add,
   correct, or remove the incomplete realization guidance, or planning remains
   incomplete after that bound,
   initialization blocks without installing the project. This private
   self-healing exception does not change standalone `convert`: ordinary
   conversion planning still previews stack changes and requires explicit
   developer review before modifying an established project.
8. With `write` false, it preserves the ready run and returns its complete diff
   and evidence without installing or checkpointing anything. Otherwise it
   confirms that Git context and every supplied input remain unchanged,
   installs the complete candidate through the guarded multi-file installer,
   and records accepted checkpoints for every explicitly realized module.
   Deterministic `.genesis/stack.json` and `.genesis/index/` files are generated
   transaction outputs rather than initialization authority. Their actual
   pre-install states are sampled immediately before guarded installation, so
   a stale projection left by an interrupted attempt can be replaced while a
   change made after that sample still blocks installation. It rechecks the
   installed Program and requires every installed projection to be current in
   a read-only pass; validation never rewrites a transaction target behind the
   guarded installer. It never stages or commits the real project. A block or
   failure installs nothing and identifies `genesis init --resume` and
   `genesis init --abort`.
9. It emits ordered construction, verification, review, assimilation,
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
  * `compilationHints`: an optional ordered list of concise, caller-supplied realization facts about the selected change, defaulting to an empty list
  * `dependencyChanged`: whether a reachable dependency changed, defaulting to false
  * `inputPath`: the selected Program or implementation path
  * `onEvent`: an optional operation receiving ordered progress records
  * `operation`: `sync`, `import`, or `compile`, defaulting to `sync`
  * `projectRoot`: the explicit project root inside a Git worktree
  * `runner`: an optional [Atomic runner], defaulting to the isolated Codex runner
  * `write`: whether accepted writes are installed, defaulting to true

#### What it does

1. It resolves the input to one Program/implementation pair and requires an
   explicit project root inside a Git worktree plus `genesis/stack.md` as
   bounded technology context. It uses one realization resolver for Program,
   primary, and auxiliary inputs. A version-three realization records the
   stable Program path, execution-environment identity, one explicit primary,
   and exact private auxiliaries. Legacy target-bound names remain shorthand
   only when reviewed realization metadata is absent. For any implementation
   input, including a file whose extension cannot be a primary target, it
   performs exact reverse ownership lookup before selecting an installed target
   adapter. An owned auxiliary identifies and refuses in favor of its owner.
   Only a completely unowned import candidate is classified by suffix.

   * A neutral Program input such as `genesis/orders.md` resolves only through
     its committed realization. Missing metadata fails with
     `REALIZATION_MISSING`; Genesis never guesses a target from a neutral name.
     A target-bound Program input such as `genesis/src/orders.js.md` uses its
     committed realization when present and otherwise retains its legacy
     `src/orders.js` shorthand during migration.
   * An implementation input is first looked up in the complete committed
     ownership index without filtering by extension. An owned primary selects
     its Genesis module. An owned auxiliary—including CSS, JSON, framework
     configuration, or another exact fixed-path artifact—fails with
     `IMPLEMENTATION_OWNED_AS_AUXILIARY`, identifies its exact owner and
     manifest, and never receives a separate Program counterpart. Conflicting
     claims fail with `OWNERSHIP_CONFLICT`.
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
   Provided exactly, the complete component ledger, supplied Project
   Environment entries, and Context references. It may add missing Environment
   declarations and consolidate current technology facts only inside installed
   component or Project blocks.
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
   fails with `PAIR_BUSY`; ownership identifies the particular process
   instance rather than trusting a reusable numeric process id, so a recycled
   id cannot keep an unrelated lock alive. Claims abandoned by a crashed
   process are recovered after a bounded stale interval instead of permanently
   blocking the pair. It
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
   `RECONCILE_BOTH`. A shared-type dependency consists of the exact named type
   definition reached through Program, not the whole `genesis/types.md` file.
   Its dependency closure starts with the types named by the selected module
   and its reachable non-types Program dependencies, then follows only the
   types named by each reached definition. Aggregate references elsewhere in
   `types.md` never broaden that closure. Adding or changing an unrelated
   shared type therefore leaves an established module at `NO_CHANGE`; changing
   a directly or transitively reached type changes its dependency hash and
   schedules synchronization. Genesis compares that exact dependency hash
   independently of the pair's initial file-change mode. A relevant type
   change concurrent with an implementation change therefore selects
   `RECONCILE_BOTH`, while the same implementation change concurrent with only
   an unrelated type edit remains `IMPLEMENTATION_TO_PROGRAM`. A Program-side
   change with no implementation change remains
   `PROGRAM_TO_IMPLEMENTATION` whether or not a relevant dependency also
   changed.
4. It reads `Atomic synchronizer prompt`, the selected installed target
   adapter's instructions, and
   `Synchronizer result schema` relative to the installed Genesis package that
   provides this function. These compiler-owned assets never resolve relative
   to the request's `projectRoot`; that root is the unrelated project being
   synchronized and need not contain Genesis prompts or schemas. It assembles
   a closed capsule containing those exact assets, the resolved environment and
   target-adapter identity, complete previous and current
   Program, primary implementation, owned auxiliaries, mechanically extracted
   public source facts, reachable Uses and complex types, retained package
   context including package entrypoints, the parsed Components, Provided,
   selected Execution environment and its permitted dependencies, Environment,
   Seeding, Development, and Commands technology stack, its explicitly
   referenced Context files, the exact caller-supplied compilation hints,
   source and context hashes, runner identity, and exact write paths.
   A compilation hint may identify a generator invocation, generated feature,
   or other already-known realization evidence; it cannot override Program,
   ownership, stack, path safety, or validation, and it is not copied into
   Program. Context files
   participate in guarded candidate inputs and dependency hashing. Stack
   selects available realization mechanisms but creates no implicit Program
   Uses and does not make private framework operations part of the public
   module graph. Installed compiler prompts and schemas are included in each
   candidate context and its full context hash, but are not project
   dependencies: changing Genesis itself does not schedule every unchanged
   project module. Physical proximity never selects additional context. When
   Program may be recovered from implementation, the capsule also
   identifies each implementation export's distinct production
   consumers, test-only consumers, and external package or process boundary.
   Its `sourceSurfaceEvidence` is a [Source surface evidence], so incomplete or
   ambiguous consumer analysis is represented explicitly instead of being
   silently omitted.
   It obtains that evidence from tracked and non-ignored untracked source
   without supplying consumer implementations to the Atomic runner. Literal
   dynamic imports and requires create ordinary exact consumer evidence.
   A non-literal load is scoped to the source module containing it: it blocks
   recovery of that module's Program surface, but it is not attributed to
   every other module in the project merely because its target is unknown.
   Consequently, unresolved test loads neither establish public architecture
   nor block an unrelated module. Missing or ambiguous public providers or
   source-surface evidence relevant to the selected module block rather than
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
   [Atomic runner]. The complete capsule is written read-only to
   `.genesis/context.json` in the candidate workspace. The runner prompt carries
   only a deterministic routing manifest: mode, target and write boundary,
   capsule and dependency hashes, public symbol identities, environment
   identity, retained package summary, and path/byte-count/content-hash
   inventories for previous and current Program and implementation state. It
   never duplicates complete Program, implementation, auxiliary, dependency,
   stack, prompt, schema, or retained-context contents into the runner prompt.
   The runner is required to read the complete sidecar and the relevant
   workspace files before editing. This keeps the same H0, H1, C0, and C*
   evidence available without making a large module exceed the runner input
   limit merely through duplicate transport. The candidate, capsule, and exact
   stack Context files are the atomic translator's only permitted local
   project evidence. It never searches a parent or sibling directory,
   unrelated checkout, prior candidate or proof, another Genesis installation,
   host package cache, or another project's dependency tree for missing
   guidance. When the bounded stack lacks a technology fact that would
   materially change realization, the translator returns
   `STACK_CONTEXT_INCOMPLETE` so the central curator can research and retain
   it; an atomic module turn does not borrow ephemeral facts from the host.
   Without a supplied runner, it
   calls `spawn()` without a shell in the
   context-bound candidate workspace below private Git metadata, feeds the
   prompt through standard input, and invokes `codex` with these arguments in
   order for the first turn:

   * `exec --model gpt-5.6-sol --config model_reasoning_effort="xhigh"`
   * `--config model_reasoning_summary="detailed" --config hide_agent_reasoning=false`
   * `--ignore-user-config --ignore-rules`
   * `--dangerously-bypass-approvals-and-sandbox`
   * one `--disable` pair for each of `apps`, `multi_agent`, `goals`, `hooks`,
     `memories`, and `remote_plugin`
   * `--config web_search="live" --json`
   * `--output-schema` followed by the installed package path of
     `Synchronizer result schema`
   * `--output-last-message` followed by a temporary report path
   * `--cd` followed by the candidate workspace, then `-`

   It does not use `--ephemeral`. It records the Codex thread identity as soon
   as the thread-start event arrives. A later turn for the same preserved
   candidate uses `exec resume` with the same model, reasoning, safety, schema,
   and output arguments, followed by that exact thread identity and `-`.
   It never supplies `--sandbox` or `--skip-git-repo-check`. Danger bypass is a
   deliberate prototype runner choice because the supported workspace sandbox
   is not reliable in every host environment. The workspace, isolated Git
   metadata, structured reports, raw JSON event streams, session identity, and
   accumulated diagnostics remain below the selected worktree's private Git
   directory while the run is unfinished.
   On platforms with process groups it starts Codex as the group leader. It
   imposes no wall-clock time limit on a Codex turn. It accepts at most 16 MiB
   across standard output and error; exceeding that output bound immediately
   sends `SIGKILL` to the complete group and does not return failure until the
   group has closed, so no descendant survives. It also handles `SIGINT` or
   `SIGTERM` received while Codex is active by killing the complete Codex
   group, waiting for it to close, and then reporting `PROCESS_CANCELLED` with
   the received signal, so cancellation leaves no detached descendant. These
   temporary parent-signal handlers exist only for the Codex execution;
   concurrent Git and target-check subprocesses do not add their own process
   signal handlers. A nonzero exit or output overflow is reported as
   `CODEX_EXEC_FAILED`; when Codex's structured events specifically report that
   its model context window is exhausted, the narrower diagnostic is
   `CODEX_CONTEXT_EXHAUSTED`. A missing or malformed final report is reported
   as `CODEX_RESULT_MISSING` or `CODEX_RESULT_INVALID`. It validates the final
   report with `Synchronizer result schema`. When `onEvent` is present, it
   parses Codex JSON lines and forwards at most 256 bounded turn, reasoning
   summary, candidate-file, and command-completion records in order. It ignores
   malformed runner noise and never forwards the unvalidated final response as
   progress.
   A context-exhausted session is unusable but its candidate is not. Genesis
   records the complete diagnostic, clears only that Codex thread identity,
   emits `SYNCHRONIZATION_SESSION_ROLLED_OVER`, and immediately starts a fresh
   pinned Sol/xhigh thread in the same workspace with the accumulated
   diagnostics and current candidate. Session rollover does not consume a
   candidate-validation repair attempt and has no fixed rollover count; it
   continues until Codex returns a report, another kind of failure occurs, or
   the caller interrupts the operation.
   Interruption, runner failure, missing output, malformed output, or exhausted
   candidate validation installs nothing and preserves the complete private
   run. Running the same synchronization command again against the identical
   Program, implementation, dependencies, stack, compiler assets, Git context,
   operation, and mode automatically reloads that candidate and resumes its
   Codex session. It emits `SYNCHRONIZATION_CANDIDATE_RESUMED` before the
   resumed turn. A changed context cannot reuse the old candidate and starts a
   new isolated run. Successful completion, a valid blocked result, or a
   completed dry run removes the private run.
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
   (including invalid JavaScript in an embedded HTML script or invalid Python),
   incorrect public exports or argument grouping, unresolved Program Uses,
   unrelated shared-type edits, and candidates that omit stated Program
   behavior. A primary JavaScript target may directly declare a public symbol
   or forward it from one of its owned auxiliary files; forwarded functions are
   resolved through that file so their callability and parameter grouping can
   be checked. A top-level symbol classified as a root `library` by a neutral
   Program identity is an exported value when that Program has a JavaScript
   realization; it participates in the exact surface check in the same way as
   a top-level `value`. This includes a literal `default` provide. An omitted
   JavaScript constructor satisfies a declared
   zero-parameter constructor, and one public object argument may remain one
   named implementation binding rather than being forced into destructuring.
   A Python realization exposes exactly the Program surface through its
   explicit `__all__` when present, or otherwise through its non-underscore
   top-level functions, classes, and assigned values. Python callable argument
   order and optional defaults, public class member kind, command shebang, and
   relative owned imports receive the same structural conformance checks;
   imported names and underscore-prefixed helpers remain private. Python
   analysis uses the stack-required system `python3` without executing project
   source; when that installed adapter capability cannot be started, Genesis
   reports `TARGET_ADAPTER_CAPABILITY_UNAVAILABLE` rather than claiming that
   valid Python is malformed.
   A project Use may also be confirmed by declarative metadata that names an
   exact provider-owned target and exported symbol, by a matching command
   resource named on both sides of a cross-process interaction, or by a command
   consuming the exact built artifact of a provided document. These
   alternatives require unambiguous Program and implementation evidence and do
   not fall back to fuzzy name matching. A same-environment route navigation
   may confirm a component Use without a language import only when the
   provider has one matching `route` [Boundary evidence] record naming the
   provided symbol and exact route resource, both Program modules state that
   route, and the consumer either contains the same exact resource or has one
   matching reviewed `route` record for its own provided symbol at that
   resource. The latter represents framework file routing in which a route
   host composes its nested route through a router outlet while the reviewed
   route table, rather than a source string, carries the exact path.
   Missing or ambiguous route evidence receives `ROUTE_BINDING_MISSING`.
   When the consumer and provider are in different execution environments
   joined through `transport`, the Use may be confirmed only by a matching
   `transport-client` and `transport-server` [Boundary evidence] pair. The pair
   names the same exact transport resource, the client evidence names the local
   used symbol, the server evidence names the provided symbol, and each
   realization contains that resource. For a path-only transport resource, an
   implementation literal may append a query or fragment while retaining the
   exact reviewed path; those runtime additions do not create a different
   transport resource. Transport, route, serialization, and client-library
   mechanics remain outside Program.
   Consequently, an implementation-first repair to protocol conformance,
   status selection, headers, serialization mechanics, framework integration,
   resource cleanup, measurable design-system conformance such as spacing,
   color, exact dimensions, minimum tap-target size, focus styling, responsive
   layout mechanics, framework-selected accessibility markup, or other
   realization machinery leaves Program byte-identical when it does not
   change a behavior, effect, failure, constraint, dependency, or reason
   already stated at the Program boundary. A generic framework, lint, build,
   browser, or conformance-test failure does not by itself prove that Program
   is incomplete. The fact that a transport or visual detail is externally
   inspectable does not by itself promote that detail into Program. Only a
   repair that reveals missing semantic Program meaning may update Program,
   and it states that meaning without copying the mechanism.
   Missing or ambiguous transport evidence receives
   `TRANSPORT_BINDING_MISSING`; Genesis never pretends that the consumer
   imports the provider in-process. A write
   outside the boundary fails
   immediately with `ATOMIC_WRITE_BOUNDARY_VIOLATION`, includes the sorted
   offending paths in `details.forbidden`, and is never retried.
   `CREATE_PROGRAM`, `IMPLEMENTATION_TO_PROGRAM`, and `RECONCILE_BOTH` may
   create `genesis/types.md` when absent or update only shared complex types
   referenced by the selected module; implementation-directed modes cannot
   edit shared types. A JavaScript module whose Program Boundary is `service`
   may realize a public operation through its reviewed action or process
   boundary instead of a same-named language export. Genesis accepts that form
   only when the operation's Program behavior states a stable action or
   protocol identity that occurs as an exact literal in the owned
   implementation, or when matching reviewed `transport-server` evidence names
   a resource present in that realization. Framework provider exports then
   remain private realization mechanics and their call signatures are not
   confused with the public request contract. Without either external binding,
   the ordinary direct-export contract still applies. During conversion, an
   implementation agent may not add same-named exports solely to manufacture a
   service surface that the original realization already exposed through
   actions or transport. Genesis makes that decision from the reviewed
   module's original source paths, including a primary that the plan moves; it
   does not assume every service operation is externally bound. When no
   original action or transport binding realizes an operation, adding or
   preserving the direct export required by Program is correct.
   A dotted action identity contains at least two non-empty identifier
   segments, such as `books.create`; an HTTP method and path or an absolute
   protocol URL is also stable. Descriptive words and undelimited labels are
   not protocol identities.
   A reviewed HTTP transport identity may be assembled by framework machinery
   rather than stored as one literal. Genesis first accepts an exact resource
   occurrence; otherwise the owned realization must select the exact HTTP
   method as its own literal and a non-root, segment-aligned path literal. The
   path may equal the reviewed path shape or supply a contiguous static or
   parameterized prefix or suffix while omitting framework-owned segments;
   placeholder names are immaterial. Thus evidence such as
   `POST /api/books/:recordId/notes` can bind a realization that separately
   selects `POST`, the framework API prefix, `/books/:recordId`, or `/notes`.
   A matching path without the reviewed method never proves the binding. The
   paired reviewed client/server evidence and symbol identities remain
   mandatory; a bare `/` or arbitrary substring never proves a binding.
   A Program plugin may likewise compose a provided package surface through
   native package metadata rather than importing its exported value directly.
   Genesis accepts that declarative Use only when the plugin realization names
   one exact non-root package export subpath, the nearest retained
   `package.json` maps that subpath to the provider's primary or owned
   auxiliary realization, and that realization exports the requested symbol.
   Conditional and wildcard export targets are resolved mechanically. A bare
   package label, descriptive prose, or an unexported file does not prove this
   binding.
   A Program plugin may also load a Program service through an exact native
   provider entrypoint without importing each public service operation as a
   language symbol. Genesis accepts each such Use only when the plugin
   realization names the service primary exactly and the provider's own
   reviewed realization binds that operation to the stable action, protocol,
   or transport identity stated by the service Program. Loading a provider
   path does not excuse a missing service operation or manufacture a public
   JavaScript export.
   Route composition compares semantic path shapes rather than placeholder
   spelling. A human Program route such as `/books/<created id>`, a router route
   such as `/books/:bookId`, and a brace form such as `/books/{id}` identify the
   same reviewed route shape. Static segments must still match exactly, and a
   specific path is never treated as equivalent to an unrelated parameterized
   route. A relative realization link such as `./edit` or `../:bookId` is
   resolved against the selected module's own reviewed route evidence before
   comparison, so framework-valid relative navigation need not be rewritten as
   an absolute URL merely for validation.
   Every structural rejection identifies the exact observed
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
   prescribed. Syntax validation covers the selected module's primary and
   owned auxiliaries. Provider files read only to validate a declared Use are
   not reclassified as part of the selected module and are not syntax-checked
   on its behalf; their own module validation remains responsible for them.
   Every Git operation ignores inherited `GIT_*` routing variables. Candidate
   baseline commits additionally use an invocation-local identity with signing
   and hooks disabled, so host Git configuration cannot redirect or prevent an
   otherwise valid synchronization. Git metadata created inside a candidate,
   including configuration, attributes, clean or smudge filters, diff drivers,
   and hooks, is untrusted candidate content: it cannot control Genesis's
   baseline, inspection, diff, validation, or installation Git operations and
   cannot cause those operations to execute candidate-supplied commands.
   In `CREATE_IMPLEMENTATION`, an older ownership manifest may describe an
   implementation realization that is no longer present. Every owned auxiliary
   that still exists remains precious and must survive, but an absent legacy
   auxiliary path does not require a fresh implementation to reproduce that
   private filename. Genesis validates the candidate's actual conventional
   auxiliary tree, every still-present owned auxiliary, and every legacy
   fixed-path auxiliary the candidate actually creates. In every evolutionary
   mode, the established auxiliary inventory remains exact and mandatory.
7. Only candidate failures with code `INVALID_IMPLEMENTATION`,
   `INVALID_PROGRAM`, `IMPLEMENTATION_MODE_MISMATCH`,
   `PAIR_SURFACE_MISMATCH`, or `UNSUPPORTED_VUE_SCRIPT` are repairable. Their
   complete structured diagnostic is appended and the rejected candidate
   remains in the same private workspace for repair, for up to three validation
   attempts in one invocation. The retry explicitly says
   `Repair that candidate in place` and
   `Re-audit the complete Program`, warns that the first mismatch is not proof
   of full coverage, retains every earlier diagnostic, and includes the exact
   failure code and messages such as `Program provides greet()` so the runner
   can correct the candidate without reconstructing it. The rejected files
   remain authoritative in the durable candidate workspace: a retry receives a
   deterministic inventory containing each current candidate path, byte count,
   permission mode, and content hash, and is told to inspect and edit those
   files in place. Genesis never duplicates the complete rejected candidate
   contents into the repair prompt, so a large but otherwise repairable module
   cannot exhaust the runner's input limit merely because its existing
   candidate was repeated. An exhausted or interrupted invocation preserves
   those diagnostics, its workspace, and its session so the next identical
   command can continue. Every other failure passes to the caller immediately
   while preserving the same resumable evidence.
   Bounded candidate context realizes every reachable neutral dependency
   through its reviewed metadata before copying inputs. It includes each
   provider's Program, realization record, primary, and exact auxiliaries, and
   reports the realized target in resolved-reference data. Cross-environment
   validation can therefore prove reviewed transport resources without
   demanding an impossible in-process import or rediscovering ownership from
   filenames.
8. It deterministically prepares the module's committed version-three
   realization in `.genesis/ownership/`, recording the stable Program path,
   resolved environment, explicit primary, and exact private auxiliary files
   retained or created by the candidate while preserving any reviewed
   `external` or `shared` boundary already recorded. A target-bound legacy
   manifest is migrated without changing its primary. During clean
   `CREATE_IMPLEMENTATION`, it replaces absent legacy auxiliary entries with
   the candidate's actual private inventory; it never drops an owned auxiliary
   that still existed when generation began. Evolutionary modes retain the
   established inventory exactly. A first explicit
   single-file import records only the selected primary; it does not infer
   ownership from neighboring paths. New private files use the conventional
   auxiliary root; existing evidence-backed framework-fixed private files may
   remain elsewhere and require no additional manifest flag. Unless `write` is
   false, it installs all effective writes, that ownership manifest, the
   module's deterministic City projection, and the deterministic aggregate
   [Realization index] as one guarded operation. The aggregate index is
   derived from every current module while replacing only the selected
   module's logical realization record with the accepted candidate; a newly
   imported neutral module is added. It therefore becomes current in the same
   atomic write as ownership rather than waiting for a later project check.
   It first confirms that
   the real pair, owned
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
   state as independently addressable blobs in the worktree-private ref
   `refs/worktree/genesis/state`. The private commit contains a small
   versioned manifest plus one canonical state blob per module; unchanged
   module and file content is reused through Git object identity. Reading or
   updating one module does not deserialize or rewrite every other module, and
   no whole-project aggregate-size limit applies. Checkpoint updates preserve
   other module tree entries through compare-and-swap retries and never change
   HEAD, the project index, branch history, or ordinary push contents. A valid
   legacy aggregate checkpoint is read and migrated to the sharded tree on the
   next accepted write. If the ref contains a missing, malformed, unsupported,
   or non-commit object, Genesis treats its state as inapplicable but still
   uses the exact raw object as the compare-and-swap expected value. It
   atomically replaces that object and uses it as a commit parent only when Git
   confirms that it is a commit.
10. `NO_CHANGE` invokes no AI, but still validates conformance, refreshes a
   stale module projection, realization reverse index, or missing ownership
   manifest, and ensures a Program command is executable. Immediately before
   recording accepted state it
   revalidates the lock, Program, primary, auxiliaries, dependencies, stack
   context, ownership, and relevant Git identity against discovery; a
   concurrent change fails without checkpointing the stale snapshot. A dry run
   produces the complete candidate diff and report, including every created
   file and content or executable-mode change, but changes neither project
   files nor accepted state. Every path, mode, baseline, change source, and
   decision is recorded as ordered discovery evidence.

These guarantees exist so large batches can be synchronized file-atomically
without losing either public meaning or mature private implementation work.

#### Returns

A [Synchronization result]. A semantic conflict returns `blocked`; invalid
inputs, unsafe candidates, concurrent changes, Git failures, and incomplete
recovery fail with a stable diagnostic code and structured evidence.

### `moveModule()`

#### Parameters

* a [Module move request] object containing:
  * `destinationProgramPath`: the exact new `genesis/...md` path
  * `inputPath`: the established Program or owned primary to move
  * `projectRoot`: the explicit project root inside a Git worktree
  * `write`: whether the validated move is installed, defaulting to true

#### What it does

1. It resolves `inputPath` through the same realization-first module resolver as
   synchronization. An auxiliary identifies its owner but cannot itself be
   moved as a module. The destination must be an absent `genesis/...md` Program
   identity other than `stack.md` or `types.md`, and it must not collide with
   another Program, ownership claim, or generated metadata path. A destination
   whose final suffix selects an installed target adapter is target-bound
   shorthand. Any other destination is a neutral Program identity.
2. For a neutral destination, it preserves the exact primary, auxiliaries,
   environment, target adapter, package entries, and implementation imports;
   materializes an explicit schema-version-three realization at the new
   identity; and adds the source module's inferred public Boundary to Program
   when legacy target-bound shorthand was its only declaration. This is the
   deterministic target-bound-to-neutral migration: it changes identity, not
   realization. For a target-bound destination it maps the primary to the
   destination's mechanical target, requires the same installed adapter and
   that adapter's deterministic path-reference-rewrite capability, and maps
   auxiliaries beneath the old conventional root to corresponding paths
   beneath the new root. An installed adapter that can synchronize a target
   but cannot yet rewrite that target's import form receives
   `TARGET_ADAPTER_CAPABILITY_UNAVAILABLE`; Genesis never applies one
   language's textual import rewrite to another language. Reviewed fixed-path
   auxiliaries remain at their exact paths. In both forms it updates project Program Uses links from the old
   provider identity to the new identity without changing symbols or prose.
   It updates statically resolvable project implementation imports whose exact
   target moved, preserving each import's original relative or project form.
   It discovers every ancestor package manifest that exposes the old primary,
   combines that mechanical fact with any reviewed package-boundary evidence,
   minimally replaces exact manifest targets, and proves each manifest exposes
   the new primary. It updates evidence source paths that moved with the
   module. Crossing an incompatible package boundary, an ambiguous reference,
   or a dynamic reference blocks rather than being guessed.
3. It validates the complete resulting Program graph, implementation links,
   ownership uniqueness, path safety, and absence of remaining references to
   the old module. With `write` false it returns the complete preview without
   changing project or checkpoint state. Otherwise it atomically installs all
   writes, moves, metadata updates, and old-path deletions after proving every
   input is unchanged.
4. It replaces the old accepted checkpoint identity with the exact installed
   new module while preserving unrelated module checkpoints. It refreshes the
   derived realization reverse index. It creates no Git commit, stages nothing,
   and leaves no orphaned projection or ownership metadata.

#### Returns

A [Module lifecycle result] listing every moved, changed, and deleted path and
whether the operation was installed.

### `rebindModule()`

#### Parameters

* a [Module rebind request] object containing:
  * `abort`: whether to discard the active private rebind run, defaulting to false
  * `environment`: the requested declared execution-environment identity, defaulting to the module's current environment
  * `inputPath`: the established neutral or target-bound Program, or its owned primary; absent only for resume or abort
  * `onEvent`: an optional operation receiving ordered progress records
  * `projectRoot`: the explicit project root inside a Git worktree
  * `resume`: whether to continue the active private candidate, defaulting to false
  * `runner`: an optional [Atomic runner], defaulting to the isolated Codex runner
  * `targetPath`: the requested exact new primary implementation path; absent only for resume or abort
  * `write`: whether to install an already ready matching proposal, defaulting to false

#### What it does

1. It is the only module-level operation that may intentionally change an
   established realization's environment, primary, or target adapter.
   Ordinary synchronization never calls it. A new request resolves the
   established module through authoritative ownership, requires a
   schema-version-three realization, validates the requested declared
   environment and installed adapter, and refuses a target claimed by another
   module. A private auxiliary identifies its owner but cannot itself be the
   architectural subject.
2. Without `write`, it creates a durable private run tied to the repository,
   subtree, branch, base, Program, stack, realization, implementation,
   dependencies, native manifests, and externally visible consumers. It copies
   the complete Git-visible source into an isolated repository, replaces only
   that copy's realization with the requested binding, and keeps the previous
   primary and auxiliaries as exact precious compatibility auxiliaries. It
   never deletes or changes the working project's established implementation
   while planning.
3. It invokes the ordinary compiler inside that isolated architecture using
   the requested environment and target adapter. This reuses the adapter's
   Program-to-implementation prompt, bounded context, diagnostics, repair
   session, syntax validation, public-surface validation, and convergence
   rules. The compiler receives an explicit architectural instruction naming
   the former primary as a compatibility facade: when existing consumers or a
   retained native manifest still enter through that path, it must delegate to
   the requested realization or provide an equivalent bridge rather than leave
   two unrelated implementations. It then validates the complete Program and
   realization graph and runs the stack's declared Prepare and Verify commands
   in a disposable copy. Verification is technology-agnostic exact argv
   execution and must exercise the externally retained facade as well as the
   requested primary surface. A target that compiles but cannot satisfy the
   existing public contracts is not a valid rebind.
4. The ready proposal identifies the current and requested realizations,
   affected Program and implementation consumers, relevant native manifests,
   required compatibility facades, public verification contracts, exact files
   created or changed, files retained, files eligible for a later separately
   reviewed removal, the complete diff, and verification evidence. The old
   primary is retained by default; destructive removal is never inferred from
   a successful replacement. `resume` continues the same candidate and Atomic
   runner session after interruption or repairable failure. `abort` removes an
   uninstalled private run and changes no project file.
5. `write` never creates and installs an unseen proposal in one step. It
   requires the active ready proposal to match the repeated module, target, and
   environment request. It revalidates the Git identity and every captured
   input, then atomically installs the validated target, exact realization,
   compatibility auxiliaries, and generated projections. A concurrent change,
   failed installation, or failed post-installation Program check restores the
   established project and realization. After success it replaces the module's
   accepted checkpoint with the new binding and leaves the completed evidence
   in private Git metadata. It does not stage, commit, publish, or deploy.
6. It emits ordered planning, compilation, verification, resumption,
   installation, and abort progress through `onEvent`. Progress-handler failure
   stops the operation rather than silently losing the caller's control
   channel.

#### Returns

A [Module rebind result]. A planning invocation returns a validated proposal
with `applied` false; a writing invocation returns that same proposal with the
new realization installed. A blocked or failed invocation preserves the exact
private run and recovery commands.

### `removeModule()`

#### Parameters

* a [Module removal request] object containing:
  * `inputPath`: the established Program or owned primary to remove
  * `projectRoot`: the explicit project root inside a Git worktree
  * `write`: whether the validated removal is installed, defaulting to false

#### What it does

1. It resolves the exact established module through ownership. It inventories
   its Program, primary, auxiliaries, ownership, projection, accepted
   checkpoint, every production or test Program consumer, and every
   statically resolvable implementation or test import of an owned file.
2. If any other Program still uses one of its provided symbols, it blocks with
   the exact consumers and identities. It never removes or rewrites a consumer
   implicitly and never infers module deletion from one missing side. It also
   blocks with the exact importer, specifier, and target while implementation
   or test source still statically references the primary or an owned
   auxiliary. Finally, it scans ancestor package manifests and blocks while
   any retained manifest still exposes the primary, whether or not legacy
   ownership recorded that evidence. The developer must first remove every
   remaining reference and public entry.
3. Without `write`, it returns a complete deletion preview and changes
   nothing. With `write`, it proves every previewed input is unchanged and then
   atomically removes only the Program, primary, exact owned auxiliaries,
   ownership manifest, generated projection, and private checkpoint entry.
   Unowned files below the conventional auxiliary root are never removed.

#### Returns

A [Module lifecycle result] listing every path selected for deletion and
whether the removal was installed.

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
   ignoring generated `.genesis/index/` projections. It first maps every
   changed path through the shared realization resolver and exact reverse
   ownership without filtering by extension,
   so any owned CSS, JSON, framework-fixed file, or other auxiliary schedules
   its owner. Neutral and target-bound Program identities, owned primaries, and
   owned auxiliaries therefore follow the same path. It then maps unowned paths
   recognized by an installed target adapter to established module pairs. A
   changed recognized implementation with no
   established owner or Program counterpart fails with
   `UNOWNED_IMPLEMENTATION`; batch synchronization never imports it
   implicitly. Unowned paths without an installed adapter are recorded
   separately rather than being declared an invalid language.
2. It parses the Program graph without AI. Changes to a Program provider,
   `types.md`, a retained asset, package context, `genesis/stack.md`, or an
   explicitly referenced Stack context file schedule affected realized
   modules. A Stack change schedules every realized module conservatively. A
   referenced context-file change schedules only modules whose execution
   environment actually receives that component or Project context. A
   `types.md` change considers realized modules that directly reference shared
   types and their transitive Program consumers, not modules outside that
   dependency closure. These are potential changes: when an applicable
   checkpoint contains a dependency hash, each module's exact current
   shared-type closure is compared with that hash and an unrelated type edit
   leaves the module at `NO_CHANGE` without invoking an agent. A module without
   an applicable dependency checkpoint is synchronized conservatively. This
   exact comparison occurs before final mode selection even when the Program,
   primary, or an owned auxiliary already differs from its accepted state. A
   retained asset change schedules only modules that use that exact asset. A
   retained package-context change schedules every
   realized module in that package. Program consumers are scheduled across
   execution-environment boundaries when their permitted semantic dependency
   changes. Type, runtime, and generation
   dependencies remain distinct graph relationships.
3. It calls the module's own single-file synchronization behavior for each
   queued pair in deterministic dependency order, processing an affected
   provider before its queued consumers and falling back to stable Program-path
   order only for a dependency cycle. It passes through `runner`, `onEvent`,
   `base`, and `write`. When a synchronization changes a Program boundary, it
   refreshes the authoritative realization-aware project index and appends its
   newly affected consumers once. Processing stops after a blocked result so
   later modules are not reconciled against an unresolved boundary.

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
  * `abort`: whether to discard an untouched unfinished conversion, defaulting to false
  * `compilationHints`: an optional ordered list of concise caller-supplied realization facts about the selected native change, defaulting to an empty list
  * `onEvent`: an optional operation receiving ordered progress records
  * `paths`: an optional list of project-relative directory adoption scopes or sparse file anchors, defaulting to the whole project
  * `projectRoot`: the explicit project root inside a Git worktree
  * `resume`: whether to resume and install the unfinished reviewed plan, defaulting to false
  * `runner`: an optional [Atomic runner], defaulting to the isolated Codex runner
  * `write`: whether to apply the reviewed plan, defaulting to false

#### What it does

1. It reads the supplied stack. Before semantic planning, it runs the central
   persistent technology-stack curator in preview mode with the bounded
   Git-visible project, installed tool evidence, and authoritative
   documentation access. The curator may propose changes only to
   `genesis/stack.md`; it preserves user-owned Provided, the component ledger,
   and supplied Project Environment and Context entries, and establishes
   reusable Execution-environment, Seeding, Development, Commands, and
   Genesis-structure guidance in component or Project blocks. Conversion
   planning never installs that
   candidate. If it differs from the project stack, conversion stops with
   `CONVERSION_STACK_UPDATE_REQUIRED`, the complete diff, and instructions to
   run `genesis stack resolve`, review the result, and plan again. Curator
   failures retain their candidate, diagnostics, event evidence, and runner
   session privately.
   Exact support
   paths required by manifests, generator records, lifecycle validators,
   authoritative framework contracts, or project tests are recorded with
   their owning primary and override conventional auxiliary allocation. It
   treats a framework source root whose file paths define public routes,
   commands, handlers, migrations, or other discovered entrypoints as an
   endpoint namespace rather than an ordinary auxiliary directory. A planner
   may place private support there only when exact reviewed stack or framework
   evidence proves that the relevant path is excluded from discovery;
   otherwise it keeps the support in a safe source root or folds it into its
   primary. A conventional auxiliary path never overrides native discovery
   semantics. It
   never assigns one implementation path to several owners: a helper directly
   required by two independent primary modules becomes a shared Program
   primary or produces a blocking architecture diagnostic. Externally
   observable routes and handlers remain behavior of their sole service,
   command, or other matching public-boundary primary unless another
   independent production boundary or published interface consumes their
   implementation. A plugin descriptor that registers a service is a
   different public-boundary kind and composes that service instead of
   absorbing it; test imports do not promote either boundary.
   Its executable
   command set excludes redundant umbrella scripts and any check that requires
   unsupplied services, credentials, database introspection, browser
   installation, or deployment infrastructure. It then
   deterministically inventories all meaningful Git-visible implementation, tests,
   generated or ignored paths, Genesis modules, semantic projections,
   ownership manifests, and explicit final-artifact exceptions. It classifies
   complete and partial modules, owned primaries and auxiliaries, supported
   unowned primary candidates, unsupported production source, reviewed retained
   artifacts, missing owned files, ownership conflicts, and orphaned Genesis
   modules. It separately records every Program without an accepted
   realization, including its exact source hash, validity, Boundary, complete
   public Uses and Provides, and any target-bound primary. Direct selection is not required:
   when semantic planning relates one of these Programs to the selected native
   change, that readable contract remains authoritative. A primary proposal
   must be recognized by an installed target
   adapter, but an auxiliary proposal may own any safe regular implementation
   file. Source for which no adapter is installed is never called invalid and
   is never silently called final merely because Genesis cannot compile it as a
   primary. An optional directory path restricts the adoption scope while
   allowing bounded read-only dependency and consumer evidence elsewhere. An
   optional file path is a sparse architectural anchor: Genesis records the
   complete Git-visible change set and lets the semantic planner discover only
   the evidence-backed related closure instead of requiring the caller to
   enumerate every native-generator output. When the caller explicitly selects
   both a target-bound Program and its exact implementation counterpart,
   Genesis retains the deterministic incomplete-pair metadata repair instead
   of invoking architecture planning for that pair. It requires and parses
   `genesis/stack.md`; that stack and every explicitly referenced Context file
   are inspected conversion inputs. Ordered compilation hints may identify a
   recent native generator invocation, generated feature family, or other
   bounded realization fact that cannot be recovered mechanically. They are
   untrusted planning evidence: they neither dictate public module boundaries
   nor become Program, stack authority, or implementation comments.
2. With `abort`, it accepts no paths, `write`, or `resume`. It discards the
   private plan, journal, and candidates only when no conversion action has
   been installed and no prepared action is wholly or partly present in the
   project. A completed journal for a different, earlier plan is historical
   evidence and does not prevent discarding the current untouched plan. If the
   current plan's accepted actions or mixed installation state exist, it refuses
   with exact recovery guidance rather than hiding a partially converted
   project. Compilation hints are accepted only while producing the reviewed
   proposal and are stored inside that proposal; writing and resumption use
   the reviewed hints and refuse replacement hints. `resume` is itself an
   explicit writing operation because it may
   recognize or install a journaled action; it does not require a redundant
   `write` option. A caller must not combine resumption with a dry run.
3. Without `write`, `resume`, or `abort`, it invokes `Conversion planning
   instructions` whenever selected adoption candidates require semantic
   decisions. New proposals use schema version three. The isolated planner must
   account exactly once for every selected adapter-recognized source file,
   unrecognized production source file, and unclassified file; minimize public
   module boundaries; give every new module a neutral Program identity, exact
   public-boundary kind, and one declared execution environment; keep test-only
   and single-consumer helpers private; identify required test migrations; and
   report every related disposition outside the selected scope. The
   environment and primary together select the installed target adapter; the neutral Program
   filename never selects a language. A production dependency imported by
   planned managed source cannot be left as a final artifact merely because its
   suffix is unrecognized: it must belong to a private owner or form part of a
   justified shared Program module whose primary has an installed adapter. Only
   an independent retained artifact may be classified as final. The planner
   receives the parsed Components, Provided, Execution environments,
   Environment, Seeding, Development, and Commands stack context plus the exact
   explicit Context files so it preserves the project's selected technology
   environment without
   placing private library mechanics into Program. It may inspect broad source
   evidence because project conversion is choosing architecture, but physical
   proximity alone never establishes a boundary, ownership, or convention. It
   treats a `Genesis structure` subsection in Development as the selected
   technology-specific conversion contract for
   primary, auxiliary, fixed-path, generator-family, and retained-artifact
   conventions without treating it as an ownership manifest. Together with
   the rest of the stack and explicitly selected Context files, that subsection
   and the reviewed compilation hints are the complete technology guidance for
   each isolated conversion turn.
   Generator provenance remains proposal evidence rather than a permanent
   ownership role: an adopted implementation file is exactly `primary` or
   `auxiliary`, while related direct project records remain retained source or
   reviewed final artifacts.
   Before returning a ready proposal, the planner inspects every related path
   proposed as managed source for mechanically apparent parse or static
   defects. Every known defect receives one concrete required repair in that
   module's `implementationChanges`; a proposal that silently adopts known
   invalid managed source is not ready. Genesis mechanically rejects a ready
   proposal when its source inventory already reports a parse defect in a
   managed file and that file's module has no concrete implementation repair.
   The planner also treats an obviously unused local binding as a static defect
   and does not silently preserve realization code that has no observable use.
   Implementation alignment reruns that same conversion-only unused-binding
   analysis over every reviewed target in the candidate and rejects the
   candidate until each promised repair is mechanically absent; merely naming
   a defect in `implementationChanges` never proves that the agent repaired it.
   Values obtained from public inputs, route parameters, command arguments,
   requests, or retained records remain exact semantic inputs unless Program
   explicitly states normalization. A planner must list removal of an
   existing trim, case conversion, coercion, or other normalization as a
   required repair when it would otherwise change such externally supplied
   data during adoption. This readiness rule does not turn a
   retained artifact into managed implementation or authorize a speculative
   retained-artifact rewrite: a later exact Prepare or Verify failure continues
   through the narrow retained-artifact recovery protocol.
   Agents use the supplied project source, manifests, locks, and generator
   records as evidence, but do not search the host, network, package caches,
   `node_modules`, another repository, or project agent instructions to
   rediscover framework rules. Missing, contradictory, obsolete, or
   deterministically impossible stack guidance blocks with an exact
   `STACK_CONTEXT_INCOMPLETE` diagnostic rather than being guessed or obeyed
   through invented implementation.
   Before accepting a proposal, Genesis maps every direct production source
   import through the proposed owners. Relative imports and one-leading-slash
   project-root imports resolve only when their normalized path names an exact
   Git-visible source file; query strings and fragments do not change that
   target, while protocol-relative paths and paths escaping the project are
   never local source evidence. The selected execution environment
   applies to the module's primary and every auxiliary. A cross-module import
   is rejected when its direction is undeclared or when the environments may
   interact only through transport. The diagnostic identifies both source
   paths, both Program modules, both environments, and the imported names so
   the durable planner can regroup private files or select the environment in
   which the complete capability actually executes. It cannot conceal an
   incorrect grouping by omitting the corresponding Program Use. A framework
   descriptor read by lifecycle tooling is not automatically command-line
   behavior when the complete module it owns is a server, browser, worker, or
   other runtime capability.
   Genesis then runs the central curator once in preview mode with those
   diagnostics and stops with `CONVERSION_STACK_UPDATE_REQUIRED`, the proposed
   stack diff, and instructions to resolve and review the stack explicitly.
   It does not modify `genesis/stack.md`, restart planning against an unreviewed
   candidate, or save that candidate as the conversion plan.
   It may recognize a source root with no production importer as an
   independently invoked tool or framework boundary only when stack, manifest,
   command, or framework evidence establishes that role. Every proposed
   external module and every symbol it exposes records structured evidence
   naming the evidence kind and exact source path, exact realization resource,
   or explicit reviewed decision. A planned dependency across environments
   joined by `transport` records paired `transport-client` and
   `transport-server` evidence with one exact resource identity and the
   corresponding used and provided symbols. This evidence proves the
   realization binding but does not place the transport mechanism into Program.
   One proposal represents one public-boundary kind. `transport-server`
   evidence may justify provided operations only on a `service` proposal; a
   callable justified as an externally invoked `route` likewise belongs to a
   `service`, while a routed component or document retains its corresponding
   `component` or `document` boundary. A
   framework descriptor whose `plugin` boundary registers that service remains
   a separate plugin module and names the service operations under Uses. It
   cannot absorb the transport operations merely because its private framework
   wiring imports the service provider. This preserves both independently
   invoked boundaries without promoting their internal adapters.
   When the nearest `package.json` manifest exposes a module as a library
   boundary, every named export recognized by its installed target adapter is
   externally callable and therefore remains in the proposed Program surface
   even when no in-repository production module imports it. Package consumers
   outside the inspected repository are not treated as absence of use. Command
   entrypoints remain invocation boundaries rather than acquiring incidental
   language exports, and framework descriptors retain only the exports
   required by their native framework contract.
   For an otherwise identity-mapped JavaScript or MJS proposal, exact surface
   comparison covers only exports that deterministic source evidence marks as
   public and planned symbols justified by package, framework-entry, or direct
   production-consumer evidence, plus library symbols that an explicit reviewed
   stack decision claims are exports. Route- and transport-backed service
   operations need no artificial same-named export from a provider primary.
   Conversely, a provider class or other exported framework binding that has no public
   candidate evidence remains private realization mechanics and is not copied
   into Program merely to satisfy the language export table. The narrow
   stack-approved generated structured-value bundle remains identity-mapped to
   all of its declared exports even when each value individually has only one
   of the module's two direct Program consumers.
   When a shared Vue primary provides its one meaningfully named Program
   component, a direct source-graph import of that primary's JavaScript
   `default` export counts as consumption of the named component. Genesis never
   requires the Program symbol itself to be named `default`; the adapter maps
   the realization's default-import spelling to the component identity before
   validating that consumer's boundary evidence and enforcing the
   two-independent-Program-consumer rule. The consumer evidence retains the
   exact source-graph name `default`, while component and Program evidence
   retain the meaningful component identity.
   Public callables, classes, components, commands, documents, and ordinary
   values must each have two direct Program consumers before an otherwise
   internal module is promoted to shared. One narrow structured-data exception
   preserves a generator lifecycle boundary: a module containing only values
   may remain one shared module when the stack either affirmatively declares
   that exact generated bundle indivisible using its exact Program or primary
   path, or supplies a conservative affirmative generic
   form-fields rule whose separate create and edit lifecycle markers occur in
   the proposed primary. In both forms, at least two Program modules directly
   import the primary, every provided value has at least one direct Program
   consumer, and `explicit-decision` evidence from `genesis/stack.md` names
   every provided value. A negated declaration, a longer near-match path,
   similar stack wording without the complete generated module-boundary rule,
   and an ordinary value file without both markers do not qualify. Duplicate
   lifecycle comments do not strengthen this evidence. This exception never
   applies to functions or other callables and never turns transitive use into
   public use. The accepted realization records the exact decision. Every
   ordinary project check rederives the exception from that ownership
   evidence, the current stack declaration, the exact source markers when the
   generic rule was used, and the current direct Program consumers. It never
   relies on the transient conversion proposal, so a conversion accepted by
   the linker cannot fail its mandatory final check merely because planning
   has ended.
   When either direct consumer is an authoritative existing Program, its
   frozen Uses must already name the proposed provider symbol. Source imports
   and production-consumer evidence cannot invent a new public dependency on
   behalf of preserved Program. A proposal that attempts this is rejected
   during planning, before it can be reviewed or partially applied; the
   planner must instead regroup or change implementation so the dependency is
   private, or block for a deliberate Program correction.
   Conversion schedules a preserved Program dependency's provider before its
   consumer whether the preserved Program entered inventory as a direct anchor
   or as a related unestablished Program. When the frozen Program deliberately
   has no such Use and the
   reviewed implementation changes remove an existing cross-module source
   import, it instead detaches the consumer before narrowing or adopting the
   file's future private owner. A resumed action created under an older order
   preserves compatibility for pending consumers and lets their later reviewed
   actions detach them; it does not break, duplicate, or claim that the
   temporary serialized state is a new public dependency.
   A command receives one reviewed semantic public identity supported by its
   invocation evidence. That identity is not derived from the current
   realization's filename: a later rebind may change the primary path,
   extension, language, launcher, or native packaging without changing what
   the command means. Program drafting uses the exact identity accepted in the
   proposal, while the realization metadata and native manifests retain the
   concrete invocation and target paths.
   Framework discovery does not by itself create a Program Use from a
   bootstrap document, generated route-table loader, or generic route outlet
   to every discovered component. Those modules describe selection and
   display without naming a provider. A route component Use remains only when
   reviewed source or exact paired route evidence establishes meaningful
   navigation or composition.
   An orphaned or unimported source file never defaults to external. An
   independently entered primary that exports an otherwise unconsumed helper
   for installation, tests, or implementation convenience remains the public
   primary, but the proposal records a concrete implementation change that
   internalizes or removes that accidental export. Conversion does not copy an
   implementation convenience into Program merely to preserve the current
   export list.
   For a file-anchor plan, every adopted implementation and migrated test
   outside the exact anchor receives a structured expansion record citing a
   deterministic source edge, the anchored Program contract, selected stack
   guidance, an ordered compilation hint, or an exact inspected project
   record. A related path deliberately left outside managed implementation
   receives a matching `final-artifact` expansion record. Related retained
   manifests, locks, route records, tests, and migrations may instead be
   recorded as evidence without becoming owned implementation or an installed
   write. `genesis/stack.md` itself is always selected stack guidance; Context
   paths remain only the additional files explicitly referenced by that stack.
   A changed source registry cannot be classified as unrelated when one exact
   generator-marker token also occurs as a non-generic segment of a selected
   file anchor and as an exact token in an ordered compilation hint. The path
   is retained as related evidence, assigned to reviewed implementation, or
   blocks when its disposition is uncertain. Longer names, shared prefixes,
   and ordinary non-marker prose do not establish this relationship. Every
   other Git-visible working-tree change is explicitly classified as unrelated
   and remains untouched. Uncertain membership blocks the proposal.
   Source-edge evidence names the other endpoint exactly as it
   appears in the deterministic graph after import resolution; it cannot skip
   through a package export to cite that export's private implementation. When
   a proposed edge is absent, the rejection diagnostic includes every actual
   deterministic edge adjacent to the expansion path so the same durable
   planner can repair the evidence without guessing or rereading unrelated
   source.
   When an unestablished Program is selected directly, identified through its
   exact target-bound implementation counterpart, or selected by the planner
   as part of the evidence-backed related closure, Genesis treats its bytes,
   identity, Boundary, and complete public Provides as authoritative. The
   proposal binds one reviewed primary and its private family to that exact
   Program and records `program-contract` boundary evidence. A target-bound
   Program also fixes its primary. Conversion never drafts or silently repairs
   any such Program; an invalid or unsatisfied contract blocks for deliberate
   correction.
   The proposal is developed in a durable private candidate and persistent
   Codex session so a rejected plan can be repaired on a later invocation.
   Its private state records a hash of the complete planner prompt and result
   schema. When either compiler contract changes, Genesis preserves the
   candidate and prior event evidence but starts a fresh session and repair
   budget against the current contract instead of resuming stale instructions.
   It saves the exact reviewable plan below the current worktree's private Git
   metadata. A converged or deterministically partial project invokes no
   planning AI.
   Genesis accepts preserved schema-version-one and schema-version-two
   proposals only as migration input when they do not need evidence-backed
   file-anchor expansion. It deterministically supplies the compatibility
   `project` environment and inferred boundary where needed, then applies them
   through the current realization machinery. It emits only schema version
   three.
4. With `write`, it requires the compatible saved plan, unchanged branch and
   base commit and matching inspected inputs. Whole-project and directory-scope
   conversion require a clean starting worktree. A schema-version-three plan
   whose selections are all file anchors may use the exact dirty state it
   reviewed because every changed path is frozen and classified as anchor,
   related, or unrelated.
   Existing partial modules first receive deterministic repair or ordinary
   synchronization. Every related existing Program selected by the reviewed
   proposal enters as a frozen input whether or not it was the caller's file
   anchor. For newly planned modules without an existing Program it
   then uses `Conversion Program instructions` to draft every complete Program
   file against the plan's exact
   provider table, which includes reviewed new providers and already
   established Program providers, plus every implementation classification.
   Project Uses may name only entries in that table; types remain implicit, and
   private auxiliaries, final artifacts, self-calls, and invented modules are
   rejected with complete correction data. Drafts are ordered in dependency
   layers. At most two independent modules in one layer may be generated
   concurrently in isolated candidates; installation and journal advancement
   remain serial in stable action order. If both candidates change
   `genesis/types.md`, the later candidate is discarded and regenerated
   serially against the accepted shared definitions. Every action uses the
   reviewed plan's fixed source graph; installing an earlier independent module
   does not invalidate a prefetched candidate merely because the live
   conversion inventory has advanced. Candidate identity also includes the
   exact action context. If an interruption strands a sibling draft and an
   accepted action subsequently changes shared definitions or another real
   compiler input, Genesis preserves the older private candidate under its
   prior context identity and regenerates that sibling against the current
   accepted context. It never treats that safely obsolete sibling as a fatal
   stale active candidate, and an explicitly active resumed candidate keeps its
   recorded directory and session.
   A drafted cross-environment Use is also checked against the proposal's
   reviewed transport evidence before installation. Its visible local symbol
   must be the exact symbol named by the consumer's `transport-client`
   evidence, its provider anchor must name the symbol justified by matching
   `transport-server` evidence, and both records must name one identical
   resource. Planned evidence uses semantic symbol identities, so the
   Markdown-only trailing `()` on a callable heading does not create a
   different symbol. A mismatch is returned to the same Program drafter with
   the exact permitted local symbols and resources; it is not deferred until
   implementation adoption.
5. After all drafts exist, it validates the complete Program graph as one
   linker step. Every preserved existing Program enters this validation
   without entering a Program-writing boundary, and its exact input state is
   revalidated before installation. A module whose source and target paths are
   identical and whose reviewed plan requests no implementation or test change is adopted
   deterministically: Genesis validates its planned surface, writes ownership
   and projection metadata, and records its checkpoint without invoking an
   implementation agent. Modules with reviewed moves, code edits, or test
   migrations are aligned first in dependency-layer order derived from the
   frozen source graph, the exact Uses of preserved Program, and matching
   reviewed `transport-client` and `transport-server` evidence. Within one
   otherwise independent layer, a module that owns a mechanically diagnosed
   managed-source defect acknowledged by the proposal is aligned before a
   module without such a defect. Only after those planned repairs are installed
   does Genesis validate and adopt unchanged modules. A known-invalid generated
   file scheduled for repair therefore cannot prematurely reject an otherwise
   unchanged consumer or framework entrypoint.
   When a journal created by an earlier scheduler already has an untouched
   active alignment candidate whose latest deterministic diagnostic names an
   exact known-invalid file owned by an earlier, still-pending reviewed
   alignment, resumption safely requeues the active action. Genesis retains its
   rejected candidate as private evidence, installs none of its writes, aligns
   the blocking owner, and later regenerates and revalidates the requeued module
   against the repaired dependency. It never requeues for an inferred filename,
   an unrelated diagnostic, a completed owner, or a partly installed action.
   Alignment uses `Conversion implementation instructions` to
   reconcile implementation independently with the fixed Program. Each accepted module
   installs a schema-version-three realization containing its neutral Program
   path, selected execution environment, explicit primary, and exact private
   auxiliaries. This
   pass preserves the mature implementation, moves only reviewed files,
   exposes only the reviewed public surface, updates only approved tests, and
   creates exact ownership and deterministic projection metadata atomically.
   The implementation agent may write only the primary, exact source and
   target mappings, and reviewed test migrations named by the plan. It cannot
   create an unreviewed helper merely because its path falls beneath the
   primary's conventional auxiliary directory; if alignment needs such a
   helper, the proposal must name its target before review. This keeps the
   reviewed file list identical to the installed ownership inventory.
   Candidate validation uses the proposal's complete set of realization
   bindings and boundary evidence even before every ownership manifest has
   been installed. These provisional validation bindings exist only inside the
   isolated candidate and are removed before the accepted metadata is prepared;
   they never become a second authoritative inventory.
   It may reorganize newly allocated JavaScript private files below the public
   primary's conventional auxiliary directory. A reviewed fixed-path auxiliary
   keeps identical source and target paths and is recorded directly in the same
   ownership manifest. The reviewed file list is complete during conversion;
   the conventional auxiliary directory does not implicitly absorb a nested
   primary or another unlisted file. When exact ownership narrows an older
   accepted snapshot, Genesis refreshes that checkpoint only when the Program,
   primary, and every still-owned auxiliary have identical states; any other
   drift remains unaccepted. The ownership manifest records whether the
   reviewed module is an independently entered `external` boundary or a
   production-consumed `shared` boundary together with the reviewed evidence
   and exact symbols that classification justifies. A converted command
   receives executable permission deterministically. When its existing
   launcher has no shebang and its installed target adapter declares a
   portable default, deterministic adoption prepends that adapter-owned
   shebang before validating the candidate; an existing shebang is precious
   and remains unchanged. Unsupported exceptions are recorded without changing
   their bytes.
   Conformance may realize a reviewed Program dependency through a direct
   binding, explicit forwarding export, declarative provider-owned path and
   symbol, exact reviewed route resource, exact cross-process command resource,
   or built document. Every such realization requires matching Program and
   implementation evidence rather than name similarity.
   Implementation alignment therefore does not manufacture a source-language
   import for every Program Use. An HTML document has no JavaScript export to
   bind: when Program names the document semantically and owned implementation
   loads or serves its exact filename or built path, the deterministic linker
   accepts that built-document relationship. The alignment agent preserves it
   and never invents an HTML loader, wrapper, or unsupported import.
   When a Program Use resolves to a neutral provider, validation obtains that
   provider's primary and auxiliaries from the accepted realization index; it
   never falls back to deriving a target path from the neutral Markdown
   filename. This includes direct imports and forwarding exports across two
   neutral modules.
   If the complete closing Program check exposes a missing or undeclared
   execution-environment relationship, Genesis gives the exact diagnostics to
   the durable stack curator. When that curator installs a real stack
   relationship, Genesis advances the conversion journal to the new accepted
   input and repeats the complete check. When the curated stack instead
   establishes that an adopted module named a final artifact or private
   realization mechanism as a false Program dependency, Genesis durably
   reopens only that completed adoption action and gives its diagnostic to the
   Program repair agent. The repair may change only that Program module,
   preserves its reviewed public surface and implementation, and must pass the
   complete check before conversion continues. A module marked as an
   authoritative supplied Program anchor is never eligible for this repair
   path; its diagnostic blocks with the exact contradiction instead. Genesis
   never treats a missing
   transport binding, malformed Program, or unrelated implementation failure
   as permission to weaken the stack or reopen accepted modules.
   The controlling Genesis process performs deterministic proposal, Program,
   ownership, candidate-boundary, and convergence validation; atomic
   conversion agents do not locate or invoke Genesis, doctor
   commands, or ad-hoc replacement validators inside their candidates.
6. It records every accepted draft, graph link, deterministic adoption,
   implementation alignment, and resulting project state in a private
   conversion journal. Each AI action has
   a durable candidate and Codex session. A rejected candidate receives its
   complete diagnostics and remains inspectable; `resume` continues that same
   candidate after the last completed attempt rather than discarding it.
   After all reviewed module actions are installed, ownership reconciliation
   refreshes the journal's exact expected input states before verification.
   Prepare and Verify commands run against a disposable Git-visible copy, so
   dependency installation, generated declarations, caches, and failed test
   output cannot mutate the converting worktree. When verification exposes an
   implementation defect, the developer or controlling agent may repair the
   owned implementation and synchronize its module normally. A later
   `convert --resume` accepts that changed input only
   when no conversion action is active, every reviewed implementation action
   already completed, every established module reports `NO_CHANGE`, the
   complete read-only Program check succeeds, no conversion gap remains, and
   every changed input is owned by a reconciled module, was written by the
   journal, or is one reviewed final artifact or retained-evidence path named
   exactly by the recorded failing command output. Path recognition accepts a
   normalized project-relative or disposable-root absolute path only when it
   occupies a complete trimmed diagnostic line or one exactly quoted token.
   Whitespace and punctuation are never treated as sufficient suffix boundaries,
   so a longer or adjacent filename cannot name a shorter frozen path. The
   bounded recorded output retains the failing diagnostic tail
   so ordinary command preambles cannot discard the evidence. That final
   exception is
   normally restricted to the frozen plan's related closure. One narrower
   native-preparation case may reclassify an otherwise unrelated retained
   artifact: the failed Prepare output must name both a related reviewed
   retained path and the other path exactly, and the other path must already
   be a retained final artifact in the frozen inventory and exact
   pre-verification input-state ledger. It need not already have been dirty at
   planning time. Genesis records only the exactly named paths together with
   their frozen expected states; it does not thaw the rest of the retained
   inventory. This permits a native manifest and its lock or generated registry
   to be reconciled after the native tool proves their shared invariant,
   without granting access to arbitrary dirty work. Verify failures cannot
   perform this reclassification,
   owned source and Program are never eligible through it, and unrelated paths
   not named by that exact Prepare failure remain frozen. Every command is
   rerun afterward. Genesis records the exact refreshed input states and
   reruns verification. Any other unowned, retained, stack, package, or
   unrelated change continues to fail with
   `CONVERSION_RESUME_INPUT_CHANGED`; hashes are never relaxed merely because
   verification failed.
   Before invoking the resumed session, Genesis mechanically validates the
   preserved candidate against the current contract and installs it directly
   when it is already valid.
   During implementation alignment, Program is normally outside the write
   boundary. If deterministic validation proves that the selected module
   falsely names framework discovery or another realization mechanism as a
   direct dependency, Genesis may expand that one candidate's boundary to the
   selected Program file only. The same persistent agent receives the complete
   diagnostic and must either repair genuinely missing implementation or
   remove only the false Uses dependency while preserving the reviewed public
   surface and observable behavior. The repaired Program and implementation
   are validated and installed atomically; shared types and every other
   Program module remain inaccessible.
   Already completed actions are not repeated, and a fully installed action
   whose journal advance was interrupted is recognized from exact file states.
   Incompatible branch, base, inputs, plan, mixed installation state, or
   concurrent edits block rather than being overwritten.
   If an action reports missing stack context, it centrally curates the stack
   but stops the old conversion with `replan-required`; it never changes the
   reviewed architecture halfway through plan application.
7. After all actions, it runs the module's own Program checker, then runs every
   Prepare command and every Verify command declared in `genesis/stack.md` in
   a disposable Git-visible copy,
   passing each declared argv directly to a process without a shell. Preparing
   first makes verification independent of a pre-existing dependency tree or
   generated development prerequisites. It does not inspect package metadata
   or infer a package manager, language, framework, build system, or test
   runner. It then inventories the scope again and succeeds only when no
   supported unowned primary candidate, unsupported production source,
   unclassified file, deterministic action, or ownership conflict remains.
   Its result reports managed primaries, owned auxiliaries, reviewed retained
   artifacts, unsupported production source, and unclassified files
   separately, so partial adoption cannot be presented as complete. A later
   planning run over a genuinely converged state performs no AI call and
   proposes no change.

#### Returns

Without `write`, `resume`, or `abort`, a [Conversion plan]. With `write` or
`resume`, a [Conversion result]. With `abort`, a [Conversion result] describing
the discarded private work. Blocking semantic proposals return a blocked plan;
missing context found during planning fails with
`CONVERSION_STACK_UPDATE_REQUIRED` and a preview without changing the project;
missing context discovered while applying a reviewed plan returns
`replan-required` after centrally updating stack.md;
invalid ownership, stale review state, unsafe candidates, verification
failures, and incomplete convergence fail with stable diagnostic evidence.

### `checkProgram()`

#### Parameters

* a [Program check request] object containing:
  * `projectRoot`: the explicit root whose `genesis/` tree is checked

#### What it does

1. It requires and validates `genesis/stack.md` without treating it as a
   Program module or City provider. It accepts plain supplied context, the
   legacy Provided/Environment/Decided form, or the composed Components,
   Provided, Execution environments, Environment, Seeding, Development,
   Commands, and optional Context form. In a composed stack it validates
   component provenance, dependency order, conflicts, and component or Project
   contribution blocks. Each execution environment has a stable project-local
   identity, kind, applicable installed components, constraints, and permitted
   dependency directions. Contributions from several installed components to
   one identity are merged deterministically and conflicting kinds or
   dependency modes are invalid. A browser environment may use an explicitly
   declared `universal` environment in-process; every other cross-environment
   browser dependency requires `transport` or `build` as declared by the
   stack. It parses canonical Commands and materializes its byte-stable
   [Stack projection] at `.genesis/stack.json`; that projection contains the
   structural execution environments but no runtime Environment values or
   Context contents. It then finds every other Markdown file
   below `genesis/` in stable path order and parses it without AI. Its
   projection path removes the leading `genesis/`
   from the Program path, prefixes `.genesis/index/`, and appends `.json`.
   Thus `genesis/src/name.js.md` maps exactly to
   `.genesis/index/src/name.js.md.json`, and `genesis/types.md` maps to
   `.genesis/index/types.md.json`; no City projection is created for
   `genesis/stack.md`, and `.genesis/index/genesis/` is never created.
   It validates canonical Context entries beneath component or Project blocks,
   or beneath legacy Decided, and resolves only their exact `project:` paths.
   Every target must remain inside the
   project, be a unique regular UTF-8 file within the count and size limits,
   and avoid operational, Program, Git, and dependency directories. Context
   contents are never copied into `.genesis/stack.json`.
   It refuses a symlink anywhere in the projection path and never follows one
   while reading, writing, or removing projections.
   It materializes each byte-stable projection when absent or stale and removes
   only projection files at that exact mapping whose Program source no longer
   exists.
2. For every target-bound or neutral module, it joins the committed realization
   manifest from `.genesis/ownership/` without copying exact private paths into
   the semantic projection. Target-bound modules may retain the compatible
   mechanical shorthand; neutral modules require an explicit schema-version-3
   environment and primary. It reports missing or malformed manifests, missing
   declared environments, unavailable installed target adapters, missing or
   symbolic owned files, conflicting primaries, and any implementation path
   claimed by more than one module. An optional ownership boundary is accepted
   only when equal to `external` or `shared` and its evidence is structurally
   valid. It materializes the deterministic aggregate [Realization index] for
   the City and file manager.
3. It validates every project Uses link against the exact provided identity,
   resolves every implicit type reference through `genesis/types.md`, and
   confirms that each cross-environment Use follows a dependency direction
   permitted by stack. An impossible direct interaction receives
   `IMPOSSIBLE_ENVIRONMENT_DEPENDENCY`. When that permitted direction is
   `transport`, it also requires one unambiguous matching
   `transport-client`/`transport-server` [Boundary evidence] pair for the
   consumer and provider symbols. Missing or mismatched evidence receives
   `TRANSPORT_BINDING_MISSING`.
4. It builds production and test consumer sets separately. A path containing a
   `test` or `tests` segment, or whose target name contains `.test.` or `.spec.`,
   is a Program test and receives `PROGRAM_TEST_MODULE_FORBIDDEN`. Tests never
   count as production consumers. A provided symbol that is not an evidenced
   external package, command, framework, route, document, or component
   boundary receives
   `PROGRAM_SYMBOL_HAS_TOO_FEW_PRODUCTION_CONSUMERS` when used by fewer than two
   distinct production Program modules; a symbol used by tests but no
   production module instead receives `TEST_ONLY_PROGRAM_SYMBOL`. This applies
   to functions, methods, classes, exported values, and shared components;
   types are exempt.
5. It identifies external boundaries from mechanically proven commands,
   package descriptors, framework or route evidence, the nearest package
   manifest's `exports`, `main`, `module`, and `bin` targets, and an ownership
   manifest's evidence-backed `external` boundary. It never trusts a bare
   boundary label without evidence. Package target patterns containing `*` match
   the corresponding implementation segment, including nested conditional
   export objects. It attaches consumer and external-boundary data
   to the returned provided symbols so the City can display runtime, type, and
   generation edges without interpreting English. An unresolved project Use
   receives `UNRESOLVED_PROGRAM_USE`; an implicit type absent from
   `genesis/types.md` receives `UNRESOLVED_PROGRAM_TYPE`.

#### Returns

A [Program check result]. Checking may update or remove generated projection
files but never changes Program, implementation, package data, tests, or
accepted synchronization state and never invokes AI.
