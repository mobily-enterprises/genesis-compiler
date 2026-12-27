# Passes

A pass is an operation a person asks for by name over the whole app. It never
runs because an agent turn finished; a host may run one over the changes since a
base it chooses, such as where a piece of work started, when the person asked
for that (see [Runs over a base](#runs-over-a-base)). Genesis has eleven:

| Pass | Task | Pass request | What it does |
|---|---|---|---|
| Deslop | `deslop` | `Deslop the whole app.` | Simplifies the app's code without changing what it does. See [Deslop](deslop.md). |
| UI pass | `ui-pass` | `UI pass the whole app.` | Makes screens exact to the Stack's design rules. See [UI pass](ui-pass.md). |
| Visual identity | `identity-pass` | `Give the whole app its visual identity.` | Gives the software a look of its own. It decides the look once, so it runs only when a person names it. |
| Quality pass | `quality-pass` | `Quality pass the whole app.` | Makes states, edge cases, refusals and accessibility hold up in use. |
| Data pass | `data-pass` | `Data pass the whole app.` | Makes queries, constraints, migrations and indexes hold up at real sizes. |
| Security pass | `security-pass` | `Security pass the whole app.` | Makes every way in refuse what it should, each fix proved by trying the attack. |
| User experience pass | `ux-pass` | `User experience pass the whole app.` | Makes the main tasks short and clear, each walked before and after. |
| Speed pass | `speed-pass` | `Speed pass the whole app.` | Makes screens, requests, jobs and startup take the time their work needs, each wait measured before and after. |
| Review | `review` | `Review the whole app.` | Checks the work against what the app should do, with a test for each changed behavior, writing each defect's failing test, then fixing it. Leaves the suite itself to the Test pass. |
| Test pass | `test-pass` | `Test pass the whole app.` | Makes the test suite prove what the app does, quickly: each behavior's test fails without it, each file owns its data and reaches no outside service, the suite runs in parallel from a snapshot, every run names every failure, and the guidance says how it runs. Owns the tests' speed. |
| UI masterclass pass | `ui-masterclass-pass` | `UI masterclass pass the whole app.` | Rebuilds the whole app's UI and UX to the design system's own standard, two fresh experts per screen until both find nothing. Rare, long and costly: it runs only when a person names it. See [UI masterclass pass](ui-masterclass-pass.md). |

Each pass is also an ordinary prompt task that a request can narrow: a section
(`Quality pass the Orders section`), the agent's own changes, or explicit
commits, with the meanings Deslop gives them. A bare `Deslop` or `UI pass`
keeps its task's default, the agent's own changes for the current task, and a
bare `Review` keeps its own, the relationship between Blueprint, code, Program
and tests; every other pass's task defaults to the pass's run over the whole
app. Only a pass's own runs are the pass, and only they are recorded, by their
own last step (see [The pass procedure](#the-pass-procedure)). The
[Master pass](#the-master-pass) runs them one after another.

The review was a task before it was a pass, and its prompt runs without its
skill (`selfContained` in `src/index/passes.js`); where the Genesis serving the
project has the skill, the prompt sends the agent to it, for the lens the
review adds to its ledger. Genesis's own source
repository, when it predates the Review pass, still runs the review task and its
runs over a base; it has no Review run of its own or record until it updates.

The visual identity pass and the UI masterclass pass run only when a person
asks for them by name (`onlyWhenNamed` in `src/index/passes.js`): their
recommendation is `on-request`, they offer no run over a base, so a host never
runs them after a plan, and a Master pass runs them only when its request names
them. The identity pass decides the app's look once: run again by every
whole-app Master pass, it would rethink the seed colour, logo and artwork, and a
look that keeps shifting is worse than one that is merely good. So it runs once
a first working version exists, and again only for a rebrand or a big new area,
named as its scope; the UI pass is the one that runs again and again. See
[the UI masterclass pass](ui-masterclass-pass.md).

## Whole app or only the changes

A pass can look at the app in two ways.

- **The whole app.** It reads every file of the app's own source, in full. This
  is the only way a pass sees code nobody has touched for a while, so run it
  the first time, now and then, and after a big rewrite. Ask for it with the
  pass's request, such as `Review the whole app.`, or `Master pass the whole
  app.` for every pass.
- **Only the changes since its last run.** It reads every piece of code that
  changed since the pass last finished, each in full with the code around it,
  and checks those changes against the rest of the app. This is the cheap,
  routine run. Each pass counts from its own recorded point: where it last
  finished, not where some other pass did. The run is offered (in `genesis
  inspect passes`, and as a request such as `Review: the changes since
  commit abc1234, judged against the whole app.`) only once that pass, or a
  Master pass that ran it, has been recorded as finished.

When the changes since the last run cover half the app's source lines or more
(`threshold` 0.5 in `genesis inspect changes`), the run reads the whole app
instead, because by then that costs about the same and misses nothing. Use the
changes run for routine work and the whole-app run periodically.

## Runs

A pass takes a series of files and checks all of them: every run of a pass
reads every file of its scope, item by item, and there is no lighter run of it.
A pass offers up to two runs, each with a request Genesis writes:

- **Whole app**, always: the pass request above, for example `Security pass
  the whole app.` The scope is the
  project's own source in every subsystem; generated output, build artifacts,
  vendored or copied third-party code, dependency directories and lockfiles are
  never part of it.
- **Since last completed**, once a commit in `HEAD`'s history marks where the
  pass was last finished (see [The pass record](#the-pass-record)): `<Title>: the changes since commit
  <commit>, judged against the whole app.` The agent reads every range changed
  or added since that commit, as `genesis inspect changes --since` lists it, with
  its context, and the code those changes call, are called by or replace, and
  checks each change against the whole app for what elsewhere
  already does what it adds and for older code it should have reused or now
  leaves dead. A [Master pass](#the-master-pass) since its own last completed
  run gives each pass a request of this same form.

The same request naming any other commit in `HEAD`'s history is the same run
over the changes since that commit, but only a run since the pass's own
recorded commit records the pass when it finishes. Requests Genesis wrote before
1.10.63, with `deeply` (`Security pass the whole app deeply.`, `<Title> deeply:
the changes since commit <commit>, …` and `<Title> deeply: the changes since
base commit <commit>, …`), are still read as these runs.

Both are worked through with a ledger and a checklist, as [How a pass reads
every file](#how-a-pass-reads-every-file) says, and both are the pass, recorded when
they finish, so a whole run followed by runs since the last one covers
every change. A pass that has never completed offers the whole run only. When a
prompt's request is one of these requests, alone or as the last paragraph after
a host's own framing, Genesis adds a `PASS RUN` section stating the run's scope
and a `PASS LEDGER` section. Genesis recognises the exact text it wrote and reads
nothing into other wording: a bare `Deslop`, a Deslop of one commit or of the
agent's own changes, a narrowed pass, or other wording of a run request
(`Deslop the whole app` without its full stop, or inside a longer paragraph)
gets neither and is never the pass.

```bash
genesis prompt --task deslop "Deslop the whole app."
genesis prompt --task deslop "Deslop: the changes since commit a1b2c3d, judged against the whole app."
```

## Runs over a base

A host may run a pass over the changes since a base commit it chooses, such as
the commit where a piece of work started, when a person asked it to, for
example after each completed plan. The listing gives each pass the requests as
`sinceBase`, with `{base}` standing for the commit's hash:

- `<Title>: the changes since base commit {base}, judged against the whole
  app.` The agent starts from `git diff <base>`, then judges those changes
  against the rest of the project's own source and fixes what they need
  wherever the fix lands; what they neither touch nor cause is outside its
  scope.
- `<Title>: the changes since commit {base}, judged against the whole app.`
  (the listing's `deep` field), when the Genesis that serves the project runs
  the pass: the pass's run since that commit, every changed range read, as [How
  a pass reads every file](#how-a-pass-reads-every-file) says, and recorded
  only when that commit is the pass's own recorded one.

Genesis adds the `PASS RUN` section (and the full run's `PASS LEDGER` section).
A run over a base is not one of the pass's own runs, so it is never recorded
and never moves the pass's last completed run, which stays with the whole and
since-last runs a person starts. A base that is not a commit
of the repository is refused with `PASS_REQUEST_INVALID`.

A pass that runs only when named, the visual identity or the UI masterclass
pass, has no run over a base: its `sinceBase` is null and its base requests are
refused with `PASS_REQUEST_INVALID`, so no host runs it after a plan.

```bash
genesis prompt --task review "Review: the changes since base commit a1b2c3d, judged against the whole app."
```

## The Program a run over changes carries

A run over the changes since a commit (since the last completed run, since a
base, or a Master pass since its last completed run) gives in
full, in its `GENESIS CONTEXT`, only the subsystems and Program modules those
changes touch, as `git diff <commit>` lists them: a module when they touch its
Program file or a source it cites, a subsystem when they touch a file of the
project's own source in its directory or one of its modules. Every other
subsystem is named only by its id and directory, and every other module only by
its path and subsystem, so nothing is lost, only referenced, and the agent reads
one in `genesis/subsystems.md` or at its path when the work reaches it. The
Program's `scope` says how many of each it carries. A run over the whole app
carries them all.

## How a pass reads every file

A search for the usual kinds of mess finds only what it searches for; code
harder to follow than it needs to be, oversized parts and one job written in
different words show only when every file is read. A pass reads them all. How
is written once, in the shared `PASS LEDGER` section that every run of a pass, and
the full form of a run over a base, carries (`prompts/pass-ledger.txt`); each
pass's skill adds only what its lens puts on the checklist, under its own
`## Pass ledger`.

- **A ledger of every file read.** The run's ledger lists what it reads: every
  file of its scope, without Genesis's own files, lockfiles, links or binary
  files, or, for a run since a commit, the changed ranges `inspect changes`
  lists. `genesis pass start` writes it in the pass's own state, with the run's
  request word for word, and the run ticks each file with `genesis pass tick`
  once it was read in full (see [The pass procedure](#the-pass-procedure)); that
  ledger is the only one. A tick is never undone: a file read in full
  stays read, also after the run's own commits change it, because one review of
  every change since the run's start commit, diff by diff, checks those (the
  pass's own reviewed step, before its final tests). Only a change from outside the run, one after that review or
  one not committed means the file is read again. Every file is read in full,
  every line, under the pass's own lens, once per pass: reads whose ranges join
  up to the last line, or output that is exactly the file. Search (grep, rg,
  head, tail, a partial range, output cut short) never counts; a file too big
  to read at once is read in ranges that join up. Where a host offers a
  read-coverage check, its report outranks any agent's account of what it read.
- **Checklist first.** Before changing anything, the run writes a checklist of
  its own items: the lens's items (every way in for the security pass, every
  query, migration and constraint for the data pass, every screen for the UI and
  identity passes, every main task for the user experience pass, every slow
  screen and request for the speed pass, every behavior and every list, batch
  and write path for the review, whose ledger leaves out the declared test
  files, and what each test file shows and every part of the suite for the
  Test pass), its
  cross-subsystem item and, as they are found, its findings as ordinary fix
  items. It never lists the files; the ledger does. The checklist is the file
  the prompt names in Git's own directory for the worktree
  (`.git/genesis/passes/<pass>.md` in an ordinary clone), opening with
  `Request: ` and the run's request, which is never committed or pushed; a
  host's plan never stands in for it. An interrupted run continues it. Each
  finding also goes into the pass's state with `genesis pass fix add` and is
  proven there with `genesis pass fix check`. The run's
  working files, such as the measurements and output it keeps, always stay in
  the folder beside that file (`.git/genesis/passes/<pass>/`).
- **Ticks need evidence a reader can check:** a test, by its file and name, that
  is part of the whole suite and passed; a measurement or output file the run kept;
  a commit; or the command and the refusal it saw. Prose alone never ticks an
  item the pass asks to prove, and an item not done stays unticked with its
  reason: work for the run's next turn, or a question for the person.
- **Several agents.** The run shares the ledger's files along the subsystem
  map (`genesis/subsystems.md`, otherwise the top-level source folders),
  biggest files first. Where the host can run several agents, each share goes
  to its own agent, as many as the host's test budget and limits allow, and
  each helper writes its report, listing the files it read in full, in the
  pass's folder; the agents run focused checks only, and the coordinating agent
  does the cross-subsystem item, which each lens names, and the end of the run:
  the whole-suite question, and the run if the person allows it. A host that
  runs one agent works through the ledger itself.
- **Changes.** The engineering approach's refactor rule applies, and each pass
  keeps its own limits: Deslop's cleanups still keep behaviour, and a defect it
  finds is a separate fix with its own test.
  The run commits its own work as it goes, one checklist item or concern per
  commit with a message saying what changed and why, leaves nothing
  uncommitted, and ends with lint and the tests covering its changes passing,
  in one run, on the final tree, and the question about one whole-suite run.
  It records the pass only with its last step, `genesis pass finish`: see [The
  pass procedure](#the-pass-procedure).
- **Report.** It opens with the files read in full out of the ledger, for
  example "196 of 196 files read in full", and the checklist count, for example
  "24 of 24 items ticked with evidence", says how many ticks rest on each kind
  of evidence, lists every unticked item with its reason and every commit, says
  whether it ran with several agents or as one, and states what now behaves
  differently, or, for a pass that keeps behaviour, that behaviour is unchanged
  and how that was proven.

## The pass procedure

A pass runs as its own procedure, with Genesis alone: `genesis pass` keeps one
state for each pass (its ledger of files and which of them are read, its
findings, and the steps done), takes the steps in a fixed order, refuses each
until the one before it holds, and records the pass when its last step
finishes. No pass finishes until every step is done, whatever its size: a run
over one file, or one with no findings, is no exception. A host only hosts the
procedure; it never keeps a plan of its own that stands in for it. Each pass's
`PASS LEDGER` section tells the agent to run it, command by command.

### Where the state lives

The state lives in the folder `--state-dir <dir>` names, else
`$GENESIS_PASS_STATE_DIR`, else `$(git rev-parse --git-path genesis/passes)`
(`.git/genesis/passes/` in a plain clone), so it is never tracked, committed or
pushed:

- `<root>/<pass>/run/` holds the pass's open run:
  - `run.json`, the run itself, schema `genesis.pass.v1` (not
    `genesis.pass-run.v1`, which names the run log's status);
  - `ledger.tsv`, one line per file, `<path>\t<unread|left-out|waiting>\t<ranges
    or reason>`; the last line for a path wins;
  - `ticks.tsv`, one line per tick, `<path>\t<at>\t<by>\t<blob>`; the first tick
    of a path counts, and a tick is never undone;
  - `findings.jsonl`, the findings with their tests, proofs and dismissals;
  - `steps.jsonl`, the steps taken.
- `<root>/<pass>/done/<runId>/` holds each finished or abandoned run, as it
  was.
- `<root>/queue.json`, schema `genesis.pass-queue.v1`, is the queue.

The checklist of the pass's lens items stays in its checklist file,
`<root>/<pass>.md`, and its working files in the folder `<root>/<pass>/`, as
[How a pass reads every file](#how-a-pass-reads-every-file) says.

At the start, the ledger leaves out by rule what no one asked to read:
Genesis's own files, lockfiles, links, binary or empty files, files Git marks
`linguist-generated` or `linguist-vendored`, the Stack's package folders and,
for the review, the declared test files.

### Six steps

Each step is a marker in the run, and each needs the one before it:

| Step | Marker | How it is reached |
|---|---|---|
| 1 | `started` | `pass start`. |
| 2 | `read` | Written by itself once every ledger path is ticked or left out and none waits. |
| 3 | `fixed` | `pass step fixed`, once every finding is proven or dismissed; a run with no findings is fixed too. |
| 4 | `reviewed` | `pass step reviewed --through <sha>`, after a Review and Deslop of `startCommit..<sha>` whose prompt `pass review` prints. The review's findings reopen step 3. |
| 5 | `verified` | `pass verify`, which runs the Stack's Verification, or a host's `pass step verified --head <sha> --tree <codebase hash> --exit 0 --ref <id> --by host:<name>`. |
| 6 | `finished` | `pass finish`. |

A commit that lands after `reviewed` or `verified` makes that marker stale:
`pass status` reports it missing again, and the step is made again over the
newer commits.

`pass finish` refuses with `PASS_STEPS_MISSING` unless markers 1 to 5 hold,
nothing waits, no finding is open, `genesis break status` is empty, the tree is
clean and the tree hash `verified` recorded equals the current one. Then it
writes the pass record exactly as `genesis passes done <pass> --at <HEAD>
--commit` does (see [The pass record](#the-pass-record)): the entry names the
done commit, the `HEAD` the pass was verified on, as `commit`, and is committed
in a commit of its own, `Pass finished: <title> at <short>`. It moves the run
to `done/<runId>/` (`done/<runId>-2/` and so on when an earlier run started in
the same second holds that name), keeps `doneCommit` and `recordCommit` on the
finished marker and the queue item, and, unless `--no-next`, starts the queue's
next item. A `verify: end` queue's last finish records the Master pass with
each pass at its done commit.

### Commands

Every command takes `[--state-dir <dir>] [--json]`. It exits 0 when done; a
refusal exits 2, changes nothing, and with `--json` prints `{ "ok": false,
"code", "message" }` on standard output.

| Command | What it does |
|---|---|
| `genesis pass start <pass> (--whole \| --since <commit> \| --since-last) [--request "<text>"]` | Opens a run and writes its ledger. Refuses `PASS_RUN_OPEN` (a run of the pass is open), `PASS_UNKNOWN`, `PASS_NO_RECORD` (`--since-last` with no recorded commit) and `PASS_DIRTY`. |
| `genesis pass status [<pass>]` | Shows the open run: which steps hold and which are missing, a stale one among them. |
| `genesis pass tick <file>... [--by agent\|person\|host:<name>]` | Ticks files read in full. |
| `genesis pass add <file>... [--by ...]` | Adds files to the ledger. |
| `genesis pass leave-out <file>... --reason "<why>" [--by ...]` | Leaves files out. Unless by `person`, each waits (`waiting`) until a person decides. |
| `genesis pass fix add "<summary>" --test <file>... [--file <file>...] [--kind behaviour\|coverage\|harness] [--break <patch>]` | Adds a finding with the test files that prove it, the files it changes and its kind (default `behaviour`); a `coverage` finding gives its `--break`. See [Kinds of fix](#kinds-of-fix). |
| `genesis pass fix check <n> --commit <sha> [--command "<cmd>"]` | Proves finding `<n>`: Genesis runs the finding's test files with the project's test runner in a throwaway copy of `<sha>^` with the commit's test files laid on it, where at least one of them must execute and fail, then at `<sha>`, where every file must have tests that execute and all of them pass; see [Proving a fix](#proving-a-fix). Refuses `PASS_FIX_NOT_RED`, `PASS_FIX_NOT_GREEN`, `PASS_FIX_NO_NAMED_TEST_RAN`, `PASS_FIX_RUNNER_UNKNOWN` and `PASS_FIX_RESULTS_UNREADABLE`. A host that runs both on its own machines passes `--red-exit --red-ref --green-exit --green-ref --by host:<name>` instead, and with them `--results '<JSON>'`, each run's per-test results. |
| `genesis pass fix dismiss <n> --reason "<why>"` | Dismisses a finding that is not one. |
| `genesis pass step <fixed\|reviewed\|verified>` | Records a step. Refuses `PASS_STEP_OUT_OF_ORDER` and `PASS_STEP_UNPROVEN`. |
| `genesis pass review` | Prints the prompt of the Review and Deslop of the run's changes. |
| `genesis pass verify` | Runs the Stack's Verification and records `verified`. |
| `genesis pass finish [--no-next]` | Records the pass and starts the queue's next item. |
| `genesis pass abandon <pass> --reason "<why>"` | Moves the open run to `done/` unfinished, recording nothing. |
| `genesis pass queue add <pass>... (--whole \| --since-last) [--verify each\|end] [--request "<text>"]` | Adds passes to the queue, sorted into the Master order, merged with what it holds, never twice. |
| `genesis pass queue` | Shows the queue. |
| `genesis pass queue next` | Starts the queue's next item. |
| `genesis pass queue clear` | Empties the queue. |

```bash
genesis pass start security-pass --whole --request "Security pass the whole app."
genesis pass tick src/server/routes.js src/server/auth.js
genesis pass fix add "Orders list ignores the owner" --test test/orders.test.js --file src/orders.js
genesis pass fix check 1 --commit a1b2c3d
genesis pass step fixed
genesis pass review
genesis pass step reviewed --through b2c3d4e
genesis pass verify
genesis pass finish
```

### Proving a fix

The verdict of `pass fix check` is the tests each run executed, never its
exit alone: a runner that ran none of the files it was given exits 0 like
one whose tests all passed.

- **The command.** `--command`, split into words and run without a shell (no
  quotes, pipes or variables); else the Stack's `## Test files` entry
  (`- Files of \`<label>\`: ...`) for its first Verification's label; else
  that Verification's own command, the test files after it. An npm script
  (`npm test`, `npm run <script>`) is read as its one command in
  `package.json` (no `&&`, pipes, quotes or variables), and the files go after
  its `--`.
- **The runner.** The command must be one Genesis reads, from one table:
  `node --test`, `jskit test` (which takes node's options and runs
  node:test), `vitest`, `playwright test` and `jest`, also through `npx`,
  `npm exec`, `pnpm exec` or `yarn`. Anything else is refused
  `PASS_FIX_RUNNER_UNKNOWN`, naming the command.
- **The results.** Each run writes the runner's own machine-readable report
  to a file of its own: node:test and JSKIT a JUnit report
  (`--test-reporter=junit`, beside a spec report on standard error), Vitest
  `--reporter=json --outputFile=<file>`, Playwright `--reporter=json` with
  `PLAYWRIGHT_JSON_OUTPUT_NAME`, Jest `--json --outputFile=<file>`. Only the
  tests of the finding's files count. A run that wrote no report, or one that
  can't be read, is refused `PASS_FIX_RESULTS_UNREADABLE`: Genesis can't tell
  which tests ran, and never guesses.
- **Red** holds when at least one test of the finding's files executed and
  failed on the parent with the fix's test files laid on. A file that failed
  before any of its tests ran (such as one importing a module the fix adds)
  counts as its own failing test.
- **Green** holds when every one of the finding's files had at least one test
  that executed, and every executed test passed, on the fix.
- **None ran.** A run in which none of the finding's tests executed (every one
  skipped or filtered out, or an empty file) is neither: it is refused
  `PASS_FIX_NO_NAMED_TEST_RAN`, "runner <runner> ran none of <files>".
- **The record.** The proof keeps each run's exit and reference, and its
  runner, its counts of passed, failed and skipped tests, and its failing
  test names (at most 20):
  `{ "red": { "exit": 1, "ref": "...", "runner": "node --test", "passed": 0,
  "failed": 1, "skipped": 0, "failing": ["a is 2"] }, "green": { ... } }`.
- **A host's runs.** A host passes its exits and references as before, and
  may pass `--results '{"red":{"runner":"vitest","passed":0,"failed":1,
  "skipped":0,"failing":["..."]},"green":{...}}'`. Given, they are judged as
  Genesis judges its own runs (red needs a failed test, green none failed and
  one passed, none executed is refused), and the exits are recorded, not
  judged. Without them, the exits decide as before. A proof recorded before
  per-test results still reads as proven.

### Kinds of fix

`pass fix add --kind` says what a fix's proof is. A finding written without a
kind, as every finding was before kinds, reads as `behaviour`.

- **behaviour** (the default): a defect fixed. Its proof is the red and green
  above.
- **coverage:** a new test for behaviour that already works, which can never
  be red on the parent. `--break <patch>` gives the break: a patch (`git diff`
  of the protected source, reverted or mutated) that names the source the
  tests protect. It must change none of the finding's tests
  (`PASS_FIX_BREAK_TOUCHES_TESTS`); any other file is source it may break,
  even one under the Stack's `## Test locations` (a proof script or helper
  the tests check).
  `fix add` keeps the patch in the run (`breaks/<n>.patch`) and records its
  digest and files (`"break": { "sha256": "sha256:…", "files": [...] }`).
  `fix check` applies it to the fix commit in a throwaway copy, where it must
  apply cleanly (`PASS_FIX_BREAK_INVALID` otherwise), and the tests must
  execute and fail there (red); then, without it, execute and pass (green).
- **harness:** a harness, speed or isolation change, where the same tests pass
  before and after. The check runs the tests at the parent, as it holds them,
  and at the fix. Both must be green, with the same set of test names
  (`PASS_FIX_TESTS_CHANGED`, naming those lost and gained, for a renamed or
  dropped test) and no more skipped (`PASS_FIX_MORE_SKIPPED`). The proof keeps
  `before` and `after`, each with its counts, its test names and its time
  (`durationMs`). A speed gain's times are recorded, never enforced: timing
  noise would make a threshold flaky.

A host proves these with `--results` too, which a coverage or harness fix
needs (`PASS_FIX_RESULTS_REQUIRED`): for coverage `{"break":"<sha256 of the
recorded break>","red":{...},"green":{...}}` (`PASS_FIX_BREAK_MISMATCH` for
another digest), red being the run with the break applied; for harness
`{"before":{...,"tests":[...],"durationMs":N},"after":{...}}`, with
`--red-exit`/`--red-ref` naming the run before and `--green-exit`/`--green-ref`
the run after.

### The queue and the Master pass

The queue runs passes one after another in the Master order. `genesis prompt
--task master-pass` stays a read-only prompt: its `MASTER PASS` section tells
the agent to run `pass queue add <the passes> (--whole | --since-last) --verify
end`, then `pass queue next`, rather than running anything itself. Each pass's
`pass finish` then starts the next. `--verify end` keeps the Stack's
Verification for the one run at the end; `--verify each` runs it for every
pass.

### Hosts

A host may set `GENESIS_PASS_COMMAND`, for example `vibe64-helper pass`: the
prompts and refusals then name that command instead of `genesis pass`. A host
records its own runs with `--by host:<name>`, as in `pass step verified` and
`pass fix check` above. Nothing changes for a host until it switches to the
procedure: `genesis passes done` still records a pass by hand.

A host that runs a pass's steps itself also sets `GENESIS_PASS_HOST=<name>`.
The prompts then name only the agent's steps (reading every file of the ledger
and `tick`, `add`, `leave-out`, `fix add`, `fix check` and `fix dismiss`, each
through the host's command) and say that the host starts the run, records what
was read, runs the checks, the review and the final check, and finishes it:
`start`, `step fixed`, `review` and `step reviewed`, `verify` or `step
verified`, `finish`, `abandon` and the queue are the host's. Without it, the
prompts are those of a run the agent drives alone. In `prompts/`, the text for
each mode sits between `[standalone]`, `[host]` and `[end]` lines.

`--by` is what the caller says it is: Genesis checks its form (`agent`,
`person` or `host:<name>`), never who sent it, and a state folder anyone can
write can be written directly. Standalone, that is the person at their own
terminal. A host whose agent must not settle its own leave-outs, report its own
fix checks or write the verified step keeps the state where the agent cannot
write (`--state-dir` outside the worktree and Git's directory), gives the agent
only its own command (`GENESIS_PASS_COMMAND`), and sends `--by person` and
`--by host:<name>` only from its own record of what the person did and what it
ran. Run that way, the host also runs every Genesis call on Git metadata the
agent can write (`.git/config`, its hooks and attributes) only where the agent
already runs its own commands: Git itself runs the clean and smudge filters a
repository's own configuration names, and Genesis turns off only those it does
not need (hooks, fsmonitor and signing for its own Git calls, the record commit
of `pass finish` and `passes done --commit` included, and textconv and external
diff programs where it reads a diff). That record commit is refused, before Git
runs anything on it, when the attributes give a record file a filter. It is
unsigned even where the person signs every commit, as a repository's own
configuration could name the signing program.

## Reports

Every pass task's prompt, whatever its request, carries a `PASS REPORT`
section, so no report claims more coverage than the run had.

A pass ends one of two ways: **finished**, with everything found within its
scope fixed and proven, each fix by a test seen to fail first (a change that
keeps behaviour, such as a cleanup, by the behaviours checked before and
after); or **questions for the person**, numbered, each with a recommended
answer, and the pass finishes once they are answered. "Partial", "for later",
"not run here", "worth knowing" and a follow-up left unchanged are not
endings: a pass that runs out of room says so and carries on in its next turn,
from its checklist; a check that cannot run is made to run or
becomes a question; and a broken setup is a question that blocks the pass.
When the person said to pick the recommendation, the pass picks it, records
the choice in its report and finishes without asking.

The whole test suite runs once, at the end, only with the person's OK. During
the pass the agent runs focused checks; once the work is complete, it runs lint
and the tests covering what the pass changed in one run, as the engineering
approach's "Your own test loop" says after each pass (after a Data pass, the
database tests too). Once they pass, it asks the person whether to run the
whole suite, saying what will run
and roughly how long, and runs it never detached without a way to follow and stop it. Picking the recommendation never answers that question. Every failure is
explained, never called pre-existing or environmental: a missing tool or an
environment's refusal is a defect to fix, reported with what is missing. The
report states whether that run passed or the person explicitly accepted ending
without it, which leaves a pass's own run open at its verified step. The report
records nothing: a pass's own run is recorded only by its last step, `genesis
pass finish`, once every step of that run holds (see [The pass
procedure](#the-pass-procedure)).

A new test is seen to fail once before it proves anything, and a test that
locks in a protection which already held, the usual result of a security or
data pass, is no exception: the expected method is to break the product on
purpose (switch off a resource's ownership check, remove the guard, drop the
unique key), see the test fail, then revert the break and see it pass again.
Every such break is reverted, with its test seen passing, before the pass ends,
and is never committed or left in the tree. Such tests are seen to fail in one
run where they can, several breaks at once or one revert of a fix for all its
new tests, as the engineering approach's "Your own test loop" says. This rule
lives only in the `PASS REPORT` section, so every pass, including any added
later, takes it from there rather than from a copy of its own.

The pass decides what it looks for, not what it may fix: it fixes what it
finds within its scope, which in a run over the whole app is almost
everything. Only what lies outside it is left unchanged: in a run over
changes, what those changes neither touch nor cause; another repository; a
setting only the person can change. The report opens with the ending reached,
then lists the fixes, the choices made for the person, the questions, and last
one short "Outside this scope" list, never mixed in with the fixes.

The report also states its method: what it read in full, line by line, and
what it only searched or sampled, naming what each search looked for. It
states its coverage in numbers of the items the pass works through, for
example "41 of 107 files read in full; the rest searched for repeated helpers,
unused exports and direct storage calls". It calls a run "whole app",
"complete" or "full" only when every item in its scope was covered; until then
the pass is not finished. A search finds only what it is told to look for:
code harder to follow than it needs to be, oversized parts and one job written
in different words show only when the code is read. Each pass's skill, and the
Master pass's, ends the report with one line: how many test runs it made, their
total time and its longest single run, so the cost of its own test loop shows.

## The Master pass

The Master pass (task `master-pass`) runs passes one after another, so
a person can ask for every pass at once and get software that came out of each
one committed, with lint and the tests covering its changes passing in one
run, and one whole-suite run at the
end, only with the person's OK. It is explicit, like every pass.

- **Which passes.** `Master pass the whole app.` runs every pass the project's
  own Genesis offers, except the passes that run only when named, the visual
  identity and UI masterclass passes, which it leaves out and says so. Naming passes in brackets after "Master pass" runs only
  those, for example `Master pass (security, data, deslop) the whole app.`: a
  pass's id or title works, with or without "pass", separated by commas or
  "and". A name no offered pass has is refused with `PASS_UNKNOWN`, naming the
  passes it can run; any other request is refused with `PASS_REQUEST_INVALID`.
- **In one order**, whatever order they were named in: review, test, security,
  data, speed, quality, user experience, visual identity (when named), UI
  masterclass (when named), UI, Deslop. The
  review comes first so every later pass starts from tested work, the Test pass
  next so every later pass's own checks and the final whole run use a correct,
  fast suite, security next so later passes build on the access it fixes, and
  Deslop last so it cleans up after the others; the UI masterclass pass comes
  just before the UI pass, which then checks what it built. An agent that sees a reason in a project for
  another order says so in its report rather than changing it.
- **Each pass is its own run.** The prompt's `MASTER PASS` section lists
  each selected pass with the exact request of its own run; the agent
  generates that pass's prompt with it and follows it in full, so the
  `PASS LEDGER` guidance is written once and never copied into the Master pass. Each pass
  reads every file of its ledger in full under its own lens, never one
  reading for several passes' lenses. The pass's
  files go to several agents where the host can run them; the passes
  themselves run one after another, because each starts from the tree the last
  one committed. A pass that does not apply to the software, such as the UI
  pass for software with no screens, is skipped with its reason; none is
  skipped, shortened or lightened because it is long, hard or slow.
- **A checkpoint after each pass:** every change committed, in small commits,
  and lint and the tests covering the pass's changes passing on the committed
  tree, in one run (after a Data pass, the database tests too), before the next
  pass starts. No pass starts a whole run of the suite, or of one of its parts,
  or asks about one, the Test pass's measurement before and after its work
  included: the person decides when a whole run happens, asked once at the end
  or run by the host itself, such as after a plan, and a Test pass item resting
  on such a run is marked `[~]`, naming it. A pass that ends
  with questions for the person, a blocker such as failing checks it cannot fix
  among them, stops the Master pass there until they are answered, unless the
  person said to pick the recommendation.
- **A queue and a ledger.** Genesis's queue (`genesis pass queue`) runs the
  passes in this order, each pass's `genesis pass finish` starting the next. A
  ledger in Git's own directory (`.git/genesis/passes/master-pass.md` in
  an ordinary clone), the Master pass's resume state beside the queue,
  whatever plan a host keeps, records the
  request, each pass's status, where its checklist is, its commits and its
  checklist count, and at the end the whole-suite
  question and its answer, so an interrupted Master pass continues where it
  stopped, at that question once every pass is done.
- **One whole-suite run, at the end.** Once every pass is done or skipped, the
  agent asks the person whether to run the whole suite, saying what will run and
  roughly how long, and runs it only on their OK.
- **Recorded pass by pass, then as a whole.** Each pass records itself with
  its own `genesis pass finish`, once every step of its run holds. When the
  person, or the host on their behalf, declares the Master pass finished,
  `genesis passes done master-pass security-pass data-pass deslop`, or
  `genesis passes done --request "<its request>"`, records it with the passes
  it ran, and each of those passes, each counting from the commit its run's log
  shows it seen through, or all from one commit when no run was logged.
- **One combined report:** the ending reached; for each pass, its checklist
  count and kinds of evidence, what changed (what now behaves differently, or,
  for Deslop, that behaviour is unchanged and how that was proven), its commits
  and the choices made for the person; then the passes skipped and why, how the
  work was split across agents, the whole-suite run at the end (or the
  person's choice to finish without it), the questions, and one "Outside this
  scope" list for every pass.

Once a Master pass is declared finished, it also offers **Since last completed**:
`Master pass: the changes since commit <commit>, judged against the whole
app.`, or `Master pass (<names>): …` for chosen passes. Each pass then runs
over the changes since the commit it was recorded at, with the request
`<Title>: the changes since commit <commit>, judged against the whole app.`,
the form of the pass's own run since its last completed one, which that pass's
prompt recognises as its own run. A pass with no recorded commit in this
history (never recorded, as when it was not part of the last Master pass and
never ran on its own) has no completed run to count from: it runs its whole
run over the whole app, never only the Master pass's changes, and the `MASTER
PASS` section says so. Its ledger holds every
changed or added range; its checklist adds the code those changes call, are
called by or replace; and, for
each change, a cross-check against the whole app for what elsewhere already
does what it adds and for older code it should have reused or now leaves dead,
with evidence like any other item. Its report says which files were read in
full and which only searched against the whole app.

```bash
genesis prompt --task master-pass
genesis prompt --task master-pass "Master pass (security, data, deslop) the whole app."
genesis prompt --task master-pass "Master pass: the changes since commit a1b2c3d, judged against the whole app."
```

## Ownership

Genesis owns each pass's name, its portable contract (the `genesis-<task>`
workflow skill and the `prompts/<task>.txt` prompt) and its listing. The
contracts fit any software, a web app, a command-line program or a game, and
point at the engineering approach and the sanity checks guide rather than
repeating them. A selected Stack component adds its technology's half under
the pass's own section (`## Identity pass`, `## Quality pass`, `## Data pass`,
`## Security pass`, `## User experience pass`, `## Speed pass`, `## Review`,
`## Test pass`, `## UI masterclass pass`), normally a
pointer to the technology's own documentation, composed into the prompt as `SELECTED STACK
IDENTITY PASS GUIDANCE` and so on. A project may add to or override that prose
in `genesis/stack/<component>.md`.

```bash
genesis prompt --task identity-pass
genesis prompt --task quality-pass "Quality pass the Orders section"
genesis prompt --task data-pass "Data pass the last commit"
genesis prompt --task security-pass "Security pass the billing section"
genesis prompt --task ux-pass "User experience pass the checkout"
genesis prompt --task speed-pass "Speed pass the checkout"
genesis prompt --task test-pass "Test pass the browser tests"
genesis prompt --task ui-masterclass-pass "UI masterclass pass the Orders section"
```

## Listing the passes

A host offers the passes without naming them: it lists them from Genesis and
decides itself when to show or recommend each one.

```bash
genesis inspect passes --json
```

```json
{
  "inspection": "passes",
  "contract": "genesis.passes.v1",
  "unavailable": null,
  "warnings": [],
  "passes": [
    {
      "id": "quality-pass",
      "title": "Quality pass",
      "description": "Makes the app hold up in use: loading, empty and error states, edge cases, refusals the person understands and accessibility, checked by using it.",
      "recommend": { "when": "periodic", "hint": "after a stretch of changes, about every few weeks of active work" },
      "request": "Quality pass the whole app.",
      "skill": "genesis-quality-pass",
      "stackGuidance": true,
      "screenshots": true,
      "lastRun": "2026-03-01T10:20:30Z",
      "unavailable": null,
      "runs": [
        {
          "id": "whole",
          "label": "Whole app",
          "request": "Quality pass the whole app."
        },
        {
          "id": "since-last",
          "label": "Since last completed (a1b2c3d, 42 commits)",
          "request": "Quality pass: the changes since commit a1b2c3d, judged against the whole app.",
          "commit": "a1b2c3d",
          "commitsSince": 42
        }
      ],
      "sinceBase": {
        "request": "Quality pass: the changes since base commit {base}, judged against the whole app.",
        "deep": "Quality pass: the changes since commit {base}, judged against the whole app."
      }
    }
  ],
  "master": {
    "id": "master-pass",
    "title": "Master pass",
    "description": "Runs every pass, one after another, but those that run only when named, or the passes you choose, committing each, and asks you before one whole test suite run at the end.",
    "request": "Master pass the whole app.",
    "skill": "genesis-master-pass",
    "lastRun": "2026-03-01T12:00:00Z",
    "lastPasses": ["security-pass", "data-pass", "deslop"],
    "unavailable": null,
    "passes": ["review", "test-pass", "security-pass", "data-pass", "speed-pass", "quality-pass", "ux-pass", "ui-pass", "deslop"],
    "onlyWhenNamed": ["identity-pass", "ui-masterclass-pass"],
    "runs": [
      {
        "id": "whole",
        "label": "Whole app",
        "request": "Master pass the whole app.",
        "selectedRequest": "Master pass ({passes}) the whole app."
      },
      {
        "id": "since-last",
        "label": "Since last completed (b2c3d4e, 7 commits; 12 files, 960 lines)",
        "request": "Master pass: the changes since commit b2c3d4e, judged against the whole app.",
        "commit": "b2c3d4e",
        "commitsSince": 7,
        "selectedRequest": "Master pass ({passes}): the changes since commit b2c3d4e, judged against the whole app.",
        "files": 12,
        "lines": 960
      }
    ]
  }
}
```

The library call `inspectPasses({ projectRoot, rootMode, stackPackages })`
returns the same object without `inspection`; `rootMode: "directory"` takes an
explicit absolute `projectRoot` the host knows is its worktree's root, without
asking Git for it. `passes` lists every pass in a stable order:
`deslop`, `ui-pass`, `identity-pass`, `quality-pass`, `data-pass`,
`security-pass`, `ux-pass`, `speed-pass`, `review`, `test-pass`,
`ui-masterclass-pass`. A whole run is unsized: a listing reads no source file
and starts the same processes whatever the number of files, so it costs the
same on a 6,000-file repository as on a small one. The Master pass's run since
its last one is sized by the source files its changes touch (`files`, `lines`),
which the listing reads once each.

A host whose app is built from other repositories beside the project, such as
its copies of connected repositories, passes their absolute roots as
`connectedRoots`, to `inspectPasses` and to `generatePrompt` alike, or as
`genesis prompt --connected-root <absolute path>` (repeatable). A run
over the whole app names them in its PASS RUN scope (from the project's root,
`../connected/<name>`), so its ledger lists their files too. A Master prompt
given them adds `--connected-root <path>` for each to every pass's `prompt
--task` line in its `MASTER PASS` section, so each pass's own run covers them.

- `warnings` are what a host shows about the pass record: `PASS_RECORD_OLD`
  for entries that are a bare time, with their fix (see [Entries that are a
  bare time](#entries-that-are-a-bare-time)), `PASS_RECORD_UNCOMMITTED` for
  entries no commit carries yet, which offer no run since them until they are
  committed, and `PASS_RECORD_UNKNOWN` for entries a newer Genesis wrote.
- `id` is the prompt task: run a pass with `genesis prompt --task <id>
  <run request>` or `generatePrompt({ task: id, request: run.request })`.
- `title` and `description` are short display text.
- `recommend.when` is `after-change` (Deslop, the UI pass and the review),
  `periodic` (quality, data, security, user experience, speed and test), or
  `on-request` (the visual identity and UI masterclass passes), which a host
  never suggests or schedules: it offers the pass for a person to ask for by name;
  `recommend.hint` says it in words. Both are hints, never a schedule: the
  host decides when to suggest a pass.
- `request` is the pass request, naming the whole app, which is also its whole
  run's request.
- `skill` is the pass's workflow skill, installed in every project.
- `stackGuidance` is true when a selected Stack component, or a project
  customization, adds its own guidance to the pass.
- `screenshots` is true for a pass that proves its work with screenshots
  (quality, user experience, visual identity, UI masterclass and UI): its
  prompt carries the shared [screenshot rules](#screenshots), and the Master
  order keeps them next to each other.
- `lastRun` is the UTC time the pass was last recorded as finished, from the
  project's pass record, or `null` when it never has been. A host compares it with
  `recommend.when` to show which passes have not run for too long; it never
  reads the record file itself.
- `runs` lists the runs the pass offers, in order: `whole`, then `since-last`
  when it applies; both read every file of their scope. Each has a display
  `label` and the `request` a host sends as written; `whole` also carries
  `files` and `lines`, the size of the project's own source its checklist
  starts from, which its label shows too, and `since-last` the `commit` (short
  id) the pass counts from and `commitsSince`, the commits on
  `HEAD` since it. A
  host shows the runs it gets and adds none of its own.
- `unavailable` is null when the Genesis that serves the project runs the
  pass, as the running Genesis runs every pass it has. Otherwise (only in
  Genesis's own source repository; see [The Genesis that serves the
  project](#the-genesis-that-serves-the-project)) it says why, and `runs` is
  empty. The top-level `unavailable` is set when that Genesis runs no pass at
  all.
- `sinceBase` holds the requests of a [run over a base](#runs-over-a-base),
  `{base}` standing for the commit: `request`, and `deep` when the Genesis that
  serves the project runs the pass (otherwise null). It is null when the pass is
  unavailable, except for the review, whose prompt needs nothing from that
  Genesis, and always null for a pass that runs only when named. A host fills
  in `{base}` and sends it as written.
- `master` is the [Master pass](#the-master-pass): its `passes`, the ids of the
  passes it runs, in the order it runs them, when its request names none;
  `onlyWhenNamed`, the ids of the passes it runs only when its request names
  them, in their place in that order; `lastRun` and `lastPasses`, when
  it last finished and which passes it ran then, or null; `unavailable`, set when
  the Genesis that serves the project has no Master pass, with no passes or runs; and its
  `runs`, `whole` and, once a Master pass is committed, `since-last`. A host
  sends a run's `request` to run every pass, or its `selectedRequest` with the
  chosen passes' titles, separated by commas, in place of `{passes}`. Each
  run carries `files` and `lines`, in its label too: the whole app's own source
  for `whole`, and for `since-last` the files its changes touch.

One walk of the project's own source sizes every pass's whole run and the Master pass,
whatever the number of passes. The walk counts Git-visible text files outside
Genesis's own files, the Stack's package folders and lockfiles. Git's index
names each file Git knows unchanged by its blob id, whose line count Genesis
keeps in the repository's Genesis cache, so a listing reads only the files
changed since Git's index and content it has never counted: a listing costs
what the changes cost, not the codebase. Each pass's run since its last
completed one starts from the commit its entry names, which the listing checks
`HEAD`'s history still holds, walking no history to find it, or else from the
commit that carries its entry, which one pickaxe search of its record file's
history from `HEAD` finds (`git log -1 -S`), back only as far as that commit;
it counts the commits since once for each distinct commit.

## The Genesis that serves the project

A pass's prompt sends the agent to the installed workflow skill, which comes
from the Genesis that serves the project: the running Genesis, for every project in every language,
whatever `genesis-compiler` the project's `package.json` declares. A declared
release serves only the project's own scripts, never the passes, so every
project runs every pass the running Genesis has, and nothing asks a project to
declare, install or update `genesis-compiler`.

Genesis's own source repository, whose `package.json` is named
`genesis-compiler`, is the one exception: it serves its own skills, so it
alone decides what it runs, from what it ships:

- it runs passes when its `package.json` declares this pass-run contract and
  this deep-run contract, `"genesisContracts": { "passRuns":
  "genesis.pass-runs.v1", "deepRuns": "genesis.deep-runs.v2" }`: every run of
  a pass reads every file of its scope, as the deep-run contract promises;
- it has a pass when its `skills/` folder holds the pass's workflow skill
  `genesis-<id>`.

A source without the pass-run declaration lists every pass as unavailable with
one plain reason, `This Genesis source (genesis-compiler 1.10.15) cannot run
passes.`; one that declares the pass-run contract without the deep-run one
predates passes that read every file, so it runs none rather than a lighter
one: `This Genesis source (genesis-compiler 1.10.21) cannot run passes: it
predates passes that read every file of their scope.`; and one that declares
another contract says it runs passes differently from the running Genesis. A
source that lacks one pass lists only that pass as unavailable, for example
`This Genesis source (genesis-compiler <version>) has no Data pass.` Its prompt
still renders a bare or narrowed task the source has, and a task whose skill
the source lacks fails with `PASS_UNAVAILABLE` and the same reason.

## Runs since a commit read the changes, not whole files

A pass's run since a commit (its own last completed run, a Master pass's, or a
base a host names) reads what changed, not every file the changes touched.
`genesis inspect changes --since <commit> [--pass <id>] [--json]` (library
`inspectChanges({ projectRoot, rootMode, since, pass, stackPackages })`) lists
it: each changed file of the project's own source with its ranges, the changed
lines widened by 10 lines on each side and merged, named `path:start-end`;
each new file not yet committed listed whole, from line 1; the removed files
that were the project's own source;
the lines changed; their share of the project's source lines;
and `fallback`, true when that share reaches 50%, where the run covers the
whole app instead. `--pass review` leaves out the declared test files. The
plain output is one `path:start-end` line per range, then a `share:` line;
`--json` gives `{ inspection: "changes", since, sinceShort, head, files: [{
path, ranges: [{ start, end }], changedLines }], deleted, changedLines,
sourceLines, share, threshold, fallback }`. A run's ledger lists those ranges,
each read in full with the code around it, and its report counts them ("41 of
41 changed ranges read with their context"). A host writing a run's ledger
takes its ranges from the same listing.

## One pass after another, and the run log

A Master pass runs its passes one after another, with no catch-ups: once a
pass is done in the Master ledger, the next pass starts from the commit it finished
at, and no earlier pass runs again within that Master pass. Earlier passes see
newer code when the person runs the Master pass again later: each pass then
reads only its diff since the commit it was recorded at (the Master pass's
`MASTER PASS` section gives each pass its own commit; a pass with none runs
over the whole app), and whether to run it again is the person's call. A run's own commits move the lines below them, so
a run since a commit never trusts the line numbers its ledger was written
with: right before reading a file's ranges it lists them again (same `--since`
commit), which works them out in the code as it is now, and reads them there.
The ledger stays as written; its numbers only name each range. Passes that
take screenshots (quality, user experience and UI, with visual identity or UI
masterclass when named) sit next to each other in the order, so each pass's
handover screenshots show the very commit the next one starts from. The whole
suite still runs once, at the end, with the person's OK.

Whatever tool or host runs it, the Master ledger
(`.git/genesis/passes/master-pass.md`) is the person's overview: the run names
its path before the first pass and keeps it current at every step (what runs
now, what needs the person, each pass's state and progress, decisions, open
questions). Its `## Steps` section gives the running pass's four steps, which a
host can show as "Step 2 of 4" and a share of the pass:

```text
## Steps

Pass: speed-pass
- [x] Read every part: 23 of 23 parts
- [~] Fix and prove: 7 of 9 findings
- [ ] Checkpoint: 0 of 1 run
- [ ] Record: 0 of 1 step
```

`Pass:` names the pass that runs now.
Each step is `- [<mark>] <name>: <done> of <total> <unit>`, always these four
in this order; the current step is the first whose done is below its total, and
the numbers decide, the marks only show them. The Master pass rewrites the
section as each step starts and ends and whenever a number changes; it ends at
the next heading. Everything a run or its helper agents write and read again stays
in its pass folder (`.git/genesis/passes/<run>/`), never `/tmp`, `$TMPDIR` or
another folder; every helper agent's brief names that folder. When a request
names passes in another order, the run tells the person the order it uses.

Every step is logged with `genesis passes log <run> '<event JSON>'` (library
`logPassRunEvent({ projectRoot, rootMode, run, event })`), where `<run>` is
`master-pass` or a pass id. Genesis checks the event, adds its time (`at`,
UTC) and number (`seq`), appends it as one line to
`.git/genesis/passes/<run>.events.jsonl` and writes the run's status, folded
from every event, to `.git/genesis/passes/<run>.json`; a `start` event begins
both afresh. Neither file is committed. A host reads the status with
`genesis inspect run [--run <id>] --json` (library `inspectPassRun()`), which
gives `{ schema, run, state: "none" }` where no run was logged.

Events, each `{ kind, ...fields, message? }`, commits by a hash of 7 to 64 hex
digits this repository resolves (stored as `{ id, short }`):

- `start` { request, startCommit, passes: [ids in order], recorded?: { id: commit | null } }
- `pass-start` { pass, runKind: full | since, from?, itemsTotal? }
- `items-total` { pass, itemsTotal }, once the pass has started
- `item-done` { pass, item }, `finding` { pass, item, summary }
- `fix` { pass, commit, subject, files: [{ path, added, removed }] }
- `pass-end` { pass, runKind, to, itemsTotal, itemsDone, tests?: { ran, passed, failed } }, which ends the
  pass's open run of the kind it names, and is refused when the pass has none open (a full run's end
  never lands on another run open beside it)
- `settled` { pass, seenThrough }, which ends any run of the pass still open
- `bounce` { passes: [a, b], files: [{ path, lines: [n] }], question }
- `question` { pass, text }, `answer` { pass, text }, `skipped` { pass, reason }
- `whole-suite` { asked, answer?, result? }, `end` { state: finished | stopped }

The status, schema `genesis.pass-run.v1`: `{ schema, run, request, startedAt,
updatedAt, startCommit, headCommit, state: running | waiting-for-person |
stopped | finished, step: { pass, kind } | null, running, current,
counts, passes, bounces, changes, wholeSuite }`. Each pass: `{ id, title, state: to-do |
running | settled | questions | skipped, recordedCommit,
seenThrough, behindBy: { commits, lines } | null, fullRunDone, runs, questions }`; each run:
`{ kind, from, to, startedAt, endedAt, itemsTotal, itemsDone, findings,
fixes, commits, files, tests }`; `bounces`: `[{ passes, files, question, at }]`;
`changes`: `[{ commit, subject, pass, run, files }]`. Commits are `{ id, short
}`; times are UTC ISO.

Reading the status also derives, at that moment, what a page needs at a
glance: `running`, every run going on now, each `{ pass, kind }`; `step`, the
latest of them, kept for older readers; and `current`, one plain line: `pass N
of M: <pass>, X of Y items` while a pass runs, or `waiting for the person`,
`between passes`, `finished` or `stopped`. A pass's item total can arrive with `pass-start`
(`itemsTotal`) or any time after with `items-total` { pass, itemsTotal }, so a
running pass shows done of total. Each pass says whether a run of its own (full
or since) has ended (`fullRunDone`, named before runs since a commit existed), and `counts` gives `{ passes, fullRunDone, settledAtHead }`:
"settled" means a pass has seen the code through some commit; settled at HEAD
means it has seen the code as it is now. `behindBy` is measured against HEAD
each time the status is read, never kept from when it was written; the status
file itself holds it as measured by its last `settled`, `pass-end` or `end`
event, and null after any other step (an `item-done` is logged once per file a
pass reads), so a host takes it from `inspect run`. A run
logged by Genesis 1.10.66 or earlier, with catch-up rounds, still reads: its
`catch-up-start` and `catch-up-end` events are left out of the status, and its
catch-up runs stay runs of kind `catch-up`.

A Master pass of three passes logs, in order:

```text
{"kind":"start","request":"Master pass (review, data, deslop) the whole app.","startCommit":"a1b2c3d","passes":["review","data-pass","deslop"]}
{"kind":"pass-start","pass":"review","runKind":"full","from":"a1b2c3d","itemsTotal":12}
{"kind":"item-done","pass":"review","item":"Part 1: server"}   … one per item
{"kind":"pass-end","pass":"review","runKind":"full","to":"b2c3d4e","itemsTotal":12,"itemsDone":12}
{"kind":"settled","pass":"review","seenThrough":"b2c3d4e"}
{"kind":"pass-start","pass":"data-pass","runKind":"full","from":"b2c3d4e","itemsTotal":8}
… the data pass settles at c3d4e5f, so the review is behind by its changes
… then Deslop the same way, and {"kind":"end","state":"finished"}
```

While the data pass runs, `inspect run` reads, in part:
`{ "current": "pass 2 of 3: Data pass, 0 of 8 items",
"running": [{ "pass": "data-pass", "kind": "full" }],
"counts": { "passes": 3, "fullRunDone": 1, "settledAtHead": 1 } }`.
The review stays behind until the next Master pass, whose run over the changes
reads the review's diff since `b2c3d4e`.

`inspect run` also gives each pass its `checklist`, read from the pass's
checklist file (`.git/genesis/passes/<pass>.md`), which stays the source:
`{ request, items: [{ text, mark: to-do | built | done, done }], done, total }`, one
item per `- [ ]`, `- [~]` or `- [x]` line, or `null` where the pass keeps no
such file (as when the run wrote none). A single pass's run
(`--run <pass>`) carries its own `checklist` at the top level, logged or not.
`request` is the checklist file's `Request:` line (or the `Deep run:` line a file
written before the ledger has), or `null`: the file holds a
pass's latest run until the next one rewrites it, so a host compares it with the request of the run going on now before showing its
ticks.

Recording a Master pass (`genesis passes done master-pass <passes...>`, or
`--request`) takes each settled pass's seen-through commit from this status,
when its run named every pass being recorded, so each pass counts from what it
saw; a pass that never settled keeps its old entry, and the Master entry is
recorded only once every pass settled. A pass the run logged as `skipped` did
not run: it keeps its entry (`skipped` in the result), and the Master entry
lists the passes that ran. `--seen <pass>=<commit>` names them by hand, and
`--at <commit>` records every pass at that one commit, whatever the status
says. Records written before this change read
as they always did.

## Screenshots

A pass that proves its work with screenshots (quality, user experience, visual
identity, UI masterclass and UI) keeps them in one shared folder,
`.git/genesis/passes/screens/`, and every such pass shoots the same set there:
390, 768 and 1280 pixels wide, each in light and dark. The UI masterclass pass
also keeps its experts' own captures, at 390, 768, 1024 and 1280, in its pass
folder, as its skill says. A screenshot is valid only
for the commit it shows, with nothing uncommitted, and is named after what it
shows: `<commit>__<screen>__<state>__<width>__<theme>__<role>.png`, for example
`a1b2c3d__orders-list__empty__390__dark__admin.png`.

Taking a screenshot is cheap and done by a command; looking at one is what
costs. So a pass retakes every screen mechanically and opens only those that
changed:

- `genesis shots screens add <name> <path> [--state <s>] [--role <r>]` and
  `shots screens list` keep the app's one screen list, shared by every pass.
- `genesis shots take --pass <id> -- <camera command>` takes every screen of
  the list at every width and theme at HEAD, refusing uncommitted work. The
  camera is the project's or host's own command, given `{url}`, `{width}`,
  `{theme}` and `{output}`; Genesis runs it and records each screenshot's pass
  and sha256 fingerprint. Repeated screenshots of an unchanged page through
  Vibe64's managed browser were measured byte-identical, so the fingerprint is
  an exact hash.
- `genesis shots changed --pass <id>` lists the screenshots whose fingerprint
  differs from the same screenshot (screen, state, width, theme, role) at the
  previous commit; the others are recorded as checked unchanged, with both
  fingerprints, and one already opened at this very commit (kept by an
  identical retake) counts as seen and is not listed again. `genesis shots
  viewed <name...>` records that a changed one was opened.
- `genesis shots handover --pass <id>` refuses while the tree is dirty, the
  pass has no screenshots of HEAD, a changed screenshot has no recorded view,
  or, in a Master pass, the ledger's `## Steps` section does not name the pass
  with its reading and fixing done. A Master pass whose logged run
  has ended (`end`) leaves its ledger behind without holding a pass run on its
  own after it. A pass hands over only once it passes.
- `genesis shots prune --stale` deletes screenshots of other commits,
  `--pass <id>` only that pass's own, and `--all` every one; one of them is
  required. `genesis shots path` and `shots list` name one screenshot and list
  the valid and stale ones.

In a Master pass no run deletes screenshots of the current commit, so the
next pass starts from them, and the Master pass deletes
them all at its end; a pass run on its own deletes its own at its end. Each
run compares first and then runs `shots prune --stale`, so the previous
commit's screenshots are there to compare with. Library: `addScreen`, `listScreens`,
`takeScreenshots`, `changedScreenshots`, `markViewed`, `handoverScreenshots`,
`screenshotPath`, `listScreenshots`, `pruneScreenshots`.

## Deliberate breaks

A test that guards a protection which already held is proved by breaking the
product on purpose, seeing the test fail, and putting it back. Genesis does the
break safely:

- `genesis break run <pass> '{"id":"…","file":"…","find":"…","replace":"…"}' -- <test command>`
  copies the working tree to a temporary copy of its own, applies the break
  there, runs the command there and deletes the copy whatever happens, and exits
  with the command's status (143 when `genesis` itself was sent `SIGTERM`). Several breaks at once are one JSON array.
- `genesis break apply <pass> '<JSON>'` and `genesis break revert <id>` change
  the working tree itself, in two steps.
- `genesis break status` lists every break still applied in the working tree,
  from the register in `.git/genesis/passes/breaks.json`.

The working tree is shared: a pass's helper agents read and test in it at the
same time, so a break applied there shows them broken code and failing tests
that are not theirs. `break run` never touches it. Its copy is a worktree of
HEAD in the temporary folder holding the working tree's tracked and untracked
files as they are, uncommitted changes included, with links to its ignored
ones (dependencies, `.env`, build output), an ignored folder being a folder of
the copy's own with a link per entry, so Git in the copy ignores it as the
working tree does; in each `node_modules` folder, a package that links to one
of the project's own packages, such as a workspace, links to the copy's
instead, so the command runs the broken code. The command
runs in the copy's folder that matches where it was started, so it names its
files relative to the project; a build into an ignored folder writes through
those links, so the command runs tests, not builds. A break in a file reached
through such a link, such as `.env` or a dependency's file, is made in a copy of
what the link leads to, so it never writes through into the working tree.
Deleting the copy never follows its links. A pass never uses `break apply` while other agents read or
test in the working tree.

A break swaps exact text that occurs once (refused otherwise, before anything is
written), and its revert swaps that text back, never restoring a whole file. In
the working tree, one pass holds breaks at a time. Every pass runs `break
status` before any commit, at the start of a run and when resuming, and reverts
what is still applied.

## The pass record

A pass is finished when `genesis pass finish` records it, once every step's
marker is present (see [The pass procedure](#the-pass-procedure)): never by
the agent's say-so, and never before its review, its fixes and its
verification hold. `genesis passes done` stays for recording by hand, and is
what `pass finish` runs:

```bash
genesis passes done <pass...> [--at <commit>] [--commit]
genesis passes done master-pass <pass...> [--at <commit>] [--commit]
genesis passes done --request "<run request>" [--at <commit>] [--commit]
```

Each pass named is recorded; `master-pass` first records a Master pass that
ran the passes after it, in the order it runs them, and each of those passes
too. `--request` takes the request a run was given instead, as written,
host framing included, and records the passes it ran, recognised as its prompt
recognises them: one of a pass's own runs records that pass, and one of the
Master pass's runs records the Master pass with the passes its request selects.
Any other request, such as other wording of a run request, a narrowed pass or
a run over a base, is not a pass run: it records nothing, prints `Not a pass run:
nothing recorded.`, and exits with status 3, apart from 1 for an error.

Two committed files hold the record, so every clone and every host sees the
same one. `genesis/passes.json` records the passes genesis-compiler 1.10.21
knew (Deslop, UI, identity, quality, data, security, user experience and
speed); `genesis/passes-added.json` records every pass added since, the
review, the Test pass, the UI masterclass pass and the Master pass among them:

```json
{
  "data-pass": { "lastRun": "2026-04-05T06:07:08Z" },
  "deslop": { "commit": "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678", "lastRun": "2026-03-02T08:00:00Z" }
}
```

```json
{
  "master-pass": { "lastRun": "2026-04-05T09:00:00Z", "passes": ["data-pass", "deslop"] },
  "review": { "lastRun": "2026-04-05T07:00:00Z" }
}
```

`lastRun` is when the pass was recorded as finished. The pass's next **Since last
completed** run counts the changes after the commit in `HEAD`'s history that
carries its entry: the newest commit whose change to the record file adds the
entry's text, as Genesis writes it. A record committed right after the pass's
work therefore marks the end of that work, and a squash that folds the work
and the record into one commit marks the squash. An entry that no commit
carries yet, as before it is committed, offers no run since it, and the
listing warns with `PASS_RECORD_UNCOMMITTED` until it is committed.

The commit that carries the record is the mark, so whatever that commit holds
counts as checked: a record committed together with later work the pass never
saw marks that work as checked too. That is why a host keeps the commit that
carries a record apart from later work. `genesis pass finish` records a pass
in a commit of its own, right after the work, and a host keeps that boundary:
Vibe64's Save makes everything up to and including the "Pass finished" commit
one commit on main.

`--at <commit>`, any name Git resolves for a commit in `HEAD`'s history, is
the explicit form, to repair a record that landed with later work: the entry
also holds that commit's full id as `commit`, and the pass counts from it,
whichever commit carries the record. Any other `--at` is refused with
`PASS_RECORD_COMMIT_INVALID`, naming the fix. (A `commit` of `null`, which
genesis-compiler 1.10.50 wrote when a run started before the first commit,
offers no run since it.)

Vibe64's Save collapses a session's commits since the last Save into one commit
on the saved version: the same tree, a new parent and a new id. A commit id
Genesis stored before a Save may therefore have left `HEAD`'s history while
what it marked is still there, and Genesis resolves it rather than refusing
it, with no old-to-new mapping, as the record entries are the one source of
truth:

- an entry's `commit`, a queue item's record commit and a `--seen` commit
  count from the commit in `HEAD`'s history that carries that pass's entry;
- an `--at` commit counts from the commit the Save made of it, the newest
  commit of `HEAD`'s first-parent history since the two histories part that
  has its tree;
- a run's start commit, the base of `pass review` and the `from` of the
  reviewed marker, is the commit the Save made of it or, when the Save folded
  it together with later work, the saved version the run grew from, so the
  review never covers fewer changes than the run made; a run since the pass's
  record whose start a Save rewrote is still the pass's own run, and recorded.

Each is refused, `PASS_RECORD_COMMIT_INVALID` (a run's start:
`PASS_COMMIT_INVALID`), only when neither the id nor what it falls back to is
in `HEAD`'s history, and the refusal names both.

`genesis passes done` writes the record files and leaves them for the caller
to commit. `--commit` commits them, and only them, whatever else is staged, as
the person would commit them, with the message `Pass finished: <titles> at
<commit>`: the `--at` commit, or `HEAD`, where the work ends. By hand, a pass
is recorded in two steps: commit the pass's work, then

```bash
genesis passes done test-pass --commit
```

which records it in a commit of its own, right after the work, which the next
run since it counts from.

`--json` prints `{ "status": "recorded", "recorded": [<pass ids, the Master
pass first>], "lastRun", "commit", "committed", "notRecorded"?, "changedFiles" }`:
`notRecorded`, when present, names the passes it ran that never settled in the
run's log, which keep their old entries (and the Master pass, when any did); `commit` is
the commit the passes count from where it is known (the `--at` commit, or the
commit `--commit` made), otherwise null; `committed` is the commit `--commit`
made, or null. A request that is not a pass run prints `{ "status":
"not-a-pass", "recorded": [], "commit": null }`. A record file that is not an
object, an entry of a known pass that is not one of the shapes above, or a
known pass in the other file fails listing and recording with
`PASS_RECORD_INVALID`, naming the file and the fix.

### Entries that are a bare time

Genesis releases before 1.10.50 wrote a pass's entry as a bare time
(`"review": "2026-12-12T02:55:20Z"`), as the pass's own last step, so the
commit that carries it may hold later work the pass never saw. Such an entry
still says when the pass last finished, but the pass offers its whole run
only, and every listing (`warnings`) and every pass and Master pass prompt
warns with `PASS_RECORD_OLD`, naming each entry's fix: record it again at the
commit the person chooses as the one it was finished at,

```bash
genesis passes done review --at <commit>
```

which writes the entry in the current shape and ends the warning. Those
releases wrote the Master pass's entry with its time and passes alone, which
is a shape Genesis still writes when no run was logged: it counts from the
commit that carries it. With a logged run, the entry also names the last pass's
seen-through commit.

### Older Genesis releases

genesis-compiler 1.10.21 and earlier read only `genesis/passes.json` and refuse
a pass they do not know there, which is why the passes added since live in the
other file. Every release before this one refuses a pass's entry, the Master
pass's apart, that holds its time in an object without `commit`, in either file
it reads, with `PASS_RECORD_INVALID`, and every release before 1.10.50 refuses any entry that
is not a bare time (or, for the Master pass, `lastRun` and `passes` alone). So
once a project records a pass in the current shape, only this release or a
later one lists, runs or records that project's passes; an older one says to
fix or remove the entry, and the fix is to update Genesis instead. The running
Genesis serves every project, so a platform release moves every project at
once. A Genesis since 1.10.22 keeps an entry it does not know, which a newer
Genesis wrote, unchanged and unused, and a prompt warns with
`PASS_RECORD_UNKNOWN`, naming the update that uses it; `genesis passes done`
with a pass it does not know says the same.

## The identity pass

The agent studies the software and its kinds of content, chooses a style
option (calm interface with energetic generated artwork is the default for
content apps; a quiet tool and the project's own brand are the others), and
builds the identity in code: a theme from one seed colour, every
non-interface colour in one module, artwork per content kind seeded by each
item's id, empty states, the logo and icons, the loading screen and sign-in.
It proves the result with screenshots in light and dark at phone and desktop
widths, the same art for the same item on every load, measured contrast and no
layout shift, and adds a short paragraph on the look to the Blueprint.

It decides the look once, so it runs only when a person asks for it by name:
once a first working version exists, and again only for a rebrand or a big new
area, which the request names as its scope (`Give the Orders section its visual
identity`). A host never suggests it on a schedule or runs it after a plan, and
a Master pass runs it only when named.

## The quality pass

The agent lists each screen's and flow's states (loading, empty, partial,
failed, refused, offline, first use), makes each one right, tries the edge
cases that apply, makes every refusal tell the person what was refused, why
and what to do, and checks accessibility basics. It proves the result by using
the software through its real interface, forcing each state, and locks each fix
in with a test at the cheapest level.

## The data pass

The agent maps each store's owner, readers, writers, constraints and indexes,
counts each path's queries at a few rows and at a realistic size on a test
database, then makes counts follow the rows read, narrows reads in the query,
enforces and tries every constraint, keeps migrations additive and safe, and
indexes the filters the software really runs. It reports the counts before and
after and leaves a realistic-size test for each path.

## The security pass

The agent maps every way in (routes, actions, commands, jobs, webhooks, files
read from outside and outbound calls) with who may use each one and where each
input ends up, then works through authorization, sign-in and sessions, input
handling, secrets, production settings, dependencies and outbound requests,
applying the areas that fit the software and saying which do not. Access comes
from the trusted context and is decided before validation answers; a missing
value, scope or collaborator refuses. Each finding is proved by sending the
input that breaks it, against a copy the run controls, and seeing it refused
once fixed, and each fix gets a test seen to fail without it. The pass never
weakens a protection to make something pass, and lists what lies outside its
scope with what it needs and who must act.

## The user experience pass

The agent lists the main tasks from the Blueprint (the few things people come
to do, who does them and what done looks like) and walks each one through the
real interface, as a new person and as a returning one, writing down every
step, decision, unexplained term, silent wait and dead end. It then cuts steps
and decisions with good defaults and an obvious next action, makes each task
easy to find under the names people use, words labels and messages plainly,
brings a new person to the first useful outcome, offers Undo for what can be
undone and keeps confirmation for what cannot, and keeps similar screens
alike. It walks each task again and reports the counts before and after. The
pass changes the path, never the product: no feature, permission, rule or
stored data changes, and no protection is removed to save a step; how screens
look stays with the UI and identity passes, and states and accessibility with
the quality pass.

## The speed pass

The agent lists where people wait (the first screen and each navigation, the
main actions, routes, commands and jobs, startup, and work that runs while
nobody asks for anything) and measures each one first, on a realistic build at
realistic sizes, with counts where they answer the question. It then fixes the
cause: screens that load only the code they need, with requests batched and no
duplicate fetches or needless polling; and servers that do each piece of
unchanging work once, run nothing without real use and keep slow side effects
out of the request. Query counts, narrowing and indexes follow the data pass's
method, which the speed pass applies to those paths, measuring the whole wait
end to end. It never raises a time limit, adds retries, or shrinks realistic
data or coverage to get faster, and it reports each wait before and after in
absolute numbers, keeping a count-based test for each fix where a count can
guard it. The test suite's time belongs to the Test pass.

## The Test pass

The agent maps the suite (each part, its command, runner, concurrency and
preparation, each test file and what it proves, what runs the parts together
and in continuous integration, and every piece of guidance about tests), runs
the Stack's mechanical checks, and measures one whole run of each part, its
files in parallel at the machine's real test budget, on the host's test
machine (browser tests on its managed browser runner, on a test target with its
own database) when the host offers one, each run bounded by a time limit with
its output kept in a file. That measurement, before and after, is part
of the pass; a final whole-suite run still needs the person's OK. Inside a
Master pass it makes no whole run of its own: it works from the suite's last
whole run where one is kept, and the person decides when one happens. It then makes
each behavior's test fail without it (breaking behaviors to see), restores
every weakened, skipped, retried or loosened test, rewrites assertions that
prove nothing and tests of mocks, moves each check to the cheapest level that
proves it, and merges duplicates. It makes each file own its data, ports, files
and database, with names given by the run, and proves that no test reaches a
development or production database or a real outside service by running with
outbound network refused. It prepares databases and fixtures once per run from
a snapshot, keeps the full migration history as one separate check, builds and
starts servers once, runs browser tests on the built app, replaces fixed sleeps
with waits for the condition, and runs files in parallel within the budget,
every part under per-test and per-file time limits set from measured need (a
test that needs longer has a written exception with its measured time) and
printing its slowest tests; where the host runs a check's parts in parallel,
the part that bounds the run splits at its real seams. It makes every part's
command run its files in one parallel run and only the files it is given (its
script names no test folder or file, so a failed check reruns only what
failed), and the whole-run script exit non-zero naming any failed part, seen
once with a part failed on purpose. It makes the project's guidance, Stack Verification, scripts, test
configuration and continuous integration describe the same suite, removes
rotten instructions, keeps the test tooling current and the committed agent
skill copies matching the Genesis that serves the project. Each fix to
behavior is proved red first, and each speed change with its part's time before
and after. The prompt is `prompts/test-pass.txt` and the workflow skill
`genesis-test-pass`.

## The review

The agent compares Blueprint intent, observable implementation, tests, the
Program and recorded verification in both directions. It judges the tests of
what changes: each changed behavior has a test that would fail without it, and
a change that deletes, skips or loosens a test, or raises a time limit, is a
finding read from the change's own diff. The suite itself (its speed, cost,
isolation and every test file) is the Test pass's, so the two never judge the
same tests twice; Review knows the test files from the Stack's `## Test locations`, which the
Test pass keeps matching the suite and `genesis inspect tests` lists (one file
per line, or `--json`), never from names, and judges every test file too (whether
it runs in the suite, its speed and isolation), saying so, only where the
project declares none. It
reports what makes requests slower than their work, behavior
a refactor dropped, and protections nothing enforces, and runs the tests the
scope needs, reporting what actually ran. It fixes what it finds: for each
defect it writes the test that fails first, then fixes the code.
Its checklist holds every behavior the source exposes and every list, batch and
write path; its ledger leaves out the declared test files. The prompt is `prompts/review.txt`
and the workflow skill `genesis-review`.

## The UI masterclass pass

The UI pass's deep, expensive big brother: a whole-app rebuild of the UI and
UX to the design system's own standard, run as the pass's own run, through its
every step to completion, with no
questions unless absolutely necessary. The agent writes a rubric (the order of
authority, the official values, numbered design-system and UX checks, what zero
findings means, and the project's rules checked against the official
guidance) and two expert briefs, builds the screen inventory, then has two
fresh expert agents review every screen, shared and generated screens first,
at 390, 768, 1024 and 1280 wide in light and dark (its own captures, kept in
its pass folder, beside the shared screenshots), fixing every finding
between rounds until a brand-new pair finds zero. It commits screen by screen,
in parallel worktrees, and keeps a decision ledger and progress notes with its
checklist. Rare, long and costly, it runs only when a person names it. The method is
the workflow skill `genesis-ui-masterclass-pass` and the prompt
`prompts/ui-masterclass-pass.txt`; the design system's values come from the
Stack's `## UI masterclass pass` section. See
[UI masterclass pass](ui-masterclass-pass.md).
