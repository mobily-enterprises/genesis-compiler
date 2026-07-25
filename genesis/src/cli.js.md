# Genesis command-line interface

Turns command arguments into the public Genesis library operations and renders
their results for people or tools.

## Uses

- [`synchronizeFile()`](@/src/index.js.md#synchronizefile)
- [`syncChanged()`](@/src/index.js.md#syncchanged)
- [`statusFile()`](@/src/index.js.md#statusfile)
- [`checkProgram()`](@/src/index.js.md#checkprogram)
- [`convertProject()`](@/src/index.js.md#convertproject)
- [`initializeProject()`](@/src/index.js.md#initializeproject)
- [`resolveStack()`](@/src/index.js.md#resolvestack)
- [`readAgentPrompt()`](@/src/index.js.md#readagentprompt)
- [`readProgramAuthorPrompt()`](@/src/index.js.md#readprogramauthorprompt)
- [`process`](package:npm/node:process#default) supplies default arguments, current directory, output streams, and the process environment.

## Provides

### `runCli()`

#### Parameters

* `argv`: an optional ordered list of command arguments defaulting to the current process arguments after the executable and script

#### What it does

1. With no arguments, `help`, `--help`, or `-h`, it writes usage whose bare-path
   form is exactly `genesis <program-or-implementation>` and which also covers
   `status`; compatibility commands `import`, `compile`, and `sync`; `sync
   --changed`; `convert [path...]`, `convert [path...] --write`, and `convert
   --resume`; `init`, `init --resume`, and `init --abort`; `stack resolve`;
   `check`; `author-prompt`; `agent-prompt`; and the supported options. It then
   succeeds without requiring a project.
2. It recognizes `--project-root <path>`, defaulting to the current directory;
   `--base <revision>`; `--dry-run`; `--write`; `--json`; `--jsonl`;
   `--changed`; `--resume`; and `--abort`. JSON and JSON-lines output are
   mutually exclusive. Synchronization commands accept at most one module
   path; `convert` accepts any number of adoption scopes, except that
   `--resume` accepts none. Initialization accepts `--resume` to continue its
   active private run and `--abort` to discard it; those two options conflict,
   and `--abort` also conflicts with `--dry-run`. Missing option values,
   unknown stack actions, extra paths, `--write` combined with `--dry-run`, a
   path combined with `--changed`, and options inapplicable to a command fail
   with stable diagnostics that identify the offending argument.
3. A bare path or `sync <path>` calls `synchronizeFile()` with operation `sync`;
   `import <implementation>` calls it with operation `import` and writes only
   when `--write` is present; `compile <Program>` calls it with operation
   `compile`; `sync --changed` calls `syncChanged()`; `status <path>` calls
   `statusFile()`; `convert [path...]` calls `convertProject()` to save a
   non-writing review plan; the same command with `--write` applies that saved
   plan; `convert --resume` continues its private journal; `check` calls
   `checkProgram()`; `init` calls `initializeProject()`, passes its exact resume
   or abort choice, and writes unless `--dry-run` is present; `stack resolve`
   calls `resolveStack()` and writes unless `--dry-run` is present;
   `author-prompt` calls `readProgramAuthorPrompt()`; and `agent-prompt` calls
   `readAgentPrompt()`. It passes the exact root, scopes, base, resume, and
   write choice derived from arguments.
4. In ordinary output mode, it writes discovery, initialization, verification,
   and Codex lifecycle progress to standard error; candidate diffs, summaries,
   diagnostics, skipped counts, Program-check results, and final status to
   standard output. Stack resolution prints its candidate diff, summary,
   changed paths, diagnostics, and installation status. A conversion result
   that requires replanning also prints the stack paths changed by central
   curation and its rerun guidance. It
   removes Markdown bold markers from Codex reasoning
   summaries; on a color-capable interactive standard-error terminal it
   displays those summaries in cyan, while redirected or color-disabled output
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
