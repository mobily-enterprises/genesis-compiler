# TODO: Vibe64 integration after Genesis is proven

Do not add Genesis integration code to Vibe64 until Genesis works reliably on
small programs and its public embedding contract is stable.

The deferred prototype is preserved in Vibe64 Git history as commit
`becaaa0d` (`Add dedicated Genesis app-server connection`). It was explicitly
reverted by `0cf76b93`, so none of it is active in Vibe64.

When this work is resumed:

1. Re-evaluate the Genesis public embedding API instead of restoring the
   prototype blindly.
2. Use Genesis's `shared` app-server mode. Give each Genesis run a dedicated,
   uninitialized connection to Vibe64's existing Codex app-server; Vibe64
   should continue to own the process.
3. The connection boundary should expose only `request`, `notify`, `subscribe`,
   `onDisconnect`, `setRequestHandler`, and `close`.
4. Genesis should own initialization, thread and turn state, reasoning-event
   attribution, correction/stop handling, and connection lifetime.
5. Prove the integration with small real programs before exposing it in the
   Vibe64 UI or release path.
6. Do not restore the old relay or split-executor architecture merely because
   it existed in an earlier prototype; keep the host-owned connection simple.

Minimum acceptance before touching Vibe64 again:

- Genesis can repeatedly realize small programs without manual orchestration
  failures.
- Reasoning events are attributed to the exact active Genesis transition.
- Correction and stopping affect only that transition.
- Disconnect and reconnect behavior is deterministic and tested.
- The integration adds no dormant public UI or release behavior.
