import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { checkProgram } from "../src/index.js";
import { checkSemanticProgramTree } from "../src/index/check.js";
import { ownershipPathFor } from "../src/index/ownership.js";
import {
  isDiscoverableProgramPath,
  isOrdinaryProgramModulePath,
  isProjectableProgramPath,
  isReservedProgramPath,
  RESERVED_PROGRAM_PATHS,
} from "../src/index/program-paths.js";

const SERVICE_PROGRAM = `# Greeting service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`greet()\`

#### Parameters

* \`name\`: the recipient name as text

#### What it does

It produces a greeting for \`name\`.

#### Returns

The greeting as text.
`;
const EXTERNAL_LIBRARY_PROGRAM = SERVICE_PROGRAM
  .replace("Greeting service", "Greeting library")
  .replace(
    "`service`",
    "`library`\n\nExternal consumers: Applications outside this Program graph call the distributed greeting library."
  );
const LIBRARY_CONSUMER_PROGRAM = `# Greeting consumer

## Boundary

\`service\`

## Uses

- [\`greet()\`](@/greeting-library.md#greet)

## Provides

### \`renderGreeting()\`

#### Parameters

* \`name\`: the recipient name as text

#### What it does

It calls \`greet()\` with \`name\` and renders the resulting greeting.

#### Returns

The rendered greeting as text.
`;
const executeFile = promisify(execFile);

async function unbornProject(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "genesis-program-only-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "genesis"), { recursive: true });
  await executeFile("git", ["init", "--quiet"], { cwd: root });
  await assert.rejects(
    executeFile("git", ["rev-parse", "--verify", "HEAD"], { cwd: root })
  );
  return root;
}

async function write(root, relative, source) {
  const absolute = path.join(root, ...relative.split("/"));
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  await fs.writeFile(absolute, source, "utf8");
}

function allDiagnosticCodes(result) {
  return [
    ...(result.diagnostics || []),
    ...result.files.flatMap((file) => file.diagnostics),
  ].map((entry) => entry.code);
}

test("reserved Program paths have one central role and capability contract", () => {
  assert.deepEqual(
    RESERVED_PROGRAM_PATHS.map(({ path: value, role }) => ({ path: value, role })),
    [
      { path: "genesis/blueprint.md", role: "blueprint-input" },
      { path: "genesis/stack.md", role: "stack-authority" },
      { path: "genesis/types.md", role: "shared-types" },
    ]
  );
  for (const value of ["genesis/blueprint.md", "genesis/stack.md"]) {
    assert.equal(isReservedProgramPath(value), true);
    assert.equal(isDiscoverableProgramPath(value), false);
    assert.equal(isProjectableProgramPath(value), false);
    assert.equal(isOrdinaryProgramModulePath(value), false);
    assert.equal(isOrdinaryProgramModulePath(`${value}/nested.md`), false);
  }
  assert.equal(isDiscoverableProgramPath("genesis/types.md"), true);
  assert.equal(isProjectableProgramPath("genesis/types.md"), true);
  assert.equal(isOrdinaryProgramModulePath("genesis/types.md"), false);
  assert.equal(isDiscoverableProgramPath("genesis/types.md/nested.md"), false);
  assert.equal(isProjectableProgramPath("genesis/types.md/nested.md"), false);
  assert.equal(isOrdinaryProgramModulePath("genesis/types.md/nested.md"), false);
  assert.equal(isOrdinaryProgramModulePath("genesis/greeting.md"), true);
  for (const value of [
    "genesis/blueprint.md",
    "genesis/stack.md",
    "genesis/types.md",
  ]) {
    assert.throws(
      () => ownershipPathFor(value),
      (error) => error.code === "OWNERSHIP_PROGRAM_INVALID"
    );
  }
});

