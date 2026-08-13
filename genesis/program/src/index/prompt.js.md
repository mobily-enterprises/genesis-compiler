# Prompt generation

Source: `src/index/prompt.js`
Subsystem: `src/index`

Builds complete, inspectable prompts from project context and one requested
task.

## Public contract

`generateProjectPrompt()` supports `work`, `deslop`, `program`, `blueprint`, and
`review`. It reads the relevant Blueprint, Program, Stack, resource-input state,
verification state, and selected technology knowledge without modifying the
project. Missing resource inputs are returned as warnings rather than invented
or treated as model failures.
