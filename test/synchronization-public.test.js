import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import {
  statusFile,
  syncChanged as syncChangedProject,
  synchronizeFile as synchronizeProject
} from "../src/index.js";
import { installedAssetPath } from "../src/index/assets.js";
import { readBlueprint } from "../src/index/blueprint.js";
import { readProgramGraph } from "../src/index/graph.js";
import {
  buildProgramReceipt,
  PROGRAM_RECEIPT_PATH,
  readProgramReceipt
} from "../src/index/program-receipt.js";
import { loadSemanticDefaultCatalog } from "../src/index/semantic-default-catalog.js";
import { addStackPieces } from "../src/index/stack-add.js";
import { prepareOwnershipWrite } from "../src/index/ownership.js";
import {
  atomicCompilerCodexArguments,
  atomicCompilerRunnerPolicy
} from "../src/index/runner.js";
import {
  resolveSynchronizationInput,
  synchronize as synchronizeWithPreparedEvidence
} from "../src/index/sync.js";
import {
  COMMAND_PROGRAM,
  GREETING_PROGRAM,
  createGitProject,
  git,
  noChangeDeslopRunner,
  ownershipManifest,
  readContext,
  report,
  writeFiles,
  writeWorkspace
} from "./oracle-helpers.js";

function synchronizeFile(options) {
  return synchronizeProject({ deslopRunner: noChangeDeslopRunner, ...options });
}

function syncChanged(options) {
  return syncChangedProject({ deslopRunner: noChangeDeslopRunner, ...options });
}

function runHarness(source, { env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", source], {
      env,
      stdio: ["ignore", "pipe", "pipe"]
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({
      code,
      signal,
      stderr: Buffer.concat(stderr).toString("utf8"),
      stdout: Buffer.concat(stdout).toString("utf8")
    }));
  });
}

const synchronizeStructuralRouteFixture = synchronizeFile;

async function addJskitStack(t, projectRoot) {
  const packageRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "genesis-sync-agent-docs-")
  );
  t.after(() => fs.rm(packageRoot, { recursive: true, force: true }));
  await fs.mkdir(path.join(packageRoot, "skills/jskit"), { recursive: true });
  await fs.writeFile(path.join(packageRoot, "package.json"), `${JSON.stringify({
    name: "@jskit-ai/agent-docs",
    version: "0.1.114"
  })}\n`);
  await fs.writeFile(path.join(packageRoot, "skills/jskit/SKILL.md"), `---
name: jskit
description: Build, extend, troubleshoot, review, and verify JSKIT applications.
---

# JSKIT

Use JSKIT's native CLI and managed application conventions.
`);
  return addStackPieces({
    packageRoots: { "@jskit-ai/agent-docs": packageRoot },
    pieces: ["jskit"],
    projectRoot
  });
}

async function writeFixtureProgramReceipt(root) {
  const [blueprint, modules, semanticDefaultCatalog] = await Promise.all([
    readBlueprint(root, { required: true, requireDescription: true }),
    readProgramGraph(root),
    loadSemanticDefaultCatalog(installedAssetPath("semanticDefaultCatalog"))
  ]);
  const receipt = buildProgramReceipt({
    blueprint,
    modules,
    semanticDefaultCatalog
  });
  await writeFiles(root, {
    [PROGRAM_RECEIPT_PATH]: `${JSON.stringify(receipt, null, 2)}\n`
  });
}

async function acceptFixtureProgramAuthority(root, description) {
  const source = `# Blueprint\n\n${description}\n`;
  await writeFiles(root, { "genesis/blueprint.md": source });
  await writeFixtureProgramReceipt(root);
  await git(root, ["add", "genesis/blueprint.md", PROGRAM_RECEIPT_PATH]);
  await git(root, [
    "-c", "user.name=Genesis Oracle",
    "-c", "user.email=oracle@local",
    "commit", "--quiet", "-m", "Accept fixture Blueprint and Program"
  ]);
  return source;
}

test("creates a primary target and private auxiliary as one owned module", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM
  }, { exports: "./src/greet.js" });
  const runner = async ({ allowedPathPrefixes, mode, workspaceRoot }) => {
    const context = await readContext(workspaceRoot);
    assert.deepEqual(allowedPathPrefixes, ["src/greet/"]);
    await writeWorkspace(
      workspaceRoot,
      "src/greet/format.js",
      "export function greet(name) { return `Hello, ${name}!`; }\n"
    );
    await writeWorkspace(
      workspaceRoot,
      context.target.implementationPath,
      'export { greet } from "./greet/format.js";\n'
    );
    return report(mode);
  };

  const result = await synchronizeFile({
    inputPath: "genesis/src/greet.js.md",
    operation: "compile",
    projectRoot: root,
    runner
  });
  assert.equal(result.mode, "CREATE_IMPLEMENTATION");
  assert.equal(result.pair.bindingPath, ".genesis/ownership/src/greet.js.md.json");
  assert.equal(result.pair.bindingSchemaVersion, 0);
  assert.equal(Object.hasOwn(result.pair, "realizationPath"), false);
  assert.equal(Object.hasOwn(result.pair, "realizationSchemaVersion"), false);
  assert.deepEqual(result.changedFiles.filter((file) => !file.startsWith(".genesis/")), [
    "src/greet.js",
    "src/greet/format.js"
  ]);
  const createdOwnership = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/ownership/src/greet.js.md.json"),
    "utf8"
  ));
  assert.equal(createdOwnership.schemaVersion, 5);
  assert.match(createdOwnership.programRevision, /^sha256:[0-9a-f]{64}$/u);
  assert.deepEqual(createdOwnership.files.map(({ path: file, role }) => ({
    path: file,
    role
  })), [
    { path: "src/greet.js", role: "primary" },
    { path: "src/greet/format.js", role: "auxiliary" }
  ]);
  for (const file of createdOwnership.files) {
    assert.match(file.contentHash, /^sha256:[0-9a-f]{64}$/u);
    assert.equal(file.mode, 0o100644);
  }
  const realizationIndexPath = path.join(
    root,
    ".genesis/index/realizations.json"
  );
  assert.deepEqual(
    JSON.parse(await fs.readFile(realizationIndexPath, "utf8")).files,
    [
      {
        path: "src/greet.js",
        programFile: "genesis/src/greet.js.md",
        role: "primary"
      },
      {
        path: "src/greet/format.js",
        programFile: "genesis/src/greet.js.md",
        role: "auxiliary"
      }
    ]
  );
  assert.equal((await import(`${pathToFileURL(path.join(root, "src/greet.js")).href}?v=1`)).greet("Ada"), "Hello, Ada!");
  assert.notEqual((await git(root, ["show-ref", "refs/worktree/genesis/state"])).trim(), "");

  const status = await statusFile({
    inputPath: "src/greet.js",
    projectRoot: root
  });
  assert.equal(status.reconciled, true);
  assert.equal(status.mode, "NO_CHANGE");
  assert.equal(status.pair.bindingPath, ".genesis/ownership/src/greet.js.md.json");
  assert.equal(status.pair.bindingSchemaVersion, 5);
  assert.equal(Object.hasOwn(status.pair, "realizationPath"), false);
  assert.equal(Object.hasOwn(status.pair, "realizationSchemaVersion"), false);

  await fs.writeFile(
    realizationIndexPath,
    `${JSON.stringify({ schemaVersion: 1, modules: [], files: [] }, null, 2)}\n`
  );
  const refreshed = await synchronizeFile({
    inputPath: "src/greet.js",
    projectRoot: root,
    runner: async () => {
      throw new Error("NO_CHANGE must not invoke the runner");
    }
  });
  assert.equal(refreshed.mode, "NO_CHANGE");
  assert.equal(
    refreshed.changedFiles.includes(".genesis/index/realizations.json"),
    true
  );
  assert.deepEqual(
    JSON.parse(await fs.readFile(realizationIndexPath, "utf8")).files,
    [
      {
        path: "src/greet.js",
        programFile: "genesis/src/greet.js.md",
        role: "primary"
      },
      {
        path: "src/greet/format.js",
        programFile: "genesis/src/greet.js.md",
        role: "auxiliary"
      }
    ]
  );
});

test("the private candidate follows transitive relative source imports without claiming them", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM,
    "src/greet.js": 'export { greet } from "./greet/public.js";\n',
    "src/greet/public.js": 'export { greet } from "./private.js";\n',
    "src/greet/private.js": "export function greet(name) { return `Hello, ${name}!`; }\n",
    ".genesis/ownership/src/greet.js.md.json": ownershipManifest(programPath, [
      { path: "src/greet.js", role: "primary" },
      { path: "src/greet/public.js", role: "auxiliary" }
    ])
  }, { exports: "./src/greet.js" });
  await writeFiles(root, {
    [programPath]: GREETING_PROGRAM.replace("Hello, ", "Welcome, ")
  });

  let observed = false;
  const result = await synchronizeFile({
    inputPath: programPath,
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      observed = true;
      assert.equal(
        await fs.readFile(path.join(workspaceRoot, "src/greet/private.js"), "utf8"),
        "export function greet(name) { return `Hello, ${name}!`; }\n"
      );
      return report(mode, "blocked", "Review fixture", {
        implementationChanges: []
      });
    }
  });
  assert.equal(observed, true);
  assert.equal(result.status, "blocked");
  assert.equal(
    JSON.parse(await fs.readFile(
      path.join(root, ".genesis/ownership/src/greet.js.md.json"),
      "utf8"
    )).files.some(({ path: file }) => file === "src/greet/private.js"),
    false
  );
});

test("safe legacy ownership upgrades to v5 once and then converges", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const implementationPath = "src/greet.js";
  const ownershipPath = ".genesis/ownership/src/greet.js.md.json";
  const files = [{ path: implementationPath, role: "primary" }];
  const fixtures = [{
    name: "v1",
    manifest: { schemaVersion: 1, genesisFile: programPath, files }
  }, {
    name: "v1 accepted boundary",
    expectedBoundary: "external",
    manifest: {
      schemaVersion: 1,
      genesisFile: programPath,
      boundary: "external",
      files
    }
  }, {
    name: "v3",
    manifest: {
      schemaVersion: 3,
      programFile: programPath,
      environment: "project",
      boundaryEvidence: [],
      files
    }
  }, {
    name: "v4",
    manifest: {
      schemaVersion: 4,
      programFile: programPath,
      environment: "project",
      boundaryEvidence: [],
      publicSurfaces: [],
      files
    }
  }];

  for (const fixture of fixtures) {
    await t.test(fixture.name, async (subtest) => {
      const root = await createGitProject(subtest, {
        [programPath]: GREETING_PROGRAM,
        [implementationPath]: "export function greet(name) { return `Hello, ${name}!`; }\n",
        [ownershipPath]: `${JSON.stringify(fixture.manifest, null, 2)}\n`
      }, { exports: `./${implementationPath}` });
      const first = await synchronizeFile({
        inputPath: implementationPath,
        projectRoot: root,
        runner: async () => {
          throw new Error("a safe ownership-only upgrade must not invoke the runner");
        }
      });
      assert.equal(first.mode, "NO_CHANGE");
      assert.equal(first.changedFiles.includes(ownershipPath), true);
      const upgraded = JSON.parse(await fs.readFile(path.join(root, ownershipPath), "utf8"));
      assert.equal(upgraded.schemaVersion, 5);
      assert.match(upgraded.programRevision, /^sha256:[0-9a-f]{64}$/u);
      assert.match(upgraded.files[0].contentHash, /^sha256:[0-9a-f]{64}$/u);
      assert.equal(upgraded.files[0].mode, 0o100644);
      assert.equal(upgraded.boundary, fixture.expectedBoundary);
      assert.deepEqual(upgraded.boundaryEvidence, fixture.expectedBoundary
        ? [{
          kind: "legacy-binding",
          source: ownershipPath,
          reason: "Preserved exact accepted schema-v1 boundary during provenance migration."
        }]
        : []);

      const second = await synchronizeFile({
        inputPath: implementationPath,
        projectRoot: root,
        runner: async () => {
          throw new Error("a proven binding must converge without the runner");
        }
      });
      assert.equal(second.mode, "NO_CHANGE");
      assert.equal(second.changedFiles.includes(ownershipPath), false);
    });
  }
});

test("a v5 binding without accepted policy identity runs quality before it is stamped", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const implementationPath = "src/greet.js";
  const ownershipPath = ".genesis/ownership/src/greet.js.md.json";
  const seedRoot = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM,
    [implementationPath]: "export function greet(name) { return `Hello, ${name}!`; }\n",
    [ownershipPath]: `${JSON.stringify({
      schemaVersion: 3,
      programFile: programPath,
      environment: "project",
      boundaryEvidence: [],
      files: [{ path: implementationPath, role: "primary" }]
    }, null, 2)}\n`
  }, { exports: `./${implementationPath}` });
  await synchronizeFile({
    inputPath: implementationPath,
    projectRoot: seedRoot,
    runner: async () => {
      throw new Error("legacy metadata upgrade reached the compiler");
    }
  });
  const accepted = JSON.parse(await fs.readFile(
    path.join(seedRoot, ownershipPath),
    "utf8"
  ));
  delete accepted.qualityPolicyHash;
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM,
    [implementationPath]: "export function greet(name) { return `Hello, ${name}!`; }\n",
    [ownershipPath]: `${JSON.stringify(accepted, null, 2)}\n`
  }, { exports: `./${implementationPath}` });
  let compilerCalls = 0;
  let deslopCalls = 0;

  const pending = await statusFile({
    inputPath: implementationPath,
    projectRoot: root
  });
  assert.equal(pending.status, "pending");
  assert.equal(pending.reconciled, false);
  assert.equal(pending.mode, "PROGRAM_TO_IMPLEMENTATION");
  assert.equal(
    pending.discovery.some(({ code }) => code === "MACHINE_QUALITY_POLICY_DUE"),
    true
  );

  const repaired = await synchronizeFile({
    deslopRunner: async (request) => {
      deslopCalls += 1;
      return noChangeDeslopRunner(request);
    },
    inputPath: implementationPath,
    projectRoot: root,
    runner: async () => {
      compilerCalls += 1;
      throw new Error("policy-only binding repair reached the compiler");
    }
  });

  assert.equal(repaired.mode, "PROGRAM_TO_IMPLEMENTATION");
  assert.equal(repaired.quality.status, "completed");
  assert.equal(compilerCalls, 0);
  assert.equal(deslopCalls, 1);
  const repairedBinding = JSON.parse(await fs.readFile(
    path.join(root, ownershipPath),
    "utf8"
  ));
  assert.equal(repairedBinding.qualityPolicyHash, repaired.quality.policyHash);

  const converged = await synchronizeFile({
    deslopRunner: async () => {
      deslopCalls += 1;
      throw new Error("proven policy identity reached Deslop again");
    },
    inputPath: implementationPath,
    projectRoot: root,
    runner: async () => {
      compilerCalls += 1;
      throw new Error("proven policy identity reached the compiler");
    }
  });
  assert.equal(converged.mode, "NO_CHANGE");
  assert.equal(compilerCalls, 0);
  assert.equal(deslopCalls, 1);
});

test("legacy catch-all auxiliaries migrate atomically to a strong path-local owner", async (t) => {
  const listProgram = `# Item list

## Uses

- Nothing outside this file.

## Provides

### \`listPage()\`

#### Parameters

No parameters.

#### What it does

It returns the configured item filters.

#### Returns

The item filters.
`;
  const serviceProgram = `# Item service

## Uses

- Nothing outside this file.

## Provides

### \`service()\`

#### Parameters

No parameters.

#### What it does

It returns the service identity.

#### Returns

The service identity.
`;
  const listPath = "genesis/src/pages/items/index.js.md";
  const servicePath = "genesis/src/service.js.md";
  const listBinding = ".genesis/ownership/src/pages/items/index.js.md.json";
  const serviceBinding = ".genesis/ownership/src/service.js.md.json";
  const helperPath = "src/pages/items/filters.js";
  const root = await createGitProject(t, {
    [listPath]: listProgram,
    [servicePath]: serviceProgram,
    "src/pages/items/index.js": [
      "import { filters } from './filters.js';",
      "export function listPage() { return filters; }",
      ""
    ].join("\n"),
    [helperPath]: "export const filters = Object.freeze({});\n",
    "src/service.js": "export function service() { return 'items'; }\n",
    [listBinding]: ownershipManifest(listPath, [
      { path: "src/pages/items/index.js", role: "primary" }
    ]),
    [serviceBinding]: ownershipManifest(servicePath, [
      { path: "src/service.js", role: "primary" },
      { path: helperPath, role: "auxiliary" }
    ])
  }, {
    exports: {
      "./list": "./src/pages/items/index.js",
      "./service": "./src/service.js"
    }
  });

  const migrated = await synchronizeFile({
    inputPath: listPath,
    projectRoot: root,
    runner: async () => {
      throw new Error("a path-local ownership migration must not invoke the runner");
    }
  });
  assert.equal(migrated.mode, "NO_CHANGE");
  assert.deepEqual(migrated.migratedAuxiliaries, [{
    from: servicePath,
    path: helperPath,
    to: listPath
  }]);
  const [listOwnership, serviceOwnership] = await Promise.all([
    fs.readFile(path.join(root, listBinding), "utf8").then(JSON.parse),
    fs.readFile(path.join(root, serviceBinding), "utf8").then(JSON.parse)
  ]);
  assert.equal(listOwnership.schemaVersion, 5);
  assert.equal(serviceOwnership.schemaVersion, 5);
  assert.equal(
    listOwnership.files.some(({ path: file }) => file === helperPath),
    true
  );
  assert.equal(
    serviceOwnership.files.some(({ path: file }) => file === helperPath),
    false
  );

  const converged = await synchronizeFile({
    inputPath: listPath,
    projectRoot: root,
    runner: async () => {
      throw new Error("the migrated ownership must converge without the runner");
    }
  });
  assert.equal(converged.mode, "NO_CHANGE");
  assert.deepEqual(converged.migratedAuxiliaries, undefined);
});

