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

The project and cleanup workflow skills direct agents to run a repository's
local Genesis package through `npm exec --no -- genesis <arguments>` without
fetching another version. They permit bare `genesis` only when it is already on
`PATH` and never install or update Genesis merely to satisfy an instruction.
When Deslop is requested directly, its workflow skill generates the canonical
Deslop prompt once in the same turn so selected Stack cleanup guidance and
project customization are included; an already-rendered Deslop task is not
generated again.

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
