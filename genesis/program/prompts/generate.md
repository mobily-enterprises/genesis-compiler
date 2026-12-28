# Generate an agent prompt

Combines explicit user intent with the relevant local explanation and selected
technology guidance for an agent the person already uses.

## Sources

- `src/index/subsystems.js`

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
- Main: `src/index/prompt.js`
- `src/index/stack.js`
- `src/index/engineering.js`
- `src/index/collaboration.js`
- `src/index/assets.js`
- `src/index/agent-skills.js`
- `src/index/code-index.js`
- `src/index/project-files.js`
- `src/index/paths.js`
- `prompts/work.txt`
- `prompts/start.txt`
- `prompts/start-new.txt`
- `prompts/start-existing.txt`
- `prompts/start-existing-uninitialized.txt`
- `src/index/passes.js`
- `src/index/pass-record.js`
- `src/index/master-pass.js`
- `src/index/changes.js`
- `src/index/pass-run-log.js`
- `src/index/breaks.js`
- `src/index/screenshots.js`
- `src/index/source-size.js`
- `src/index/source-explanation.js`
- `prompts/pass-report.txt`
- `prompts/pass-ledger.txt`
- `prompts/pass-screenshots.txt`
- `prompts/deslop.txt`
- `skills/genesis-deslop/SKILL.md`
- `skills/genesis-deslop/agents/openai.yaml`
- `prompts/ui-pass.txt`
- `skills/genesis-ui-pass/SKILL.md`
- `prompts/identity-pass.txt`
- `skills/genesis-identity-pass/SKILL.md`
- `prompts/quality-pass.txt`
- `skills/genesis-quality-pass/SKILL.md`
- `prompts/data-pass.txt`
- `skills/genesis-data-pass/SKILL.md`
- `prompts/security-pass.txt`
- `skills/genesis-security-pass/SKILL.md`
- `prompts/ux-pass.txt`
- `skills/genesis-ux-pass/SKILL.md`
- `prompts/speed-pass.txt`
- `skills/genesis-speed-pass/SKILL.md`
- `prompts/test-pass.txt`
- `skills/genesis-test-pass/SKILL.md`
- `prompts/ui-masterclass-pass.txt`
- `skills/genesis-ui-masterclass-pass/SKILL.md`
- `prompts/master-pass.txt`
- `skills/genesis-master-pass/SKILL.md`
- `prompts/program.txt`
- `prompts/blueprint.txt`
- `prompts/describe.txt`
- `prompts/review.txt`
- `skills/genesis-review/SKILL.md`

## Public contract

`inspectChanges({ projectRoot, rootMode, since, pass, stackPackages })` and
`genesis inspect changes --since <commit>` list the ranges a pass's run since that
commit reads (each changed source file's changed lines with 10 lines of context,
merged), the share of the source they cover and `fallback` at 50%, where the run
covers the whole app; `--pass review` leaves out the declared test files. A
since-run's prompt points at it, and its ledger lists those ranges.
`applyBreak`, `revertBreak`, `breakStatus` and `runWithBreak` (`genesis break apply|revert|status|run`)
make a deliberate break by swapping one exact text, recorded in `.git/genesis/passes/breaks.json` with one pass
holding breaks at a time, and revert it by that swap alone; `run` makes its breaks (one, or an array) in a
temporary worktree of HEAD holding the working tree's files as they are, its ignored ones linked (an ignored folder
is a folder of the copy's own holding a link per entry, so the copy's Git ignores it too) and the project's own
packages in `node_modules` linked to the copy's (a break in a file reached through a link to the working tree
goes in a copy of what the link leads to, `ownFile()`), runs its command there and deletes the copy whatever the command
does, so the working tree never holds the break.
`addScreen`, `listScreens`, `takeScreenshots`, `changedScreenshots`, `markViewed`, `handoverScreenshots`,
`screenshotPath`, `listScreenshots` and `pruneScreenshots` (`genesis shots screens|take|changed|viewed|handover|path|list|prune`)
keep the app's screen list, retake every screen with the project's camera command, list the screenshots whose sha256
changed since the previous commit, record views, refuse a handover with an unviewed changed screenshot or a stale
ledger of a Master pass still running, and prune by owner; a screenshot is valid only for HEAD with nothing uncommitted. A pass marked
`screenshots` gets the shared `SCREENSHOTS` section (`prompts/pass-screenshots.txt`), and the Master order keeps
them next to each other.
`logPassRunEvent({ projectRoot, rootMode, run, event })` and `genesis passes log`
append one checked event to a run's events file in Git's own directory and
write the status folded from every event (`genesis.pass-run.v1`), which
`inspectPassRun()` and `genesis inspect run` read, measuring each pass's `behindBy` against HEAD on each read (a
logged step measures it only on `settled`, `pass-end` and `end`, and writes it null otherwise); a `pass-end` ends the pass's open run of the kind it names or
is refused. The Master pass has no catch-ups: once a pass is done in the Master ledger the next starts, and its run over the
changes gives each pass its own request since the commit that pass was recorded at, and a pass with no recorded commit in
this history its whole run, which the MASTER PASS section says;
recording it without `--at` or `--seen` takes each settled pass's seen-through commit from that status, read by
`loggedPassRun()` from the events alone, when that run named every pass recorded, and leaves out the passes it skipped;
`shots handover` reads the run's state the same way, so neither pays Git processes per pass.

