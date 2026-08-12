# Stack piece: jskit

## Description

JSKIT web-application scaffolding, package generators, Vue surfaces, and runtime capabilities.

## Requires

- `nodejs`

## Agent skill

- `jskit`

## Technology profile

- `jskit`

## Substrate strategy

- `jskit-substrate@1`

## Capabilities

- `technology:jskit`
- `platform:web`
- `platform:browser`
- `capability:web-application`

## Execution environments

### `browser`

- Kind: `browser`.
- Components: `jskit`.
- May use: `shared-runtime` via `in-process`.
- May use: `server` via `transport`.
- Runs Vue pages and browser surfaces through browser platform APIs.

### `shared-runtime`

- Kind: `universal`.
- Components: `jskit`.
- Runs platform-neutral JSKIT package contracts unchanged in browser and server
  hosts and uses only APIs and dependencies available in both.

### `server`

- Kind: `server`.
- Components: `nodejs`, `jskit`.
- May use: `shared-runtime` via `in-process`.
- May use: `browser` via `build`.
- Runs JSKIT server packages and the application HTTP process on Node.js.

### `command-line`

- Kind: `command-line`.
- Components: `nodejs`, `jskit`.
- Runs JSKIT lifecycle commands and executable project tooling on Node.js.

### `build`

- Kind: `build-tool`.
- Components: `nodejs`, `jskit`.
- May use: `browser` via `build`.
- Builds and verifies browser-consumable output without becoming a browser
  runtime.

## Environment

- `PORT` and `HOST` may select the Fastify listener when the generated
  application exposes those inputs.
- `JSKIT_SERVER_SURFACE`, or the compatible project fallback
  `SERVER_SURFACE`, may select a server surface.
- `VITE_SURFACE`, `VITE_DEV_PORT`, `VITE_API_PROXY_TARGET`, and
  `VITE_CLIENT_ENTRY` may select client surfaces and development bindings.
- Installed persistence integrations may additionally expose `DB_CLIENT`,
  `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`,
  `DB_MIGRATIONS_DIR`, and project-normalized `DATABASE_HOST`, `DATABASE_PORT`,
  `DATABASE_NAME`, `DATABASE_USER`, or `DATABASE_PASSWORD` inputs. The harness
  inherits only names present at invocation and never records their values.
- Declare only the inputs actually supported by the assembled application.
  Secret values remain external.

## Deslop

- Use JSKIT's native generators, packages, composables, stores, and application
  seams instead of maintaining parallel framework plumbing.
- Keep validation, pending state, recoverable errors, API access, and shared
  presentation behavior under one appropriate owner rather than repeating
  small helpers in pages and components.
- Prefer clear Vue components and direct composition over pass-through wrappers,
  speculative generic components, or state duplicated between stores and views.
- Treat placement, routing projections, package registrations, and other
  substrate-managed files as protected; use JSKIT's native operation rather
  than hand-editing or claiming them for a Program module.
- Preserve the exact generated public surfaces and semantic-default behavior
  while removing only concrete implementation duplication or indirection.

## Semantic defaults

### `form.create@1`

- Supported; the selected `jskit` technology profile owns its Genesis mapping.

### `form.create@2`

- Supported; the selected `jskit` technology profile owns its Genesis mapping.

### `form.edit@1`

- Supported; the selected `jskit` technology profile owns its Genesis mapping.

### `page.list@1`

- Supported; the selected `jskit` technology profile owns its Genesis mapping.

### `page.detail@1`

- Supported; the selected `jskit` technology profile owns its Genesis mapping.

### `confirmation.destructive@1`

- Supported; the selected `jskit` technology profile owns its Genesis mapping.

### `presentation.pending@1`

- Supported; the selected `jskit` technology profile owns its Genesis mapping.

### `presentation.validation@1`

- Supported; the selected `jskit` technology profile owns its Genesis mapping.

### `presentation.recoverable-error@1`

- Supported; the selected `jskit` technology profile owns its Genesis mapping.

## Boundary harness

### `command`

```json genesis-boundary-harness
{
  "schemaVersion": 1,
  "adapter": "node-public-boundaries@1",
  "role": "primary",
  "invocationKinds": ["command"],
  "lifecycle": {
    "disposable": true,
    "start": null,
    "setup": [],
    "reset": [],
    "cleanup": []
  },
  "resources": [],
  "inventory": {
    "strategy": "node-package@1",
    "nativeSurfaces": []
  }
}
```

### `component`

