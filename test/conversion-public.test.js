import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  convertProject,
  inspectRealization,
  parseProgram,
  resolveStack,
  statusFile,
  synchronizeFile
} from "../src/index.js";
import {
  COMMAND_PROGRAM,
  GREETING_PROGRAM,
  createGitProject,
  git,
  ownershipManifest,
  report,
  writeConversionProposal,
  writeWorkspace
} from "./oracle-helpers.js";
import { discoverConversion } from "../src/index/conversion-inventory.js";
import {
  conversionActions,
  pendingAlignmentBlockers,
  rejectSyntheticServiceExports,
  reconcileSemanticOwnership,
  validateManagedStaticDefectRepairs
} from "../src/index/conversion-apply.js";
import { checkProgramTree } from "../src/index/check.js";
import {
  plannedSourceEnvironmentConflicts,
  validateCompletePlannedProgramGraph,
  validateDraftProgramUses
} from "../src/index/conversion-contract.js";
import {
  createCandidate,
  inspectCandidateWrites,
  removeCandidate
} from "../src/index/candidate.js";
import {
  buildConversionPlan,
  persistConversionPlan,
  requestConversionProposal,
  validateConversionProposal
} from "../src/index/conversion-plan.js";
import { gitContext, writeCheckpoint } from "../src/index/git.js";
import { parseProgramSource } from "../src/index/parser.js";
import { currentPairSnapshot } from "../src/index/snapshot.js";
import { sourceFactsForFile } from "../src/index/source.js";
import { resolveRealizationInput } from "../src/index/resolver.js";
import {
  parseStackSource,
  readTechnologyStack
} from "../src/index/stack.js";
import { pairFromInput, pathState } from "../src/index/utils.js";
import { validateSharedTypeEdits } from "../src/index/validate.js";

function readyProposal() {
  return {
    schemaVersion: 1,
    status: "ready",
    summary: "One public API module owns its private single-consumer helper.",
    modules: [{
      genesisFile: "genesis/src/api.js.md",
      primary: "src/api.js",
      files: [
        { source: "src/api.js", target: "src/api.js", role: "primary" },
        {
          source: "src/helper.js",
          target: "src/api/helper.js",
          role: "auxiliary"
        }
      ],
      publicSymbols: [{
        name: "run",
        kind: "function",
        reason: "exposed by the package boundary"
      }],
      implementationChanges: [
        "Move the single-consumer helper below the API module and keep it private."
      ],
      testMigrations: [{
        path: "test/api.test.js",
        reason: "Verify the result through run() instead of importing helper()."
      }],
      reason: "The package exposes one API and the helper has one production consumer."
    }],
    finalArtifacts: [],
    diagnostics: []
  };
}

function fixedAuxiliaryProposal() {
  const proposal = readyProposal();
  proposal.summary = "One public API owns its framework-fixed private helper in place.";
  proposal.modules[0].files[1].target = "src/helper.js";
  proposal.modules[0].implementationChanges = [];
  proposal.modules[0].testMigrations = [];
  proposal.modules[0].reason =
    "The package exposes one API; its single-consumer helper must remain at a fixed path.";
  return proposal;
}

function planner(proposal, calls) {
  return async ({ mode, workspaceRoot }) => {
    calls.push(mode);
    await writeConversionProposal(workspaceRoot, proposal);
    return report(mode, proposal.status === "blocked" ? "blocked" : "updated", proposal.summary, {
      implementationChanges: []
    });
  };
}

