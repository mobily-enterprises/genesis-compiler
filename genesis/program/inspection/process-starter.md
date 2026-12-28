# Start commands through a host's starter

A long-lived host whose process is large starts every command Genesis runs from
a small process of its own, so Genesis never stalls it while a command starts.

## Sources

- Main: `src/index/process.js`
- `src/index.js`
- `src/index/host-context-resolver.js`
- `src/cli.js`

## Public contract

`setProcessStarter(starter)` sets, for the whole process, the function every
command Genesis runs is started with: Git, a Stack's Verification commands, the
code indexing worker, parser installs, Codex, a host context resolver and a
screenshot pass's camera command (`genesis shots take`).
`null` restores Genesis's own starter, Node's `spawn` in the calling process,
each command leading its own process group outside Windows. Anything else that
is not a function is a `TypeError`. It returns the starter it replaces, or null
for Genesis's own.

Genesis calls `starter(command, args, { cwd, env, stdio, input })`. `cwd` is
absolute and `env` is the command's complete environment. `stdio` is
`[stdin, 'pipe', 'pipe']`: stdin is `'pipe'` when the command receives `input`
(a string or bytes, written and then ended), and `'ignore'` otherwise, when
`input` is absent. The starter returns an EventEmitter at once, or throws for a
call it refuses, which fails only that command. The handle emits `'stdout'` and
`'stderr'` with Buffer chunks, `'error'` when the command cannot start
(carrying the system's code, such as `ENOENT`) and, if the starter reports it,
when its input cannot be written, as Genesis's own does unless the command
stopped reading (`EPIPE`; otherwise the exit status decides), and
`'close'` once, after its output, with the exit status and signal. It has
`kill(signal)` and, once known, `pid`.

The run's rules are Genesis's, whatever starts the command: the output limit,
timeout, cancellation, termination grace and the diagnostics a failure reports
(`PROCESS_TIMEOUT`, `PROCESS_ABORTED`, the caller's failure code with the exit
status, signal, cause and bounded output). Genesis ends a command by
signalling its process group when the handle's `pid` leads one, so what the
command started ends with it, and through `kill(signal)` otherwise; `SIGKILL`
follows `SIGTERM` after the grace. The `genesis` command line passes its own
`SIGINT` or `SIGTERM` on to what it started; after `SIGTERM` it exits with
status 143 even when that work then completes. Only `src/index/process.js`
imports `node:child_process`.
