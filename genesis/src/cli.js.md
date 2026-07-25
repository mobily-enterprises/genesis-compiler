# Genesis command-line interface

Turns command arguments into the public Genesis library operations and renders
their results for people or tools.

## Uses

- [`synchronizeFile()`](@/src/index.js.md#synchronizefile)
- [`syncChanged()`](@/src/index.js.md#syncchanged)
- [`statusFile()`](@/src/index.js.md#statusfile)
- [`checkProgram()`](@/src/index.js.md#checkprogram)
- [`convertProject()`](@/src/index.js.md#convertproject)
- [`moveModule()`](@/src/index.js.md#movemodule)
- [`removeModule()`](@/src/index.js.md#removemodule)
- [`initializeProject()`](@/src/index.js.md#initializeproject)
- [`initializeStack()`](@/src/index.js.md#initializestack)
- [`listStackPieces()`](@/src/index.js.md#liststackpieces)
- [`addStack()`](@/src/index.js.md#addstack)
- [`seedStack()`](@/src/index.js.md#seedstack)
- [`resolveStack()`](@/src/index.js.md#resolvestack)
- [`readAgentPrompt()`](@/src/index.js.md#readagentprompt)
- [`readProgramAuthorPrompt()`](@/src/index.js.md#readprogramauthorprompt)
- [`process`](package:npm/node:process#default)

## Provides

### `runCli()`

#### Parameters

* `argv`: an optional ordered list of command arguments defaulting to the current process arguments after the executable and script

#### What it does

1. With no arguments, `help`, `--help`, or `-h`, it writes concise usage whose bare-path
   form is exactly `genesis <program-or-implementation>` and which also covers
   `status`; compatibility commands `import`, `compile`, and `sync`; `sync
   --changed`; `convert [path...]`, `convert [path...] --write`, `convert
   --resume`, and `convert --abort`; `move <module> <new-Program-path>`;
   `remove <module>` and `remove <module> --write`; `init`, `init --resume`,
   and `init --abort`; `stack init`; `stack
   list`; `stack resolve`; `stack add <piece...>`; `seed-stack [piece...]`,
   `seed-stack --resume`, and `seed-stack --abort`;
   `check`; `author-prompt`; `agent-prompt`; and the supported options. The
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
   `--base <revision>`; `--dry-run`; `--write`; `--json`; `--jsonl`;
   `--changed`; `--resume`; and `--abort`. JSON and JSON-lines output are
   mutually exclusive. One declarative command contract determines accepted
   operands and options before any command runs. Synchronization commands
   accept at most one module path; `move` accepts one module and one new
   Program path; `remove` accepts one module; and `convert` accepts any number
   of adoption scopes except that `--resume` and `--abort` accept none. Stack
   init, list, and resolve accept no following arguments; stack add requires at
   least one piece. Stack seeding accepts zero or more piece ids except that
   `--resume` and `--abort` accept none. Initialization, conversion, and stack
   seeding accept `--abort` for their private unfinished work. Resume and abort
   conflict; abort conflicts with dry run; and conversion resume conflicts with
   dry run because resumption may install journaled actions. `--write` is
   accepted only by `import`, conversion application, and removal; ordinary
   synchronization, compilation, movement, stack operations, and
   initialization already state their own write defaults. Missing option
   values, unknown stack actions, extra paths, conflicting lifecycle options,
   a path combined with `--changed`, and options inapplicable to a command fail
   with stable diagnostics that identify the offending argument. `--verbose`
   is recognized only as part of a help request.
3. A bare path or `sync <path>` calls `synchronizeFile()` with operation `sync`;
   `import <implementation>` calls it with operation `import` and writes only
   when `--write` is present; `compile <Program>` calls it with operation
   `compile`; `sync --changed` calls `syncChanged()`; `status <path>` calls
   `statusFile()`; `convert [path...]` calls `convertProject()` to save a
   non-writing review plan; the same command with `--write` applies that saved
   plan; `convert --resume` continues its private journal as a writing
   operation; `convert --abort` discards only unfinished conversion work whose
   project installation state is proven untouched; `move` calls
   `moveModule()` and writes unless `--dry-run` is present; `remove` calls
   `removeModule()` and previews unless `--write` is present; a writing removal
   recomputes and validates its exact deletion set rather than trusting stale
   output from an earlier preview; `check` calls
   `checkProgram()`; `init` calls `initializeProject()`, passes its exact resume
   or abort choice, and writes unless `--dry-run` is present; `stack init`
   calls `initializeStack()`; `stack list` calls `listStackPieces()`; `stack
   add` calls `addStack()` with every requested piece; `seed-stack` calls
   `seedStack()` with the requested pieces or exact resume or abort choice;
   `stack resolve` calls `resolveStack()`; `author-prompt` calls
   `readProgramAuthorPrompt()`; and
   `agent-prompt` calls `readAgentPrompt()`. Every stack operation writes unless
   `--dry-run` is present. Unknown `stack add` pieces fail deterministically
   and direct the caller to explicit `seed-stack`; they never escalate to AI
   implicitly. It passes the exact root, scopes, pieces, base, abort, resume,
   and write choice derived from arguments.
4. In ordinary output mode, it writes discovery, initialization, verification,
   and Codex lifecycle progress to standard error; candidate diffs, summaries,
   diagnostics, skipped counts, Program-check results, and final status to
   standard output. Stack initialization prints its created path and next
   action. Stack listing prints each id, description, requirements, and
   conflicts, with blank lines separating pieces. On a color-capable
   interactive standard-output terminal, it renders piece ids in bold cyan,
   dependencies in yellow, conflicts in red, structural labels dimmed, and the
   count in bold green. Redirected, color-disabled, JSON, and JSON-lines output
   contains no presentation escapes. Stack composition prints requested, added, dependency, and
   already-present pieces. Stack seeding prints installed and discovered
   components, contribution proposals, its validated private stack, private
   run, changed paths, and installation status. Stack resolution prints its
   candidate diff, summary, changed paths, diagnostics, and installation status.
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
   exactly one `genesis.result` record on standard output; a failure emits one
   `genesis.error` record there. It never combines JSON and JSON-lines output.
5. It reports success for valid completed and unchanged operations, status `2`
   for blocked synchronization, conversion that requires replanning after
   stack curation, or invalid Program checks, and status `1` for argument,
   environment, or execution failure. It does not throw an expected CLI
   diagnostic past the process boundary.

#### Returns

The numeric process status `0`, `1`, or `2` after all selected output has been
written.
