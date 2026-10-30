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
