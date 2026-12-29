---
name: genesis-identity-pass
description: Give software a visual identity of its own (one seed colour, artwork drawn in code for each kind of content, a logo, empty states, a loading screen and a sign-in page) through an explicitly requested identity pass over the whole app, a named section, or the agent's own changes. Use when asked for a visual identity, a look, artwork or a logo, or to make an app look designed rather than like a default template; never automatically, after a plan, or in a Master pass that does not name it.
---

# Genesis identity pass

Give the software a look of its own, drawn in code, so it reads as designed
rather than as a default template. It decides the look once, so it runs only
when a person asks for it by name: after a first working version, then for a
rebrand or a big new area.

Run Genesis operations as the "Run Genesis commands" section of
`.agents/skills/genesis-project/SKILL.md` says.
Follow the configured Collaboration approach for user-facing updates.

## Start

If the task already holds `GENESIS CONTEXT` whose task is `identity-pass`,
follow it. Otherwise run the Genesis `prompt --task identity-pass` operation
once: with no request for a bare `Identity pass`, `Give the whole app its
visual identity.` for the whole app, or the user's exact request for a
section, commits or their own changes. Follow the printed prompt in this same turn.

The scope is the one `PASS RUN` states. Without that section:

- **The whole app (default).** Every screen, the shell, sign-in, the loading
  screen, the logo and the icons.
- **A section.** A named area: it receives the app's existing identity, such
  as art for a new kind of content and its empty states.
- **The changes.** Your own changes or named commits: the screens they add or
  change receive the existing identity. Never amend or rewrite selected
  commits.

A narrower scope in an app with no identity yet still needs the foundation
(steps 1 and 2 below): build it, and
list the rest of the app, which does not have the identity yet, under "Outside
this scope".

Work through the scope as `PASS LEDGER` says; it holds the whole procedure.
With a `PASS RUN` section, commit as you go and record each fix as a finding;
without one, leave the changes uncommitted for review.

Never stop to ask: `PASS REPORT` says what to do instead. Report the pass's
state only from the Genesis `pass status` operation.

## Study the software first

Run the software, look at its screens and read the Blueprint. Write a short
look spec for the report: what the software is for, who uses it and the tone
that suits it; its **content kinds**, the categories people browse, pick or
make, taken from the data it already has (never an invented taxonomy); and the
style option that fits, with the reason, and the seed colour.

## Choose a style option

- **Calm interface, energetic artwork.** The default for content apps, where
  people browse, pick or make items. Interface surfaces stay quiet and the
  artwork carries the colour and energy.
- **Quiet tool.** For work tools, dashboards, administration, developer tools
  and command-line programs. The identity lives in the seed colour, the logo,
  the type and the empty states, with little or no artwork in lists.
- **The project's own brand.** Existing brand colours, logo or style guide:
  the brand colour becomes the seed, its other colours named roles. Never
  redraw a brand's own logo.

A game or other expressive software with an art direction keeps it; the pass
brings one source for its colours, seeded variation, contrast and reduced
motion.

## Build the identity

Draw everything in code: no stock photos, downloaded images or new drawing
dependency. Artwork the person supplies and a brand's own files are used as
given. Keep it small: one art component, one colour module, motifs as data.

1. **One seed colour.** Generate the light and dark schemes from one seed
   through the technology's own theme mechanism, never colour by colour. A
   deep, slightly cool seed usually holds up in both. Colours the software
   needs of its own, such as one per content kind, are named theme colours
   harmonised toward the seed, each with its on-colour and container roles.
2. **Every non-interface colour in one place.** Artwork gradients, the logo,
   the sign-in panel, share images and avatar colours are named constants in
   one module, each commented with where it is used. Interface code uses theme
   roles only, never a literal colour ("Data: one source for each fact" in
   `.agents/skills/genesis-project/references/sanity-checks.md`).
