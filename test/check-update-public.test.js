import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { checkProgram } from "../src/index.js";
import { readSemanticProjectIndex } from "../src/index/project-index.js";
import { expectedProgramRevision } from "../src/index/machine-provenance.js";
import {
  buildOwnershipManifest,
  ownershipPathFor,
} from "../src/index/ownership.js";
import { readTechnologyStack } from "../src/index/stack.js";
import { pathState, stableJson } from "../src/index/utils.js";
import {
  GREETING_PROGRAM,
  acceptFixtureProgramAuthority,
  createGitProject,
  writeFiles,
} from "./oracle-helpers.js";

const PROGRAM_PATH = "genesis/src/greet.js.md";
const MACHINE_PATH = "src/greet.js";
const MACHINE_SOURCE = "export const greet = (name) => `Hello, ${name}!`;\n";

async function acceptedV5Project(t) {
  const root = await createGitProject(t, {
    [PROGRAM_PATH]: GREETING_PROGRAM,
  }, { exports: `./${MACHINE_PATH}` });
  await acceptFixtureProgramAuthority(root, "Provide personalized greetings.");
  await writeFiles(root, { [MACHINE_PATH]: MACHINE_SOURCE });
  const [{ modules, program: analysis }, stack, observed] = await Promise.all([
    readSemanticProjectIndex(root),
    readTechnologyStack(root),
    pathState(path.join(root, MACHINE_PATH), false),
  ]);
  const programRevision = expectedProgramRevision({
    analysis,
    environment: "project",
    modules,
    programPath: PROGRAM_PATH,
    stack,
  });
  const manifest = buildOwnershipManifest(PROGRAM_PATH, [], {
    boundaryEvidence: [],
    environment: "project",
    fileProvenance: [{
      path: MACHINE_PATH,
      contentHash: observed.hash,
      mode: observed.mode,
    }],
    primaryPath: MACHINE_PATH,
    programRevision,
  });
  await writeFiles(root, {
    [ownershipPathFor(PROGRAM_PATH)]: stableJson(manifest),
  });
  return root;
}

test("public check adds one structured next transition without changing legacy fields", async (t) => {
  const root = await createGitProject(t, {
    [PROGRAM_PATH]: GREETING_PROGRAM,
  }, { exports: `./${MACHINE_PATH}` });
  const checked = await checkProgram({ projectRoot: root });

  assert.equal(checked.program, "ok");
  assert.equal(checked.machine, "incomplete");
  assert.equal(checked.programReceipt.status, "absent");
  assert.equal(checked.update.schemaVersion, 1);
  assert.equal(checked.update.outcome, "command");
  assert.deepEqual(checked.update.nextAction, {
    id: "next",
    argv: ["genesis", "next"],
    reviewRequired: false,
    operation: {
      id: "propose-conversion",
      argv: ["genesis", "convert"],
      reviewRequired: false,
    },
  });
});

test("public check proves a v5 Machine binding and detects later Machine drift", async (t) => {
  const root = await acceptedV5Project(t);
  const repair = await checkProgram({ projectRoot: root, write: true });
  assert.equal(repair.update.steps[0].operation.id, "repair-generated-state");
  const current = await checkProgram({ projectRoot: root });

  assert.equal(current.programReceipt.status, "current");
  assert.equal(current.update.outcome, "done");
  assert.equal(current.update.layers[2].status, "current");
  assert.deepEqual(current.update.layers[2].bindings, [{
    programPath: PROGRAM_PATH,
    bindingPath: ownershipPathFor(PROGRAM_PATH),
    dependencies: [],
    status: "current",
    schemaVersion: 5,
    files: [{ path: MACHINE_PATH, role: "primary", status: "current" }],
    inputStatus: "current",
    outputStatus: "current",
    programCurrent: true,
  }]);
  assert.equal((await checkProgram({ projectRoot: root, realized: true })).status, "ok");

  await fs.appendFile(path.join(root, MACHINE_PATH), "// local Machine edit\n");
  const modified = await checkProgram({ projectRoot: root });
  assert.equal(modified.update.layers[2].status, "modified");
  assert.equal(modified.update.layers[2].bindings[0].inputStatus, "current");
  assert.equal(modified.update.layers[2].bindings[0].outputStatus, "modified");
  assert.equal(modified.update.outcome, "command");
  assert.deepEqual(modified.update.steps[0].operation.argv, [
    "genesis",
    "sync",
    PROGRAM_PATH,
  ]);
  assert.deepEqual(modified.update.nextAction.argv, ["genesis", "next"]);
  assert.equal((await checkProgram({ projectRoot: root, realized: true })).status, "invalid");
});

