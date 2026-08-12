import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { checkProgram } from "../src/index.js";
import { readSemanticProjectIndex } from "../src/index/project-index.js";
import {
  expectedProgramRevision,
  expectedProgramRevisionAtRoot,
} from "../src/index/machine-provenance.js";
import { machineDeslopPolicyIdentity } from "../src/index/machine-quality.js";
import {
  PACKAGE_CURRENTNESS_PATH,
  inspectPackageCurrentness,
  preparePackageCurrentnessWrite,
} from "../src/index/package-currentness.js";
import {
  buildOwnershipManifest,
  ownershipPathFor,
  ownershipResourcePaths,
  prepareOwnershipWrite,
} from "../src/index/ownership.js";
import { pairFromRealization } from "../src/index/realization.js";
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

const ASSET_PROGRAM_PATH = "genesis/src/configured-name.js.md";
const DEFAULT_PROGRAM_PATH = "genesis/edit-book-page.md";
const PLAIN_PROGRAM_PATH = "genesis/src/plain-greeting.js.md";

const ASSET_PROGRAM = `# Configured name

## Uses

- [\`configuration\`](asset:config.json)

## Provides

### \`configuredName()\`

#### Parameters

No parameters.

#### What it does

It reads the \`name\` field from \`configuration\`.

#### Returns

The configured name as text.
`;

const DEFAULT_PROGRAM = `# Edit Book page

## Boundary

\`component\`

## Uses

- Nothing outside this file.

## Provides

### \`EditBookPage\`

The browser opens \`/books/:bookId/edit\` to edit one book.

It is a [standard editing form](default:form.edit@1) for [Book].
`;

const BOOK_TYPES = `# Shared types

## Uses

- Nothing outside this file.

## Provides

### \`Book\`

A retained book.

#### Fields

* \`id\` (\`identity\`, \`read-only\`): Stable identity.
* \`title\` (\`editable\`): Required title.
`;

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
  const qualityPolicy = await machineDeslopPolicyIdentity({
    environments: ["project"],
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
    qualityPolicyHash: qualityPolicy.policyHash,
  });
  await writeFiles(root, {
    [ownershipPathFor(PROGRAM_PATH)]: stableJson(manifest),
  });
  return root;
}

async function acceptedV6Project(t) {
  const root = await acceptedV5Project(t);
  const resourcePath = "prompts/greeting.txt";
  await writeFiles(root, { [resourcePath]: "Retained greeting guidance.\n" });
  const manifestPath = ownershipPathFor(PROGRAM_PATH);
  const accepted = JSON.parse(await fs.readFile(path.join(root, manifestPath), "utf8"));
  const [primary, resource] = await Promise.all([
    pathState(path.join(root, MACHINE_PATH), false),
    pathState(path.join(root, resourcePath), false),
  ]);
  const manifest = buildOwnershipManifest(PROGRAM_PATH, [], {
    boundaryEvidence: accepted.boundaryEvidence,
    environment: accepted.environment,
    fileProvenance: [{
      path: MACHINE_PATH,
      contentHash: primary.hash,
      mode: primary.mode,
    }, {
      path: resourcePath,
      contentHash: resource.hash,
      mode: resource.mode,
    }],
    primaryPath: MACHINE_PATH,
    programRevision: accepted.programRevision,
    publicSurfaces: accepted.publicSurfaces,
    qualityPolicyHash: accepted.qualityPolicyHash,
    resourcePaths: [resourcePath],
  });
  await writeFiles(root, { [manifestPath]: stableJson(manifest) });
  return { resourcePath, root };
}

const PACKAGE_DESCRIPTOR = `const descriptor = {
  packageVersion: 1,
  packageId: "genesis-oracle-fixture",
  version: "1.0.0",
  metadata: {
    apiSummary: {
      surfaces: [{ subpath: ".", summary: "Exports the greeting library." }]
    }
  },
  mutations: {
    dependencies: { runtime: {}, dev: {} },
    packageJson: { scripts: {} },
    files: []
  }
};

export default descriptor;
`;

