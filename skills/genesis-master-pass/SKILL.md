---
name: genesis-master-pass
description: Run the project's passes one after another, through an explicitly requested Master pass over the whole app or the changes since its last completed run, every pass or the ones named, each as that pass's own run, committed with lint and the tests covering its changes passing in one run before the next starts and one whole-suite run at the end only with the person's OK, with a ledger that lets an interrupted Master pass continue and one combined report. Use when asked for a Master pass, to run every pass, or to run several passes in turn.
---

# Genesis Master pass

Run the selected passes one after another, so the software comes out of each
one committed, with lint and the tests covering its changes passing in one
run, before the next starts, and the whole suite runs once, at the end, only
with the person's OK, as the engineering approach's "Your own test loop" says.
A Master pass is explicit: never run it merely because implementation finished.

Run Genesis operations as the "Run Genesis commands" section of
`.agents/skills/genesis-project/SKILL.md` says, resolving the invocation once,
before the first one.

Follow the configured Collaboration approach for user-facing updates, including
its technical depth and response length. Report concrete progress,
findings, or blockers; do not announce that you are following guidance.

## Load the effective project instructions once

A Master pass request may arrive as a complete Genesis-generated prompt or as a
direct request such as `Master pass` or `Master pass (security, data, deslop)
the whole app.`

If the current task already contains `GENESIS CONTEXT` whose task is
`master-pass`, continue with it directly. Do not generate another prompt.

Otherwise, run the Genesis `prompt --task master-pass` operation once using the
invocation rule above. For a bare `Master pass`, pass no request argument: it
runs every pass the project offers over the whole app, except a pass that runs
only when named, such as the visual identity or the UI masterclass pass, which
a Master pass runs only when its request names it. When the user names passes, pass `Master pass (<their names>) the whole app.` with the names
separated by commas; a pass's id or title works, with or without "pass". When
the user asks for the changes since the last completed Master pass, pass that
run's request from `genesis inspect passes --json` exactly. Genesis refuses a
name it offers no pass for and names the passes it does; tell the user. Treat
the printed prompt as the instructions for this same turn and do not generate
it again.

## What the Master pass adds, and what it does not

The prompt's `MASTER PASS` section lists the passes to run, in order, each with
the exact request of its own run. Run them in that order, whatever order
they were named in: the review first, so every later pass starts from tested
work, then the Test pass, so every later pass's own checks and the final whole
run use a correct, fast suite, then security, so later passes build on the
access it fixes, the speed pass before the quality pass, so the quality pass
checks the states speed's changes create and the passes that take screenshots
sit together, and Deslop last, so it cleans up after what the others
changed. The review judges the code and the tests of what it changes, the Test
pass the suite itself, so the two no longer overlap. If you see a reason in
this project for another order, say so in the report rather than changing it.
When the request named the passes in another order, the `MASTER PASS` section
says so: tell the person the order they will run in before the first starts.

Each pass runs as that pass's own run, from its own prompt. Its `DEEP RUN`
section says how the checklist, evidence, parts, agents, commits and report
work, and its skill says what its lens adds and what it may change. Each pass
reads every file of its inventory in full, under its own lens, as its
`DEEP RUN` says; a file read for one pass is read again in full for the next,
never read once for several passes' lenses at once. Each pass's checklist is
its own, starting with that pass's own `Deep run:` line, and every helper
agent's brief carries that line word for word. The Master
pass never restates, shortens or loosens that guidance; it adds only the order,
the checkpoint between passes, the ledger, the one whole-suite question at its
end and the combined report.

## Keep the Master ledger

Before the first pass, write the Master ledger at the path the `MASTER PASS`
section names. It lives in Git's own directory, outside the project's tracked
files, so an interrupted Master pass finds it again. It is the Master pass's
own resume state, not a plan, so it stays there even when the host keeps a
plan the person sees. Record the request, the commit it starts from, and each
listed pass with its status (to do, running, questions, done or skipped),
where its checklist is (as its `DEEP RUN` says), its commits and its checklist
count, and, at the end, the whole-suite question, the person's answer and the
run's result. Update it as each pass starts and finishes.