3. **Artwork for each content kind.** One art component (a cover) draws an
   item's art from its kind and a seed, the item's stable id or slug:
   - per kind, a palette in the colour module (two gradient colours, an accent
     and a light colour), distinct for each kind, with a brand kind for items
     without one;
   - per kind, a **motif**: a few bold geometric shapes that say what the kind
     is (a bowl and steam for soups, stacked spines for books), described as
     data and drawn by one renderer, so a new kind is new data;
   - a **seeded random generator**, so the same item always draws the same art
     and items of one kind differ a little. For example, mulberry32 over an
     FNV-1a hash of `kind:seed`:

     ```js
     function randomFor(kind, seed) {
       let h = 2166136261;
       for (const c of `${kind}:${seed}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
       let s = h >>> 0;
       return () => {
         s = (s + 0x6d2b79f5) >>> 0;
         let n = Math.imul(s ^ (s >>> 15), 1 | s);
         n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
         return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
       };
     }
     ```

     Each seed moves the motif a little (right of centre leaves room for
     text), tilts the gradient within about 25 degrees, and scatters a few
     soft, faint dots behind it. Never seed from the clock or an unseeded
     random;
   - thick round-capped strokes, two or three opacity levels, the accent once
     per motif as its focal point; a wide 2:1 drawing cropped to fill its box;
     definition ids unique to kind and seed. The art is decorative: hidden
     from assistive technology, the title carries the meaning.
4. **Where the identity appears**, where the software has these:
   - **content cards**: art across the top, then title, byline, short
     description, chips and one meta line;
   - **a hero card and a profile header**: a strip of art with the avatar
     overlapping its lower edge;
   - **empty states**: a small cover with the state's icon on a disc, a
     one-line title, a short hint and one action that gets the person going;
   - **the logo**: a rounded tile with the brand gradient and one bold mark in
     two accent colours with a light core, also the favicon and app icons,
     drawn inline so it follows the colour module;
   - **the loading screen**, shown before the code runs: logo, name, a one-line
     tagline and a way to reload if startup fails; gentle motion that stops
     under reduced motion;
   - **sign-in**: on wide windows a brand panel (a glow from the brand colour
     into dark ink, the logo, name, tagline and three short lines on what the
     software does, a faint accent ring and a few soft bubbles); on phones the
     logo and name over a strip of art;
   - a **command-line program** shows its name and tagline in help and version
     output, with no colour under `NO_COLOR` or off a terminal; a **game**
     carries it on its title and loading screens and icons.
5. **Calm polish.** Follow the Stack's UI pass rules for layout. Loading shows
   skeletons shaped like the content; changing numbers use tabular figures; a
   new list item may pop in briefly (from about 0.6 scale over about 600 ms),
   not under reduced motion; phone navigation follows the platform's pattern,
   and an empty navigation drawer is removed.
6. **Contrast.** Writing on any identity colour reaches at least 4.5:1 in every
   scheme, about 5.4:1 for white on art; measure it.

## Fix now or leftover

A fix-now finding is serious and a leftover is minor polish, as `PASS LEDGER`
draws the line. For this pass:

- Fix now: a seed colour whose text fails contrast in dark, so people cannot
  read it.
- Fix now: a logo or artwork that overflows or covers controls at a narrow
  width.
- Leftover: one illustration's stroke a little heavier than the others'.

## Boundaries

- Change how the software looks and add only the words an identity needs (a
  tagline, the sign-in lines, empty-state hints), through the translation
  mechanism where there is one. No feature, field, action, permission,
  validation or data change. A defect, missing behavior or test gap you notice
  within the scope is fixed as a separate fix with its own test, reported as a
  fix.
- The Stack's identity pass guidance says where each piece lives; never break
  a design rule it marks as must-fix.
- **Fix at the owner.** When the framework blocks a result, report the
  framework change under "Outside this scope" instead of overriding it in the
  app's styles.
- Update tests whose markup changed; every behavior assertion stays. Do not
  edit `.genesis/`, Git metadata, dependency folders, generated output,
  retained migrations or external resources.

## Check it

- Screenshot the main list, a detail page, an empty state, sign-in and the
  profile at the shared screenshot widths and themes the SCREENSHOTS section
  names, each in the app's screen list, and open every one `shots changed`
  lists. Close every browser you start.
- Every kind has its own art; one item draws the same art on every load; two
  items of one kind differ.
- Measure the contrast in both schemes, and confirm nothing shifts while
  loading.
- Update the Blueprint with a short paragraph describing the look in plain
  words: the style option, the seed's character and the art for each kind. It
  names no files.

## Report

The scope, the look spec (style option, seed, content kinds and motifs), what
changed, the contrast figures, the screenshots taken, the checks run, and
what lies outside this scope.

## Checklist items

Add to the `PASS LEDGER` checklist:

- every screen, every kind of content, each empty state, the loading screen,
  sign-in, the logo and the icons;
- the cross-subsystem item: colours, artwork or type defined outside the one
  module and theme, and any screen the identity has not reached.