test("conversion repairs changed modules before adopting unchanged modules", () => {
  const module = (genesisFile, implementationChanges = []) => ({
    genesisFile,
    primary: genesisFile.replace(/^genesis\//u, "src/").replace(/\.md$/u, ".js"),
    files: [{
      source: genesisFile.replace(/^genesis\//u, "src/").replace(/\.md$/u, ".js"),
      target: genesisFile.replace(/^genesis\//u, "src/").replace(/\.md$/u, ".js"),
      role: "primary"
    }],
    publicSymbols: [],
    implementationChanges,
    testMigrations: []
  });
  const plan = {
    deterministicActions: [],
    sourceGraph: { edges: [] },
    semanticProposal: {
      modules: [
        module("genesis/a-consumer.md"),
        module("genesis/z-provider.md", ["Repair invalid generated syntax."])
      ],
      finalArtifacts: []
    }
  };

  assert.deepEqual(
    conversionActions(plan)
      .filter((action) => action.id.startsWith("implementation:"))
      .map((action) => [action.id, action.kind]),
    [
      ["implementation:genesis/z-provider.md", "align-module"],
      ["implementation:genesis/a-consumer.md", "adopt-module"]
    ]
  );
});

test("conversion repairs preserved Program providers before their consumers", () => {
  const module = (genesisFile) => ({
    genesisFile,
    primary: genesisFile.replace(/^genesis\//u, "src/").replace(/\.md$/u, ".js"),
    files: [{
      source: genesisFile.replace(/^genesis\//u, "src/").replace(/\.md$/u, ".js"),
      target: genesisFile.replace(/^genesis\//u, "src/").replace(/\.md$/u, ".js"),
      role: "primary"
    }],
    publicSymbols: [],
    implementationChanges: ["Align this generated implementation."],
    testMigrations: []
  });
  const plan = {
    deterministicActions: [],
    sourceGraph: { edges: [] },
    inventory: {
      unestablishedPrograms: [{
        genesisFile: "genesis/a-consumer.md",
        publicUses: [{
          symbol: "provide()",
          provider: "@/z-provider.md#provide"
        }]
      }, {
        genesisFile: "genesis/z-provider.md",
        publicUses: []
      }]
    },
    semanticProposal: {
      modules: [
        module("genesis/a-consumer.md"),
        module("genesis/z-provider.md")
      ],
      finalArtifacts: []
    }
  };

  assert.deepEqual(
    conversionActions(plan)
      .filter((action) => action.kind === "align-module")
      .map((action) => action.id),
    [
      "implementation:genesis/z-provider.md",
      "implementation:genesis/a-consumer.md"
    ]
  );

  const directlyAnchoredPlan = structuredClone(plan);
  directlyAnchoredPlan.inventory.anchoredPrograms =
    directlyAnchoredPlan.inventory.unestablishedPrograms;
  directlyAnchoredPlan.inventory.unestablishedPrograms = [];
  assert.deepEqual(
    conversionActions(directlyAnchoredPlan)
      .filter((action) => action.kind === "align-module")
      .map((action) => action.id),
    [
      "implementation:genesis/z-provider.md",
      "implementation:genesis/a-consumer.md"
    ]
  );
});

test("conversion aligns reviewed transport providers and known-invalid owners before consumers", () => {
  const transport = (kind) => ({
    kind,
    source: "/api/publishers",
    symbols: [kind === "transport-server" ? "listPublishers" : "publishers"],
    reason: "The reviewed browser and server realizations share this resource."
  });
  const module = ({
    boundaryEvidence = [],
    genesisFile,
    implementationChanges = ["Align the generated implementation."],
    primary
  }) => ({
    genesisFile,
    primary,
    boundaryEvidence,
    files: [{ source: primary, target: primary, role: "primary" }],
    publicSymbols: [],
    implementationChanges,
    testMigrations: []
  });
  const consumer = module({
    genesisFile: "genesis/a-publisher-page.md",
    primary: "src/pages/publishers.vue",
    boundaryEvidence: [transport("transport-client")]
  });
  const provider = module({
    genesisFile: "genesis/z-publisher-service.md",
    primary: "packages/publishers/provider.js",
    boundaryEvidence: [transport("transport-server")]
  });
  provider.files.push({
    source: "packages/publishers/actions.js",
    target: "packages/publishers/actions.js",
    role: "auxiliary"
  });
  provider.implementationChanges = [
    "Repair invalid generated syntax in packages/publishers/actions.js."
  ];
  const plan = {
    deterministicActions: [],
    sourceGraph: {
      diagnostics: [],
      edges: [],
      files: [{
        path: "packages/publishers/actions.js",
        diagnostics: [{
          code: "INVALID_IMPLEMENTATION",
          message: "JavaScript is not parseable."
        }]
      }]
    },
    semanticProposal: {
      modules: [consumer, provider],
      finalArtifacts: []
    }
  };

  assert.deepEqual(
    conversionActions(plan)
      .filter((action) => action.kind === "align-module")
      .map((action) => action.id),
    [
      "implementation:genesis/z-publisher-service.md",
      "implementation:genesis/a-publisher-page.md"
    ]
  );

  const defectOnlyPlan = structuredClone(plan);
  defectOnlyPlan.semanticProposal.modules.forEach((candidate) => {
    candidate.boundaryEvidence = [];
  });
  assert.deepEqual(
    conversionActions(defectOnlyPlan)
      .filter((action) => action.kind === "align-module")
      .map((action) => action.id),
    [
      "implementation:genesis/z-publisher-service.md",
      "implementation:genesis/a-publisher-page.md"
    ]
  );

  const active = {
    id: "implementation:genesis/a-publisher-page.md",
    kind: "align-module",
    candidate: {
      diagnostics: [{
        code: "INVALID_IMPLEMENTATION",
        message: "JavaScript is not parseable in packages/publishers/actions.js.",
        details: { file: "packages/publishers/actions.js" }
      }]
    }
  };
  assert.deepEqual(
    pendingAlignmentBlockers(plan, [], active),
    [{
      actionId: "implementation:genesis/z-publisher-service.md",
      genesisFile: "genesis/z-publisher-service.md",
      path: "packages/publishers/actions.js"
    }]
  );
  assert.deepEqual(
    pendingAlignmentBlockers(plan, [
      "implementation:genesis/z-publisher-service.md"
    ], active),
    []
  );
  assert.deepEqual(
    pendingAlignmentBlockers(plan, [], {
      ...active,
      candidate: {
        diagnostics: [{
          code: "INVALID_IMPLEMENTATION",
          message: "The active module is invalid.",
          details: { file: "src/pages/publishers.vue" }
        }]
      }
    }),
    []
  );
});

test("conversion detaches preserved implementation-only consumers before narrowing their future owner", () => {
  const createModule = {
    genesisFile: "genesis/create-page.md",
    primary: "src/pages/create.vue",
    programDisposition: "preserve",
    files: [{
      source: "src/pages/create.vue",
      target: "src/pages/create.vue",
      role: "primary"
    }, {
      source: "src/components/SharedForm.vue",
      target: "src/components/SharedForm.vue",
      role: "auxiliary"
    }],
    publicSymbols: [],
    implementationChanges: ["Keep the form private to the create page."],
    testMigrations: []
  };
  const editModule = {
    genesisFile: "genesis/edit-page.md",
    primary: "src/pages/edit.vue",
    programDisposition: "preserve",
    files: [{
      source: "src/pages/edit.vue",
      target: "src/pages/edit.vue",
      role: "primary"
    }],
    publicSymbols: [],
    implementationChanges: ["Remove the implementation-only SharedForm import."],
    testMigrations: []
  };
  const plan = {
    deterministicActions: [],
    sourceGraph: {
      edges: [{
        from: "src/pages/edit.vue",
        names: ["default"],
        test: false,
        to: "src/components/SharedForm.vue"
      }]
    },
    inventory: {
      unestablishedPrograms: [
        { genesisFile: createModule.genesisFile, publicUses: [] },
        { genesisFile: editModule.genesisFile, publicUses: [] }
      ]
    },
    semanticProposal: {
      modules: [createModule, editModule],
      finalArtifacts: []
    }
  };

  assert.deepEqual(
    conversionActions(plan)
      .filter((action) => action.kind === "align-module")
      .map((action) => action.id),
    [
      "implementation:genesis/edit-page.md",
      "implementation:genesis/create-page.md"
    ]
  );
});

test("conversion rejects synthetic service exports only for an original external binding", async (t) => {
  const programPath = "genesis/books-service.md";
  const parsed = parseProgramSource(`# Books service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`createBook()\`

#### Parameters

* \`input\`: the book input

#### What it does

It exposes action \`books.create\` and creates the requested book.

#### Returns

The created book.
`, { programPath });
  const root = await createGitProject(t, {
    "legacy/provider.js": "export class BooksProvider {}\n",
    "legacy/actions.js": "export const actions = [{ id: `books.create` }];\n"
  });
  const candidate = path.join(root, "candidate");
  await writeWorkspace(
    candidate,
    "src/books.js",
    "export function createBook(input) { return input; }\n"
  );
  const module = {
    genesisFile: programPath,
    boundaryEvidence: [],
    files: [{
      source: "legacy/provider.js",
      target: "src/books.js",
      role: "primary"
    }, {
      source: "legacy/actions.js",
      target: "src/books/actions.js",
      role: "auxiliary"
    }]
  };
  await assert.rejects(
    rejectSyntheticServiceExports(
      root,
      candidate,
      { programPath, implementationPath: "src/books.js" },
      parsed,
      module
    ),
    (error) => (
      error.code === "CONVERSION_MODULE_INVALID"
      && error.details.addedExports.includes("createBook")
    )
  );

  const directlyExportedModule = {
    ...module,
    files: [module.files[0]]
  };
  await assert.doesNotReject(rejectSyntheticServiceExports(
    root,
    candidate,
    { programPath, implementationPath: "src/books.js" },
    parsed,
    directlyExportedModule
  ));

  await writeWorkspace(
    root,
    "legacy/comment-only.js",
    "// The historical notes call it 'books.create' but define no action.\n"
  );
  const commentOnlyModule = {
    ...module,
    files: [module.files[0], {
      source: "legacy/comment-only.js",
      target: "src/books/comment-only.js",
      role: "auxiliary"
    }]
  };
  await assert.doesNotReject(rejectSyntheticServiceExports(
    root,
    candidate,
    { programPath, implementationPath: "src/books.js" },
    parsed,
    commentOnlyModule
  ));
});

async function sourceOnlyProject(t) {
  return createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Environment

- No environment variables were supplied.

## Decided

- Keep test fixtures dependency-free.

### Genesis structure

- This is the complete technology-specific conversion contract.
- Treat \`src/api.js\` as the package boundary and its single-consumer helper
  as private implementation owned by that boundary.

### Commands

- Prepare \`dependencies\`: \`node\` \`-e\` \`process.stdout.write("prepared")\`
- Verify \`tests\`: \`node\` \`test/api.test.js\`

### Context

- [Conversion conventions](project:docs/conversion.md)
`,
    "docs/conversion.md": "Preserve mature implementation behavior and formatting.\n",
    "src/api.js": [
      "import { helper } from './helper.js';",
      "export function run(value) { return helper(value); }",
      ""
    ].join("\n"),
    "src/helper.js": "export function helper(value) { return value * 2; }\n",
    "test/api.test.js": [
      "import assert from 'node:assert/strict';",
      "import { helper } from '../src/helper.js';",
      "assert.equal(helper(2), 4);",
      ""
    ].join("\n"),
    "native/engine.c": "int engine(void) { return 1; }\n",
    "data/catalog.txt": "alpha\n",
    "dist/generated.js": "export const generated = true;\n"
  }, {
    exports: "./src/api.js",
    scripts: {
      test: "node --test test/*.test.js"
    }
  });
}

test("package boundary inventory preserves exports without repository consumers", async (t) => {
  const root = await sourceOnlyProject(t);
  await writeWorkspace(root, "src/api.js", [
    "import { helper } from './helper.js';",
    "export function run(value) { return helper(value); }",
    "export function externallyConsumedOnly(value) { return value; }",
    ""
  ].join("\n"));
  const context = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: ["src/api.js"],
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  const entrypoint = discovery.source.files.find(
    (file) => file.path === "src/api.js"
  );
  assert.deepEqual(
    entrypoint.exports
      .filter((entry) => entry.publicCandidate)
      .map((entry) => entry.name)
      .sort(),
    ["externallyConsumedOnly", "run"]
  );
  assert.deepEqual(
    entrypoint.boundaryEvidence.find(
      (evidence) => evidence.kind === "package-export"
    ).symbols,
    ["externallyConsumedOnly", "run"]
  );
});

test("ready conversion plans must acknowledge each obvious managed static defect", async (t) => {
  const root = await sourceOnlyProject(t);
  await writeWorkspace(root, "src/api.js", [
    "import { helper } from './helper.js';",
    "const unusedRuntime = helper(1);",
    "export function run(value) { return helper(value); }",
    ""
  ].join("\n"));
  const context = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: ["src"],
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  assert.deepEqual(
    discovery.source.files.find((file) => file.path === "src/api.js")
      .diagnostics.map((entry) => [entry.code, entry.details.binding]),
    [["UNUSED_TOP_LEVEL_BINDING", "unusedRuntime"]]
  );
  const packageEvidence = discovery.source.files.find(
    (file) => file.path === "src/api.js"
  ).boundaryEvidence.find((entry) => entry.kind === "package-export");
  const proposal = {
    schemaVersion: 3,
    status: "ready",
    summary: "Adopt the package API and its private helper.",
    modules: [{
      genesisFile: "genesis/api.md",
      primary: "src/api.js",
      environment: "project",
      publicBoundary: "library",
      boundary: "external",
      boundaryEvidence: [packageEvidence],
      files: [{
        source: "src/api.js",
        target: "src/api.js",
        role: "primary"
      }, {
        source: "src/helper.js",
        target: "src/helper.js",
        role: "auxiliary"
      }],
      publicSymbols: [{
        name: "run",
        kind: "function",
        reason: "The package exports run.",
        evidence: [packageEvidence]
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The package API owns its single-consumer helper."
    }],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
    diagnostics: []
  };
  assert.throws(
    () => validateConversionProposal(proposal, discovery, { technologyStack }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && error.details?.defects?.some((entry) => (
        entry.path === "src/api.js"
        && entry.binding === "unusedRuntime"
      ))
    )
  );
  proposal.modules[0].implementationChanges = [
    "Remove unusedRuntimeOther from src/api.js.bak."
  ];
  assert.throws(
    () => validateConversionProposal(proposal, discovery, { technologyStack }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && error.details?.defects?.some((entry) => (
        entry.path === "src/api.js"
        && entry.binding === "unusedRuntime"
      ))
    ),
    "longer near-match paths and bindings do not acknowledge a defect"
  );
  proposal.modules[0].implementationChanges = [
    "Remove unusedRuntime from src/api.js while preserving the helper call only if its side effect is meaningful."
  ];
  assert.doesNotThrow(
    () => validateConversionProposal(proposal, discovery, { technologyStack })
  );
});

test("implementation alignment proves promised unused-binding repairs", async (t) => {
  const root = await createGitProject(t, {
    "src/api.js": [
      "const unusedRuntime = 1;",
      "export function run(value) { return value; }",
      ""
    ].join("\n")
  });
  const module = {
    genesisFile: "genesis/api.md",
    files: [{
      source: "src/api.js",
      target: "src/api.js",
      role: "primary"
    }]
  };

  await assert.rejects(
    validateManagedStaticDefectRepairs(root, module),
    (error) => (
      error.code === "CONVERSION_MODULE_INVALID"
      && error.details.defects.length === 1
      && error.details.defects[0].path === "src/api.js"
      && error.details.defects[0].binding === "unusedRuntime"
    )
  );

  await writeWorkspace(
    root,
    "src/api.js",
    "export function run(value) { return value; }\n"
  );
  await assert.doesNotReject(
    validateManagedStaticDefectRepairs(root, module)
  );
});

test("conversion static analysis counts Vue template references but reports unused setup bindings", async (t) => {
  const root = await createGitProject(t, {
    "src/Page.vue": `<script setup>
const heading = 'Publishers'
const accent = 'rebeccapurple'
const unusedRecords = []
</script>

<template><h1>{{ heading }}</h1></template>
<style scoped>h1 { color: v-bind(accent); }</style>
`
  });
  const facts = await sourceFactsForFile(
    root,
    "src/Page.vue",
    { reportUnusedTopLevel: true }
  );
  assert.deepEqual(
    facts.diagnostics.map((entry) => [entry.code, entry.details.binding]),
    [["UNUSED_TOP_LEVEL_BINDING", "unusedRecords"]]
  );
  const ordinaryFacts = await sourceFactsForFile(root, "src/Page.vue");
  assert.equal(
    ordinaryFacts.diagnostics.some(
      (entry) => entry.code === "UNUSED_TOP_LEVEL_BINDING"
    ),
    false,
    "unused-binding lint remains scoped to conversion discovery"
  );
});

test("conversion static analysis counts JSX component references", async (t) => {
  const root = await createGitProject(t, {
    "src/Page.js": [
      "const PageHeading = () => <h1>Publishers</h1>;",
      "const Namespace = { Page: PageHeading };",
      "const Page = () => <h2>Unused</h2>;",
      "const unusedRecords = [];",
      "export function PublishersPage() { return <><PageHeading /><Namespace.Page /></>; }",
      ""
    ].join("\n")
  });
  const facts = await sourceFactsForFile(
    root,
    "src/Page.js",
    { reportUnusedTopLevel: true }
  );
  assert.deepEqual(
    facts.diagnostics.map((entry) => [entry.code, entry.details.binding]),
    [
      ["UNUSED_TOP_LEVEL_BINDING", "Page"],
      ["UNUSED_TOP_LEVEL_BINDING", "unusedRecords"]
    ]
  );
});

test("conversion static analysis checks inline HTML scripts", async (t) => {
  const root = await createGitProject(t, {
    "index.html": [
      "<!doctype html>",
      "<html><body onload=\"showHeading(heading)\">",
      "<script>",
      "const heading = 'Publishers';",
      "const unusedRecords = [];",
      "</script>",
      "</body></html>",
      ""
    ].join("\n")
  });
  const facts = await sourceFactsForFile(
    root,
    "index.html",
    { reportUnusedTopLevel: true }
  );
  assert.deepEqual(
    facts.diagnostics.map((entry) => [entry.code, entry.details.binding]),
    [["UNUSED_TOP_LEVEL_BINDING", "unusedRecords"]]
  );
});

test("an unrelated shared-types file permits only referenced additive draft types", async (t) => {
  const existingTypes = `# Types

## Uses

- Nothing outside this file.

## Provides

### \`Existing\`

An existing shared record.
`;
  const featureProgram = `# Feature

## Boundary

\`library\`

## Uses

- Nothing outside this file.

## Provides

### \`createFeature()\`

#### Parameters

* \`input\`: an [Added]

#### What it does

It returns \`input\`.

#### Returns

The [Added] input.
`;
  const root = await createGitProject(t, {
    "genesis/feature.md": featureProgram,
    "genesis/types.md": existingTypes
  });
  const candidate = path.join(root, "candidate");
  await writeWorkspace(candidate, "genesis/feature.md", featureProgram);
  const addedType = `
### \`Added\`

A newly referenced feature record.
`;
  await writeWorkspace(
    candidate,
    "genesis/types.md",
    `${existingTypes.trimEnd()}\n${addedType}`
  );
  await assert.doesNotReject(validateSharedTypeEdits(
    root,
    candidate,
    { programPath: "genesis/feature.md" },
    { existingDefinitionsFrozen: true }
  ));

  await writeWorkspace(
    candidate,
    "genesis/types.md",
    `${existingTypes.replace("An existing shared record.", "A changed record.").trimEnd()}\n${addedType}`
  );
  await assert.rejects(
    validateSharedTypeEdits(
      root,
      candidate,
      { programPath: "genesis/feature.md" },
      { existingDefinitionsFrozen: true }
    ),
    (error) => (
      error.code === "INVALID_PROGRAM"
      && error.details.diagnostics.some(
        (entry) => entry.code === "UNRELATED_SHARED_TYPE_CHANGED"
      )
    )
  );
});

test("stack guidance and exact generator markers protect sparse feature evidence", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Environment

- No environment variables were supplied.

## Decided

### Genesis structure

- A structured generator marker for the selected package in
  \`src/placement.js\` records retained navigation evidence for that feature.
`,
    "src/placement.js": "export const placements = [];\n"
  });
  const anchor = "packages/publishers/package.descriptor.mjs";
  const marker = "// jskit:crud-ui-generator.page.link:home:/publishers";
  const hint = "JSKIT generated the complete Publishers CRUD.";
  await writeWorkspace(
    root,
    anchor,
    "export default { id: 'publishers' };\n"
  );
  await writeWorkspace(
    root,
    "src/placement.js",
    `export const placements = [];\n${marker}\n`
  );

  const context = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const discover = () => discoverConversion({
    projectRoot: root,
    paths: [anchor],
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  const discovery = await discover();
  assert.deepEqual(technologyStack.contextFiles, []);
  assert.deepEqual(discovery.stackContextPaths, []);
  assert.deepEqual(
    discovery.source.files.find((file) => file.path === "src/placement.js")
      .generatorMarkers,
    [marker]
  );

  const frameworkEvidence = {
    kind: "framework-entry",
    source: anchor,
    symbols: ["default"],
    reason: "The selected descriptor is the generated package entrypoint."
  };
  const proposal = {
    schemaVersion: 3,
    status: "ready",
    summary: "Adopt the generated Publishers package and retain its placement record.",
    modules: [{
      genesisFile: "genesis/publishers-package.md",
      primary: anchor,
      environment: "project",
      publicBoundary: "plugin",
      boundary: "external",
      boundaryEvidence: [frameworkEvidence],
      files: [{ source: anchor, target: anchor, role: "primary" }],
      publicSymbols: [{
        name: "default",
        kind: "value",
        reason: "The framework loads the generated package descriptor.",
        evidence: [frameworkEvidence]
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The selected descriptor is a framework package boundary."
    }],
    finalArtifacts: [],
    anchorExpansion: [{
      path: "src/placement.js",
      anchor,
      disposition: "retained-evidence",
      evidence: [{
        kind: "stack-guidance",
        source: "genesis/stack.md",
        reason: "The selected stack identifies the shared placement registry as retained generator evidence."
      }]
    }],
    unrelatedPaths: [],
    diagnostics: []
  };

  const validated = validateConversionProposal(proposal, discovery, {
    compilationHints: [hint],
    technologyStack
  });
  assert.equal(
    validated.anchorExpansion[0].evidence[0].source,
    "genesis/stack.md"
  );

  const unselectedGuidance = structuredClone(proposal);
  unselectedGuidance.anchorExpansion[0].evidence[0].source =
    "docs/not-selected.md";
  assert.throws(
    () => validateConversionProposal(unselectedGuidance, discovery, {
      compilationHints: [hint],
      technologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /stack guidance that was not selected/u.test(error.message)
      && error.details.selectedStackGuidance.includes("genesis/stack.md")
    )
  );

  const falselyUnrelated = structuredClone(proposal);
  falselyUnrelated.anchorExpansion = [];
  falselyUnrelated.unrelatedPaths = [{
    path: "src/placement.js",
    reason: "Incorrectly classifies the generated Publishers placement as unrelated."
  }];
  assert.throws(
    () => validateConversionProposal(falselyUnrelated, discovery, {
      compilationHints: [hint],
      technologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /selected feature marker/u.test(error.message)
      && error.details.path === "src/placement.js"
      && error.details.anchor === anchor
      && error.details.marker === marker
    )
  );

  const unrelatedProposal = structuredClone(falselyUnrelated);
  await writeWorkspace(
    root,
    "src/placement.js",
    "export const placements = [];\n// jskit:crud-ui-generator.page.link:home:/publishers-v2\n"
  );
  const nearCollision = await discover();
  assert.doesNotThrow(() => validateConversionProposal(
    unrelatedProposal,
    nearCollision,
    { compilationHints: [hint], technologyStack }
  ));

  await writeWorkspace(
    root,
    "src/placement.js",
    "export const placements = [];\n// The generator documentation mentions publishers.\n"
  );
  const ordinaryProse = await discover();
  assert.deepEqual(
    ordinaryProse.source.files.find((file) => file.path === "src/placement.js")
      .generatorMarkers,
    []
  );
  assert.doesNotThrow(() => validateConversionProposal(
    unrelatedProposal,
    ordinaryProse,
    { compilationHints: [hint], technologyStack }
  ));
});

function apiProgram() {
  return `# Public API

Transforms values through the package's public operation.

## Uses

- Nothing outside this file.

## Provides

### \`run()\`

#### Parameters

* \`value\`: a number to transform

#### What it does

It returns twice \`value\`.

#### Returns

The transformed number.
`;
}

function neutralApiProgram() {
  return apiProgram().replace(
    "\n## Uses",
    "\n## Boundary\n\n`library`\n\n## Uses"
  );
}

function convertingRunner(calls) {
  return async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      calls.push("plan");
      assert.match(prompt, /"technologyStack"/u);
      assert.match(prompt, /transport-client/u);
      assert.match(prompt, /transport-server/u);
      assert.match(prompt, /One proposed module represents one public-boundary kind/u);
      assert.match(prompt, /framework descriptor with a `plugin` boundary that registers the service/u);
      assert.doesNotMatch(prompt, /classify the complete capability in that\s+runtime environment/u);
      assert.match(prompt, /Use JavaScript modules running on Node\.js/u);
      assert.match(prompt, /Preserve mature implementation behavior and formatting/u);
      assert.match(prompt, /complete technology-specific conversion contract/u);
      assert.match(prompt, /Do not search the network, the host filesystem/u);
      assert.match(prompt, /Do not locate, install, or run Genesis/u);
      await writeConversionProposal(workspaceRoot, readyProposal());
      return report(mode, "updated", "Planned one API module.", {
        implementationChanges: []
      });
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    assert.match(prompt, /BEGIN UNTRUSTED CONVERSION CAPSULE/u);
    assert.match(prompt, /"technologyStack"/u);
    assert.match(prompt, /Use JavaScript modules running on Node\.js/u);
    assert.match(prompt, /Preserve mature implementation behavior and formatting/u);
    assert.match(prompt, /complete technology-specific conversion contract/u);
    assert.match(prompt, /Do not search the network, host filesystem/u);
    assert.match(prompt, /Do not locate, install, or run Genesis/u);
    assert.match(prompt, /"path": "src\/api\.js"/u);
    assert.match(prompt, /export function run\(value\)/u);
    if (context.task === "draft-program") {
      calls.push("program");
      assert.match(prompt, /EXISTING-CODEBASE PROGRAM DRAFTER/u);
      await writeWorkspace(workspaceRoot, "genesis/src/api.js.md", apiProgram());
      return report(mode, "updated", "Drafted the reviewed API Program.");
    }
    assert.equal(context.task, "align-implementation");
    calls.push("implementation");
    assert.match(prompt, /EXISTING-CODEBASE IMPLEMENTATION ALIGNER/u);
    const helper = await fs.readFile(path.join(workspaceRoot, "src/helper.js"), "utf8");
    await writeWorkspace(workspaceRoot, "src/api/helper.js", helper);
    await fs.rm(path.join(workspaceRoot, "src/helper.js"));
    await writeWorkspace(
      workspaceRoot,
      "src/api.js",
      [
        "import { helper } from './api/helper.js';",
        "export function run(value) { return helper(value); }",
        ""
      ].join("\n")
    );
    await writeWorkspace(
      workspaceRoot,
      "test/api.test.js",
      [
        "import assert from 'node:assert/strict';",
        "import { run } from '../src/api.js';",
        "assert.equal(run(2), 4);",
        ""
      ].join("\n")
    );
    return report(mode, "updated", "Aligned the reviewed API implementation.");
  };
}

test("candidate inspection discards deterministic Genesis validation artifacts only", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": "# Stack\n\nNode.js.\n",
    ".genesis/index/existing.js.md.json": "{\"before\":true}\n",
    ".genesis/stack.json": "{\"before\":true}\n"
  });
  const candidate = await createCandidate(
    root,
    { purpose: "generated-validation-artifact-test" },
    [
      "genesis/stack.md",
      ".genesis/index/existing.js.md.json",
      ".genesis/stack.json"
    ]
  );
  t.after(async () => removeCandidate(candidate));

  await writeWorkspace(
    candidate.workspaceRoot,
    "genesis/src/example.js.md",
    apiProgram()
  );
  await writeWorkspace(
    candidate.workspaceRoot,
    ".genesis/index/existing.js.md.json",
    "{\"after\":true}\n"
  );
  await writeWorkspace(
    candidate.workspaceRoot,
    ".genesis/index/src/example.js.md.json",
    "{\"generated\":true}\n"
  );
  await writeWorkspace(
    candidate.workspaceRoot,
    ".genesis/stack.json",
    "{\"after\":true}\n"
  );
  await writeWorkspace(
    candidate.workspaceRoot,
    ".genesis/report-run.json",
    "{\"generated\":true}\n"
  );

  const writes = await inspectCandidateWrites(
    candidate,
    ["genesis/src/example.js.md"],
    []
  );
  assert.deepEqual(writes.changed, ["genesis/src/example.js.md"]);
  assert.deepEqual(
    new Set(writes.discardedGenerated),
    new Set([
      ".genesis/index/existing.js.md.json",
      ".genesis/index/src/example.js.md.json",
      ".genesis/report-run.json",
      ".genesis/stack.json"
    ])
  );
  assert.equal(
    await fs.readFile(
      path.join(candidate.workspaceRoot, ".genesis/index/existing.js.md.json"),
      "utf8"
    ),
    "{\"before\":true}\n"
  );
  assert.equal(
    await fs.readFile(
      path.join(candidate.workspaceRoot, ".genesis/stack.json"),
      "utf8"
    ),
    "{\"before\":true}\n"
  );
  await assert.rejects(
    fs.stat(path.join(
      candidate.workspaceRoot,
      ".genesis/index/src/example.js.md.json"
    )),
    /ENOENT/u
  );

  await writeWorkspace(
    candidate.workspaceRoot,
    ".genesis/ownership/forbidden.json",
    "{}\n"
  );
  await assert.rejects(
    inspectCandidateWrites(
      candidate,
      ["genesis/src/example.js.md"],
      []
    ),
    (error) => (
      error.code === "ATOMIC_WRITE_BOUNDARY_VIOLATION"
      && error.details.forbidden.includes(".genesis/ownership/forbidden.json")
    )
  );
});

function twoModuleProposal() {
  const module = (name) => ({
    genesisFile: `genesis/src/${name}.js.md`,
    primary: `src/${name}.js`,
    files: [{
      source: `src/${name}.js`,
      target: `src/${name}.js`,
      role: "primary"
    }],
    publicSymbols: [{
      name,
      kind: "function",
      reason: `exposed by the package ${name} boundary`
    }],
    implementationChanges: [],
    testMigrations: [],
    reason: `The package exposes ${name} as an independent public boundary.`
  });
  return {
    schemaVersion: 1,
    status: "ready",
    summary: "Two independent package modules.",
    modules: [module("alpha"), module("beta")],
    finalArtifacts: [],
    diagnostics: []
  };
}

function simpleProgram(name) {
  return `# ${name}

## Uses

- Nothing outside this file.

## Provides

### \`${name}()\`

#### Parameters

* \`value\`: input text

#### What it does

It returns \`value\` unchanged.

#### Returns

The input text.
`;
}

function dependentProgram(name, dependency) {
  return `# ${name}

## Uses

- [\`${dependency}()\`](@/src/${dependency}.js.md#${dependency})

## Provides

### \`${name}()\`

#### Parameters

* \`value\`: input text

#### What it does

It calls \`${dependency}()\` with \`value\` and returns the result.

#### Returns

The text returned by \`${dependency}()\`.
`;
}

function typedProgram(name, typeName) {
  return `# ${name}

## Uses

- Nothing outside this file.

## Provides

### \`${name}()\`

#### Parameters

* \`value\`: a [${typeName}]

#### What it does

It returns \`value\` unchanged.

#### Returns

The same [${typeName}].
`;
}

function sharedTypes(names) {
  return `# Project types

## Uses

- Nothing outside this file.

## Provides

${names.map((name) => `### \`${name}\`

A record containing a text \`value\` field.
`).join("\n")}`;
}

async function fileState(root, relative) {
  try {
    const absolute = path.join(root, relative);
    const info = await fs.lstat(absolute);
    if (info.isSymbolicLink()) {
      return { exists: true, symlink: true, hash: null, mode: null };
    }
    if (!info.isFile()) {
      return { exists: true, special: true, hash: null, mode: null };
    }
    const source = await fs.readFile(absolute);
    return {
      exists: true,
      hash: `sha256:${createHash("sha256").update(source).digest("hex")}`,
      mode: (info.mode & 0o111) === 0 ? 0o100644 : 0o100755
    };
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
      return { exists: false, hash: null, mode: null };
    }
    throw error;
  }
}

test("schema-version-two conversion creates a neutral Program and explicit realization", async (t) => {
  const root = await sourceOnlyProject(t);
  const proposal = {
    schemaVersion: 2,
    status: "ready",
    summary: "Adopt the public API under a neutral Program identity.",
    modules: [{
      genesisFile: "genesis/public-api.md",
      primary: "src/api.js",
      environment: "project",
      publicBoundary: "library",
      files: [
        { source: "src/api.js", target: "src/api.js", role: "primary" },
        { source: "src/helper.js", target: "src/helper.js", role: "auxiliary" }
      ],
      publicSymbols: [{
        name: "run",
        kind: "function",
        reason: "exposed by the package boundary"
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The package exposes one public library capability."
    }],
    finalArtifacts: [{
      path: "native/engine.c",
      reason: "The unsupported native engine remains a reviewed final source artifact."
    }],
    diagnostics: []
  };
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    assert.equal(context.module.genesisFile, "genesis/public-api.md");
    assert.equal(context.module.environment, "project");
    assert.equal(context.module.publicBoundary, "library");
    await writeWorkspace(
      workspaceRoot,
      "genesis/public-api.md",
      neutralApiProgram()
    );
    return report(mode, "updated", "Drafted the neutral public API.");
  };

  await convertProject({ projectRoot: root, runner });
  const converted = await convertProject({
    projectRoot: root,
    runner,
    write: true
  });
  assert.equal(converted.status, "completed");
  const realization = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/ownership/public-api.md.json"),
    "utf8"
  ));
  assert.equal(realization.schemaVersion, 3);
  assert.equal(realization.programFile, "genesis/public-api.md");
  assert.equal(realization.environment, "project");
  assert.deepEqual(realization.files, [
    { path: "src/api.js", role: "primary" },
    { path: "src/helper.js", role: "auxiliary" }
  ]);
  assert.equal(
    (await inspectRealization({
      projectRoot: root,
      inputPath: "src/helper.js"
    })).programFile,
    "genesis/public-api.md"
  );
});

test("a neutral command keeps its reviewed identity instead of inheriting the target filename", async (t) => {
  const root = await createGitProject(t, {
    "bin/server.js": "#!/usr/bin/env node\nprocess.exitCode = 0;\n"
  }, {
    scripts: {
      start: "node ./bin/server.js"
    }
  });
  const proposal = {
    schemaVersion: 2,
    status: "ready",
    summary: "Adopt the server launcher under its semantic command identity.",
    modules: [{
      genesisFile: "genesis/server-command.md",
      primary: "bin/server.js",
      environment: "project",
      publicBoundary: "command",
      files: [{
        source: "bin/server.js",
        target: "bin/server.js",
        role: "primary"
      }],
      publicSymbols: [{
        name: "WarehouseServer",
        kind: "command",
        reason: "starts the warehouse application process"
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The process launcher is an independently invoked command."
    }],
    finalArtifacts: [],
    diagnostics: []
  };
  const program = `# Warehouse server command

## Boundary

\`command\`

## Uses

- Nothing outside this file.

## Provides

### \`WarehouseServer\`

#### Parameters

No parameters.

#### What it does

It starts the warehouse application process.

#### Returns

No direct value; the process status reports whether startup succeeded.
`;
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    assert.equal(context.module.publicSymbols[0].name, "WarehouseServer");
    await writeWorkspace(workspaceRoot, "genesis/server-command.md", program);
    return report(mode, "updated", "Drafted the semantic server command.");
  };

  await convertProject({ projectRoot: root, runner });
  const converted = await convertProject({
    projectRoot: root,
    runner,
    write: true
  });

  assert.equal(converted.status, "completed");
  assert.equal(
    await fs.readFile(path.join(root, "genesis/server-command.md"), "utf8"),
    program
  );
  const realization = await inspectRealization({
    projectRoot: root,
    inputPath: "genesis/server-command.md"
  });
  assert.equal(realization.primary, "bin/server.js");
  assert.equal(realization.targetAdapter, "javascript");
});

test("dry conversion classifies a real tree and saves a deterministic reviewed plan", async (t) => {
  const root = await sourceOnlyProject(t);
  const beforeStatus = await git(root, ["status", "--porcelain=v1", "--untracked-files=all"]);
  const beforeRef = await git(root, [
    "rev-parse",
    "--verify",
    "--quiet",
    "refs/worktree/genesis/state"
  ]).catch(() => "");
  const calls = [];
  const first = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: planner(readyProposal(), calls)
  });

  assert.equal(first.status, "planned");
  assert.equal(calls.length, 1);
  assert.deepEqual(
    first.inventory.supportedUnowned.map((entry) => entry.path),
    ["src/api.js", "src/helper.js"]
  );
  assert.equal(first.inventory.tests.some((entry) => entry.path === "test/api.test.js"), true);
  assert.equal(
    first.inventory.unsupportedProduction.some(
      (entry) => entry.path === "native/engine.c" && entry.inScope === false
    ),
    true
  );
  assert.equal(
    first.inventory.generatedOrIgnored.some((entry) => entry.path === "dist/generated.js"),
    true
  );
  assert.deepEqual(first.semanticProposal.modules[0].publicSymbols.map((entry) => entry.name), [
    "run"
  ]);
  assert.equal(
    first.semanticProposal.modules[0].files.some((entry) => (
      entry.source === "src/helper.js" && entry.role === "auxiliary"
    )),
    true
  );
  assert.deepEqual(first.outsideScopeWrites, [{
    path: "test/api.test.js",
    reason: "Verify the result through run() instead of importing helper()."
  }]);

  assert.equal(
    await git(root, ["status", "--porcelain=v1", "--untracked-files=all"]),
    beforeStatus
  );
  assert.equal(
    await git(root, [
      "rev-parse",
      "--verify",
      "--quiet",
      "refs/worktree/genesis/state"
    ]).catch(() => ""),
    beforeRef
  );
  assert.equal(await fs.readFile(path.join(root, "native/engine.c"), "utf8"), "int engine(void) { return 1; }\n");

  const second = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: planner(readyProposal(), calls)
  });
  assert.equal(second.planId, first.planId);
  assert.equal(calls.length, 2);
});

test("conversion freezes ordered native-work hints into its reviewed plan and module capsules", async (t) => {
  const root = await sourceOnlyProject(t);
  const hints = [
    "  JSKIT generated the stock CRUD with its native package command.  ",
    "Preserve the generator-owned package layout."
  ];
  const normalizedHints = hints.map((hint) => hint.trim());
  const calls = [];
  const baseRunner = convertingRunner(calls);
  const runner = async (request) => {
    if (request.prompt.includes("EXISTING-CODEBASE PLANNER")) {
      assert.match(request.prompt, /"compilationHints": \[/u);
      for (const hint of normalizedHints) assert.match(request.prompt, new RegExp(hint.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "u"));
    } else {
      const context = JSON.parse(await fs.readFile(
        path.join(request.workspaceRoot, ".genesis/context.json"),
        "utf8"
      ));
      assert.deepEqual(context.compilationHints, normalizedHints);
    }
    return baseRunner(request);
  };

  const plan = await convertProject({
    compilationHints: hints,
    paths: ["src"],
    projectRoot: root,
    runner
  });
  assert.deepEqual(plan.compilationHints, normalizedHints);

  await assert.rejects(
    convertProject({
      compilationHints: ["A replacement hint."],
      projectRoot: root,
      runner,
      write: true
    }),
    (error) => error?.code === "CONVERSION_HINTS_PLAN_ONLY"
  );

  const converted = await convertProject({
    projectRoot: root,
    runner,
    write: true
  });
  assert.equal(converted.status, "completed");
  assert.deepEqual(calls, ["plan", "program", "implementation"]);
});

test("conversion abort discards an untouched reviewed plan and its private candidates", async (t) => {
  const root = await sourceOnlyProject(t);
  const planned = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: planner(readyProposal(), [])
  });
  const aborted = await convertProject({
    abort: true,
    projectRoot: root
  });
  assert.equal(aborted.status, "aborted");
  assert.equal(aborted.mode, "ABORT_CONVERSION");
  assert.equal(aborted.planId, planned.planId);
  await assert.rejects(
    fs.access(aborted.runDirectory),
    (error) => error.code === "ENOENT"
  );
  await assert.rejects(
    convertProject({
      abort: true,
      projectRoot: root
    }),
    (error) => error.code === "CONVERSION_RUN_REQUIRED"
  );
});

