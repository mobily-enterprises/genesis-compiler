# Stack piece: nextjs

## Description

Next.js React application conventions: App Router or Pages Router, the
`next` CLI, Server Actions, middleware, environment variables, builds and
production serving. A Next.js application has `next` in `package.json`
dependencies and usually a `next.config.js`, `next.config.mjs` or
`next.config.ts` file and an `app/` or `pages/` directory. Authoritative
framework documentation: https://nextjs.org/docs

## Requires

- `nodejs`

## Conflicts

- `express`

## Guidance

- Match the installed Next.js major version and the router the application
  already uses (`app/` App Router or `pages/` Pages Router). Recent releases
  ship version-matched documentation in `node_modules/next/dist/docs/`; read
  the relevant guide there before relying on remembered APIs. `next dev` may
  write a framework-owned agent-rules block into `AGENTS.md`; commit it rather
  than repeatedly removing it.
- Bind the development server to the host and port it is given:
  `next dev --hostname <host> --port <port>` (the proposed Run passes them
  through `npm run dev --`). Without `--hostname`, `next dev` and `next start`
  listen on every interface. Never hard-code a port in `package.json` scripts.
- Behind a development reverse proxy on loopback that rewrites `Host` and sends
  `X-Forwarded-Host`, `X-Forwarded-Proto` and `X-Forwarded-Port`, Next.js
  builds request URLs from the forwarded headers. The development server blocks
  requests for its own development resources (the `/_next/hmr` WebSocket and
  other `/_next/*` dev endpoints) whose `Origin` hostname is not `localhost`,
  the hostname it was started with, or an `allowedDevOrigins` entry. A proxy
  that rewrites the browser's `Origin` to the loopback address needs no entry;
  otherwise add the browser-facing hostname pattern to `allowedDevOrigins`,
  read from an environment variable rather than hard-coded. The HMR client
  connects through the page's own origin; do not hard-code an asset prefix or
  WebSocket host for the proxy.
- Server Actions reject a POST whose `Origin` host differs from
  `X-Forwarded-Host` (or `Host` without it) with "Invalid Server Actions
  request". A proxy that forwards both unchanged, or presents a same-origin
  request entirely on the loopback origin (loopback `Origin` and `Host`, no
  forwarded host), needs no setting. Add an exact host to
  `experimental.serverActions.allowedOrigins` only for a real reported
  mismatch, in development only (ports cannot be wildcarded); the list also
  applies in production, so never admit arbitrary origins.
- Redirect with relative paths. A Server Action's redirect travels in a
  framework response header, not `Location`, so a proxy does not rewrite it,
  and Auth.js `signIn`/`signOut` with `redirectTo` build an absolute URL from
  the request's host headers, which a proxy may present as the loopback
  address. Call them with `redirect: false`, then `redirect("/path")`.
  `request.nextUrl` in `proxy`/middleware names the server's own host, so an
  Auth.js `callbackUrl` may be a loopback URL: use only its path.
- `NEXT_PUBLIC_*` variables are inlined into client bundles at build time:
  never put secrets in them, and their production values must exist when
  `next build` runs, not only at start. Server-only values are read from
  `process.env` at request time. Next.js reads `.env*` files but the
  environment wins; keep real values out of committed `.env*` files.
- With Auth.js (`next-auth` v5), supply `AUTH_SECRET` through the environment
  (generate with `openssl rand -base64 33`; `npx auth secret` writes it into a
  file instead) and set `AUTH_TRUST_HOST=true` when the app is served behind a
  trusted reverse proxy, so callback and redirect URLs use the forwarded
  origin. Other auth libraries need their equivalent trusted-host setting.
- With `cacheComponents` enabled (the recent `create-next-app` default),
  pages that read the session must render at request time: call
  `await connection()` before `auth()`, wrap the read in `<Suspense>`, or
  export `instant = false`; otherwise `next build` fails. Gate protected
  routes in `proxy`/middleware (Auth.js `authorized` callback), not only with
  `redirect()` during render: the client router can replay a cached
  render-time redirect to the login page after sign-in.
- Readiness and health probes must reach a public route: middleware (or
  `proxy`) that redirects `/` to a login page makes a `GET /` probe fail.
  Exclude the probe path from the auth matcher, or add a small public route
  handler (for example `app/health/route.ts`) and point the Outputs and
  Deployment readiness checks at it.
- Database access goes through the application's ORM (Prisma, Drizzle, Kysely
  or another). Its schema migrations are application-owned: deployment runs the
  non-interactive apply command (for example `prisma migrate deploy`), never
  `prisma migrate dev` or `prisma db push` against supplied data. Seed scripts
  must be idempotent. Tests use a disposable database supplied for them, never
  the development or production database. Declare the database Resources in
  the project Stack; this piece does not choose a database.
- Production: `next build` then `next start`. `next start` reads `PORT` but not
  `HOST`; bind it explicitly (`next start --hostname <host>`), as the proposed
  Serve does. Set `NODE_ENV=production` only through the staging and
  production environments, never as a project-wide default; `next build` and
  `next start` set it themselves. `output: "standalone"` changes the start command to
  `node .next/standalone/server.js` (which reads `HOSTNAME` and `PORT`) and
  requires copying `public/` and `.next/static/`; update Deployment if the
  application uses it. `output: "export"` produces static files with no server.
