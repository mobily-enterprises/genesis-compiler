# Genesis library

Compiles one living Blueprint into readable Program and realizes that Program
as a persistent managed Machine while keeping private Machine mechanics out of
the public Program graph.

## Boundary

`library`

External consumers: Applications and tools outside this Program graph import the distributed Genesis public library.

## Uses

- [`spawn()`](package:npm/node:child_process#spawn)
- [`Program authoring prompt`](asset:prompts/program-author.txt)
- [`Blueprint reconciliation prompt`](asset:prompts/blueprint-reconciler.txt)
- [`Realization builder prompt`](asset:prompts/realization-builder.txt)
- [`Atomic synchronizer prompt`](asset:prompts/atomic-base.txt)
- [`JavaScript target instructions`](asset:prompts/javascript.txt)
- [`Python target instructions`](asset:prompts/python.txt)
- [`HTML target instructions`](asset:prompts/html.txt)
- [`Vue target instructions`](asset:prompts/vue.txt)
- [`Project-agent workflow prompt`](asset:prompts/agent.txt)
- [`Conversion planning instructions`](asset:prompts/conversion-planner.txt)
- [`Conversion Program instructions`](asset:prompts/conversion-program.txt)
- [`Conversion implementation instructions`](asset:prompts/conversion-implementation.txt)
- [`Semantic-default catalog`](asset:semantic-defaults/catalog.v1.json)
- [`Semantic-default catalog schema`](asset:schemas/semantic-default-catalog.schema.json)
- [`Accepted Program receipt schema`](asset:schemas/program-receipt.schema.json)
- [`Whole Program proposal schema`](asset:schemas/program-proposal.schema.json)
- [`Whole Blueprint proposal schema`](asset:schemas/blueprint-proposal.schema.json)
- [`Whole realization proposal schema`](asset:schemas/realization-proposal.schema.json)
- [`Structured boundary-harness schema`](asset:schemas/boundary-harness.schema.json)
- [`Stack-managed substrate manifest schema`](asset:schemas/substrate.schema.json)
- [`Node.js stack piece`](asset:stacks/pieces/nodejs.md)
- [`MySQL stack piece`](asset:stacks/pieces/mysql.md)
- [`JSKIT stack piece`](asset:stacks/pieces/jskit.md)
- [`JSKIT MySQL stack piece`](asset:stacks/pieces/jskit-mysql.md)
- [`Node.js Agent Skill`](asset:skills/nodejs/SKILL.md)
- [`Node.js Agent Skill metadata`](asset:skills/nodejs/agents/openai.yaml)
- [`Node.js Genesis technology profile`](asset:technology-profiles/nodejs.md)
- [`JSKIT Genesis technology profile`](asset:technology-profiles/jskit.md)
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
   `## Boundary` before Uses whose first non-empty line is one of `library`,
   `command`, `component`, `service`, `plugin`, or `document` in backticks. A
   `library` may add exactly one subsequent line of the form `External
   consumers: <one plain-text sentence>.` to state the real consumer boundary
   outside the Program graph. That declaration is invalid for every other
   Boundary kind; packaging, language, and framework mechanics do not belong
   in it. Target-bound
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
5. A type provided by `genesis/types.md` may contain at most one `#### Fields`
   section. When present, it is non-empty and consists only of top-level list
   items in this canonical form, with an optional indented prose continuation:

   ```markdown
   * `id` (`identity`, `read-only`): Stable identity.
   * `title` (`editable`): Required title.
   * `slug` (`generated`, `read-only`): Generated slug.
   ```

   Each item has a non-empty prose description. Field names are unique and
   retain source order. Traits use canonical order:
   optional `identity`, then optional `generated`, then exactly one of
   `editable` or `read-only`. A generated field is read-only. An identity may
   be editable for creation, although editing defaults exclude identities.
   Fields are invalid in every other Program file or outside their enclosing
   type. Omitting Fields remains valid legacy Program; a semantic default that
   requires structured fields may nevertheless be inapplicable to that type.
6. Inside the body of one provided symbol it recognizes canonical inline
   semantic-default references of this exact shape:

   ```markdown
   [standard editing form](default:form.edit@1) for [Book]
   ```

   The destination, not the label, is the identity. It is exactly
   `default:<lowercase-dot-id>@<positive-integer-version>`, with no title,
   query, fragment, escaping, reference-style form, or line break. A default
   that requires a semantic-type subject is followed immediately by the exact
   text ` for [Type]`. The reference belongs to the narrowest enclosing
   provided symbol. Code spans, fenced code, and ordinary Markdown links are
   inert. Repeating an identity on one provided symbol is syntactically
   invalid. Parsing records the identity, label, adjacent subject when present,
   containing Provide, exact overrides, and source location. Catalog existence,
   required subject, exclusive groups, override allowance, and applicability
   are graph checks rather than guesses made from prose.
7. A provided symbol containing a semantic-default reference may add at most
   one exact level-four override section for that identity:

   ```markdown
   #### Overrides for `form.edit@1`

   * Fields: `title`, `author`
   * After save: [`BookListPage`](@/book-list-page.md#booklistpage)
   * On cancel: stay
   ```

   Only `Fields`, `After save`, and `On cancel` are recognized. Each appears at
   most once and only when the catalog entry permits that slot. Fields is a
   non-empty, unique list of declared eligible fields. A navigation value is
   either the literal `stay` or exactly one project-provider link also present
   identically in Uses. Free prose is never interpreted as an override, and an
   override cannot add a new default reference or weaken its catalog meaning.
8. It discovers each distinct `[Type name]` reference outside Markdown links,
   inline code spans, fenced code, semantic-default labels, and override
   navigation links, retains source locations, rejects empty or duplicate
   public identities, and emits diagnostics in source order without otherwise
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
  * `resolvedDefaults`: optional ordered [Resolved semantic default] values,
    each matching one parsed reference exactly and defaulting to absent
  * `binding`: an optional [Machine binding], defaulting to absent

#### What it does

It uses the supplied parsed Program or calls the module's own Program parser on
the supplied source. It deterministically creates the schema-version-4 City
record. It records the Program's public boundary; when a binding is
supplied it selects its explicit primary, environment, and installed target
adapter, otherwise it retains target-bound shorthand or no target for a neutral
module. It derives the conventional private auxiliary root from the selected
primary, assigns stable
`@/file.md#anchor` identities, separates runtime Uses from implicit type
references, preserves function parameters, behavior, and returns as distinct
fields, and projects structured Fields on type Provides when authored. It
always includes `defaultReferences` in source order, using an empty list when
there are none; each record retains the identity, label, enclosing Provide,
semantic-type subject and provider when resolved, exact overrides, source
location, and immutable catalog semantic hash when resolution has occurred.
Supplied resolved defaults must have the same count, source order, and authored
reference facts as the parsed Program, with collective resolution facts
present; a mismatch receives `SEMANTIC_DEFAULT_REFERENCE_INVALID`. It
omits other optional fields rather than emitting them as `null` or empty text,
includes local diagnostics and source locations, and hashes the exact
normalized Program source with SHA-256. Object keys and arrays have stable
ordering for identical Program input. A symbol anchor removes a trailing `()`,
normalizes Unicode with NFKD, lowercases it, replaces each run outside ASCII
letters and digits with one `-`, and trims leading or trailing `-`; the special
symbol `*` has anchor `all-exports`.

#### Returns

The [Program projection] for the requested module. It does not read or write a
projection file.

### `inspectBinding()`

#### Parameters

* a [Binding inspection request] object containing:
  * `inputPath`: a neutral or target-bound Program path, owned primary, or owned auxiliary
  * `projectRoot`: the explicit project root inside a Git worktree

#### What it does

It resolves `inputPath` through the same authoritative Machine-binding resolver
used by status and synchronization. It validates the Program identity,
environment, exact primary and auxiliary ownership, reverse claims, and
installed target adapter. A target-bound module without materialized metadata
may use its compatibility shorthand. A neutral Program without a Machine binding,
an unowned implementation, an ambiguous claim, an undeclared environment, or a
bound target with no installed adapter fails with its stable diagnostic. It
does not invoke AI, generate projections, checkpoint, or change any file.

#### Returns

A [Binding inspection result] identifying the selected path and role,
Program identity, execution environment, primary and auxiliaries, target
adapter, binding path and schema, and whether the binding is compatibility-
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

### `definePromptRunner()`

#### Parameters

* `handler`: a framework operation that accepts one frozen [Prompt runner handoff]
  and resolves one [Prompt runner completion]

#### What it does

It adapts a framework-owned Program or Machine builder to Genesis's existing
runner callback. Each turn exposes the complete prompt, disposable workspace,
output schema and result paths, mode, turn, prior session identity, frozen input
identity, and advisory remaining built-in bounds. The framework owns its own
execution limits and must finish the turn before resolving. The adapter reports
optional token usage and attaches the stable session identity without adding
fields to the schema-constrained result.

#### Returns

A [Prompt runner] callback accepted by `authorProgram()` and
`realizeProject()`. Genesis still validates its structured result, candidate
workspace, frozen authority, and installation plan.

### `initializeBlueprint()`

#### Parameters

* a [Blueprint initialization request] object containing:
  * `onEvent`: an optional operation receiving ordered progress records
  * `projectRoot`: the explicit project root inside a Git worktree
  * `write`: whether the skeleton is installed, defaulting to true

#### What it does

1. It validates the Git project, including an unborn repository with no HEAD,
   and serializes the operation with every other write to `genesis/blueprint.md`.
2. When `genesis/blueprint.md` is absent, it prepares exactly `# Blueprint`
   followed by a blank line. With `write` false it
   reports that candidate without changing the project; otherwise it installs
   the file atomically with normal non-executable permissions.
3. It converges when that exact empty skeleton already exists. Any other file,
   directory, or symbolic path at `genesis/blueprint.md` is refused and never
   overwritten.
4. It invokes no AI and does not read, select, create, or modify stack,
   Program, shared types, implementation, ownership, generated indexes, or
   checkpoints. Its guidance asks the user or controlling application to write
   the complete current high-level product description after the title;
   subsequent Program authoring is a separate transaction.

#### Returns

A [Blueprint initialization result].

### `authorProgram()`

#### Parameters

* a [Program authoring request] object containing:
  * `abort`: whether to discard the active unfinished proposal, defaulting to false
  * `onEvent`: an optional operation receiving ordered progress records
  * `projectRoot`: the explicit project root inside a Git worktree
  * `runner`: an optional [Prompt runner] used for the one whole-Program AI role
  * `write`: whether to install an already-ready proposal, defaulting to false

#### What it does

1. It treats `genesis/blueprint.md` as the living complete high-level product
   description and Program
   prose as the only authored output of this transaction. An ordinary call
   proposes, `write` installs the current ready proposal, and `abort` discards
   the current private Program proposal. `write` and `abort` are mutually
   exclusive and neither invokes the model.
2. For an initial proposal it requires a non-empty canonical Blueprint and refuses
   pre-existing Program, implementation, Machine binding, or other
   Genesis operational state; an implementation-first project is directed to
   conversion. Once a receipt is accepted, an unchanged Blueprint and Program
   converge without a model call. A later Blueprint edit is eligible to replace the
   complete Program only while the accepted Program and semantic-default
   catalog remain current; an existing Machine does not prevent
   that living-Blueprint update. Unreceipted, independently edited, or otherwise
   stale Program authority is never silently regenerated.
3. It freezes one bounded identity over the Blueprint, the complete current accepted
   Program, `Program authoring prompt`, `Whole Program proposal schema`, and
   immutable semantic-default catalog. It gives the AI no stack, implementation,
   native manifest, Machine binding, test, or other project-source
   evidence.
4. It invokes one `AUTHOR_PROGRAM` role to return one [Whole Program proposal]:
   a bounded operation envelope against the frozen accepted Program. Ordinary
   and Blueprint-only authoring uses incremental operations, so omitted files
   retain their exact accepted bytes; an empty initial baseline permits only
   complete writes. When `updateProject()` explicitly resolves concurrent
   Blueprint and Program changes from Blueprint, the proposal instead uses
   replacement and supplies a complete write for every final Program file.
   It has no intermediate AI-role artifacts. Operation paths are canonical,
   safe, and ASCII-sorted.
5. Genesis validates the returned schema, operations, exact replacement
   matches, and size limits, then applies the envelope to the frozen accepted
   baseline only in private storage. It parses every resulting module, resolves
   Uses and named semantic defaults, and rejects invalid public graphs or
   dependency cycles. A repairable failure sends compact deterministic
   diagnostics and the previous candidate identities back through the same
   session. The role must return the complete corrected envelope each time. One ordinary invocation makes at most
   three `gpt-5.6-sol` high-reasoning model turns and stops early when the same
   deterministic failure repeats. Each Program file is bounded to 256 KiB and
   the complete proposal to 1 MiB. The built-in runner shares fifteen wall-clock
   minutes and 2 MiB of raw JSONL with tools disabled. It has no action-count
   guard. Exhaustion of a built-in bound returns one blocked diagnostic; a
   custom runner owns its execution limits.
6. A valid candidate is converted mechanically into exact Program writes and
   deletions, deterministic projection writes and deletions, and an accepted
   receipt write. The ready result shows the complete diff but changes no
   project file. Repeating an ordinary call with the same input identity reuses
   those exact private bytes with zero model turns. Repeating after an accepted
   unchanged installation also returns unchanged with zero model turns.
7. `write` loads the current ready Program proposal without requiring the
   caller to repeat an identity. It revalidates the frozen input and exact
   installation-plan hash before writing. Its small crash-durable journal
   stores ordered write/delete operations, frozen before/after identities, the
   exact write bytes, and the next operation. Recovery only rolls forward: a
   target matching its before identity is applied, one already matching its
   after identity is advanced, and every other state blocks as a concurrent
   change. A completed proposal, including its journal, is finalized out of the
   current ready store.
8. `abort` removes a generating or ready Program proposal without changing any
   project file. It refuses to discard a proposal whose installation journal
   has begun and never discards a current Machine proposal. Interrupted
   model generation itself is not resumable in the initial release; the next
   ordinary call starts a fresh proposal unless an exact ready proposal was
   already persisted.
9. Program installation changes only Program modules, optional shared types,
   their deterministic projections, and `.genesis/program.json`. It installs
   no stack, implementation, native manifest, Machine binding index, or
   synchronization checkpoint. Every result includes a [Program generation
   summary] for work performed by that invocation.

#### Returns

A [Program authoring result].

### `updateProject()`

#### Parameters

* a [Project authority update request] object containing:
  * `projectRoot`: the explicit project root
  * `resolveFrom`: optional `blueprint` or `program`, accepted only when both
    authorities changed after their last acceptance
  * `runner`: an optional [Prompt runner]
  * `onEvent`: an optional progress receiver
  * `write`: whether to install an already-ready proposal, defaulting to false
  * `abort`: whether to discard the current safe proposal, defaulting to false

#### What it does

1. It reconciles only Blueprint and Program authority and never reads Machine,
   Stack, ownership, substrate, or implementation as product evidence. One
   invocation performs one proposal, installation, abort, or no-op and stops.
2. With current authority it converges without a model. A Blueprint-only change
   reuses incremental whole-Program authoring with Blueprint as the winner. A
   Program-only change asks one bounded role, using only the complete current
   Program, for one full canonical Blueprint. If both changed, an ordinary call
   returns a conflict without a model or write; the caller must explicitly
   choose `blueprint` or `program`. Choosing Blueprint uses a replacement
   envelope that discards the losing Program and completely writes every final
   Program file. It never merges the authorities or chooses a winner.
3. The chosen direction is persisted in the private ready proposal. Proposal
   generation changes no public file. A later `write` revalidates exact frozen
   input and candidate identities and installs only that reviewed direction
   through the crash-durable project journal. Program-winning installation
   writes only `genesis/blueprint.md` and `.genesis/program.json` while
   preserving every Program byte; Blueprint-winning installation writes only
   the complete Program, deterministic Program projections, and receipt.
4. `abort` discards only a safe unfinished authority proposal. Every completed
   result states that Machine was not updated and directs the caller to request
   the next transition separately.

#### Returns

A [Project authority update result].

### `nextProject()`

#### Parameters

* a [Next project request] object containing:
  * `projectRoot`: the explicit project root
  * `resolveFrom`: optional `blueprint` or `program`, accepted only for the
    current simultaneous Blueprint/Program conflict
  * `runner`: an optional [Prompt runner]
  * `onEvent`: an optional progress receiver

#### What it does

1. It runs the same read-only whole-project inspection exposed by
   `checkProgram()`, selects its one current structured operation, executes at
   most that operation, and stops. It stores no workflow plan or state token;
   every call recomputes current authority and recovery state.
2. It can initialize Blueprint; propose, install, resume, or abort an existing
   conversion transaction; propose, install, or abort Program, Blueprint
   reconciliation, or Machine construction; list Stack choices; synchronize
   one exact bound module; or repair generated projections explicitly. Each
   dispatch is a closed exact argument vector. It never chains proposal and
   installation or Program and Machine work in one call.
3. A simultaneous Blueprint/Program conflict executes nothing until
   `resolveFrom` selects one of the exact choices returned by inspection.
   Supplying that choice in any other state is invalid. A completed project
   returns unchanged without invoking a model or writing.

#### Returns

A [Next project result] containing the inspected workflow, the one executed
transition when present, and the underlying operation result.

### `realizeProject()`

#### Parameters

* a [Machine construction request] object containing:
  * `projectRoot`: the project directory
  * `programPaths`: an optional empty or one-item list containing one
    canonical neutral Program module, defaulting to every currently unbound
    ordinary Program module
  * `write`: optional boolean, defaulting to `false`
  * `abort`: optional boolean, defaulting to `false`
  * `runner`: an optional [Prompt runner] replacing the single Machine builder
  * `onEvent`: an optional progress-event receiver

`write` and `abort` are mutually exclusive and accept no Program operand.
There is no Machine-generation resume request, registered runtime-root
override, phase selector, or durable role session.

#### What it does

1. It resolves the physical Git worktree and freezes the living Blueprint, accepted
   Program receipt and complete Program graph, named semantic defaults, compact
   stack ledger and projection, activated standards-compliant Agent Skills,
   Genesis technology profiles, the selected [Stack substrate selection], its
   current [Substrate manifest] and complete [Substrate inventory], accepted
   Machine bindings, and every Git-visible regular project file. Those exact bytes
   and identities form one immutable Machine input.
2. With no Program operand it selects every unowned ordinary Program module.
   With one operand it selects that eligible unowned module and its required
   unowned provider closure. Existing owned modules and unrelated source remain
   precious; an already-bound request converges unchanged without a model
   call. If the selected strategy discovers only exact legacy auxiliary paths
   that predate substrate authority, Genesis instead creates a zero-model,
   metadata-only ready migration with `selectedModules` empty. It changes no
   implementation byte and must be reviewed and installed normally.
3. An unchanged ready proposal for the exact input is reused with zero model
   turns. Otherwise Genesis creates one disposable private Git worktree and
   starts one `REALIZE_PROJECT` builder. The builder receives the frozen Blueprint,
   selected Program closure, applicable defaults, compact stack facts, skill
   resources, technology profiles, and relevant ownership in a model-visible
   view capped at 48 KiB. The controller separately retains the complete
   receipt, stack projection, knowledge, ownership, and Git-visible source in
   the exact input identity.
   For a fresh project it follows the selected skill and uses the technology's
   normal scaffolder; incrementally it reuses installed substrate.
4. The same builder session may repair deterministic diagnostics for at most
   three turns. The second identical canonical failure stops early. A turn
   returns one small Machine proposal conforming to the internal
   `schemas/realization-proposal.schema.json`: for each selected Program module
   it names only the environment, primary implementation path, and complete
   public surfaces. It does not enumerate auxiliary files or boundary
   evidence; no planner, scaffolder role, binding role, reviewer, or later
   model completes it.
   The built-in `gpt-5.5` high-reasoning runner shares 18 wall-clock minutes
   and 2 MiB of raw JSONL. A repair receives only the remaining built-in
   allowance; exhaustion returns one blocked diagnostic. There is no
   model-started, command/tool, file-change, or tool-result-content quota;
   action counts and deduplicated completed tool-result bytes are informational
   only. A custom runner receives
   the frozen prompt/workspace/schema handoff but owns its time and output
   policy, so Genesis never blocks it for elapsed time or reported byte/action
   observations.
   Strict typed Codex configuration disables every recognized capability for
   Program and all but explicit shell/unified execution for Machine construction. These
   gates are the best supported tool profile; streamed byte limits and
   process-tree cleanup are built-in-runner mechanics and no same-user
   hostile-code boundary is claimed.
5. Genesis inventories the candidate and preserves every model-selected
   primary. It derives transport boundary evidence from exact
   cross-environment Program Uses and one unique provider HTTP surface. Every
   remaining added or changed unowned ordinary implementation path becomes an
   auxiliary of one deterministic selected Program owner: selected `server`,
   then `command-line`, then `build`, then the first Program path in ASCII
   order. Separately, a selected versioned substrate strategy may attest only
   exact shared integration containers, native ledgers, and derived
   projections. Its complete [Substrate transition] must cover exactly the
   observed changed paths in the union of the old and new inventories, retain
   every prior path and kind on additive Machine construction, and preserve the
   strategy-defined existing records or remainder. Every inventoried path must
   be one Git-visible regular file with the frozen hash and mode. A Program
   primary or auxiliary and substrate authority can never claim the same path;
   an ordinary pre-existing unregistered file cannot be adopted as substrate,
   and dirty source cannot be overwritten. Unchanged pre-existing unowned
   paths remain unowned and existing Program ownership is protected. Genesis
   then validates exact
   selected-module coverage, registered environments, unique derived
   ownership, exact Provide coverage, canonical public surfaces, protected
   project authority, candidate file hashes and modes, and the complete
   changed-path set. Before any stack command, a
   Node-package command must have one supported single-token identity, the
   exact matching root `package.json#bin` key, and a JavaScript target owned by
   that Program module; npm scripts are lifecycle conveniences and never
   public command registrations. It then runs the stack's exact Prepare and
   Verify argv, inventories the registered public runtime surfaces, and checks
   that every observed non-native surface is declared by exactly one Program
   owner while every declared surface is reachable. Named defaults are checked
   only for one exact Provide-to-surface binding. Genesis does not interpret
   arbitrary Program prose, invoke public product behavior, or impose a stock
   CRUD/UI workflow; specialized behavior belongs to project tests and the
   selected stack's Verify command. Model prose cannot override an observed
   file, public surface, stack command, or deterministic diagnostic. A failed native command
   returns one bounded, sensitive-value-redacted output tail to the repair turn;
   the builder does not rerun controller verification to rediscover it.
6. A valid ordinary invocation returns one complete diff and stores only the
   ready proposal, input identity, candidate manifest, and installation-plan
   identity. It changes no project file. A blocked or interrupted pre-ready
   attempt is not resumable; the next ordinary invocation starts fresh.
7. `write` invokes no model. It reloads the ready proposal, recomputes the
   current Machine input and exact ordered operations, and refuses changed
   Program, stack, skills, profiles, ownership, source, candidate, or install
   plan. A small project-install journal rolls only a partially applied file
   installation forward.
8. Installation writes selected implementation first, then exact ownership
   manifests and `.genesis/substrate.json`, then the complete Machine-binding
   index. It never installs private proposal evidence. `abort` discards the
   current private proposal and also invokes no model. Every result reports
   model turns, repairs, token usage, model time, deterministic-tool time, and
   whether the first proposal passed.

Correctness is directional: accepted prose and named semantic defaults create
code. The code is correct whenever its observable public behavior satisfies
that authority and its mechanics conform to the independently selected stack.
Its file tree, helpers, algorithms, formatting, and private implementation need
not match any prior or reference implementation.

#### Returns

A [Machine construction result].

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
   line, and `## Components`. With `write` false it reports that candidate without
   changing the project; otherwise it installs the file atomically with normal
   non-executable permissions.
3. It converges when that exact empty ledger already exists. Any other file,
   directory, or symbolic path at `genesis/stack.md` is refused and never
   overwritten. It invokes no AI. The ledger states no product behavior,
   technology choice, capability, or Machine rule, and later mechanical
   composition may add verified components.
4. Its guidance identifies `genesis stack add <piece...>` as the explicit,
   AI-free mechanism for choosing registered pieces. The living Blueprint may state
   technology preferences as part of the product description, but Genesis never
   parses them as stack authority. Stack never copies the product request into
   its ledger.

#### Returns

A [Stack initialization result].

### `listStackPieces()`

#### Parameters

No parameters.

#### What it does

1. It reads every bundled stack piece, including the initial `Node.js stack
   piece`, `MySQL stack piece`, `JSKIT stack piece`, and `JSKIT MySQL stack
   piece`.
2. It validates every piece against the version-two stack-piece Markdown
   contract. In canonical order a piece has Description, Requires, Conflicts,
   optional Capabilities, Execution environments, Environment, Seeding,
   Development, optional Semantic defaults, optional Boundary harness, and
   Commands. A capability is an exact
   `capability:<lowercase-dot-or-hyphen-id>`,
   `platform:<lowercase-dot-or-hyphen-id>`, or
   `technology:<lowercase-dot-or-hyphen-id>` identity with an optional exact
   SemVer version, one per exact bullet:

   ```markdown
   - `platform:web`
   - `platform:browser`
   - `capability:web-application`
   - `technology:nodejs` version `22.14.0`
   ```

   Semantic-default guidance is headed by a known catalog identity;
   boundary-harness guidance is headed by one of `command`, `component`,
   `document`, `library`, `plugin`, or `service`. Those entries use H3 headings in a piece
   and H4 headings beneath their component or Project contribution after
   composition. Guidance explains Machine construction and public
   verification only. It cannot add to, remove, or redefine the behavioral
   assertions owned by `Semantic-default catalog`.
3. It returns each piece's id, description, dependencies, conflicts,
   capabilities, semantic-default guidance identities, boundary-harness kinds,
   and source hash in stable id order. Invalid or duplicate catalog content,
   an unknown semantic-default identity, contradictory capability evidence, or
   malformed harness guidance fails rather than being omitted.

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

1. It validates and deduplicates the requested piece ids. An absent
   `genesis/stack.md` and the exact skeleton produced by `initializeStack()` are
   both treated as the same empty stack, so registered pieces can be composed
   without an AI or a preliminary initialization command. It resolves every
   known piece's complete dependency closure from the built-in catalog.
   Dependencies are ordered before their consumers, lexical order breaks
   independent ties, and missing dependencies, cycles, or conflicts block
   composition with exact diagnostics.
2. For known pieces it performs no AI call. It writes only the compact
   Components ledger: each selected component records its package-owned source,
   manifest hash, requirements, and conflicts. Reusable technology operation
   remains in the component's Agent Skill, and Genesis-specific mapping remains
   in its technology profile; neither is copied into `genesis/stack.md`.
   Existing narrow Project overrides for Capabilities, Execution environments,
   Environment, and Commands are retained. Legacy Provided, copied component
   bodies, product Context, or other prose that cannot be classified safely
   blocks with `STACK_COMPACTION_REQUIRED` and guidance to move application
   meaning into `genesis/blueprint.md`.
3. It validates the compact ledger, resolves every selected registered Agent
   Skill and Genesis technology profile, and creates its schema-version-six
   hydrated [Stack projection], or schema version seven when one component
   selects a versioned substrate strategy. Package-owned component manifests supply
   capabilities, execution environments, commands, semantic-default guidance,
   and boundary-harness guidance without expanding the durable stack. The
   projection freezes exact package versions, paths, content hashes, and the
   complete bounded skill-directory manifest and hash; it stores no instruction
   text or absolute package roots.
4. It atomically installs `genesis/stack.md` with that projection, rechecking
   Git, stack bytes, and selected knowledge before and after promotion. With
   `write` false it reports the same candidate without installation. Repeating
   the same request converges without duplicating components or blocks.
5. If any requested id has no built-in piece, it fails deterministically with
   `STACK_PIECE_UNKNOWN`, leaves the stack untouched, and identifies
   `genesis stack list` as the complete initial-release catalog. Mechanical
   stack composition never escalates into an AI operation implicitly; unknown
   technology is explicitly unsupported.

#### Returns

A [Stack add result].

### `synchronizeFile()`

#### Parameters

* a [Synchronization request] object containing:
  * `base`: an optional explicit Git revision, defaulting to private accepted state and then HEAD
  * `compilationHints`: an optional ordered list of concise, caller-supplied Machine facts about the selected change, defaulting to an empty list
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
   bounded technology context. It uses one Machine-binding resolver for Program,
   primary, and auxiliary inputs. A version-five Machine binding records the
   stable Program path, execution-environment identity, one explicit primary,
   and exact private auxiliaries. Legacy target-bound names remain shorthand
   only when reviewed binding metadata is absent. For any implementation
   input, including a file whose extension cannot be a primary target, it
   performs exact reverse ownership lookup before selecting an installed target
   adapter. An owned auxiliary identifies and refuses in favor of its owner.
   Only a completely unowned import candidate is classified by suffix.

   * A neutral Program input such as `genesis/orders.md` resolves only through
     its committed Machine binding. Missing metadata fails with
     `REALIZATION_MISSING` and guidance to propose the exact module with
     `genesis realize genesis/orders.md`, review it, and install it with
     `genesis realize --write`; Genesis never guesses a target from a neutral
     name.
     A target-bound Program input such as `genesis/src/orders.js.md` uses its
     committed Machine binding when present and otherwise retains its legacy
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
     fails with `UNOWNED_IMPLEMENTATION` and directs the caller to complete
     conversion.
   * Compatibility `import` performs closed single-file boundary analysis but
     cannot create Program. A closed file blocks before AI or writes and directs
     the scope to complete conversion, which alone may establish Blueprint,
     Program, and Machine together. Existing files below the would-be auxiliary
     root, unresolved or
     dynamically selected local dependencies, non-relative dependencies that
     are neither runtime built-ins nor declared packages, imports of another
     module's private auxiliary, and imports of other unowned supported
     implementation fail with `SINGLE_FILE_CONVERSION_REQUIRED`. Imports of an
     established module must name symbols on that module's public Genesis
     surface. The diagnostic lists the evidence and directs the caller to
     conversion. It never silently claims a same-named directory or
     another existing implementation file.

   A missing side of an established pair is created from
   the existing side; a side that existed at the accepted baseline and
   disappeared requires an explicit deletion or rename instead of being
   inferred. A root outside Git fails with `GIT_REPOSITORY_REQUIRED`; any
   symlink in the selected module path fails with `SYMLINKED_PROJECT_PATH`
   before the linked target is read or changed. `projectRoot` may be the
   worktree root or a nested subtree; every Git-tree and checkpoint path is
   prefixed by that subtree's repository-relative path while every reported
   module path remains relative to `projectRoot`.
   After those read-only safety checks, synchronization validates the explicit
   stack supplied by the project. It never asks another model to research or
   rewrite technology. Missing context stops with the exact diagnostic; the
   developer selects a registered component with `genesis stack list` and
   `genesis stack add`, then reruns synchronization.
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
   Machine-only refinement therefore selects `IMPLEMENTATION_TO_PROGRAM`, not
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
   A current schema-version-two accepted Program receipt makes the complete
   Blueprint and its Program authoritative. An implementation-only change is
   therefore exposed as `MACHINE_ASSESSMENT`, with
   `detectedMode: IMPLEMENTATION_TO_PROGRAM`: the Machine may be retained or
   repaired to conform to Program, but new product meaning blocks with
   `BLUEPRINT_UPDATE_REQUIRED` and cannot rewrite either authored layer. When
   both sides changed, the accepted Program wins and is realized into the
   Machine. Stale accepted authority fails with `BLUEPRINT_UPDATE_REQUIRED`;
   reverse synchronization without accepted authority blocks and directs the
   whole application or feature scope to conversion.
4. It reads `Atomic synchronizer prompt`, the selected installed target
   adapter's instructions, and
   `Synchronizer result schema` relative to the installed Genesis package that
   provides this function. These compiler-owned assets never resolve relative
   to the request's `projectRoot`; that root is the unrelated project being
   synchronized and need not contain Genesis prompts or schemas. It assembles
   a closed capsule containing those exact assets, the resolved environment and
   target-adapter identity, complete previous and current
   Program, primary implementation, owned auxiliaries, mechanically extracted
   public source facts, reachable Uses and structured complex types, resolved
   semantic-default references with their transitive canonical assertions,
   subjects, selected fields, overrides, and immutable semantic hashes, retained package
   context including package entrypoints, the parsed Components, Provided,
   source-provenanced Capabilities, selected Execution environment and its
   permitted dependencies, Environment, Seeding, Development, applicable
   Semantic-default Machine guidance, Boundary harness guidance, and
   Commands technology stack, its explicitly
   referenced Context files, the exact caller-supplied compilation hints,
   source and context hashes, runner identity, and exact write paths.
   A compilation hint may identify a generator invocation, generated feature,
   or other already-known Machine evidence; it cannot override Program,
   ownership, stack, path safety, or validation, and it is not copied into
   Program. Context files
   participate in guarded candidate inputs and dependency hashing. The exact
   structured type definitions, resolved catalog entries, included defaults,
   semantic hashes, and applicable stack guidance also participate in the
   dependency hash; an unrelated catalog addition does not. Stack selects
   available Machine mechanisms but creates no implicit Program Uses,
   cannot redefine canonical default behavior, and does not make private
   framework operations part of the public module graph. Installed compiler
   prompts, catalog, and schemas are included in each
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
   being guessed. Compatibility import may analyze a candidate external
   boundary, but it routes the complete scope to conversion before any Atomic
   runner receives a Program-authoring capsule.
   Package boundary evidence expands `*` patterns in manifest targets,
   including targets nested inside conditional export objects.
   Malformed Program, unresolved required Uses or types, and incomplete source
   evidence may block synchronization. Golden-module policy diagnostics such as
   too few production consumers or a test Program module remain deterministic
   `checkProgram()` findings; they do not prevent an otherwise valid individual
   pair from synchronizing while a project graph is still being assembled.
   Ordinary synchronization is structural. It does not manufacture or replace
   an accepted Machine binding, and it does not infer product behavior from
   stack conventions, implementation source, tests, or reference applications.
   Project tests and the selected stack's Verify command own behavioral
   confidence outside this transaction.
5. For a mode requiring translation, it gives the capsule to the supplied
   [Atomic runner]. The complete capsule is written read-only to
   `.genesis/context.json` in the candidate workspace. The default runner's
   controller inventories that complete sparse candidate without following
   symbolic links and appends one bounded UTF-8 snapshot to the trusted prompt.
   The snapshot, capsule, and exact stack Context files are the atomic
   translator's only project evidence. A regular file larger than the finite
   per-file read limit is represented as opaque and preserved; more than 16 MiB
   of readable candidate content fails closed rather than silently omitting
   evidence. The translator never searches a parent or sibling directory,
   unrelated checkout, prior candidate or proof, another Genesis installation,
   host package cache, Git history, or another project's dependency tree. When
   the bounded stack lacks a technology fact that would materially change the
   Machine, it returns `STACK_CONTEXT_INCOMPLETE` and stops without
   installing. The developer may make the fact explicit through the compact
   registered stack before retrying.

   The default runner does not mount the candidate, real project, private Git
   metadata, parent, siblings, package caches, or reference source into the
   model process at all. A probed outer Linux bubblewrap namespace contains
   only the pinned Node/Codex runtime, required TLS and model transport, a
   role-private Codex state directory, a response schema, and one writable
   final-report file in an otherwise empty model workspace. The Codex transport
   credential may be read by Codex itself, but every model-controlled local
   file, shell, process, code, web, browser, app, plugin, skill, image, and
   multi-agent capability is disabled, so neither the model nor a model-created
   process can read that credential. The controller gateway is in-process and
   has no model-visible endpoint or token.

   The model returns a strict envelope containing one [Synchronizer report]
   and an ordered operation list. A complete `write` supplies a canonical
   candidate-relative path, UTF-8 content, and intended executable state; a
   `delete` names one regular file; and an exact `replace` supplies a path,
   non-empty prior text, and replacement text. Replacements apply in list order
   only to an existing readable UTF-8 file, and each prior text must occur
   exactly once in that file's state at that point. Before mutating a file, the
   controller validates every replacement for that file against its prospective
   result. A missing or ambiguous match, a missing or opaque target, or a target
   outside the exact frozen write boundary rejects the operation without
   changing that file. Exact replacement preserves the file's existing mode.

   Before applying any operation, the controller validates the complete list
   for schema, size, canonical paths, reserved controller paths, and the exact
   frozen write boundary. It then applies only authorized regular UTF-8 writes,
   exact replacements, or regular-file deletions without following symbolic
   links. An opaque existing file cannot be changed or deleted. A blocked or
   unchanged report must have no operations. The model cannot directly mutate
   the candidate, and an envelope rejected during whole-list validation applies
   nothing.

   Without a supplied runner, Genesis feeds the prompt through standard input
   and invokes Codex inside that outer namespace with these arguments for the
   first turn:

   * `exec --model gpt-5.6-sol --config model_reasoning_effort="xhigh"`
   * `--config model_reasoning_summary="detailed" --config hide_agent_reasoning=false`
   * `--config web_search="disabled" --config include_apps_instructions=false`
   * `--strict-config --ignore-user-config --ignore-rules --skip-git-repo-check`
   * `--dangerously-bypass-approvals-and-sandbox`
   * one `--disable` pair for every model-controlled capability in the
     controller's finite deny list, including shell, unified execution, Code
     Mode and its host, apps, plugins, skills, web/browser/computer use, images,
     hooks, goals, memories, and multi-agent orchestration
   * `--json --output-schema /response-schema/schema.json`
   * `--output-last-message /workspace/report.json --cd /workspace -`

   It does not use `--ephemeral`. It records the Codex thread identity as soon
   as the thread-start event arrives. A later turn for the same preserved
   candidate uses `exec resume` with the same model, reasoning, safety, schema,
   and output arguments, followed by that exact thread identity and `-`.
   `--dangerously-bypass-approvals-and-sandbox` disables only Codex's inner
   sandbox; it grants no host access because the independently probed outer
   namespace is the evidence boundary. The candidate-private Codex state,
   structured envelopes, controller-operation audits, raw JSON event streams,
   session identity, and accumulated diagnostics remain private while the run
   is unfinished.
   Codex runs as an ordinary child of the current user in its own process group;
   Genesis does not create a privileged guardian, cgroup, durable PID receipt,
   or recoverable execution lease. It imposes no wall-clock limit on a Codex
   turn. It accepts at most 16 MiB across standard output and error. Exceeding
   that bound or receiving `SIGINT`/`SIGTERM` terminates the known child process
   group on a best-effort basis. Cancellation then reports
   `PROCESS_CANCELLED` with the received signal. A nonzero exit or output
   overflow is reported as
   `CODEX_EXEC_FAILED`; when Codex's structured events specifically report that
   its model context window is exhausted, the narrower diagnostic is
   `CODEX_CONTEXT_EXHAUSTED`. A missing or malformed final report is reported
   as `CODEX_RESULT_MISSING` or `CODEX_RESULT_INVALID`. It validates the final
   report and operation envelope with the installed structural schema, then
   validates the nested report with `Synchronizer result schema`. When
   `onEvent` is present, it parses Codex JSON lines and forwards at most 256
   bounded lifecycle and reasoning-summary records in order. The no-tools
   default cannot emit candidate-file or command-completion records. Genesis
   ignores malformed runner noise and never forwards the unvalidated final
   response as progress.

   A supplied runner is trusted in-process replacement code. It retains the
   [Atomic runner] candidate/write contract but does not inherit the default
   no-tools namespace automatically, and it must settle every raw subprocess
   it starts before resolving. Genesis cannot fence a spawn hidden inside an
   arbitrary callback.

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
   not ask that file-level agent to research or edit project-wide context. The
   operation stops without installing source and tells the developer to select
   a registered component with `genesis stack list` and `genesis stack add`,
   then rerun the module against the explicit compact stack.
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
   Machine binding; it participates in the exact surface check in the same way as
   a top-level `value`. This includes a literal `default` provide. An omitted
   JavaScript constructor satisfies a declared
   zero-parameter constructor, and one public object argument may remain one
   named implementation binding rather than being forced into destructuring.
   A Python Machine exposes exactly the Program surface through its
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
   used symbol, the server evidence names the provided symbol, and each Machine
   binding contains that resource. For a path-only transport resource, an
   implementation literal may append a query or fragment while retaining the
   exact reviewed path; those runtime additions do not create a different
   transport resource. Transport, route, serialization, and client-library
   mechanics remain outside Program.
   Consequently, an implementation-first repair to protocol conformance,
   status selection, headers, serialization mechanics, framework integration,
   resource cleanup, measurable design-system conformance such as spacing,
   color, exact dimensions, minimum tap-target size, focus styling, responsive
   layout mechanics, framework-selected accessibility markup, or other Machine
   mechanics leave Program byte-identical when they do not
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
   a resource present in that Machine binding. Framework provider exports then
   remain private Machine mechanics and their call signatures are not
   confused with the public request contract. Without either external binding,
   the ordinary direct-export contract still applies. During conversion, an
   implementation agent may not add same-named exports solely to manufacture a
   service surface that the original Machine already exposed through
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
   occurrence; otherwise the owned Machine binding must select the exact HTTP
   method as its own literal and a non-root, segment-aligned path literal. The
   path may equal the reviewed path shape or supply a contiguous static or
   parameterized prefix or suffix while omitting framework-owned segments;
   placeholder names are immaterial. Thus evidence such as
   `POST /api/books/:recordId/notes` can bind a Machine that separately
   selects `POST`, the framework API prefix, `/books/:recordId`, or `/notes`.
   A matching path without the reviewed method never proves the binding. The
   paired reviewed client/server evidence and symbol identities remain
   mandatory; a bare `/` or arbitrary substring never proves a binding.
   A Program plugin may likewise compose a provided package surface through
   native package metadata rather than importing its exported value directly.
   Genesis accepts that declarative Use only when the plugin's Machine binding names
   one exact non-root package export subpath, the nearest retained
   `package.json` maps that subpath to the provider's primary or owned
   auxiliary, and that Machine exports the requested symbol.
   Conditional and wildcard export targets are resolved mechanically. A bare
   package label, descriptive prose, or an unexported file does not prove this
   binding.
   A Program plugin may also load a Program service through an exact native
   provider entrypoint without importing each public service operation as a
   language symbol. Genesis accepts each such Use only when the plugin
   Machine binding names the service primary exactly and the provider's own
   reviewed Machine binding binds that operation to the stable action, protocol,
   or transport identity stated by the service Program. Loading a provider
   path does not excuse a missing service operation or manufacture a public
   JavaScript export.
   Route composition compares semantic path shapes rather than placeholder
   spelling. A human Program route such as `/books/<created id>`, a router route
   such as `/books/:bookId`, and a brace form such as `/books/{id}` identify the
   same reviewed route shape. Static segments must still match exactly, and a
   specific path is never treated as equivalent to an unrelated parameterized
   route. A relative Machine link such as `./edit` or `../:bookId` is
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
   Machine implementation that is no longer present. Every owned auxiliary
   that still exists remains precious and must survive, but an absent legacy
   auxiliary path does not require a fresh implementation to reproduce that
   private filename. Genesis validates the candidate's actual conventional
   auxiliary tree, every still-present owned auxiliary, and every legacy
   fixed-path auxiliary the candidate actually creates. In every evolutionary
   mode, the established auxiliary inventory remains exact and mandatory.
7. Only structural candidate failures with code `INVALID_IMPLEMENTATION`,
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
   provider's Program, Machine-binding record, primary, and exact auxiliaries, and
   reports the realized target in resolved-reference data. Cross-environment
   validation can therefore prove reviewed transport resources without
   demanding an impossible in-process import or rediscovering ownership from
   filenames.
8. It deterministically prepares the module's committed version-three Machine
   binding in `.genesis/ownership/`, recording the stable Program path,
   resolved environment, explicit primary, and exact private auxiliary files
   retained or created by the candidate while preserving any reviewed
   `external` or `shared` boundary already recorded. A target-bound legacy
   manifest is migrated without changing its primary. During clean
   `CREATE_IMPLEMENTATION`, it replaces absent legacy auxiliary entries with
   the candidate's actual private inventory; it never drops an owned auxiliary
   that still existed when generation began. Evolutionary modes retain the
   established inventory exactly. New private files use the conventional
   auxiliary root; existing evidence-backed framework-fixed private files may
   remain elsewhere and require no additional manifest flag. Unless `write` is
   false, it installs all effective writes, that ownership manifest, the
   module's deterministic City projection, and the deterministic aggregate
   [Machine binding index] as one guarded operation. The aggregate index is
   derived from every current module while replacing only the selected
   module's logical binding record with the accepted candidate. It therefore becomes current in the same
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
10. `NO_CHANGE` invokes no AI and performs deterministic structural
   currentness validation. It
   refreshes a stale module projection, Machine-binding reverse index, or missing
   non-executable ownership manifest, and ensures a Program command is
   executable. Ordinary synchronization cannot erase accepted executable
   binding evidence; missing, downgraded, or exactly rebound executable
   ownership fails closed and requires the explicit rebind workflow.
   Immediately before
   recording accepted state it
   revalidates the lock, Program, primary, auxiliaries, dependencies, stack
   context, ownership, and relevant Git identity against discovery; a
   concurrent change fails without checkpointing the stale snapshot. A dry run
   may generate the same private candidate, but it records no accepted
   checkpoint and removes the completed private
   synchronization run. It produces the complete candidate diff and report,
   including every created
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

1. It resolves `inputPath` through the same Machine-binding-first module resolver as
   synchronization. An auxiliary identifies its owner but cannot itself be
   moved as a module. The destination must be an absent `genesis/...md` Program
   identity other than `stack.md` or `types.md`, and it must not collide with
   another Program, ownership claim, or generated metadata path. A destination
   whose final suffix selects an installed target adapter is target-bound
   shorthand. Any other destination is a neutral Program identity.
2. For a neutral destination, it preserves the exact primary, auxiliaries,
   environment, target adapter, package entries, and implementation imports;
   materializes an explicit schema-version-five Machine binding at the new
   identity; and adds the source module's inferred public Boundary to Program
   when legacy target-bound shorthand was its only declaration. This is the
   deterministic target-bound-to-neutral migration: it changes identity, not
   Machine binding. For a target-bound destination it maps the primary to the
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
   derived Machine-binding reverse index. It creates no Git commit, stages nothing,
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
   established Machine binding's environment, primary, or target adapter.
   Ordinary synchronization never calls it. A new request resolves the
   established module through authoritative ownership, requires a
   schema-version-five Machine binding, validates the requested declared
   environment and installed adapter, and refuses a target claimed by another
   module. A private auxiliary identifies its owner but cannot itself be the
   architectural subject.
2. Without `write`, it creates a durable private run tied to the repository,
   subtree, branch, base, Program, stack, Machine binding, implementation,
   dependencies, native manifests, and externally visible consumers. It copies
   the complete Git-visible source into an isolated repository, replaces only
   that copy's Machine binding with the requested binding, and keeps the previous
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
   the requested Machine binding or provide an equivalent bridge rather than leave
   two unrelated implementations. It then validates the complete Program and
   Machine-binding graph and runs the stack's declared Prepare and Verify commands
   in a disposable copy. Verification is technology-agnostic exact argv
   execution and must exercise the externally retained facade as well as the
   requested primary surface. A target that compiles but cannot satisfy the
   existing public contracts is not a valid rebind.
4. The ready proposal identifies the current and requested Machine bindings,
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
   input, then atomically installs the validated target, exact Machine binding,
   compatibility auxiliaries, and generated projections. A concurrent change,
   failed installation, or failed post-installation Program check restores the
   established project and Machine binding. After success it replaces the module's
   accepted checkpoint with the new binding and leaves the completed evidence
   in private Git metadata. It does not stage, commit, publish, or deploy.
6. It emits ordered planning, compilation, verification, resumption,
   installation, and abort progress through `onEvent`. Progress-handler failure
   stops the operation rather than silently losing the caller's control
   channel.

#### Returns

A [Module rebind result]. A planning invocation returns a validated proposal
with `applied` false; a writing invocation returns that same proposal with the
new Machine binding installed. A blocked or failed invocation preserves the exact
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
   changed path through the shared Machine-binding resolver and exact reverse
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
   refreshes the authoritative Machine-aware project index and appends its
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
does not refresh projections, and records no checkpoint. It also applies the
same accepted Blueprint/Program authority: an implementation-only change is a
pending `MACHINE_ASSESSMENT`, while missing or stale authority for a reverse
change is blocked as `BLUEPRINT_UPDATE_REQUIRED`. In either case
`detectedMode` preserves the ordinary change direction.

#### Returns

A [Status result] with `reconciled` true exactly when the selected mode is
`NO_CHANGE`.

### `convertProject()`

#### Parameters

* a [Conversion request] object containing:
  * `abort`: whether to discard an untouched unfinished conversion, defaulting to false
  * `compilationHints`: an optional ordered list of concise caller-supplied Machine facts about the selected native change, defaulting to an empty list
  * `onEvent`: an optional operation receiving ordered progress records
  * `paths`: an optional list of project-relative directory adoption scopes or sparse file anchors, defaulting to the whole project
  * `projectRoot`: the explicit project root inside a Git worktree
  * `resume`: whether to resume and install the unfinished reviewed plan, defaulting to false
  * `runner`: an optional [Atomic runner], defaulting to the isolated Codex runner
  * `write`: whether to apply the reviewed plan, defaulting to false

#### What it does

1. It reads and validates the explicit compact registered stack before
   semantic planning. It performs no model-driven technology research. If the
   selected components or project-only machine facts are
   insufficient, conversion stops before its planner runs and directs the
   developer to `genesis stack list` and `genesis stack add`.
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
   modules. It separately records every Program without an accepted Machine
   binding, including its exact source hash, validity, Boundary, complete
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
   bounded Machine fact that cannot be recovered mechanically. They are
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
   decisions. New proposals use schema version four. The isolated planner must
   return one complete canonical Blueprint for the current application together
   with the complete proposed Program and Machine bindings. The Blueprint is
   high-level product authority, not a summary of only the selected modules. It
   must also account exactly once for every selected adapter-recognized source file,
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
   and does not silently preserve Machine code that has no observable use.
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
   Missing or contradictory technology context blocks the proposal without
   modifying `genesis/stack.md`. The developer explicitly selects a registered
   component with `genesis stack list` and `genesis stack add`, then starts a
   fresh conversion plan.
   It may recognize a source root with no production importer as an
   independently invoked tool or framework boundary only when stack, manifest,
   command, or framework evidence establishes that role. Every proposed
   external module and every symbol it exposes records structured evidence
   naming the evidence kind and exact source path, exact Machine resource,
   or explicit reviewed decision. A planned dependency across environments
   joined by `transport` records paired `transport-client` and
   `transport-server` evidence with one exact resource identity and the
   corresponding used and provided symbols. This evidence proves the
   Machine binding but does not place the transport mechanism into Program.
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
   candidate evidence remains private Machine mechanics and is not copied
   into Program merely to satisfy the language export table. The narrow
   stack-approved generated structured-value bundle remains identity-mapped to
   all of its declared exports even when each value individually has only one
   of the module's two direct Program consumers.
   When a shared Vue primary provides its one meaningfully named Program
   component, a direct source-graph import of that primary's JavaScript
   `default` export counts as consumption of the named component. Genesis never
   requires the Program symbol itself to be named `default`; the adapter maps
   the Machine binding's default-import spelling to the component identity before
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
   public use. The accepted Machine binding records the exact decision. Every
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
   Machine binding's filename: a later rebind may change the primary path,
   extension, language, launcher, or native packaging without changing what
   the command means. Program drafting uses the exact identity accepted in the
   proposal, while the Machine-binding metadata and native manifests retain the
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
   through the current Machine-binding machinery. It emits only schema version
   four.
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
   installs a schema-version-five Machine binding containing its neutral Program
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
   Candidate validation uses the proposal's complete set of Machine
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
   or built document. Every such Machine relationship requires matching Program and
   implementation evidence rather than name similarity.
   Implementation alignment therefore does not manufacture a source-language
   import for every Program Use. An HTML document has no JavaScript export to
   bind: when Program names the document semantically and owned implementation
   loads or serves its exact filename or built path, the deterministic linker
   accepts that built-document relationship. The alignment agent preserves it
   and never invents an HTML loader, wrapper, or unsupported import.
   When a Program Use resolves to a neutral provider, validation obtains that
   provider's primary and auxiliaries from the accepted Machine-binding index; it
   never falls back to deriving a target path from the neutral Markdown
   filename. This includes direct imports and forwarding exports across two
   neutral modules.
   If the complete closing Program check exposes a missing or undeclared
   execution-environment relationship, Genesis stops with the exact diagnostic
   and leaves the conversion candidate unchanged. The developer must select a
   registered component or correct the Program explicitly before starting a
   fresh attempt. Genesis never treats a missing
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
   refreshes the journal's exact expected input states. Genesis then installs
   the proposal's complete `genesis/blueprint.md` and schema-version-two accepted
   Program receipt as one guarded authority action. It accepts neither artifact
   without a non-empty complete Program, and re-reads the receipt to prove that
   Blueprint, Program, and semantic-default catalog are current before
   verification.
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
   falsely names framework discovery or another Machine mechanism as a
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
   If an action reports missing stack context, conversion stops without
   changing either stack or reviewed architecture.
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
missing technology context stops with the exact missing fact without changing
Program, implementation, or stack; the developer may update the explicit stack
and create a fresh plan;
invalid ownership, stale review state, unsafe candidates, verification
failures, and incomplete convergence fail with stable diagnostic evidence.

### `checkProgram()`

#### Parameters

* a [Program check request] object containing:
  * `projectRoot`: the explicit root whose `genesis/` tree is checked
  * `realized`: optional boolean, defaulting to `false`, that requires complete
    valid Machine state for the whole public project when true
  * `write`: optional boolean, defaulting to `false`, that explicitly repairs
    deterministic projections and indexes after validation

#### What it does

1. It finds Program Markdown below `genesis/` in stable path order without AI.
   One central reserved-path catalog excludes `genesis/blueprint.md` and
   `genesis/stack.md` from Program discovery and reserves the dedicated
   `genesis/types.md` role. Graph discovery, planning, conversion, lifecycle
   operations, ownership, and orphan-projection cleanup use that same catalog,
   so no ordinary module can be created at a reserved path.
2. It validates Program structure, Boundary, Uses, Provides, structured type
   Fields, shared type references, duplicate identities, dependency edges, and
   public-symbol rules that are mechanically provable from Program alone.
   Commands, services,
   public documents, and externally loaded plugins are semantic entry
   boundaries. A component is an entry boundary when its Program states its
   public browser address. A library without enough production Program
   consumers must use its parsed `External consumers:` declaration to state a
   genuine external consumer boundary rather than rely on a future package or
   ownership binding. An unresolved project Use receives
   `UNRESOLVED_PROGRAM_USE`; an implicit type absent from `genesis/types.md`
   receives `UNRESOLVED_PROGRAM_TYPE`.
3. It loads `Semantic-default catalog` and validates it against
   `Semantic-default catalog schema` before resolving any default reference.
   Catalog identities are immutable meanings: includes must exist and form an
   acyclic closure, applicability, field selection, navigation, override slots,
   and behavioral assertions contribute to each identity's canonical semantic
   hash, and changing those facts requires a new versioned identity. It resolves
   each Program reference by exact identity, semantic-type subject, containing
   Provide and Boundary kind. It rejects an unknown, malformed, duplicated,
   exclusive-group-ambiguous, inapplicable, or invalidly overridden reference.
   A default requiring structured fields cannot infer them from prose or native
   schema. Edit defaults select declared editable fields except identity,
   generated, and read-only fields; create defaults select declared editable
   non-generated fields. List and detail defaults expose only declared semantic
   fields, never inferred database columns. A destructive-confirmation default
   preserves the subject on cancellation and performs the confirmed action
   once. Included pending, validation, and recoverable-error presentation
   behavior is transitive. The initial catalog therefore contains the distinct
   versioned identities `form.create@1`, `form.edit@1`, `page.list@1`,
   `page.detail@1`, `confirmation.destructive@1`,
   `presentation.pending@1`, `presentation.validation@1`, and
   `presentation.recoverable-error@1`. A
   catalog navigation convention uses a unique matching Used public Provide or
   no convention when none exists; multiple matches require an exact override.
   Names, file proximity, routes, database columns, implementation, and stack
   prose never supply missing semantic facts. Defaults do not imply persistence,
   authentication, tenancy, routes, layout, or any other behavior not declared
   by Program or the catalog.
4. When `genesis/stack.md` exists, it validates the stack without treating it
   as a Program module or City provider. A missing stack is valid for a
   Program-only project, and the exact empty skeleton is valid zero-authority
   input. It validates supported legacy and composed forms, component
   provenance and dependency order, source-provenanced Capabilities, execution
   environments, dependency directions, canonical Context entries, Semantic
   defaults guidance, Boundary harness guidance, and Commands. Guidance may
   explain native Machine behavior or boundary observation of a known default; an
   unknown identity or malformed guidance block is invalid, while its prose is
   never read as product-semantic authority. Its deterministic projection is a
   byte-stable schema-version-six [Stack projection] for a compact ledger,
   or schema version seven when the stack selects one [Stack substrate
   selection], freezing exact selected skill-directory, technology-profile,
   and substrate-strategy identities without runtime Environment values,
   Context contents, or instructions. A substrate strategy identity is
   versioned and its version must change whenever its inventory or transition
   semantics change.
   Schema version five remains readable only for legacy expanded stacks. A
   malformed existing stack remains invalid.
5. When `.genesis/program.json` exists, it validates it against `Accepted
   Program receipt schema`. The optional receipt records its schema version,
   Program-language version, default-catalog version, accepted Blueprint and Program
   content hashes, and referenced default identities and semantic hashes. It
   never supplies Program behavior, default behavior, types, or stack authority,
   and its absence is valid for a hand-authored or cloned project. A malformed
   receipt is invalid operational metadata. Changed Program bytes produce
   `program-stale` status without invalidating current Program; changed or
   absent Blueprint bytes produce `blueprint-stale`. Combined changes produce
   `program-and-blueprint-stale`. A catalog semantic hash different
   for the same versioned identity produces
   `SEMANTIC_DEFAULT_CATALOG_MISMATCH`; adding an unrelated catalog identity
   does not stale a receipt. Checking never creates, updates, or repairs a
   receipt.
6. It inspects ownership manifests that exist under `.genesis/ownership/`.
   Target-bound modules may retain the compatible mechanical shorthand;
   neutral modules require an explicit environment and primary. Version-five
   bindings retain one selective semantic input revision derived from the
   module, its transitive Program dependencies, referenced assets and types,
   resolved defaults, and relevant Stack authority, plus the exact content hash
   and mode of every exclusively Program-owned Machine file. Version-one
   through version-four bindings remain readable but are reported unproven
   until an explicit verified synchronization upgrades them. It reports
   malformed manifests, missing or symbolic owned files,
   unavailable target adapters, conflicting primaries, undeclared
   environments, and multiple ownership claims. A neutral module with no
   manifest is listed in `unboundModules`; any missing required Machine-binding
   metadata makes `machine` incomplete without making valid Program invalid.
   A missing binding is incomplete, an input-revision mismatch is outdated, an
   owned-file hash or mode mismatch is modified, matching v5 evidence is
   current, and legacy evidence is unproven. Shared substrate files are
   inspected separately and never enter a module binding.
7. For bound modules it checks cross-environment Uses against stack dependency
   directions and reviewed transport evidence. An impossible direct
   interaction receives `IMPOSSIBLE_ENVIRONMENT_DEPENDENCY`; missing or
   mismatched evidence receives `TRANSPORT_BINDING_MISSING`. Missing stack or
   bindings do not invent an environment while checking Program-only state.
8. It builds production and test consumer sets separately. Program tests are
   forbidden and never justify production Program symbols. Semantic entry
   boundaries may be supplemented by proven package, framework, route,
   document, component, and ownership evidence in a realized project. It
   attaches consumer and entry-boundary data to projected Provides for the
   City without interpreting implementation structure.
9. Its projection path removes the leading `genesis/`, prefixes
   `.genesis/index/`, and appends `.json`. It creates no projection for Blueprint or
   stack. An unbound ordinary neutral module's schema-version-four projection
   retains `targetFile`, `targetAdapter`, and `environment` with null values.
   A normal check reports whether byte-stable projections and the aggregate
   binding index are current. With explicit `write`, Genesis writes or removes
   them only after validation, refuses symbolic projection paths, and never lets
   an AI write `.genesis/index/`.
10. It derives ordered Blueprint, Program, and Machine layer status, ordered
    remaining steps, one structured `genesis next` action when work can proceed,
    and two explicit choices only for a simultaneous authority conflict. Ready,
    stale, generating, and partially installed proposal or conversion state is
    inspected without creating directories or locks. Generated-state repair is
    ordered before Machine construction or synchronization.
11. With `realized` true, every non-type Program module in the whole public
    project must have a current proven Machine binding, a usable target adapter,
    and all declared implementation files, and the derived workflow must be
    complete. There is no public module-scoped strict check.

#### Returns

A [Program check result]. A normal check succeeds when Program and every
present stack or Machine-binding artifact are valid even when Machine is
incomplete. A strict realized check fails until the entire Machine is complete.
Checking is read-only unless `write` is explicitly true. Generated-state repair
never changes Program, implementation, package data, tests, or accepted
synchronization state and never invokes AI.
