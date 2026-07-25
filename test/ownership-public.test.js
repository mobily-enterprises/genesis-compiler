import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { checkProgram, synchronizeFile } from "../src/index.js";
import {
  GREETING_PROGRAM,
  createGitProject,
  ownershipManifest
} from "./oracle-helpers.js";

const PROGRAM_PATH = "genesis/src/greet.js.md";
const OWNERSHIP_PATH = ".genesis/ownership/src/greet.js.md.json";
const IMPLEMENTATION_PATH = "src/greet.js";
const IMPLEMENTATION = "export function greet(name) { return `Hello, ${name}!`; }\n";

async function validProject(t, overrides = {}) {
  return createGitProject(t, {
    [PROGRAM_PATH]: GREETING_PROGRAM,
    [OWNERSHIP_PATH]: ownershipManifest(PROGRAM_PATH, [
      { path: IMPLEMENTATION_PATH, role: "primary" }
    ]),
    [IMPLEMENTATION_PATH]: IMPLEMENTATION,
    ...overrides
  }, { exports: "./src/greet.js" });
}

function diagnosticCodes(result) {
  return [
    ...(result.diagnostics || []),
    ...result.files.flatMap((file) => file.diagnostics)
  ].map((entry) => entry.code);
}

test("ownership joins with Program while semantic projections remain ownership-free", async (t) => {
  const root = await validProject(t);
  const first = await checkProgram({ projectRoot: root });
  assert.equal(first.status, "ok", JSON.stringify(first, null, 2));
  assert.deepEqual(first.files[0].ownership, {
    schemaVersion: 1,
    genesisFile: PROGRAM_PATH,
    files: [{ path: IMPLEMENTATION_PATH, role: "primary" }]
  });

  const projectionPath = path.join(root, ".genesis/index/src/greet.js.md.json");
  const before = await fs.readFile(projectionPath, "utf8");
  const projection = JSON.parse(before);
  assert.equal(Object.hasOwn(projection, "ownership"), false);
  assert.equal(JSON.stringify(projection).includes("ownership"), false);

  const second = await checkProgram({ projectRoot: root });
  assert.equal(second.status, "ok");
  assert.equal(await fs.readFile(projectionPath, "utf8"), before);
});

test("ownership reports missing files and malformed schemas", async (t) => {
  const missingRoot = await validProject(t);
  await fs.rm(path.join(missingRoot, IMPLEMENTATION_PATH));
  const missing = await checkProgram({ projectRoot: missingRoot });
  assert.equal(diagnosticCodes(missing).includes("OWNERSHIP_FILE_MISSING"), true);

  const malformedRoot = await validProject(t, {
    [OWNERSHIP_PATH]: `${JSON.stringify({
      schemaVersion: 2,
      genesisFile: PROGRAM_PATH,
      files: []
    })}\n`
  });
  const malformed = await checkProgram({ projectRoot: malformedRoot });
  assert.equal(
    diagnosticCodes(malformed).includes("OWNERSHIP_MANIFEST_MALFORMED"),
    true
  );
});

test("ownership accepts an exact framework-fixed auxiliary outside the conventional root", async (t) => {
  const root = await validProject(t, {
    [OWNERSHIP_PATH]: ownershipManifest(PROGRAM_PATH, [
      { path: IMPLEMENTATION_PATH, role: "primary" },
      { path: "vite.shared.mjs", role: "auxiliary" }
    ]),
    "vite.shared.mjs": "export const sharedViteConfig = {};\n"
  });

  const result = await checkProgram({ projectRoot: root });
  assert.equal(result.status, "ok", JSON.stringify(result, null, 2));
  assert.deepEqual(result.files[0].ownership.files, [
    { path: IMPLEMENTATION_PATH, role: "primary" },
    { path: "vite.shared.mjs", role: "auxiliary" }
  ]);
});