test("v5 provenance ignores a legacy dependency-changed scheduling hint", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const implementationPath = "src/greet.js";
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM,
    [implementationPath]: "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, { exports: `./${implementationPath}` });

  const captured = await synchronizeFile({
    inputPath: implementationPath,
    projectRoot: root,
    runner: async () => {
      throw new Error("initial no-change provenance capture must not invoke the runner");
    }
  });
  assert.equal(captured.mode, "NO_CHANGE");

  const converged = await synchronizeFile({
    dependencyChanged: true,
    inputPath: implementationPath,
    projectRoot: root,
    runner: async () => {
      throw new Error("a legacy scheduling hint must not override proven v5 inputs");
    }
  });
  assert.equal(converged.mode, "NO_CHANGE");
  assert.equal(converged.status, "unchanged");
  assert.equal(
    converged.discovery.find(({ code }) => code === "MODE_SELECTED").details.dependencyChanged,
    false
  );
});

test("v5 provenance requires an explicit operation before deleting an accepted Machine primary", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const implementationPath = "src/greet.js";
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM,
    [implementationPath]: "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, { exports: `./${implementationPath}` });

  await synchronizeFile({
    inputPath: implementationPath,
    projectRoot: root,
    runner: async () => {
      throw new Error("initial provenance capture must not invoke the runner");
    }
  });
  await fs.rm(path.join(root, implementationPath));

  await assert.rejects(
    synchronizeFile({
      inputPath: programPath,
      projectRoot: root,
      runner: async () => {
        throw new Error("an implicit deletion must not invoke the runner");
      }
    }),
    (error) => {
      assert.equal(error.code, "EXPLICIT_DELETION_REQUIRED");
      assert.equal(error.details.side, "implementation");
      return true;
    }
  );
});

test("treats a neutral root library provide as an exact JavaScript export", async (t) => {
  const programPath = "genesis/integration.md";
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Run the integration inside its host.

## Execution environments

### \`host\`

- Kind: \`plugin-host\`.

## Environment

- No environment variables were supplied.

## Decided

- Keep the fixture dependency-free.
`,
    [programPath]: `# Integration descriptor

## Boundary

\`library\`

## Uses

- Nothing outside this file.

## Provides

### \`default\`

The immutable integration descriptor.
`,
    ".genesis/ownership/integration.md.json": `${JSON.stringify({
      schemaVersion: 3,
      programFile: programPath,
      environment: "host",
      boundaryEvidence: [],
      files: [{ path: "package.descriptor.mjs", role: "primary" }]
    }, null, 2)}\n`
  });

  const result = await synchronizeFile({
    inputPath: programPath,
    operation: "compile",
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      await writeWorkspace(
        workspaceRoot,
        "package.descriptor.mjs",
        "export default Object.freeze({ packageId: 'fixture' });\n"
      );
      return report(mode);
    }
  });

  assert.equal(result.status, "updated");
  assert.deepEqual(
    (await import(`${pathToFileURL(path.join(root, "package.descriptor.mjs")).href}?v=1`)).default,
    { packageId: "fixture" }
  );
});

test("recognizes service operations through stable owned action identities", async (t) => {
  const programPath = "genesis/catalogue-service.md";
  const program = `# Catalogue service

Searches the public catalogue through its application action boundary.

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`searchCatalog()\`

#### Parameters

* \`query\`: text to find

#### What it does

It exposes action \`catalogue.search\` and returns entries whose names
contain \`query\` without regard to letter case.

#### Returns

The matching catalogue entries.
`;
  const root = await createGitProject(t, {
    [programPath]: program,
    ".genesis/ownership/catalogue-service.md.json": `${JSON.stringify({
      schemaVersion: 3,
      programFile: programPath,
      environment: "project",
      boundary: "external",
      boundaryEvidence: [{
        kind: "explicit-decision",
        source: "fixture",
        reason: "The fixture exposes the catalogue service boundary."
      }],
      files: [
        { path: "server/catalogue.js", role: "primary" },
        { path: "server/catalogue/actions.js", role: "auxiliary" }
      ]
    }, null, 2)}\n`,
    "server/catalogue.js": [
      "import { actions } from './catalogue/actions.js';",
      "class CatalogueProvider { register(app) { app.actions(actions); } }",
      "export { CatalogueProvider };",
      ""
    ].join("\n"),
    "server/catalogue/actions.js": [
      "const actions = [{ id: 'catalogue.search', execute(input, context, deps) {",
      "  return deps.catalogue.search(input.query, { context });",
      "} }];",
      "export { actions };",
      ""
    ].join("\n")
  });

  const result = await synchronizeFile({
    inputPath: programPath,
    projectRoot: root,
    runner: async () => {
      throw new Error("A valid service action binding must not invoke a runner.");
    }
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(result.status, "unchanged");
});

test("does not mistake an unbound service operation for an action-bound one", async (t) => {
  const programPath = "genesis/catalogue-service.md";
  const program = `# Catalogue service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`searchCatalog()\`

#### Parameters

* \`query\`: text to find

#### What it does

It exposes action \`catalogue.entries.search\` and returns matching entries.

#### Returns

The matching catalogue entries.
`;
  const root = await createGitProject(t, {
    [programPath]: program,
    ".genesis/ownership/catalogue-service.md.json": `${JSON.stringify({
      schemaVersion: 3,
      programFile: programPath,
      environment: "project",
      boundary: "external",
      boundaryEvidence: [{
        kind: "explicit-decision",
        source: "fixture",
        reason: "The fixture exposes the catalogue service boundary."
      }],
      files: [{ path: "server/catalogue.js", role: "primary" }]
    }, null, 2)}\n`,
    "server/catalogue.js": "export class CatalogueProvider {}\n"
  });

  await assert.rejects(
    synchronizeFile({
      inputPath: programPath,
      projectRoot: root,
      runner: async () => {
        throw new Error("An unchanged invalid pair must not invoke a runner.");
      }
    }),
    (error) => (
      error.code === "PAIR_SURFACE_MISMATCH"
      && /does not export it/u.test(error.message)
    )
  );
});

test("clean generation replaces only absent legacy auxiliary ownership", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM,
    ".genesis/ownership/src/greet.js.md.json": ownershipManifest(
      programPath,
      [
        { path: "src/greet.js", role: "primary" },
        { path: "legacy/missing.js", role: "auxiliary" },
        { path: "legacy/retained.js", role: "auxiliary" }
      ]
    ),
    "legacy/retained.js": "const retainedRealization = true;\nvoid retainedRealization;\n"
  }, { exports: "./src/greet.js" });

  const result = await synchronizeFile({
    inputPath: programPath,
    operation: "compile",
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      await writeWorkspace(
        workspaceRoot,
        "src/greet/render.js",
        "export function renderGreeting(name) { return `Hello, ${name}!`; }\n"
      );
      await writeWorkspace(
        workspaceRoot,
        "src/greet.js",
        'export { renderGreeting as greet } from "./greet/render.js";\n'
      );
      return report(mode);
    }
  });

  assert.equal(result.mode, "CREATE_IMPLEMENTATION");
  assert.equal(
    await fs.readFile(path.join(root, "legacy/retained.js"), "utf8"),
    "const retainedRealization = true;\nvoid retainedRealization;\n"
  );
  await assert.rejects(
    fs.access(path.join(root, "legacy/missing.js")),
    /ENOENT/u
  );
  const ownership = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/ownership/src/greet.js.md.json"),
    "utf8"
  ));
  assert.equal(ownership.schemaVersion, 5);
  assert.deepEqual(ownership.files.map(({ path: file, role }) => ({
    path: file,
    role
  })), [
    { path: "src/greet.js", role: "primary" },
    { path: "legacy/retained.js", role: "auxiliary" },
    { path: "src/greet/render.js", role: "auxiliary" }
  ]);
  assert.equal(ownership.files.every((file) => (
    /^sha256:[0-9a-f]{64}$/u.test(file.contentHash)
    && file.mode === 0o100644
  )), true);
  assert.equal(
    (await import(`${pathToFileURL(path.join(root, "src/greet.js")).href}?clean=1`))
      .greet("Ada"),
    "Hello, Ada!"
  );
});

test("rejects a concurrent synchronization while the pair lock is live", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM
  }, { exports: "./src/greet.js" });
  let enterRunner;
  let releaseRunner;
  const runnerEntered = new Promise((resolve) => {
    enterRunner = resolve;
  });
  const runnerGate = new Promise((resolve) => {
    releaseRunner = resolve;
  });
  const first = synchronizeFile({
    inputPath: "genesis/src/greet.js.md",
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      enterRunner();
      await runnerGate;
      await writeWorkspace(
        workspaceRoot,
        "src/greet.js",
        "export function greet(name) { return `Hello, ${name}!`; }\n"
      );
      return report(mode);
    }
  });

  await runnerEntered;
  try {
    await assert.rejects(
      synchronizeFile({
        inputPath: "genesis/src/greet.js.md",
        projectRoot: root,
        runner: async () => {
          throw new Error("A contending synchronization reached its runner.");
        }
      }),
      (error) => error.code === "PAIR_BUSY"
    );
  } finally {
    releaseRunner();
  }
  assert.equal((await first).status, "updated");
});

test("recovers an abandoned pair owner without prescribing its private lock layout", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM
  }, { exports: "./src/greet.js" });
  let ownerPath;
  let ownerRecord;
  await synchronizeFile({
    inputPath: "genesis/src/greet.js.md",
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      const gitDirectory = (await git(root, [
        "rev-parse",
        "--path-format=absolute",
        "--git-dir"
      ])).trim();
      const candidates = [];
      async function visit(directory) {
        for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
          const entryPath = path.join(directory, entry.name);
          if (entry.isDirectory()) await visit(entryPath);
          else if (entry.isFile()) {
            try {
              const value = JSON.parse(await fs.readFile(entryPath, "utf8"));
              if (value.pid === process.pid) candidates.push(entryPath);
            } catch {
              // Most Git files are not owner records.
            }
          }
        }
      }
      await visit(gitDirectory);
      assert.equal(candidates.length, 1);
      [ownerPath] = candidates;
      ownerRecord = JSON.parse(await fs.readFile(ownerPath, "utf8"));
      await writeWorkspace(
        workspaceRoot,
        "src/greet.js",
        "export function greet(name) { return `Hello, ${name}!`; }\n"
      );
      return report(mode);
    }
  });
  assert.ok(ownerPath);

  const abandonedOwnerRecord = {
    ...ownerRecord,
    pid: 99_999_999,
  };
  for (const [key, value] of Object.entries(abandonedOwnerRecord)) {
    if (!/(?:claimed|created|started)At$/u.test(key)) continue;
    abandonedOwnerRecord[key] = typeof value === "number"
      ? 0
      : new Date(0).toISOString();
  }
  const abandonedOwner = `${JSON.stringify(abandonedOwnerRecord)}\n`;
  const synchronizeWithoutRunner = () => synchronizeFile({
    inputPath: "genesis/src/greet.js.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("A reconciled pair invoked its runner during lock recovery.");
    }
  });

  await fs.mkdir(path.dirname(ownerPath), { recursive: true });
  await fs.writeFile(ownerPath, abandonedOwner, "utf8");
  assert.equal((await synchronizeWithoutRunner()).status, "unchanged");
  await assert.rejects(fs.stat(ownerPath), /ENOENT/u);
});

test("a recycled local PID cannot retain an unrelated pair lock", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, { exports: "./src/greet.js" });
  let ownerPath;
  let ownerRecord;
  await synchronizeFile({
    inputPath: "src/greet.js",
    projectRoot: root,
    onEvent: async (event) => {
      if (event.code !== "MODE_SELECTED" || ownerPath) return;
      const gitDirectory = (await git(root, [
        "rev-parse",
        "--path-format=absolute",
        "--git-dir"
      ])).trim();
      async function visit(directory) {
        for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
          const entryPath = path.join(directory, entry.name);
          if (entry.isDirectory()) await visit(entryPath);
          else if (entry.isFile()) {
            try {
              const value = JSON.parse(await fs.readFile(entryPath, "utf8"));
              if (value.pid === process.pid && typeof value.token === "string") {
                ownerPath = entryPath;
                ownerRecord = value;
              }
            } catch {
              // Most Git files are not lock owner records.
            }
          }
        }
      }
      await visit(gitDirectory);
    },
    runner: async () => {
      throw new Error("An unchanged pair invoked its runner.");
    }
  });
  assert.ok(ownerPath);

  const identityParts = String(ownerRecord.processIdentity).split(":");
  const recordedStartTicks = identityParts.pop();
  const recycledIdentity = /^\d+$/u.test(recordedStartTicks)
    ? `${identityParts.join(":")}:${BigInt(recordedStartTicks) + 1n}`
    : "linux-proc:00000000-0000-0000-0000-000000000000:1";
  await fs.mkdir(path.dirname(ownerPath), { recursive: true });
  await fs.writeFile(ownerPath, `${JSON.stringify({
    ...ownerRecord,
    processIdentity: recycledIdentity,
    startedAt: 0
  })}\n`, "utf8");

  const recovered = await synchronizeFile({
    inputPath: "src/greet.js",
    projectRoot: root,
    runner: async () => {
      throw new Error("Lock recovery invoked the runner.");
    }
  });
  assert.equal(recovered.status, "unchanged");
  await assert.rejects(fs.stat(ownerPath), /ENOENT/u);
});

test("replaces an incompatible private state object without invoking the runner", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, { exports: "./src/greet.js" });
  const blob = (await git(root, ["hash-object", "-w", "package.json"])).trim();
  await git(root, ["update-ref", "refs/worktree/genesis/state", blob]);

  const result = await synchronizeFile({
    inputPath: "genesis/src/greet.js.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("An unchanged pair invoked the runner.");
    }
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(result.checkpointed, true);
  const stateObject = (await git(root, [
    "rev-parse",
    "refs/worktree/genesis/state"
  ])).trim();
  assert.notEqual(stateObject, blob);
  assert.equal((await statusFile({
    inputPath: "src/greet.js",
    projectRoot: root
  })).reconciled, true);
});

test("routes source-only import through whole-application conversion", async (t) => {
  const implementation = `/**
 * @param {{ unitPrice: number, quantity: number }} item
 */
export function lineTotal(item) {
  return { subtotal: item.unitPrice * item.quantity };
}
`;
  const root = await createGitProject(t, {
    "src/line-total.js": implementation
  }, { exports: "./src/line-total.js" });

  let runnerCalled = false;
  const result = await synchronizeFile({
    inputPath: "src/line-total.js",
    operation: "import",
    projectRoot: root,
    runner: async () => {
      runnerCalled = true;
      throw new Error("A source-only import must not invoke module authoring.");
    }
  });

  assert.equal(result.mode, "CREATE_PROGRAM");
  assert.equal(result.status, "blocked");
  assert.equal(runnerCalled, false);
  assert.deepEqual(result.changedFiles, []);
  assert.match(result.report.diagnostics.join("\n"), /BLUEPRINT_UPDATE_REQUIRED/u);
  assert.match(
    result.discovery.find(
      (entry) => entry.code === "BLUEPRINT_BOOTSTRAP_REQUIRES_CONVERT"
    ).details.guidance,
    /genesis convert/u
  );
  await assert.rejects(fs.access(path.join(root, "genesis/blueprint.md")), /ENOENT/u);
  await assert.rejects(fs.access(path.join(root, "genesis/src/line-total.js.md")), /ENOENT/u);
});

test("current Blueprint authority cannot authorize importing an unowned Machine file", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, { exports: "./src/greet.js" });
  await acceptFixtureProgramAuthority(
    root,
    "The application greets a named person with Hello before the name and an exclamation mark after it."
  );
  await writeFiles(root, {
    "src/line-total.js":
      "export function lineTotal(unitPrice, quantity) { return unitPrice * quantity; }\n"
  });
  const blueprintBefore = await fs.readFile(
    path.join(root, "genesis/blueprint.md"),
    "utf8"
  );
  const receiptBefore = await fs.readFile(
    path.join(root, PROGRAM_RECEIPT_PATH),
    "utf8"
  );
  const programBefore = await fs.readFile(
    path.join(root, "genesis/src/greet.js.md"),
    "utf8"
  );
  const machineBefore = await fs.readFile(
    path.join(root, "src/line-total.js"),
    "utf8"
  );
  const authorityBefore = await readProgramReceipt(root);
  assert.equal(authorityBefore.valid, true);
  assert.equal(authorityBefore.blueprintCurrent, true);
  assert.equal(authorityBefore.programCurrent, true);

  let runnerCalled = false;
  const result = await synchronizeFile({
    inputPath: "src/line-total.js",
    operation: "import",
    projectRoot: root,
    runner: async () => {
      runnerCalled = true;
      throw new Error("Current Blueprint authority must not permit Program creation by import.");
    }
  });

  assert.equal(result.mode, "CREATE_PROGRAM");
  assert.equal(result.status, "blocked");
  assert.equal(runnerCalled, false);
  assert.deepEqual(result.changedFiles, []);
  assert.match(result.report.diagnostics.join("\n"), /BLUEPRINT_UPDATE_REQUIRED/u);
  assert.match(
    result.discovery.find(
      (entry) => entry.code === "BLUEPRINT_BOOTSTRAP_REQUIRES_CONVERT"
    ).details.guidance,
    /genesis convert/u
  );
  assert.equal(
    await fs.readFile(path.join(root, "genesis/blueprint.md"), "utf8"),
    blueprintBefore
  );
  assert.equal(
    await fs.readFile(path.join(root, PROGRAM_RECEIPT_PATH), "utf8"),
    receiptBefore
  );
  assert.equal(
    await fs.readFile(path.join(root, "genesis/src/greet.js.md"), "utf8"),
    programBefore
  );
  assert.equal(
    await fs.readFile(path.join(root, "src/line-total.js"), "utf8"),
    machineBefore
  );
  await assert.rejects(
    fs.access(path.join(root, "genesis/src/line-total.js.md")),
    /ENOENT/u
  );
  await assert.rejects(
    fs.access(path.join(root, ".genesis/ownership/src/line-total.js.md.json")),
    /ENOENT/u
  );
});

