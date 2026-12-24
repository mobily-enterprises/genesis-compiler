# Check project structure and evidence

Reports mechanically observable Genesis state without claiming that prose and
software are semantically correct.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
- Main: `src/index/check.js`
- `src/index/project-format.js`
- `src/index/git.js`
- `src/index/test-locations.js`
- `src/index/collaboration.js`
- `src/index/engineering.js`
- `src/index/program.js`
- `src/index/project-state.js`
- `src/index/project-inspection.js`
- `src/index/stack-preflight.js`
- `src/index/agent-skills.js`

## Public contract

`inspectTests({ projectRoot, rootMode, stackPackages })` and `genesis inspect tests`
list the project's declared test files: the Git-visible files at or below each
`## Test locations` entry of `genesis/stack.md` (each a backticked file or folder
ending in `/`, or `- Nothing.`), as `{ declared, locations, files }`, one file per
line on the command line. An undeclared section gives `declared: false` and no
files; a malformed entry is refused with `TEST_LOCATIONS_INVALID`, including a
path that is not canonical (`./`, `//`) and a folder written without its `/`. The review
leaves exactly these files out of its ledger.

`inspectProjectFormat({ projectRoot, rootMode })` exposes the existing format reader through
the library entry point. By default it discovers the Git repository using the ordinary trust
boundary; `rootMode: "directory"` reads an explicit absolute directory without
Git, with the Stack-section rules. It reads the format marker, checking only for Genesis source existence
when the marker is absent. It does not enumerate source, load a Stack catalog,
parse guidance, write files, or cache the result. Its projection matches the
`projectFormat` field from full inspection, including diagnostics and actions.

Opening inspection classifies existing application content without collecting
dependency paths under `node_modules`. Git excludes those paths before returning
its file lists; ignored application files elsewhere still prevent treating an
existing project as empty or eligible for a starter. Readers that need only the
content kind (the session guide's opening state, the new/existing classification)
list ignored files only when no visible file is project content, because Git
still walks ignored dependency trees to list them; full inspection counts every
existing path.
The exact ignored OpenCode plugin-install scaffolding remains bootstrap content
only when its generated ignore file, plugin-only manifest and npm lockfile agree.
Authored OpenCode files and customized manifests retain the existing-content gate.
Opening inspection reports identical diagnostics only once across its readers;
diagnostics with different codes, messages or details remain separate.

`check()` first returns a `projectFormat` projection containing the marker path,
status, recorded project version, supported version, and corrective action a
host should take. Current and genuinely uninitialized projects
continue through the ordinary structural inspection. Unversioned and older
projects require attention and name migration as their action; a newer project
is blocked and names a Genesis update; a malformed marker is invalid and names
repair. While formats do not match, other project areas are reported as unknown
rather than interpreted through an incompatible grammar.

For a compatible format, `check()` reports Blueprint, Collaboration,
Engineering, and Stack validity, Program structural state, selected Agent Skill
state, declared environment-input presence, and verification evidence as
current, stale, missing, invalid, or unconfigured.
Environment inputs are checked against the `environment` the caller passes as
the Env the project's commands receive; `genesis check` and `genesis migrate`
pass the CLI's own shell's. Without one, a Stack that declares resources reports
`resources` and `environment` as `unknown` and no `STACK_RESOURCE_MISSING`,
since Genesis's own process environment is not that Env.
It also reports whether consumer-owned Stack sections compose unambiguously,
without validating their private schemas. Proposals that selected
components make but the project has not adopted require attention as
`STACK_SECTION_PROPOSALS_PENDING`; they are neither inherited silently nor a
reason to treat the Stack as invalid. Competing proposals the project has not
decided between, including those a later catalogue release introduces, likewise
require attention as one `STACK_SECTION_DECISION_PENDING` warning per heading,
quoting each proposal; the Stack stays valid.
Optional missing or stale material requires attention; malformed required
structure is invalid.
A selected managed Agent Skill copy Git tracks fails the check while missing or
outdated and names `genesis skills sync` as the narrow repair; a managed copy
that differs, edited or not, is outdated. Copies Git ignores are a local cache
whose state never fails the check, and tracked copies add
`AGENT_SKILL_COPIES_TRACKED`, which names the `git rm -r --cached` that untracks
them. The check writes nothing.

## Implementation map

- `inspectProgram()` — validates operation-module shape and cited source existence, checking a module's sources concurrently and reporting the first problem in citation order.
- `inspectProjectAtRoot()` — runs opening inspection on a resolved root, optionally without counting existing paths.
- `inspectProjectSkills()` — validates selected project skill structure and ownership state.
- `inspectVerification()` — compares recorded evidence with current code and Stack.
- `inspectProjectFormatAtRoot()` — classifies the marker before format-dependent project material is read.
- `formatMismatchResult()` — returns the host-facing action and leaves incompatible areas unknown.
- `invalidResult()` — returns a bounded structural diagnostic for early failures.
