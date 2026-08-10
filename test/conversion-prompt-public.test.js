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
  assert.match(prompt, /identifiers and values supplied by route parameters, requests,\s+commands, environment, retained records/u);
  assert.match(prompt, /Do not add trimming, case folding, coercion, defaulting/u);
});

test("conversion planning keeps unconsumed exported helpers out of Program", async () => {
  const prompt = await fs.readFile(
    new URL("../prompts/conversion-planner.txt", import.meta.url),
    "utf8"
  );

  assert.match(prompt, /unconsumed helper for\s+installer, test, or implementation convenience/u);
  assert.match(prompt, /makes that helper private/u);
  assert.match(prompt, /Do not copy\s+it into Program/u);
  assert.match(prompt, /complete current application Blueprint/u);
  assert.match(prompt, /not a\s+summary of the selected module/u);
  assert.match(prompt, /When it is absent, synthesize one full\s+Blueprint/u);
});

test("conversion planning retains exact generator evidence and known managed repairs", async () => {
  const prompt = await fs.readFile(
    new URL("../prompts/conversion-planner.txt", import.meta.url),
    "utf8"
  );

  assert.match(prompt, /`genesis\/stack\.md` itself is always selected stack guidance/u);
  assert.match(prompt, /exact feature token also appears in both a selected file anchor\s+and an ordered compilation hint/u);
  assert.match(prompt, /Similar prefixes, longer feature\s+names, and ordinary prose are not exact marker evidence/u);
  assert.match(prompt, /Cite `genesis\/stack\.md` as `explicit-decision` boundary evidence/u);
  assert.match(prompt, /affirmatively declares that exact generated value bundle/u);
  assert.match(prompt, /Negated prose,\s+near-match paths, and approximate wording are not declarations/u);
  assert.match(prompt, /inspect every related path assigned as a module\s+primary or auxiliary for obvious parse and static defects/u);
  assert.match(prompt, /never adopt known invalid\s+managed source with an empty, vague, or incomplete repair list/u);
  assert.match(prompt, /Externally supplied identifiers and values from route\s+parameters, requests, command arguments/u);
  assert.match(prompt, /without that Program meaning, list removal of that exact\s+normalization as a concrete repair/u);
  assert.match(prompt, /Do not\s+invent a managed write for a retained artifact/u);
});