test("dependency hashing follows the exact transitive shared-type closure", async (t) => {
  const program = `# Format item

## Uses

- Nothing outside this file.

## Provides

### \`formatItem()\`

#### Parameters

* \`item\`: a [Line item]

#### What it does

It returns the \`name\` field from \`item\`.

#### Returns

The item name.
`;
  const initialTypes = `# Project types

## Uses

- Nothing outside this file.

## Provides

### \`Line item\`

A merchandise line containing an [Item name].

### \`Item name\`

A text value used as a merchandise item name.

### \`Unrelated record\`

An unrelated record containing a [Nested record].

### \`Nested record\`

A nested record containing a text \`value\` field.
`;
  const root = await createGitProject(t, {
    "genesis/src/format-item.js.md": program,
    "genesis/types.md": initialTypes,
    "src/format-item.js": "export function formatItem(item) { return item.name; }\n"
  }, { exports: "./src/format-item.js" });

  const accepted = await synchronizeFile({
    inputPath: "genesis/src/format-item.js.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("The initial no-change synchronization invoked AI.");
    }
  });
  assert.equal(accepted.mode, "NO_CHANGE");

  await fs.writeFile(
    path.join(root, "genesis/types.md"),
    initialTypes.replace(
      "A nested record containing a text `value` field.",
      "A nested record containing text `value` and `label` fields."
    )
  );
  const unrelatedChange = await statusFile({
    inputPath: "genesis/src/format-item.js.md",
    projectRoot: root
  });
  assert.equal(unrelatedChange.reconciled, true);
  assert.equal(unrelatedChange.mode, "NO_CHANGE");

  const unrelatedBatch = await syncChanged({
    projectRoot: root,
    runner: async () => {
      throw new Error("An unrelated nested type change invoked AI.");
    }
  });
  assert.equal(unrelatedBatch.status, "unchanged");
  assert.deepEqual(unrelatedBatch.results.map((entry) => entry.mode), ["NO_CHANGE"]);

  await fs.writeFile(
    path.join(root, "genesis/types.md"),
    (await fs.readFile(path.join(root, "genesis/types.md"), "utf8")).replace(
      "A text value used as a merchandise item name.",
      "A required, non-empty text value used as a merchandise item name."
    )
  );
  const referencedChange = await statusFile({
    inputPath: "genesis/src/format-item.js.md",
    projectRoot: root
  });
  assert.equal(referencedChange.reconciled, false);
  assert.equal(referencedChange.mode, "PROGRAM_TO_IMPLEMENTATION");

  const calls = [];
  const referencedBatch = await syncChanged({
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      calls.push((await readContext(workspaceRoot)).target.programPath);
      return report(mode, "unchanged", "The nested type refinement needs no code change.");
    }
  });
  assert.deepEqual(calls, ["genesis/src/format-item.js.md"]);
  assert.deepEqual(
    referencedBatch.results.map((entry) => entry.mode),
    ["PROGRAM_TO_IMPLEMENTATION"]
  );
});

test("compiler capsule includes only reachable semantic fields, defaults, and stack guidance", async (t) => {
  const programFile = "genesis/edit-book.md";
  const root = await createGitProject(t, {
    [programFile]: `# Edit Book page

## Boundary

\`component\`

## Uses

- Nothing outside this file.

## Provides

### \`EditBookPage\`

The browser opens this page at \`/books/:bookId/edit\`.

It is a [standard editing form](default:form.edit@1) for [Book].
`,
    "genesis/types.md": `# Project types

## Uses

- Nothing outside this file.

## Provides

### \`Book\`

A retained book.

#### Fields

* \`id\` (\`identity\`, \`read-only\`): Stable identity.
* \`title\` (\`editable\`): Required title.

### \`Unrelated record\`

An unrelated retained value.

#### Fields

* \`secret\` (\`read-only\`): Unrelated secret.
`,
    ".genesis/ownership/edit-book.md.json": `${JSON.stringify({
      schemaVersion: 3,
      programFile,
      environment: "browser",
      boundary: "external",
      boundaryEvidence: [{
        kind: "explicit-decision",
        source: "genesis/stack.md",
        reason: "The routed edit page is an externally invoked browser boundary."
      }],
      files: [{ path: "src/EditBook.vue", role: "primary" }]
    }, null, 2)}\n`
  });
  await fs.rm(path.join(root, "genesis/stack.md"));
  await addJskitStack(t, root);
  let capsule;
  const result = await synchronizeFile({
    inputPath: programFile,
    operation: "compile",
    projectRoot: root,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      capsule = await readContext(workspaceRoot);
      assert.match(prompt, /resolved `semanticDefaults`/u);
      assert.match(prompt, /every resolved assertion as a\s+required behavior/u);
      assert.match(prompt, /exact\s+`selectedFields`, resolved `navigation`, and authored `overrides`/u);
      assert.match(prompt, /semantic-default assertion by default\s+id and assertion key/u);
      assert.match(prompt, /cannot add, remove, weaken, or reinterpret canonical default/u);
      return report(mode, "blocked", "Observed the bounded semantic context.");
    }
  });

  assert.equal(result.status, "blocked");
  assert.equal(capsule.capsuleVersion, 9);
  const book = capsule.resolvedReferences.find((reference) => (
    reference.kind === "type" && reference.symbol === "Book"
  ));
  assert.deepEqual(book.fields.map(({ access, generated, identity, name }) => ({
    access,
    generated,
    identity,
    name
  })), [
    { access: "read-only", generated: false, identity: true, name: "id" },
    { access: "editable", generated: false, identity: false, name: "title" }
  ]);
  assert.equal(capsule.resolvedReferences.some((reference) => (
    reference.symbol === "Unrelated record"
  )), false);
  assert.deepEqual(
    capsule.semanticDefaults.references.map(({ id, programPath }) => ({ id, programPath })),
    [{ id: "form.edit@1", programPath: programFile }]
  );
  assert.deepEqual(capsule.semanticDefaults.definitions.map(({ id }) => id), [
    "form.edit@1",
    "presentation.pending@1",
    "presentation.validation@1",
    "presentation.recoverable-error@1"
  ]);
  assert.equal(capsule.semanticDefaults.definitions.every((definition) => (
    definition.semanticHash.startsWith("sha256:")
    && Array.isArray(definition.includeClosure)
    && definition.definition.id === definition.id
  )), true);
  assert.deepEqual(capsule.semanticDefaults.guidance.map(({ id }) => id), [
    "form.edit@1",
    "presentation.pending@1",
    "presentation.validation@1",
    "presentation.recoverable-error@1"
  ]);
  assert.deepEqual(
    capsule.technologyStack.semanticDefaults,
    capsule.semanticDefaults.guidance
  );
  assert.equal(capsule.semanticDefaults.definitions.some(({ id }) => (
    id === "page.list@1"
  )), false);
  assert.equal(capsule.technologyStack.semanticDefaults.some(({ id }) => (
    id === "page.list@1"
  )), false);
  assert.equal(
    JSON.parse(capsule.compilerAssets.semanticDefaultCatalog).catalogVersion,
    capsule.semanticDefaults.catalogVersion
  );
  assert.match(capsule.compilerAssets.semanticDefaultCatalogSchema, /catalogVersion/u);
});

test("syncChanged exact-filters type candidates and includes transitive Program consumers", async (t) => {
  const providerProgram = `# Format item

## Uses

- Nothing outside this file.

## Provides

### \`formatItem()\`

#### Parameters

* \`item\`: a [Line item]

#### What it does

It returns the name from \`item\`.

#### Returns

The item name.
`;
  const consumerProgram = `# Render item

## Uses

- [\`formatItem()\`](@/src/format-item.js.md#formatitem)

## Provides

### \`renderItem()\`

#### Parameters

* \`item\`: the merchandise item to render

#### What it does

It calls \`formatItem()\` with \`item\`.

#### Returns

The rendered item name.
`;
  const types = `# Project types

## Uses

- Nothing outside this file.

## Provides

### \`Line item\`

A merchandise line containing an [Item name].

### \`Item name\`

A text value used as a merchandise item name.
`;
  const root = await createGitProject(t, {
    "genesis/src/format-item.js.md": providerProgram,
    "genesis/src/render-item.js.md": consumerProgram,
    "genesis/types.md": types,
    "src/format-item.js": "export function formatItem(item) { return item.name; }\n",
    "src/render-item.js": [
      "import { formatItem } from './format-item.js';",
      "export function renderItem(item) { return formatItem(item); }",
      ""
    ].join("\n")
  }, {
    exports: {
      "./format-item": "./src/format-item.js",
      "./render-item": "./src/render-item.js"
    }
  });

  for (const inputPath of [
    "genesis/src/format-item.js.md",
    "genesis/src/render-item.js.md"
  ]) {
    const accepted = await synchronizeFile({
      inputPath,
      projectRoot: root,
      runner: async () => {
        throw new Error("Initial checkpointing invoked AI.");
      }
    });
    assert.equal(accepted.mode, "NO_CHANGE");
  }

  await fs.writeFile(
    path.join(root, "genesis/types.md"),
    types.replace(
      "A text value used as a merchandise item name.",
      "A required, non-empty text value used as a merchandise item name."
    )
  );
  const calls = [];
  const result = await syncChanged({
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      calls.push((await readContext(workspaceRoot)).target.programPath);
      return report(mode, "unchanged", "The type refinement needs no code change.");
    }
  });

  assert.deepEqual(calls, [
    "genesis/src/format-item.js.md",
    "genesis/src/render-item.js.md"
  ]);
  assert.deepEqual(
    result.results.map((entry) => [entry.pair.programPath, entry.mode]),
    [
      ["genesis/src/format-item.js.md", "PROGRAM_TO_IMPLEMENTATION"],
      ["genesis/src/render-item.js.md", "PROGRAM_TO_IMPLEMENTATION"]
    ]
  );
});

test("exact dependency changes participate in final mode selection", async (t) => {
  const program = `# Format item

## Uses

- Nothing outside this file.

## Provides

### \`formatItem()\`

#### Parameters

* \`item\`: a [Line item]

#### What it does

It returns the \`name\` field from \`item\`.

#### Returns

The item name.
`;
  const types = `# Project types

## Uses

- Nothing outside this file.

## Provides

### \`Line item\`

A merchandise line containing an [Item name].

### \`Item name\`

A text value used as a merchandise item name.

### \`Unrelated record\`

An unrelated record containing a [Nested record].

### \`Nested record\`

A nested record containing a text \`value\` field.
`;
  const root = await createGitProject(t, {
    "genesis/src/format-item.js.md": program,
    "genesis/types.md": types,
    "src/format-item.js": "export function formatItem(item) { return item.name; }\n"
  }, { exports: "./src/format-item.js" });

  const accepted = await synchronizeFile({
    inputPath: "genesis/src/format-item.js.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("Initial checkpointing invoked AI.");
    }
  });
  assert.equal(accepted.mode, "NO_CHANGE");

  await fs.writeFile(
    path.join(root, "genesis/types.md"),
    types.replace(
      "A nested record containing a text `value` field.",
      "A nested record containing text `value` and `label` fields."
    )
  );
  await fs.writeFile(
    path.join(root, "src/format-item.js"),
    "export function formatItem(item) { const name = item.name; return name; }\n"
  );
  const unrelatedStatus = await statusFile({
    inputPath: "genesis/src/format-item.js.md",
    projectRoot: root
  });
  assert.equal(unrelatedStatus.status, "blocked");
  assert.equal(unrelatedStatus.mode, "BLUEPRINT_UPDATE_REQUIRED");
  assert.equal(unrelatedStatus.detectedMode, "IMPLEMENTATION_TO_PROGRAM");

  const unrelatedCalls = [];
  const unrelatedBatch = await syncChanged({
    projectRoot: root,
    runner: async () => {
      unrelatedCalls.push("called");
      throw new Error("Unaccepted reverse synchronization reached the runner.");
    }
  });
  assert.deepEqual(unrelatedCalls, []);
  assert.deepEqual(
    unrelatedBatch.results.map((entry) => [entry.mode, entry.status]),
    [["IMPLEMENTATION_TO_PROGRAM", "blocked"]]
  );

  await fs.writeFile(
    path.join(root, "genesis/types.md"),
    (await fs.readFile(path.join(root, "genesis/types.md"), "utf8")).replace(
      "A text value used as a merchandise item name.",
      "A required, non-empty text value used as a merchandise item name."
    )
  );
  await fs.writeFile(
    path.join(root, "src/format-item.js"),
    [
      "export function formatItem(item) {",
      "  const { name } = item;",
      "  return name;",
      "}",
      ""
    ].join("\n")
  );
  const relatedStatus = await statusFile({
    inputPath: "genesis/src/format-item.js.md",
    projectRoot: root
  });
  assert.equal(relatedStatus.status, "blocked");
  assert.equal(relatedStatus.mode, "BLUEPRINT_UPDATE_REQUIRED");
  assert.equal(relatedStatus.detectedMode, "RECONCILE_BOTH");

  const relatedCalls = [];
  const relatedBatch = await syncChanged({
    projectRoot: root,
    runner: async () => {
      relatedCalls.push("called");
      throw new Error("Unaccepted reconciliation reached the runner.");
    }
  });
  assert.deepEqual(relatedCalls, []);
  assert.deepEqual(
    relatedBatch.results.map((entry) => [entry.mode, entry.status]),
    [["RECONCILE_BOTH", "blocked"]]
  );

  await fs.writeFile(
    path.join(root, "genesis/src/format-item.js.md"),
    program.replace(
      "It returns the `name` field from `item`.",
      "It returns the required `name` field from `item`."
    )
  );
  await fs.writeFile(
    path.join(root, "genesis/types.md"),
    (await fs.readFile(path.join(root, "genesis/types.md"), "utf8")).replace(
      "A required, non-empty text value used as a merchandise item name.",
      "A trimmed, non-empty text value used as a merchandise item name."
    )
  );
  const programStatus = await statusFile({
    inputPath: "genesis/src/format-item.js.md",
    projectRoot: root
  });
  assert.equal(programStatus.status, "blocked");
  assert.equal(programStatus.mode, "BLUEPRINT_UPDATE_REQUIRED");
  assert.equal(programStatus.detectedMode, "RECONCILE_BOTH");

  const uncheckpointedRoot = await createGitProject(t, {
    "genesis/src/format-item.js.md": program,
    "genesis/types.md": types,
    "src/format-item.js": "export function formatItem(item) { return item.name; }\n"
  }, { exports: "./src/format-item.js" });
  await fs.writeFile(
    path.join(uncheckpointedRoot, "genesis/types.md"),
    types.replace(
      "A text value used as a merchandise item name.",
      "A required text value used as a merchandise item name."
    )
  );
  await fs.writeFile(
    path.join(uncheckpointedRoot, "src/format-item.js"),
    "export function formatItem(item) { const name = item.name; return name; }\n"
  );
  const conservativeCalls = [];
  const conservativeBatch = await syncChanged({
    projectRoot: uncheckpointedRoot,
    runner: async () => {
      conservativeCalls.push("called");
      throw new Error("Unaccepted conservative reconciliation reached the runner.");
    }
  });
  assert.deepEqual(conservativeCalls, []);
  assert.deepEqual(
    conservativeBatch.results.map((entry) => [entry.mode, entry.status]),
    [["RECONCILE_BOTH", "blocked"]]
  );
});

test("NO_CHANGE never checkpoints a pair changed after discovery", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, { exports: "./src/greet.js" });
  let changed = false;

  await assert.rejects(
    synchronizeFile({
      inputPath: "src/greet.js",
      projectRoot: root,
      onEvent: async (event) => {
        if (event.code !== "MODE_SELECTED" || changed) return;
        changed = true;
        await writeFiles(root, {
          "src/greet.js":
            "export function greet(name) { return `Farewell, ${name}.`; }\n"
        });
      },
      runner: async () => {
        throw new Error("A discovered no-change pair invoked its runner.");
      }
    }),
    (error) => error.code === "CONCURRENT_PROJECT_CHANGE"
  );

  assert.equal(changed, true);
  const status = await statusFile({
    inputPath: "src/greet.js",
    projectRoot: root
  });
  assert.equal(status.status, "blocked");
  assert.equal(status.mode, "BLUEPRINT_UPDATE_REQUIRED");
  assert.equal(status.detectedMode, "IMPLEMENTATION_TO_PROGRAM");
});

test("preserves and checkpoints an implementation-only auxiliary refinement", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM,
    "src/greet.js": 'export { greet } from "./greet/format.js";\n',
    "src/greet/format.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, { exports: "./src/greet.js" });
  const blueprint = await acceptFixtureProgramAuthority(
    root,
    "The application greets a named person with the public greeting behavior."
  );
  await writeFiles(root, {
    "src/greet/format.js": "// Tuned after profiling.\nexport function greet(name) { return `Hello, ${name}!`; }\n"
  });
  const assessment = await statusFile({
    inputPath: "src/greet.js",
    projectRoot: root
  });
  assert.equal(assessment.status, "pending");
  assert.equal(assessment.mode, "MACHINE_ASSESSMENT");
  assert.equal(assessment.detectedMode, "IMPLEMENTATION_TO_PROGRAM");
  assert.deepEqual(
    assessment.discovery.find((entry) => entry.code === "CONTEXT_ASSEMBLED")
      .details.allowedPaths,
    ["src/greet.js", "src/greet/format.js"]
  );
  assert.equal(
    assessment.discovery.at(-1).code,
    "BLUEPRINT_PROGRAM_AUTHORITY_RETAINED"
  );
  let observedContext;
  const result = await synchronizeFile({
    inputPath: "src/greet.js",
    projectRoot: root,
    runner: async ({ allowedPaths, mode, prompt, workspaceRoot }) => {
      assert.deepEqual(allowedPaths, ["src/greet.js", "src/greet/format.js"]);
      assert.match(prompt, /ESTABLISHED BLUEPRINT AUTHORITY/u);
      observedContext = await readContext(workspaceRoot);
      return report(mode, "unchanged", "The refinement preserves Program meaning.");
    }
  });
  assert.equal(result.mode, "MACHINE_ASSESSMENT");
  assert.equal(result.detectedMode, "IMPLEMENTATION_TO_PROGRAM");
  assert.equal(observedContext.current.auxiliaryImplementations[0].path, "src/greet/format.js");
  assert.match(observedContext.current.auxiliaryImplementations[0].source, /profiling/u);
  assert.match(await fs.readFile(path.join(root, "src/greet/format.js"), "utf8"), /profiling/u);
  assert.equal(await fs.readFile(path.join(root, programPath), "utf8"), GREETING_PROGRAM);
  assert.equal(await fs.readFile(path.join(root, "genesis/blueprint.md"), "utf8"), blueprint);
  assert.equal((await statusFile({ inputPath: "src/greet.js", projectRoot: root })).reconciled, true);
});

