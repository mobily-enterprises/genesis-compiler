# Compose persistent host context

Keeps stable project and host guidance out of repeated user messages while
allowing a host to supply the one small piece of context it owns.

## Sources

- `src/index.js`
- Main: `src/index/session-context.js`
- `src/index/host-context.js`
- `src/index/host-context-resolver.js`
- `src/cli.js`
- `src/cli-commands.js`
- `src/index/prompt.js`
- `src/index/collaboration.js`
- `src/index/engineering.js`
- `src/index/agent-skills.js`
- `plugins/opencode/project-guidance.js`
- `src/index/opencode-plugin.js`
- `src/index/agent-integrations.js`
- `src/index/claude-hooks.js`
- `src/index/claude-session.js`
- `src/index/codex-hooks.js`
- `test/hooks.test.js`
- `test/claude-session.test.js`

## Public contract

`projectSessionContext()` composes Genesis operating guidance, the selected
Engineering and Collaboration approaches, concise Stack identity, the canonical project skill catalogue, and at most
one explicitly supplied host-driver contribution. Its operating guidance, for
every project, says that in work the person left running, a question with a
recommended answer never stops the work: the agent takes it, lists it under
"Decisions taken" and goes on, asking only what it cannot decide or do itself;
it reports state only from the tool that owns it (`genesis pass status`, a
plan's status), never from raw files, saying "Waiting for you: none" when
nothing waits. It returns normalized text and a stable identity. The driver receives only the host input explicitly
provided for `scope: "session"`; Genesis validates the lane and bounded text
result while treating host-specific fields as opaque. The normalized session
contribution accepts up to 64 KiB (65,536 UTF-8 bytes, `HOST_CONTEXT_MAX_BYTES`);
a larger one is cut after its last whole line that fits, closed by a line that
tells the agent the rest is missing, with a `HOST_CONTEXT_TRUNCATED` warning
giving the sizes, so Genesis's own guidance always arrives whole
(`boundedHostContext`, which a host uses for a contribution it delivers alone).
For a current-format project, the session guide first regenerates the managed
copies Git ignores when they are missing or outdated (`sessionSkills`), the same
synchronization `genesis skills sync` runs, so a fresh clone has its skills at
the first session; it writes nothing while Git tracks any managed copy, since a
sync could rewrite that copy (the manifest, say). It
then reports selected-skill maintenance diagnostics, including outdated tracked
copies and their explicit synchronization command. Those diagnostics are
returned as structured warnings. Tracked source is never written, and rendering
does not prove that an already-running assistant has refreshed its context.

`projectTurnContext()` invokes that same optional driver only for
`scope: "turn"`, returns at most 512 bytes separately from the user message,
and labels the result `untrusted`. Genesis does not decorate, inspect, or
rewrite the authored user message. A host decides which real human turns need
this lane and maps it to an appropriately untrusted provider channel. Stable
Genesis, Engineering, Collaboration, and host instructions never enter this
turn result.

`generatePrompt({ sessionContextInstalled: true })` omits stable Engineering
and Collaboration context from a task prompt for a persistent host that has
already installed the session result. The default remains `false`, so ordinary
command-line prompts are complete without a host session.

There is no driver discovery, contributor list, ordering API, plugin manifest,
or provider-specific branch. Genesis behaves normally when no driver is
provided.

The session guide names `genesis/stack/<id>.md` as where a project changes a
selected component's guidance or pass text, and `genesis --help` for its
grammar.

The session guide keeps Deslop explicit and behavior-preserving. Its default
scope is the invoking agent's own current-task changes, committed or uncommitted;
explicit commits or ranges take precedence. Existing staging and unrelated work
remain intact, and a dirty worktree is allowed.

A validated complete host delivery is resolved before CLI project-format, Git
root, or Stack inspection. Unclaimed conversations and host contributions retain
the normal project diagnostics and composition. The resolver runs once per hook,
and once per Claude session start: there part 1 alone renders (below).

The installed session adapters also support one explicit process-boundary
resolver for a host whose driver cannot run inside the Genesis process. When
`GENESIS_HOST_CONTEXT_RESOLVER` names one executable, `genesis hook session`
or `genesis hook turn` sends it a bounded JSON object containing the requested
scope, the native provider session id when available, and only the opaque JSON
configured in `GENESIS_HOST_CONTEXT_RESOLVER_DATA`. The executable returns strict JSON: `unclaimed` keeps standalone delivery,
`contribution` supplies bounded host text, and session-only `delivery` supplies
the complete host-owned text or an empty value when the host uses a native system
field. A declared-owner failure must not be reported as unclaimed. Codex and Claude Code supply their session IDs in hook
input; the OpenCode adapter forwards it from its system or message transform.
Claude's generated session hooks select `--claude-part <1-12>` to deliver the
unchanged guide in 9,000-character parts below Claude's per-hook output cap.
`src/index/claude-session.js` sizes the parts from the bounds: enough for the
project guidance at its 36,000-character cap beside the host's part at its
64 KiB bound, so a host using all of its bound never costs Claude the guide. A
guide above the parts' 108,000 characters delivers a guidance-unavailable
warning instead of partial context, naming the host's part or the project
guidance as the one over its own bound and giving both sizes. Claude starts
the parts together, so part 1 alone resolves and renders the guide, and writes
it whole with its hash to `.git/genesis/claude-session/<session id>.json` in
the Git common directory. The other parts wait up to 10 seconds for a render
written at most 5 seconds before they started (a resume keeps the session id),
check its hash and slice it; one that finds no such render, or one that does
not match its hash, renders the guide itself and says so on stderr
(`CLAUDE_SESSION_RENDER_UNAVAILABLE`). With no or an unusual session id, or
outside Git, each part renders. Writing a render removes the session renders
older than a day;
Claude does not enforce a startup hook stop. This transport does not depend on
Claude opening a saved output file; ordinary CLI output is unchanged.
For session hooks, the adapter also reads native parent ancestry and supplies
`parentSessionIds` in its process input so a host command shim can recognize
registered ancestors without replacing the child identity sent to its resolver.
The same bounded ancestry is forwarded to the resolver; Genesis does not resolve
host ownership or change project configuration for managed conversations.
The OpenCode adapter caches session context and the latest user message's turn
context, including empty results. Like the Claude and Codex hooks, it runs the
`genesis` command, or, with none on PATH, the project's own `genesis-compiler`
through `node`. Compaction and deletion invalidate both; a
failed render can be retried. `GENESIS_TURN_CONTEXT_ENABLED=0` explicitly
disables the turn lane in the CLI and skips its subprocess in the OpenCode
adapter. Session guidance remains enabled. Hook failures include bounded
`GENESIS_HOOK_FAILURE` JSON with scope, outcome, elapsed milliseconds, timeout,
exit code, signal and stderr; known secret environment values are redacted. A
hook stopped at its deadline is a timeout even when it exits 0 after the signal.
`inspectOpenCodePlugin({ projectRoot })` reports current, missing or outdated.
`syncOpenCodePlugin({ projectRoot })` refreshes only the generated adapter and
returns its changed path without migrating authored project files. The host
owns write admission and restarting an already loaded adapter. Genesis does not inspect a host registry, expose
resolver discovery, or give the resolver user-message text. A resolver failure
fails that render instead of silently installing partial context.

## Implementation map

- `hostContextContribution()` — validates and invokes the one supplied driver for an exact lane.
- `composedContext()` — gives normalized session or turn output a stable identity.
- `src/index/host-context.js` holds both and the turn lane, and imports nothing that reads the project: `genesis hook turn` runs on every agent turn, so `src/cli.js` composes it without loading `src/cli-commands.js`, which loads every project operation for the other commands.
- `resolveConfiguredHostContext()` — invokes one explicitly configured, bounded resolver across the process boundary for the requested lane.
- `hookSessionInput()` — extracts the native session id and bounded parent ancestry without user-message text.
- `stableSessionPromptParts()` — keeps standalone prompts complete and persistent-host tasks concise.

The generated Codex session hook disables native context truncation so the full
bounded guide reaches the agent. Claude uses `.claude/settings.json` with the
same session and turn commands. Its SessionStart stdout receives the canonical
skill catalogue, including paths to `.agents/skills`. Relative `.claude/skills`
links expose these same directories to native Claude skill discovery; canonical
edits and selected-technology skill changes are immediately shared. Genesis
preserves user-owned Claude skill overrides and reports them. It does not duplicate
skill contents or generate a `CLAUDE.md` that would hide a project's `AGENTS.md` fallback.
`inspectAgentIntegrations()` and `syncAgentIntegrations()` inspect or synchronize
these three specific integrations while preserving unrelated user settings.
When the managed copies' manifest records a newer `genesis-compiler` than the
running one, the OpenCode plugin is that Genesis's: synchronization (and so
`genesis init`) leaves it as it is and inspection reports it current without
comparing it with this Genesis's own.
