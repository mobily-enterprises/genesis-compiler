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
  assert.match(adoption, /Each deployed environment's settings first hold what staging and\s+production require/u);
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
    ["Speed pass", "speed-pass"],
    ["Test pass", "test-pass"]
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
  // The test suite's speed, isolation and run belong to the Test pass; the speed pass keeps the app's client and server.
  assert.match(section("Speed pass"), /`filter\[id\]`/u);
  assert.doesNotMatch(section("Speed pass"), /`jskit test`|`V64_TEST_CONCURRENCY`|`--test-global-setup`/u);
  assert.match(section("Test pass"), /`jskit test --databases`[\s\S]*`V64_TEST_CONCURRENCY`[\s\S]*`--test-global-setup`/u);
  assert.match(section("Test pass"), /`jskit migration-history`[\s\S]*`npx jskit check`/u);
  for (const [piece, anchor] of [["jskit-postgresql", "postgresql"], ["jskit-mysql", "mysql"]]) {
    const pieceSource = await readFile(new URL(`../stacks/pieces/${piece}.md`, import.meta.url), "utf8");
    assert.ok(
      pieceSource.includes(`https://mobily-enterprises.github.io/jskit-ai/guide/framework/data-pass#${anchor}`),
      `${piece} names its part of JSKIT's data pass page`
    );
  }
});

// Material 3's official values, which the UI masterclass pass's portable method leaves to the Stack: jskit's section and
// vue's, for a Vue application on Vuetify outside JSKIT, state the same ones.
const MATERIAL_3_VALUES = [
  "https://m3.material.io/",
  "the Android Material 3 and material-web component docs where the site only renders in a browser",
  "compact under 600, medium 600–839, expanded 840–1199, large from 1200",
  "navigation bar, rail, drawer",
  "48dp touch targets",
  "4.5:1 for text and 3:1 for UI",
  "`M3-01`",
  "Google's guidance first",
  "a real 500 weight",
  "`inverse-surface`, `inverse-on-surface`, `inverse-primary`",
  "container roles",
  "filled icon",
  "16dp on compact and 24dp from medium",
  "a 4/8 rhythm",
  "the shape scale"
];

