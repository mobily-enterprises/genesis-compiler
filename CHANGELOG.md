# Changelog

## Unreleased

- `genesis pass finish` refuses with `PASS_WORK_UNLANDED`, writing nothing,
  while a local branch or worktree holds commits made since the run started
  that HEAD lacks, naming each, so a pass no longer finishes with its work
  left on branches.

## 1.12.3

- `genesis shots take` resumes, keeping the pictures the pass already took at
  this commit (`--again` retakes them); retries a failed picture once, then
  goes on with the others and fails at the end naming what is missing; and
  takes three pictures at once (`--parallel <n>`). The camera must refuse a
  sign-in page.
- A run since a commit follows moved files: `inspect changes`, the Master
  pass's size, the Program a run over changes carries and the PASS REVIEW
  list now detect renames, with no limit on how many, so a file moved
  unchanged is no change and a moved file reads only its changed lines.
- Every pass fixes the serious findings and lists the rest: a fix-now finding
  (correctness, security, data loss or integrity, access, a crash or hang, or
  anything a person using the software would hit or notice) is fixed in the
  pass; a leftover (minor wording, naming, style, small polish) is recorded in
  the report and in `later.md` (`deferred because leftover: …`), which the next
  run of that pass reads first. PASS LEDGER states the line, each pass skill
  gives its own examples, and PASS REVIEW refuses a fix-now finding recorded
  as a leftover. This replaces the 12 Dec rule that every finding is fixed.
- A Review since a commit leaves out what a completed pass run already
  reviewed and nobody changed since: `pass finish` now records `base`, the
  run's start commit, and `inspect changes --pass review` skips each changed
  line whose last change is a commit of a pass run's `base..commit`, listing
  what it left out under `reviewed`; the share and fallback count only what is
  left. Records written before this release hold no `base`, so a Review
  right after it reads everything as before.
- A person may mark a whole pass as not belonging to the project:
  `genesis passes not-applicable <pass> --reason "<why>"` (undo with
  `genesis passes applicable <pass>`) writes `{ notApplicable, decidedAt }` in
  `genesis/passes.json`. `pass start` refuses it (`PASS_NOT_APPLICABLE`), the
  queue skips it and names it, the listing shows it (`notApplicable`,
  `master.notApplicable`), and the session guidance flags a marked Data pass
  once the Stack declares a database, leaving the mark. Only a person sets it.
- `genesis inspect changes` (and so `genesis pass start --since-last`) reads
  the diff as it comes, keeping only its file and hunk headers, so a diff larger
  than the 32 MiB output buffer (thousands of files, big data files) no longer
  fails with "git exceeded its diagnostic output limit".
- The one-time conversion of the pass record written before 1.12.0 is gone,
  now that every project is converted: no `PASS_RECORD_CONVERSION_REQUIRED`,
  and `genesis migrate` no longer merges `genesis/passes-added.json` or fills
  entries without a commit. Such an entry is refused as `PASS_RECORD_INVALID`.

- Claude hooks an older Genesis wrote with more session parts than this one
  emits (`genesis hook session --claude-part 5` to `12`) no longer linger:
  every session part is Genesis's own, so `genesis init` rewrites
  `.claude/settings.json` with exactly the parts the CLI emits. Until then the
  session guidance names the stale parts and the fix in one line
  (`CLAUDE_HOOKS_STALE`), and the CLI's refusal of such a part names
  `genesis init`.

## 1.12.2

- "Later" is defined: anything deferred goes to `later.md` in Git's own
  directory (`git rev-parse --git-path genesis/later.md`), one line each,
  `- <what> — deferred because <why> — <file:line> (<pass> pass, <date>)`.
  Every session's guidance says so and to tell the person every line added at
  the end of the work, never deferring silently; the pass report ends with
  "Decisions taken" and "Later"; the review refuses work left undone with no
  finding or deferred with no such line; and `pass finish` answers this run's
  lines as `later` (its text output prints them), so a host can offer to make
  a plan for them.

## 1.12.1

- **Verification is optional.** A pass finishes once its review is done and
  its focused tests (lint and the tests covering its changes) pass. The steps
  are now four: started, read, reviewed, finished. `pass finish` needs read and
  reviewed holding on HEAD and a clean tree, never `verified`.
