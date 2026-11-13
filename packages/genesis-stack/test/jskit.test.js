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
