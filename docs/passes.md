# Passes

A pass is an operation a person asks for by name. It never runs because an
agent turn finished. Genesis has eleven:

| Pass | Task | Pass request | What it does |
|---|---|---|---|
| Deslop | `deslop` | `Deslop the whole app.` | Simplifies the app's code without changing what it does. See [Deslop](deslop.md). |
| UI pass | `ui-pass` | `UI pass the whole app.` | Makes screens exact to the Stack's design rules. See [UI pass](ui-pass.md). |
| Visual identity | `identity-pass` | `Give the whole app its visual identity.` | Gives the software a look of its own. Runs only when a person names it. |
| Quality pass | `quality-pass` | `Quality pass the whole app.` | Makes states, edge cases, refusals and accessibility hold up in use. |
| Data pass | `data-pass` | `Data pass the whole app.` | Makes queries, constraints, migrations and indexes hold up at real sizes. |
| Security pass | `security-pass` | `Security pass the whole app.` | Makes every way in refuse what it should, each fix proved by trying the attack. |
| User experience pass | `ux-pass` | `User experience pass the whole app.` | Makes the main tasks short and clear, each walked before and after. |
| Speed pass | `speed-pass` | `Speed pass the whole app.` | Makes screens, requests, jobs and startup take the time their work needs, each wait measured before and after. |
| Review | `review` | `Review the whole app.` | Checks the work against what the app should do, writing each defect's failing test, then fixing it. Leaves the suite itself to the Test pass. |
| Test pass | `test-pass` | `Test pass the whole app.` | Makes the test suite prove what the app does, quickly, isolated and in parallel, and the guidance say how it runs. Owns the tests' speed. |
| UI masterclass pass | `ui-masterclass-pass` | `UI masterclass pass the whole app.` | Rebuilds the whole app's UI and UX to the design system's own standard. Rare, long and costly: runs only when a person names it. See [UI masterclass pass](ui-masterclass-pass.md). |

