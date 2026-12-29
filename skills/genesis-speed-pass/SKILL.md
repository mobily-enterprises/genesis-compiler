---
name: genesis-speed-pass
description: Make software take the time its work needs through an explicitly requested speed pass over the whole app, a named section, or the agent's own changes, covering client speed (first load, navigation, requests and the main thread) and server speed (latency at realistic sizes, startup, hot paths and work that runs without use), each wait measured before and after, its cause fixed, and nothing weakened to get there; the test suite's speed belongs to the test pass. Use when asked for a speed pass, when pages, saves, commands or startup are slow, or to find where the time goes.
---

# Genesis speed pass

Make the software take the time its work needs, and show each gain by measuring
the same wait before and after. Run it only when asked.

Run Genesis operations as the "Run Genesis commands" section of
`.agents/skills/genesis-project/SKILL.md` says.
Follow the configured Collaboration approach for user-facing updates.

## Start

If the task already holds `GENESIS CONTEXT` whose task is `speed-pass`, follow
it. Otherwise run the Genesis `prompt --task speed-pass` operation once: with
no request for a bare `Speed pass`, `Speed pass the whole app.` for the whole
app, or the user's exact request for a section, commits or their own changes.
Follow the printed prompt in this same turn.

The scope is the one `PASS RUN` states. Without that section: the whole app by
default (every screen and command people open, their main actions, and every
route, job and process), a named section (its screens and server paths), or
your own changes or named commits (what they create or change, and what they
made slower). When it is unclear, take the likeliest reading. Keep unrelated
uncommitted work and the index as they are.

The test suite's time is not this pass's: the Test pass owns it
(`.agents/skills/genesis-test-pass/SKILL.md`), starting from one whole run of
the suite, read for where its time goes. A slow suite goes under "Outside this
scope", naming the Test pass.

Work through the scope as `PASS LEDGER` says; it holds the whole procedure.
With a `PASS RUN` section, commit as you go and record each fix as a finding;
without one, leave the changes uncommitted for review.

Never stop to ask: `PASS REPORT` says what to do instead. Report the pass's
state only from the Genesis `pass status` operation.

## Measure first

Read the engineering approach and the "Work that repeats or lingers", "The
wait a person sees", "Screens in use" and "Data: loading a dataset" sections of
`.agents/skills/genesis-project/references/sanity-checks.md`.

Then list where people wait: the first screen and each navigation, the main
actions from click to result, the main routes, commands and jobs, startup, and
work that runs while nobody asks. Measure each wait before changing anything;
guesses about where time goes are usually wrong.

- **Measure what people meet:** a production build, realistic data sizes, and
  cold as well as warm where it matters.
- **Record how each number was taken** (machine and load, build, data size,
  cold or warm), take it more than once, and measure after the same way.
- **Prefer counts** (requests, queries, bytes, processes, renders) over clock
  times where they answer the question. Split each time into its parts before
  choosing a fix.

Apply the areas below that fit the software, and say which do not apply and
why: a library has no screens, and a game measures frame times and level loads
more than requests.

## Client speed

Measure what the first screen loads (sizes and what pulls each chunk in), the
network waterfall, requests per screen and action (duplicates, one per item,
polling, oversized answers), and the main thread (long tasks, re-renders,
off-screen work, frame times).

- **Load what the screen needs.** Split code into chunks loaded with the
  screens that use it; the first screen loads only what every screen needs.
- **Batch requests, and drop duplicates.** One request for related records, one
  shared read for the same data, independent requests started together.
- **Drop needless polling.** Listen for the event where there is one; a poll
  that stays runs only while visible, as rarely as it can.
- **Render what is visible.** Page or virtualize long lists, derive values once
  per change, and move work that blocks input.
- **Keep what does not change.** Long-cached hashed assets, images at their
  shown size, and data kept while fresh by a stated rule.

## Server speed

Measure, on test copies at realistic sizes, the main routes, commands and jobs
(first and later, split into database, outbound calls, computing, serializing
and waiting), startup, the hot paths with a profiler, outbound calls made in
series or per item, and what stays alive and working when idle.

- **Do once what does not change.** At startup, or cached with an owner and a
  rule for when it changes.
- **Nothing runs without real use.** Start a process at its first use and stop
  it when idle.
- **Run independent work together, within a bound**, and batch calls per item.
- **Work nobody waits for leaves the request**, to a queue or a job.
- **Start-up does only what serving needs.**
- **Answers hold what is used.** Page or stream large answers.

When the time is in the database, the data pass owns the cure
(`.agents/skills/genesis-data-pass/SKILL.md`): apply its method to that path,
with its counts at a few rows and at a realistic size, or list the path
under "Outside this scope" when it lies beyond the scope. This pass measures
the whole wait, end to end.

## Measure again, and keep it

Never raise a time limit, add retries, or shrink realistic data or coverage to
get faster.

For each wait:

1. Measure before.
2. Fix the cause where it belongs (the build, the owner of the repeated work,
   the framework), not at one call site.
3. Measure after, the same way, and report both as absolute numbers ("38
   requests to 6"), never only a ratio.
4. Where a count can guard it, add a test that asserts the count, and watch it
   fail once without the fix: break the code by hand, then revert it. Assert
   counts, not tight times; a time bound is a generous limit from measured
   need.
5. Run the checks the Stack guidance names.

## Fix now or leftover

A fix-now finding is serious and a leftover is minor polish, as `PASS LEDGER`
draws the line. For this pass:

- Fix now: a page a person waits seconds for because each row runs its own
  request.
- Fix now: a background job that holds a lock, so saves hang while it runs.
- Leftover: a few milliseconds a person cannot notice, on a path rarely run.

## Boundaries

- **Never weaken anything to get faster.** No skipped test, dropped assertion,
  loosened check, stale data where fresh is needed, or dropped work. When the
  wanted speed needs a trade, keep the work and list the trade under
  "Outside this scope" with the recommended answer.
- Change how the software spends time, never what it does.
- Measure only on copies the run controls, never a development or production
  database, a production deployment or another party's service. Stay within
  the machine's test budget.
- **Fix at the owner.** When the framework or a library causes the slowness,
  report the change it needs under "Outside this scope" instead of working
  around it.
- **Report what it can't fix.** A slow outside service or a hosting limit goes
  in `later.md` with its numbers; a product decision goes under "Outside this
  scope" with the recommended answer.
- The Stack's speed pass guidance names how its build splits code, its request
  patterns and how to time its server; follow it.
- Do not edit `.genesis/`, Git metadata, dependency folders, generated output,
  retained migrations or external resources.

## Report

The scope, each wait with how it was measured and its numbers before and after,
each cause and its fix, the tests guarding them, the paths fixed with the data
pass's method, the areas that do not apply and why, the checks run, and
what lies outside this scope.

## Checklist items

Add to the `PASS LEDGER` checklist:

- every screen's first load and each navigation, every main request, command
  and job, startup, and idle work, each measured before and after;
- the cross-subsystem item: the same work done in several places (duplicate
  fetches, the same computation on several paths).