test("repairs a Machine defect from the frozen accepted Program", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM,
    ".genesis/ownership/src/greet.js.md.json": ownershipManifest(
      programPath,
      [{ path: "src/greet.js", role: "primary" }]
    ),
    "src/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, { exports: "./src/greet.js" });
  const blueprint = await acceptFixtureProgramAuthority(
    root,
    "The application greets a named person with Hello before the name and an exclamation mark after it."
  );
  await fs.writeFile(
    path.join(root, "src/greet.js"),
    "export function greet(name) { return `Helo, ${name}!`; }\n"
  );

  const result = await synchronizeFile({
    inputPath: "src/greet.js",
    projectRoot: root,
    runner: async ({ allowedPaths, mode, prompt, workspaceRoot }) => {
      assert.deepEqual(allowedPaths, ["src/greet.js"]);
      assert.match(prompt, /implementation\s+defect/u);
      await writeWorkspace(
        workspaceRoot,
        "src/greet.js",
        "export function greet(name) { return `Hello, ${name}!`; }\n"
      );
      return report(mode, "updated", "Repaired the Machine to realize the accepted Program.");
    }
  });

  assert.equal(result.mode, "MACHINE_ASSESSMENT");
  assert.equal(result.detectedMode, "IMPLEMENTATION_TO_PROGRAM");
  assert.equal(result.status, "updated");
  assert.equal(await fs.readFile(path.join(root, programPath), "utf8"), GREETING_PROGRAM);
  assert.equal(await fs.readFile(path.join(root, "genesis/blueprint.md"), "utf8"), blueprint);
  assert.match(await fs.readFile(path.join(root, "src/greet.js"), "utf8"), /Hello/u);
  assert.equal((await statusFile({ inputPath: "src/greet.js", projectRoot: root })).reconciled, true);
});

test("Machine product meaning cannot rewrite an accepted Program around its Blueprint", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM,
    "src/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, { exports: "./src/greet.js" });
  const blueprint = await acceptFixtureProgramAuthority(
    root,
    "The application greets a named person with Hello before the name and an exclamation mark after it."
  );
  await fs.writeFile(
    path.join(root, "src/greet.js"),
    "export function greet(name) { return `Farewell, ${name}.`; }\n"
  );

  const result = await synchronizeFile({
    inputPath: "src/greet.js",
    projectRoot: root,
    runner: async ({ allowedPaths, mode, prompt }) => {
      assert.deepEqual(allowedPaths, ["src/greet.js"]);
      assert.match(prompt, /BLUEPRINT_UPDATE_REQUIRED/u);
      return {
        ...report(mode, "blocked", "The Machine changes the public greeting."),
        diagnostics: [
          "BLUEPRINT_UPDATE_REQUIRED: the Machine replaces the accepted greeting behavior."
        ]
      };
    }
  });

  assert.equal(result.mode, "MACHINE_ASSESSMENT");
  assert.equal(result.detectedMode, "IMPLEMENTATION_TO_PROGRAM");
  assert.equal(result.status, "blocked");
  assert.deepEqual(result.changedFiles, []);
  assert.equal(result.applied, false);
  assert.match(result.report.diagnostics.join("\n"), /BLUEPRINT_UPDATE_REQUIRED/u);
  assert.equal(await fs.readFile(path.join(root, programPath), "utf8"), GREETING_PROGRAM);
  assert.equal(await fs.readFile(path.join(root, "genesis/blueprint.md"), "utf8"), blueprint);
  assert.match(await fs.readFile(path.join(root, "src/greet.js"), "utf8"), /Farewell/u);
});

test("a direct Program edit is refused when it is not accepted from Blueprint", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM,
    "src/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, { exports: "./src/greet.js" });
  await acceptFixtureProgramAuthority(
    root,
    "The application greets a named person with the accepted public greeting."
  );
  await fs.writeFile(
    path.join(root, programPath),
    GREETING_PROGRAM.replace("Hello, ", "Welcome, ")
  );

  const authorityStatus = await statusFile({
    inputPath: programPath,
    projectRoot: root
  });
  assert.equal(authorityStatus.status, "blocked");
  assert.equal(authorityStatus.mode, "BLUEPRINT_UPDATE_REQUIRED");
  assert.equal(authorityStatus.detectedMode, "PROGRAM_TO_IMPLEMENTATION");
  assert.match(authorityStatus.diagnostics.join("\n"), /BLUEPRINT_UPDATE_REQUIRED/u);

  await assert.rejects(
    synchronizeFile({
      inputPath: programPath,
      operation: "compile",
      projectRoot: root,
      runner: async () => {
        throw new Error("Stale Program authority reached the runner.");
      }
    }),
    (error) => (
      error.code === "BLUEPRINT_UPDATE_REQUIRED"
      && error.details?.programReceipt?.programCurrent === false
      && /genesis program/u.test(error.details?.guidance)
    )
  );
  assert.match(await fs.readFile(path.join(root, "src/greet.js"), "utf8"), /Hello/u);
});

test("accepted Program wins when both Program and Machine changed", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM,
    "src/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, { exports: "./src/greet.js" });
  await acceptFixtureProgramAuthority(
    root,
    "The application greets a named person with Hello before the name."
  );
  await synchronizeFile({
    inputPath: programPath,
    projectRoot: root,
    runner: async () => {
      throw new Error("Initial conformance checkpoint invoked the runner.");
    }
  });

  const acceptedProgram = GREETING_PROGRAM.replace("Hello, ", "Welcome, ");
  const acceptedBlueprint = "# Blueprint\n\nThe application greets a named person with Welcome before the name.\n";
  await writeFiles(root, {
    "genesis/blueprint.md": acceptedBlueprint,
    [programPath]: acceptedProgram,
    "src/greet.js": "export function greet(name) { return `Farewell, ${name}.`; }\n"
  });
  await writeFixtureProgramReceipt(root);

  const forwardStatus = await statusFile({
    inputPath: programPath,
    projectRoot: root
  });
  assert.equal(forwardStatus.mode, "PROGRAM_TO_IMPLEMENTATION");
  assert.equal(forwardStatus.discovery.at(-1).code, "BLUEPRINT_PROGRAM_AUTHORITY_SELECTED");

  const result = await synchronizeFile({
    inputPath: programPath,
    projectRoot: root,
    runner: async ({ allowedPaths, mode, workspaceRoot }) => {
      assert.equal(mode, "PROGRAM_TO_IMPLEMENTATION");
      assert.deepEqual(allowedPaths, ["src/greet.js"]);
      await writeWorkspace(
        workspaceRoot,
        "src/greet.js",
        "export function greet(name) { return `Welcome, ${name}!`; }\n"
      );
      return report(mode);
    }
  });

  assert.equal(result.mode, "PROGRAM_TO_IMPLEMENTATION");
  assert.equal(result.status, "updated");
  assert.equal(await fs.readFile(path.join(root, programPath), "utf8"), acceptedProgram);
  assert.equal(await fs.readFile(path.join(root, "genesis/blueprint.md"), "utf8"), acceptedBlueprint);
  assert.match(await fs.readFile(path.join(root, "src/greet.js"), "utf8"), /Welcome/u);
});

test("updates and checkpoints a fixed-path owned auxiliary", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const fixedAuxiliary = "vite.shared.mjs";
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM,
    ".genesis/ownership/src/greet.js.md.json": ownershipManifest(
      programPath,
      [
        { path: "src/greet.js", role: "primary" },
        { path: fixedAuxiliary, role: "auxiliary" }
      ]
    ),
    "src/greet.js": 'export { greet } from "../vite.shared.mjs";\n',
    [fixedAuxiliary]:
      "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, { exports: "./src/greet.js" });
  await writeFiles(root, {
    [programPath]: GREETING_PROGRAM.replace(
      "It places `Hello, ` before `name` and `!` after it.",
      "It places `Welcome, ` before `name` and `!` after it."
    )
  });

  let observedContext;
  const result = await synchronizeFile({
    inputPath: programPath,
    operation: "compile",
    projectRoot: root,
    runner: async ({ allowedPaths, mode, workspaceRoot }) => {
      observedContext = await readContext(workspaceRoot);
      assert.equal(allowedPaths.includes(fixedAuxiliary), true);
      await writeWorkspace(
        workspaceRoot,
        fixedAuxiliary,
        "export function greet(name) { return `Welcome, ${name}!`; }\n"
      );
      return report(mode);
    }
  });

  assert.equal(result.mode, "PROGRAM_TO_IMPLEMENTATION");
  assert.equal(result.changedFiles.includes(fixedAuxiliary), true);
  assert.deepEqual(
    observedContext.current.auxiliaryImplementations.map(({ path: file }) => file),
    [fixedAuxiliary]
  );
  assert.match(
    await fs.readFile(path.join(root, fixedAuxiliary), "utf8"),
    /Welcome/u
  );
  assert.equal(
    (await statusFile({ inputPath: "src/greet.js", projectRoot: root })).reconciled,
    true
  );
});

test("retries a structurally rejected candidate with the complete diagnostic", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM
  }, { exports: "./src/greet.js" });
  let attempts = 0;
  let firstWorkspace;
  const result = await synchronizeFile({
    inputPath: "genesis/src/greet.js.md",
    projectRoot: root,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      attempts += 1;
      if (attempts === 1) {
        firstWorkspace = workspaceRoot;
      }
      if (attempts === 2) {
        assert.equal(workspaceRoot, firstWorkspace);
        assert.match(
          await fs.readFile(path.join(workspaceRoot, "src/greet.js"), "utf8"),
          /farewell/u
        );
        assert.match(prompt, /PAIR_SURFACE_MISMATCH/u);
        assert.match(prompt, /Program provides greet\(\)/u);
        assert.match(prompt, /Repair that candidate in place/u);
        assert.match(prompt, /Re-audit the complete Program/u);
        assert.match(prompt, /(?:TRUSTED CURRENT CANDIDATE INVENTORY|Current candidate inventory)/iu);
        assert.match(prompt, /"path": "src\/greet\.js"/u);
        assert.match(prompt, /"bytes": 48/u);
        assert.match(prompt, /"mode": 420/u);
        assert.match(prompt, /"(?:contentHash|sourceHash)": "sha256:[a-f0-9]{64}"/u);
        assert.doesNotMatch(prompt, /export function farewell/u);
      }
      await writeWorkspace(
        workspaceRoot,
        "src/greet.js",
        attempts === 1
          ? "export function farewell(name) { return name; }\n"
          : "export function greet(name) { return `Hello, ${name}!`; }\n"
      );
      return report(mode);
    }
  });
  assert.equal(attempts, 2);
  assert.equal(result.status, "updated");
});

test("a transport interruption clears prior validator feedback and never journals host details", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM
  }, { exports: "./src/greet.js" });
  let calls = 0;
  await assert.rejects(synchronizeFile({
    inputPath: programPath,
    operation: "compile",
    projectRoot: root,
    runner: async ({ mode, onEvent, prompt, workspaceRoot }) => {
      calls += 1;
      if (calls === 1) {
        await writeWorkspace(
          workspaceRoot,
          "src/greet.js",
          "export function farewell(name) { return name; }\n"
        );
        return report(mode);
      }
      assert.match(prompt, /PAIR_SURFACE_MISMATCH/u);
      await onEvent({
        type: "genesis.codex.progress",
        code: "CODEX_THREAD_STARTED",
        message: "Compiler session started.",
        details: { threadId: "compiler-transport-session" }
      });
      const error = new Error("model transport failed");
      error.code = "CODEX_EXEC_FAILED";
      error.details = {
        sessionId: "compiler-transport-session",
        command: "/host/private/codex",
        args: ["--token", "COMPILER_TRANSPORT_SECRET"],
        stdout: "COMPILER_STDOUT_SECRET",
        stderr: "COMPILER_STDERR_SECRET"
      };
      throw error;
    }
  }), (error) => (
    error.code === "CODEX_EXEC_FAILED"
    && error.details.sessionId === "compiler-transport-session"
  ));
  assert.equal(calls, 2);

  const synchronizationRoot = path.join(root, ".git/genesis/synchronization");
  const identities = await fs.readdir(synchronizationRoot);
  assert.equal(identities.length, 1);
  const journalSource = await fs.readFile(
    path.join(synchronizationRoot, identities[0], "synchronization.json"),
    "utf8"
  );
  const journal = JSON.parse(journalSource);
  assert.equal(journal.diagnosticReplayVersion, 1);
  assert.deepEqual(journal.diagnostics, []);
  for (const secret of [
    "COMPILER_TRANSPORT_SECRET",
    "COMPILER_STDOUT_SECRET",
    "COMPILER_STDERR_SECRET",
    "/host/private/codex"
  ]) assert.equal(journalSource.includes(secret), false);

  const resumed = await synchronizeFile({
    inputPath: programPath,
    operation: "compile",
    projectRoot: root,
    runner: async ({ mode, prompt, sessionId, workspaceRoot }) => {
      assert.equal(sessionId, "compiler-transport-session");
      assert.doesNotMatch(prompt, /PAIR_SURFACE_MISMATCH/u);
      assert.doesNotMatch(prompt, /COMPILER_(?:TRANSPORT|STDOUT|STDERR)_SECRET/u);
      assert.match(
        await fs.readFile(path.join(workspaceRoot, "src/greet.js"), "utf8"),
        /farewell/u
      );
      await writeWorkspace(
        workspaceRoot,
        "src/greet.js",
        "export function greet(name) { return `Hello, ${name}!`; }\n"
      );
      return report(mode);
    }
  });
  assert.equal(resumed.status, "updated");
});

test("keeps complete large synchronization state in the workspace sidecar", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const sentinel = `LARGE-CURRENT-SOURCE-${"x".repeat(600_000)}`;
  const implementation = [
    "export function greet(name) { return `Hello, ${name}!`; }",
    `/* ${sentinel} */`,
    ""
  ].join("\n");
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM,
    "src/greet.js": implementation
  }, { exports: "./src/greet.js" });
  await writeFiles(root, {
    [programPath]: GREETING_PROGRAM.replace(
      "Produces a personalized greeting.",
      "Creates a personalized greeting."
    )
  });

  const result = await synchronizeFile({
    inputPath: programPath,
    operation: "compile",
    projectRoot: root,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      assert.equal(mode, "PROGRAM_TO_IMPLEMENTATION");
      assert.equal(prompt.includes(sentinel), false);
      assert.equal(prompt.length < 250_000, true);
      assert.match(prompt, /BEGIN TRUSTED GENESIS CAPSULE ROUTING MANIFEST/u);
      assert.match(prompt, /"bytes": 6000\d\d/u);
      assert.match(
        prompt,
        /Do not inspect a parent or sibling directory, unrelated checkout/u
      );
      assert.match(
        prompt,
        /Do not borrow documentation from\s+another project's `node_modules`/u
      );
      const context = await readContext(workspaceRoot);
      assert.equal(context.previous.implementation.includes(sentinel), true);
      assert.equal(context.current.implementation.includes(sentinel), true);
      return report(mode, "unchanged");
    }
  });

  assert.equal(result.status, "unchanged");
  assert.equal(
    await fs.readFile(path.join(root, "src/greet.js"), "utf8"),
    implementation
  );
});

test("retries a candidate whose private named import cannot link", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM
  }, { exports: "./src/greet.js" });
  let attempts = 0;
  let firstWorkspace;
  const result = await synchronizeFile({
    inputPath: "genesis/src/greet.js.md",
    projectRoot: root,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      attempts += 1;
      firstWorkspace ||= workspaceRoot;
      assert.equal(workspaceRoot, firstWorkspace);
      await writeWorkspace(
        workspaceRoot,
        "src/greet.js",
        'export { greet } from "./greet/format.js";\n'
      );
      await writeWorkspace(
        workspaceRoot,
        "src/greet/helpers.js",
        "export const available = true;\n"
      );
      await writeWorkspace(
        workspaceRoot,
        "src/greet/format.js",
        attempts === 1
          ? 'import { missing } from "./helpers.js";\nexport function greet(name) { void missing; return `Hello, ${name}!`; }\n'
          : 'import { available } from "./helpers.js";\nexport function greet(name) { void available; return `Hello, ${name}!`; }\n'
      );
      if (attempts === 2) {
        assert.match(prompt, /missing/u);
        assert.match(prompt, /src\/greet\/format\.js/u);
        assert.match(prompt, /export/u);
        assert.match(prompt, /src\/greet\/helpers\.js/u);
        assert.match(prompt, /Repair that candidate in place/u);
      }
      return report(mode);
    }
  });
  assert.equal(attempts, 2);
  assert.equal(result.status, "updated");
  assert.equal((await statusFile({ inputPath: "src/greet.js", projectRoot: root })).reconciled, true);
});

