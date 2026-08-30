import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("../", import.meta.url)));

test("genesis-stack is one static optional catalog containing every curated technology", async () => {
  const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  assert.equal(manifest.name, "genesis-stack");
  assert.equal(manifest.genesis.stackPieces, "stacks/pieces");
  assert.equal(manifest.exports, undefined);
  assert.equal(manifest.dependencies, undefined);
  assert.equal(manifest.peerDependencies, undefined);

  const pieces = (await readdir(path.join(root, manifest.genesis.stackPieces)))
    .filter((name) => name.endsWith(".md"))
    .sort();
  assert.deepEqual(pieces, [
    "cpp.md",
    "csharp.md",
    "go.md",
    "java.md",
    "jskit-mysql.md",
    "jskit-postgresql.md",
    "jskit.md",
    "kotlin.md",
    "mysql.md",
    "nodejs.md",
    "php.md",
    "postgresql.md",
    "python.md",
    "ruby.md",
    "rust.md",
    "shell.md",
    "vue.md"
  ]);

  const jskit = await readFile(path.join(root, manifest.genesis.stackPieces, "jskit.md"), "utf8");
  assert.doesNotMatch(jskit, /## Skill/u);
  assert.doesNotMatch(jskit, /@jskit-ai\/agent-docs/u);
  assert.match(jskit, /https:\/\/mobily-enterprises\.github\.io\/jskit-ai\//u);
  assert.match(jskit, /\/guide\/framework\/material-3/u);
  assert.match(jskit, /\/guide\/app-setup\/existing-application-migration/u);
  assert.match(jskit, /## Outputs/u);
  assert.match(jskit, /- Mode: `interactive`/u);
  assert.match(jskit, /#### Presentation/u);
  assert.doesNotMatch(jskit, /## Launch/u);
  assert.match(jskit, /- Recreate on restore: `node_modules`/u);
  assert.doesNotMatch(jskit, /Recreate on restore: `dist`/u);
});