`generatePrompt()` returns a directly usable prompt for `start`, `work`,
`program`, `blueprint`, `describe`, `review`, or a pass: `deslop`, `ui-pass`,
`identity-pass`, `quality-pass`, `data-pass`, `security-pass`, `ux-pass`,
`speed-pass`, `test-pass` or `ui-masterclass-pass`, or the `master-pass` that
runs passes in turn.
`review` judges the tests: it runs the relevant ones and reports what ran and
what was not verified,
writes missing tests for changed behavior and treats a change
that deletes, skips or loosens a test or raises a time limit as a finding, read
from the change's own diff; the suite itself (its speed, cost, isolation and
every test file) is the Test pass's, and the review knows the test files from
the Stack's `## Test locations` (listed by `inspect tests`), judging the whole
suite only where none are declared; for each defect it writes the failing
test first, then fixes the code. It also asks for what makes requests slower
than their work, such as query counts that grow with the rows, history-sized
access checks and paths never tested at realistic counts, for reads narrowed in code instead of the
query and capped reads used as if complete, for behavior a refactor dropped, for
declared constraints nothing enforces or access taken from client-sent ids, and
for structure beyond the change (the project's lint and checks, a table without
one owner that every query goes through, whole-population work inside a
request), each judged against the project skill's sanity checks guide. `deslop`
reports the behaviors it checked before and after the cleanup and fixes a
defect it finds as a separate fix with its own test. `describe` asks an agent to
create or refresh the complete non-technical Blueprint and useful subsystem
Program together. For a codebase too large for careful inspection in one pass,
that prompt lets the agent choose and coordinate subagents while remaining
responsible for one coherent result and explicit uncertainties. Generation
itself is read-only. Missing declared resource inputs and invalid optional
Program material appear as warnings rather than invented values or model
failures. Resource inputs are checked against the `environment` the caller
passes as the Env the project's commands receive (the CLI passes its own);
without one, `resourceInputs()` reports them `unknown` (`Env not visible to
Genesis`) and warns of nothing missing. A resource the host names in
`pendingResources` as created at the session's first command is `pending`, with
that message, never missing. Every task except the non-technical Blueprint task receives effective
selected Stack Guidance, once, in its `SELECTED STACK GUIDANCE` section: the JSON `stack.components`
(`stackPromptContext()`) name each component by id, description and requirements without repeating its
Guidance, and Adoption guidance reaches only the adoption workflow's own section. Standalone prompts receive the universal engineering
gate, selected versioned profile, and portable collaboration approach. A
persistent host may declare that stable session context is already installed;
Genesis then omits the Engineering and Collaboration blocks and their JSON
facts from that task prompt. Prompts identify standard project Agent Skill
entrypoints and keep their optional references progressively loadable instead
of embedding every technology manual.
The `work` task composes effective Stack Post-change guidance into the same
implementation turn. The `deslop` task is always explicit and defaults to the
invoking agent's own changes for the current task across preceding turns,
committed or uncommitted. Explicit commits, first-parent counts, and ranges
take precedence regardless of authorship. The installed skill establishes
ownership from task and edit history, preserves unrelated edits and existing
staging, and asks for scope when ownership is unclear. It permits a dirty
worktree and leaves cleanup uncommitted. Genesis supplies the invariant
behavior-preserving contract while selected Stack Deslop prose adds
technology-specific cleanup guidance. The installed Deslop skill generates
this canonical prompt once when invoked by a direct agent request; a task whose
Genesis context already identifies `deslop` follows the rendered prompt
without recursively generating it.
Every pass is one entry of a single table (task, title, description,
recommendation hint, pass request naming the whole app, Stack section and
prompt heading), from which the prompt tasks, the passes' Stack fields and core
skills follow. A bare Deslop or UI pass task keeps the agent's own changes as
its default request, and a bare review keeps its own; every other pass's task
defaults to the pass's run over the whole app. Each pass composes its selected
Stack section under its own heading. `inspectPasses()` and `genesis inspect passes` return that table with each
pass's skill, whether the selected Stack guides it, whether it takes
screenshots, when it last finished and its runs (`genesis.passes.v1`), so a host
lists the passes and decides when to recommend one without naming them. Every
pass is always available. A pass offers up to two runs: the whole app (`<pass
request>`), and, once a commit in `HEAD`'s history marks its last completed run,
the changes since that commit judged against the whole app (`<pass title>: the
changes since commit <commit>, judged against the whole app.`);
`passRecordStarts()` finds that commit from the pass record.
`requestedRun()` recognises a pass run in a request, alone or as its last
paragraph: the pass request (the whole app), the changes since any commit in
`HEAD`'s history (`runRequest()`), or the diff since a base commit
(`baseRequest()`), which `genesis pass review` asks the Review and Deslop of a
run's own changes for; it refuses a commit that is not one of this repository's,
or, for a run since it, one outside `HEAD`'s history, with
`PASS_REQUEST_INVALID`. Any other request runs the task, never a pass run. A
pass run's prompt gets a `PASS RUN` scope section (`passRunScope()`); the whole
app and a run since a commit also get `PASS LEDGER`: the run's checklist file
and working folder in Git's own directory, then `prompts/pass-ledger.txt` (start
the run with `genesis pass start`, read every ledger file in full and tick it,
fix and commit as it goes with a test that fails first for each behaviour fix,
record each finding with `genesis pass finding ... --commit` or `--reason`, then
`review`, `step reviewed`, `verify` and `finish`; under a host
(`GENESIS_PASS_HOST`) the agent reads, fixes and records findings, and the host
runs the rest). A base run has no ledger: it starts from `git diff <base>`.
Every pass task's prompt carries `prompts/pass-report.txt` as `PASS REPORT`: a
pass never stops to ask; it takes its recommended option and lists it under
"Decisions taken", puts only what it cannot do itself in `later.md` in its
folder, fixes what it finds within its scope, lists what lies outside it, and
reports its method and coverage in numbers. The whole suite runs once, as the
final check, without asking. A pass records itself only through `genesis pass
finish` (see `genesis/program/passes/run.md`).
A pass marked `onlyWhenNamed`, the identity or the UI masterclass pass, runs
only when a person names it: its `recommend.when` is `on-request`, and a Master
pass that names no passes leaves it out (`masterSelection()` returns it as
`left`, and `masterPassSection()` says so).

