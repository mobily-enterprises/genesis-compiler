# Choose a collaboration approach

Lets a project state how its coding agent should communicate without storing
those preferences in one host or repeating them in every user message.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
- Main: `src/index/collaboration.js`
- `src/index/contracts.js`
- `src/index/paths.js`

## Public contract

`inspectCollaboration()`, `setCollaboration()`, and `genesis collaboration
show|set` expose one portable `genesis.collaboration.v1` declaration.
`inspectCollaboration({ projectRoot, rootMode })` discovers the Git worktree by
default; `rootMode: "directory"` reads an explicit absolute project root
without starting Git.
`genesis/collaboration.md` records one supported tone, response length,
assumed-experience level, explanation style, and long-checks handling plus
optional project-specific requirements. Genesis owns the choices and their
concise instruction strings; the long-checks choices also carry a short
description of their tradeoff.
The expanded guidance applies those choices to every user-facing message,
including progress updates and final responses. Technical depth and terminology
follow the configured experience level. Updates describe concrete progress,
findings, decisions, or blockers; they avoid routine announcements about
following guidance and unsolicited assurances about unrelated behavior staying
unchanged. Process and scope explanations remain available when requested or
relevant to a decision or blocker, in the configured style.

The Long checks choice sets how agents run test suites, builds and other long checks.
`conservative` runs each as one unattended, time-limited command, never
detached without a way to follow and stop it, whose complete output goes to a local file and which ends with a single completion
signal; agents do not watch it while it runs and pass this on to delegated
agents. `normal` lets agents follow progress and stop a clearly broken run
early while still keeping full output in files. The rules both share stay in the
Engineering baseline. The choice is the person's: the default skeleton and
writes that do not pass `longChecks` leave `## Long checks` absent, and
`longChecks` reads as `null`. The guidance for that unset state asks the agent
to put both options and their tradeoffs to the person once, early, before the
first long check, to record the answer with a `genesis collaboration set`
command that keeps the current choices, and to follow `conservative` meanwhile.
A recorded choice replaces the question with that option's guidance.

Authored requirements are preserved after newline and outer-whitespace
normalization beneath one fixed framing sentence; Genesis does not paraphrase
or infer more instructions from them. `- Nothing.` omits that block. Unknown
choices (with the valid choices listed), missing required sections, duplicate
sections, Markdown headings in authored requirements outside fenced code
blocks, and excessive requirements are rejected before source changes; a `#`
line inside a fenced code block is requirement text. The engineering approach
reads its requirements through the same normalizer, so both files accept and
refuse the same requirements.
Mutation is atomic and preserves fields not supplied by the caller.

## Implementation map

- `parseCollaborationSource()` — validates the complete source grammar.
- `collaborationGuidance()` — expands selected choices, asks for an unset Long checks choice, and frames authored requirements.
- `readCollaboration()` — returns the normalized declaration, named choices, and guidance.
- `setProjectCollaboration()` — validates and atomically writes one changed declaration.
