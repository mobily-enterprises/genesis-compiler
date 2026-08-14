# Generate an agent prompt

Combines explicit user intent with the relevant local explanation and selected
technology guidance for an agent the person already uses.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/prompt.js`
- `src/index/assets.js`
- `src/index/stack-knowledge.js`
- `prompts/work.txt`
- `prompts/deslop.txt`
- `prompts/program.txt`
- `prompts/blueprint.txt`
- `prompts/describe.txt`
- `prompts/review.txt`

## Public contract

`generatePrompt()` returns a directly usable prompt for `work`, `deslop`,
`program`, `blueprint`, `describe`, or `review`. `describe` asks an agent to
create or refresh the complete non-technical Blueprint and useful subsystem
Program together. For a codebase too large for careful inspection in one pass,
that prompt lets the agent choose and coordinate subagents while remaining
responsible for one coherent result and explicit uncertainties. Generation
itself is read-only. Missing declared resource inputs and invalid optional
Program material appear as warnings rather than invented values or model
failures.

## Implementation map

- `requestText()` — validates and supplies the task's explicit/default request.
- `observeProgram()` — makes fallible Program material safe prompt context.
- `renderPrompt()` — assembles instructions, request, structured context, and guidance.
- `resolveStackKnowledge()` — loads only guidance declared by selected components.
