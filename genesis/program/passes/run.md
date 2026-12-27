# Run a pass

Runs one pass as its own procedure with Genesis alone, any agent and plain Git:
one state per run, six steps in a fixed order, a finish that records the pass
only once every step holds, and a queue that runs passes one after another.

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

## Public contract

`genesis pass <operation>` and the library functions of the same operations
(`startPass`, `passStatus`, `tickPassFiles`, `setPassFiles`, `addPassFinding`,
`checkPassFinding`, `dismissPassFinding`, `writePassStep`, `verifyPass`,
`passReviewPrompt`, `finishPass`, `abandonPass`, `passQueueAdd`, `passQueue`,
`passQueueNext`, `passQueueClear`) each take `{ projectRoot, rootMode, stateDir }`
and answer one JSON object. State lives in `--state-dir`, else
`GENESIS_PASS_STATE_DIR`, else `genesis/passes` in Git's own directory:
`<pass>/run/` (run.json `genesis.pass.v1`, ledger.tsv, ticks.tsv,
findings.jsonl, steps.jsonl), `<pass>/done/<runId>/` and `queue.json`
(`genesis.pass-queue.v1`). A refusal changes nothing and exits 2 with
`{ ok: false, code, message }`. State files are read and appended only as
regular files, never through a link or FIFO; a `run.json` whose `pass` is not
its folder or whose `runId` is not `<pass>-<UTC time>` is refused with
`PASS_STATE_INVALID`, and `start` refuses a pass folder that is a link.

The steps are started, read, fixed, reviewed, verified and finished. Each is
derived from the state whenever it is read, never trusted from its marker alone:
read holds while every ledger path is ticked or left out and none waits for a
person; fixed while no finding is open; reviewed while it reviewed through HEAD;
verified while it passed on HEAD with the code's current hash (or, in a
`verify: end` queue, a checkpoint at HEAD for every pass but the last). Each
needs the one before. `finish` refuses `PASS_STEPS_MISSING` until all hold, no
break is applied and the tree is clean, at any size; it then records the pass
as `passes done <pass> --at <HEAD> --commit` does, its entry naming the done
commit the pass was verified on, but only for the pass's own run (whole, or
since its recorded commit), moves the run to `done/` (a run started in the same
second as one already there gets a numbered folder), marks its queue item with
its done and record commits and starts the next one. A `verify: end` queue
whose every pass finished also records the Master pass, each pass at its done
commit.

A fix check proves a finding red then green: the test fails in a copy of the
fix commit's parent with the commit's test files laid on, and passes at the
commit; a host may give its own exit statuses instead. Prompts and refusals
name `genesis pass`, or the command a host gives in `GENESIS_PASS_COMMAND`.