async function acceptedPackageProject(t) {
  const root = await acceptedV5Project(t);
  const packageManifest = {
    name: "genesis-oracle-fixture",
    version: "1.0.0",
    private: true,
    type: "module",
    files: ["package.descriptor.mjs", "src"],
    exports: `./${MACHINE_PATH}`,
  };
  const lock = {
    name: packageManifest.name,
    version: packageManifest.version,
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": {
        name: packageManifest.name,
        version: packageManifest.version,
      },
    },
  };
  await writeFiles(root, {
    "package.json": stableJson(packageManifest),
    "package-lock.json": stableJson(lock),
    "package.descriptor.mjs": PACKAGE_DESCRIPTOR,
  });
  const ownershipPath = ownershipPathFor(PROGRAM_PATH);
  const accepted = JSON.parse(await fs.readFile(path.join(root, ownershipPath), "utf8"));
  const [primary, descriptor] = await Promise.all([
    pathState(path.join(root, MACHINE_PATH), false),
    pathState(path.join(root, "package.descriptor.mjs"), false),
  ]);
  const ownership = buildOwnershipManifest(PROGRAM_PATH, ["package.descriptor.mjs"], {
    boundaryEvidence: [{
      kind: "package-export",
      source: "package.json",
      reason: "The package root exports the greeting library.",
    }],
    environment: accepted.environment,
    fileProvenance: [{
      path: MACHINE_PATH,
      contentHash: primary.hash,
      mode: primary.mode,
    }, {
      path: "package.descriptor.mjs",
      contentHash: descriptor.hash,
      mode: descriptor.mode,
    }],
    primaryPath: MACHINE_PATH,
    programRevision: accepted.programRevision,
    publicSurfaces: accepted.publicSurfaces,
    qualityPolicyHash: accepted.qualityPolicyHash,
  });
  await writeFiles(root, { [ownershipPath]: stableJson(ownership) });
  const prepared = await preparePackageCurrentnessWrite({
    ownershipManifests: [ownership],
    projectRoot: root,
  });
  await writeFiles(root, { [prepared.relative]: prepared.content });
  await checkProgram({ projectRoot: root, write: true });
  return { root, ownership, packageManifest, lock };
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
    qualityStatus: "current",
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

test("public check proves v6 resource currentness and reports exact resource drift", async (t) => {
  const { resourcePath, root } = await acceptedV6Project(t);
  const manifestPath = ownershipPathFor(PROGRAM_PATH);
  const manifest = JSON.parse(await fs.readFile(path.join(root, manifestPath), "utf8"));
  const ownershipWrite = await prepareOwnershipWrite({
    projectRoot: root,
    sourceRoot: root,
    pair: pairFromRealization(root, PROGRAM_PATH, manifest),
  });
  assert.equal(ownershipWrite.changed, false);
  assert.deepEqual(
    ownershipResourcePaths(JSON.parse(ownershipWrite.content)),
    [resourcePath]
  );
  const current = await checkProgram({ projectRoot: root });
  const binding = current.update.layers[2].bindings[0];
  assert.equal(binding.status, "current");
  assert.equal(binding.schemaVersion, 6);
  assert.deepEqual(binding.files, [{
    path: MACHINE_PATH,
    role: "primary",
    status: "current",
  }, {
    path: resourcePath,
    role: "resource",
    status: "current",
  }]);

  await fs.appendFile(path.join(root, resourcePath), "Changed outside Genesis.\n");
  const modified = await checkProgram({ projectRoot: root });
  const observed = modified.update.layers[2].bindings[0];
  assert.equal(observed.status, "modified");
  assert.equal(observed.inputStatus, "current");
  assert.equal(observed.outputStatus, "modified");
  assert.deepEqual(observed.files, [{
    path: MACHINE_PATH,
    role: "primary",
    status: "current",
  }, {
    path: resourcePath,
    role: "resource",
    status: "modified",
  }]);
});

test("shared package currentness binds exact manifest and lock state without check-time acceptance", async (t) => {
  const { root } = await acceptedPackageProject(t);
  const current = await checkProgram({ projectRoot: root });

  assert.equal(current.packageCurrentness.status, "current");
  assert.equal(current.update.layers[2].packageStatus, "current");
  assert.equal(current.update.outcome, "done");
  assert.deepEqual(current.packageCurrentness.files, [{
    path: "package.json",
    role: "manifest",
    status: "current",
  }, {
    path: "package-lock.json",
    role: "lock",
    status: "current",
  }]);

  await fs.rm(path.join(root, PACKAGE_CURRENTNESS_PATH));
  const missing = await checkProgram({ projectRoot: root, write: true });
  assert.equal(missing.packageCurrentness.status, "migration-required");
  assert.equal(missing.update.layers[2].packageStatus, "migration-required");
  assert.equal(missing.update.outcome, "blocked");
  assert.equal(missing.update.steps[0].operation.id, "repair-package-currentness");
  await assert.rejects(fs.access(path.join(root, PACKAGE_CURRENTNESS_PATH)));
});

