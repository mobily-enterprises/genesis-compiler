# Prompt integration

Genesis does not start or manage an AI agent. A host asks Genesis for a prompt
and sends that prompt to the conversation it already owns:

```js
import { generatePrompt } from 'genesis-compiler';

const work = await generatePrompt({
  projectRoot,
  task: 'work',
  request: userMessage,
});

await currentAgent.send(work.prompt);
```

A persistent host installs stable context separately and keeps ordinary user
text unchanged:

```js
import {
  generatePrompt,
  projectSessionContext,
  projectTurnContext,
} from 'genesis-compiler';

const sessionContext = await projectSessionContext({
  projectRoot,
  hostDriver,
  hostDriverInput: {
    scope: 'session',
    conversationKind: 'main',
    session: { managedPreview: true },
  },
});
await provider.installTrustedSessionContext(sessionContext.output);

const task = await generatePrompt({
  projectRoot,
  task: 'work',
  request: userMessage,
  sessionContextInstalled: true,
});
const turnContext = await projectTurnContext({
  hostDriver,
  hostDriverInput: {
    scope: 'turn',
    actor: { preferredAddressName: 'Merc' },
  },
});
await provider.sendUserTurn({
  text: task.prompt,
  untrustedContext: turnContext.output,
});
```

The provider method names above are illustrative. Genesis supplies semantic
session and untrusted-turn results; the host's provider adapter owns their
native placement. The driver never receives or rewrites `userMessage`, and
Genesis supports only the one explicitly supplied driver—there is no discovery
or plugin registry.

A prompt's `resourceInputs` says whether the Stack's declared resources have
their Env inputs, checked against `environment`: the Env the project's commands
receive, which only the host knows. A host passes the Env it gives a session's
commands, managed resources included, never its own process environment. The
`genesis prompt` and `genesis adopt` commands pass their own environment,
because they run in the shell whose commands the prompt is for. Without
`environment`, Genesis cannot see that Env, so it reports `{ "status":
"unknown", "reason": "Env not visible to Genesis" }` and warns of nothing
missing; it never calls an input missing that it could not see. A host that
creates a declared resource only at the session's first command (a managed
database not created yet) names it in `pendingResources` (`[{ component, id }]`):
its inputs are not in that Env yet, so the prompt reports it `pending`, with a
message saying it is created at the session's first command, and warns of
nothing missing. Inputs the Env already holds are present whatever the host names.

The normalized host-driver contribution may contain at most 64 KiB (65,536
UTF-8 bytes) for a session and 512 bytes for a turn (`HOST_CONTEXT_MAX_BYTES`).
The session's bound was 32 KiB until a host moved rules out of its always-loaded
guidance only to fit it, then 40 KiB until a host's new rules had no room left
under it, then 48 KiB until a host's guidance left it less than 4 KiB of spare
room; it is raised so a host keeps its rules whole.
An oversized contribution never costs the project its Genesis guidance: Genesis
keeps its own composition whole and cuts only the host's contribution, after its
last whole line that fits, ending it with a line that tells the agent the rest is
missing, and returns a `HOST_CONTEXT_TRUNCATED` warning with the sizes for the
host to log. `boundedHostContext(text, scope)` applies the same bound, for a host
that delivers its contribution without Genesis. Keep a contribution well below
the bound: whatever is cut is lost to the agent.
These bounds apply to the host contribution, not the complete composed guide.
Provider-specific delivery limits still apply to that complete guide.

When the project-local Codex, Claude Code or OpenCode adapter runs in a separate process,
the host can configure that same one-driver boundary without adding another
prompt compositor:

```text
GENESIS_HOST_CONTEXT_RESOLVER=/path/to/host-context-resolver
GENESIS_HOST_CONTEXT_RESOLVER_DATA={"registry":"/runtime/host-sessions.json"}
```

For `genesis hook session`, Genesis invokes that one executable with bounded
JSON on stdin:

```json
{
  "scope": "session",
  "providerSessionId": "native-session-id",
  "data": { "registry": "/runtime/host-sessions.json" }
}
```

For `genesis hook turn`, the input has the same shape with `scope: "turn"`.
The executable returns exactly one JSON result:

