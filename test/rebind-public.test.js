import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  inspectBinding,
  rebindModule,
  statusFile,
  synchronizeFile
} from "../src/index.js";
import { prepareOwnershipWrite } from "../src/index/ownership.js";
import { resolveSynchronizationInput } from "../src/index/sync.js";
import {
  GREETING_PROGRAM,
  createGitProject,
  noChangeDeslopRunner,
  report,
  writeWorkspace
} from "./oracle-helpers.js";

const PROGRAM = GREETING_PROGRAM.replace(
  "\n## Uses",
  "\n## Boundary\n\n`library`\n\n## Uses"
);

const STACK = `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Execution environments

### \`server\`

- Kind: \`server\`.

### \`worker\`

- Kind: \`server\`.

## Environment

- No environment variables were supplied.

## Decided

- Keep the fixture dependency-free.

### Commands

- Verify \`public contract\`: \`node\` \`--test\` \`test/public.test.js\`
`;

const COMPONENT_HASH = `sha256:${"0".repeat(64)}`;

const ENVIRONMENT_POLICY_STACK = `# Stack

## Components

- \`server-tech\` from \`test:server\` at \`${COMPONENT_HASH}\`

- \`worker-tech\` from \`test:worker\` at \`${COMPONENT_HASH}\`

## Provided

## Capabilities

## Execution environments

### \`server-tech\`

#### \`server\`

- Kind: \`server\`.
- Components: \`server-tech\`.

### \`worker-tech\`

#### \`worker\`

- Kind: \`server\`.
- Components: \`worker-tech\`.

## Environment

## Seeding

### \`server-tech\`

- Construct the server runtime.

### \`worker-tech\`

- Construct the worker runtime.

## Development

### \`server-tech\`

- Develop the server runtime.

### \`worker-tech\`

- Develop the worker runtime.

## Deslop

### \`server-tech\`

- Keep request ownership direct in the server runtime.

### \`worker-tech\`

- Keep worker lifecycle ownership explicit and singular.

## Semantic defaults

## Boundary harness

## Commands

### Project

- Verify \`public contract\`: \`node\` \`--test\` \`test/public.test.js\`
`;

const SHARED_ENVIRONMENT_POLICY_STACK = `# Stack

## Components

- \`shared-tech\` from \`test:shared\` at \`${COMPONENT_HASH}\`

## Provided

## Capabilities

## Execution environments

### \`shared-tech\`

#### \`server\`

- Kind: \`server\`.
- Components: \`shared-tech\`.

#### \`worker\`

- Kind: \`server\`.
- Components: \`shared-tech\`.

## Environment

## Seeding

### \`shared-tech\`

- Construct the shared runtime.

## Development

### \`shared-tech\`

- Develop the shared runtime.

## Deslop

### \`shared-tech\`

- Keep shared request and lifecycle ownership direct.

## Semantic defaults

## Boundary harness

## Commands

### Project

- Verify \`public contract\`: \`node\` \`--test\` \`test/public.test.js\`
`;

function realization(primary, auxiliaries = []) {
  return `${JSON.stringify({
    schemaVersion: 3,
    programFile: "genesis/greeting.md",
    environment: "server",
    boundary: "external",
    boundaryEvidence: [{
      kind: "package-export",
      source: "package.json",
      symbols: ["greet()"],
      reason: "The package export exposes the greeting library."
    }],
    files: [
      { path: primary, role: "primary" },
      ...auxiliaries.map((file) => ({ path: file, role: "auxiliary" }))
    ]
  }, null, 2)}\n`;
}

async function fixture(t, stack = STACK) {
  return createGitProject(t, {
    "genesis/stack.md": stack,
    "genesis/greeting.md": PROGRAM,
    ".genesis/ownership/greeting.md.json": realization("src/greeting.js"),
    "src/greeting.js":
      "export function greet(name) { return `Hello, ${name}!`; }\n",
    "test/public.test.js": `import assert from "node:assert/strict";
import test from "node:test";
import { greet } from "../src/greeting.js";

test("public greeting", () => {
  assert.equal(greet("Ada"), "Hello, Ada!");
});
`
  }, {
    exports: "./src/greeting.js"
  });
}

async function rebindRunner({ mode, workspaceRoot }) {
  await writeWorkspace(
    workspaceRoot,
    "src/greeting-next.mjs",
    "export function greet(name) { return `Hello, ${name}!`; }\n"
  );
  await writeWorkspace(
    workspaceRoot,
    "src/greeting.js",
    'export { greet } from "./greeting-next.mjs";\n'
  );
  return report(mode);
}

