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