test("jskit's and vue's UI masterclass pass sections give Material 3's official values, in step, and point at JSKIT's own pages", async () => {
  const flat = (text) => text.replace(/\s+/gu, " ").trim();
  const vue = await piece("vue");
  for (const [id, text] of [["jskit", section("UI masterclass pass")], ["vue", vue.section("UI masterclass pass")]]) {
    assert.ok(text, `${id} declares ## UI masterclass pass`);
    for (const value of MATERIAL_3_VALUES) assert.ok(flat(text).includes(value), `${id}: ${value}`);
    assert.ok(text.includes("https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3"), id);
  }
  const jskit = flat(section("UI masterclass pass"));
  assert.match(jskit, /`npx jskit check m3`[^.]*`npx jskit check`/u);
  assert.match(jskit, /`src\/theme\/index\.js`/u);
  assert.match(jskit, /`ShellLayout`/u);
  assert.match(jskit, /`npm run verify` is the whole run the pass asks the person about at its end/u);
  const outside = flat(vue.section("UI masterclass pass"));
  assert.match(outside, /^- In a JSKIT application the `jskit` component's UI masterclass pass guidance governs\./u);
  assert.match(outside, /JSKIT's shell, navigation and `jskit check` apply only to JSKIT applications/u);
  assert.match(outside, /With another component library, keep that library and its design system/u);
});

// Rules alone let screens that broke none of them stay text on one grey surface: each UI section holds a screen to
// JSKIT's A finished screen, and the always-loaded guidance says such a screen is unfinished.
test("jskit's and vue's UI guidance hold every screen to JSKIT's A finished screen, not only to the rules", async () => {
  const flat = (text) => text.replace(/\s+/gu, " ").trim();
  const vue = await piece("vue");
  const finished = "https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3#a-finished-screen";
  for (const [id, text] of [
    ["jskit UI pass", section("UI pass")],
    ["jskit UI masterclass pass", section("UI masterclass pass")],
    ["vue UI pass", vue.section("UI pass")],
    ["vue UI masterclass pass", vue.section("UI masterclass pass")]
  ]) {
    assert.ok(text.includes(finished), id);
    assert.match(flat(text), /flat or text-only/u, id);
  }
  assert.match(flat(section("Guidance")), /A screen of text on neutral surfaces, with no icons, no colour role carrying meaning and no focal point, is unfinished, even when it breaks no rule\./u);
});

async function piece(id) {
  const pieceSource = await readFile(new URL(`../stacks/pieces/${id}.md`, import.meta.url), "utf8");
  const pieceSection = (name) => pieceSource.match(new RegExp(`^## ${name}\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "mu"))?.[1];
  const resources = [...(pieceSection("Resources") || "").matchAll(/```json genesis-resource\n([\s\S]*?)\n```/gu)]
    .map((match) => JSON.parse(match[1]));
  return { source: pieceSource, section: pieceSection, resources };
}

test("each JSKIT database piece declares the full-history migration check, which test runs never replay, as a Verification entry of its own", async () => {
  for (const id of ["jskit-mysql", "jskit-postgresql"]) {
    const database = await piece(id);
    assert.deepEqual(database.section("Verification")?.split("\n").filter((line) => line.trim()), [
      "- Verify `migration history`: `node_modules/.bin/jskit` `migration-history`"
    ], id);
    assert.match(flat(database.section("Guidance")), /`jskit migration-history`, this piece's Verification entry and the last section of `npm run verify`/u, id);
  }
  assert.match(flat(section("Guidance")), /Only the full-history migration check, `jskit migration-history`, replays every migration/u);
  assert.match(flat(section("Guidance")), /`npm run verify` runs exactly these sections, in the same order, browser included, and with a database piece `jskit migration-history` last/u);
});

// `stack add` writes a component's Verification only into a project without one, so a database piece added to a jskit
// project left out the one check that replays its migrations while the Guidance called it "this piece's Verification entry".
test("each JSKIT database piece tells the agent to add its migration-history check last when the project's Verification lacks it", async () => {
  for (const id of ["jskit-mysql", "jskit-postgresql"]) {
    const guidance = flat((await piece(id)).section("Guidance"));
    assert.ok(guidance.includes("writes the entry only into a project without a Verification section: when the project's Verification "
      + "lacks it, add `` - Verify `migration history`: `node_modules/.bin/jskit` `migration-history` `` as its last entry and as the "
      + "last section of `npm run verify`"), id);
  }
});

// A bare `jskit` is not on a project's PATH; JSKIT apps move to a newer release with their own script.
test("each JSKIT database piece names the one update command the jskit piece names", async () => {
  for (const id of ["jskit-mysql", "jskit-postgresql"]) {
    const guidance = flat((await piece(id)).section("Guidance"));
    assert.match(guidance, /prints its usage and fails: run `npm run jskit:update`/u, id);
    assert.doesNotMatch(guidance, /run `jskit update`/u, id);
  }
});

// An ordinary Prepare step runs on a staging host too, where the database comes from its own data and the Deployment's
// Migrate; a step that prepares the development database is written `Prepare database`.
test("each JSKIT database piece records its preparation command as a Prepare database step and the Deployment's Migrate step", async () => {
  for (const id of ["jskit-mysql", "jskit-postgresql"]) {
    const guidance = flat((await piece(id)).section("Guidance"));
    assert.match(guidance, /Record that exact command as a `Prepare database` step of the project's Workspace setup, which a staging host leaves out, and as the Deployment's `Migrate` step/u, id);
  }
});

// The piece is copied into every JSKIT project's session, where a bare `#241` reads as that project's own issue.
test("the JSKIT pieces cite no bare issue number", async () => {
  for (const id of ["jskit", "jskit-mysql", "jskit-postgresql", "jskit-redis", "jskit-bucket"]) {
    assert.doesNotMatch((await piece(id)).source, /\(#\d+\)/u, id);
  }
});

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

// Guidance as one line: a rule's words, whatever its wrapping.
const flat = (text) => String(text).replace(/\s+/gu, " ");

test("jskit's test databases are exactly TEST_DB_NAME and BROWSER_TEST_DB_NAME, each copied per file or worker from one snapshot", async () => {
  const guidance = flat(section("Guidance"));
  // A binding to any other name (whs2 bound TEST_DB_NAMES) is never read by JSKIT.
  assert.match(guidance, /binds `testDatabase` to exactly `TEST_DB_NAME` and `browserTestDatabase` to exactly `BROWSER_TEST_DB_NAME`/u);
  assert.match(guidance, /`<name>_1`, `<name>_2`, \.\.\. up to the machine's test budget/u);
  assert.match(guidance, /restored from one stored snapshot/u);
  // The snapshot's key is stated once: package-owned migrations change with the lockfile.
  assert.match(guidance, /restore `TEST_DB_NAME` from the stored schema snapshot, rebuilt only when a migration or `package-lock\.json` changes/u);
  assert.doesNotMatch(guidance, /keyed by a digest of the migration sources/u);
  assert.match(guidance, /browser run's `prepare` module then seeds each copy/u);
  assert.match(guidance, /`browserTestConfig\(\)` builds the production frontend once per run/u);
  // The copies are the database user's to make: MySQL reads `_` in a GRANT's database name as any one character.
  assert.ok(guidance.includes("`<name>\\_%`"), "the MySQL grant escapes the copies' underscore");
  // And `_` or `%` inside the name itself: `app_test` unescaped also grants `app1test`.
  assert.match(guidance, /with each `_` and `%` in the name escaped as `\\_` and `\\%` too \(`app\\_test` and `app\\_test\\_%` for `app_test`\)/u);
  assert.match(guidance, /PostgreSQL `CREATEDB`/u);
  for (const retired of [/reusable browser-fixture database/u, /migration ledger survives/u, /applies only pending migrations/u,
    /run a production frontend build per check/u]) {
    assert.doesNotMatch(flat(source), retired);
  }
  for (const id of ["jskit-mysql", "jskit-postgresql"]) {
    const adoption = flat((await piece(id)).section("Adoption"));
    assert.match(adoption, /`testDatabase` bound to exactly `TEST_DB_NAME` and `browserTestDatabase` to exactly `BROWSER_TEST_DB_NAME`/u, id);
  }
});

test("jskit runs the whole browser suite as plain npm run test:e2e, and its test-app target names the JSKIT release it needs", () => {
  const guidance = flat(section("Guidance"));
  assert.match(guidance, /The whole browser suite is `npm run test:e2e`/u);
  assert.match(guidance, /one app server and one copy of `BROWSER_TEST_DB_NAME` per Playwright worker/u);
  assert.match(guidance, /`test-app` Outputs target is for interactive checks \(Test Preview\) and managed runs/u);
  assert.match(guidance, /`@jskit-ai\/jskit-catalog` 0\.2\.107 or later/u);
  assert.match(guidance, /0\.2\.104 to 0\.2\.106 serve one server and refuse `\{workers\}`/u);
  assert.match(guidance, /`npm run jskit:update`/u);
});

test("nodejs and jskit state one test concurrency rule: the host's budget, else half the CPUs, and half of it for Playwright", async () => {
  const sanity = flat((await piece("nodejs")).section("Guidance"));
  assert.match(sanity, /`V64_TEST_CONCURRENCY` when the host running the tests sets it/u);
  assert.match(sanity, /otherwise half the CPUs the process may use, at least 1/u);
  assert.match(sanity, /Playwright half that many workers, at least 1/u);
  assert.match(sanity, /The host sets the budget/u);
  assert.doesNotMatch(sanity, /Playwright runs test files in parallel on half the logical cores/u);
  const tests = flat(section("Test pass"));
  assert.match(tests, /`browserTestWorkers\(\)`, half that budget, at least one/u);
  assert.match(tests, /`createPackageTestKnex\(\)`/u, "a file that needs an empty scratch database of its own has a supported way");
});

const RECIPES_URL = "https://mobily-enterprises.github.io/jskit-ai/guide/recipes/";

test("jskit routes each kind of common ask to its JSKIT recipe, simple way first", () => {
  const guidance = flat(section("Guidance"));
  for (const recipe of [
    "installable-app",
    "offline-study",
    "usefulness-study",
    "payments-and-subscriptions",
    "invite-people-with-roles",
    "file-uploads-and-images",
    "reminders-and-digests",
    "another-language"
  ]) {
    assert.ok(guidance.includes(`${RECIPES_URL}${recipe}`), `jskit routes to the ${recipe} recipe`);
  }
  assert.match(guidance, /propose the simple way first, then say there are other options if you want to discuss/u);
});

test("jskit answers \"install on my phone\" with the website install first and Capacitor packaging as the other option", () => {
  const guidance = flat(section("Guidance"));
  const phones = guidance.slice(guidance.indexOf("Shipping the app to phones"));
  assert.ok(phones.length > 0 && phones.indexOf(`${RECIPES_URL}installable-app`) >= 0, "the phone bullet routes to the installable app");
  assert.ok(phones.indexOf(`${RECIPES_URL}installable-app`) < phones.indexOf("`## Packaging`"), "the website install comes first");
  assert.match(phones, /other option/u);
  // The Capacitor details stay as they were.
  for (const kept of ["`web-bundle`", "`capacitor`", "`Content: package <that id>`", "`Platforms: android`", "1024x1024 PNG `Icon`",
    "`Version from: package.json`", "never commit `android/`, `ios/`, `capacitor.config.*`", "Capacitor 8", "`Deep link scheme from`",
    "`App link domains from`", "`APP_URL_SCHEME`", "https://mobily-enterprises.github.io/jskit-ai/guide/app-extras/mobile-capacitor"]) {
    assert.ok(phones.includes(kept), `the phone bullet keeps ${kept}`);
  }
  // @jskit-ai/mobile-capacitor depends on Capacitor 8 since jskit-catalog 0.1.293.
  assert.doesNotMatch(phones, /still on Capacitor 7/u);
});

test("jskit's Verification declares each section of the whole suite once, the browser suite on the production build included", () => {
  assert.deepEqual(lines("Verification"), [
    "- Verify `jskit check`: `npm` `run` `jskit:check`",
    "- Verify `lint`: `npm` `run` `lint`",
    "- Verify `node tests`: `npm` `test`",
    "- Verify `client tests`: `npm` `run` `test:client`",
    "- Verify `browser tests on the production build`: `npm` `run` `test:e2e`"
  ]);
  const guidance = flat(section("Guidance"));
  assert.match(guidance, /`npm run verify` runs exactly these sections, in the same order, browser included/u);
  assert.match(guidance, /a separate build entry would build twice/u);
  // One owner builds the frontend for the browser suite: its config, once per run, never a script's `npm run build` first.
  assert.match(guidance, /\(`npm run test:e2e`, whose `browserTestConfig\(\)` builds the production frontend, so a separate build entry would build twice\)/u);
  assert.doesNotMatch(guidance, /which runs `npm run build` first/u);
});

// JSKIT's guide owns its size limits (files under 1,200 lines from JSKIT 0.2.137, 750 before): a number restated here
// goes stale and has agents squeeze files to it.
test("jskit's Deslop holds server code to JSKIT's Size limits section and states no file, function or line limit of its own", () => {
  assert.ok(
    section("Deslop").includes("`https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features#size-limits`"),
    "jskit's Deslop points at JSKIT's Size limits section"
  );
  assert.doesNotMatch(
    flat(source),
    /\b\d[\d,]*[- ](?:lines?|characters|columns)\b|\b(?:files?|functions?|lines?) (?:\w+ ){0,2}(?:under|below|over|at most|within) \d/iu
  );
});

// JSKIT's realtime guide ("WebSocket only"): realtime fixes Socket.IO's transports to WebSocket and refuses polling, so
// each browser's connection is one WebSocket and the load balancer needs no sticky sessions, only to pass WebSocket
// upgrades on /socket.io.
test("jskit-redis says JSKIT's realtime connects by WebSocket only, so a load balancer passes its upgrades and needs no sticky sessions", async () => {
  const guidance = flat((await piece("jskit-redis")).section("Guidance"));
  assert.ok(guidance.includes("https://mobily-enterprises.github.io/jskit-ai/guide/app-extras/realtime#websocket-only"));
  assert.match(guidance, /JSKIT's realtime connects over WebSocket only/u);
  assert.match(guidance, /needs no sticky sessions for it, only to pass WebSocket upgrades on `\/socket\.io`/u);
  assert.doesNotMatch(guidance, /long-polling, whose requests must|keep each browser on one process/u);
});