```json genesis-boundary-harness
{
  "schemaVersion": 1,
  "adapter": "jskit-web@1",
  "role": "primary",
  "invocationKinds": ["browser"],
  "lifecycle": {
    "disposable": true,
    "start": {
      "argv": ["node", "bin/server.js"],
      "environment": {
        "inherit": ["DB_CLIENT", "DB_HOST", "DB_MIGRATIONS_DIR", "DB_NAME", "DB_PASSWORD", "DB_PORT", "DB_USER", "JSKIT_SERVER_SURFACE", "SERVER_SURFACE"],
        "set": {
          "HOST": "{{host}}",
          "NODE_ENV": "test",
          "PORT": "{{port}}"
        }
      },
      "listener": {
        "host": "127.0.0.1",
        "port": "ephemeral",
        "portEnvironment": "PORT",
        "baseUrl": "http://{{host}}:{{port}}"
      },
      "readiness": {
        "kind": "http",
        "method": "GET",
        "path": "/api/health",
        "statuses": [200],
        "intervalMs": 100,
        "timeoutMs": 30000
      }
    },
    "setup": [],
    "reset": [],
    "cleanup": []
  },
  "resources": [],
  "inventory": {
    "strategy": "jskit-runtime@1",
    "nativeSurfaces": [
      { "kind": "browser", "identity": "/:pathMatch(.*)*" },
      { "kind": "http", "identity": "GET /api/bootstrap" },
      { "kind": "http", "identity": "GET /api/health" },
      { "kind": "http", "identity": "HEAD /api/bootstrap" },
      { "kind": "http", "identity": "HEAD /api/health" }
    ]
  }
}
```

### `document`

```json genesis-boundary-harness
{
  "schemaVersion": 1,
  "adapter": "jskit-web@1",
  "role": "primary",
  "invocationKinds": ["browser"],
  "lifecycle": {
    "disposable": true,
    "start": {
      "argv": ["node", "bin/server.js"],
      "environment": {
        "inherit": ["DB_CLIENT", "DB_HOST", "DB_MIGRATIONS_DIR", "DB_NAME", "DB_PASSWORD", "DB_PORT", "DB_USER", "JSKIT_SERVER_SURFACE", "SERVER_SURFACE"],
        "set": {
          "HOST": "{{host}}",
          "NODE_ENV": "test",
          "PORT": "{{port}}"
        }
      },
      "listener": {
        "host": "127.0.0.1",
        "port": "ephemeral",
        "portEnvironment": "PORT",
        "baseUrl": "http://{{host}}:{{port}}"
      },
      "readiness": {
        "kind": "http",
        "method": "GET",
        "path": "/api/health",
        "statuses": [200],
        "intervalMs": 100,
        "timeoutMs": 30000
      }
    },
    "setup": [],
    "reset": [],
    "cleanup": []
  },
  "resources": [],
  "inventory": {
    "strategy": "jskit-runtime@1",
    "nativeSurfaces": [
      { "kind": "browser", "identity": "/:pathMatch(.*)*" },
      { "kind": "http", "identity": "GET /api/bootstrap" },
      { "kind": "http", "identity": "GET /api/health" },
      { "kind": "http", "identity": "HEAD /api/bootstrap" },
      { "kind": "http", "identity": "HEAD /api/health" }
    ]
  }
}
```

### `service`

```json genesis-boundary-harness
{
  "schemaVersion": 1,
  "adapter": "jskit-web@1",
  "role": "primary",
  "invocationKinds": ["http"],
  "lifecycle": {
    "disposable": true,
    "start": {
      "argv": ["node", "bin/server.js"],
      "environment": {
        "inherit": ["DB_CLIENT", "DB_HOST", "DB_MIGRATIONS_DIR", "DB_NAME", "DB_PASSWORD", "DB_PORT", "DB_USER", "JSKIT_SERVER_SURFACE", "SERVER_SURFACE"],
        "set": {
          "HOST": "{{host}}",
          "NODE_ENV": "test",
          "PORT": "{{port}}"
        }
      },
      "listener": {
        "host": "127.0.0.1",
        "port": "ephemeral",
        "portEnvironment": "PORT",
        "baseUrl": "http://{{host}}:{{port}}"
      },
      "readiness": {
        "kind": "http",
        "method": "GET",
        "path": "/api/health",
        "statuses": [200],
        "intervalMs": 100,
        "timeoutMs": 30000
      }
    },
    "setup": [],
    "reset": [],
    "cleanup": []
  },
  "resources": [],
  "inventory": {
    "strategy": "jskit-runtime@1",
    "nativeSurfaces": [
      { "kind": "http", "identity": "GET /api/bootstrap" },
      { "kind": "http", "identity": "GET /api/health" },
      { "kind": "http", "identity": "HEAD /api/bootstrap" },
      { "kind": "http", "identity": "HEAD /api/health" }
    ]
  }
}
```

## Commands

- Prepare `dependencies`: `npm` `ci`
- Develop `frontend`: `npm` `run` `dev`
- Develop `backend`: `npm` `run` `server`
- Verify `server tests`: `npm` `test`
- Verify `client tests`: `npm` `run` `test:client`
- Verify `lint`: `npm` `run` `lint`
- Verify `production build`: `npm` `run` `build`
