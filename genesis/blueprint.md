# Blueprint

Genesis is an agent-independent codebase companion. It turns a person's product
intent and optional request into a complete prompt for the coding agent they
already use. It also performs the small deterministic operations needed to
inspect and verify an ordinary local Git project.

The person describes the product in a non-technical Blueprint and may select a
project-wide engineering approach. Every approach keeps implementation easy to
reason about, minimal, and tied to current requirements. When good software
would require material additional complexity, the agent explains why a direct
design is insufficient and asks before proceeding. People may choose stronger
compatibility, operational, security, or reliability expectations and record
specific project obligations without turning advanced techniques into an
automatic default.

The person may also select a Stack. Stack components contribute technology guidance, external-resource
requirements, explicit cleanup advice, authoritative Agent Skills, structural
code indexers, and verification commands without putting technology-specific
behavior in Genesis core. A Stack may also contain arbitrarily named,
consumer-owned sections. Genesis composes and transports those sections
unchanged but never interprets or executes them. The consumer that names a
section owns its schema, validation, runtime mapping, action, and proof. This
keeps project operations open-ended across web, native, library, desktop,
firmware, and future software. A project section replaces component defaults;
competing component declarations are reported rather than guessed or merged.
General external-resource requirements remain declarations rather than
provisioning instructions. A Stack may also declare project-relative
environment files that a host can materialize from its own resolved values.
Genesis returns only their formats and paths; it never reads values, writes
environment files, or stores secrets.
Genesis installs its own workflow skills and any explicitly declared selected
technology skills below `.agents/skills/` while preserving skills owned or
customized by the project. Selecting a technology does not imply that it owns a
Skill, and Genesis does not replace generic official technology skills with its
own variants. Concise Stack Guidance applies across implementation,
explanation, review, and cleanup whether or not the piece declares a Skill,
without becoming verification evidence. The generated work prompt may use an
existing Program explanation and function inventory, but code and executable
checks remain the implementation evidence.

Program is maintained through an explicit prompt. It explains only meaningful
public operations while hiding incidental helpers and framework plumbing.
Conceptual directories form explanatory subsystems independently of language
or source layout. A Program module may also record a short informational map of
the important helpers needed to change its operation. Program is ordinary
reviewable Markdown, not authority or a claim of semantic currency. Projects
may add to or override a selected Stack component's Description, Guidance,
Adoption, Post-change, and Deslop fields through a matching technology file
below `genesis/stack/`. Post-change contributions from every selected component
become one optional bounded work step before explanation and cleanup, so their
resulting changes are included in both.

Genesis maintains two derived views. Machine City is a detailed structural map
of source files and the public and internal functions found by selected Stack
indexers. Agents can query it before creating another helper or operation so
they reuse established behavior where appropriate. Program City is a simpler
map of conceptual subsystems and their public Program operations. Both are
replaceable navigation data, not authority, proof of duplication, or claims of
complete runtime behavior. Vibe64 and other hosts may render the same JSON
without owning a second private extraction system.

People can also generate a read-only review prompt that asks their agent to
compare Blueprint, code, Program, and tests, identify contradictions or gaps,
and distinguish evidence from inference.

Each initialized project records the format of its Genesis files. Genesis
reports when that format differs from the format understood by the running
tool, including a concrete action that a host can follow. Recognized older or
previously unversioned projects can be advanced deterministically; projects
created by a newer Genesis are never downgraded. Initialization remains the
starting point for a new project and does not silently reinterpret legacy
Genesis material.

An existing codebase can adopt Genesis without importing, moving, or replacing
its implementation. Adoption initializes the explanatory files and hooks, then
returns the prompt for creating its initial Blueprint and Program. On a large
codebase, the person's agent may divide inspection among subagents when useful,
but must reconcile their findings into one coherent explanation and identify
anything left uncertain.

Running `genesis init` installs Genesis workflow Agent Skills and project-local
Codex hooks without selecting any technology. Codex receives a short Genesis
operating guide, can resolve relevant Program and Stack context after locating
source paths, and silently records every repository it will edit only when the
person requested an implementation. This is internal workflow bookkeeping, not
a second request for permission. Only recorded turns that change project files
receive separate bounded post-change work, explanation, and behavior-preserving
cleanup across all affected repositories. Selected Stack Guidance enriches
those steps; Post-change fields supply the optional work and Deslop fields
further enrich cleanup. The cleanup response itself ends the sequence with a
concise account of what happened. Follow-up work remains confined to the
recorded implementation and its optional post-change additions: later unrelated
edits are not swept into cleanup, and overlapping edits made after that scope is
established are reported and left untouched. An interrupted implementation
remains eligible for later cleanup, but a new question, explanation, review, or
diagnosis-only turn does not inherit implementation authority or start that
cleanup. Without selected components, the optional post-change step is skipped
and only the `genesis-deslop` skill applies to cleanup.
Genesis does not start an AI agent; the host already in use owns the interaction.
Genesis does own the first project prompt: new projects begin with questions
about what the app is for and relevant choices from the current Stack catalog,
while existing projects begin by asking what the person wants to understand or
change. A project with no implementation and no selected Stack remains in that
opening conversation even after its Blueprint gains a description. Technology
is never silently selected; the person's choice is applied through the ordinary
Stack command before technology-specific work begins.
The person reviews or restores edits with Git. Genesis reports structural facts
and exact verification commands without claiming universal convergence,
exhaustive coverage, or whole-product correctness.
An optional Codex discovery plugin runs at session start and strongly recommends
adoption when an existing nonempty Git project has no Genesis Blueprint; it
never performs adoption without the person's approval.
