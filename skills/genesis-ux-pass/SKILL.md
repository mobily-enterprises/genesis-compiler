---
name: genesis-ux-pass
description: Make software easy to use for what people come to do through an explicitly requested user experience pass over the whole app, a named section, or the agent's own changes, covering each main task's steps, navigation and findability, the words people read, defaults, first use, feedback and forgiving actions, verified by walking each task before and after. Use when asked for a UX pass, a user experience review that fixes what it finds, or to make the app simpler or clearer to use.
---

# Genesis user experience pass

Make the main things people do with the software short, clear and hard to get
wrong, and show it by walking each one. Run it only when asked.

Run Genesis operations as the "Run Genesis commands" section of
`.agents/skills/genesis-project/SKILL.md` says.
Follow the configured Collaboration approach for user-facing updates.

## Start

If the task already holds `GENESIS CONTEXT` whose task is `ux-pass`, follow
it. Otherwise run the Genesis `prompt --task ux-pass` operation once: with no
request for a bare `UX pass` or `User experience pass`,
`User experience pass the whole app.` for the whole app, or the user's exact
request for a section, commits or their own changes. Follow the printed prompt
in this same turn.

The scope is the one `PASS RUN` states. Without that section: the whole app by
default (every main task, from where its people start to done), a named section
(every task that runs through it), or your own changes or named commits (the
tasks they create or change, each walked from its start). When it is unclear,
take the likeliest reading. Keep unrelated uncommitted work and the index as
they are.

Work through the scope as `PASS LEDGER` says; it holds the whole procedure.
With a `PASS RUN` section, commit as you go and record each fix as a finding;
without one, leave the changes uncommitted for review.

Never stop to ask: `PASS REPORT` says what to do instead. Report the pass's
state only from the Genesis `pass status` operation.

## Know the people and their tasks

From the Blueprint (who uses the software, what they come to do, the first
useful outcome it promises) and the software itself, list the main tasks in
scope: the few things people do most or care about most. For each, note who
does it, how often, and what done looks like to them. Polishing screens nobody
reaches while the main task stays long misses the point.

The sanity checks guide
(`.agents/skills/genesis-project/references/sanity-checks.md`) sections
"Screens in use", "The wait a person sees" and "State and workflow" describe
what good looks like.

## Walk each task before changing anything

Walk each main task through the real interface, once as a new person with no
data and no knowledge of the code, once as a returning person with realistic
data, starting where that person starts (a link, the installed command, the
title screen). Note each step and decision to reach done, each thing they must
know unprompted, each wait with no feedback, and each dead end, detour or
mistake that costs work. These notes are the before.

## Fewer steps and decisions

- **Ask only what is needed now.** Move the rest later or out of the way, with
  a default when possible.
- **Good defaults.** Pre-fill what the software knows or can guess; when one
  choice is clearly sensible, take it and let the person change it.
- **Remember where they were.** Coming back restores the place, filters and
  choices they left.
- **The next step is obvious.** The likely next action is the most visible
  one, near the person's attention; a finished task leads somewhere useful.
- **Do the work for them.** Compute, look up or fill in what the software can,
  and let the person confirm.
- **Keep related steps together** in one place.

## Easy to find

- **Where people look.** Each main task is reachable in one or two steps from
  where its people start and named in the main navigation, the help or the
  main menu, never buried in settings.
- **Names people use**, the Blueprint's, not the code's.
- **Search where lists grow** past a screenful, by what people remember.
- **Every place has an address**: a shared or revisited page opens from its
  link, and Back returns where they came from.
- **Beyond screens.** A command-line program lists commands and options with
  examples in `--help` and suggests the closest command for a typo;
  a game shows its controls when needed and reaches each mode from the main
  menu.

## Words

- **Say what happens.** A button says what it does to what: "Send invoice",
  not "Submit".
- **One name for each thing**, everywhere.
- **Plain and short**: the person's terms, no jargon, codes or ids.
- **Say what happened and what's next** after each action.
- **Translated text stays translatable**, through the translation keys.

## First use

- **To the first useful outcome** the Blueprint promises, in as few steps and
  as little setup as possible; setup that can wait, waits.
- **Show by example** where a blank start leaves people guessing: an example,
  template or sample content they can remove.
- **One way to learn**: first-use help works like the rest and gets out of the
  way.

## Forgiving

- **Undo over confirm.** An action that can be undone happens at once with
  Undo. Confirmation stays for what cannot be undone, and names the thing and
  what will be lost.
- **Keep the person's work** through a refused save, Back or an expired
  session; leaving unsaved work asks first or keeps a draft.
- **A way out of every step**; a long task can be paused and resumed.
- **Hard to get wrong.** Choices instead of free text where the set is known,
  the expected format shown first, common ways of writing a value accepted.

## Consistent

- **Same thing, same place** across similar screens.
- **The platform's conventions**: links, Back and new tabs on the web; exit
  codes, standard input, `--yes` and `--dry-run` on a command line; a pause
  menu in a game. The Stack's design guidance comes first where it decides.

## Walk again and prove it

Walk each task again as before, as both people, and compare steps, decisions,
things known unprompted, silent waits and dead ends; the report gives
each task's counts before and after. Where tests can drive a flow, a changed
path gets a test that fails first against the old path.

On the web, take screenshots of each changed step at the shared screenshot
widths and themes the SCREENSHOTS section names, each in the app's screen
list, and open every one `shots changed` lists. Read every terminal transcript
or recording you take.

## Fix now or leftover

A fix-now finding is serious and a leftover is minor polish, as `PASS LEDGER`
draws the line. For this pass:

- Fix now: a main task that cannot be finished without knowing a hidden step.
- Fix now: a delete with no undo or confirmation that loses a person's work.
- Leftover: a menu item named a little less plainly than it could be.

## Boundaries

- **The path changes, the product doesn't.** Change steps, words, defaults,
  order and placement; no new feature and no change to a permission, product
  rule, price, limit or stored data. A missing feature or a rule that makes a
  task long goes under "Outside this scope" with the recommended answer.
- **Never trade safety for a step.** Never remove a permission check, a
  validation, the confirmation of an irreversible action or a second factor.
- How screens look belongs to the UI and identity passes; states, edge cases
  and accessibility to the quality pass. This pass does not search
  for them, but fixes what it notices there within the scope.
- The Stack's user experience pass guidance names where navigation, actions,
  defaults and words live; follow it.
- **Fix at the owner.** When the framework makes a task long, report the
  change it needs under "Outside this scope" instead of working around it.
- Every existing behaviour assertion stays; one of old wording or an old step
  changes with it. When a task's steps change, update the Blueprint, the
  Program and the usage documentation. Do not edit `.genesis/`, Git metadata,
  dependency folders, generated output, retained migrations or external
  resources.

## Report

The scope, the main tasks with who does them, each task's steps and decisions
before and after, what changed and why, the test locking in each changed path
and its failing run against the old path, the screenshots and transcripts with
their paths, and what lies outside this scope.

## Checklist items

Add to the `PASS LEDGER` checklist:

- every main task, walked as a new and as a returning person, with its steps
  and decisions counted before and after;
- the cross-subsystem item: similar tasks or screens that work differently,
  and one thing called by different names.
