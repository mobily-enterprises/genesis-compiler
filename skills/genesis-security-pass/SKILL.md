---
name: genesis-security-pass
description: Close the ways software can be misused through an explicitly requested security pass over the whole app, a named section, or the agent's own changes, covering authorization on every route, action and job, sign-in and sessions, input handling, secrets, production settings, dependencies and outbound requests, each finding proved by sending the input that breaks it and seeing it refused once fixed. Use when asked for a security pass, hardening, a security review that fixes what it finds, or to check who can do what.
---

# Genesis security pass

Make the software refuse what it should refuse, and show each refusal by trying
to get past it. Run it only when asked.

Run Genesis operations as the "Run Genesis commands" section of
`.agents/skills/genesis-project/SKILL.md` says.
Follow the configured Collaboration approach for user-facing updates.

## Start

If the task already holds `GENESIS CONTEXT` whose task is `security-pass`,
follow it. Otherwise run the Genesis `prompt --task security-pass` operation
once: with no request for a bare `Security pass`, `Security pass the whole
app.` for the whole app, or the user's exact request for a section, commits or
their own changes. Follow the printed prompt in this same turn.

The scope is the one `PASS RUN` states. Without that section: the whole app by
default (every way in, and every outbound call), a named section (every way
into it), or your own changes or named commits (the ways in they create or
change, and the checks those depend on). When it is unclear, take the likeliest
reading. Keep unrelated uncommitted work and the index as they are.

Work through the scope as `PASS LEDGER` says; it holds the whole procedure.
With a `PASS RUN` section, commit as you go and record each fix as a finding;
without one, leave the changes uncommitted for review.

Never stop to ask: `PASS REPORT` says what to do instead. Report the pass's
state only from the Genesis `pass status` operation.

## Map the ways in first

Read the engineering approach and the "Never do these", "Inputs and access",
"Production settings" and "Tests that prove behavior" sections of
`.agents/skills/genesis-project/references/sanity-checks.md`.

Then list each way in: each route, page, command, action, message or socket
handler, webhook, job, file read from outside and outbound call, with who may
use it, what it reads and changes, each input and where it ends up (a query, a
shell command, a template, a file path, a fetched URL, a message), and the
secrets it uses. List the sign-in, sign-up, reset, invitation and token flows,
how sessions start and end, and how a new deployment gets its first
administrator. Holes hide in ways in nobody listed.

Apply the areas below that fit the software, and say which do not apply and
why (a command-line program has no cookies).

## Authorization

- **Decide access first.** Check who the caller is and what they may do before
  anything else, so a caller without permission gets the refusal, not field
  errors.
- **Trust only the trusted context.** Who is acting, their role and tenant
  come from the session, a verified token or the job's own identity,
  never from an id, role or tenant the client sends.
- **Refuse other people's ids** everywhere: read, change, delete, list, export
  and link. Scope the query itself by tenant or owner where possible.
- **Fail closed.** A missing value, role, tenant or configured list refuses.
- **Background work too.** A job acting for a person is held to that person's
  access; a webhook verifies its sender before trusting its body.
- **Hidden is not protected.** An unshown button or unlinked page still needs
  the server's check.

## Authentication and sessions

- **Rate-limit what can be guessed or costs.** Sign-in, sign-up, reset, codes,
  invitations and anything that sends messages or spends money, per account
  and per client (not per proxy).
- **Don't reveal who has an account.** The same answer, in about the same
  time, whether or not it exists.
- **Keep sessions safely.** Cookies `HttpOnly`, `Secure` in production and
  `SameSite`; changing requests protected against cross-site request forgery;
  a new session at sign-in, ended at sign-out, expiring. Tokens and reset links
  are random, expire, work once where they should and are compared in constant
  time.
- **Store passwords for the purpose.** A slow, salted password hash; never
  reversible, never logged.

## Input

- **Validate at the boundary.** Type, size, range and allowed values; refuse
  what does not fit rather than repairing it.
- **Nothing reaches an interpreter unescaped.** Parameterized queries, argument
  lists rather than shell strings, the template engine's escaping, file paths
  checked to stay in their directory, user markup sanitized with an allow-list,
  user regular expressions escaped or bounded.
