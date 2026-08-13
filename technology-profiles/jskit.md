# Genesis technology profile: JSKIT

This maps accepted Program boundaries into JSKIT.
Program and its explicitly selected semantic defaults own product behavior;
the stack and activated `jskit` Skill own substrate operations. Block on a
conflict or required missing fact.

Do not infer a conventional workflow, route family, field, control, message,
navigation outcome, pending state, failure state, or persistence rule from the
technology or from resemblance to another application. Omitted product
behavior remains omitted.

## Conditional construction

For a fresh candidate, scaffold once at its root:

```bash
npx @jskit-ai/create-app <program-derived-app-name> --target . --force --tenancy-mode <derived-tenancy-mode> [--minimal]
```

Do not create a nested application directory. Use `--minimal` unless Program
requires the stock starter surfaces. Derive a safe name without adding product
meaning. Use `none` for
`<derived-tenancy-mode>` only when the accepted Program explicitly describes a
public application with no authentication, account, or workspace boundary and
the selected stack permits that mapping. Otherwise use the tenancy mode named
by accepted authority; block if none is supplied.

Add a package only when selected Stack or exact Program closure requires it:

```bash
npx jskit add package <registered-package> <exact-derived-options>
```

For the selected `jskit-mysql` stack component, its registered disposable
database binding is:

```bash
npx jskit add package database-runtime-mysql \
  --db-host "$DB_HOST" \
  --db-port "$DB_PORT" \
  --db-name "$DB_NAME" \
  --db-user "$DB_USER" \
  --db-password "$DB_PASSWORD"
```

Keep references intact. Never invent connection values. Never inspect or print their values.
Never write them manually, use an administrator account, or pass
literal environment-variable text as data. If binding or package setup fails,
return a blocked result; do not substitute storage, routes, or a database layer.
Let the registered package operation manage that file.

Invoke a registered generator only when the Program, a selected semantic
default, and the stack require the operation and the activated Skill documents
it:

```bash
npx jskit generate <registered-generator> <registered-operation> \
  <program-derived-target> <exact-derived-options>
```

Derive the target, placement, identifiers, and every option from accepted
authority. A familiar product shape is not authority to choose an operation.
If any required placeholder remains unresolved, block instead of guessing.

When activated knowledge supplies a complete exact command lane, execute it
directly. Do not spend actions on `help`, `list`, `show`, `list-placements`,
sibling documentation, dependency-source inspection, or generator-source
inspection to reconfirm it. Use discovery only when a required fact is
genuinely absent or the exact command fails. Inspect only the generated,
application-owned seams that the accepted Program requires. Leave preparation,
lifecycle checks, builds, and public verification to the caller when the
realization protocol assigns them there.

When Program selects conventional persisted CRUD, follow the activated CRUD
reference exactly: create the validated live table in the supplied disposable
database, run `crud-server-generator scaffold`, then run `npm install`. When
Program also owns browser CRUD, run `crud-ui-generator crud` from the generated
shared resource. Derive its target, route-id parameter, displayed fields, and
navigation role from Program before running it. Extend only generated
app-owned seams for accepted behavior the generators omit. If the lane fails,
return its diagnostic. Do not substitute `feature-server-generator`, raw HTTP
routes, `fetch()`, a custom Knex repository, file persistence, or a second
migration for the generator-owned baseline.

## Boundary mapping

| Program boundary | JSKIT realization | Environment |
| --- | --- | --- |
| `component` | Browser-addressed JSKIT component or named placement | `browser` |
| `document` | Browser document or installed routed document | `browser` |
| `service` | Public HTTP operations owned by a server package | `server` |
| `plugin` | Framework-loaded server descriptor or entrypoint | `server` |
| `command` | Registered executable project command | `command-line` |
| `library` | Registered package export | Actual host; `shared-runtime` only when contract and dependencies are platform-neutral across independent browser/server primaries |
| build entry | Framework configuration or browser build entry | `build` |

Map `Uses` to exact dependency mechanics. A browser-to-server edge crosses the
declared transport; navigation and imports do not replace it. Browser and server
may consume a genuine shared contract. Build code may consume browser sources.

## Surfaces and routing

- Derive every route, surface id, placement, and routing-root adjustment from
  the accepted Program and the installed JSKIT configuration. Never assume a
  surface name or prefix.
- Before generating routed files, make the selected surface's configured
  `pagesRoot` and the generator's pages-relative target round-trip to the exact
  accepted browser identities. A nonempty `pagesRoot` is a real URL prefix; it
  is not stripped merely because that surface is the default. When Program
  declares root-level routes that omit the installed prefix, deliberately set
  the selected surface's `pagesRoot` to the empty root and use a target relative
  to that root. Never generate beneath a prefixed directory and declare the
  corresponding unprefixed route.
- Adjust routing only for exact Program routes. Remove an undeclared starter
  surface only when unmanaged. Never delete or rename a `.jskit/lock.json`
  managed path while its package remains; adapt app-owned paths in place. Keep
  a managed support page that is not a Program route and exclude it through
  Vue Router's literal `exclude` configuration; do not expose or adopt it.
  `src/typed-router.d.ts` is generated verification output and may remain
  ignored exactly as the scaffold configures it.
  Preserve stack-native lifecycle, readiness, and inventory surfaces; they are
  infrastructure, not starter product behavior.
- Derive normalized browser identities from installed routing configuration and
  runtime inventory. A route filename alone is not authority.
- HTTP identity is method plus normalized route; browser identity is normalized
  route. Each identity has one owner. Do not expose a generated public artifact
  absent from Program.

## Grouping and ownership

- Give every selected Program module one real regular implementation file as
  its primary. A directory, package descriptor, package manifest, lockfile,
  configuration file, launcher, or generated metadata is not a primary.
- Keep bootstrap code, handlers, adapters, persistence support, schemas,
  validators, layouts, and single-consumer presentation with the nearest
  Program owner. Composition and registration glue remains substrate support.
- Do not split, merge, or add Program meaning merely to mirror generated files
  or framework packages. Bind generated files to the accepted boundaries that
  required them.
- Share implementation only for a Program-named contract genuinely consumed by
  multiple primaries. Keep cross-environment sharing platform-neutral; an
  import path does not create a public boundary.
- Group routed documents and named placements according to their accepted
  Program hosts and relationships, not according to a presumed application
  pattern.

## Selected semantic defaults

Apply only the exact defaults selected by Program from the accepted catalog.
Map their stated mechanics through installed JSKIT primitives and the activated
Skill. A default does not authorize additional fields, controls, labels,
routes, relationships, navigation, state presentation, persistence, or other
product behavior that neither Program nor that selected default declares.