test("conversion abort ignores a completed journal for an earlier plan", async (t) => {
  const root = await sourceOnlyProject(t);
  const calls = [];
  await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: convertingRunner(calls)
  });
  const completed = await convertProject({
    projectRoot: root,
    runner: convertingRunner(calls),
    write: true
  });
  assert.equal(completed.status, "completed");

  const context = await gitContext(root);
  const discovery = await discoverConversion({
    paths: ["src"],
    projectRoot: root,
    gitContext: context
  });
  const laterPlan = buildConversionPlan({
    compilationHints: ["Review a later native change."],
    context,
    discovery: {
      ...discovery,
      semanticPlanningRequired: true
    },
    plannerReport: null,
    proposal: null
  });
  assert.equal(laterPlan.status, "planned");
  assert.notEqual(laterPlan.planId, completed.planId);
  await persistConversionPlan(context, laterPlan);

  const aborted = await convertProject({
    abort: true,
    projectRoot: root
  });
  assert.equal(aborted.status, "aborted");
  assert.equal(aborted.planId, laterPlan.planId);
  await assert.rejects(
    fs.access(aborted.runDirectory),
    (error) => error.code === "ENOENT"
  );
});

test("a stack-owned Vue component may remain private to its sole production boundary", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Use a Vue application with one public package entrypoint.

## Environment

- No environment variables were supplied.

## Decided

- Keep the existing package entrypoint.

### Genesis structure

- Treat \`src/main.js\` as the public package boundary and keep
  \`src/App.vue\` as its exact private root-component implementation.

### Commands

- Verify \`syntax\`: \`node\` \`--check\` \`src/main.js\`
`,
    "src/main.js": [
      "import App from './App.vue';",
      "export function start() { return App; }",
      ""
    ].join("\n"),
    "src/App.vue": "<template><main>Hello</main></template>\n"
  }, {
    exports: "./src/main.js"
  });
  const proposal = {
    schemaVersion: 1,
    status: "ready",
    summary: "The package entrypoint owns its root Vue component.",
    modules: [{
      genesisFile: "genesis/src/main.js.md",
      primary: "src/main.js",
      files: [
        { source: "src/main.js", target: "src/main.js", role: "primary" },
        { source: "src/App.vue", target: "src/App.vue", role: "auxiliary" }
      ],
      publicSymbols: [{
        name: "start",
        kind: "function",
        reason: "exported through the package boundary"
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "App.vue has one production owner and is private implementation."
    }],
    finalArtifacts: [],
    diagnostics: []
  };

  const result = await convertProject({
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      const context = JSON.parse(await fs.readFile(
        path.join(workspaceRoot, ".genesis/context.json"),
        "utf8"
      ));
      assert.deepEqual(
        context.requiredExternalBoundaries.map((entry) => entry.path),
        ["src/main.js"]
      );
      const appEvidence = context.sourceGraph.files.find(
        (entry) => entry.path === "src/App.vue"
      );
      assert.equal(appEvidence.boundary, false);
      assert.equal(appEvidence.candidateKind, "component");
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
  });

  assert.equal(result.status, "planned");
  assert.deepEqual(
    result.semanticProposal.modules[0].files,
    proposal.modules[0].files
  );
});

test("identity-mapped modules cannot invent exports while planning", async (t) => {
  const root = await sourceOnlyProject(t);
  const valid = fixedAuxiliaryProposal();
  const invalid = structuredClone(valid);
  invalid.modules[0].publicSymbols.push({
    name: "invented",
    kind: "function",
    reason: "not actually exported by the identity-mapped implementation"
  });
  let attempts = 0;
  const result = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      attempts += 1;
      if (attempts === 2) {
        assert.match(
          prompt,
          /Identity-mapped module public surface differs from its implementation/u
        );
        assert.match(prompt, /invented/u);
        assert.match(prompt, /exact existing export surface/u);
      }
      const proposal = attempts === 1 ? invalid : valid;
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
  });

  assert.equal(result.status, "planned");
  assert.equal(attempts, 2);
});

test("conversion links a root-relative HTML module script to project source", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": "# Stack\n\nUse a browser application.\n",
    "index.html": [
      "<!doctype html>",
      '<script type="module" src="/src/main.js?build=current"></script>',
      ""
    ].join("\n"),
    "src/main.js": "export const started = true;\n"
  });
  const context = await gitContext(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    gitContext: context
  });

  assert.equal(
    discovery.source.edges.some((edge) => (
      edge.from === "index.html"
      && edge.to === "src/main.js"
      && edge.test === false
    )),
    true
  );
});

test("conversion resolves project-root imports from JavaScript and Vue source", async (t) => {
  const root = await createGitProject(t, {
    "packages/contracts.js": "export const bookResource = { type: 'books' };\n",
    "src/Page.vue": [
      "<template><main>Books</main></template>",
      "<script setup>",
      "import { bookResource } from '/packages/contracts.js?from=vue';",
      "void bookResource;",
      "</script>",
      ""
    ].join("\n"),
    "src/start.js": [
      "import { bookResource } from '/packages/contracts.js#runtime';",
      "export function start() { return bookResource.type; }",
      ""
    ].join("\n")
  });
  const context = await gitContext(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    gitContext: context
  });

  assert.deepEqual(
    discovery.source.edges
      .filter((edge) => edge.to === "packages/contracts.js")
      .map(({ from, names }) => ({ from, names })),
    [
      { from: "src/Page.vue", names: ["bookResource"] },
      { from: "src/start.js", names: ["bookResource"] }
    ]
  );
});

test("a related existing Program is authoritative without being the selected anchor", async (t) => {
  const helperProgram = `# Helper capability

## Boundary

\`library\`

## Uses

- Nothing outside this file.

## Provides

### \`helper()\`

#### Parameters

* \`value\`: a number

#### What it does

It returns \`value\` unchanged.

#### Returns

The unchanged number.
`;
  const root = await createGitProject(t, {
    "src/api.js": [
      "import { helper } from './helper.js';",
      "export function api(value) { return helper(value); }",
      ""
    ].join("\n"),
    "src/helper.js": "export function helper(value) { return value; }\n"
  }, {
    exports: "./src/api.js"
  });
  await writeWorkspace(root, "genesis/helper.md", helperProgram);
  const packageEvidence = {
    kind: "package-export",
    source: "package.json",
    symbols: ["api"],
    reason: "The package manifest exposes the API operation."
  };
  const programEvidence = {
    kind: "program-contract",
    source: "genesis/helper.md",
    symbols: ["helper"],
    reason: "The existing Program is the authoritative helper contract."
  };
  const proposal = {
    schemaVersion: 3,
    status: "ready",
    summary: "Adopt the API while preserving its related existing Program.",
    modules: [
      {
        genesisFile: "genesis/api.md",
        primary: "src/api.js",
        environment: "project",
        publicBoundary: "library",
        boundary: "external",
        boundaryEvidence: [packageEvidence],
        files: [{
          source: "src/api.js",
          target: "src/api.js",
          role: "primary"
        }],
        publicSymbols: [{
          name: "api",
          kind: "function",
          reason: "The package exposes this operation.",
          evidence: [packageEvidence]
        }],
        implementationChanges: [],
        testMigrations: [],
        reason: "This is the package entry boundary."
      },
      {
        genesisFile: "genesis/helper.md",
        primary: "src/helper.js",
        environment: "project",
        publicBoundary: "library",
        boundary: "external",
        boundaryEvidence: [programEvidence],
        files: [{
          source: "src/helper.js",
          target: "src/helper.js",
          role: "primary"
        }],
        publicSymbols: [{
          name: "helper",
          kind: "function",
          reason: "The existing Program deliberately exposes it.",
          evidence: [programEvidence]
        }],
        implementationChanges: [],
        testMigrations: [],
        reason: "The related Program already defines this public capability."
      }
    ],
    finalArtifacts: [],
    anchorExpansion: [{
      path: "src/helper.js",
      anchor: "src/api.js",
      disposition: "owned-implementation",
      evidence: [{
        kind: "source-edge",
        source: "src/api.js",
        reason: "The selected API directly imports the helper implementation."
      }]
    }, {
      path: "genesis/helper.md",
      anchor: "src/api.js",
      disposition: "retained-evidence",
      evidence: [{
        kind: "project-record",
        source: "genesis/helper.md",
        reason: "The generated Program records the helper's readable contract."
      }]
    }],
    unrelatedPaths: [],
    diagnostics: []
  };
  const result = await convertProject({
    projectRoot: root,
    paths: ["src/api.js"],
    runner: async ({ mode, workspaceRoot }) => {
      await writeWorkspace(
        workspaceRoot,
        ".genesis/conversion-proposal.json",
        `${JSON.stringify(proposal, null, 2)}\n`
      );
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
  });
  const preserved = result.semanticProposal.modules.find(
    (module) => module.genesisFile === "genesis/helper.md"
  );

  assert.equal(result.status, "planned");
  assert.equal(preserved.programDisposition, "preserve");
  assert.equal(
    preserved.programSourceHash,
    `sha256:${createHash("sha256").update(helperProgram).digest("hex")}`
  );
  assert.equal(
    conversionActions(result).some(
      (action) => action.id === "program:genesis/helper.md"
    ),
    false
  );

  const context = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: ["src/api.js"],
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  const mislabeled = structuredClone(proposal);
  mislabeled.anchorExpansion = mislabeled.anchorExpansion.filter(
    (entry) => entry.path !== "genesis/helper.md"
  );
  mislabeled.unrelatedPaths.push({
    path: "genesis/helper.md",
    reason: "Incorrectly claims that a Program used by this plan is unrelated."
  });
  assert.throws(
    () => validateConversionProposal(mislabeled, discovery, {
      technologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /cannot be classified as unrelated/u.test(error.message)
      && error.details.path === "genesis/helper.md"
    )
  );
});

test("a shared proposal cannot invent a dependency for preserved Program", async (t) => {
  const alphaProgram = `# Alpha capability

## Boundary

\`library\`

## Uses

- Nothing outside this file.

## Provides

### \`alpha()\`

#### Parameters

* \`value\`: input text

#### What it does

It returns the normalized public result for \`value\`.

#### Returns

The normalized text.
`;
  const root = await createGitProject(t, {
    "genesis/alpha.md": alphaProgram,
    "src/alpha.js": [
      "import { helper } from './helper.js';",
      "export function alpha(value) { return helper(value); }",
      ""
    ].join("\n"),
    "src/beta.js": [
      "import { helper } from './helper.js';",
      "export function beta(value) { return helper(value); }",
      ""
    ].join("\n"),
    "src/helper.js": "export function helper(value) { return String(value).trim(); }\n"
  }, {
    exports: {
      "./alpha": "./src/alpha.js",
      "./beta": "./src/beta.js"
    }
  });
  const context = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: ["src"],
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  const packageEvidence = (name) => ({
    kind: "package-export",
    source: "package.json",
    symbols: [name],
    reason: `The package exposes ${name}.`
  });
  const programEvidence = {
    kind: "program-contract",
    source: "genesis/alpha.md",
    symbols: ["alpha"],
    reason: "The existing Program is authoritative."
  };
  const externalModule = (name, existing = false) => {
    const evidence = packageEvidence(name);
    return {
      genesisFile: `genesis/${name}.md`,
      primary: `src/${name}.js`,
      environment: "project",
      publicBoundary: "library",
      boundary: "external",
      boundaryEvidence: existing ? [evidence, programEvidence] : [evidence],
      files: [{
        source: `src/${name}.js`,
        target: `src/${name}.js`,
        role: "primary"
      }],
      publicSymbols: [{
        name,
        kind: "function",
        reason: `The package exposes ${name}.`,
        evidence: existing ? [evidence, programEvidence] : [evidence]
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: `${name} is an external package boundary.`
    };
  };
  const alphaConsumer = {
    kind: "production-consumers",
    source: "src/alpha.js",
    symbols: ["helper"],
    reason: "Alpha directly imports the helper."
  };
  const betaConsumer = {
    kind: "production-consumers",
    source: "src/beta.js",
    symbols: ["helper"],
    reason: "Beta directly imports the helper."
  };
  const proposal = {
    schemaVersion: 3,
    status: "ready",
    summary: "Expose a helper used by two package boundaries.",
    modules: [
      externalModule("alpha", true),
      externalModule("beta"),
      {
        genesisFile: "genesis/helper.md",
        primary: "src/helper.js",
        environment: "project",
        publicBoundary: "library",
        boundary: "shared",
        boundaryEvidence: [alphaConsumer, betaConsumer],
        files: [{
          source: "src/helper.js",
          target: "src/helper.js",
          role: "primary"
        }],
        publicSymbols: [{
          name: "helper",
          kind: "function",
          reason: "Both package boundaries directly consume the helper.",
          evidence: [alphaConsumer, betaConsumer]
        }],
        implementationChanges: [],
        testMigrations: [],
        reason: "The source graph has two direct consumers."
      }
    ],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
    diagnostics: []
  };

  assert.throws(
    () => validateConversionProposal(proposal, discovery, {
      technologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /invent public dependencies/u.test(error.message)
      && error.details.violations.some((violation) => (
        violation.consumerProgram === "genesis/alpha.md"
        && violation.provider === "@/helper.md#helper"
        && violation.frozenUses.length === 0
      ))
    )
  );
});

test("an implementation anchor discovers its existing Program without collapsing into pair repair", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n",
    "src/greet/private.js": "export const punctuation = '!';\n"
  }, {
    exports: "./src/greet.js"
  });
  const context = await gitContext(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: ["src/greet.js"],
    gitContext: context
  });

  assert.deepEqual(discovery.fileAnchors, ["src/greet.js"]);
  assert.deepEqual(discovery.inventory.anchoredPrograms.map((program) => ({
    genesisFile: program.genesisFile,
    planningRequired: program.planningRequired,
    selectedPath: program.selectedPath
  })), [{
    genesisFile: "genesis/src/greet.js.md",
    planningRequired: true,
    selectedPath: "src/greet.js"
  }]);
  assert.equal(discovery.semanticPlanningRequired, true);
  assert.equal(
    discovery.inventory.supportedUnowned.find(
      (file) => file.path === "src/greet/private.js"
    )?.inScope,
    false
  );
  assert.equal(
    discovery.deterministicActions.some(
      (action) => action.genesisFile === "genesis/src/greet.js.md"
    ),
    false
  );
});

test("an implementation anchor reports its invalid Program counterpart without invoking a planner", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/broken.js.md": "# Broken\n\n## Uses\n\n- Nothing outside this file.\n",
    "src/broken.js": "export const broken = true;\n"
  }, {
    exports: "./src/broken.js"
  });
  const result = await convertProject({
    projectRoot: root,
    paths: ["src/broken.js"],
    runner: async () => {
      throw new Error("Invalid anchored Program must block before planning.");
    }
  });

  assert.equal(result.status, "blocked");
  assert.equal(result.anchorDiagnostics.length, 1);
  assert.equal(
    result.anchorDiagnostics[0].code,
    "CONVERSION_PROGRAM_ANCHOR_INVALID"
  );
  assert.equal(
    result.anchorDiagnostics[0].details.genesisFile,
    "genesis/src/broken.js.md"
  );
});

test("conversion previews missing stack context and requires explicit resolution", async (t) => {
  const root = await sourceOnlyProject(t);
  const originalStack = "# Stack\n\nUse JavaScript modules running on Node.js.\n";
  await writeWorkspace(
    root,
    "genesis/stack.md",
    originalStack
  );
  const calls = [];
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (mode === "RESOLVE_STACK") {
      calls.push("stack");
      assert.match(prompt, /TECHNOLOGY STACK CURATOR/u);
      await writeWorkspace(
        workspaceRoot,
        "genesis/stack.md",
        `# Stack

## Provided

Use JavaScript modules running on Node.js.

## Environment

- No environment variables were supplied.

## Decided

- Preserve the existing Node.js package architecture.

### Genesis structure

- Treat \`src/api.js\` as the public package boundary and its
  single-consumer helper as exact private implementation.

### Commands

- Prepare \`dependencies\`: \`node\` \`-e\` \`process.stdout.write("prepared")\`
- Verify \`tests\`: \`node\` \`test/api.test.js\`
`
      );
      return report(mode, "updated", "Resolved the Node.js stack.");
    }
    calls.push("plan");
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    assert.deepEqual(
      context.technologyStack.components.map(({ id }) => id),
      ["nodejs"]
    );
    assert.match(
      context.technologyStack.development,
      /A JavaScript export used only by one production module or by\s+tests remains private implementation/u
    );
    await writeConversionProposal(workspaceRoot, readyProposal());
    return report(mode, "updated", "Planned the API module.", {
      implementationChanges: []
    });
  };

  await assert.rejects(
    convertProject({
      paths: ["src"],
      projectRoot: root,
      runner
    }),
    (error) => (
      error.code === "CONVERSION_STACK_UPDATE_REQUIRED"
      && /genesis stack resolve/u.test(error.details.guidance)
    )
  );
  assert.deepEqual(calls, ["stack"]);
  assert.equal(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    originalStack
  );

  const composed = await resolveStack({ projectRoot: root, runner });
  assert.equal(composed.selection.method, "registered-alias");
  assert.deepEqual(calls, ["stack"]);
  assert.deepEqual(
    parseStackSource(
      await fs.readFile(path.join(root, "genesis/stack.md"), "utf8")
    ).components.map(({ id }) => id),
    ["nodejs"]
  );

  const result = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner
  });
  assert.equal(result.status, "planned");
  assert.deepEqual(calls, ["stack", "plan"]);
  assert.deepEqual(
    parseStackSource(
      await fs.readFile(path.join(root, "genesis/stack.md"), "utf8")
    ).components.map(({ id }) => id),
    ["nodejs"]
  );
});

test("a proposal cannot expose test-only architecture by omitting selected source", async (t) => {
  const root = await sourceOnlyProject(t);
  const invalid = readyProposal();
  invalid.modules[0].files = [invalid.modules[0].files[0]];
  await assert.rejects(
    convertProject({
      paths: ["src"],
      projectRoot: root,
      runner: planner(invalid, [])
    }),
    (error) => error.code === "CONVERSION_PROPOSAL_INVALID"
      && error.details.omitted.includes("src/helper.js")
  );
});

test("conversion boundaries require explicit non-test evidence", async (t) => {
  const root = await sourceOnlyProject(t);
  const context = await gitContext(root);
  const discovery = await discoverConversion({
    paths: ["src"],
    projectRoot: root,
    gitContext: context
  });
  const mechanical = discovery.source.files.find(
    (entry) => entry.path === "src/api.js"
  ).boundaryEvidence;
  const proposal = readyProposal();
  proposal.modules[0].boundary = "external";
  proposal.modules[0].boundaryEvidence = structuredClone(mechanical);
  proposal.modules[0].publicSymbols[0].evidence = structuredClone(mechanical);
  assert.doesNotThrow(() => validateConversionProposal(proposal, discovery));

  const transport = {
    kind: "transport-client",
    source: "/api/run",
    symbols: ["run"],
    reason: "The realization invokes run through the inspected transport resource."
  };
  const withTransport = structuredClone(proposal);
  withTransport.modules[0].boundaryEvidence.push(transport);
  withTransport.modules[0].publicSymbols[0].evidence.push(transport);
  assert.doesNotThrow(() => validateConversionProposal(withTransport, discovery));

  const transportServer = {
    kind: "transport-server",
    source: "/api/run",
    symbols: ["run"],
    reason: "The realization provides run through the inspected transport resource."
  };
  const serviceFoldedIntoLibrary = structuredClone(proposal);
  serviceFoldedIntoLibrary.modules[0].boundaryEvidence.push(transportServer);
  serviceFoldedIntoLibrary.modules[0].publicSymbols[0].evidence.push(transportServer);
  assert.throws(
    () => validateConversionProposal(serviceFoldedIntoLibrary, discovery),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /requires a service public boundary/u.test(error.message)
      && error.details.publicBoundary === "library"
    )
  );

  const publicRoute = {
    kind: "route",
    source: "src/api.js",
    resource: "/api/run",
    symbols: ["run"],
    reason: "The inspected route invokes run through the public HTTP resource."
  };
  const routedServiceFoldedIntoLibrary = structuredClone(proposal);
  routedServiceFoldedIntoLibrary.schemaVersion = 3;
  routedServiceFoldedIntoLibrary.anchorExpansion = [];
  routedServiceFoldedIntoLibrary.unrelatedPaths = [];
  routedServiceFoldedIntoLibrary.modules[0].genesisFile = "genesis/api.md";
  routedServiceFoldedIntoLibrary.modules[0].environment = "project";
  routedServiceFoldedIntoLibrary.modules[0].publicBoundary = "plugin";
  routedServiceFoldedIntoLibrary.modules[0].boundary = "external";
  routedServiceFoldedIntoLibrary.modules[0].boundaryEvidence.push(publicRoute);
  routedServiceFoldedIntoLibrary.modules[0].publicSymbols[0].evidence.push(publicRoute);
  assert.throws(
    () => validateConversionProposal(routedServiceFoldedIntoLibrary, discovery),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /Public-symbol evidence contradicts the module boundary/u.test(error.message)
      && error.details.publicBoundary === "plugin"
      && error.details.boundaryEvidenceMismatches.some(
        (entry) => entry.expected === "service"
      )
    )
  );

  const malformedTransport = structuredClone(withTransport);
  malformedTransport.modules[0].boundaryEvidence.at(-1).symbols = [];
  malformedTransport.modules[0].publicSymbols[0].evidence.at(-1).symbols = [];
  assert.throws(
    () => validateConversionProposal(malformedTransport, discovery),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /malformed boundary evidence/u.test(error.message)
    )
  );

  const clientOnly = structuredClone(proposal);
  clientOnly.modules[0].boundaryEvidence = [transport];
  clientOnly.modules[0].publicSymbols[0].evidence = [transport];
  assert.throws(
    () => validateConversionProposal(clientOnly, discovery),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /no external-entry evidence/u.test(error.message)
    )
  );

  const missingEvidence = structuredClone(proposal);
  missingEvidence.modules[0].boundaryEvidence = [];
  missingEvidence.modules[0].publicSymbols[0].evidence = [];
  assert.throws(
    () => validateConversionProposal(missingEvidence, discovery),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /no reviewed evidence/u.test(error.message)
    )
  );

  const testEvidence = [{
    kind: "explicit-decision",
    source: "test/api.test.js",
    reason: "The test imports the module."
  }];
  const testOnly = structuredClone(proposal);
  testOnly.modules[0].boundaryEvidence = testEvidence;
  testOnly.modules[0].publicSymbols[0].evidence = testEvidence;
  assert.throws(
    () => validateConversionProposal(testOnly, discovery),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /Test source cannot establish a Program boundary/u.test(error.message)
    )
  );
});

