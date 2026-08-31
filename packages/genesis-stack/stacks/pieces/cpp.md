# Stack piece: cpp

## Description

C and C++ translation-unit, header, callable, ownership, build, and test conventions.

## Requires

- Nothing.

## Indexers

- `cpp`

## Guidance

- Derive one smallest C or C++ lane from established product intent: an
  executable, a reusable library, or both; the supported platform; and the
  first observable behavior. Ask only unresolved product or interface
  questions instead of presenting build systems and frameworks as product
  choices.
- Follow one build and test path selected by the request or existing source.
  Read only the exact official guidance it requires; do not survey alternative
  build systems, libraries, engines, or layouts unless a concrete failure
  requires one exact investigation.

## Adoption

- Identify the actual build system and presets, compiler and language level,
  package/runtime dependencies, generated-source steps, and supported build
  configurations without substituting a preferred CMake or Meson layout.
- Record exact configure/build/test commands and the executable argv, workdir,
  host/port handling, HTTP readiness predicate, and signal/shutdown contract for
  every web-service target.
- Preserve public headers, ABI and platform assumptions. Treat databases,
  queues, TLS material, and external service credentials as explicit Resources,
  not implicit properties of the native binary.

## Deslop

- Preserve public header boundaries, ABI expectations, build configuration,
  const correctness, lifetime ownership, and the codebase's C or C++ level.
- Keep file-local helpers internal and near their callers. Consolidate repeated
  allocation, cleanup, conversion, and error paths with explicit ownership.
- Remove unused wrappers, speculative templates, duplicate overload plumbing,
  and abstractions that obscure control flow without protecting a real boundary.
