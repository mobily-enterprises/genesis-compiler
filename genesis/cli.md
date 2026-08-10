# Genesis command-line interface

Turns command arguments into the public Genesis library operations and renders
their results for people or tools.

## Boundary

`library`

External consumers: Applications outside this Program graph may import the distributed Genesis command-line interface library.

## Uses

- [`synchronizeFile()`](@/library.md#synchronizefile)
- [`syncChanged()`](@/library.md#syncchanged)
- [`statusFile()`](@/library.md#statusfile)
- [`inspectBinding()`](@/library.md#inspectbinding)
- [`realizeProject()`](@/library.md#realizeproject)
- [`checkProgram()`](@/library.md#checkprogram)
- [`convertProject()`](@/library.md#convertproject)
- [`moveModule()`](@/library.md#movemodule)
- [`rebindModule()`](@/library.md#rebindmodule)
- [`removeModule()`](@/library.md#removemodule)
- [`initializeBlueprint()`](@/library.md#initializeblueprint)
- [`authorProgram()`](@/library.md#authorprogram)
- [`updateProject()`](@/library.md#updateproject)
- [`nextProject()`](@/library.md#nextproject)
- [`initializeStack()`](@/library.md#initializestack)
- [`listStackPieces()`](@/library.md#liststackpieces)
- [`addStack()`](@/library.md#addstack)
- [`readAgentPrompt()`](@/library.md#readagentprompt)
- [`readProgramAuthorPrompt()`](@/library.md#readprogramauthorprompt)
- [`process`](package:npm/node:process#default)

## Provides

### `runCli()`

#### Parameters

* `argv`: an optional ordered list of command arguments defaulting to the current process arguments after the executable and script

#### What it does

1. With no arguments, `help`, `--help`, or `-h`, it writes concise usage whose bare-path
   form is exactly `genesis <program-or-implementation>` and which also covers
   `status`; read-only `binding`; compatibility commands `import`,
   `compile`, and `sync`; `sync
   --changed`; `convert [path...]`, `convert [path...] --write`, `convert
   --resume`, and `convert --abort`; `move <module> <new-Program-path>`;
   `rebind <module> --target <implementation> [--environment <id>]`, its
   matching `--write` form, `rebind --resume`, and `rebind --abort`;
   `remove <module>` and `remove <module> --write`; `blueprint init`; `program`,
   `program --write`, and `program --abort`; `update`, `update --write`, and
   `update --abort`; `next`; `stack init`; `stack
   list`; `stack add <piece...>`; `realize [Program]`,
   `realize --write`, and `realize --abort`;
   `check`, `check --write`, and `check --realized`; `author-prompt`;
   `agent-prompt`; and the supported options. The
   concise usage points to `genesis help --verbose`. When `--verbose`
   accompanies `help`, `--help`, or `-h`, it instead explains the purpose and
   material behavior of every command in approximate workflow order: Blueprint
   authoring, Program proposal and explicit installation, independent stack
   preparation, reviewed Machine construction or adoption, ordinary synchronization and
   validation, then agent instructions. Resume and abort forms remain beside
   the operation they control. It describes writing removal as safe only after
   proving that no Program consumer, statically resolvable source import, or
   package exposure remains. Miniature step-by-step examples then cover creating
   a new project from Blueprint through reviewed Program to a reviewed Machine,
   changing an established Program module, and adopting an existing project.
   The new-project example makes the review boundary explicit: Program
   authoring neither selects technology nor creates implementation, and
   the realize operation does not install its reviewed Machine candidate until `--write`.
   Both forms succeed without requiring a project.
2. It recognizes `--project-root <path>`, defaulting to the current directory;
   `--base <revision>`; repeatable `--hint <text>` for one-module
   synchronization, import, compilation, or a new conversion proposal;
   `--target <path>`; `--resolve-from <blueprint|program>`;
   `--environment <id>`; `--dry-run`;
   `--write`; `--json`; `--jsonl`;
   `--changed`; `--realized`; `--resume`; and `--abort`. JSON and JSON-lines output are
   mutually exclusive. One declarative command contract determines accepted
   operands and options before any command runs. Synchronization commands
   accept at most one module path; `move` accepts one module and one new
   Program path; a new rebind proposal and its writing form accept one module
   plus required `--target` and optional `--environment`, while rebind resume
   and abort accept no operands or architecture options; `remove` accepts one
   module; and `convert` accepts any number
   of adoption selections: directories are scopes and files are sparse
   architectural anchors, except that `--resume` and `--abort` accept none.
   Blueprint init, Program authoring, authority update, next, and stack init and
   list accept no following arguments; stack add requires at least one registered piece. Program
   `--write` and `--abort` are
   mutually exclusive, accept no operand, and accept no options
   other than `--project-root`, `--json`, and `--jsonl`. Update has the same
   separate proposal, write, and abort lifecycle; `--resolve-from` is accepted
   only by an ordinary update or next call while both authorities are currently
   changed. Next accepts no write, abort, resume, dry-run, path, base, hint, or
   architecture option. Program proposal is
   already non-writing, so `--dry-run` is inapplicable. Ordinary `realize`
   accepts zero or one Program operand. Machine `--write` and `--abort` are
   mutually exclusive, accept no operand, and accept no options other than
   `--project-root`, `--json`, and `--jsonl`; `--resume` is not a Machine-construction
   option, and its proposal is already non-writing, so `--dry-run` is
   inapplicable. Conversion, stack
   seeding, and rebinding accept `--abort` for their private unfinished work. Resume and abort
   conflict; abort conflicts with dry run; and conversion resume conflicts with
   dry run because resumption may install journaled actions. Each `--hint` is
   passed in command order as one concise `compilationHints` entry; it supplies
   known Machine evidence about the selected change and cannot override
   Program, stack, Machine bindings, or validation. A new conversion plan
   freezes its ordered hints into the durable plan; `convert --write`,
   `convert --resume`, and `convert --abort` accept no replacement hints.
   Hints are refused for `sync --changed`, where one statement would
   ambiguously apply to several modules. `--write` is
   accepted only by installation of an already-ready Program or Machine proposal,
   conversion application, an already reviewed matching rebind
   proposal, and removal. It remains syntactically accepted by `import`, whose
   unowned-file path now blocks before any write and directs the scope to
   conversion; ordinary
   synchronization, compilation, movement, and Blueprint and stack operations
   already state their own write defaults. Missing option
   values, unknown Blueprint or stack actions, extra paths, conflicting lifecycle options,
   a path combined with `--changed`, and options inapplicable to a command fail
   with stable diagnostics that identify the offending argument. Specifically,
   mutually exclusive options use `CLI_CONFLICTING_OPTIONS`; lifecycle paths
   combined with abort or resume use `CLI_PATH_WITH_ABORT` or
   `CLI_PATH_WITH_RESUME`; a missing required operand uses `CLI_MISSING_PATH`;
   a missing required option uses `CLI_MISSING_OPTION`; an option without its
   value uses `CLI_MISSING_OPTION_VALUE`; an option that the selected command
   does not accept uses `CLI_OPTION_NOT_APPLICABLE`; a path combined with
   changed-module synchronization uses `CLI_PATH_WITH_CHANGED`; and unknown
   commands and options use `CLI_UNKNOWN_COMMAND` and `CLI_UNKNOWN_OPTION`.
   Extra paths and incomplete Blueprint or stack subcommands use their corresponding
   public CLI diagnostics defined by [Program diagnostic]. `--verbose` is recognized
   only as part of a help request.
3. A bare path or `sync <path>` calls `synchronizeFile()` with operation `sync`;
   `import <implementation>` calls it with operation `import` for compatibility
   boundary analysis but cannot install Program; `compile <Program>` calls it with operation
   `compile`; `sync --changed` calls `syncChanged()`; `status <path>` calls
   `statusFile()`; `binding <path>` calls `inspectBinding()` without
   invoking AI or writing. Any source-only import that would create Program
   blocks before a runner or write and directs the complete application or
   feature scope to `convert`, even when the existing receipt is current.
   `convert [path...]` calls `convertProject()` to save a
   non-writing review plan. A file operand lets conversion discover an
   evidence-backed native-generator family and distinguish unrelated
   working-tree changes without requiring every emitted path. Explicitly
   selecting both a target-bound Program and its exact counterpart retains the
   deterministic incomplete-pair repair path; the same command with `--write`
   applies that saved
   plan; `convert --resume` continues its private journal as a writing
   operation; `convert --abort` discards only unfinished conversion work whose
   project installation state is proven untouched; `move` calls
   `moveModule()` and writes unless `--dry-run` is present, preserving the
   Machine binding when its destination is neutral and moving implementation only
   when target-bound shorthand explicitly selects a physical target; `rebind`
   calls `rebindModule()`: its ordinary form builds and verifies a durable
   non-writing architectural proposal, its `--write` form installs only that
   same ready proposal, and resume or abort continues or discards the private
   run; `remove` calls
   `removeModule()` and previews unless `--write` is present; a writing removal
   recomputes and validates its exact deletion set rather than trusting stale
   output from an earlier preview; `check` calls `checkProgram()` read-only for
   semantic validity, three-layer status, ordered steps, and one structured next
   action, `check --write` performs only the reported deterministic generated-
   state repair, and `check --realized` requires the whole public project to
   have complete current Machine; `blueprint init` calls
   `initializeBlueprint()` and writes unless `--dry-run` is present; `program`
   calls `authorProgram()`: its ordinary form creates a reviewed proposal
   without changing the project, an interrupted generation starts fresh on the
   next ordinary call, `program --write` installs only an already-ready matching
   proposal, and `program --abort` discards only safe unfinished private work.
   Program authoring reads the complete Blueprint and its installed
   authoring assets, but neither reads nor selects stack and never creates
   implementation. Program installation writes only accepted Program prose,
   optional shared types, deterministic Program projections, and its receipt;
   `update` calls `updateProject()` to propose one full Program from changed
   Blueprint or one full Blueprint from changed Program, never merges a
   simultaneous conflict, and installs or aborts only in a later invocation;
   `next` calls `nextProject()` to recompute status, perform exactly one current
   transition, and stop, using `--resolve-from` only for the current conflict;
   `stack
   init` calls `initializeStack()`; `stack list` calls `listStackPieces()` and makes
   its returned list the `pieces` of a result whose `mode` is exactly
   `LIST_STACK_PIECES`; `stack add` calls `addStack()` with every requested
   piece and accepts only ids returned by `stack list`. Ordinary
   `realize [Program]` calls `realizeProject()` and asks
   one `REALIZE_PROJECT` builder for a reviewed non-writing candidate for all
   unbound neutral modules, or for the exact eligible Program and its required
   dependency closure. Genesis freezes Blueprint, Program, defaults, stack,
   standards-compliant Agent Skills, Genesis technology profiles, ownership,
   and Git-visible source. The builder works in one disposable private Git
   worktree and may use ordinary native tools there. It has at most three turns
   and is not resumable across commands. `realize --write` installs only the
   unchanged ready candidate and invokes no AI; `realize --abort` discards the
   current private proposal. The CLI supplies no custom runner; the installed
   default performs the bounded builder role;
   `author-prompt` calls
   `readProgramAuthorPrompt()`; and
   `agent-prompt` calls `readAgentPrompt()`. One-module `sync`, `import`, and
   `compile` pass the ordered compilation hints to `synchronizeFile()`. Blueprint
   initialization and every stack operation write unless
   `--dry-run` is present. Unknown `stack add` pieces fail deterministically,
   change nothing, and point to `stack list`; the initial release never
   escalates technology selection or research to AI. It passes the exact root,
   scopes, pieces, base, hints, abort, resume, and write choice derived from
   arguments.
4. In ordinary output mode, it writes discovery, authoring, Machine construction, verification,
   and Codex lifecycle progress to standard error; candidate diffs, summaries,
   diagnostics, skipped counts, Program-check results, three ordered layer
   states, exact next command or conflict choices, and final status to standard
   output. Program authoring and Machine construction print their candidate
   diff, summary, run and phase when present, Program paths, changed paths,
   diagnostics, guidance, and whether anything was installed; Machine construction
   prints its exact selected Program modules. Blueprint and stack initialization each print their created path
   exactly once and then their next action. Their structured `BLUEPRINT_INITIALIZED`
   and `STACK_INITIALIZED` progress events remain available in JSON-lines mode
   but are not repeated as ordinary terminal progress. Stack listing prints
   each id, description, requirements, and
   conflicts, with blank lines separating pieces. On a color-capable
   interactive standard-output terminal, it renders piece ids in bold cyan,
   dependencies in yellow, conflicts in red, structural labels dimmed, and the
   count in bold green. Redirected, color-disabled, JSON, and JSON-lines output
   contains no presentation escapes. Stack composition prints requested, added, dependency, and
   already-present pieces. An unknown piece reports the complete supported
   initial-release catalog and changes nothing.
   It removes Markdown bold markers from Codex reasoning
   summaries; on a color-capable interactive standard-error terminal it
   displays those summaries in cyan. Verbose help uses color to distinguish
   headings, command signatures, and example shell commands on a color-capable
   interactive standard-output terminal. Redirected or color-disabled output
   remains plain text without ANSI escapes. `NO_COLOR` disables color and a
   nonzero `FORCE_COLOR` enables it. JSON mode emits the complete final result
   on standard output or one structured diagnostic on standard error without
   progress. JSON-lines mode emits ordered progress records followed by
   exactly one `genesis.result` record on standard output. That terminal record
   contains `type`, the normalized selected command in `command`, and the
   complete operation result in `result`; `sync --changed` uses command
   identity `changed`. A failure emits one `genesis.error` record there. It
   never combines JSON and JSON-lines output. In ordinary output, a diagnostic
   with explicit `details.guidance` prints that guidance on the following
   standard-error line so migration and recovery actions remain usable without
   structured output.
5. It reports success for valid completed and unchanged operations, status `2`
   for blocked Program authoring, blocked Machine construction, blocked synchronization,
   blocked conversion, invalid Program checks, or incomplete strict realized
   checks, and status `1` for argument,
   environment, or execution failure. It does not throw an expected CLI
   diagnostic past the process boundary.

#### Returns

The numeric process status `0`, `1`, or `2` after all selected output has been
written.
