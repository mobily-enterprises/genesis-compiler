# Choose a collaboration approach

Lets a project state how its coding agent should communicate without storing
those preferences in one host or repeating them in every user message.

## Sources

- `src/index.js`
- `src/cli.js`
- Main: `src/index/collaboration.js`
- `src/index/contracts.js`
- `src/index/paths.js`

## Public contract

`inspectCollaboration()`, `setCollaboration()`, and `genesis collaboration
show|set` expose one portable `genesis.collaboration.v1` declaration.
`genesis/collaboration.md` records one supported tone, response length,
assumed-experience level, and explanation style plus optional project-specific
requirements. Genesis owns the choices and their concise instruction strings.
The expanded guidance applies those choices to every user-facing message,
including progress updates and final responses. Technical depth and terminology
follow the configured experience level. Updates describe concrete progress,
findings, decisions, or blockers; they avoid routine announcements about
following guidance and unsolicited assurances about unrelated behavior staying
unchanged. Process and scope explanations remain available when requested or
relevant to a decision or blocker, in the configured style.

Authored requirements are preserved after newline and outer-whitespace
normalization beneath one fixed framing sentence; Genesis does not paraphrase
or infer more instructions from them. `- Nothing.` omits that block. Unknown
choices, missing sections, duplicate sections, headings inside authored
requirements, and excessive requirements are rejected before source changes.
Mutation is atomic and preserves fields not supplied by the caller.

## Implementation map

- `parseCollaborationSource()` — validates the complete source grammar.
- `collaborationGuidance()` — expands selected choices and frames authored requirements.
- `readCollaboration()` — returns the normalized declaration, named choices, and guidance.
- `setProjectCollaboration()` — validates and atomically writes one changed declaration.
