import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  checkProgram,
  removeModule,
  synchronizeFile
} from "../src/index.js";
import { moveModule as moveEstablishedModule } from "../src/index/lifecycle.js";
import { prepareOwnershipWrite } from "../src/index/ownership.js";
import {
  applicableCheckpoint,
  gitContext,
  writeCheckpoint
} from "../src/index/git.js";
import { currentPairSnapshot } from "../src/index/snapshot.js";
import { resolveRealizationInput } from "../src/index/resolver.js";
import { pairFromInput } from "../src/index/utils.js";
import {
  createGitProject,
  noChangeDeslopRunner,
  writeWorkspace
} from "./oracle-helpers.js";

function moveModule(options) {
  return moveEstablishedModule({
    deslopRunner: noChangeDeslopRunner,
    ...options
  });
}

const FORMAT_PROGRAM = `# Text formatting

Formats text for public reports.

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

const REPORT_PROGRAM = `# Report creation

Creates one public report.

## Uses

- [\`format()\`](@/src/format.js.md#format)

## Provides

### \`report()\`

#### Parameters

* \`value\`: report text

#### What it does

It calls \`format()\` with \`value\` and returns the result.

#### Returns

The formatted report text.
`;

const SOLO_PROGRAM = `# Standalone operation

Provides one explicitly selected operation.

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

function ownership({
  boundaryEvidence,
  files,
  genesisFile,
  boundary = "external"
}) {
  return `${JSON.stringify({
    schemaVersion: 2,
    genesisFile,
    boundary,
    boundaryEvidence,
    files
  }, null, 2)}\n`;
}

function packageEvidence(primary, symbols) {
  return [{
    kind: "package-export",
    source: "package.json",
    symbols,
    reason: `${primary} is exposed by its package manifest.`
  }];
}

async function writeAcceptedCheckpoint(root, inputPath) {
  const context = await gitContext(root);
  const pair = pairFromInput(root, inputPath);
  const snapshot = await currentPairSnapshot(root, pair);
  await writeCheckpoint(context, pair.programPath, {
    head: context.head,
    branch: context.branch,
    pair,
    snapshot,
    contextHash: null,
    dependencyHash: null,
    runner: { model: "gpt-5.6-sol", reasoningEffort: "xhigh" },
    recordedAt: new Date().toISOString()
  });
  return { context, pair };
}

test("move deterministically neutralizes Program identity without moving implementation", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/format.js.md": FORMAT_PROGRAM,
    "src/format.js": "export function format(value) { return `[${value}]`; }\n",
    ".genesis/ownership/src/format.js.md.json": ownership({
      boundaryEvidence: packageEvidence("src/format.js", ["format"]),
      genesisFile: "genesis/src/format.js.md",
      files: [{ path: "src/format.js", role: "primary" }]
    })
  }, {
    exports: "./src/format.js"
  });

  const preview = await moveModule({
    destinationProgramPath: "genesis/text-formatting.md",
    inputPath: "src/format.js",
    projectRoot: root,
    write: false
  });
  assert.deepEqual(preview.movedFiles, [{
    from: "genesis/src/format.js.md",
    to: "genesis/text-formatting.md"
  }]);
  assert.equal(preview.deletedFiles.includes("src/format.js"), false);

  let deslopCalls = 0;
  const moved = await moveModule({
    deslopRunner: async (request) => {
      deslopCalls += 1;
      return noChangeDeslopRunner(request);
    },
    destinationProgramPath: "genesis/text-formatting.md",
    inputPath: "genesis/src/format.js.md",
    projectRoot: root
  });
  assert.equal(deslopCalls, 0);
  assert.equal(moved.applied, true);
  assert.equal(
    await fs.readFile(path.join(root, "src/format.js"), "utf8"),
    "export function format(value) { return `[${value}]`; }\n"
  );
  assert.match(
    await fs.readFile(path.join(root, "genesis/text-formatting.md"), "utf8"),
    /## Boundary\n\n`library`\n\n## Uses/u
  );
  const realization = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/ownership/text-formatting.md.json"),
    "utf8"
  ));
  assert.equal(realization.schemaVersion, 5);
  assert.match(realization.programRevision, /^sha256:[a-f0-9]{64}$/);
  assert.equal(realization.programFile, "genesis/text-formatting.md");
  assert.equal(realization.environment, "project");
  assert.deepEqual(realization.files.map(({ path: filePath, role }) => ({
    path: filePath,
    role
  })), [{
    path: "src/format.js",
    role: "primary"
  }]);
  assert.match(realization.files[0].contentHash, /^sha256:[a-f0-9]{64}$/);
  assert.equal(realization.files[0].mode, 0o100644);
  const reverse = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/index/realizations.json"),
    "utf8"
  ));
  assert.deepEqual(reverse.files, [{
    path: "src/format.js",
    programFile: "genesis/text-formatting.md",
    role: "primary"
  }]);
  const manifest = JSON.parse(await fs.readFile(
    path.join(root, "package.json"),
    "utf8"
  ));
  assert.equal(manifest.exports, "./src/format.js");
  assert.deepEqual((await checkProgram({ projectRoot: root })).diagnostics, []);
});

test("move preserves schema-v4 public surfaces and rewrites their Program Provide ids", async (t) => {
  const sourceProgram = "genesis/src/format.js.md";
  const destinationProgram = "genesis/text-formatting.md";
  const publicSurfaces = [{
    kind: "http",
    identity: "GET /format",
    provideIds: ["@/src/format.js.md#format"]
  }];
  const root = await createGitProject(t, {
    [sourceProgram]: FORMAT_PROGRAM,
    "src/format.js": "export function format(value) { return `[${value}]`; }\n",
    ".genesis/ownership/src/format.js.md.json": `${JSON.stringify({
      schemaVersion: 4,
      programFile: sourceProgram,
      environment: "project",
      boundary: "external",
      boundaryEvidence: packageEvidence("src/format.js", ["format"]),
      publicSurfaces,
      files: [{ path: "src/format.js", role: "primary" }]
    }, null, 2)}\n`
  }, {
    exports: "./src/format.js"
  });

  const moved = await moveModule({
    destinationProgramPath: destinationProgram,
    inputPath: sourceProgram,
    projectRoot: root
  });
  assert.equal(moved.applied, true);
  const ownershipAfter = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/ownership/text-formatting.md.json"),
    "utf8"
  ));
  assert.equal(ownershipAfter.schemaVersion, 5);
  assert.match(ownershipAfter.programRevision, /^sha256:[a-f0-9]{64}$/);
  assert.match(ownershipAfter.files[0].contentHash, /^sha256:[a-f0-9]{64}$/);
  assert.equal(ownershipAfter.files[0].mode, 0o100644);
  assert.deepEqual(ownershipAfter.publicSurfaces, [{
    kind: "http",
    identity: "GET /format",
    provideIds: ["@/text-formatting.md#format"]
  }]);
  assert.deepEqual((await checkProgram({ projectRoot: root })).diagnostics, []);
});

test("move preserves an accepted schema-v1 boundary as canonical audit evidence", async (t) => {
  const sourceProgram = "genesis/src/format.js.md";
  const destinationProgram = "genesis/text-formatting.md";
  const root = await createGitProject(t, {
    [sourceProgram]: FORMAT_PROGRAM,
    "src/format.js": "export function format(value) { return `[${value}]`; }\n",
    ".genesis/ownership/src/format.js.md.json": `${JSON.stringify({
      schemaVersion: 1,
      genesisFile: sourceProgram,
      boundary: "external",
      files: [{ path: "src/format.js", role: "primary" }]
    }, null, 2)}\n`
  }, {
    exports: "./src/format.js"
  });

  const moved = await moveModule({
    destinationProgramPath: destinationProgram,
    inputPath: sourceProgram,
    projectRoot: root
  });
  assert.equal(moved.applied, true);
  const ownershipAfter = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/ownership/text-formatting.md.json"),
    "utf8"
  ));
  assert.equal(ownershipAfter.schemaVersion, 5);
  assert.equal(ownershipAfter.boundary, "external");
  assert.deepEqual(ownershipAfter.boundaryEvidence, [{
    kind: "legacy-binding",
    source: ".genesis/ownership/text-formatting.md.json",
    reason: "Preserved exact accepted schema-v1 boundary during provenance migration."
  }]);
});

test("move refreshes every dependent version-five Machine binding", async (t) => {
  const sourceProgram = "genesis/src/format.js.md";
  const destinationProgram = "genesis/text-formatting.md";
  const consumerProgram = "genesis/src/report.js.md";
  const root = await createGitProject(t, {
    [sourceProgram]: FORMAT_PROGRAM,
    [consumerProgram]: REPORT_PROGRAM,
    "src/format.js": "export function format(value) { return `[${value}]`; }\n",
    "src/report.js": [
      "import { format } from './format.js';",
      "export function report(value) { return format(value); }",
      ""
    ].join("\n"),
    ".genesis/ownership/src/format.js.md.json": ownership({
      boundaryEvidence: packageEvidence("src/format.js", ["format"]),
      genesisFile: sourceProgram,
      files: [{ path: "src/format.js", role: "primary" }]
    }),
    ".genesis/ownership/src/report.js.md.json": ownership({
      boundaryEvidence: packageEvidence("src/report.js", ["report"]),
      genesisFile: consumerProgram,
      files: [{ path: "src/report.js", role: "primary" }]
    })
  }, {
    exports: {
      "./format": "./src/format.js",
      "./report": "./src/report.js"
    }
  });
  for (const programPath of [sourceProgram, consumerProgram]) {
    await synchronizeFile({
      inputPath: programPath,
      projectRoot: root,
      runner: async () => {
        throw new Error("provenance migration must not invoke the runner");
      }
    });
  }
  const consumerBindingPath = ".genesis/ownership/src/report.js.md.json";
  const before = JSON.parse(await fs.readFile(
    path.join(root, consumerBindingPath),
    "utf8"
  ));
  assert.equal(before.schemaVersion, 5);

  const moved = await moveModule({
    destinationProgramPath: destinationProgram,
    inputPath: sourceProgram,
    projectRoot: root
  });
  assert.equal(moved.applied, true);
  assert.equal(moved.changedFiles.includes(consumerBindingPath), true);
  const after = JSON.parse(await fs.readFile(
    path.join(root, consumerBindingPath),
    "utf8"
  ));
  assert.equal(after.schemaVersion, 5);
  assert.notEqual(after.programRevision, before.programRevision);
  assert.deepEqual((await checkProgram({ projectRoot: root })).diagnostics, []);
});

test("lifecycle operations never treat reserved Program authorities as modules", async (t) => {
  const root = await createGitProject(t, {
    "genesis/blueprint.md": "Build a text-formatting library.\n",
    "genesis/src/format.js.md": FORMAT_PROGRAM,
    "src/format.js": "export function format(value) { return `[${value}]`; }\n",
    ".genesis/ownership/src/format.js.md.json": ownership({
      boundaryEvidence: packageEvidence("src/format.js", ["format"]),
      genesisFile: "genesis/src/format.js.md",
      files: [{ path: "src/format.js", role: "primary" }]
    })
  }, { exports: "./src/format.js" });

  for (const destinationProgramPath of [
    "genesis/blueprint.md",
    "genesis/stack.md",
    "genesis/types.md"
  ]) {
    await assert.rejects(
      moveModule({
        destinationProgramPath,
        inputPath: "genesis/src/format.js.md",
        projectRoot: root,
        write: false
      }),
      (error) => error.code === "MODULE_MOVE_DESTINATION_INVALID"
    );
  }

  for (const inputPath of ["genesis/blueprint.md", "genesis/stack.md"]) {
    await assert.rejects(
      moveModule({
        destinationProgramPath: "genesis/not-reserved.md",
        inputPath,
        projectRoot: root,
        write: false
      }),
      (error) => error.code === "UNSUPPORTED_INPUT_PATH"
    );
  }
});

test("move relocates one module and its exact references as one atomic lifecycle operation", async (t) => {
  const formatEvidence = [{
    kind: "explicit-decision",
    source: "genesis/stack.md",
    reason: "The reviewed stack establishes the formatting boundary."
  }];
  const reportEvidence = packageEvidence("src/report.js", ["report"]);
  const root = await createGitProject(t, {
    "genesis/src/format.js.md": FORMAT_PROGRAM,
    "genesis/src/report.js.md": REPORT_PROGRAM,
    "src/format.js": [
      "export { format } from './format/format-value.js';",
      ""
    ].join("\n"),
    "src/format/format-value.js": [
      "export function format(value) { return `[${value}]`; }",
      ""
    ].join("\n"),
    "src/report.js": [
      "import { format } from './format.js';",
      "export function report(value) { return format(value); }",
      ""
    ].join("\n"),
    ".genesis/ownership/src/format.js.md.json": ownership({
      boundaryEvidence: formatEvidence,
      genesisFile: "genesis/src/format.js.md",
      files: [
        { path: "src/format.js", role: "primary" },
        { path: "src/format/format-value.js", role: "auxiliary" }
      ]
    }),
    ".genesis/ownership/src/report.js.md.json": ownership({
      boundaryEvidence: reportEvidence,
      genesisFile: "genesis/src/report.js.md",
      files: [{ path: "src/report.js", role: "primary" }]
    })
  }, {
    exports: {
      "./format": "./src/format.js",
      "./report": "./src/report.js"
    }
  });

  await assert.rejects(
    removeModule({
      inputPath: "src/format.js",
      projectRoot: root
    }),
    (error) => (
      error.code === "MODULE_STILL_CONSUMED"
      && error.details.consumers[0].programPath === "genesis/src/report.js.md"
    )
  );

  const preview = await moveModule({
    destinationProgramPath: "genesis/lib/text.js.md",
    inputPath: "src/format.js",
    projectRoot: root,
    write: false
  });
  assert.equal(preview.applied, false);
  assert.equal(preview.status, "preview");
  assert.deepEqual(preview.movedFiles, [
    { from: "genesis/src/format.js.md", to: "genesis/lib/text.js.md" },
    { from: "src/format.js", to: "lib/text.js" },
    { from: "src/format/format-value.js", to: "lib/text/format-value.js" }
  ]);
  assert.equal(
    await fs.readFile(path.join(root, "genesis/src/format.js.md"), "utf8"),
    FORMAT_PROGRAM
  );

  const reportBeforeConcurrentMove = await fs.readFile(
    path.join(root, "src/report.js"),
    "utf8"
  );
  const concurrentReport = "export const concurrent = true;\n";
  await assert.rejects(
    moveModule({
      deslopRunner: async (request) => {
        await fs.writeFile(path.join(root, "src/report.js"), concurrentReport);
        return noChangeDeslopRunner(request);
      },
      destinationProgramPath: "genesis/lib/text.js.md",
      inputPath: "genesis/src/format.js.md",
      projectRoot: root
    }),
    (error) => error.code === "CONCURRENT_PROJECT_CHANGE"
  );
  assert.equal(
    await fs.readFile(path.join(root, "src/report.js"), "utf8"),
    concurrentReport,
    "the rejected move preserves the concurrent user edit"
  );
  await fs.writeFile(path.join(root, "src/report.js"), reportBeforeConcurrentMove);

  let deslopCalls = 0;
  const moved = await moveModule({
    deslopRunner: async (request) => {
      deslopCalls += 1;
      assert.deepEqual(request.writePaths, [
        "lib/text.js",
        "lib/text/format-value.js",
        "src/report.js"
      ]);
      return noChangeDeslopRunner(request);
    },
    destinationProgramPath: "genesis/lib/text.js.md",
    inputPath: "genesis/src/format.js.md",
    projectRoot: root
  });
  assert.equal(deslopCalls, 1);
  assert.equal(moved.applied, true);
  assert.equal(moved.mode, "MOVE_MODULE");
  assert.match(
    await fs.readFile(path.join(root, "genesis/src/report.js.md"), "utf8"),
    /@\/lib\/text\.js\.md#format/u
  );
  assert.equal(
    await fs.readFile(path.join(root, "src/report.js"), "utf8"),
    [
      "import { format } from '../lib/text.js';",
      "export function report(value) { return format(value); }",
      ""
    ].join("\n")
  );
  assert.equal(
    await fs.readFile(path.join(root, "lib/text.js"), "utf8"),
    "export { format } from './text/format-value.js';\n"
  );
  assert.equal(
    await fs.readFile(path.join(root, "lib/text/format-value.js"), "utf8"),
    "export function format(value) { return `[${value}]`; }\n"
  );
  const manifest = JSON.parse(await fs.readFile(
    path.join(root, "package.json"),
    "utf8"
  ));
  assert.equal(manifest.exports["./format"], "./lib/text.js");
  const movedOwnership = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/ownership/lib/text.js.md.json"),
    "utf8"
  ));
  assert.equal(movedOwnership.schemaVersion, 5);
  assert.match(movedOwnership.programRevision, /^sha256:[a-f0-9]{64}$/);
  assert.equal(movedOwnership.programFile, "genesis/lib/text.js.md");
  assert.equal(movedOwnership.environment, "project");
  assert.deepEqual(movedOwnership.files.map(({ path: filePath, role }) => ({
    path: filePath,
    role
  })), [
    { path: "lib/text.js", role: "primary" },
    { path: "lib/text/format-value.js", role: "auxiliary" }
  ]);
  for (const file of movedOwnership.files) {
    assert.match(file.contentHash, /^sha256:[a-f0-9]{64}$/);
    assert.equal(file.mode, 0o100644);
  }
  const reportOwnership = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/ownership/src/report.js.md.json"),
    "utf8"
  ));
  assert.equal(reportOwnership.schemaVersion, 5);
  assert.match(reportOwnership.programRevision, /^sha256:[a-f0-9]{64}$/);
  assert.deepEqual(reportOwnership.files.map(({ path: filePath, role, mode }) => ({
    path: filePath,
    role,
    mode
  })), [{
    path: "src/report.js",
    role: "primary",
    mode: 0o100644
  }]);
  assert.match(reportOwnership.files[0].contentHash, /^sha256:[a-f0-9]{64}$/);
  for (const removed of [
    "genesis/src/format.js.md",
    "src/format.js",
    "src/format/format-value.js",
    ".genesis/ownership/src/format.js.md.json"
  ]) {
    await assert.rejects(
      fs.access(path.join(root, removed)),
      (error) => error.code === "ENOENT"
    );
  }
  const checked = await checkProgram({ projectRoot: root });
  assert.deepEqual(checked.diagnostics, []);
  const checkpoint = await applicableCheckpoint(
    await gitContext(root),
    (await resolveRealizationInput({
      inputPath: "genesis/lib/text.js.md",
      projectRoot: root
    })).pair
  );
  assert.equal(checkpoint.applicable, true);
});

test("move refuses an exact package target repeated outside public entry fields", async (t) => {
  const decision = [{
    kind: "explicit-decision",
    source: "genesis/stack.md",
    reason: "The reviewed stack establishes the standalone operation."
  }];
  const root = await createGitProject(t, {
    "genesis/src/solo.js.md": SOLO_PROGRAM,
    "src/solo.js": "export function solo() { return 'solo'; }\n",
    ".genesis/ownership/src/solo.js.md.json": ownership({
      boundaryEvidence: decision,
      genesisFile: "genesis/src/solo.js.md",
      files: [{ path: "src/solo.js", role: "primary" }]
    })
  }, {
    exports: "./src/solo.js",
    docsEntry: "./src/solo.js"
  });

  await assert.rejects(
    moveModule({
      destinationProgramPath: "genesis/lib/solo.js.md",
      inputPath: "src/solo.js",
      projectRoot: root
    }),
    (error) => (
      error.code === "MODULE_MOVE_BOUNDARY_AMBIGUOUS"
      && error.details.totalOccurrences === 2
      && error.details.boundaryOccurrences === 1
    )
  );
  assert.equal(
    await fs.readFile(path.join(root, "src/solo.js"), "utf8"),
    "export function solo() { return 'solo'; }\n"
  );
});

test("v6 resources keep fixed paths through move and remain after module removal", async (t) => {
  const programPath = "genesis/src/solo.js.md";
  const movedProgramPath = "genesis/standalone.md";
  const resourcePath = "prompts/solo.txt";
  const primaryPath = "src/solo.js";
  const root = await createGitProject(t, {
    [programPath]: SOLO_PROGRAM,
    [primaryPath]: "export function solo() { return 'solo'; }\n",
    [resourcePath]: "Standalone resource.\n",
    ".genesis/ownership/src/solo.js.md.json": ownership({
      boundaryEvidence: packageEvidence(primaryPath, ["solo"]),
      genesisFile: programPath,
      files: [{ path: primaryPath, role: "primary" }]
    })
  }, { exports: `./${primaryPath}` });
  const resolved = await resolveRealizationInput({
    inputPath: programPath,
    projectRoot: root
  });
  const prepared = await prepareOwnershipWrite({
    projectRoot: root,
    sourceRoot: root,
    pair: resolved.pair,
    resourcePaths: [resourcePath],
    preserveExistingResources: false
  });
  await fs.writeFile(path.join(root, prepared.relative), prepared.content, "utf8");
  await checkProgram({ projectRoot: root, write: true });

  await assert.rejects(
    moveModule({
      destinationProgramPath: movedProgramPath,
      inputPath: resourcePath,
      projectRoot: root
    }),
    (error) => error.code === "IMPLEMENTATION_OWNED_AS_RESOURCE"
  );

  const moved = await moveModule({
    destinationProgramPath: movedProgramPath,
    inputPath: programPath,
    projectRoot: root
  });
  assert.equal(moved.applied, true);
  assert.equal(
    moved.movedFiles.some(({ from }) => from === resourcePath),
    false
  );
  assert.equal(
    await fs.readFile(path.join(root, resourcePath), "utf8"),
    "Standalone resource.\n"
  );
  const movedBinding = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/ownership/standalone.md.json"),
    "utf8"
  ));
  assert.equal(movedBinding.schemaVersion, 6);
  assert.deepEqual(
    movedBinding.files.filter(({ role }) => role === "resource").map(({ path: file }) => file),
    [resourcePath]
  );
  let realizationIndex = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/index/realizations.json"),
    "utf8"
  ));
  assert.equal(realizationIndex.schemaVersion, 3);
  assert.deepEqual(
    realizationIndex.files.filter(({ role }) => role === "resource"),
    [{ path: resourcePath, programFile: movedProgramPath, role: "resource" }]
  );

  await fs.writeFile(path.join(root, resourcePath), "Drifted resource.\n", "utf8");
  await assert.rejects(
    moveModule({
      destinationProgramPath: "genesis/renamed-again.md",
      inputPath: movedProgramPath,
      projectRoot: root
    }),
    (error) => error.code === "MODULE_RESOURCE_CHANGED"
      && error.details?.path === resourcePath
  );
  await fs.writeFile(path.join(root, resourcePath), "Standalone resource.\n", "utf8");

  const packagePath = path.join(root, "package.json");
  const manifest = JSON.parse(await fs.readFile(packagePath, "utf8"));
  delete manifest.exports;
  await fs.writeFile(packagePath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  const removed = await removeModule({
    inputPath: movedProgramPath,
    projectRoot: root,
    write: true
  });
  assert.equal(removed.applied, true);
  assert.equal(removed.deletedFiles.includes(resourcePath), false);
  assert.equal(
    await fs.readFile(path.join(root, resourcePath), "utf8"),
    "Standalone resource.\n"
  );
  realizationIndex = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/index/realizations.json"),
    "utf8"
  ));
  assert.equal(
    realizationIndex.files.some(({ path: file }) => file === resourcePath),
    false
  );
});

test("remove previews by default and deletes only exact owned state when written", async (t) => {
  const decision = [{
    kind: "explicit-decision",
    source: "genesis/stack.md",
    reason: "The reviewed stack establishes the standalone operation."
  }];
  const root = await createGitProject(t, {
    "genesis/src/solo.js.md": SOLO_PROGRAM,
    "src/solo.js": "export function solo() { return 'solo'; }\n",
    "src/solo/private.js": "export const privateValue = 1;\n",
    "src/solo/unowned.js": "export const unowned = true;\n",
    ".genesis/ownership/src/solo.js.md.json": ownership({
      boundaryEvidence: decision,
      genesisFile: "genesis/src/solo.js.md",
      files: [
        { path: "src/solo.js", role: "primary" },
        { path: "src/solo/private.js", role: "auxiliary" }
      ]
    })
  });
  await checkProgram({ projectRoot: root, write: true });
  const accepted = await writeAcceptedCheckpoint(root, "src/solo.js");

  const preview = await removeModule({
    inputPath: "src/solo.js",
    projectRoot: root
  });
  assert.equal(preview.status, "preview");
  assert.equal(preview.applied, false);
  assert.deepEqual(preview.deletedFiles, [
    ".genesis/index/src/solo.js.md.json",
    ".genesis/ownership/src/solo.js.md.json",
    "genesis/src/solo.js.md",
    "src/solo.js",
    "src/solo/private.js"
  ]);
  assert.equal(
    await fs.readFile(path.join(root, "src/solo.js"), "utf8"),
    "export function solo() { return 'solo'; }\n"
  );

  const removed = await removeModule({
    inputPath: "genesis/src/solo.js.md",
    projectRoot: root,
    write: true
  });
  assert.equal(removed.status, "updated");
  assert.equal(removed.applied, true);
  for (const deleted of preview.deletedFiles) {
    await assert.rejects(
      fs.access(path.join(root, deleted)),
      (error) => error.code === "ENOENT"
    );
  }
  assert.equal(
    await fs.readFile(path.join(root, "src/solo/unowned.js"), "utf8"),
    "export const unowned = true;\n"
  );
  const checkpoint = await applicableCheckpoint(accepted.context, accepted.pair);
  assert.equal(checkpoint.module, null);
  assert.equal(checkpoint.applicable, false);
});

test("remove refuses a primary that remains exposed by retained package metadata", async (t) => {
  const evidence = [{
    kind: "explicit-decision",
    source: "genesis/stack.md",
    reason: "The reviewed stack establishes the standalone operation."
  }];
  const root = await createGitProject(t, {
    "genesis/src/solo.js.md": SOLO_PROGRAM,
    "src/solo.js": "export function solo() { return 'solo'; }\n",
    ".genesis/ownership/src/solo.js.md.json": ownership({
      boundaryEvidence: evidence,
      genesisFile: "genesis/src/solo.js.md",
      files: [{ path: "src/solo.js", role: "primary" }]
    })
  }, {
    exports: "./src/solo.js"
  });

  await assert.rejects(
    removeModule({
      inputPath: "src/solo.js",
      projectRoot: root,
      write: true
    }),
    (error) => (
      error.code === "MODULE_STILL_EXPOSED"
      && error.details.manifestPath === "package.json"
    )
  );
  assert.equal(
    await fs.readFile(path.join(root, "src/solo.js"), "utf8"),
    "export function solo() { return 'solo'; }\n"
  );

  const manifest = JSON.parse(await fs.readFile(
    path.join(root, "package.json"),
    "utf8"
  ));
  delete manifest.exports;
  await writeWorkspace(
    root,
    "package.json",
    `${JSON.stringify(manifest, null, 2)}\n`
  );
  const removed = await removeModule({
    inputPath: "src/solo.js",
    projectRoot: root,
    write: true
  });
  assert.equal(removed.applied, true);
});

test("remove refuses exact implementation and test references to owned files", async (t) => {
  const decision = [{
    kind: "explicit-decision",
    source: "genesis/stack.md",
    reason: "The reviewed stack establishes the standalone operation."
  }];
  const root = await createGitProject(t, {
    "genesis/src/solo.js.md": SOLO_PROGRAM,
    "src/solo.js": "export { solo } from './solo/private.js';\n",
    "src/solo/private.js": "export function solo() { return 'solo'; }\n",
    "tests/solo.test.js": [
      "import { solo } from '../src/solo.js';",
      "if (solo() !== 'solo') throw new Error('unexpected result');",
      ""
    ].join("\n"),
    ".genesis/ownership/src/solo.js.md.json": ownership({
      boundaryEvidence: decision,
      genesisFile: "genesis/src/solo.js.md",
      files: [
        { path: "src/solo.js", role: "primary" },
        { path: "src/solo/private.js", role: "auxiliary" }
      ]
    })
  });

  await assert.rejects(
    removeModule({
      inputPath: "src/solo.js",
      projectRoot: root,
      write: true
    }),
    (error) => (
      error.code === "MODULE_STILL_REFERENCED"
      && error.details.consumers.length === 1
      && error.details.consumers[0].importer === "tests/solo.test.js"
      && error.details.consumers[0].specifier === "../src/solo.js"
      && error.details.consumers[0].target === "src/solo.js"
    )
  );
  assert.equal(
    await fs.readFile(path.join(root, "src/solo.js"), "utf8"),
    "export { solo } from './solo/private.js';\n"
  );
  assert.equal(
    await fs.readFile(path.join(root, "tests/solo.test.js"), "utf8"),
    [
      "import { solo } from '../src/solo.js';",
      "if (solo() !== 'solo') throw new Error('unexpected result');",
      ""
    ].join("\n")
  );
});
