# Shared Codex app-server and deferred Vibe64 integration

Genesis can reuse an existing Codex app-server. Vibe64 integration is still
deferred: this document describes the Genesis contract a future adapter can
use, but no Vibe64 source or release behavior is part of this work.

## Command-line use

Without either option, Genesis keeps its default behavior and starts an owned
standalone app-server for each active model run.

To use the default Unix socket, start an app-server in another terminal when
one is not already running:

```bash
codex app-server --listen unix://
genesis next --codex-app-server unix:// --jsonl
```

A managed standalone Codex installation may use
`codex app-server daemon start` instead.

To use an explicit Unix socket:

```bash
genesis next \
  --codex-app-server unix:///absolute/path/to/codex.sock \
  --jsonl
```

Both forms reuse the existing server and start a new Genesis thread. Add an
exact Codex thread id when the first Genesis role should continue an existing
idle thread:

```bash
genesis next \
  --codex-app-server unix:// \
  --codex-session 019f... \
  --jsonl
```

`--codex-session` requires `--codex-app-server`. Genesis resumes exactly the
supplied thread; it does not guess a thread or silently replace a missing one.
The thread must be idle because an app-server cannot start a second turn on a
thread whose turn is already active. The supplied id seeds only the first
model role in the command. If the same command later starts a distinct role,
such as Machine Deslop after construction, that role starts a fresh thread.

Genesis performs the Unix-socket WebSocket handshake through a short-lived
`codex app-server proxy` byte bridge. Closing a Genesis run closes that bridge,
not the existing app-server.

## In-process use

A host can supply the same shared mode to the public runner:

```js
import {
  createProjectAppServerRunner,
  nextProject,
} from "genesis-compiler";

let active = null;

const runner = createProjectAppServerRunner({
  projectRoot,
  appServer: {
    mode: "shared",
    connect() {
      return openDedicatedGenesisConnection();
    },
  },
  // Optional. It must name one exact idle thread on the shared server.
  sessionId: existingCodexThreadId ?? null,
  onRun(handle, request) {
    active = handle;
    renderGenesisState(handle.state, request.mode);
    const unsubscribe = handle.onState(renderGenesisState);
    const clear = () => {
      unsubscribe();
      if (active === handle) active = null;
    };
    void handle.result.then(clear, clear);
  },
});

const result = await nextProject({
  projectRoot,
  runner,
  deslopRunner: runner,
  onEvent: renderGenesisEvent,
});
```

Each `connect()` call returns one uninitialized connection with six methods:

```js
{
  request(method, params),
  notify(method, params),
  subscribe(listener),
  onDisconnect(listener),
  setRequestHandler(handlerOrNull),
  close(),
}
```

The host owns the app-server process and gives Genesis a dedicated connection.
Genesis owns initialization, thread and turn requests, event attribution,
steering, interruption, and connection cleanup. A reconnect must address the
same thread and turn; identity disagreement ends the run with an error.

Sharing the server does not merge the outer user-facing conversation with the
inner Genesis role. Normally Genesis starts its own inner thread. When a host
or user explicitly supplies `sessionId`, Genesis continues that exact idle
thread for the first role only.

## Visible reasoning and live steering

Short model-authored reasoning summaries are emitted as structured progress
events with `code: "CODEX_REASONING_SUMMARY"`. Human terminal output renders
each nonblank summary line as a bullet. JSONL preserves the original bounded
`message` and includes its run, phase, thread, and turn attribution.

The primary steering interface is newline-delimited stdin on the foreground
CLI. A person may type one correction and press Enter; a process owner such as Vibe64 may
write the same line to the child process pipe. Genesis snapshots the exact run
when the complete line arrives, so queued input cannot spill into a successor
role. Human mode acknowledges on stderr; JSONL mode emits a
`genesis.steering` record. Keeping stdin open does not keep Genesis alive.

An embedded host that does not use the CLI may instead call the published run
while it reports `steerable: true`:

```js
await active.steer("Keep categories optional.");
```

The standalone CLI keeps `sway` as the fallback for a second process that does
not own the foreground command's stdin:

```bash
genesis sway "Keep categories optional."
genesis interrupt
```

Steering and interruption target the current thread and turn. If that turn
finishes first, the request fails instead of being redirected to a later role.

## Future Vibe64 adapter

Vibe64 should remain unchanged until Genesis is reliable on small programs and
this embedding contract has settled. When that work resumes, the adapter only
needs to:

1. Keep owning its existing Codex app-server.
2. Return a dedicated connection implementing the six methods above.
3. Create one shared Genesis runner and register each `onRun` handle before the
   corresponding role becomes active.
4. Render attributed progress, including reasoning-summary bullets.
5. Write newline-delimited corrections to Genesis stdin, and use the exact
   current handle for Stop or richer embedded control.
6. Present Genesis proposals for review and ask `checkProgram()` again before
   starting another transition.

The reverted Vibe64 prototype should not be restored wholesale. The future
adapter should be built against this small shared-connection boundary after
Genesis itself has proved useful.
