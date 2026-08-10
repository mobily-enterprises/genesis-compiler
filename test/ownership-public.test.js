import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { checkProgram, synchronizeFile } from "../src/index.js";
import {
  buildOwnershipManifest,
  matchingTransportBoundaryEvidence,
  migrateOwnershipManifest,
  ownershipPathFor
} from "../src/index/ownership.js";
import {
  GREETING_PROGRAM,
  createGitProject,
  ownershipManifest
} from "./oracle-helpers.js";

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
  assert.equal(external.files[0].ownership.boundary, "external");
  assert.equal(external.files[0].provides[0].externallyInvoked, true);
  assert.equal(diagnosticCodes(external).includes(
    "PROGRAM_SYMBOL_HAS_TOO_FEW_PRODUCTION_CONSUMERS"
  ), false);

  const sharedRoot = await createGitProject(t, files("shared"));
  const shared = await checkProgram({ projectRoot: sharedRoot });
  assert.equal(shared.status, "invalid");
  assert.equal(shared.files[0].ownership.boundary, "shared");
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
  assert.deepEqual(checked.files[0].ownership.boundaryEvidence, evidence);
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
  assert.deepEqual(checked.files[0].ownership, manifest);
});

test("neutral Program requires a realization and explicit primary", async (t) => {
  const serviceProgram = NEUTRAL_GREETING_PROGRAM.replace("`library`", "`service`");
  const missingRoot = await createGitProject(t, {
    "genesis/greeting.md": serviceProgram
  });
  const missing = await checkProgram({ projectRoot: missingRoot });
  assert.equal(missing.status, "ok");
  assert.equal(missing.program, "ok");
  assert.equal(missing.realization, "incomplete");
  assert.deepEqual(missing.unboundModules, ["genesis/greeting.md"]);
  assert.equal(diagnosticCodes(missing).includes("REALIZATION_MISSING"), false);

  const strict = await checkProgram({ projectRoot: missingRoot, realized: true });
  assert.equal(strict.status, "invalid");
  assert.equal(strict.program, "ok");
  assert.equal(strict.realization, "incomplete");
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
  assert.deepEqual(result.files[0].ownership.files, [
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
  assert.equal(result.files[0].ownership.files[1].path, routePath);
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
  assert.equal(result.realization, "incomplete");
  assert.deepEqual(result.unboundModules, []);
  assert.equal(
    diagnosticCodes(result).includes("OWNERSHIP_MANIFEST_MISSING"),
    false
  );
  const strict = await checkProgram({ projectRoot: root, realized: true });
  assert.equal(strict.status, "invalid");
  assert.equal(strict.realization, "incomplete");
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
