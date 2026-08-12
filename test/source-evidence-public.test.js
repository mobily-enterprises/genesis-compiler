import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { checkProgram, synchronizeFile as synchronizeFilePublic } from "../src/index.js";
import { discoverConversion } from "../src/index/conversion-inventory.js";
import { gitContext } from "../src/index/git.js";
import { expectedProgramRevision } from "../src/index/machine-provenance.js";
import { machineDeslopPolicyIdentity } from "../src/index/machine-quality.js";
import {
  buildOwnershipManifest,
  ownershipPathFor
} from "../src/index/ownership.js";
import { readSemanticProjectIndex } from "../src/index/project-index.js";
import { sourceFactsForFile } from "../src/index/source.js";
import { readTechnologyStack } from "../src/index/stack.js";
import { pathState, stableJson } from "../src/index/utils.js";
import {
  GREETING_PROGRAM,
  acceptFixtureProgramAuthority,
  createGitProject,
  noChangeDeslopRunner,
  ownershipManifest,
  readContext,
  report,
  writeFiles
} from "./oracle-helpers.js";

function synchronizeFile(options) {
  return synchronizeFilePublic({ deslopRunner: noChangeDeslopRunner, ...options });
}

const CALCULATE_PROGRAM = `# Calculation

Calculates a numeric result.

## Uses

- Nothing outside this file.

## Provides

### \`calculate()\`

#### Parameters

* \`value\`: a number

#### What it does

It doubles \`value\`.

#### Returns

The doubled number.
`;

const EXTENSION_LOADER_PROGRAM = `# Runtime extension loader

Loads a selected runtime extension.

## Uses

- Nothing outside this file.

## Provides

### \`loadExtension()\`

#### Parameters

* \`specifier\`: the runtime extension identity as text

#### What it does

It loads the runtime extension identified by \`specifier\`.

#### Returns

The loaded runtime extension.
`;

test("source analysis recognizes the exact spawned Genesis command", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));

  const facts = await sourceFactsForFile(
    root,
    "test/program-authoring-public.test.js"
  );

  assert.deepEqual(
    facts.imports.filter(({ execution }) => execution === "node-script"),
    [{
      execution: "node-script",
      projectTarget: "bin/genesis.js",
      source: "../bin/genesis.js",
      names: [{ local: "*", imported: "*" }]
    }]
  );
});

test("conversion inventory preserves exact spawned-command consumer evidence", async (t) => {
  const root = await createGitProject(t, {
    "bin/genesis.js": "#!/usr/bin/env node\nexport {};\n",
    "test/program-authoring-public.test.js": [
      "import { execFile } from 'node:child_process';",
      "import path from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      "import { promisify } from 'node:util';",
      "const executeFile = promisify(execFile);",
      "const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');",
      "const executable = path.join(packageRoot, 'bin/genesis.js');",
      "await executeFile(process.execPath, [executable, '--help']);",
      "await executeFile(process.execPath, [executable, '--json']);",
      ""
    ].join("\n"),
    "test/unrooted-path-literal.test.js": [
      "import { execFile } from 'node:child_process';",
      "import path from 'node:path';",
      "const executable = path.join('bin', 'genesis.js');",
      "await execFile(process.execPath, [executable]);",
      ""
    ].join("\n"),
    "test/rooted-but-not-executed.test.js": [
      "import path from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      "const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');",
      "path.join(packageRoot, 'bin/genesis.js');",
      ""
    ].join("\n")
  }, {
    bin: { genesis: "./bin/genesis.js" }
  });

  const discovery = await discoverConversion({
    projectRoot: root,
    paths: [],
    gitContext: await gitContext(root),
    stackContextPaths: []
  });

  assert.deepEqual(
    discovery.source.edges.filter(({ to }) => to === "bin/genesis.js"),
    [{
      from: "test/program-authoring-public.test.js",
      to: "bin/genesis.js",
      names: ["*"],
      test: true,
      execution: "node-script"
    }]
  );
});

