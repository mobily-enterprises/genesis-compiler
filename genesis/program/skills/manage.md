# Manage project Agent Skills

Installs Genesis workflow skills and authoritative technology skills without
shadowing or overwriting skills owned by the user, host, or another package.

## Sources

- `src/index/claude-hooks.js`

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
- Main: `src/index/agent-skills.js`
- `skills/genesis-project/SKILL.md`
- `skills/genesis-program/SKILL.md`
- `skills/genesis-deslop/SKILL.md`
- `skills/genesis-ui-pass/SKILL.md`
- `skills/genesis-identity-pass/SKILL.md`
- `skills/genesis-quality-pass/SKILL.md`
- `skills/genesis-data-pass/SKILL.md`
- `skills/genesis-security-pass/SKILL.md`
- `skills/genesis-ux-pass/SKILL.md`
- `skills/genesis-speed-pass/SKILL.md`
- `skills/genesis-test-pass/SKILL.md`
- `skills/genesis-ui-masterclass-pass/SKILL.md`
- `skills/genesis-review/SKILL.md`
- `skills/genesis-master-pass/SKILL.md`

## Public contract

Canonical skill content stays below `.agents/skills`. Synchronization exposes
these same directories through relative `.claude/skills/<name>` links for
native Claude discovery. It removes only exact generated links whose canonical
skill is gone. Existing user-owned Claude skill entries remain intact and
produce override diagnostics. No second copy of skill content is maintained.

`genesis init`, `genesis adopt`, `genesis migrate`, and `genesis stack add`
synchronize complete standard Agent Skill directories below `.agents/skills/`.
`syncSkills()` and `genesis skills sync` perform that synchronization alone
(`rootMode: "directory"` or `--root-mode directory` for a project nested inside
another project's repository, whose copies and OpenCode plugin then stay in that
folder),
with the OpenCode plugin, returning changed paths, diagnostics, and a fresh
inspection. They do not initialize hooks or other project files, migrate formats,
build indexes, install packages, or execute verification. A second
synchronization is a no-op.

The copies Genesis writes (`.agents/skills/genesis-*`, the manifest, the
`.claude/skills/genesis-*` links and the OpenCode plugin) come from the Genesis
that runs it, like `node_modules`, so projects ignore them instead of committing
them. `genesis skills sync` and `genesis init` append this block to `.gitignore`
when it lacks any of its lines, recognising the one projects already carry:

```gitignore
# Genesis writes its own Agent Skill copies here, from the Genesis that runs it; genesis skills sync regenerates them
/.agents/skills/genesis-*/
/.agents/skills/.genesis-managed.json
/.claude/skills/genesis-*
/.opencode/plugins/genesis-project-guidance.js
```

Session start runs the same synchronization when copies Git ignores are missing
or outdated and Git tracks no managed copy, so a fresh clone has its guidance
at the first agent start. Each skill file and Claude link is written atomically
(a temporary beside it, renamed into place), so Claude's session hooks
starting at once each leave whole files; there are no locks. Copies Git tracks
are source: session start never writes them.
Every project gets the Genesis workflow skills: the project and Program
skills and one for each pass. A selected Stack piece
may add one authoritative skill from Genesis or an installed npm package only
when it explicitly declares that skill. Selecting a technology does not imply
one. Generic official or host skills coexist normally and are not replaced by
home-grown Genesis variants.

