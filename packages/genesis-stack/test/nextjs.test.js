import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("../", import.meta.url)));

async function piece() {
  return readFile(path.join(root, "stacks/pieces/nextjs.md"), "utf8");
}

function section(source, name) {
  const match = source.match(new RegExp(`^## ${name}\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "mu"));
  assert.ok(match, `missing ## ${name}`);
  return match[1];
}

test("nextjs requires nodejs, conflicts with express and links the framework docs", async () => {
  const source = await piece();
  assert.equal(section(source, "Requires").trim(), "- `nodejs`");
  assert.equal(section(source, "Conflicts").trim(), "- `express`");
  assert.match(section(source, "Description"), /https:\/\/nextjs\.org\/docs/u);
  assert.match(section(source, "Description"), /next\.config\./u);
  for (const absent of ["Skill", "Connected development", "Environment files", "Environment defaults", "Resources"]) {
    assert.doesNotMatch(source, new RegExp(`^## ${absent}$`, "mu"));
  }
});

test("nextjs proposes the exact setup, run, verification and deployment lines", async () => {
  const source = await piece();
  assert.equal(
    section(source, "Workspace setup").trim(),
    "- Prepare `Install dependencies` from `package.json` `package-lock.json` `.npmrc` with `nodejs` when `package.json` exists: `npm` `install`",
  );
  const outputs = section(source, "Outputs");
  for (const line of [
    "### Target `app`: Run Next.js app",
    "- Default.",
    "- Mode: `interactive`",
    "- Runtimes: `nodejs`",
    "- Run `Develop`: `npm` `run` `dev` `--` `--hostname` `{host}` `--port` `{port}`",
    "- Kind: `web`",
    "- Preferred port: `3000`",
    "- URL path: `/`",
    "- Ready when: `GET` `/` returns `200`",
  ]) assert.ok(outputs.includes(`${line}\n`), line);
  assert.deepEqual(section(source, "Verification").trim().split("\n"), [
    "- Verify `lint`: `npm` `run` `lint`",
    "- Verify `build`: `npm` `run` `build`",
  ]);
  assert.deepEqual(section(source, "Deployment").trim().split("\n"), [
    "- Runtimes: `nodejs`",
    "- Recreate on restore: `node_modules` `.next/cache`",
    "- Ready when: `GET` `/` returns `200`",
    "- Prepare `Install dependencies`: `npm` `ci`",
    "- Build `Build`: `npm` `run` `build`",
    "- Serve `Start`: `sh` `-c` `exec npm start -- --hostname \"$HOST\"`",
  ]);
});

test("nextjs guidance covers the framework traps without naming a host product", async () => {
  const source = await piece();
  const guidance = section(source, "Guidance");
  for (const token of [
    "allowedDevOrigins",
    "serverActions.allowedOrigins",
    "X-Forwarded-Host",
    "NEXT_PUBLIC_",
    "AUTH_SECRET",
    "AUTH_TRUST_HOST",
    "node_modules/next/dist/docs/",
    "--hostname",
    "NODE_ENV=production",
    "migrate deploy",
    "redirect: false",
    "authorized",
    "await connection()",
  ]) assert.ok(guidance.includes(token), token);
  for (const name of ["Description", "Guidance", "Adoption", "Deslop"]) {
    assert.doesNotMatch(section(source, name), /vibe64|preview|managed|vibe64-helper/iu, name);
  }
});
