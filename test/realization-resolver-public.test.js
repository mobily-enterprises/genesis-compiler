import assert from "node:assert/strict";
import test from "node:test";

import { inspectBinding } from "../src/index.js";
import {
  applicableCheckpoint,
  gitContext,
  writeCheckpoint
} from "../src/index/git.js";
import {
  buildRealizationIndex,
  pairFromRealization,
  realizationIdentity,
  realizationResources
} from "../src/index/realization.js";
import { resolveRealizationInput } from "../src/index/resolver.js";
import {
  currentPairSnapshot,
  pairSnapshotsEqual,
  snapshotChanges
} from "../src/index/snapshot.js";
import {
  GREETING_PROGRAM,
  createGitProject
} from "./oracle-helpers.js";

const NEUTRAL_GREETING_PROGRAM = GREETING_PROGRAM.replace(
  "\n## Uses",
  "\n## Boundary\n\n`library`\n\n## Uses"
);

const MULTI_ENVIRONMENT_STACK = `# Stack

## Provided

- Use explicit execution environments for the fixture.

## Execution environments

### \`server\`

- Kind: \`server\`.

### \`embedded\`

- Kind: \`embedded\`.

## Environment

- No environment variables were supplied.

## Decided

- Keep test fixtures dependency-free.
`;

function realization(programFile, environment, primary, auxiliaries = []) {
  return `${JSON.stringify({
    schemaVersion: 3,
    programFile,
    environment,
    boundaryEvidence: [],
    files: [
      { path: primary, role: "primary" },
      ...auxiliaries.map((path) => ({ path, role: "auxiliary" }))
    ]
  }, null, 2)}\n`;
}

test("realization identities, pairs, and indexes preserve immutable resources", () => {
  const programFile = "genesis/greeting.md";
  const value = {
    schemaVersion: 6,
    programFile,
    environment: "server",
    boundaryEvidence: [],
    publicSurfaces: [],
    files: [
      { path: "server/greeting.mjs", role: "primary" },
      { path: "config/greeting.json", role: "auxiliary" },
      { path: "prompts/greeting.txt", role: "resource" }
    ]
  };
  const pair = pairFromRealization(".", programFile, value);

  assert.deepEqual(realizationResources(value), ["prompts/greeting.txt"]);
  assert.deepEqual(pair.auxiliaryPaths, ["config/greeting.json"]);
  assert.deepEqual(pair.resourcePaths, ["prompts/greeting.txt"]);
  assert.deepEqual(realizationIdentity(programFile, value).files, value.files);
  assert.deepEqual(buildRealizationIndex([{
    programPath: programFile,
    ownership: value
  }]), {
    schemaVersion: 3,
    modules: [{
      programFile,
      environment: "server",
      primary: "server/greeting.mjs",
      auxiliaries: ["config/greeting.json"],
      resources: ["prompts/greeting.txt"],
      targetAdapter: "javascript",
      bindingPath: ".genesis/ownership/greeting.md.json",
      implicit: false
    }],
    files: [{
      path: "config/greeting.json",
      programFile,
      role: "auxiliary"
    }, {
      path: "prompts/greeting.txt",
      programFile,
      role: "resource"
    }, {
      path: "server/greeting.mjs",
      programFile,
      role: "primary"
    }]
  });
});

test("pair snapshots retain resources separately and count their drift as Machine change", async (t) => {
  const programFile = "genesis/greeting.md";
  const resource = "prompts/greeting.txt";
  const root = await createGitProject(t, {
    [programFile]: NEUTRAL_GREETING_PROGRAM,
    "server/greeting.mjs": "export function greet(name) { return `Hello, ${name}!`; }\n",
    [resource]: "Before\n"
  });
  const pair = pairFromRealization(root, programFile, {
    schemaVersion: 6,
    programFile,
    environment: "server",
    files: [
      { path: "server/greeting.mjs", role: "primary" },
      { path: resource, role: "resource" }
    ]
  });
  const before = await currentPairSnapshot(root, pair);
  assert.deepEqual(Object.keys(before.auxiliaries), []);
  assert.deepEqual(Object.keys(before.resources), [resource]);

  const after = structuredClone(before);
  after.resources[resource].hash = `sha256:${"f".repeat(64)}`;
  assert.deepEqual(snapshotChanges(before, after), {
    programChanged: false,
    primaryChanged: false,
    changedAuxiliaries: [],
    changedResources: [resource],
    implementationChanged: true
  });
  assert.equal(pairSnapshotsEqual(before, after), false);

  const context = await gitContext(root);
  await writeCheckpoint(context, programFile, {
    head: context.head,
    branch: context.branch,
    pair,
    snapshot: before,
    contextHash: null,
    dependencyHash: null,
    runner: { model: "test", reasoningEffort: "none" },
    recordedAt: new Date().toISOString()
  });
  const checkpoint = await applicableCheckpoint(context, pair);
  assert.equal(checkpoint.applicable, true);
  assert.deepEqual(checkpoint.module.snapshot.resources, before.resources);
  assert.equal((await applicableCheckpoint(context, {
    ...pair,
    resourcePaths: []
  })).applicable, false);
});