- **Uploads.** Check the type from the content, cap the size before reading,
  store under server-chosen names outside anything served or run, and serve as
  downloads.
- **Cap the expensive.** Bodies, page sizes, list lengths and costly
  operations have limits.

## Secrets

- **None in code, the repository, logs, errors or client bundles.** Search
  source, configuration, fixtures, tests, history where possible, logs, error
  responses and the built client. Secrets come from the environment or a
  secret store; the client gets only public values.
- **A committed secret is exposed** until it is replaced at its issuer, which
  usually only the person can do: put it in `later.md`, and never copy its
  value anywhere.
- **Logs leave secrets out**, and personal data they do not need.

## Production

- **Never development settings.** Production refuses to start without its
  required settings instead of falling back to a fixed secret, debug mode,
  local host, open cross-origin rules or a development login.
- **The first visitor cannot take it over.** The first administrator comes from
  a setup secret, an invitation or the owner, never from whoever signs up
  first.
- **Errors don't leak** a stack trace, query, file path or internal version.
- **Headers fit the software.** Content security policy, transport security,
  no sniffing, framing protection, and cross-origin access only where needed.

## Dependencies and outbound calls

- **Known-vulnerable packages.** Run the ecosystem's audit, update to fixed
  versions, and report each with no fix and whether its vulnerable part is
  reachable.
- **Outbound requests a person can aim** are checked against
  server-side request forgery: an allow-list where possible, otherwise refuse loopback,
  private, link-local and metadata addresses after resolving the name and on
  every redirect, with a time and size cap. Redirects a person chooses stay on
  the software's own origins.

## Try each finding

1. Send the input that should break it, against a copy the run controls: no
   session, a caller without permission, another tenant's id, past the rate
   limit, a crafted path, a metacharacter, a script tag, a bad upload, a
   private address.
2. Lock it in with a test that sends that input and expects the refusal, and
   see it fail.
3. Fix it where the protection belongs (the shared policy, the query's scope,
   the framework), not in one route.
4. Send it again and see it refused with the software's usual status and
   message; the test passes.

Also send each existing protection one input it should refuse. A protection
declared but not enforced is a finding.

## Fix now or leftover

A fix-now finding is serious and a leftover is minor polish, as `PASS LEDGER`
draws the line. For this pass:

- Fix now: an unscoped query returning another tenant's rows.
- Fix now: a session that stays valid after its password is changed.
- Leftover: a refusal message that says "error" instead of naming what was
  refused.

## Boundaries

- **Never weaken a protection to make something pass.** When a protection
  blocks something the person needs, keep the protection and explain the
  conflict under "Decisions taken".
- Change how the software checks, refuses, escapes, keeps secrets and runs in
  production; add no feature. When who may do what is unclear, keep the
  stricter behavior and list it under "Decisions taken".
- Attack only copies the run controls. Never probe a production deployment, a
  real account or another party's service, and never send real email,
  messages or payments.
- **Report what it can't fix.** A secret to replace at its issuer and a hosting
  setting go in `later.md`, each with what it needs. A product decision and a
  vulnerable dependency with no fix go under "Outside this scope", each with
  the recommended answer.
- **Fix at the owner.** When the framework blocks a fix, report the change it
  needs under "Outside this scope" instead of working around it.
- The Stack's security pass guidance names where its technology decides
  access, scopes rows, limits requests and keeps sessions and secrets; follow
  it.
- Update dependencies through the package manager. Do not edit `.genesis/`,
  Git metadata, dependency folders, generated output, retained migrations or
  external resources.

## Report

The scope, the map of ways in, each finding with the input that broke it, the
refusal seen after the fix and the test guarding it with its failing run
without the fix, the protections that already held, the areas that do not
apply and why, the dependency audit, the checks run, and what lies outside this
scope.

## Checklist items

Add to the `PASS LEDGER` checklist:

- every way in from the map, every sign-in, session and token flow, and every
  secret;
- the cross-subsystem item: one resource guarded differently on different ways
  in, and a protection applied on some ways in but not others.
