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
  assert.match(prompt, /Blueprint is controller-only planning authority/u);
  assert.match(prompt, /deliberately absent\s+from this Machine-stage capsule and workspace/u);
  assert.match(prompt, /Program contract is the product authority for implementation alignment/u);
  assert.match(prompt, /controller requires new completed\s+Machine quality evidence/u);
  assert.match(prompt, /Preserve accepted Program meaning and the reviewed public\s+architecture while correcting Machine discrepancies/u);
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
  assert.match(prompt, /review every supplied source-graph diagnostic for\s+paths assigned as module primaries or auxiliaries/u);
  assert.match(prompt, /never adopt known invalid managed\s+source with an empty, vague, or incomplete repair list/u);
  assert.match(prompt, /Externally supplied identifiers and values\s+from route parameters, requests, command arguments/u);
  assert.match(prompt, /without that\s+Program meaning, list removal of that exact normalization as a concrete\s+repair/u);
  assert.match(prompt, /Do not\s+invent a managed write for a retained artifact/u);
});

test("conversion planning cannot preserve obsolete authoritative public behavior by path", async () => {
  const prompt = await fs.readFile(
    new URL("../prompts/conversion-planner.txt", import.meta.url),
    "utf8"
  );

  assert.match(prompt, /VERSION 8/u);
  assert.match(prompt, /map\s+the complete accepted behavior and public surface/u);
  assert.match(prompt, /externally entered realization/u);
  assert.match(prompt, /independently loaded or directly linked public documents/u);
  assert.match(prompt, /package and framework descriptors or registrations/u);
  assert.match(prompt, /direct production\s+consumers/u);
  assert.match(prompt, /unchanged Program identity, primary path, wrapper, document path,\s+or package entry proves no semantic conformance/u);
  assert.match(prompt, /obsolete public command grammar, callable or export surface, route,\s+documented workflow, result shape, descriptor entry, or direct consumer call/u);
  assert.match(prompt, /under\s+`implementationChanges`[\s\S]*under `testMigrations`[\s\S]*under `packageBoundaryChanges`/u);
  assert.match(prompt, /Do\s+not describe obsolete behavior as preserved/u);
  assert.match(prompt, /Private behavioral comparison that requires source\s+bodies is discharged by mandatory alignment/u);
  assert.match(prompt, /concrete architecture, public-surface,\s+ownership, or package conflict still blocks/u);
  assert.match(prompt, /Do not prescribe a replacement architecture/u);
  assert.match(prompt, /exact\s+module `preamble` and every parsed provided contract/u);
  assert.match(prompt, /complete behavior, parameter, return, type-definition/u);
  assert.match(prompt, /`semanticDefaults` contains\s+every resolved reference, selected field, include closure, semantic hash/u);
  assert.match(prompt, /must not draft a new Program module/u);
  assert.match(prompt, /`inventory\.packageDescriptors` maps each inspected `package\.descriptor\.mjs`/u);
  assert.match(prompt, /include it at its\s+exact path as editable module source/u);
  assert.match(prompt, /`packageDescriptorObligations` gives the accepted-authority disposition/u);
  assert.match(prompt, /`accepted-primary` means preserve that exact accepted Program/u);
  assert.match(prompt, /`root-adapter` means do not invent a descriptor Program/u);
  assert.match(prompt, /preserve every currently owned primary, auxiliary, and controller-derived\s+resource/u);
  assert.match(prompt, /silently narrowing the replacement manifest/u);
  assert.match(prompt, /Every distinct `testMigrations` path grants exactly one managed test write/u);
  assert.match(prompt, /unique related consumer whose authoritative Program Uses\s+transitively include every other related module/u);
  assert.match(prompt, /Do not duplicate the path, choose an\s+owner alphabetically, use implementation import direction as Program\s+authority/u);
  assert.match(prompt, /controller\s+derives and records the complete related-module set/u);
  assert.match(prompt, /when no unique accepted Program convergence consumer exists/u);
  assert.match(prompt, /unaffected-symbol consumer of the same\s+file/u);
  assert.match(prompt, /target-bearing dynamic-import, dynamic-require, or potential\s+module-URL diagnostic/u);
  assert.match(prompt, /resolvable `import\(new URL\(relative, import\.meta\.url\)\)`/u);
  assert.match(prompt, /bare\s+`new URL\(\.\.\., import\.meta\.url\)` construction is not an import edge/u);
  assert.match(prompt, /A wildcard edge observes the complete\s+namespace/u);
  assert.match(prompt, /Targetless test uncertainty does\s+not justify a read or managed write/u);
  assert.match(prompt, /neither requires nor authorizes a managed test\s+migration, even when exactly one module changes/u);
  assert.match(prompt, /one narrow exception is an exact target named by validated\s+`packageBoundaryChanges\[\]\.removeExports\[\]`/u);
  assert.match(prompt, /every named non-root\s+subpath for that target is removed/u);
  assert.match(prompt, /One classification-only exception applies when a hint exactly names/u);
  assert.match(prompt, /never grants boundary,\s+ownership, final-artifact, test-migration, or write authority/u);
  assert.match(prompt, /`machineBindingStatus` is the controller-derived exact binding state/u);
  assert.match(prompt, /accepted\s+Blueprint is immutable during this Machine conversion/u);
  assert.match(prompt, /`sourceGraph\.resourceEdges` and `inventory\.runtimeResources`/u);
  assert.match(prompt, /resource is\s+immutable module evidence, not writable implementation/u);
  assert.match(prompt, /Do not put a runtime-resource path in `modules\[\]\.files`/u);
  assert.match(prompt, /Genesis attaches the exact resource set, hashes it, exposes it\s+read-only/u);
  assert.match(prompt, /exact selected runtime-resource authority/u);
});
