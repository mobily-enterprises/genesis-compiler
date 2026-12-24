# Choose an engineering approach

Lets people set how conservatively their project should be engineered without
embedding that preference in a host or technology Stack.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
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
only the profile and preserves those requirements, so it also repairs a file
whose recorded profile this Genesis does not install. Unknown or ambiguous
profiles are rejected. Project requirements go through the requirements
normalizer the collaboration approach shares: a Markdown heading line outside a
fenced code block, which would break the file's sections, is rejected, and a
`#` line inside one is requirement text.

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
The baseline's "Sanity checks" section states the checks the agent makes and
judges, with coarse outer limits that mark what is clearly broken rather than
targets. Request, job and test cost follows the rows handled rather than stored
history: list, batch and write paths are counted at a few rows and at a
realistic number, and whatever grows with the rows is fixed. Each read asks the
store for exactly the rows the code uses, with filters, existence checks and
counts in the query and pickers searching on the server. Tests take the time
their work needs: suite and slowest-file timings are read, test databases and
shared fixtures are prepared once per run, usually from a stored schema and
seed snapshot checked by a digest, with the full-history proof kept as one
separate check, and test files own their data, ports and files so they run in
parallel within the machine's test budget and identical runs agree. A refactor
lists its behaviors and their tests first and walks the list again afterwards. A
failing test is a defect to explain, never rerun, skipped, loosened, carried
as a baseline or called environmental (a missing tool or an environment's
refusal is a defect to fix, named), and a final run is one whole run of the
pushed tree, run only with the person's explicit OK, asked at the end once the
work is complete and its focused checks pass, in the session, never detached
to outlive it. Declared
constraints and protections are each tried with an input that breaks them,
authorization comes from the trusted context before validation answers, and a
change others depend on fails loudly where the old shape remains. One closing
rule lists what is wrong whatever the context, from silently capped reads or
reads narrowed in code to editing a migration that has run or a generated file
instead of its source, or stopping a process by name or pattern rather than the
pid the agent started. A
time limit catches a hang only: a slower-than-needed check is measured and its
cause fixed, never absorbed by a raised limit, retries, repeated calls or
smaller data. A copy made for a task (a worktree, a clone, a scratch build or
install) shares the project's installed dependencies and is removed as soon as
its work lands or is dropped, its branch kept; before making another, the agent
removes those it no longer needs and checks the disk has room, so a project's
own working state stays the size its work needs. Right after the complexity rules, the baseline's "Your own test
loop" section, which the session guide's opening list, the project skill, every
pass skill, the Master pass and `PASS REPORT` point to, says the agent's own
working checks follow the same rules: it iterates in few runs (all of a step's
changes, then one run of the narrowest covering test; new tests seen failing in
one batch; one started server and prepared database reused across runs). Its
one rule for passes: after each pass, lint and only the tests covering that
pass's changes, in one run (after a Data pass, the database tests too, since it
changes queries and migrations), and the whole suite once, at the end, after a
Master pass's last pass or a single pass's end. A
check of its own that is slow, runs files one at a time, rebuilds its database
each run or needs reruns is a defect it fixes first, or reports at once with
the numbers when that lies outside the task, and no pass, plan step or
requested check is skipped, shortened or lightened to save time. A last line
points to the genesis-project skill's
`references/sanity-checks.md`, which gives each check's examples and outer
limits on demand, so the always-loaded baseline takes at most 11,000 characters
of the 36,000-character session guide. Stack pieces name each stack's tools for the
checks; the baseline and guide stay stack-neutral. The guide's "Running on
more than one server" section says what software serving people over a network
keeps outside any one copy (written files, messages, sessions, rate limits,
scheduled jobs, settings) and when to tell the person an app runs on one
server only; each framework piece names its own switches for it. Its
"Environments" section says how deployed software tells development, staging
and production apart: one setting names the environment and decides
behaviour, the build mode stays separate, test runs keep the framework's own
test name set by its test runner, staging reaches real people only by email
and messages and only once the host says they use it,
each environment has its own data and keys, and a missing name refuses to
start; each framework piece maps it onto that framework's own names.
Project policy and explicit user requests still govern broad and final checks.
`focused.v1` is the safe default for a project missing the new file; `genesis
init` records that default without replacing existing authored material.

## Implementation map

- `parseEngineeringSource()` — validates the small project selection grammar.
- `engineeringProfile()` — resolves one installed versioned description.
- `readEngineering()` — combines the universal gate, selected profile, and project requirements.
- `selectEngineeringProfile()` — atomically changes only the recorded profile.