- The whole Verification (`pass verify`, or a host's `pass step verified`)
  runs only when the person asks, and still needs the review to hold. A pass
  never runs, offers or asks about the whole suite on its own, in a Master
  pass as in any pass. `pass status` shows `verified: true|false`.
- Each pass record entry is `{ commit, lastRun, verified }`, `verified` the
  done commit when the whole Verification held on it, else `null` (focused
  tests only); the record commit ends `(focused tests only)` or `(verified at
  <short>)`. The Master entry stays `{ commit, lastRun, passes }`.
- `pass step verified --checkpoint` and `pass queue add --verify each|end` are
  gone: a queue no longer verifies. The Master pass is recorded once every
  queued pass finished and was recorded.

## 1.12.0

- **The pass procedure is simplified to read, fix, review, one final test run,
  save.** Fix proofs are gone: `pass fix add|check|dismiss`, red and green
  runs, fix kinds and `--break` patches, the proven and dismissed states and
  `pass step fixed`. A finding is a record, `pass finding "<what and why>"
  --commit <sha>` when fixed or `--reason "<why not>"` when not. The steps are
  started, read, reviewed, verified and finished. The review prompt that
  `pass review` prints ends with a `PASS REVIEW` section, the pass's honesty
  check: the run's whole diff, tests included, and its findings, refusing a
  weakened or deleted check and a behaviour fix with no test.
- `genesis break`, the run log (`genesis passes log`, `genesis inspect run`),
  the Master ledger and `genesis passes done --request|--seen|master-pass` are
  gone: a Master pass is the queue, which records it.
- The pass record is one file, `genesis/passes.json`, every entry naming its
  commit. `genesis migrate`, or the next record written, converts
  `genesis/passes-added.json` and entries without a commit once. Until then,
  every reader refuses such a record with `PASS_RECORD_CONVERSION_REQUIRED`.
- Passes never stop to ask: each choice is taken and listed under "Decisions
  taken", what the pass can't do itself goes in `later.md` in its folder and
  holds nothing up, and the whole Verification runs at the end, as the pass's
  final check, without asking. The pass skills and prompts were rewritten that
  way.
- `finish` at the end of a `verify: end` queue records only the Master pass
  entry, at the last pass's done commit. Only the review and Deslop accept the
  "since base commit" request. Findings are numbered by their order in the
  file.
- Library and host API removals: `applyBreak`, `breakStatus`, `revertBreak`,
  `runWithBreak`, `inspectPassRun`, `logPassRunEvent`, `PASS_RUN_SCHEMA`;
  `addPassFinding`, `checkPassFinding` and `dismissPassFinding` (now
  `recordPassFinding`); `recordPassDone({ request })`;
  `GENESIS_CONTRACTS.passRuns` and `deepRuns`; the codes `PASS_UNAVAILABLE`,
  `PASS_RECORD_OLD`, `PASS_RECORD_UNKNOWN` and `PASS_RECORD_UNCOMMITTED`; the
  status text "Step n of 5".
- An open run stored before this release is converted once when read: a
  proven finding becomes fixed, any other not fixed with its reason.
- Every session's guidance says: in work the person left running, a question
  with a recommended answer never stops the work (take it, list it under
  "Decisions taken", go on); ask only what the agent can't decide or do
  itself, and carry on; report state only from the tool that owns it, such
  as `pass status`, never from raw files. `pass status` ends with
  `Waiting for you: none`, or the files that wait for the person.
- The pass listing drops `sinceBase`, `warnings` and `unavailable`, and the
  requests written before 1.10.63 ("deeply") are no longer recognised.

## 1.11.3

- `genesis pass finish` records a pass with its done commit, the `HEAD` it was
  verified on, as `passes done <pass> --at <HEAD> --commit` does, so the entry
  is `{ commit, lastRun }` rather than only its time. The finished marker, the
  queue item and the answer carry `doneCommit` beside `recordCommit`, and a
  `verify: end` queue records the Master pass with each pass at its done commit
  (an item a queue finished before keeps its record commit). A run started in
  the same second as one already in `done/` no longer fails its move with
  ENOTEMPTY: it goes to `done/<runId>-2/`.
- `genesis pass fix add --kind coverage --break <patch>` refuses
  `PASS_FIX_BREAK_TOUCHES_TESTS` only when the break changes one of the
  fix's named `--test` files. A break of a file under the Stack's
  `## Test locations` that the named tests check (a proof script or helper)
  is the protected source and is accepted.

- The Deslop and Test pass lenses no longer add a checklist item per file
  (the pass's ledger lists the files), and a pass run since a commit reports
  how many changed ranges it read with their context. The Master pass counts
  its first step from the files or ranges a pass's ledger lists. Projects get
  the guidance at their next `genesis skills sync` or session start.

## 1.11.2

- A commit id Genesis stored before a Save rewrote it (same tree, new parent,
  as Vibe64's Save collapses a session's commits) no longer blocks recording:
  a queue item's record commit and a `--seen` commit that left `HEAD`'s
  history stand for the commit that carries that pass's entry, an `--at` for
  the commit the Save made of it, and a run's start commit for that commit or,
  when the Save folded it with later work, the saved version the run grew
  from (review prompt base and the reviewed marker's `from`). A run since the
  pass's record whose start a Save rewrote is still recorded, and an entry
  whose `commit` left `HEAD`'s history counts from the commit that carries it.
  A verify: end queue whose first pass's record commit a Save rewrote now
  records the Master pass instead of refusing it. Refused
  `PASS_RECORD_COMMIT_INVALID` (or, for a run's start, `PASS_COMMIT_INVALID`)
  only when neither the id nor its anchor is in `HEAD`'s history, naming both.
- `genesis pass fix add --kind behaviour|coverage|harness` (default
  `behaviour`; a finding written without a kind reads as one). A `coverage`
  finding, a new test for behaviour that already works, gives `--break
  <patch>`, a patch of the source the tests protect that changes no test file;
  `fix check` applies it to the fix commit and needs the tests to execute and
  fail there, then pass without it, and records the patch's sha256 digest. A
  `harness` finding is proven by the tests passing before and after the fix
  with the same set of test names and no more skipped, both times recorded and
  never enforced. A host proves both with `--results`.
- `genesis pass fix check` judges a fix by the tests each run executed, not by
  its exit: red needs at least one of the finding's tests to execute and fail
  on the parent, green needs every one of its files to have tests that execute
  and all pass on the fix, and a run that executed none of them is refused
  `PASS_FIX_NO_NAMED_TEST_RAN`. Each run's per-test results are read from the
  runner's own report (node:test and `jskit test` JUnit, Vitest, Playwright and
  Jest JSON) and recorded in the proof (runner, counts, failing names). The
  command is the Stack's `## Test files` entry for its first Verification, or
  that Verification (an npm script read as its one command); `--command` is
  split into words and run without a shell. A command no runner of the table
  takes is refused `PASS_FIX_RUNNER_UNKNOWN`, and a run whose results can't be
  read `PASS_FIX_RESULTS_UNREADABLE`. A `--command` that ran a plain script
  (`node test/a.check.mjs`) must now name the test runner. A host may add
  `--results '<JSON>'`, its per-test results, judged the same way.
- The pass record commit (`pass finish`, `passes done --commit`) runs none of the
  repository's hooks, fsmonitor or signing programs, and Git variables in the
  caller's environment (`GIT_DIR`, `GIT_INDEX_FILE`, ...) no longer send it to
  another repository or index; the person's identity still applies.
- Genesis reads `genesis/stack.md`, the pass record files and a pass run's
  events and checklist files only as regular files, opened without following a
  link and without waiting, and refuses anything else with `FILE_NOT_REGULAR`:
  a FIFO swapped in for one of them no longer hangs the call, and a link no
  longer reads what it points at. A project whose `genesis/stack.md` is a link
  must replace it with the file itself.
- The project's other Genesis files are read the same way: the Blueprint,
  `genesis/subsystems.md`, `genesis/collaboration.md`,
  `genesis/engineering.md`, `genesis/version`, each `genesis/stack/<id>.md`
  customization, each Program module and `.genesis/verification.json`. A FIFO
  or link in place of one is refused with `FILE_NOT_REGULAR` (the verification
  evidence then reads as `invalid`, the project format as `invalid` with action
  `repair`); a directory in place of one fails as before.
- Genesis's other files in Git's directory (the break register, the screen
  list and screenshot index, the Master pass ledger, the Claude session
  render) and the files it reads back in the project (the managed skills
  manifest, `.gitignore`, `.claude/settings.json`, `.codex/hooks.json`, the
  OpenCode plugin) are read only as regular files. A FIFO or link there is
  refused with `FILE_NOT_REGULAR`, or answered as each caller answers a file
  it cannot use: an invalid skills manifest, Claude settings or Codex hooks, a
  render that does not match, an outdated OpenCode plugin.
- Package files are read only as regular files too: a Stack package's
  `package.json`, its pieces and `genesis.templates.json`, a skill package's
  `package.json`, and the project's own `package.json` (one that is no regular
  file names no package). The code index reads at most 4 MiB and one byte of an
  npm declaration or entry file, so a larger one is skipped without being read
  whole.
- The extraction cache in Git's directory refuses a link in place of its
  folders with `EXTRACTION_CACHE_LINKED`, and its pruning deletes only old
  regular files named as its entries, never entering or deleting a link: a link
  planted there no longer has `genesis index` delete or write where it points.
- A Claude session's render folder refuses a link in its place with
  `CLAUDE_SESSION_LINKED` (the hook warns and each part renders the guide
  itself), and its cleanup deletes only old regular `<session id>.json` files.
- `genesis shots` checks the screen list again when it reads it, by the rules
  `shots screens add` applies, refusing an entry they refuse with
  `SHOTS_INVALID` and naming `screens.json`; passes Git only commit ids from
  its index; and refuses a link in place of its folder with
  `SHOTS_FOLDER_LINKED`. A crafted list or index no longer has it write or
  delete outside its folder, or pass an option to Git or the camera.
- `genesis break apply` and `revert` refuse a file that lies outside the
  project through a link with `BREAK_INVALID`, and a break's JSON may hold only
  `id`, `file`, `find` and `replace`: another key, such as `projectRoot` or
  `pass`, is refused rather than overriding where and for whom the break runs.
- A pass's state (`run.json`, `queue.json`, `ledger.tsv`, `ticks.tsv`,
  `findings.jsonl`, `steps.jsonl`) is read only from regular files, and its
  lines are appended only to regular files, never through a link. A `run.json`
  whose `pass` is not the folder it is in, or whose `runId` is not
  `<pass>-<YYYYMMDD>T<HHMMSS>Z`, is refused with `PASS_STATE_INVALID` before
  finish or abandon could move the run elsewhere, and `pass start` refuses a
  pass folder that is a link rather than remove what it points at.
- `inspect changes`, the pass record history, a pass run's `behindBy` and the
  changed-since size check run no textconv filter or external diff program the
  repository's attributes or config name: such a program no longer runs on
  Genesis's reads, and `inspect changes` lists the line ranges of the files
  themselves, which can differ from what it listed with a textconv filter set.
- The OpenCode hook's error diagnostic also redacts the values of variables
  named for connection URLs and URIs, passwords (`PASS`), auth, cookies,
  private keys, access tokens (`PAT`) and sessions. Projects must act: each
  project's generated `.opencode/plugins/genesis-project-guidance.js` reads as
  outdated until `genesis migrate` (or `genesis init`) rewrites it.
- A starter path that macOS or Windows opens as `.git`, `.` or `..` (such as
  `.GIT.`, `git~1`, `.git::$INDEX_ALLOCATION` or `.git` with a code point HFS+
  ignores) is refused, by Git's own rules, so a starter can no longer write
  into the project's `.git`.
- Event kinds, Stack resource bindings and the `break` and `shots` actions are
  looked up among their own names only: names of inherited properties such as
  `toString`, `constructor` or `__proto__` are refused, and `genesis check` no
  longer reports `STACK_RESOURCE_BINDING_CHANGED` for a fixed binding so named
  that the project binds as the piece does.
- minimatch is 11.0.27, past its two advisories (a denial of service through
  pattern amplification, reachable from a project's workspace patterns, and
  `escape()` output, which Genesis does not use).
- genesis-stack: Django readies on a `/healthz` view in its Outputs and
  Deployment instead of `/admin/login/`, and only that view is exempt from the
  HTTPS redirect, so the admin sign-in is never served over plain HTTP. Apps
  must add the view (the `official:django/basic` starter needs it too).
  `ALLOWED_HOSTS` is never `*`, even in development: every environment lists
  its own hosts beside `127.0.0.1` and `localhost`.
- genesis-stack: Rails lists the browser-facing development host in
  `RAILS_DEVELOPMENT_HOSTS` or `config.hosts`, and never clears host
  authorization.
- genesis-stack: every MySQL and PostgreSQL piece says a deployment connects as
  a least-privilege application user with a non-empty password, never the
  superuser its defaults name; a MySQL grant on the app's own database escapes
  each `_` and `%` in its name, and so do the test database grants of
  `django-mysql`, `jskit` and `rails-mysql`, since a grant reads them as
  wildcards.
- genesis-stack: an Express CORS allow-list admits only the app's real browser
  origins, never loopback: the health probe sends no `Origin`, and only the host
  allow-list needs to admit it.

## 1.11.1

- A host that runs passes sets `GENESIS_PASS_HOST=<name>` (with
  `GENESIS_PASS_COMMAND` for its command): `PASS LEDGER`, `PASS REPORT` and the
  Master pass prompt then name only the agent's steps (read and `tick`, `add`,
  `leave-out`, `fix add`, `fix check`, `fix dismiss`) and say the host starts
  the run, records what was read, runs the checks, the review and the final
  check, and finishes it. Without it the prompts are exactly as in 1.11.0.
