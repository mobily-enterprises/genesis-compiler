import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const pieces = path.resolve(fileURLToPath(new URL("../stacks/pieces/", import.meta.url)));

function section(source, name) {
  const match = source.match(new RegExp(`^## ${name}\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "mu"));
  return match ? match[1].trim() : null;
}

// The framework pieces' database defaults (root, postgres, an empty password) are those of a local throwaway server;
// the shared database pieces every one of them requires say what a deployment connects as.
test("the mysql and postgresql pieces keep a deployment to a least-privilege application user", async () => {
  for (const [id, superuser] of [["mysql", "root"], ["postgresql", "postgres"]]) {
    const guidance = section(await readFile(path.join(pieces, `${id}.md`), "utf8"), "Guidance").replace(/\s+/gu, " ");
    assert.match(guidance, /least-privilege application user/u, id);
    assert.ok(guidance.includes(`never \`${superuser}\``), id);
  }
});

// 26 Dec 2026 (review): mysql's least-privilege grant was on an undefined `<name>`.* with `_` and `%` unescaped, which a
// grant reads as wildcards: a grant on `app_prod`.* also reaches `app1prod`.
test("the mysql piece escapes the database name in its least-privilege grant", async () => {
  const guidance = section(await readFile(path.join(pieces, "mysql.md"), "utf8"), "Guidance").replace(/\s+/gu, " ");
  assert.match(guidance, /granted only on the app's own database, `<db>`\.\* where `<db>` is its name with each `_` and `%` escaped as `\\_` and `\\%`/u);
  assert.doesNotMatch(guidance, /`<name>`\.\*/u);
});
