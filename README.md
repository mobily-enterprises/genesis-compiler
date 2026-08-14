# Genesis

Genesis is an agent-independent prompt and verification companion for local
codebases. It combines product intent, concise codebase explanation, selected
technology guidance, and an optional user request into a complete prompt for
the coding agent you already use.

Genesis outputs text. The agent or host you already use owns execution and
interaction.

## Project files

```text
genesis/
  blueprint.md       non-technical product intent
  stack.md           selected technology guidance and checks
  stack/             optional per-component Description and Deslop customization
  program/           concise explanations grouped into conceptual subsystems
```

Program paths describe public operations rather than languages or source
layout:

```text
genesis/program/notes/list-notes.md
genesis/program/notes/create-note.md
```

The directory is a conceptual subsystem. Each file describes one public
operation provided by that subsystem: an exported method, API action, route,
command, UI operation, or equivalent entry point. Each module cites one or more
real files under `## Sources`. There is no 1:1 source mapping: one operation may
span several files, helper files may be omitted, and one source may support
multiple operations.

An optional `## Implementation map` records only the internal helpers and seams
that materially help a future agent change or debug that operation. It is
informational, not part of the public contract, and `check` does not pretend to
prove it current. Program omits incidental framework glue, generated files,
tests, fixtures, and migrations. It is useful documentation, not proof that it
completely or correctly explains the implementation.

## Start

Genesis requires Node.js 22 or newer and Git.

For an existing codebase, `adopt` is the direct entry point:

```bash
cd my-existing-project
git init                         # if needed
genesis adopt "Optional product guidance"
```

It preserves the implementation, initializes the Genesis files and local
hooks, and prints the `describe` prompt that creates the first useful Blueprint
and Program. Give that prompt to the agent already working in the repository.
For a large codebase, the prompt explicitly lets that agent decide whether to
delegate inspection to subagents and requires it to synthesize one coherent
result. “Adopt” is intentional: Genesis neither imports nor moves the project.

For a new or empty project, initialize first and write the product intent:

```bash
cd my-project
git init                         # if needed
genesis init
vi genesis/blueprint.md
codex
```

Codex users may also install Genesis's optional discovery plugin once:

```bash
genesis codex install
```

When Codex opens a nonempty Git project without `genesis/blueprint.md`, the
plugin's `SessionStart` hook runs before the first user prompt and adds a strong
instruction to recommend `genesis adopt`. Codex cannot display an ordinary
assistant reply until the user speaks, so the recommendation appears in its
first reply. It never runs adoption without approval and does nothing in an
empty or already-adopted project.

`genesis init` creates an empty Blueprint, an empty optional Stack, and
project-local Codex hooks. Open `/hooks` once in Codex to review and trust them.
After that, use Codex normally. No technology is assumed until you explicitly
select Stack components:

```bash
genesis stack add nodejs         # or jskit jskit-mysql
```

At session start, Codex receives only a short explanation of how Genesis is
organized. After it locates the source involved in a request, it can load the
specific explanatory and technology context with:

```bash
genesis context src/path/to/file
```

At the end of a turn that changed Git-visible project files, the Stop hook asks
Codex for two separate, bounded follow-up turns. The first reconciles the
Blueprint and affected Program explanations from the changed paths and actual
Git diff. The second performs the focused, behavior-preserving Deslop pass. A
project with no selected Stack receives only the default cleanup prompt.
Selected Stack components enrich the Deslop turn with technology-specific
cleanup guidance.

The hook never starts another Codex process. Its small per-session phase is
limited to `implementation -> reconcile -> deslop -> done`, so it cannot keep
continuing recursively. Question-only and unchanged turns finish normally.

Projects can customize a selected technology through its matching file, such
as `genesis/stack/jskit.md`:

```markdown
# Stack customization: jskit

## Add

### Description

Additional project-specific context about how JSKIT is used here.

### Deslop

- Additional project-specific cleanup guidance.

## Override

### Description

A replacement for the installed JSKIT description.

### Deslop

- Replacement installed cleanup guidance.
```

Every field is optional. For each field, Genesis uses the installed value,
replaces it when `Override` supplies that field, then appends the corresponding
`Add` content. Customization affects only `Description` and `Deslop`; component
dependencies, knowledge sources, resources, and verification commands retain
their installed contracts.

Prompt generation remains available for other agents and explicit tasks:

```bash
genesis prompt
```

Give the printed prompt to Vibe64 or another coding agent with access to the
project. Review ordinary edits through Git.