test("public check treats a legacy binding as unproven without Git-change heuristics", async (t) => {
  const root = await acceptedV5Project(t);
  await checkProgram({ projectRoot: root, write: true });
  const manifestPath = ownershipPathFor(PROGRAM_PATH);
  const current = JSON.parse(await fs.readFile(path.join(root, manifestPath), "utf8"));
  const legacy = {
    schemaVersion: 4,
    programFile: current.programFile,
    environment: current.environment,
    boundaryEvidence: current.boundaryEvidence,
    publicSurfaces: [],
    files: current.files.map(({ path: file, role }) => ({ path: file, role })),
  };
  await writeFiles(root, { [manifestPath]: stableJson(legacy) });

  const checked = await checkProgram({ projectRoot: root });
  assert.equal(checked.update.layers[2].status, "unproven");
  assert.equal(checked.update.layers[2].bindings[0].status, "unproven");
  assert.deepEqual(checked.update.steps[0].operation.argv, [
    "genesis",
    "sync",
    PROGRAM_PATH,
  ]);
  assert.equal((await checkProgram({ projectRoot: root, realized: true })).status, "invalid");
});

test("public check reports malformed binding evidence as invalid, not unbound", async (t) => {
  const root = await acceptedV5Project(t);
  await checkProgram({ projectRoot: root, write: true });
  await fs.writeFile(
    path.join(root, ownershipPathFor(PROGRAM_PATH)),
    '{"schemaVersion":5,"broken":true}\n',
  );

  const checked = await checkProgram({ projectRoot: root });
  const binding = checked.update.layers[2].bindings[0];
  assert.equal(binding.programPath, PROGRAM_PATH);
  assert.equal(binding.status, "invalid");
  assert.equal(Array.isArray(binding.diagnostics), true);
  assert.equal(binding.diagnostics[0].code, "OWNERSHIP_MANIFEST_MALFORMED");
  assert.equal(checked.update.layers[2].status, "invalid");
  assert.equal(checked.update.outcome, "blocked");
  assert.equal(checked.update.steps[0].operation.id, "repair-machine");
});

test("public check marks a proven Machine binding outdated when Stack authority changes", async (t) => {
  const root = await acceptedV5Project(t);
  await checkProgram({ projectRoot: root, write: true });
  await writeFiles(root, {
    "genesis/stack.md": `# Stack

## Provided

Use a JavaScript runtime selected by the project.
`,
  });

  const beforeRepair = await checkProgram({ projectRoot: root });
  assert.equal(beforeRepair.update.layers[2].status, "outdated");
  assert.equal(beforeRepair.update.layers[2].bindings[0].status, "outdated");
  assert.equal(beforeRepair.update.layers[2].bindings[0].inputStatus, "outdated");
  assert.equal(beforeRepair.update.layers[2].bindings[0].outputStatus, "current");
  assert.equal(beforeRepair.update.layers[2].bindings[0].programCurrent, false);
  assert.deepEqual(beforeRepair.update.steps[0].operation.argv, [
    "genesis",
    "check",
    "--write",
  ]);

  await checkProgram({ projectRoot: root, write: true });
  const checked = await checkProgram({ projectRoot: root });
  assert.deepEqual(checked.update.steps[0].operation.argv, [
    "genesis",
    "sync",
    PROGRAM_PATH,
  ]);
  assert.equal((await checkProgram({ projectRoot: root, realized: true })).status, "invalid");
});

test("public check exposes simultaneous v5 input and output drift without inference", async (t) => {
  const root = await acceptedV5Project(t);
  await writeFiles(root, {
    "genesis/stack.md": `# Stack

## Provided

Use a different JavaScript runtime selected by the project.
`,
  });
  await fs.appendFile(path.join(root, MACHINE_PATH), "// simultaneous Machine edit\n");

  const beforeRepair = await checkProgram({ projectRoot: root });
  const binding = beforeRepair.update.layers[2].bindings[0];
  assert.equal(binding.status, "modified");
  assert.equal(binding.inputStatus, "outdated");
  assert.equal(binding.outputStatus, "modified");
  assert.equal(binding.programCurrent, false);
  assert.deepEqual(beforeRepair.update.steps[0].operation.argv, [
    "genesis",
    "check",
    "--write",
  ]);

  await checkProgram({ projectRoot: root, write: true });
  const checked = await checkProgram({ projectRoot: root });
  assert.deepEqual(checked.update.steps[0].operation.argv, [
    "genesis",
    "sync",
    PROGRAM_PATH,
  ]);
});