- Do not run `next build` into the same `.next` directory a running `next dev`
  uses unless the installed major isolates development output (Next.js 16 and
  later write development output to `.next/dev`); with older majors stop the
  development server first or build into a separate `distDir`.
- When the application has login, seed one administrator and one ordinary user
  for development through an idempotent seed script with credentials from the
  environment, and keep role checks on the server (Server Components, route
  handlers, Server Actions), not only in client components.
- Shipping the app to phones ("install on my phone") needs a static client:
  `output: "export"` (no Server Actions, route handlers, middleware or
  request-time rendering in that build), with API calls going to an absolute
  HTTPS base read from a `NEXT_PUBLIC_*` variable. The host-owned
  `## Packaging` section, written only when the person adds a mobile target,
  declares a `web-bundle` package (Build `npm` `run` `build`, Output `out`)
  and a `capacitor` package with `Content: package <that id>`,
  `Platforms: android`, a permanent reverse-DNS `Id`, `Name`, a committed
  1024x1024 PNG `Icon` without transparency, `Version from: package.json` and
  one `Permission` line per native capability. Native plugins are ordinary
  dependencies at exact `package-lock.json` versions on Capacitor 8; the host
  generates and discards the native project, so never commit `android/`,
  `capacitor.config.*` or signing keys. A server-rendered app is not yet
  supported as a phone app: it needs a separate static client first.
- Sanity checks with Next.js. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with the
  `nodejs` piece's test tools, and read each route's first-load bytes and
  request count in a production build as the "Screens in use" section
  describes.
- Running on more than one server with Next.js. Apply the "Running on more
  than one server" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` as Next.js's
  self-hosting guide describes: every copy runs the same build (one
  `next build`, or a fixed `generateBuildId` or `deploymentId`); all copies
  share one `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`, so each can read what another
  encrypted; a shared `cacheHandler` (and `cacheHandlers` for `"use cache"`)
  with `cacheMaxMemorySize: 0` makes a revalidation reach every copy instead of
  one copy's memory and `.next` folder. Uploads go to object storage: files
  added to `public/` after the build are not served. Auth.js sessions without a
  database adapter are cookies that need only the same `AUTH_SECRET`.
- Environments with Next.js. Apply the "Environments" section of
  `.agents/skills/genesis-project/references/sanity-checks.md`: staging runs
  `NODE_ENV=production` like production (Next.js allows only `production`,
  `development` and `test`), so `.env.production` loads on staging too and
  holds nothing that differs between them. `APP_ENV` names the environment,
  read on the server per request by one module that refuses a missing or
  unknown name, and that on staging sends mail only to the test address unless
  the host sets `STAGING_REACHES_REAL_PEOPLE=true`, its word that real people
  use that staging copy; a `NEXT_PUBLIC_` copy is frozen into the build, so the
  one build promoted from staging would still say staging. The test script sets
  `APP_ENV=test` itself, over the shell's.

## Adoption

- Inventory the real files before changing project contracts: the installed
  `next` version in the lockfile, `app/` or `pages/`, `next.config.*` (`output`,
  `basePath`, `distDir`, `experimental`), `middleware.*`/`proxy.*`, the auth
  library and its environment names, the ORM and its migration commands, and
  the real `dev`, `build`, `start`, `lint` and `test` scripts.
- Identify the package manager from the lockfile and replace every proposed
  `npm` line when the project uses pnpm, Yarn or Bun. Next.js 16 removed
  `next lint`; if the `lint` script is missing, remove that Verification line
  instead of inventing one, and add the project's real test command when it
  has one.
- Replace the readiness path when `/` is not publicly reachable, a `basePath`
  is set, or a dedicated health route exists. Replace the Serve line for
  `output: "standalone"`, a custom server, or `output: "export"`.
- A custom Next.js server built on Express is a project-owned decision: keep
  this piece and describe that server's real commands in the project's own
  sections.

## Workspace setup

- Prepare `Install dependencies` from `package.json` `package-lock.json` `.npmrc` with `nodejs` when `package.json` exists: `npm` `install`

## Outputs

### Target `app`: Run Next.js app

- Default.
- Mode: `interactive`
- Runtimes: `nodejs`
- Run `Develop`: `npm` `run` `dev` `--` `--hostname` `{host}` `--port` `{port}`

#### Presentation

- Kind: `web`
- Preferred port: `3000`
- URL path: `/`
- Ready when: `GET` `/` returns `200`

## Verification

- Verify `lint`: `npm` `run` `lint`
- Verify `build`: `npm` `run` `build`

## Deployment

- Runtimes: `nodejs`
- Recreate on restore: `node_modules` `.next/cache`
- Ready when: `GET` `/` returns `200`
- Prepare `Install dependencies`: `npm` `ci`
- Build `Build`: `npm` `run` `build`
- Serve `Start`: `sh` `-c` `exec npm start -- --hostname "$HOST"`

## Deslop

- Keep data fetching in Server Components, route handlers and Server Actions
  where the router supports it; remove client-side fetch wrappers that only
  duplicate a server read.
- Keep `"use client"` boundaries as low in the tree as possible and do not mark
  whole layouts as client components to reach one interactive widget.
- Use the framework's `Link`, `Image`, `Script`, metadata and font facilities
  instead of hand-written equivalents.
- Remove abandoned starter content, unused route segments and duplicate
  environment readers only when routes, redirects and tests stay unchanged.