async function upgradeBindingToV5(root) {
  await synchronizeFile({
    deslopRunner: async () => {
      throw new Error("a source-neutral legacy binding upgrade reached Deslop");
    },
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("a source-neutral legacy binding upgrade reached the compiler");
    }
  });
  const binding = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/ownership/greeting.md.json"),
    "utf8"
  ));
  assert.equal(binding.schemaVersion, 5);
  assert.match(binding.qualityPolicyHash, /^sha256:[0-9a-f]{64}$/u);
}

function privateRebindRoot(root) {
  const projectKey = createHash("sha256")
    .update(`${root}\0`)
    .digest("hex")
    .slice(0, 24);
  return path.join(root, ".git", "genesis", "rebind", projectKey);
}

test("ordinary synchronization cannot claim explicit rebind authority", async (t) => {
  const root = await fixture(t);
  await fs.writeFile(
    path.join(root, ".genesis/ownership/greeting.md.json"),
    realization("src/greeting-next.mjs", ["src/greeting.js"])
  );
  let runnerCalled = false;

  await assert.rejects(
    synchronizeFile({
      inputPath: "genesis/greeting.md",
      operation: "compile",
      projectRoot: root,
      runner: async () => {
        runnerCalled = true;
        throw new Error("An unreviewed rebind reached the compiler.");
      }
    }),
    (error) => (
      error.code === "SYNCHRONIZATION_BINDING_AUTHORITY_CHANGED"
      && /rebind/u.test(error.details?.guidance || "")
    )
  );
  assert.equal(runnerCalled, false);
});

test("rebind previews, verifies, and then installs only the matching proposal", async (t) => {
  const root = await fixture(t);

  const planned = await rebindModule({
    deslopRunner: noChangeDeslopRunner,
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting-next.mjs",
    runner: rebindRunner
  });

  assert.equal(planned.status, "planned");
  assert.equal(planned.applied, false);
  assert.equal(planned.proposal.current.primary, "src/greeting.js");
  assert.equal(planned.proposal.requested.primary, "src/greeting-next.mjs");
  assert.deepEqual(planned.proposal.compatibilityFacades, ["src/greeting.js"]);
  assert.ok(planned.proposal.nativeManifests.includes("package.json"));
  assert.ok(planned.proposal.createdFiles.includes("src/greeting-next.mjs"));
  assert.equal(planned.proposal.quality.status, "completed");
  assert.equal(
    planned.proposal.changedFiles.includes("src/greeting-next.mjs"),
    false
  );
  await assert.rejects(
    fs.access(path.join(root, "src/greeting-next.mjs")),
    /ENOENT/u
  );
  assert.match(
    await fs.readFile(path.join(root, "src/greeting.js"), "utf8"),
    /function greet/u
  );

  const resumed = await rebindModule({
    projectRoot: root,
    resume: true
  });
  assert.equal(resumed.proposal.proposalId, planned.proposal.proposalId);
  assert.deepEqual(resumed.proposal.quality, planned.proposal.quality);

  const installed = await rebindModule({
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting-next.mjs",
    write: true
  });

  assert.equal(installed.status, "updated");
  assert.equal(installed.applied, true);
  assert.equal(
    installed.proposal.proposalId,
    planned.proposal.proposalId
  );
  assert.deepEqual(installed.proposal.quality, planned.proposal.quality);
  assert.match(
    await fs.readFile(path.join(root, "src/greeting.js"), "utf8"),
    /greeting-next\.mjs/u
  );
  assert.match(
    await fs.readFile(path.join(root, "src/greeting-next.mjs"), "utf8"),
    /function greet/u
  );

  const realizationResult = await inspectBinding({
    inputPath: "src/greeting.js",
    projectRoot: root
  });
  assert.equal(realizationResult.role, "auxiliary");
  assert.equal(realizationResult.primary, "src/greeting-next.mjs");
  assert.deepEqual(realizationResult.auxiliaries, ["src/greeting.js"]);

  const status = await statusFile({
    inputPath: "src/greeting-next.mjs",
    projectRoot: root
  });
  assert.equal(status.reconciled, true);

  const bindingPath = path.join(
    root,
    ".genesis/ownership/greeting.md.json"
  );
  const acceptedBindingSource = await fs.readFile(bindingPath, "utf8");
  const tamperedBinding = JSON.parse(acceptedBindingSource);
  tamperedBinding.boundaryEvidence[0].reason =
    "A valid-looking but unreviewed authority change.";
  await fs.writeFile(
    bindingPath,
    `${JSON.stringify(tamperedBinding, null, 2)}\n`
  );

  await assert.rejects(
    synchronizeFile({
      inputPath: "genesis/greeting.md",
      projectRoot: root,
      runner: async () => {
        throw new Error("Tampered binding authority reached the compiler.");
      }
    }),
    (error) => error.code === "SYNCHRONIZATION_BINDING_AUTHORITY_CHANGED"
  );

  await fs.writeFile(bindingPath, acceptedBindingSource);

  let runnerCalled = false;
  const synchronized = await synchronizeFile({
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    runner: async () => {
      runnerCalled = true;
      throw new Error("A current explicitly rebound module reached the compiler.");
    }
  });
  assert.equal(synchronized.status, "unchanged");
  assert.equal(runnerCalled, false);
});