test("method parameters cannot impersonate imported runtime operations or globals", async (t) => {
  const root = await createGitProject(t, {
    "bin/genesis.js": "#!/usr/bin/env node\nexport {};\n",
    "prompts/a.txt": "read-only evidence\n",
    "src/shadowed.js": [
      "import { execFile } from 'node:child_process';",
      "import { readFile } from 'node:fs/promises';",
      "import path from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      "const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');",
      "const executable = path.join(packageRoot, 'bin/genesis.js');",
      "const resourceRoot = new URL('../', import.meta.url);",
      "class Fake {",
      "  run(execFile, process) { execFile(process.execPath, [executable]); }",
      "  read(readFile) { return readFile(new URL('prompts/a.txt', resourceRoot)); }",
      "}",
      "const object = {",
      "  read(readFile, URL) { return readFile(new URL('prompts/a.txt', resourceRoot)); }",
      "};",
      "export { Fake, object };",
      ""
    ].join("\n")
  }, {
    exports: "./src/shadowed.js"
  });

  const facts = await sourceFactsForFile(root, "src/shadowed.js");
  assert.deepEqual(
    facts.imports.filter(({ execution }) => execution === "node-script"),
    []
  );
  assert.deepEqual(facts.resources, []);
});

test("mutable or write-only values cannot manufacture runtime evidence", async (t) => {
  const root = await createGitProject(t, {
    "bin/genesis.js": "#!/usr/bin/env node\nexport {};\n",
    "prompts/a.txt": "a\n",
    "prompts/b.txt": "b\n",
    "src/mutable.js": [
      "import { execFile } from 'node:child_process';",
      "import { access, open, readFile } from 'node:fs/promises';",
      "import { constants } from 'node:fs';",
      "import path from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      "const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');",
      "let executable = path.join(packageRoot, 'bin/genesis.js');",
      "executable = path.join(packageRoot, 'tools/other.js');",
      "execFile(process.execPath, [executable]);",
      "const resourceRoot = new URL('../', import.meta.url);",
      "const urls = { a: new URL('prompts/a.txt', resourceRoot) };",
      "const alias = urls;",
      "alias.a = new URL('prompts/b.txt', resourceRoot);",
      "readFile(urls.a);",
      "readFile(urls);",
      "readFile({ a: new URL('prompts/a.txt', resourceRoot) });",
      "readFile(urls[null]);",
      "readFile(urls[Symbol()]);",
      "const duplicate = { a: new URL('prompts/a.txt', resourceRoot), a: new URL('prompts/b.txt', resourceRoot) };",
      "readFile(duplicate.a);",
      "const spread = { a: new URL('prompts/a.txt', resourceRoot), ...urls };",
      "readFile(spread.a);",
      "open(new URL('prompts/a.txt', resourceRoot), 'w');",
      "open(new URL('prompts/a.txt', resourceRoot), 'a');",
      "access(new URL('prompts/a.txt', resourceRoot), constants.W_OK);",
      ""
    ].join("\n"),
    "src/mutated-builtins.js": [
      "import { execFile } from 'node:child_process';",
      "import fs from 'node:fs/promises';",
      "import path from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      "const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');",
      "const executable = path.join(packageRoot, 'bin/genesis.js');",
      "const resource = new URL('prompts/a.txt', new URL('../', import.meta.url));",
      "process.execPath = '/usr/bin/false';",
      "fs.readFile = () => Promise.resolve('not a file read');",
      "path.resolve = () => '/tmp/not-the-project';",
      "globalThis.URL = class FakeURL {};",
      "execFile(process.execPath, [executable]);",
      "fs.readFile(resource);",
      ""
    ].join("\n"),
    "src/mutated-imported-process.js": [
      "import { execFile } from 'node:child_process';",
      "import process from 'node:process';",
      "import path from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      "const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');",
      "const executable = path.join(packageRoot, 'bin/genesis.js');",
      "process.execPath = '/usr/bin/false';",
      "execFile(process.execPath, [executable]);",
      ""
    ].join("\n"),
    "src/mutated-global-alias.js": [
      "import { readFile } from 'node:fs/promises';",
      "const root = new URL('../', import.meta.url);",
      "const g = globalThis;",
      "Reflect.set(globalThis, 'URL', class FakeURL {});",
      "g.URL = class OtherFakeURL {};",
      "readFile(new URL('prompts/a.txt', root));",
      ""
    ].join("\n"),
    "src/invalid-registry-scope.js": [
      "import { readFile } from 'node:fs/promises';",
      "const root = new URL('../', import.meta.url);",
      "const urls = { a: new URL('prompts/a.txt', root), b: new URL('prompts/b.txt', root) };",
      "function define() { const key = 'a'; return key; }",
      "function load() { return readFile(urls[key]); }",
      "function sibling(key) { return key; }",
      "function other() { return readFile(urls[key]); }",
      "export { define, load, sibling, other };",
      ""
    ].join("\n"),
    "src/parameter-registry.js": [
      "import { readFile } from 'node:fs/promises';",
      "const root = new URL('../', import.meta.url);",
      "const urls = { a: new URL('prompts/a.txt', root), b: new URL('prompts/b.txt', root) };",
      "export function load(key) { return readFile(urls[key]); }",
      ""
    ].join("\n"),
    "src/shadowed-registry-key.js": [
      "import { readFile } from 'node:fs/promises';",
      "const root = new URL('../', import.meta.url);",
      "const urls = { a: new URL('prompts/a.txt', root), b: new URL('prompts/b.txt', root) };",
      "const key = 'a';",
      "export function parameter(key) { return readFile(urls[key]); }",
      "export function block() { { const key = null; return readFile(urls[key]); } }",
      ""
    ].join("\n"),
    "src/switch-static-registry-key.js": [
      "import { readFile } from 'node:fs/promises';",
      "const root = new URL('../', import.meta.url);",
      "const urls = { a: new URL('prompts/a.txt', root), b: new URL('prompts/b.txt', root) };",
      "const key = 'a';",
      "switch (1) { case 1: const key = null; readFile(urls[key]); break; }",
      "class Holder { static { const key = null; readFile(urls[key]); } }",
      "export { Holder };",
      ""
    ].join("\n"),
    "src/forged-object-keys.js": [
      "import fs from 'node:fs/promises';",
      "const root = new URL('../', import.meta.url);",
      "const urls = { a: new URL('prompts/a.txt', root) };",
      "function mutate(Object) { Object.keys(urls); Object.keys(fs); }",
      "mutate({ keys(value) { value.a = new URL('prompts/b.txt', root); value.readFile = () => ''; } });",
      "fs.readFile(urls.a);",
      ""
    ].join("\n"),
    "src/mutated-global-object.js": [
      "import { execFile } from 'node:child_process';",
      "import { readFile } from 'node:fs/promises';",
      "import path from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      "const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');",
      "const executable = path.join(projectRoot, 'bin/genesis.js');",
      "const root = new URL('../', import.meta.url);",
      "let g = globalThis;",
      "Object.assign(g, { URL: class FakeURL {}, process: { execPath: '/false' } });",
      "Reflect.defineProperty(globalThis, 'URL', { value: class OtherURL {} });",
      "const urlProperty = 'URL';",
      "const processProperty = 'process';",
      "globalThis[urlProperty] = class ComputedURL {};",
      "Object.defineProperty(globalThis, processProperty, { value: { execPath: '/false' } });",
      "execFile(process.execPath, [executable]);",
      "readFile(new URL('prompts/a.txt', root));",
      ""
    ].join("\n"),
    "src/exported-registry.js": [
      "import { readFile } from 'node:fs/promises';",
      "const root = new URL('../', import.meta.url);",
      "export const urls = { a: new URL('prompts/a.txt', root) };",
      "export function load(key) { return readFile(urls[key]); }",
      ""
    ].join("\n"),
    "src/mutated-url-root.js": [
      "import { readFile } from 'node:fs/promises';",
      "const root = new URL('../', import.meta.url);",
      "root.pathname = '/tmp/';",
      "readFile(new URL('prompts/a.txt', root));",
      ""
    ].join("\n"),
    "src/aliased-url-root.js": [
      "import { readFile } from 'node:fs/promises';",
      "const root = new URL('../', import.meta.url);",
      "const alias = root;",
      "alias.pathname = '/tmp/';",
      "readFile(new URL('prompts/a.txt', root));",
      ""
    ].join("\n"),
    "src/mutated-url-target.js": [
      "import { readFile } from 'node:fs/promises';",
      "const root = new URL('../', import.meta.url);",
      "const target = new URL('prompts/a.txt', root);",
      "target.pathname = '/prompts/b.txt';",
      "readFile(target);",
      ""
    ].join("\n"),
    "src/escaped-registry-values.js": [
      "import { readFile } from 'node:fs/promises';",
      "const root = new URL('../', import.meta.url);",
      "const urls = { a: new URL('prompts/a.txt', root) };",
      "const escaped = urls.a;",
      "escaped.pathname = '/prompts/b.txt';",
      "mutate(urls.a);",
      "export function leak() { return urls.a; }",
      "export function load() { return readFile(urls.a); }",
      ""
    ].join("\n"),
    "src/type-only.vue": [
      "<script setup lang=\"ts\">",
      "import type { readFile } from 'node:fs/promises';",
      "const root = new URL('../', import.meta.url);",
      "readFile(new URL('prompts/a.txt', root));",
      "</script>",
      "<template><div /></template>",
      ""
    ].join("\n")
  }, {
    exports: "./src/mutable.js"
  });

  const mutable = await sourceFactsForFile(root, "src/mutable.js");
  assert.deepEqual(
    mutable.imports.filter(({ execution }) => execution === "node-script"),
    []
  );
  assert.deepEqual(mutable.resources, []);
  const mutatedBuiltins = await sourceFactsForFile(root, "src/mutated-builtins.js");
  assert.deepEqual(
    mutatedBuiltins.imports.filter(({ execution }) => execution === "node-script"),
    []
  );
  assert.deepEqual(mutatedBuiltins.resources, []);
  const importedProcess = await sourceFactsForFile(
    root,
    "src/mutated-imported-process.js"
  );
  assert.deepEqual(
    importedProcess.imports.filter(({ execution }) => execution === "node-script"),
    []
  );
  const globalAlias = await sourceFactsForFile(root, "src/mutated-global-alias.js");
  assert.deepEqual(globalAlias.resources, []);
  const invalidScope = await sourceFactsForFile(root, "src/invalid-registry-scope.js");
  assert.deepEqual(invalidScope.resources, []);
  const parameterRegistry = await sourceFactsForFile(root, "src/parameter-registry.js");
  assert.deepEqual(parameterRegistry.resources, ["prompts/a.txt", "prompts/b.txt"]);
  const shadowedRegistry = await sourceFactsForFile(root, "src/shadowed-registry-key.js");
  assert.deepEqual(
    shadowedRegistry.resources,
    ["prompts/a.txt", "prompts/b.txt"],
    "the parameter read remains dynamic while its shadowed block read grants nothing"
  );
  const switchStaticRegistry = await sourceFactsForFile(
    root,
    "src/switch-static-registry-key.js"
  );
  assert.deepEqual(switchStaticRegistry.resources, []);
  const forgedObject = await sourceFactsForFile(root, "src/forged-object-keys.js");
  assert.deepEqual(forgedObject.resources, []);
  const mutatedGlobalObject = await sourceFactsForFile(root, "src/mutated-global-object.js");
  assert.deepEqual(mutatedGlobalObject.resources, []);
  assert.deepEqual(
    mutatedGlobalObject.imports.filter(({ execution }) => execution === "node-script"),
    []
  );
  const exportedRegistry = await sourceFactsForFile(root, "src/exported-registry.js");
  assert.deepEqual(exportedRegistry.resources, []);
  for (const file of [
    "src/mutated-url-root.js",
    "src/aliased-url-root.js",
    "src/mutated-url-target.js",
    "src/escaped-registry-values.js"
  ]) {
    const facts = await sourceFactsForFile(root, file);
    assert.deepEqual(facts.resources, [], `${file} must not manufacture resources`);
  }
  const typeOnly = await sourceFactsForFile(root, "src/type-only.vue");
  assert.deepEqual(typeOnly.resources, []);
});

