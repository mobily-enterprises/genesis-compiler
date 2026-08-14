# Load relevant Genesis context

Resolves source paths selected by an agent to concise explanatory Program and
technology material without guessing from the user's prose.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/context.js`
- `src/index/program.js`
- `src/index/stack.js`
- `src/index/stack-knowledge.js`

## Public contract

`getContext()` and `genesis context <path...>` return the Program modules that
cite the requested source paths, selected Stack knowledge, and configured
verification commands. An unmapped path is reported without inventing a
subsystem. The operation reads project material but changes nothing.

## Implementation map

- `contextForProjectPaths()` — normalizes paths, selects citing modules, and renders one context document.
- `inspectProgram()` — supplies the validated source-to-Program relationships.
- `resolveStackKnowledge()` — loads only knowledge declared by selected components.
