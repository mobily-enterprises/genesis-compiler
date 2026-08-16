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

Tasks are `start`, `work`, `deslop`, `program`, `blueprint`, `describe`, and `review`.
`start` is the host-independent first conversation: it classifies an initialized
project from current Genesis facts, asks what a new app is about, exposes the
live Stack catalog for an explicit user choice, or asks what the person wants
to do with an existing project. For an existing uninitialized codebase it owns
the adoption recommendation as part of the same portable prompt. A host such as Vibe64 sends this prompt on the
first chat turn; it does not recreate the questions or Stack catalog.
`describe` creates or refreshes the complete Blueprint and useful Program in one
agent task. The host owns the agent and its interaction. Genesis owns only
transparent prompt construction and deterministic project operations.

## Instruction sources

Genesis keeps each instruction at one useful level:

- `skills/genesis-project/`, `skills/genesis-program/`, and
  `skills/genesis-deslop/` are the reusable workflow sources copied into each
  project's `.agents/skills/` directory.
- `prompts/<task>.txt` is a short task launcher. It selects the relevant
  workflow skill and states only that turn's edit boundary.
- `stacks/pieces/<component>.md` supplies concise Description, supplemental
  Guidance, Resources, Deslop overlays, structural Indexers, verification
  Commands, and an optional authoritative Agent Skill source.
- `genesis/blueprint.md`, `genesis/program/`, and `genesis/stack.md` are the
  project's own intent, explanation, and selected technical composition.
- The generated JSON block contains current structural facts and warnings.

Detailed technology manuals belong in the technology skill's `references/`
directory. Concise rules Genesis needs beyond that skill belong in Stack
`Guidance`; they are composed into relevant prompts without creating a
colliding generic skill.

## Existing projects

`genesis adopt [product guidance...]` is the explicit starting point for a
nonempty project. It preserves source, calls the same idempotent initialization
used by `genesis init`, and prints a `describe` prompt for the current agent to
follow. The description prompt may direct a large-project agent to use
subagents at its discretion, but the primary agent must reconcile their work
into one Blueprint and one subsystem-oriented Program.

Adoption does not upgrade an application's technology foundation. When the
person later selects Stack components for existing source, the opening prompt
requires the agent to inspect the source's real setup and launch commands.
Current component defaults apply only when they match. Older or otherwise
different applications receive explicit project-owned Workspace setup and
Launch declarations, so a host never executes a newly selected component's
current command against source that does not provide it.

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
`implementation -> reconcile -> deslop -> done`. Genesis refreshes both City
projections after reconciliation so Deslop sees the current explanation and
function inventory, then refreshes them again after Deslop in case cleanup
changed the implementation map.

Once Codex identifies relevant source, `genesis context <path...>` returns only
Program modules citing those paths plus concise selected Stack context, the
functions structurally indexed in those paths, available Agent Skill catalog,
and verification commands. `genesis index <name-or-path>` searches the complete
current function inventory and refreshes `.genesis/machine-city.json` and
`.genesis/program-city.json`. No model call or semantic subsystem guess is
involved.

`genesis init` installs the three Genesis workflow skills under
`.agents/skills/`. `genesis stack add` also installs any complete authoritative
Agent Skill directory declared by selected components. Generated prompts name
matching `SKILL.md` entrypoints rather than eagerly embedding their references.
This follows Agent Skills progressive disclosure and keeps official or
user-installed generic technology skills independent.

Matching files under `genesis/stack/<component>.md` may add to or override that
selected component's Description, Guidance, and Deslop fields. Effective
Guidance is used by work, review, Program, describe, Deslop, and path-context
generation. The Codex continuation flow also carries it into reconciliation and
cleanup; effective Deslop guidance remains cleanup-only.
