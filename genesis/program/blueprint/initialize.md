# Initialize Genesis

Installs the small explanatory project structure and agent integrations without
selecting technology or replacing existing authored material.

## Sources

- `src/index/subsystems.js`

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
- Main: `src/index/init.js`
- `src/index/claude-hooks.js`
- `src/index/agent-integrations.js`
- `src/index/hook-command.js`
- `src/index/project-format.js`
- `src/index/blueprint.js`
- `src/index/collaboration.js`
- `src/index/engineering.js`
- `src/index/stack.js`
- `src/index/agent-skills.js`
- `src/index/codex-hooks.js`
- `src/index/opencode-plugin.js`
- `src/index/session-context.js`
- `plugins/opencode/project-guidance.js`
- `src/index/code-index.js`

## Public contract

`initialize()` creates an empty `genesis/blueprint.md`, a default collaboration
declaration that leaves the Long checks choice to the person, a default focused `genesis/engineering.md`, an empty optional
`genesis/stack.md`, the current
`genesis/version`, the Genesis workflow Agent Skills, selected Stack skills,
and the project-local Codex, Claude Code and OpenCode guidance adapters, and appends the
managed copies' ignore block to `.gitignore`, while preserving
authored files, unmanaged skills, unrelated hooks and Claude settings. Its
session guide prevents technology research and source creation for a new
application until the person has established what is being built, who or what
uses or invokes it, and its first observable useful outcome. It then asks the
agent to follow one smallest path through selected technology guidance, or
authoritative documentation for an unmatched technology, and broaden research
only for a concrete failure. The guide also directs an agent
that receives an explicit unselected technology choice to check the current
catalog and ask before adding an exact match. A confirmed selection applies its
dependency closure, materializes its missing operation proposals, and returns
one preparation prompt for the current task. The agent then loads the resulting
Stack context plus any component-declared skill before technology-owned
guidance prepares project dependencies and operations; a declined or unmatched
choice continues without a fabricated component or repeated prompt.
It also creates the derived Machine and Program City files and appends their
paths to the project's `.gitignore`, keeping any existing ignore rules; the
Cities are rebuilt from the working tree and are never committed. With no
selected technology, Machine City is explicitly unconfigured while Program City
remains usable. It selects no technology.
Repeating it is idempotent. It is the direct starting operation for a new
project and the initialization step reused by existing-project adoption.

Initialization accepts a new project or one already recorded in the current
project format. It rejects unversioned, older, newer, or malformed Genesis
project material before creating missing project files; legacy projects must
use migration instead. A new project's format marker is written only after its
project files, skill synchronization, and hook installation succeed.

## Implementation map

- `initializeProject()` — requires a new or current project format, creates missing project files, and writes the new marker after skill and hook installation.
- `syncProjectSkills()` — synchronizes only Genesis-owned skill copies and their native Claude discovery links.
- `installCodexHooks()` — removes obsolete Genesis lifecycle hooks, preserves unrelated configuration, and installs the session-guidance hook for startup, resume, clear, and compaction without native output truncation. Each hook runs `genesis` where it is installed, else the project's own `genesis-compiler`: `command -v` decides on POSIX and `Get-Command` in the PowerShell Codex runs `commandWindows` in.
- `installClaudeHooks()` — installs the same Genesis commands for startup, resume, clear, compaction and user prompts in Claude's project settings, preserving unrelated settings and hooks.
- `installOpenCodePlugin()` — installs the Genesis-owned local plugin that caches one rendered guide per OpenCode session and refreshes it after compaction; initialization skips it while a newer Genesis is the recorded writer of the managed copies.
- `parseBlueprintSource()` — defines the small Blueprint structure used later.
- `parseCollaborationSource()` — defines the portable collaboration declaration.
- `parseEngineeringSource()` — defines the portable engineering selection structure.
- `buildProjectIndex()` — refreshes both replaceable City projections.

Subsystem identities, responsibilities, Program membership, and table associations
come from `genesis/subsystems.md`. Missing or inconsistent mappings are reported;
Program directories never supply inferred ownership. Relevant context and
maintenance prompts carry this authored map alongside Program.
