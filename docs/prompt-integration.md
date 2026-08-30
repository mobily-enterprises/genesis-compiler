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

Tasks are `start`, `adopt`, `work`, `deslop`, `program`, `blueprint`, `describe`, and `review`.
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
- `prompts/<task>.txt` is a task launcher. It selects the relevant
  workflow skill and states only that turn's edit boundary.
- a declared Stack package's `stacks/pieces/<component>.md` supplies concise Description, supplemental
  Guidance, Adoption requirements, Resources, Deslop overlays, structural Indexers, verification
  commands, opaque consumer sections, and an optional authoritative Agent Skill source.
- `genesis/blueprint.md`, `genesis/program/`, and `genesis/stack.md` are the
  project's own intent, explanation, and selected technical composition.
- `profiles/engineering/*.md` owns the installed versioned engineering
  profiles. `genesis/engineering.md` selects one profile and records explicit
  project requirements. A universal complexity gate is composed ahead of the
  selected profile in every implementation and cleanup path.
- The generated JSON block contains current structural facts and warnings.

Detailed technology manuals belong to the technology's authoritative
documentation, which Stack prose may link directly. A technology may also
offer a separately installable Skill with its own `references/` directory.
Concise rules needed in project prompts belong in Stack `Guidance`; they are
composed without creating a colliding generic skill.

## Existing projects

`genesis adopt [product guidance...]` is the explicit starting point for a
nonempty project. It preserves source, calls the same idempotent initialization
used by `genesis init`, and prints an `adopt` prompt for the current agent to
follow. Adoption first records observed Stack components, regenerates itself so
their technology-specific `## Adoption` requirements are present, translates
the application's real operational contracts into project Stack sections, and
then creates one Blueprint and subsystem-oriented Program.

Adoption does not upgrade an application's technology foundation. Component
defaults apply only when direct source evidence matches. Older or otherwise
different applications receive complete project-owned environment/resource,
Verification, and consumer-owned opaque declarations as applicable. Genesis
does not interpret those opaque bodies; the consumer's schema and technology
skill determine what must be preserved.

Codex users can run `genesis codex install` once to install the packaged
Genesis discovery plugin. Its `SessionStart` hook executes before the first
user prompt. In a nonempty Git repository without `genesis/blueprint.md`, it
asks the assistant to recommend project preparation in product language. It
does not perform adoption automatically. If the user accepts, Codex runs the
command itself and follows its returned prompt in the same conversation. Other
hosts can call `adoptProject()` and send its `prompt` directly.

Codex can instead use the project-local hooks installed by `genesis init`.
Those hooks inject a short operating guide and record the Git-visible state when
each user prompt begins. Before editing for an explicit user implementation
request, Codex marks that turn with `genesis hook authorize`. Only an authorized
turn whose project files changed can request bounded continuations; unmarked
turns finish normally even if another process changes the checkout. Selected
`Post-change` contributions compose into one optional code-changing turn;
Genesis then reconciles Blueprint and affected Program explanations from the
complete Git-visible change set and Deslops the implementation. The Deslop
response is the concise user-facing completion. The hooks invoke the same
Genesis project operations and never start another agent process. A per-session
phase permits only `implementation -> optional post-change -> reconcile ->
deslop -> done`. Empty Post-change content skips that phase. Genesis refreshes
both City projections after reconciliation so Deslop sees the current
explanation and function inventory, then refreshes them again after Deslop in
case cleanup changed the implementation map.

Once Codex identifies relevant source, `genesis context <path...>` returns only
Program modules citing those paths plus the effective engineering approach and
concise selected Stack context, the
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
selected component's Description, Guidance, Adoption, Post-change, and Deslop
fields. Effective Guidance is used by work, review, Program, describe, Deslop,
and path-context generation. The Codex continuation flow also carries it into
Post-change work, reconciliation, and cleanup; effective Post-change work runs
once before reconciliation, while Deslop guidance remains cleanup-only. Effective Adoption
guidance is included only in the adoption workflow.
