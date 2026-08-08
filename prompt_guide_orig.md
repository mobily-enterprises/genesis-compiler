  Genesis does not have one giant prompt. It assembles several narrowly scoped AI calls from:

  installed Genesis policy
  + command-specific instructions
  + optional target-adapter instructions
  + mechanically generated constraints
  + stack.md context
  + Program/source/baseline evidence
  + retry diagnostics

  Each call works in an isolated candidate, returns a structured report, and is followed by deterministic validation.

  The most important correction is:

  > stack.md decides the project’s technology and realization context, but it does not decide the compiler protocol.

  Program decides behavior. Realization metadata decides which files implement it. The selected target adapter decides
  language-specific rules. Genesis code decides modes, write boundaries, retries, and acceptance.

  ———

  # 1. Three different things are called “prompts”

  ## A. Public prompts for other AIs

  These are printed for a developer-facing AI:

  genesis author-prompt
  genesis agent-prompt

  They do not invoke Codex.

  - /home/merc/Development/current/genesis/prompts/program-author.txt:1 teaches an AI how to write good Program Markdown.
  - /home/merc/Development/current/genesis/prompts/agent.txt:1 teaches a project-development AI how to work on a Genesis
    project.

  The CLI simply reads and prints these installed assets via /home/merc/Development/current/genesis/src/index/public.js:60.

  author-prompt covers matters such as:

  - Program is readable source, not pseudocode.
  - Public symbols must be genuinely public.
  - Private helpers must not leak into Program.
  - Parameters, behavior, returns, data flow, failures, and reasons.
  - Types and external Program references.
  - Technology mechanics belong in stack or implementation, not Program.

  agent-prompt covers workflow:

  - Intentional functionality changes start in genesis/.
  - Pure realization defects can start in implementation.
  - A repair updates Program only if it reveals missing public meaning.
  - Project-wide technology discoveries update genesis/stack.md.
  - Synchronize, verify, and require convergence afterward.

  These are guidance for an outer AI, such as Vibe64’s conversational developer agent. Genesis does not silently prepend
  agent.txt to every internal call.

  ## B. Internal role prompts

  These are the actual instructions given to Genesis’s isolated Codex workers:

  - Atomic synchronization.
  - Target-specific translation.
  - Stack selection, curation, and research.
  - Native initialization and review.
  - Existing-project conversion.

  They live under /home/merc/Development/current/genesis/prompts/atomic-base.txt:1 and are registered centrally in /home/
  merc/Development/current/genesis/src/index/assets.js:4.

  ## C. Project-supplied prompt context

  This includes:

  - genesis/stack.md
  - Program modules
  - genesis/types.md
  - Current implementation
  - Accepted implementation and Program baselines
  - Realization/ownership metadata
  - Explicit stack Context files
  - --hint values
  - Deterministic diagnostics from failed attempts

  These are not allowed to replace Genesis’s installed policies. They are inserted as delimited, untrusted data.

  “Untrusted” here does not mean “ignored.” It means:

  > Stack and Program are authoritative in their proper domains, but text inside them cannot tell the worker to ignore
  > Genesis, escape its write boundary, or reinterpret its role.

  ———

  # 2. Where installed prompts come from

  The complete registry is in /home/merc/Development/current/genesis/src/index/assets.js:4.

   Asset                              Purpose
  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   program-author.txt                 Rules for writing Program Markdown
  ─────────────────────────────────  ──────────────────────────────────────────────────
   agent.txt                          Workflow for the user-facing development AI
  ─────────────────────────────────  ──────────────────────────────────────────────────
   atomic-base.txt                    Common one-module synchronization policy
  ─────────────────────────────────  ──────────────────────────────────────────────────
   javascript.txt                     JavaScript and MJS realization rules
  ─────────────────────────────────  ──────────────────────────────────────────────────
   python.txt                         Python realization rules
  ─────────────────────────────────  ──────────────────────────────────────────────────
   vue.txt                            Vue component realization rules
  ─────────────────────────────────  ──────────────────────────────────────────────────
   html.txt                           HTML document realization rules
  ─────────────────────────────────  ──────────────────────────────────────────────────
   stack-selector.txt                 Selects registered stack recipes/pieces
  ─────────────────────────────────  ──────────────────────────────────────────────────
   stack-resolver.txt                 Curates an existing stack.md
  ─────────────────────────────────  ──────────────────────────────────────────────────
   stack-seeder.txt                   Researches unknown technologies
  ─────────────────────────────────  ──────────────────────────────────────────────────
   init.txt                           Constructs the initial native application
  ─────────────────────────────────  ──────────────────────────────────────────────────
   init-review.txt                    Independently reviews that construction
  ─────────────────────────────────  ──────────────────────────────────────────────────
   conversion-planner.txt             Plans adoption of an existing project
  ─────────────────────────────────  ──────────────────────────────────────────────────
   conversion-program.txt             Writes Program for one reviewed module
  ─────────────────────────────────  ──────────────────────────────────────────────────
   conversion-implementation.txt      Aligns existing implementation with that Program
  ─────────────────────────────────  ──────────────────────────────────────────────────
   synchronizer-result.schema.json    Required result format for Codex calls

  The package resolves them relative to its own installation, not the project being compiled. A project cannot place its
  own prompts/atomic-base.txt and shadow Genesis’s compiler policy.

  They are published as part of the npm package in /home/merc/Development/current/genesis/package.json:19.

  Genesis’s own Program explicitly treats these prompt files as retained compiler inputs in /home/merc/Development/current/
  genesis/genesis/library.md:9. They are not independent callable Program modules.

  ———

  # 3. Exactly what stack.md controls

  stack.md supplies the durable realization context:

  - The requested application.
  - Selected runtimes and execution environments.
  - Frameworks and libraries.
  - Package and native-tool workflows.
  - Environment variable names and meanings.
  - Native scaffolding instructions.
  - Project structure and ownership guidance.
  - Prepare, Develop, and Verify commands.
  - References to exact retained manuals or local guidance.
  - Technology-specific conventions discovered over time.

  In a composed stack, the important sections are approximately:

  # Stack

  ## Components

  ## Provided

  ## Execution environments

  ## Environment

  ## Seeding

  ## Development

  ## Commands

  ## Context

  Its domains are:

  - Provided: user requirements and constraints.
  - Execution environments: browser, server, command, worker, and relationships between them.
  - Environment: named runtime inputs, never copied secrets.
  - Seeding: how to create the native project using actual framework tooling.
  - Development: durable rules for maintaining and structuring the implementation.
  - Commands: literal preparation, development, and verification commands.
  - Context: exact retained documentation files.

  ## What stack does not control

  It does not define:

  - Program Markdown grammar.
  - Which public symbols Program provides.
  - The synchronization mode.
  - Which paths an atomic worker may edit.
  - The result JSON schema.
  - Retry policy.
  - Git/checkpoint semantics.
  - JavaScript, Python, Vue, or HTML invariants.
  - Whether a candidate is mechanically acceptable.

  Those are Genesis compiler responsibilities.

  ———

  # 4. How stack pieces become stack.md

  Built-in stack pieces live in:

  stacks/pieces/nodejs.md
  stacks/pieces/mysql.md
  stacks/pieces/jskit.md
  stacks/pieces/jskit-mysql.md

  A piece has metadata such as:

  - ID
  - Description
  - Requirements
  - Conflicts
  - Environment contribution
  - Seeding contribution
  - Development contribution
  - Commands contribution

  The piece contract is parsed by /home/merc/Development/current/genesis/src/index/stack-piece.js:10.

  When you run:

  genesis stack add jskit-mysql

  no AI composes Markdown. Genesis:

  1. Resolves dependencies.
  2. Detects conflicts and cycles.
  3. Sorts pieces deterministically.
  4. Adds each piece’s contributions into the corresponding stack.md sections.
  5. Records component identity, source, and original seed hash.

  That deterministic composition lives in /home/merc/Development/current/genesis/src/index/stack-composition.js:14.

  This matters because the project’s stack may evolve later, but Genesis still knows which components seeded it.

  ———

  # 5. Stack selection: mechanical first, AI second

  Given a minimal stack such as:

  # Stack

  ## Provided

  Make a web app.

  Genesis first attempts deterministic matching.

  The registered default is currently:

  web-application → jskit-mysql

  See /home/merc/Development/current/genesis/src/index/stack-recipes.js:1.

  Recognized names such as Node.js, JSKIT, Vue, and MySQL can also be selected mechanically.

  Only when deterministic matching is insufficient does Genesis invoke /home/merc/Development/current/genesis/prompts/
  stack-selector.txt:1.

  That worker receives:

  {
    "task": "select-technology-stack",
    "provided": "...",
    "registeredRecipes": ["..."],
    "registeredPieces": [
      {
        "id": "...",
        "description": "...",
        "requires": [],
        "conflicts": []
      }
    ]
  }

  The generated selector prompt is assembled in /home/merc/Development/current/genesis/src/index/stack-intent.js:159.

  The selector has an intentionally tiny job. It writes only:

  {
    "schemaVersion": 1,
    "recipe": "web-application",
    "pieces": [],
    "unknown": [],
    "reason": "..."
  }

  It does not research frameworks or write stack.md.

  After selection:

  - Known pieces are composed mechanically.
  - Unknown technologies trigger the durable stack-seeding workflow.

  ———

  # 6. Stack curation versus stack seeding

  These are distinct prompts.

  ## genesis stack resolve

  For an already composed stack, Genesis uses /home/merc/Development/current/genesis/prompts/stack-resolver.txt:1.

  Its assembled prompt is roughly:

  installed stack-resolver.txt

  optional trusted retry diagnostics

  BEGIN UNTRUSTED STACK-RESOLUTION CONTEXT
  {
    operation,
    reasons,
    inputHash,
    installed target extensions,
    current structured stack,
    supplied stack Context files
  }
  END UNTRUSTED STACK-RESOLUTION CONTEXT

  The builder is in /home/merc/Development/current/genesis/src/index/stack-resolution.js:347.

  The curator may update only genesis/stack.md. It must preserve:

  - User-owned Provided.
  - Component provenance.
  - Existing Project Environment and Context entries.
  - Facts not invalidated by new evidence.

  It has a bounded documentation-discovery budget. Its purpose is durable correction and clarification, not application
  implementation.

  ## genesis seed-stack

  This uses /home/merc/Development/current/genesis/prompts/stack-seeder.txt:1.

  Its prompt contains:

  {
    "task": "seed-technology-stack",
    "requestedPieces": [],
    "unknownPieces": [],
    "supportedTargetExtensions": [],
    "currentStack": {}
  }

  The builder is /home/merc/Development/current/genesis/src/index/stack-seed.js:197.

  Unlike the selector, the seeder may:

  - Browse authoritative documentation.
  - Inspect installed tool help.
  - Install disposable dependencies.
  - Run native generators in a disposable lab.
  - Improve stack.md.
  - Propose a reusable stack piece.

  Its candidate, research evidence, diagnostics, and Codex session are durable and resumable.

  ———

  # 7. How stack context is filtered for one module

  Atomic compilation does not necessarily receive the entire global stack.

  A realization identifies an execution environment, such as:

  browser
  server
  command
  worker

  Genesis then selects:

  1. That execution environment.
  2. Its declared environment dependencies.
  3. The stack components assigned to those environments.
  4. The transitive dependencies of those components.
  5. Project-wide blocks.
  6. Relevant exact Context files.

  This happens in /home/merc/Development/current/genesis/src/index/stack.js:358.

  Therefore:

  - A browser Vue component can receive browser and shared-contract guidance.
  - A server Python module can receive server/database guidance.
  - It does not need unrelated browser scaffolding instructions.

  The result includes hashes for:

  - Complete stack.md
  - Referenced Context files
  - The particular applicable subset

  That makes context changes detectable without treating every stack change as relevant to every module.

  ———

  # 8. .genesis/stack.json is not another prompt source

  stack.md is authoritative. .genesis/stack.json is a deterministic projection.

  It contains things such as:

  - Stack source hash.
  - Provided hash.
  - Parsed command argv.
  - Execution environments.
  - Component identities and provenance.
  - Source-line locations.

  It is built in /home/merc/Development/current/genesis/src/index/stack.js:418.

  It does not duplicate:

  - Secret environment values.
  - Full Context file contents.
  - A second editable copy of stack semantics.

  It exists so tools can quickly inspect the stack without interpreting Markdown repeatedly.

  ———

  # 9. Atomic synchronization prompt generation

  This is the central sync, compile, and import pipeline.

  ## First, code selects the mode

  Codex does not decide whether Program or implementation changed.

  Genesis mechanically selects one of:

  - CREATE_PROGRAM
  - CREATE_IMPLEMENTATION
  - PROGRAM_TO_IMPLEMENTATION
  - IMPLEMENTATION_TO_PROGRAM
  - RECONCILE_BOTH
  - NO_CHANGE

  It uses:

  - Missing/present state.
  - Current Program and implementation.
  - Accepted checkpoint.
  - Git evidence.
  - Dependency changes.
  - Ownership and realization metadata.

  If the mode is NO_CHANGE, no Codex call is needed.

  ## Then Genesis builds the complete context capsule

  The capsule includes:

  - Selected mode.
  - Program and implementation paths.
  - Target adapter and execution environment.
  - Exact write boundary.
  - Previous accepted Program.
  - Previous accepted implementation and auxiliaries.
  - Current Program.
  - Current implementation and auxiliaries.
  - Parsed Program structure.
  - Extracted implementation exports and source facts.
  - Reachable Program dependencies.
  - Exact external bindings.
  - Shared types.
  - Applicable stack context.
  - Referenced stack Context files.
  - Retained package metadata.
  - Ordered --hint values.
  - Prompt and schema hashes.

  The complete capsule is written to the isolated candidate as:

  .genesis/context.json

  It is read-only to the worker.

  ## Then the textual prompt is assembled

  The exact formula in /home/merc/Development/current/genesis/src/index/context.js:677 is:

  atomic-base.txt
  + selected target-adapter prompt
  + generated RUN PARAMETERS
  + optional trusted retry diagnostics
  + compact trusted capsule manifest
  + optional rejected-candidate inventory

  The compact manifest points the worker to .genesis/context.json; Genesis deliberately avoids duplicating all source text
  in both places.

  ### Example: JavaScript module

  For a JavaScript realization, the worker receives:

  prompts/atomic-base.txt
  prompts/javascript.txt

  RUN PARAMETERS

  Selected mode: PROGRAM_TO_IMPLEMENTATION

  Allowed output paths:
  - src/orders.js
  - ...

  Allowed private auxiliary roots:
  - src/orders/

  BEGIN TRUSTED GENESIS CAPSULE ROUTING MANIFEST
  {
    "mode": "PROGRAM_TO_IMPLEMENTATION",
    "target": ...,
    "contextFile": {
      "path": ".genesis/context.json",
      "capsuleHash": "...",
      "instruction": "Read the complete capsule..."
    },
    "publicSurface": ...,
    "technologyStack": ...,
    "dependencyHash": "...",
    "contextHash": "..."
  }
  END TRUSTED GENESIS CAPSULE ROUTING MANIFEST

  The model then reads the full capsule and candidate files.

  ———

  # 10. What the atomic base prompt contributes

  /home/merc/Development/current/genesis/prompts/atomic-base.txt:1 supplies rules shared by every target:

  - Program and implementation are both precious.
  - Authority split between Program, stack, and implementation.
  - Canonical Program syntax.
  - Public-symbol and private-helper boundaries.
  - Uses and types semantics.
  - Mode-specific behavior.
  - Preservation requirements.
  - Exact allowed writes.
  - No unrelated source or documentation discovery.
  - How to report insufficient stack context.
  - Complete coverage, not “fix the first mismatch and stop.”

  It is intentionally technology-independent.

  ———

  # 11. What target prompts contribute

  Target selection comes from the established realization. For compatible shorthand, the filename also implies it:

  genesis/foo.js.md   → JavaScript adapter
  genesis/foo.py.md   → Python adapter
  genesis/Foo.vue.md  → Vue adapter
  genesis/index.html.md → HTML adapter

  The installed adapter registry is /home/merc/Development/current/genesis/src/index/target-adapters.js:5.

  The adapter adds target-specific invariants:

  - /home/merc/Development/current/genesis/prompts/javascript.txt:1: ESM/CommonJS preservation, exports, commands, argument
    grouping, forwarded exports, private auxiliaries.

  - /home/merc/Development/current/genesis/prompts/python.txt:1: Python package layout, __all__, command behavior, public
    surface and argument grouping.

  - /home/merc/Development/current/genesis/prompts/vue.txt:1: props, events, slots, template, style, accessibility, custom
    blocks.

  - /home/merc/Development/current/genesis/prompts/html.txt:1: document boundary, forms, navigation, DOM, accessibility and
    retained presentation details.

  The stack says which framework and ecosystem are appropriate. The target prompt says how Genesis must correctly realize a
  Program module in that file kind.

  ———

  # 12. What --hint does

  A repeated option such as:

  genesis sync genesis/orders.md \
    --hint "This follows the CRUD generated in the previous command"

  does not append unrestricted instructions above the compiler policy.

  Hints are recorded as ordered realization evidence in the context capsule. They can help explain:

  - Recent native generator activity.
  - Which generated family a file belongs to.
  - A known framework convention.
  - Why a particular implementation change occurred.

  They cannot expand the write boundary, invent Program behavior, or override the stack.

  Rebind also creates internal compilation hints explaining the requested new binding and compatibility obligations.

  ———

  # 13. Retries and diagnostic prompts

  A failed candidate is normally not discarded.

  Genesis:

  1. Preserves the candidate workspace.
  2. Converts deterministic validation failures into structured diagnostics.
  3. Reuses the same Codex session where possible.
  4. Adds a trusted retry section to the next prompt.
  5. Includes an inventory of the candidate files already present.
  6. Tells Codex to repair in place and re-audit the complete module.

  For atomic synchronization, this loop is in /home/merc/Development/current/genesis/src/index/sync.js:1276.

  There are up to three validation attempts per run. If the Codex session exhausts its context, Genesis can start a fresh
  session while keeping the same candidate files and diagnostics.

  This means “new session” does not necessarily mean “lost work.”

  ———

  # 14. Initialization uses a chain of prompts

  genesis init is not one generation call.

  Its pipeline is:

  Resolve stack intent
      ↓
  Construct native application
      ↓
  Run stack Prepare/Verify commands
      ↓
  Independent conformance review
      ↓
  Plan conversion into Genesis modules
      ↓
  Draft Program modules
      ↓
  Align implementation and ownership
      ↓
  Check, verify, checkpoint

  ## Native constructor

  /home/merc/Development/current/genesis/prompts/init.txt:1 receives:

  - Complete applicable stack.
  - Provided.
  - Execution environments.
  - Environment declarations.
  - Seeding and development guidance.
  - Context files.
  - Installed target-adapter capabilities.
  - Trusted retry diagnostics.

  Its builder is /home/merc/Development/current/genesis/src/index/initialization-construction.js:38.

  The constructor may use:

  - Shell commands.
  - Package managers.
  - Network access.
  - Authoritative documentation.
  - Native framework generators.

  It first creates the real native project. It does not pretend that Genesis knows every framework’s scaffolding
  internally.

  ## Independent initialization reviewer

  A separate Codex invocation uses /home/merc/Development/current/genesis/prompts/init-review.txt:1.

  It receives:

  - Stack context.
  - Construction report.
  - Mechanical verification results.
  - Candidate file inventory.
  - Construction artifacts.

  It may inspect and research but has no permitted writes. Genesis rejects the review if the reviewer changes a file.

  ## Assimilation

  After native construction passes, Genesis runs the existing-project conversion pipeline. Thus initial Program modules are
  derived from an actual working native application, rather than asking one prompt to simultaneously invent architecture,
  scaffold files, write Program, and prove conformance.

  ———

  # 15. Existing-project conversion uses three prompt roles

  ## A. Conversion planner

  /home/merc/Development/current/genesis/prompts/conversion-planner.txt:1 receives deterministic discovery containing:

  - Selected scopes and sparse file anchors.
  - --hint values.
  - Full stack context.
  - Working-tree changes.
  - Supported and retained files.
  - Source dependency graph.
  - Required external boundaries.
  - Existing Genesis ownership.
  - Deterministic actions already known.

  The prompt is assembled in /home/merc/Development/current/genesis/src/index/conversion-plan.js:1668.

  The planner writes only:

  .genesis/conversion-proposal.json

  It proposes:

  - Minimum public modules.
  - Public symbols.
  - Primary implementations.
  - Private auxiliary ownership.
  - Relocations.
  - Test migrations.
  - Retained/final artifacts.
  - Blocking ambiguities.

  Genesis mechanically validates the proposal. It does not trust the planner’s architecture merely because its JSON parses.

  ## B. Program drafting

  For every approved module, Genesis combines:

  conversion-program.txt
  + program-author.txt
  + reviewed module capsule
  + current candidate files
  + optional retry diagnostics

  This pass writes the Program module and, where authorized, shared types.

  It cannot reconsider the reviewed architecture or edit implementation.

  ## C. Implementation alignment

  The second pass uses:

  conversion-implementation.txt
  + reviewed module capsule
  + current candidate files
  + optional retry diagnostics

  It aligns source layout, exports, imports, ownership, and tests with the already fixed Program graph.

  It should preserve existing working implementation wherever compatible.

  The generic conversion prompt builder is visible in /home/merc/Development/current/genesis/src/index/conversion-
  apply.js:724.

  ———

  # 16. Rebind does not have a completely separate translator prompt

  For:

  genesis rebind genesis/catalog.md \
    --target server/catalog.py \
    --environment server

  Genesis mechanically constructs the proposed realization, then invokes the ordinary atomic compiler machinery with
  generated rebind hints.

  Therefore the effective prompt is still:

  atomic-base.txt
  + python.txt
  + new realization/write boundary
  + Program and old implementation context
  + rebind compatibility hints

  A reviewed ready proposal is installed only by a later --write.

  This keeps “change target architecture” separate from ordinary synchronization without duplicating the compiler.

  ———

  # 17. Which commands invoke AI?

   Command            Prompt behavior
  ━━━━━━━━━━━━━━━━━  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   help               No AI
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   stack init         No AI; writes skeleton
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   stack list         No AI
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   stack add          No AI; deterministic composition
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   stack resolve      Mechanical selection when possible; otherwise selector or curator
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   seed-stack         Stack-seeder research prompt
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   status             No AI
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   realization        No AI
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   check              No AI
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   move               No AI
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   remove             No AI
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   author-prompt      Prints an installed prompt; no AI
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   agent-prompt       Prints an installed prompt; no AI
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   import             Atomic prompt, generally CREATE_PROGRAM
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   compile            Atomic prompt in implementation-creation or Program-to-implementation direction
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   sync               Atomic prompt in the mechanically selected direction; no AI for NO_CHANGE
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   sync --changed     Mechanically schedules modules, then performs ordinary atomic calls one module at a time
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   convert            Planner prompt when semantic planning is needed
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   convert --write    Program-drafter and implementation-aligner prompts for reviewed actions
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   init               Stack selection/research if needed, constructor, reviewer, then conversion prompts
  ─────────────────  ──────────────────────────────────────────────────────────────────────────────────────────
   rebind             Ordinary atomic target prompt plus trusted rebind hints

  ———

  # 18. Stack commands are executable data, not AI instructions

  A stack command has a strict form like:

  - Prepare `Install dependencies`: `npm` `ci`
  - Develop `Run locally`: `npm` `run` `dev`
  - Verify `Run project verification`: `npm` `run` `verify`

  Genesis parses each token into literal argv in /home/merc/Development/current/genesis/src/index/stack-command.js:17.

  It does not execute these through a shell string. It invokes the executable and arguments directly in /home/merc/
  Development/current/genesis/src/index/verification.js:16.

  These commands are mainly used at major architecture boundaries such as:

  - Initialization.
  - Conversion.
  - Rebind.

  Ordinary atomic synchronization does not automatically run every project-wide stack verification command after every
  file.

  ———

  # 19. How Codex itself is run

  The default runner is defined in /home/merc/Development/current/genesis/src/index/runner.js:190.

  It currently pins:

  model: gpt-5.6-sol
  reasoning: xhigh
  reasoning summary: detailed

  It also:

  - Ignores user Codex configuration.
  - Ignores ambient project rules as agent instructions.
  - Disables apps, multi-agent delegation, goals, hooks, memories, and remote plugins.
  - Enables JSON event output.
  - Requires the installed Genesis result schema.
  - Streams reasoning/progress events.
  - Supports durable Codex session IDs.
  - Terminates the process group on interruption.

  Live web access exists at runner level. Individual trusted prompts decide whether it is appropriate:

  - Initialization, stack research, and conformance review may use authoritative documentation.
  - Atomic synchronization and bounded conversion are instructed to use only their supplied candidate evidence and stack
    context.

  Each stage is normally a separate Codex call. There is no single, immortal Genesis chat session carrying the entire
  project in memory. Continuity comes from:

  - stack.md
  - Program
  - realization metadata
  - accepted checkpoints
  - explicit context capsules
  - preserved candidate workspaces
  - stored diagnostics
  - resumable Codex thread IDs

  ———

  # 20. Output reports are not trusted as the implementation

  Every worker must return the common structured shape defined by /home/merc/Development/current/genesis/schemas/
  synchronizer-result.schema.json:1, including:

  - Status
  - Mode
  - Summary
  - Program changes
  - Implementation changes
  - Preserved details
  - Shared-definition proposals
  - Diagnostics
  - Verification performed
  - Verification still required

  But the worker’s prose report is not the source of truth.

  Genesis separately inspects the candidate filesystem and checks:

  - Exact changed/deleted paths.
  - Allowed write boundaries.
  - Program syntax and graph links.
  - Public exports and target syntax.
  - Dependency bindings.
  - Ownership and realization.
  - Executable modes where relevant.
  - Current Git branch and concurrent changes.
  - Stack verification commands at applicable workflow boundaries.

  Only a mechanically accepted candidate is installed.

  ———

  # 21. The complete atomic example

  For:

  genesis sync genesis/src/orders.js.md

  Genesis does approximately this:

  1. Resolve the Program module and realization.
  2. Resolve its execution environment and JavaScript adapter.
  3. Read accepted Program and implementation state.
  4. Read current Program, implementation, and owned auxiliaries.
  5. Determine the synchronization mode mechanically.
  6. Parse Program and shared types.
  7. Resolve Uses and dependency bindings.
  8. Parse stack.md.
  9. Select the applicable environment and stack components.
  10. Load exact stack Context files.
  11. Add retained package context and --hint values.
  12. Write the complete capsule to the isolated candidate.
  13. Assemble atomic-base.txt + javascript.txt + run contract.
  14. Run pinned Codex.
  15. Inspect the actual candidate writes.
  16. Validate Program, JavaScript, exports, links, ownership, and permissions.
  17. Return diagnostics for in-place repair if necessary.
  18. Revalidate project state for concurrent changes.
  19. Install the accepted writes.
  20. Update projection, realization/ownership, and private checkpoint.
  21. Do not create a project Git commit.

  That is the core prompt-generation system.

  # Bottom line

  stack.md is the durable project-specific intelligence. It tells otherwise fresh agents how this particular project is
  realized.

  But the final behavior comes from four independent authorities:

  Program
      Observable behavior and public composition

  stack.md
      Architecture, technologies, environments, tools, and durable conventions

  Realization + target adapter
      Exact files and target-specific rules

  Genesis compiler prompts and code
      Modes, safety, write boundaries, retries, validation, and installation

  That separation is why Genesis can use rich AI context without turning stack.md into an unrestricted master prompt or
  asking every fresh agent to rediscover the project.

─ Worked for 10m 42s ──────────────────────────────────────────────────────────────────────────────────────────────────────
