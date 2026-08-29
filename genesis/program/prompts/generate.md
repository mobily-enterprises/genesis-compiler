# Generate an agent prompt

Combines explicit user intent with the relevant local explanation and selected
technology guidance for an agent the person already uses.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/prompt.js`
- `src/index/engineering.js`
- `src/index/assets.js`
- `src/index/agent-skills.js`
- `src/index/code-index.js`
- `prompts/work.txt`
- `prompts/start.txt`
- `prompts/deslop.txt`
- `prompts/program.txt`
- `prompts/blueprint.txt`
- `prompts/describe.txt`
- `prompts/review.txt`

## Public contract

`generatePrompt()` returns a directly usable prompt for `start`, `work`, `deslop`,
`program`, `blueprint`, `describe`, or `review`. `describe` asks an agent to
create or refresh the complete non-technical Blueprint and useful subsystem
Program together. For a codebase too large for careful inspection in one pass,
that prompt lets the agent choose and coordinate subagents while remaining
responsible for one coherent result and explicit uncertainties. Generation
itself is read-only. Missing declared resource inputs and invalid optional
Program material appear as warnings rather than invented values or model
failures. Every task except the non-technical Blueprint task receives effective
selected Stack Guidance. Every task receives the universal engineering gate,
selected versioned profile, and explicit project requirements. Prompts identify standard project Agent Skill
entrypoints and keep their optional references progressively loadable instead
of embedding every technology manual.
Prompts also identify both derived City files and the Genesis `index` operation
for finding an existing function before another helper or public operation is
introduced. Generated instructions name Genesis operations independently of a
machine-global executable; project session guidance and installed workflow
skills supply the project-pinned invocation.

`start` is the first-turn contract shared by Genesis CLI users and hosts. It
classifies an initialized source as new or existing from its Stack and
structural index; supplies the live Stack and engineering-profile catalogs; asks what a new app is about
or what the person wants to do with an existing app; and forbids silent
technology selection. A `work` request for an implementation-free project with
no selected Stack is routed back through this opening contract, even when the
Blueprint already has a description, so the agent cannot skip explicit Stack
selection. It also owns the adoption conversation for an existing codebase that
does not yet have Genesis.

## Implementation map

- `requestText()` — validates and supplies the task's explicit/default request.
- `generateStartPrompt()` — builds the project-opening questions and live Stack choices.
- `observeProgram()` — makes fallible Program material safe prompt context.
- `renderPrompt()` — assembles instructions, request, structured context, effective engineering and Stack guidance, skills, and cleanup-only overlays.
- `inspectProjectSkills()` — validates and lists the project skill entrypoints.
- `codeIndexContext()` — exposes bounded City counts and identifies the function-query operation.
