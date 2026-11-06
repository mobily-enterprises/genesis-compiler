# Choose an engineering approach

Lets people set how conservatively their project should be engineered without
embedding that preference in a host or technology Stack.

## Sources

- `src/index.js`
- `src/cli.js`
- Main: `src/index/engineering.js`
- `src/index/contracts.js`
- `src/index/paths.js`
- `profiles/engineering/baseline.md`
- `profiles/engineering/focused.v1.md`
- `profiles/engineering/durable.v1.md`
- `profiles/engineering/high-assurance.v1.md`

## Public contract

`listEngineeringProfiles()`, `inspectEngineering()`,
`setEngineeringProfile()`, and `genesis engineering list|show|set` expose one
installed versioned catalog. `genesis/engineering.md` records exactly one
profile and optional project requirements in portable source. Selection changes
only the profile and preserves those requirements. Unknown or ambiguous
profiles are rejected.

Every profile inherits a universal complexity gate: implementation remains easy
to reason about, minimal, targeted, and free of speculative advanced machinery.
When a concrete requirement makes material complexity necessary, the agent must
explain why the direct design is insufficient and ask before writing it.
The shared baseline also directs focused verification, batched setup and
compact evidence, including targeted browser observations and meaningful visual
checkpoints instead of repeated full-page output. Long checks are bounded by a
time limit. Complete logs remain in local artifacts; agents preserve
exit status and startup/cleanup failures while reading only the evidence needed.
Whether an agent watches a long check while it runs is the Collaboration
approach's Long checks choice, not part of the baseline.
The baseline also keeps request, job and test cost proportional to the rows
handled rather than to stored history: a list reads each table once, a write
decides access once, and visibility checks are bounded by the rows read. List,
batch and write paths get a realistic-count test under a fixed query or time
budget; test databases and shared fixtures are prepared once per run from a
stored schema and seed snapshot checked by a digest, never by replaying the
migration history, with the full-history proof kept as one separate check.
A time limit catches a hang only: a slower-than-needed check is measured and
its cause fixed, never absorbed by a raised limit, retries, repeated calls or
smaller data.
Project policy and explicit user requests still govern broad and final checks.
`focused.v1` is the safe default for a project missing the new file; `genesis
init` records that default without replacing existing authored material.

## Implementation map

- `parseEngineeringSource()` — validates the small project selection grammar.
- `engineeringProfile()` — resolves one installed versioned description.
- `readEngineering()` — combines the universal gate, selected profile, and project requirements.
- `selectEngineeringProfile()` — atomically changes only the recorded profile.
