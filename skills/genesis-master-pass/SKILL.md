---
name: genesis-master-pass
description: Run the project's passes one after another, through an explicitly requested Master pass over the whole app or the changes since its last completed run, every pass or the ones named, each as that pass's own run, committed with lint and the tests covering its changes passing before the next starts and one whole-suite run at the end only with the person's OK, and one combined report. Use when asked for a Master pass, to run every pass, or to run several passes in turn.
---

# Genesis Master pass

Run the selected passes one after another, each as its own run. Run it only
when asked.

Run Genesis operations as the "Run Genesis commands" section of
`.agents/skills/genesis-project/SKILL.md` says.
Follow the configured Collaboration approach for user-facing updates.

## Start

If the task already holds `GENESIS CONTEXT` whose task is `master-pass`,
follow it. Otherwise run the Genesis `prompt --task master-pass` operation
once, and follow the printed prompt in this same turn:

- A bare `Master pass`: no request. It runs every pass over the whole app,
  except those that run only when named (the identity and UI masterclass
  passes).
- Named passes: `Master pass (<names>) the whole app.`, the names separated by
  commas; a pass's id or title works, with or without "pass".
- The changes since the last completed Master pass: that run's request from
  `genesis inspect passes --json` exactly. For named passes over those changes,
  pass that run's `selectedRequest` with `{passes}` replaced by their names,
  separated by commas.

Genesis refuses a name it has no pass for and lists the ones it has; tell the
user.

## Run the queue

The `MASTER PASS` section lists the passes in the order they run. When the
request named them in another order, tell the person the order before the
first starts.

Queue them with the Genesis `pass queue add <passes> (--whole | --since-last)
--verify end` operation, then start the first with `pass queue next`. Each
pass's `pass finish` starts the next. `pass queue` shows each pass's state;
`pass status` shows the running pass's step. Under a host, the host
runs the queue, the steps and the checks: never run them yourself.

Each pass follows its own prompt and skill in full, and reads every file of
its ledger again under its own lens. The passes run one at a time, each from
the tree the last one committed.

Inside a Master pass no pass runs the whole suite on its own, not even the Test
pass's measurement: each runs lint and the tests covering its changes. The
whole Verification runs once, at the end, with the person's OK.

## Stops and skips

- A pass with questions for the person stops the Master pass there until they
  answer; when the person said to pick the recommendation, the pass picks it,
  records the choice and goes on.
- When a pass would undo, in the same lines, what an earlier pass of this run
  changed, stop and ask the person.
- Leave out a pass that does not apply, such as the UI pass for software with
  no screens, by not queueing it, and say why in the report. Never leave out
  or shorten a pass because it is long or slow.
- No pass deletes screenshots of the current commit; at the end, delete them
  all with the Genesis `shots prune --all` operation.

## Report

One combined report: the ending reached (finished, or the questions where it
stopped), the passes run and left out, and how the work was split across
agents. Then, for each pass in order: what changed, its commits, its findings
fixed and not fixed, and the choices it made for the person. A pass that
changes behaviour on purpose says plainly what now behaves differently; one
that keeps behaviour, such as Deslop, says so. Close with the final whole run,
or the person's choice to finish without it, and one "Outside this scope"
list.