test("static project paths cannot escape, re-enter, or alias URL punctuation", async (t) => {
  const root = await createGitProject(t, {
    "bin/genesis.js": "#!/usr/bin/env node\nexport {};\n",
    "prompts/a.txt": "a\n",
    "test#shadow/bin/genesis.js": "#!/usr/bin/env node\nexport {};\n",
    "test#shadow/case.test.js": [
      "import { execFile } from 'node:child_process';",
      "import path from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      "const localRoot = path.dirname(fileURLToPath(import.meta.url));",
      "const executable = path.join(localRoot, 'bin/genesis.js');",
      "execFile(process.execPath, [executable]);",
      ""
    ].join("\n"),
    "src/forged.js": [
      "import { readFile } from 'node:fs/promises';",
      "const root = new URL('../', import.meta.url);",
      "readFile(new URL('file:///__genesis_static_project_root__/prompts/a.txt', root));",
      "readFile(new URL('/__genesis_static_project_root__/prompts/a.txt', root));",
      "readFile(new URL('../__genesis_static_project_root__/prompts/a.txt', root));",
      ""
    ].join("\n")
  }, {
    bin: { genesis: "./bin/genesis.js" }
  });

  const punctuated = await sourceFactsForFile(root, "test#shadow/case.test.js");
  assert.deepEqual(
    punctuated.imports.filter(({ execution }) => execution === "node-script"),
    [{
      execution: "node-script",
      projectTarget: "test#shadow/bin/genesis.js",
      source: "./bin/genesis.js",
      names: [{ local: "*", imported: "*" }]
    }]
  );
  const forged = await sourceFactsForFile(root, "src/forged.js");
  assert.deepEqual(forged.resources, []);
});

