# Stack

## Provided

- Build `genesis-compiler` as a standalone Node.js package and command-line
  program.
- Use JavaScript ECMAScript modules.
- Keep Program Markdown readable and keep managed implementation persistent.
- Run Codex directly for AI-backed compilation.

## Environment

- No application runtime variables are required.

## Decided

- Support `.js.md`, `.mjs.md`, `.vue.md`, and `.html.md` target-bound Program
  modules in the initial release.
- Use Node.js built-ins for filesystem, process, Git, locking, and candidate
  isolation.
- Use `@babel/parser`, `@vue/compiler-sfc`, and `@vue/compiler-dom` for
  deterministic source validation.
- Run `gpt-5.6-sol` with `xhigh` reasoning in fresh, capability-limited Codex
  executions.

### Genesis structure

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
  persistent curator. It may update only `genesis/stack.md`, must preserve
  Provided and supplied Environment/Context entries, and records reusable
  technology facts so atomic agents never rediscover them per file. Expose
  that same curator through `genesis stack resolve`; give it a twelve-command
  discovery budget, preserve failed candidates, and start a fresh session
  against them when the curator prompt or result schema changes.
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
- Pass the compiler's supported target extensions to stack curation so an
  unsupported executable artifact remains retained instead of being promised
  an impossible Program counterpart.
- During preservation-first conversion, adopt identity-mapped modules
  deterministically when the reviewed plan requests no implementation or test
  change; invoke implementation agents only for real reviewed edits.

### Commands

- Prepare `dependencies`: `npm` `install` `--ignore-scripts` `--no-audit` `--no-fund`
- Develop `CLI`: `node` `bin/genesis.js` `--help`
- Verify `tests`: `npm` `test`
- Verify `Program structure`: `node` `bin/genesis.js` `check` `--project-root` `.`