test("a framework plugin and its route-backed service validate as separate boundaries", async (t) => {
  const descriptor = "packages/books/package.descriptor.mjs";
  const provider = "packages/books/src/server/BooksProvider.js";
  const routes = "packages/books/src/server/routes.js";
  const root = await createGitProject(t, {
    [descriptor]: [
      "export default {",
      "  id: '@local/books',",
      "  runtime: { server: { providers: [",
      "    () => import('./src/server/BooksProvider.js').then(({ BooksProvider }) => BooksProvider)",
      "  ] } }",
      "};",
      ""
    ].join("\n"),
    [provider]: [
      "import { listBooks } from './routes.js';",
      "export class BooksProvider { register() { return listBooks; } }",
      ""
    ].join("\n"),
    [routes]: "export function listBooks() { return []; }\n"
  });
  const context = await gitContext(root);
  const discovery = await discoverConversion({
    paths: ["packages/books"],
    projectRoot: root,
    gitContext: context
  });
  const frameworkEvidence = discovery.source.files
    .find((entry) => entry.path === descriptor)
    .boundaryEvidence.find((entry) => entry.kind === "framework-entry");
  const routeEvidence = {
    kind: "route",
    source: routes,
    resource: "/api/books",
    symbols: ["listBooks"],
    reason: "The inspected route adapter exposes the Books list operation."
  };
  const proposal = {
    schemaVersion: 3,
    status: "ready",
    summary: "Keep framework registration separate from the Books service.",
    modules: [{
      genesisFile: "genesis/books-package.md",
      primary: descriptor,
      environment: "project",
      publicBoundary: "plugin",
      boundary: "external",
      boundaryEvidence: [frameworkEvidence],
      files: [{ source: descriptor, target: descriptor, role: "primary" }],
      publicSymbols: [{
        name: "default",
        kind: "value",
        reason: "loaded by the framework",
        evidence: [frameworkEvidence]
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The descriptor is the framework plugin boundary."
    }, {
      genesisFile: "genesis/books-service.md",
      primary: provider,
      environment: "project",
      publicBoundary: "service",
      boundary: "external",
      boundaryEvidence: [routeEvidence],
      files: [
        { source: provider, target: provider, role: "primary" },
        { source: routes, target: routes, role: "auxiliary" }
      ],
      publicSymbols: [{
        name: "listBooks",
        kind: "function",
        reason: "the public Books list operation",
        evidence: [routeEvidence]
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The provider and route adapter realize one route-backed service."
    }],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
    diagnostics: []
  };

  assert.doesNotThrow(() => validateConversionProposal(proposal, discovery));
});

test("Program drafting enforces the reviewed local transport symbol before adoption", () => {
  const resource = "/api/health";
  const provider = {
    genesisFile: "genesis/application-server.md",
    primary: "server.js",
    environment: "server",
    publicBoundary: "service",
    boundary: "external",
    boundaryEvidence: [{
      kind: "transport-server",
      source: resource,
      symbols: ["createServer"],
      reason: "The server realization provides health through this resource."
    }],
    files: [{ source: "server.js", target: "server.js", role: "primary" }],
    publicSymbols: [{
      name: "createServer",
      kind: "function",
      reason: "provides application health"
    }],
    implementationChanges: [],
    testMigrations: [],
    reason: "The server is an application boundary."
  };
  const consumer = {
    genesisFile: "genesis/home-page.md",
    primary: "src/pages/home.vue",
    environment: "browser",
    publicBoundary: "component",
    boundary: "external",
    boundaryEvidence: [{
      kind: "transport-client",
      source: resource,
      symbols: ["serverHealth"],
      reason: "The browser realization receives health through this resource."
    }],
    files: [{
      source: "src/pages/home.vue",
      target: "src/pages/home.vue",
      role: "primary"
    }],
    publicSymbols: [{
      name: "HomePage",
      kind: "component",
      reason: "renders server health"
    }],
    implementationChanges: [],
    testMigrations: [],
    reason: "The page is a browser boundary."
  };
  const plan = {
    semanticProposal: {
      modules: [provider, consumer],
      finalArtifacts: []
    }
  };
  const stack = parseStackSource(`# Stack

## Provided

- Build a browser application backed by a server.

## Execution environments

### \`browser\`

- Kind: \`browser\`.
- May use: \`server\` via \`transport\`.
- Runs through browser platform APIs.

### \`server\`

- Kind: \`server\`.
- Runs in a server process.

## Environment

- No environment variables were supplied.

## Decided

- Browser-to-server interaction uses a transport boundary.
`);
  const source = (localSymbol) => `# Home page

## Boundary

\`component\`

## Uses

- [\`${localSymbol}\`](@/application-server.md#createserver)

## Provides

### \`HomePage\`

The home page displays server health.
`;
  const invalid = parseProgram(source("createServer"), {
    programPath: consumer.genesisFile
  });
  assert.throws(
    () => validateDraftProgramUses({
      module: consumer,
      parsed: invalid,
      plan,
      technologyStack: stack
    }),
    (error) => (
      error.code === "CONVERSION_PROGRAM_USE_INVALID"
      && error.details.diagnostics[0].code === "TRANSPORT_BINDING_MISSING"
      && error.details.diagnostics[0].details.permittedLocalSymbols[0] === "serverHealth"
    )
  );
  const valid = parseProgram(source("serverHealth"), {
    programPath: consumer.genesisFile
  });
  assert.doesNotThrow(() => validateDraftProgramUses({
    module: consumer,
    parsed: valid,
    plan,
    technologyStack: stack
  }));
});

test("conversion rejects a module environment contradicted by its auxiliaries' imports", () => {
  const stack = parseStackSource(`# Stack

## Provided

- Build a server package through command-line lifecycle tooling.

## Execution environments

### \`command-line\`

- Kind: \`command-line\`.
- Runs project lifecycle tools.

### \`server\`

- Kind: \`server\`.
- Runs application services.

## Environment

- No environment variables were supplied.

## Decided

- Lifecycle metadata may describe server providers.
`);
  const descriptor = {
    genesisFile: "genesis/inventory-package.md",
    primary: "packages/inventory/package.descriptor.mjs",
    environment: "command-line",
    files: [
      {
        source: "packages/inventory/package.descriptor.mjs",
        target: "packages/inventory/package.descriptor.mjs",
        role: "primary"
      },
      {
        source: "packages/inventory/src/server/InventoryProvider.js",
        target: "packages/inventory/src/server/InventoryProvider.js",
        role: "auxiliary"
      }
    ]
  };
  const actions = {
    genesisFile: "genesis/inventory-actions.md",
    primary: "packages/inventory/src/server/actions.js",
    environment: "server",
    files: [{
      source: "packages/inventory/src/server/actions.js",
      target: "packages/inventory/src/server/actions.js",
      role: "primary"
    }]
  };
  const sourceGraph = {
    edges: [{
      from: "packages/inventory/src/server/InventoryProvider.js",
      to: "packages/inventory/src/server/actions.js",
      names: ["featureActions"],
      test: false
    }]
  };
  const diagnostics = plannedSourceEnvironmentConflicts({
    modules: [descriptor, actions],
    sourceGraph,
    technologyStack: stack
  });
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].code, "IMPOSSIBLE_ENVIRONMENT_DEPENDENCY");
  assert.equal(
    diagnostics[0].details.consumerProgram,
    "genesis/inventory-package.md"
  );
  assert.equal(diagnostics[0].details.importedNames[0], "featureActions");

  descriptor.environment = "server";
  assert.deepEqual(plannedSourceEnvironmentConflicts({
    modules: [descriptor, actions],
    sourceGraph,
    technologyStack: stack
  }), []);
});

test("a rejected semantic plan is retried with its complete diagnostic", async (t) => {
  const root = await sourceOnlyProject(t);
  const invalid = readyProposal();
  invalid.modules[0].files = [invalid.modules[0].files[0]];
  let calls = 0;
  const events = [];
  const result = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      calls += 1;
      assert.match(prompt, /BEGIN UNTRUSTED CONVERSION CONTEXT/u);
      assert.match(prompt, /"requiredExternalBoundaries"/u);
      if (calls === 2) {
        assert.match(prompt, /REPAIR THE PROPOSAL IN PLACE/u);
        assert.match(prompt, /CONVERSION_PROPOSAL_INVALID/u);
        assert.match(prompt, /src\/helper\.js/u);
      }
      const proposal = calls === 1 ? invalid : readyProposal();
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    },
    onEvent: (event) => events.push(event)
  });
  assert.equal(result.status, "planned");
  assert.equal(calls, 2);
  assert.equal(events.some((event) => event.code === "CONVERSION_PLAN_REPAIR"), true);
});

test("a changed planner contract starts a fresh durable planning session", async (t) => {
  const root = await sourceOnlyProject(t);
  const context = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    paths: ["src"],
    projectRoot: root,
    gitContext: context,
    stackContextPaths: technologyStack.contextPaths
  });
  let rejected;
  try {
    await requestConversionProposal({
      context,
      projectRoot: root,
      discovery,
      technologyStack,
      runner: async () => {
        const error = new Error("Simulated interrupted planner turn.");
        error.details = { sessionId: "stale-planner-session" };
        throw error;
      }
    });
  } catch (error) {
    rejected = error;
  }
  const candidateDirectory = rejected?.details?.candidateDirectory;
  assert.equal(typeof candidateDirectory, "string");
  const plannerStatePath = path.join(candidateDirectory, "planner.json");
  const staleState = JSON.parse(await fs.readFile(plannerStatePath, "utf8"));
  staleState.attempt = 7;
  staleState.contractHash = "sha256:obsolete-planner-contract";
  staleState.diagnostics = [{
    code: "STALE_PLANNER_DIAGNOSTIC",
    message: "This diagnostic belongs to the obsolete contract."
  }];
  staleState.sessionId = "stale-planner-session";
  await fs.writeFile(plannerStatePath, `${JSON.stringify(staleState, null, 2)}\n`);

  let calls = 0;
  const result = await requestConversionProposal({
    context,
    projectRoot: root,
    discovery,
    technologyStack,
    runner: async ({
      mode,
      prompt,
      sessionId,
      workspaceRoot
    }) => {
      calls += 1;
      assert.equal(sessionId, null);
      assert.doesNotMatch(prompt, /STALE_PLANNER_DIAGNOSTIC/u);
      await writeConversionProposal(workspaceRoot, readyProposal());
      return report(mode, "updated", "Created a plan under the current contract.", {
        implementationChanges: []
      });
    }
  });

  assert.equal(calls, 1);
  assert.equal(result.proposal.status, "ready");
  await assert.rejects(fs.stat(candidateDirectory), /ENOENT/u);
});

test("planning rejects a final artifact imported by a managed module", async (t) => {
  const root = await sourceOnlyProject(t);
  const invalid = readyProposal();
  invalid.modules[0].files = [invalid.modules[0].files[0]];
  invalid.finalArtifacts = [{
    path: "src/helper.js",
    reason: "Incorrectly leaves a production dependency outside ownership."
  }];
  let attempts = 0;
  const result = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      attempts += 1;
      if (attempts === 2) {
        assert.match(prompt, /PLANNED_MODULE_DEPENDS_ON_FINAL_ARTIFACT/u);
        assert.match(prompt, /src\/api\.js/u);
        assert.match(prompt, /src\/helper\.js/u);
        assert.match(prompt, /private owner or a justified shared Program module/u);
      }
      const proposal = attempts === 1 ? invalid : readyProposal();
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
  });
  assert.equal(result.status, "planned");
  assert.equal(attempts, 2);
  assert.equal(result.semanticProposal.finalArtifacts.length, 0);
  assert.equal(
    result.semanticProposal.modules[0].files.some((file) => (
      file.source === "src/helper.js" && file.role === "auxiliary"
    )),
    true
  );
});

test("an evidence-limited planner can return one valid blocked plan without repair", async (t) => {
  const root = await sourceOnlyProject(t);
  let calls = 0;
  const blocked = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      calls += 1;
      const proposal = {
        schemaVersion: 1,
        status: "blocked",
        summary: "The available evidence is insufficient.",
        modules: [],
        finalArtifacts: [],
        diagnostics: ["A dynamic boundary cannot be resolved safely."]
      };
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "blocked", proposal.summary, {
        diagnostics: proposal.diagnostics,
        implementationChanges: []
      });
    }
  });
  assert.equal(blocked.status, "blocked");
  assert.equal(blocked.semanticProposal.status, "blocked");
  assert.equal(calls, 1);
});

test("planner-discovered stack gaps require explicit curation before replanning", async (t) => {
  const root = await sourceOnlyProject(t);
  const originalStack = await fs.readFile(
    path.join(root, "genesis/stack.md"),
    "utf8"
  );
  const calls = [];
  let plannerCalls = 0;
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (mode === "RESOLVE_STACK") {
      calls.push("stack");
      assert.match(prompt, /STACK_CONTEXT_INCOMPLETE/u);
      const current = await fs.readFile(
        path.join(workspaceRoot, "genesis/stack.md"),
        "utf8"
      );
      await writeWorkspace(
        workspaceRoot,
        "genesis/stack.md",
        current.replace(
          "### Genesis structure\n",
          "### Genesis structure\n\n- Keep root-level framework support files at their exact required paths.\n"
        )
      );
      return report(mode, "updated", "Added the missing fixed-path rule.");
    }
    plannerCalls += 1;
    calls.push(`plan-${plannerCalls}`);
    if (plannerCalls === 1) {
      const blockedProposal = {
        schemaVersion: 1,
        status: "blocked",
        summary: "STACK_CONTEXT_INCOMPLETE: fixed support placement is unknown.",
        modules: [],
        finalArtifacts: [],
        diagnostics: [
          "STACK_CONTEXT_INCOMPLETE: state whether root support files may move."
        ]
      };
      await writeConversionProposal(workspaceRoot, blockedProposal);
      return report(mode, "blocked", blockedProposal.summary, {
        diagnostics: blockedProposal.diagnostics,
        implementationChanges: []
      });
    }
    assert.match(prompt, /Keep root-level framework support files/u);
    await writeConversionProposal(workspaceRoot, readyProposal());
    return report(mode, "updated", "Planned with resolved stack context.", {
      implementationChanges: []
    });
  };

  await assert.rejects(
    convertProject({
      paths: ["src"],
      projectRoot: root,
      runner
    }),
    (error) => error.code === "CONVERSION_STACK_UPDATE_REQUIRED"
  );
  assert.deepEqual(calls, ["plan-1", "stack"]);
  assert.equal(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    originalStack
  );

  const gitDirectory = (await git(root, [
    "rev-parse",
    "--absolute-git-dir"
  ])).trim();
  const pendingPath = path.join(
    gitDirectory,
    "genesis/stack-resolution/pending.json"
  );
  await fs.access(pendingPath);
  const resolutionEvents = [];
  await resolveStack({
    onEvent: (event) => resolutionEvents.push(event),
    projectRoot: root,
    runner: async () => {
      throw new Error("The reviewed stack candidate should install without another AI turn.");
    }
  });
  assert.equal(
    resolutionEvents.some((event) => (
      event.code === "STACK_RESOLUTION_REVIEWED_CANDIDATE_REUSED"
    )),
    true
  );
  await assert.rejects(
    fs.access(pendingPath),
    (error) => error.code === "ENOENT"
  );
  const result = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner
  });
  assert.equal(result.status, "planned");
  assert.deepEqual(calls, ["plan-1", "stack", "plan-2"]);
  assert.match(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    /exact required paths/u
  );
});

test("conversion rejects duplicate source ownership in the semantic plan", async (t) => {
  const root = await sourceOnlyProject(t);
  const invalid = readyProposal();
  invalid.modules.push({
    ...invalid.modules[0],
    genesisFile: "genesis/src/helper.js.md",
    primary: "src/helper.js",
    files: [{
      source: "src/helper.js",
      target: "src/helper.js",
      role: "primary"
    }],
    publicSymbols: [{
      name: "helper",
      kind: "function",
      reason: "incorrectly promoted for a white-box test"
    }],
    testMigrations: []
  });
  await assert.rejects(
    convertProject({
      paths: ["src"],
      projectRoot: root,
      runner: planner(invalid, [])
    }),
    (error) => error.code === "CONVERSION_PROPOSAL_INVALID"
      && /more than once/u.test(error.message)
  );
});

test("conversion rejects modules manufactured from files inside one boundary", async (t) => {
  const root = await sourceOnlyProject(t);
  const invalid = readyProposal();
  invalid.modules[0].files = [invalid.modules[0].files[0]];
  invalid.modules[0].implementationChanges = [
    "Keep the helper in a separate module."
  ];
  invalid.modules.push({
    genesisFile: "genesis/src/helper.js.md",
    primary: "src/helper.js",
    files: [{
      source: "src/helper.js",
      target: "src/helper.js",
      role: "primary"
    }],
    publicSymbols: [{
      name: "helper",
      kind: "function",
      reason: "used by the API implementation"
    }],
    implementationChanges: [],
    testMigrations: [],
    reason: "Incorrectly treats one implementation file as an independent module."
  });

  await assert.rejects(
    convertProject({
      paths: ["src"],
      projectRoot: root,
      runner: planner(invalid, [])
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /directProgramConsumers/u.test(JSON.stringify(error.details))
      && /src\/helper\.js/u.test(JSON.stringify(error.details))
    )
  );
});

test("conversion permits a real interface shared by two external boundaries", async (t) => {
  const root = await createGitProject(t, {
    "src/alpha.js": [
      "import { shared } from './shared.js';",
      "export function alpha(value) { return shared(value); }",
      ""
    ].join("\n"),
    "src/beta.js": [
      "import { shared } from './shared.js';",
      "export function beta(value) { return shared(value); }",
      ""
    ].join("\n"),
    "src/shared.js": "export function shared(value) { return value; }\n"
  }, {
    exports: {
      "./alpha": "./src/alpha.js",
      "./beta": "./src/beta.js"
    }
  });
  const module = (name) => ({
    genesisFile: `genesis/src/${name}.js.md`,
    primary: `src/${name}.js`,
    files: [{
      source: `src/${name}.js`,
      target: `src/${name}.js`,
      role: "primary"
    }],
    publicSymbols: [{
      name,
      kind: "function",
      reason: name === "shared"
        ? "used by two independent package boundaries"
        : "exposed by the package boundary"
    }],
    implementationChanges: [],
    testMigrations: [],
    reason: name === "shared"
      ? "Both public package modules use this interface."
      : "This is an external package boundary."
  });
  const proposal = {
    schemaVersion: 1,
    status: "ready",
    summary: "Two package boundaries use one genuinely shared interface.",
    modules: [module("alpha"), module("beta"), module("shared")],
    finalArtifacts: [],
    diagnostics: []
  };

  const result = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: planner(proposal, [])
  });
  assert.equal(result.status, "planned");
  assert.deepEqual(
    result.semanticProposal.modules.map((entry) => entry.primary),
    ["src/alpha.js", "src/beta.js", "src/shared.js"]
  );
});

test("conversion maps Vue default imports to a shared component Program identity", async (t) => {
  const root = await createGitProject(t, {
    "src/AlphaPage.vue": [
      "<template><SharedForm /></template>",
      "<script setup>",
      "import SharedForm from './SharedForm.vue';",
      "</script>",
      ""
    ].join("\n"),
    "src/BetaPage.vue": [
      "<template><SharedForm /></template>",
      "<script setup>",
      "import SharedForm from './SharedForm.vue';",
      "</script>",
      ""
    ].join("\n"),
    "src/SharedForm.vue": "<template><form /></template>\n"
  }, {
    exports: {
      "./alpha": "./src/AlphaPage.vue",
      "./beta": "./src/BetaPage.vue"
    }
  });
  const componentEvidence = (name) => ({
    kind: "component",
    source: `src/${name}.vue`,
    symbols: [name],
    reason: "The reviewed Vue primary provides this meaningfully named component."
  });
  const consumerEvidence = (source) => ({
    kind: "production-consumers",
    source,
    symbols: ["default"],
    reason: "This independent page directly imports the shared Vue default export."
  });
  const module = (name, shared = false) => {
    const boundaryEvidence = shared
      ? [
        componentEvidence(name),
        consumerEvidence("src/AlphaPage.vue"),
        consumerEvidence("src/BetaPage.vue")
      ]
      : [componentEvidence(name)];
    return {
      genesisFile: `genesis/${name}.md`,
      primary: `src/${name}.vue`,
      environment: "project",
      publicBoundary: "component",
      boundary: shared ? "shared" : "external",
      boundaryEvidence,
      files: [{
        source: `src/${name}.vue`,
        target: `src/${name}.vue`,
        role: "primary"
      }],
      publicSymbols: [{
        name,
        kind: "component",
        reason: shared
          ? "used by two independent page modules"
          : "exposed by a reviewed component boundary",
        evidence: boundaryEvidence
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: shared
        ? "Both external pages directly consume this component."
        : "This page is an external package boundary."
    };
  };
  const proposal = {
    schemaVersion: 3,
    status: "ready",
    summary: "Two external Vue pages use one genuinely shared component.",
    modules: [
      module("AlphaPage"),
      module("BetaPage"),
      module("SharedForm", true)
    ],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
    diagnostics: []
  };

  const result = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: planner(proposal, [])
  });
  assert.equal(result.status, "planned");
  assert.deepEqual(
    result.semanticProposal.modules.map((entry) => entry.primary),
    ["src/AlphaPage.vue", "src/BetaPage.vue", "src/SharedForm.vue"]
  );
});

