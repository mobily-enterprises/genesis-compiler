# Stack piece: express

## Description

Express HTTP server, routing, middleware, session, proxy trust, and production
serving conventions. An Express application declares `express` in
`package.json` and starts from an entry such as `app.js`, `server.js`,
`src/index.*` or express-generator's `bin/www`. Authoritative framework
documentation: https://expressjs.com/

## Requires

- `nodejs`

## Conflicts

- `nextjs`

## Guidance

- Read the authoritative documentation at `https://expressjs.com/` and match
  the installed Express major. Express 5 changes route path syntax, rejected
  promise handling and `req.host`; follow
  `https://expressjs.com/en/guide/migrating-5.html` only for an intended
  upgrade. Preserve the existing module system, router layout, template
  engine and lockfile manager; a pnpm or Yarn lockfile replaces the proposed
  npm lines with that manager's equivalents.
- Listen on the host and port supplied through the environment:
  `server.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '127.0.0.1')`.
  express-generator's `bin/www` reads `PORT` but listens on every interface;
  pass the host. Let a taken port fail instead of choosing another one. The
  proposed development Run is `npm start`; when the project develops through
  a watch script (`node --watch`, nodemon, tsx), point Run at that script.
- Behind a loopback development reverse proxy that rewrites `Host` to the
  loopback address and sends `X-Forwarded-Host`, `X-Forwarded-Proto` and
  `X-Forwarded-Port`, set `app.set('trust proxy', 'loopback')` before any
  middleware so `req.protocol`, `req.secure`, `req.hostname`, Express 5
  `req.host` and `req.ip` describe the browser-facing request. Never use
  `trust proxy` `true` for a server reachable without that proxy. Express
  ignores `X-Forwarded-Port`, and Express 4 `req.hostname` drops the port.
  Prefer relative redirects (`res.redirect('/login')`) and root-relative asset
  URLs; build an absolute URL from `req.protocol` and Express 5 `req.host`, or
  from a configured public origin, never from the raw `Host` header. On
  Express 4 take the host from `X-Forwarded-Host` only when
  `req.app.get('trust proxy fn')(req.socket.remoteAddress, 0)` accepts the
  peer, and from `Host` otherwise.
- Express has no host allow-list or CSRF protection of its own. When the app
  adds them, keep a session-bound CSRF token (or a maintained token library)
  for form posts; an `Origin` check must accept the origin built from the
  trusted forwarded host as well as the raw `Host`, because a development
  proxy may present same-origin requests with a loopback `Origin`. A host
  allow-list must also admit loopback for the health probe. A CORS allow-list
  admits only the app's real browser origins: a probe sends no `Origin`, so it
  needs no CORS entry, and a loopback origin there lets any page served on the
  machine read the app's responses. helmet's
  default `Referrer-Policy: no-referrer` makes browsers send `Origin: null` on
  same-origin form posts, so an `Origin` check refuses every form: set
  `referrerPolicy: { policy: 'same-origin' }` when the app checks `Origin`.
- helmet sends `X-Frame-Options: SAMEORIGIN` and a Content-Security-Policy with
  `frame-ancestors 'self'`, so a development tool that shows the application
  inside a frame on another origin stays blank. Only when `APP_ENV` is
  `development`, read through the one environment module below, pass
  `frameguard: false` and
  `contentSecurityPolicy: { directives: { frameAncestors: null } }`; every other
  environment keeps both.
- Sessions use `express-session` with `secret: process.env.SESSION_SECRET`,
  generated with `openssl rand -base64 32`, supplied through the environment
  and never committed (a dotenv file holding it stays ignored); refuse to
  start without it unless `APP_ENV` is `development` or `test`, which may fall
  back to a random per-process secret that ends sessions on restart. Use
  `cookie: { secure: 'auto', httpOnly: true, sameSite: 'lax' }`; `'auto'`
  depends on the proxy trust above. The default MemoryStore leaks and loses
  sessions on restart: production uses a persistent store backed by the app's
  database or cache.
- Register an unauthenticated `GET /health` returning `200` before session,
  authentication, CSRF and HTTPS-redirect middleware. Keep it cheap and free
  of writes. The proposed Outputs and Deployment readiness use it; an app
  with another health path changes both.
- Serve static files with `express.static(path.join(__dirname, 'public'))`
  or the ESM equivalent. A bundler or TypeScript build adds a Workspace setup
  step and a Deployment Build step and serves the compiled output; build tools
  are usually devDependencies, so Deployment then installs with plain `npm ci`,
  builds, and may prune with `npm prune --omit=dev` before Serve.
