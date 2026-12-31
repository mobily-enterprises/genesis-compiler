# Run a pass

Runs one pass as its own procedure with Genesis alone, any agent and plain Git:
read, fix, review, save. One state per run, four steps in a
fixed order, a finish that records the pass only once every step holds, and a
queue that runs passes one after another.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
- Main: `src/index/pass-state.js`
- `src/index/pass-start.js`
- `src/index/pass-files.js`
- `src/index/pass-findings.js`
- `src/index/pass-steps.js`
- `src/index/pass-verify.js`
- `src/index/pass-finish.js`
- `src/index/pass-queue.js`
- `src/index/pass-record.js`
- `src/index/migration.js`
- `prompts/pass-review.txt`

## Public contract

`genesis pass <operation>` and the library functions of the same operations
(`startPass`, `passStatus`, `tickPassFiles`, `setPassFiles`, `recordPassFinding`,
`writePassStep`, `verifyPass`, `passReviewPrompt`, `finishPass`, `abandonPass`,
`passQueueAdd`, `passQueue`, `passQueueNext`, `passQueueClear`) each take
`{ projectRoot, rootMode, stateDir }` and answer one JSON object. State lives
in `--state-dir`, else `GENESIS_PASS_STATE_DIR`, else `genesis/passes` in Git's
own directory: `<pass>/run/` (run.json `genesis.pass.v2`, ledger.tsv,
ticks.tsv, findings.jsonl, steps.jsonl), `<pass>/done/<runId>/` and
`queue.json` (`genesis.pass-queue.v1`). `passStatus` answers `{ run, step,
steps, ledger, findings, head, tree, queue, command }` (or `{ run: null, queue,
command }`); the CLI's text ends with `Waiting for you: none` or the waiting
files. A refusal changes nothing and exits 2
with `{ ok: false, code, message }`. State files are read and appended only as
regular files, never through a link or FIFO; a `run.json` whose `pass` is not
its folder or whose `runId` is not `<pass>-<UTC time>` is refused with
`PASS_STATE_INVALID`, and `start` refuses a pass folder that is a link.

The steps are started, read, reviewed and finished. Each is derived from the
state whenever it is read, never trusted from its marker alone: read holds
while every ledger path is ticked or left out and none waits for a person;
reviewed while it reviewed through HEAD. Each needs the one before.
`verified` is no step: `pass verify` (or a host's `pass step verified --head
--tree --exit 0 --ref --by host:<name>`) runs the whole Verification only when
the person asks, needs the review to hold, and holds while it passed on HEAD
with the code's current hash; `pass status` shows `verified: true|false`.

A finding is a record: `pass finding "<summary>" --commit <sha>` (a commit in
HEAD's history made since the run started) or `--reason "<why not fixed>"`
(`recordPassFinding({ ...at, pass, summary, commit, reason })`), exactly one
of them, stored as `{ n, summary, state: "fixed", commit }` or
`{ n, summary, state: "not-fixed", reason }`, numbered by their order in the
file. `pass review` prints the Review
and Deslop prompts over the run's whole diff (start commit..HEAD), whose
`PASS REVIEW` section (`prompts/pass-review.txt`, rendered by
`src/index/pass-verify.js`) is the honesty check: every changed test read, a weakened
assertion, a deleted or skipped test or check and a behaviour fix with no
failing test refused, each finding checked against its commit.

`finish` refuses `PASS_STEPS_MISSING` until read and reviewed hold on HEAD and
the tree is clean, at any size, never needing `verified`; it then records the
pass, its own run only (whole, or since its recorded commit), at its done
commit, HEAD, as `{ commit, lastRun, verified }` (`verified` the done commit
when the whole Verification held on it, else `null`), in a commit of its own
(`Pass finished: <title> at <short> (focused tests only)` or `(verified at
<short>)`), moves the run to `done/` (a run started
in the same second as one already there gets a numbered folder), marks its
queue item and starts the next one, answering `doneCommit`, `recordCommit`,
`recordedAt`, `recorded` and `next`. When every queued pass finished and was
recorded, each by its own finish, it records the Master pass entry
`{ commit, lastRun, passes }` at the last pass's done commit. A queue never
verifies. Before writing anything, `finish` refuses `PASS_WORK_UNLANDED`, with
`details.unlanded` (`{ ref, commits }`, at most 20), while a local branch or a
detached worktree HEAD holds commits since the run's `startedAt` that HEAD
lacks.
`start` refuses `PASS_RUN_OPEN`, `PASS_UNKNOWN`, `PASS_NO_RECORD`,
`PASS_COMMIT_INVALID`, `PASS_SCOPE_INVALID` and `PASS_DIRTY`; `queue add`
takes `[--request "<text>"]`. Under `GENESIS_PASS_HOST` the agent runs
only `tick`, `add`, `leave-out` and `finding`; prompts and refusals name
`genesis pass`, or the command a host gives in `GENESIS_PASS_COMMAND`.

A run stored as `genesis.pass.v1` is converted once when first read and
rewritten as `genesis.pass.v2`. A record entry without a commit is refused
with `PASS_RECORD_INVALID`. `pass finish` records `base`, the run's start commit,
beside `commit`, so a Review since a commit (`inspectProjectChanges` with
`pass: 'review'`, in `src/index/changes.js`) leaves out the lines last changed
by a commit of a pass run's `base..commit`, resolving both as a Save rewrites
them.