test("a same-revision rebind is reviewable without a compiler or quality model call", async (t) => {
  const root = await fixture(t, SHARED_ENVIRONMENT_POLICY_STACK);
  await upgradeBindingToV5(root);
  let runnerCalls = 0;
  let deslopCalls = 0;
  const planned = await rebindModule({
    deslopRunner: async () => {
      deslopCalls += 1;
      throw new Error("source-neutral rebind must not run Deslop");
    },
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    runner: async () => {
      runnerCalls += 1;
      throw new Error("source-neutral rebind must not run a compiler model");
    }
  });
  assert.equal(planned.status, "planned");
  assert.equal(planned.proposal.current.primary, "src/greeting.js");
  assert.equal(planned.proposal.requested.primary, "src/greeting.js");
  assert.equal(planned.proposal.requested.environment, "server");
  assert.equal(planned.proposal.qualityRequired, false);
  assert.deepEqual(planned.proposal.qualityBasis, {
    sourceChanged: false,
    policyChanged: false,
    policyContinuityUnproven: false
  });
  assert.equal(planned.proposal.qualityPolicyTransition.changed, false);
  assert.equal(
    planned.proposal.qualityPolicyTransition.previousPolicyHash,
    planned.proposal.qualityPolicyTransition.requestedPolicyHash
  );
  assert.equal(planned.proposal.quality, null);
  assert.equal(planned.proposal.semanticInputTransition.changed, false);
  assert.equal(
    planned.proposal.semanticInputTransition.acceptedProgramRevision,
    planned.proposal.semanticInputTransition.requestedProgramRevision
  );
  assert.deepEqual(planned.proposal.compilerAssessment, {
    schemaVersion: 1,
    required: false,
    status: "not-required"
  });
  assert.equal(runnerCalls, 0);
  assert.equal(deslopCalls, 0);

  const resumed = await rebindModule({ projectRoot: root, resume: true });
  assert.equal(resumed.proposal.proposalId, planned.proposal.proposalId);
  assert.equal(resumed.proposal.quality, null);

  const installed = await rebindModule({
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    write: true
  });
  assert.equal(installed.status, "updated");
  assert.equal(installed.proposal.quality, null);
  const binding = await inspectBinding({
    inputPath: "src/greeting.js",
    projectRoot: root
  });
  assert.equal(binding.environment.id, "server");
  const status = await statusFile({
    inputPath: "src/greeting.js",
    projectRoot: root
  });
  assert.equal(status.reconciled, true);
});