test("shared package currentness detects coherent package.json and package-lock drift", async (t) => {
  const { lock, packageManifest, root } = await acceptedPackageProject(t);
  await writeFiles(root, {
    "package.json": stableJson({
      ...packageManifest,
      scripts: { test: "node --test" },
    }),
  });
  const manifestDrift = await checkProgram({ projectRoot: root });
  assert.equal(manifestDrift.packageCurrentness.status, "modified");
  assert.equal(manifestDrift.update.layers[2].status, "modified");
  assert.equal(manifestDrift.update.outcome, "blocked");
  assert.equal(manifestDrift.update.steps[0].operation.id, "repair-package-currentness");

  await writeFiles(root, { "package.json": stableJson(packageManifest) });
  lock.packages["node_modules/retained-transitive"] = {
    version: "1.0.1",
    resolved: "https://registry.invalid/retained-transitive-1.0.1.tgz",
    integrity: "sha512-retained",
  };
  await writeFiles(root, { "package-lock.json": stableJson(lock) });
  const lockDrift = await checkProgram({ projectRoot: root });
  assert.equal(lockDrift.packageCurrentness.status, "modified");
  assert.deepEqual(lockDrift.packageCurrentness.files, [{
    path: "package.json",
    role: "manifest",
    status: "current",
  }, {
    path: "package-lock.json",
    role: "lock",
    status: "modified",
  }]);
});

test("shared package currentness rejects descriptor, lock-root, ownership, and publish incoherence", async (t) => {
  const { lock, ownership, packageManifest, root } = await acceptedPackageProject(t);
  const incoherentLock = structuredClone(lock);
  incoherentLock.packages[""].dependencies = { unexpected: "1.0.0" };
  await writeFiles(root, { "package-lock.json": stableJson(incoherentLock) });
  const invalidLock = await inspectPackageCurrentness({
    ownershipManifests: [ownership],
    projectRoot: root,
  });
  assert.equal(invalidLock.status, "invalid");
  assert.equal(invalidLock.diagnostic.code, "PACKAGE_LOCK_COHERENCE_INVALID");

  await writeFiles(root, {
    "package-lock.json": stableJson(lock),
    "package.descriptor.mjs": PACKAGE_DESCRIPTOR.replace(
      'packageId: "genesis-oracle-fixture"',
      'packageId: "another-package"',
    ),
  });
  const invalidDescriptor = await inspectPackageCurrentness({
    ownershipManifests: [ownership],
    projectRoot: root,
  });
  assert.equal(invalidDescriptor.status, "invalid");
  assert.equal(invalidDescriptor.diagnostic.code, "PACKAGE_DESCRIPTOR_COHERENCE_INVALID");

  await writeFiles(root, {
    "package.descriptor.mjs": PACKAGE_DESCRIPTOR,
    "prompts/greeting.txt": "Runtime greeting.\n",
  });
  const [primary, descriptor, resource] = await Promise.all([
    pathState(path.join(root, MACHINE_PATH), false),
    pathState(path.join(root, "package.descriptor.mjs"), false),
    pathState(path.join(root, "prompts/greeting.txt"), false),
  ]);
  const resourceOwnership = buildOwnershipManifest(
    PROGRAM_PATH,
    ["package.descriptor.mjs"],
    {
      boundaryEvidence: ownership.boundaryEvidence,
      environment: ownership.environment,
      fileProvenance: [{
        path: MACHINE_PATH,
        contentHash: primary.hash,
        mode: primary.mode,
      }, {
        path: "package.descriptor.mjs",
        contentHash: descriptor.hash,
        mode: descriptor.mode,
      }, {
        path: "prompts/greeting.txt",
        contentHash: resource.hash,
        mode: resource.mode,
      }],
      primaryPath: MACHINE_PATH,
      programRevision: ownership.programRevision,
      publicSurfaces: ownership.publicSurfaces,
      qualityPolicyHash: ownership.qualityPolicyHash,
      resourcePaths: ["prompts/greeting.txt"],
    },
  );
  await assert.rejects(
    preparePackageCurrentnessWrite({
      ownershipManifests: [resourceOwnership],
      projectRoot: root,
    }),
    (error) => error.code === "PACKAGE_RUNTIME_RESOURCE_UNPUBLISHED",
  );

  await writeFiles(root, {
    "package.json": stableJson({
      ...packageManifest,
      files: [...packageManifest.files, "prompts"],
    }),
  });
  const packageLockForPublishedResource = structuredClone(lock);
  await writeFiles(root, { "package-lock.json": stableJson(packageLockForPublishedResource) });
  const prepared = await preparePackageCurrentnessWrite({
    ownershipManifests: [resourceOwnership],
    projectRoot: root,
  });
  assert.deepEqual(prepared.resources, [{
    path: "prompts/greeting.txt",
    owner: PROGRAM_PATH,
  }]);

  await assert.rejects(
    preparePackageCurrentnessWrite({
      ownershipManifests: [resourceOwnership, {
        programFile: "genesis/src/conflicting-owner.js.md",
        boundaryEvidence: [],
        files: [{ path: "prompts/greeting.txt", role: "primary" }],
      }],
      projectRoot: root,
    }),
    (error) => error.code === "PACKAGE_RESOURCE_OWNERSHIP_CONFLICT",
  );
});

