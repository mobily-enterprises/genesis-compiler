import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";

test("implementation alignment preserves non-import Program bindings", async () => {
  const prompt = await fs.readFile(
    new URL("../prompts/conversion-implementation.txt", import.meta.url),
    "utf8"
  );

  assert.match(prompt, /Program Use does not always require a source-language import/u);
  assert.match(prompt, /HTML\s+document provider has no JavaScript export to import/u);
  assert.match(prompt, /exact document filename or built path/u);
  assert.match(prompt, /Never invent an HTML loader, wrapper module, or\s+unsupported import/u);
});
