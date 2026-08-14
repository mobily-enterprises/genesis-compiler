# Prompt integration

Genesis does not start or manage an AI agent. A host asks Genesis for a prompt
and sends that prompt to the conversation it already owns:

```js
import { generatePrompt } from 'genesis-compiler';

const work = await generatePrompt({
  projectRoot,
  task: 'work',
  request: userMessage,
});

await currentAgent.send(work.prompt);
```

Tasks are `work`, `deslop`, `program`, `blueprint`, `describe`, and `review`.
`describe` creates or refreshes the complete Blueprint and useful Program in one
agent task. The host owns the agent and its interaction. Genesis owns only
transparent prompt construction and deterministic project operations.

## Existing projects

`genesis adopt [product guidance...]` is the explicit starting point for a
nonempty project. It preserves source, calls the same idempotent initialization
used by `genesis init`, and prints a `describe` prompt for the current agent to
follow. The description prompt may direct a large-project agent to use
subagents at its discretion, but the primary agent must reconcile their work
into one Blueprint and one subsystem-oriented Program.

Codex users can run `genesis codex install` once to install the packaged
Genesis discovery plugin. Its `SessionStart` hook executes before the first
user prompt. In a nonempty Git repository without `genesis/blueprint.md`, it
injects an instruction that the first assistant reply strongly recommend
`genesis adopt`. It does not perform adoption automatically. If the user
accepts, Codex can run the command and follow its returned prompt in the same
conversation. Other hosts can call `adoptProject()` and send its `prompt`
directly.

Codex can instead use the project-local hooks installed by `genesis init`.
Those hooks inject a short operating guide, record whether the current turn
changed project files, then request two bounded continuations: first reconcile
Blueprint and affected Program explanations from the Git-visible changes, then
Deslop the implementation. They invoke the same Genesis project operations and
never start another agent process. A per-session phase permits only
`implementation -> reconcile -> deslop -> done`.

Once Codex identifies relevant source, `genesis context <path...>` returns only
Program modules citing those paths plus selected Stack knowledge and verification
commands. No model call or semantic subsystem guess is involved.

Matching files under `genesis/stack/<component>.md` may add to or override that
selected component's Description and Deslop guidance. The same effective Stack
Deslop guidance is used by explicit prompt generation and the Codex Stop hook.
