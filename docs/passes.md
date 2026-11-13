# Passes

A pass is an operation a person asks for by name over a scope of the project.
It never runs because an agent turn finished. Genesis has eight:

| Pass | Task | Default scope | What it does |
|---|---|---|---|
| Deslop | `deslop` | the agent's own changes | Simplifies changes without changing what they do. See [Deslop](deslop.md). |
| UI pass | `ui-pass` | the agent's own changes | Makes screens exact to the Stack's design rules. See [UI pass](ui-pass.md). |
| Visual identity | `identity-pass` | the whole app | Gives the software a look of its own. |
| Quality pass | `quality-pass` | the whole app | Makes states, edge cases, refusals and accessibility hold up in use. |
| Data pass | `data-pass` | the whole app | Makes queries, constraints, migrations and indexes hold up at real sizes. |
| Security pass | `security-pass` | the whole app | Makes every way in refuse what it should, each fix proved by trying the attack. |
| User experience pass | `ux-pass` | the whole app | Makes the main tasks short and clear, each walked before and after. |
| Speed pass | `speed-pass` | the whole app | Makes tests, screens and requests take the time their work needs, each wait measured before and after. |

A request can name another scope: a section (`Quality pass the Orders
section`), the agent's own changes, or explicit commits, with the meanings
Deslop gives them.

## Ownership

