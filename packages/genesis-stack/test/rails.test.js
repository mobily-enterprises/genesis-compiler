import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const pieces = path.resolve(fileURLToPath(new URL("../stacks/pieces/", import.meta.url)));

async function piece(id) {
  return readFile(path.join(pieces, `${id}.md`), "utf8");
}

function section(source, name) {
  const match = source.match(new RegExp(`^## ${name}\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "mu"));
  return match ? match[1].trim() : null;
}

function listed(source, name) {
  return [...section(source, name).matchAll(/^- `([^`]+)`$/gmu)].map((match) => match[1]);
}

function resource(source) {
  return JSON.parse(source.match(/```json genesis-resource\n([\s\S]*?)\n```/u)[1]);
}

const hostNeutral = /vibe64|preview|managed|vibe64-helper/iu;
const proseSections = ["Description", "Guidance", "Adoption", "Deslop"];
const ids = ["rails", "rails-postgresql", "rails-mysql", "rails-sqlite"];

test("rails pieces keep host-neutral prose and declare no inherited sections", async () => {
  for (const id of ids) {
    const source = await piece(id);
    assert.match(source, new RegExp(`^# Stack piece: ${id}\\n`, "u"), id);
    for (const name of proseSections) {
      const body = section(source, name);
      if (body !== null) assert.doesNotMatch(body, hostNeutral, `${id} ${name}`);
    }
    for (const name of ["Skill", "Connected development", "Environment files"]) {
      assert.equal(section(source, name), null, `${id} ${name}`);
    }
  }
});

test("rails proposes exact setup, Outputs, Verification and Deployment", async () => {
  const rails = await piece("rails");
  assert.deepEqual(listed(rails, "Requires"), ["ruby"]);
  assert.equal(section(rails, "Conflicts"), null);
  assert.match(section(rails, "Description"), /https:\/\/guides\.rubyonrails\.org\//u);

  assert.equal(section(rails, "Workspace setup"), [
    "- Prepare `Keep gems inside the project` with `ruby` when `Gemfile` exists: `bundle` `config` `set` `--local` `path` `vendor/bundle`",
    "- Prepare `Install Ruby dependencies` from `Gemfile` `Gemfile.lock` with `ruby` `cpp` when `Gemfile` exists: `bundle` `install`",
    "- Prepare `Install JavaScript dependencies` from `package.json` `package-lock.json` `.npmrc` with `nodejs` if `package.json` exists: `npm` `install`",
    "- Prepare database `Prepare database` from `db` `config/database.yml` `Gemfile.lock` with `ruby` when `bin/rails` exists: `bin/rails` `db:prepare`",
    "- Prepare database `Seed development data` from `db` with `ruby` when `bin/rails` exists: `bin/rails` `db:seed`"
  ].join("\n"));
  assert.equal(section(rails, "Outputs"), [
    "### Target `app`: Run Rails app",
    "",
    "- Default.",
    "- Mode: `interactive`",
    "- Runtimes: `ruby`",
    "- Run `Develop`: `bin/rails` `server` `-b` `{host}` `-p` `{port}`",
    "",
    "#### Presentation",
    "",
    "- Kind: `web`",
    "- Preferred port: `3000`",
    "- URL path: `/`",
    "- Ready when: `GET` `/up` returns `200`"
  ].join("\n"));
  assert.equal(section(rails, "Verification"), "- Verify `application`: `bin/rails` `test`");
  assert.equal(section(rails, "Deployment"), [
    "- Runtimes: `ruby` `cpp`",
    "- Recreate on restore: `vendor/bundle` `node_modules` `tmp` `log`",
    "- Ready when: `GET` `/up` returns `200`",
    "- Prepare `Use deployment bundle`: `bundle` `config` `set` `--local` `deployment` `true`",
    "- Prepare `Exclude development gems`: `bundle` `config` `set` `--local` `without` `development test`",
    "- Prepare `Install Ruby dependencies`: `bundle` `install`",
    "- Build `Precompile assets`: `bin/rails` `assets:precompile` `RAILS_ENV=production`",
    "- Migrate `Prepare database`: `bin/rails` `db:prepare` `RAILS_ENV=production`",
    "- Serve `Start`: `sh` `-c` `exec bin/rails server -e production -b \"$HOST\" -p \"$PORT\"`"
  ].join("\n"));
  assert.equal(section(rails, "Resource estimates"), null);
  assert.equal(section(rails, "Environment defaults"), null);

  const guidance = section(rails, "Guidance");
  for (const token of [
    "RAILS_DEVELOPMENT_HOSTS",
    "X-Forwarded-Host",
    "forgery_protection_origin_check",
    "SECRET_KEY_BASE",
    "bin/rails secret",
    "RAILS_MASTER_KEY",
    "db:prepare",
    "DATABASE_URL",
    "find_or_create_by!",
    "schema_migrations",
    "X-Frame-Options",
    "sign_in_as",
    "public/assets",
    "SOLID_QUEUE_IN_PUMA",
    "/up"
  ]) {
    assert.ok(guidance.includes(token), token);
  }
});

test("rails database pieces bind the framework's own names without a password default", async () => {
  const expectations = {
    "rails-postgresql": { kind: "postgresql", port: "5432", username: "postgres", conflicts: ["rails-mysql", "rails-sqlite"] },
    "rails-mysql": { kind: "mysql", port: "3306", username: "root", conflicts: ["rails-postgresql", "rails-sqlite"] }
  };
  for (const [id, expected] of Object.entries(expectations)) {
    const source = await piece(id);
    assert.deepEqual(listed(source, "Requires"), ["rails", expected.kind], id);
    assert.deepEqual(listed(source, "Conflicts"), expected.conflicts, id);
    assert.equal(section(source, "Environment defaults"), [
      "- Default `DB_HOST`: `127.0.0.1`",
      `- Default \`DB_PORT\`: \`${expected.port}\``,
      "- Default `DB_DATABASE`: `rails`",
      `- Default \`DB_USERNAME\`: \`${expected.username}\``
    ].join("\n"), id);
    assert.doesNotMatch(source, /Default `DB_PASSWORD`/u, id);
    assert.deepEqual(resource(source), {
      id: "database",
      kind: expected.kind,
      environmentAlternatives: [{
        bindings: {
          database: "DB_DATABASE",
          host: "DB_HOST",
          password: "DB_PASSWORD",
          port: "DB_PORT",
          username: "DB_USERNAME"
        },
        allowEmpty: ["password"],
        preferred: true
      }],
      optionalBindings: { testDatabase: "TEST_DB_NAME" }
    }, id);
    assert.ok(section(source, "Guidance").includes('ENV.fetch("TEST_DB_NAME"'), id);
    assert.ok(section(source, "Adoption").includes("DATABASE_URL"), id);
  }

  const sqlite = await piece("rails-sqlite");
  assert.deepEqual(listed(sqlite, "Requires"), ["rails", "sqlite"]);
  assert.deepEqual(listed(sqlite, "Conflicts"), ["rails-mysql", "rails-postgresql"]);
  assert.equal(section(sqlite, "Environment defaults"), null);
  assert.deepEqual(resource(sqlite), {
    id: "database",
    kind: "sqlite",
    environmentAlternatives: [{ bindings: { database: "DB_DATABASE" }, preferred: true }]
  });
  assert.match(section(sqlite, "Guidance"), /production_cache\.sqlite3/u);
});

// Host authorization is Rails's DNS-rebinding protection, and a loopback development server (with web-console) is what
// rebinding targets; clearing the list there lets any page the developer visits read the app.
test("rails lists the browser-facing development host and never clears host authorization", async () => {
  const guidance = section(await piece("rails"), "Guidance").replace(/\s+/gu, " ");
  assert.match(guidance, /list that host \(or `\.parent\.domain`\) in `RAILS_DEVELOPMENT_HOSTS`/u);
  assert.match(guidance, /never `config\.hosts\.clear`/u);
  assert.match(guidance, /DNS-rebinding/u);
  assert.doesNotMatch(guidance, /add `config\.hosts\.clear`/u);
});

// Rails's parallel tests create a database per worker, named after the test database with `-<n>`; a grant on the one name
// fails every run of 50 tests or more.
test("rails-mysql grants the test user the per-worker databases parallel tests create", async () => {
  const guidance = section(await piece("rails-mysql"), "Guidance").replace(/\s+/gu, " ");
  assert.match(guidance, /and on the per-worker copies parallel tests create \(`<name>-0`, `<name>-1`, \.\.\.\), for example a grant on `<name>` and `<name>-%`/u);
  // MySQL reads `_` and `%` in a GRANT's database name as wildcards, so the proposed `<app>_test` would also grant
  // `<app>1test`.
  assert.match(guidance, /with each `_` and `%` in the name escaped as `\\_` and `\\%`/u);
});

// The interceptor is the Rails Action Mailer guide's example; the sanity checks guide, which "the guide" names
// everywhere else in the catalogue, has none.
test("rails names the guide its SandboxEmailInterceptor comes from", async () => {
  const rails = (await piece("rails")).replace(/\s+/gu, " ");
  assert.match(rails, /\(the Rails Action Mailer guide's `SandboxEmailInterceptor`\)/u);
});
