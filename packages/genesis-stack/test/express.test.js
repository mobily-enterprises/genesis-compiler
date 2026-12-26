import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../stacks/pieces/express.md", import.meta.url), "utf8");

function section(name) {
  const match = source.match(new RegExp(`^## ${name}\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "mu"));
  assert.ok(match, `express.md declares ## ${name}`);
  return match[1];
}

test("express requires nodejs and conflicts with nextjs", () => {
  assert.match(section("Requires"), /^- `nodejs`$/mu);
  assert.match(section("Conflicts"), /^- `nextjs`$/mu);
  assert.match(section("Description"), /https:\/\/expressjs\.com\//u);
});

test("express proposes its consumer sections verbatim", () => {
  const lines = (name) => section(name).split("\n").filter((line) => line.trim());
  assert.deepEqual(lines("Workspace setup"), [
    "- Prepare `Install dependencies` from `package.json` `package-lock.json` `.npmrc` with `nodejs` when `package.json` exists: `npm` `install`"
  ]);
  assert.deepEqual(lines("Outputs"), [
    "### Target `app`: Run Express app",
    "- Default.",
    "- Mode: `interactive`",
    "- Runtimes: `nodejs`",
    "- Run `Develop`: `npm` `start`",
    "#### Presentation",
    "- Kind: `web`",
    "- Preferred port: `3000`",
    "- URL path: `/`",
    "- Ready when: `GET` `/health` returns `200`"
  ]);
  assert.deepEqual(lines("Verification"), ["- Verify `application`: `npm` `test`"]);
  assert.deepEqual(lines("Deployment"), [
    "- Runtimes: `nodejs`",
    "- Recreate on restore: `node_modules`",
    "- Ready when: `GET` `/health` returns `200`",
    "- Prepare `Install dependencies`: `npm` `ci` `--omit=dev`",
    "- Serve `Start`: `npm` `start`"
  ]);
});

test("express declares no skill, connected development, dotenv file or defaults", () => {
  for (const name of ["Skill", "Connected development", "Environment files", "Environment defaults", "Resources"]) {
    assert.doesNotMatch(source, new RegExp(`^## ${name}$`, "mu"));
  }
});

test("express prose is host-neutral and names the framework traps", () => {
  const prose = ["Description", "Guidance", "Adoption", "Deslop"].map(section).join("\n");
  assert.doesNotMatch(prose, /vibe64|preview|managed|vibe64-helper/iu);
  for (const token of [
    "trust proxy",
    "trust proxy fn",
    "'loopback'",
    "X-Forwarded-Host",
    "SESSION_SECRET",
    "openssl rand -base64 32",
    "secure: 'auto'",
    "MemoryStore",
    "/health",
    "process.env.HOST",
    "NODE_ENV=production",
    "--omit=dev",
    "Origin: null",
    "no-referrer",
    "frameguard: false",
    "frameAncestors: null",
    "process.loadEnvFile()"
  ]) {
    assert.ok(prose.includes(token), `express guidance names ${token}`);
  }
});

// The piece's own Environments rule says nothing branches on NODE_ENV; its development shortcuts read APP_ENV like the
// rest, so `test` or a mistyped NODE_ENV never gets the relaxed framing or a throwaway session secret.
// A health probe sends no `Origin`, so CORS never applies to it; a loopback origin in a CORS allow-list only lets
// pages served on the machine read the app's responses.
test("express keeps loopback out of a CORS allow-list: the health probe needs no CORS", () => {
  const guidance = section("Guidance").replace(/\s+/gu, " ");
  assert.match(guidance, /A host allow-list must also admit loopback for the health probe/u);
  assert.match(guidance, /A CORS allow-list admits only the app's real browser origins: a probe sends no `Origin`, so it needs no CORS entry/u);
  assert.doesNotMatch(guidance, /CORS allow-list must also admit loopback/u);
});

test("express's development shortcuts read APP_ENV, never NODE_ENV", () => {
  const guidance = section("Guidance").replace(/\s+/gu, " ");
  assert.doesNotMatch(guidance, /when `NODE_ENV` is not `production`/u);
  assert.match(guidance, /Only when `APP_ENV` is `development`, read through the one environment module below, pass `frameguard: false`/u);
  assert.match(guidance, /refuse to start without it unless `APP_ENV` is `development` or `test`/u);
  assert.doesNotMatch(guidance, /refuse to start in production without it/u);
});
