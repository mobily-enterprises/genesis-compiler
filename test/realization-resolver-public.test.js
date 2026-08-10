import assert from "node:assert/strict";
import test from "node:test";

import { inspectRealization } from "../src/index.js";
import { resolveRealizationInput } from "../src/index/resolver.js";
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
    await inspectRealization({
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
      realizationPath: ".genesis/ownership/greeting.md.json",
      realizationSchemaVersion: 3,
      implicit: false,
      manifest: JSON.parse(realization(
        programFile,
        "server",
        "server/greeting.mjs",
        ["config/greeting.json"]
      ))
    }
  );
});

test("neutral Program without realization and bound unavailable targets fail precisely", async (t) => {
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
