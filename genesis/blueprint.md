# Blueprint

Genesis is an agent-independent codebase companion. It turns a person's product
intent and optional request into a complete prompt for the coding agent they
already use. It also performs the small deterministic operations needed to
inspect and verify an ordinary local Git project.
Importing an application starter into an empty project retains the starter's
explanatory subsystem map instead of replacing it with the empty bootstrap map.
Authored destination context remains protected, and an invalid starter leaves
the destination unchanged.
Opening inspection excludes installed dependency files before collecting source
paths, while retaining ignored application content when deciding whether a
project is empty.
Connecting OpenCode to a blank project does not disqualify its generated,
ignored plugin-install metadata from starter selection; authored files remain
protected as existing content.
An embedding host may explicitly authorize one shared worktree owned by another
user; that authorization stays isolated from concurrent work and does not
change filesystem permissions or machine-wide trust.
When repository discovery fails, Genesis distinguishes an absent worktree from
an unavailable Git command, rejected ownership, or an inaccessible path. Its
diagnostics retain the failing stage and the underlying error details.
Hosts can also inspect an opaque Stack section from an explicitly selected
source directory without Git metadata. This read-only mode uses that exact
directory, never a containing repository; ordinary project inspection retains
its repository discovery and trust checks.
Hosts can read several named opaque sections together from one fresh Stack
read, retaining each section's existing result and a shared Stack identity.
Repeated calls observe current files rather than reusing a cached declaration.
A project can also live in a folder inside another project's repository. When
the host or person names that folder as the project's own root, every Genesis
operation, Skills sync included, reads and writes only that folder and names its
files from it; without that choice Genesis works on the repository's root.

The person describes the product in a non-technical Blueprint and may select a
project-wide engineering approach. Every approach keeps implementation easy to
reason about, minimal, and tied to current requirements. When good software
would require material additional complexity, the agent explains why a direct
design is insufficient and asks before proceeding. People may choose stronger
compatibility, operational, security, or reliability expectations and record
specific project obligations without turning advanced techniques into an
automatic default.
Every approach keeps verification proportional to the change: relevant checks
share setup where appropriate, long checks are bounded by a time limit, complete
logs remain in local artifacts, and agents read concise results before
expanding failure evidence. Browser checks
use targeted observations and meaningful visual checkpoints. This guidance
works with any host and preserves required coverage, isolation, exit status
and the project's policy for broad or final checks.
Every approach also keeps what the software builds fast and correct as it
grows, through checks the agent makes and judges instead of numbers to hit: a
request, job or test costs what the rows it handles cost, never what stored
history costs, so list, batch and write paths are counted at a few rows and at
realistic ones and whatever grows with the rows is fixed. Each read asks the
store for exactly the rows the code uses, with filters, existence checks and
counts in the query and pickers searching on the server. Tests take the time
their work needs: suite and slowest-file timings are read, test databases are
prepared once per run, usually from a stored snapshot checked by a digest, with
one separate full-history check, and test files stay independent so identical
runs agree. A refactor lists its behaviors and their tests first and walks the
list again afterwards. A failing test is a defect to explain, not noise, a
baseline or "environmental" (a missing tool or an environment's refusal is a
defect to fix, named). Before diagnosing a failure the agent searches history
for its own words and the code it names; a fix commit states the symptom word
for word, the cause and the class it belongs to, and a class that comes back
gets a guard that fails when it returns. A final run is one whole run of the pushed tree,
run only with the person's explicit OK, asked at the end once the work is
complete and its focused checks pass, never detached without a way to follow and stop it. Declared
constraints and protections are each tried with an input that breaks them,
access comes from the trusted context, and a change others depend on fails
loudly where the old shape remains. A short list names what is wrong in any
context, such as a silently capped read, a read narrowed in code, or tests
against a real database. A time limit only catches a hang: a slow check is
diagnosed and fixed, never given a longer limit. A copy made for a task, such as
a worktree, shares the project's installed dependencies and is removed once its
work lands or is dropped, so the project's working state stays the size its
work needs and never fills a disk. Coarse outer limits, such as a
list making hundreds of queries or a suite running for hours, mark what is
clearly broken, not targets. Test files run in parallel, and a generated file is
changed only through its source. A sanity checks guide shipped with the project
skill gives each check's examples and outer limits on demand, and each Stack
piece names its stack's tools for applying them.

