# Genesis technology profile: Node.js

This Genesis-only profile maps accepted, technology-neutral Program boundaries
to a standalone Node.js package. It does not define application behavior or
replace the reusable `nodejs` Agent Skill. Program owns meaning,
`genesis/stack.md` owns selected technology and lifecycle facts, and realization
ownership owns concrete files.

## Boundary mapping

| Program boundary | Node.js realization | Environment |
| --- | --- | --- |
| `command` | One executable registered by an exact root `package.json#bin` key | `command-line` |
| `document` | One human-readable Markdown primary exposed at its exact project file path | `project` |
| `library` | One public package entrypoint registered by `package.json#exports` | `node-library` |

A command's public identity is its single-token Program symbol and the matching
`bin` key. An npm script is a developer lifecycle command, not that public
surface. A library's external consumer declaration determines whether the root
export or a named export subpath owns the contract; do not expose implementation
paths as substitute public identities.

A standalone Markdown document uses one `file-document` surface whose identity
is exactly its primary path, such as `README.md`. That identity maps the one
named document Provide; it is not a browser route. Supporting Markdown files
directly referenced by the primary may remain fixed-path auxiliaries, but
source, manifests, configuration, and unrelated documents do not become
document auxiliaries.

## Grouping and ownership

- Give each accepted command, document, or library primary one exact ownership manifest.
- Keep argument parsing, formatting, adapters, and other single-consumer support
  with the command that owns their observable behavior.
- Keep internal modules, schemas, and helpers with the library primary that
  exports their public contract. Do not create extra Program boundaries merely
  to mirror source files.
- Share a support module only when multiple accepted primaries genuinely use the
  same Program-named contract. Otherwise keep it private to one owner.
- Map a Program `Uses` edge between Node boundaries to an in-process import from
  the provider's public package entrypoint. Package and platform Uses remain
  external dependencies and do not gain local ownership.

## Package mechanics

- Use the root `package.json` as the package boundary. Preserve its chosen ESM
  or CommonJS mode and selected package manager.
- Map a command to an owned executable JavaScript file and its exact `bin`
  registration. Lifecycle `scripts` may invoke checks or development tools but
  cannot satisfy a command binding.
- Map a library to the narrowest stable `exports` entry and keep every Program-
  provided symbol reachable through that entry.
- Add only dependencies required by the accepted implementation. Generated
  examples, placeholder commands, unaccepted exports, and duplicate public
  entrypoints must be removed.

## Verification ownership

- Make every accepted command and library boundary statically discoverable
  through its exact `bin` or `exports` registration, with no sample surfaces.
  Make every accepted document discoverable at its exact Markdown primary path.
- During construction, return the complete realization proposal once those
  mappings and owned implementation files are in place. Do not spend the model
  turn invoking commands, importing libraries, or running project checks.
- Project tests and stack `Verify` own executable behavior checks. Intentional
  release or user acceptance may invoke a public boundary separately; that is
  evidence for the project, not a universal Genesis verification policy.