test("a neutral Program is valid before stack, ownership, implementation, or Git HEAD", async (t) => {
  const root = await unbornProject(t);
  await write(root, "genesis/greeting.md", SERVICE_PROGRAM);

  const first = await checkProgram({ projectRoot: root });
  assert.equal(first.status, "ok", JSON.stringify(first, null, 2));
  assert.equal(first.program, "ok");
  assert.equal(first.machine, "incomplete");
  assert.deepEqual(first.unboundModules, ["genesis/greeting.md"]);
  assert.equal(first.stack, null);
  assert.equal(first.bindingIndex, null);
  assert.deepEqual(first.diagnostics, []);
  assert.deepEqual(first.files[0].diagnostics, []);

  const projectionPath = path.join(root, ".genesis/index/greeting.md.json");
  assert.equal(first.files[0].projectionCurrent, false);
  assert.equal(first.files[0].projectionUpdated, false);
  await assert.rejects(
    fs.access(projectionPath),
    (error) => error.code === "ENOENT"
  );

  const repaired = await checkProgram({ projectRoot: root, write: true });
  assert.equal(repaired.files[0].projectionUpdated, true);
  const projection = JSON.parse(await fs.readFile(projectionPath, "utf8"));
  assert.equal(projection.schemaVersion, 4);
  assert.equal(projection.environment, null);
  assert.equal(projection.targetFile, null);
  assert.equal(projection.targetAdapter, null);
  await assert.rejects(
    fs.access(path.join(root, ".genesis/ownership")),
    (error) => error.code === "ENOENT"
  );
  await assert.rejects(
    fs.access(path.join(root, ".genesis/index/realizations.json")),
    (error) => error.code === "ENOENT"
  );
  await assert.rejects(
    fs.access(path.join(root, ".genesis/stack.json")),
    (error) => error.code === "ENOENT"
  );

  const second = await checkProgram({ projectRoot: root });
  assert.equal(second.status, "ok");
  assert.equal(second.files[0].projectionCurrent, true);
  assert.equal(second.files[0].projectionUpdated, false);

  const strict = await checkProgram({ projectRoot: root, realized: true });
  assert.equal(strict.status, "invalid");
  assert.equal(strict.program, "ok");
  assert.equal(strict.machine, "incomplete");
  assert.deepEqual(strict.unboundModules, ["genesis/greeting.md"]);
  assert.equal(allDiagnosticCodes(strict).includes("REALIZATION_MISSING"), true);
  assert.equal(allDiagnosticCodes(strict).includes("STACK_REQUIRED"), true);
});

test("Program-only checking accepts a declared external library boundary", async (t) => {
  const root = await unbornProject(t);
  await write(root, "genesis/greeting-library.md", EXTERNAL_LIBRARY_PROGRAM);
  await write(root, "genesis/greeting-consumer.md", LIBRARY_CONSUMER_PROGRAM);

  const declared = await checkSemanticProgramTree({ projectRoot: root });
  assert.equal(declared.status, "ok", JSON.stringify(declared, null, 2));
  assert.equal(declared.program, "ok");
  const library = declared.files.find((file) => (
    file.programPath === "genesis/greeting-library.md"
  ));
  assert.equal(library.provides[0].externallyInvoked, true);
  assert.deepEqual(library.provides[0].productionConsumers, [
    "genesis/greeting-consumer.md",
  ]);
  const projection = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/index/greeting-library.md.json"),
    "utf8"
  ));
  assert.equal(projection.schemaVersion, 4);
  assert.equal(Object.hasOwn(projection, "externalConsumers"), false);

  await write(root, "genesis/greeting-library.md", EXTERNAL_LIBRARY_PROGRAM.replace(
    "\nExternal consumers: Applications outside this Program graph call the distributed greeting library.\n",
    "\n"
  ));
  const undeclared = await checkSemanticProgramTree({ projectRoot: root });
  assert.equal(undeclared.status, "invalid");
  assert.equal(undeclared.program, "invalid");
  assert.equal(allDiagnosticCodes(undeclared).includes(
    "PROGRAM_SYMBOL_HAS_TOO_FEW_PRODUCTION_CONSUMERS"
  ), true);
});

