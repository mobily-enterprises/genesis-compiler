# Command-line interface

Source: `src/cli.js`
Subsystem: `src`

Exposes Genesis prompt generation and deterministic project operations to a
terminal or another process.

## Public contract

The command supports Blueprint initialization, Stack listing and selection,
prompt generation, explicit verification, and structural inspection. Human
output is concise; `--json` returns one machine-readable result. Prompt output
is directly usable text. Invalid input exits nonzero, and blocked or failed
verification exits with status 2.
