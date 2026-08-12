import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { checkProgram, synchronizeFile as synchronizeFilePublic } from "../src/index.js";
import { analyzeProgramGraph, readProgramGraph } from "../src/index/graph.js";
import {
  assertOwnershipFilesOutsideSubstrate,
  bindingProvenance,
  buildOwnershipManifest,
  expectedProgramRevision,
  matchingTransportBoundaryEvidence,
  migrateOwnershipManifest,
  ownershipResourcePaths,
  ownershipPathFor,
  parseOwnershipManifestSource,
  preferredAuxiliaryOwner
} from "../src/index/ownership.js";
import { parseStackSource } from "../src/index/stack.js";
import { sha256 } from "../src/index/utils.js";
import {
  GREETING_PROGRAM,
  createGitProject,
  noChangeDeslopRunner,
  ownershipManifest
} from "./oracle-helpers.js";

function synchronizeFile(options) {
  return synchronizeFilePublic({ deslopRunner: noChangeDeslopRunner, ...options });
}

const PROGRAM_PATH = "genesis/src/greet.js.md";
const OWNERSHIP_PATH = ".genesis/ownership/src/greet.js.md.json";
const IMPLEMENTATION_PATH = "src/greet.js";
const IMPLEMENTATION = "export function greet(name) { return `Hello, ${name}!`; }\n";
const NEUTRAL_GREETING_PROGRAM = GREETING_PROGRAM.replace(
  "\n## Uses",
  "\n## Boundary\n\n`library`\n\n## Uses"
);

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

test("path-local auxiliary ownership prefers the nearest unique or index primary", () => {
  const modules = [
    { programPath: "genesis/list.md", primary: "src/pages/books/index.vue" },
    { programPath: "genesis/create.md", primary: "src/pages/books/new.vue" },
    { programPath: "genesis/service.md", primary: "packages/books/server.js" },
    { programPath: "genesis/greet.md", primary: "src/greet.js" }
  ];
  assert.equal(
    preferredAuxiliaryOwner(modules, "src/pages/books/listFilters.js"),
    "genesis/list.md"
  );
  assert.equal(
    preferredAuxiliaryOwner(modules, "packages/books/actions.js"),
    "genesis/service.md"
  );
  assert.equal(
    preferredAuxiliaryOwner(modules, "src/components/books/Form.vue"),
    null
  );
  assert.equal(
    preferredAuxiliaryOwner(modules, "src/greet/format.js"),
    "genesis/greet.md"
  );
});

