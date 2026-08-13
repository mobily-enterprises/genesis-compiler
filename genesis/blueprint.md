# Blueprint

Genesis is a codebase companion. It turns a person's product intent into direct,
controlled work in an ordinary local Git project, simplifies that work, runs
the concrete checks selected by the project's technology, and maintains a
small human-readable explanation of the codebase.

The person describes the product in a Blueprint and selects a Stack. Genesis
may use an existing Program explanation to help change the code, but code and
executable checks remain the implementation evidence. Program is refreshed
after work and explains only meaningful source boundaries while hiding private
helpers and framework plumbing. Source directories form explanatory
subsystems.

Failures preserve local changes and enough phase and Codex-thread state to
continue. The person reviews or restores changes with Git. Genesis reports
what it observed and what commands passed without claiming universal semantic
convergence, exhaustive ownership, or whole-product correctness.

People can see concise reasoning progress and steer or interrupt the current
exact model turn. Genesis may run a plain local Codex app-server or connect to
an existing addressable app-server and idle thread.
