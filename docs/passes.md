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
- **Since last completed**, once the pass is recorded (see [The pass
  record](#the-pass-record)): `<Title>: the changes since commit <commit>,
  judged against the whole app.` It reads every range changed or added since
  the commit the pass was last done at, as [`genesis inspect
  changes`](#the-changes-since-a-commit) lists it, with the code around it and
  the code those changes call, are called by or replace, and checks each change
  against the whole app for what elsewhere already does what it adds and for
  older code it should have reused or now leaves dead. Each pass counts from
  its own record. This is the cheap, routine run.

When the changes cover half the app's source lines or more, the run reads the
whole app instead: by then that costs about the same and misses nothing. A
since-request naming another commit in `HEAD`'s history runs over those
changes, but only a run since the pass's own recorded commit records the pass.

When a prompt's request is one of these exact requests, alone or as the last
paragraph after a host's framing, Genesis adds a `PASS RUN` section stating the
run's scope and a `PASS LEDGER` section. Any other wording is not the pass.

```bash
genesis prompt --task deslop "Deslop the whole app."
genesis prompt --task deslop "Deslop: the changes since commit a1b2c3d, judged against the whole app."
```

A run over the changes since a commit carries in full, in its `GENESIS
CONTEXT`, only the subsystems and Program modules those changes touch; every
other one is named by its id or path, for the agent to read when the work
reaches it. A whole-app run carries them all.

## How a pass reads every file

A search finds only what it searches for; code harder to follow than it needs
to be, oversized parts and one job written in different words show only when
every file is read. So a pass reads them all. How is written once, in the
shared `PASS LEDGER` section (`prompts/pass-ledger.txt`); each pass's skill
adds only its lens, under its own `## Pass ledger`.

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
  its lens's items (every way in for the security pass, every query, migration
  and constraint for the data pass, every screen for the UI and identity
  passes, every main task for the user experience pass, every slow wait for the
  speed pass, every behavior and every list, batch and write path for the
  review, every test file and part of the suite for the Test pass) and its
  cross-subsystem item, never the files: the ledger holds those. It lives in
  Git's own directory (`.git/genesis/passes/<pass>.md` in a plain clone),
  opening with `Request: ` and the run's request, and the run's working files
  stay in the folder beside it (`.git/genesis/passes/<pass>/`), never `/tmp`.
  Each item is ticked only with evidence a reader can check: a named test that
  passed, a kept measurement or output, a commit, or a command and the refusal
  it saw.
- **Several agents.** The run shares the ledger's files along the subsystem map
  (`genesis/subsystems.md`, otherwise the top-level source folders), biggest
  first, one share per agent where the host can run several. Helpers run
  focused checks only and write their reports in the pass's folder; the
  coordinating agent does the cross-subsystem item and the end of the run.
- **Changes.** The engineering approach's rules apply, and each pass keeps its
  own limits: Deslop's cleanups keep behaviour, and a defect it finds is a
  separate fix with its own test. The run commits as it goes, one item or
  concern per commit, and leaves nothing uncommitted.

## The pass procedure

A pass runs as its own procedure, with Genesis alone: `genesis pass` keeps one
state per run, takes the steps in a fixed order, refuses each until the one
before it holds, and records the pass at its last step. No pass finishes before
every step is done, whatever its size. Each pass's `PASS LEDGER` section tells
the agent the commands to run.

A pass is: read, fix, review, one final test run, save.

### Five steps

| Step | Marker | How it is reached |
|---|---|---|
| 1 | `started` | `pass start`. |
| 2 | `read` | By itself, once every ledger file is ticked or left out and none waits for a person. |
| 3 | `reviewed` | `pass step reviewed --through <HEAD>`, after the Review and Deslop of the run's whole diff that `pass review` prints. |
| 4 | `verified` | `pass verify`, which runs the Stack's whole Verification once at HEAD, or a host's `pass step verified --head <sha> --tree <hash> --exit 0 --ref <id> --by host:<name>`. |
| 5 | `finished` | `pass finish`. |

Between reading and the review, the agent fixes what it finds, committing as it
goes. Each behaviour fix gets a test that fails first, as the engineering
approach says. A commit after `reviewed` or `verified` makes that step stale:
`pass status` reports it missing again, and it is taken again.

### Findings

Each finding is recorded, as a record only:

```bash
genesis pass finding "Orders list ignores the owner" --commit a1b2c3d
genesis pass finding "Export runs synchronously" --reason "Needs the person's choice of a job queue"
```

`--commit` names the commit that fixed it, one in `HEAD`'s history made since
the run started; `--reason` says why it was not fixed. Exactly one of the two.
A finding is `{ n, summary, state: "fixed", commit }` or `{ n, summary, state:
"not-fixed", reason }`. There is nothing to prove, check or dismiss: the review
is the check.

### The review

`genesis pass review` prints the Review and Deslop prompts over the run's whole
diff, from its start commit to HEAD. Its `PASS REVIEW` section is the honesty
check: read the whole diff, every changed test included; refuse (fix, or send
back) a weakened assertion, a deleted or skipped test or check, and a behaviour
fix with no test that fails without it; check each finding's "fixed in
<commit>" against that commit. The review's own fixes are committed and recorded
as findings. Then `genesis pass step reviewed --through <HEAD>` records it.

### Verification and finish

`genesis pass verify` runs the project's whole Verification, once, at HEAD,
and records the tree it ran on. In a `verify: end` queue every pass but the
last takes `pass step verified --checkpoint` instead, and the last one verifies
the whole.

`genesis pass finish` refuses with `PASS_STEPS_MISSING` until every step holds,
nothing waits, the tree is clean and the verified tree is the current one. Then
it records the pass (its own run only) at its done commit, HEAD, in a commit of
its own, `Pass finished: <title> at <short>`, moves the run to `done/<runId>/`,
marks its queue item and, unless `--no-next`, starts the queue's next pass. A
`verify: end` queue whose every pass finished also records the Master pass.

### Commands

Every command takes `[--state-dir <dir>] [--json]`. It exits 0 when done; a
refusal exits 2, changes nothing, and with `--json` prints `{ "ok": false,
"code", "message" }`.

| Command | What it does |
|---|---|
| `genesis pass start <pass> (--whole \| --since <commit> \| --since-last) [--request "<text>"]` | Opens a run and writes its ledger. Refuses `PASS_RUN_OPEN`, `PASS_UNKNOWN`, `PASS_NO_RECORD` (`--since-last` with no record) and `PASS_DIRTY`. |
| `genesis pass status [<pass>]` | Shows the open run: which steps hold and which are missing. |
| `genesis pass tick <file>...` | Ticks files read in full. |
| `genesis pass add <file>...` | Adds files to the ledger. |
| `genesis pass leave-out <file>... --reason "<why>"` | Leaves files out; unless `--by person`, each waits for a person. |
| `genesis pass finding "<summary>" (--commit <sha> \| --reason "<why>")` | Records a finding, fixed in that commit or not fixed. |
| `genesis pass review` | Prints the Review and Deslop prompts over the run's whole diff. |
| `genesis pass step reviewed --through <sha>` | Records the review. |
| `genesis pass verify` | Runs the Verification and records `verified`. |
| `genesis pass step verified (--head <sha> --tree <hash> --exit 0 --ref <id> --by host:<name> \| --checkpoint)` | Records a host's verification, or a `verify: end` queue's checkpoint. |
| `genesis pass finish [--no-next]` | Records the pass and starts the queue's next item. |
| `genesis pass abandon <pass> --reason "<why>"` | Moves the open run to `done/` unfinished, recording nothing. |
| `genesis pass queue add <pass>... (--whole \| --since-last) [--verify each\|end]` | Adds passes to the queue, in the Master order, never twice. |
| `genesis pass queue` | Lists the queue's passes in order, each queued, running, finished or abandoned. |
| `genesis pass queue next` | Starts the queue's next pass. |
| `genesis pass queue clear` | Empties the queue. |

`tick`, `add`, `leave-out` and `finding` take `--by agent|person|host:<name>`.

```bash
genesis pass start security-pass --whole --request "Security pass the whole app."
genesis pass tick src/server/routes.js src/server/auth.js
genesis pass finding "Orders list ignores the owner" --commit a1b2c3d
genesis pass review
genesis pass step reviewed --through b2c3d4e
genesis pass verify
genesis pass finish
```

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

A host that runs a pass's steps itself also sets `GENESIS_PASS_HOST=<name>`.
The agent then runs only `tick`, `add`, `leave-out` and `finding`; the host
runs `start`, `review`, the steps, `verify`, `finish`, `abandon` and the queue.
In `prompts/`, the text for each mode sits between `[standalone]`, `[host]` and
`[end]` lines.

`--by` is what the caller says it is: Genesis checks its form, never who sent
it. A host whose agent must not settle its own leave-outs or write the verified
step keeps the state where the agent cannot write (`--state-dir` outside the
worktree and Git's directory) and sends `--by person` and `--by host:<name>`
only from its own records.

## Reports

Every pass task's prompt, whatever its request, carries a `PASS REPORT`
section (`prompts/pass-report.txt`), so no report claims more than the run did.

A pass ends one of two ways: **finished**, with everything found within its
scope fixed, or **questions for the person**, numbered, each with a
recommended answer (picked by the pass when the person said to). "Partial" and
"for later" are not endings: a pass that runs out of room carries on in its
next turn, and a check that cannot run is made to run or becomes a question.

A new test is seen to fail once before it proves anything; a test of a
protection that already held is seen failing by breaking the code by hand and
reverting it, as the engineering approach's test loop says. The pass fixes what
it finds within its scope; only what lies outside it goes in one short
"Outside this scope" list at the end.

The report opens with the ending reached and the files read in full out of the
ledger ("196 of 196 files read in full"), then the checklist count, every
finding with its commit or reason, the choices made for the person and the
questions. It calls a run "whole app" or "complete" only when every item in its
scope was covered. It ends with one line: how many test runs it made, their
total time and its longest single run.

The whole test suite runs once, at the end, as the verified step, with the
person's OK: during the pass the agent runs lint and the tests covering what it
changed (after a Data pass, the database tests too), and never a whole run.
Every failure is explained, never called pre-existing or environmental.

## The Master pass

The Master pass (task `master-pass`) runs passes one after another, so a person
can ask for every pass at once.

- **Which passes.** `Master pass the whole app.` runs every pass except the
  visual identity and UI masterclass passes, which run only when named.
  `Master pass (security, data, deslop) the whole app.` runs only those: a
  pass's id or title, with or without "pass", separated by commas or "and". An
  unknown name is refused with `PASS_UNKNOWN`, any other request with
  `PASS_REQUEST_INVALID`.
- **In one order**, whatever order they were named in: review, test, security,
  data, speed, quality, user experience, visual identity, UI masterclass, UI,
  Deslop. The review comes first so every later pass starts from tested work,
  the Test pass next so later checks use a correct, fast suite, security next
  so later passes build on the access it fixes, and Deslop last to clean up
  after the others. The passes that take screenshots sit next to each other, so
  each hands over screenshots of the commit the next starts from.
- **It is the queue.** `genesis prompt --task master-pass` is a read-only
  prompt whose `MASTER PASS` section tells the agent to run `genesis pass queue
  add <passes> (--whole | --since-last) --verify end`, then `genesis pass queue
  next`. Each pass is its own run with its own prompt, reading every file of
  its own ledger under its own lens, and each `pass finish` starts the next.
  `genesis pass queue` shows each pass's state and `genesis pass status` the
  running pass's step, so an interrupted Master pass continues from there.
- **One whole run at the end.** With `--verify end`, every pass but the last
  takes a checkpoint (its changes committed, lint and the tests covering them
  passing), and the last pass's `pass verify` runs the whole Verification once.
  `--verify each` verifies every pass.
- **Recorded.** Each pass records itself at its own finish; the last finish of
  a `verify: end` queue records the Master pass with the passes it ran.
- **Questions stop it.** A pass that ends with questions for the person stops
  the Master pass there until they are answered, unless the person said to pick
  the recommendation.
- **One combined report** covers every pass, with one "Outside this scope"
  list.

Once recorded, the Master pass also offers **Since last completed**: `Master
pass: the changes since commit <commit>, judged against the whole app.`, or
`Master pass (<names>): …`. Each pass then runs since its own recorded commit;
a pass with none runs over the whole app.

A Master pass has no catch-ups: once a pass finishes, the next starts from its
commit, and no earlier pass runs again within it. A run's own commits move
lines, so a run since a commit lists its ranges again right before reading a
file and reads them in the code as it is now.

```bash
genesis prompt --task master-pass
genesis prompt --task master-pass "Master pass (security, data, deslop) the whole app."
genesis prompt --task master-pass "Master pass: the changes since commit a1b2c3d, judged against the whole app."
```

## Ownership

Genesis owns each pass's name, its portable contract (the `genesis-<task>`
skill and the `prompts/<task>.txt` prompt) and its listing. The contracts fit
any software and point at the engineering approach and the sanity checks guide
rather than repeating them. A selected Stack component adds its technology's
half under the pass's own section (`## Identity pass`, `## Quality pass`, `##
Data pass`, `## Security pass`, `## User experience pass`, `## Speed pass`, `##
Review`, `## Test pass`, `## UI masterclass pass`), composed into the prompt
as `SELECTED STACK IDENTITY PASS GUIDANCE` and so on. A project may add to or
override it in `genesis/stack/<component>.md`.

## Listing the passes

A host lists the passes from Genesis and decides itself when to show or
recommend each one.

```bash
genesis inspect passes --json
```

```json
{
  "inspection": "passes",
  "contract": "genesis.passes.v1",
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
    "id": "master-pass",
    "title": "Master pass",
    "description": "Runs every pass, one after another, but those that run only when named, or the passes you choose, committing each, and asks you before one whole test suite run at the end.",
    "request": "Master pass the whole app.",
    "skill": "genesis-master-pass",
    "lastRun": "2026-03-01T12:00:00Z",
    "lastPasses": ["security-pass", "data-pass", "deslop"],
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

- `id` is the prompt task: run a pass with `genesis prompt --task <id> <run
  request>` or `generatePrompt({ task: id, request: run.request })`.
- `recommend.when` is `after-change` (Deslop, the UI pass and the review),
  `periodic` (quality, data, security, user experience, speed and test) or
  `on-request` (the visual identity and UI masterclass passes, which a host
  never suggests or schedules). `recommend.hint` says it in words. Both are
  hints: the host decides.
- `stackGuidance` is true when a selected Stack component or a project
  customization guides the pass; `screenshots` is true for a pass that proves
  its work with [screenshots](#screenshots).
- `lastRun` is when the pass was last recorded as finished, or `null`.
- `runs` are the runs the pass offers: `whole`, then `since-last` once the pass
  is recorded, with the `commit` (short id) it counts from and `commitsSince`.
  A host sends a run's `request` as written and adds no runs of its own.
- `master` is the [Master pass](#the-master-pass): `passes`, the ids it runs
  in order when its request names none; `onlyWhenNamed`; `lastRun` and
  `lastPasses`; and its `runs`, each with `request` and `selectedRequest`,
  where the host puts the chosen passes' titles, separated by commas, in place
  of `{passes}`. Its `since-last` run carries `files` and `lines`, the size of
  the source its changes touch.

A listing reads no source file for a whole run, so it costs the same on a
6,000-file repository as on a small one.

A host whose app is built from other repositories beside the project passes
their absolute roots as `connectedRoots` to `inspectPasses` and
`generatePrompt`, or `genesis prompt --connected-root <absolute path>`
(repeatable). A whole run then names them in its scope (`../connected/<name>`),
so its ledger lists their files, and a Master prompt passes them to every pass.

## The changes since a commit

`genesis inspect changes --since <commit> [--pass <id>] [--json]` (library
`inspectChanges({ projectRoot, rootMode, since, pass, stackPackages })`) lists
what a run since that commit reads: each changed file of the project's own
source with its ranges, the changed lines widened by 10 lines on each side and
merged, named `path:start-end`; each new file not yet committed, whole; the
removed source files; the lines changed and their share of the project's
source lines; and `fallback`, true when that share reaches 50%, where the run
covers the whole app instead. `--pass review` leaves out the declared test
files. The plain output is one `path:start-end` line per range, then a
`share:` line; `--json` gives `{ inspection: "changes", since, sinceShort,
head, files: [{ path, ranges: [{ start, end }], changedLines }], deleted,
changedLines, sourceLines, share, threshold, fallback }`. A run's ledger lists
those ranges, and a host writing a ledger takes them from the same listing.

## Screenshots

A pass that proves its work with screenshots (quality, user experience, visual
identity, UI masterclass and UI) keeps them in one shared folder,
`.git/genesis/passes/screens/`, and every such pass shoots the same set there:
390, 768 and 1280 pixels wide, each in light and dark. The UI masterclass pass
also keeps its experts' own captures, at 390, 768, 1024 and 1280, in its pass
folder. A screenshot is valid only for the commit it shows, with nothing
uncommitted, and is named after what it shows:
`<commit>__<screen>__<state>__<width>__<theme>__<role>.png`, for example
`a1b2c3d__orders-list__empty__390__dark__admin.png`.

Taking a screenshot is cheap; looking at one is what costs. So a pass retakes
every screen mechanically and opens only those that changed:

- `genesis shots screens add <name> <path> [--state <s>] [--role <r>]` and
  `shots screens list` keep the app's one screen list, shared by every pass.
- `genesis shots take --pass <id> -- <camera command>` takes every screen of
  the list at every width and theme at HEAD, refusing uncommitted work. The
  camera is the project's or host's own command, given `{url}`, `{width}`,
  `{theme}` and `{output}`; Genesis records each screenshot's pass and sha256
  fingerprint.
- `genesis shots changed --pass <id>` lists the screenshots whose fingerprint
  differs from the same screenshot at the previous commit; the others are
  recorded as checked unchanged. `genesis shots viewed <name...>` records that
  a changed one was opened.
- `genesis shots handover --pass <id>` refuses while the tree is dirty, the
  pass has no screenshots of HEAD, or a changed screenshot has no recorded
  view. A pass hands over only once it passes.
- `genesis shots prune --stale` deletes screenshots of other commits,
  `--pass <id>` only that pass's own, and `--all` every one; one is required.
  `genesis shots path` and `shots list` name one screenshot and list the valid
  and stale ones.

In a Master pass no run deletes screenshots of the current commit, so the next
pass starts from them, and the Master pass deletes them all at its end; a pass
run on its own deletes its own at its end. Each run compares first and then
runs `shots prune --stale`. Library: `addScreen`, `listScreens`,
`takeScreenshots`, `changedScreenshots`, `markViewed`, `handoverScreenshots`,
`screenshotPath`, `listScreenshots`, `pruneScreenshots`.

## The pass record

One committed file, `genesis/passes.json`, holds the record, so every clone
and host sees the same one:

```json
{
  "deslop": { "commit": "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678", "lastRun": "2026-03-02T08:00:00Z" },
  "master-pass": { "commit": "b2c3d4e5f60718293a4b5c6d7e8f901234567890", "lastRun": "2026-04-05T09:00:00Z", "passes": ["data-pass", "deslop"] }
}
```

`commit` is the commit the pass was done at, and `lastRun` the UTC time it was
recorded. The pass's next run since its last one starts at that commit, or,
when a Save rewrote it out of `HEAD`'s history, at the commit in `HEAD`'s
history that carries the entry. `pass finish` writes the entry and commits it
in a commit of its own, right after the work, and a host keeps that boundary.

`genesis passes done <pass...> [--at <commit>] [--commit]` records by hand, at
`--at` (a commit in `HEAD`'s history), else HEAD. `--commit` commits the record
file alone, `Pass finished: <titles> at <commit>`. A record file that is not an
object, or an entry that is not this shape, is refused with
`PASS_RECORD_INVALID`.

Genesis converts an older record once, in `genesis migrate` and before it
writes any record: `genesis/passes-added.json` is merged into
`genesis/passes.json` and deleted, and an entry with no commit gets the commit
that carries it, or is dropped when none does.

## Each pass

**The identity pass** studies the software and its kinds of content, chooses a
style option, and builds the identity in code: a theme from one seed colour,
artwork per content kind seeded by each item's id, empty states, the logo and
icons, the loading screen and sign-in. It proves the result with screenshots in
light and dark, the same art for the same item on every load, measured contrast
and no layout shift, and adds a paragraph on the look to the Blueprint.

**The quality pass** lists each screen's and flow's states (loading, empty,
partial, failed, refused, offline, first use), makes each one right, tries the
edge cases, makes every refusal say what was refused, why and what to do, and
checks accessibility basics, proving it by forcing each state in the real
interface and locking each fix in with a test.

**The data pass** maps each store's owner, readers, writers, constraints and
indexes, counts each path's queries at a few rows and at a realistic size, then
makes counts follow the rows read, narrows reads in the query, enforces and
tries every constraint, keeps migrations safe and indexes the filters the
software runs, reporting counts before and after.

**The security pass** maps every way in, who may use it and where each input
ends up, then works through authorization, sign-in and sessions, input
handling, secrets, production settings, dependencies and outbound requests.
Access comes from the trusted context; a missing value refuses. Each finding is
proved by sending the input that breaks it and seeing it refused once fixed,
with a test that fails without the fix.

**The user experience pass** walks each main task from the Blueprint through
the real interface, as a new and a returning person, then cuts steps and
decisions, makes tasks easy to find, words labels plainly, offers Undo where
it can, and walks each task again, reporting the counts before and after. It
changes the path, never the product.

**The speed pass** measures where people wait (first load, navigation, main
actions, routes, jobs, startup, background work) on a realistic build at
realistic sizes, fixes the cause, and reports each wait before and after. It
never raises a limit, adds retries or shrinks data or coverage. The test
suite's time belongs to the Test pass.

**The Test pass** maps the suite and measures each part, on the host's test
machine when it offers one. It makes each behavior's test fail without it,
restores every weakened, skipped or loosened test, moves checks to the
cheapest level, makes each file own its data and reach no outside service
(proved with outbound network refused), prepares once per run, replaces fixed
sleeps, runs files in parallel within the test budget, makes every part's
command run only the files it is given and fail naming any failed part, and
makes the guidance describe the suite as it runs. Inside a Master pass it
makes no whole run of its own.

**The review** compares Blueprint intent, implementation, tests, Program and
recorded verification in both directions. It judges the tests of what changes:
a changed behavior without a test that fails without it, or a change that
deletes, skips or loosens a test, is a finding. It knows the test files from
the Stack's `## Test locations` (`genesis inspect tests`) and leaves them out of
its ledger; the suite itself is the Test pass's. For each defect it writes the
failing test first, then fixes the code.

**The UI masterclass pass** rebuilds the whole app's UI and UX to the design
system's own standard: two fresh expert agents review every screen at 390,
768, 1024 and 1280 wide in light and dark, round after round, until a new pair
finds zero. It runs only when a person names it. See [UI masterclass
pass](ui-masterclass-pass.md).
