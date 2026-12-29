---
name: genesis-data-pass
description: Make a project's data hold up at real sizes through an explicitly requested data pass over the whole app, a named section, or the agent's own changes, covering queries that grow with the rows read, no per-row lookups, filters and limits in the query, every constraint enforced and tried, safe migrations, indexes for the filters the app really runs, and tests at realistic sizes. Use when asked for a data pass, or to check data access, scale, constraints, migrations or indexes.
---

# Genesis data pass

Make the software's data access correct and affordable at the sizes it will
really hold, and show it with counts. Run it only when asked.

Run Genesis operations as the "Run Genesis commands" section of
`.agents/skills/genesis-project/SKILL.md` says.
Follow the configured Collaboration approach for user-facing updates.

## Start

If the task already holds `GENESIS CONTEXT` whose task is `data-pass`, follow
it. Otherwise run the Genesis `prompt --task data-pass` operation once: with no
request for a bare `Data pass`, `Data pass the whole app.` for the whole app,
or the user's exact request for a section, commits or their own changes. Follow
the printed prompt in this same turn.

The scope is the one `PASS RUN` states. Without that section: the whole app by
default (every store and every path that reads or writes it), a named section
(its stores and every path through them), or your own changes or named commits.
When it is unclear, take the likeliest reading. Keep unrelated uncommitted work
and the index as they are.

Work through the scope as `PASS LEDGER` says; it holds the whole procedure.
With a `PASS RUN` section, commit as you go and record each fix as a finding;
without one, leave the changes uncommitted for review.

Never stop to ask: `PASS REPORT` says what to do instead. Report the pass's
state only from the Genesis `pass status` operation.

## Map the data first

Read the engineering approach's rules on query counts and realistic tests, and
these sections of `.agents/skills/genesis-project/references/sanity-checks.md`:
"Data: one owner per table", "Data: one source for each fact", "Data: loading a
dataset", "Data: each read asks for the rows it uses", "Data: batches and
background work", "Data: two changes at once" and "Inputs and access".

Then list each table, collection or store with its one owner
(`genesis/subsystems.md`), who reads and writes it, its constraints and its
indexes; and each list, batch, write and background path with the filters,
sorts and joins it runs.

## Measure before changing

In a test database, never a development or production one, seed realistic
sizes: hundreds of rows per list, long histories, more rows than any cap. Count
each path's queries at a few rows and at the realistic size, and keep the
captured statements. These counts are the report's before and after.

## What to fix

1. **Counts follow the rows read.** No lookup, single-record read or access
   check inside a loop: related rows load in one batch per table.
2. **The query narrows.** Filters, sorts, limits, existence checks and counts
   run in the query, not in code over returned rows. A list that can grow is
   paged; a capped read is never used as if complete.
3. **Every constraint enforced, and each one tried.** Each rule the data keeps (required,
   unique, unique within an owner, a reference, an allowed range or set) is
   enforced by the store where it can be, by the owner otherwise, and a test
   sends a value that breaks it and sees it refused with a message the person
   can act on. Before adding a constraint, count the rows that break it; never
   rewrite them to fit: list them under "Outside this scope" with what the data
   should say.
4. **Safe migrations.** Each change is a new migration; one that has run
   anywhere is never edited. Prefer add, backfill in bounded chunks, then
   constrain or switch, and remove the old shape later. Know each step's locks
   at the real size and use online forms for large tables. A step that cannot
   be undone or may lose data is not run: list it under "Outside this scope".
   Run each migration on a copy at
   realistic size, and keep replaying the full history from empty.
5. **Indexes for the filters the app runs.** Each captured filter, sort and
   join gets an index with its columns in the query's order, seen used in the
   query plan. Add no speculative index; remove one only when nothing uses it.
6. **Tests at realistic sizes.** Each list, batch and write path keeps a test
   comparing its count at a few rows and at a realistic number, never a tuned
   ceiling; each constraint keeps the test that trips it; each owner keeps a
   test that other owners' rows stay unseen and unchanged.

## Fix now or leftover

A fix-now finding is serious and a leftover is minor polish, as `PASS LEDGER`
draws the line. For this pass:

- Fix now: a list that loads each row's owner with its own query, so the page
  slows as the rows grow.
- Fix now: a uniqueness the code assumes but no constraint enforces, so two
  saves at once write duplicates.
- Leftover: a column or index name that no longer says what it holds.

## Boundaries

- Change how data is read, written, constrained and indexed, never what it
  means: no product rule change, no dropped column or row, no data rewritten
  in the pass. A fix that needs a missing feature goes under "Outside this
  scope".
- The Stack's data pass guidance names the owner layer, query counter,
  migration mechanics and database differences; follow it.
- **Fix at the owner.** When the framework or a library blocks a correct query,
  report the change it needs under "Outside this scope" instead of working
  around it.
- Do not edit `.genesis/`, Git metadata, dependency folders, generated output,
  retained migrations or external resources.

## Report

The scope, the data map, each path's counts before and after at both sizes, the
constraints with the test that trips each, the migrations with lock and time
notes, the indexes with the query each serves, the tests added, the checks run,
and what lies outside this scope.

## Checklist items

Add to the `PASS LEDGER` checklist:

- every store, every query path with its counts at a few rows and at a
  realistic size, and every migration, constraint and index;
- the cross-subsystem item: a store read or written by more than one owner,
  and the same query written in several places.