test("NO_CHANGE follows a project provider's forwarded public export", async (t) => {
  const welcomeProgram = `# Welcome

Produces a welcome message through the public greeting module.

## Uses

- [\`greet()\`](@/src/greet.js.md#greet)

## Provides

### \`welcome()\`

#### Parameters

* \`name\`: the recipient name as text

#### What it does

It calls \`greet()\` with \`name\`.

#### Returns

The text returned by \`greet()\`.
`;
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "genesis/src/welcome.js.md": welcomeProgram,
    "src/greet.js": 'export { greet } from "./greet/format.js";\n',
    "src/greet/format.js":
      'export function greet(name) { return `Hello, ${name}!`; }\n',
    "src/welcome.js":
      'import { greet } from "./greet.js";\nexport function welcome(name) { return greet(name); }\n'
  }, {
    exports: {
      "./greet": "./src/greet.js",
      "./welcome": "./src/welcome.js"
    }
  });
  const result = await synchronizeFile({
    inputPath: "genesis/src/welcome.js.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("NO_CHANGE must not invoke a runner.");
    }
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(result.status, "unchanged");
  const module = await import(`${pathToFileURL(path.join(root, "src/welcome.js")).href}?v=${Date.now()}`);
  assert.equal(module.welcome("Ada"), "Hello, Ada!");
});

test("NO_CHANGE permits a reviewed public re-export from another Program module", async (t) => {
  const forwardedProgram = GREETING_PROGRAM
    .replace("# Greeting", "# Forwarded greeting")
    .replace(
      "- Nothing outside this file.",
      "- [`greet()`](@/src/greet.js.md#greet)"
    );
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "genesis/src/index.js.md": forwardedProgram,
    ".genesis/ownership/src/greet.js.md.json": ownershipManifest(
      "genesis/src/greet.js.md",
      [
        { path: "src/greet.js", role: "primary" },
        { path: "src/greet/format.js", role: "auxiliary" }
      ],
      "external"
    ),
    ".genesis/ownership/src/index.js.md.json": ownershipManifest(
      "genesis/src/index.js.md",
      [{ path: "src/index.js", role: "primary" }],
      "external"
    ),
    "src/greet.js": 'export { greet } from "./greet/format.js";\n',
    "src/greet/format.js":
      'export function greet(name) { return `Hello, ${name}!`; }\n',
    "src/index.js": 'export { greet } from "./greet.js";\n'
  }, {
    exports: {
      ".": "./src/index.js",
      "./greet": "./src/greet.js"
    }
  });

  const result = await synchronizeFile({
    inputPath: "genesis/src/index.js.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("A valid public forwarding export must not invoke a runner.");
    }
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(result.status, "unchanged");
});

test("NO_CHANGE resolves a forwarded export through neutral realizations", async (t) => {
  const stack = `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Execution environments

### \`project\`

- Kind: \`server\`.

## Environment

- No environment variables were supplied.

## Decided

- Keep the fixture dependency-free.
`;
  const greetingProgram = GREETING_PROGRAM.replace(
    "\n## Uses",
    "\n## Boundary\n\n`library`\n\n## Uses"
  );
  const forwardedProgram = greetingProgram
    .replace("# Greeting", "# Forwarded greeting")
    .replace(
      "- Nothing outside this file.",
      "- [`greet()`](@/greeting.md#greet)"
    );
  const evidence = [{
    kind: "explicit-decision",
    source: "genesis/stack.md",
    reason: "The fixture exposes this library boundary."
  }];
  const realization = (programFile, primary) => `${JSON.stringify({
    schemaVersion: 3,
    programFile,
    environment: "project",
    boundary: "external",
    boundaryEvidence: evidence,
    files: [{ path: primary, role: "primary" }]
  }, null, 2)}\n`;
  const root = await createGitProject(t, {
    "genesis/stack.md": stack,
    "genesis/greeting.md": greetingProgram,
    "genesis/greeting-package.md": forwardedProgram,
    ".genesis/ownership/greeting.md.json":
      realization("genesis/greeting.md", "src/greet.js"),
    ".genesis/ownership/greeting-package.md.json":
      realization("genesis/greeting-package.md", "src/index.js"),
    "src/greet.js":
      "export function greet(name) { return `Hello, ${name}!`; }\n",
    "src/index.js": "export { greet } from './greet.js';\n"
  }, {
    exports: {
      ".": "./src/index.js",
      "./greeting": "./src/greet.js"
    }
  });

  const result = await synchronizeFile({
    inputPath: "genesis/greeting-package.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("A neutral forwarding export must not invoke a runner.");
    }
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(result.status, "unchanged");
});

test("NO_CHANGE accepts an exact declarative binding to an owned provider auxiliary", async (t) => {
  const descriptorProgram = `# Greeting descriptor

Describes the greeting provider loaded by the runtime.

## Uses

- [\`greet()\`](@/src/greet.js.md#greet)

## Provides

### \`default\`

A descriptor that loads \`greet()\` from the greeting module.
`;
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "genesis/package.descriptor.mjs.md": descriptorProgram,
    ".genesis/ownership/src/greet.js.md.json": ownershipManifest(
      "genesis/src/greet.js.md",
      [
        { path: "src/greet.js", role: "primary" },
        { path: "src/greet/format.js", role: "auxiliary" }
      ],
      "external"
    ),
    ".genesis/ownership/package.descriptor.mjs.md.json": ownershipManifest(
      "genesis/package.descriptor.mjs.md",
      [{ path: "package.descriptor.mjs", role: "primary" }],
      "external"
    ),
    "src/greet.js": 'export { greet } from "./greet/format.js";\n',
    "src/greet/format.js":
      'export function greet(name) { return `Hello, ${name}!`; }\n',
    "package.descriptor.mjs":
      'export default { entrypoint: "src/greet/format.js", export: "greet" };\n'
  });

  const result = await synchronizeFile({
    inputPath: "genesis/package.descriptor.mjs.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("A valid declarative binding must not invoke a runner.");
    }
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(result.status, "unchanged");
});

