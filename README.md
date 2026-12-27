# Genesis

Genesis is an agent-independent prompt, code-index, and verification companion
for local codebases. It combines product intent, concise codebase explanation,
selected technology guidance, an existing-function inventory, and an optional
user request into a complete prompt for the coding agent you already use.

Genesis outputs text. The agent or host you already use owns execution and
interaction.

The useful mental model is:

- **Genesis describes** the product, selected technology, project operations,
  existing code, and checks.
- **Your coding agent implements** the application and follows the prompts
  Genesis returns.
- **The relevant tool or host executes** setup, run, preview, deployment, and
  other consumer-owned operations. Genesis itself executes only the commands
  explicitly listed under `## Verification`.

## Project files

```text
genesis/
  version            project-file format version used for deterministic migrations
  blueprint.md       non-technical product intent
  collaboration.md   project-wide communication choices and authored requirements
  engineering.md     selected engineering profile and project-specific requirements
  stack.md           selected components, resources, verification, and project-owned operation contracts
  stack/             optional per-component Description, Guidance, Adoption, Post-change, and pass customization
  subsystems.md      authored responsibilities, Program membership, and data ownership/use
  passes.json        when each pass Genesis 1.10.21 knew was last recorded as finished (absent until one is)
  passes-added.json  the same for every pass added since, such as the review and the Master pass
  program/           concise public-operation explanations
.agents/skills/
  genesis-*          Genesis workflow skills
  <technology>/      authoritative skills installed by selected Stack pieces
.codex/hooks.json    project-local Codex lifecycle integration
.claude/settings.json project-local Claude Code lifecycle integration
.opencode/plugins/   project-local OpenCode lifecycle integration
.genesis/            local, git-ignored (`genesis init` adds the ignore lines; `genesis index` reports CITY_FILES_TRACKED while Git tracks a City)
  machine-city.json  derived detailed source and function map
  program-city.json  derived simple subsystem and operation map
  call-web.json      derived function call web (`genesis index --call-web`)
```

Program paths describe public operations rather than languages or source
layout:

```text
genesis/program/notes/list-notes.md
genesis/program/notes/create-note.md
```

The directory organizes explanations; `genesis/subsystems.md` assigns each
module to one directory-bound subsystem. Each file describes one public
operation provided by that subsystem: an exported method, API action, route,
command, UI operation, or equivalent entry point. Each module cites one or more
real files under `## Sources`. Every module requires exactly one
`- Main: \`path/to/source\`` bullet naming its implementation's reading anchor.
The main source belongs to the module's owning subsystem; other source bullets
may cite shared libraries. It need not be an executable entry point. Existing
modules need an explicitly chosen anchor before their Program can validate;
indexing never guesses from source-list order. There is no 1:1 source mapping: one operation may
span several files, helper files may be omitted, and one source may support
multiple operations.

An optional `## Implementation map` records only the internal helpers and seams
that materially help a future agent change or debug that operation. It is
informational, not part of the public contract, and `check` does not pretend to
prove it current. Program omits incidental framework glue, generated files,
tests, fixtures, and migrations. It is useful documentation, not proof that it
completely or correctly explains the implementation.

## Quick start

For ready-made applications and the shared new/existing-project workflow, see
[Project opening and templates](docs/templates.md). Templates belong to Genesis
and work through the CLI or any host that integrates Genesis.

Genesis requires Node.js 22 or newer and Git.

Install the framework-neutral compiler and the optional first-party technology
catalog as separate packages:

```bash
npm install --global genesis-compiler genesis-stack
```

`genesis-compiler` has no runtime dependency on `genesis-stack` or on any framework.
The catalog is static Markdown and contains the complete curated set of
language, database, UI, and framework pieces. A host may supply another catalog
through the same contract.

### Try a new project with Codex, Claude Code or OpenCode

Create an ordinary empty Git repository:

```bash
mkdir genesis-jskit-test
cd genesis-jskit-test
git init
genesis init
```

Start Codex, Claude Code or OpenCode in that directory. For a useful discovery test, begin
with a deliberately incomplete request:

> I want to build something with JSKIT.

The agent should not start surveying frameworks or creating source. It should
first ask what is being built, who or what will use it, and the first useful
observable outcome. When it recognizes `jskit` in the live Stack catalog, it
should ask before adding it.

For a faster end-to-end test, give it the important product facts directly:

> Build a private contact manager with JSKIT and MySQL. Signed-in people can
> create, edit, search, and delete their own contacts. The first useful outcome
> is registering, signing in, and saving one contact.

The agent should propose the matching Stack selection and wait for confirmation.
After you answer yes, it should run `genesis stack add`, receive the preparation
prompt as command output, and continue that prompt in the same task. There is no
synthetic follow-up turn.

If you prefer to drive the CLI yourself, the equivalent shortest selection is:

```bash
genesis stack list
genesis stack add jskit-mysql
```

`jskit-mysql` brings in its declared dependencies: `mysql`, `jskit`, and
`nodejs`. The second command changes `genesis/stack.md`, synchronizes any
component-declared Agent Skills, and prints one preparation prompt. Genesis
does not execute that prompt or start an AI. Paste it into your agent if you ran
the command yourself; if the agent ran the command, it already has the output.

Review the resulting source and contracts, then inspect and verify them:

```bash
git diff
genesis check
genesis inspect environment
genesis inspect section Outputs
genesis verify
```

`check` reports structure and recorded evidence. `verify` runs only the finite
commands recorded under the project's `## Verification` section; neither
command claims that the whole product is correct.

### Adopt an existing codebase

For an existing codebase, `adopt` is the direct entry point:

```bash
cd my-existing-project
git init                         # if needed
genesis adopt "Optional product guidance"
```

It preserves the implementation, initializes the Genesis files and local
hooks, and prints the `adopt` prompt. That prompt imports the existing
application's factual Stack declarations—including environment/resources,
verification, and consumer-owned opaque sections—then creates the first useful
Blueprint and Program. Give it to the agent already working in the repository.
Adoption edits Genesis metadata only; implementation modernization remains a
separate, explicitly approved port. “Adopt” never moves the project.

You may write `genesis/blueprint.md` yourself, but normal new-project use can
let the opening conversation establish it from your answers before source is
created.

Codex users may also install Genesis's optional discovery plugin once:

```bash
genesis codex install
```

When Codex opens a nonempty Git project without `genesis/blueprint.md`, the
plugin's `SessionStart` hook runs before the first user prompt and asks the
assistant to recommend preparing the existing project for guided editing in
product language. Codex cannot display an ordinary assistant reply until the
user speaks, so the recommendation appears in its first reply. If approved, the
assistant runs `genesis adopt`; the person need not know Genesis terminology or
type a command. It never runs adoption without approval and does nothing in an
empty or already-adopted project.

