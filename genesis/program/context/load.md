# Load relevant Genesis context

Resolves source paths selected by an agent to concise explanatory Program and
technology material without guessing from the user's prose.

## Sources

- `src/index/subsystems.js`

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
- Main: `src/index/context.js`
- `src/index/engineering.js`
- `src/index/code-index.js`
- `src/index/program.js`
- `src/index/stack.js`
- `src/index/agent-skills.js`

## Public contract

`getContext()` and `genesis context <path...>` return the Program modules that
cite the requested source paths, functions structurally indexed in those paths,
the effective engineering approach, concise selected Stack descriptions and
Guidance, every exact project-owned Stack contract, the available Agent Skill
catalog, and configured verification commands. This exposes durable setup,
output, resource, verification, and other consumer operations on demand without
bloating permanent session guidance. An unmapped path is reported without
inventing a subsystem. The operation reads project material but changes
nothing. Only the requested paths' files are indexed, with the Stack the
context reads; files elsewhere are neither read nor extracted, and `warnings`
carry those files' extraction diagnostics, never the whole index's, which
`genesis index` reports.
Skill freshness and ownership diagnostics remain available in `warnings` and
the CLI's stderr; outdated copies name the explicit skill synchronization command.

## Implementation map

- `contextForProjectPaths()` — normalizes paths, selects citing modules, and renders one context document.
- `inspectProgram()` — supplies the validated source-to-Program relationships.
- `inspectProjectSkills()` — validates and lists progressively loadable project skills.
- `indexedFunctions()` — extracts (or takes from the extraction cache) the functions of the requested paths' files alone, never the whole index, so a context costs what its paths cost.

Subsystem identities, responsibilities, Program membership, and table associations
come from `genesis/subsystems.md`. Missing or inconsistent mappings are reported;
Program directories never supply inferred ownership. Relevant context and
maintenance prompts carry this authored map alongside Program.