test("ownership rejects traversal, invalid primaries, and symlinks", async (t) => {
  const traversalRoot = await validProject(t, {
    [OWNERSHIP_PATH]: ownershipManifest(PROGRAM_PATH, [
      { path: IMPLEMENTATION_PATH, role: "primary" },
      { path: "src/greet/../secret.js", role: "auxiliary" }
    ])
  });
  const traversal = await checkProgram({ projectRoot: traversalRoot });
  assert.equal(diagnosticCodes(traversal).includes("OWNERSHIP_PATH_INVALID"), true);

  const invalidPrimaryRoot = await validProject(t, {
    [OWNERSHIP_PATH]: ownershipManifest(PROGRAM_PATH, [
      { path: "src/other.js", role: "primary" }
    ])
  });
  const invalidPrimary = await checkProgram({ projectRoot: invalidPrimaryRoot });
  assert.equal(
    diagnosticCodes(invalidPrimary).includes("OWNERSHIP_PRIMARY_INVALID"),
    true
  );

  const symlinkRoot = await validProject(t, {
    [OWNERSHIP_PATH]: ownershipManifest(PROGRAM_PATH, [
      { path: IMPLEMENTATION_PATH, role: "primary" },
      { path: "src/greet/link.js", role: "auxiliary" }
    ])
  });
  await fs.mkdir(path.join(symlinkRoot, "src/greet"), { recursive: true });
  await fs.symlink("../greet.js", path.join(symlinkRoot, "src/greet/link.js"));
  const symlink = await checkProgram({ projectRoot: symlinkRoot });
  assert.equal(
    diagnosticCodes(symlink).includes("OWNERSHIP_PATH_SYMBOLIC"),
    true
  );
});

test("ownership rejects duplicate claims across modules", async (t) => {
  const helperProgram = GREETING_PROGRAM.replaceAll("greet", "helper");
  const root = await validProject(t, {
    [OWNERSHIP_PATH]: ownershipManifest(PROGRAM_PATH, [
      { path: IMPLEMENTATION_PATH, role: "primary" },
      { path: "src/greet/helper.js", role: "auxiliary" }
    ]),
    "genesis/src/greet/helper.js.md": helperProgram,
    ".genesis/ownership/src/greet/helper.js.md.json": ownershipManifest(
      "genesis/src/greet/helper.js.md",
      [{ path: "src/greet/helper.js", role: "primary" }]
    ),
    "src/greet/helper.js": "export function helper(name) { return name; }\n"
  });
  const result = await checkProgram({ projectRoot: root });
  assert.equal(diagnosticCodes(result).includes("OWNERSHIP_CONFLICT"), true);
});

test("target-bound Genesis modules report missing ownership", async (t) => {
  const root = await createGitProject(t, {
    [PROGRAM_PATH]: GREETING_PROGRAM,
    [IMPLEMENTATION_PATH]: IMPLEMENTATION
  }, { exports: "./src/greet.js" });
  const result = await checkProgram({ projectRoot: root });
  assert.equal(
    diagnosticCodes(result).includes("OWNERSHIP_MANIFEST_MISSING"),
    true
  );
});

test("legacy program roots are no longer accepted or indexed", async (t) => {
  const legacyProjection = "{\"legacy\":true}\n";
  const root = await createGitProject(t, {
    "program/src/greet.js.md": GREETING_PROGRAM,
    ".program/index/src/greet.js.md.json": legacyProjection,
    [IMPLEMENTATION_PATH]: IMPLEMENTATION
  }, { exports: "./src/greet.js" });

  await assert.rejects(
    synchronizeFile({
      inputPath: "program/src/greet.js.md",
      projectRoot: root,
      runner: async () => {
        throw new Error("A legacy Program path reached the runner.");
      }
    }),
    (error) => error.code === "UNSUPPORTED_INPUT_PATH"
  );
  const checked = await checkProgram({ projectRoot: root });
  assert.deepEqual(checked.files, []);
  assert.equal(
    await fs.readFile(
      path.join(root, ".program/index/src/greet.js.md.json"),
      "utf8"
    ),
    legacyProjection
  );
});
