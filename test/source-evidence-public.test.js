import assert from "node:assert/strict";
import test from "node:test";

import { checkProgram, synchronizeFile } from "../src/index.js";
import {
  GREETING_PROGRAM,
  acceptFixtureProgramAuthority,
  createGitProject,
  ownershipManifest,
  readContext,
  report,
  writeFiles
} from "./oracle-helpers.js";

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
  assert.equal(capsule.capsuleVersion, 8);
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