- Express has no ORM. Select the database component, declare its database
  Resource in the project Stack with the environment names the app reads (no
  Express database component declares it for you), and record the app's own
  migration tool (Prisma, Drizzle, Knex, Sequelize, TypeORM) as Workspace
  setup and Deployment Migrate steps, for example `prisma migrate deploy` or
  `knex migrate:latest`. Never run `prisma migrate dev`, `prisma db push` or
  `sync({ force: true })` against supplied data. Seeds are idempotent
  upserts. Tests use a separate disposable database, never the development
  one.
- Deployment installs with `npm ci --omit=dev` (a lockfile is required) and
  serves `npm start`, which receives `HOST` and `PORT` only through the
  environment. Set `NODE_ENV=production` in the staging and production
  environments, not as a project-wide default: it enables view caching and
  stops the error handler exposing stack traces. Exclude `/health` from any
  HTTPS redirect or host check, and close the server on `SIGTERM`. `npm start`
  runs the server under npm and a shell that do not pass `SIGTERM` on, so the
  supervisor must signal the whole process group or serve `node <entry>`
  directly.
- When the app has login, hash passwords with bcrypt or argon2 and store a
  role. Seed one development administrator and one ordinary user through an
  idempotent script that reads their passwords from the environment; never
  hard-code production credentials.
- Commands that run outside the server (migrations, seeds, administrative or
  development sign-in helpers) use the server's database and secrets from the
  same environment variables. A command started without that environment loads
  the ignored dotenv the host generates with `process.loadEnvFile()` rather than
  falling back to a different database file or connection.
- Sanity checks with Express. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with the
  `nodejs` piece's test tools, and read a production build's response headers
  and mode as the "Production settings" section describes.
- Running on more than one server with Express. Apply the "Running on more
  than one server" section of
  `.agents/skills/genesis-project/references/sanity-checks.md`: the session
  store above lives in the database or Redis (`connect-redis`);
  `express-rate-limit` takes a shared store such as `rate-limit-redis`, since
  its built-in memory store counts per process; Socket.IO uses
  `@socket.io/redis-adapter`, with sticky sessions at the load balancer unless
  clients connect with `transports: ["websocket"]`; uploads go to object
  storage through `@aws-sdk/client-s3` rather than a local `multer` folder;
  and timers or `node-cron` jobs run under a database or Redis lock, or as
  BullMQ job schedulers.
- Environments with Express. Apply the "Environments" section of
  `.agents/skills/genesis-project/references/sanity-checks.md`: staging runs
  `NODE_ENV=production` like production, for Express's view cache and short
  error messages, and `APP_ENV` names the environment. One module reads
  `APP_ENV`, refuses a missing or unknown name, and decides the mail
  transport, payment keys and development shortcuts: staging's transport
  sends only to the test address unless the host sets
  `STAGING_REACHES_REAL_PEOPLE=true`, its word that real people use that
  staging copy. Nothing branches on `NODE_ENV` or on `app.get('env')`, which
  mirrors it. The test script sets
  `APP_ENV=test` itself, over the shell's.

## Adoption

- Inventory `package.json` (Express major, `type`, `main`, `start`/`dev`/`test`
  scripts), the lockfile, the entry file and its `listen` call, middleware
  order, session store, template engine, authentication library, database
  and migration tool, and any TypeScript or bundler build.
- Replace every proposal line that does not match before claiming readiness.
  Many Express apps (express-generator included) have no `test` script: record
  the real check instead of inventing `npm test`.
- Make the server honour `HOST`/`PORT`, trust only the loopback proxy, and
  expose `/health`. Select the matching database component.
- An Express server that hosts Next.js through a custom server is a Next.js
  project; select `nextjs` instead and keep the custom server project-owned.

## Workspace setup

- Prepare `Install dependencies` from `package.json` `package-lock.json` `.npmrc` with `nodejs` when `package.json` exists: `npm` `install`

## Outputs

### Target `app`: Run Express app

- Default.
- Mode: `interactive`
- Runtimes: `nodejs`
- Run `Develop`: `npm` `start`

#### Presentation

- Kind: `web`
- Preferred port: `3000`
- URL path: `/`
- Ready when: `GET` `/health` returns `200`

## Verification

- Verify `application`: `npm` `test`

## Deployment

- Runtimes: `nodejs`
- Recreate on restore: `node_modules`
- Ready when: `GET` `/health` returns `200`
- Prepare `Install dependencies`: `npm` `ci` `--omit=dev`
- Serve `Start`: `npm` `start`

## Deslop

- Keep middleware order meaningful: proxy trust, health, static files, body
  parsing, session, authentication, routers, 404, then one error handler.
- Use `express.Router` modules over wrapper frameworks that rename Express
  routing. On Express 5 let rejected promises reach the error handler instead
  of repeating try/catch blocks; on Express 4 keep the app's existing pattern.
- Preserve routes, response shapes, cookies, the module system and the
  lockfile manager.