test("a changed v6 resource is preserved through rebind assessment, quality, Verify, and install", async (t) => {
  const root = await fixture(t, SHARED_ENVIRONMENT_POLICY_STACK);
  await upgradeBindingToV5(root);
  const resourcePath = "prompts/greeting.txt";
  await writeWorkspace(root, resourcePath, "Greeting resource version one.\n");
  const resolved = await resolveSynchronizationInput(
    root,
    "genesis/greeting.md",
    "sync"
  );
  const prepared = await prepareOwnershipWrite({
    projectRoot: root,
    sourceRoot: root,
    pair: resolved.pair,
    resourcePaths: [resourcePath],
    preserveExistingResources: false
  });
  await fs.writeFile(path.join(root, prepared.relative), prepared.content, "utf8");
  await writeWorkspace(root, resourcePath, "Greeting resource version two.\n");

  await assert.rejects(
    rebindModule({
      inputPath: resourcePath,
      projectRoot: root,
      targetPath: "src/greeting.js"
    }),
    (error) => error.code === "IMPLEMENTATION_OWNED_AS_RESOURCE"
  );

  let compilerCalls = 0;
  let qualityInspection = null;
  const planned = await rebindModule({
    deslopRunner: async ({ inspectionPaths, writePaths }) => {
      qualityInspection = { inspectionPaths, writePaths };
      return {
        schemaVersion: 1,
        summary: "The implementation remains coherent with the changed resource.",
        inspectedFiles: inspectionPaths,
        changedFiles: [],
        findings: []
      };
    },
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    runner: async ({ denyPaths, mode, workspaceRoot }) => {
      compilerCalls += 1;
      assert.deepEqual(denyPaths, [resourcePath]);
      assert.equal(
        await fs.readFile(path.join(workspaceRoot, resourcePath), "utf8"),
        "Greeting resource version two.\n"
      );
      return report(
        mode,
        "unchanged",
        "The resource change retains the accepted Program meaning."
      );
    }
  });

  assert.equal(compilerCalls, 1);
  assert.deepEqual(qualityInspection, {
    inspectionPaths: [resourcePath, "src/greeting.js"],
    writePaths: ["src/greeting.js"]
  });
  assert.deepEqual(planned.proposal.current.resources, [resourcePath]);
  assert.deepEqual(planned.proposal.requested.resources, [resourcePath]);
  assert.deepEqual(planned.proposal.machineProvenanceTransition, {
    schemaVersion: 1,
    status: "proven",
    changed: true,
    changedFiles: [resourcePath],
    resourceChanged: true,
    resourceChangedFiles: [resourcePath],
    sourceChanged: false,
    sourceChangedFiles: []
  });
  assert.deepEqual(planned.proposal.qualityBasis, {
    sourceChanged: false,
    resourceChanged: true,
    policyChanged: false,
    policyContinuityUnproven: false
  });
  assert.equal(planned.proposal.quality.status, "completed");
  assert.equal(
    planned.proposal.verification.some(({ kind, status }) => (
      kind === "verify" && status === "passed"
    )),
    true
  );

  const installed = await rebindModule({
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    write: true
  });
  assert.equal(installed.applied, true);
  const binding = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/ownership/greeting.md.json"),
    "utf8"
  ));
  assert.equal(binding.schemaVersion, 6);
  assert.deepEqual(
    binding.files.filter(({ role }) => role === "resource").map(({ path: file }) => file),
    [resourcePath]
  );
  assert.equal(
    await fs.readFile(path.join(root, resourcePath), "utf8"),
    "Greeting resource version two.\n"
  );
});

test("an unproven legacy binding requires compiler and quality assessment even at the same target", async (t) => {
  const root = await fixture(t, SHARED_ENVIRONMENT_POLICY_STACK);
  let runnerCalls = 0;
  let deslopCalls = 0;

  const planned = await rebindModule({
    deslopRunner: async (request) => {
      deslopCalls += 1;
      return noChangeDeslopRunner(request);
    },
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    runner: async ({ mode }) => {
      runnerCalls += 1;
      return report(mode, "unchanged", "The legacy Machine remains semantically valid.");
    }
  });

  assert.equal(runnerCalls, 1);
  assert.equal(deslopCalls, 1);
  assert.equal(planned.proposal.semanticInputTransition.acceptedProgramRevision, null);
  assert.equal(planned.proposal.semanticInputTransition.changed, true);
  assert.equal(planned.proposal.machineProvenanceTransition.status, "unproven");
  assert.equal(planned.proposal.qualityPolicyTransition.continuityUnproven, true);
  assert.equal(planned.proposal.compilerAssessment.required, true);
  assert.equal(planned.proposal.quality.status, "completed");

  await rebindModule({
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    write: true
  });
  const status = await statusFile({
    inputPath: "src/greeting.js",
    projectRoot: root
  });
  assert.equal(status.reconciled, true);
});

test("a pre-policy-identity v5 binding requires one policy-only quality pass", async (t) => {
  const root = await fixture(t, SHARED_ENVIRONMENT_POLICY_STACK);
  await upgradeBindingToV5(root);
  const bindingPath = path.join(root, ".genesis/ownership/greeting.md.json");
  const accepted = JSON.parse(await fs.readFile(bindingPath, "utf8"));
  delete accepted.qualityPolicyHash;
  await fs.writeFile(bindingPath, `${JSON.stringify(accepted, null, 2)}\n`);
  let runnerCalls = 0;
  let deslopCalls = 0;

  const planned = await rebindModule({
    deslopRunner: async (request) => {
      deslopCalls += 1;
      return noChangeDeslopRunner(request);
    },
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    runner: async () => {
      runnerCalls += 1;
      throw new Error("policy-only compatibility upgrade reached the compiler");
    }
  });

  assert.equal(runnerCalls, 0);
  assert.equal(deslopCalls, 1);
  assert.equal(planned.proposal.semanticInputTransition.changed, false);
  assert.deepEqual(planned.proposal.qualityPolicyTransition, {
    schemaVersion: 1,
    previousPolicyHash: null,
    requestedPolicyHash: planned.proposal.quality.policyHash,
    changed: false,
    continuityUnproven: true
  });
  assert.deepEqual(planned.proposal.qualityBasis, {
    sourceChanged: false,
    policyChanged: false,
    policyContinuityUnproven: true
  });
  assert.equal(planned.proposal.compilerAssessment.required, false);

  await rebindModule({
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    write: true
  });
  const rebound = JSON.parse(await fs.readFile(bindingPath, "utf8"));
  assert.equal(rebound.qualityPolicyHash, planned.proposal.quality.policyHash);
  const status = await statusFile({
    inputPath: "src/greeting.js",
    projectRoot: root
  });
  assert.equal(status.reconciled, true);
});

