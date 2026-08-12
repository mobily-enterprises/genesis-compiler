# Blueprint

## Purpose

Genesis helps people turn a product idea into a working application and keep
that application aligned as both the idea and the application evolve. It is
useful for new products and for established projects with valuable existing
work. A person can use Genesis directly, or a development environment can
include the same experience within its own workflow.

## Product intent and technology

Genesis keeps the description of what the product is for separate from the
technology used to make it. The Blueprint is the high-level English
description of the whole product. Agreed product behaviour is derived from
that description, while technology choices guide how the application is
realised. Existing implementation and technology cannot silently invent or
override product meaning.

Changes to product intent, agreed behaviour, technology, and the working
application remain visible and reviewable. When two descriptions disagree,
Genesis presents the disagreement and lets the user choose the authority; it
does not silently merge them or choose a winner. A successful result need not
reproduce an earlier architecture. It may be organised very differently as
long as it faithfully provides the same accepted product behaviour.

## Guided project evolution

Genesis gives a clear view of the project's current state, the work still
needed, and one meaningful next action. Inspection does not alter the project.
Each action advances at most one reviewed change and then returns control to
the user. Proposing, approving, and applying a change remain distinct, so an
unreviewed proposal never becomes accepted work by accident.

When the project is current, Genesis says so without inventing more work. When
progress depends on a decision or correction, it explains what is needed. A
new product can move from its initial description to an agreed design,
technology choices, and a working application without hiding the review
boundaries between them.

## Established projects

Genesis can bring an existing application under stewardship without treating
its current shape as the definition of the product. It studies what is there
and proposes a complete account of the product and the work needed to manage
it. Valuable existing work is preserved unless the user accepts a change that
explicitly replaces it.

Adoption makes uncertainty visible instead of filling gaps with guesses. If
the project changes during adoption, or an important decision is missing,
Genesis pauses with a useful explanation. Work that was safely completed can
be retained after an interruption without putting unfinished changes into the
application.

## Quality stewardship

Genesis checks proposed application changes against the accepted product and
the chosen technology. Changed work receives an automatic quality review that
looks for needless duplication, accidental complexity, unclear design, and
obvious weaknesses. The review improves only the work in question and
preserves accepted product meaning. Good work may remain unchanged.

Implementation discoveries cannot quietly expand the product. If a discovery
reveals genuinely new product behaviour, that behaviour returns to the normal
product review before it is accepted. Changes in quality expectations are
also made visible when they require renewed attention.

## Assisted work and control

During assisted work, Genesis provides concise explanations of current
progress. The user can correct the active work or ask it to stop. A correction
applies only to the work that is active at that moment and never leaks into a
later task. If that work has already ended, Genesis says so clearly.

The same progress and control are available when Genesis is used directly or
through another development environment. An integrating environment can show
the current state, present the next action, display progress, and pass along a
user’s correction or stop request without changing Genesis's review promises.
Assisted work receives only the information and authority needed for its
current task; it does not inherit unrelated conversations, memory, access, or
unfinished work from the surrounding environment.

## Safety and recovery

Genesis protects accepted work from concurrent changes, stale proposals, and
unexpected results. It refuses to apply a change when the facts on which that
change was reviewed are no longer current. Rejected work cannot later appear
as accepted work without a fresh review.

Interrupted or failed work either continues from a state Genesis can trust or
ends with practical recovery guidance. Unfinished proposals can be abandoned
without altering the application. Across direct and embedded use, Genesis
keeps product authority explicit, existing work precious, changes reviewable,
and recovery understandable.