Each pass is also an ordinary prompt task that a request can narrow: a section
(`Quality pass the Orders section`), the agent's own changes, or explicit
commits, with the meanings Deslop gives them. A bare `Deslop` or `UI pass`
keeps the agent's own changes for the current task, and a bare `Review` checks
Blueprint, code, Program and tests against each other; every other pass's task
defaults to its run over the whole app. Only a pass's own runs are the pass,
and only they are recorded, by their last step (see [The pass
procedure](#the-pass-procedure)). The [Master pass](#the-master-pass) runs
passes one after another.

The visual identity and UI masterclass passes run only when a person names them
(`onlyWhenNamed` in `src/index/passes.js`): a host never suggests or schedules
them, and a Master pass runs them only when its request names them. The
identity pass decides the app's look once: it runs once a first working version
exists, and again only for a rebrand or a big new area, named as its scope. The
UI pass is the one that runs again and again.

## Whole app or only the changes

A pass offers two runs, each with a request Genesis writes:

- **Whole app**, always: the pass request, such as `Security pass the whole
  app.` It reads every file of the project's own source, in full. Generated
  output, build artifacts, vendored code, dependency folders and lockfiles are
  never part of it. This is the only way a pass sees code nobody has touched
  for a while: run it the first time, now and then, and after a big rewrite.
- **Since last completed**, once the pass is recorded: `<Title>: the changes
  since commit <commit>, judged against the whole app.` It reads every range
  changed since the commit the pass was last done at, as [`genesis inspect
  changes`](#the-changes-since-a-commit) lists it, with the code those changes
  call or replace, and checks each against the whole app for what it
  duplicates or leaves dead. This is the cheap, routine run.

When the changes cover half the app's source lines or more, the run reads the
whole app instead: by then that costs about the same and misses nothing. A
since-request naming another commit in `HEAD`'s history runs over those
changes, but only a run since the pass's own recorded commit records the pass.

When a prompt's request is one of these exact requests, alone or as the last
paragraph after a host's framing, Genesis adds a `PASS RUN` section stating the
run's scope and a `PASS LEDGER` section. Any other wording is not the pass.

A run over changes carries in full, in its `GENESIS CONTEXT`, only the
subsystems and Program modules those changes touch, and names the rest.

## How a pass reads every file

A search finds only what it searches for; code harder to follow than it needs
to be, oversized parts and one job written in different words show only when
every file is read. So a pass reads them all. How is written once, in the
shared `PASS LEDGER` section (`prompts/pass-ledger.txt`); each pass's skill
adds only its lens, under its own `## Checklist items`.

- **The ledger.** `genesis pass start` writes the run's ledger: every file of
  its scope or, for a run since a commit, every changed range. It leaves out by
  rule Genesis's own files, lockfiles, links, binary or empty files, files Git
  marks `linguist-generated` or `linguist-vendored`, the Stack's package
  folders and, for the review, the declared test files.
- **Ticks.** The agent ticks a file with `genesis pass tick` once it read it in
  full, every line, under the pass's own lens: reads whose ranges join up to
  the last line. Search (grep, head, tail, a partial range, output cut short)
  never counts. A tick is never undone: the run's own commits are checked by
  its review, so only a change from outside the run means a file is read again.
- **Leave-out.** A file the run should not read is left out with `genesis pass
  leave-out <file> --reason "<why>"`. Unless a person leaves it out, it waits
  for a person to decide, and the read step waits with it.
- **The checklist.** Before changing anything, the run writes a checklist of
  its lens's items (every way in, every query, every screen, every main
  task...) and its cross-subsystem item, never the files. It lives at
  `.git/genesis/passes/<pass>.md`; working files stay in
  `.git/genesis/passes/<pass>/`, never `/tmp`. What is deferred goes in
  `later.md` (see [Reports](#reports)).
  Each item is ticked only with evidence a reader can check: a named test, a
  kept measurement, a commit, or a command and the refusal it saw.
- **Several agents.** Where the host can run several, the ledger's files are
  shared along the subsystem map, biggest first; helpers run focused checks
  only and write their reports in the pass's folder.
- **Changes.** The engineering approach's rules apply; Deslop's cleanups keep
  behaviour. The run commits as it goes and leaves nothing uncommitted.

## The pass procedure

A pass is read, fix, review, save. `genesis pass` keeps one state per run,
takes the steps in order, refuses each until the one before it holds, and
records the pass at its last step, whatever its size.

### Four steps

| Step | Marker | How it is reached |
|---|---|---|
| 1 | `started` | `pass start`. |
| 2 | `read` | By itself, once every ledger file is ticked or left out and none waits for a person. |
| 3 | `reviewed` | `pass step reviewed --through <HEAD>`, after the Review and Deslop of the run's whole diff that `pass review` prints. |
| 4 | `finished` | `pass finish`. |

Between reading and the review, the agent fixes what it finds, committing as it
goes. Each behaviour fix gets a test that fails first, as the engineering
approach says. Before finishing it runs lint and the tests covering its
changes. A commit after `reviewed` makes that step stale: `pass status` shows
the run back at that step, and it is taken again.

### Findings

Each finding is recorded, as a record only:

```bash
genesis pass finding "Orders list ignores the owner" --commit a1b2c3d
genesis pass finding "Export runs synchronously" --reason "Needs the person's choice of a job queue"
```

`--commit` names the fixing commit, one in `HEAD`'s history made since the
run started; `--reason` says why it was not fixed; exactly one of the two.
Findings are numbered by their order in the file. A finding is `{ n, summary, state: "fixed", commit }` or `{ n, summary, state:
"not-fixed", reason }`. The review is the check.

### The review

`genesis pass review` prints the Review and Deslop prompts over the run's whole
diff, from its start commit to HEAD. Its `PASS REVIEW` section
(`prompts/pass-review.txt`) is the honesty check: read the whole diff, every changed test included; refuse (fix, or send
back) a weakened assertion, a deleted or skipped test or check, and a behaviour
fix with no test that fails without it; check each finding's "fixed in
<commit>" against that commit. The review's own fixes are committed and recorded
as findings. Then `genesis pass step reviewed --through <HEAD>` records it.

### Finish, and verification when asked

`genesis pass finish` refuses with `PASS_STEPS_MISSING` until read and
reviewed hold on HEAD, nothing waits and the tree is clean; it needs no
verification. Then it records the pass (its own run only) at its done commit,
HEAD, in a commit of its own, `Pass finished: <title> at <short> (focused
tests only)` or `(verified at <short>)`, moves the run to `done/<runId>/`,
marks its queue item and, unless `--no-next`, starts the queue's next pass.
It refuses with `PASS_WORK_UNLANDED`, writing nothing, while a local branch or
worktree holds commits made since the run started that HEAD lacks, naming each
(merge them, or delete the branch); older commits never count.
Once every queued pass finished and was recorded, the last finish also
records the Master pass entry, at the last pass's done commit.

The whole Verification runs only when the person asks: `genesis pass verify`
runs it once at HEAD, or a host records its own run with `pass step verified
--head <sha> --tree <hash> --exit 0 --ref <id> --by host:<name>`. It still
needs the review to hold. `verified` is not a step: `pass status` shows
`verified: true|false` beside the step, and finish records whether it held on
the finished code. A pass never runs, offers or asks about the whole suite on
its own.

### Commands

Every command takes `[--state-dir <dir>] [--json]`. A refusal exits 2, changes
nothing, and with `--json` prints `{ "ok": false, "code", "message" }`.

| Command | What it does |
|---|---|
| `genesis pass start <pass> (--whole \| --since <commit> \| --since-last) [--request "<text>"]` | Opens a run and writes its ledger. Refuses `PASS_RUN_OPEN`, `PASS_UNKNOWN`, `PASS_NO_RECORD` (`--since-last` with no record), `PASS_COMMIT_INVALID`, `PASS_SCOPE_INVALID` and `PASS_DIRTY`. |
| `genesis pass status [<pass>]` | Shows the open run's current step, files read, waiting and findings, and the queue; its text ends with `Waiting for you: none`, or the files that wait for the person. The only source for a pass's state. |
| `genesis pass tick\|add <file>...` | Ticks files read in full; adds files to the ledger. |
| `genesis pass leave-out <file>... --reason "<why>"` | Leaves files out; unless `--by person`, each waits for a person. |
| `genesis pass finding "<summary>" (--commit <sha> \| --reason "<why>")` | Records a finding. |
| `genesis pass review` | Prints the review of the run's whole diff. |
| `genesis pass step reviewed --through <sha>` | Records the review. |
| `genesis pass verify` | Only when the person asks: runs the whole Verification and records it. |
| `genesis pass step verified --head <sha> --tree <hash> --exit 0 --ref <id> --by host:<name>` | Records a host's whole Verification, run when the person asked. |
| `genesis pass finish [--no-next]` | Records the pass; starts the queue's next item. |
| `genesis pass abandon <pass> --reason "<why>"` | Closes the open run unfinished, recording nothing. |
| `genesis pass queue add <pass>... (--whole \| --since-last) [--request "<text>"]` | Queues passes in the Master order, never twice. |
| `genesis pass queue [next\|clear]` | Lists the queue with each pass's state; starts the next; empties it. |

`tick`, `add` and `leave-out` take `--by agent|person|host:<name>` and `--pass <pass>`.

### Where the state lives

The state lives in `--state-dir <dir>`, else `$GENESIS_PASS_STATE_DIR`, else
`$(git rev-parse --git-path genesis/passes)` (`.git/genesis/passes/` in a plain
clone), so it is never committed or pushed:

- `<root>/<pass>/run/` holds the open run:
  - `run.json`, the run, schema `genesis.pass.v2`;
  - `ledger.tsv`, one line per file, `<path>\t<unread|left-out|waiting>\t<ranges
    or reason>`; the last line for a path wins;
  - `ticks.tsv`, one line per tick, `<path>\t<at>\t<by>\t<blob>`; the first
    tick of a path counts;
  - `findings.jsonl`, the findings;
  - `steps.jsonl`, the steps taken.
- `<root>/<pass>/done/<runId>/` holds each finished or abandoned run.
- `<root>/queue.json`, schema `genesis.pass-queue.v1`, is the queue.

### Hosts

A host may set `GENESIS_PASS_COMMAND`, for example `vibe64-helper pass`: the
prompts and refusals then name that command instead of `genesis pass`.

A host that runs a pass's steps itself also sets `GENESIS_PASS_HOST=<name>`:
the agent then runs only `tick`, `add`, `leave-out` and `finding`, and the host
runs the rest. `--by` is what the caller says it is, so a host whose agent must
not settle its own leave-outs keeps the state where the agent cannot write.

## Reports

Every pass prompt carries a `PASS REPORT` section (`prompts/pass-report.txt`).
A pass never stops to ask: where it has a choice it takes its recommended
option, lists it under "Decisions taken", and goes on; only what it cannot do
itself (a secret, a payment, something on the person's own computer) goes to
the person. Anything deferred goes in `later.md` in Git's own directory
(`git rev-parse --git-path genesis/later.md`), one line each, exactly
`- <what> — deferred because <why> — <file:line> (<pass> pass, <date>)`, the date as YYYY-MM-DD, and holds nothing up; nothing is
deferred silently. It ends **finished**, with everything found in its scope fixed or recorded
as not fixed with its reason. A new test is seen to fail once before it proves
anything; a test of a protection that already held is seen failing by breaking
the code by hand and reverting it. The report gives, in order, the ending, the
steps `pass status` shows, the files read in full ("196 of 196 files read in
full"), every finding with its commit or reason, how the work was split
across agents and "Outside this scope", and ends with two short lists:
"Decisions taken" and "Later", the lines this pass added to `later.md`. `pass
finish` answers those lines as `later`, so a host shows them with the finish
and can offer to make a plan for them. The report states whether the whole suite ran (only when the person asked) or
focused tests only, and calls a run complete only when every item in its scope
was covered. The agent runs only lint and the tests covering its changes; the
whole Verification runs only when the person asks, in a Master pass as in any
pass.

## The Master pass

The Master pass (task `master-pass`) runs passes one after another.
`Master pass the whole app.` runs every pass but the visual identity and UI
masterclass passes; `Master pass (security, data, deslop) the whole app.` runs
only those named (id or title, commas or "and"; an unknown name is refused with
`PASS_UNKNOWN`). They run in one order: review, test, security, data, speed,
quality, user experience, visual identity, UI masterclass, UI, Deslop, so every
pass starts from tested work and Deslop cleans up last.

It is the queue: its prompt's `MASTER PASS` section tells the agent to run
`genesis pass queue add <passes> (--whole | --since-last)`, then
`genesis pass queue next`. Each pass is its own run with its own prompt, and
each `pass finish` starts the next. The Master pass is recorded only when every
queued pass finished and was recorded; the last finish records it. `genesis pass queue` and `genesis pass status` show where
an interrupted Master pass stands. Once recorded, it offers **Since last completed**
(`Master pass: the changes since commit <commit>, judged against the whole
app.`), each pass running since its own recorded commit, or over the whole app
when it has none.

```bash
genesis prompt --task master-pass "Master pass (security, data, deslop) the whole app."
```

## Ownership

Genesis owns each pass's name, its `genesis-<task>` skill, its
`prompts/<task>.txt` prompt and its listing. A selected Stack component adds
its technology's half under the pass's own section (`## Quality pass`, `##
Review` and so on), and a project may override it in
`genesis/stack/<component>.md`.

## Listing the passes

`genesis inspect passes --json` lists the passes; the host decides when to
offer each one.

```json
{
  "inspection": "passes",
  "contract": "genesis.passes.v1",
  "passes": [
    {
      "id": "quality-pass",
      "title": "Quality pass",
      "description": "Makes the app hold up in use: …",
      "recommend": { "when": "periodic", "hint": "after a stretch of changes, …" },
      "request": "Quality pass the whole app.",
      "skill": "genesis-quality-pass", "stackGuidance": true, "screenshots": true,
      "lastRun": "2026-03-01T10:20:30Z",
      "runs": [
        { "id": "whole", "label": "Whole app", "request": "Quality pass the whole app." },
        {
          "id": "since-last",
          "label": "Since last completed (a1b2c3d, 42 commits)",
          "request": "Quality pass: the changes since commit a1b2c3d, judged against the whole app.",
          "commit": "a1b2c3d", "commitsSince": 42
        }
      ]
    }
  ],
  "master": {
    "id": "master-pass", "title": "Master pass", "description": "Runs every pass, one after another, …",
    "request": "Master pass the whole app.", "skill": "genesis-master-pass",
    "lastRun": "2026-03-01T12:00:00Z", "lastPasses": ["security-pass", "data-pass", "deslop"],
    "passes": ["review", "test-pass", "security-pass", "data-pass", "speed-pass", "quality-pass", "ux-pass", "ui-pass", "deslop"],
    "onlyWhenNamed": ["identity-pass", "ui-masterclass-pass"],
    "runs": [
      { "id": "whole", "label": "Whole app", "request": "Master pass the whole app.", "selectedRequest": "Master pass ({passes}) the whole app." },
      {
        "id": "since-last",
        "label": "Since last completed (b2c3d4e, 7 commits; 12 files, 960 lines)",
        "request": "Master pass: the changes since commit b2c3d4e, judged against the whole app.",
        "selectedRequest": "Master pass ({passes}): the changes since commit b2c3d4e, judged against the whole app.",
        "commit": "b2c3d4e", "commitsSince": 7, "files": 12, "lines": 960
      }
    ]
  }
}
```

The library call `inspectPasses({ projectRoot, rootMode, stackPackages })`
returns the same object without `inspection`. `passes` lists every pass in a
stable order: `deslop`, `ui-pass`, `identity-pass`, `quality-pass`,
`data-pass`, `security-pass`, `ux-pass`, `speed-pass`, `review`, `test-pass`,
`ui-masterclass-pass`.

- `id` is the prompt task: `genesis prompt --task <id> <run request>`.
- `recommend.when` is `after-change` (Deslop, UI pass, review), `periodic` or
  `on-request` (identity and UI masterclass, never suggested or scheduled).
- `lastRun` is when the pass was last recorded, or `null`.
- `runs` are `whole`, then `since-last` once the pass is recorded. A host
  sends a run's `request` as written and adds no runs of its own.
- `master` gives the passes it runs in order, `onlyWhenNamed`, and runs whose
  `selectedRequest` takes the chosen titles in place of `{passes}`.

A host whose app is built from other repositories passes their absolute roots
as `connectedRoots` (or `genesis prompt --connected-root <path>`), and a whole
run's ledger then lists their files too.

## The changes since a commit

`genesis inspect changes --since <commit> [--pass <id>] [--json]`
(`inspectChanges()`) lists what a run since that commit reads: each changed
source file's changed lines widened by 10 lines each side and merged
(`path:start-end`), new uncommitted files whole, removed files, and the share
of the source changed, with `fallback` true at 50%, where the run covers the
whole app. `--pass review` leaves out the declared test files. A run's own
commits move lines, so it lists a file's ranges again right before reading
them.

A Review's changes (`--pass review`) leave out what a completed pass run
already reviewed and nobody has changed since: each pass record that `pass
finish` wrote holds `base`, the commit its run started from, so its own Review
and Deslop covered `base..commit`. A changed line whose last change (Git's
blame) is a commit of such a span is left out; any other is read, a hand edit
inside a pass's span included. `reviewed` lists, by pass run (`pass`, `base`,
`commit`), the lines and ranges left out; the share and the fallback count only
what is left to read. Records written before Genesis held `base` leave nothing
out. One blame per changed file, at most eight at once.

## Screenshots

The passes that prove their work with screenshots (quality, user experience,
identity, UI masterclass and UI) share `.git/genesis/passes/screens/`, each
shooting the same set: 390, 768 and 1280 wide, light and dark. A screenshot is
valid only for the commit it shows, with nothing uncommitted, and is named
`<commit>__<screen>__<state>__<width>__<theme>__<role>.png`. A pass retakes
every screen by command and opens only those that changed:

- `genesis shots screens add <name> <path> [--state <s>] [--role <r>]` and
  `shots screens list` keep the app's one screen list.
- `genesis shots take --pass <id> [--again] [--parallel <n>] -- <camera
  command>` takes every screen at HEAD with the project's or host's camera
  (given `{url}`, `{width}`, `{theme}`, `{output}`), recording each one's
  sha256, three at once by default. It keeps a picture the pass already took at
  this commit whose file is there (`--again` retakes it). A failed picture is
  tried once more, then left while the others go on; the take then fails with
  `SHOTS_CAMERA_FAILED`, naming each, and the next run takes only what is
  missing. The camera must refuse a sign-in page, failing instead of taking it.
- `genesis shots changed --pass <id>` lists those that differ from the
  previous commit; `genesis shots viewed <name...>` records one was opened.
- `genesis shots handover --pass <id>` refuses while the tree is dirty, the
  pass has no screenshots of HEAD, or a changed one was not opened.
- `genesis shots prune (--stale | --pass <id> | --all)` deletes them;
  `shots path` and `shots list` name and list them.

In a Master pass the screenshots of the current commit stay for the next pass
and are deleted at its end; a pass run alone deletes its own.

## The pass record

One committed file, `genesis/passes.json`, holds the record, so every clone
and host sees the same one:

```json
{
  "deslop": { "commit": "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678", "lastRun": "2026-03-02T08:00:00Z", "verified": null },
  "master-pass": { "commit": "b2c3d4e5f60718293a4b5c6d7e8f901234567890", "lastRun": "2026-04-05T09:00:00Z", "passes": ["data-pass", "deslop"] }
}
```

`commit` is the commit the pass was done at, `lastRun` when it was recorded,
`verified` the commit the whole Verification passed at (the done commit) or
`null` for focused tests only. A Master entry has `passes` instead.
The next run since starts at that commit, or, when a Save rewrote it out of
`HEAD`'s history, at the commit in `HEAD`'s history that carries the entry.
`genesis passes done <pass...> [--at <commit>] [--commit]` records by hand, at
`--at`, else HEAD; `--commit` commits the record file alone. A malformed record
is refused with `PASS_RECORD_INVALID`; every entry names its commit.

A person may mark a whole pass as not belonging to the project: `genesis passes
not-applicable <pass> --reason "<why>"` writes `"<pass>": { "notApplicable":
"<why>", "decidedAt": "<UTC time>" }` in place of its done entry, and `genesis
passes applicable <pass>` removes it. An agent may suggest it in a report, never
run it. `pass start` refuses a marked pass with `PASS_NOT_APPLICABLE`, naming
the reason and the undo; `pass queue next` skips it as `skipped`, naming it, and
a queue whose every other pass finished still records the Master pass. The
listing gives each pass `notApplicable` (`{ reason, decidedAt }` or null),
offers a marked pass no runs, and lists it in `master.notApplicable`, not
`master.passes`. When the Stack later declares what a marked pass needs (a
database, for the Data pass), the session guidance flags it and leaves the mark.
Partial applicability stays inside the pass.

## Each pass

- **Identity:** builds a look in code from one seed colour (artwork per kind of
  content, logo, empty states, loading screen, sign-in), proved by screenshots
  and measured contrast.
- **Quality:** makes every state (loading, empty, failed, refused, offline,
  first use), edge case, refusal and accessibility basic right, forcing each
  state in the real interface.
- **Data:** counts each path's queries at a few rows and at a realistic size,
  makes counts follow the rows read, enforces every constraint, keeps
  migrations safe and indexes the filters the app runs.
- **Security:** maps every way in and works through access, sign-in, input,
  secrets, settings, dependencies and outbound requests, proving each finding
  by sending the input that breaks it.
- **User experience:** walks each main task before and after, cutting steps
  and decisions and making tasks easy to find; it changes the path, never the
  product.
- **Speed:** measures each wait on a realistic build, fixes its cause and
  reports before and after, never raising a limit or shrinking data.
- **Test:** makes each behavior's test fail without it, restores weakened
  tests, isolates each file from outside services, prepares once per run and
  runs files in parallel; it owns the suite's speed.
- **Review:** checks Blueprint, code, Program and tests against each other,
  judging the tests of what changes; for each defect it writes the failing test
  first.
- **UI masterclass:** two fresh expert agents review every screen at four
  widths in light and dark, round after round, until a new pair finds zero. See
  [UI masterclass pass](ui-masterclass-pass.md).
