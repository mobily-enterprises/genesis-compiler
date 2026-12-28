# Run a pass

Runs one pass as its own procedure with Genesis alone, any agent and plain Git:
read, fix, review, one final test run, save. One state per run, five steps in a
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

The steps are started, read, reviewed, verified and finished. Each is derived
from the state whenever it is read, never trusted from its marker alone: read
holds while every ledger path is ticked or left out and none waits for a
person; reviewed while it reviewed through HEAD; verified while it passed on
HEAD with the code's current hash (or, in a `verify: end` queue, a checkpoint
at HEAD for every pass but the last). Each needs the one before.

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

`finish` refuses `PASS_STEPS_MISSING` until all steps hold and the tree is
clean, at any size; it then records the pass, its own run only (whole, or since
its recorded commit), at its done commit, HEAD, in a commit of its own
(`Pass finished: <title> at <short>`), moves the run to `done/` (a run started
in the same second as one already there gets a numbered folder), marks its
queue item and starts the next one, answering `doneCommit`, `recordCommit`,
`recordedAt`, `recorded` and `next`. At the end of a `verify: end` queue it
records only the Master pass entry, at the last pass's done commit, and only
when every queued pass finished and was recorded, each by its own finish.
`start` refuses `PASS_RUN_OPEN`, `PASS_UNKNOWN`, `PASS_NO_RECORD`,
`PASS_COMMIT_INVALID`, `PASS_SCOPE_INVALID` and `PASS_DIRTY`; `queue add`
takes `[--request "<text>"]`. Under `GENESIS_PASS_HOST` the agent runs
only `tick`, `add`, `leave-out` and `finding`; prompts and refusals name
`genesis pass`, or the command a host gives in `GENESIS_PASS_COMMAND`.

A run stored as `genesis.pass.v1` is converted once when first read and
rewritten as `genesis.pass.v2`. Every reader refuses an unconverted older
record (`genesis/passes-added.json` present, or an entry with no commit) with
`PASS_RECORD_CONVERSION_REQUIRED`, asking to run `genesis migrate` once.
`convertPassRecord()` converts it, from `genesis migrate` and whenever a record
is written: it merges
`genesis/passes-added.json` into `genesis/passes.json`, deletes it, and gives
an entry with no commit the commit that carries it, or drops it when none does.