test("conversion preserves one explicit generator-owned structured-value bundle", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Environment

- No environment variables were supplied.

## Decided

- Keep generator lifecycle records coherent.

### Genesis structure

- Treat the exact \`CREATE_FIELDS\` and \`EDIT_FIELDS\` exports in
  \`src/form-fields.js\` as one indivisible generator-owned structured-value
  lifecycle bundle. The create and edit Program modules consume different
  values from that one generated file.
`,
    "src/alpha.js": [
      "import { CREATE_FIELDS } from './form-fields.js';",
      "export function alpha() { return CREATE_FIELDS; }",
      ""
    ].join("\n"),
    "src/beta.js": [
      "import { EDIT_FIELDS } from './form-fields.js';",
      "export function beta() { return EDIT_FIELDS; }",
      ""
    ].join("\n"),
    "src/form-fields.js": [
      "export const CREATE_FIELDS = [{ name: 'title' }];",
      "export const EDIT_FIELDS = [{ name: 'title' }, { name: 'author' }];",
      ""
    ].join("\n")
  }, {
    exports: {
      "./alpha": "./src/alpha.js",
      "./beta": "./src/beta.js"
    }
  });
  const packageEvidence = (name) => ({
    kind: "package-export",
    source: "package.json",
    symbols: [name],
    reason: `The package manifest exposes ${name}.`
  });
  const externalModule = (name) => {
    const evidence = packageEvidence(name);
    return {
      genesisFile: `genesis/${name}.md`,
      primary: `src/${name}.js`,
      environment: "project",
      publicBoundary: "library",
      boundary: "external",
      boundaryEvidence: [evidence],
      files: [{
        source: `src/${name}.js`,
        target: `src/${name}.js`,
        role: "primary"
      }],
      publicSymbols: [{
        name,
        kind: "function",
        reason: `The package exposes ${name}.`,
        evidence: [evidence]
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: `${name} is an independent package boundary.`
    };
  };
  const createConsumer = {
    kind: "production-consumers",
    source: "src/alpha.js",
    symbols: ["CREATE_FIELDS"],
    reason: "The alpha Program directly consumes the create fields."
  };
  const editConsumer = {
    kind: "production-consumers",
    source: "src/beta.js",
    symbols: ["EDIT_FIELDS"],
    reason: "The beta Program directly consumes the edit fields."
  };
  const stackDecision = {
    kind: "explicit-decision",
    source: "genesis/stack.md",
    symbols: ["CREATE_FIELDS", "EDIT_FIELDS"],
    reason: "The stack declares the exact generated values one indivisible lifecycle bundle."
  };
  const proposal = {
    schemaVersion: 3,
    status: "ready",
    summary: "Keep one cohesive generator-owned value bundle shared by two modules.",
    modules: [
      externalModule("alpha"),
      externalModule("beta"),
      {
        genesisFile: "genesis/form-fields.md",
        primary: "src/form-fields.js",
        environment: "project",
        publicBoundary: "library",
        boundary: "shared",
        boundaryEvidence: [createConsumer, editConsumer, stackDecision],
        files: [{
          source: "src/form-fields.js",
          target: "src/form-fields.js",
          role: "primary"
        }],
        publicSymbols: [
          {
            name: "CREATE_FIELDS",
            kind: "value",
            reason: "The create module consumes this generated field definition.",
            evidence: [createConsumer, stackDecision]
          },
          {
            name: "EDIT_FIELDS",
            kind: "value",
            reason: "The edit module consumes this generated field definition.",
            evidence: [editConsumer, stackDecision]
          }
        ],
        implementationChanges: [],
        testMigrations: [],
        reason: "The stack keeps these generated lifecycle values together."
      }
    ],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
    diagnostics: []
  };

  const context = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: ["src"],
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  assert.deepEqual(
    discovery.source.edges
      .filter((edge) => edge.to === "src/form-fields.js")
      .map(({ from, names }) => ({ from, names })),
    [
      { from: "src/alpha.js", names: ["CREATE_FIELDS"] },
      { from: "src/beta.js", names: ["EDIT_FIELDS"] }
    ]
  );

  const result = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      await writeWorkspace(
        workspaceRoot,
        ".genesis/conversion-proposal.json",
        `${JSON.stringify(proposal, null, 2)}\n`
      );
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
  });
  assert.equal(result.status, "planned");
  assert.equal(
    result.semanticProposal.modules.find(
      (module) => module.primary === "src/form-fields.js"
    ).publicSymbols.length,
    2
  );

  const exactStackSource = await fs.readFile(
    path.join(root, "genesis/stack.md"),
    "utf8"
  );
  const ordinaryValueSource = await fs.readFile(
    path.join(root, "src/form-fields.js"),
    "utf8"
  );
  const assertStackDeclarationRejected = async (stackSource, sourceFacts) => {
    await writeWorkspace(root, "genesis/stack.md", stackSource);
    const rejectedTechnologyStack = await readTechnologyStack(root);
    assert.throws(
      () => validateConversionProposal(proposal, sourceFacts, {
        technologyStack: rejectedTechnologyStack
      }),
      (error) => (
        error.code === "CONVERSION_PROPOSAL_INVALID"
        && /not used directly by two Program modules/u.test(error.message)
        && error.details.violations.length === 2
      )
    );
  };
  await assertStackDeclarationRejected(`# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Decided

- Do not treat the exact CREATE_FIELDS and EDIT_FIELDS exports in
  src/form-fields.js as one indivisible generated structured-value bundle.
`, discovery);
  await assertStackDeclarationRejected(`# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Decided

- Treat the exact CREATE_FIELDS and EDIT_FIELDS exports in
  src/form-fields.js.backup as one indivisible generated structured-value
  bundle.
`, discovery);
  const genericStackSource = `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Environment

- No environment variables were supplied.

## Decided

### Genesis structure

- A \`crud-ui-generator crud\` form-fields target bearing separate generated
  create and edit contract markers may remain one coherent generated Program
  module when the create and edit Programs already name their respective
  values under Uses. Apply the consumer rule at the module boundary and do not
  require every co-located value to be imported by both routes.
`;
  const markedValueSource = `${ordinaryValueSource}
// jskit:crud-ui-form-fields:new
// jskit:crud-ui-form-fields:new
// jskit:crud-ui-form-fields:edit
`;
  await writeWorkspace(root, "genesis/stack.md", genericStackSource);
  await writeWorkspace(root, "src/form-fields.js", markedValueSource);
  const genericTechnologyStack = await readTechnologyStack(root);
  const genericDiscovery = await discoverConversion({
    projectRoot: root,
    paths: ["src"],
    gitContext: context,
    stackContextPaths: []
  });
  assert.deepEqual(
    genericDiscovery.source.files.find(
      (file) => file.path === "src/form-fields.js"
    ).generatedValueBundleMarkers,
    [
      "// jskit:crud-ui-form-fields:new",
      "// jskit:crud-ui-form-fields:edit"
    ]
  );
  assert.doesNotThrow(() => validateConversionProposal(
    proposal,
    genericDiscovery,
    { technologyStack: genericTechnologyStack }
  ));

  await writeWorkspace(root, "src/form-fields.js", ordinaryValueSource);
  const unmarkedDiscovery = await discoverConversion({
    projectRoot: root,
    paths: ["src"],
    gitContext: context,
    stackContextPaths: []
  });
  assert.throws(
    () => validateConversionProposal(proposal, unmarkedDiscovery, {
      technologyStack: genericTechnologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /not used directly by two Program modules/u.test(error.message)
      && error.details.violations.length === 2
    )
  );

  await writeWorkspace(root, "src/form-fields.js", markedValueSource);
  await writeWorkspace(root, "genesis/stack.md", `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Environment

- No environment variables were supplied.

## Decided

### Genesis structure

- A crud-ui-generator form-fields file may keep generated create and edit
  values together when convenient.
`);
  const nearTechnologyStack = await readTechnologyStack(root);
  const nearWordingDiscovery = await discoverConversion({
    projectRoot: root,
    paths: ["src"],
    gitContext: context,
    stackContextPaths: []
  });
  assert.throws(
    () => validateConversionProposal(proposal, nearWordingDiscovery, {
      technologyStack: nearTechnologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /not used directly by two Program modules/u.test(error.message)
      && error.details.violations.length === 2
    )
  );
  await assertStackDeclarationRejected(`# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Decided

- A crud-ui-generator crud form-fields target bearing separate generated
  create and edit markers may remain one coherent generated Program module is
  a rule this project rejects. Do not apply the consumer rule at the module
  boundary.
`, nearWordingDiscovery);
  await writeWorkspace(root, "genesis/stack.md", exactStackSource);
  await writeWorkspace(root, "src/form-fields.js", ordinaryValueSource);

  const incompleteDecisionProposal = structuredClone(proposal);
  incompleteDecisionProposal.modules[2].boundaryEvidence.find(
    (evidence) => evidence.kind === "explicit-decision"
  ).symbols = ["CREATE_FIELDS"];
  assert.throws(
    () => validateConversionProposal(
      incompleteDecisionProposal,
      discovery,
      { technologyStack }
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /Public-symbol evidence does not identify that symbol/u.test(
        error.message
      )
      && error.details.primary === "src/form-fields.js"
      && error.details.symbol === "EDIT_FIELDS"
    )
  );

  const consumerProgram = (name, field) => `# ${name}

## Boundary

\`library\`

## Uses

- [\`${field}\`](@/form-fields.md#${field.toLowerCase().replaceAll("_", "-")})

## Provides

### \`${name}()\`

#### Parameters

No parameters.

#### What it does

It returns the configured fields from \`${field}\`.

#### Returns

The configured fields.
`;
  await writeWorkspace(
    root,
    "genesis/alpha.md",
    consumerProgram("alpha", "CREATE_FIELDS")
  );
  await writeWorkspace(
    root,
    "genesis/beta.md",
    consumerProgram("beta", "EDIT_FIELDS")
  );
  await writeWorkspace(root, "genesis/form-fields.md", `# Form fields

## Boundary

\`library\`

## Uses

- Nothing outside this file.

## Provides

### \`CREATE_FIELDS\`

The ordered fields used by alpha.

### \`EDIT_FIELDS\`

The ordered fields used by beta.
`);
  let linked;
  try {
    linked = await validateCompletePlannedProgramGraph(
      root,
      result,
      technologyStack
    );
  } catch (error) {
    assert.fail(`${error.code}: ${JSON.stringify(error.details, null, 2)}`);
  }
  assert.equal(linked.modules, 3);
  assert.equal(linked.providers, 4);

  const realization = ({
    boundary,
    boundaryEvidence,
    programFile,
    primary
  }) => `${JSON.stringify({
    schemaVersion: 3,
    programFile,
    environment: "project",
    boundary,
    boundaryEvidence,
    files: [{ path: primary, role: "primary" }]
  }, null, 2)}\n`;
  await writeWorkspace(
    root,
    ".genesis/ownership/alpha.md.json",
    realization({
      programFile: "genesis/alpha.md",
      primary: "src/alpha.js",
      boundary: "external",
      boundaryEvidence: [packageEvidence("alpha")]
    })
  );
  await writeWorkspace(
    root,
    ".genesis/ownership/beta.md.json",
    realization({
      programFile: "genesis/beta.md",
      primary: "src/beta.js",
      boundary: "external",
      boundaryEvidence: [packageEvidence("beta")]
    })
  );
  await writeWorkspace(
    root,
    ".genesis/ownership/form-fields.md.json",
    realization({
      programFile: "genesis/form-fields.md",
      primary: "src/form-fields.js",
      boundary: "shared",
      boundaryEvidence: [createConsumer, editConsumer, stackDecision]
    })
  );
  const ordinaryCheck = await checkProgramTree({
    projectRoot: root,
    writeProjections: false
  });
  assert.equal(
    ordinaryCheck.status,
    "ok",
    JSON.stringify(ordinaryCheck.files.flatMap((file) => file.diagnostics), null, 2)
  );
  await writeWorkspace(root, "genesis/stack.md", genericStackSource);
  await writeWorkspace(root, "src/form-fields.js", markedValueSource);
  const genericOrdinaryCheck = await checkProgramTree({
    projectRoot: root,
    writeProjections: false
  });
  assert.equal(genericOrdinaryCheck.status, "ok");
  await writeWorkspace(root, "src/form-fields.js", ordinaryValueSource);
  const missingMarkerCheck = await checkProgramTree({
    projectRoot: root,
    writeProjections: false
  });
  assert.equal(missingMarkerCheck.status, "invalid");
  assert.equal(
    missingMarkerCheck.files.find(
      (file) => file.programPath === "genesis/form-fields.md"
    ).diagnostics.filter(
      (entry) => entry.code === "PROGRAM_SYMBOL_HAS_TOO_FEW_PRODUCTION_CONSUMERS"
    ).length,
    2
  );
  await writeWorkspace(root, "genesis/stack.md", exactStackSource);

  const callableProposal = structuredClone(proposal);
  for (const symbol of callableProposal.modules[2].publicSymbols) {
    symbol.kind = "function";
  }
  callableProposal.modules[2].implementationChanges = [
    "Convert both exported field definitions to callables while preserving their results."
  ];
  assert.throws(
    () => validateConversionProposal(callableProposal, discovery, {
      technologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /not used directly by two Program modules/u.test(error.message)
      && error.details.violations.length === 2
    )
  );
});

test("transitive reachability does not promote a single-consumer helper", async (t) => {
  const root = await createGitProject(t, {
    "src/alpha.js": [
      "import { configuration } from './configuration.js';",
      "export function alpha() { return configuration(); }",
      ""
    ].join("\n"),
    "src/beta.js": [
      "import { configuration } from './configuration.js';",
      "export function beta() { return configuration(); }",
      ""
    ].join("\n"),
    "src/configuration.js": [
      "import { policy } from './policy.js';",
      "export function configuration() { return policy(); }",
      ""
    ].join("\n"),
    "src/policy.js": "export function policy() { return 'strict'; }\n"
  }, {
    exports: {
      "./alpha": "./src/alpha.js",
      "./beta": "./src/beta.js"
    }
  });
  const module = (name, files = [{
    source: `src/${name}.js`,
    target: `src/${name}.js`,
    role: "primary"
  }]) => ({
    genesisFile: `genesis/src/${name}.js.md`,
    primary: `src/${name}.js`,
    files,
    publicSymbols: [{
      name,
      kind: "function",
      reason: ["alpha", "beta"].includes(name)
        ? "exposed by a package boundary"
        : "used by another Program module"
    }],
    implementationChanges: [],
    testMigrations: [],
    reason: `${name} has an intentionally reviewed Program boundary.`
  });
  const invalid = {
    schemaVersion: 1,
    status: "ready",
    summary: "Incorrectly promotes a helper reached through shared configuration.",
    modules: [
      module("alpha"),
      module("beta"),
      module("configuration"),
      module("policy")
    ],
    finalArtifacts: [],
    diagnostics: []
  };
  const valid = structuredClone(invalid);
  valid.summary = "The shared configuration owns its single-consumer policy helper.";
  valid.modules = valid.modules.filter((entry) => entry.primary !== "src/policy.js");
  valid.modules.find((entry) => entry.primary === "src/configuration.js").files.push({
    source: "src/policy.js",
    target: "src/policy.js",
    role: "auxiliary"
  });
  let attempts = 0;

  const result = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      attempts += 1;
      if (attempts === 2) {
        assert.match(prompt, /not used directly by two Program modules/u);
        assert.match(prompt, /genesis\/src\/policy\.js\.md/u);
        assert.match(prompt, /Transitive use/u);
      }
      const proposal = attempts === 1 ? invalid : valid;
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
  });

  assert.equal(result.status, "planned");
  assert.equal(attempts, 2);
  assert.deepEqual(
    result.semanticProposal.modules
      .find((entry) => entry.primary === "src/configuration.js")
      .files,
    [
      {
        source: "src/configuration.js",
        target: "src/configuration.js",
        role: "primary"
      },
      {
        source: "src/policy.js",
        target: "src/policy.js",
        role: "auxiliary"
      }
    ]
  );
});

test("scoped conversion cannot make unselected source a final artifact", async (t) => {
  const root = await createGitProject(t, {
    "src/api.js": "export function run(value) { return value; }\n",
    "src/unselected.js": "export const retained = true;\n"
  }, {
    exports: "./src/api.js"
  });
  const invalid = {
    schemaVersion: 1,
    status: "ready",
    summary: "Convert the API and incorrectly exempt unselected source.",
    modules: [{
      genesisFile: "genesis/src/api.js.md",
      primary: "src/api.js",
      files: [{ source: "src/api.js", target: "src/api.js", role: "primary" }],
      publicSymbols: [{
        name: "run",
        kind: "function",
        reason: "exposed by the package boundary"
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "This is the selected package boundary."
    }],
    finalArtifacts: [{
      path: "src/unselected.js",
      reason: "Incorrectly retained merely because it was not selected."
    }],
    diagnostics: []
  };

  await assert.rejects(
    convertProject({
      paths: ["src/api.js"],
      projectRoot: root,
      runner: planner(invalid, [])
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /outside the selected conversion scope/u.test(error.message)
    )
  );
});

test("reviewed conversion moves a helper privately, migrates tests, verifies, and converges", async (t) => {
  const root = await sourceOnlyProject(t);
  const calls = [];
  const runner = convertingRunner(calls);
  const plan = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner
  });
  assert.equal(plan.status, "planned");

  const converted = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner,
    write: true
  });
  assert.equal(converted.status, "completed");
  assert.deepEqual(calls, ["plan", "program", "implementation"]);
  assert.deepEqual(
    converted.verification.map(({ kind, argv, status }) => ({
      kind,
      argv,
      status
    })),
    [
      {
        kind: "prepare",
        argv: ["node", "-e", "process.stdout.write(\"prepared\")"],
        status: "passed"
      },
      {
        kind: "verify",
        argv: ["node", "test/api.test.js"],
        status: "passed"
      }
    ]
  );
  assert.equal(
    await fs.readFile(path.join(root, "src/api/helper.js"), "utf8"),
    "export function helper(value) { return value * 2; }\n"
  );
  await assert.rejects(fs.stat(path.join(root, "src/helper.js")), /ENOENT/u);
  assert.match(
    await fs.readFile(path.join(root, "test/api.test.js"), "utf8"),
    /import \{ run \}/u
  );
  const ownership = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/ownership/src/api.js.md.json"),
    "utf8"
  ));
  assert.equal(ownership.boundary, "external");
  assert.deepEqual(
    ownership.files,
    [
      { path: "src/api.js", role: "primary" },
      { path: "src/api/helper.js", role: "auxiliary" }
    ]
  );

  const statusBefore = await git(root, ["status", "--porcelain=v1", "--untracked-files=all"]);
  let unexpectedCalls = 0;
  const converged = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: async () => {
      unexpectedCalls += 1;
      throw new Error("Converged conversion invoked AI.");
    }
  });
  assert.equal(converged.status, "converged");
  assert.equal(unexpectedCalls, 0);
  assert.equal(
    await git(root, ["status", "--porcelain=v1", "--untracked-files=all"]),
    statusBefore
  );
});

test("reviewed conversion owns a fixed-path private auxiliary without moving it", async (t) => {
  const root = await sourceOnlyProject(t);
  const calls = [];
  const proposal = fixedAuxiliaryProposal();
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      calls.push("plan");
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    if (context.task === "draft-program") {
      calls.push("program");
      await writeWorkspace(workspaceRoot, "genesis/src/api.js.md", apiProgram());
      return report(mode, "updated", "Drafted the API Program.");
    }
    calls.push("implementation");
    return report(mode, "unchanged", "The reviewed implementation already conforms.", {
      implementationChanges: []
    });
  };

  const planned = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner
  });
  assert.equal(planned.status, "planned");

  const converted = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner,
    write: true
  });
  assert.equal(converted.status, "completed");
  assert.deepEqual(calls, ["plan", "program"]);
  assert.equal(
    converted.results.find(({ id }) => id === "implementation:genesis/src/api.js.md")?.kind,
    "adopt-module"
  );
  assert.equal(
    await fs.readFile(path.join(root, "src/helper.js"), "utf8"),
    "export function helper(value) { return value * 2; }\n"
  );
  assert.deepEqual(
    JSON.parse(await fs.readFile(
      path.join(root, ".genesis/ownership/src/api.js.md.json"),
      "utf8"
    )).files,
    [
      { path: "src/api.js", role: "primary" },
      { path: "src/helper.js", role: "auxiliary" }
    ]
  );
});