test("public check reports a v5 binding without accepted quality policy as unproven", async (t) => {
  const root = await acceptedV5Project(t);
  await checkProgram({ projectRoot: root, write: true });
  const manifestPath = path.join(root, ownershipPathFor(PROGRAM_PATH));
  const binding = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  delete binding.qualityPolicyHash;
  await fs.writeFile(manifestPath, stableJson(binding));

  const checked = await checkProgram({ projectRoot: root });
  const observed = checked.update.layers[2].bindings[0];
  assert.equal(observed.status, "unproven");
  assert.equal(observed.inputStatus, "current");
  assert.equal(observed.outputStatus, "current");
  assert.equal(observed.qualityStatus, "unproven");
  assert.deepEqual(checked.update.steps[0].operation.argv, [
    "genesis",
    "sync",
    PROGRAM_PATH,
  ]);
});

test("public check treats chmod-only v5 Machine drift as modified", async (t) => {
  const root = await acceptedV5Project(t);
  await checkProgram({ projectRoot: root, write: true });

  await fs.chmod(path.join(root, MACHINE_PATH), 0o755);

  const checked = await checkProgram({ projectRoot: root });
  const binding = checked.update.layers[2].bindings[0];
  assert.equal(checked.update.layers[2].status, "modified");
  assert.equal(binding.status, "modified");
  assert.equal(binding.inputStatus, "current");
  assert.equal(binding.outputStatus, "modified");
  assert.deepEqual(binding.files, [{
    path: MACHINE_PATH,
    role: "primary",
    status: "modified",
  }]);
  assert.deepEqual(checked.update.steps[0].operation.argv, [
    "genesis",
    "sync",
    PROGRAM_PATH,
  ]);
});

test("v5 revisions selectively include referenced asset bytes and resolved defaults", async (t) => {
  const root = await createGitProject(t, {
    "config.json": "{\"name\":\"before\"}\n",
    "genesis/types.md": BOOK_TYPES,
    [ASSET_PROGRAM_PATH]: ASSET_PROGRAM,
    [DEFAULT_PROGRAM_PATH]: DEFAULT_PROGRAM,
    [PLAIN_PROGRAM_PATH]: GREETING_PROGRAM,
  });

  const revisions = async () => {
    const [{ modules, program: analysis }, stack] = await Promise.all([
      readSemanticProjectIndex(root),
      readTechnologyStack(root),
    ]);
    const values = new Map();
    for (const programPath of [
      ASSET_PROGRAM_PATH,
      DEFAULT_PROGRAM_PATH,
      PLAIN_PROGRAM_PATH,
    ]) {
      values.set(programPath, await expectedProgramRevisionAtRoot({
        analysis,
        modules,
        programPath,
        projectRoot: root,
        stack,
      }));
    }
    return { analysis, values };
  };

  const initial = await revisions();
  assert.deepEqual(
    initial.analysis.resolvedDefaultsByPath
      .get(DEFAULT_PROGRAM_PATH)
      .flatMap(({ selectedFields }) => selectedFields),
    ["title"],
  );

  await fs.writeFile(path.join(root, "config.json"), "{\"name\":\"after\"}\n");
  const assetChanged = await revisions();
  assert.notEqual(
    assetChanged.values.get(ASSET_PROGRAM_PATH),
    initial.values.get(ASSET_PROGRAM_PATH),
  );
  assert.equal(
    assetChanged.values.get(DEFAULT_PROGRAM_PATH),
    initial.values.get(DEFAULT_PROGRAM_PATH),
  );
  assert.equal(
    assetChanged.values.get(PLAIN_PROGRAM_PATH),
    initial.values.get(PLAIN_PROGRAM_PATH),
  );

  await writeFiles(root, {
    "genesis/types.md": `${BOOK_TYPES.trimEnd()}\n* \`author\` (\`editable\`): Displayed author.\n`,
  });
  const defaultsChanged = await revisions();
  assert.deepEqual(
    defaultsChanged.analysis.resolvedDefaultsByPath
      .get(DEFAULT_PROGRAM_PATH)
      .flatMap(({ selectedFields }) => selectedFields),
    ["title", "author"],
  );
  assert.equal(
    defaultsChanged.values.get(ASSET_PROGRAM_PATH),
    assetChanged.values.get(ASSET_PROGRAM_PATH),
  );
  assert.notEqual(
    defaultsChanged.values.get(DEFAULT_PROGRAM_PATH),
    assetChanged.values.get(DEFAULT_PROGRAM_PATH),
  );
  assert.equal(
    defaultsChanged.values.get(PLAIN_PROGRAM_PATH),
    assetChanged.values.get(PLAIN_PROGRAM_PATH),
  );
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
