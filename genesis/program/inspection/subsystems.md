# Inspect authored subsystems

Connect architectural responsibilities to operations and declared data without
making a host infer ownership from source directories or database names.

## Sources

- Main: `src/index/subsystems.js`
- `src/index/program.js`
- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`

## Public contract

`inspectSubsystems({ projectRoot, rootMode, stackPackages })` and `genesis inspect subsystems --json`
return the `genesis.subsystems.v0` declaration, status, normalized entries and
identity. `rootMode: "directory"` reads an explicit absolute project root
without asking Git for it; the default discovers the worktree. Program
inspection reads the map at the root its caller resolved, never discovering it
again, and checks its Tables against the Stack read with the Stack packages its
caller passes. A missing or empty map leaves an existing Program unusable
(`SUBSYSTEMS_REQUIRED`) until the map assigns every module; with no Program
modules, a missing map is reported as `missing`. The next implementation prompt
asks the agent to author the map. Invalid grammar, duplicate ownership,
undeclared resources and invalid cross-subsystem data use fail with a diagnostic.
No database connection or application command is executed. Program inspection
checks that every declared operation exists and every module has one owner.
Responsibility descriptions and Program contracts retain their authored Markdown,
including paragraph breaks, list indentation, and code-block spacing, so hosts
can render them without reconstructing their structure.


A required `### Source` section supplies one `- Directory` entry with a
canonical backticked project-relative root, including `.`. Multiple roots,
traversal, absolute paths and duplicate owners are invalid. Maps without Source require authoring before they are valid. Stack discovery parents are defaults,
not an allowlist: agents may author a responsibility boundary elsewhere from
source evidence. The normal index preserves those declarations and verifies real
directory roots without following links. Program/data ownership remains authored. Every Program module has one owner,
even when a map was previously missing or empty. A module may cite another
subsystem’s source without gaining another owner. A ready map supplies the exact
indexed owner list; uncovered source is an actionable error, not a new owner.

Every Program module requires exactly one `- Main:` bullet in Sources. This
explicit main source is the implementation's reading anchor, not necessarily
an executable entry point. It must belong to the Program's owning subsystem;
the longest matching directory root decides ownership (`subsystemOwning()`,
which a prompt over changes also uses), so a nested subsystem's file cannot
anchor its parent. Missing or multiple anchors, missing source files
and ownership mismatches report actionable diagnostics. Every Program refusal
names the module and, where there is one, its line (`path:line:`), says what to
change and the form allowed (a Sources bullet is a backticked path alone, one of
them `- Main:`), and points to Program modules in `genesis --help`, which states that form. Other cited files may
belong to shared subsystems. Genesis never guesses an anchor from list order.
Program inspection and City facts expose the authored `mainSource` path to hosts.
Program inspection reads every module on each call and parses one again only
when its text changed (`textCache()`, by equality of the text, never a digest
or a time). It checks cited sources as `stat` would, from one listing of each
folder they sit in, leaving links, names a listing does not show and folders
it cannot list to `stat`.
