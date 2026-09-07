# Manage project Agent Skills

Installs Genesis workflow skills and authoritative technology skills without
shadowing or overwriting skills owned by the user, host, or another package.

## Sources

- `src/index/agent-skills.js`
- `skills/genesis-project/SKILL.md`
- `skills/genesis-program/SKILL.md`
- `skills/genesis-deslop/SKILL.md`

## Public contract

`genesis init`, `genesis adopt`, `genesis migrate`, and `genesis stack add`
synchronize complete standard Agent Skill directories below `.agents/skills/`.
Every project gets the three Genesis workflow skills. A selected Stack piece
may add one authoritative skill from Genesis or an installed npm package only
when it explicitly declares that skill. Selecting a technology does not imply
one. Generic official or host skills coexist normally and are not replaced by
home-grown Genesis variants.

Before the first Genesis operation, the project and cleanup workflow skills
direct agents to classify the repository from its root `package.json`. A
repository whose manifest is `genesis-compiler` or declares that exact package
uses `npm exec --no -- genesis <arguments>` without fetching or falling back to
another version. Every other repository must skip `npm exec`, resolve an
existing `genesis` executable on `PATH`, and invoke it directly. Neither a
Genesis operation nor the unsupported `genesis --version` flag is an
availability probe, and the skills never install or update Genesis merely to
satisfy an instruction. Successful selection is routine and remains
unnarrated: the skills report invocation details only when resolution fails or
the person asks, and never characterize direct `PATH` use as a fallback.
User-facing updates follow the configured Collaboration approach, including
technical depth and response length, and report concrete progress instead of
announcing that the agent is following guidance.
When Deslop is requested directly, its workflow skill generates the canonical
Deslop prompt once in the same turn so selected Stack cleanup guidance and
project customization are included; an already-rendered Deslop task is not
generated again.
Its default scope is the invoking agent's own task changes across preceding
turns, including uncommitted work. Explicit commits or ranges override that
default. The skill requires the agent to establish ownership from task history
and preserve unrelated edits and the index, without requiring a clean worktree.

The small `.agents/skills/.genesis-managed.json` manifest records only copies
Genesis owns. Synchronization updates unmodified owned copies, removes an
unmodified owned skill when its component is deselected, and preserves
unmanaged or locally modified directories. Skill validation requires standard
YAML name and description metadata, safe ordinary files, a directory name
matching the skill name, and relative Markdown references that exist inside the
same relocatable Skill root.

## Implementation map

- `projectSkillPlan()` — resolves core and selected authoritative skill sources.
- `syncProjectSkills()` — safely reconciles owned copies with project directories.
- `inspectProjectSkills()` — reports current, customized, missing, or invalid skill state.
- `renderAgentSkillCatalog()` — renders concise progressive-loading entrypoints.