test("NO_CHANGE accepts a plugin binding through an exact package export subpath", async (t) => {
  const resourceProgram = `# Books resource

## Boundary

\`library\`

## Uses

- Nothing outside this file.

## Provides

### \`resource\`

The shared Books resource contract.
`;
  const descriptorProgram = `# Books package

## Boundary

\`plugin\`

## Uses

- [\`resource\`](@/packages/books/src/shared/index.js.md#resource)

## Provides

### \`default\`

The runtime plugin reports \`resource\` through the package's \`./shared\`
surface.
`;
  const root = await createGitProject(t, {
    "genesis/packages/books/src/shared/index.js.md": resourceProgram,
    "genesis/packages/books/package.descriptor.mjs.md": descriptorProgram,
    ".genesis/ownership/packages/books/src/shared/index.js.md.json": ownershipManifest(
      "genesis/packages/books/src/shared/index.js.md",
      [
        { path: "packages/books/src/shared/index.js", role: "primary" },
        { path: "packages/books/src/shared/bookResource.js", role: "auxiliary" }
      ],
      "external"
    ),
    ".genesis/ownership/packages/books/package.descriptor.mjs.md.json": ownershipManifest(
      "genesis/packages/books/package.descriptor.mjs.md",
      [{ path: "packages/books/package.descriptor.mjs", role: "primary" }],
      "external"
    ),
    "packages/books/package.json": `${JSON.stringify({
      name: "@local/books",
      private: true,
      type: "module",
      exports: { "./shared": "./src/shared/index.js" }
    }, null, 2)}\n`,
    "packages/books/src/shared/index.js":
      'export { resource } from "./bookResource.js";\n',
    "packages/books/src/shared/bookResource.js":
      'const resource = Object.freeze({ namespace: "books" });\nexport { resource };\n',
    "packages/books/package.descriptor.mjs":
      'export default { apiSummary: { surfaces: [{ subpath: "./shared" }] } };\n'
  });

  const result = await synchronizeFile({
    inputPath: "genesis/packages/books/package.descriptor.mjs.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("An exact package-export binding must not invoke a runner.");
    }
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(result.status, "unchanged");
});

test("NO_CHANGE accepts a plugin entrypoint binding to an externally bound service operation", async (t) => {
  const serviceProgram = `# Books service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`listBooks()\`

#### Parameters

No parameters.

#### What it does

It exposes action \`crud.books.list\` and lists the available books.

#### Returns

The available books.
`;
  const descriptorProgram = `# Books package

## Boundary

\`plugin\`

## Uses

- [\`listBooks()\`](@/packages/books/src/server/BooksProvider.js.md#listbooks)

## Provides

### \`default\`

The runtime plugin loads the Books provider and thereby registers
\`listBooks()\`.
`;
  const root = await createGitProject(t, {
    "genesis/packages/books/src/server/BooksProvider.js.md": serviceProgram,
    "genesis/packages/books/package.descriptor.mjs.md": descriptorProgram,
    ".genesis/ownership/packages/books/src/server/BooksProvider.js.md.json": ownershipManifest(
      "genesis/packages/books/src/server/BooksProvider.js.md",
      [
        { path: "packages/books/src/server/BooksProvider.js", role: "primary" },
        { path: "packages/books/src/server/actions.js", role: "auxiliary" }
      ],
      "external"
    ),
    ".genesis/ownership/packages/books/package.descriptor.mjs.md.json": ownershipManifest(
      "genesis/packages/books/package.descriptor.mjs.md",
      [{ path: "packages/books/package.descriptor.mjs", role: "primary" }],
      "external"
    ),
    "packages/books/src/server/BooksProvider.js":
      "export class BooksProvider {}\n",
    "packages/books/src/server/actions.js":
      'const action = "crud.books.list";\nexport { action };\n',
    "packages/books/package.descriptor.mjs":
      'export default { runtime: { server: { providers: [{ entrypoint: "src/server/BooksProvider.js", export: "BooksProvider" }] } } };\n'
  });

  const result = await synchronizeFile({
    inputPath: "genesis/packages/books/package.descriptor.mjs.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("An exact service entrypoint binding must not invoke a runner.");
    }
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(result.status, "unchanged");
});

test("NO_CHANGE recognizes an HTTP interaction with an owned server command", async (t) => {
  const serverProgram = `# Server

Runs the public HTTP service.

## Uses

- Nothing outside this file.

## Provides

### \`server\`

#### Parameters

No parameters.

#### What it does

It serves \`GET /api/health\` with the current service status.

#### Returns

No direct value.
`;
  const pageProgram = `# Home page

Shows the service status.

## Uses

- [\`server\`](@/bin/server.js.md#server)

## Provides

### \`HomePage\`

When presented, the component sends \`GET\` to the \`server\` endpoint
\`/api/health\` and displays the returned status.
`;
  const root = await createGitProject(t, {
    "genesis/bin/server.js.md": serverProgram,
    "genesis/src/HomePage.vue.md": pageProgram,
    ".genesis/ownership/bin/server.js.md.json": ownershipManifest(
      "genesis/bin/server.js.md",
      [{ path: "bin/server.js", role: "primary" }],
      "external"
    ),
    ".genesis/ownership/src/HomePage.vue.md.json": ownershipManifest(
      "genesis/src/HomePage.vue.md",
      [{ path: "src/HomePage.vue", role: "primary" }],
      "external"
    ),
    "bin/server.js": "#!/usr/bin/env node\n",
    "src/HomePage.vue":
      '<script setup>fetch("/api/health");</script>\\n<template><main>Home</main></template>\\n'
  });

  const result = await synchronizeFile({
    inputPath: "genesis/src/HomePage.vue.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("A declared HTTP interaction must not invoke a runner.");
    }
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(result.status, "unchanged");
});

test("recognizes a reviewed HTTP resource assembled by framework path parts", async (t) => {
  const stack = `# Stack

## Provided

- Run a browser client backed by a server.

## Execution environments

### \`browser\`

- Kind: \`browser\`.
- May use: \`server\` via \`transport\`.

### \`server\`

- Kind: \`server\`.

## Environment

- No environment variables were supplied.

## Decided

- The framework owns the shared API prefix.
`;
  const serviceProgram = `# Greeting service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`saveGreeting()\`

#### Parameters

* \`recordId\`: the greeting identifier

#### What it does

It saves the selected greeting.

#### Returns

The saved greeting.
`;
  const pageProgram = `# Greeting page

## Boundary

\`component\`

## Uses

- [\`saveGreeting()\`](@/greeting-service.md#savegreeting)

## Provides

### \`GreetingPage\`

The page saves a greeting through \`saveGreeting()\` when its form is submitted.
`;
  const evidence = (kind) => [{
    kind,
    source: "/api/greeting/:recordId/notes",
    symbols: ["saveGreeting"],
    reason: "The fixture realizes the reviewed greeting transport."
  }];
  const realization = (
    programFile,
    environment,
    primary,
    boundaryEvidence,
    publicSurfaces
  ) => (
    `${JSON.stringify({
      schemaVersion: 4,
      programFile,
      environment,
      boundary: "external",
      boundaryEvidence,
      publicSurfaces,
      files: [{ path: primary, role: "primary" }]
    }, null, 2)}\n`
  );
  const serviceSurfaces = [{
    kind: "http",
    identity: "POST /api/greeting/:recordId/notes",
    provideIds: ["@/greeting-service.md#savegreeting"]
  }];
  const pageSurfaces = [{
    kind: "browser",
    identity: "/greeting/:recordId",
    provideIds: ["@/greeting-page.md#greetingpage"]
  }];
  const root = await createGitProject(t, {
    "genesis/stack.md": stack,
    "genesis/greeting-service.md": serviceProgram,
    "genesis/greeting-page.md": pageProgram,
    ".genesis/ownership/greeting-service.md.json": realization(
      "genesis/greeting-service.md",
      "server",
      "server/greeting.js",
      evidence("transport-server"),
      serviceSurfaces
    ),
    ".genesis/ownership/greeting-page.md.json": realization(
      "genesis/greeting-page.md",
      "browser",
      "src/greeting.vue",
      evidence("transport-client"),
      pageSurfaces
    ),
    "server/greeting.js": [
      "const routeSuffix = '/notes';",
      "const method = 'POST';",
      "const actionId = 'greeting.records.save';",
      "export class GreetingProvider {}",
      "void routeSuffix; void method; void actionId;",
      ""
    ].join("\n"),
    "src/greeting.vue": [
      "<script setup>",
      "const method = 'POST';",
      "const endpoint = '/notes';",
      "void method; void endpoint;",
      "</script>",
      "<template><form>Greeting</form></template>",
      ""
    ].join("\n")
  });

  const result = await synchronizeFile({
    inputPath: "genesis/greeting-page.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("A composed reviewed transport must not invoke a runner.");
    }
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(result.status, "unchanged");

  const missingMethodRoot = await createGitProject(t, {
    "genesis/stack.md": stack,
    "genesis/greeting-service.md": serviceProgram,
    "genesis/greeting-page.md": pageProgram,
    ".genesis/ownership/greeting-service.md.json": realization(
      "genesis/greeting-service.md",
      "server",
      "server/greeting.js",
      evidence("transport-server"),
      serviceSurfaces
    ),
    ".genesis/ownership/greeting-page.md.json": realization(
      "genesis/greeting-page.md",
      "browser",
      "src/greeting.vue",
      evidence("transport-client"),
      pageSurfaces
    ),
    "server/greeting.js": [
      "const routeSuffix = '/notes';",
      "const actionId = 'greeting.records.save';",
      "export class GreetingProvider {}",
      "void routeSuffix; void actionId;",
      ""
    ].join("\n"),
    "src/greeting.vue": [
      "<script setup>",
      "const endpoint = '/notes';",
      "void endpoint;",
      "</script>",
      "<template><form>Greeting</form></template>",
      ""
    ].join("\n")
  });
  await assert.rejects(
    synchronizeFile({
      inputPath: "genesis/greeting-page.md",
      projectRoot: missingMethodRoot,
      runner: async () => {
        throw new Error("A missing HTTP method must fail mechanically.");
      }
    }),
    (error) => (
      error.code === "TRANSPORT_BINDING_MISSING"
      && error.details.resource === "POST /api/greeting/:recordId/notes"
      && error.details.consumerFile === "src/greeting.vue"
      && error.details.providerFile === null
    )
  );
});

test("a neutral browser candidate receives realized server transport context", async (t) => {
  const stack = `# Stack

## Provided

- Run a browser page backed by a server health capability.

## Execution environments

### \`browser\`

- Kind: \`browser\`.
- May use: \`server\` via \`transport\`.

### \`server\`

- Kind: \`server\`.

## Environment

- No environment variables were supplied.

## Decided

- Use the reviewed HTTP transport boundary.
`;
  const serviceProgram = `# Health service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`createServer()\`

#### Parameters

No parameters.

#### What it does

It serves \`GET /api/health\` with the current service health.

#### Returns

The application server.
`;
  const pageProgram = (refresh = false) => `# Home page

## Boundary

\`component\`

## Uses

- [\`serverHealth\`](@/health-service.md#createserver)

## Provides

### \`HomePage\`

The page requests \`GET /api/health\` through \`serverHealth\`, displays the
returned status${refresh ? ", and offers `Refresh health` to repeat the request" : ""}.
`;
  const realization = ({
    programFile,
    environment,
    files,
    boundaryEvidence
  }) => `${JSON.stringify({
    schemaVersion: 3,
    programFile,
    environment,
    boundary: "external",
    boundaryEvidence,
    files
  }, null, 2)}\n`;
  const root = await createGitProject(t, {
    "genesis/stack.md": stack,
    "genesis/health-service.md": serviceProgram,
    "genesis/home-page.md": pageProgram(),
    ".genesis/ownership/health-service.md.json": realization({
      programFile: "genesis/health-service.md",
      environment: "server",
      files: [{ path: "server.js", role: "primary" }],
      boundaryEvidence: [{
        kind: "transport-server",
        source: "/api/health",
        symbols: ["createServer()"],
        reason: "The server realization exposes the reviewed health resource."
      }]
    }),
    ".genesis/ownership/home-page.md.json": realization({
      programFile: "genesis/home-page.md",
      environment: "browser",
      files: [{ path: "src/pages/home.vue", role: "primary" }],
      boundaryEvidence: [{
        kind: "transport-client",
        source: "/api/health",
        symbols: ["serverHealth"],
        reason: "The browser realization requests the reviewed health resource."
      }]
    }),
    "server.js":
      'export function createServer() { return "/api/health"; }\n',
    "src/pages/home.vue":
      '<script setup>fetch("/api/health");</script>\n<template><main>Health</main></template>\n'
  });
  await fs.writeFile(
    path.join(root, "genesis/home-page.md"),
    pageProgram(true)
  );
  let observedContext;

  const result = await synchronizeFile({
    inputPath: "genesis/home-page.md",
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      assert.equal(mode, "PROGRAM_TO_IMPLEMENTATION");
      observedContext = await readContext(workspaceRoot);
      await fs.access(path.join(
        workspaceRoot,
        ".genesis/ownership/health-service.md.json"
      ));
      await fs.access(path.join(workspaceRoot, "server.js"));
      await writeWorkspace(
        workspaceRoot,
        "src/pages/home.vue",
        [
          "<script setup>",
          'function serverHealth() { return fetch("/api/health"); }',
          "serverHealth();",
          "</script>",
          "<template><main>Health <button>Refresh health</button></main></template>",
          ""
        ].join("\n")
      );
      return report(mode);
    }
  });

  assert.equal(result.status, "updated");
  assert.equal(
    observedContext.resolvedReferences.find(
      (reference) => reference.symbol === "serverHealth"
    ).targetFile,
    "server.js"
  );
});

test("NO_CHANGE recognizes same-environment navigation through reviewed route evidence", async (t) => {
  const stack = `# Stack

## Provided

- Run a browser application.

## Execution environments

### \`browser\`

- Kind: \`browser\`.

## Environment

- No environment variables were supplied.

## Decided

- Use file-based browser routing.
`;
  const settingsProgram = `# General settings

## Boundary

\`component\`

## Uses

- Nothing outside this file.

## Provides

### \`GeneralSettingsPage\`

An externally routed settings page at \`/home/settings/general\`.
`;
  const homeProgram = `# Home overview

## Boundary

\`component\`

## Uses

- [\`GeneralSettingsPage\`](@/general-settings.md#generalsettingspage)

## Provides

### \`HomeOverviewPage\`

The page provides a Settings control that navigates to the
\`GeneralSettingsPage\` at \`/home/settings/general\`.
`;
  const routeEvidence = [{
    kind: "route",
    source: "vite.config.mjs",
    resource: "/home/settings/general",
    symbols: ["GeneralSettingsPage"],
    reason: "The inspected file-router convention exposes the settings page at this route."
  }];
  const root = await createGitProject(t, {
    "genesis/stack.md": stack,
    "genesis/general-settings.md": settingsProgram,
    "genesis/home-overview.md": homeProgram,
    ".genesis/ownership/general-settings.md.json": `${JSON.stringify({
      schemaVersion: 3,
      programFile: "genesis/general-settings.md",
      environment: "browser",
      boundary: "external",
      boundaryEvidence: routeEvidence,
      files: [{
        path: "src/pages/home/settings/general/index.vue",
        role: "primary"
      }]
    }, null, 2)}\n`,
    ".genesis/ownership/home-overview.md.json": `${JSON.stringify({
      schemaVersion: 3,
      programFile: "genesis/home-overview.md",
      environment: "browser",
      boundary: "external",
      boundaryEvidence: [{
        kind: "route",
        source: "vite.config.mjs",
        resource: "/home",
        symbols: ["HomeOverviewPage"],
        reason: "The inspected file-router convention exposes the overview at this route."
      }],
      files: [{
        path: "src/pages/home/index.vue",
        role: "primary"
      }]
    }, null, 2)}\n`,
    "src/pages/home/settings/general/index.vue":
      "<template><main>General settings</main></template>\n",
    "src/pages/home/index.vue":
      "<template><RouterLink to=\"/home/settings/general\">Settings</RouterLink></template>\n",
    "vite.config.mjs": "export default {};\n"
  });

  const result = await synchronizeStructuralRouteFixture({
    inputPath: "genesis/home-overview.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("A valid reviewed route binding must not invoke a runner.");
    }
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(result.status, "unchanged");
});

test("route binding treats human and router parameter names as the same shape", async (t) => {
  const stack = `# Stack

## Provided

- Run a browser application.

## Execution environments

### \`browser\`

- Kind: \`browser\`.

## Environment

- No environment variables were supplied.

## Decided

- Use file-based browser routing.
`;
  const detailProgram = `# Book detail

## Boundary

\`component\`

## Uses

- Nothing outside this file.

## Provides

### \`BookDetailPage\`

The browser presents a selected book at \`/books/:bookId\`.
`;
  const createProgram = `# Book creation

## Boundary

\`component\`

## Uses

- [\`BookDetailPage\`](@/book-detail.md#bookdetailpage)

## Provides

### \`BookCreatePage\`

After creating a book, the page navigates to \`BookDetailPage\` at
\`/books/<created id>\`.
`;
  const realization = (programFile, primary, boundaryEvidence) => (
    `${JSON.stringify({
      schemaVersion: 3,
      programFile,
      environment: "browser",
      boundary: "external",
      boundaryEvidence,
      files: [{ path: primary, role: "primary" }]
    }, null, 2)}\n`
  );
  const root = await createGitProject(t, {
    "genesis/stack.md": stack,
    "genesis/book-detail.md": detailProgram,
    "genesis/book-create.md": createProgram,
    ".genesis/ownership/book-detail.md.json": realization(
      "genesis/book-detail.md",
      "src/pages/books/[bookId].vue",
      [{
        kind: "route",
        source: "src/router.js",
        resource: "/books/:bookId",
        symbols: ["BookDetailPage"],
        reason: "The file router exposes the selected book route."
      }]
    ),
    ".genesis/ownership/book-create.md.json": realization(
      "genesis/book-create.md",
      "src/pages/books/new.vue",
      [{
        kind: "route",
        source: "src/router.js",
        resource: "/books/new",
        symbols: ["BookCreatePage"],
        reason: "The file router exposes the create route."
      }]
    ),
    "src/pages/books/[bookId].vue":
      "<template><main>Book detail</main></template>\n",
    "src/pages/books/new.vue":
      "<template><RouterLink to=\"../:bookId\">Created book</RouterLink></template>\n",
    "src/router.js": "export const routes = ['/books/:bookId', '/books/new'];\n"
  });

  const result = await synchronizeStructuralRouteFixture({
    inputPath: "genesis/book-create.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("Equivalent route placeholders must not invoke a runner.");
    }
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(result.status, "unchanged");
});

test("NO_CHANGE recognizes nested file routes through matching host evidence", async (t) => {
  const stack = `# Stack

## Provided

- Run a browser application.

## Execution environments

### \`browser\`

- Kind: \`browser\`.

## Environment

- No environment variables were supplied.

## Decided

- Use file-based browser routing.
`;
  const root = await createGitProject(t, {
    "genesis/stack.md": stack,
    "genesis/home-page.md": `# Home page

## Boundary

\`component\`

## Uses

- Nothing outside this file.

## Provides

### \`HomePage\`

The page is served at the public route \`/home\`.
`,
    "genesis/home-route-host.md": `# Home route host

## Boundary

\`component\`

## Uses

- [\`HomePage\`](@/home-page.md#homepage)

## Provides

### \`HomeRouteHost\`

The host is served at \`/home\` and displays \`HomePage\` through its nested
route outlet.
`,
    ".genesis/ownership/home-page.md.json": `${JSON.stringify({
      schemaVersion: 3,
      programFile: "genesis/home-page.md",
      environment: "browser",
      boundary: "external",
      boundaryEvidence: [{
        kind: "route",
        source: "src/typed-router.d.ts",
        resource: "/home",
        symbols: ["HomePage"],
        reason: "The generated route table exposes the nested home page."
      }],
      files: [{
        path: "src/pages/home/index.vue",
        role: "primary"
      }]
    }, null, 2)}\n`,
    ".genesis/ownership/home-route-host.md.json": `${JSON.stringify({
      schemaVersion: 3,
      programFile: "genesis/home-route-host.md",
      environment: "browser",
      boundary: "external",
      boundaryEvidence: [{
        kind: "route",
        source: "src/typed-router.d.ts",
        resource: "/home",
        symbols: ["HomeRouteHost"],
        reason: "The generated route table exposes the home route host."
      }],
      files: [{
        path: "src/pages/home.vue",
        role: "primary"
      }]
    }, null, 2)}\n`,
    "src/pages/home/index.vue": "<template><main>Home</main></template>\n",
    "src/pages/home.vue": "<template><RouterView /></template>\n",
    "src/typed-router.d.ts": "declare const routes: '/home';\n"
  });

  const result = await synchronizeStructuralRouteFixture({
    inputPath: "genesis/home-route-host.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("A reviewed nested route must not invoke a runner.");
    }
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(result.status, "unchanged");
});

test("route linkage refuses evidence whose resource is absent from provider Program", async (t) => {
  const stack = `# Stack

## Provided

- Run a browser application.

## Execution environments

### \`browser\`

- Kind: \`browser\`.

## Environment

- No environment variables were supplied.

## Decided

- Use file-based browser routing.
`;
  const root = await createGitProject(t, {
    "genesis/stack.md": stack,
    "genesis/general-settings.md": `# General settings

## Boundary

\`component\`

## Uses

- Nothing outside this file.

## Provides

### \`GeneralSettingsPage\`

An externally routed settings page.
`,
    "genesis/home-overview.md": `# Home overview

## Boundary

\`component\`

## Uses

- [\`GeneralSettingsPage\`](@/general-settings.md#generalsettingspage)

## Provides

### \`HomeOverviewPage\`

The Settings control navigates to \`GeneralSettingsPage\` at
\`/home/settings/general\`.
`,
    ".genesis/ownership/general-settings.md.json": `${JSON.stringify({
      schemaVersion: 3,
      programFile: "genesis/general-settings.md",
      environment: "browser",
      boundary: "external",
      boundaryEvidence: [{
        kind: "route",
        source: "vite.config.mjs",
        resource: "/home/settings/general",
        symbols: ["GeneralSettingsPage"],
        reason: "The inspected file-router convention exposes the settings page at this route."
      }],
      files: [{
        path: "src/pages/home/settings/general/index.vue",
        role: "primary"
      }]
    }, null, 2)}\n`,
    ".genesis/ownership/home-overview.md.json": `${JSON.stringify({
      schemaVersion: 3,
      programFile: "genesis/home-overview.md",
      environment: "browser",
      boundary: "external",
      boundaryEvidence: [{
        kind: "route",
        source: "vite.config.mjs",
        resource: "/home",
        symbols: ["HomeOverviewPage"],
        reason: "The inspected file-router convention exposes the overview at this route."
      }],
      files: [{
        path: "src/pages/home/index.vue",
        role: "primary"
      }]
    }, null, 2)}\n`,
    "src/pages/home/settings/general/index.vue":
      "<template><main>General settings</main></template>\n",
    "src/pages/home/index.vue":
      "<template><RouterLink to=\"/home/settings/general\">Settings</RouterLink></template>\n",
    "vite.config.mjs": "export default {};\n"
  });

  await assert.rejects(
    synchronizeStructuralRouteFixture({
      inputPath: "genesis/home-overview.md",
      projectRoot: root,
      runner: async () => {
        throw new Error("A malformed route contract must not invoke a runner.");
      }
    }),
    (error) => (
      error.code === "ROUTE_BINDING_MISSING"
      && error.details.reviewedResources.includes("/home/settings/general")
      && error.details.providerResources.length === 0
    )
  );
});

test("NO_CHANGE recognizes a built document consumed by a command auxiliary", async (t) => {
  const documentProgram = `# Application document

Defines the public browser document.

## Uses

- Nothing outside this file.

## Provides

### \`ApplicationDocument\`

The HTML document hosts the browser application.
`;
  const serverProgram = `# Server

Runs the public HTTP service.

## Uses

- [\`ApplicationDocument\`](@/index.html.md#applicationdocument)

## Provides

### \`server\`

#### Parameters

No parameters.

#### What it does

It reads the built \`ApplicationDocument\` from the \`dist\` build root and
serves it for browser page requests.

#### Returns

No direct value.
`;
  const root = await createGitProject(t, {
    "genesis/index.html.md": documentProgram,
    "genesis/bin/server.js.md": serverProgram,
    ".genesis/ownership/index.html.md.json": ownershipManifest(
      "genesis/index.html.md",
      [{ path: "index.html", role: "primary" }],
      "external"
    ),
    ".genesis/ownership/bin/server.js.md.json": ownershipManifest(
      "genesis/bin/server.js.md",
      [
        { path: "bin/server.js", role: "primary" },
        { path: "server.js", role: "auxiliary" }
      ],
      "external"
    ),
    "index.html": "<!doctype html><html><body><main id=\"app\"></main></body></html>\n",
    "bin/server.js":
      '#!/usr/bin/env node\nimport { startServer } from "../server.js";\nawait startServer();\n',
    "server.js":
      'const documentName = "index.html";\nexport async function startServer() { return documentName; }\n'
  });

  const result = await synchronizeFile({
    inputPath: "genesis/bin/server.js.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("A built document binding must not invoke a runner.");
    }
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(result.status, "unchanged");
});

test("rejects candidate writes outside exact paths and the owned root", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM
  });
  await assert.rejects(
    synchronizeFile({
      inputPath: "genesis/src/greet.js.md",
      projectRoot: root,
      runner: async ({ mode, workspaceRoot }) => {
        await writeWorkspace(workspaceRoot, "src/greet.js", "export function greet(name) { return name; }\n");
        await writeWorkspace(workspaceRoot, "src/unowned.js", "export const bad = true;\n");
        await writeWorkspace(workspaceRoot, "src/greeting.js", "export const sibling = true;\n");
        return report(mode);
      }
    }),
    (error) => error.code === "ATOMIC_WRITE_BOUNDARY_VIOLATION" &&
      error.details.forbidden.includes("src/unowned.js") &&
      error.details.forbidden.includes("src/greeting.js")
  );
  await assert.rejects(fs.stat(path.join(root, "src/greet.js")), /ENOENT/u);
});

test("an established module cannot absorb an existing unowned auxiliary sibling", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const implementationPath = "src/greet.js";
  const unownedPath = "src/greet/unowned.js";
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM,
    [implementationPath]:
      "export function greet(name) { return `Hello, ${name}!`; }\n",
    [unownedPath]: "export const unrelated = true;\n",
    ".genesis/ownership/src/greet.js.md.json": ownershipManifest(
      programPath,
      [{ path: implementationPath, role: "primary" }]
    )
  }, { exports: "./src/greet.js" });
  await fs.writeFile(
    path.join(root, programPath),
    GREETING_PROGRAM.replace(
      "It places `Hello, ` before `name` and `!` after it.",
      "It places `Welcome, ` before `name` and `!` after it."
    ),
    "utf8"
  );

  await assert.rejects(
    synchronizeFile({
      inputPath: programPath,
      projectRoot: root,
      runner: async ({ mode, workspaceRoot }) => {
        await writeWorkspace(
          workspaceRoot,
          implementationPath,
          "export function greet(name) { return `Welcome, ${name}!`; }\n"
        );
        await writeWorkspace(
          workspaceRoot,
          unownedPath,
          "export const unrelated = false;\n"
        );
        return report(mode);
      }
    }),
    (error) => (
      error.code === "ATOMIC_WRITE_BOUNDARY_VIOLATION"
      && error.details.forbidden.includes(unownedPath)
    )
  );
  assert.equal(
    await fs.readFile(path.join(root, unownedPath), "utf8"),
    "export const unrelated = true;\n"
  );
  assert.deepEqual(
    JSON.parse(await fs.readFile(
      path.join(root, ".genesis/ownership/src/greet.js.md.json"),
      "utf8"
    )).files,
    [{ path: implementationPath, role: "primary" }]
  );
});

test("a dry run changes neither files nor private accepted state", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM
  });
  const result = await synchronizeFile({
    inputPath: "genesis/src/greet.js.md",
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      await writeWorkspace(workspaceRoot, "src/greet.js", "export function greet(name) { return `Hello, ${name}!`; }\n");
      return report(mode);
    },
    write: false
  });
  assert.equal(result.applied, false);
  assert.match(result.diff, /src\/greet\.js/u);
  await assert.rejects(fs.stat(path.join(root, "src/greet.js")), /ENOENT/u);
  await assert.rejects(git(root, ["show-ref", "--verify", "refs/worktree/genesis/state"]));
});