test("one resolver maps neutral Program, primary, and auxiliary through the same binding", async (t) => {
  const programFile = "genesis/greeting.md";
  const root = await createGitProject(t, {
    "genesis/stack.md": MULTI_ENVIRONMENT_STACK,
    [programFile]: NEUTRAL_GREETING_PROGRAM,
    ".genesis/ownership/greeting.md.json": realization(
      programFile,
      "server",
      "server/greeting.mjs",
      ["config/greeting.json"]
    ),
    "server/greeting.mjs":
      "export function greet(name) { return `Hello, ${name}!`; }\n",
    "config/greeting.json": "{}\n"
  });

  for (const inputPath of [programFile, "server/greeting.mjs"]) {
    const result = await resolveRealizationInput({
      inputPath,
      projectRoot: root
    });
    assert.equal(result.pair.programPath, programFile);
    assert.equal(result.pair.implementationPath, "server/greeting.mjs");
    assert.equal(result.pair.environment, "server");
    assert.equal(result.pair.target.adapter, "javascript");
    assert.deepEqual(result.pair.auxiliaryPaths, ["config/greeting.json"]);
  }

  const auxiliary = await resolveRealizationInput({
    inputPath: "config/greeting.json",
    projectRoot: root
  });
  assert.equal(auxiliary.role, "auxiliary");
  assert.equal(auxiliary.pair.programPath, programFile);

  assert.deepEqual(
    await inspectBinding({
      inputPath: "config/greeting.json",
      projectRoot: root
    }),
    {
      status: "resolved",
      selectedPath: "config/greeting.json",
      role: "auxiliary",
      programFile,
      environment: {
        id: "server",
        kind: "server",
        owner: "project",
        components: [],
        dependencies: [],
        constraints: [],
        source: { line: 8 }
      },
      primary: "server/greeting.mjs",
      auxiliaries: ["config/greeting.json"],
      targetAdapter: "javascript",
      bindingPath: ".genesis/ownership/greeting.md.json",
      bindingSchemaVersion: 3,
      implicit: false,
      binding: JSON.parse(realization(
        programFile,
        "server",
        "server/greeting.mjs",
        ["config/greeting.json"]
      ))
    }
  );
});

test("neutral Program without a Machine binding and bound unavailable targets fail precisely", async (t) => {
  const missingRoot = await createGitProject(t, {
    "genesis/greeting.md": NEUTRAL_GREETING_PROGRAM
  });
  await assert.rejects(
    resolveRealizationInput({
      inputPath: "genesis/greeting.md",
      projectRoot: missingRoot
    }),
    (error) => (
      error.code === "REALIZATION_MISSING"
      && error.details.programFile === "genesis/greeting.md"
      && error.details.guidance === "Run `genesis realize genesis/greeting.md`, review the proposal, then install it with `genesis realize --write`."
    )
  );

  const unavailableRoot = await createGitProject(t, {
    "genesis/stack.md": MULTI_ENVIRONMENT_STACK,
    "genesis/greeting.md": NEUTRAL_GREETING_PROGRAM,
    ".genesis/ownership/greeting.md.json": realization(
      "genesis/greeting.md",
      "embedded",
      "src/greeting.c"
    ),
    "src/greeting.c": "const char *greet(void) { return \"Hello\"; }\n"
  });
  await assert.rejects(
    resolveRealizationInput({
      inputPath: "genesis/greeting.md",
      projectRoot: unavailableRoot
    }),
    (error) => (
      error.code === "TARGET_ADAPTER_UNAVAILABLE"
      && error.details.targetPath === "src/greeting.c"
    )
  );
});