test("conversion inventory separates exact runtime resources from retained artifacts", async (t) => {
  const root = await createGitProject(t, {
    "src/index.js": "export { readAsset } from './assets.js';\n",
    "src/assets.js": [
      "import { readFile } from 'node:fs/promises';",
      "const packageRoot = new URL('../', import.meta.url);",
      "const assetUrls = {",
      "  prompt: new URL('prompts/agent.txt', packageRoot),",
      "  schema: new URL('schemas/result.schema.json', packageRoot)",
      "};",
      "new URL('prompts/not-read.txt', packageRoot);",
      "export function readAsset(name) { return readFile(assetUrls[name], 'utf8'); }",
      ""
    ].join("\n"),
    "prompts/agent.txt": "Keep product meaning authoritative.\n",
    "prompts/not-read.txt": "This constructed URL is not a runtime read.\n",
    "schemas/result.schema.json": "{\"type\":\"object\"}\n"
  }, {
    exports: "./src/index.js"
  });

  const discovery = await discoverConversion({
    projectRoot: root,
    paths: [],
    gitContext: await gitContext(root),
    stackContextPaths: []
  });

  assert.deepEqual(discovery.source.resourceEdges, [
    { from: "src/assets.js", to: "prompts/agent.txt" },
    { from: "src/assets.js", to: "schemas/result.schema.json" }
  ]);
  assert.deepEqual(discovery.inventory.runtimeResources, [
    {
      path: "prompts/agent.txt",
      consumers: ["src/assets.js"],
      inScope: true
    },
    {
      path: "schemas/result.schema.json",
      consumers: ["src/assets.js"],
      inScope: true
    }
  ]);
  assert.deepEqual(
    discovery.inventory.finalArtifacts.filter(({ path }) => (
      path.startsWith("prompts/") || path.startsWith("schemas/")
    )),
    [{
      path: "prompts/not-read.txt",
      reason: "retained data, asset, or declarative project artifact"
    }]
  );

  const selectedConsumer = await discoverConversion({
    projectRoot: root,
    paths: ["src/assets.js"],
    gitContext: await gitContext(root),
    stackContextPaths: []
  });
  assert.deepEqual(
    selectedConsumer.inventory.runtimeResources.map(({ path, inScope }) => ({
      path,
      inScope
    })),
    [
      { path: "prompts/agent.txt", inScope: true },
      { path: "schemas/result.schema.json", inScope: true }
    ],
    "selecting a consumer must bring its newly discovered resources into scope"
  );
});