test("a modified v5 Machine cannot be rebound onto itself without assessment and quality evidence", async (t) => {
  const root = await fixture(t, SHARED_ENVIRONMENT_POLICY_STACK);
  await upgradeBindingToV5(root);
  await fs.appendFile(
    path.join(root, "src/greeting.js"),
    "// Retained local explanation.\n"
  );
  let runnerCalls = 0;
  let deslopCalls = 0;

  const planned = await rebindModule({
    deslopRunner: async (request) => {
      deslopCalls += 1;
      return noChangeDeslopRunner(request);
    },
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    runner: async ({ mode }) => {
      runnerCalls += 1;
      return report(mode, "unchanged", "The retained explanation preserves behavior.");
    }
  });

  assert.equal(runnerCalls, 1);
  assert.equal(deslopCalls, 1);
  assert.equal(planned.proposal.semanticInputTransition.changed, false);
  assert.deepEqual(planned.proposal.machineProvenanceTransition, {
    schemaVersion: 1,
    status: "proven",
    changed: true,
    changedFiles: ["src/greeting.js"],
    sourceChanged: true,
    sourceChangedFiles: ["src/greeting.js"]
  });
  assert.deepEqual(planned.proposal.qualityBasis, {
    sourceChanged: true,
    policyChanged: false,
    policyContinuityUnproven: false
  });
  assert.equal(planned.proposal.quality.status, "completed");
  assert.equal(planned.proposal.compilerAssessment.required, true);

  await rebindModule({
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    write: true
  });
  const status = await statusFile({
    inputPath: "src/greeting.js",
    projectRoot: root
  });
  assert.equal(status.reconciled, true);
});

test("mode-only v5 Machine drift requires compiler assessment but not Deslop", async (t) => {
  const root = await fixture(t, SHARED_ENVIRONMENT_POLICY_STACK);
  await upgradeBindingToV5(root);
  await fs.chmod(path.join(root, "src/greeting.js"), 0o755);
  let runnerCalls = 0;
  let deslopCalls = 0;

  const planned = await rebindModule({
    deslopRunner: async () => {
      deslopCalls += 1;
      throw new Error("mode-only Machine drift reached Deslop");
    },
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    runner: async ({ mode }) => {
      runnerCalls += 1;
      return report(mode, "unchanged", "The executable mode does not alter product behavior.");
    }
  });

  assert.equal(runnerCalls, 1);
  assert.equal(deslopCalls, 0);
  assert.deepEqual(planned.proposal.machineProvenanceTransition, {
    schemaVersion: 1,
    status: "proven",
    changed: true,
    changedFiles: ["src/greeting.js"],
    sourceChanged: false,
    sourceChangedFiles: []
  });
  assert.deepEqual(planned.proposal.qualityBasis, {
    sourceChanged: false,
    policyChanged: false,
    policyContinuityUnproven: false
  });
  assert.equal(planned.proposal.quality, null);
  assert.equal(planned.proposal.compilerAssessment.required, true);

  await rebindModule({
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    write: true
  });
  const status = await statusFile({
    inputPath: "src/greeting.js",
    projectRoot: root
  });
  assert.equal(status.reconciled, true);
});

test("same-environment Stack policy evolution uses the accepted policy identity", async (t) => {
  const root = await fixture(t, ENVIRONMENT_POLICY_STACK);
  await upgradeBindingToV5(root);
  const stackPath = path.join(root, "genesis/stack.md");
  const stack = await fs.readFile(stackPath, "utf8");
  await fs.writeFile(
    stackPath,
    stack.replace(
      "Keep request ownership direct in the server runtime.",
      "Keep server request ownership explicit, direct, and singular."
    )
  );
  let runnerCalls = 0;
  let deslopCalls = 0;

  const planned = await rebindModule({
    deslopRunner: async (request) => {
      deslopCalls += 1;
      assert.match(request.prompt, /explicit, direct, and singular/u);
      return noChangeDeslopRunner(request);
    },
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    runner: async ({ mode }) => {
      runnerCalls += 1;
      return report(mode, "unchanged", "The implementation remains semantically valid.");
    }
  });

  assert.equal(runnerCalls, 1);
  assert.equal(deslopCalls, 1);
  assert.equal(planned.proposal.semanticInputTransition.changed, true);
  assert.equal(planned.proposal.semanticInputTransition.authorityChanged, true);
  assert.equal(planned.proposal.qualityPolicyTransition.changed, true);
  assert.notEqual(
    planned.proposal.qualityPolicyTransition.previousPolicyHash,
    planned.proposal.qualityPolicyTransition.requestedPolicyHash
  );
  assert.deepEqual(planned.proposal.qualityBasis, {
    sourceChanged: false,
    policyChanged: true,
    policyContinuityUnproven: false
  });
  assert.equal(planned.proposal.quality.status, "completed");

  await rebindModule({
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    write: true
  });
  const status = await statusFile({
    inputPath: "src/greeting.js",
    projectRoot: root
  });
  assert.equal(status.reconciled, true);
});