The ledger is also the person's overview of the run, whatever tool or host
runs it. Tell them its path before the first pass starts, and keep it current
at every step, written to be read in a terminal or an editor: at its top, what
is running now and what needs the person; then each pass's state, the current
pass's progress (items done of its checklist), every decision made, and the
open questions.

Keep a `## Steps` section in the ledger for the pass that runs now, or the
pass a catch-up round follows, exactly in this shape:

```text
## Steps

Pass: <pass id>
- [x] Read every part: <done> of <total> parts
- [~] Fix and prove: <done> of <total> findings
- [ ] Checkpoint: <done> of 1 run
- [ ] Catch-ups: <done> of <total> catch-ups
- [ ] Record: <done> of 1 step
```

Every pass has these five steps, in this order. `<done>` and `<total>` are
whole numbers; a total grows as work is found and never drops below its done.
The current step is the first whose done is below its total; when none is,
every step is done. Mark a step `[x]` when its done equals its total, the
current step `[~]`, and later steps `[ ]`; the numbers decide, the marks only
show them. Rewrite the section when the pass starts (its first step's total
from its checklist's parts), as each step starts and ends, and whenever a done
or total changes; it ends at the next heading.

Everything the Master pass writes and reads again lives in the ledger's folder
(`git rev-parse --git-path genesis/passes/master-pass`), and each pass's files
in that pass's own folder: helper agents' briefs and output, the locks between
agents, scripts, drafts, logs and copies of files. Every helper agent's brief
names its folder. Never `/tmp`, `$TMPDIR` or any other folder: a restart can
wipe them and other work shares them. Only a throwaway file nothing reads
again may go in `$TMPDIR`.

Log a pass's item total (`itemsTotal` on `pass-start`, or `items-total`) as
soon as its checklist exists. Beside the ledger, log every step with the Genesis `passes log master-pass
'<event JSON>'` operation: `start` (the request, the commit the run starts
from, the passes in order and each one's recorded commit), `pass-start` and
`pass-end` for each run (full, since or catch-up), naming the kind of the run
it ends, `item-done`, `finding`,
each `fix` commit with its files, `settled` with the commit the pass has seen
through, `catch-up-start` and `catch-up-end`, `bounce`, `question` and
`answer`, `skipped`, `whole-suite` and `end`. Genesis keeps the run's status
from those events, in the same folder as the ledger, which a host may show;
the Master pass never relies on a host or builds a page of its own;
`docs/passes.md` describes every event and the status, and its section "Whole
app or only the changes" explains the two kinds of run in plain words. When the Master pass
is recorded, each pass counts from its own seen-through commit, and a pass
that never settled keeps its old entry.
A pass is done in the ledger once its work is committed
and its run of lint and its tests passes; no pass needs a whole run of its own.

When a ledger for the same request is already there and not finished, continue
from it: passes marked done stay done, a pass marked running or questions
continues its own checklist from its first unticked item, and once every pass
is done or skipped it continues at the whole-suite question. Any other ledger
is replaced.

## Resume

When the ledger shows an interrupted Master pass, check the tree before
anything runs:

1. Run the Genesis `break status` operation and revert every break still applied.
2. List the uncommitted changes (`git status --short`) and attribute each to its
   pass from the pass folders' notes: commit or revert what clearly belongs to
   a pass, and ask the person about the rest.
3. Rebuild the ledger's overview: what runs now and what needs the person.
4. Log `item-done` for every checklist item ticked but never logged.

## Run each pass

For each listed pass, in order:

1. Mark it running in the ledger.
2. Generate its prompt with the Genesis `prompt` operation and the exact
   request listed for it, for example `prompt --task security-pass "Security
   pass the whole app."`, and follow that prompt in full as this pass's
   instructions, except where it would run the whole suite: inside a Master
   pass no pass starts a whole run of the suite, or of one of its parts, of its
   own accord, not even the Test pass's measurement before and after its work
   or its run with outbound network refused. It runs focused checks and leaves
   its whole-suite question to the end of the Master pass. The person decides
   when a whole run happens: when they ask for one, or when the host runs one
   itself, such as a setting that runs the full suite after a plan. A Test
   pass item whose evidence is such a run is marked `[~]`, naming the run it
   waits for, and listed in the combined report beside the whole-suite
   question; it never stops the Master pass.
   It works as the engineering approach's "Your own test
   loop" says: it fixes in groups, runs the narrow files that cover each group
   once, and leaves the full run to the Master pass's end.
3. Where the host can run several agents, the pass gives its parts to them as
   its `DEEP RUN` says, as many as the host's test budget and limits allow, and
   you coordinate them. The passes themselves run one after another, never at
   the same time, because each one starts from the tree the last one committed.
4. Checkpoint before the next pass starts: every change of this pass is
   committed, in small commits of one checklist item or concern each with
   messages that say what changed and why; nothing is left uncommitted; and
   lint and the tests covering this pass's changes pass on the committed tree,
   in one run, as the engineering approach's "Your own test loop" says after
   each pass (after a Data pass, the database tests too). Record its commits
   and checklist count in the ledger and mark it done.
5. Catch up. Every earlier pass of this Master pass whose seen-through
   commit is behind HEAD runs again over the changes since that commit: its
   prompt with the request of its own run since a commit, naming that commit,
   and its checklist of the changed ranges `inspect changes` lists. A
   catch-up never runs a pass over its own changes: each pass settles at the
   commit its run ended on, its own fixes included, and its run's one review
   of its diffs checks them, as its `DEEP RUN` says. So the pass just finished
   runs again only in a later round, over what the earlier passes' catch-ups
   committed, and Genesis refuses a `catch-up-start` naming a pass that has
   only its own fixes to catch up on. The catch-ups of a round run one after another,
   never at the same time: each starts only once the one before it has
   committed, and computes its ranges when it starts, from HEAD at that moment
   (`inspect changes --since <its seen-through commit>`), so commits made by
   earlier catch-ups in the same round belong to the later catch-ups of that
   round and nothing moves under a catch-up while it reads. Log `catch-up-start`, each pass's run, and
   `catch-up-end` with whether the round changed code. Repeat while a round
   changes code, at most 3 rounds after each pass. When the third round still
   changes code, two passes are undoing each other: log `bounce`, stop and ask
   the person, naming both passes, the files and the lines, and go on only
   once they answer. Then the next pass starts.

Passes that take screenshots and sit next to each other in the order run as
one group: back to back, with no catch-up round between them, and one catch-up
round after the last of them, by the same rules. The `MASTER PASS` section
names each group. No run of the Master pass, catch-up runs included, deletes
screenshots of the current commit, so the next run starts from them; each run
hands over only once `shots handover` passes.

Each pass ends as its `PASS REPORT` says: finished, or with questions for the
person. A pass with questions, including a blocker such as failing checks it
cannot fix, stops the Master pass there: mark it questions in the ledger,
report its questions, and do not start the next pass. Once they are answered,
it continues from its checklist and finishes before the next pass starts. When
the person said to pick the recommendation, each pass picks it, records the
choice and finishes, and the Master pass goes on.

Skip a pass that does not apply to this software, such as the UI or identity
pass where the software has no screens, and write the reason in the ledger and
the report. Never skip, shorten or lighten a pass because it is long, hard or
slow: a slow check is a defect to fix first, as the engineering approach says.

## Report

Before the report, delete every screenshot with the Genesis `shots prune --all`
operation. Once every listed pass is done or skipped, ask the person about one whole-suite
run on the committed tree, as `PASS REPORT` says, and note the question and the
answer in the ledger. Neither the Master pass nor its passes record themselves:
it ends with its report, and it is finished only when the person, or the host on
their behalf, declares it finished, which records the Master pass and each pass
it ran.

End with one combined report. Open with the ending reached (finished, or the
questions of the pass where it stopped), the passes run and skipped, and how the
work was split across agents (or that it ran as one agent). Then, for each pass
in order: its checklist count and how many ticks rest on each kind of evidence,
what changed, its commits, its unticked items and the choices it made for the
person.
A pass that changes behaviour on purpose, such as the security, data or
quality pass, states plainly what now behaves differently; a pass that keeps
behaviour, such as Deslop, states that behaviour is unchanged and how that was
proven. For a run since the last Master pass, say which files each pass read in
full and which it only searched against the whole app. Close with the
whole-suite run on the committed tree, or the person's choice to finish without
it, then one "Outside this scope" list for every pass. End it with one line: how
many test runs the Master pass made across every pass, their total time and its
longest single run.