`genesis init` creates an empty Blueprint, a focused engineering approach, an
empty optional Stack, the current `genesis/version`, fourteen project Agent Skills,
and project-local guidance adapters for Codex, Claude Code and OpenCode. The skills are ordinary
[Agent Skills](https://agentskills.io): `genesis-project`, `genesis-program`,
and one for each pass (`genesis-deslop`, `genesis-ui-pass`, `genesis-identity-pass`,
`genesis-quality-pass`, `genesis-data-pass`, `genesis-security-pass`, `genesis-ux-pass`, `genesis-speed-pass`, `genesis-review`, `genesis-test-pass` and `genesis-ui-masterclass-pass`), and `genesis-master-pass`, which runs them in turn, each with standard `SKILL.md` and
`agents/openai.yaml` metadata. Open `/hooks` once in Codex to review and trust the guidance hook;
Claude Code loads its project hooks and OpenCode discovers its local project plugin automatically. All three use the same
Genesis-owned operating guide for new sessions and after compaction. When the
optional first-party catalog is installed beside Genesis, that guide includes
only its current component ids. If a named technology exactly matches an
unselected component, the agent asks before selecting it, then loads its Stack
context and any skill it declares. No technology is assumed until you confirm
Stack selection:

```bash
genesis stack add nodejs
# or, with dependencies resolved automatically:
genesis stack add jskit-mysql
```

Genesis does not install substitute generic `nodejs`, `vue`, `php`, or similar
skills. Official, user, or host skills retain their normal names. A Stack piece
may instead name one authoritative technology skill; Genesis copies that
complete directory into `.agents/skills/`, including its `references/`,
`scripts/`, `assets/`, and agent metadata. Every relative Markdown link and image
must resolve within that same Skill directory after relocation; a missing
target or path that escapes the Skill root makes the Skill invalid. The agent
loads valid resources only when the Skill requires them. A technology does not
need a Skill to be selectable: the curated JSKIT and Vue pieces link their
authoritative framework documentation through Stack prose and declare no Skill.
A piece's optional `## Guidance` is concise supplemental
project-work guidance; it does not create or replace a generic technology
skill.

The copies Genesis writes into a project are generated from the Genesis that
runs it, like `node_modules`, so projects ignore them instead of committing them.
`genesis skills sync` and `genesis init` append this block to the project's
`.gitignore` when it lacks any of its lines:

```gitignore
# Genesis writes its own Agent Skill copies here, from the Genesis that runs it; genesis skills sync regenerates them
/.agents/skills/genesis-*/
/.agents/skills/.genesis-managed.json
/.claude/skills/genesis-*
/.opencode/plugins/genesis-project-guidance.js
```

`genesis skills sync` writes them all (the skills, their manifest, the Claude
links and the OpenCode plugin), and the next session start regenerates ignored
copies that are missing or outdated, so a fresh clone has its guidance at the
first agent start. `genesis check` stays read-only and reads ignored copies as a
local cache: their state never fails it. Copies Git still tracks are checked as
before, and `AGENT_SKILL_COPIES_TRACKED` names the fix: `genesis skills sync`,
then `git rm -r --cached --ignore-unmatch -- '.agents/skills/genesis-*'
.agents/skills/.genesis-managed.json '.claude/skills/genesis-*'
.opencode/plugins/genesis-project-guidance.js`, and a commit.

`.agents/skills/.genesis-managed.json` records only copies Genesis owns, and
the `genesis-compiler` release that last synchronized them (`genesisVersion`).
A copy it records is always Genesis's: sync replaces one that differs, edited
or not, and removes it once its component is deselected. A skill it does not
record is the project's own, and Genesis never touches it; `genesis-*` names
are Genesis's, so a project names its own skills otherwise. Genesis never
downgrades: a Genesis older than the recorded
release leaves every copy as it is (`genesis skills sync` changes nothing) and
reports `AGENT_SKILL_NEWER_GENESIS`, so a machine still on an older release
never undoes a newer one's skills. `genesis check` fails (status `failed`, exit 2) while a
selected managed copy Git tracks is missing or outdated against the Genesis that runs it, so tracked
copies never go stale beside a newer pin. Where agents start without `genesis` on `PATH`, the project's agent hooks
load the `genesis-compiler` the project installs: declare it at the version the project pins and install
it, or sessions start without Genesis's guidance. After updating Genesis or a selected
skill package, run `genesis skills sync` to refresh only those skill directories
and their ownership manifest. Repeating it makes no changes. It does not install
packages, initialize project files, migrate contracts, rebuild indexes, or run
verification.

Every project uses the running compiler's packaged skills, whatever its
language and whatever `genesis-compiler` its `package.json` declares: a project
never needs to declare Genesis, and a declared release serves only the
project's own scripts. Genesis's own source repository, whose `package.json` is
named `genesis-compiler`, alone uses its source skills.

Inspection and context generation remain read-only and report skill
maintenance diagnostics. Session hooks report them too, and regenerate only the
copies Git ignores (never a tracked source file). An assistant that already loaded old skills
needs its supported context refresh before using their replacement; changing
files alone does not refresh its existing context.

## Commands at a glance

| Command | What it does |
| --- | --- |
| `genesis init` | Initializes Genesis files, workflow skills, code indexes, and local Codex/Claude Code/OpenCode guidance in a new or current-format project. It selects no technology. |
| `genesis adopt [guidance...]` | Initializes an existing codebase and prints the prompt for describing its real product and operational contracts without moving or modernizing source. |
| `genesis codex install` | Installs the optional Codex discovery plugin that recommends adoption for nonempty projects without Genesis. |
| `genesis engineering list` | Lists the installed engineering profiles. |
| `genesis engineering show [profile]` | Shows one profile, or the current project profile when omitted. |
| `genesis engineering set <profile>` | Records the selected engineering profile while preserving project-specific requirements. |
| `genesis stack list` | Lists technology components from the installed Stack catalog. |
| `genesis stack add <piece...>` | Resolves component dependencies/conflicts, records the selection, materializes missing project contracts, synchronizes declared skills, and prints the one-time preparation prompt. It does not install application packages or run an agent. |
| `genesis skills sync` | Appends the managed copies' ignore block to `.gitignore` when missing, and regenerates the managed copies (skills, manifest, Claude links, OpenCode plugin), preserving skills the manifest does not record. |
| `genesis pass start <pass> (--whole\|--since <commit>\|--since-last) [--request "<text>"]` | Starts a pass's own run and writes its ledger of files to read, in the pass's state in Git's own directory (or `--state-dir`, `$GENESIS_PASS_STATE_DIR`). Refuses while a run is open, an unknown pass, `--since-last` with no record, and a dirty tree. Every `pass` command takes `--state-dir` and `--json`, exits 0 when done and 2 on a refusal, which changes nothing. See docs/passes.md. |
| `genesis pass status [<pass>]` | Shows the open run's steps: which hold and which are missing, a stale one among them. |
| `genesis pass tick\|add\|leave-out <file>...` | Ticks files read in full, adds files to the ledger, or leaves them out with `--reason` (waiting for a person unless `--by person`). |
| `genesis pass fix add\|check\|dismiss` | Adds a finding with its tests, proves it (`check <n> --commit <sha>`: its test fails on the commit's parent with the commit's tests laid on it, and passes at the commit), or dismisses it with a reason. |
| `genesis pass step fixed\|reviewed\|verified` | Records a step, in order; `reviewed` takes `--through <sha>`. |
| `genesis pass review` / `genesis pass verify` | Prints the prompt of the Review and Deslop of the run's changes; runs the Stack's Verification and records it. |
| `genesis pass finish [--no-next]` | Refuses until every step holds, nothing waits, no finding is open, no break is applied and the tree is clean and verified; then records the pass as `passes done <pass> --at <HEAD> --commit` would, naming the commit it was verified on, closes the run and starts the queue's next item. |
| `genesis pass abandon <pass> --reason "<why>"` | Closes the open run unfinished. |
| `genesis pass queue [add\|next\|clear]` | The queue of passes to run one after another, in the Master order: `add <pass>... (--whole\|--since-last) [--verify each\|end]`, merged and never twice; `next` starts the next. |
| `genesis passes done <pass...> [--at <commit>] [--commit]` | Records that passes finished now, in `genesis/passes.json` or, for a pass added since Genesis 1.10.21, `genesis/passes-added.json`; each counts from the commit that carries its record, or from the `--at` commit. `--commit` commits the record files alone. `genesis pass finish` runs it at a pass's last step; by hand it records a pass outside the procedure. |
| `genesis passes done master-pass <pass...> [--at <commit>] [--commit]` | Records that a Master pass was declared finished now, with the passes it ran, and each of those passes. |
| `genesis passes done --request <run request> [--at <commit>] [--commit]` | Records the passes a run request ran, recognised as its prompt recognises them; a request that is not a pass run records nothing and exits with status 3. |
| `genesis context <path...>` | Returns path-focused Program explanations, indexed functions, selected technology guidance, exact project contracts, and relevant skills. |
| `genesis index [--call-web] [function-or-path...]` | Regenerates the derived code indexes and optionally searches the existing function/method inventory. `--call-web` also writes the derived function call web. |
| `genesis inspect environment` | Reports declared resources, public defaults, missing input names, and environment-file paths without returning secret values. |
| `genesis inspect skills` | Reports selected skill freshness and ownership without changing files. |
| `genesis inspect passes` | Lists every pass with its title, description, recommendation hint, Stack guidance, last run, the runs it offers, and why the Genesis that serves the project cannot run it, if it cannot (only Genesis's own source can lack one). |
| `genesis inspect tests` | Prints the project's declared test files, one per line: the Git-visible files (tracked, and untracked but not ignored) at or below each `## Test locations` entry of `genesis/stack.md`, sorted. Prints nothing when no locations are declared. `--json` gives `{ inspection: "tests", declared, locations, files }`; the library call is `inspectTests({ projectRoot, rootMode, stackPackages })`. The review leaves exactly these files out of its ledger. |
| `genesis inspect changes --since <commit>` | Lists the ranges a pass's run since that commit reads: each changed source file's changed lines with 10 lines of context, their share of the source, and whether the run covers the whole app instead (at 50%). `--pass review` leaves out the declared test files; `--json` gives the whole result. See docs/passes.md. |
| `genesis inspect run [--run <id>]` | Shows a pass or Master pass run's status as `genesis passes log` keeps it (schema `genesis.pass-run.v1`); `--json` for hosts. |
| `genesis passes log <run> '<event JSON>'` | Logs one step of a pass or Master pass run, in Git's own directory; the status is folded from the events. See docs/passes.md for every event. |
| `genesis shots take\|changed\|viewed\|handover\|prune` | The screenshots passes keep in Git's own directory: `take` retakes every screen of the app's list with the project's camera, `changed` lists only those whose image changed since the previous commit, `viewed` records each one opened, `handover` refuses until every changed one was opened, and `prune` deletes by owner (`--stale`, `--pass`, `--all`). A screenshot is valid only for HEAD with nothing uncommitted. See docs/passes.md. |
| `genesis break run <pass> '<JSON>' -- <command>` | Breaks the product on purpose to prove a test, never in the working tree other agents read and test in: copies the tree as it is to a temporary copy of its own, swaps one exact text there (or each of a JSON array), runs the command there, deletes the copy whatever happens and exits with the command's status (143 when `genesis` itself was sent `SIGTERM`). With `--json` the command's output goes to standard error, and standard output carries only `{"commandStatus": <status>}`; `-h` and `--help` after `--` belong to the command. `break apply` and `break revert <id>` change the working tree itself in steps, and `break status` lists what is still applied there. |
| `genesis inspect section <name>` | Returns one exact consumer-owned Stack section without interpreting or executing it. |
| `genesis prompt [request...]` | Generates the ordinary implementation prompt. Use `--task` for opening, adoption, Deslop, explanation, review, and other explicit prompt tasks, and `--connected-root <absolute path>` (repeatable) for each repository the app is built from beside the project, which a pass's whole run and every pass of a Master pass then cover. |
| `genesis verify` | Executes only the ordered finite commands in `## Verification`, reports each one's wall time, and records exact evidence. |
| `genesis check` | Performs a read-only structural check of project format, Blueprint, Stack, skills, Program, resources, and verification evidence. |
| `genesis migrate` | Advances recognized older Genesis project files deterministically and refreshes managed skills, hooks, and indexes. |

Project-scoped options follow the command, for example
`genesis check --project-root /path/to/project`. `parsers` and `codex install`
work on no project: they refuse `--stack-package` and `--root-mode`, and take
`--project-root`, which a host may pass to every command, and ignore it.
Commands support `--json` when
a host or script needs the normalized result. A failed command prints its
diagnostic code and message on standard error; when the failure came from a
child process such as Git, its bounded output follows, so the actual reason is
visible without `--json`. Sent `SIGTERM`, `genesis` stops what it started and
exits with status 143 (128 + `SIGTERM`), even when its work then completes, so a
caller that stopped it never reads the run as a full answer. Run `genesis --help` for the compact CLI synopsis.

## Collaboration approach

Genesis keeps project-wide communication guidance in ordinary source rather
than in a host-private policy or a repeated user-message prefix:

```markdown
# Collaboration approach

## Tone

- `encouraging`

## Response length

- `concise`

## Assumed experience

- `comfortable`

## Explanation style

- `concise`

## Long checks

- `conservative`

## Project requirements

- Nothing.
```

Inspect or change it without parsing Markdown yourself:

```bash
genesis collaboration show
genesis collaboration set direct balanced expert conclusions normal "Be candid."
```

Genesis owns the supported choices and their concise expansions. Authored
project requirements receive one fixed framing sentence and are otherwise
preserved. They are omitted when the source says `- Nothing.`.
The configured style applies to progress updates as well as final answers,
with technical depth and terminology matched to the selected experience level.
Updates should describe actual progress, findings, decisions, or blockers,
rather than announce compliance with guidance or reassure the user about
unrelated behavior staying unchanged.

The Long checks choice sets how agents handle test suites, builds and other long
checks. `conservative` runs each one as a single unattended, time-limited
command, never detached without a way to follow and stop it, that writes its output to
a local file and ends with one completion signal; the agent does not watch it while it runs and passes this on to agents
it delegates checks to. It saves the most tokens, and results arrive only when
each check ends. `normal` lets the agent follow a check's progress and stop a
clearly broken run early, reacting sooner for more tokens. Both keep the
Engineering baseline's time limit, local output files, exit status and concise
evidence reading.

The choice belongs to the person, so Genesis never makes it for them. `genesis
init`, migration and `setCollaboration()` calls that do not pass `longChecks`
leave `## Long checks` out. While it is absent, `longChecks` is `null` and the
session guidance asks the agent to put both options to the person once, early,
before the first long check, to record the answer with `genesis collaboration
set` (the guidance spells out the command with the current choices), and to use
`conservative` until then. Once the section exists, the guidance carries only
the chosen option. A present section with any other value is rejected with the
valid choices listed.

Persistent hosts should install `projectSessionContext()` once when a provider
conversation is created or refreshed. They may then generate task prompts with
`sessionContextInstalled: true`, preventing the stable Collaboration and
Engineering guidance from being repeated in each task. A host can supply one
explicit session/turn driver; Genesis performs no driver discovery and labels
turn output untrusted. If the project-local Codex, Claude Code or OpenCode adapter runs in a
separate process, the host may set `GENESIS_HOST_CONTEXT_RESOLVER` to one
executable and optionally supply opaque JSON in
`GENESIS_HOST_CONTEXT_RESOLVER_DATA`. Session and turn hooks pass only the
requested lane, native provider session id, and that configured data to the
executable. Session output is composed into stable context; a nonempty turn
result is capped at 512 bytes, labeled untrusted, and kept separate from the
authored user message. This is a single process bridge, not a plugin registry.

## Engineering approach

Every profile inherits one universal rule: implementation must remain easy to
reason about and be the smallest targeted change that satisfies current
requirements. Speculative abstractions, infrastructure, compatibility paths,
distributed patterns, cryptography, and similarly advanced machinery are not
allowed. When a concrete requirement makes material complexity necessary, the
agent must explain why a direct design is insufficient and ask before writing
that complexity.

The same baseline keeps what the software builds fast and correct as it
grows, through checks the agent makes and judges rather than numbers it must
hit. A request, job or test costs in proportion to the rows it handles, never
to stored history: the agent counts a list's, batch's or write's queries at a
few rows and at a realistic number and finds what grows with the rows. Each
read asks the store for exactly the rows the code uses, with filters, existence
checks and counts in the query and pickers searching on the server. Tests
take the time their work needs: the agent reads the suite's time and its
slowest files and fixes where the time goes, prepares test databases once per
run (usually from a stored snapshot checked by a digest, with the full
migration history replayed only by one separate fresh-schema check), and keeps
each test file independent so files run in parallel and two identical runs
agree. A refactor lists the behaviors and tests before changing code and walks
the list again afterwards.
A failing test is a defect to explain, never noise to rerun, skip or call
pre-existing or environmental (a missing tool or an environment's refusal is a
defect to fix, naming what is missing), and a final run is one whole run of the
pushed tree, run only with the person's explicit OK, asked at the end once the
work is complete and its focused checks pass, never detached without a way to follow and stop it. Each declared
constraint and protection is tried with one input that breaks it, access comes
from the trusted context, and a change others depend on fails loudly where the
old shape is still used. A short list names what is wrong in any context, such
as a silently capped read, a read narrowed in code, an edited migration that has
run, an edited generated file, or tests against a real database. Every suite,
browser tests included, runs under per-test and per-file (or whole-run) time
limits set from measured need and prints its slowest tests; a test that truly
needs longer gets a written exception holding its measured time and reason,
never a raise that hides slowness. A time limit
catches a hang; a slow check is measured and its cause fixed, never hidden by a
longer limit, retries or smaller data. A copy made for a task (a worktree, a
clone, a scratch build or install) shares the project's installed dependencies
and is removed as soon as its work lands or is dropped, its branch kept; before
making another, the agent removes those it no longer needs and checks the disk
has room. The agent's own working checks follow
the same rules, in the baseline's "Your own test loop" section, which the
session's opening list and every pass point to: it makes all of a step's
changes before one run of the narrowest test that covers them, sees new tests
fail in one batch, and reuses one started server and prepared database across
runs. After each pass it runs lint and only the tests covering that pass's
changes, in one run (after a Data pass, the database tests too), and the whole
suite once, at the end. A check of its own that is slow, runs files one at a
time, rebuilds its
database each run or needs reruns is a defect it fixes first, or reports at
once with the numbers when that lies outside the task, and it never skips,
shortens or lightens a pass, plan step or requested check to save time. Coarse
outer limits, such as a list
making hundreds of queries or a suite running for hours, mark what is clearly
broken; they are not targets. The baseline is the short form: the
genesis-project skill's sanity checks guide (`references/sanity-checks.md`)
gives each check's examples and outer limits and is read before the agent
reports such work done, and each Stack piece's "Sanity checks with <stack>"
guidance names the stack's own tools for them, such as its query counter,
parallel test runner and strict loading mode, and its "Test time limits with
<stack>" guidance names the settings that give each test and file its limit,
record measured exceptions and print the slowest tests.

The installed, versioned profile descriptions live in
`profiles/engineering/*.md`. Straight Genesis users can inspect and select them
without editing Markdown grammar:

```bash
genesis engineering list
genesis engineering show focused.v1
genesis engineering set durable.v1
```

`focused.v1` is the default for small direct product work. `durable.v1` adds
explicit compatibility and operational care for long-lived products.
`high-assurance.v1` adds risk-driven security and reliability discipline. None
of them mandates complexity without a concrete need.

The selection and any explicit project overrides are portable source:

```markdown
# Engineering approach

## Profile

- `focused.v1`

## Project requirements

- Nothing.
```

People may edit `## Project requirements` to name obligations the presets do
not capture, including a specific organizational, compliance, cryptographic,
or scale constraint. `genesis engineering set` changes only the profile and
preserves those requirements. Generated prompts, path-focused context, Codex
session guidance, implementation Post-change work, and Deslop all receive the effective
approach. A project upgraded from an older Genesis release safely uses
`focused.v1` until `genesis init` or `genesis engineering set focused.v1`
records the file.

Hosts that manage project environments can call `inspectEnvironment()`.
Concrete Stack integrations may propose public, non-secret Environment
defaults such as the database driver selected by that integration. `genesis
stack add` copies those proposals into the project's `## Environment defaults`
contract; explicit host or user values still take precedence. The catalog's
JSKIT MySQL and PostgreSQL pieces propose `DB_CLIENT=mysql2` and
`DB_CLIENT=pg`. Laravel database integrations also propose their conventional
connection, host, port, database, and username while leaving passwords and
other secrets unset.
A project may edit its complete `## Resources` and `## Environment defaults`
sections in `genesis/stack.md` so an imported C++, PHP, Python, older, or
deliberately customized application keeps its real names and public constants.
An optional readable `## Environment files` section declares safe
project-relative dotenv projections such as `.env`. Selection materializes
the component proposal once, after which the project declaration is
authoritative and may use `- Nothing.`. Selecting another component later,
such as `jskit-redis` in a JSKIT app that already declares its database,
appends that component's resources to the project's `## Resources` and leaves
the project's own declarations as written; an id the project already declares
with another kind stops the selection with `STACK_RESOURCE_CONFLICT`. The
result's `addedResources`, and each piece's `resourceDeclarations` in
`genesis stack list --json`, name every such resource's kind and Env names.
A piece's resource may also list `fixedBindings`: the semantics its
framework's code reads from exactly the names the piece binds them to, such
as JSKIT's `testDatabase` (`TEST_DB_NAME`) and `browserTestDatabase`
(`BROWSER_TEST_DB_NAME`). They stay the piece's, never copied into the
project; `genesis check` reports `STACK_RESOURCE_BINDING_CHANGED`, with its
fix, for each one the project's resource of the same id binds to another name
or leaves unbound. A project that declares no resource of that id (for example
`- Nothing.` under `## Resources`) chose so, and is not asked to add one.
Genesis reports public defaults, resource declarations,
value-free missing-input diagnostics, and paths. It never returns supplied
environment values, writes files, stores secrets, or decides which resolved
host values should be materialized.

Consumers may define additional `##` sections in a project Stack, while Stack
components may propose initial bodies for them. Selection materializes each
unambiguous proposal into `genesis/stack.md` and returns one preparation prompt
that asks the current agent to make every heading true. Existing project
sections are preserved and identified for evidence-based review. Thereafter
the exact project text is durable across catalog upgrades, participates in
Stack identity and prompt context, and is exposed through
`inspectStackSection()`. The body is opaque: Genesis does not parse its
commands, infer its purpose, or execute it. Competing proposals are reported
mechanically unless the project already records its decision.

This is the boundary for every consumer-specific operation. The consumer that
names a section owns its schema, validation, runtime mapping, execution, and
proof of success. Genesis has no model of starting, preparing, deploying,
packaging, migrating, serving, probing, or supervising a project. A web host,
native toolchain, firmware publisher, desktop signer, or any future consumer
can define different sections without a Genesis compiler change.

Standalone and non-Node hosts can inspect these same normalized contracts
without importing the JavaScript API or parsing Markdown:

```bash
genesis inspect environment --json
genesis inspect section 'Consumer operation' --json
```

Without `--json`, the commands print concise human-readable summaries. They
never interpret or execute a consumer-owned section.

At session start, Codex receives only a short explanation of how Genesis is
organized. After it locates the source involved in a request, it can load the
specific explanatory and technology context with:

```bash
genesis context src/path/to/file
```

Before introducing another helper or public operation, query the current
function inventory:

```bash
genesis index normalizeNote
genesis index src/notes
```

This is not merely a README suggestion. The new-session and post-compaction
guide, generated work prompts, and the installed `genesis-project` skill tell
the agent to run `genesis context` after locating relevant source and to run
`genesis index` before adding another helper or public operation. Genesis
cannot force a model to obey a prompt, so this is not a hidden command gate.
The delivered prompt is tested, and the transcript plus ordinary Git review
remain the way to confirm that a particular agent followed it.

`genesis index` answers a structural question—what indexed functions or methods
already exist by name or path. It does not prove semantic equivalence. The
agent must still inspect the implementation and direct call sites before
reusing or consolidating behavior.

`genesis index` regenerates two deterministic projections. Machine City is the
detailed physical view: indexed files, line and byte weights, public and
internal functions or methods, signatures, source/test role, language, and
extractor provenance, each file saved once, among its architecture's files,
and each function and declaration once, among its symbols. A symbol leaves its
path, language and extractor to its file, and saves its `start` only where it
differs from its `line` and `column`; it has a range exactly when it has an
`end`. Program City is intentionally smaller: conceptual
subsystems, Program operations, informational helper maps, and links to their
implementing source files.
Both are derived JSON, not receipts, authority, or correctness claims. An
extractor warning does not stop ordinary work. They are rebuilt from the
working tree, so they are not committed: `genesis init` adds both paths to the
project's `.gitignore`.

Machine City also lists entry points: commands, library exports, Program
operations, tests and inspector-derived pages, components, routes, actions and
jobs. A page entry is titled by its first registration, such as the URL path
`/app/project/:slug`, else by the page's title. `genesis index --call-web`
additionally writes `.genesis/call-web.json`,
every function site and call site with its `probable`, `exact` or `unresolved`
targets. The generic baseline is syntax and import scope only, so it is never
`exact`; an inspector may supply exact facts for its files. The call web is
written only when Git ignores its path (`genesis init` adds the line). Per-file
extraction, including installed packages' public entry files, is cached inside
the Git directory, so unchanged files are not parsed again.

Local package exports whose entry files are excluded from indexing retain their
declared import paths with unavailable symbol coverage and a diagnostic. They do
not invalidate the rest of the architecture. After upgrading Genesis, run
`genesis index` to regenerate an affected snapshot.

The selected Stack decides which structural extractors run. Genesis uses the
Tree-sitter-backed [ast-grep JavaScript API](https://ast-grep.github.io/guide/api-usage/js-api.html)
through one shared engine. Built-in adapters cover JavaScript/TypeScript,
Python, Java, C#, C/C++, PHP, Go, Rust, Ruby, Kotlin, and Shell. A future technology
adds its adapter through its Stack piece rather than teaching Genesis prompts
to parse that language.

The project Codex and Claude Code hooks and OpenCode plugin use the same short operating guide
for a new session and after compaction. They record no conversation message,
block no completion, and request no follow-up turn. Implementation prompts
compose selected Stack `Post-change` guidance into the original implementation
turn, and the project skill keeps intentional Blueprint and affected Program
changes aligned there.

Deslop runs only when explicitly requested. With no stated scope it reviews the
agent's own changes for the current task across preceding turns, committed or
uncommitted. An explicit commit, first-parent count, or range takes precedence
regardless of authorship. The agent establishes ownership from task and edit
history, preserves unrelated edits and existing staging, and asks for scope
when ownership is unclear. A dirty worktree is allowed, and cleanup remains
uncommitted for review. Genesis supplies the behavior-preserving boundary and
scope rules. Selected Stack components add technology-specific Deslop guidance
without weakening or broadening that contract.

### Deslop your changes or specified commits

Inside Codex, OpenCode, or another skill-aware coding agent, ask directly:

```text
Deslop
Deslop the last commit
Deslop the last 5 commits
Deslop commit a1b2c3d
Deslop a1b2c3d..d4e5f6a
```

The installed `genesis-deslop` skill generates the canonical project prompt
once when the request was not already generated by Genesis. It follows that
prompt in the same agent turn; it does not start another agent or create a
synthetic follow-up turn.

For a host integration, shell workflow, or agent without automatic skill
selection, generate the same complete prompt explicitly:

```bash
genesis prompt --task deslop
genesis prompt --task deslop "Deslop the last commit"
genesis prompt --task deslop "Deslop the last 5 commits"
genesis prompt --task deslop "Deslop commit a1b2c3d"
genesis prompt --task deslop "Deslop a1b2c3d..d4e5f6a"
```

Give the printed prompt to the coding agent that has access to the repository.
Genesis packages four relevant layers: the explicit scope request; the
portable behavior-preserving contract from `genesis-deslop`; the selected
engineering approach; and the effective `Deslop` prose from every selected
Stack component. Project additions or overrides from
`genesis/stack/<component>.md` are applied before that Stack prose is composed.
The main `genesis/stack.md` records component selection and durable project
operations; it intentionally does not duplicate installed guidance bodies.

`Deslop the whole app.` is the Deslop pass itself: every file of the
project's own source in every subsystem, read in full, recorded when its last
step finishes (see [Passes](docs/passes.md)). A bare `Deslop` keeps to the agent's
own changes and is never recorded.

The whole dirty diff is not automatically the agent's work. Deslop preserves
the user's and other agents' changes, including edits in the same files. With
no changes of its own for the task, it reports that there is nothing to clean
up; it does not silently select the latest commit. Its result is a normal
uncommitted diff for review and a later commit. It never amends selected commits
or runs as an automatic completion phase, and it fixes a defect it finds as a
separate fix with its own test, never inside a cleanup.

### UI pass your changes, a section, or the whole app

A UI pass makes UI exact to the selected Stack's design rules without changing
behavior. Ask directly, or generate the prompt for a host:

```text
UI pass
UI pass the last commit
UI pass the Suppliers section
UI pass the whole app
```

```bash
genesis prompt --task ui-pass "UI pass the Suppliers section"
```

The installed `genesis-ui-pass` skill resolves the scope as Deslop does, adds
the named-section and whole-app scopes, and follows the effective `UI pass`
prose of the selected Stack components, which names the technology's design
rules and method. Defects become findings; screenshots at 390, 768 and 1280
pixels in light and dark are the evidence. See [docs/ui-pass.md](docs/ui-pass.md).

### The UI masterclass pass, only when you name it

The UI masterclass pass is the UI pass's deep, expensive big brother: a
whole-app rebuild of the UI and UX to the design system's own standard, run as
the pass's own run, through its every step to completion. Two fresh expert agents review every screen, shared and
generated screens first, at 390, 768, 1024 and 1280 pixels in light and dark,
round after round, until both find nothing; the agent commits screen by screen
and keeps a decision ledger instead of asking questions. It is rare, long and
costly, so it runs only when a person asks for it by name: never recommended
on a schedule, never after a plan, and in a Master pass only when named.

```text
UI masterclass pass
UI masterclass pass the Orders section
Master pass (UI masterclass, deslop) the whole app.
```

```bash
genesis prompt --task ui-masterclass-pass
```

The skill holds the portable method; the selected Stack's
`UI masterclass pass` prose names the design system and its official values
(JSKIT's gives Material 3's). See
[docs/ui-masterclass-pass.md](docs/ui-masterclass-pass.md).

### Identity, quality, data, security, user experience, speed and test passes

Seven more passes run only when asked, over the whole app unless the request
names a section or your changes. Every pass, Deslop and the UI pass included,
runs over the whole app or over the changes since its last completed run
judged against the whole app, reading every file of its scope, item by item,
and only those runs are the pass, recorded when their last step finishes:

```text
Give the app its visual identity
Quality pass
Data pass the Orders section
Security pass
User experience pass the checkout
Speed pass
Test pass
```

```bash
genesis prompt --task identity-pass
genesis prompt --task quality-pass
genesis prompt --task data-pass "Data pass the Orders section"
genesis prompt --task security-pass
genesis prompt --task ux-pass "User experience pass the checkout"
genesis prompt --task speed-pass
genesis prompt --task test-pass
genesis inspect passes --json
```

The identity pass gives the software a look of its own: one seed colour, art
drawn in code for each kind of content, a logo, empty states, a loading screen
and sign-in. It decides the look once, so it runs only when you ask for it by
name: once a first working version exists, and again only for a rebrand or a
big new area, named as its scope; never after a plan, and in a Master pass only
when named. The UI pass is the one that runs again and again. The quality pass makes loading, empty, error and refused states,
edge cases and accessibility hold up, proved by using the software. The data
pass makes queries, constraints, migrations and indexes hold up at real sizes,
proved by counts. The security pass makes every way in refuse what it should
(access decided from the trusted context, guarded sign-in and sessions, inputs
checked at the boundary, secrets kept out of code and logs, production
settings, dependencies and outbound requests), proving each finding by sending
the input that breaks it and keeping a test that fails without the fix. The
user experience pass makes the main things people do short and clear (fewer
steps and decisions, easy to find, plain words, a quick first use, Undo where
it can be undone), walking each main task before and after and counting the
steps. The speed pass makes screens, requests, jobs and startup take the
time their work needs (screens that load only what they need, requests batched
and work done once), measuring each wait before and after and never raising a
limit, adding retries or shrinking data or coverage to get there. The test pass
makes the test suite prove what the software does, quickly: each behavior's
test fails without it, nothing is weakened, each file owns its data and reaches
no outside service (proved with outbound network refused), preparation happens
once per run and files run in parallel within the machine's test budget, every
run names every failed part, and the project's guidance says exactly how the
suite runs; it owns the tests' speed. Each skill holds the portable method and points at the
sanity checks guide; selected Stack components add where each piece lives in
their technology. `genesis inspect passes` lists every pass, Deslop and the UI
pass included, for a host to offer, with when each last finished and the runs
it offers, each with the request to send. A pass runs as its own procedure,
with Genesis alone: `genesis pass` keeps its files and which are read, its
findings and the steps done, takes the steps in a fixed order (started, read,
fixed, reviewed, verified, finished), and refuses to finish until every step is
done, whatever the pass's size. `genesis pass finish` records the pass once
every step's marker is present, in a commit of its own. That records it in the committed `genesis/passes.json` (for a pass added since
Genesis 1.10.21, `genesis/passes-added.json`), and its next run since the last
completed one counts from the commit that carries the record, so a host keeps
that commit apart from later work. By hand it takes two steps: commit the
pass's work, then run `genesis passes done <pass> --commit`, which commits the
record alone, right after the work. See
[The pass procedure](docs/passes.md#the-pass-procedure) for every command. The whole suite runs once, at a pass's
end, only with the person's OK; during a pass the agent runs focused checks
only. Every project
gets every pass the running Genesis has, whatever `genesis-compiler` it
declares. See
[docs/passes.md](docs/passes.md), and its section
[Whole app or only the changes](docs/passes.md#whole-app-or-only-the-changes)
for when a pass reads the whole app and when only what changed. Deliberate
breaks that prove a test go through `genesis break` (see
[Deliberate breaks](docs/passes.md#deliberate-breaks)).

Every run of a pass, such as `Security pass the whole app.`, first writes a
checklist of every file of the project's own source plus what the pass's lens
adds (every way in for the security pass, every screen for the UI pass), then
ticks each item only with evidence a reader can check: a named test of the
whole suite that passed, a kept measurement or output, a commit, or a command and
the refusal it saw. It splits the work by subsystem across several agents where
the host can run them, commits its own work in small steps, and opens its report
with the count of items ticked. `genesis inspect passes` shows its size, the
files and lines its checklist starts from. Every pass report says
what it read in full and what it only searched, and every pass ends one of two
ways: finished, with everything found in its scope fixed and proven, or with
numbered questions for the person, each with a recommended answer, which it
picks itself when the person said to. What lies outside its scope goes in one
short "Outside this scope" list at the end, and the report's last line says how
many test runs the pass made, their total time and its longest single run.

A Master pass runs every pass, one after another, or only the passes
named, such as `Master pass (security, data, deslop) the whole app.`, always in
one order: review, test, security, data, speed, quality, user experience,
visual identity, UI masterclass, UI and Deslop. Without names it leaves out the
visual identity and UI masterclass passes, which run only when named. Each pass is its own run from its own prompt, and is committed
with lint and the tests covering its changes passing, in one run, before the
next starts; the whole test suite
runs once, at the end, only with the person's OK; Genesis's queue (`genesis
pass queue`) runs the passes in that order, each pass recording itself with its
own `genesis pass finish`, which starts the next; once the Master pass is
declared finished, it is recorded too; a pass with questions
for the person stops it there until they are answered; a ledger lets an
interrupted Master pass continue, and one combined report covers every pass.
Once a Master pass is declared finished, it also offers a run over the changes
since then: each pass reads its own diff since the commit it was recorded at
(a pass with none runs over the whole app),
the code those changes call or replace, and the whole app for what they
duplicate or leave dead.

```bash
genesis prompt --task master-pass
genesis prompt --task master-pass "Master pass (security, data, deslop) the whole app."
```

Projects can customize a selected technology through its matching file, such
as `genesis/stack/jskit.md`:

```markdown
# Stack customization: jskit

## Add

### Description

Additional project-specific context about how JSKIT is used here.

### Guidance

- Additional project-specific implementation and review guidance.

### Post-change

- Additional project-specific work to perform before the implementation turn completes.

### Deslop

- Additional project-specific cleanup guidance.

## Override

### Description

A replacement for the installed JSKIT description.

### Guidance

- Replacement installed implementation and review guidance.

### Post-change

- Replacement installed post-change work for the implementation turn.

### Deslop

- Replacement installed cleanup guidance.
```

Every field is optional. For each field, Genesis uses the installed value,
replaces it when `Override` supplies that field, then appends the corresponding
`Add` content. Customization affects only `Description`, `Guidance`,
`Adoption`, `Post-change` and the pass fields (`Deslop`, `UI pass`, `Identity
pass`, `Quality pass`, `Data pass`, `Security pass`, `User experience pass`,
`Speed pass`, `Review`, `Test pass` and `UI masterclass pass`), the list `genesis --help` shows under Project
customization; component dependencies, Agent Skill source, resources, and
verification commands retain their installed contracts. `genesis stack add`
preserves these matching customization files.

Prompt generation remains available for other agents and explicit tasks:

```bash
genesis prompt
```

Give the printed prompt to any coding agent with access to the project. Review ordinary edits through Git.

An immediate improvement request can be included directly:

```bash
genesis prompt "Add filtering by note title"
```

## Prompt tasks

```bash
genesis prompt                                      # implementation work
genesis prompt --task start                        # open a new or existing project conversation
genesis prompt --task adopt                        # import an existing project's complete contract
genesis prompt "Add filtering by note title"
genesis prompt --task deslop                        # clean up the agent's own task changes
genesis prompt --task deslop "Deslop the last commit"
genesis prompt --task deslop "Deslop the last 5 commits"
genesis prompt --task deslop "Deslop commit a1b2c3d"
genesis prompt --task program                       # refresh explanation
genesis prompt --task blueprint "Start on notes"   # update product intent
genesis prompt --task describe                      # create/refresh Blueprint and complete Program
genesis prompt --task review                        # compare intent, code, and explanation
```

These task types are deliberately explicit; `deslop` and `review` are passes
too, and every other pass and the Master pass is a task of its own, listed by
`inspectPasses()` (see [Passes](docs/passes.md)):

- `start` opens the project conversation. For a new project it establishes what
  is being built, who or what will use or invoke it, and the first useful
  observable outcome before presenting relevant choices from the live Stack
  and engineering-profile catalogs. A partial reply resolves only what it
  explicitly answers. An existing project receives none of those new-project
  questions or catalogs. Its opening contains the full Blueprint, concise
  selected Stack and Program summaries, and full selected Guidance separated by
  component headings; detailed Program modules, sources, operations, indexes,
  and skills are loaded later with `genesis context <relevant-path...>`. It
  checks `genesis stack list` before proposing an additional technology.
- `adopt` imports an existing application's factual operational and product
  contracts into Genesis metadata. It composes technology-specific Adoption
  requirements from the selected Stack and does not change application code.
- `work` implements the Blueprint and optional request using current code,
  Program, the selected engineering approach, selected Stack context, and
  progressively loaded Agent Skills.
- `deslop` explicitly requests behavior-preserving cleanup of the agent's own
  task changes, committed or uncommitted. An explicit commit, first-parent
  count, or range takes precedence. It preserves unrelated work and existing
  staging, permits a dirty worktree, and leaves its result uncommitted.
- `program` edits only `genesis/program/` to explain the code that exists, with
  selected Stack guidance available for technology-specific correctness.
- `blueprint` edits only `genesis/blueprint.md` from explicit user intent. It
  must not infer product requirements from accidental implementation behavior.
- `describe` creates or refreshes both the non-technical Blueprint and the
  complete useful Program from the current codebase, optional user guidance,
  and selected Stack guidance where it affects accurate explanation.
- `review` asks the agent to compare Blueprint, code, Program, and tests,
  identify contradictions and gaps, and distinguish evidence from inference.
  It judges the tests of what changes: the relevant ones run and pass, with
  what ran and what was not verified reported; changed behavior has tests; and
  a change that deletes, skips or loosens a test or raises a time limit is a
  finding, read from its own diff. The suite itself is the Test pass's. For each defect it writes the test that
  fails first, then fixes the code.

Prompt generation is read-only. Missing external resources are reported in
the prompt but do not prevent its generation. Genesis never invents values.

Use `--json` to receive the prompt and its machine-readable context as one
object.

## Stack

List and select pieces from the installed optional catalog:

```bash
genesis stack list
genesis stack add jskit jskit-mysql
```

### What `stack add` actually does

`genesis stack add` is deterministic project preparation, not an application
installer. It:

1. reads the explicitly installed Stack catalog;
2. resolves requested components, declared dependencies, and conflicts;
3. records the owning Stack package and complete resolved component selection;
4. copies every missing operation proposal into `genesis/stack.md` as a
   project-owned contract, and appends a newly selected component's resources
   to an existing `## Resources`;
5. synchronizes any authoritative Agent Skill explicitly declared by those
   components; and
6. prints one heading-by-heading preparation prompt.

That final prompt asks the current agent to make the materialized contracts
true: create the necessary source and scripts for a new project, or replace a
complete project section when existing source proves that a proposal is wrong.
Genesis does not execute the prompt. If the agent ran `stack add`, the prompt is
already visible as its command result and the Genesis project instructions tell
it to continue in the same task. If a person ran the command, they give the
printed prompt to their agent. Repeating an already-complete selection prints no
second preparation prompt.

`stack add` itself does **not** run `npm install`, Composer, CMake, a database
migration, a development server, or deployment. Those operations belong to the
application and the consumer named by the relevant project contract.

For the ordinary naked CLI, an explicitly installed first-party
`genesis-stack` package bootstraps an unconfigured project without exposing
catalog package plumbing to the agent. Genesis enumerates component ids from
that package; it does not hard-code technology names or scan arbitrary npm
packages. A host can instead supply another catalog explicitly with
`--stack-package`. Once a selection records its owning package in
`genesis/stack.md`, ordinary commands use that recorded package directly.

`genesis/stack.md` records the owning Stack package, component ids, and the
project-owned operation contracts proposed during selection. After the first
selection, ordinary commands resolve the recorded package without another
flag, but later catalog releases never silently rewrite those contracts.
Selecting no components is valid. `genesis-stack` currently contains C/C++,
C#, Go, Java, Kotlin, Node.js, PHP, Python, Ruby, Rust, and Shell, plus Vue,
MySQL, PostgreSQL, SQLite, Redis, S3-compatible buckets, the JSKIT, Laravel,
Django, Rails, and Spring Boot frameworks with their database integrations
(JSKIT also with Redis and a bucket), Express, and Next.js.

### Why `genesis/stack.md` is deliberately small

The project Stack is a durable contract, not a copy of every framework manual.
It contains only:

- the catalog package that owns the selected component definitions;
- the resolved component ids;
- Genesis-owned `Resources`, `Environment defaults`, `Environment files`, and
  `Verification` contracts that are relevant to this project; and
- exact consumer-owned sections such as `Workspace setup`, `Outputs`, or
  `Deployment` when selected components propose them.

Concise technology Guidance, Adoption, Post-change, and Deslop prose stays in
the installed catalog, while larger authoritative instructions remain in
technology-owned Agent Skills or official documentation. Genesis composes the
relevant guidance into prompts and path-focused context on demand. Application
source remains the authority for what actually exists.

Selection copies operation proposals once. From that point onward, the complete
project sections in `genesis/stack.md` win: upgrading `genesis-stack` can improve
guidance for future work but cannot silently change how this application is
installed, checked, run, or deployed. A section a newer component release
proposes stays a pending proposal, reported by `genesis check`, until the
project adopts it with `genesis stack add` or writes its own.

Components may contribute:

- a concise description and supplemental Guidance used across relevant tasks;
- existing-project Adoption requirements used only while importing a codebase;
- optional Post-change work composed into the original implementation turn;
- one authoritative Agent Skill directory when the component owns one;
- generic external-resource requirements;
- cleanup advice composed on top of the core explicit Deslop contract;
- structural code indexers used by Machine City and function lookup;
- default verification commands.

Resources, environment declarations, Verification, and opaque consumer
sections are proposals, not live inherited behavior. `genesis stack add`
materializes them into `genesis/stack.md`, prints a one-time
heading-by-heading preparation prompt, and expects the implementation or the
complete project section to be made truthful in that same task. Repeating the
same selection emits no second preparation prompt.

Technology-specific supplemental rules intentionally remain in Stack pieces.
General `Guidance` enriches implementation, review, Program, description, and
cleanup tasks; `Adoption` adds import-only requirements; `Post-change` adds
work to finish in the original implementation turn; `Deslop` adds
technology-specific cleanup rules to Genesis's invariant behavior-preserving
contract. When several components contribute one of these prose fields,
Genesis retains each complete contribution under its component heading in
dependency-first selected order; it does not blend or semantically deduplicate
their instructions. None shadows an official generic technology skill or assumes that an
upstream skill contains every rule Genesis needs.

Genesis core contains no Stack pieces and no database, framework, language, or
platform dependency. See [Stack components](docs/stack-components.md).

### The current JSKIT command contract

Selecting `jskit` currently proposes the following operations; the piece
(`packages/genesis-stack/stacks/pieces/jskit.md`) is the source, and an
application may deliberately add or replace complete project sections when its
real scripts differ.

| Project contract | Command or probe | Purpose | Executor |
| --- | --- | --- | --- |
| `Workspace setup` | `npm install` | Install development dependencies when `package.json` exists. It names the files it reads (`package.json`, `package-lock.json`, `packages/*/package.json`, `.npmrc`), so the host may skip it while they are unchanged. | The operator or host preparing a workspace. |
| `Outputs` | `npm run develop` | Start the interactive development web application. | The operator or output host. |
| `Outputs` readiness | `GET /api/health` → `200` | Decide when the development output is ready; preferred port is `3000`. | The output host. |
| `Outputs` test target | `node_modules/.bin/jskit browser-test-server {host} {port} {workers}` | Serve the app on the test database for browser tests (`test-app`). | The output host. |
| `Verification` | `npm run jskit:check`, `npm run lint`, `npm test`, `npm run test:client`, `npm run test:e2e` | Run the application's finite declared checks, each a part of its own. | `genesis verify` executes them directly. |
| `Deployment` prepare | `npm ci` | Recreate production dependencies from the lockfile. | The deployment consumer. |
| `Deployment` build | `npm run build` | Produce the deployable application build. | The deployment consumer. |
| `Deployment` serve | `env NODE_ENV=production npm start` | Start the built production application. | The deployment consumer. |
| `Deployment` readiness | `GET /api/health` → `200` | Prove that the deployed service is ready. | The deployment consumer. |
| `Deployment` generated secrets | `AUTH_LOCAL_SESSION_SECRET` | Let the deployment create the local-authentication session secret instead of committing or inventing it. | The deployment consumer. |

The JSKIT proposal also declares `.env` as its environment projection and says
that inactive deployment workspaces may recreate `node_modules`; it deliberately
does not mark built output disposable.

Selecting `jskit-mysql` additionally selects `mysql`, `jskit`, and `nodejs`,
sets the public default `DB_CLIENT=mysql2`, and declares either
`DB_HOST`/`DB_PORT`/`DB_NAME`/`DB_USER`/`DB_PASSWORD` or `DATABASE_URL` as the
database input contract, with optional `TEST_DB_NAME` and `BROWSER_TEST_DB_NAME`. It does **not** invent a
database-preparation command. If the application implements a real migration or
seed script, the agent records that exact command in the complete project
sections whose consumers need it. Local authentication similarly requires the
application to declare `AUTH_LOCAL_SESSION_SECRET` without committing its
value; the JSKIT Deployment proposal lists it as a generated secret for the
deployment consumer to create.

### How the Stack contract is enforced

Enforcement deliberately stops at ownership boundaries:

- Genesis strictly parses component ids, dependencies, conflicts, resources,
  public defaults, environment-file paths, and Verification commands.
- Current-format projects must contain every project-owned section required by
  their selected components. Missing materialized contracts make Stack reads
  and `genesis check` invalid instead of falling back to a newer catalog.
- `genesis check` validates structure, reports missing declared input names, and
  reports verification evidence as current, stale, missing, or unconfigured.
- `genesis verify` executes only the exact argv recorded under
  `## Verification`, without a shell, and records the passing code and Stack
  identity. It reports each command's wall time as it passes (`durationMs` in
  its result) and in its summary; when one fails, the summary names it, its
  time and those of the commands that passed.
- Consumer-owned sections are intentionally opaque to Genesis. The consumer
  that names `Workspace setup`, `Outputs`, `Deployment`, packaging, signing, or
  another operation owns its grammar, execution, and proof.
- The one-time preparation prompt tells the agent to make every heading true,
  but prompt compliance is not mechanical proof. Source, focused tests, the
  consumer's validator, runtime behavior, and Git review remain the evidence.

## Verification

Run the Stack's declared checks explicitly:

```bash
genesis verify
```

Genesis applies public Stack defaults beneath explicit environment values,
evaluates generic resource declarations, and runs each declared Verification
command without a shell. A complete successful run writes only
`.genesis/verification.json`, recording:

- the exact Git-visible code identity, each file by its Git object id, which
  Git answers for unchanged files without reading them;
- the selected Stack hash;
- the commands that passed.

The evidence becomes stale when code, selected components, declared resources,
or verification commands change. Description, Guidance, Adoption, Post-change,
Agent Skill, and Deslop prose do not rewrite what an already-run command proved.
A failed verification removes prior passing evidence before running.
Verification does not claim whole-product correctness.

The project owns the commands in `genesis/stack.md`:

```markdown
## Verification

- Verify `tests`: `npm` `test`
- Verify `build`: `npm` `run` `build`
```

Each label names one command (`verify` reports progress by label), so a label
the project's section declares twice is refused with
`STACK_VERIFICATION_INVALID`. Selection writes a label two selected components
share for different commands as `<component> <label>`.

A host that needs those commands without running them, for example to
recognise one of them when it is asked to run it, calls
`inspectVerification({ projectRoot })`. It returns
`{ contract: "genesis.verification-inspection.v1", stackHash, commands }`, each
command `{ label, argv }`, from one Stack read: the commands and Stack identity
`verify` records. It runs, writes and checks nothing, and is no substitute for
`verify`'s evidence.

## Inspection

```bash
genesis check
```

`check` is read-only. It reports only structural or recorded facts:

- whether the project format is current, outdated, unversioned, newer than the
  running CLI, or invalid;
- Blueprint, engineering approach, and Stack validity;
- selected Agent Skill presence and structural validity, failing (status
  `failed`, exit 2) while a selected managed copy Git tracks is missing or
  outdated against the running Genesis; copies Git ignores are a local cache
  that never fails it, and tracked ones get `AGENT_SKILL_COPIES_TRACKED`, which
  names the `git rm -r --cached` that untracks them;
- Program presence and structural validity;
- environment declarations as `ready`, `missing-inputs`, `unknown` (a library
  caller passed no `environment`, the Env the project's commands receive; the
  CLI passes its own shell's), or honestly `unconfigured`, and consumer-owned Stack extensions as `ready` or
  `unconfigured` (an undecided competing section is a pending decision outside
  the project Stack, reported as `STACK_SECTION_DECISION_PENDING` with each
  proposal and requiring attention until the project authors it);
- missing Stack-declared environment inputs (without claiming the service is
  reachable);
- verification evidence as `current`, `stale`, `missing`, `invalid`, or
  `unconfigured`.

Here, “valid” means parseable and internally consistent: referenced source
files exist, declared environment inputs are non-placeholder, and recorded
hashes match. It does not mean that the product behavior makes sense. Generate
`genesis prompt --task review` for that semantic, evidence-based comparison.

Genesis does not label Program semantically current. Program is ordinary
Markdown reviewed through Git.

When `check` reports an outdated or unversioned project, migrate its Genesis
files to the running CLI's project format:

```bash
genesis migrate
```

Migration is deterministic and forward-only. The format 2 migration snapshots
the previously effective Stack operations into project-owned sections before
removing component-runtime fallback; format 3 adds the portable Collaboration
declaration. Migration also synchronizes managed skills
and hooks, regenerates derived indexes, and then returns a fresh `check`
result. A newer project is never downgraded. Every project-scoped CLI
invocation warns when the recorded format does not match the running CLI, and
ordinary project operations stop until the migration is resolved.

## Development

Run `npm ci` in this source checkout, then `npm test` (`npm test -- <file>...`
runs only those files). The test command (`test/run.js`) runs both packages'
test files in one parallel pool, as many at once as the machine's test budget
allows (`V64_TEST_CONCURRENCY`, else half the CPUs), bounds each test at 60
seconds and ends with the slowest tests; each file creates its own temporary
projects and directories, so it can run beside any other. The
suite is kept cheap by what it runs rather than by how many cores share it: a
test about command logic calls the CLI's own `runCli` in its process, each
command keeps one real `genesis` run, test projects copy one prepared empty Git
repository, and the template tests copy one prepared starter instead of
rebuilding it. The local first-party catalogue is a development-only dependency
so catalogue and starter tests work after a clean install; it is not required by
the published compiler runtime.

## Public API

```js
import {
  ARCHITECTURE_OBSERVATIONS_SCHEMA,
  HOST_CONTEXT_MAX_BYTES,
  SOURCE_EXPLANATION_PROMPT_VERSION,
  adoptProject,
  addStack,
  boundedHostContext,
  check,
  connectArchitectureObservations,
  generatePrompt,
  getContext,
  indexCodebase,
  initialize,
  inspectCollaboration,
  inspectEngineering,
  inspectEnvironment,
  inspectProjectFormat,
  inspectSkills,
  inspectStackSection,
  inspectVerification,
  installCodex,
  listEngineeringProfiles,
  listStackPieces,
  listParsers,
  installParsers,
  verifyParsers,
  parserEnvironment,
  migrate,
  mergeArchitectureObservations,
  projectSessionContext,
  projectTurnContext,
  setCollaboration,
  setEngineeringProfile,
  setProcessStarter,
  sourceExplanationGuidance,
  sourceExplanationReviewGuidance,
  syncSkills,
  validateArchitectureFacts,
  validateArchitectureObservations,
  validateCityDocument,
  verify,
  withTrustedGitRepository,
} from 'genesis-compiler';
```

`initialize()` installs the project files, Genesis workflow skills, selected
Stack skills, and the local Codex, Claude Code and OpenCode integration.
Extra language parsers install on first use, outside the project's dependencies.
The CLI can also prepare and verify parsers for an offline host; see
[language parser management](docs/parsers.md).
`migrate()` updates recognized older Genesis project-file formats and returns
the resulting structural check for hosts.
`inspectProjectFormat({ projectRoot, rootMode })` returns only the format marker's `path`,
`status`, `projectVersion`, `supportedVersion`, `action`, and diagnostic when
invalid. By default it retains Git repository discovery and trust checks, but does not
enumerate application files, load Stack catalogs, or inspect project guidance.
`rootMode: "directory"` reads an explicit absolute directory without Git, as for
Stack sections below.
Missing markers distinguish uninitialized projects from unversioned Genesis
material. Each call reads current state; it neither migrates nor writes files.
`adoptProject()` also returns the initial `adopt` prompt for an existing
codebase. `installCodex()` installs the optional global discovery plugin.
`listEngineeringProfiles()`, `inspectEngineering()`, and
`setEngineeringProfile()` expose the same built-in catalog and portable
project selection used by the CLI and hosts.
`inspectCollaboration()` and `setCollaboration()` expose the portable
communication declaration and Genesis-owned choice expansions.
`inspectSkills()` and `syncSkills()` expose the same inspection and narrow
synchronization used by the CLI. Both accept `projectRoot` and `stackPackages`.
Inspection returns aggregate status for the copies Git does not ignore, `ignored`
(`none`, `current` or `stale`) for those it ignores, per-skill status for valid
installed copies, and diagnostics for missing, invalid, outdated, unmanaged or
tracked copies. Synchronization returns changed paths, diagnostics, and the
resulting `inspection`. Hosts own source-write exclusion and assistant context lifecycle.
`projectSessionContext()` composes stable project guidance with one explicitly
supplied host-driver result. A project file Genesis cannot read does not stop
it: the context names the file, the line and the text Genesis found there, so
the agent can repair it. That includes an Agent Skill source and an agent
integration file such as `.claude/settings.json`. `projectTurnContext()` invokes that same optional
driver for the separate untrusted turn lane without accepting user-message
text. `HOST_CONTEXT_MAX_BYTES` gives each lane's bound for the host's part (64
KiB for a session, 512 bytes for a turn); over it, Genesis cuts that part at a
line, says so in the text, and warns with `HOST_CONTEXT_TRUNCATED`, and
`boundedHostContext(text, scope)` applies the same bound to a contribution a
host delivers alone.
`getContext()` resolves source paths to the Program modules that cite them,
the functions already declared there, selected Stack guidance, available Agent
Skills, and verification commands. `indexCodebase()` regenerates or returns the
detailed Machine City and simple Program City projections.
Its `observations` option accepts either a validated observation document or an
async callback receiving the fresh architecture facts. A host can run its finite
inspector inside that callback, avoiding a second source extraction. Genesis
joins the result and rechecks source, Stack, subsystem and package inputs before
writing compact derived JSON; failures and cancellation retain the prior index.
`indexCodebase({ callWeb: true })` also builds the call web; `readCallWeb()`
returns it only while it matches the saved Machine City, `validateCallWeb()`
checks a document and `CALL_WEB_SCHEMA` names its schema.
`ARCHITECTURE_OBSERVATIONS_SCHEMA` identifies the neutral inspector document.
`validateArchitectureObservations()` checks its evidence against supplied files
and packages; `connectArchitectureObservations()` joins exact owners and
controller operations. `mergeArchitectureObservations()` combines distinct
inspectors while rejecting conflicting facts or package snapshots.
`validateArchitectureFacts()` validates the combined architecture snapshot.
`validateCityDocument(city, kind)` validates a saved or freshly built Machine
(`'machine'`) or Program (`'program'`) City document against the format Genesis
writes, including embedded architecture facts, and returns it unchanged; hosts
reading `.genesis/*-city.json` call it rather than keeping their own copy.
`MACHINE_CITY_SCHEMA`, `PROGRAM_CITY_SCHEMA` and `CITY_SCHEMA_VERSION` name
those formats.
These operations neither run a framework inspector nor claim complete runtime
behavior.
`sourceExplanationGuidance()` and `sourceExplanationReviewGuidance()` supply
read-only informational interpretation and review prompts. The consumer owns
bounded source selection, model execution and cache freshness, including
`SOURCE_EXPLANATION_PROMPT_VERSION`. These explanations do not become Program
contracts or coding-agent instructions.
`inspectEnvironment()` returns normalized Stack resource declarations,
public non-secret defaults, value-free missing-input diagnostics, and dotenv
projection paths without returning any supplied environment value.
`inspectStackSection()` returns one exact consumer-owned section without
interpreting or executing its contents. Its default `rootMode: "repository"`
uses Git discovery. For an authorized source snapshot without Git metadata,
hosts may pass `rootMode: "directory"` and an explicit absolute `projectRoot`.
This reads that exact directory, including when it sits inside another Git
repository. It retains the same Stack validation and performs no writes or
commands. Missing/invalid roots fail; this is never an automatic fallback from
Git ownership or discovery errors. `inspectEnvironment()` and
`inspectProjectFormat()` accept the same `rootMode` with the same rules. A host
that already knows the project root and inspects it on every request, such as a
preview status poll, can pass `rootMode: "directory"` to all three and start no
Git process. `inspectProject()`, `inspectPasses()`, `inspectCollaboration()`
and `inspectSubsystems()` accept the same `rootMode`: `"directory"` skips Git's
root discovery for an explicit absolute directory the caller knows is the root
of a Git worktree, whose files `inspectProject()` and `inspectPasses()` still
list through Git. Their default stays `"repository"`, which discovers the root
once per call.

Every other operation that takes a `projectRoot` (initialization, adoption,
migration, Skills sync and inspection, agent integrations, session context,
prompts, context, the index, checks, verification, the pass record,
templates, and Stack selection and listing) accepts the same `rootMode`, and the command line takes it as
`--root-mode directory`. `"directory"` is how a project nested inside another
project's repository, such as `public/` of a repository with its own Genesis
files at its root, is its own project: Genesis reads and writes only that folder,
and names its files from it, while Git still answers for the repository around
it. Without it, Genesis discovers the repository's root and works on the outer
project.

`inspectStackSections({ names, projectRoot, rootMode, stackPackages })` returns
an array of those same section results in the requested order. Names must be
distinct and the array must be nonempty. It discovers the root once and reads
the Stack once, so related sections share one Stack identity. Each call reads
current files; results are not cached across calls. Missing sections retain
their ordinary `unconfigured` result and repository/directory rules are unchanged.

Hosts that already validate access to a shared worktree may wrap an operation
in `withTrustedGitRepository(absoluteWorktreeRoot, () => inspectEnvironment({
projectRoot: absoluteWorktreeRoot }))`. This explicitly trusts that one
canonical worktree for Genesis's Git subprocesses in the callback's async
context. Concurrent and nested operations remain isolated; it does not change
global Git configuration, repository ownership, or filesystem permissions.
Without this explicit host grant, Git's ownership check remains in force and
an ownership rejection reports `GIT_REPOSITORY_UNTRUSTED`.

Every command Genesis runs (Git, a Stack's Verification commands, the code
indexing worker, parser installs, Codex and a host context resolver) is started
by one function, Node's `spawn` in the calling process unless a host sets its
own with `setProcessStarter(starter)`. Starting a command from a large process
stalls it while the process's memory map is copied, so a long-lived host with a
big heap can pass a starter that starts commands from a small process of its
own. The setting holds for the whole process; `setProcessStarter(null)` restores
Genesis's own, and each call returns the starter it replaces (null for
Genesis's own). Genesis calls `starter(command, args, { cwd, env, stdio, input })`
with an absolute `cwd`, the command's complete `env`, and `stdio`
`[stdin, 'pipe', 'pipe']`, stdin `'pipe'` with `input` (a string or bytes to
write and end) or `'ignore'` without it. The starter returns an EventEmitter at
once, or throws for a call it refuses: `'stdout'` and `'stderr'` with Buffer
chunks, `'error'` when the command cannot start (carrying the system's code,
such as `ENOENT`) and, if the starter reports it, when its input cannot be
written (Genesis's own does unless the command stopped reading), `'close'` once with the
exit status and signal, `kill(signal)`, and `pid` once known. Output limits,
timeouts, cancellation and errors stay Genesis's: it ends a command by
signalling its process group when the handle's `pid` leads one, as Genesis's
own starter starts each command outside Windows, and through `kill()`
otherwise.

Normalized results identify their stable public contract in the `contract`
field (every one is in the exported `GENESIS_CONTRACTS`), for example
`genesis.collaboration.v1`, `genesis.engineering.v1`,
`genesis.environment.v2`, `genesis.session-context.v1`,
`genesis.stack-section.v1`, `genesis.turn-context.v1`,
`genesis.verification.v1` and `genesis.verification-inspection.v1`. A consumer defines any schema embedded inside the
opaque section body.

A host can send the generated prompt to its existing agent:

```js
const work = await generatePrompt({
  projectRoot,
  task: 'work',
  request: userMessage,
});

await currentAgent.send(work.prompt);
```

The host retains model choice, conversation context, reasoning presentation,
steering, interruption, permissions, and lifecycle ownership.

## Promise

Genesis generates transparent context-rich prompts, performs deterministic
project operations, and records exact verification evidence. Code, tests, Git
review, and the user's chosen agent remain responsible for implementation. It
does not claim universal semantic convergence, exhaustive coverage, or
whole-product correctness.

## Authored subsystems (version zero)

`genesis/subsystems.md` is the single authored map connecting architectural
responsibilities to Program operations and data. Program directories are only
navigation; Genesis never infers subsystem membership from them. Blueprint
remains non-technical product intent. Source, migrations and runtime behavior
remain evidence; the map does not define application behavior or database DDL.

```markdown
# Subsystems

## `forms` Forms

Owns reusable form authoring, rendering, and answer validation.

### Source
- Directory `src/forms`

### Program
- `genesis/program/forms/render.md`

### Data owned
- Table `database` `default` `form_definitions`

### Data used
- Nothing.
```

Each subsystem has a unique lowercase hyphenated id, title, responsibility
prose, and Source, Program, Data owned and Data used sections. Source declares
exactly one canonical project-relative Directory (`.` is allowed); roots are
unique. Nested owners take the files beneath their more specific root. Each Program module is assigned
exactly once, by its complete project-relative path. Each table has at most one
owner. Data used names a table owned by another declared subsystem. Empty
sections explicitly say `- Nothing.`; an empty initialized map contains
`# Subsystems` followed by `- Nothing.`. Data-only and code-only subsystems are
valid. The ready map is the canonical owner list for authored and indexed views. Stack
directory suggestions never split it. Every indexed source needs an owner.
Program Sources may include other subsystems’ libraries; that does not change
the operation’s unique declared owner.

Table references contain three distinct values: declared Stack resource **id**,
schema, and table. `default` selects that resource's default schema; other schema
names are literal. Never put host database names or environment values here.
Genesis validates declarations and resource references without opening a database.
Hosts resolve table references against their inspected schema and show missing
references and unassigned tables explicitly; the map is not a complete schema
inventory. Table/column descriptions and relationships remain database metadata.

`inspectSubsystems({ projectRoot, rootMode })` and `genesis inspect subsystems --json`
return `genesis.subsystems.v0`, normalized entries, status and a deterministic
identity. Program inspection additionally validates membership and referenced
modules. Context includes the relevant subsystem through its Program Sources;
`context .` includes all subsystems. Program City uses authored titles and table
associations, including data-only districts, and changes its hash when the map
changes. Opening context stays concise; detailed associations load on demand.

`inspectTests({ projectRoot, rootMode, stackPackages })` and `genesis inspect tests --json`
return `{ declared, locations, files }`: the Git-visible files at or below each
`## Test locations` entry of `genesis/stack.md`, sorted, or `declared: false` with no
files when the section is absent. The review leaves exactly these files out of its
ledger, so a host writing that ledger uses this list.

Adoption, Program refresh, work prompts, session guidance and installed workflow
skills maintain the map alongside Program in the same turn. Review checks it
read-only; Blueprint-only work leaves it alone. Ordinary private helper edits
need no map change. Existing maps must declare their source roots. Program modules require a ready
map and one owner even when the old map was missing or empty. If the map is missing, empty or invalid, Program inspection reports the
required authoring work instead of assigning operations from folder names.
Initialization creates an empty map without replacing one.

## Publishing this repository

Genesis has no release command of its own, and only the person releases it.
A release is a release commit on `main`, made with the published JSKIT release
tool (`jskit-release prepare`, which Genesis does not depend on), then the
person runs the Publish workflow (`.github/workflows/publish.yml`, from `main`
only, once Verify has passed on that commit), which publishes to npm with
trusted publishing and no token.

The release covers both packages: the root `genesis-compiler` and
`packages/genesis-stack`, which the root reaches through its `file:`
development dependency. A package whose packed contents differ from its current
npm version receives a patch version increment; unchanged packages keep their
version and are not republished. The catalog is published before the compiler.
The root `package.json` `jskitRelease.versionFiles` entry keeps the packaged
Codex plugin version in `plugins/genesis/.codex-plugin/plugin.json` equal to
the compiler version, because Codex compares an installed plugin with that
manifest. The release commit is named `Release <package@version, ...>`; the
Publish workflow itself commits and pushes nothing.

Changes reach npm only through that workflow. Commit them to `main` as usual;
nobody versions or publishes by hand.