test("conversion rejects an auxiliary path absent from the reviewed module", async (t) => {
  const root = await sourceOnlyProject(t);
  const baseRunner = convertingRunner([]);
  const runner = async (request) => {
    const result = await baseRunner(request);
    if (!request.prompt.includes("EXISTING-CODEBASE IMPLEMENTATION ALIGNER")) {
      return result;
    }
    await writeWorkspace(
      request.workspaceRoot,
      "src/api/unreviewed-helper.js",
      "export const unreviewed = true;\n"
    );
    return result;
  };

  await convertProject({ paths: ["src"], projectRoot: root, runner });
  await assert.rejects(
    convertProject({ paths: ["src"], projectRoot: root, runner, write: true }),
    (error) => (
      error.code === "ATOMIC_WRITE_BOUNDARY_VIOLATION"
      && error.details.forbidden.includes("src/api/unreviewed-helper.js")
    )
  );
});

test("conversion keeps nested primary modules out of their parent's auxiliary inventory", async (t) => {
  const root = await createGitProject(t, {
    "src/api.js": "export function api(value) { return value; }\n",
    "src/api/index.js": "export function detail(value) { return value; }\n"
  }, {
    exports: {
      "./api": "./src/api.js",
      "./detail": "./src/api/index.js"
    }
  });
  const module = (name, primary) => ({
    genesisFile: `genesis/${primary}.md`,
    primary,
    files: [{ source: primary, target: primary, role: "primary" }],
    publicSymbols: [{
      name,
      kind: "function",
      reason: "exposed through an exact package export"
    }],
    implementationChanges: [],
    testMigrations: [],
    reason: "This is an independent reviewed package boundary."
  });
  const proposal = {
    schemaVersion: 1,
    status: "ready",
    summary: "Preserve two nested but independent package boundaries.",
    modules: [
      module("api", "src/api.js"),
      module("detail", "src/api/index.js")
    ],
    finalArtifacts: [],
    diagnostics: []
  };
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    const name = context.module.primary === "src/api.js" ? "api" : "detail";
    await writeWorkspace(
      workspaceRoot,
      context.module.genesisFile,
      simpleProgram(name)
    );
    return report(mode, "updated", `Drafted ${name}.`);
  };

  const planned = await convertProject({ projectRoot: root, runner });
  const converted = await convertProject({
    projectRoot: root,
    runner,
    write: true
  });

  assert.equal(converted.status, "completed");
  const outer = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/ownership/src/api.js.md.json"),
    "utf8"
  ));
  const nested = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/ownership/src/api/index.js.md.json"),
    "utf8"
  ));
  assert.deepEqual(outer.files, [{ path: "src/api.js", role: "primary" }]);
  assert.deepEqual(nested.files, [{ path: "src/api/index.js", role: "primary" }]);

  const context = await gitContext(root);
  const outerPair = (await resolveRealizationInput({
    inputPath: "genesis/src/api.js.md",
    projectRoot: root
  })).pair;
  const staleSnapshot = await currentPairSnapshot(root, outerPair);
  staleSnapshot.auxiliaries["src/api/index.js"] = await pathState(
    path.join(root, "src/api/index.js")
  );
  await writeCheckpoint(context, outerPair.programPath, {
    head: context.head,
    branch: context.branch,
    pair: outerPair,
    snapshot: staleSnapshot,
    contextHash: null,
    dependencyHash: null,
    runner: { model: "gpt-5.6-sol", reasoningEffort: "xhigh" },
    recordedAt: new Date().toISOString()
  });
  assert.equal(
    (await statusFile({
      projectRoot: root,
      inputPath: outerPair.programPath
    })).mode,
    "IMPLEMENTATION_TO_PROGRAM"
  );

  const reconciled = await reconcileSemanticOwnership({
    projectRoot: root,
    context,
    plan: planned,
    observeGitContext: () => gitContext(root)
  });

  assert.deepEqual(reconciled.changedPaths, []);
  assert.deepEqual(reconciled.checkpointedModules, [outerPair.programPath]);
  assert.equal(
    (await statusFile({
      projectRoot: root,
      inputPath: outerPair.programPath
    })).mode,
    "NO_CHANGE"
  );
});

test("conversion makes an adopted Program command executable", async (t) => {
  const root = await createGitProject(t, {
    "bin/tool.js": "console.log(\"tool\");\n"
  }, {
    bin: { tool: "./bin/tool.js" }
  });
  const proposal = {
    schemaVersion: 1,
    status: "ready",
    summary: "Adopt the package command.",
    modules: [{
      genesisFile: "genesis/bin/tool.js.md",
      primary: "bin/tool.js",
      files: [{
        source: "bin/tool.js",
        target: "bin/tool.js",
        role: "primary"
      }],
      publicSymbols: [{
        name: "tool",
        kind: "command",
        reason: "declared by the package command boundary"
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "This is the executable package command."
    }],
    finalArtifacts: [],
    diagnostics: []
  };
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
    await writeWorkspace(
      workspaceRoot,
      "genesis/bin/tool.js.md",
      COMMAND_PROGRAM.replaceAll("Example", "Tool").replaceAll("example", "tool")
    );
    return report(mode, "updated", "Drafted the tool command.");
  };

  await convertProject({ projectRoot: root, runner });
  const converted = await convertProject({
    projectRoot: root,
    runner,
    write: true
  });

  assert.equal(converted.status, "completed");
  assert.equal(
    await fs.readFile(path.join(root, "bin/tool.js"), "utf8"),
    "#!/usr/bin/env node\nconsole.log(\"tool\");\n"
  );
  assert.notEqual((await fs.stat(path.join(root, "bin/tool.js"))).mode & 0o111, 0);
});

test("a new module receives established Genesis providers in its linker table", async (t) => {
  const establishedProgram = `# Established operation

Provides an already adopted public operation.

## Uses

- Nothing outside this file.

## Provides

### \`existing()\`

#### Parameters

* \`value\`: a number

#### What it does

It returns \`value\` unchanged.

#### Returns

The input number.
`;
  const newProgram = `# New operation

Builds on an already adopted public operation.

## Uses

- [\`existing()\`](@/src/existing.js.md#existing)

## Provides

### \`next()\`

#### Parameters

* \`value\`: a number

#### What it does

It calls \`existing()\` with \`value\` and returns the result.

#### Returns

The number returned by \`existing()\`.
`;
  const proposal = {
    schemaVersion: 1,
    status: "ready",
    summary: "Adopt one new package boundary beside an established module.",
    modules: [{
      genesisFile: "genesis/src/next.js.md",
      primary: "src/next.js",
      files: [{
        source: "src/next.js",
        target: "src/next.js",
        role: "primary"
      }],
      publicSymbols: [{
        name: "next",
        kind: "function",
        reason: "exposed by the package boundary"
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "This is the newly adopted package boundary."
    }],
    finalArtifacts: [],
    diagnostics: []
  };
  const root = await createGitProject(t, {
    "genesis/src/existing.js.md": establishedProgram,
    ".genesis/ownership/src/existing.js.md.json": ownershipManifest(
      "genesis/src/existing.js.md",
      [{ path: "src/existing.js", role: "primary" }]
    ),
    "src/existing.js": "export function existing(value) { return value; }\n",
    "src/next.js": [
      "import { existing } from './existing.js';",
      "export function next(value) { return existing(value); }",
      ""
    ].join("\n")
  }, {
    exports: {
      "./existing": "./src/existing.js",
      "./next": "./src/next.js"
    }
  });
  let sawEstablishedProvider = false;
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary);
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    if (context.task === "draft-program") {
      sawEstablishedProvider = context.allowedProgramProviders.some((provider) => (
        provider.identity === "@/src/existing.js.md#existing"
        && provider.genesisFile === "genesis/src/existing.js.md"
      ));
      await writeWorkspace(workspaceRoot, "genesis/src/next.js.md", newProgram);
      return report(mode, "updated", "Drafted the new Program module.");
    }
    assert.equal(context.task, "align-implementation");
    return report(mode, "unchanged", "Existing implementation already matches Program.");
  };

  const plan = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner
  });
  assert.equal(plan.status, "planned");
  const converted = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner,
    write: true
  });
  assert.equal(converted.status, "completed");
  assert.equal(sawEstablishedProvider, true);
});

test("a module repair receives the rejected candidate and every unrelated shared type diagnostic", async (t) => {
  const root = await sourceOnlyProject(t);
  const badTypes = `# Shared types

Complex data shared between Program modules.

## Uses

- Nothing outside this file.

## Provides

### \`Implementation scratch state\`

An object used only while arranging implementation files.

### \`Temporary parser record\`

An object used only by one private parser.
`;
  let programAttempt = 0;
  let implementationAttempts = 0;
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(workspaceRoot, readyProposal());
      return report(mode, "updated", "Planned one API module.", {
        implementationChanges: []
      });
    }

    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    if (context.task === "align-implementation") {
      implementationAttempts += 1;
      const helper = await fs.readFile(
        path.join(workspaceRoot, "src/helper.js"),
        "utf8"
      );
      await writeWorkspace(workspaceRoot, "src/api/helper.js", helper);
      await fs.rm(path.join(workspaceRoot, "src/helper.js"));
      await writeWorkspace(
        workspaceRoot,
        "src/api.js",
        [
          "import { helper } from './api/helper.js';",
          "export function run(value) { return helper(value); }",
          ""
        ].join("\n")
      );
      await writeWorkspace(
        workspaceRoot,
        "test/api.test.js",
        [
          "import assert from 'node:assert/strict';",
          "import { run } from '../src/api.js';",
          "assert.equal(run(2), 4);",
          ""
        ].join("\n")
      );
      return report(mode, "updated", "Aligned the API implementation.");
    }

    assert.equal(context.task, "draft-program");
    programAttempt += 1;
    if (programAttempt === 1) {
      await writeWorkspace(workspaceRoot, "genesis/src/api.js.md", apiProgram());
      await writeWorkspace(workspaceRoot, "genesis/types.md", badTypes);
      return report(mode, "updated", "Created a candidate with speculative shared types.");
    }

    assert.equal(programAttempt, 2);
    assert.match(prompt, /REPAIR THE CURRENT CANDIDATE IN PLACE/u);
    assert.match(prompt, /"candidateAttempt": 2/u);
    assert.match(prompt, /Implementation scratch state/u);
    assert.match(prompt, /Temporary parser record/u);
    assert.match(prompt, /UNRELATED_SHARED_TYPE_ADDED/u);
    assert.match(prompt, /# Public API/u);
    await fs.rm(path.join(workspaceRoot, "genesis/types.md"));
    return report(mode, "updated", "Removed both speculative shared types.");
  };

  await convertProject({ paths: ["src"], projectRoot: root, runner });
  const converted = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner,
    write: true
  });
  assert.equal(converted.status, "completed");
  assert.equal(programAttempt, 2);
  assert.equal(implementationAttempts, 1);
  await assert.rejects(fs.stat(path.join(root, "genesis/types.md")), /ENOENT/u);
  assert.equal(
    await fs.readFile(path.join(root, "genesis/src/api.js.md"), "utf8"),
    apiProgram()
  );
});

test("an exhausted Program draft remains available and resumes in place", async (t) => {
  const root = await sourceOnlyProject(t);
  const sessionId = "019fa222-2222-7222-8222-222222222222";
  const badProgram = apiProgram().replace(
    "- Nothing outside this file.",
    "- [`helper()`](@/src/api/helper.js.md#helper)"
  );
  let attempts = 0;
  const planningRunner = planner(readyProposal(), []);
  await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: planningRunner
  });

  let rejected;
  try {
    await convertProject({
      paths: ["src"],
      projectRoot: root,
      write: true,
      runner: async ({
        mode,
        persistent,
        prompt,
        sessionId: requestedSessionId,
        workspaceRoot
      }) => {
        attempts += 1;
        assert.equal(persistent, true);
        assert.equal(requestedSessionId, attempts === 1 ? null : sessionId);
        if (attempts > 1) {
          assert.match(prompt, /PROGRAM_USE_IS_IMPLEMENTATION_DETAIL/u);
          assert.match(prompt, /module-auxiliary/u);
          assert.match(prompt, /allowedProgramProviders/u);
        }
        await writeWorkspace(
          workspaceRoot,
          "genesis/src/api.js.md",
          badProgram
        );
        const value = report(
          mode,
          "updated",
          "Incorrectly exposed a private helper."
        );
        Object.defineProperty(value, "runner", {
          value: { sessionId },
          enumerable: false
        });
        return value;
      }
    });
  } catch (error) {
    rejected = error;
  }
  assert.equal(rejected?.code, "CONVERSION_PROGRAM_USE_INVALID");
  assert.equal(attempts, 3);
  const candidateDirectory = rejected.details?.candidateDirectory;
  assert.equal(typeof candidateDirectory, "string");
  assert.equal(
    await fs.readFile(
      path.join(candidateDirectory, "workspace/genesis/src/api.js.md"),
      "utf8"
    ),
    badProgram
  );
  await assert.rejects(
    fs.stat(path.join(root, "genesis/src/api.js.md")),
    /ENOENT/u
  );

  const alignmentRunner = convertingRunner([]);
  let resumedDraft = 0;
  const resumed = await convertProject({
    projectRoot: root,
    resume: true,
    runner: async (request) => {
      const context = JSON.parse(await fs.readFile(
        path.join(request.workspaceRoot, ".genesis/context.json"),
        "utf8"
      ));
      if (context.task === "draft-program") {
        resumedDraft += 1;
        assert.equal(request.persistent, true);
        assert.equal(request.sessionId, sessionId);
        assert.match(request.prompt, /"candidateAttempt": 4/u);
        assert.match(request.prompt, /PROGRAM_USE_IS_IMPLEMENTATION_DETAIL/u);
        assert.match(request.prompt, /src\/api\/helper\.js\.md#helper/u);
        await writeWorkspace(
          request.workspaceRoot,
          "genesis/src/api.js.md",
          apiProgram()
        );
        return report(request.mode, "updated", "Kept the helper private.");
      }
      return alignmentRunner(request);
    }
  });
  assert.equal(resumed.status, "completed");
  assert.equal(resumedDraft, 1);
  await assert.rejects(fs.stat(candidateDirectory), /ENOENT/u);
});

test("resume installs a preserved candidate that now validates without another AI turn", async (t) => {
  const root = await sourceOnlyProject(t);
  await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: planner(readyProposal(), [])
  });
  let draftCalls = 0;
  let rejected;
  try {
    await convertProject({
      paths: ["src"],
      projectRoot: root,
      write: true,
      runner: async ({ workspaceRoot }) => {
        draftCalls += 1;
        await writeWorkspace(
          workspaceRoot,
          "genesis/src/api.js.md",
          apiProgram()
        );
        const error = new Error("Simulated lost runner response after a valid write.");
        error.details = {
          sessionId: "019fa333-3333-7333-8333-333333333333"
        };
        throw error;
      }
    });
  } catch (error) {
    rejected = error;
  }
  assert.match(rejected?.message || "", /lost runner response/u);
  assert.equal(draftCalls, 1);
  const candidateDirectory = rejected.details?.candidateDirectory;
  assert.equal(typeof candidateDirectory, "string");

  const alignmentRunner = convertingRunner([]);
  const resumed = await convertProject({
    projectRoot: root,
    resume: true,
    runner: async (request) => {
      const context = JSON.parse(await fs.readFile(
        path.join(request.workspaceRoot, ".genesis/context.json"),
        "utf8"
      ));
      if (context.task === "draft-program") {
        throw new Error("A mechanically valid preserved candidate invoked AI.");
      }
      return alignmentRunner(request);
    }
  });

  assert.equal(resumed.status, "completed");
  assert.equal(draftCalls, 1);
  assert.equal(
    await fs.readFile(path.join(root, "genesis/src/api.js.md"), "utf8"),
    apiProgram()
  );
  await assert.rejects(fs.stat(candidateDirectory), /ENOENT/u);
});

test("independent Program drafts use two isolated workers and install in stable order", async (t) => {
  const root = await createGitProject(t, {
    "src/alpha.js": "export function alpha(value) { return value; }\n",
    "src/beta.js": "export function beta(value) { return value; }\n"
  }, {
    exports: {
      "./alpha": "./src/alpha.js",
      "./beta": "./src/beta.js"
    }
  });
  const proposal = twoModuleProposal();
  const events = [];
  const completions = [];
  let active = 0;
  let maximumActive = 0;
  let workerArrivals = 0;
  let releaseWorkers;
  const workersReady = new Promise((resolve) => {
    releaseWorkers = resolve;
  });
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    assert.equal(context.task, "draft-program");
    const name = path.basename(context.module.primary, ".js");
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    workerArrivals += 1;
    if (workerArrivals === 2) releaseWorkers();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("The independent Program draft workers did not overlap.")),
        10_000
      );
      workersReady.then(() => {
        clearTimeout(timer);
        resolve();
      }, reject);
    });
    await new Promise((resolve) => setTimeout(resolve, name === "alpha" ? 60 : 10));
    await writeWorkspace(
      workspaceRoot,
      context.module.genesisFile,
      simpleProgram(name)
    );
    completions.push(name);
    active -= 1;
    return report(mode, "updated", `Drafted ${name}.`);
  };

  await convertProject({ projectRoot: root, runner });
  const converted = await convertProject({
    projectRoot: root,
    runner,
    write: true,
    onEvent: (event) => events.push(event)
  });

  assert.equal(converted.status, "completed");
  assert.equal(maximumActive, 2);
  assert.deepEqual(completions, ["beta", "alpha"]);
  assert.deepEqual(
    converted.results
      .filter((entry) => entry.kind === "draft-program")
      .map((entry) => entry.id),
    [
      "program:genesis/src/alpha.js.md",
      "program:genesis/src/beta.js.md"
    ]
  );
  assert.equal(
    events.some((event) => event.code === "CONVERSION_PARALLEL_DRAFT_STARTED"),
    true
  );
  assert.equal(
    await fs.readFile(path.join(root, "genesis/src/alpha.js.md"), "utf8"),
    simpleProgram("alpha")
  );
  assert.equal(
    await fs.readFile(path.join(root, "genesis/src/beta.js.md"), "utf8"),
    simpleProgram("beta")
  );
});

test("resume reuses a valid prefetched draft after interruption between actions", async (t) => {
  const root = await createGitProject(t, {
    "src/alpha.js": "export function alpha(value) { return value; }\n",
    "src/beta.js": "export function beta(value) { return value; }\n"
  }, {
    exports: {
      "./alpha": "./src/alpha.js",
      "./beta": "./src/beta.js"
    }
  });
  const proposal = twoModuleProposal();
  const drafts = new Map();
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    const name = path.basename(context.module.primary, ".js");
    drafts.set(name, (drafts.get(name) || 0) + 1);
    await writeWorkspace(
      workspaceRoot,
      context.module.genesisFile,
      simpleProgram(name)
    );
    return report(mode, "updated", `Drafted ${name}.`);
  };

  await convertProject({ projectRoot: root, runner });
  let interrupt = true;
  await assert.rejects(
    convertProject({
      projectRoot: root,
      runner,
      write: true,
      onEvent: (event) => {
        if (
          interrupt
          && event.code === "CONVERSION_ACTION_COMPLETED"
          && event.details.id === "program:genesis/src/alpha.js.md"
        ) {
          interrupt = false;
          throw new Error("Simulated interruption after the first installation.");
        }
      }
    }),
    /Simulated interruption after the first installation/u
  );
  assert.deepEqual(Object.fromEntries(drafts), { alpha: 1, beta: 1 });
  await assert.rejects(
    fs.stat(path.join(root, "genesis/src/beta.js.md")),
    /ENOENT/u
  );

  const resumed = await convertProject({
    projectRoot: root,
    runner,
    resume: true
  });

  assert.equal(resumed.status, "completed");
  assert.deepEqual(Object.fromEntries(drafts), { alpha: 1, beta: 1 });
  assert.equal(
    await fs.readFile(path.join(root, "genesis/src/beta.js.md"), "utf8"),
    simpleProgram("beta")
  );
});

test("resume regenerates a prefetched draft after accepted shared types change", async (t) => {
  const root = await createGitProject(t, {
    "src/alpha.js": "export function alpha(value) { return value; }\n",
    "src/beta.js": "export function beta(value) { return value; }\n"
  }, {
    exports: {
      "./alpha": "./src/alpha.js",
      "./beta": "./src/beta.js"
    }
  });
  const proposal = twoModuleProposal();
  const drafts = new Map();
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    const name = path.basename(context.module.primary, ".js");
    drafts.set(name, (drafts.get(name) || 0) + 1);
    if (name === "alpha") {
      await writeWorkspace(
        workspaceRoot,
        context.module.genesisFile,
        typedProgram("alpha", "Alpha record")
      );
      await writeWorkspace(
        workspaceRoot,
        "genesis/types.md",
        sharedTypes(["Alpha record"])
      );
    } else {
      await writeWorkspace(
        workspaceRoot,
        context.module.genesisFile,
        simpleProgram("beta")
      );
    }
    return report(mode, "updated", `Drafted ${name}.`);
  };

  await convertProject({ projectRoot: root, runner });
  await assert.rejects(
    convertProject({
      projectRoot: root,
      runner,
      write: true,
      onEvent: (event) => {
        if (
          event.code === "CONVERSION_ACTION_COMPLETED"
          && event.details.id === "program:genesis/src/alpha.js.md"
        ) {
          throw new Error("Simulated interruption after the shared-type write.");
        }
      }
    }),
    /Simulated interruption after the shared-type write/u
  );
  assert.deepEqual(Object.fromEntries(drafts), { alpha: 1, beta: 1 });

  const resumed = await convertProject({
    projectRoot: root,
    runner,
    resume: true
  });

  assert.equal(resumed.status, "completed");
  assert.deepEqual(Object.fromEntries(drafts), { alpha: 1, beta: 2 });
  assert.equal(
    await fs.readFile(path.join(root, "genesis/types.md"), "utf8"),
    sharedTypes(["Alpha record"])
  );
  assert.equal(
    await fs.readFile(path.join(root, "genesis/src/beta.js.md"), "utf8"),
    simpleProgram("beta")
  );
});