test("the default runner is pinned to the read-only candidate gateway and controller envelope", async (t) => {
  const compilerArgs = atomicCompilerCodexArguments({ persistent: true, sessionId: null });
  const valuesForCompiler = (name) => compilerArgs.flatMap((value, index) => (
    value === name ? [compilerArgs[index + 1]] : []
  ));
  assert.equal(valuesForCompiler("--model")[0], "gpt-5.6-sol");
  assert.equal(valuesForCompiler("--config").includes('web_search="disabled"'), true);
  assert.equal(compilerArgs.includes("--strict-config"), true);
  assert.equal(compilerArgs.includes("--ignore-user-config"), true);
  assert.equal(compilerArgs.includes("--ignore-rules"), true);
  assert.equal(valuesForCompiler("--output-last-message")[0], "/workspace/report.json");
  for (const capability of [
    "apps",
    "code_mode",
    "multi_agent",
    "plugins",
    "shell_tool",
    "standalone_web_search",
    "unified_exec"
  ]) assert.equal(valuesForCompiler("--disable").includes(capability), true);
  assert.equal(valuesForCompiler("--disable").includes("code_mode_host"), false);
  const policy = atomicCompilerRunnerPolicy();
  assert.equal(policy.candidateExposure, "controller-read-gateway-and-envelope");
  assert.equal(policy.modelLocalFileTools, false);
  assert.equal(policy.modelProcessTools, false);
  assert.equal(policy.networkTools, false);

  const gatewayArgs = atomicCompilerCodexArguments({
    candidateGateway: { url: 'http://127.0.0.1:43123/mcp' },
    persistent: true,
    sessionId: null,
  });
  const gatewayConfigurations = gatewayArgs.flatMap((value, index) => (
    value === "--config" ? [gatewayArgs[index + 1]] : []
  ));
  assert.equal(
    gatewayConfigurations.includes('mcp_servers.genesis_candidate.url="http://127.0.0.1:43123/mcp"'),
    true,
  );
  assert.equal(
    gatewayConfigurations.includes('mcp_servers.genesis_candidate.bearer_token_env_var="GENESIS_CANDIDATE_TOKEN"'),
    true,
  );
  assert.equal(gatewayArgs.some((value) => value.includes('token-value')), false);
});

test("a failed Codex turn preserves and resumes its exact private candidate", async (t) => {
  const resumeRoot = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM
  });
  const resumeInvocations = [];
  const resumeRunner = async ({ mode, sessionId, workspaceRoot }) => {
    resumeInvocations.push({ sessionId, workspaceRoot });
    if (resumeInvocations.length === 1) {
      await writeWorkspace(
        workspaceRoot,
        "src/greet.js",
        "export function unfinished(name) { return name; }\n"
      );
      const error = new Error("The simulated isolated compiler stopped.");
      error.code = "CODEX_EXEC_FAILED";
      error.details = { sessionId: "019f-resumable-oracle" };
      throw error;
    }
    assert.equal(sessionId, "019f-resumable-oracle");
    assert.equal(resumeInvocations[0].workspaceRoot, workspaceRoot);
    assert.match(await fs.readFile(path.join(workspaceRoot, "src/greet.js"), "utf8"), /unfinished/u);
    await writeWorkspace(
      workspaceRoot,
      "src/greet.js",
      "export function greet(name) { return `Hello, ${name}!`; }\n"
    );
    const result = report(mode);
    Object.defineProperty(result, "runner", {
      enumerable: false,
      value: Object.freeze({ sessionId: "019f-resumable-oracle" })
    });
    return result;
  };
  let resumeFailure;
  await assert.rejects(
    synchronizeFile({
      inputPath: "genesis/src/greet.js.md",
      operation: "compile",
      projectRoot: resumeRoot,
      runner: resumeRunner
    }),
    (error) => {
      resumeFailure = error;
      return error.code === "CODEX_EXEC_FAILED";
    }
  );
  assert.equal(resumeFailure.details.sessionId, "019f-resumable-oracle");
  await fs.access(resumeFailure.details.candidateDirectory);
  const resumeEvents = [];
  const resumed = await synchronizeFile({
    inputPath: "genesis/src/greet.js.md",
    operation: "compile",
    projectRoot: resumeRoot,
    runner: resumeRunner,
    onEvent: async (event) => resumeEvents.push(event)
  });
  assert.equal(resumed.status, "updated");
  assert.equal(resumeInvocations.length, 2);
  assert.equal(resumeEvents.some((event) => event.code === "SYNCHRONIZATION_CANDIDATE_RESUMED"), true);
  await assert.rejects(fs.access(resumeFailure.details.candidateDirectory), /ENOENT/u);
});

test("an exhausted Codex context rolls into a fresh session without losing the candidate", async (t) => {
  const rolloverRoot = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM
  });
  const rolloverInvocations = [];
  const rolloverEvents = [];
  const rolloverResult = await synchronizeFile({
    inputPath: "genesis/src/greet.js.md",
    operation: "compile",
    projectRoot: rolloverRoot,
    onEvent: async (event) => rolloverEvents.push(event),
    runner: async ({ mode, sessionId, workspaceRoot }) => {
      rolloverInvocations.push({ sessionId, workspaceRoot });
      if (rolloverInvocations.length === 1) {
        assert.equal(sessionId, null);
        await writeWorkspace(
          workspaceRoot,
          "src/greet.js",
          "export function unfinished(name) { return name; }\n"
        );
        const error = new Error("Codex exhausted its model context window.");
        error.code = "CODEX_CONTEXT_EXHAUSTED";
        error.details = { sessionId: "019f-exhausted-oracle" };
        throw error;
      }
      assert.equal(sessionId, null);
      assert.equal(workspaceRoot, rolloverInvocations[0].workspaceRoot);
      assert.match(await fs.readFile(path.join(workspaceRoot, "src/greet.js"), "utf8"), /unfinished/u);
      await writeWorkspace(
        workspaceRoot,
        "src/greet.js",
        "export function greet(name) { return `Hello, ${name}!`; }\n"
      );
      const result = report(mode);
      Object.defineProperty(result, "runner", {
        enumerable: false,
        value: Object.freeze({ sessionId: "019f-fresh-oracle" })
      });
      return result;
    }
  });
  assert.equal(rolloverResult.status, "updated");
  assert.equal(rolloverInvocations.length, 2);
  assert.equal(rolloverEvents.some((event) => event.code === "SYNCHRONIZATION_SESSION_ROLLED_OVER"), true);
});

test("a missing persisted Codex rollout starts one fresh session without losing the candidate", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM
  });
  const invocations = [];
  const runner = async ({ mode, sessionId, workspaceRoot }) => {
    invocations.push({ sessionId, workspaceRoot });
    if (invocations.length === 1) {
      await writeWorkspace(
        workspaceRoot,
        "src/greet.js",
        "export function unfinished(name) { return name; }\n"
      );
      const error = new Error("The simulated isolated compiler stopped before retaining its rollout.");
      error.code = "CODEX_EXEC_FAILED";
      error.details = { sessionId: "019f-missing-rollout-oracle" };
      throw error;
    }
    if (invocations.length === 2) {
      assert.equal(sessionId, "019f-missing-rollout-oracle");
      const error = new Error("Codex could not resume the unavailable rollout.");
      error.code = "CODEX_EXEC_FAILED";
      error.details = {
        sessionId,
        stderr: `Error: thread/resume failed: no rollout found for thread id ${sessionId}\n`
      };
      throw error;
    }
    assert.equal(sessionId, null);
    assert.equal(workspaceRoot, invocations[0].workspaceRoot);
    assert.match(await fs.readFile(path.join(workspaceRoot, "src/greet.js"), "utf8"), /unfinished/u);
    await writeWorkspace(
      workspaceRoot,
      "src/greet.js",
      "export function greet(name) { return `Hello, ${name}!`; }\n"
    );
    return report(mode);
  };
  let firstFailure;
  await assert.rejects(
    synchronizeFile({
      inputPath: "genesis/src/greet.js.md",
      operation: "compile",
      projectRoot: root,
      runner
    }),
    (error) => {
      firstFailure = error;
      return error.code === "CODEX_EXEC_FAILED";
    }
  );
  const events = [];
  const resumed = await synchronizeFile({
    inputPath: "genesis/src/greet.js.md",
    operation: "compile",
    projectRoot: root,
    runner,
    onEvent: async (event) => events.push(event)
  });
  assert.equal(resumed.status, "updated");
  assert.equal(invocations.length, 3);
  assert.equal(invocations[0].workspaceRoot, invocations[1].workspaceRoot);
  assert.equal(invocations[1].workspaceRoot, invocations[2].workspaceRoot);
  assert.equal(events.some((event) => (
    event.code === "SYNCHRONIZATION_SESSION_ROLLED_OVER"
    && event.details?.reason === "session-unavailable"
  )), true);
  await assert.rejects(fs.access(firstFailure.details.candidateDirectory), /ENOENT/u);
});

test("changed synchronization context discards a preserved candidate", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM
  });
  let preservedDirectory;
  await assert.rejects(
    synchronizeFile({
      inputPath: programPath,
      operation: "compile",
      projectRoot: root,
      runner: async ({ workspaceRoot }) => {
        await writeWorkspace(
          workspaceRoot,
          "src/greet.js",
          "export function unfinished(name) { return name; }\n"
        );
        const error = new Error("The simulated Codex turn stopped.");
        error.code = "CODEX_EXEC_FAILED";
        error.details = { sessionId: "019f-stale-oracle" };
        throw error;
      }
    }),
    (error) => {
      preservedDirectory = error.details.candidateDirectory;
      return error.code === "CODEX_EXEC_FAILED";
    }
  );
  await fs.access(path.join(preservedDirectory, "workspace/src/greet.js"));

  await writeFiles(root, {
    [programPath]: GREETING_PROGRAM.replace(
      "It places `Hello, ` before `name` and `!` after it.",
      "It places `Welcome, ` before `name` and `!` after it."
    )
  });
  const events = [];
  const result = await synchronizeFile({
    inputPath: programPath,
    operation: "compile",
    projectRoot: root,
    onEvent: async (event) => events.push(event),
    runner: async ({ mode, sessionId, workspaceRoot }) => {
      assert.equal(sessionId, null);
      await assert.rejects(
        fs.access(path.join(workspaceRoot, "src/greet.js")),
        /ENOENT/u
      );
      await writeWorkspace(
        workspaceRoot,
        "src/greet.js",
        "export function greet(name) { return `Welcome, ${name}!`; }\n"
      );
      return report(mode);
    }
  });

  assert.equal(result.status, "updated");
  assert.equal(
    events.some((event) => event.code === "SYNCHRONIZATION_CANDIDATE_RESUMED"),
    false
  );
  await assert.rejects(fs.access(preservedDirectory), /ENOENT/u);
  assert.match(
    await fs.readFile(path.join(root, "src/greet.js"), "utf8"),
    /Welcome/u
  );
});

test("candidate Git ignores hostile ambient routing, signing, identity, and hooks", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM
  }, { exports: "./src/greet.js" });
  const hostileRoot = await fs.mkdtemp(path.join(os.tmpdir(), "genesis-hostile-git-"));
  t.after(() => fs.rm(hostileRoot, { recursive: true, force: true }));
  const hooksPath = path.join(hostileRoot, "hooks");
  const hookMarker = path.join(hostileRoot, "hook-ran");
  await fs.mkdir(hooksPath, { recursive: true });
  await fs.writeFile(
    path.join(hooksPath, "pre-commit"),
    `#!/bin/sh\nprintf ran > ${JSON.stringify(hookMarker)}\nexit 1\n`,
    "utf8"
  );
  await fs.chmod(path.join(hooksPath, "pre-commit"), 0o755);
  await fs.writeFile(
    path.join(hostileRoot, ".gitconfig"),
    `[user]\n\tuseConfigOnly = true\n[commit]\n\tgpgSign = true\n[core]\n\thooksPath = ${hooksPath}\n`,
    "utf8"
  );

  const packageEntry = new URL("../src/index.js", import.meta.url).href;
  const completion = await runHarness(`
import fs from "node:fs/promises";
import path from "node:path";
import { statusFile, synchronizeFile } from ${JSON.stringify(packageEntry)};
const root = ${JSON.stringify(root)};
const result = await synchronizeFile({
  deslopRunner: async ({ writePaths }) => ({
    schemaVersion: 1,
    summary: "The hostile-Git fixture Machine is already clear.",
    inspectedFiles: writePaths,
    changedFiles: [],
    findings: []
  }),
  inputPath: "genesis/src/greet.js.md",
  projectRoot: root,
  runner: async ({ mode, workspaceRoot }) => {
    await fs.mkdir(path.join(workspaceRoot, "src"), { recursive: true });
    await fs.writeFile(
      path.join(workspaceRoot, "src/greet.js"),
      "export function greet(name) { return 'Hello, ' + name + '!'; }\\n",
      "utf8"
    );
    return {
      diagnostics: [], implementationChanges: [], mode,
      preservedImplementationDetails: [], programChanges: [],
      sharedDefinitionProposals: [], status: "updated",
      summary: "Created the implementation.", verificationPerformed: [],
      verificationStillRequired: []
    };
  }
});
const status = await statusFile({ inputPath: "src/greet.js", projectRoot: root });
process.stdout.write(JSON.stringify({ reconciled: status.reconciled, status: result.status }));
`, {
    env: {
      ...process.env,
      GIT_DIR: path.join(hostileRoot, "redirected.git"),
      GIT_INDEX_FILE: path.join(hostileRoot, "redirected.index"),
      GIT_WORK_TREE: hostileRoot,
      HOME: hostileRoot
    }
  });
  assert.equal(completion.code, 0, completion.stderr);
  assert.deepEqual(JSON.parse(completion.stdout), {
    reconciled: true,
    status: "updated"
  });
  assert.match(await fs.readFile(path.join(root, "src/greet.js"), "utf8"), /greet/u);
  await assert.rejects(fs.stat(hookMarker), /ENOENT/u);
});

test("commands become executable and then converge without another runner", async (t) => {
  const root = await createGitProject(t, {
    "genesis/bin/example.js.md": COMMAND_PROGRAM
  }, { bin: { example: "./bin/example.js" } });
  await synchronizeFile({
    inputPath: "genesis/bin/example.js.md",
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      await writeWorkspace(workspaceRoot, "bin/example.js", "#!/usr/bin/env node\nprocess.exitCode = 0;\n");
      return report(mode);
    }
  });
  assert.notEqual((await fs.stat(path.join(root, "bin/example.js"))).mode & 0o111, 0);
  const second = await synchronizeFile({
    inputPath: "bin/example.js",
    projectRoot: root,
    runner: async () => { throw new Error("Converged synchronization invoked a runner."); }
  });
  assert.equal(second.status, "unchanged");
});

test("NO_CHANGE records the normalized command mode in a v5 binding", async (t) => {
  const ownershipPath = ".genesis/ownership/bin/example.js.md.json";
  const root = await createGitProject(t, {
    "genesis/bin/example.js.md": COMMAND_PROGRAM,
    "bin/example.js": "#!/usr/bin/env node\nprocess.exitCode = 0;\n"
  }, { bin: { example: "./bin/example.js" } });

  const first = await synchronizeFile({
    inputPath: "genesis/bin/example.js.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("NO_CHANGE command normalization must not invoke a runner.");
    }
  });

  assert.equal(first.mode, "NO_CHANGE");
  assert.notEqual((await fs.stat(path.join(root, "bin/example.js"))).mode & 0o111, 0);
  const ownership = JSON.parse(await fs.readFile(path.join(root, ownershipPath), "utf8"));
  assert.equal(ownership.schemaVersion, 5);
  assert.equal(ownership.files.find(({ role }) => role === "primary").mode, 0o100755);

  const second = await synchronizeFile({
    inputPath: "bin/example.js",
    projectRoot: root,
    runner: async () => {
      throw new Error("A normalized v5 command binding must not invoke a runner.");
    }
  });
  assert.equal(second.mode, "NO_CHANGE");
  assert.equal(second.status, "unchanged");
});

test("mode-only command repair skips Machine Deslop when v5 semantic inputs and bytes are current", async (t) => {
  const commandPath = "bin/example.js";
  const root = await createGitProject(t, {
    "genesis/bin/example.js.md": COMMAND_PROGRAM,
    [commandPath]: "#!/usr/bin/env node\nprocess.exitCode = 0;\n"
  }, { bin: { example: `./${commandPath}` } });
  await acceptFixtureProgramAuthority(
    root,
    "The application provides the accepted example command."
  );
  await synchronizeFile({
    inputPath: commandPath,
    projectRoot: root,
    runner: async () => {
      throw new Error("Initial v5 command capture must not invoke a model.");
    }
  });
  await fs.chmod(path.join(root, commandPath), 0o644);

  let deslopCalls = 0;
  const result = await synchronizeProject({
    deslopRunner: async () => {
      deslopCalls += 1;
      throw new Error("Mode-only deterministic normalization reached Machine Deslop.");
    },
    inputPath: commandPath,
    projectRoot: root,
    runner: async ({ mode }) => report(
      mode,
      "unchanged",
      "The command source still realizes the accepted Program."
    )
  });

  assert.equal(result.mode, "MACHINE_ASSESSMENT");
  assert.equal(result.quality, null);
  assert.equal(deslopCalls, 0);
  assert.notEqual((await fs.stat(path.join(root, commandPath))).mode & 0o111, 0);
});

test("an accepted Program source transition runs and persists one Machine Deslop pass", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const implementationPath = "src/greet.js";
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM,
    [implementationPath]: "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, { exports: `./${implementationPath}` });
  await acceptFixtureProgramAuthority(
    root,
    "The application provides the accepted greeting behavior."
  );
  await synchronizeFile({
    inputPath: implementationPath,
    projectRoot: root,
    runner: async () => {
      throw new Error("Initial v5 provenance capture must not invoke a model.");
    }
  });

  const revisedProgram = GREETING_PROGRAM.replace("Hello, ", "Welcome, ");
  await writeFiles(root, { [programPath]: revisedProgram });
  await git(root, ["add", programPath]);
  await acceptFixtureProgramAuthority(
    root,
    "The application provides the accepted revised greeting behavior."
  );

  let deslopCalls = 0;
  let persistedQuality = null;
  const result = await synchronizeWithPreparedEvidence({
    deslopRunner: async ({ writePaths }) => {
      deslopCalls += 1;
      return {
        schemaVersion: 1,
        summary: "The revised greeting source follows its Deslop policy.",
        inspectedFiles: writePaths,
        changedFiles: [],
        findings: []
      };
    },
    inputPath: programPath,
    onInstallPrepared: async ({ quality }) => {
      persistedQuality = structuredClone(quality);
    },
    operation: "compile",
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      await writeWorkspace(
        workspaceRoot,
        implementationPath,
        "export function greet(name) { return `Welcome, ${name}!`; }\n"
      );
      return report(mode);
    }
  });

  assert.equal(deslopCalls, 1);
  assert.equal(result.quality.status, "completed");
  assert.deepEqual(persistedQuality, result.quality);
  assert.equal(
    JSON.parse(await fs.readFile(
      path.join(root, ".genesis/ownership/src/greet.js.md.json"),
      "utf8"
    )).schemaVersion,
    5
  );
  assert.equal((await statusFile({ inputPath: implementationPath, projectRoot: root })).reconciled, true);
});