test("ownership joins with Program while semantic projections remain ownership-free", async (t) => {
  const root = await validProject(t);
  const first = await checkProgram({ projectRoot: root, write: true });
  assert.equal(first.status, "ok", JSON.stringify(first, null, 2));
  assert.deepEqual(first.files[0].binding, {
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

test("ownership records whether a callable module is external or shared", async (t) => {
  const files = (boundary) => ({
    [PROGRAM_PATH]: GREETING_PROGRAM,
    [OWNERSHIP_PATH]: ownershipManifest(PROGRAM_PATH, [
      { path: IMPLEMENTATION_PATH, role: "primary" }
    ], boundary),
    [IMPLEMENTATION_PATH]: IMPLEMENTATION
  });
  const externalRoot = await createGitProject(t, files("external"));
  const external = await checkProgram({ projectRoot: externalRoot });
  assert.equal(external.status, "ok", JSON.stringify(external, null, 2));
  assert.equal(external.files[0].binding.boundary, "external");
  assert.equal(external.files[0].provides[0].externallyInvoked, true);
  assert.equal(diagnosticCodes(external).includes(
    "PROGRAM_SYMBOL_HAS_TOO_FEW_PRODUCTION_CONSUMERS"
  ), false);

  const sharedRoot = await createGitProject(t, files("shared"));
  const shared = await checkProgram({ projectRoot: sharedRoot });
  assert.equal(shared.status, "invalid");
  assert.equal(shared.files[0].binding.boundary, "shared");
  assert.equal(shared.files[0].provides[0].externallyInvoked, false);
  assert.equal(diagnosticCodes(shared).includes(
    "PROGRAM_SYMBOL_HAS_TOO_FEW_PRODUCTION_CONSUMERS"
  ), true);
});

test("new ownership manifests require and preserve reviewed boundary evidence", async (t) => {
  const evidence = [{
    kind: "package-export",
    source: "package.json",
    symbols: ["greet"],
    reason: "The package exports greet as a public entry point."
  }];
  const manifest = buildOwnershipManifest(PROGRAM_PATH, [], {
    boundary: "external",
    boundaryEvidence: evidence
  });
  assert.deepEqual(manifest, {
    schemaVersion: 3,
    programFile: PROGRAM_PATH,
    environment: "project",
    boundary: "external",
    boundaryEvidence: evidence,
    files: [{ path: IMPLEMENTATION_PATH, role: "primary" }]
  });
  assert.throws(
    () => buildOwnershipManifest(PROGRAM_PATH, [], { boundary: "external" }),
    (error) => error.code === "OWNERSHIP_BOUNDARY_EVIDENCE_REQUIRED"
  );

  const root = await createGitProject(t, {
    [PROGRAM_PATH]: GREETING_PROGRAM,
    [OWNERSHIP_PATH]: `${JSON.stringify(manifest, null, 2)}\n`,
    [IMPLEMENTATION_PATH]: IMPLEMENTATION
  }, { exports: "./src/greet.js" });
  const checked = await checkProgram({ projectRoot: root });
  assert.equal(checked.status, "ok", JSON.stringify(checked, null, 2));
  assert.deepEqual(checked.files[0].binding.boundaryEvidence, evidence);
});

test("ownership v4 canonically preserves the accepted public-surface ledger", () => {
  const programPath = "genesis/books.md";
  const publicSurfaces = [{
    kind: "http",
    identity: "GET /api/books",
    provideIds: ["@/books.md#listbooks"]
  }, {
    kind: "browser",
    identity: "/books",
    provideIds: ["@/books.md#bookspage"]
  }];
  const manifest = buildOwnershipManifest(programPath, [], {
    boundaryEvidence: [],
    environment: "browser",
    primaryPath: "src/pages/books.vue",
    publicSurfaces
  });
  assert.deepEqual(manifest, {
    schemaVersion: 4,
    programFile: programPath,
    environment: "browser",
    boundaryEvidence: [],
    publicSurfaces: [publicSurfaces[1], publicSurfaces[0]],
    files: [{ path: "src/pages/books.vue", role: "primary" }]
  });
  assert.deepEqual(migrateOwnershipManifest(manifest, {
    expectedProgramPath: programPath
  }), manifest);

  assert.throws(
    () => buildOwnershipManifest(programPath, [], {
      environment: "browser",
      primaryPath: "src/pages/books.vue",
      publicSurfaces: [publicSurfaces[1], publicSurfaces[1]]
    }),
    (error) => error.code === "OWNERSHIP_PUBLIC_SURFACE_INVALID"
  );
});

test("ownership v5 binds an exact Program revision and post-state Machine files", () => {
  const programRevision = `sha256:${"1".repeat(64)}`;
  const contentHash = `sha256:${"2".repeat(64)}`;
  const qualityPolicyHash = `sha256:${"3".repeat(64)}`;
  const manifest = buildOwnershipManifest(PROGRAM_PATH, [], {
    primaryPath: IMPLEMENTATION_PATH,
    publicSurfaces: [],
    programRevision,
    qualityPolicyHash,
    fileProvenance: [{
      path: IMPLEMENTATION_PATH,
      contentHash,
      mode: 0o100755
    }]
  });
  assert.deepEqual(manifest, {
    schemaVersion: 5,
    programFile: PROGRAM_PATH,
    environment: "project",
    programRevision,
    qualityPolicyHash,
    boundaryEvidence: [],
    publicSurfaces: [],
    files: [{
      path: IMPLEMENTATION_PATH,
      role: "primary",
      contentHash,
      mode: 0o100755
    }]
  });
  assert.deepEqual(migrateOwnershipManifest(manifest, {
    expectedProgramPath: PROGRAM_PATH
  }), manifest);
  assert.deepEqual(
    bindingProvenance(parseOwnershipManifestSource(
      `${JSON.stringify(manifest)}\n`,
      OWNERSHIP_PATH,
      PROGRAM_PATH
    )),
    {
      status: "proven",
      programRevision,
      qualityPolicyHash,
      files: [{
        path: IMPLEMENTATION_PATH,
        role: "primary",
        contentHash,
        mode: 0o100755
      }]
    }
  );
  const prePolicyIdentityV5 = structuredClone(manifest);
  delete prePolicyIdentityV5.qualityPolicyHash;
  assert.equal(
    bindingProvenance(parseOwnershipManifestSource(
      `${JSON.stringify(prePolicyIdentityV5)}\n`,
      OWNERSHIP_PATH,
      PROGRAM_PATH
    )).qualityPolicyHash,
    null
  );
  assert.deepEqual(bindingProvenance(buildOwnershipManifest(PROGRAM_PATH)), {
    status: "unproven",
    programRevision: null,
    qualityPolicyHash: null,
    files: [{
      path: IMPLEMENTATION_PATH,
      role: "primary",
      contentHash: null,
      mode: null
    }]
  });
  assert.throws(
    () => buildOwnershipManifest(PROGRAM_PATH, [], {
      boundary: "external",
      boundaryEvidence: [{
        kind: "legacy-binding",
        source: ".genesis/ownership/another-module.md.json",
        reason: "Preserved exact accepted schema-v1 boundary during provenance migration."
      }],
      primaryPath: IMPLEMENTATION_PATH
    }),
    (error) => error.code === "OWNERSHIP_BOUNDARY_EVIDENCE_INVALID"
  );
});

test("ownership v6 binds immutable resources without weakening v5 roles", () => {
  const programRevision = `sha256:${"1".repeat(64)}`;
  const qualityPolicyHash = `sha256:${"2".repeat(64)}`;
  const paths = {
    auxiliary: "src/greet/format.js",
    primary: IMPLEMENTATION_PATH,
    resource: "prompts/greeting.txt"
  };
  const states = new Map([
    [paths.primary, { contentHash: `sha256:${"3".repeat(64)}`, mode: 0o100755 }],
    [paths.auxiliary, { contentHash: `sha256:${"4".repeat(64)}`, mode: 0o100644 }],
    [paths.resource, { contentHash: `sha256:${"5".repeat(64)}`, mode: 0o100644 }]
  ]);
  const manifest = buildOwnershipManifest(PROGRAM_PATH, [paths.auxiliary], {
    primaryPath: paths.primary,
    publicSurfaces: [],
    programRevision,
    qualityPolicyHash,
    resourcePaths: [paths.resource],
    fileProvenance: [...states].map(([file, state]) => ({
      path: file,
      ...state
    }))
  });

  assert.equal(manifest.schemaVersion, 6);
  assert.deepEqual(manifest.files, [
    { path: paths.primary, role: "primary", ...states.get(paths.primary) },
    { path: paths.auxiliary, role: "auxiliary", ...states.get(paths.auxiliary) },
    { path: paths.resource, role: "resource", ...states.get(paths.resource) }
  ]);
  assert.deepEqual(ownershipResourcePaths(manifest), [paths.resource]);
  assert.deepEqual(migrateOwnershipManifest(manifest, {
    expectedProgramPath: PROGRAM_PATH
  }), manifest);
  assert.deepEqual(bindingProvenance(parseOwnershipManifestSource(
    `${JSON.stringify(manifest)}\n`,
    OWNERSHIP_PATH,
    PROGRAM_PATH
  )).files, manifest.files);

  assert.throws(
    () => buildOwnershipManifest(PROGRAM_PATH, [], {
      primaryPath: paths.primary,
      resourcePaths: [paths.resource]
    }),
    (error) => error.code === "OWNERSHIP_PROVENANCE_INVALID"
  );
  assert.throws(
    () => buildOwnershipManifest(PROGRAM_PATH, [paths.resource], {
      primaryPath: paths.primary,
      publicSurfaces: [],
      programRevision,
      qualityPolicyHash,
      resourcePaths: [paths.resource],
      fileProvenance: [
        { path: paths.primary, ...states.get(paths.primary) },
        { path: paths.resource, ...states.get(paths.resource) }
      ]
    }),
    (error) => error.code === "OWNERSHIP_PATH_DUPLICATE"
  );

  const mislabeledV5 = structuredClone(manifest);
  mislabeledV5.schemaVersion = 5;
  assert.throws(
    () => parseOwnershipManifestSource(
      `${JSON.stringify(mislabeledV5)}\n`,
      OWNERSHIP_PATH,
      PROGRAM_PATH
    ),
    (error) => error.code === "OWNERSHIP_MANIFEST_MALFORMED"
  );
  const emptyV6 = structuredClone(manifest);
  emptyV6.files = emptyV6.files.filter(({ role }) => role !== "resource");
  assert.throws(
    () => parseOwnershipManifestSource(
      `${JSON.stringify(emptyV6)}\n`,
      OWNERSHIP_PATH,
      PROGRAM_PATH
    ),
    (error) => error.code === "OWNERSHIP_MANIFEST_MALFORMED"
  );
});

test("Program ownership refuses stack-managed substrate paths", async (t) => {
  const root = await createGitProject(t, {
    ".genesis/substrate.json": `${JSON.stringify({
      schemaVersion: 1,
      strategy: "jskit-substrate@1",
      files: [{ path: "src/router.json", kind: "container" }]
    }, null, 2)}\n`
  });
  await assert.rejects(
    assertOwnershipFilesOutsideSubstrate(root, ["src/router.json"]),
    (error) => (
      error.code === "SUBSTRATE_OWNERSHIP_OVERLAP"
      && error.details.path === "src/router.json"
    )
  );
  const clean = await createGitProject(t);
  await assert.doesNotReject(
    assertOwnershipFilesOutsideSubstrate(clean, [IMPLEMENTATION_PATH])
  );
});

test("Program ownership refuses the selected live substrate inventory without a manifest", async (t) => {
  const source = '{"routes":[]}\n';
  const root = await createGitProject(t, {
    "src/router.json": source
  });
  const strategy = {
    id: "test-substrate@1",
    async inspect() {
      return {
        strategy: "test-substrate@1",
        complete: true,
        files: [{
          path: "src/router.json",
          kind: "projection",
          contentHash: sha256(source)
        }]
      };
    },
    async validateTransition() {
      assert.fail("ownership exclusion does not validate a transition");
    }
  };
  await assert.rejects(
    assertOwnershipFilesOutsideSubstrate(root, ["src/router.json"], {
      stack: {
        substrate: {
          component: "test",
          strategy: "test-substrate@1"
        }
      },
      substrateStrategies: [strategy]
    }),
    (error) => error.code === "SUBSTRATE_OWNERSHIP_OVERLAP"
      && error.details.path === "src/router.json"
      && error.details.strategy === "test-substrate@1"
  );
});

test("per-module Program revisions follow referenced types but ignore unrelated Program", async (t) => {
  const selectedPath = "genesis/format-item.md";
  const selected = `# Format item

## Boundary

\`library\`

## Uses

- Nothing outside this file.

## Provides

### \`formatItem()\`

#### Parameters

* \`item\`: a [Line item]

#### What it does

It returns the item name.

#### Returns

The item name.
`;
  const types = `# Types

## Uses

- Nothing outside this file.

## Provides

### \`Line item\`

A line containing an [Item name].

### \`Item name\`

A text item name.

### \`Unrelated record\`

An unrelated text value.
`;
  const about = `# About

## Boundary

\`document\`

## Uses

- Nothing outside this file.

## Provides

### \`About\`

The public About document.
`;
  const root = await createGitProject(t, {
    [selectedPath]: selected,
    "genesis/types.md": types,
    "genesis/about.md": about
  });
  const revision = async ({ environment = "project", stack = null } = {}) => {
    const modules = await readProgramGraph(root);
    const analysis = await analyzeProgramGraph(root, modules, {
      realizationEvidence: false
    });
    return expectedProgramRevision({
      analysis,
      environment,
      modules,
      programPath: selectedPath,
      stack
    });
  };
  const initial = await revision();
  assert.notEqual(await revision({ environment: "server" }), initial);
  const stackSource = `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Execution environments

### \`project\`

- Kind: \`project\`.

## Environment

- No environment variables were supplied.

## Decided

- Keep the fixture dependency-free.
`;
  const firstStackRevision = await revision({ stack: parseStackSource(stackSource) });
  const changedStackRevision = await revision({
    stack: parseStackSource(stackSource.replace("Node.js", "another runtime"))
  });
  assert.notEqual(changedStackRevision, firstStackRevision);
  const changedDecisionRevision = await revision({
    stack: parseStackSource(stackSource.replace(
      "Keep the fixture dependency-free.",
      "Use the reviewed runtime integration."
    ))
  });
  assert.notEqual(changedDecisionRevision, firstStackRevision);
  await fs.writeFile(path.join(root, "genesis/about.md"), about.replace(
    "public About document",
    "public product About document"
  ));
  assert.equal(await revision(), initial);
  await fs.writeFile(path.join(root, "genesis/types.md"), types.replace(
    "A text item name.",
    "A normalized text item name."
  ));
  assert.notEqual(await revision(), initial);
});

test("route evidence preserves its exact public resource", () => {
  const programPath = "genesis/settings.md";
  const evidence = [{
    kind: "route",
    source: "vite.config.mjs",
    resource: "/home/settings/general",
    symbols: ["GeneralSettingsPage"],
    reason: "The inspected file-router convention exposes this component at the exact route."
  }];
  const manifest = buildOwnershipManifest(programPath, [], {
    boundary: "external",
    boundaryEvidence: evidence,
    environment: "browser",
    primaryPath: "src/pages/home/settings/general/index.vue"
  });
  assert.deepEqual(manifest.boundaryEvidence, evidence);
  assert.throws(
    () => buildOwnershipManifest(programPath, [], {
      boundary: "external",
      boundaryEvidence: [{
        kind: "component",
        source: "src/pages/home/settings/general/index.vue",
        resource: "/home/settings/general",
        symbols: ["GeneralSettingsPage"],
        reason: "A non-route record must not claim a route resource."
      }],
      environment: "browser",
      primaryPath: "src/pages/home/settings/general/index.vue"
    }),
    (error) => error.code === "OWNERSHIP_BOUNDARY_EVIDENCE_INVALID"
  );
});

test("route-family ownership round-trips exact methods, templates, and canonical Provides", () => {
  const programPath = "genesis/books-service.md";
  const route = {
    kind: "route",
    source: "/api/books",
    resource: "/api/books/:bookId",
    method: "PATCH",
    provideIds: ["@/books-service.md#updatebook"],
    symbols: ["updateBook()"],
    reason: "Materializes the reviewed update route operation."
  };
  const manifest = buildOwnershipManifest(programPath, [], {
    boundary: "external",
    boundaryEvidence: [route],
    environment: "server",
    primaryPath: "src/server/books.js"
  });
  assert.deepEqual(manifest.boundaryEvidence, [route]);
  assert.deepEqual(migrateOwnershipManifest(manifest, {
    expectedProgramPath: programPath
  }), manifest);
  assert.deepEqual(migrateOwnershipManifest(structuredClone(manifest), {
    expectedProgramPath: programPath
  }), manifest);

  for (const mutate of [
    (evidence) => { evidence.method = "patch"; },
    (evidence) => { evidence.resource = "/api/books/:bookId?"; },
    (evidence) => { evidence.resource = "/api/debug"; },
    (evidence) => { evidence.provideIds = ["books-service#updatebook"]; }
  ]) {
    const malformed = structuredClone(route);
    mutate(malformed);
    assert.throws(
      () => buildOwnershipManifest(programPath, [], {
        boundary: "external",
        boundaryEvidence: [malformed],
        environment: "server",
        primaryPath: "src/server/books.js"
      }),
      (error) => error.code === "OWNERSHIP_BOUNDARY_EVIDENCE_INVALID"
    );
  }
});

test("transport evidence treats callable Markdown punctuation as presentation", () => {
  const matches = matchingTransportBoundaryEvidence({
    consumer: {
      boundaryEvidence: [{
        kind: "transport-client",
        source: "/api/health",
        symbols: ["serverHealth"],
        reason: "The browser reads server health through this route."
      }]
    },
    consumerSymbol: "serverHealth",
    provider: {
      boundaryEvidence: [{
        kind: "transport-server",
        source: "/api/health",
        symbols: ["createServer"],
        reason: "The server exposes health through this route."
      }]
    },
    providerSymbol: "createServer()"
  });

  assert.equal(matches.length, 1);
  assert.equal(matches[0].resource, "/api/health");
});

test("neutral Program has an explicit environment and primary realization", async (t) => {
  const programPath = "genesis/greeting.md";
  const manifestPath = ".genesis/ownership/greeting.md.json";
  const manifest = buildOwnershipManifest(programPath, [
    "config/greeting.js"
  ], {
    boundary: "external",
    boundaryEvidence: [{
      kind: "explicit-decision",
      source: "genesis/stack.md",
      reason: "The project exposes greeting as a public service."
    }],
    environment: "server",
    primaryPath: "server/greeting.js"
  });
  assert.deepEqual(manifest, {
    schemaVersion: 3,
    programFile: programPath,
    environment: "server",
    boundary: "external",
    boundaryEvidence: [{
      kind: "explicit-decision",
      source: "genesis/stack.md",
      reason: "The project exposes greeting as a public service."
    }],
    files: [
      { path: "server/greeting.js", role: "primary" },
      { path: "config/greeting.js", role: "auxiliary" }
    ]
  });
  assert.equal(ownershipPathFor(programPath), manifestPath);

  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Execution environments

### \`server\`

- Kind: \`server\`.

## Environment

- No environment variables were supplied.

## Decided

- Keep the fixture dependency-free.
`,
    [programPath]: NEUTRAL_GREETING_PROGRAM,
    [manifestPath]: `${JSON.stringify(manifest, null, 2)}\n`,
    "server/greeting.js": IMPLEMENTATION,
    "config/greeting.js": "export const greetingPrefix = \"Hello\";\n"
  });
  const checked = await checkProgram({ projectRoot: root });
  assert.equal(checked.status, "ok", JSON.stringify(checked, null, 2));
  assert.deepEqual(checked.files[0].binding, manifest);
});

test("neutral Program requires a realization and explicit primary", async (t) => {
  const serviceProgram = NEUTRAL_GREETING_PROGRAM.replace("`library`", "`service`");
  const missingRoot = await createGitProject(t, {
    "genesis/greeting.md": serviceProgram
  });
  const missing = await checkProgram({ projectRoot: missingRoot });
  assert.equal(missing.status, "ok");
  assert.equal(missing.program, "ok");
  assert.equal(missing.machine, "incomplete");
  assert.deepEqual(missing.unboundModules, ["genesis/greeting.md"]);
  assert.equal(diagnosticCodes(missing).includes("REALIZATION_MISSING"), false);

  const strict = await checkProgram({ projectRoot: missingRoot, realized: true });
  assert.equal(strict.status, "invalid");
  assert.equal(strict.program, "ok");
  assert.equal(strict.machine, "incomplete");
  assert.equal(diagnosticCodes(strict).includes("REALIZATION_MISSING"), true);

  assert.throws(
    () => buildOwnershipManifest("genesis/greeting.md", [], {
      environment: "server"
    }),
    (error) => error.code === "REALIZATION_PRIMARY_REQUIRED"
  );
  assert.throws(
    () => buildOwnershipManifest("genesis/greeting.md", [], {
      environment: "Server Runtime",
      primaryPath: "server/greeting.js"
    }),
    (error) => error.code === "REALIZATION_ENVIRONMENT_INVALID"
  );
});

test("legacy ownership migration is deterministic and idempotent", () => {
  const legacy = {
    schemaVersion: 1,
    genesisFile: PROGRAM_PATH,
    files: [
      { path: IMPLEMENTATION_PATH, role: "primary" },
      { path: "src/greet/format.js", role: "auxiliary" }
    ]
  };
  const first = migrateOwnershipManifest(legacy, {
    environment: "command-line",
    expectedProgramPath: PROGRAM_PATH
  });
  const second = migrateOwnershipManifest(first, {
    expectedProgramPath: PROGRAM_PATH
  });
  assert.deepEqual(second, first);
  assert.deepEqual(first, {
    schemaVersion: 3,
    programFile: PROGRAM_PATH,
    environment: "command-line",
    boundaryEvidence: [],
    files: [
      { path: IMPLEMENTATION_PATH, role: "primary" },
      { path: "src/greet/format.js", role: "auxiliary" }
    ]
  });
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
  assert.deepEqual(result.files[0].binding.files, [
    { path: IMPLEMENTATION_PATH, role: "primary" },
    { path: "vite.shared.mjs", role: "auxiliary" }
  ]);
});

test("ownership treats framework route punctuation as a literal exact path", async (t) => {
  const routePath = "src/greet/[name].js";
  const root = await validProject(t, {
    [OWNERSHIP_PATH]: ownershipManifest(PROGRAM_PATH, [
      { path: IMPLEMENTATION_PATH, role: "primary" },
      { path: routePath, role: "auxiliary" }
    ]),
    [routePath]: "export default function route() {}\n"
  });

  const result = await checkProgram({ projectRoot: root });
  assert.equal(result.status, "ok", JSON.stringify(result, null, 2));
  assert.equal(result.files[0].binding.files[1].path, routePath);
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

test("target-bound Genesis modules report incomplete ownership without invalidating Program", async (t) => {
  const root = await createGitProject(t, {
    [PROGRAM_PATH]: GREETING_PROGRAM,
    [IMPLEMENTATION_PATH]: IMPLEMENTATION
  }, { exports: "./src/greet.js" });
  const result = await checkProgram({ projectRoot: root });
  assert.equal(result.status, "ok");
  assert.equal(result.machine, "incomplete");
  assert.deepEqual(result.unboundModules, []);
  assert.equal(
    diagnosticCodes(result).includes("OWNERSHIP_MANIFEST_MISSING"),
    false
  );
  const strict = await checkProgram({ projectRoot: root, realized: true });
  assert.equal(strict.status, "invalid");
  assert.equal(strict.machine, "incomplete");
  assert.equal(
    diagnosticCodes(strict).includes("OWNERSHIP_MANIFEST_MISSING"),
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