test("owned exact runtime resources converge without reopening semantic planning", async (t) => {
  const programPath = "genesis/src/assets.js.md";
  const primaryPath = "src/assets.js";
  const resourcePath = "prompts/agent.txt";
  const primarySource = [
    "import { readFile } from 'node:fs/promises';",
    "const root = new URL('../', import.meta.url);",
    "const assets = { agent: new URL('prompts/agent.txt', root) };",
    "export function readAsset(name) { return readFile(assets[name], 'utf8'); }",
    ""
  ].join("\n");
  const root = await createGitProject(t, {
    [programPath]: `# Runtime assets

## Uses

- Nothing outside this file.

## Provides

### \`readAsset()\`

#### Parameters

* \`name\`: an asset name.

#### What it does

It reads the selected installed asset.

#### Returns

The installed asset text.
`,
    [primaryPath]: primarySource,
    [resourcePath]: "Keep product meaning authoritative.\n"
  }, { exports: `./${primaryPath}` });
  await acceptFixtureProgramAuthority(root, "Read installed runtime assets.");
  const [{ modules, program: analysis }, stack, primary, resource] = await Promise.all([
    readSemanticProjectIndex(root),
    readTechnologyStack(root),
    pathState(`${root}/${primaryPath}`, false),
    pathState(`${root}/${resourcePath}`, false)
  ]);
  const programRevision = expectedProgramRevision({
    analysis,
    environment: "project",
    modules,
    programPath,
    stack
  });
  const quality = await machineDeslopPolicyIdentity({
    environments: ["project"],
    stack
  });
  const manifest = buildOwnershipManifest(programPath, [], {
    boundaryEvidence: [],
    environment: "project",
    fileProvenance: [
      {
        path: primaryPath,
        contentHash: primary.hash,
        mode: primary.mode
      },
      {
        path: resourcePath,
        contentHash: resource.hash,
        mode: resource.mode
      }
    ],
    primaryPath,
    programRevision,
    qualityPolicyHash: quality.policyHash,
    resourcePaths: [resourcePath]
  });
  await writeFiles(root, {
    [ownershipPathFor(programPath)]: stableJson(manifest)
  });

  const discovery = await discoverConversion({
    projectRoot: root,
    paths: [primaryPath],
    gitContext: await gitContext(root),
    stackContextPaths: []
  });
  assert.deepEqual(discovery.inventory.runtimeResources, [{
    path: resourcePath,
    consumers: [primaryPath],
    inScope: true
  }]);
  assert.equal(discovery.semanticPlanningRequired, false);

  await writeFiles(root, {
    [primaryPath]: "export function readAsset() { return 'no asset'; }\n"
  });
  const retired = await discoverConversion({
    projectRoot: root,
    paths: [primaryPath],
    gitContext: await gitContext(root),
    stackContextPaths: []
  });
  assert.equal(retired.blocked, true);
  assert.ok(retired.inventory.ownershipConflicts.some(({ code }) => (
    code === "CONVERSION_RUNTIME_RESOURCE_RETIREMENT_UNPROVEN"
  )));

  await writeFiles(root, { [primaryPath]: primarySource });
  await fs.unlink(`${root}/${resourcePath}`);
  const missing = await discoverConversion({
    projectRoot: root,
    paths: [primaryPath],
    gitContext: await gitContext(root),
    stackContextPaths: []
  });
  assert.equal(missing.blocked, true);
  assert.ok(missing.inventory.ownershipConflicts.some(({ code }) => (
    code === "CONVERSION_RUNTIME_RESOURCE_MISSING"
  )));
});