- `pass start` writes the read step at once when its ledger has nothing to
  read, such as a run since a commit whose changes are all left out by rule;
  such a run never got past its read step before.

## 1.11.0

- `genesis pass` runs a pass as its own procedure, with Genesis alone: `pass
  start` writes the run's ledger in Git's own directory (`--state-dir`,
  `$GENESIS_PASS_STATE_DIR`), `tick`, `add` and `leave-out` keep it, `fix add`,
  `fix check` and `fix dismiss` prove each finding red then green, and the steps
  run in order (started, read, fixed, `review` and `step reviewed`, `verify`,
  `finish`); `finish` refuses `PASS_STEPS_MISSING` until every step holds, then
  records the pass as `passes done <pass> --commit` does and starts the next
  item of `pass queue`. Every command takes `--json`, exits 2 on a refusal and
  changes nothing then; a host may set `GENESIS_PASS_COMMAND` for its own
  command. It is additive: nothing changes for an existing host until it
  switches, and `passes done` still records by hand. Its `run.json` is schema
  `genesis.pass.v1` (`genesis.pass-run.v1` stays the run log's status), a
  run since a commit other than the pass's recorded one finishes unrecorded,
  and `genesis prompt --task master-pass` stays read-only: its section tells
  the agent to run `pass queue add ... --verify end` and `pass queue next`.
  See docs/passes.md.
- `PASS LEDGER`, `PASS REPORT`, the Master pass prompt and every pass skill
  name the pass's own steps instead of a host's plan: the run starts and ticks
  through `genesis pass` (or the host's `GENESIS_PASS_COMMAND`), its checklist
  is its own checklist file, its review is its reviewed step, and it records
  itself only with `pass finish`; the Master pass queues its passes, and the UI
  masterclass pass runs as its own run rather than one plan. Projects pick the
  skills up at their next `genesis skills sync` or session start.
- Engineering requirements now refuse Markdown heading lines outside fenced
  code blocks, as collaboration requirements do, and both accept a `#` line
  inside a code block: a `genesis/engineering.md` whose requirements hold such
  a heading must change (make it a bullet or bold text) before it validates.
- `genesis init` and the agent integrations sync no longer replace an OpenCode
  plugin a newer Genesis recorded writing, as session start and `skills sync`
  already did, so machines on different releases stop undoing each other.
- The root `npm test` (Verify and the Stack's Verification) also runs the
  genesis-stack catalog's tests; Publish no longer runs the suite a second time.
- An explicit `genesis parsers install <language>` replaces a damaged parser
  installation with a fresh verified copy and keeps the damaged one beside it;
  verification and first-use indexing still only report it.
- `capabilities.entryPoints` is `partial` unless the inspectors declared
  `entryPoints: 'complete'`: heuristic discovery alone no longer claims every
  entry point.
- genesis-stack: the `sqlite` piece gives the Deslop pass the same rules as
  `mysql` and `postgresql` (one persistence boundary, the integration's own
  migration lifecycle, kept migration history).
- `genesis prompt --connected-root <absolute path>` (repeatable) gives a prompt the repositories the app is built from; a Master prompt given them adds them to each pass's `prompt --task` line, so its passes cover them too.
- In a Master pass over the changes, a pass with no recorded commit of its own runs over the whole app, its whole run, and the `MASTER PASS` section says so; before, it read only the Master pass's changes and was then recorded as if it had covered the whole app.
- A logged pass-run step measures each pass's `behindBy` only on `settled`, `pass-end` and `end`, no longer on every `item-done`; `inspect run` still measures it on each read.
- Competing Stack proposals no longer make ordinary reads refuse the Stack: `check`, inspection, context and prompts keep working and report each undecided heading as the warning `STACK_SECTION_DECISION_PENDING` (check requires attention); `stack add` and `migrate` still report `STACK_SECTION_AMBIGUOUS`.
- Selection writes a Verification label two selected components use for different commands as `<component> <label>` (express and django: `express application`, `django application`); a label the project's own `## Verification` declares twice is refused with `STACK_VERIFICATION_INVALID`.
- `STACK_RESOURCE_BINDING_CHANGED` no longer asks a project that declares no resource of a component's id (such as `- Nothing.` Resources) to add one.
- `stack add` onto an existing `## Verification` keeps it the project's own and its preparation prompt lists each Verify line of the selected components the project has not adopted (such as a JSKIT database piece's `migration history`).
- A Claude session start renders the guide once: part 1 writes it with its hash
  to `.git/genesis/claude-session/<session id>.json` and the other parts slice
  it, rendering it themselves only when it does not arrive or match.
- Claude's session hooks deliver the guide in 12 parts, sized from the project
  guidance's 36,000-character cap and the host's 64 KiB bound, instead of 4;
  an overflow names the part over its bound. Projects' `.claude/settings.json`
  reads as outdated until the next skills sync or session start.
- `genesis` exits with status 143 after `SIGTERM`, even when the work it
  stopped then completes, instead of 0 or the stopped command's status.
- `parsers` and `codex install` refuse `--stack-package` and `--root-mode`,
  which they ignored; they still take `--project-root` and ignore it.
- The Codex discovery hook on Windows runs `genesis` only when PowerShell finds
  it, so a machine without Genesis starts sessions with no command-not-found
  error.
- A Claude session's parts share part 1's render even without a host session
  resolver, reading the session id from their own hook input (bounded at one
  second); before, every part without a resolver rendered the whole guide.
- A Blueprint's fenced code block may hold a `# Blueprint` line; it was refused
  as a second title.
- A `## Test locations` entry with a doubled trailing slash (`test//`), which
  matched no file, is refused.
- genesis-stack: Django's proposed parallel Verification drops `--keepdb`, which
  kept stale per-worker database copies after a new migration.
- `inspect changes --pass review` leaves a removed declared test file out of
  `deleted`, as it does present ones; it matched only test files still on disk.
- `break run`'s copy of the tree makes each ignored folder (such as `dist/`) a
  real folder of links, so Git in the copy no longer lists it as new work.
- The project Codex hooks' Windows commands run `genesis` only when PowerShell
  finds it, like the plugin's hook, so a machine without Genesis starts
  sessions and prompts without a command-not-found error.
- genesis-stack: `python` and `php` size pytest-xdist and paratest workers
  from the machine's test budget instead of one per CPU; `java` says JUnit runs
  in parallel only with a concurrent execution mode as well; `laravel`'s
  Guidance quotes the migrate command as its setup and deployment run it.
- A template source's `git fetch` into Genesis's scratch repository no longer
  starts Git's detached background maintenance, which could still be writing
  there while Genesis removed the folder.
- `passes done` and `inspect run` word a single pass or commit in the singular
  ("it keeps its entry", "behind 1 commit"); a Verification argument holding a
  NUL byte is refused with its own message, no longer the executable's.

## 1.10.69

Fixes from a Review pass that read all of Genesis, each with a test that failed
first:

- `check`, `stack add` and `stack list` follow `--root-mode` like every other
  project command; `stack add` from a subfolder no longer writes a stray Stack.
- `--help`, `-h` and `--json` read only the arguments before `--`, so
  `break run … -- cmd -h` runs the command; options a command would ignore are
  refused, and the help names every option.
- The OpenCode adapter reports a hook it had to stop as a timeout instead of an
  empty success, and runs the project's own Genesis when `genesis` is not on
  PATH. Projects' generated OpenCode adapters show as outdated until refreshed.
- `passes done master-pass --at <commit>` records every pass at that commit;
  a pass the run logged as skipped no longer blocks recording the Master pass;
  only the run named for the passes being recorded is read.
- A run since a commit is recognised by any hash of that commit; `inspect
  changes` reads names Git quotes or tabs, and lists only removed own source.
- `break run` never breaks a file through a link into the working tree, and
  copies the tree in batches.
- `shots changed` and `shots handover` no longer walk the whole history or fold
  the whole run status; recording a Master pass and logging a step look up each
  distinct commit once (24 Git processes to 4 or 6).
- Indexing no longer caches call sites of a file whose parse failed or whose
  parser was missing, prepares no shell parser for an extensionless non-shell
  executable, and refuses invalid call-web and architecture documents.
- Stack refusals name the file, line and text; `verify` hashes the code it
  checked; the review's run over changes lists ranges with `--pass review`.
- An unknown prompt asset, including one named after an Object property, is
  refused by name.
- Guidance, Stack pieces, Program and documentation corrected where they
  contradicted the code or each other.

## 1.10.68

- Passes keep a ledger of what they read instead of a `Deep run:` checklist with
  `Files:` parts: the prompt's `PASS LEDGER` section (was `DEEP RUN`,
  `prompts/pass-ledger.txt`, was `pass-deep.txt`) says what a pass reads, what
  counts as read and that a tick is never undone. Where the host provides
  ledger commands the pass starts with them and the host ticks reads from its
  own records; otherwise the pass keeps the ledger in its checklist file,
  opening with `Request: <request>`, which `inspect run` reads as
  `checklist.request` (files with a `Deep run:` line still read). Findings are
  ordinary fix items, and the checklist never lists files. The skills' `## Deep
  run` sections are `## Pass ledger`.
- `inspect passes` no longer sizes the whole app: whole runs have no `files`,
  `lines` or size in their label, so a listing reads no source file and costs
  the same on a 6,000-file repository as on a small one. The Master pass's run
  since its last one is still sized, by the files its changes touch.

## 1.10.67

- The Master pass has no catch-ups: once a pass is done and recorded, the next
  pass starts. Running the Master pass again later is how earlier passes see
  newer code, and its run over the changes now gives each pass its own request,
  since the commit that pass was recorded at. The run log refuses
  `catch-up-start`, `catch-up-end` and runs of kind `catch-up`; the status has
  no `catchUps`, `round` or `catching-up`, and runs logged before still read.
  The ledger's `## Steps` section has four steps, without `Catch-ups`.
- A host's session guidance may be up to 64 KiB (was 48 KiB).

## 1.10.66

- `pass-end` ends the pass's open run of the kind it names (full, since or
  catch-up) and is refused, naming the open runs, when there is none: it ended
  the latest run whatever its kind, so a full run's end landed on the catch-up
  run open beside it. `settled` ends every run of the pass still open.
