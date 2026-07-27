# Stack

## Components

- `nodejs` from `builtin:nodejs` at `sha256:451ccd9675ce006c986c379311a5d79c6fa55d6c13d9bfcdaf952e28544386f7`

## Provided

- Build `genesis-compiler` as a standalone Node.js package and command-line
  program.
- Use JavaScript ECMAScript modules.
- Provide an installed Python target adapter through the system `python3`
  interpreter without adding a Python package dependency.
- Keep Program Markdown readable and keep managed implementation persistent.
- Run Codex directly for AI-backed compilation.

## Execution environments

### Project

#### `project`

- Kind: `project`.
- Components: `nodejs`.
- Retains the compatibility environment for target-bound Program until every
  module has an explicit neutral realization.

#### `node-library`

- Kind: `library-host`.
- Components: `nodejs`.
- Runs inside a supported Node.js ECMAScript-module consumer.

#### `command-line`

- Kind: `command-line`.
- Components: `nodejs`.
- May use: `node-library` via `in-process`.
- Produces the `genesis` executable command.

#### `vibe64-host`

- Kind: `plugin-host`.
- Components: `nodejs`.
- May use: `node-library` via `in-process`.
- Loads through Vibe64's Node-compatible package descriptor boundary.

#### `build-tool`

- Kind: `build-tool`.
- Components: `nodejs`.
- May use: `node-library` via `build`.
- Prepares, tests, checks, and packages the distribution without becoming an
  application runtime.

## Environment

### `nodejs`

- Node.js itself imposes no application-specific runtime inputs. Declare actual
  application environment names without values, and keep secrets external.

### Project

- No application runtime variables are required.

## Seeding

### `nodejs`

- Use the project-selected package manager and commit its lockfile as the
  reproducible dependency authority.
- Declare the supported Node.js runtime range and module system in
  `package.json`. Do not infer CommonJS or ECMAScript modules independently in
  different files.
- Prefer a selected framework's native scaffolder over hand-writing an
  imitation. When no applicable scaffolder exists, create the minimum package
  and executable or library boundary directly.
- A clean checkout must be preparable using only retained project files and
  declared environment inputs.

## Development

### `nodejs`

- Treat package exports and executable commands as externally meaningful
  boundaries. A JavaScript export used only by one production module or by
  tests remains private implementation unless the project deliberately exposes
  it.
- Supported executable configuration loaded directly by Node.js, a package
  manager, or a build or test tool is a Program primary even when ordinary
  source does not import it.
- Keep `package.json`, the package-manager lockfile, declarative JSON, static
  assets, generated declarations, caches, dependency directories, coverage,
  and build output outside target-bound Program.
- Node.js tests are retained verification. A test import never makes a private
  helper part of Program.

### Project

- Keep `.js.md`, `.mjs.md`, `.vue.md`, and `.html.md` as compatible
  target-bound shorthand, and accept `.py.md` when a project deliberately uses
  the installed Python adapter. Permit neutral Program identities only through
  an explicit version-three realization that fixes the environment, primary,
  and exact auxiliaries.
- Use Node.js built-ins for filesystem, process, Git, locking, and candidate
  isolation.
- Use `@babel/parser`, `@vue/compiler-sfc`, and `@vue/compiler-dom` for
  deterministic JavaScript, Vue, and HTML source validation. Use `python3` AST
  parsing without executing project source for Python syntax and public-surface
  validation.
- Run `gpt-5.6-sol` with `xhigh` reasoning in isolated candidate workspaces.
  Disable ambient apps, plugins, rules, hooks, goals, memories, and delegation;
  retain shell and authoritative documentation access where the selected
  technology workflow requires them. Durable initialization, conversion, and
  stack research may resume the same Codex session after diagnostics.

#### Genesis structure

- Treat the package exports and `bin/genesis.js` executable as public
  boundaries.
- Treat `src/index.js` as the public library primary and keep its
  single-consumer implementation modules private beneath `src/index/`.
- Treat a primary-without-extension directory as the default namespace for new
  private auxiliaries, not a compulsory location. When authoritative framework
  or generator evidence requires a private support file at another exact path,
  keep it there and record that path directly in the ownership manifest.
- Treat prompt text and schemas as retained compiler inputs rather than
  callable Program modules.
- Keep tests outside Program and exercise only the package's public library and
  command boundaries.
- Resolve plain or incomplete project stack context through one central,
  persistent curator. It may update only installed component or Project blocks
  in `genesis/stack.md`, must preserve Provided, component provenance, and
  supplied Project Environment and Context entries, and records reusable
  technology facts so atomic agents never rediscover them per file. Expose that
  same curator through `genesis stack resolve`; give it a twelve-command
  discovery budget, preserve failed candidates, and start a fresh session
  against them when the curator prompt or result schema changes.
- Keep reusable stack-piece Markdown beneath `stacks/pieces/`. Validate its
  contract, dependencies, cycles, and conflicts deterministically. Compose
  known pieces without AI, nest their contributions beneath stable component
  ids, and retain seed origin and hash in the Components ledger.
- Keep registered stack recipes as deterministic selections over stack-piece
  ids rather than another source of Markdown. Resolve `Make a web app` to the
  current `web-application` default, JSKIT plus MySQL, before native
  initialization. Match unambiguous registered aliases mechanically. When
  intent remains ambiguous, confine AI to a read-only selection record
  containing registered recipe ids, registered piece ids, and canonical names
  of genuinely unknown technologies; it must never compose known guidance.
- Give unknown technologies and deliberate stack strengthening one durable
  private `seed-stack` research run. Permit authoritative documentation, native
  generators, and disposable experiments; preserve the candidate, Codex
  session, diagnostics, and proposed piece Markdown across repair and resume.
  Install only a mechanically valid stack and projection.
- Treat installed component blocks as fluid project knowledge. A later catalog
  upgrade must use explicit conservative three-way reconciliation between the
  installed seed, current catalog piece, and current block rather than
  overwriting project learning.
- Treat supported executable configuration invoked by a framework or tool as
  a Program boundary. A fixed path controls placement rather than making the
  file final; single-consumer support remains exact-path private implementation.
- Give every implementation path exactly one owner. A helper directly required
  by two independent primary modules is a justified shared Program boundary,
  never private support assigned to both.
- Keep externally observable routes and handlers in the Program behavior of
  their sole command or package owner; do not promote their implementation
  files merely because tests import them.
- Curate the smallest runnable command set. Do not combine an umbrella verifier
  with the same component checks or select commands that require unsupplied
  services, credentials, browsers, database introspection, or deployment state.
- Pass the compiler's installed target-adapter extensions to stack curation so it never
  promises an impossible direct Program counterpart. During conversion,
  source-like unsupported artifacts still require deliberate exact auxiliary
  ownership or an explicit reviewed final-artifact disposition.
- During preservation-first conversion, adopt identity-mapped modules
  deterministically when the reviewed plan requests no implementation or test
  change; invoke implementation agents only for real reviewed edits.

## Commands

### Project

- Prepare `dependencies`: `npm` `install` `--ignore-scripts` `--no-audit` `--no-fund`
- Develop `CLI`: `node` `bin/genesis.js` `--help`
- Verify `tests`: `npm` `test`
- Verify `Program structure`: `node` `bin/genesis.js` `check` `--project-root` `.`