A run over the changes since a commit (a pass's or a base, or a Master pass
since its last completed run) carries `scopedProgramContext()`: the subsystems
and Program modules those changes touch (`changedSince()`) in full, a module
when they touch its Program file or a cited source, a subsystem when they touch
a project source in its directory (`subsystemOwning()`, the same
deepest-directory rule as a module's main source) or one of its modules; every
other subsystem only as its id and directory and every other module only as its
path and subsystem, with a `scope` line giving the counts. A whole-app run
carries the complete Program.
The Master pass (`MASTER_PASS` in `src/index/passes.js`, task `master-pass`)
runs passes one after another as the pass queue, in one fixed order (review,
test, security, data, speed, quality, user experience, identity, UI
masterclass, UI, Deslop). The listing gives it as `master`: the passes it runs
in that order as `passes`, but those that run only when named, listed apart as
`onlyWhenNamed`; its last run and the passes it ran; and its runs, the whole app
and, once a Master pass is recorded, the changes since it, each with `request`
and `selectedRequest`, which names the chosen passes in brackets after "Master
pass". `masterSelection()` reads that request and refuses any other, or a name
no pass has. Its prompt's `MASTER PASS` section lists the selected passes and
the two commands that run them, `genesis pass queue add <passes>
(--whole | --since-last) --verify end` and `genesis pass queue next` (under a
host, the host runs the queue), with `--connected-root` for each repository the
app is built from added to each pass's prompt command; it never copies the
`PASS LEDGER` guidance, which each pass's own prompt carries.
The listing leaves every whole run unsized, so it reads no source file and
starts the same processes whatever the number of files; a Master run since its
last completion is sized with `files` and `lines`, also in its label, by
`sourceLinesOf()`, which reads only the files `git diff <commit>` touches and
the untracked ones that are the project's own source (outside Genesis's own
files, the Stack's package folders from `stackPackageRoots()` and lockfiles). A
host whose app is built from other repositories (its copies of connected
repositories) passes their absolute roots as `connectedRoots` to the listing and
the prompt alike (`genesis prompt --connected-root <absolute path>`, repeatable),
checked by `connectedSourceNames()`, and `passRunScope()` names
them in a whole run's scope (`../connected/<name>`), so its ledger lists their
files; `masterPassSection()` adds `--connected-root` for each to every pass's
`prompt --task` line, so a Master pass's passes cover them too. `projectSourceLines()` walks the whole source for `inspect changes`,
whose fallback share needs it, counting a file Git's status shows unchanged by
its blob id from line counts kept in the repository's Genesis cache
(`<git-common-dir>/genesis-cache/source-lines/`), so its content is read only
the first time it is seen.
Code-aware prompts identify both derived City files and the Genesis `index`
operation for finding an existing function before another helper or public
operation is introduced. They take Machine City's indexers from the Stack and
Program City's status and operation count from the Program they already read:
composing a prompt never builds or reads the code index, so its work does not
grow with the codebase, and the index's diagnostics belong to `index`, which
builds it. Generated instructions name Genesis operations
independently of a machine-global executable; project session guidance and
installed workflow skills supply the invocation: the `genesis` on `PATH`, or
`npm exec --no -- genesis` in Genesis's own source repository.

`start` is the first-turn contract shared by Genesis CLI users and hosts. It
classifies an initialized source as new or existing from its selected Stack and
Git-visible project paths without building or reading the structural code
index, then appends exactly one project-kind launcher to the small common
launcher. New projects alone receive the product questions, live Stack catalog,
and engineering-profile catalog. Existing projects receive no new-project
launcher or catalog. Their context keeps the full Blueprint, selected component
descriptions, and only Program status, subsystem names, and a module count; it
omits Program files, modules, sources, project Stack operations, duplicated
guidance fields, and the Agent Skill catalog. Exact Program modules, contracts,
indexed functions, verification commands, and applicable skills are loaded on
demand with path-focused `context`. Full effective selected Stack Guidance
remains outside JSON, once, with a heading for every component that contributes
it. Existing projects direct an unselected technology request through the
Genesis `stack list` operation before selection. The new-project launcher asks
what is being built, who or what uses or invokes it, and its first observable
useful outcome before technology research or source creation. A `work` request for an
implementation-free project with no selected Stack is routed back through this
opening contract, even when the Blueprint already has a description, so the
agent cannot skip explicit Stack selection. It also owns the adoption
conversation for an existing codebase that does not yet have Genesis.

Once product direction is established, `start` and `work` direct the agent to
follow one smallest implementation path through selected technology guidance,
or authoritative documentation for an unmatched technology, read only what
that path requires, and broaden research only for one concrete failure. Before
completion, the work prompt compares requested observable behavior, required
inputs and resources, declared project operations, and focused evidence with
what actually exists and reports anything not proven.

When the request explicitly names an unselected technology, the opening and
session guidance makes `genesis stack list` the first technology action. One
exact catalog match is presented for confirmation, then a confirmed choice is
selected through `genesis stack add` with its dependency closure. The agent
follows the returned preparation prompt in the same task, making each
materialized project contract true or replacing a complete section with
evidenced reality, and then loads `genesis context` and any applicable
component-declared skill. Those explicit contracts and the resulting
technology-owned guidance, rather than the component id, determine dependency
preparation and operations. A declined or unmatched choice continues through
ordinary authoritative technology documentation without an invented component
or repeated prompt.

## Implementation map

- `requestText()` — validates and supplies the task's explicit/default request.
- `stackPromptContext()` — the JSON Stack facts: components without their guidance text, sections, defaults, resources, files and extensions.
- `resourceInputs()` — checks declared resource inputs against the Env the caller says commands receive, or reports them unknown; a resource the host creates at the session's first command is pending.
- `passRuns()` — writes each pass's runs and their requests: the whole app and the changes since its last completed run, both read file by file.
- `masterRuns()` — writes the Master pass's runs, each with the request for the passes a person chooses.
- `masterSelection()` — reads the run and the passes a Master pass request asks for, in the Master order, refusing any other.
- `masterPassSection()` — lists a Master pass's passes in order and the queue commands that run them.
- `projectSourceLines()` — walks the project's own source once, giving each text file's line count for `inspect changes`' share.
- `sourceLinesOf()` — the line counts of only the given files that are the project's own source, for the Master run since its last completion.
- `connectedSourceNames()` — names the repositories the app is built from relative to the project's root, refusing a root that is not absolute.
- `requestedRun()` — recognises a pass run in a request, alone or as a host-framed request's last paragraph: the whole app, the changes since a commit in `HEAD`'s history, or the diff since a base.
- `sourceExplanationGuidance()` and `sourceExplanationReviewGuidance()` — the optional, read-only guidance a host gives a model to explain a file or a selection of source, and to review such an explanation, versioned by `SOURCE_EXPLANATION_PROMPT_VERSION`; never Program material or coding-agent context.
- `passRunScope()` — states a pass run's scope in the prompt's `PASS RUN` section.
- `scopedProgramContext()` — gives a run over changes the subsystems and Program modules they touch in full and names the rest by path.
- `ledgerGuidance()` — gives a pass's run its checklist file and working folder in Git's own directory, then the shared `PASS LEDGER` guidance.
- `passRecordStarts()` — finds where each pass's run since its last completed one starts: the commit its entry names, while `HEAD`'s history holds it, or the commit that carries its entry, and the commits since.
- `startInstructions()` — combines the common opening launcher with exactly one project-kind launcher.
- `startProgramContext()` — reduces opening Program context to status, subsystem names, and a module count.
- `startStackContext()` — exposes only selected component identities and descriptions in opening JSON.
- `generateStartPrompt()` — classifies the project and builds its kind-specific opening prompt.
- `classifyProjectKind()` — cheaply and consistently separates new from existing projects without hashing or parsing their files.
- `observeProgram()` — makes fallible Program material safe prompt context.
- `renderPrompt()` — assembles instructions, request, structured context, effective collaboration, engineering, and Stack guidance, skills, same-turn Post-change guidance, and cleanup-only overlays.
- `inspectProjectSkills()` — validates and lists the project skill entrypoints.
- `codeIndexContext()` — names both City files, Machine City's indexers and Program City's operations, and identifies the function-query operation, without building or reading the index.

Subsystem identities, responsibilities, Program membership, and table associations
come from `genesis/subsystems.md`. Missing or inconsistent mappings are reported;
Program directories never supply inferred ownership. Relevant context and
maintenance prompts carry this authored map alongside Program.