test("unrelated same-environment Stack authority invokes the compiler but not Deslop", async (t) => {
  const root = await fixture(t, ENVIRONMENT_POLICY_STACK);
  await upgradeBindingToV5(root);
  const stackPath = path.join(root, "genesis/stack.md");
  const stack = await fs.readFile(stackPath, "utf8");
  await fs.writeFile(
    stackPath,
    stack.replace(
      "Develop the server runtime.",
      "Develop the server runtime with explicit lifecycle boundaries."
    )
  );
  let runnerCalls = 0;
  let deslopCalls = 0;

  const planned = await rebindModule({
    deslopRunner: async () => {
      deslopCalls += 1;
      throw new Error("unchanged applicable policy reached Deslop");
    },
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    runner: async ({ mode }) => {
      runnerCalls += 1;
      return report(
        mode,
        "unchanged",
        "The Machine remains valid under the revised development authority."
      );
    }
  });

  assert.equal(runnerCalls, 1);
  assert.equal(deslopCalls, 0);
  assert.equal(planned.proposal.semanticInputTransition.changed, true);
  assert.equal(planned.proposal.qualityPolicyTransition.changed, false);
  assert.equal(
    planned.proposal.qualityPolicyTransition.previousPolicyHash,
    planned.proposal.qualityPolicyTransition.requestedPolicyHash
  );
  assert.deepEqual(planned.proposal.qualityBasis, {
    sourceChanged: false,
    policyChanged: false,
    policyContinuityUnproven: false
  });
  assert.equal(planned.proposal.qualityRequired, false);
  assert.equal(planned.proposal.quality, null);
  assert.equal(planned.proposal.compilerAssessment.required, true);

  await rebindModule({
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    write: true
  });
  const status = await statusFile({
    inputPath: "src/greeting.js",
    projectRoot: root
  });
  assert.equal(status.reconciled, true);
});

test("a semantic-only environment change invokes the compiler but not Deslop", async (t) => {
  const root = await fixture(t, SHARED_ENVIRONMENT_POLICY_STACK);
  await upgradeBindingToV5(root);
  let runnerCalls = 0;
  let deslopCalls = 0;

  const planned = await rebindModule({
    deslopRunner: async () => {
      deslopCalls += 1;
      throw new Error("source-neutral unchanged-policy rebind reached Deslop");
    },
    environment: "worker",
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    runner: async ({ mode }) => {
      runnerCalls += 1;
      return report(
        mode,
        "unchanged",
        "The Machine remains valid for the worker environment."
      );
    }
  });

  assert.equal(runnerCalls, 1);
  assert.equal(deslopCalls, 0);
  assert.equal(planned.proposal.semanticInputTransition.changed, true);
  assert.equal(planned.proposal.qualityPolicyTransition.changed, false);
  assert.equal(planned.proposal.qualityRequired, false);
  assert.equal(planned.proposal.quality, null);
  assert.deepEqual(planned.proposal.compilerAssessment, {
    schemaVersion: 1,
    required: true,
    status: "completed"
  });

  await rebindModule({
    environment: "worker",
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    write: true
  });
  const status = await statusFile({
    inputPath: "src/greeting.js",
    projectRoot: root
  });
  assert.equal(status.reconciled, true);
});