test("Blueprint prose is not Program and stale reserved projections are removed", async (t) => {
  const root = await unbornProject(t);
  await write(root, "genesis/greeting.md", SERVICE_PROGRAM);
  await write(root, "genesis/blueprint.md", "This is deliberately not Program Markdown.\n");
  await write(root, ".genesis/index/blueprint.md.json", "{\"stale\":true}\n");
  await write(root, ".genesis/index/stack.md.json", "{\"stale\":true}\n");
  await write(root, ".genesis/stack.json", "{\"stale\":true}\n");

  const result = await checkProgram({ projectRoot: root });
  assert.equal(result.status, "ok", JSON.stringify(result, null, 2));
  assert.deepEqual(result.files.map((file) => file.programPath), [
    "genesis/greeting.md",
  ]);
  assert.deepEqual(result.unboundModules, ["genesis/greeting.md"]);
  assert.deepEqual(result.removedProjectionPaths, []);
  assert.deepEqual(result.orphanedProjectionPaths, [
    ".genesis/index/blueprint.md.json",
    ".genesis/index/stack.md.json",
    ".genesis/stack.json",
  ]);
  assert.equal(
    await fs.readFile(path.join(root, ".genesis/index/blueprint.md.json"), "utf8"),
    "{\"stale\":true}\n"
  );

  const repaired = await checkProgram({ projectRoot: root, write: true });
  assert.deepEqual(repaired.removedProjectionPaths, [
    ".genesis/index/blueprint.md.json",
    ".genesis/index/stack.md.json",
    ".genesis/stack.json",
  ]);
  await assert.rejects(
    fs.access(path.join(root, ".genesis/index/blueprint.md.json")),
    (error) => error.code === "ENOENT"
  );
});

test("semantic checking ignores Machine-binding metadata but public checking validates present metadata", async (t) => {
  const root = await unbornProject(t);
  await write(root, "genesis/greeting.md", SERVICE_PROGRAM);
  await write(root, ".genesis/ownership/greeting.md.json", "{not-json}\n");
  await write(root, ".genesis/index/realizations.json", "{\"retained\":true}\n");
  await write(root, ".genesis/stack.json", "{\"retained\":true}\n");

  const semantic = await checkSemanticProgramTree({ projectRoot: root });
  assert.equal(semantic.status, "ok", JSON.stringify(semantic, null, 2));
  assert.equal(semantic.program, "ok");

  const checked = await checkProgram({ projectRoot: root });
  assert.equal(checked.status, "invalid");
  assert.equal(checked.program, "ok");
  assert.equal(checked.machine, "invalid");
  assert.equal(
    allDiagnosticCodes(checked).includes("OWNERSHIP_MANIFEST_MALFORMED"),
    true
  );
  assert.equal(
    await fs.readFile(path.join(root, ".genesis/index/realizations.json"), "utf8"),
    "{\"retained\":true}\n"
  );
  assert.equal(
    await fs.readFile(path.join(root, ".genesis/stack.json"), "utf8"),
    "{\"retained\":true}\n"
  );
});

test("Program-only checking still rejects unresolved Uses and types", async (t) => {
  const root = await unbornProject(t);
  await write(root, "genesis/greeting.md", SERVICE_PROGRAM.replace(
    "- Nothing outside this file.",
    "- [\`missing()\`](@/missing.md#missing)"
  ).replace(
    "The greeting as text.",
    "A [Missing shape]."
  ));

  const semantic = await checkSemanticProgramTree({ projectRoot: root });
  assert.equal(semantic.status, "invalid");
  await assert.rejects(
    fs.access(path.join(root, ".genesis/index/greeting.md.json")),
    (error) => error.code === "ENOENT"
  );

  const result = await checkProgram({ projectRoot: root });
  assert.equal(result.status, "invalid");
  assert.equal(result.program, "invalid");
  assert.equal(result.machine, "incomplete");
  assert.equal(allDiagnosticCodes(result).includes("UNRESOLVED_PROGRAM_USE"), true);
  assert.equal(allDiagnosticCodes(result).includes("UNRESOLVED_PROGRAM_TYPE"), true);
  await assert.rejects(
    fs.access(path.join(root, ".genesis/index/greeting.md.json")),
    (error) => error.code === "ENOENT"
  );
});