- `{"kind":"unclaimed"}`: this native conversation is not managed by the host;
  Genesis delivers its standalone guide.
- `{"kind":"contribution","text":"..."}`: Genesis composes this bounded host
  contribution with its own session guide (or bounded turn contribution).
- `{"kind":"delivery","text":"..."}`: the host owns the complete session
  delivery; Genesis forwards it without adding its standalone copy. Empty text
  means the host already delivers through a native system field. This result
  is valid only for session scope.

A validated complete host delivery is resolved before CLI project-format, Git
root, or Stack inspection. Unclaimed conversations and host contributions retain
the normal project diagnostics and composition. The resolver runs once per hook.

Malformed results and configured-resolver failures fail the hook. An unavailable
claimed owner must fail rather than returning `unclaimed`. Ownership belongs to
the native conversation: these results do not change project hook files, so
independent CLI and managed conversations can use the same project. The host
owns durable bindings, ancestry verification and restoration across reconnection.
No host framework dependency is added to Genesis.

Codex and Claude Code
hook input and OpenCode's transform callbacks supply the native session id;
Genesis extracts that id but does not understand the host registry or the
provider's prompt-placement rules. The Codex and Claude prompt hooks and OpenCode message
transform place a nonempty turn result separately from authored user text. If
no resolver is configured, all turn paths are empty and the adapters render
ordinary Genesis session context exactly as before.

A host that has no turn contribution can set `GENESIS_TURN_CONTEXT_ENABLED=0`.
The OpenCode adapter then skips the turn subprocess, and `genesis hook turn`
returns empty output without calling the resolver. Session guidance remains
active. Otherwise, OpenCode caches the latest user message's turn result,
including an empty result, and clears it on compaction or deletion.

OpenCode hook failures carry `GENESIS_HOOK_FAILURE` followed by JSON containing
`scope`, `outcome` (`timeout`, `unavailable`, or `failed`), `elapsedMs`,
`timeoutMs`, `code`, `signal`, and bounded `stderr`. Known secret values from the
environment are redacted. The adapter's five-second deadline is independent of
Codex hook settings. A hook stopped at that deadline is a `timeout` even when it
handles the signal and exits 0: its output was cut off, so it never reads as an
empty answer. A host can render these fields as an actionable failure
instead of displaying the runtime stack.

The OpenCode session adapter also includes verified native `parentSessionIds`
in `GENESIS_HOST_CONTEXT_INPUT` for host command shims and in the resolver
request when present (at most 32 IDs). The resolver receives the actual child's `providerSessionId`; Genesis does not interpret a
host's ownership rules.

After updating Genesis, hosts can inspect all generated integrations with
`inspectAgentIntegrations({ projectRoot })` and refresh them with
`syncAgentIntegrations({ projectRoot })` under ordinary source-write admission.
These finite operations cover Codex hooks, Claude settings and the OpenCode
plugin. Synchronization preserves unrelated settings and hooks and returns
`status` and `changedFiles`; it does not migrate authored project contracts.
The individual OpenCode inspection/sync exports remain available to callers
that own only that integration. A running provider picks up changes through its
native reload lifecycle. `genesis init` and migration install all three adapters.

Tasks are `start`, `adopt`, `work`, `program`, `blueprint` and `describe`, one per
pass (`deslop` and `review`, tasks before they were passes, among them) and the
Master pass's; `inspectPasses()` lists the passes.
`start` is the host-independent first conversation: it classifies an initialized
project from its selected Stack and Git-visible project paths without building
the code index. A new project gets the product questions and live Stack and
engineering-profile catalogs. An existing project gets none of that
new-project launcher or catalog: its opening JSON contains the full Blueprint,
selected component summaries, and only bounded Program status, subsystem names,
and a module count. The complete effective Guidance remains present once under
component headings. Exact Program modules, sources, project contracts, indexed
functions, verification commands, and skills are deferred to `genesis context
<relevant-path...>`. A new technology request goes through `genesis stack list`
before selection. For an existing uninitialized codebase it owns
the adoption recommendation as part of the same portable prompt. A host sends this prompt on the
first chat turn; it does not recreate the questions or Stack catalog.
`describe` creates or refreshes the complete Blueprint and useful Program in one
agent task. `review` is the generic review contract a host gives an agent after
a piece of work. Besides comparing Blueprint, code, Program and tests, it has
the agent judge the tests: the relevant ones run and pass, with what ran and
what was not verified reported; changed behavior has new or updated tests,
written in the review; and a change that deletes, skips or loosens a test, or
raises a time limit, is a finding. The suite itself (its speed, cost, isolation
and every test file) belongs to the Test pass. It points at the project skill's verification section and the sanity
checks guide rather than restating them, and fixes each defect after writing
the test that fails without the fix. The host owns
the agent and its interaction. Genesis owns only transparent prompt
construction and deterministic project operations.