test("concurrent shared-type writers are regenerated serially without overwriting types", async (t) => {
  const root = await createGitProject(t, {
    "src/alpha.js": "export function alpha(value) { return value; }\n",
    "src/beta.js": "export function beta(value) { return value; }\n"
  }, {
    exports: {
      "./alpha": "./src/alpha.js",
      "./beta": "./src/beta.js"
    }
  });
  const proposal = twoModuleProposal();
  const events = [];
  let active = 0;
  let maximumActive = 0;
  const drafts = new Map();
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    assert.equal(context.task, "draft-program");
    const name = path.basename(context.module.primary, ".js");
    const typeName = `${name[0].toUpperCase()}${name.slice(1)} record`;
    drafts.set(name, (drafts.get(name) || 0) + 1);
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    await new Promise((resolve) => setTimeout(resolve, name === "alpha" ? 40 : 5));
    await writeWorkspace(
      workspaceRoot,
      context.module.genesisFile,
      typedProgram(name, typeName)
    );
    let typeNames = [typeName];
    try {
      const existing = await fs.readFile(
        path.join(workspaceRoot, "genesis/types.md"),
        "utf8"
      );
      if (/### `Alpha record`/u.test(existing) && typeName !== "Alpha record") {
        typeNames = ["Alpha record", typeName];
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    await writeWorkspace(
      workspaceRoot,
      "genesis/types.md",
      sharedTypes(typeNames)
    );
    active -= 1;
    return report(mode, "updated", `Drafted ${name} and its shared type.`);
  };

  await convertProject({ projectRoot: root, runner });
  const converted = await convertProject({
    projectRoot: root,
    runner,
    write: true,
    onEvent: (event) => events.push(event)
  });

  assert.equal(converted.status, "completed");
  assert.equal(maximumActive, 2);
  assert.equal(drafts.get("alpha") >= 1, true);
  assert.equal(drafts.get("beta") >= 1, true);
  assert.equal(
    [...drafts.values()].reduce((total, count) => total + count, 0),
    3
  );
  assert.equal(
    events.some((event) => (
      event.code === "CONVERSION_PARALLEL_DRAFT_TYPE_COLLISION"
    )),
    true
  );
  assert.equal(
    events.some((event) => (
      event.code === "CONVERSION_PARALLEL_DRAFT_SERIALIZED"
    )),
    true
  );
  assert.equal(
    await fs.readFile(path.join(root, "genesis/types.md"), "utf8"),
    sharedTypes(["Alpha record", "Beta record"])
  );
});

test("a failed prefetched draft cannot prevent an accepted independent draft from resuming", async (t) => {
  const root = await createGitProject(t, {
    "src/alpha.js": "export function alpha(value) { return value; }\n",
    "src/beta.js": "export function beta(value) { return value; }\n"
  }, {
    exports: {
      "./alpha": "./src/alpha.js",
      "./beta": "./src/beta.js"
    }
  });
  const proposal = twoModuleProposal();
  const betaSessionId = "019fa333-3333-7333-8333-333333333333";
  let alphaDrafts = 0;
  let betaDrafts = 0;
  let failBeta = true;
  const runner = async ({
    mode,
    prompt,
    sessionId,
    workspaceRoot
  }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    assert.equal(context.task, "draft-program");
    const name = path.basename(context.module.primary, ".js");
    if (name === "alpha") alphaDrafts += 1;
    else betaDrafts += 1;
    if (name === "beta" && failBeta) {
      failBeta = false;
      const error = new Error("Simulated prefetched beta failure.");
      error.details = { sessionId: betaSessionId };
      throw error;
    }
    if (name === "beta") assert.equal(sessionId, betaSessionId);
    await writeWorkspace(
      workspaceRoot,
      context.module.genesisFile,
      simpleProgram(name)
    );
    return report(mode, "updated", `Drafted ${name}.`);
  };

  await convertProject({ projectRoot: root, runner });
  await assert.rejects(
    convertProject({ projectRoot: root, runner, write: true }),
    /Simulated prefetched beta failure/u
  );
  assert.equal(alphaDrafts, 1);
  assert.equal(betaDrafts, 1);
  assert.equal(
    await fs.readFile(path.join(root, "genesis/src/alpha.js.md"), "utf8"),
    simpleProgram("alpha")
  );
  await assert.rejects(
    fs.stat(path.join(root, "genesis/src/beta.js.md")),
    /ENOENT/u
  );

  const resumed = await convertProject({
    projectRoot: root,
    runner,
    resume: true
  });
  assert.equal(resumed.status, "completed");
  assert.equal(alphaDrafts, 1);
  assert.equal(betaDrafts, 2);
  assert.equal(
    await fs.readFile(path.join(root, "genesis/src/beta.js.md"), "utf8"),
    simpleProgram("beta")
  );
});

test("an interrupted conversion resumes without repeating an accepted module", async (t) => {
  const root = await createGitProject(t, {
    "src/alpha.js": "export function alpha(value) { return value; }\n",
    "src/beta.js": [
      "import { alpha } from './alpha.js';",
      "export function beta(value) { return alpha(value); }",
      ""
    ].join("\n")
  }, {
    exports: {
      "./alpha": "./src/alpha.js",
      "./beta": "./src/beta.js"
    }
  });
  const calls = [];
  let failBeta = true;
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      calls.push("plan");
      await writeConversionProposal(workspaceRoot, twoModuleProposal());
      return report(mode, "updated", "Planned two modules.", {
        implementationChanges: []
      });
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    const name = path.basename(context.module.primary, ".js");
    const phase = context.task === "draft-program" ? "program" : "implementation";
    calls.push(`${phase}:${name}`);
    if (phase === "program" && name === "beta" && failBeta) {
      failBeta = false;
      throw new Error("Simulated interruption before the beta candidate changed.");
    }
    if (phase === "program") {
      await writeWorkspace(
        workspaceRoot,
        context.module.genesisFile,
        name === "beta"
          ? dependentProgram("beta", "alpha")
          : simpleProgram(name)
      );
      return report(mode, "updated", `Drafted ${name}.`);
    }
    return report(mode, "unchanged", `Aligned ${name}.`);
  };

  await convertProject({ projectRoot: root, runner });
  await assert.rejects(
    convertProject({ projectRoot: root, runner, write: true }),
    /Simulated interruption/u
  );
  assert.deepEqual(calls, ["plan", "program:alpha", "program:beta"]);
  assert.equal(
    await fs.readFile(path.join(root, "genesis/src/alpha.js.md"), "utf8"),
    simpleProgram("alpha")
  );
  await assert.rejects(
    fs.stat(path.join(root, "genesis/src/beta.js.md")),
    /ENOENT/u
  );

  const resumed = await convertProject({
    projectRoot: root,
    resume: true,
    runner
  });
  assert.equal(resumed.status, "completed");
  assert.deepEqual(calls, [
    "plan",
    "program:alpha",
    "program:beta",
    "program:beta"
  ]);
  assert.deepEqual(resumed.journal.completed, [
    "program:genesis/src/alpha.js.md",
    "program:genesis/src/beta.js.md",
    "program:link",
    "implementation:genesis/src/alpha.js.md",
    "implementation:genesis/src/beta.js.md"
  ]);
});

test("verification-failure resume accepts only a separately synchronized implementation repair", async (t) => {
  const root = await sourceOnlyProject(t);
  await fs.writeFile(
    path.join(root, "genesis/stack.md"),
    (await fs.readFile(path.join(root, "genesis/stack.md"), "utf8")).replace(
      "- Verify `tests`: `node` `test/api.test.js`",
      "- Verify `tests`: `node` `verify-conversion.cjs`"
    )
  );
  await fs.writeFile(
    path.join(root, "src/helper.js"),
    [
      "const unusedMarker = true;",
      "export function helper(value) {",
      "  void unusedMarker;",
      "  return value * 2;",
      "}",
      ""
    ].join("\n")
  );
  await fs.writeFile(
    path.join(root, "verify-conversion.cjs"),
    [
      "const fs = require('node:fs');",
      "fs.writeFileSync('verification-side-effect.txt', 'temporary');",
      "const source = fs.readFileSync('src/api/helper.js', 'utf8');",
      "if (source.includes('unusedMarker')) process.exitCode = 1;",
      ""
    ].join("\n")
  );
  await git(root, ["add", "."]);
  await git(root, ["commit", "-m", "Add conversion verification fixture"]);

  const conversionRunner = convertingRunner([]);
  const runner = async (request) => {
    if (request.mode === "IMPLEMENTATION_TO_PROGRAM") {
      return report(
        request.mode,
        "unchanged",
        "The private cleanup does not change Program meaning."
      );
    }
    return conversionRunner(request);
  };
  await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner
  });
  await assert.rejects(
    convertProject({
      paths: ["src"],
      projectRoot: root,
      runner,
      write: true
    }),
    (error) => error.code === "CONVERSION_VERIFICATION_FAILED"
  );
  await assert.rejects(
    fs.stat(path.join(root, "verification-side-effect.txt")),
    /ENOENT/u
  );

  const helperPath = path.join(root, "src/api/helper.js");
  await fs.writeFile(
    helperPath,
    (await fs.readFile(helperPath, "utf8"))
      .replace("const unusedMarker = true;\n", "")
      .replace("  void unusedMarker;\n", "")
  );
  const synchronized = await synchronizeFile({
    projectRoot: root,
    inputPath: "genesis/src/api.js.md",
    runner
  });
  assert.equal(synchronized.mode, "IMPLEMENTATION_TO_PROGRAM");
  assert.equal(synchronized.changedFiles.includes("genesis/src/api.js.md"), false);

  const events = [];
  const resumed = await convertProject({
    projectRoot: root,
    resume: true,
    runner,
    onEvent: (event) => events.push(event)
  });
  assert.equal(resumed.status, "completed");
  assert.equal(
    events.some((event) => (
      event.code === "CONVERSION_RECONCILED_INPUT_ACCEPTED"
      && event.details.changedInputs.includes("src/api/helper.js")
    )),
    true
  );
});

test("verification-failure resume accepts an exact reviewed retained-artifact repair", async (t) => {
  const root = await sourceOnlyProject(t);
  await fs.writeFile(
    path.join(root, "genesis/stack.md"),
    (await fs.readFile(path.join(root, "genesis/stack.md"), "utf8")).replace(
      "- Verify `tests`: `node` `test/api.test.js`",
      "- Verify `tests`: `node` `verify-retained.cjs`"
    )
  );
  await fs.writeFile(
    path.join(root, "src/retained-config.cjs"),
    "module.exports = 'invalid';\n"
  );
  await fs.writeFile(
    path.join(root, "verify-retained.cjs"),
    [
      "const fs = require('node:fs');",
      "fs.writeFileSync('verification-side-effect.txt', 'temporary');",
      "const source = fs.readFileSync('src/retained-config.cjs', 'utf8');",
      "if (source.includes('invalid')) {",
      "  console.error('\"src/retained-config.cjs\" remains invalid');",
      "  process.exitCode = 1;",
      "}",
      ""
    ].join("\n")
  );
  await git(root, ["add", "."]);
  await git(root, ["commit", "-m", "Add retained conversion fixture"]);

  const proposal = readyProposal();
  proposal.finalArtifacts = [{
    path: "src/retained-config.cjs",
    reason: "The native lifecycle owns this retained configuration."
  }];
  const baseRunner = convertingRunner([]);
  const runner = async (request) => {
    if (request.prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(request.workspaceRoot, proposal);
      return report(request.mode, "updated", "Planned the retained artifact.", {
        implementationChanges: []
      });
    }
    return baseRunner(request);
  };

  await convertProject({ paths: ["src"], projectRoot: root, runner });
  await assert.rejects(
    convertProject({ paths: ["src"], projectRoot: root, runner, write: true }),
    (error) => error.code === "CONVERSION_VERIFICATION_FAILED"
  );
  await assert.rejects(
    fs.stat(path.join(root, "verification-side-effect.txt")),
    /ENOENT/u
  );

  await fs.writeFile(
    path.join(root, "src/retained-config.cjs"),
    "module.exports = 'valid';\n"
  );
  const events = [];
  const resumed = await convertProject({
    projectRoot: root,
    resume: true,
    runner,
    onEvent: (event) => events.push(event)
  });

  assert.equal(resumed.status, "completed");
  assert.equal(
    events.some((event) => (
      event.code === "CONVERSION_RECONCILED_INPUT_ACCEPTED"
      && event.details.changedInputs.includes("src/retained-config.cjs")
    )),
    true
  );
  await assert.rejects(
    fs.stat(path.join(root, "verification-side-effect.txt")),
    /ENOENT/u
  );
});

test("prepare-failure resume accepts a clean exactly named coupled retained artifact", async (t) => {
  const root = await sourceOnlyProject(t);
  await fs.writeFile(
    path.join(root, "genesis/stack.md"),
    (await fs.readFile(path.join(root, "genesis/stack.md"), "utf8")).replace(
      "- Prepare `dependencies`: `node` `-e` `process.stdout.write(\"prepared\")`",
      "- Prepare `dependencies`: `node` `prepare-native.cjs`"
    )
  );
  await fs.writeFile(
    path.join(root, "prepare-native.cjs"),
    [
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const manifest = fs.readFileSync('native-manifest.json', 'utf8');",
      "const lock = fs.readFileSync('native-lock.json', 'utf8');",
      "if (manifest.includes('current') && !lock.includes('current')) {",
      "  process.stderr.write('x'.repeat(20_000) + '\\n');",
      "  console.error([",
      "    '\"native-manifest.json\"',",
      "    `\"${path.resolve('native-lock.json')}\"`,",
      "    path.resolve('lock.json:backup'),",
      "    path.resolve('lock.json,backup'),",
      "    path.resolve('lock.json[backup]'),",
      "    path.resolve('lock.json backup')",
      "  ].join('\\n'));",
      "  process.exitCode = 1;",
      "}",
      ""
    ].join("\n")
  );
  await fs.writeFile(path.join(root, "native-manifest.json"), "{\"state\":\"old\"}\n");
  await fs.writeFile(path.join(root, "native-lock.json"), "{\"state\":\"old\"}\n");
  await fs.writeFile(path.join(root, "lock.json"), "{\"state\":\"original\"}\n");
  await fs.writeFile(path.join(root, "notes.txt"), "original\n");
  await git(root, ["add", "."]);
  await git(root, ["commit", "-m", "Add native retained preparation fixture"]);

  await fs.writeFile(path.join(root, "native-manifest.json"), "{\"state\":\"current\"}\n");
  await fs.writeFile(path.join(root, "lock.json"), "{\"state\":\"independent\"}\n");
  await fs.writeFile(path.join(root, "notes.txt"), "independent dirty work\n");

  const packageEvidence = {
    kind: "package-export",
    source: "package.json",
    symbols: ["run"],
    reason: "The native package exposes the API operation."
  };
  const proposal = fixedAuxiliaryProposal();
  proposal.schemaVersion = 3;
  proposal.modules[0] = {
    ...proposal.modules[0],
    genesisFile: "genesis/api.md",
    environment: "project",
    publicBoundary: "library",
    boundary: "external",
    boundaryEvidence: [packageEvidence],
    publicSymbols: proposal.modules[0].publicSymbols.map((symbol) => ({
      ...symbol,
      evidence: [packageEvidence]
    }))
  };
  proposal.anchorExpansion = [{
    path: "src/helper.js",
    anchor: "src/api.js",
    disposition: "owned-implementation",
    evidence: [{
      kind: "source-edge",
      source: "src/api.js",
      reason: "The selected API directly imports its private helper."
    }]
  }, {
    path: "native-manifest.json",
    anchor: "src/api.js",
    disposition: "retained-evidence",
    evidence: [{
      kind: "project-record",
      source: "native-manifest.json",
      reason: "The changed native manifest records the selected API family."
    }]
  }];
  proposal.unrelatedPaths = [{
    path: "lock.json",
    reason: "The similarly named retained file is unrelated to the selected API."
  }, {
    path: "notes.txt",
    reason: "The independent dirty note is unrelated to the selected API."
  }];

  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    assert.equal(context.task, "draft-program");
    await writeWorkspace(workspaceRoot, "genesis/api.md", neutralApiProgram());
    return report(mode, "updated", "Drafted the selected API Program.");
  };

  await convertProject({
    paths: ["src/api.js"],
    projectRoot: root,
    runner
  });
  let preparationFailure;
  await assert.rejects(
    convertProject({
      projectRoot: root,
      runner,
      write: true
    }),
    (error) => {
      preparationFailure = error;
      return error.code === "CONVERSION_PREPARATION_FAILED";
    }
  );
  assert.match(preparationFailure.details.stderr, /native-manifest\.json/u);
  assert.match(preparationFailure.details.stderr, /native-lock\.json/u);
  assert.equal(typeof preparationFailure.details.verificationRoot, "string");
  assert.equal(
    preparationFailure.details.stderr.includes(
      `\"${preparationFailure.details.verificationRoot}/native-lock.json\"`
    ),
    true
  );
  for (const suffix of [":backup", ",backup", "[backup]", " backup"]) {
    assert.equal(
      preparationFailure.details.stderr.includes(
        `${preparationFailure.details.verificationRoot}/lock.json${suffix}`
      ),
      true
    );
  }

  const gitDirectory = (await git(root, [
    "rev-parse",
    "--path-format=absolute",
    "--git-dir"
  ])).trim();
  const journalPath = path.join(gitDirectory, "genesis/convert/journal.json");
  const failedJournal = JSON.parse(await fs.readFile(journalPath, "utf8"));
  assert.equal(
    failedJournal.expectedInputStates.some((entry) => entry.path === "native-manifest.json"),
    true
  );
  assert.equal(
    failedJournal.expectedInputStates.some((entry) => entry.path === "native-lock.json"),
    true
  );
  assert.deepEqual(
    failedJournal.verificationFailure.repairablePaths,
    ["native-lock.json", "native-manifest.json"]
  );

  await fs.writeFile(path.join(root, "lock.json"), "{\"state\":\"changed-after-failure\"}\n");
  await assert.rejects(
    convertProject({
      projectRoot: root,
      resume: true,
      runner
    }),
    (error) => (
      error.code === "CONVERSION_RESUME_INPUT_CHANGED"
      && error.details.changedInputs.includes("lock.json")
    )
  );
  await fs.writeFile(path.join(root, "lock.json"), "{\"state\":\"independent\"}\n");
  await fs.writeFile(path.join(root, "native-lock.json"), "{\"state\":\"current\"}\n");
  const events = [];
  const resumed = await convertProject({
    projectRoot: root,
    resume: true,
    runner: async () => {
      throw new Error("A reconciled retained artifact must not invoke AI.");
    },
    onEvent: (event) => events.push(event)
  });

  assert.equal(resumed.status, "completed");
  assert.equal(
    events.some((event) => (
      event.code === "CONVERSION_RECONCILED_INPUT_ACCEPTED"
      && event.details.changedInputs.includes("native-lock.json")
    )),
    true
  );
  assert.equal(await fs.readFile(path.join(root, "lock.json"), "utf8"), "{\"state\":\"independent\"}\n");
  assert.equal(await fs.readFile(path.join(root, "notes.txt"), "utf8"), "independent dirty work\n");
});

test("resume upgrades an untouched one-pass conversion journal", async (t) => {
  const root = await sourceOnlyProject(t);
  const runner = convertingRunner([]);
  const plan = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner
  });
  const gitDirectory = (await git(root, [
    "rev-parse",
    "--path-format=absolute",
    "--git-dir"
  ])).trim();
  const journalPath = path.join(gitDirectory, "genesis/convert/journal.json");
  await fs.writeFile(journalPath, `${JSON.stringify({
    schemaVersion: 2,
    planId: plan.planId,
    status: "running",
    expectedInputHash: plan.inputHash,
    completed: [],
    active: {
      id: "module:genesis/src/api.js.md",
      kind: "assimilate-module",
      inputHash: plan.inputHash,
      inputStates: plan.inputStates,
      preparedWrites: null
    }
  }, null, 2)}\n`);

  const resumed = await convertProject({
    projectRoot: root,
    resume: true,
    runner
  });
  assert.equal(resumed.status, "completed");
  const journal = JSON.parse(await fs.readFile(journalPath, "utf8"));
  assert.equal(journal.schemaVersion, 3);
  assert.equal(journal.status, "completed");
  assert.deepEqual(resumed.journal.completed, [
    "program:genesis/src/api.js.md",
    "program:link",
    "implementation:genesis/src/api.js.md"
  ]);
});

test("resume recognizes a fully installed action whose journal advancement was interrupted", async (t) => {
  const root = await sourceOnlyProject(t);
  const runner = convertingRunner([]);
  const plan = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner
  });
  const converted = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner,
    write: true
  });
  const installed = converted.results.at(-1);
  const absent = { exists: false, hash: null, mode: null };
  const preparedWrites = [];
  for (const file of installed.changedPaths) {
    preparedWrites.push({
      path: file,
      before: absent,
      after: await fileState(root, file)
    });
  }
  const currentContext = await gitContext(root);
  const stack = await readTechnologyStack(root);
  const currentDiscovery = await discoverConversion({
    projectRoot: root,
    scopeDefinitions: plan.scopes,
    gitContext: currentContext,
    stackContextPaths: stack.contextFiles.map((file) => file.path)
  });
  const gitDirectory = (await git(root, [
    "rev-parse",
    "--path-format=absolute",
    "--git-dir"
  ])).trim();
  const journalPath = path.join(gitDirectory, "genesis/convert/journal.json");
  await fs.writeFile(journalPath, `${JSON.stringify({
    schemaVersion: 3,
    planId: plan.planId,
    status: "running",
    phase: "implementation-aligning",
    expectedInputHash: currentDiscovery.inputHash,
    completed: converted.results.slice(0, -1).map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      changedPaths: entry.changedPaths
    })),
    active: {
      id: installed.id,
      kind: installed.kind,
      inputHash: currentDiscovery.inputHash,
      inputStates: currentDiscovery.inputStates,
      preparedWrites,
      candidate: null
    }
  }, null, 2)}\n`);

  let unexpectedCalls = 0;
  const events = [];
  const resumed = await convertProject({
    projectRoot: root,
    resume: true,
    runner: async () => {
      unexpectedCalls += 1;
      throw new Error("An installed action was repeated.");
    },
    onEvent: (event) => events.push(event)
  });
  assert.equal(resumed.status, "completed");
  assert.equal(unexpectedCalls, 0);
  assert.deepEqual(
    resumed.journal.completed,
    converted.results.map((entry) => entry.id)
  );
  assert.equal(
    events.some((event) => event.code === "CONVERSION_ACTION_RECOVERED"),
    true
  );
});