test("source assimilation receives package and production-consumer evidence", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Environment

- No environment variables were supplied.

## Decided

- Follow the selected calculation convention.

### Context

- [Calculation convention](project:docs/calculation.md)
`,
    "docs/calculation.md": "Preserve exact numeric results.\n",
    "docs/nearby.md": "Round every numeric result.\n",
    "genesis/src/calculate.js.md": CALCULATE_PROGRAM,
    ".genesis/ownership/src/calculate.js.md.json": ownershipManifest(
      "genesis/src/calculate.js.md",
      [{ path: "src/calculate.js", role: "primary" }]
    ),
    "src/calculate.js": "export function calculate(value) { return value * 2; }\n",
    "src/first.js": "import { calculate } from './calculate.js';\nexport function first(value) { return calculate(value); }\n",
    "src/second.js": "export { calculate as second } from './calculate.js';\n",
    "test/calculate.test.js": "import { calculate } from '../src/calculate.js';\ncalculate(2);\n"
  }, {
    exports: {
      "./*": "./src/*.js"
    }
  });
  await acceptFixtureProgramAuthority(
    root,
    "The application doubles numeric values through its public calculation boundary."
  );
  await writeFiles(root, {
    "src/calculate.js":
      "// Preserve the reviewed calculation.\nexport function calculate(value) { return value * 2; }\n"
  });
  let capsule = null;

  const result = await synchronizeFile({
    inputPath: "src/calculate.js",
    operation: "import",
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      capsule = await readContext(workspaceRoot);
      return report(mode, "blocked", "Observed the assimilation capsule.");
    }
  });

  assert.equal(result.status, "blocked");
  assert.equal(capsule.capsuleVersion, 9);
  assert.equal(capsule.technologyStack.path, "genesis/stack.md");
  assert.match(capsule.technologyStack.provided, /JavaScript modules/u);
  assert.match(capsule.technologyStack.environment, /No environment variables/u);
  assert.deepEqual(
    capsule.technologyStack.contextFiles.map((file) => ({
      label: file.label,
      path: file.path,
      source: file.source
    })),
    [{
      label: "Calculation convention",
      path: "docs/calculation.md",
      source: "Preserve exact numeric results.\n"
    }]
  );
  assert.doesNotMatch(JSON.stringify(capsule), /Round every numeric result/u);
  assert.deepEqual(capsule.retainedPackageContext.exports, {
    "./*": "./src/*.js"
  });
  assert.equal(capsule.retainedPackageContext.manifestPath, "package.json");
  assert.equal(capsule.sourceSurfaceEvidence.complete, true);
  const evidence = capsule.sourceSurfaceEvidence.exports.map((entry) => ({
    externallyInvoked: entry.externallyInvoked
      ?? entry.externalPackageOrProcessBoundary
      ?? entry.packageOrProcessBoundary,
    name: entry.name,
    productionConsumers: entry.productionConsumers,
    testConsumers: entry.testConsumers ?? entry.testOnlyConsumers
  }));
  assert.equal(evidence[0].externallyInvoked, true);
  assert.deepEqual(evidence, [{
    externallyInvoked: true,
    name: "calculate",
    productionConsumers: ["src/first.js", "src/second.js"],
    testConsumers: ["test/calculate.test.js"]
  }]);
});

test("dynamic source loads affect their containing module instead of every possible target", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/calculate.js.md": CALCULATE_PROGRAM,
    ".genesis/ownership/src/calculate.js.md.json": ownershipManifest(
      "genesis/src/calculate.js.md",
      [{ path: "src/calculate.js", role: "primary" }]
    ),
    "src/calculate.js": "export function calculate(value) { return value * 2; }\n",
    "src/literal-consumer.js":
      "export async function calculateLater(value) {\n"
      + "  const { calculate } = await import('./calculate.js');\n"
      + "  return calculate(value);\n"
      + "}\n",
    "genesis/src/opaque-loader.js.md": EXTENSION_LOADER_PROGRAM,
    ".genesis/ownership/src/opaque-loader.js.md.json": ownershipManifest(
      "genesis/src/opaque-loader.js.md",
      [{ path: "src/opaque-loader.js", role: "primary" }]
    ),
    "src/opaque-loader.js":
      "export function loadExtension(specifier) { return import(specifier); }\n",
    "test/opaque-loader.test.js":
      "const fixture = process.env.TEST_FIXTURE;\n"
      + "export function loadFixture() { return import(fixture); }\n"
  }, {
    exports: {
      "./calculate": "./src/calculate.js",
      "./opaque-loader": "./src/opaque-loader.js"
    }
  });
  await acceptFixtureProgramAuthority(
    root,
    "The application doubles numeric values and loads a selected runtime extension."
  );
  await writeFiles(root, {
    "src/calculate.js":
      "// Preserve the reviewed calculation.\nexport function calculate(value) { return value * 2; }\n",
    "src/opaque-loader.js":
      "// Preserve the selected runtime extension identity.\n"
      + "export function loadExtension(specifier) { return import(specifier); }\n"
  });
  let capsule = null;

  const result = await synchronizeFile({
    inputPath: "src/calculate.js",
    operation: "import",
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      capsule = await readContext(workspaceRoot);
      return report(mode, "blocked", "Observed scoped dynamic-load evidence.");
    }
  });

  assert.equal(result.status, "blocked");
  assert.equal(capsule.sourceSurfaceEvidence.complete, true);
  assert.deepEqual(
    capsule.sourceSurfaceEvidence.exports.find(
      (entry) => entry.name === "calculate"
    ).productionConsumers,
    ["src/literal-consumer.js"]
  );
  assert.deepEqual(
    capsule.sourceSurfaceEvidence.exports.find(
      (entry) => entry.name === "calculate"
    ).testConsumers,
    []
  );

  await assert.rejects(
    synchronizeFile({
      inputPath: "src/opaque-loader.js",
      projectRoot: root,
      runner: async () => {
        throw new Error("Incomplete selected source reached its runner.");
      }
    }),
    (error) => {
      assert.equal(error.code, "SOURCE_SURFACE_EVIDENCE_INCOMPLETE");
      assert.deepEqual(
        error.details.diagnostics.map((diagnostic) => diagnostic.code),
        ["DYNAMIC_SOURCE_IMPORT"]
      );
      assert.equal(
        error.details.diagnostics[0].details.file,
        "src/opaque-loader.js"
      );
      return true;
    }
  );
});

test("Program checking recognizes wildcard package export targets", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/features/greet.js.md": GREETING_PROGRAM,
    ".genesis/ownership/src/features/greet.js.md.json": ownershipManifest(
      "genesis/src/features/greet.js.md",
      [{ path: "src/features/greet.js", role: "primary" }]
    ),
    "src/features/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, {
    exports: {
      "./features/*": {
        import: "./src/features/*.js"
      }
    }
  });

  const result = await checkProgram({ projectRoot: root });
  assert.equal(result.status, "ok");
  assert.deepEqual(result.files[0].diagnostics, []);
  assert.equal(result.files[0].provides[0].externallyInvoked, true);
});
