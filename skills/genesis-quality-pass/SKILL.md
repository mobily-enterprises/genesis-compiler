---
name: genesis-quality-pass
description: Make software hold up in real use through an explicitly requested quality pass over the whole app, a named section, or the agent's own changes, covering loading, empty and error states, nothing jumping, edge cases, every refusal explained to the person, and accessibility basics, verified by actually using it. Use when asked for a quality pass, polish, robustness, or to check every state and edge case.
---

# Genesis quality pass

Make the software behave well in the situations people really meet, and show
it by using it. Run it only when asked.

Run Genesis operations as the "Run Genesis commands" section of
`.agents/skills/genesis-project/SKILL.md` says.
Follow the configured Collaboration approach for user-facing updates.

## Start

If the task already holds `GENESIS CONTEXT` whose task is `quality-pass`,
follow it. Otherwise run the Genesis `prompt --task quality-pass` operation
once: with no request for a bare `Quality pass`, `Quality pass the whole app.`
for the whole app, or the user's exact request for a section, commits or their
own changes. Follow the printed prompt in this same turn.

The scope is the one `PASS RUN` states. Without that section: the whole app by
default (every screen, command and flow a person uses), a named section (every
screen and flow in it), or your own changes or named commits (the screens and
flows they create or change). When it is unclear, take the likeliest reading.
Keep unrelated uncommitted work and the index as they are.

Work through the scope as `PASS LEDGER` says; it holds the whole procedure.
With a `PASS RUN` section, commit as you go and record each fix as a finding;
without one, leave the changes uncommitted for review.

Never stop to ask: `PASS REPORT` says what to do instead. Report the pass's
state only from the Genesis `pass status` operation.

## List the states first

For each screen, command or flow in scope, note what it shows or does, where
its data comes from, and each state it can be in: loading, empty, partial,
full, failed, refused, slow or offline, and first use. Mark which states are
missing or wrong: a demonstration with good data hides them, and a real person
often meets them first.

The sanity checks guide
(`.agents/skills/genesis-project/references/sanity-checks.md`) sections
"Screens in use", "The wait a person sees", "Inputs and access" and "Tests that
prove behavior" describe what good looks like.

## What to fix

- **Loading.** A wait shows a stable placeholder in the shape of what arrives,
  never a blank screen. An action shows it is working and cannot be sent
  twice. Long command-line work reports progress.
- **Empty.** An empty view says what would be there and offers the next useful
  action. First use differs from "nothing matches this filter", which offers
  clearing the filter.
- **Errors.** A failure says what happened and what the person can do, in
  their words, where it happened; it offers a retry where that helps, keeps
  what they typed and never covers the next action. Never silent, never a raw
  code or stack trace.
- **Nothing jumps.** Layout keeps its place through loading, arriving data,
  feedback and errors.
- **Edge cases.** Try the ones that apply: very long and very short text,
  missing optional values, zero, one and many items, large numbers, dates near
  midnight and in another time zone, duplicates, a double submit, refresh or
  back mid-action, two tabs, an expired session,
  a slow or dropped connection. Fix what breaks.
- **Every refusal explained.** Invalid input, a missing permission, a limit, a
  conflict or missing setup: the person sees what was refused, why, and what
  they can do. The server keeps the refusal's status, code and message to the
  client, and the client shows that message. A refusal stays
  a refusal: explain it, never loosen it.
- **Accessibility basics.** Keyboard reach in a sensible order with visible
  focus; a name for every field and icon-only control; nothing shown by colour
  alone; WCAG AA contrast in every scheme; text that works at 200% zoom;
  reduced motion honoured; touch targets about 48 pixels; text alternatives for
  meaningful images. A command-line program has meaningful exit codes, errors
  on standard error, `--help` and `NO_COLOR`; a game has remappable controls
  and subtitles where it has speech.

## Use it

Verification is using the software as a person does, through its real
interface, not reading its code. Use it as a new person (no data) and as a
returning one with realistic data; walk each flow to its end, then force each
state (slow or offline network, a failing server, an empty list, wrong input,
no permission); go through each flow once by keyboard only.

Take screenshots of each changed state at the shared screenshot widths and
themes the SCREENSHOTS section names, each in the app's screen list, and open
every one `shots changed` lists.

Each behaviour fix gets a test that fails first, at the cheapest level, as the
sanity checks guide's "Tests: time" says.

## Fix now or leftover

A fix-now finding is serious and a leftover is minor polish, as `PASS LEDGER`
draws the line. For this pass:

- Fix now: a save that fails with no message, so the person thinks it worked.
- Fix now: a list that jumps under the pointer as it loads, so a click lands
  on the wrong row.
- Leftover: an empty state's sentence that could be shorter.

## Boundaries

- Change behaviour only to handle a state or an edge case and to explain a
  refusal. No new feature, no change to a permission, product rule or stored
  data: a fix that needs one goes under "Outside this scope" with the
  recommended answer. A larger gap within the scope is fixed like any other.
- The Stack's quality pass guidance names where states, errors and refusals
  live; follow it.
- **Fix at the owner.** When the framework blocks a result, report the change
  it needs under "Outside this scope" instead of working around it.
- Every existing behaviour assertion stays. Do not edit `.genesis/`, Git
  metadata, dependency folders, generated output, retained migrations or
  external resources.

## Report

The scope, each screen or flow's states with what was missing and what
changed, the edge cases tried, the refusals reworded, the accessibility
checks, the screenshots and tests with their paths, and what lies outside this
scope.

## Checklist items

Add to the `PASS LEDGER` checklist:

- every screen and flow, with each of its states (loading, empty, partial,
  full, failed, refused, slow or offline, and first use) as an item of its
  own, and every refusal message;
- the cross-subsystem item: the same state or refusal handled or worded
  differently in different places.
