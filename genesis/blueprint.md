# Blueprint

Genesis is an agent-independent codebase companion. It turns a person's product
intent and optional request into a complete prompt for the coding agent they
already use. It also performs the small deterministic operations needed to
inspect and verify an ordinary local Git project.

The person describes the product in a non-technical Blueprint and may select a
Stack. Stack components contribute technology guidance, external-resource
requirements, explicit cleanup advice, and verification commands without
putting technology-specific behavior in Genesis core. The generated work prompt
may use an existing Program explanation, but code and executable checks remain
the implementation evidence.

Program is maintained through an explicit prompt. It explains only meaningful
public operations while hiding incidental helpers and framework plumbing.
Conceptual directories form explanatory subsystems independently of language
or source layout. A Program module may also record a short informational map of
the important helpers needed to change its operation. Program is ordinary
reviewable Markdown, not authority or a claim of semantic currency. Projects
may add to or override a selected Stack component's Description and Deslop
guidance through a matching technology file below `genesis/stack/`.

People can also generate a read-only review prompt that asks their agent to
compare Blueprint, code, Program, and tests, identify contradictions or gaps,
and distinguish evidence from inference.

An existing codebase can adopt Genesis without importing, moving, or replacing
its implementation. Adoption initializes the explanatory files and hooks, then
returns the prompt for creating its initial Blueprint and Program. On a large
codebase, the person's agent may divide inspection among subagents when useful,
but must reconcile their findings into one coherent explanation and identify
anything left uncertain.

Running `genesis init` installs project-local Codex hooks without selecting any
technology. Codex receives a short Genesis operating guide, can resolve relevant
Program and Stack context after locating source paths, and receives one bounded
behavior-preserving cleanup continuation after a turn changes project files.
Selected Stack pieces enrich cleanup; without them, only the default Deslop
instructions apply. Genesis does not start an AI agent; the host already in use
owns the interaction. The person reviews or restores edits with Git. Genesis
reports structural facts and exact verification commands without claiming
universal convergence, exhaustive coverage, or whole-product correctness.
An optional Codex discovery plugin runs at session start and strongly recommends
adoption when an existing nonempty Git project has no Genesis Blueprint; it
never performs adoption without the person's approval.