An immediate improvement request can be included directly:

```bash
genesis prompt "Add filtering by note title"
```

## Prompt tasks

```bash
genesis prompt                                      # implementation work
genesis prompt "Add filtering by note title"
genesis prompt --task deslop                        # explicit cleanup
genesis prompt --task deslop "Only review billing"
genesis prompt --task program                       # refresh explanation
genesis prompt --task blueprint "Start on notes"   # update product intent
genesis prompt --task describe                      # create/refresh Blueprint and complete Program
genesis prompt --task review                        # compare intent, code, and explanation
```

The six task types are deliberately explicit:

- `work` implements the Blueprint and optional request using current code,
  Program, and selected Stack knowledge.
- `deslop` requests cleanup explicitly. Codex projects also receive a bounded
  automatic Deslop turn after their separate explanatory reconciliation turn.
- `program` edits only `genesis/program/` to explain the code that exists.
- `blueprint` edits only `genesis/blueprint.md` from explicit user intent. It
  must not infer product requirements from accidental implementation behavior.
- `describe` creates or refreshes both the non-technical Blueprint and the
  complete useful Program from the current codebase and optional user guidance.
- `review` is read-only. It asks the agent to compare Blueprint, code, Program,
  and tests, identify contradictions and gaps, and distinguish evidence from
  inference.

Prompt generation is read-only. Missing external resources are reported in
the prompt but do not prevent its generation. Genesis never invents values.

Use `--json` to receive the prompt and its machine-readable context as one
object.

## Stack

List and select the built-in Stack components:

```bash
genesis stack list
genesis stack add jskit jskit-mysql
```

`genesis/stack.md` records component ids and optional project verification
commands. Selecting no components is valid. Built-in components currently
include Node.js, MySQL, JSKIT, and JSKIT with MySQL. Components contribute:

- concise technology guidance and selected package documentation;
- generic external-resource requirements;
- cleanup advice used by explicit and automatic Deslop prompts;
- default verification commands.

Genesis core contains no MySQL, JSKIT, Vue, Laravel, or other platform-specific
controller behavior. See [Stack components](docs/stack-components.md).

## Verification

Run the Stack's declared checks explicitly:

```bash
genesis verify
```

Genesis first evaluates generic Stack resource declarations, then runs each
declared command without a shell. A complete successful run writes only
`.genesis/verification.json`, recording:

- the exact Git-visible code hash;
- the selected Stack hash;
- the commands that passed.

The evidence becomes stale when code, Stack guidance, or commands change. A
failed verification removes prior passing evidence before running. Verification
does not claim whole-product correctness.

A project can replace component defaults in `genesis/stack.md`:

```markdown
## Commands

- Verify `tests`: `npm` `test`
- Verify `build`: `npm` `run` `build`
```

## Inspection

```bash
genesis check
```

`check` is read-only. It reports only structural or recorded facts:

- Blueprint and Stack validity;
- Program presence and structural validity;
- missing Stack-declared environment inputs (without claiming the service is
  reachable);
- verification evidence as `current`, `stale`, `missing`, `invalid`, or
  `unconfigured`.

Here, “valid” means parseable and internally consistent: referenced source
files exist, declared environment inputs are non-placeholder, and recorded
hashes match. It does not mean that the product behavior makes sense. Generate
`genesis prompt --task review` for that semantic, evidence-based comparison.

Genesis does not label Program semantically current. Program is ordinary
Markdown reviewed through Git.

## Public API

```js
import {
  adoptProject,
  addStack,
  check,
  generatePrompt,
  getContext,
  initialize,
  installCodex,
  listStackPieces,
  verify,
} from 'genesis-compiler';
```

`initialize()` installs the project files and local Codex hooks.
`adoptProject()` also returns the initial `describe` prompt for an existing
codebase. `installCodex()` installs the optional global discovery plugin.
`getContext()` resolves source paths to the Program modules that cite them and
the currently selected Stack guidance.

A host such as Vibe64 can send the generated prompt to its existing agent:

```js
const work = await generatePrompt({
  projectRoot,
  task: 'work',
  request: userMessage,
});

await currentAgent.send(work.prompt);
```

The host retains model choice, conversation context, reasoning presentation,
steering, interruption, permissions, and lifecycle ownership.

## Promise

Genesis generates transparent context-rich prompts, performs deterministic
project operations, and records exact verification evidence. Code, tests, Git
review, and the user's chosen agent remain responsible for implementation. It
does not claim universal semantic convergence, exhaustive coverage, or
whole-product correctness.
