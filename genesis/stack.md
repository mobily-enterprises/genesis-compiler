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

### Commands

- Prepare `dependencies`: `npm` `install` `--ignore-scripts` `--no-audit` `--no-fund`
- Develop `CLI`: `node` `bin/genesis.js` `--help`
- Verify `tests`: `npm` `test`
- Verify `Program structure`: `node` `bin/genesis.js` `check` `--project-root` `.`