Genesis owns each pass's name, its portable contract (the `genesis-<task>`
workflow skill and the `prompts/<task>.txt` prompt) and its listing. The
contracts fit any software, a web app, a command-line program or a game, and
point at the engineering approach and the sanity checks guide rather than
repeating them. A selected Stack component adds its technology's half under
the pass's own section (`## Identity pass`, `## Quality pass`, `## Data pass`,
`## Security pass`, `## User experience pass`, `## Speed pass`), normally a
pointer to the technology's own documentation, composed into the prompt as `SELECTED STACK
IDENTITY PASS GUIDANCE` and so on. A project may add to or override that prose
in `genesis/stack/<component>.md`.

```bash
genesis prompt --task identity-pass
genesis prompt --task quality-pass "Quality pass the Orders section"
genesis prompt --task data-pass "Data pass the last commit"
genesis prompt --task security-pass "Security pass the billing section"
genesis prompt --task ux-pass "User experience pass the checkout"
genesis prompt --task speed-pass "Speed pass the test suite"
```

## Listing the passes

A host offers the passes without naming them: it lists them from Genesis and
decides itself when to show or recommend each one.

```bash
genesis inspect passes --json
```

```json
{
  "inspection": "passes",
  "contract": "genesis.passes.v1",
  "passes": [
    {
      "id": "identity-pass",
      "title": "Visual identity",
      "description": "Gives the app a look of its own: one seed colour, artwork drawn for its content, a logo, empty states, a loading screen and a sign-in page.",
      "recommend": { "when": "first-version", "hint": "once a first working version exists" },
      "request": "Give the whole app its visual identity.",
      "skill": "genesis-identity-pass",
      "stackGuidance": true,
      "lastRun": "2026-03-01T10:20:30Z"
    }
  ]
}
```

The library call `inspectPasses({ projectRoot, stackPackages })` returns the
same object without `inspection`. `passes` lists every pass in a stable order:
`deslop`, `ui-pass`, `identity-pass`, `quality-pass`, `data-pass`,
`security-pass`, `ux-pass`, `speed-pass`.

- `id` is the prompt task: run a pass with `genesis prompt --task <id>
  [request]` or `generatePrompt({ task: id, request })`.
- `title` and `description` are short display text.
- `recommend.when` is `after-change` (Deslop and the UI pass), `first-version`
  (identity) or `periodic` (quality, data, security, user experience and
  speed); `recommend.hint` says it in words. Both are hints, never a schedule: the
  host decides when to suggest a pass.
- `request` is the request used when none is given, which sets the default
  scope.
- `skill` is the workflow skill every Genesis project has installed.
- `stackGuidance` is true when a selected Stack component, or a project
  customization, adds its own guidance to the pass.
- `lastRun` is the UTC time the pass last finished, from the project's pass
  record, or `null` when it never has. A host compares it with
  `recommend.when` to show which passes have not run for too long; it never
  reads the record file itself.

## The pass record

`genesis/passes.json` records when each pass last finished. It is committed
with the project, so every clone and every host sees the same times:

```json
{
  "data-pass": "2026-04-05T06:07:08Z",
  "deslop": "2026-03-02T08:00:00Z"
}
```

Every pass prompt ends with a `PASS RECORD` step: once the pass has finished,
its last step is

```bash
genesis passes done <id>
```

which writes the time and leaves the file changed beside the pass's other
changes, so the record lands in the pass's own commit. A pass that stopped
early, was abandoned or still has failing checks is never recorded, and
neither is one whose changes are discarded. `--json` returns
`{ "action": "done", "status": "recorded", "pass", "lastRun", "path",
"changedFiles" }`. A record that is not an object of known pass ids and UTC
times fails listing and recording with `PASS_RECORD_INVALID`, naming the
file.

## The identity pass

The agent studies the software and its kinds of content, chooses a style
option (calm interface with energetic generated artwork is the default for
content apps; a quiet tool and the project's own brand are the others), and
builds the identity in code: a theme from one seed colour, every
non-interface colour in one module, artwork per content kind seeded by each
item's id, empty states, the logo and icons, the loading screen and sign-in.
It proves the result with screenshots in light and dark at phone and desktop
widths, the same art for the same item on every load, measured contrast and no
layout shift, and adds a short paragraph on the look to the Blueprint.

## The quality pass

The agent lists each screen's and flow's states (loading, empty, partial,
failed, refused, offline, first use), makes each one right, tries the edge
cases that apply, makes every refusal tell the person what was refused, why
and what to do, and checks accessibility basics. It proves the result by using
the software through its real interface, forcing each state, and locks each fix
in with a test at the cheapest level.

## The data pass

The agent maps each store's owner, readers, writers, constraints and indexes,
counts each path's queries at a few rows and at a realistic size on a test
database, then makes counts follow the rows read, narrows reads in the query,
enforces and tries every constraint, keeps migrations additive and safe, and
indexes the filters the software really runs. It reports the counts before and
after and leaves a realistic-size test for each path.

## The security pass

The agent maps every way in (routes, actions, commands, jobs, webhooks, files
read from outside and outbound calls) with who may use each one and where each
input ends up, then works through authorization, sign-in and sessions, input
handling, secrets, production settings, dependencies and outbound requests,
applying the areas that fit the software and saying which do not. Access comes
from the trusted context and is decided before validation answers; a missing
value, scope or collaborator refuses. Each finding is proved by sending the
input that breaks it, against a copy the run controls, and seeing it refused
once fixed, and each fix gets a test seen to fail without it. The pass never
weakens a protection to make something pass, and reports what it cannot fix
with what it needs and who must act.

## The user experience pass

The agent lists the main tasks from the Blueprint (the few things people come
to do, who does them and what done looks like) and walks each one through the
real interface, as a new person and as a returning one, writing down every
step, decision, unexplained term, silent wait and dead end. It then cuts steps
and decisions with good defaults and an obvious next action, makes each task
easy to find under the names people use, words labels and messages plainly,
brings a new person to the first useful outcome, offers Undo for what can be
undone and keeps confirmation for what cannot, and keeps similar screens
alike. It walks each task again and reports the counts before and after. The
pass changes the path, never the product: no feature, permission, rule or
stored data changes, and no protection is removed to save a step; how screens
look stays with the UI and identity passes, and states and accessibility with
the quality pass.

## The speed pass

The agent lists where people and developers wait (the test suite and each of
its phases, the first screen and each navigation, the main actions, routes,
commands and jobs, startup, and work that runs while nobody asks for anything)
and measures each one first, on a realistic build at realistic sizes, with
counts where they answer the question. It then fixes the cause: tests prepared
once per run, isolated to run in parallel within the machine's test budget and
waiting for events rather than fixed sleeps; screens that load only the code
they need, with requests batched and no duplicate fetches or needless polling;
and servers that do each piece of unchanging work once, run nothing without
real use and keep slow side effects out of the request. Query counts, narrowing
and indexes stay the data pass's; the speed pass hands those paths to it and
measures the whole wait end to end. It never raises a time limit, adds
retries, or shrinks realistic data or coverage to get faster, and it reports
each wait before and after in absolute numbers, with the whole suite's wall
time, keeping a count-based test for each fix where a count can guard it.
