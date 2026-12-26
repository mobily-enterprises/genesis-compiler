import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const pieces = path.resolve(fileURLToPath(new URL("../stacks/pieces/", import.meta.url)));
const read = (id) => readFile(path.join(pieces, `${id}.md`), "utf8");

function section(source, name) {
  const match = source.match(new RegExp(`^## ${name}\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "mu"));
  assert.ok(match, `missing ## ${name}`);
  return match[1];
}

function listed(source, name) {
  return [...section(source, name).matchAll(/^- `([^`]+)`$/gmu)].map((entry) => entry[1]);
}

function resource(source) {
  return JSON.parse(source.match(/```json genesis-resource\n([\s\S]*?)```/u)[1]);
}

function assertHostNeutralProse(source) {
  for (const name of ["Description", "Guidance", "Adoption", "Deslop"]) {
    if (!new RegExp(`^## ${name}$`, "mu").test(source)) continue;
    assert.doesNotMatch(section(source, name), /vibe64|preview|managed|vibe64-helper/iu, name);
  }
}

function assertNoInheritedSections(source) {
  assert.doesNotMatch(source, /^## Skill$/mu);
  assert.doesNotMatch(source, /^## Connected development$/mu);
  assert.doesNotMatch(source, /^## Environment files$/mu);
}

test("django proposes exact setup, run, verification and deployment lines", async () => {
  const django = await read("django");
  assert.deepEqual(listed(django, "Requires"), ["python"]);
  assert.doesNotMatch(django, /^## Conflicts$/mu);
  assert.match(section(django, "Description"), /https:\/\/docs\.djangoproject\.com\//u);
  assert.match(section(django, "Description"), /`manage\.py`/u);
  assertNoInheritedSections(django);
  assertHostNeutralProse(django);
  assert.doesNotMatch(django, /^## Resource estimates$/mu);
  assert.doesNotMatch(django, /^## Environment defaults$/mu);

  for (const line of [
    "- Prepare `Create virtual environment` with `python` when `manage.py` exists: `python3` `-m` `venv` `.venv`",
    "- Prepare `Install Python dependencies` from `requirements*.txt` `requirements` with `python` if `requirements.txt` exists: `.venv/bin/python` `-m` `pip` `install` `-r` `requirements.txt`",
    "- Prepare database `Apply migrations` with `python` when `manage.py` exists: `.venv/bin/python` `manage.py` `migrate` `--noinput`",
    "### Target `app`: Run Django app",
    "- Mode: `interactive`",
    "- Runtimes: `python`",
    "- Run `Develop`: `.venv/bin/python` `manage.py` `runserver` `{host}:{port}`",
    "- Kind: `web`",
    "- Preferred port: `8000`",
    "- URL path: `/`",
    "- Ready when: `GET` `/healthz` returns `200`",
    // Django runs one test at a time unless asked, and Genesis runs the project's Verification. `--keepdb` would reuse
    // each per-process clone as first copied, without the migrations added since.
    "- Verify `application`: `.venv/bin/python` `manage.py` `test` `--noinput` `--parallel` `auto`",
    "- Recreate on restore: `.venv`",
    "- Prepare `Create virtual environment`: `python3` `-m` `venv` `.venv`",
    "- Prepare `Install dependencies`: `.venv/bin/python` `-m` `pip` `install` `-r` `requirements.txt`",
    "- Build `Collect static files`: `.venv/bin/python` `manage.py` `collectstatic` `--noinput`",
    "- Migrate `Apply migrations`: `.venv/bin/python` `manage.py` `migrate` `--noinput`",
    "- Serve `Start`: `.venv/bin/python` `-m` `gunicorn`",
  ]) {
    assert.ok(django.split("\n").includes(line), line);
  }
  const deployment = section(django, "Deployment").split("\n").filter((line) => line.startsWith("- "));
  assert.deepEqual(
    deployment.filter((line) => /^- (?:Prepare|Build|Migrate|Serve) /u.test(line)).map((line) => line.split(" ")[1]),
    ["Prepare", "Prepare", "Build", "Migrate", "Serve"],
  );
  assert.doesNotMatch(django, /DJANGO_DEBUG`: /u);
});

test("django guidance names the proxy, host, secret, static and test-database traps", async () => {
  const guidance = section(await read("django"), "Guidance");
  for (const token of [
    "USE_X_FORWARDED_HOST",
    "SECURE_PROXY_SSL_HEADER",
    "ALLOWED_HOSTS",
    "DJANGO_ALLOWED_HOSTS",
    "CSRF_TRUSTED_ORIGINS",
    "MD5PasswordHasher",
    "DJANGO_DEBUG",
    "DJANGO_SECRET_KEY",
    "get_random_secret_key",
    "makemigrations",
    "createsuperuser --noinput",
    "collectstatic --noinput",
    "WhiteNoiseMiddleware",
    "XFrameOptionsMiddleware",
    "gunicorn.conf.py",
    'r"^healthz$"',
    "SECURE_REDIRECT_EXEMPT",
  ]) {
    assert.ok(guidance.includes(token), token);
  }
});

// An exempt path is served over plain HTTP: exempting the admin sign-in page, as readiness once needed, served its
// credentials form without HTTPS. Readiness is a health view of its own, and only it is exempt.
test("django readies on a dedicated health view and exempts only it from the HTTPS redirect", async () => {
  const django = await read("django");
  const guidance = section(django, "Guidance").replace(/\s+/gu, " ");
  assert.match(guidance, /`SECURE_REDIRECT_EXEMPT = \[r"\^healthz\$"\]`/u);
  assert.match(guidance, /never exempt the admin login or any other sign-in page/u);
  assert.match(guidance, /`path\("healthz", \.\.\.\)` view that answers `200` without authentication, sessions or database writes/u);
  assert.doesNotMatch(django, /r"\^admin\/login\/\$"/u);
  for (const name of ["Outputs", "Deployment"]) {
    assert.ok(section(django, name).includes("- Ready when: `GET` `/healthz` returns `200`"), name);
    assert.doesNotMatch(section(django, name), /admin\/login/u, name);
  }
});

// 26 Dec 2026 (review): with `*` gone, development was told to list the browser-facing host in DJANGO_ALLOWED_HOSTS,
// which replaces the loopback default; the readiness probe (Host 127.0.0.1:<port>) then got DisallowedHost and the
// target never became ready. Only production was told to keep 127.0.0.1.
test("django keeps the loopback hosts in ALLOWED_HOSTS in every environment", async () => {
  const guidance = section(await read("django"), "Guidance").replace(/\s+/gu, " ");
  assert.match(guidance, /Every environment keeps `127\.0\.0\.1` and `localhost` beside its own hosts, so the loopback readiness probe is admitted/u);
});

// 26 Dec 2026 (review): the proposed readiness waits on `/healthz`, but Adoption only said to replace another readiness
// path; an adopted app with no health view at all was never told to add one.
test("django adoption adds the health view when the app has none", async () => {
  const adoption = section(await read("django"), "Adoption").replace(/\s+/gu, " ");
  assert.match(adoption, /When the app has no health view, add the `\/healthz` view the Guidance describes/u);
});

const databasePieces = {
  "django-postgresql": { kind: "postgresql", port: "5432", user: "postgres", url: true },
  "django-mysql": { kind: "mysql", port: "3306", user: "root", url: true },
  "django-sqlite": { kind: "sqlite", url: false },
};

test("django database pieces declare framework names without password defaults", async () => {
  for (const [id, expected] of Object.entries(databasePieces)) {
    const source = await read(id);
    assert.deepEqual(listed(source, "Requires"), ["django", expected.kind], id);
    assert.deepEqual(
      listed(source, "Conflicts").sort(),
      Object.keys(databasePieces).filter((other) => other !== id).sort(),
      id,
    );
    assertNoInheritedSections(source);
    assertHostNeutralProse(source);
    assert.doesNotMatch(source, /Default `DB_PASSWORD`/u, id);
    assert.doesNotMatch(source, /^## (?:Workspace setup|Outputs|Deployment|Verification)$/mu, id);

    const declared = resource(source);
    assert.equal(declared.id, "database", id);
    assert.equal(declared.kind, expected.kind, id);
    const [preferred, ...alternatives] = declared.environmentAlternatives;
    assert.equal(preferred.preferred, true, id);
    if (expected.kind === "sqlite") {
      assert.deepEqual(preferred.bindings, { database: "DB_NAME" });
      assert.doesNotMatch(source, /^## Environment defaults$/mu);
      assert.deepEqual(alternatives, []);
      continue;
    }
    assert.deepEqual(preferred.bindings, {
      database: "DB_NAME",
      host: "DB_HOST",
      password: "DB_PASSWORD",
      port: "DB_PORT",
      username: "DB_USER",
    }, id);
    assert.deepEqual(preferred.allowEmpty, ["password"], id);
    assert.deepEqual(alternatives, [{ bindings: { url: "DATABASE_URL" } }], id);
    assert.deepEqual(declared.optionalBindings, { testDatabase: "TEST_DB_NAME" }, id);
    assert.ok(section(source, "Guidance").includes("--keepdb"), id);
    assert.deepEqual(section(source, "Environment defaults").trim().split("\n"), [
      "- Default `DB_HOST`: `127.0.0.1`",
      `- Default \`DB_PORT\`: \`${expected.port}\``,
      "- Default `DB_NAME`: `django`",
      `- Default \`DB_USER\`: \`${expected.user}\``,
    ], id);
  }
});

// The proposed user defaults are each server's superuser with an empty password allowed, and they sit under every
// environment that does not override them; only a local throwaway server may run the app that way.
test("django's MySQL and PostgreSQL pieces keep their superuser default to a local throwaway server", async () => {
  for (const id of ["django-postgresql", "django-mysql"]) {
    const guidance = section(await read(id), "Guidance").replace(/\s+/gu, " ");
    assert.match(guidance, /suit only a local throwaway development server/u, id);
    assert.match(guidance, /Staging and production supply their own `DB_USER` and a non-empty `DB_PASSWORD`: a least-privilege application user/u, id);
  }
});

// MySQL reads `_` and `%` in a GRANT's database name as wildcards, so an unescaped `app_test` also grants `app1test`.
test("django-mysql escapes the test database name in its grant", async () => {
  const guidance = section(await read("django-mysql"), "Guidance").replace(/\s+/gu, " ");
  assert.match(guidance, /a grant on `<name>` and `<name>\\_%`, with each `_` and `%` in the name escaped as `\\_` and `\\%` too/u);
});

// 26 Dec 2026 (review): the production grant on `<name>`.* left `_` and `%` unescaped, so a grant on `app_prod`.* also
// reached `app1prod`, which is no longer least privilege.
test("django-mysql escapes the production database name in its least-privilege grant", async () => {
  const guidance = section(await read("django-mysql"), "Guidance").replace(/\s+/gu, " ");
  assert.match(guidance, /granted only on the app's own database, `<db>`\.\* where `<db>` is `DB_NAME` with each `_` and `%` escaped as `\\_` and `\\%`/u);
  assert.doesNotMatch(guidance, /`<name>`\.\*/u);
});

// `--parallel` clones the supplied test database once per process, so it does not spare the permission to create
// databases; and `--keepdb` keeps those clones as first copied, so a parallel Verification with it tests a stale schema
// after every new migration.
test("django's test-database guidance says what a parallel run needs and why the Verification recreates its databases", async () => {
  const flat = (text) => text.replace(/\s+/gu, " ");
  const django = flat(section(await read("django"), "Guidance"));
  assert.match(django, /`--keepdb` keeps the test database between runs and migrates it, but reuses each per-process clone as it was first copied, without the migrations added since, so the proposed Verification, which runs `--parallel`, leaves it out/u);
  assert.doesNotMatch(django, /Locally, `--keepdb`/u);
  assert.doesNotMatch(django, /which the proposed Verification passes/u);
  for (const id of ["django-postgresql", "django-mysql"]) {
    const guidance = flat(section(await read(id), "Guidance"));
    assert.match(guidance, /so a serial run needs no permission to create one\. `--parallel` clones it once per process \(`<name>_1`, `<name>_2`, \.\.\.\)/u, id);
    assert.match(guidance, /the proposed Verification runs it without `--keepdb`, which would reuse stale clones, so Django recreates the database each run/u, id);
    assert.doesNotMatch(guidance, /instead of needing permission to create one/u, id);
  }
  assert.match(flat(section(await read("django-postgresql"), "Guidance")), /a parallel run, like any run without `TEST_DB_NAME`, needs a test role with `CREATEDB`/u);
  assert.match(flat(section(await read("django-mysql"), "Guidance")), /`mysqldump` and `mysql` clients/u);
});

test("the python piece sizes pytest-xdist from the machine's test budget, never -n auto alone", async () => {
  const guidance = section(await read("python"), "Guidance").replace(/\s+/gu, " ");
  assert.match(guidance, /`-n <budget>`, the machine's test budget the sanity checks guide's "Tests: time" section names, never `-n auto` alone/u);
});

// Host validation is Django's DNS-rebinding protection: a debug server on loopback is what rebinding targets, so it
// lists its browser-facing host rather than accept every one.
test("django lists the browser-facing development host and never allows every host", async () => {
  const guidance = section(await read("django"), "Guidance").replace(/\s+/gu, " ");
  assert.doesNotMatch(guidance, /allow `\["\*"\]`/u);
  assert.match(guidance, /never `\["\*"\]`/u);
  assert.match(guidance, /DNS-rebinding/u);
});
