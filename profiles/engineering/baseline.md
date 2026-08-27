# Engineering baseline

- Every implementation must be easy to reason about and be the smallest targeted change that fully satisfies the known requirements.
- Prefer direct control flow, existing ownership boundaries, and established project or technology seams.
- Do not overengineer or overcomplicate the solution. Do not add speculative abstractions, layers, dependencies, infrastructure, compatibility paths, distributed patterns, cryptography, enterprise patterns, or other advanced machinery unless an explicit requirement or a concrete constraint makes it necessary.
- If good software requires material complexity beyond these rules, stop before writing it. Explain the requirement, why the direct design is insufficient, and the smallest added complexity proposed, then ask the user to approve or clarify the tradeoff.