test("resource-only drift requires assessment, read-only quality inspection, and Stack Verify before v6 refresh", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const implementationPath = "src/greet.js";
  const resourcePath = "prompts/greeting.txt";
  const ownershipPath = ".genesis/ownership/src/greet.js.md.json";
  const stack = `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Environment

- No environment variables were supplied.

## Decided

- Keep greeting resources as exact runtime evidence.

### Commands

- Verify \`resource contract\`: \`node\` \`--test\` \`test/resource.test.js\`
`;
  const root = await createGitProject(t, {
    "genesis/stack.md": stack,
    [programPath]: GREETING_PROGRAM,
    [implementationPath]: "export function greet(name) { return `Hello, ${name}!`; }\n",
    [resourcePath]: "Greeting resource version one.\n",
    "test/resource.test.js": `import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

test("resource contract", () => {
  assert.equal(fs.readFileSync(${JSON.stringify(resourcePath)}, "utf8"), "Greeting resource version two.\\n");
});
`
  }, { exports: `./${implementationPath}` });
  await acceptFixtureProgramAuthority(
    root,
    "The application provides the accepted greeting behavior."
  );
  const resolved = await resolveSynchronizationInput(root, programPath, "sync");
  const prepared = await prepareOwnershipWrite({
    projectRoot: root,
    sourceRoot: root,
    pair: resolved.pair,
    resourcePaths: [resourcePath],
    preserveExistingResources: false
  });
  await writeFiles(root, { [prepared.relative]: prepared.content });
  await git(root, ["add", prepared.relative]);
  await git(root, [
    "-c", "user.name=Genesis Oracle",
    "-c", "user.email=oracle@local",
    "commit", "--quiet", "-m", "Accept v6 resource evidence"
  ]);
  await synchronizeFile({
    inputPath: implementationPath,
    projectRoot: root,
    runner: async () => {
      throw new Error("Current v6 binding must not invoke the compiler.");
    }
  });
  const accepted = JSON.parse(await fs.readFile(path.join(root, ownershipPath), "utf8"));
  const acceptedResource = accepted.files.find(({ role }) => role === "resource");

  await fs.writeFile(
    path.join(root, resourcePath),
    "Greeting resource version two.\n",
    "utf8"
  );
  let inspectedContext = null;
  let inspectedQuality = null;
  const result = await synchronizeWithPreparedEvidence({
    deslopRunner: async ({ inspectionPaths, writePaths }) => {
      inspectedQuality = { inspectionPaths, writePaths };
      return {
        schemaVersion: 1,
        summary: "The implementation remains coherent with its changed resource.",
        inspectedFiles: inspectionPaths,
        changedFiles: [],
        findings: []
      };
    },
    inputPath: implementationPath,
    projectRoot: root,
    runner: async ({ denyPaths, mode, workspaceRoot }) => {
      inspectedContext = await readContext(workspaceRoot);
      assert.equal(mode, "IMPLEMENTATION_TO_PROGRAM");
      assert.deepEqual(denyPaths, [resourcePath]);
      assert.equal(
        await fs.readFile(path.join(workspaceRoot, resourcePath), "utf8"),
        "Greeting resource version two.\n"
      );
      return report(
        mode,
        "unchanged",
        "The changed resource does not alter accepted product meaning."
      );
    }
  });

  assert.equal(result.mode, "MACHINE_ASSESSMENT");
  assert.equal(result.quality.status, "completed");
  assert.deepEqual(inspectedQuality, {
    inspectionPaths: [resourcePath, implementationPath],
    writePaths: [implementationPath]
  });
  assert.deepEqual(inspectedContext.target.resourcePaths, [resourcePath]);
  assert.deepEqual(inspectedContext.target.denyPaths, [resourcePath]);
  assert.deepEqual(inspectedContext.current.resourceImplementations.map((entry) => entry.path), [
    resourcePath
  ]);
  assert.deepEqual(
    result.resourceVerification.map(({ kind, label, status }) => ({ kind, label, status })),
    [{ kind: "verify", label: "resource contract", status: "passed" }]
  );
  assert.equal(result.changedFiles.includes(resourcePath), false);
  const refreshed = JSON.parse(await fs.readFile(path.join(root, ownershipPath), "utf8"));
  assert.equal(refreshed.schemaVersion, 6);
  assert.deepEqual(
    refreshed.files.map(({ path: file, role }) => ({ path: file, role })),
    [
      { path: implementationPath, role: "primary" },
      { path: resourcePath, role: "resource" }
    ]
  );
  assert.notEqual(
    refreshed.files.find(({ role }) => role === "resource").contentHash,
    acceptedResource.contentHash
  );

  const refreshedOwnershipSource = await fs.readFile(
    path.join(root, ownershipPath),
    "utf8"
  );
  await fs.writeFile(
    path.join(root, resourcePath),
    "Greeting resource version three.\n",
    "utf8"
  );
  await fs.writeFile(
    path.join(root, "test/resource.test.js"),
    `import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

test("resource contract", () => {
  assert.equal(fs.readFileSync(${JSON.stringify(resourcePath)}, "utf8"), "Greeting resource version three.\\n");
});
`,
    "utf8"
  );
  await assert.rejects(
    synchronizeWithPreparedEvidence({
      deslopRunner: async ({ inspectionPaths }) => ({
        schemaVersion: 1,
        summary: "The third resource version is coherent.",
        inspectedFiles: inspectionPaths,
        changedFiles: [],
        findings: []
      }),
      inputPath: implementationPath,
      onInstallPrepared: async () => {
        await fs.writeFile(
          path.join(root, resourcePath),
          "Concurrent resource version four.\n",
          "utf8"
        );
      },
      projectRoot: root,
      runner: async ({ mode }) => report(
        mode,
        "unchanged",
        "The third resource version retains accepted Program meaning."
      )
    }),
    (error) => error.code === "CONCURRENT_PROJECT_CHANGE"
  );
  assert.equal(
    await fs.readFile(path.join(root, ownershipPath), "utf8"),
    refreshedOwnershipSource
  );
  assert.equal(
    await fs.readFile(path.join(root, resourcePath), "utf8"),
    "Concurrent resource version four.\n"
  );
});

test("a throwing completion observer cannot poison synchronization quality evidence", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const implementationPath = "src/greet.js";
  const compilerSource = [
    "export function greet(name) {",
    "  const greeting = `Hello, ${name}!`;",
    "  return greeting;",
    "}",
    ""
  ].join("\n");
  const qualitySource = "export function greet(name) { return `Hello, ${name}!`; }\n";
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM
  }, { exports: `./${implementationPath}` });
  let completionAttempts = 0;
  let preparedQuality = null;

  const result = await synchronizeWithPreparedEvidence({
    deslopRunner: async ({ workspaceRoot, writePaths }) => {
      await writeWorkspace(workspaceRoot, implementationPath, qualitySource);
      return {
        schemaVersion: 1,
        summary: "Removed an unnecessary greeting temporary.",
        inspectedFiles: writePaths,
        changedFiles: [implementationPath],
        findings: [{
          rule: "Remove values that only add an indirection.",
          evidence: "The greeting temporary was returned immediately.",
          paths: [implementationPath],
          resolution: "Returned the greeting expression directly."
        }]
      };
    },
    inputPath: programPath,
    onEvent: async (event) => {
      if (event.code === "MACHINE_DESLOP_COMPLETED") {
        completionAttempts += 1;
        throw new Error("simulated completion observer failure");
      }
    },
    onInstallPrepared: async ({ quality }) => {
      preparedQuality = structuredClone(quality);
    },
    operation: "compile",
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      await writeWorkspace(workspaceRoot, implementationPath, compilerSource);
      return report(mode);
    }
  });
  assert.equal(completionAttempts, 1);
  assert.equal(result.status, "updated");
  assert.equal(preparedQuality.status, "completed");
  assert.deepEqual(preparedQuality.changedFiles, [implementationPath]);
  assert.deepEqual(result.quality, preparedQuality);
  assert.equal(
    await fs.readFile(path.join(root, implementationPath), "utf8"),
    qualitySource
  );
});

test("synchronization resumes an exact completed pre-install quality pass", async (t) => {
  const programPath = "genesis/src/greet.js.md";
  const implementationPath = "src/greet.js";
  const root = await createGitProject(t, {
    [programPath]: GREETING_PROGRAM
  }, { exports: `./${implementationPath}` });
  const indexUrl = pathToFileURL(path.resolve("src/index.js")).href;
  const helpersUrl = pathToFileURL(path.resolve("test/oracle-helpers.js")).href;
  const completion = await runHarness(`
import { synchronizeFile } from ${JSON.stringify(indexUrl)};
import { report, writeWorkspace } from ${JSON.stringify(helpersUrl)};
await synchronizeFile({
  inputPath: ${JSON.stringify(programPath)},
  projectRoot: ${JSON.stringify(root)},
  runner: async ({ mode, workspaceRoot }) => {
    await writeWorkspace(
      workspaceRoot,
      ${JSON.stringify(implementationPath)},
      "export function greet(name) { const greeting = 'Hello, ' + name + '!'; return greeting; }\\n"
    );
    return report(mode, "updated", "Created the greeting implementation.");
  },
  deslopRunner: async ({ workspaceRoot, writePaths }) => {
    await writeWorkspace(
      workspaceRoot,
      ${JSON.stringify(implementationPath)},
      "export function greet(name) { return 'Hello, ' + name + '!'; }\\n"
    );
    return {
      schemaVersion: 1,
      summary: "Removed an unnecessary greeting temporary.",
      inspectedFiles: writePaths,
      changedFiles: [${JSON.stringify(implementationPath)}],
      findings: [{
        rule: "Remove values that only add an indirection.",
        evidence: "The greeting temporary was returned immediately.",
        paths: [${JSON.stringify(implementationPath)}],
        resolution: "Returned the greeting expression directly."
      }]
    };
  },
  onEvent: (event) => {
    if (event.code === "MACHINE_DESLOP_COMPLETED") {
      process.kill(process.pid, "SIGKILL");
    }
  }
});
`);
  assert.equal(completion.signal, "SIGKILL", completion.stderr);
  const gitDirectory = (await git(root, [
    "rev-parse",
    "--path-format=absolute",
    "--git-dir"
  ])).trim();
  const synchronizationRoot = path.join(gitDirectory, "genesis/synchronization");
  const [runDirectory] = await fs.readdir(synchronizationRoot);
  const candidateSource = path.join(
    synchronizationRoot,
    runDirectory,
    "workspace",
    implementationPath
  );
  const state = JSON.parse(await fs.readFile(
    path.join(synchronizationRoot, runDirectory, "synchronization.json"),
    "utf8"
  ));
  assert.equal(state.quality.status, "completed");
  assert.equal(state.qualityCandidateIdentity, state.quality.afterIdentity);
  assert.deepEqual(state.quality.changedFiles, [implementationPath]);
  await fs.rm(path.join(gitDirectory, "genesis/locks"), {
    recursive: true,
    force: true
  });

  let compilerCalls = 0;
  let deslopCalls = 0;
  const exactSource = await fs.readFile(candidateSource);
  assert.equal(
    exactSource.toString("utf8"),
    "export function greet(name) { return 'Hello, ' + name + '!'; }\n"
  );
  await fs.writeFile(candidateSource, "export const tampered = true;\n");
  await assert.rejects(
    synchronizeProject({
      inputPath: programPath,
      projectRoot: root,
      runner: async () => {
        compilerCalls += 1;
        throw new Error("Tampered synchronization resume invoked the compiler.");
      },
      deslopRunner: async () => {
        deslopCalls += 1;
        throw new Error("Tampered synchronization resume repeated Machine Deslop.");
      }
    }),
    (error) => error.code === "SYNCHRONIZATION_QUALITY_STATE_CHANGED"
  );
  assert.equal(compilerCalls, 0);
  assert.equal(deslopCalls, 0);
  await fs.writeFile(candidateSource, exactSource);

  const resumed = await synchronizeProject({
    inputPath: programPath,
    projectRoot: root,
    runner: async () => {
      compilerCalls += 1;
      throw new Error("Exact synchronization resume invoked the compiler.");
    },
    deslopRunner: async () => {
      deslopCalls += 1;
      throw new Error("Exact synchronization resume repeated Machine Deslop.");
    }
  });
  assert.equal(resumed.status, "updated");
  assert.equal(compilerCalls, 0);
  assert.equal(deslopCalls, 0);
  assert.deepEqual(resumed.quality, state.quality);
  assert.equal(
    await fs.readFile(path.join(root, implementationPath), "utf8"),
    "export function greet(name) { return 'Hello, ' + name + '!'; }\n"
  );
});

test("syncChanged finds a Program edit and updates its implementation", async (t) => {
  const implementation = "export function greet(name) { return `Hello, ${name}!`; }\n";
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js": implementation
  }, { exports: "./src/greet.js" });
  await writeFiles(root, {
    "genesis/src/greet.js.md": GREETING_PROGRAM.replace("Hello, ", "Welcome, ")
  });
  const result = await syncChanged({
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      await writeWorkspace(workspaceRoot, "src/greet.js", implementation.replace("Hello, ", "Welcome, "));
      return report(mode);
    }
  });
  assert.equal(result.status, "updated");
  assert.equal(result.results.length, 1);
  assert.match(await fs.readFile(path.join(root, "src/greet.js"), "utf8"), /Welcome/u);
});

test("explicit compilation hints reach the bounded capsule without becoming Program", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM
  }, { exports: "./src/greet.js" });
  const hint = "The caller just generated the public greeting entry through its native scaffolder.";

  await synchronizeFile({
    compilationHints: [hint],
    inputPath: "genesis/src/greet.js.md",
    projectRoot: root,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      assert.equal(prompt.includes(hint), false);
      assert.match(prompt, /"compilationHintCount": 1/u);
      const capsule = JSON.parse(
        await fs.readFile(path.join(workspaceRoot, ".genesis/context.json"), "utf8")
      );
      assert.deepEqual(capsule.compilationHints, [hint]);
      await writeWorkspace(
        workspaceRoot,
        "src/greet.js",
        "export function greet(name) { return `Hello, ${name}!`; }\n"
      );
      return report(mode);
    }
  });

  assert.doesNotMatch(
    await fs.readFile(path.join(root, "genesis/src/greet.js.md"), "utf8"),
    /native scaffolder/u
  );
  await assert.rejects(
    synchronizeFile({
      compilationHints: [""],
      inputPath: "genesis/src/greet.js.md",
      projectRoot: root
    }),
    (error) => error.code === "COMPILATION_HINTS_INVALID"
  );
});

test("requires Git and rejects a module path through a symlink", async (t) => {
  const plain = await fs.mkdtemp(path.join(os.tmpdir(), "genesis-oracle-nongit-"));
  t.after(() => fs.rm(plain, { recursive: true, force: true }));
  await writeFiles(plain, { "genesis/src/greet.js.md": GREETING_PROGRAM });
  await assert.rejects(
    synchronizeFile({ inputPath: "genesis/src/greet.js.md", projectRoot: plain }),
    (error) => error.code === "GIT_REPOSITORY_REQUIRED"
  );

  const root = await createGitProject(t, {
    "src/real.js": "export function real() { return true; }\n"
  });
  await fs.symlink(path.join(root, "src/real.js"), path.join(root, "linked.js"));
  await assert.rejects(
    synchronizeFile({ inputPath: "linked.js", projectRoot: root }),
    (error) => error.code === "SYMLINKED_PROJECT_PATH"
  );
});

test("works when the explicit project root is a nested Git subtree", async (t) => {
  const repository = await createGitProject(t, {
    "tool/package.json": "{\n  \"name\": \"nested-tool\",\n  \"type\": \"module\",\n  \"exports\": \"./src/greet.js\"\n}\n",
    "tool/genesis/stack.md": "# Stack\n\n## Provided\n\n- Use JavaScript modules running on Node.js.\n\n## Decided\n\n- Keep the project dependency-free.\n",
    "tool/genesis/src/greet.js.md": GREETING_PROGRAM
  });
  const projectRoot = path.join(repository, "tool");
  const result = await synchronizeFile({
    inputPath: "genesis/src/greet.js.md",
    projectRoot,
    runner: async ({ mode, workspaceRoot }) => {
      await writeWorkspace(workspaceRoot, "src/greet.js", 'export { greet } from "./greet/private.js";\n');
      await writeWorkspace(workspaceRoot, "src/greet/private.js", "export function greet(name) { return `Hello, ${name}!`; }\n");
      return report(mode);
    }
  });
  assert.equal(result.status, "updated");
  assert.equal((await statusFile({ inputPath: "src/greet.js", projectRoot })).reconciled, true);

  await writeFiles(projectRoot, {
    "src/greet/private.js": "// Preserved nested-root refinement.\nexport function greet(name) { return `Hello, ${name}!`; }\n"
  });
  const reverseResult = await synchronizeFile({
    inputPath: "src/greet.js",
    projectRoot,
    runner: async () => {
      throw new Error("Reverse authoring without accepted Blueprint authority must not run.");
    }
  });
  assert.equal(reverseResult.status, "blocked");
  assert.match(reverseResult.report.diagnostics.join("\n"), /BLUEPRINT_UPDATE_REQUIRED/u);
  assert.match(
    reverseResult.discovery.find(
      (entry) => entry.code === "BLUEPRINT_BOOTSTRAP_REQUIRES_CONVERT"
    ).details.guidance,
    /genesis convert/u
  );
  assert.equal((await statusFile({ inputPath: "src/greet.js", projectRoot })).reconciled, false);
});
