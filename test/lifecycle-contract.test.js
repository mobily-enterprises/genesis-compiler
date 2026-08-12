import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  removeModule
} from "../src/index.js";
import { moveModule as moveEstablishedModule } from "../src/index/lifecycle.js";
import {
  createGitProject,
  noChangeDeslopRunner
} from "./oracle-helpers.js";

function moveModule(options) {
  return moveEstablishedModule({
    deslopRunner: noChangeDeslopRunner,
    ...options
  });
}

const FORMAT_PROGRAM = `# Text formatting

Formats text for public reports.

## Boundary

\`library\`

## Uses

- Nothing outside this file.

## Provides

### \`format()\`

#### Parameters

* \`value\`: text to format

#### What it does

It places square brackets around \`value\`.

#### Returns

The formatted text.
`;

const SOLO_PROGRAM = `# Standalone operation

Provides one explicitly selected operation.

## Boundary

\`library\`

## Uses

- Nothing outside this file.

## Provides

### \`solo()\`

#### Parameters

No parameters.

#### What it does

It returns the text \`solo\`.

#### Returns

The text \`solo\`.
`;

function realization(programFile, primary) {
  return `${JSON.stringify({
    schemaVersion: 3,
    programFile,
    environment: "project",
    boundary: "external",
    boundaryEvidence: [{
      kind: "explicit-decision",
      source: "genesis/stack.md",
      reason: "The reviewed fixture exposes this public operation."
    }],
    files: [{ path: primary, role: "primary" }]
  }, null, 2)}\n`;
}

test("the public lifecycle can neutralize a Program identity without moving implementation", async (t) => {
  const sourceProgram = "genesis/src/format.js.md";
  const destinationProgram = "genesis/text-formatting.md";
  const primary = "src/format.js";
  const root = await createGitProject(t, {
    [sourceProgram]: FORMAT_PROGRAM,
    [primary]: "export function format(value) { return `[${value}]`; }\n",
    ".genesis/ownership/src/format.js.md.json": realization(
      sourceProgram,
      primary
    )
  });

  const preview = await moveModule({
    destinationProgramPath: destinationProgram,
    inputPath: primary,
    projectRoot: root,
    write: false
  });
  assert.equal(preview.applied, false);
  assert.deepEqual(preview.movedFiles, [{
    from: sourceProgram,
    to: destinationProgram
  }]);

  const moved = await moveModule({
    destinationProgramPath: destinationProgram,
    inputPath: sourceProgram,
    projectRoot: root
  });
  assert.equal(moved.applied, true);
  assert.equal(
    await fs.readFile(path.join(root, primary), "utf8"),
    "export function format(value) { return `[${value}]`; }\n"
  );
  const binding = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/ownership/text-formatting.md.json"),
    "utf8"
  ));
  assert.equal(binding.programFile, destinationProgram);
  assert.deepEqual(binding.files.map(({ path: filePath, role }) => ({
    path: filePath,
    role
  })), [{ path: primary, role: "primary" }]);
  await assert.rejects(
    fs.access(path.join(root, sourceProgram)),
    (error) => error.code === "ENOENT"
  );
});

test("the public lifecycle previews and atomically removes one unconsumed module", async (t) => {
  const programFile = "genesis/solo.md";
  const primary = "src/solo.js";
  const root = await createGitProject(t, {
    [programFile]: SOLO_PROGRAM,
    [primary]: "export function solo() { return 'solo'; }\n",
    ".genesis/ownership/solo.md.json": realization(programFile, primary)
  });

  const preview = await removeModule({
    inputPath: primary,
    projectRoot: root
  });
  assert.equal(preview.applied, false);
  assert.deepEqual(preview.deletedFiles, [
    ".genesis/ownership/solo.md.json",
    "genesis/solo.md",
    "src/solo.js"
  ]);

  const removed = await removeModule({
    inputPath: programFile,
    projectRoot: root,
    write: true
  });
  assert.equal(removed.applied, true);
  for (const relative of [
    programFile,
    primary,
    ".genesis/ownership/solo.md.json"
  ]) {
    await assert.rejects(
      fs.access(path.join(root, relative)),
      (error) => error.code === "ENOENT"
    );
  }
});