test("an environment rebind assesses changed semantic authority and then runs its changed quality policy", async (t) => {
  const root = await fixture(t, ENVIRONMENT_POLICY_STACK);
  await upgradeBindingToV5(root);
  const before = await fs.readFile(path.join(root, "src/greeting.js"), "utf8");
  let runnerCalls = 0;
  let deslopCalls = 0;
  let deslopProgramRevision = null;

  const planned = await rebindModule({
    deslopRunner: async (request) => {
      deslopCalls += 1;
      assert.match(request.prompt, /worker lifecycle ownership explicit/u);
      assert.doesNotMatch(request.prompt, /request ownership direct/u);
      deslopProgramRevision = request.prompt.match(
        /"programRevision"\s*:\s*"(sha256:[0-9a-f]{64})"/u
      )?.[1] || null;
      return noChangeDeslopRunner(request);
    },
    environment: "worker",
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    runner: async ({ mode, workspaceRoot }) => {
      runnerCalls += 1;
      const context = JSON.parse(await fs.readFile(
        path.join(workspaceRoot, ".genesis/context.json"),
        "utf8"
      ));
      assert.match(context.technologyStack.seeding, /Construct the worker runtime/u);
      assert.match(context.technologyStack.development, /Develop the worker runtime/u);
      assert.doesNotMatch(context.technologyStack.seeding, /server runtime/u);
      assert.doesNotMatch(context.technologyStack.development, /server runtime/u);
      return report(
        mode,
        "unchanged",
        "The Machine remains valid under the requested worker authority."
      );
    }
  });

  assert.equal(planned.status, "planned");
  assert.equal(planned.proposal.qualityRequired, true);
  assert.deepEqual(planned.proposal.qualityBasis, {
    sourceChanged: false,
    policyChanged: true,
    policyContinuityUnproven: false
  });
  assert.equal(planned.proposal.qualityPolicyTransition.changed, true);
  assert.notEqual(
    planned.proposal.qualityPolicyTransition.previousPolicyHash,
    planned.proposal.qualityPolicyTransition.requestedPolicyHash
  );
  assert.equal(planned.proposal.quality.status, "completed");
  assert.equal(planned.proposal.semanticInputTransition.changed, true);
  assert.notEqual(
    planned.proposal.semanticInputTransition.acceptedProgramRevision,
    planned.proposal.semanticInputTransition.requestedProgramRevision
  );
  assert.equal(
    deslopProgramRevision,
    planned.proposal.semanticInputTransition.requestedProgramRevision
  );
  assert.deepEqual(planned.proposal.compilerAssessment, {
    schemaVersion: 1,
    required: true,
    status: "completed"
  });
  assert.equal(
    planned.proposal.quality.policyHash,
    planned.proposal.qualityPolicyTransition.requestedPolicyHash
  );
  assert.deepEqual(planned.proposal.quality.changedFiles, []);
  assert.equal(runnerCalls, 1);
  assert.equal(deslopCalls, 1);
  assert.equal(
    await fs.readFile(path.join(root, "src/greeting.js"), "utf8"),
    before
  );

  const resumed = await rebindModule({ projectRoot: root, resume: true });
  assert.equal(resumed.proposal.proposalId, planned.proposal.proposalId);
  assert.deepEqual(resumed.proposal.quality, planned.proposal.quality);
  assert.equal(deslopCalls, 1);

  const installed = await rebindModule({
    environment: "worker",
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting.js",
    write: true
  });
  assert.equal(installed.status, "updated");
  assert.deepEqual(installed.proposal.quality, planned.proposal.quality);
  assert.equal(deslopCalls, 1);
  assert.equal(
    await fs.readFile(path.join(root, "src/greeting.js"), "utf8"),
    before
  );

  const binding = await inspectBinding({
    inputPath: "src/greeting.js",
    projectRoot: root
  });
  assert.equal(binding.environment.id, "worker");
  const status = await statusFile({
    inputPath: "src/greeting.js",
    projectRoot: root
  });
  assert.equal(status.reconciled, true);
});

test("a policy change cannot replace compilation when the Machine target also changes", async (t) => {
  const root = await fixture(t, ENVIRONMENT_POLICY_STACK);
  await upgradeBindingToV5(root);
  let runnerCalls = 0;
  let deslopCalls = 0;
  const planned = await rebindModule({
    deslopRunner: async (request) => {
      deslopCalls += 1;
      return noChangeDeslopRunner(request);
    },
    environment: "worker",
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting-next.mjs",
    runner: async (request) => {
      runnerCalls += 1;
      return rebindRunner(request);
    }
  });
  assert.equal(planned.status, "planned");
  assert.equal(runnerCalls, 1);
  assert.equal(deslopCalls, 1);
  assert.deepEqual(planned.proposal.qualityBasis, {
    sourceChanged: true,
    policyChanged: true,
    policyContinuityUnproven: false
  });
  assert.equal(planned.proposal.quality.status, "completed");
});

