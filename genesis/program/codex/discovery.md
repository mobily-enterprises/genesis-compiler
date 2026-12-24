# Install Codex project discovery

Makes Codex recommend optional Genesis adoption when it opens an existing
codebase that has no Genesis explanatory layer.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
- Main: `src/index/codex-plugin.js`
- `src/index/codex-hooks.js`
- `src/index/project-files.js`
- `src/index/paths.js`
- `.agents/plugins/marketplace.json`
- `plugins/genesis/.codex-plugin/plugin.json`
- `plugins/genesis/hooks.json`

## Public contract

`installCodex()` and `genesis codex install` idempotently register the packaged
Genesis marketplace and discovery plugin with Codex. On startup or resume, its
`SessionStart` hook inspects the current Git repository before the first user
prompt. A nonempty project without `genesis/blueprint.md` receives a strong
instruction to recommend the Genesis adoption operation in the first assistant
reply.

Discovery is silent for empty, non-Git, and already-adopted projects, and
where `genesis` is not installed: the hook runs it only when the shell finds
it, `command -v` on POSIX and `Get-Command` in the PowerShell Codex uses on
Windows. It never
runs adoption without user approval. Codex cannot produce an ordinary reply
before a user turn; the hook supplies context before that turn instead.

## Implementation map

- `installCodexPlugin()` — registers the local marketplace and current plugin version.
- `classifyProjectKind()` — shares the cheap new/existing decision used by project-opening prompts.
- `codexAdoptionRecommendation()` — performs the bounded project eligibility check and renders the instruction.
