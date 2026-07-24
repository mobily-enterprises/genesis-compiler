import assert from "node:assert/strict";
import test from "node:test";

import { checkProgram, synchronizeFile } from "../src/index.js";
import {
  GREETING_PROGRAM,
  createGitProject,
  ownershipManifest,
  readContext,
  report
} from "./oracle-helpers.js";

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
    "src/calculate.js": "export function calculate(value) { return value * 2; }\n",
    "src/first.js": "import { calculate } from './calculate.js';\nexport function first(value) { return calculate(value); }\n",
    "src/second.js": "export { calculate as second } from './calculate.js';\n",
    "test/calculate.test.js": "import { calculate } from '../src/calculate.js';\ncalculate(2);\n"
  }, {
    exports: {
      "./*": "./src/*.js"
    }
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
  assert.equal(capsule.capsuleVersion, 7);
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