test("resume rejects tampered persisted rebind quality evidence", async (t) => {
  const root = await fixture(t);
  const planned = await rebindModule({
    deslopRunner: noChangeDeslopRunner,
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting-next.mjs",
    runner: rebindRunner
  });
  const statePath = path.join(planned.runDirectory, "state.json");
  const state = JSON.parse(await fs.readFile(statePath, "utf8"));
  state.proposal.quality.summary = "Tampered after proposal validation.";
  await fs.writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`);

  await assert.rejects(
    rebindModule({ projectRoot: root, resume: true }),
    (error) => error.code === "REBIND_PROPOSAL_INVALID"
  );
});

test("install rejects tampered persisted rebind quality evidence", async (t) => {
  const root = await fixture(t);
  const planned = await rebindModule({
    deslopRunner: noChangeDeslopRunner,
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting-next.mjs",
    runner: rebindRunner
  });
  const statePath = path.join(planned.runDirectory, "state.json");
  const state = JSON.parse(await fs.readFile(statePath, "utf8"));
  state.proposal.quality.policyHash = "sha256:invalid";
  await fs.writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`);

  await assert.rejects(
    rebindModule({
      inputPath: "genesis/greeting.md",
      projectRoot: root,
      targetPath: "src/greeting-next.mjs",
      write: true
    }),
    (error) => error.code === "REBIND_PROPOSAL_INVALID"
  );
});

test("a failed proposal remains resumable and abort changes no project file", async (t) => {
  const root = await fixture(t);
  const before = await fs.readFile(path.join(root, "src/greeting.js"), "utf8");

  await assert.rejects(
    rebindModule({
      deslopRunner: noChangeDeslopRunner,
      inputPath: "genesis/greeting.md",
      projectRoot: root,
      targetPath: "src/greeting-next.mjs",
      runner: async () => {
        throw new Error("simulated interruption");
      }
    }),
    (error) => (
      error.details?.resumeCommand === "genesis rebind --resume"
      && error.details?.abortCommand === "genesis rebind --abort"
    )
  );

  const aborted = await rebindModule({
    abort: true,
    projectRoot: root
  });
  assert.equal(aborted.status, "aborted");
  assert.equal(
    await fs.readFile(path.join(root, "src/greeting.js"), "utf8"),
    before
  );
  await assert.rejects(
    fs.access(path.join(root, "src/greeting-next.mjs")),
    /ENOENT/u
  );
});

test("abort safely discards a recognized legacy version-one rebind that cannot be installed", async (t) => {
  const root = await fixture(t);
  const before = await fs.readFile(path.join(root, "src/greeting.js"), "utf8");
  const privateRoot = privateRebindRoot(root);
  const runId = "legacy-0123456789abcdef";
  const runDirectory = path.join(privateRoot, "runs", runId);
  const activePath = path.join(privateRoot, "active.json");
  await fs.mkdir(runDirectory, { recursive: true });
  await fs.writeFile(
    path.join(runDirectory, "state.json"),
    `${JSON.stringify({ schemaVersion: 1, runId }, null, 2)}\n`
  );
  await fs.writeFile(
    activePath,
    `${JSON.stringify({ schemaVersion: 1, runId }, null, 2)}\n`
  );

  await assert.rejects(
    rebindModule({
      inputPath: "genesis/greeting.md",
      projectRoot: root,
      targetPath: "src/greeting-next.mjs",
      write: true
    }),
    (error) => (
      error.code === "REBIND_RUN_MIGRATION_REQUIRED"
      && /rebind --abort/u.test(error.details?.guidance || "")
    )
  );
  assert.equal(
    await fs.readFile(path.join(root, "src/greeting.js"), "utf8"),
    before
  );

  const aborted = await rebindModule({ abort: true, projectRoot: root });
  assert.equal(aborted.status, "aborted");
  assert.equal(aborted.runId, runId);
  await assert.rejects(fs.access(runDirectory), /ENOENT/u);
  await assert.rejects(fs.access(activePath), /ENOENT/u);
  assert.equal(
    await fs.readFile(path.join(root, "src/greeting.js"), "utf8"),
    before
  );
});

test("resume continues the preserved candidate and a mismatched write is refused", async (t) => {
  const root = await fixture(t);
  let attempts = 0;

  await assert.rejects(
    rebindModule({
      deslopRunner: noChangeDeslopRunner,
      inputPath: "genesis/greeting.md",
      projectRoot: root,
      targetPath: "src/greeting-next.mjs",
      runner: async (request) => {
        attempts += 1;
        if (attempts === 1) throw new Error("simulated interruption");
        return rebindRunner(request);
      }
    }),
    /simulated interruption/u
  );

  const resumed = await rebindModule({
    deslopRunner: noChangeDeslopRunner,
    projectRoot: root,
    resume: true,
    runner: async (request) => {
      attempts += 1;
      return rebindRunner(request);
    }
  });
  assert.equal(resumed.status, "planned");
  assert.equal(attempts, 2);

  await assert.rejects(
    rebindModule({
      inputPath: "genesis/greeting.md",
      projectRoot: root,
      targetPath: "src/not-the-reviewed-target.mjs",
      write: true
    }),
    (error) => error.code === "REBIND_REQUEST_MISMATCH"
  );

  await rebindModule({
    abort: true,
    projectRoot: root
  });
});
