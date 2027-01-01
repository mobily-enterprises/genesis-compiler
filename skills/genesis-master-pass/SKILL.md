---
name: genesis-master-pass
description: Run the project's passes one after another, through an explicitly requested Master pass over the whole app or the changes since its last completed run, every pass or the ones named, each as that pass's own run, each finished after its review once lint and the tests covering its changes pass, and one combined report. Use when asked for a Master pass, to run every pass, or to run several passes in turn.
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
- The changes since the last completed Master pass: either request above, then
  queue the passes with the Genesis `pass queue add <passes> --since-last`
  operation, then start the first with `pass queue next`. Each pass finds where
  it last finished itself, or runs over the whole app when it never has.

Genesis refuses a name it has no pass for and lists the ones it has: run the
request again without that name, and list it under "Decisions taken".

## Run the queue

The `MASTER PASS` section lists the passes in the order they run. When the
request named them in another order, run them in this one and list the order
used under "Decisions taken".

Queue them with the Genesis `pass queue add <passes> (--whole | --since-last)`
operation, then start the first with `pass queue next`. Each
pass's `pass finish` starts the next. `pass queue` shows each pass's state;
`pass status` shows the running pass's step and ends with what waits for the
person; report the state only from these. Under a host, the host
runs the queue, the steps and the checks: never run them yourself.

Each pass follows its own prompt and skill in full, and reads every file of
its ledger again under its own lens. Each pass fixes its fix-now findings and
lists its leftovers, as `PASS LEDGER` says. The passes run one at a time, each from
the tree the last one committed.

After its review, each pass runs lint and the tests covering its changes, then
finishes. No pass runs, offers or asks about the whole suite, not even the
Test pass's measurement: the whole Verification runs only when the person
asks, through the Genesis `pass verify` operation.

## Decisions and skips

- Never stop to ask. At each choice, take the recommended option, list it
  under "Decisions taken", and go on; the person can overrule it afterwards.
  What only the person can do (a secret, a payment, an action on their own
  computer) goes in `later.md`, in the one line form `PASS REPORT` gives, and holds
  nothing up.
- When a pass would undo, in the same lines, what an earlier pass of this run
  changed, keep the earlier pass's change and list it under "Decisions taken".
- Leave out a pass that does not apply, such as the UI pass for software with
  no screens, by not queueing it, and say why in the report. Never leave out
  or shorten a pass because it is long or slow.
- No pass deletes screenshots of the current commit; at the end, delete them
  all with the Genesis `shots prune --all` operation.

## Report

One combined report: the passes run and left out, and how the work was split
across agents. Then, for each pass in order: what changed, its commits, its
findings fixed and not fixed, and its decisions taken. A pass that changes
behaviour on purpose says plainly what now behaves differently; one that keeps
behaviour, such as Deslop, says so. Say for each pass whether the whole Verification ran ("verified at <commit>")
or "focused tests only". Close with everything
in `later.md`, and one "Outside this scope" list; it ends with "Decisions taken" and
"Later", each pass's `later.md` lines.