- A Master pass's catch-up runs the earlier passes again over other passes'
  changes, never a pass over its own: the skill and the `MASTER PASS` section
  said "the one just finished included", which sent a pass back over its own
  fixes. A pass settles at the commit its run ended on, its own fixes included,
  which its run's one review of its diffs checks; `catch-up-start` is refused
  for a pass that has not settled or has only its own fixes since its
  seen-through commit.
- `break run` makes its break in a temporary copy of the working tree of its
  own (a worktree of HEAD with the tree's files as they are, uncommitted and
  untracked work included, and its ignored ones linked, a workspace package in
  `node_modules` linked to the copy's), runs the command there and deletes the
  copy whatever happens: it applied the break in the shared working tree, where
  other helpers read and tested broken code. It takes several breaks at once as
  one JSON array; `PASS REPORT` tells passes never to break the working tree.
- Inside a Master pass no pass starts a whole run of the suite, or of one of
  its parts, of its own accord, the Test pass's measurement before and after
  its work and its run with outbound network refused included: the person
  decides when a whole run happens (when they ask, or when the host runs one,
  such as after a plan). Each pass's checkpoint still runs lint and the tests
  covering its changes; a Test pass item whose evidence is a whole run is
  marked `[~]`, naming that run, and never stops the Master pass. A Test or
  Speed pass run on its own keeps its measurement rules.
- A pass no longer reads again the files its own commits change: one review
  of every change since the commit it started from, diff by diff, checks them
  (the host's, such as a plan's Review and Deslop, or else the run's own before
  its final tests). Only a change from outside the run, one after that review
  or one not committed means a file is read again. `DEEP RUN` said a file
  changed after it was read is read again, which sent a Master pass's readers
  back over its own fixes round after round.

## 1.10.65

- The speed pass runs before the quality pass in a Master pass, so the passes
  that take screenshots sit together and run back to back as one group, with
  one catch-up round after it.
- Passes that take screenshots (quality, user experience, visual identity, UI
  masterclass, UI) say so in `inspect passes` (`screenshots`), shoot one
  shared set (390, 768 and 1280 pixels, light and dark) and carry one shared
  `SCREENSHOTS` section.
- `genesis shots`: `screens` keeps the app's screen list, `take` retakes every
  screen with the project's camera, `changed` lists only screenshots whose
  image changed since the previous commit, `viewed` records each one opened,
  `handover` refuses until every changed one was opened and the Master ledger
  is current, and `prune` deletes by owner (`--stale`, `--pass`, `--all`).
- `--project-root` with a relative path is resolved from the current folder.

## 1.10.64

- `inspect run` gives each checklist its `Deep run:` request (`checklist.request`),
  so a host can tell a catch-up's checklist from the previous round's, whose
  ticks the file still holds until the next run rewrites it.

## 1.10.63

- Requests no longer say "deeply": a pass's whole run is its pass request
  (`Review the whole app.`), and its run over the changes is `<Pass>: the
  changes since commit <commit>, judged against the whole app.` Requests with
  "deeply" are still read the same.
- A run since any commit in the history is the full run (checklist, ranges, every
  changed range read), so a Master pass's catch-up since a pass's seen-through
  commit gets one; only a run since the pass's own recorded commit records it.
- The Master ledger keeps a `## Steps` section for the running pass, in one
  exact shape a host can show ("Step 2 of 5").

## 1.10.62

- Files a run's own commits add to the listing are its own work, not new parts,
  and whether a run covers the whole app is decided once, when its checklist
  is written.
- `inspect changes` lists a new file that is not yet committed, whole, so a run
  over the changes reads it; before, `git diff` left such files out.

## 1.10.61

- A run since a commit works its changed ranges out again right before reading
  each part, instead of rewriting its checklist after its own commits, so a
  running pass keeps the checklist it has and never reads a range that moved.

## 1.10.60

- A run since a commit lists its changed ranges again after its own commits
  move lines, and rewrites the parts it has not read yet to the new ranges, so
  it never reads a range that its own fix shifted.

## 1.10.59

- The catch-ups of a round run one after another, each starting once the one
  before it has committed and listing its changed ranges then, so no catch-up
  reads line ranges that another one moves while it reads.

## 1.10.58

- The package ships `docs/passes.md` and the docs it links to, and a test fails
  whenever a skill, prompt or doc names a doc the package doesn't ship.
- `docs/passes.md` explains in plain words when a pass reads the whole app and
  when only the changes since its last run, and when to use each.
- A running pass can report how many checklist items it has as soon as its
  checklist exists (`itemsTotal` on `pass-start`, or the new `items-total`
  event), so a status page shows "3 of 12" instead of "3 of ?".
- The run status shows an open catch-up round with each pass's state (waiting,
  running, done), every run going on at once, and one plain line saying where
  the run stands, so parallel catch-ups no longer read as the wrong pass.
- The status says which passes have finished their own run and which have seen
  the code as it is now, and measures "behind" against the current code each
  time it is read.
- `genesis break` makes deliberate breaks safely: one exact swap, one pass at a
  time, a register of every applied break, and a revert that never restores a
  whole file and still happens when the command fails or is stopped.
- Every pass makes deliberate breaks through `genesis break`, and checks for
  leftover breaks before any commit, at the start of a run and when resuming.
- A resumed Master pass first reverts leftover breaks, sorts out uncommitted
  changes, rebuilds its overview and logs items ticked but not logged.
- Each catch-up reads the changes from the moment it starts, so commits made
  earlier in the same round are included.
- A rerun's checklist has a stated file when the host keeps no plan, and every
  helper writes its final report to a file in the pass folder, so no coordinator
  waits for a message its tool never delivers.
