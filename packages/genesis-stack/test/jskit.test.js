import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../stacks/pieces/jskit.md", import.meta.url), "utf8");

function section(name) {
  const match = source.match(new RegExp(`^## ${name}\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "mu"));
  assert.ok(match, `jskit.md declares ## ${name}`);
  return match[1];
}

const lines = (name) => section(name).split("\n").filter((line) => line.trim());

test("jskit proposes a Deployment whose Serve step alone runs in production mode", () => {
  assert.deepEqual(lines("Deployment"), [
    "- Runtimes: `nodejs`",
    "- Recreate on restore: `node_modules`",
    "- Generated secrets: `AUTH_LOCAL_SESSION_SECRET`",
    "- Ready when: `GET` `/api/health` returns `200`",
    "- Prepare `Install dependencies`: `npm` `ci`",
    "- Build `Build`: `npm` `run` `build`",
    "- Serve `Start`: `env` `NODE_ENV=production` `npm` `start`"
  ]);
  for (const name of ["Workspace setup", "Outputs", "Verification"]) {
    assert.doesNotMatch(section(name), /NODE_ENV/u, `${name} stays in development mode`);
  }
  assert.doesNotMatch(source, /^## Environment defaults$/mu);
});

test("jskit guidance explains who sets production mode and what it enforces", () => {
  const guidance = section("Guidance");
  for (const token of [
    "`NODE_ENV=production`",
    "never sets it",
    "Serve step",
    "project-wide default",
    "devDependencies",
    "`vite build`",
    "`AUTH_LOCAL_SESSION_SECRET`",
    "`AUTH_DEV_BYPASS_ENABLED`",
    "`__Host-`"
  ]) {
    assert.ok(guidance.includes(token), `jskit guidance names ${token}`);
  }
  const adoption = section("Adoption");
  assert.match(adoption, /Serve step lacks `NODE_ENV=production`/u);
  assert.match(adoption, /production environment already holds every value/u);
});

test("jskit's Deployment generates the local authentication session secret, and adoption adds it", () => {
  const generated = lines("Deployment").filter((line) => line.startsWith("- Generated secrets: "));
  assert.deepEqual(generated, ["- Generated secrets: `AUTH_LOCAL_SESSION_SECRET`"]);
  assert.match(section("Guidance"), /lists it as a generated\s+secret/u);
  assert.match(section("Adoption"), /lacks the proposal's\s+``- Generated secrets: `AUTH_LOCAL_SESSION_SECRET` `` entry, add it/u);
  // The piece names the secret only; it never carries or suggests a value.
  assert.doesNotMatch(source, /AUTH_LOCAL_SESSION_SECRET=/u);
});

test("jskit's pass sections point at JSKIT's own pages, and each database piece at its part of the data pass", async () => {
  for (const [name, page] of [
    ["Identity pass", "visual-identity"],
    ["Quality pass", "quality-pass"],
    ["Data pass", "data-pass"],
    ["Security pass", "security-pass"],
    ["User experience pass", "ux-pass"],
    ["Speed pass", "speed-pass"]
  ]) {
    assert.ok(
      section(name).includes(`https://mobily-enterprises.github.io/jskit-ai/guide/framework/${page}`),
      `jskit's ${name} names JSKIT's ${page} page`
    );
  }
  assert.match(section("Identity pass"), /`src\/theme\/index\.js`[\s\S]*`src\/theme\/palettes\.js`/u);
  assert.match(section("Data pass"), /`expectFlatQueries\(\)`/u);
  assert.match(section("Security pass"), /`expectScoped\(\)`[\s\S]*`config\.auth\.rateLimits`[\s\S]*`AUTH_LOCAL_SESSION_SECRET`/u);
  assert.match(section("User experience pass"), /`shell\.primary-nav`[\s\S]*`saveSuccess`[\s\S]*`CrudDeleteAction`/u);
  assert.match(section("Speed pass"), /`jskit test`[\s\S]*`V64_TEST_CONCURRENCY`[\s\S]*`--test-global-setup`[\s\S]*`filter\[id\]`/u);
  for (const [piece, anchor] of [["jskit-postgresql", "postgresql"], ["jskit-mysql", "mysql"]]) {
    const pieceSource = await readFile(new URL(`../stacks/pieces/${piece}.md`, import.meta.url), "utf8");
    assert.ok(
      pieceSource.includes(`https://mobily-enterprises.github.io/jskit-ai/guide/framework/data-pass#${anchor}`),
      `${piece} names its part of JSKIT's data pass page`
    );
  }
});

async function piece(id) {
  const pieceSource = await readFile(new URL(`../stacks/pieces/${id}.md`, import.meta.url), "utf8");
  const pieceSection = (name) => pieceSource.match(new RegExp(`^## ${name}\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "mu"))?.[1];
  const resources = [...(pieceSection("Resources") || "").matchAll(/```json genesis-resource\n([\s\S]*?)\n```/gu)]
    .map((match) => JSON.parse(match[1]));
  return { source: pieceSource, section: pieceSection, resources };
}

test("jskit-redis gives JSKIT's realtime its Redis by REALTIME_REDIS_URL, and points at JSKIT's own pages", async () => {
  const redis = await piece("jskit-redis");
  assert.deepEqual(redis.section("Requires").split("\n").filter((line) => line.trim()), ["- `jskit`", "- `redis`"]);
  assert.equal(redis.section("Conflicts"), undefined);
  assert.equal(redis.section("Environment defaults"), undefined, "the host supplies the URL; no default is invented");
  assert.deepEqual(redis.resources, [{
    id: "redis",
    kind: "redis",
    environmentAlternatives: [{ bindings: { url: "REALTIME_REDIS_URL" }, preferred: true }]
  }]);
  const guidance = redis.section("Guidance");
  assert.ok(guidance.includes("https://mobily-enterprises.github.io/jskit-ai/guide/app-extras/realtime"));
  assert.ok(guidance.includes("https://mobily-enterprises.github.io/jskit-ai/guide/app-setup/more-than-one-server#live-updates"));
  assert.match(guidance, /`REDIS_NAMESPACE`/u);
  assert.doesNotMatch(redis.source, /REALTIME_REDIS_URL=/u, "the piece names the setting, never a value");
  assert.ok(redis.section("Adoption"));
  assert.ok(redis.section("Deslop"));
});

test("jskit-bucket gives JSKIT's runtime.storage a bucket by its JSKIT_STORAGE settings", async () => {
  const bucket = await piece("jskit-bucket");
  assert.deepEqual(bucket.section("Requires").split("\n").filter((line) => line.trim()), ["- `jskit`", "- `bucket`"]);
  assert.equal(bucket.section("Conflicts"), undefined);
  assert.equal(bucket.section("Environment defaults"), undefined, "without the bucket JSKIT keeps its own default storage");
  assert.deepEqual(bucket.resources, [{
    id: "files",
    kind: "bucket",
    environmentAlternatives: [{
      bindings: {
        accessKeyId: "JSKIT_STORAGE_S3_ACCESS_KEY_ID",
        bucket: "JSKIT_STORAGE_S3_BUCKET",
        driver: "JSKIT_STORAGE_DRIVER",
        endpoint: "JSKIT_STORAGE_S3_ENDPOINT",
        region: "JSKIT_STORAGE_S3_REGION",
        secretAccessKey: "JSKIT_STORAGE_S3_SECRET_ACCESS_KEY"
      },
      allowEmpty: ["endpoint"],
      preferred: true
    }]
  }]);
  const guidance = bucket.section("Guidance");
  assert.ok(guidance.includes("https://mobily-enterprises.github.io/jskit-ai/guide/app-setup/more-than-one-server#files"));
  assert.match(guidance, /`runtime\.storage`/u);
  assert.match(guidance, /`@jskit-ai\/storage-runtime`/u);
  assert.doesNotMatch(bucket.source, /JSKIT_STORAGE_[A-Z0-9_]+=/u, "the piece names the settings, never a value");
  assert.ok(bucket.section("Adoption"));
  assert.ok(bucket.section("Deslop"));
});

test("the redis and bucket pieces are technology guidance that declares nothing for a host", async () => {
  for (const id of ["redis", "bucket"]) {
    const plain = await piece(id);
    assert.deepEqual(plain.section("Requires").split("\n").filter((line) => line.trim()), ["- Nothing."], id);
    assert.deepEqual(plain.resources, [], id);
    for (const name of ["Resources", "Environment defaults", "Verification", "Workspace setup", "Deployment"]) {
      assert.equal(plain.section(name), undefined, `${id} has no ${name}`);
    }
    assert.ok(plain.section("Guidance"), id);
    assert.ok(plain.section("Adoption"), id);
    assert.ok(plain.section("Deslop"), id);
  }
});

test("jskit's Outputs serve the app's browser suite on its own test database from the first commit, and each database piece binds it", async () => {
  // A host's Data test target (Vibe64's vibe64-helper playwright --target test-app) runs the app's browserTestConfig()
  // servers through JSKIT's own command, which every JSKIT app has: as many as the host's {workers} asks for, each on
  // its own copy of the test database.
  const outputs = section("Outputs");
  assert.ok(outputs.includes([
    "### Target `test-app`: Test Preview",
    "",
    "- Mode: `interactive`",
    "- Data: `test`",
    "- Runtimes: `nodejs`",
    "- Run `Serve on the test database`: `node_modules/.bin/jskit` `browser-test-server` `{host}` `{port}` `{workers}`",
    "",
    "#### Presentation",
    "",
    "- Kind: `web`",
    "- URL path: `/`",
    "- Ready when: `GET` `/api/health` returns `200`"
  ].join("\n")), outputs);
  assert.match(outputs, /### Target `app`: Run app\n\n- Default\./u, "the normal target stays the default");
  assert.match(section("Resource estimates"), /### Output `test-app`\n\n- Startup typical MiB: `\d+`/u);
  // An app with accounts signs both targets' suites in with the same Preview identity command.
  assert.match(section("Guidance"), /`#### Preview identity` block[\s\S]*under each web `Outputs` target/u);
  for (const id of ["jskit-postgresql", "jskit-mysql"]) {
    const [database] = (await piece(id)).resources;
    assert.deepEqual(database.optionalBindings, { browserTestDatabase: "BROWSER_TEST_DB_NAME", testDatabase: "TEST_DB_NAME" }, id);
  }
});