test("write rejects a source change made after the reviewed plan", async (t) => {
  const root = await sourceOnlyProject(t);
  await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: planner(readyProposal(), [])
  });
  await fs.appendFile(path.join(root, "src/api.js"), "// concurrent change\n", "utf8");
  await assert.rejects(
    convertProject({
      paths: ["src"],
      projectRoot: root,
      runner: async () => {
        throw new Error("A stale plan invoked AI.");
      },
      write: true
    }),
    (error) => error.code === "CONVERSION_PLAN_STALE"
  );
});

test("write rejects a changed branch or base commit", async (t) => {
  const root = await sourceOnlyProject(t);
  const originalBranch = (await git(root, ["branch", "--show-current"])).trim();
  const planRunner = planner(readyProposal(), []);
  await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: planRunner
  });

  await git(root, ["checkout", "-b", "other-branch"]);
  await assert.rejects(
    convertProject({
      paths: ["src"],
      projectRoot: root,
      runner: planRunner,
      write: true
    }),
    (error) => error.code === "CONVERSION_PLAN_STALE"
  );

  await git(root, ["checkout", originalBranch]);
  await fs.writeFile(path.join(root, "README.md"), "new base\n");
  await git(root, ["add", "README.md"]);
  await git(root, ["commit", "-m", "change base"]);
  await assert.rejects(
    convertProject({
      paths: ["src"],
      projectRoot: root,
      runner: planRunner,
      write: true
    }),
    (error) => error.code === "CONVERSION_PLAN_STALE"
  );
});

test("a concurrent source edit during module generation is preserved and blocks installation", async (t) => {
  const root = await sourceOnlyProject(t);
  const baseRunner = convertingRunner([]);
  await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: baseRunner
  });
  const editedSource = [
    "import { helper } from './helper.js';",
    "export function run(value) { return helper(value); }",
    "// concurrent user edit",
    ""
  ].join("\n");
  let edited = false;
  const racingRunner = async (request) => {
    if (!request.prompt.includes("EXISTING-CODEBASE PLANNER") && !edited) {
      edited = true;
      await fs.writeFile(path.join(root, "src/api.js"), editedSource);
    }
    return baseRunner(request);
  };

  await assert.rejects(
    convertProject({
      paths: ["src"],
      projectRoot: root,
      runner: racingRunner,
      write: true
    }),
    (error) => error.code === "CONCURRENT_PROJECT_CHANGE"
  );
  assert.equal(await fs.readFile(path.join(root, "src/api.js"), "utf8"), editedSource);
  await assert.rejects(
    fs.stat(path.join(root, "genesis/src/api.js.md")),
    /ENOENT/u
  );
});

test("a partial Genesis pair receives deterministic metadata without AI", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, {
    exports: "./src/greet.js"
  });
  let calls = 0;
  const noAi = async () => {
    calls += 1;
    throw new Error("Metadata-only conversion invoked AI.");
  };
  const plan = await convertProject({ projectRoot: root, runner: noAi });
  assert.equal(plan.status, "planned");
  assert.deepEqual(plan.deterministicActions.map((entry) => entry.kind), [
    "create-ownership",
    "refresh-projection"
  ]);
  assert.equal(calls, 0);

  const converted = await convertProject({
    projectRoot: root,
    runner: noAi,
    write: true
  });
  assert.equal(converted.status, "completed");
  assert.equal(calls, 0);
  assert.equal(
    JSON.parse(await fs.readFile(
      path.join(root, ".genesis/ownership/src/greet.js.md.json"),
      "utf8"
    )).programFile,
    "genesis/src/greet.js.md"
  );
  assert.equal(
    JSON.parse(await fs.readFile(
      path.join(root, ".genesis/index/src/greet.js.md.json"),
      "utf8"
    )).programFile,
    "genesis/src/greet.js.md"
  );
});

test("a Genesis-only module creates its missing implementation and then converges", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    ".genesis/ownership/src/greet.js.md.json": `${JSON.stringify({
      files: [{ path: "src/greet.js", role: "primary" }],
      genesisFile: "genesis/src/greet.js.md",
      schemaVersion: 1
    }, null, 2)}\n`
  }, {
    exports: "./src/greet.js"
  });
  const calls = [];
  const runner = async ({ mode, workspaceRoot }) => {
    calls.push(mode);
    assert.equal(mode, "CREATE_IMPLEMENTATION");
    await writeWorkspace(
      workspaceRoot,
      "src/greet.js",
      "export function greet(name) { return `Hello, ${name}!`; }\n"
    );
    return report(mode, "updated", "Created the missing implementation.");
  };

  const plan = await convertProject({ projectRoot: root, runner });
  assert.equal(plan.status, "planned");
  assert.equal(
    plan.deterministicActions.some((action) => action.kind === "create-implementation"),
    true
  );
  assert.equal(calls.length, 0);

  const converted = await convertProject({
    projectRoot: root,
    runner,
    write: true
  });
  assert.equal(converted.status, "completed");
  assert.deepEqual(calls, ["CREATE_IMPLEMENTATION"]);
  assert.equal(
    await fs.readFile(path.join(root, "src/greet.js"), "utf8"),
    "export function greet(name) { return `Hello, ${name}!`; }\n"
  );

  const converged = await convertProject({
    projectRoot: root,
    runner: async () => {
      throw new Error("Converged missing-implementation conversion invoked AI.");
    }
  });
  assert.equal(converged.status, "converged");
});

test("supported exceptions become explicit final artifacts without changing their bytes", async (t) => {
  const legacySource = "export const retainedLegacyValue = 41;\n";
  const nativeSource = "int retained_native(void) { return 42; }\n";
  const root = await createGitProject(t, {
    "src/api.js": "export function run(value) { return value; }\n",
    "src/legacy.js": legacySource,
    "native/retained.c": nativeSource
  }, {
    exports: "./src/api.js"
  });
  const proposal = {
    schemaVersion: 1,
    status: "ready",
    summary: "Convert the public API and retain the intentionally unmanaged legacy file.",
    modules: [{
      genesisFile: "genesis/src/api.js.md",
      primary: "src/api.js",
      files: [{ source: "src/api.js", target: "src/api.js", role: "primary" }],
      publicSymbols: [{
        name: "run",
        kind: "function",
        reason: "exposed by the package boundary"
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The package exposes this API directly."
    }],
    finalArtifacts: [{
      path: "src/legacy.js",
      reason: "Retained intentionally outside Genesis for this conversion."
    }, {
      path: "native/retained.c",
      reason: "Retained as reviewed native source outside the current compiler scope."
    }],
    diagnostics: []
  };
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, {
        implementationChanges: []
      });
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    if (context.task === "align-implementation") {
      return report(mode, "unchanged", "The API implementation already aligns.");
    }
    await writeWorkspace(workspaceRoot, "genesis/src/api.js.md", simpleProgram("run"));
    return report(mode, "updated", "Created the API Genesis module.");
  };

  await convertProject({ projectRoot: root, runner });
  const converted = await convertProject({
    projectRoot: root,
    runner,
    write: true
  });
  assert.equal(converted.status, "completed");
  assert.equal(await fs.readFile(path.join(root, "src/legacy.js"), "utf8"), legacySource);
  assert.equal(await fs.readFile(path.join(root, "native/retained.c"), "utf8"), nativeSource);
  assert.deepEqual(
    JSON.parse(await fs.readFile(
      path.join(root, ".genesis/final-artifacts.json"),
      "utf8"
    )),
    {
      paths: ["native/retained.c", "src/legacy.js"],
      schemaVersion: 1
    }
  );
});

test("conversion can retain an unknown-source project without inventing a module pair", async (t) => {
  const nativeSource = "int retained_native(void) { return 42; }\n";
  const root = await createGitProject(t, {
    "native/retained.c": nativeSource
  });
  const proposal = {
    schemaVersion: 2,
    status: "ready",
    summary: "Retain native source until an explicit adapter and Program boundary are chosen.",
    modules: [],
    finalArtifacts: [{
      path: "native/retained.c",
      reason: "The unbound source is retained; conversion does not reinterpret its language."
    }],
    diagnostics: []
  };
  const calls = [];
  const runner = planner(proposal, calls);

  const planned = await convertProject({ projectRoot: root, runner });
  assert.equal(planned.status, "planned");
  const converted = await convertProject({
    projectRoot: root,
    runner,
    write: true
  });

  assert.equal(converted.status, "completed");
  assert.equal(
    await fs.readFile(path.join(root, "native/retained.c"), "utf8"),
    nativeSource
  );
  assert.deepEqual(
    JSON.parse(await fs.readFile(
      path.join(root, ".genesis/final-artifacts.json"),
      "utf8"
    )),
    {
      paths: ["native/retained.c"],
      schemaVersion: 1
    }
  );
});

test("a sparse implementation anchor adopts its generator-authored Program family without touching unrelated work", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Environment

- No environment variables were supplied.

## Decided

- Native generators may emit Program and implementation together.

### Commands

- Verify \`catalog\`: \`node\` \`test/catalog.test.js\`
`,
    "notes/unrelated.txt": "original note\n"
  });
  const program = `# Catalogue search

Finds catalogue entries whose names contain supplied text.

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`searchCatalog()\`

#### Parameters

* \`query\`: text to find in catalogue entry names

#### What it does

It compares \`query\` with each available catalogue name without regard to
letter case and retains the matching entries in their original order.

#### Returns

The matching catalogue entries.
`;
  await writeWorkspace(root, "genesis/packages/catalog/index.js.md", program);
  await writeWorkspace(
    root,
    "packages/catalog/index.js",
    [
      "import { normalizeText } from './normalize.js';",
      "const entries = [{ id: 'a', name: 'Almanac' }, { id: 'b', name: 'Atlas' }];",
      "export function searchCatalog(query) {",
      "  const needle = normalizeText(query);",
      "  return entries.filter((entry) => normalizeText(entry.name).includes(needle));",
      "}",
      ""
    ].join("\n")
  );
  await writeWorkspace(
    root,
    "packages/catalog/normalize.js",
    "export function normalizeText(value) { return String(value).toLowerCase(); }\n"
  );
  await writeWorkspace(
    root,
    "packages/catalog/routes.js",
    [
      "import { searchCatalog } from './index.js';",
      "export function catalogueRoute(query) { return searchCatalog(query); }",
      ""
    ].join("\n")
  );
  await writeWorkspace(
    root,
    "packages/catalog/package.descriptor.mjs",
    [
      "import { catalogueRoute } from './routes.js';",
      "export default { id: 'catalog', catalogueRoute };",
      ""
    ].join("\n")
  );
  await writeWorkspace(
    root,
    "test/catalog.test.js",
    [
      "import assert from 'node:assert/strict';",
      "import { searchCatalog } from '../packages/catalog/index.js';",
      "assert.deepEqual(searchCatalog('atlas').map(({ id }) => id), ['b']);",
      ""
    ].join("\n")
  );
  await writeWorkspace(root, "migrations/001_catalog.sql", "create table catalog (id text);\n");
  await writeWorkspace(
    root,
    ".jskit/lock.json",
    `${JSON.stringify({
      schemaVersion: 1,
      generatedFeatures: {
        catalog: [
          "packages/catalog/index.js",
          "packages/catalog/normalize.js",
          "packages/catalog/routes.js",
          "packages/catalog/package.descriptor.mjs",
          "migrations/001_catalog.sql"
        ]
      }
    }, null, 2)}\n`
  );
  await writeWorkspace(
    root,
    "config/catalog-route.json",
    `${JSON.stringify({ route: "/api/catalog", package: "catalog" }, null, 2)}\n`
  );
  await writeWorkspace(
    root,
    "package.json",
    `${JSON.stringify({
      name: "genesis-oracle-fixture",
      private: true,
      type: "module",
      exports: {
        "./catalog": "./packages/catalog/index.js"
      }
    }, null, 2)}\n`
  );
  await writeWorkspace(root, "notes/unrelated.txt", "independent unfinished note\n");

  const programEvidence = {
    kind: "program-contract",
    source: "genesis/packages/catalog/index.js.md",
    symbols: ["searchCatalog"],
    reason: "The supplied Program defines the catalogue service and its public operation."
  };
  const packageEvidence = {
    kind: "package-export",
    source: "package.json",
    symbols: ["searchCatalog"],
    reason: "The package manifest exposes the generated catalogue entry."
  };
  const proposal = {
    schemaVersion: 3,
    status: "ready",
    summary: "Adopt the generated catalogue family under its supplied Program contract.",
    modules: [{
      genesisFile: "genesis/packages/catalog/index.js.md",
      primary: "packages/catalog/index.js",
      environment: "project",
      publicBoundary: "service",
      boundary: "external",
      boundaryEvidence: [programEvidence, packageEvidence],
      files: [
        {
          source: "packages/catalog/index.js",
          target: "packages/catalog/index.js",
          role: "primary"
        },
        {
          source: "packages/catalog/normalize.js",
          target: "packages/catalog/normalize.js",
          role: "auxiliary"
        },
        {
          source: "packages/catalog/routes.js",
          target: "packages/catalog/routes.js",
          role: "auxiliary"
        },
        {
          source: "packages/catalog/package.descriptor.mjs",
          target: "packages/catalog/package.descriptor.mjs",
          role: "auxiliary"
        }
      ],
      publicSymbols: [{
        name: "searchCatalog",
        kind: "function",
        reason: "provided by the supplied Program contract",
        evidence: [programEvidence, packageEvidence]
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The generated Program defines one catalogue capability and the other JavaScript files are its private realization."
    }],
    finalArtifacts: [{
      path: "migrations/001_catalog.sql",
      reason: "The generated migration remains native retained source rather than managed module implementation."
    }],
    anchorExpansion: [
      {
        path: "packages/catalog/normalize.js",
        anchor: "packages/catalog/index.js",
        disposition: "owned-implementation",
        evidence: [{
          kind: "source-edge",
          source: "packages/catalog/index.js",
          reason: "The catalogue primary directly imports the normalization helper."
        }]
      },
      {
        path: "packages/catalog/routes.js",
        anchor: "packages/catalog/index.js",
        disposition: "owned-implementation",
        evidence: [{
          kind: "source-edge",
          source: "packages/catalog/index.js",
          reason: "The generated route adapter directly imports the catalogue primary."
        }]
      },
      {
        path: "packages/catalog/package.descriptor.mjs",
        anchor: "packages/catalog/index.js",
        disposition: "owned-implementation",
        evidence: [{
          kind: "source-edge",
          source: "packages/catalog/routes.js",
          reason: "The generated package descriptor directly imports the route adapter."
        }]
      },
      ...[
        "package.json",
        ".jskit/lock.json",
        "config/catalog-route.json",
        "test/catalog.test.js"
      ].map((file) => ({
        path: file,
        anchor: "packages/catalog/index.js",
        disposition: "retained-evidence",
        evidence: [{
          kind: "project-record",
          source: file,
          reason: `${file} records or verifies the generated catalogue family.`
        }]
      })),
      {
        path: "migrations/001_catalog.sql",
        anchor: "packages/catalog/index.js",
        disposition: "final-artifact",
        evidence: [{
          kind: "project-record",
          source: ".jskit/lock.json",
          reason: "The JSKIT generator lock records the migration as retained catalogue output."
        }]
      }
    ],
    unrelatedPaths: [{
      path: "notes/unrelated.txt",
      reason: "The independent note has no evidence-backed relationship to the catalogue generator event."
    }],
    diagnostics: []
  };
  const plannerCalls = [];
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    plannerCalls.push(mode);
    assert.match(prompt, /FILE ANCHORS AND NATIVE GENERATOR OUTPUT/u);
    assert.match(prompt, /"fileAnchors": \[\s*"packages\/catalog\/index\.js"/u);
    assert.match(prompt, /"workingTreeChanges"/u);
    assert.match(prompt, /"compilationHints": \[\s*"JSKIT generated the catalogue feature family\."/u);
    await writeWorkspace(
      workspaceRoot,
      ".genesis/conversion-proposal.json",
      `${JSON.stringify(proposal, null, 2)}\n`
    );
    return report(mode, "updated", proposal.summary, {
      implementationChanges: []
    });
  };

  const planned = await convertProject({
    paths: ["packages/catalog/index.js"],
    compilationHints: ["JSKIT generated the catalogue feature family."],
    projectRoot: root,
    runner
  });
  assert.equal(planned.status, "planned");
  assert.deepEqual(planned.fileAnchors, ["packages/catalog/index.js"]);
  assert.equal(planned.semanticProposal.modules[0].programDisposition, "preserve");
  assert.equal(planned.anchorExpansion.length, 8);
  assert.deepEqual(planned.unrelatedChangedPaths, proposal.unrelatedPaths);
  assert.equal(plannerCalls.length, 1);

  const validationContext = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: ["packages/catalog/index.js"],
    gitContext: validationContext,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  const changedContract = structuredClone(proposal);
  changedContract.modules[0].publicSymbols[0].name = "findCatalog";
  assert.throws(
    () => validateConversionProposal(changedContract, discovery, {
      compilationHints: ["JSKIT generated the catalogue feature family."],
      technologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /changes the anchored Program public surface/u.test(error.message)
    )
  );
  const unclassifiedDirtyPath = structuredClone(proposal);
  unclassifiedDirtyPath.unrelatedPaths = [];
  assert.throws(
    () => validateConversionProposal(unclassifiedDirtyPath, discovery, {
      compilationHints: ["JSKIT generated the catalogue feature family."],
      technologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /leaves working-tree changes unclassified/u.test(error.message)
    )
  );
  const repeatedAnchor = structuredClone(proposal);
  repeatedAnchor.anchorExpansion.push({
    path: "packages/catalog/index.js",
    anchor: "packages/catalog/index.js",
    disposition: "retained-evidence",
    evidence: [{
      kind: "compilation-hint",
      source: "hint:1",
      reason: "Malformed proposals cannot expand the selected anchor itself."
    }]
  });
  assert.throws(
    () => validateConversionProposal(repeatedAnchor, discovery, {
      compilationHints: ["JSKIT generated the catalogue feature family."],
      technologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /repeats an explicitly selected file/u.test(error.message)
    )
  );
  const nonexistentSourceEdge = structuredClone(proposal);
  nonexistentSourceEdge.anchorExpansion
    .find((entry) => entry.path === "packages/catalog/normalize.js")
    .evidence[0].source = "packages/catalog/routes.js";
  assert.throws(
    () => validateConversionProposal(nonexistentSourceEdge, discovery, {
      compilationHints: ["JSKIT generated the catalogue feature family."],
      technologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /source relationship absent/u.test(error.message)
      && error.details.path === "packages/catalog/normalize.js"
      && error.details.adjacentEdges.some((edge) => (
        edge.from === "packages/catalog/index.js"
        && edge.to === "packages/catalog/normalize.js"
      ))
      && /exact adjacent endpoint/u.test(error.details.guidance)
    )
  );
  const unrelatedAnchor = structuredClone(proposal);
  unrelatedAnchor.unrelatedPaths.push({
    path: "packages/catalog/index.js",
    reason: "Malformed proposals cannot call the selected anchor unrelated."
  });
  assert.throws(
    () => validateConversionProposal(unrelatedAnchor, discovery, {
      compilationHints: ["JSKIT generated the catalogue feature family."],
      technologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /cannot be classified as unrelated/u.test(error.message)
    )
  );

  let interrupted = false;
  await assert.rejects(
    convertProject({
      projectRoot: root,
      runner: async () => {
        throw new Error("An implementation agent must not run for identity adoption.");
      },
      write: true,
      onEvent: async (event) => {
        if (
          !interrupted
          && event.code === "CONVERSION_ACTION_COMPLETED"
          && event.details?.kind === "adopt-module"
        ) {
          interrupted = true;
          throw new Error("simulated interruption after atomic adoption");
        }
      }
    }),
    /simulated interruption/u
  );
  assert.equal(
    await fs.readFile(
      path.join(root, "genesis/packages/catalog/index.js.md"),
      "utf8"
    ),
    program
  );

  const resumed = await convertProject({
    projectRoot: root,
    resume: true,
    runner: async () => {
      throw new Error("Resume must not invoke an implementation agent.");
    }
  });
  assert.equal(resumed.status, "completed");
  assert.equal(
    await fs.readFile(
      path.join(root, "genesis/packages/catalog/index.js.md"),
      "utf8"
    ),
    program
  );
  assert.equal(
    await fs.readFile(path.join(root, "notes/unrelated.txt"), "utf8"),
    "independent unfinished note\n"
  );
  assert.deepEqual(
    JSON.parse(await fs.readFile(
      path.join(root, ".genesis/final-artifacts.json"),
      "utf8"
    )),
    {
      paths: ["migrations/001_catalog.sql"],
      schemaVersion: 1
    }
  );
  const realization = await inspectRealization({
    projectRoot: root,
    inputPath: "packages/catalog/normalize.js"
  });
  assert.equal(
    realization.programFile,
    "genesis/packages/catalog/index.js.md"
  );
  assert.equal(realization.primary, "packages/catalog/index.js");
  assert.deepEqual(realization.auxiliaries, [
    "packages/catalog/normalize.js",
    "packages/catalog/package.descriptor.mjs",
    "packages/catalog/routes.js"
  ]);
  const status = await statusFile({
    projectRoot: root,
    inputPath: "genesis/packages/catalog/index.js.md"
  });
  assert.equal(status.reconciled, true);

  const converged = await convertProject({
    paths: ["packages/catalog/index.js"],
    projectRoot: root,
    runner: async () => {
      throw new Error("A converged Program anchor must not invoke an agent.");
    }
  });
  assert.equal(converged.status, "converged");
});