Before the first Genesis operation, the project and cleanup workflow skills
direct agents to classify the repository from its root `package.json`. Only
Genesis's own source repository, whose manifest is named `genesis-compiler`,
uses `npm exec --no -- genesis <arguments>` without fetching or falling back to
another version. Every other repository, including one that declares
`genesis-compiler`, must skip `npm exec`, resolve an existing `genesis`
executable on `PATH` (inside Vibe64, the platform's), and invoke it directly; a
declared `genesis-compiler` serves only the project's own scripts. Neither a
Genesis operation nor the unsupported `genesis --version` flag is an
availability probe, and the skills never install or update Genesis merely to
satisfy an instruction. Successful selection is routine and remains
unnarrated: the skills report invocation details only when resolution fails or
the person asks, and never characterize direct `PATH` use as a fallback.
User-facing updates follow the configured Collaboration approach, including
technical depth and response length, and report concrete progress instead of
announcing that the agent is following guidance.
The project skill's implementation guidance has an application that must run
untrusted code declare its sandbox capability through its hosting platform's
own mechanism, in effect only once the deployment's owner approves it, and
forbids loosening a platform's sandbox or security settings, declaring a
runtime, permission or capability the platform lacks, or switching features
off to make a build or deploy pass; the agent explains the failure and asks the
person to decide.
It also puts host-level preparation beyond the package manager in one hosting
script per environment, `scripts/hosting/<host>.sh`, chosen by `HOSTING_SCRIPT`
and run from the platform's preparation step: only steps that differ between
hosts, only what the host offers, a loud plain failure where the host lacks
something, and no hosting script in applications, starters or templates that
need none.
The project skill's verification guidance ships a user-visible change with its
covering browser specs updated and run, has a failing spec classified as
outdated or a regression before any spec changes, and treats test resources a
managed host supplies as that host's contract, to be reported rather than
compensated for in the project. It verifies speed like behavior: a list, batch
or write change ships with a realistic-count test comparing its query count at a
few rows and at a realistic number, preparation, suite and slowest-file timings
that grow are traced to their cause instead of being absorbed by a longer time
limit, retries or smaller fixtures, a changed read narrowed in code moves into
the query, and a refactor's behavior list is walked again before completion is
reported. The project skill ships
`references/sanity-checks.md`, the stack-neutral guide to each check's
examples and outer limits, and links it for data access, tests, refactors,
screens and releases; initialization treats that file as a bootstrap path like
the skill's `SKILL.md`. The Deslop skill lists the behaviors in
scope with their tests before editing and confirms each afterwards, fixing an
uncovered one as a test gap with its own test.
When Deslop is requested directly, its workflow skill generates the canonical
Deslop prompt once in the same turn so selected Stack cleanup guidance and
project customization are included; an already-rendered Deslop task is not
generated again.
Its default scope is the invoking agent's own task changes across preceding
turns, including uncommitted work. Explicit commits or ranges override that
default. The skill requires the agent to establish ownership from task history
and preserve unrelated edits and the index, without requiring a clean worktree.

The small `.agents/skills/.genesis-managed.json` manifest records only copies
Genesis owns, and a copy it records is always Genesis's: synchronization
replaces one that differs, edited or unreadable, and removes it when its
component is deselected. A skill directory the manifest does not record is the
project's own and is never touched; `genesis-*` names are Genesis's, so a
project names its own skills otherwise. Skill validation requires standard
YAML name and description metadata, safe ordinary files, a directory name
matching the skill name, and relative Markdown references that exist inside the
same relocatable Skill root.

`inspectSkills()`, `genesis inspect skills`, and the skill portion of `genesis
check` compare the project copy with both its recorded ownership and its
currently selected source. A managed copy that differs, older or edited, is
outdated, not current, and so is a managed copy whose skill is no longer
selected, which synchronization removes; unmanaged copies remain preserved.
Outdated ownership metadata for an already-current copy is repaired without
replacing its files.
Inspection returns per-skill status for valid copies and diagnostics for missing
or invalid copies; its aggregate covers the copies Git does not ignore, with
precedence invalid, missing, outdated, unmanaged, then current. Copies Git
ignores are a local cache, reported apart as `ignored` (`none`, `current` or
`stale`). `genesis check` stays read-only and fails, with status `failed` and
exit 2, while that aggregate is missing or outdated, so tracked copies never go
stale silently beside a newer pin; ignored copies never fail it. While Git still
tracks any managed copy, `AGENT_SKILL_COPIES_TRACKED` names the fix:
`genesis skills sync`, then `git rm -r --cached --ignore-unmatch --` of the
managed paths, and a commit.

The manifest also records, as `genesisVersion`, the `genesis-compiler` release
of the Genesis that last synchronized the copies (the one that serves the
project); a manifest written before that has none and is read as before.
Genesis never downgrades: when the recorded release is newer than its own,
synchronization installs, replaces and removes nothing (deselected skills,
Claude links and the OpenCode plugin included) and leaves the manifest as it is,
and inspection reads the copies against that manifest alone, without this
Genesis's selection: each is current while it is as recorded, outdated once
changed, missing once gone (only that release or a newer one restores it), and
the OpenCode plugin is not compared with this Genesis's own; inspection adds an
`AGENT_SKILL_NEWER_GENESIS` diagnostic naming both releases. So a machine still
running an older Genesis, after a platform release pinned a newer one, never
undoes the newer copies; `genesis init` and the hosts' adapter refresh
(`syncAgentIntegrations()`) leave that plugin too. A recorded release no newer
than its own, or none, is synchronized as always, and the synchronization
records its own release.

The running compiler's package supplies the core skills to every project, in
every language, whatever `genesis-compiler` its `package.json` declares: a
declared release serves only the project's own scripts, and Genesis reads the
manifest only for its name. Genesis's own source repository, whose manifest is
named `genesis-compiler`, alone uses its source skills: the directories of its
`skills/` folder, which in every release are exactly that release's core
skills. Selected technology skills retain their declared source resolution. Updating the package remains separate from
synchronizing its project copies.

Context, prompt, and session guidance expose maintenance diagnostics without
changing source; session guidance regenerates only copies Git ignores. CLI text and JSON carry those same diagnostics. Synchronization
does not restart an assistant or rewrite its context; the person or host owns
the provider's supported refresh lifecycle.

## Implementation map

- `projectGenesis()` — finds the Genesis that serves the project (the running one, or Genesis's own source) and its core skills.
- `projectSkillPlan()` — resolves core and selected authoritative skill sources.
- `syncProjectSkills()` — safely reconciles owned copies with project directories, one atomic file write at a time.
- `syncManagedCopies()` — `genesis skills sync`'s and session start's sync: the skills, their links and manifest, and the OpenCode plugin.
- `ignoreManagedCopies()` — appends the managed copies' ignore block to `.gitignore` when it lacks any of its lines.
- `skillStatus()` — classifies ownership and freshness for both inspection and synchronization.
- `inspectProjectSkills()` — reports current, outdated, unmanaged, missing, or invalid aggregate state for tracked copies, the ignored copies' state apart, and tracked managed copies.
- `renderAgentSkillCatalog()` — renders concise progressive-loading entrypoints.