The person may also choose a project-wide collaboration approach: tone, answer
length, assumed experience, explanation style, how agents handle long checks,
and additional authored requirements. For long checks the person chooses
between conservative handling, where each check runs unattended in the
session or a host's check runner, never detached without a way to follow and stop it, and reports once when it ends, saving the most tokens, and normal handling, where agents
follow a check's progress and stop a clearly broken run sooner at a higher
token cost. Until the person has chosen, the agent asks them once, early,
before its first long check, records the answer, and works conservatively in
the meantime. The choice follows the project, applies to future conversations,
and remains useful with any coding agent or host rather than belonging to one
editor.
These configured choices apply to progress updates as well as final answers.
Technical depth and terminology follow the selected experience level. Updates
describe actual changes, findings, decisions, or blockers instead of announcing
compliance with guidance or adding stock assurances about unrelated behavior.

The person may also select a Stack. Stack components contribute technology
guidance, external-resource requirements, explicit cleanup advice,
authoritative Agent Skills, structural code indexers, and initial operation
proposals without putting technology-specific behavior in Genesis core.
Genesis records those proposals as visible project-owned contracts and asks the
agent to make every one true, or to replace a complete contract with the
application's evidenced reality. The contracts remain stable when the catalog
later improves instead of silently changing how an existing application is
set up, checked, run, or delivered. Arbitrarily named operations remain opaque
to Genesis: the consumer that names one owns its schema, validation, runtime
mapping, action, and proof. A technology's proposal replaces the proposals of
the technologies it builds on. Proposals from unrelated technologies that still
compete are reported as a decision for the project to make: selection still
succeeds, and the agent writes the one section the application chooses rather
than Genesis guessing or merging. External-resource requirements remain declarations rather
than provisioning instructions. A prompt checks them against the Env the host says the
project's commands receive, and reports them unknown, never missing, when it cannot see
that Env, and pending, created at the session's first command, when the host says it has
not created that resource yet. A Stack may also declare project-relative
environment files that a host can materialize from its own resolved values.
Genesis returns only their formats and paths; it never reads values, writes
environment files, invents credentials, or stores secrets.
Genesis installs its own workflow skills and any explicitly declared selected
technology skills below `.agents/skills/` while preserving skills the project
owns: those its manifest does not record (`genesis-*` names are Genesis's).
Selecting a technology does not imply that it owns a
Skill, and Genesis does not replace generic official technology skills with its
own variants. The copies Genesis writes come from the Genesis that runs it, like
`node_modules`, so projects ignore them instead of committing them: skills sync
and initialization append the ignore block to `.gitignore`, and the next session
start regenerates ignored copies that are missing or outdated, so a fresh clone
has its guidance at the first agent start. People and hosts can inspect whether
managed copies are current and explicitly refresh them without reinitializing
the project. That refresh uses the running Genesis's skills for every project,
whatever `genesis-compiler` the project declares (Genesis's own source
repository uses its own), replaces any managed copy that differs, and does not
install packages or run application commands. The project check stays
read-only: ignored copies are a local cache whose state never fails it, while a
selected managed copy Git still tracks fails it when missing or outdated, with
one message naming the `git rm -r --cached` that untracks it; an existing
assistant still needs its normal context refresh to use changed instructions.
Concise Stack Guidance applies across implementation,
explanation, review, and cleanup whether or not the piece declares a Skill,
without becoming verification evidence. The generated work prompt may use an
existing Program explanation and function inventory, but code and executable
checks remain the implementation evidence.

Program is maintained through an explicit prompt. It explains only meaningful
public operations while hiding incidental helpers and framework plumbing.
A separate authored subsystem map explains responsibilities and connects each
subsystem to its operations and the data it owns or uses. Returned responsibilities
and operation contracts preserve their authored Markdown structure.
Each subsystem has one directory boundary. Program ownership is explicit and
unique, independent of Program document folders. Referenced libraries can belong
to another subsystem. Indexed views reuse these same boundaries and descriptions
rather than deriving a competing owner list. A Program module may also record a short informational map of
the important helpers needed to change its operation. Program is ordinary
reviewable Markdown, not authority or a claim of semantic currency. Projects
retain substantive responsibility explanations when regenerating a subsystem
map. Changed boundaries reconcile their prose, Program membership and main-source
anchors together; visual consumers shorten previews without changing the authored
explanation or maintaining another subsystem list. Projects
may add to or override a selected Stack component's Description, Guidance,
Adoption, Post-change, and pass fields through a matching technology file
below `genesis/stack/`. Post-change contributions from every selected component
are completed in the original implementation turn.

Genesis prepares its own language parsers through the command line or the same
public library interface used by embedding hosts. Ordinary indexing automatically
downloads a missing pinned parser when source in that language is first indexed,
keeps it outside project dependencies, and reuses the verified installation.
Hosts can prepare and verify the complete set before release and disable runtime
downloads. Installed parsers are loaded in a finite child only when their language is indexed;
preparing every language does not load them all into the host process.
Prepared installations retain the current platform's binary without upstream
build sources or binaries for other platforms. Failed preparation remains
visible and does not publish an incomplete installation.

Genesis maintains two derived views. Machine City is a detailed structural map
of source files and the public and internal functions found by selected Stack
indexers. Agents can query it before creating another helper or operation so
they reuse established behavior where appropriate. Program City is a simpler
map of conceptual subsystems and their public Program operations. Both are
replaceable navigation data, not authority, proof of duplication, or claims of
complete runtime behavior. Hosts may render the same JSON
without owning a second private extraction system. A stack-neutral architecture
projection connects directory boundaries, available public symbols and evidenced
source dependencies. Technology inspectors can supply actual UI pages, screens
or scenes, component uses and scoped entry operations without requiring web
routes or a particular language. Direct external dependencies can appear as opaque
public package boundaries with import paths and available public symbols.
Project-owned workspaces keep inspectable directory ownership. Missing evidence
remains visible as uncertainty.
An excluded local package entry remains visible as an unavailable interface
without preventing the rest of the architecture from loading.

People can also generate a review prompt that asks their agent to compare
Blueprint, code, Program, and tests, identify contradictions or gaps, and
distinguish evidence from inference. It judges the tests of what changes, not
the suite, which is the Test pass's alone, so a project never pays for its tests
twice: the relevant ones run and pass, with what ran and what was not verified
reported; changed behavior has tests, which the review writes; and a change
that deletes, skips or loosens a test or raises a time limit is a finding, read
from the change's own diff. It knows the test files from what the project
declares (the Stack's test locations, which the Test pass keeps matching the
suite and Genesis lists for hosts), never from names, leaves them out of its
ledger, and judges every test file too (whether it runs in the suite, its speed
and isolation), saying so, only where the project declares neither. The
review fixes what it finds, writing each defect's failing test before the fix.
It also reports what makes requests slower than their work: query counts that
grow with the rows, history-sized access checks, paths never tested at
realistic counts; reads narrowed in code instead of the
query, and capped reads used as if complete; behavior a refactor dropped;
declared constraints nothing enforces or access taken from ids the client sends;
and structure as well as the change: the project's lint and checks, tables
without one owner that every query goes through, and work over a whole
population inside a request, each judged against the sanity checks guide.

Each initialized project records the format of its Genesis files. A narrow
format inspection gives hosts compatibility information without inventorying
application files or loading project guidance. It uses the same repository
trust checks and format classifications as full inspection.
Genesis reports when that format differs from the format understood by the running
tool, including a concrete action that a host can follow. Recognized older or
previously unversioned projects can be advanced deterministically; projects
created by a newer Genesis are never downgraded. Initialization remains the
starting point for a new project and does not silently reinterpret legacy
Genesis material.

An existing codebase can adopt Genesis without importing, moving, or replacing
its implementation. Adoption initializes the explanatory files and hooks, then
returns the prompt for creating its initial Blueprint and Program. On a large
codebase, the person's agent may divide inspection among subagents when useful,
but must reconcile their findings into one coherent explanation and identify
anything left uncertain.

Running `genesis init` installs Genesis workflow Agent Skills and project-local
guidance adapters for Codex, Claude Code and OpenCode without selecting any technology. The
same short operating guide is loaded for a new session and refreshed after
compaction. For a new project, it keeps technology research and source
creation behind a technology-neutral product gate: what is being built, who or
what uses or invokes it, and the first observable useful outcome. It then asks
the agent to follow one smallest path through selected technology guidance, or
authoritative documentation for an unmatched technology, broadening research
only for a concrete failure, and to report requested behavior or declared
operations that remain unproven. Codex uses its project
session hook; Claude Code uses project SessionStart and UserPromptSubmit hooks;
Claude receives the complete guide through bounded native hook outputs so long
guidance does not depend on the agent opening a separate output file; there are
enough of them for the project guidance at its cap beside the host's part at
its bound, and a guide over them names the part over its own bound. A Claude
session start renders the guide once, and every part delivers a slice of that
one text.
OpenCode retains one rendered copy per session and includes it in
model context without adding a transcript message or agent turn.
The common guide includes the names, descriptions and canonical paths of the
Genesis skills installed in the project, so an agent can discover and read them even
when its native skill search uses a different directory.
Hosts can refresh the generated OpenCode adapter independently of authored project files.
Unused turn hooks can be disabled before spawning a process; active hooks cache
one result per user message and report bounded exit, signal, timing and stderr
diagnostics on failure. The implementation skill keeps intentional Blueprint and affected Program changes
aligned in the original turn, while selected Stack Post-change guidance is
completed there. An application that must run untrusted code declares the
sandbox capability it needs through its hosting platform's own mechanism, in
effect only once the deployment's owner approves it; the agent never loosens a
platform's sandbox or security settings, declares a runtime, permission or
capability the platform lacks, or switches features off to make a build or
deploy pass, and instead explains the failure and asks the person to decide.
Host-level preparation beyond the package manager lives in one script per
hosting environment, `scripts/hosting/<host>.sh`, chosen by `HOSTING_SCRIPT`
and run from the platform's preparation step; it holds only what differs
between hosts, uses only what the host offers, fails loudly where the host
lacks something, and exists only in applications that need it.
It ships a user-visible change with its covering browser specs
updated and run, classifies a failing spec as outdated or a regression before
changing it, and treats test resources a managed host supplies as that host's
contract, reporting their defects instead of compensating in the project. It
verifies speed like behavior: a list, batch or write change ships with a
realistic-count test that compares its query count at a few rows and at a
realistic number, a grown count or timing is traced to its cause rather than
absorbed by a longer time limit, retries or smaller fixtures, a changed read
narrowed in code moves into the query, and a refactor's behavior list is walked
again before completion is reported. Before reporting data access, tests, a
refactor, a screen or a release done, it reads the matching section of its
sanity checks guide.

A persistent host may add one stable host-owned contribution to that session
guide and one separate untrusted contribution to selected real user turns. The
host owns the contribution's meaning and provider-native placement; Genesis
only invokes the one explicitly supplied driver, accepts up to 64 KiB of UTF-8
session contribution, cuts a larger one after its last whole line that fits
with a line saying so and a warning naming its size, keeps its own guidance
whole whatever the host's size, and never
passes it the authored user message. The turn contribution is deliberately
small and contains none of the stable project guidance. When the installed
session adapter and host driver are in different processes, one explicitly
configured executable may resolve either contribution from the provider's
native session id and requested lane. There is no driver discovery or general
plugin system. A host may instead claim complete instruction delivery for one
native conversation, without inspecting unused project metadata before forwarding
that validated delivery. Independent command-line conversations keep standalone
guidance in the same project without changing its hooks. An unavailable declared
owner produces an error instead of silently switching delivery owners.

Deslop is a separate explicit request. By default it cleans up the invoking
agent's own changes for the current task across preceding turns, committed or
uncommitted. An explicit commit, first-parent count, or exact range takes
precedence regardless of authorship. The agent establishes ownership from task
and edit history, preserves unrelated work and existing staging, and asks for
scope when ownership is unclear. A dirty worktree is allowed; a prior commit
is not required. Deslop preserves behavior, listing the behaviors in scope and
their tests before editing and confirming each afterwards, fixes a defect it
finds as a separate fix with its own test, and leaves reviewable
uncommitted changes without rewriting history. Genesis owns that scope and invariant
cleanup contract. Selected Stack Deslop fields and technology skills may improve the
cleanup for the chosen technologies without broadening the scope or weakening
behavior preservation. A direct Deslop request in a skill-aware agent resolves
the canonical project prompt once in the same turn, ensuring those selected
Stack additions are present without creating another agent turn.

Deslop is one of eleven passes a person asks for by name, each with its own
workflow skill and Stack field. A pass covers the whole app and checks every
file of its scope: it runs over the project's own source, never generated,
vendored or dependency files, or over the changes since its last completed run
judged against the whole app, each with a request Genesis writes; its own runs
are never lighter, and only a host's run over a base it chooses, never
recorded, is. As prompt tasks, a bare Deslop or UI pass keeps
to the agent's own changes, a bare review keeps to the relationship between
Blueprint, code, Program and tests, the identity, quality, data, security, user
experience, speed, test and UI masterclass tasks default to their pass, and any of them can be
narrowed to a section or explicit commits; only a pass's own runs are the pass.
The review was a task before it was a pass and still runs as one where the
Genesis that serves the project predates its pass. A host may also run any pass over the
changes since a base it chooses, such as where a piece of work started; Genesis
writes that request too, and such a run is never recorded, so it never moves the
pass's last completed run. A run over changes carries in full only the
subsystems and Program explanations those changes touch and names every other
one by its place, so its prompt stays the size of the change and loses nothing.
Every pass report, whatever its scope, says what it read in full and what it
only searched or sampled, gives its coverage in numbers, and calls a run whole
or complete only when it covered every item in its scope. A pass ends finished,
with everything found within its scope fixed and proven, or with numbered
questions for the person, each with a recommended answer, which it picks
itself when the person said to; it never ends partial or leaves what it found
for later, carries on in its next turn when it runs out of room, and lists
only what lies outside its scope, apart from its fixes. Its new tests are each
seen to fail once; one locking in a protection that already held fails because
the product was broken on purpose, and every such break is reverted, with the
test seen passing again, before the pass ends. Every run of a pass
reads every file of its scope and keeps a ledger of what it read,
which the pass's own procedure keeps from the run's start, with its request,
ticking each file once read.
The run reads every file of that ledger in full under its own lens, once per
pass, never counting a search as reading, and a tick is never undone: what its
own commits change stays read, which one review of its diffs since it started
checks instead. Its checklist holds its lens's items and its findings, never
the files; it ticks each item only with evidence a reader can check, shares
the files among several agents where the host can run them, commits its own
work in small steps and opens its report with the files read in full and the
count of items ticked; how a pass reads every file is written once and each
pass adds only its lens. The Master pass runs every pass the project offers, or
the ones a person names, one after another in a fixed order
(the review first, then the tests, then security, Deslop last), each committed with lint and the tests covering
its changes passing in one run before the next starts and a pass's questions stopping it until they are
answered; the whole test suite runs once, at its end, only with the person's
OK, and no pass inside it, the Test pass's measurement included, starts a whole
run of its own, since the person decides when one happens; it keeps a Master ledger so an interrupted Master pass
continues, gives one combined report, has each pass record itself at its own
last step and is recorded itself once it is declared finished,
and, once one has completed, also runs over the changes since it, each pass
checking the changed code, the code around it and the whole app for what
those changes duplicate or leave dead. A run since a commit reads the changed
ranges Genesis lists, each with its context, rather than every file the
changes touched, and covers the whole app instead once those changes reach half
the project's source. Once a pass is done in the Master ledger, the Master pass
goes straight to the next one: earlier passes do not catch up on later passes'
changes within it. They see newer code when the person runs the Master pass
again later, each pass then reading only its changes since its own recorded
commit, a pass with none running over the whole app, and whether to do so is
the person's call. A run works its changed ranges out again right before
reading a file's ranges, never trusting the line numbers its ledger was written
with. Each pass is recorded at the
commit it saw through, a pass that never settled keeps its old record, and
every step is logged as events from which Genesis keeps a status a host can
show live. Without any host, and whatever coding tool runs it, the Master
ledger is the person's overview, kept current at every step, the run tells the
person when it runs the passes in another order than they named, and every
pass keeps everything it and its helper agents write and read again in its own
folder in Git's own directory, never in a shared temporary folder. A pass
breaks the product on purpose only through Genesis's break operation, which
swaps one exact text in a temporary copy of the working tree of its own, never in
the tree other agents read and test in, runs the command there and deletes the
copy even when the command fails or is stopped; a resumed Master pass first
reverts leftover breaks and accounts for
uncommitted work. The run status shows each running pass's done and total items,
one plain line on where the run stands, and
"behind" measured against the code now; every helper writes its report to a file
in the pass folder. A pass's run over the changes since any commit in the history reads
every changed range, but only a run
since the pass's own recorded commit records it; requests name the run plainly, without "deeply", and
those written before still work. The Master ledger shows the running pass's steps in one shape a host can show.
Passes that prove their work with screenshots (quality, user experience and UI, and the identity and
UI masterclass passes when named) run back to back in a Master pass, after the speed pass,
all shooting one width and theme set; they keep their screenshots in
one shared place, valid only for exactly the code as it is now, retake every screen by one command at the
start and at handover, open only those whose image changed, each recorded, and cannot hand over until
every changed one was opened; screenshots of the current code are deleted only at the end of the Master
pass, or of a pass run on its own.
The identity pass gives the software a look of its own drawn in code (one seed colour, one module for every non-interface colour,
seeded artwork per kind of content, a logo, empty states, a loading screen and
sign-in) under a chosen style option. It decides the look once, since a look
that keeps shifting is worse than one that is merely good, so it runs only when
a person names it: once a first working version exists, and again only for a
rebrand or a big new area, named as its scope. Like the UI masterclass pass it
is never recommended on a schedule, offers no run over a base a host chooses,
and a Master pass that names no passes leaves it out. The quality pass makes every state, edge
case, refusal and accessibility basic hold up and proves it by using the
software. The data pass makes queries, constraints, migrations and indexes hold
up at realistic sizes and proves it with counts. The security pass makes every
way in refuse what it should, across authorization, sign-in and sessions,
input, secrets, production settings, dependencies and outbound requests, proves
each finding by sending the input that breaks it against a copy the run
controls, keeps a test that fails without each fix, never weakens a protection
to make something pass, and lists what lies outside its scope. The user experience
pass walks the main tasks the Blueprint names as a new and a returning person,
cuts their steps and decisions, makes them easy to find and plainly worded,
offers Undo where an action can be undone, and reports each task's steps before
and after, changing the path but never the product's rules or protections.
The speed pass makes screens, requests, jobs and startup take the time their
work needs: it measures each wait first on a realistic build at realistic
sizes, fixes the cause (screens that load only what they need, requests
batched, unchanging work done once, nothing running without use), fixes query
counts and indexes with the data pass's method, measures again the same way,
and never raises a limit, adds retries or shrinks data or coverage to get
faster. The test pass makes the test suite prove what the software does,
quickly: a test that fails without each behavior, nothing weakened, each file
owning its data and reaching no outside service (proved with outbound network
refused), preparation once per run, files in parallel within the machine's
test budget, every failed part named by the run, and guidance that says exactly
how the suite runs; it owns the tests' speed.
The UI masterclass pass is the UI pass's deep, expensive big brother: a
whole-app rebuild of the UI and UX to the design system's own standard, run as
the pass's own run, through its every step to completion, in which two fresh expert agents review every screen,
shared and generated screens first, at four widths in light and dark, until
both find nothing, judging visual quality as well as compliance (a screen that
keeps every rule but is flat or text-only is a finding), with the work
committed screen by screen and every choice
kept in a decision ledger. It is rare, long and costly, so it runs only when a
person names it: it is never recommended on a schedule, offers no run over a
base a host chooses, and a Master pass that names no passes leaves it out. Its
skill holds the method for any design system; the selected Stack supplies the
design system's official values, Material 3's for JSKIT.
Their contracts fit any software and point at the
engineering approach and sanity checks guide; selected technologies add where
each piece lives. A host lists the passes, with a title, a description and a
recommendation hint each, from Genesis instead of naming them, and decides
itself when to offer one; it offers the runs Genesis lists, sending each run's
request as written. A pass runs as its own procedure, with Genesis alone: it
keeps one state of its own (its files and which are read, its findings and the
steps done), takes its steps in a fixed order (read, fixed, reviewed, verified,
finished), and cannot finish until every step is done, whatever its size. Its
last step records it, in the project's committed pass record, in a commit of
its own; a queue runs passes one after another in the Master order, and a host
only hosts the procedure, never standing in for it with a plan of its own. The
same record can still be written by hand, with one command that can also commit
the record alone; the listing reports that time, so a host can show
which passes have not run for too long, and the next run since the last one
counts from the commit that carries the record, so a host keeps that commit
apart from later work. A record may instead name the commit it counts from, to
repair one that landed with later work. A record that is a bare time, as
Genesis wrote it before, offers the whole run only, with a warning that names
the fix. The
running Genesis serves every project, whatever `genesis-compiler` its
`package.json` declares, so every project gets every pass it has; only
Genesis's own source repository serves its own skills and passes, and gets
exactly those its source has.
Genesis does not start an AI agent; the host already in use owns the interaction.
Genesis does own the first project prompt and gives each project kind a separate
opening contract. New projects alone receive product-discovery questions and
the current Stack and engineering-profile catalogs. Existing projects receive
none of that new-project guidance: they receive the full Blueprint, a concise
summary of selected technologies and Program status, and the complete effective
guidance for each contributing Stack component under its own heading. Detailed
Program modules, source lists, project operations, indexes, and skills are
loaded later for the relevant path instead of becoming opening paperwork. When
the person requests another technology, the agent checks Genesis's current
supported choices before proposing how to add it. A partial new-project answer
resolves only the decision it identifies, and Stack confirmation never
substitutes for product intent. A project with no
implementation and no selected Stack remains in that opening conversation even
after its Blueprint gains a description. Technology is never silently selected;
the person's choice is applied through the ordinary Stack command before
technology-specific work begins. When the person names an unselected
technology, the agent checks the current catalog first and asks before adding
an exact matching component. A confirmed selection applies its declared
dependency closure, synchronizes any skill the component owns, records the
proposed contracts, and immediately works through them in the same task. The
resulting technology-owned guidance and explicit project contracts—not the
component id alone—determine how actual project dependencies and operations are
prepared. A declined or unmatched technology continues through the technology
owner's authoritative documentation without an invented component or repeated
prompt.
The person reviews or restores edits with Git. Genesis reports structural facts
and exact verification commands without claiming universal convergence,
exhaustive coverage, or whole-product correctness.
An optional Codex discovery plugin runs at session start and strongly recommends
adoption when an existing nonempty Git project has no Genesis Blueprint; it
never performs adoption without the person's approval.

The curated technology guidance explains application-owned integration
configuration and Env references. Runtime pieces describe native implementation,
Vue covers client boundaries, and database pieces cover persistence correctness.
They point to provider contracts without turning Genesis into an integration runtime.
SQLite guidance includes persistent filename declarations and consistent backups;
its Laravel integration distinguishes the database filename from the driver
selector. Applications own migrations and preservation of data during adoption.
Node's catalog proposes a visible connected-package default without inventing
repositories or executable preparation. The consuming editor owns its meaning;
existing projects explicitly reconcile missing declarations, and their authored
contracts remain authoritative.

Claude Code discovers the same canonical project skills through relative links
in `.claude/skills`; Genesis maintains those links alongside skills without
copying their content or replacing user-owned Claude skills.
Starter import preserves these exact generated links and recreates them from
canonical skills in a bare project. Arbitrary source or destination links remain
rejected rather than followed.

The official JSKIT starters are Basic app, App with no users, but a database, App with users
and Accounts hub. They offer complete source with prepared test infrastructure;
Database adds MySQL without requiring login, Accounts adds authentication and
persistence, and Accounts hub is an OpenID Connect hub that gives an owner's
other apps one sign-in.

Maintainers publish the compiler and catalog independently from reviewed,
committed source. The person commits the release commit on main, then runs the
repository's Publish workflow from main once Verify has passed on it; it
publishes through npm trusted publishing, with no token in the repository or
the workflow, and commits nothing.
Publication skips identical releases already on npm and rejects changed content
under an existing version. Interrupted releases can be retried from the same
committed source using npm as their publication record.
