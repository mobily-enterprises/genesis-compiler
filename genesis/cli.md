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
- [`inspectRealization()`](@/library.md#inspectrealization)
- [`checkProgram()`](@/library.md#checkprogram)
- [`convertProject()`](@/library.md#convertproject)
- [`moveModule()`](@/library.md#movemodule)
- [`rebindModule()`](@/library.md#rebindmodule)
- [`removeModule()`](@/library.md#removemodule)
- [`initializeProject()`](@/library.md#initializeproject)
- [`initializeStack()`](@/library.md#initializestack)
- [`listStackPieces()`](@/library.md#liststackpieces)
- [`addStack()`](@/library.md#addstack)
- [`seedStack()`](@/library.md#seedstack)
- [`resolveStack()`](@/library.md#resolvestack)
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
   `status`; read-only `realization`; compatibility commands `import`,
   `compile`, and `sync`; `sync
   --changed`; `convert [path...]`, `convert [path...] --write`, `convert
   --resume`, and `convert --abort`; `move <module> <new-Program-path>`;
   `rebind <module> --target <implementation> [--environment <id>]`, its
   matching `--write` form, `rebind --resume`, and `rebind --abort`;
   `remove <module>` and `remove <module> --write`; `init`, `init --resume`,
   and `init --abort`; `stack init`; `stack
   list`; `stack resolve`; `stack add <piece...>`; `seed-stack [piece...]`,
   `seed-stack --resume`, and `seed-stack --abort`;
   `check` and `check --realized`; `author-prompt`; `agent-prompt`; and the supported options. The
   concise usage points to `genesis help --verbose`. When `--verbose`
   accompanies `help`, `--help`, or `-h`, it instead explains the purpose and
   material behavior of every command in approximate workflow order: stack
   preparation, initialization or adoption, ordinary synchronization and
   validation, then agent instructions. Resume and abort forms remain beside
   the operation they control. It describes writing removal as safe only after
   proving that no Program consumer, statically resolvable source import, or
   package exposure remains. Miniature step-by-step examples then cover creating
   a new project, changing a Program module, and adopting an existing project.
   Both forms succeed without requiring a project.
2. It recognizes `--project-root <path>`, defaulting to the current directory;
   `--base <revision>`; repeatable `--hint <text>` for one-module
   synchronization, import, compilation, or a new conversion proposal;
   `--target <path>`;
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
   architectural anchors, except that `--resume` and `--abort` accept none. Stack
   init, list, and resolve accept no following arguments; stack add requires at
   least one piece. Stack seeding accepts zero or more piece ids except that
   `--resume` and `--abort` accept none. Initialization, conversion, stack
   seeding, and rebinding accept `--abort` for their private unfinished work. Resume and abort
   conflict; abort conflicts with dry run; and conversion resume conflicts with
   dry run because resumption may install journaled actions. Each `--hint` is
   passed in command order as one concise `compilationHints` entry; it supplies
   known realization evidence about the selected change and cannot override
   Program, stack, realization metadata, or validation. A new conversion plan
   freezes its ordered hints into the durable plan; `convert --write`,
   `convert --resume`, and `convert --abort` accept no replacement hints.
   Hints are refused for `sync --changed`, where one statement would
   ambiguously apply to several modules. `--write` is
   accepted only by `import`, conversion application, an already reviewed
   matching rebind proposal, and removal; ordinary
   synchronization, compilation, movement, stack operations, and
   initialization already state their own write defaults. Missing option
   values, unknown stack actions, extra paths, conflicting lifecycle options,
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
   Extra paths and incomplete stack subcommands use their corresponding public
   CLI diagnostics defined by [Program diagnostic]. `--verbose` is recognized
   only as part of a help request.
3. A bare path or `sync <path>` calls `synchronizeFile()` with operation `sync`;
   `import <implementation>` calls it with operation `import` and writes only
   when `--write` is present; `compile <Program>` calls it with operation
   `compile`; `sync --changed` calls `syncChanged()`; `status <path>` calls
   `statusFile()`; `realization <path>` calls `inspectRealization()` without
   invoking AI or writing; `convert [path...]` calls `convertProject()` to save a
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
   realization when its destination is neutral and moving implementation only
   when target-bound shorthand explicitly selects a physical target; `rebind`
   calls `rebindModule()`: its ordinary form builds and verifies a durable
   non-writing architectural proposal, its `--write` form installs only that
   same ready proposal, and resume or abort continues or discards the private
   run; `remove` calls
   `removeModule()` and previews unless `--write` is present; a writing removal
   recomputes and validates its exact deletion set rather than trusting stale
   output from an earlier preview; `check` calls `checkProgram()` for semantic
   validity and any metadata that exists, while `check --realized` requires the
   whole public project to have complete valid realization; `init` calls `initializeProject()`, passes its exact resume
   or abort choice, and writes unless `--dry-run` is present; `stack init`
   calls `initializeStack()`; `stack list` calls `listStackPieces()` and makes
   its returned list the `pieces` of a result whose `mode` is exactly
   `LIST_STACK_PIECES`; `stack add` calls `addStack()` with every requested
   piece; `seed-stack` calls `seedStack()` with the requested pieces or exact
   resume or abort choice;
   `stack resolve` calls `resolveStack()`, which first turns a bare Provided
   request into a registered recipe or piece selection and composes it
   mechanically; `init` performs the same selection before native construction;
   `author-prompt` calls
   `readProgramAuthorPrompt()`; and
   `agent-prompt` calls `readAgentPrompt()`. One-module `sync`, `import`, and
   `compile` pass the ordered compilation hints to `synchronizeFile()`. Every stack operation writes unless
   `--dry-run` is present. Unknown `stack add` pieces fail deterministically
   and direct the caller to explicit `seed-stack`; they never escalate to AI
   implicitly. In contrast, intent-first `stack resolve` and new-project
   `init` may use the bounded selector and durable seeder specified by
   `resolveStack()` when Provided names an unknown technology. They preserve
   Provided and permit AI to choose ids or research an unknown piece, never to
   compose known content. It passes the exact root, scopes, pieces, base, hints, abort,
   resume, and write choice derived from arguments.
4. In ordinary output mode, it writes discovery, initialization, verification,
   and Codex lifecycle progress to standard error; candidate diffs, summaries,
   diagnostics, skipped counts, Program-check results, and final status to
   standard output. Stack initialization prints its created path exactly once
   and then its next action. Its structured `STACK_INITIALIZED` progress event
   remains available in JSON-lines mode but is not repeated as ordinary terminal
   progress. Stack listing prints each id, description, requirements, and
   conflicts, with blank lines separating pieces. On a color-capable
   interactive standard-output terminal, it renders piece ids in bold cyan,
   dependencies in yellow, conflicts in red, structural labels dimmed, and the
   count in bold green. Redirected, color-disabled, JSON, and JSON-lines output
   contains no presentation escapes. Stack composition prints requested, added, dependency, and
   already-present pieces. Stack seeding prints installed and discovered
   components, contribution proposals, its validated private stack, private
   run, changed paths, and installation status. Stack resolution prints its
   selected recipe or pieces and the complete mechanically composed component
   closure when intent was bare; otherwise it prints its candidate diff,
   summary, changed paths, diagnostics, and installation status.
   A conversion result
   that requires replanning also prints the stack paths changed by central
   curation and its rerun guidance. It
   removes Markdown bold markers from Codex reasoning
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
   never combines JSON and JSON-lines output.
5. It reports success for valid completed and unchanged operations, status `2`
   for blocked synchronization, conversion that requires replanning after
   stack curation, invalid Program checks, or incomplete strict realized
   checks, and status `1` for argument,
   environment, or execution failure. It does not throw an expected CLI
   diagnostic past the process boundary.

#### Returns

The numeric process status `0`, `1`, or `2` after all selected output has been
written.