## Instruction sources

Genesis keeps each instruction at one useful level:

- `skills/genesis-*/` (the project and Program skills, one skill per pass and
  the Master pass's) are the reusable workflow sources copied into each
  project's `.agents/skills/` directory.
- `prompts/<task>.txt` is a task launcher. `start.txt` is only the common opening
  seam; one of its new, existing, or existing-uninitialized launchers is appended
  after classification. Each launcher states only its own project kind's work.
- a declared Stack package's `stacks/pieces/<component>.md` supplies concise Description, supplemental
  Guidance, Adoption requirements, initial operation proposals, Deslop overlays,
  structural Indexers, and an optional authoritative Agent Skill source.
- `genesis/blueprint.md`, `genesis/program/`, and `genesis/stack.md` are the
  project's own intent, explanation, and selected technical composition.
- `genesis/collaboration.md` selects Genesis-owned tone, response-length,
  assumed-experience, explanation-style, and long-checks instructions plus
  optional authored project requirements.
- `profiles/engineering/*.md` owns the installed versioned engineering
  profiles. `genesis/engineering.md` selects one profile and records explicit
  project requirements. A universal complexity gate is composed ahead of the
  selected profile in every implementation and cleanup path.
- The generated JSON block contains current structural facts and warnings.

Detailed technology manuals belong to the technology's authoritative
documentation, which Stack prose may link directly. A technology may also
offer a separately installable Skill with its own `references/` directory.
Concise rules needed in project prompts belong in Stack `Guidance`; they are
composed dependency-first without semantic blending and retain a heading for
each contributing component.

## Existing projects

`genesis adopt [product guidance...]` is the explicit starting point for a
nonempty project. It preserves source, calls the same idempotent initialization
used by `genesis init`, and prints an `adopt` prompt for the current agent to
follow. Adoption first records observed Stack components, follows the
preparation prompt returned by selection so their technology-specific `##
Adoption` requirements and proposed project contracts are visible, translates
those contracts to match the application's evidenced reality, and then creates
one Blueprint and subsystem-oriented Program.

Adoption does not upgrade an application's technology foundation. Materialized
component proposals are starting candidates, not evidence. Older or otherwise
different applications receive complete project-owned environment/resource,
Verification, and consumer-owned opaque declarations that match source reality.
Genesis does not interpret those opaque bodies; the consumer's schema and
technology skill determine what must be preserved.

Codex users can run `genesis codex install` once to install the packaged
Genesis discovery plugin. Its `SessionStart` hook executes before the first
user prompt. In a nonempty Git repository without `genesis/blueprint.md`, it
asks the assistant to recommend project preparation in product language. It
does not perform adoption automatically. If the user accepts, Codex runs the
command itself and follows its returned prompt in the same conversation. Other
hosts can call `adoptProject()` and send its `prompt` directly.

Codex, Claude Code and OpenCode can use the project-local adapters installed by `genesis
init`. All receive the same short operating guide for a new session and after
compaction. The Codex session hook sets `additionalContextLimit: 0` so native
truncation cannot remove part of the bounded guide or host contribution.
Codex and Claude Code use `SessionStart` for startup, resume, clear, and compact events.
Claude's generated session hooks use `genesis hook session --claude-part <1-12>`.
Claude caps each hook output at 10,000 characters, so the hooks deliver the
unchanged guide in numbered parts of 9,000 characters below that limit. There
are enough of them (12) for the project guidance at its 36,000-character cap
beside the host's part at its 64 KiB bound. Empty parts emit nothing. A guide
above the 108,000 characters the parts carry delivers an explicit
guidance-unavailable warning instead of a partial guide; it gives the host's
part and the project guidance's sizes and names the one over its own bound.
Part 1 alone renders the guide, once per session start, into
`.git/genesis/claude-session/<session id>.json` with its hash; the other parts
wait up to 10 seconds for it, check the hash and slice it, and render the guide
themselves, with a `CLAUDE_SESSION_RENDER_UNAVAILABLE` warning, when it does not
arrive or does not match. Renders older than a day are removed. Claude does not enforce startup hook stop
requests; this warning instructs the model to report the problem before work,
and is not a runtime admission control. Turn guidance is already bounded at 512
bytes and uses the ordinary turn command. This is provider transport only;
composition and the host bridge remain shared.
Claude settings preserve unrelated hooks and configuration. The common operating
guide lists installed project skills and their canonical `.agents/skills/` paths;
an agent reads the relevant skill before following its workflow. Genesis exposes
the canonical skill directories to Claude through relative `.claude/skills/`
links, so native skill commands use the same files. Skills synchronization adds
new links and removes only its exact dangling links; existing native Claude
skills are preserved and reported as overrides.
OpenCode renders once per session, keeps that value active in its stateless
model requests, and rerenders after its `session.compacted` event. No
adapter records a user message, authorizes edits, intercepts completion, or
requests another model turn. Selected `Post-change` contributions are included
in the original implementation prompt, whose project skill also keeps
intentional Blueprint and affected Program changes aligned.

An out-of-process host may configure the single resolver described above. Each
adapter passes only its native session id to Genesis; Genesis sends that id,
the requested lane, and explicitly configured opaque data to the resolver.
Session output is composed with the stable guide; turn output remains a small
untrusted item beside a selected real user turn. This is one process bridge,
not a driver or plugin registry.

Hosts that own a persistent provider conversation can call
`projectSessionContext()` directly and pass at most one explicit host driver.
The complete result includes Genesis Collaboration and Engineering guidance and
has a stable identity. `projectTurnContext()` calls that driver only for a real
turn selected by the host and labels its separate result untrusted. Hosts use
`sessionContextInstalled: true` for task prompts only after installing the
session result; the default command-line prompt remains self-contained.

The operating guide dynamically lists only the component ids in the currently
available Stack catalogs. The naked CLI uses an explicitly installed
first-party `genesis-stack` package as its initial catalog without exposing the
package name to the agent or scanning arbitrary packages. When the user names
an unselected technology that exactly matches a listed component, the agent
confirms before adding it. A confirmed selection uses the ordinary `stack add`
operation, applies dependency closure, synchronizes any component-declared
skill, materializes missing operation proposals into the project Stack, and
prints a one-time preparation prompt. The agent follows that prompt in the same
task, satisfying every heading or replacing a complete section with evidenced
reality. It then uses `genesis context` for exact project contracts and
path-local guidance. Genesis never infers an install command from a component
id. A declined or unmatched choice continues with authoritative technology
documentation.

Deslop is an explicit prompt task available to any host or command-line user.
With no scope it cleans up the agent's own changes for the current task,
committed or not; an explicit commit, first-parent count or exact range takes
precedence. A dirty worktree is allowed: unrelated edits and existing staging
are kept, and the cleanup is left as ordinary uncommitted work, except in the
Deslop pass's own runs, which commit as they go. Genesis owns that invariant contract. Selected Stack
`Deslop` prose and applicable technology skills enrich the cleanup without
changing its scope or behavior-preserving boundary. When the installed Deslop
skill is invoked by a direct agent request, it generates this canonical prompt
once in the same turn so those effective Stack instructions are present. A
prompt whose Genesis context already identifies the Deslop task is followed
directly and never generated recursively.

A UI pass is an explicit prompt task with the same scope rules, plus a named
section or the whole app. Selected Stack `UI pass` prose supplies the design
rules and the method for each scope; the installed `genesis-ui-pass` skill
generates the canonical `ui-pass` prompt once, like Deslop's. A host offers it
only when `inspectPromptTasks()` reports Stack guidance for `ui-pass`; see
[UI pass](ui-pass.md).

The identity, quality, data, security, user experience, speed and test passes are
explicit prompt tasks of the same family, whose default scope is the whole
app. A host lists every pass, with its title, description, recommendation hint, last run
and the runs it offers, through `inspectPasses()` or `genesis inspect passes
--json`, instead of naming them itself, and sends a run's `request` as written:
a pass offers its run over the whole app and, once it has completed, its run
over the changes since then, and every run reads every file of its scope.
Genesis recognises its own run requests and adds the run's `PASS RUN` scope and
its `PASS LEDGER` section. Every pass prompt, whatever its
request, carries the `PASS REPORT` section, so its report states what it read
in full and what it only searched, with its coverage in numbers, and calls a
run whole only when it covered all of its scope. It also runs the whole test
suite once, at the end, only with the person's OK. A pass's own run is its own
procedure, `genesis pass` (see [The pass procedure](passes.md#the-pass-procedure)):
its last step, `genesis pass finish`, records the pass once every step's
marker is present, and commits the record alone. A host that sets
`GENESIS_PASS_COMMAND` has the prompts name its own command instead.
`genesis passes done --request "<the run's request>" --commit` stays for
recording by hand: it records the passes that run ran, recognised as its
prompt recognises them; a request that is not a pass run records nothing and
exits with status 3. The pass's next run since it counts from the commit that
carries the record, so the host keeps that commit apart from later work, as
Vibe64's Save does. A host that chains passes, as the Master
pass does, asks about the whole suite once, after the last one. A pass the Genesis that
serves the project cannot run carries `unavailable` and no runs. Each pass's `sinceBase` gives the
request, and its deep form, of a run over the changes since a base commit the
host chooses (`{base}` stands for it), such as where a piece of work started;
Genesis scopes that run to the base and never records it. The listing's `master` entry is
the Master pass: a host sends its run's `request` for every pass, or its
`selectedRequest` with the chosen pass titles in place of `{passes}`, and the
`master-pass` prompt lists each pass's own run request in its `MASTER PASS`
section; see [Passes](passes.md).

The visual identity pass (`identity-pass`) and the UI masterclass pass
(`ui-masterclass-pass`) run only when a person asks for them by name: their
`recommend.when` is `on-request`, which a host never suggests or schedules,
their `sinceBase` is null and their base requests are refused, so a host never
runs them after a plan, and the Master pass's `passes` leave them out, listing
them under `master.onlyWhenNamed`, so a host's "every pass" never includes
them. A host offers them only for a person to ask for; see
[Passes](passes.md) and [UI masterclass pass](ui-masterclass-pass.md).

Once Codex identifies relevant source, `genesis context <path...>` returns only
Program modules citing those paths plus the effective engineering approach,
concise selected Stack guidance, exact project-owned Stack contracts, the
functions structurally indexed in those paths, available Agent Skill catalog,
and verification commands. `genesis index <name-or-path>` searches the complete
current function inventory and refreshes `.genesis/machine-city.json` and
`.genesis/program-city.json`. No model call or semantic subsystem guess is
involved.

`genesis init` installs every Genesis workflow skill (`CORE_SKILL_NAMES`) under
`.agents/skills/`. `genesis stack add` also installs any complete authoritative
Agent Skill directory declared by selected components. Generated prompts name
matching `SKILL.md` entrypoints rather than eagerly embedding their references.
This follows Agent Skills progressive disclosure and keeps official or
user-installed generic technology skills independent.

Matching files under `genesis/stack/<component>.md` may add to or override that
selected component's Description, Guidance, Adoption, Post-change, Deslop and
pass fields (the list `genesis --help` prints under Project customization).
Effective Guidance is used by work, review, Program, describe, Deslop,
and path-context generation. Effective Post-change work is composed into the
implementation prompt, while Deslop guidance remains cleanup-only. Effective
Adoption guidance is included only in the adoption workflow. Each reaches a
prompt once, in its own section (`SELECTED STACK GUIDANCE`, `SELECTED STACK
ADOPTION GUIDANCE`); the JSON context names the components by id, description
and requirements without repeating their text.
