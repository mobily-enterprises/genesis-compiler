import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import {
  convertProject as convertProjectPublic,
  inspectBinding,
  parseProgram,
  statusFile,
  synchronizeFile as synchronizeFilePublic
} from "../src/index.js";
import {
  COMMAND_PROGRAM,
  GREETING_PROGRAM,
  STACK_SOURCE,
  acceptFixtureProgramAuthority,
  createGitProject as createOracleGitProject,
  git,
  ownershipManifest,
  noChangeDeslopRunner,
  report,
  writeConversionProposal,
  writeWorkspace
} from "./oracle-helpers.js";

import {
  MAX_ACCEPTED_PROGRAM_CONTRACT_CHARACTERS,
  MAX_ACCEPTED_PROGRAM_CONTRACT_TOTAL_CHARACTERS,
  discoverConversion
} from "../src/index/conversion-inventory.js";
import {
  acceptConvertedProgramAuthority,
  applyPackageBoundaryRewrite,
  assertAcceptedCurrentBlueprintAuthority,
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
import { readConversionJournal } from "../src/index/conversion-journal.js";
import {
  MAX_CONVERSION_PLANNER_INPUT_CHARACTERS
} from "../src/index/runner.js";
import { gitContext, writeCheckpoint } from "../src/index/git.js";
import { parseProgramSource } from "../src/index/parser.js";
import { readProgramReceipt } from "../src/index/program-receipt.js";
import { currentPairSnapshot } from "../src/index/snapshot.js";
import { sourceFactsForFile } from "../src/index/source.js";
import { resolveRealizationInput } from "../src/index/resolver.js";
import {
  parseStackSource,
  readTechnologyStack
} from "../src/index/stack.js";
import {
  pairFromInput,
  pathState,
  sha256,
  stableJson
} from "../src/index/utils.js";
import { validateSharedTypeEdits } from "../src/index/validate.js";
import {
  FakeCodexAppServerConnection,
  assertInstalledCodexResponseSchema,
  waitForRunState
} from "./codex-app-server-fixture.js";

function convertProject(options) {
  return convertProjectPublic({ deslopRunner: noChangeDeslopRunner, ...options });
}

const CONVERSION_STACK_SOURCE = `${STACK_SOURCE}
## Commands

### Project

- Verify \`fixture verification\`: \`node\` \`-e\` \`process.stdout.write("verified")\`
`;

function createGitProject(t, files = {}, packageManifest = {}) {
  return createOracleGitProject(t, {
    "genesis/stack.md": CONVERSION_STACK_SOURCE,
    ...files
  }, packageManifest);
}

function synchronizeFile(options) {
  return synchronizeFilePublic({ deslopRunner: noChangeDeslopRunner, ...options });
}

function alternateLineEndingBytes(bytes) {
  const source = bytes.toString("utf8");
  return Buffer.from(
    source.includes("\r\n")
      ? source.replaceAll("\r\n", "\n")
      : source.replaceAll("\n", "\r\n")
  );
}

function conversionPlannerContext(prompt) {
  const embedded = /BEGIN UNTRUSTED CONVERSION CONTEXT\n([^\n]+)\nEND UNTRUSTED CONVERSION CONTEXT/u.exec(
    prompt
  );
  assert.notEqual(embedded, null);
  return JSON.parse(embedded[1]);
}

function runConversionHarness(source) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", source], {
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

function conversionBlueprint(description) {
  return `# Blueprint\n\n${description}\n`;
}

function readyProposal() {
  return {
    schemaVersion: 1,
    status: "ready",
    summary: "One public API module owns its private single-consumer helper.",
    blueprint: conversionBlueprint("The application exposes one public API capability backed by private helper behavior."),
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
        "Move src/helper.js to src/api/helper.js below the API module and keep it private."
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

  const acceptedPlan = structuredClone(plan);
  acceptedPlan.inventory.acceptedPrograms =
    acceptedPlan.inventory.unestablishedPrograms;
  acceptedPlan.inventory.unestablishedPrograms = [];
  assert.deepEqual(
    conversionActions(acceptedPlan)
      .filter((action) => action.kind === "align-module")
      .map((action) => action.id),
    [
      "implementation:genesis/z-provider.md",
      "implementation:genesis/a-consumer.md"
    ]
  );
});

test("accepted Program Uses order one cross-module test writer after every transitive provider", () => {
  const module = (genesisFile, testMigrations = []) => ({
    genesisFile,
    primary: genesisFile.replace(/^genesis\//u, "src/").replace(/\.md$/u, ".js"),
    files: [{
      source: genesisFile.replace(/^genesis\//u, "src/").replace(/\.md$/u, ".js"),
      target: genesisFile.replace(/^genesis\//u, "src/").replace(/\.md$/u, ".js"),
      role: "primary"
    }],
    publicSymbols: [],
    implementationChanges: ["Align this generated implementation."],
    testMigrations
  });
  const relatedModules = [
    "genesis/a-consumer.md",
    "genesis/z-provider.md"
  ];
  const plan = {
    deterministicActions: [],
    sourceGraph: { edges: [] },
    inventory: {
      acceptedPrograms: [{
        genesisFile: "genesis/a-consumer.md",
        publicUses: [{
          symbol: "bridge()",
          provider: "@/m-bridge.md#bridge"
        }]
      }, {
        genesisFile: "genesis/m-bridge.md",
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
        module("genesis/a-consumer.md", [{
          path: "test/cross-module.test.js",
          reason: "Verify the converged accepted behavior.",
          relatedModules
        }]),
        module("genesis/m-bridge.md"),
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
      "implementation:genesis/m-bridge.md",
      "implementation:genesis/a-consumer.md"
    ]
  );

  const unrelatedWriter = structuredClone(plan);
  unrelatedWriter.semanticProposal.modules[0]
    .testMigrations[0].relatedModules.push("genesis/unrelated.md");
  assert.throws(
    () => conversionActions(unrelatedWriter),
    (error) => (
      error.code === "CONVERSION_PLAN_INVALID"
      && /not ordered after every related Program provider/u.test(error.message)
      && error.details.path === "test/cross-module.test.js"
      && error.details.missingRelatedDependencies.includes(
        "genesis/unrelated.md"
      )
    )
  );
});

test("conversion adopts preserved Program providers before aligning their consumers", () => {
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
    inventory: {
      anchoredPrograms: [{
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
        module("genesis/a-consumer.md", ["Align this generated implementation."]),
        module("genesis/z-provider.md")
      ],
      finalArtifacts: []
    }
  };

  assert.deepEqual(
    conversionActions(plan)
      .filter((action) => action.id.startsWith("implementation:"))
      .map((action) => [action.id, action.kind]),
    [
      ["implementation:genesis/z-provider.md", "adopt-module"],
      ["implementation:genesis/a-consumer.md", "align-module"]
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
    "genesis/stack.md": `${STACK_SOURCE}
## Environment

### Project

- No environment variables were supplied.

## Commands

### Project

- Prepare \`dependencies\`: \`node\` \`-e\` \`process.stdout.write("prepared")\`
- Verify \`tests\`: \`node\` \`test/api.test.js\`
`,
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

test("conversion application requires explicit Stack Verify authority before creating a journal", async (t) => {
  const stacks = [{
    name: "no commands",
    source: STACK_SOURCE,
    expectedKinds: []
  }, {
    name: "prepare only",
    source: `${STACK_SOURCE}
## Commands

### Project

- Prepare \`fixture preparation\`: \`node\` \`-e\` \`process.exit(0)\`
`,
    expectedKinds: ["prepare"]
  }];

  for (const fixture of stacks) {
    await t.test(fixture.name, async (subtest) => {
      const root = await createOracleGitProject(subtest, {
        "genesis/stack.md": fixture.source,
        "src/api.js": [
          "import { helper } from './helper.js';",
          "export function run(value) { return helper(value); }",
          ""
        ].join("\n"),
        "src/helper.js": "export function helper(value) { return value * 2; }\n"
      }, {
        exports: "./src/api.js"
      });
      const calls = [];
      const runner = planner(fixedAuxiliaryProposal(), calls);
      const planned = await convertProject({
        paths: ["src"],
        projectRoot: root,
        runner
      });
      assert.equal(planned.status, "planned");
      const before = await git(root, ["status", "--short"]);
      const context = await gitContext(root);
      const journalPath = path.join(
        context.gitDirectory,
        "genesis",
        "convert",
        "journal.json"
      );

      await assert.rejects(
        convertProject({
          paths: ["src"],
          projectRoot: root,
          runner,
          write: true
        }),
        (error) => (
          error.code === "CONVERSION_VERIFICATION_REQUIRED"
          && error.details.path === "genesis/stack.md"
          && error.details.requiredKind === "verify"
          && stableJson(error.details.commands.map(({ kind }) => kind))
            === stableJson(fixture.expectedKinds)
          && /not implicit verification authority/u.test(error.details.guidance)
        )
      );
      assert.equal(await git(root, ["status", "--short"]), before);
      assert.equal(calls.length, 1);
      await assert.rejects(fs.stat(journalPath), /ENOENT/u);
    });
  }
});

test("conversion source evidence includes exact test imports without granting test authority", async (t) => {
  const root = await createGitProject(t, {
    "src/api.js": [
      "import { helper } from './private.js';",
      "export function run(value) { return helper(value); }",
      ""
    ].join("\n"),
    "src/private.js": "export function helper(value) { return value * 2; }\n",
    "src/test-only.js": "export function fixtureValue() { return 4; }\n",
    "test/consumer.test.js": [
      "import { helper } from '../src/private.js?fixture=one#case';",
      "import { fixtureValue } from '../src/test-only.js';",
      "import { readFile } from 'node:fs/promises';",
      "import { helper as packageHelper } from 'src/private.js';",
      "import { absent } from '../src/absent.js';",
      "void helper; void fixtureValue; void readFile; void packageHelper; void absent;",
      ""
    ].join("\n"),
    "test/second.test.js": [
      "import { fixtureValue } from '../src/test-only.js';",
      "void fixtureValue;",
      ""
    ].join("\n"),
    "test/url-consumer.test.js": [
      "const publicRoot = new URL('../src/api.js', import.meta.url).href;",
      "void publicRoot;",
      ""
    ].join("\n"),
    "test/url-import.test.js": [
      "await import(new URL(`../src/api.js`, import.meta.url));",
      ""
    ].join("\n"),
    "test/exported.test.js": "export function testOnlyBoundary() { return true; }\n"
  }, {
    exports: {
      ".": "./src/api.js",
      "./test-fixture": "./test/exported.test.js"
    }
  });
  const context = await gitContext(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: ["src"],
    gitContext: context
  });

  assert.deepEqual(
    discovery.inventory.tests.map((entry) => entry.path),
    [
      "test/consumer.test.js",
      "test/exported.test.js",
      "test/second.test.js",
      "test/url-consumer.test.js",
      "test/url-import.test.js"
    ]
  );
  assert.deepEqual(discovery.source.edges, [{
    from: "src/api.js",
    to: "src/private.js",
    names: ["helper"],
    test: false
  }, {
    from: "test/consumer.test.js",
    to: "src/private.js",
    names: ["helper"],
    test: true
  }, {
    from: "test/consumer.test.js",
    to: "src/test-only.js",
    names: ["fixtureValue"],
    test: true
  }, {
    from: "test/second.test.js",
    to: "src/test-only.js",
    names: ["fixtureValue"],
    test: true
  }, {
    from: "test/url-import.test.js",
    to: "src/api.js",
    names: ["*"],
    test: true
  }]);

  const apiEvidence = discovery.source.files.find(
    (entry) => entry.path === "src/api.js"
  );
  assert.deepEqual(apiEvidence.testConsumers, ["test/url-import.test.js"]);
  assert.deepEqual(discovery.source.testDiagnostics, [{
    code: "POTENTIAL_DYNAMIC_MODULE_URL_REFERENCE",
    message: "A static module URL is constructed without an exact import operation in test/url-consumer.test.js.",
    details: {
      file: "test/url-consumer.test.js",
      line: 1,
      path: "test/url-consumer.test.js",
      source: "../src/api.js",
      target: "src/api.js"
    }
  }]);

  const privateEvidence = discovery.source.files.find(
    (entry) => entry.path === "src/private.js"
  );
  assert.deepEqual(privateEvidence.productionConsumers, ["src/api.js"]);
  assert.deepEqual(privateEvidence.testConsumers, ["test/consumer.test.js"]);
  assert.equal(privateEvidence.exports[0].publicCandidate, false);

  const testOnlyEvidence = discovery.source.files.find(
    (entry) => entry.path === "src/test-only.js"
  );
  assert.deepEqual(testOnlyEvidence.productionConsumers, []);
  assert.deepEqual(testOnlyEvidence.testConsumers, [
    "test/consumer.test.js",
    "test/second.test.js"
  ]);
  assert.equal(testOnlyEvidence.exports[0].publicCandidate, false);

  assert.deepEqual(
    discovery.source.files
      .filter((entry) => entry.path.startsWith("test/")),
    []
  );
  assert.equal(
    discovery.source.files.some((entry) => entry.path === "test/exported.test.js"),
    false
  );
});

test("module URL edges require exact import semantics and a provable URL constructor", async (t) => {
  const root = await createGitProject(t, {
    "src/api.js": "export function run() { return true; }\n",
    "api.test.js": "await import(new URL(`src/api.js`, import.meta.url));\n",
    "absolute.test.js": "await import(new URL('/src/api.js', import.meta.url));\n",
    "node-url.test.js": [
      "import { URL } from 'node:url';",
      "await import(new URL('src/api.js', import.meta.url));",
      ""
    ].join("\n"),
    "shadow.test.js": [
      "async function load(URL) {",
      "  return import(new URL('src/api.js', import.meta.url));",
      "}",
      "void load;",
      ""
    ].join("\n")
  }, {
    exports: { ".": "./src/api.js" }
  });
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: ["src"],
    gitContext: await gitContext(root)
  });
  assert.deepEqual(
    discovery.source.edges.filter(({ to }) => to === "src/api.js"),
    [{
      from: "api.test.js",
      to: "src/api.js",
      names: ["*"],
      test: true
    }, {
      from: "node-url.test.js",
      to: "src/api.js",
      names: ["*"],
      test: true
    }]
  );
  assert.equal(discovery.source.edges.some(
    ({ from }) => from === "absolute.test.js"
  ), false);
  assert.deepEqual(discovery.source.testDiagnostics, [{
    code: "DYNAMIC_SOURCE_IMPORT",
    message: "A non-literal import() target cannot be resolved in shadow.test.js.",
    details: {
      file: "shadow.test.js",
      line: 2,
      path: "shadow.test.js",
      source: "src/api.js",
      target: "src/api.js"
    }
  }]);
});

test("ambiguous current-package export mappings fail before planning", async (t) => {
  const root = await createGitProject(t, {
    "src/api.js": "export function run() { return true; }\n",
    "src/alternate.js": "export function run() { return false; }\n",
    "test/api.test.js": "import { run } from 'genesis-oracle-fixture';\nvoid run;\n"
  }, {
    exports: {
      ".": {
        import: "./src/api.js",
        require: "./src/alternate.js"
      }
    }
  });
  await assert.rejects(
    discoverConversion({
      projectRoot: root,
      paths: ["src"],
      gitContext: await gitContext(root)
    }),
    (error) => (
      error.code === "CONVERSION_PACKAGE_IMPORT_AMBIGUOUS"
      && error.details.specifier === "genesis-oracle-fixture"
      && error.details.importer === "test/api.test.js"
    )
  );
});

test("malformed tests yield bounded test diagnostics without file or boundary evidence", async (t) => {
  const privateText = "PRIVATE_TEST_BODY_MUST_NOT_ENTER_THE_DIAGNOSTIC";
  const root = await createGitProject(t, {
    "src/api.js": "export function run() { return true; }\n",
    "test/malformed.test.js": [
      `const sentinel = '${privateText}';`,
      "export function broken( {",
      ""
    ].join("\n")
  }, {
    exports: {
      ".": "./src/api.js",
      "./malformed-test": "./test/malformed.test.js"
    }
  });
  const context = await gitContext(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: ["src"],
    gitContext: context
  });
  const diagnostic = discovery.source.testDiagnostics.find(
    (entry) => entry.details?.path === "test/malformed.test.js"
  );
  assert.equal(diagnostic.code, "TEST_SOURCE_ANALYSIS_FAILED");
  assert.equal(diagnostic.details.causeCode, "INVALID_IMPLEMENTATION");
  assert.equal(JSON.stringify(diagnostic).length < 2048, true);
  assert.doesNotMatch(JSON.stringify(diagnostic), new RegExp(privateText, "u"));
  assert.equal(
    discovery.source.diagnostics.some(
      (entry) => entry.details?.path === "test/malformed.test.js"
    ),
    false
  );
  assert.equal(
    discovery.source.files.some(
      (entry) => entry.path === "test/malformed.test.js"
    ),
    false
  );
});

test("planner context supplies exhaustive test edges without raw test bodies or rediscovery", async (t) => {
  const root = await sourceOnlyProject(t);
  const context = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    paths: ["src"],
    projectRoot: root,
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  let plannerContext;
  let plannerPrompt;
  const result = await requestConversionProposal({
    context,
    projectRoot: root,
    discovery,
    technologyStack,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      plannerPrompt = prompt;
      plannerContext = JSON.parse(await fs.readFile(
        path.join(workspaceRoot, ".genesis/context.json"),
        "utf8"
      ));
      await writeConversionProposal(workspaceRoot, readyProposal());
      return report(mode, "updated", "Used the controller evidence.", {
        implementationChanges: []
      });
    }
  });

  assert.equal(result.proposal.status, "ready");
  assert.equal(plannerContext.contextVersion, 7);
  assert.deepEqual(
    plannerContext.sourceGraph.edges.find((edge) => (
      edge.from === "test/api.test.js" && edge.to === "src/helper.js"
    )),
    {
      from: "test/api.test.js",
      to: "src/helper.js",
      names: ["helper"],
      test: true
    }
  );
  assert.deepEqual(
    plannerContext.sourceGraph.files.find(
      (entry) => entry.path === "src/helper.js"
    ).testConsumers,
    ["test/api.test.js"]
  );
  assert.deepEqual(
    plannerContext.sourceGraph.files
      .filter((entry) => entry.path.startsWith("test/")),
    []
  );
  assert.deepEqual(
    plannerContext.inventory.tests.map((entry) => entry.path),
    ["test/api.test.js"]
  );
  assert.deepEqual(conversionPlannerContext(plannerPrompt), plannerContext);
  assert.doesNotMatch(
    JSON.stringify(plannerContext),
    /assert\.equal\(helper\(2\), 4\)/u
  );
  assert.doesNotMatch(plannerPrompt, /assert\.equal\(helper\(2\), 4\)/u);
  assert.match(plannerPrompt, /controller-authoritative/u);
  assert.match(plannerPrompt, /edge with `test: true`[\s\S]*exhaustive/u);
  assert.match(plannerPrompt, /Do not call `candidate_list`/u);
  assert.match(plannerPrompt, /scan source or tests/u);
  assert.match(plannerPrompt, /one exact file only/u);
});

test("planner context exposes complete accepted Program authority including source-neutral types", async (t) => {
  const greetingProgram = GREETING_PROGRAM.replace(
    "## Uses",
    "## Boundary\n\n`library`\n\n## Uses"
  );
  const types = `# Shared types

## Uses

- Nothing outside this file.

## Provides

### \`Greeting request\`

A name supplied for a greeting.

### \`Book\`

A retained book.

#### Fields

* \`id\` (\`identity\`, \`read-only\`): Stable identity.
* \`title\` (\`editable\`): Required title.
* \`author\` (\`editable\`): Displayed author.
`;
  const editPage = `# Edit Book page

## Boundary

\`component\`

## Uses

- Nothing outside this file.

## Provides

### \`EditBookPage\`

The browser opens \`/books/:bookId/edit\` to edit one book.

It is a [standard editing form](default:form.edit@1) for [Book].
`;
  const entrypoint = `# Greeting command

Presents the accepted greeting through a command.

## Boundary

\`command\`

## Uses

- Nothing outside this file.

## Provides

### \`greeting\`

#### Parameters

* \`arguments\`: ordered command arguments containing a [Greeting request]

#### What it does

It accepts exactly \`greet <name>\` and presents the greeting for that name.

#### Returns

Numeric status \`0\` after presenting a greeting and \`1\` for invalid arguments.
`;
  const root = await createGitProject(t, {
    "genesis/entrypoint.md": entrypoint,
    "genesis/edit-book-page.md": editPage,
    "genesis/greeting.md": greetingProgram,
    "genesis/types.md": types
  }, {
    exports: "./src/greet.js"
  });
  await acceptFixtureProgramAuthority(
    root,
    "The application produces a personalized greeting for a supplied name."
  );
  await writeWorkspace(
    root,
    "src/greet.js",
    "export function greet(name) { return `Hello, ${name}!`; }\n"
  );
  const acceptedAuthority = await readProgramReceipt(root);
  assert.equal(
    acceptedAuthority.status,
    "current",
    JSON.stringify(acceptedAuthority.diagnostics)
  );

  const context = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    paths: ["src/greet.js"],
    projectRoot: root,
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  let plannerContext;
  const result = await requestConversionProposal({
    context,
    projectRoot: root,
    discovery,
    technologyStack,
    runner: async ({ mode, workspaceRoot }) => {
      plannerContext = JSON.parse(await fs.readFile(
        path.join(workspaceRoot, ".genesis/context.json"),
        "utf8"
      ));
      return report(mode, "blocked", "The context contract was inspected.", {
        implementationChanges: []
      });
    }
  });

  assert.equal(result.proposal.status, "blocked");
  assert.equal(plannerContext.contextVersion, 7);
  assert.deepEqual(plannerContext.inventory.programAuthority, {
    accepted: true,
    blueprintCurrent: true,
    blueprintContentHash: plannerContext.currentBlueprint.contentHash,
    blueprintSourceHash: plannerContext.currentBlueprint.sourceHash,
    receiptStatus: "current"
  });
  assert.deepEqual(
    plannerContext.inventory.acceptedPrograms.map((program) => ({
      genesisFile: program.genesisFile,
      machineBindingEstablished: program.machineBindingEstablished,
      machineBindingStatus: program.machineBindingStatus,
      machineBindingRequired: program.machineBindingRequired
    })),
    [{
      genesisFile: "genesis/edit-book-page.md",
      machineBindingEstablished: false,
      machineBindingStatus: "unbound",
      machineBindingRequired: true
    }, {
      genesisFile: "genesis/entrypoint.md",
      machineBindingEstablished: false,
      machineBindingStatus: "unbound",
      machineBindingRequired: true
    }, {
      genesisFile: "genesis/greeting.md",
      machineBindingEstablished: false,
      machineBindingStatus: "unbound",
      machineBindingRequired: true
    }, {
      genesisFile: "genesis/types.md",
      machineBindingEstablished: null,
      machineBindingStatus: null,
      machineBindingRequired: false
    }]
  );
  const commandAuthority = plannerContext.inventory.acceptedPrograms.find(
    ({ genesisFile }) => genesisFile === "genesis/entrypoint.md"
  );
  assert.equal(
    commandAuthority.preamble,
    "Presents the accepted greeting through a command."
  );
  assert.deepEqual(commandAuthority.contracts.map((contract) => ({
    name: contract.name,
    kind: contract.kind,
    owner: contract.owner,
    memberKind: contract.memberKind,
    typeReferences: contract.typeReferences
  })), [{
    name: "greeting",
    kind: "command",
    owner: null,
    memberKind: null,
    typeReferences: ["Greeting request"]
  }]);
  assert.match(commandAuthority.contracts[0].description, /greet <name>/u);
  assert.match(commandAuthority.contracts[0].description, /Numeric status `0`/u);
  const defaultAuthority = plannerContext.inventory.acceptedPrograms.find(
    ({ genesisFile }) => genesisFile === "genesis/edit-book-page.md"
  );
  assert.deepEqual(
    defaultAuthority.semanticDefaults.references.map((reference) => ({
      id: reference.id,
      includedDefaults: reference.includedDefaults,
      selectedFields: reference.selectedFields,
      semanticHash: reference.semanticHash,
      assertionKeys: reference.assertions.map(({ id, key }) => `${id}:${key}`)
    })),
    [{
      id: "form.edit@1",
      includedDefaults: [
        "presentation.pending@1",
        "presentation.validation@1",
        "presentation.recoverable-error@1"
      ],
      selectedFields: ["title", "author"],
      semanticHash: defaultAuthority.semanticDefaults.references[0].semanticHash,
      assertionKeys: [
        "form.edit@1:load-current",
        "form.edit@1:update-once",
        "presentation.pending@1:pending-visible",
        "presentation.validation@1:validation-feedback",
        "presentation.recoverable-error@1:recoverable-error"
      ]
    }]
  );
  assert.match(
    defaultAuthority.semanticDefaults.references[0].semanticHash,
    /^sha256:[0-9a-f]{64}$/u
  );
  assert.deepEqual(
    defaultAuthority.semanticDefaults.definitions.map(({ id }) => id),
    [
      "form.edit@1",
      "presentation.pending@1",
      "presentation.validation@1",
      "presentation.recoverable-error@1"
    ]
  );
  assert.equal(defaultAuthority.semanticDefaults.definitions.every((definition) => (
    definition.semanticHash.startsWith("sha256:")
    && Array.isArray(definition.includeClosure)
    && definition.definition.id === definition.id
  )), true);
  const typeAuthority = plannerContext.inventory.acceptedPrograms.find(
    ({ genesisFile }) => genesisFile === "genesis/types.md"
  );
  assert.deepEqual(typeAuthority.contracts.find(
    ({ name }) => name === "Greeting request"
  ), {
    name: "Greeting request",
    kind: "type",
    owner: null,
    memberKind: null,
    description: "A name supplied for a greeting.",
    typeReferences: []
  });
  assert.deepEqual(plannerContext.inventory.anchoredPrograms, []);
});

test("accepted Program behavior context fails closed at its per-module and total bounds", async (t) => {
  const program = (name, behavior) => `# ${name}

Exercises the bounded accepted Program context.

## Boundary

\`library\`

## Uses

- Nothing outside this file.

## Provides

### \`${name}()\`

#### Parameters

No parameters.

#### What it does

${behavior}

#### Returns

The completed bounded-context result.
`;
  await t.test("one oversized contract", async (t) => {
    const behavior = "Exact accepted behavior. ".repeat(
      Math.ceil((MAX_ACCEPTED_PROGRAM_CONTRACT_CHARACTERS + 1024) / 25)
    );
    const root = await createGitProject(t, {
      "genesis/oversized.md": program("oversized", behavior)
    });
    await acceptFixtureProgramAuthority(
      root,
      "The application exposes one intentionally oversized behavior contract."
    );
    const context = await gitContext(root);
    await assert.rejects(
      discoverConversion({
        paths: ["genesis/oversized.md"],
        projectRoot: root,
        gitContext: context
      }),
      (error) => (
        error.code === "CONVERSION_ACCEPTED_PROGRAM_CONTEXT_TOO_LARGE"
        && error.details.genesisFile === "genesis/oversized.md"
        && error.details.maximumCharacters
          === MAX_ACCEPTED_PROGRAM_CONTRACT_CHARACTERS
        && error.details.observedCharacters > error.details.maximumCharacters
      )
    );
  });

  await t.test("cumulative accepted authority", async (t) => {
    const behavior = "Complete bounded behavior. ".repeat(
      Math.ceil((MAX_ACCEPTED_PROGRAM_CONTRACT_TOTAL_CHARACTERS / 4 + 2048) / 27)
    );
    const programs = Object.fromEntries(
      ["alpha", "bravo", "charlie", "delta"].map((name) => [
        `genesis/${name}.md`,
        program(name, behavior)
      ])
    );
    const root = await createGitProject(t, programs);
    await acceptFixtureProgramAuthority(
      root,
      "The application exposes four intentionally large accepted contracts."
    );
    const context = await gitContext(root);
    await assert.rejects(
      discoverConversion({
        paths: ["genesis/alpha.md"],
        projectRoot: root,
        gitContext: context
      }),
      (error) => (
        error.code === "CONVERSION_ACCEPTED_PROGRAM_CONTEXT_TOO_LARGE"
        && error.details.maximumCharacters
          === MAX_ACCEPTED_PROGRAM_CONTRACT_TOTAL_CHARACTERS
        && error.details.observedCharacters > error.details.maximumCharacters
      )
    );
  });
});

test("a large test suite stays within the planner input cap while retaining every test edge", async (t) => {
  const root = await sourceOnlyProject(t);
  const generatedTestPaths = [];
  const omittedTestFacts = [];
  for (let fileIndex = 0; fileIndex < 96; fileIndex += 1) {
    const file = `test/generated-${String(fileIndex).padStart(3, "0")}.test.js`;
    generatedTestPaths.push(file);
    const exports = [];
    const lines = [
      "import { helper } from '../src/helper.js';",
      "void helper;"
    ];
    for (let exportIndex = 0; exportIndex < 80; exportIndex += 1) {
      const name = `fixture_${String(fileIndex).padStart(3, "0")}_${String(exportIndex).padStart(3, "0")}_${"x".repeat(72)}`;
      exports.push({
        name,
        kind: "value",
        parameterGroups: null,
        publicCandidate: false
      });
      lines.push(`export const ${name} = true;`);
    }
    omittedTestFacts.push({ path: file, exports });
    await writeWorkspace(root, file, `${lines.join("\n")}\n`);
  }
  assert.equal(
    JSON.stringify(omittedTestFacts).length > MAX_CONVERSION_PLANNER_INPUT_CHARACTERS,
    true
  );

  const context = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    paths: ["src"],
    projectRoot: root,
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  let plannerPrompt;
  let plannerContext;
  await requestConversionProposal({
    context,
    projectRoot: root,
    discovery,
    technologyStack,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      plannerPrompt = prompt;
      plannerContext = JSON.parse(await fs.readFile(
        path.join(workspaceRoot, ".genesis/context.json"),
        "utf8"
      ));
      const proposal = fixedAuxiliaryProposal();
      proposal.schemaVersion = 3;
      proposal.modules[0].genesisFile = "genesis/api.md";
      proposal.modules[0].environment = "project";
      proposal.modules[0].publicBoundary = "library";
      proposal.anchorExpansion = [];
      proposal.unrelatedPaths = generatedTestPaths.map((file) => ({
        path: file,
        reason: "The generated test is independent concurrent test-only work."
      }));
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", "Used compact deterministic test dependencies.", {
        implementationChanges: []
      });
    }
  });

  assert.equal(plannerPrompt.length <= MAX_CONVERSION_PLANNER_INPUT_CHARACTERS, true);
  assert.equal(
    plannerContext.sourceGraph.files.some((entry) => entry.path.startsWith("test/")),
    false
  );
  const helper = plannerContext.sourceGraph.files.find(
    (entry) => entry.path === "src/helper.js"
  );
  assert.deepEqual(helper.testConsumers, [
    "test/api.test.js",
    ...generatedTestPaths
  ]);
  assert.equal(
    plannerContext.sourceGraph.edges.filter((edge) => (
      edge.test && edge.to === "src/helper.js"
    )).length,
    generatedTestPaths.length + 1
  );
});

test("planner input over the installed character cap fails locally before runner invocation", async (t) => {
  const root = await sourceOnlyProject(t);
  const context = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    paths: ["src"],
    projectRoot: root,
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  let runnerCalls = 0;
  await assert.rejects(
    requestConversionProposal({
      compilationHints: ["x".repeat(MAX_CONVERSION_PLANNER_INPUT_CHARACTERS)],
      context,
      projectRoot: root,
      discovery,
      technologyStack,
      runner: async () => {
        runnerCalls += 1;
        throw new Error("The oversized planner must not reach its runner.");
      }
    }),
    (error) => {
      assert.equal(error.code, "CONVERSION_PLANNER_INPUT_TOO_LARGE");
      assert.equal(
        error.details.maximumCharacters,
        MAX_CONVERSION_PLANNER_INPUT_CHARACTERS
      );
      assert.equal(
        error.details.observedCharacters > error.details.maximumCharacters,
        true
      );
      return true;
    }
  );
  assert.equal(runnerCalls, 0);
});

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

test("accepted package changes own descriptors privately and migrate every exact or unresolved test consumer", async (t) => {
  const libraryProgram = `# Root library

Provides the accepted public library behavior.

## Boundary

\`library\`

## Uses

- Nothing outside this file.

## Provides

### \`main()\`

#### Parameters

No parameters.

#### What it does

It performs the accepted root operation.

#### Returns

The accepted operation result.
`;
  const commandProgram = `# Project command

Presents the accepted root operation as a command.

## Boundary

\`command\`

## Uses

- [\`main()\`](@/stewardship.md#main)

## Provides

### \`genesis\`

#### Parameters

No parameters.

#### What it does

It invokes \`main()\` once.

#### Returns

Numeric process status zero after success.
`;
  const statusProgram = `# Status library

Provides an accepted capability outside this selected conversion subset.

## Boundary

\`library\`

## Uses

- Nothing outside this file.

## Provides

### \`status()\`

#### Parameters

No parameters.

#### What it does

It reports the current status.

#### Returns

The current status as text.
`;
  const root = await createGitProject(t, {
    "genesis/entrypoint.md": commandProgram,
    "genesis/guide.md": statusProgram,
    "genesis/stewardship.md": libraryProgram,
    "genesis/types.md": `# Shared types

## Uses

- Nothing outside this file.

## Provides

### \`Accepted result\`

The result returned by accepted public behavior.
`,
    "bin/genesis.js": [
      "#!/usr/bin/env node",
      "import { main } from '../src/index.js';",
      "main();",
      ""
    ].join("\n"),
    "package.descriptor.mjs": [
      "export default {",
      "  exports: ['.', './cli']",
      "};",
      ""
    ].join("\n"),
    "src/cli.js": "export function runCli() { return 'ok'; }\n",
    "src/index.js": [
      "import { runCli } from './cli.js';",
      "export function main() { return runCli(); }",
      "export function addStack() { return 'obsolete'; }",
      ""
    ].join("\n"),
    "src/status.js": "export function status() { return 'ready'; }\n",
    "test/cli.test.js": "import { runCli } from '../src/cli.js';\nvoid runCli;\n",
    "test/cli-shadowed-url.test.js": [
      "async function load(URL) {",
      "  return import(new URL('../src/cli.js', import.meta.url));",
      "}",
      "void load;",
      ""
    ].join("\n"),
    "test/descriptor.test.js": "import descriptor from '../package.descriptor.mjs';\nvoid descriptor;\n",
    "test/root-main.test.js": "import { main } from '../src/index.js';\nvoid main;\n",
    "test/root-static.test.js": "import { addStack } from '../src/index.js';\nvoid addStack;\n",
    "test/root-url.test.js": [
      "const genesisEntry = new URL('../src/index.js', import.meta.url).href;",
      "const script = `import { addStack } from ${JSON.stringify(genesisEntry)};`;",
      "void script;",
      ""
    ].join("\n"),
    "test/self-cli.test.js": "import { runCli } from 'genesis-oracle-fixture/cli';\nvoid runCli;\n",
    "test/self-root.test.js": "import { addStack } from 'genesis-oracle-fixture';\nvoid addStack;\n"
  }, {
    exports: {
      ".": "./src/index.js",
      "./cli": "./src/cli.js"
    },
    bin: {
      genesis: "./bin/genesis.js"
    }
  });
  const acceptedBlueprint = await acceptFixtureProgramAuthority(
    root,
    "The application provides one accepted library, one command, and status behavior.",
    { lineEnding: "\r\n" }
  );
  assert.equal(acceptedBlueprint.includes("\r\n"), true);
  const context = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: ["src/index.js", "bin/genesis.js"],
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  const acceptedValidationOptions = {
    currentBlueprint: {
      source: acceptedBlueprint,
      contentHash: discovery.inventory.programAuthority.blueprintContentHash
    },
    technologyStack
  };
  assert.deepEqual(
    discovery.inventory.acceptedPrograms.map(({ genesisFile, machineBindingRequired }) => ({
      genesisFile,
      machineBindingRequired
    })),
    [{ genesisFile: "genesis/entrypoint.md", machineBindingRequired: true }, {
      genesisFile: "genesis/guide.md",
      machineBindingRequired: true
    }, {
      genesisFile: "genesis/stewardship.md",
      machineBindingRequired: true
    }, {
      genesisFile: "genesis/types.md",
      machineBindingRequired: false
    }]
  );
  assert.deepEqual(discovery.inventory.packageDescriptors, [{
    path: "package.descriptor.mjs",
    manifestPath: "package.json"
  }]);
  let packagePlannerContext;
  await requestConversionProposal({
    context,
    projectRoot: root,
    discovery,
    technologyStack,
    runner: async ({ mode, workspaceRoot }) => {
      packagePlannerContext = JSON.parse(await fs.readFile(
        path.join(workspaceRoot, ".genesis/context.json"),
        "utf8"
      ));
      return report(mode, "blocked", "Inspected accepted descriptor obligations.");
    }
  });
  assert.deepEqual(packagePlannerContext.packageDescriptorObligations, [{
    path: "package.descriptor.mjs",
    manifestPath: "package.json",
    disposition: "root-adapter",
    ownerGenesisFile: null,
    ownerPrimary: "src/index.js"
  }]);
  assert.equal(packagePlannerContext.requiredExternalBoundaries.some(
    ({ path: file }) => file === "package.descriptor.mjs"
  ), false);
  assert.deepEqual(
    discovery.source.edges.filter((edge) => edge.to === "src/index.js"),
    [{
      from: "bin/genesis.js",
      to: "src/index.js",
      names: ["main"],
      test: false
    }, {
      from: "test/root-main.test.js",
      to: "src/index.js",
      names: ["main"],
      test: true
    }, {
      from: "test/root-static.test.js",
      to: "src/index.js",
      names: ["addStack"],
      test: true
    }, {
      from: "test/self-root.test.js",
      to: "src/index.js",
      names: ["addStack"],
      test: true
    }]
  );
  assert.deepEqual(
    discovery.source.edges.filter((edge) => edge.to === "src/cli.js"),
    [{
      from: "src/index.js",
      to: "src/cli.js",
      names: ["runCli"],
      test: false
    }, {
      from: "test/cli.test.js",
      to: "src/cli.js",
      names: ["runCli"],
      test: true
    }, {
      from: "test/self-cli.test.js",
      to: "src/cli.js",
      names: ["runCli"],
      test: true
    }]
  );
  assert.deepEqual(discovery.source.testDiagnostics, [{
    code: "DYNAMIC_SOURCE_IMPORT",
    message: "A non-literal import() target cannot be resolved in test/cli-shadowed-url.test.js.",
    details: {
      file: "test/cli-shadowed-url.test.js",
      line: 2,
      path: "test/cli-shadowed-url.test.js",
      source: "../src/cli.js",
      target: "src/cli.js"
    }
  }, {
    code: "POTENTIAL_DYNAMIC_MODULE_URL_REFERENCE",
    message: "A static module URL is constructed without an exact import operation in test/root-url.test.js.",
    details: {
      file: "test/root-url.test.js",
      line: 1,
      path: "test/root-url.test.js",
      source: "../src/index.js",
      target: "src/index.js"
    }
  }]);

  const evidence = (file, kind) => discovery.source.files
    .find((entry) => entry.path === file)
    .boundaryEvidence.find((entry) => entry.kind === kind);
  const programEvidence = (genesisFile, symbol) => ({
    kind: "program-contract",
    source: genesisFile,
    symbols: [symbol],
    reason: "The complete accepted Program is authoritative for this surface."
  });
  const rootEvidence = evidence("src/index.js", "package-export");
  const rootProgramEvidence = programEvidence("genesis/stewardship.md", "main");
  const commandEvidence = evidence("bin/genesis.js", "command");
  const commandProgramEvidence = programEvidence(
    "genesis/entrypoint.md",
    "genesis"
  );
  const commandBoundaryEvidence = [
    ...discovery.source.files.find(
      (entry) => entry.path === "bin/genesis.js"
    ).boundaryEvidence,
    commandProgramEvidence
  ];
  const descriptorEvidence = evidence(
    "package.descriptor.mjs",
    "framework-entry"
  );
  const publicSymbol = (name, kind, boundaryEvidence, reason) => ({
    name,
    kind,
    reason,
    evidence: boundaryEvidence
  });
  const migration = (file) => ({
    path: file,
    reason: `Verify accepted behavior after migrating ${file}.`
  });
  const migratedTests = [
    "test/cli-shadowed-url.test.js",
    "test/cli.test.js",
    "test/descriptor.test.js",
    "test/root-static.test.js",
    "test/root-url.test.js",
    "test/self-cli.test.js",
    "test/self-root.test.js"
  ];
  const expansion = (file, disposition, source, kind = "source-edge") => ({
    path: file,
    anchor: "src/index.js",
    disposition,
    evidence: [{
      kind,
      source,
      reason: `${source} provides exact inspected relationship evidence for ${file}.`
    }]
  });
  const proposal = {
    schemaVersion: 5,
    status: "ready",
    summary: "Realize the selected accepted package boundaries and migrate obsolete entry points.",
    blueprint: acceptedBlueprint,
    modules: [{
      genesisFile: "genesis/stewardship.md",
      primary: "src/index.js",
      environment: "project",
      publicBoundary: "library",
      boundary: "external",
      boundaryEvidence: [rootEvidence, rootProgramEvidence],
      files: [{
        source: "src/index.js",
        target: "src/index.js",
        role: "primary"
      }, {
        source: "src/cli.js",
        target: "src/cli.js",
        role: "auxiliary"
      }, {
        source: "package.descriptor.mjs",
        target: "package.descriptor.mjs",
        role: "auxiliary"
      }],
      publicSymbols: [publicSymbol(
        "main",
        "function",
        [rootEvidence, rootProgramEvidence],
        "The accepted Program and root package export expose main."
      )],
      publicSurfaces: [{
        kind: "package-export",
        identity: "genesis-oracle-fixture#main",
        symbols: ["main"]
      }],
      implementationChanges: [
        "Remove the obsolete addStack export from src/index.js while retaining accepted root behavior.",
        "Update package.descriptor.mjs to remove the obsolete ./cli entry."
      ],
      testMigrations: migratedTests.map(migration),
      reason: "The accepted root package owns private CLI and descriptor support."
    }, {
      genesisFile: "genesis/entrypoint.md",
      primary: "bin/genesis.js",
      environment: "project",
      publicBoundary: "command",
      boundary: "external",
      boundaryEvidence: commandBoundaryEvidence,
      files: [{
        source: "bin/genesis.js",
        target: "bin/genesis.js",
        role: "primary"
      }],
      publicSymbols: [publicSymbol(
        "genesis",
        "command",
        [commandEvidence, commandProgramEvidence],
        "The accepted Program and package command expose genesis."
      )],
      publicSurfaces: [{
        kind: "command",
        identity: "genesis",
        symbols: ["genesis"]
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The accepted package command is independently invoked."
    }],
    packageBoundaryChanges: [{
      path: "package.json",
      preserveRootExport: "./src/index.js",
      preserveBins: [{ name: "genesis", target: "./bin/genesis.js" }],
      removeExports: [{ subpath: "./cli", target: "./src/cli.js" }],
      reason: "CLI support is private to the accepted root library."
    }],
    finalArtifacts: [],
    anchorExpansion: [
      expansion("src/cli.js", "owned-implementation", "src/index.js"),
      expansion(
        "package.descriptor.mjs",
        "owned-implementation",
        "package.json",
        "project-record"
      ),
      expansion(
        "test/cli-shadowed-url.test.js",
        "test-migration",
        "test/cli-shadowed-url.test.js",
        "project-record"
      ),
      expansion("test/cli.test.js", "test-migration", "src/cli.js"),
      expansion(
        "test/descriptor.test.js",
        "test-migration",
        "package.descriptor.mjs"
      ),
      expansion("test/root-static.test.js", "test-migration", "src/index.js"),
      expansion(
        "test/root-url.test.js",
        "test-migration",
        "test/root-url.test.js",
        "project-record"
      ),
      expansion("test/self-cli.test.js", "test-migration", "src/cli.js"),
      expansion("test/self-root.test.js", "test-migration", "src/index.js")
    ],
    unrelatedPaths: [],
    diagnostics: []
  };

  const inventedDescriptorProgram = structuredClone(proposal);
  inventedDescriptorProgram.modules[0].files = inventedDescriptorProgram
    .modules[0].files.filter(({ source }) => source !== "package.descriptor.mjs");
  inventedDescriptorProgram.modules.push({
    genesisFile: "genesis/package-descriptor.md",
    primary: "package.descriptor.mjs",
    environment: "project",
    publicBoundary: "plugin",
    boundary: "external",
    boundaryEvidence: [descriptorEvidence],
    files: [{
      source: "package.descriptor.mjs",
      target: "package.descriptor.mjs",
      role: "primary"
    }],
    publicSymbols: [publicSymbol(
      "default",
      "value",
      [descriptorEvidence],
      "The framework loads the default descriptor."
    )],
    publicSurfaces: [{
      kind: "plugin",
      identity: "package.descriptor.mjs",
      symbols: ["default"]
    }],
    implementationChanges: [
      "Update package.descriptor.mjs to remove the obsolete ./cli entry."
    ],
    testMigrations: [migration("test/descriptor.test.js")],
    reason: "This invented Program identity is forbidden by accepted authority."
  });
  assert.throws(
    () => validateConversionProposal(
      inventedDescriptorProgram,
      discovery,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /outside the complete accepted Program/u.test(error.message)
      && error.details.unexpectedGenesisFiles.includes(
        "genesis/package-descriptor.md"
      )
    )
  );

  const withoutDescriptor = structuredClone(proposal);
  withoutDescriptor.modules[0].files = withoutDescriptor.modules[0].files
    .filter(({ source }) => source !== "package.descriptor.mjs");
  assert.throws(
    () => validateConversionProposal(
      withoutDescriptor,
      discovery,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /omits its deterministic package adapter/u.test(error.message)
      && error.details.descriptor === "package.descriptor.mjs"
    )
  );

  const withoutPackageChange = structuredClone(proposal);
  withoutPackageChange.packageBoundaryChanges = [];
  assert.throws(
    () => validateConversionProposal(
      withoutPackageChange,
      discovery,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /no coherent package-boundary disposition/u.test(error.message)
      && error.details.descriptor === "package.descriptor.mjs"
    )
  );

  const withoutDescriptorTest = structuredClone(proposal);
  withoutDescriptorTest.modules[0].testMigrations = withoutDescriptorTest
    .modules[0].testMigrations.filter(
      ({ path: file }) => file !== "test/descriptor.test.js"
    );
  assert.throws(
    () => validateConversionProposal(
      withoutDescriptorTest,
      discovery,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && error.details.reason === "matching-package-descriptor-change"
      && error.details.missingTestMigrations.includes("test/descriptor.test.js")
    )
  );

  const withoutDynamicRemovedSubpathTest = structuredClone(proposal);
  withoutDynamicRemovedSubpathTest.modules[0].testMigrations =
    withoutDynamicRemovedSubpathTest.modules[0].testMigrations.filter(
      ({ path: file }) => file !== "test/cli-shadowed-url.test.js"
    );
  assert.throws(
    () => validateConversionProposal(
      withoutDynamicRemovedSubpathTest,
      discovery,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && error.details.reason === "removed-package-export"
      && error.details.missingTestMigrations.includes(
        "test/cli-shadowed-url.test.js"
      )
    )
  );

  const unnamedRootRemoval = structuredClone(proposal);
  unnamedRootRemoval.modules[0].implementationChanges = [
    "Revise src/index.js to match the reviewed root surface.",
    "Update package.descriptor.mjs to remove the obsolete ./cli entry."
  ];
  assert.throws(
    () => validateConversionProposal(
      unnamedRootRemoval,
      discovery,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /omits exported public symbols/u.test(error.message)
      && error.details.missing.includes("addStack")
    )
  );

  const withoutRootConsumers = structuredClone(proposal);
  withoutRootConsumers.modules[0].testMigrations = [
    migration("test/cli-shadowed-url.test.js"),
    migration("test/cli.test.js"),
    migration("test/descriptor.test.js"),
    migration("test/self-cli.test.js")
  ];
  withoutRootConsumers.anchorExpansion = withoutRootConsumers.anchorExpansion
    .filter(({ path: file }) => ![
      "test/root-static.test.js",
      "test/root-url.test.js",
      "test/self-root.test.js"
    ].includes(file));
  assert.throws(
    () => validateConversionProposal(
      withoutRootConsumers,
      discovery,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && error.details.reason === "changed-implementation-test-coverage"
      && stableJson(error.details.missingTestMigrations) === stableJson([
        "test/root-static.test.js",
        "test/root-url.test.js",
        "test/self-root.test.js"
      ])
    )
  );

  const arbitraryUnaffectedTest = structuredClone(proposal);
  arbitraryUnaffectedTest.modules[0].testMigrations.push(
    migration("test/root-main.test.js")
  );
  arbitraryUnaffectedTest.anchorExpansion.push(
    expansion("test/root-main.test.js", "test-migration", "src/index.js")
  );
  assert.throws(
    () => validateConversionProposal(
      arbitraryUnaffectedTest,
      discovery,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /no unique deterministic relationship/u.test(error.message)
      && error.details.path === "test/root-main.test.js"
      && error.details.eligibleModules.length === 0
    )
  );

  const crossDiscovery = structuredClone(discovery);
  crossDiscovery.source.testDiagnostics.push({
    code: "POTENTIAL_DYNAMIC_MODULE_URL_REFERENCE",
    message: "The root migration test also invokes the command entry point.",
    details: {
      file: "test/root-static.test.js",
      line: 1,
      path: "test/root-static.test.js",
      source: "../bin/genesis.js",
      target: "bin/genesis.js"
    }
  });
  const crossModuleProposal = structuredClone(proposal);
  crossModuleProposal.modules[0].testMigrations = crossModuleProposal.modules[0]
    .testMigrations.filter(({ path: file }) => (
      file !== "test/root-static.test.js"
    ));
  crossModuleProposal.modules[1].implementationChanges = [
    "Update bin/genesis.js to invoke accepted command behavior after the root migration."
  ];
  crossModuleProposal.modules[1].testMigrations = [{
    path: "test/root-static.test.js",
    reason: "Verify the accepted command and root behavior together."
  }];
  const normalizedCrossModule = validateConversionProposal(
    crossModuleProposal,
    crossDiscovery,
    acceptedValidationOptions
  );
  assert.equal(normalizedCrossModule.modules[0].testMigrations.some(
    ({ path: file }) => file === "test/root-static.test.js"
  ), false);
  assert.deepEqual(
    normalizedCrossModule.modules[1].testMigrations.find(
      ({ path: file }) => file === "test/root-static.test.js"
    ),
    {
      path: "test/root-static.test.js",
      reason: "Verify the accepted command and root behavior together.",
      relatedModules: [
        "genesis/entrypoint.md",
        "genesis/stewardship.md"
      ]
    }
  );
  const normalizedCrossPlan = buildConversionPlan({
    context,
    discovery: crossDiscovery,
    proposal: normalizedCrossModule
  });
  assert.deepEqual(
    conversionActions(normalizedCrossPlan)
      .filter(({ kind }) => kind === "align-module")
      .map(({ genesisFile, module }) => ({
        genesisFile,
        ownsCrossModuleTest: module.testMigrations.some(
          ({ path: file }) => file === "test/root-static.test.js"
        )
      })),
    [{
      genesisFile: "genesis/stewardship.md",
      ownsCrossModuleTest: false
    }, {
      genesisFile: "genesis/entrypoint.md",
      ownsCrossModuleTest: true
    }]
  );

  const duplicatedCrossModule = structuredClone(proposal);
  duplicatedCrossModule.modules[1].implementationChanges = [
    "Update bin/genesis.js to invoke accepted command behavior after the root migration."
  ];
  duplicatedCrossModule.modules[1].testMigrations = [{
    path: "test/root-static.test.js",
    reason: "Verify the accepted command and root behavior together."
  }];
  const normalizedDuplicate = validateConversionProposal(
    duplicatedCrossModule,
    crossDiscovery,
    acceptedValidationOptions
  );
  assert.equal(normalizedDuplicate.modules.flatMap(
    ({ testMigrations }) => testMigrations
  ).filter(({ path: file }) => file === "test/root-static.test.js").length, 1);
  assert.deepEqual(
    normalizedDuplicate.modules[1].testMigrations.find(
      ({ path: file }) => file === "test/root-static.test.js"
    ),
    {
      path: "test/root-static.test.js",
      reason: [
        "genesis/entrypoint.md: Verify the accepted command and root behavior together.",
        "genesis/stewardship.md: Verify accepted behavior after migrating test/root-static.test.js."
      ].join(" "),
      relatedModules: [
        "genesis/entrypoint.md",
        "genesis/stewardship.md"
      ]
    }
  );

  const noConvergence = structuredClone(crossDiscovery);
  noConvergence.inventory.acceptedPrograms.find(
    ({ genesisFile }) => genesisFile === "genesis/entrypoint.md"
  ).publicUses = [];
  assert.throws(
    () => validateConversionProposal(
      crossModuleProposal,
      noConvergence,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /no unique accepted Program convergence owner/u.test(error.message)
      && error.details.path === "test/root-static.test.js"
      && error.details.convergenceCandidates.length === 0
    )
  );

  const ambiguousConvergence = structuredClone(crossDiscovery);
  ambiguousConvergence.inventory.acceptedPrograms.find(
    ({ genesisFile }) => genesisFile === "genesis/stewardship.md"
  ).publicUses = [{
    symbol: "genesis",
    provider: "@/entrypoint.md#genesis"
  }];
  assert.throws(
    () => validateConversionProposal(
      crossModuleProposal,
      ambiguousConvergence,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /no unique accepted Program convergence owner/u.test(error.message)
      && error.details.path === "test/root-static.test.js"
      && error.details.convergenceCandidates.length === 2
    )
  );

  const launderedRootTest = structuredClone(proposal);
  launderedRootTest.modules[1].testMigrations.push(
    migration("test/root-static.test.js")
  );
  assert.throws(
    () => validateConversionProposal(
      launderedRootTest,
      discovery,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /no unique deterministic relationship/u.test(error.message)
      && error.details.path === "test/root-static.test.js"
      && stableJson(error.details.eligibleModules) === stableJson([
        "genesis/stewardship.md"
      ])
      && stableJson(error.details.ineligibleClaims) === stableJson([
        "genesis/entrypoint.md"
      ])
    )
  );

  const alteredBlueprint = structuredClone(proposal);
  alteredBlueprint.blueprint = conversionBlueprint(
    "A planner-authored replacement for accepted product authority."
  );
  assert.throws(
    () => validateConversionProposal(
      alteredBlueprint,
      discovery,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /changes the accepted current Blueprint authority/u.test(error.message)
    )
  );
  assert.throws(
    () => validateConversionProposal(proposal, discovery, { technologyStack }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /Blueprint authority is missing from controller evidence/u.test(error.message)
    )
  );

  const validated = validateConversionProposal(
    proposal,
    discovery,
    acceptedValidationOptions
  );
  assert.equal(validated.modules[0].testMigrations.some(
    ({ path: file }) => file === "test/root-main.test.js"
  ), false);
  assert.deepEqual(validated.modules.map(({ genesisFile, programDisposition }) => ({
    genesisFile,
    programDisposition
  })), [{
    genesisFile: "genesis/stewardship.md",
    programDisposition: "preserve"
  }, {
    genesisFile: "genesis/entrypoint.md",
    programDisposition: "preserve"
  }]);
  const acceptedPlan = buildConversionPlan({
    context,
    discovery,
    proposal: validated
  });
  const acceptedActions = conversionActions(acceptedPlan);
  assert.equal(acceptedActions.some(({ id }) => id === "program:authority"), false);
  assert.equal((await assertAcceptedCurrentBlueprintAuthority({
    projectRoot: root,
    plan: { ...acceptedPlan, semanticProposal: null }
  })).sourceHash, acceptedPlan.inventory.programAuthority.blueprintSourceHash);
  assert.deepEqual(
    acceptedActions
      .filter(({ kind }) => kind === "align-module")
      .map(({ alignmentReason, genesisFile, machineBindingStatus }) => ({
        alignmentReason,
        genesisFile,
        machineBindingStatus
      })),
    [{
      alignmentReason: "accepted-program-binding-unbound",
      genesisFile: "genesis/stewardship.md",
      machineBindingStatus: "unbound"
    }, {
      alignmentReason: "accepted-program-binding-unbound",
      genesisFile: "genesis/entrypoint.md",
      machineBindingStatus: "unbound"
    }]
  );

  const blueprintBefore = await fs.readFile(
    path.join(root, "genesis/blueprint.md")
  );
  const receiptBefore = await fs.readFile(path.join(root, ".genesis/program.json"));
  assert.deepEqual(await acceptConvertedProgramAuthority({
    projectRoot: root,
    context,
    plan: acceptedPlan,
    observeGitContext: async () => context
  }), { status: "unchanged", changedPaths: [] });
  const rawDistinctBlueprint = alternateLineEndingBytes(blueprintBefore);
  assert.notDeepEqual(rawDistinctBlueprint, blueprintBefore);
  await fs.writeFile(path.join(root, "genesis/blueprint.md"), rawDistinctBlueprint);
  await assert.rejects(
    acceptConvertedProgramAuthority({
      projectRoot: root,
      context,
      plan: acceptedPlan,
      observeGitContext: async () => context
    }),
    (error) => error.code === "CONCURRENT_PROJECT_CHANGE"
  );
  assert.deepEqual(await fs.readFile(path.join(root, ".genesis/program.json")), receiptBefore);
  await fs.writeFile(path.join(root, "genesis/blueprint.md"), blueprintBefore);
  const conflictingPlan = structuredClone(acceptedPlan);
  conflictingPlan.semanticProposal.blueprint = conversionBlueprint(
    "A different accepted product description."
  );
  await assert.rejects(
    acceptConvertedProgramAuthority({
      projectRoot: root,
      context,
      plan: conflictingPlan,
      observeGitContext: async () => context
    }),
    (error) => error.code === "CONVERSION_PLAN_CONFLICT"
  );
  assert.deepEqual(await fs.readFile(path.join(root, "genesis/blueprint.md")), blueprintBefore);
  assert.deepEqual(await fs.readFile(path.join(root, ".genesis/program.json")), receiptBefore);

  await persistConversionPlan(context, normalizedCrossPlan);
  const alignmentCalls = [];
  const applicationRunner = async ({ mode, workspaceRoot }) => {
    const capsule = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    assert.equal(capsule.task, "align-implementation");
    alignmentCalls.push(capsule.module.genesisFile);
    if (capsule.module.genesisFile === "genesis/stewardship.md") {
      assert.equal(
        capsule.target.allowedPaths.includes("test/root-static.test.js"),
        false
      );
      await writeWorkspace(workspaceRoot, "src/index.js", [
        "import { runCli } from './cli.js';",
        "export function main() { return runCli(); }",
        ""
      ].join("\n"));
      await writeWorkspace(workspaceRoot, "package.descriptor.mjs", [
        "export default {",
        "  exports: ['.']",
        "};",
        ""
      ].join("\n"));
      return report(mode, "updated", "Aligned the accepted root provider.");
    }
    assert.equal(capsule.module.genesisFile, "genesis/entrypoint.md");
    assert.equal(
      capsule.target.allowedPaths.includes("test/root-static.test.js"),
      true
    );
    await writeWorkspace(workspaceRoot, "test/root-static.test.js", [
      "import { main } from '../src/index.js';",
      "void main;",
      ""
    ].join("\n"));
    return report(mode, "updated", "Migrated the one converged test writer.");
  };
  let interruptedAfterProvider = false;
  await assert.rejects(
    convertProject({
      paths: ["src/index.js", "bin/genesis.js"],
      projectRoot: root,
      runner: applicationRunner,
      write: true,
      onEvent: (event) => {
        if (
          !interruptedAfterProvider
          && event.code === "CONVERSION_ACTION_COMPLETED"
          && event.details.id === "implementation:genesis/stewardship.md"
        ) {
          interruptedAfterProvider = true;
          throw new Error("simulated interruption after the cross-test provider");
        }
      }
    }),
    /simulated interruption after the cross-test provider/u
  );
  assert.deepEqual(alignmentCalls, ["genesis/stewardship.md"]);
  assert.match(
    await fs.readFile(path.join(root, "test/root-static.test.js"), "utf8"),
    /addStack/u
  );

  await assert.rejects(
    convertProject({
      projectRoot: root,
      resume: true,
      runner: applicationRunner,
      onEvent: (event) => {
        if (
          event.code === "CONVERSION_ACTION_COMPLETED"
          && event.details.id === "implementation:genesis/entrypoint.md"
        ) {
          throw new Error("simulated interruption after the cross-test owner");
        }
      }
    }),
    /simulated interruption after the cross-test owner/u
  );
  assert.deepEqual(alignmentCalls, [
    "genesis/stewardship.md",
    "genesis/entrypoint.md"
  ]);
  assert.equal(
    await fs.readFile(path.join(root, "test/root-static.test.js"), "utf8"),
    "import { main } from '../src/index.js';\nvoid main;\n"
  );
  const recoveredCrossModuleJournal = await readConversionJournal(context);
  assert.equal(
    recoveredCrossModuleJournal.completed.filter(
      (entry) => entry.id === "implementation:genesis/entrypoint.md"
    ).length,
    1
  );
});

test("a package-only subpath removal authorizes only exact target-bearing test review", async (t) => {
  const root = await createGitProject(t, {
    "bin/tool.js": [
      "#!/usr/bin/env node",
      "import { main } from '../src/index.js';",
      "main();",
      ""
    ].join("\n"),
    "src/index.js": [
      "import { legacy } from './legacy.js';",
      "export function main() { return legacy(); }",
      ""
    ].join("\n"),
    "src/legacy.js": "export function legacy() { return 'ok'; }\n",
    "test/legacy-dynamic.test.js": [
      "async function load(URL) {",
      "  return import(new URL('../src/legacy.js', import.meta.url));",
      "}",
      "void load;",
      ""
    ].join("\n"),
    "test/unrelated-malformed.test.js": "export function broken( {\n"
  }, {
    exports: {
      ".": "./src/index.js",
      "./legacy": "./src/legacy.js"
    },
    bin: { tool: "./bin/tool.js" }
  });
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: [],
    gitContext: await gitContext(root),
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  assert.deepEqual(discovery.source.testDiagnostics.map((diagnostic) => ({
    code: diagnostic.code,
    path: diagnostic.details.path,
    target: diagnostic.details.target || null
  })), [{
    code: "DYNAMIC_SOURCE_IMPORT",
    path: "test/legacy-dynamic.test.js",
    target: "src/legacy.js"
  }, {
    code: "TEST_SOURCE_ANALYSIS_FAILED",
    path: "test/unrelated-malformed.test.js",
    target: null
  }]);
  const evidence = (file) => discovery.source.files.find(
    ({ path: candidate }) => candidate === file
  ).boundaryEvidence;
  const rootEvidence = evidence("src/index.js");
  const commandEvidence = evidence("bin/tool.js");
  const proposal = {
    schemaVersion: 5,
    status: "ready",
    summary: "Keep legacy source private while removing only its package subpath.",
    blueprint: conversionBlueprint(
      "The application provides one library operation and one command."
    ),
    modules: [{
      genesisFile: "genesis/root-library.md",
      primary: "src/index.js",
      environment: "project",
      publicBoundary: "library",
      boundary: "external",
      boundaryEvidence: rootEvidence,
      files: [{
        source: "src/index.js",
        target: "src/index.js",
        role: "primary"
      }, {
        source: "src/legacy.js",
        target: "src/legacy.js",
        role: "auxiliary"
      }],
      publicSymbols: [{
        name: "main",
        kind: "function",
        reason: "The root package exposes main.",
        evidence: rootEvidence.filter((entry) => entry.symbols?.includes("main"))
      }],
      publicSurfaces: [{
        kind: "package-export",
        identity: "genesis-oracle-fixture#main",
        symbols: ["main"]
      }],
      implementationChanges: [],
      testMigrations: [{
        path: "test/legacy-dynamic.test.js",
        reason: "Stop entering the retained legacy source through its removed package surface."
      }],
      reason: "The root library owns retained private legacy support."
    }, {
      genesisFile: "genesis/project-command.md",
      primary: "bin/tool.js",
      environment: "project",
      publicBoundary: "command",
      boundary: "external",
      boundaryEvidence: commandEvidence,
      files: [{
        source: "bin/tool.js",
        target: "bin/tool.js",
        role: "primary"
      }],
      publicSymbols: [{
        name: "tool",
        kind: "command",
        reason: "The package registers tool as a command.",
        evidence: commandEvidence.filter((entry) => entry.kind === "command")
      }],
      publicSurfaces: [{
        kind: "command",
        identity: "tool",
        symbols: ["tool"]
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The command remains an independent package entry point."
    }],
    packageBoundaryChanges: [{
      path: "package.json",
      preserveRootExport: "./src/index.js",
      preserveBins: [{ name: "tool", target: "./bin/tool.js" }],
      removeExports: [{ subpath: "./legacy", target: "./src/legacy.js" }],
      reason: "Legacy support is private to the root library."
    }],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
    diagnostics: []
  };
  assert.doesNotThrow(() => validateConversionProposal(
    proposal,
    discovery,
    { technologyStack }
  ));

  const sharedNamedTargetDiscovery = structuredClone(discovery);
  sharedNamedTargetDiscovery.source.files.find(
    ({ path: file }) => file === "src/legacy.js"
  ).packageBoundary.subpaths.push("./legacy-alias");
  assert.throws(
    () => validateConversionProposal(
      proposal,
      sharedNamedTargetDiscovery,
      { technologyStack }
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /independent external boundary obligation/u.test(error.message)
      && error.details.retainedSubpaths.includes("./legacy-alias")
    )
  );

  const rootCollisionDiscovery = structuredClone(discovery);
  rootCollisionDiscovery.source.files.find(
    ({ path: file }) => file === "src/index.js"
  ).packageBoundary.subpaths.push("./root-alias");
  const rootCollision = structuredClone(proposal);
  rootCollision.packageBoundaryChanges[0].removeExports = [{
    subpath: "./root-alias",
    target: "./src/index.js"
  }];
  rootCollision.modules[0].primary = "src/legacy.js";
  rootCollision.modules[0].files = [{
    source: "src/legacy.js",
    target: "src/legacy.js",
    role: "primary"
  }, {
    source: "src/index.js",
    target: "src/index.js",
    role: "auxiliary"
  }];
  rootCollision.modules[0].boundaryEvidence = evidence("src/legacy.js");
  rootCollision.modules[0].publicSymbols = [{
    name: "legacy",
    kind: "function",
    reason: "The retained legacy subpath exposes legacy.",
    evidence: evidence("src/legacy.js").filter(
      (entry) => entry.symbols?.includes("legacy")
    )
  }];
  rootCollision.modules[0].publicSurfaces = [{
    kind: "package-export",
    identity: "genesis-oracle-fixture#legacy",
    symbols: ["legacy"]
  }];
  assert.throws(
    () => validateConversionProposal(
      rootCollision,
      rootCollisionDiscovery,
      { technologyStack }
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /independent external boundary obligation/u.test(error.message)
      && error.details.rootExport === true
    )
  );

  const binCollisionDiscovery = structuredClone(discovery);
  binCollisionDiscovery.source.files.find(
    ({ path: file }) => file === "bin/tool.js"
  ).packageBoundary.subpaths.push("./tool-alias");
  const binCollision = structuredClone(proposal);
  binCollision.packageBoundaryChanges[0].removeExports = [{
    subpath: "./tool-alias",
    target: "./bin/tool.js"
  }];
  binCollision.modules[0].files = binCollision.modules[0].files.filter(
    ({ target }) => target !== "src/legacy.js"
  );
  binCollision.modules[1].primary = "src/legacy.js";
  binCollision.modules[1].publicBoundary = "library";
  binCollision.modules[1].boundaryEvidence = evidence("src/legacy.js");
  binCollision.modules[1].files = [{
    source: "src/legacy.js",
    target: "src/legacy.js",
    role: "primary"
  }, {
    source: "bin/tool.js",
    target: "bin/tool.js",
    role: "auxiliary"
  }];
  binCollision.modules[1].publicSymbols = [{
    name: "legacy",
    kind: "function",
    reason: "The retained legacy subpath exposes legacy.",
    evidence: evidence("src/legacy.js").filter(
      (entry) => entry.symbols?.includes("legacy")
    )
  }];
  binCollision.modules[1].publicSurfaces = [{
    kind: "package-export",
    identity: "genesis-oracle-fixture#legacy",
    symbols: ["legacy"]
  }];
  assert.throws(
    () => validateConversionProposal(
      binCollision,
      binCollisionDiscovery,
      { technologyStack }
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /independent external boundary obligation/u.test(error.message)
      && error.details.commands.includes("tool")
    )
  );

  const twoChangedModules = structuredClone(proposal);
  twoChangedModules.modules[0].implementationChanges = [
    "In src/index.js: align the retained legacy integration behavior."
  ];
  twoChangedModules.modules[1].implementationChanges = [
    "In bin/tool.js: align the independently invoked command behavior."
  ];
  assert.doesNotThrow(() => validateConversionProposal(
    twoChangedModules,
    discovery,
    { technologyStack }
  ));
  const targetlessClaimWithTwoChanges = structuredClone(twoChangedModules);
  targetlessClaimWithTwoChanges.modules[0].testMigrations.push({
    path: "test/unrelated-malformed.test.js",
    reason: "A targetless parse failure must not grant a managed write."
  });
  assert.throws(
    () => validateConversionProposal(
      targetlessClaimWithTwoChanges,
      discovery,
      { technologyStack }
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /no unique deterministic relationship/u.test(error.message)
      && error.details.path === "test/unrelated-malformed.test.js"
      && error.details.eligibleModules.length === 0
    )
  );

  const missingTargetReview = structuredClone(proposal);
  missingTargetReview.modules[0].testMigrations = [];
  assert.throws(
    () => validateConversionProposal(missingTargetReview, discovery, {
      technologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && error.details.reason === "removed-package-export"
      && error.details.missingTestMigrations.includes(
        "test/legacy-dynamic.test.js"
      )
    )
  );

  const arbitraryTargetlessReview = structuredClone(proposal);
  arbitraryTargetlessReview.modules[0].testMigrations.push({
    path: "test/unrelated-malformed.test.js",
    reason: "A package-only change cannot authorize this unrelated test write."
  });
  assert.throws(
    () => validateConversionProposal(arbitraryTargetlessReview, discovery, {
      technologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /no unique deterministic relationship/u.test(error.message)
      && error.details.path === "test/unrelated-malformed.test.js"
      && error.details.eligibleModules.length === 0
    )
  );
});

test("a package-only subpath removal preserves an exact empty command set", async (t) => {
  const root = await createGitProject(t, {
    "src/index.js": "export function main() { return 'ok'; }\n",
    "src/legacy.js": "export function legacy() { return 'legacy'; }\n"
  }, {
    exports: {
      ".": "./src/index.js",
      "./legacy": "./src/legacy.js"
    }
  });
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: [],
    gitContext: await gitContext(root),
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  const boundaryEvidence = discovery.source.files.find(
    ({ path: file }) => file === "src/index.js"
  ).boundaryEvidence;
  const proposal = {
    schemaVersion: 5,
    status: "ready",
    summary: "Retain legacy source privately while removing its package subpath.",
    blueprint: conversionBlueprint("The application provides one library operation."),
    modules: [{
      genesisFile: "genesis/root-library.md",
      primary: "src/index.js",
      environment: "project",
      publicBoundary: "library",
      boundary: "external",
      boundaryEvidence,
      files: [{
        source: "src/index.js",
        target: "src/index.js",
        role: "primary"
      }, {
        source: "src/legacy.js",
        target: "src/legacy.js",
        role: "auxiliary"
      }],
      publicSymbols: [{
        name: "main",
        kind: "function",
        reason: "The root package exports main.",
        evidence: boundaryEvidence.filter(
          (entry) => entry.symbols?.includes("main")
        )
      }],
      publicSurfaces: [{
        kind: "package-export",
        identity: "genesis-oracle-fixture#main",
        symbols: ["main"]
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The root library retains its private legacy support."
    }],
    packageBoundaryChanges: [{
      path: "package.json",
      preserveRootExport: "./src/index.js",
      preserveBins: [],
      removeExports: [{ subpath: "./legacy", target: "./src/legacy.js" }],
      reason: "The package has no commands and the legacy subpath is obsolete."
    }],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
    diagnostics: []
  };

  assert.doesNotThrow(() => validateConversionProposal(
    proposal,
    discovery,
    { technologyStack }
  ));
});

test("an unchanged accepted root adapter is adopted only as exact private support", async (t) => {
  const rootProgram = `# Root behavior

## Boundary

\`library\`

## Uses

- Nothing outside this file.

## Provides

### \`main()\`

#### Parameters

No parameters.

#### What it does

It performs the accepted root behavior.

#### Returns

The accepted result.
`;
  const root = await createGitProject(t, {
    "genesis/stewardship.md": rootProgram,
    ".genesis/ownership/stewardship.md.json": `${JSON.stringify({
      schemaVersion: 3,
      programFile: "genesis/stewardship.md",
      environment: "project",
      boundary: "external",
      boundaryEvidence: [{
        kind: "package-export",
        source: "package.json",
        symbols: ["main"],
        reason: "The root package exposes the accepted main operation."
      }],
      files: [{ path: "src/index.js", role: "primary" }, {
        path: "src/root-private.js",
        role: "auxiliary"
      }]
    }, null, 2)}\n`,
    "__tests__/unparsed.test.ts": "import { main } from '../src/index.js';\nvoid main;\n",
    "package.descriptor.mjs": "export default { exports: ['.'] };\n",
    "src/index.js": "export function main() { return 'ok'; }\n",
    "src/root-private.js": "export const privateRootDetail = 'kept';\n",
    "test/descriptor.test.js": "import descriptor from '../package.descriptor.mjs';\nvoid descriptor;\n"
  }, {
    exports: { ".": "./src/index.js" }
  });
  const acceptedBlueprint = await acceptFixtureProgramAuthority(
    root,
    "The application exposes one accepted root operation."
  );
  const context = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: [],
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  const acceptedValidationOptions = {
    currentBlueprint: {
      source: acceptedBlueprint,
      contentHash: discovery.inventory.programAuthority.blueprintContentHash
    },
    technologyStack
  };
  assert.equal(
    discovery.inventory.acceptedPrograms.find(
      ({ genesisFile }) => genesisFile === "genesis/stewardship.md"
    ).machineBindingEstablished,
    true
  );
  assert.deepEqual(
    discovery.inventory.ownedAuxiliaries.filter(
      ({ genesisFile }) => genesisFile === "genesis/stewardship.md"
    ),
    [{ path: "src/root-private.js", genesisFile: "genesis/stewardship.md" }]
  );
  const packageEvidence = discovery.source.files.find(
    ({ path: file }) => file === "src/index.js"
  ).boundaryEvidence.find(({ kind }) => kind === "package-export");
  const programEvidence = {
    kind: "program-contract",
    source: "genesis/stewardship.md",
    symbols: ["main"],
    reason: "The complete accepted Program defines main."
  };
  const proposal = {
    schemaVersion: 5,
    status: "ready",
    summary: "Bind the accepted root behavior with its unchanged package adapter.",
    blueprint: acceptedBlueprint,
    modules: [{
      genesisFile: "genesis/stewardship.md",
      primary: "src/index.js",
      environment: "project",
      publicBoundary: "library",
      boundary: "external",
      boundaryEvidence: [packageEvidence, programEvidence],
      files: [{
        source: "src/index.js",
        target: "src/index.js",
        role: "primary"
      }, {
        source: "src/root-private.js",
        target: "src/root-private.js",
        role: "auxiliary"
      }, {
        source: "package.descriptor.mjs",
        target: "package.descriptor.mjs",
        role: "auxiliary"
      }],
      publicSymbols: [{
        name: "main",
        kind: "function",
        reason: "The accepted Program and root package expose main.",
        evidence: [packageEvidence, programEvidence]
      }],
      publicSurfaces: [{
        kind: "package-export",
        identity: "genesis-oracle-fixture#main",
        symbols: ["main"]
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The unchanged descriptor is private root-package adapter support."
    }],
    packageBoundaryChanges: [],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
    diagnostics: []
  };
  const validated = validateConversionProposal(
    proposal,
    discovery,
    acceptedValidationOptions
  );
  assert.equal(validated.modules[0].programDisposition, "preserve");
  assert.deepEqual(validated.modules[0].files.at(-1), {
    source: "package.descriptor.mjs",
    target: "package.descriptor.mjs",
    role: "auxiliary"
  });
  assert.deepEqual(validated.modules[0].testMigrations, []);

  const fabricatedDescriptorTest = structuredClone(proposal);
  fabricatedDescriptorTest.modules[0].testMigrations = [{
    path: "test/descriptor.test.js",
    reason: "An unchanged accepted root adapter cannot authorize this test write."
  }];
  assert.throws(
    () => validateConversionProposal(
      fabricatedDescriptorTest,
      discovery,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /no unique deterministic relationship/u.test(error.message)
      && error.details.path === "test/descriptor.test.js"
      && error.details.eligibleModules.length === 0
    )
  );

  const missingOwnedAuxiliary = structuredClone(proposal);
  missingOwnedAuxiliary.modules[0].files = missingOwnedAuxiliary.modules[0].files
    .filter(({ source }) => source !== "src/root-private.js");
  assert.throws(
    () => validateConversionProposal(
      missingOwnedAuxiliary,
      discovery,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /Accepted established module omits part of its current owned family/u.test(
        error.message
      )
      && error.details.omittedOwnedFiles.some(
        ({ path: file }) => file === "src/root-private.js"
      )
    )
  );

  const missingDescriptor = structuredClone(proposal);
  missingDescriptor.modules[0].files = missingDescriptor.modules[0].files
    .filter(({ source }) => source !== "package.descriptor.mjs");
  assert.throws(
    () => validateConversionProposal(
      missingDescriptor,
      discovery,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /omits its deterministic package adapter/u.test(error.message)
      && error.details.descriptor === "package.descriptor.mjs"
    )
  );

  const behaviorChangeWithoutUnknownTest = structuredClone(proposal);
  behaviorChangeWithoutUnknownTest.modules[0].implementationChanges = [
    "In src/index.js: change same-symbol behavior."
  ];
  assert.doesNotThrow(() => validateConversionProposal(
    behaviorChangeWithoutUnknownTest,
    discovery,
    acceptedValidationOptions
  ));
  const behaviorChangeWithUnknownTest = structuredClone(
    behaviorChangeWithoutUnknownTest
  );
  behaviorChangeWithUnknownTest.modules[0].testMigrations = [{
    path: "__tests__/unparsed.test.ts",
    reason: "Review the adapterless conventional test against changed root behavior."
  }];
  assert.throws(
    () => validateConversionProposal(
      behaviorChangeWithUnknownTest,
      discovery,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /no unique deterministic relationship/u.test(error.message)
      && error.details.path === "__tests__/unparsed.test.ts"
      && error.details.eligibleModules.length === 0
    )
  );

  const descriptorPrimary = structuredClone(proposal);
  descriptorPrimary.modules[0].primary = "package.descriptor.mjs";
  descriptorPrimary.modules[0].publicBoundary = "plugin";
  descriptorPrimary.modules[0].files = [{
    source: "package.descriptor.mjs",
    target: "package.descriptor.mjs",
    role: "primary"
  }];
  descriptorPrimary.modules[0].publicSymbols = [{
    name: "default",
    kind: "value",
    reason: "A root adapter cannot replace the accepted root Program.",
    evidence: [discovery.source.files.find(
      ({ path: file }) => file === "package.descriptor.mjs"
    ).boundaryEvidence[0]]
  }];
  descriptorPrimary.modules[0].boundaryEvidence = descriptorPrimary
    .modules[0].publicSymbols[0].evidence;
  descriptorPrimary.modules[0].publicSurfaces = [{
    kind: "plugin",
    identity: "package.descriptor.mjs",
    symbols: ["default"]
  }];
  assert.throws(
    () => validateConversionProposal(
      descriptorPrimary,
      discovery,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /cannot be rebound|changes the anchored Program boundary|descriptor ownership contradicts/u.test(
        error.message
      )
    )
  );
});

test("an accepted established module cannot silently discard its owned auxiliaries", async (t) => {
  const programPath = "genesis/greeting.md";
  const primaryPath = "src/greet.js";
  const auxiliaryPath = "src/greet/private.js";
  const programSource = GREETING_PROGRAM.replace(
    "## Uses",
    "## Boundary\n\n`library`\n\n## Uses"
  );
  const ownershipEvidence = {
    kind: "package-export",
    source: "package.json",
    symbols: ["greet"],
    reason: "The root package exposes the accepted greeting operation."
  };
  const root = await createGitProject(t, {
    [programPath]: programSource,
    ".genesis/ownership/greeting.md.json": `${JSON.stringify({
      schemaVersion: 3,
      programFile: programPath,
      environment: "project",
      boundary: "external",
      boundaryEvidence: [ownershipEvidence],
      files: [{ path: primaryPath, role: "primary" }, {
        path: auxiliaryPath,
        role: "auxiliary"
      }]
    }, null, 2)}\n`,
    [primaryPath]: "export function greet(name) { return `Hello, ${name}!`; }\n",
    [auxiliaryPath]: "export const privatePunctuation = '!';\n"
  }, {
    exports: { "./greet": `./${primaryPath}` }
  });
  const blueprint = await acceptFixtureProgramAuthority(
    root,
    "The application greets a named person."
  );
  const technologyStack = await readTechnologyStack(root);
  const context = await gitContext(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: [],
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  const acceptedValidationOptions = {
    currentBlueprint: {
      source: blueprint,
      contentHash: discovery.inventory.programAuthority.blueprintContentHash
    },
    technologyStack
  };
  assert.equal(discovery.inventory.packageDescriptors.length, 0);
  assert.equal(discovery.inventory.acceptedPrograms[0].machineBindingEstablished, true);
  assert.equal(discovery.inventory.acceptedPrograms[0].machineBindingStatus, "unproven");
  const packageEvidence = discovery.source.files.find(
    ({ path: file }) => file === primaryPath
  ).boundaryEvidence.find(({ kind }) => kind === "package-export");
  const programEvidence = {
    kind: "program-contract",
    source: programPath,
    symbols: ["greet"],
    reason: "The complete accepted Program defines greet."
  };
  const proposal = {
    schemaVersion: 5,
    status: "ready",
    summary: "Preserve the accepted greeting realization and its private support.",
    blueprint,
    modules: [{
      genesisFile: programPath,
      primary: primaryPath,
      environment: "project",
      publicBoundary: "library",
      boundary: "external",
      boundaryEvidence: [packageEvidence, programEvidence],
      files: [{
        source: primaryPath,
        target: primaryPath,
        role: "primary"
      }, {
        source: auxiliaryPath,
        target: auxiliaryPath,
        role: "auxiliary"
      }],
      publicSymbols: [{
        name: "greet",
        kind: "function",
        reason: "The accepted Program and package expose greet.",
        evidence: [packageEvidence, programEvidence]
      }],
      publicSurfaces: [{
        kind: "package-export",
        identity: "genesis-oracle-fixture/greet#greet",
        symbols: ["greet"]
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The established accepted module retains its private punctuation support."
    }],
    packageBoundaryChanges: [],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
    diagnostics: []
  };
  const validated = validateConversionProposal(
    proposal,
    discovery,
    acceptedValidationOptions
  );
  const plan = buildConversionPlan({ context, discovery, proposal: validated });
  const acceptedAction = conversionActions(plan).find(
    (action) => action.id === `implementation:${programPath}`
  );
  assert.equal(acceptedAction.kind, "align-module");
  assert.equal(acceptedAction.machineQualityRequired, true);
  assert.equal(acceptedAction.machineBindingStatus, "unproven");
  assert.equal(
    acceptedAction.alignmentReason,
    "accepted-program-binding-unproven"
  );

  const relocated = structuredClone(proposal);
  relocated.modules[0].files[1].target = "src/greet/relocated-private.js";
  relocated.modules[0].implementationChanges = [
    "Move src/greet/private.js to src/greet/relocated-private.js without changing accepted behavior."
  ];
  assert.doesNotThrow(() => validateConversionProposal(
    relocated,
    discovery,
    acceptedValidationOptions
  ));

  const omitted = structuredClone(proposal);
  omitted.modules[0].files = [omitted.modules[0].files[0]];
  assert.throws(
    () => validateConversionProposal(omitted, discovery, acceptedValidationOptions),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /Accepted established module omits part of its current owned family/u.test(
        error.message
      )
      && error.details.omittedOwnedFiles.some(
        ({ path: file, role }) => file === auxiliaryPath && role === "auxiliary"
      )
    )
  );

  const explicitlyRetired = structuredClone(omitted);
  explicitlyRetired.finalArtifacts = [{
    path: auxiliaryPath,
    reason: "The obsolete private support remains as reviewed unmanaged source."
  }];
  assert.throws(
    () => validateConversionProposal(
      explicitlyRetired,
      discovery,
      acceptedValidationOptions
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /Accepted established module omits part of its current owned family/u.test(
        error.message
      )
    )
  );
});

test("accepted malformed ownership is invalid and blocks conversion before planning", async (t) => {
  const programPath = "genesis/greeting.md";
  const primaryPath = "src/greet.js";
  const programSource = GREETING_PROGRAM.replace(
    "## Uses",
    "## Boundary\n\n`library`\n\n## Uses"
  );
  const root = await createGitProject(t, {
    [programPath]: programSource,
    ".genesis/ownership/greeting.md.json": "{ malformed ownership\n",
    [primaryPath]: "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, {
    exports: `./${primaryPath}`
  });
  await acceptFixtureProgramAuthority(root, "The application greets a named person.");
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: [primaryPath],
    gitContext: await gitContext(root),
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  const accepted = discovery.inventory.acceptedPrograms.find(
    (entry) => entry.genesisFile === programPath
  );
  assert.equal(accepted.machineBindingEstablished, false);
  assert.equal(accepted.machineBindingStatus, "invalid");
  assert.equal(discovery.blocked, true);
  assert.equal(
    discovery.inventory.ownershipConflicts.some(
      (entry) => entry.code === "CONVERSION_ACCEPTED_BINDING_INVALID"
    ),
    true
  );
});

test("a reviewed package rewrite removes only obsolete ./cli and is CAS/recovery safe", async (t) => {
  const root = await createGitProject(t, {
    "bin/genesis.js": [
      "#!/usr/bin/env node",
      "import { main } from '../src/index.js';",
      "main();",
      ""
    ].join("\n"),
    "src/cli.js": "export function runCli() { return 'ok'; }\n",
    "src/index.js": [
      "import { runCli } from './cli.js';",
      "export function main() { return runCli(); }",
      ""
    ].join("\n")
  }, {
    exports: {
      ".": "./src/index.js",
      "./cli": "./src/cli.js"
    },
    bin: {
      genesis: "./bin/genesis.js"
    }
  });
  const proposal = {
    schemaVersion: 5,
    status: "ready",
    summary: "Adopt the root library and command while making CLI support private.",
    blueprint: conversionBlueprint(
      "The application provides a library entry point and a command-line entry point."
    ),
    modules: [{
      genesisFile: "genesis/root-library.md",
      primary: "src/index.js",
      environment: "project",
      publicBoundary: "library",
      files: [{
        source: "src/index.js",
        target: "src/index.js",
        role: "primary"
      }, {
        source: "src/cli.js",
        target: "src/cli.js",
        role: "auxiliary"
      }],
      publicSymbols: [{
        name: "main",
        kind: "function",
        reason: "The root package export exposes the application entry point."
      }],
      publicSurfaces: [{
        kind: "package-export",
        identity: "genesis-oracle-fixture#main",
        symbols: ["main"]
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The root export owns its private CLI support."
    }, {
      genesisFile: "genesis/project-command.md",
      primary: "bin/genesis.js",
      environment: "project",
      publicBoundary: "command",
      files: [{
        source: "bin/genesis.js",
        target: "bin/genesis.js",
        role: "primary"
      }],
      publicSymbols: [{
        name: "genesis",
        kind: "command",
        reason: "The package registers this exact command."
      }],
      publicSurfaces: [{
        kind: "command",
        identity: "genesis",
        symbols: ["genesis"]
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The package command is an independently invoked boundary."
    }],
    packageBoundaryChanges: [{
      path: "package.json",
      preserveRootExport: "./src/index.js",
      preserveBins: [{ name: "genesis", target: "./bin/genesis.js" }],
      removeExports: [{ subpath: "./cli", target: "./src/cli.js" }],
      reason: "CLI support is now private to the reviewed root library."
    }],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
    diagnostics: []
  };
  const plan = await convertProject({
    projectRoot: root,
    runner: planner(proposal, [])
  });
  assert.equal(plan.schemaVersion, 6);
  assert.deepEqual(plan.semanticProposal.packageBoundaryChanges, [
    proposal.packageBoundaryChanges[0]
  ]);
  const actions = conversionActions(plan);
  const action = actions.find(({ kind }) => kind === "rewrite-package-boundary");
  assert.equal(actions.indexOf(action) > actions.findIndex(
    ({ kind }) => kind === "validate-program-graph"
  ), true);
  assert.equal(actions.indexOf(action) < actions.findIndex(
    ({ kind }) => kind === "adopt-module"
  ), true);

  const packagePath = path.join(root, "package.json");
  const before = await fs.readFile(packagePath, "utf8");
  const context = await gitContext(root);
  const prepared = [];
  await assert.rejects(
    applyPackageBoundaryRewrite({
      projectRoot: root,
      action,
      context,
      observeGitContext: () => gitContext(root),
      onInstallPrepared: async ({ writes }) => {
        prepared.push(...writes);
        await fs.appendFile(packagePath, "\n");
      }
    }),
    (error) => error.code === "CONCURRENT_PROJECT_CHANGE"
  );
  assert.deepEqual(prepared.map(({ path: file }) => file), ["package.json"]);
  assert.equal(await fs.readFile(packagePath, "utf8"), `${before}\n`);
  await fs.writeFile(packagePath, before);

  let contextChecks = 0;
  await assert.rejects(
    applyPackageBoundaryRewrite({
      projectRoot: root,
      action,
      context,
      observeGitContext: async () => {
        contextChecks += 1;
        return contextChecks === 1
          ? context
          : { ...context, branch: "simulated-concurrent-branch" };
      }
    }),
    (error) => error.code === "CONCURRENT_PROJECT_CHANGE"
  );
  assert.equal(await fs.readFile(packagePath, "utf8"), before);

  const libraryProgram = `# Root library

## Boundary

\`library\`

## Uses

- Nothing outside this file.

## Provides

### \`main()\`

#### Parameters

No parameters.

#### What it does

It runs the application workflow.

#### Returns

The application result.
`;
  const commandProgram = COMMAND_PROGRAM
    .replaceAll("Example", "Genesis")
    .replaceAll("example", "genesis")
    .replace("## Uses", "## Boundary\n\n`command`\n\n## Uses")
    .replace(
      "- Nothing outside this file.",
      "- [`main()`](@/root-library.md#main)"
    );
  const converted = await convertProject({
    projectRoot: root,
    write: true,
    runner: async ({ mode, workspaceRoot }) => {
      const capsule = JSON.parse(await fs.readFile(
        path.join(workspaceRoot, ".genesis/context.json"),
        "utf8"
      ));
      assert.equal(capsule.task, "draft-program");
      const source = capsule.module.genesisFile === "genesis/root-library.md"
        ? libraryProgram
        : commandProgram;
      await writeWorkspace(workspaceRoot, capsule.module.genesisFile, source);
      return report(mode, "updated", `Drafted ${capsule.module.genesisFile}.`);
    }
  });
  assert.equal(converted.status, "completed");
  assert.equal(
    converted.journal.completed.includes("package-boundary:package.json"),
    true
  );
  assert.equal(
    converted.results.find(({ id }) => id === "package-boundary:package.json").kind,
    "rewrite-package-boundary"
  );
  const installed = JSON.parse(await fs.readFile(packagePath, "utf8"));
  assert.deepEqual(installed.exports, { ".": "./src/index.js" });
  assert.deepEqual(installed.bin, { genesis: "./bin/genesis.js" });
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
    blueprint: conversionBlueprint("The application exposes its public package API and retains its private supporting behavior."),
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
    blueprint: conversionBlueprint("The application provides the public Publishers capability and its visible placement."),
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
      assert.match(prompt, /technology:nodejs/u);
      assert.doesNotMatch(prompt, /complete technology-specific conversion contract/u);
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
    assert.match(prompt, /technology:nodejs/u);
    assert.doesNotMatch(prompt, /complete technology-specific conversion contract/u);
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
  const ownershipDiscard = await inspectCandidateWrites(
    candidate,
    ["genesis/src/example.js.md"],
    []
  );
  assert.deepEqual(
    ownershipDiscard.discardedGenerated,
    [".genesis/ownership/forbidden.json"]
  );
  await assert.rejects(
    fs.stat(path.join(
      candidate.workspaceRoot,
      ".genesis/ownership/forbidden.json"
    )),
    /ENOENT/u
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
    blueprint: conversionBlueprint("The application exposes one public API capability backed by private helper behavior."),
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
  assert.equal(realization.schemaVersion, 5);
  assert.match(realization.programRevision, /^sha256:[a-f0-9]{64}$/);
  assert.equal(realization.programFile, "genesis/public-api.md");
  assert.equal(realization.environment, "project");
  assert.deepEqual(realization.files.map(({ path: filePath, role }) => ({
    path: filePath,
    role
  })), [
    { path: "src/api.js", role: "primary" },
    { path: "src/helper.js", role: "auxiliary" }
  ]);
  for (const file of realization.files) {
    assert.match(file.contentHash, /^sha256:[a-f0-9]{64}$/);
    assert.equal(file.mode, 0o100644);
  }
  assert.equal(
    (await inspectBinding({
      projectRoot: root,
      inputPath: "src/helper.js"
    })).programFile,
    "genesis/public-api.md"
  );
  const acceptedProgram = await readProgramReceipt(root);
  assert.equal(acceptedProgram.status, "current");
  assert.equal(acceptedProgram.blueprintCurrent, true);
  assert.equal(acceptedProgram.programCurrent, true);
  assert.equal(
    await fs.readFile(path.join(root, "genesis/blueprint.md"), "utf8"),
    proposal.blueprint
  );
});

test("a neutral command keeps its reviewed identity instead of inheriting the target filename", async (t) => {
  const root = await createGitProject(t, {
    "bin/server.js": "#!/usr/bin/env node\nprocess.exitCode = 0;\n"
  }, {
    bin: {
      WarehouseServer: "./bin/server.js"
    },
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
  const realization = await inspectBinding({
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

test("persisted pre-ledger conversion plans fail closed after the plan-version bump", async (t) => {
  const root = await sourceOnlyProject(t);
  await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: planner(readyProposal(), [])
  });
  const gitDirectory = (await git(root, [
    "rev-parse",
    "--path-format=absolute",
    "--git-dir"
  ])).trim();
  const planPath = path.join(gitDirectory, "genesis/convert/plan.json");
  const { planId: ignored, ...core } = JSON.parse(
    await fs.readFile(planPath, "utf8")
  );
  void ignored;
  core.schemaVersion = 2;
  await fs.writeFile(planPath, stableJson({
    ...core,
    planId: sha256(stableJson(core))
  }));

  await assert.rejects(
    convertProject({
      projectRoot: root,
      write: true,
      runner: async () => {
        throw new Error("An obsolete reviewed plan invoked the model.");
      }
    }),
    (error) => (
      error.code === "CONVERSION_PLAN_INVALID"
      && /unsupported schema/u.test(error.message)
    )
  );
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
      assert.deepEqual(
        conversionPlannerContext(request.prompt).compilationHints,
        normalizedHints
      );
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

test("a single-consumer Vue component may remain private to its production boundary", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `${STACK_SOURCE}
## Commands

### Project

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
    blueprint: conversionBlueprint("The application exposes its public API and helper capabilities."),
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
    blueprint: conversionBlueprint("The application exposes two package capabilities backed by one shared helper capability."),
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

test("reviewed conversion realigns a modified accepted binding before adopting a new auxiliary", async (t) => {
  const programPath = "genesis/greeting.md";
  const primaryPath = "src/greet.js";
  const auxiliaryPath = "src/greet/punctuation.js";
  const ownershipPath = ".genesis/ownership/greeting.md.json";
  const programSource = GREETING_PROGRAM.replace(
    "## Uses",
    "## Boundary\n\n`library`\n\n## Uses"
  );
  const initialPrimary = "export function greet(name) { return `Hello, ${name}!`; }\n";
  const adoptedPrimary = [
    "import { punctuation } from './greet/punctuation.js';",
    "export function greet(name) { return `Hello, ${name}${punctuation}`; }",
    ""
  ].join("\n");
  const auxiliarySource = "export const punctuation = '!';\n";
  const boundaryEvidence = [{
    kind: "package-export",
    source: "package.json",
    symbols: ["greet"],
    reason: "The package exports greet as the accepted public greeting operation."
  }];
  const root = await createGitProject(t, {
    [programPath]: programSource,
    [primaryPath]: initialPrimary,
    [ownershipPath]: `${JSON.stringify({
      schemaVersion: 3,
      programFile: programPath,
      environment: "project",
      boundary: "external",
      boundaryEvidence,
      files: [{ path: primaryPath, role: "primary" }]
    }, null, 2)}\n`
  }, {
    exports: `./${primaryPath}`
  });
  const blueprintSource = await acceptFixtureProgramAuthority(
    root,
    "The application greets a named person with the accepted public greeting."
  );
  await checkProgramTree({
    projectRoot: root,
    requireRealized: false,
    writeProjections: true
  });
  await synchronizeFile({
    inputPath: programPath,
    projectRoot: root,
    runner: async () => {
      throw new Error("The initial v5 provenance capture must not invoke a model.");
    }
  });
  await git(root, ["add", "--all"]);
  await git(root, [
    "-c", "user.name=Genesis Oracle",
    "-c", "user.email=oracle@local",
    "commit", "--quiet", "-m", "Establish the v5 greeting Machine"
  ]);

  const inspectAcceptedBinding = async () => {
    const stack = await readTechnologyStack(root);
    const discovery = await discoverConversion({
      paths: [primaryPath],
      projectRoot: root,
      gitContext: await gitContext(root),
      stackContextPaths: stack.contextFiles.map((file) => file.path)
    });
    return {
      binding: discovery.inventory.acceptedPrograms.find(
        (entry) => entry.genesisFile === programPath
      ),
      discovery
    };
  };
  const exactCurrent = await inspectAcceptedBinding();
  assert.equal(exactCurrent.binding.machineBindingEstablished, true);
  assert.equal(exactCurrent.binding.machineBindingStatus, "current");
  const exactCurrentAction = conversionActions({
    deterministicActions: [],
    inventory: exactCurrent.discovery.inventory,
    sourceGraph: exactCurrent.discovery.source,
    semanticProposal: {
      modules: [{
        genesisFile: programPath,
        primary: primaryPath,
        environment: "project",
        publicBoundary: "library",
        publicSymbols: [],
        files: [{ source: primaryPath, target: primaryPath, role: "primary" }],
        implementationChanges: [],
        testMigrations: [],
        programDisposition: "preserve",
        machineBindingEstablished: true,
        machineBindingStatus: "current",
        machineQualityRequired: false,
        newlyManagedPaths: []
      }],
      finalArtifacts: []
    }
  }).find((action) => action.id === `implementation:${programPath}`);
  assert.equal(exactCurrentAction.kind, "adopt-module");
  assert.equal(exactCurrentAction.machineQualityRequired, false);

  const primaryMode = (await fs.stat(path.join(root, primaryPath))).mode & 0o777;
  await fs.chmod(path.join(root, primaryPath), 0o755);
  assert.equal((await inspectAcceptedBinding()).binding.machineBindingStatus, "modified");
  await fs.chmod(path.join(root, primaryPath), primaryMode);
  assert.equal((await inspectAcceptedBinding()).binding.machineBindingStatus, "current");

  const stackBytes = await fs.readFile(path.join(root, "genesis/stack.md"));
  await fs.writeFile(path.join(root, "genesis/stack.md"), `# Stack

## Provided

Use a different JavaScript runtime selected by the project.
`);
  assert.equal((await inspectAcceptedBinding()).binding.machineBindingStatus, "outdated");
  await fs.writeFile(path.join(root, "genesis/stack.md"), stackBytes);
  assert.equal((await inspectAcceptedBinding()).binding.machineBindingStatus, "current");

  await writeWorkspace(root, auxiliaryPath, auxiliarySource);
  const newPathContext = await gitContext(root);
  const newPathStack = await readTechnologyStack(root);
  const newPathDiscovery = await discoverConversion({
    paths: [primaryPath, auxiliaryPath],
    projectRoot: root,
    gitContext: newPathContext,
    stackContextPaths: newPathStack.contextFiles.map((file) => file.path)
  });
  assert.equal(
    newPathDiscovery.inventory.acceptedPrograms.find(
      (entry) => entry.genesisFile === programPath
    ).machineBindingStatus,
    "current"
  );
  await writeWorkspace(root, primaryPath, adoptedPrimary);
  await git(root, ["add", "--all"]);
  await git(root, [
    "-c", "user.name=Genesis Oracle",
    "-c", "user.email=oracle@local",
    "commit", "--quiet", "-m", "Add the private greeting auxiliary"
  ]);
  assert.equal((await git(root, ["status", "--porcelain"])).trim(), "");
  const acceptedBlueprintBytes = await fs.readFile(
    path.join(root, "genesis/blueprint.md")
  );
  const acceptedReceiptBytes = await fs.readFile(
    path.join(root, ".genesis/program.json")
  );
  const beforeOwnershipBytes = await fs.readFile(path.join(root, ownershipPath));
  const beforeOwnership = JSON.parse(beforeOwnershipBytes.toString("utf8"));
  assert.equal(beforeOwnership.schemaVersion, 5);
  assert.deepEqual(
    beforeOwnership.files.map(({ path: filePath, role }) => ({ path: filePath, role })),
    [{ path: primaryPath, role: "primary" }]
  );
  await assert.rejects(
    statusFile({ inputPath: auxiliaryPath, projectRoot: root }),
    (error) => (
      error.code === "SINGLE_FILE_CONVERSION_REQUIRED"
      && error.details.possibleOwners.includes(programPath)
    )
  );
  const bindingContext = await gitContext(root);
  const bindingStack = await readTechnologyStack(root);
  const bindingDiscovery = await discoverConversion({
    paths: [primaryPath, auxiliaryPath],
    projectRoot: root,
    gitContext: bindingContext,
    stackContextPaths: bindingStack.contextFiles.map((file) => file.path)
  });
  const acceptedBinding = bindingDiscovery.inventory.acceptedPrograms.find(
    (entry) => entry.genesisFile === programPath
  );
  assert.equal(acceptedBinding.machineBindingEstablished, true);
  assert.equal(acceptedBinding.machineBindingStatus, "modified");

  const proposal = {
    schemaVersion: 4,
    status: "ready",
    summary: "Adopt the new private greeting auxiliary without changing accepted product authority.",
    blueprint: blueprintSource,
    modules: [{
      genesisFile: programPath,
      primary: primaryPath,
      environment: "project",
      publicBoundary: "library",
      files: [
        { source: primaryPath, target: primaryPath, role: "primary" },
        { source: auxiliaryPath, target: auxiliaryPath, role: "auxiliary" }
      ],
      publicSymbols: [{
        name: "greet",
        kind: "function",
        reason: "The package boundary exposes the accepted greeting operation."
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The accepted greeting primary directly imports this private auxiliary."
    }],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
    diagnostics: []
  };
  const newPathProposal = structuredClone(proposal);
  newPathProposal.schemaVersion = 5;
  newPathProposal.packageBoundaryChanges = [];
  const newPathPackageEvidence = newPathDiscovery.source.files.find(
    (entry) => entry.path === primaryPath
  ).boundaryEvidence.find((entry) => entry.kind === "package-export");
  const newPathProgramEvidence = {
    kind: "program-contract",
    source: programPath,
    symbols: ["greet"],
    reason: "The complete accepted Program defines greet."
  };
  Object.assign(newPathProposal.modules[0], {
    boundary: "external",
    boundaryEvidence: [newPathPackageEvidence, newPathProgramEvidence],
    publicSurfaces: [{
      kind: "package-export",
      identity: "genesis-oracle-fixture#greet",
      symbols: ["greet"]
    }]
  });
  newPathProposal.modules[0].publicSymbols[0].evidence = [
    newPathPackageEvidence,
    newPathProgramEvidence
  ];
  const newPathValidated = validateConversionProposal(
    newPathProposal,
    newPathDiscovery,
    {
      currentBlueprint: {
        source: blueprintSource,
        contentHash: newPathDiscovery.inventory.programAuthority.blueprintContentHash
      },
      technologyStack: newPathStack
    }
  );
  const newPathPlan = buildConversionPlan({
    context: newPathContext,
    discovery: newPathDiscovery,
    proposal: newPathValidated
  });
  const newPathAction = conversionActions(newPathPlan).find(
    (action) => action.id === `implementation:${programPath}`
  );
  assert.equal(newPathAction.kind, "align-module");
  assert.equal(newPathAction.machineQualityRequired, true);
  assert.equal(newPathAction.machineBindingStatus, "current");
  assert.deepEqual(newPathAction.newlyManagedPaths, [auxiliaryPath]);
  assert.equal(
    newPathAction.alignmentReason,
    "accepted-program-new-managed-source"
  );
  let plannerCalls = 0;
  const planner = async ({ mode, workspaceRoot }) => {
    plannerCalls += 1;
    assert.equal(mode, "CONVERT_PROJECT");
    await writeWorkspace(
      workspaceRoot,
      ".genesis/conversion-proposal.json",
      `${JSON.stringify(newPathProposal, null, 2)}\n`
    );
    return report(mode, "updated", newPathProposal.summary, {
      implementationChanges: []
    });
  };
  const paths = [primaryPath, auxiliaryPath];
  const planned = await convertProject({ paths, projectRoot: root, runner: planner });
  assert.equal(planned.status, "planned");
  assert.equal(planned.semanticProposal.modules[0].programDisposition, "preserve");
  assert.equal(plannerCalls, 1);
  const implementationAction = conversionActions(planned).find(
    (action) => action.id === `implementation:${programPath}`
  );
  assert.equal(implementationAction.kind, "align-module");
  assert.equal(implementationAction.machineQualityRequired, true);
  assert.equal(implementationAction.machineBindingStatus, "modified");
  assert.equal(
    implementationAction.alignmentReason,
    "accepted-program-binding-modified"
  );
  assert.deepEqual(implementationAction.newlyManagedPaths, [auxiliaryPath]);

  let alignmentCalls = 0;
  const alignmentRunner = async ({ mode, prompt, workspaceRoot }) => {
    alignmentCalls += 1;
    assert.equal(mode, "CONVERT_PROJECT");
    const capsule = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    assert.equal(capsule.task, "align-implementation");
    assert.equal(Object.hasOwn(capsule, "blueprint"), false);
    assert.equal(capsule.alignment.machineBindingStatus, "modified");
    assert.deepEqual(capsule.alignment.newlyManagedPaths, [auxiliaryPath]);
    assert.equal(prompt.includes(blueprintSource), false);
    assert.equal(prompt.includes("genesis/blueprint.md"), false);
    await assert.rejects(
      fs.access(path.join(workspaceRoot, "genesis/blueprint.md")),
      (error) => error.code === "ENOENT"
    );
    return report(mode, "unchanged", "Audited the complete accepted Program against the Machine family.", {
      implementationChanges: []
    });
  };
  await assert.rejects(convertProject({
    projectRoot: root,
    runner: alignmentRunner,
    deslopRunner: async ({ prompt, workspaceRoot }) => {
      assert.match(prompt, /genesis\/greeting\.md/u);
      assert.match(prompt, /It places `Hello, ` before `name` and `!` after it/u);
      assert.equal(prompt.includes(blueprintSource), false);
      assert.equal(prompt.includes("genesis/blueprint.md"), false);
      const contextSource = await fs.readFile(
        path.join(workspaceRoot, ".genesis/context.json"),
        "utf8"
      );
      assert.equal(contextSource.includes(blueprintSource), false);
      assert.equal(contextSource.includes("genesis/blueprint.md"), false);
      throw new Error("Simulated required Machine Deslop failure.");
    },
    write: true
  }), /Simulated required Machine Deslop failure/u);
  assert.deepEqual(await fs.readFile(path.join(root, ownershipPath)), beforeOwnershipBytes);

  const concurrentlyChangedBlueprint = alternateLineEndingBytes(
    acceptedBlueprintBytes
  );
  assert.notDeepEqual(concurrentlyChangedBlueprint, acceptedBlueprintBytes);
  let concurrentQualityCalls = 0;
  await assert.rejects(convertProject({
    projectRoot: root,
    resume: true,
    runner: async () => {
      throw new Error("A preserved aligned candidate must resume without another compiler call.");
    },
    deslopRunner: async (request) => {
      concurrentQualityCalls += 1;
      await fs.writeFile(
        path.join(root, "genesis/blueprint.md"),
        concurrentlyChangedBlueprint
      );
      return noChangeDeslopRunner(request);
    },
    write: true
  }), (error) => error.code === "CONCURRENT_PROJECT_CHANGE");
  assert.equal(concurrentQualityCalls, 1);
  assert.deepEqual(await fs.readFile(path.join(root, ownershipPath)), beforeOwnershipBytes);
  assert.deepEqual(
    await fs.readFile(path.join(root, ".genesis/program.json")),
    acceptedReceiptBytes
  );
  const concurrentJournal = await readConversionJournal(await gitContext(root));
  assert.equal(concurrentJournal.active.id, `implementation:${programPath}`);
  assert.equal(
    concurrentJournal.completed.some(({ id }) => id === `implementation:${programPath}`),
    false
  );
  assert.equal(
    concurrentJournal.expectedInputStates.find(
      ({ path: inputPath }) => inputPath === "genesis/blueprint.md"
    ).state.hash,
    planned.inventory.programAuthority.blueprintContentHash
  );
  assert.notEqual(
    (await pathState(path.join(root, "genesis/blueprint.md"))).hash,
    planned.inventory.programAuthority.blueprintContentHash
  );
  await assert.rejects(convertProject({
    projectRoot: root,
    resume: true,
    runner: async () => {
      throw new Error("Concurrent Blueprint drift must block before compiler resume.");
    },
    deslopRunner: async () => {
      throw new Error("Concurrent Blueprint drift must block before quality resume.");
    },
    write: true
  }), (error) => error.code === "CONCURRENT_PROJECT_CHANGE");
  await fs.writeFile(
    path.join(root, "genesis/blueprint.md"),
    acceptedBlueprintBytes
  );

  const converted = await convertProject({
    projectRoot: root,
    resume: true,
    runner: async () => {
      throw new Error("A preserved aligned candidate must resume without another compiler call.");
    },
    deslopRunner: async () => {
      throw new Error("The exact completed quality pass must resume without another Deslop call.");
    },
    write: true
  });
  assert.equal(converted.status, "completed");
  assert.equal(plannerCalls, 1);
  assert.equal(alignmentCalls, 1);
  const implementationResult = converted.results.find(
    (result) => result.id === `implementation:${programPath}`
  );
  assert.equal(implementationResult.quality.status, "completed");
  assert.equal(await fs.readFile(path.join(root, programPath), "utf8"), programSource);
  assert.deepEqual(
    await fs.readFile(path.join(root, "genesis/blueprint.md")),
    acceptedBlueprintBytes
  );
  assert.equal(await fs.readFile(path.join(root, primaryPath), "utf8"), adoptedPrimary);
  assert.equal(await fs.readFile(path.join(root, auxiliaryPath), "utf8"), auxiliarySource);

  const adoptedOwnership = JSON.parse(await fs.readFile(
    path.join(root, ownershipPath),
    "utf8"
  ));
  assert.equal(adoptedOwnership.schemaVersion, 5);
  assert.deepEqual(
    adoptedOwnership.files.map(({ path: filePath, role }) => ({ path: filePath, role })),
    [
      { path: primaryPath, role: "primary" },
      { path: auxiliaryPath, role: "auxiliary" }
    ]
  );
  for (const file of adoptedOwnership.files) {
    const observed = await fileState(root, file.path);
    assert.equal(file.contentHash, observed.hash);
    assert.equal(file.mode, observed.mode);
  }
  assert.equal((await readProgramReceipt(root)).status, "current");
  const checked = await checkProgramTree({
    projectRoot: root,
    requireConverged: true,
    requireRealized: true,
    writeProjections: false
  });
  assert.equal(checked.status, "ok", JSON.stringify(checked.diagnostics));
  assert.equal(checked.update.outcome, "done");
  assert.equal(
    checked.update.layers[2].bindings[0].status,
    "current"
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
  const withoutTestInventoryRecord = {
    ...discovery,
    inventory: { ...discovery.inventory, tests: [] }
  };
  assert.throws(
    () => validateConversionProposal(testOnly, withoutTestInventoryRecord),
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
    blueprint: conversionBlueprint("The application provides its Books service through a registered package boundary."),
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

test("conversion planning uses the project app-server runner without treating its context as a synchronization capsule", async (t) => {
  const root = await sourceOnlyProject(t);
  const connection = new FakeCodexAppServerConnection();
  const published = Promise.withResolvers();
  const packageEvidence = {
    kind: "package-export",
    source: "package.json",
    symbols: ["run"],
    reason: "src/api.js is exposed by its package manifest."
  };
  const proposal = readyProposal();
  proposal.schemaVersion = 4;
  proposal.anchorExpansion = [];
  proposal.unrelatedPaths = [];
  Object.assign(proposal.modules[0], {
    genesisFile: "genesis/api.md",
    environment: "project",
    publicBoundary: "library",
    boundary: "external",
    boundaryEvidence: [packageEvidence]
  });
  proposal.modules[0].publicSymbols[0].evidence = [packageEvidence];
  const pending = convertProject({
    appServer: {
      mode: "shared",
      connect: async () => connection
    },
    onRun: async (run, request) => published.resolve({ request, run }),
    paths: ["src"],
    projectRoot: root
  });
  const { request, run } = await published.promise;
  assert.equal(request.mode, "CONVERT_PROJECT");
  const active = await waitForRunState(run, "active");
  const turnStart = connection.requests.find(({ method }) => method === "turn/start");
  const outputSchema = assertInstalledCodexResponseSchema(turnStart.params.outputSchema);
  assert.deepEqual(
    outputSchema.properties.operations.items.anyOf.map((operation) => (
      operation.properties.operation.const
    )),
    ["write", "delete", "replace"]
  );
  const contextResult = await connection.requestHandler("item/tool/call", {
    threadId: active.threadId,
    turnId: active.turnId,
    tool: "candidate_read",
    arguments: { path: ".genesis/context.json" }
  });
  assert.equal(contextResult.success, true);
  assert.equal(
    JSON.parse(JSON.parse(contextResult.contentItems[0].text).content).task,
    "convert-existing-codebase"
  );
  connection.finish("CONVERT_PROJECT", "completed", [{
    operation: "write",
    path: ".genesis/conversion-proposal.json",
    encoding: "utf8",
    content: `${JSON.stringify(proposal, null, 2)}\n`,
    executable: false
  }]);
  const result = await pending;
  assert.equal(result.status, "planned");
  assert.equal(result.semanticProposal.summary, proposal.summary);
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
    "Keep src/api.js separate from src/helper.js."
  ];
  invalid.modules[0].testMigrations = [];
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
    blueprint: conversionBlueprint("The application provides two public pages that share one visible component capability."),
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

test("conversion rejects project-authored generator grouping prose before model work", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Decided

- Treat CREATE_FIELDS and EDIT_FIELDS as one generator-owned bundle.
`,
    "src/form-fields.js": [
      "export const CREATE_FIELDS = [{ name: 'title' }];",
      "export const EDIT_FIELDS = [{ name: 'title' }, { name: 'author' }];",
      ""
    ].join("\n")
  });
  let runnerCalls = 0;
  await assert.rejects(
    convertProject({
      paths: ["src"],
      projectRoot: root,
      runner: async () => {
        runnerCalls += 1;
        throw new Error("runner must remain unreachable");
      }
    }),
    (error) => (
      error.code === "STACK_COMPACTION_REQUIRED"
      && /explicit compact registered stack ledger/u.test(error.message)
    )
  );
  assert.equal(runnerCalls, 0);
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

test("a directory scope cannot silently omit concurrent changes outside that directory", async (t) => {
  const root = await createGitProject(t, {
    "src/api.js": "export function run(value) { return value; }\n",
    "notes/outside.txt": "original note\n"
  }, {
    exports: "./src/api.js"
  });
  await writeWorkspace(root, "notes/outside.txt", "concurrent unrelated note\n");
  const proposal = {
    schemaVersion: 1,
    status: "ready",
    summary: "Convert the selected API without classifying the concurrent note.",
    modules: [{
      genesisFile: "genesis/src/api.js.md",
      primary: "src/api.js",
      files: [{ source: "src/api.js", target: "src/api.js", role: "primary" }],
      publicSymbols: [{
        name: "run",
        kind: "function",
        reason: "The package boundary exposes the API operation."
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The selected package API is one external boundary."
    }],
    finalArtifacts: [],
    diagnostics: []
  };

  await assert.rejects(
    convertProject({
      paths: ["src"],
      projectRoot: root,
      runner: planner(proposal, [])
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /leaves working-tree changes unclassified/u.test(error.message)
      && error.details.unclassifiedChanges.includes("notes/outside.txt")
    )
  );
});

test("reviewed conversion moves a helper privately, migrates tests, verifies, and converges", async (t) => {
  const root = await sourceOnlyProject(t);
  assert.deepEqual(
    (await readTechnologyStack(root)).commands
      .filter(({ kind }) => kind === "verify")
      .map(({ label }) => label),
    ["tests"]
  );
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
      },
      {
        kind: "public-contracts",
        argv: undefined,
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
    ownership.files.map(({ path: filePath, role }) => ({
      path: filePath,
      role
    })),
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
    )).files.map(({ path: filePath, role }) => ({
      path: filePath,
      role
    })),
    [
      { path: "src/api.js", role: "primary" },
      { path: "src/helper.js", role: "auxiliary" }
    ]
  );
});

test("a first binding runs Machine Deslop even when alignment changes only a test", async (t) => {
  const root = await sourceOnlyProject(t);
  const proposal = fixedAuxiliaryProposal();
  proposal.modules[0].testMigrations = [{
    path: "test/api.test.js",
    reason: "Verify the accepted result through run() instead of the private helper."
  }];
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, { implementationChanges: [] });
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    if (context.task === "draft-program") {
      await writeWorkspace(workspaceRoot, "genesis/src/api.js.md", apiProgram());
      return report(mode, "updated", "Drafted the reviewed API Program.");
    }
    assert.equal(context.task, "align-implementation");
    await writeWorkspace(workspaceRoot, "test/api.test.js", [
      "import assert from 'node:assert/strict';",
      "import { run } from '../src/api.js';",
      "assert.equal(run(2), 4);",
      ""
    ].join("\n"));
    return report(mode, "updated", "Migrated only the reviewed test.");
  };

  await convertProject({ paths: ["src"], projectRoot: root, runner });
  let deslopCalls = 0;
  const converted = await convertProjectPublic({
    deslopRunner: async (request) => {
      deslopCalls += 1;
      return noChangeDeslopRunner(request);
    },
    paths: ["src"],
    projectRoot: root,
    runner,
    write: true
  });

  assert.equal(converted.status, "completed");
  assert.equal(deslopCalls, 1);
  assert.equal(
    converted.results.find(({ kind }) => kind === "align-module")?.quality?.status,
    "completed"
  );
});

test("a first binding runs Machine Deslop for a byte-identical auxiliary relocation", async (t) => {
  const root = await sourceOnlyProject(t);
  await writeWorkspace(root, "src/api.js", [
    "import { helper } from './api/helper.js';",
    "export function run(value) { return helper(value); }",
    ""
  ].join("\n"));
  await writeWorkspace(root, "test/api.test.js", [
    "import assert from 'node:assert/strict';",
    "import { run } from '../src/api.js';",
    "assert.equal(run(2), 4);",
    ""
  ].join("\n"));
  await git(root, ["add", "src/api.js", "test/api.test.js"]);
  await git(root, [
    "-c", "user.name=Genesis Oracle",
    "-c", "user.email=oracle@local",
    "commit", "--quiet", "-m", "Prewire reviewed helper relocation"
  ]);
  const proposal = readyProposal();
  proposal.modules[0].testMigrations = [];
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(workspaceRoot, proposal);
      return report(mode, "updated", proposal.summary, { implementationChanges: [] });
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    if (context.task === "draft-program") {
      await writeWorkspace(workspaceRoot, "genesis/src/api.js.md", apiProgram());
      return report(mode, "updated", "Drafted the reviewed API Program.");
    }
    assert.equal(context.task, "align-implementation");
    const helper = await fs.readFile(path.join(workspaceRoot, "src/helper.js"));
    await writeWorkspace(workspaceRoot, "src/api/helper.js", helper);
    await fs.rm(path.join(workspaceRoot, "src/helper.js"));
    return report(mode, "updated", "Relocated the reviewed helper without editing it.");
  };

  await convertProject({ paths: ["src"], projectRoot: root, runner });
  let deslopCalls = 0;
  const converted = await convertProjectPublic({
    deslopRunner: async (request) => {
      deslopCalls += 1;
      return noChangeDeslopRunner(request);
    },
    paths: ["src"],
    projectRoot: root,
    runner,
    write: true
  });

  assert.equal(converted.status, "completed");
  assert.equal(deslopCalls, 1);
  assert.equal(
    converted.results.find(({ kind }) => kind === "align-module")?.quality?.status,
    "completed"
  );
  assert.equal(
    await fs.readFile(path.join(root, "src/api/helper.js"), "utf8"),
    "export function helper(value) { return value * 2; }\n"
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
  assert.deepEqual(outer.files.map(({ path: filePath, role }) => ({
    path: filePath,
    role
  })), [{ path: "src/api.js", role: "primary" }]);
  assert.deepEqual(nested.files.map(({ path: filePath, role }) => ({
    path: filePath,
    role
  })), [{ path: "src/api/index.js", role: "primary" }]);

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
    "NO_CHANGE"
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

test("conversion ignores a throwing quality observer after adopting a Program command", async (t) => {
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
  let deslopCalls = 0;
  const deslopRunner = async (request) => {
    deslopCalls += 1;
    assert.deepEqual(request.writePaths, ["bin/tool.js"]);
    return noChangeDeslopRunner(request);
  };
  let completionAttempts = 0;

  await convertProject({ projectRoot: root, runner, deslopRunner });
  const converted = await convertProject({
    onEvent: async (event) => {
      if (event.code === "MACHINE_DESLOP_COMPLETED") {
        completionAttempts += 1;
        throw new Error("simulated conversion observer failure");
      }
    },
    projectRoot: root,
    runner,
    deslopRunner,
    write: true
  });

  assert.equal(converted.status, "completed");
  assert.equal(completionAttempts, 1);
  assert.equal(deslopCalls, 1);
  assert.equal(
    await fs.readFile(path.join(root, "bin/tool.js"), "utf8"),
    "#!/usr/bin/env node\nconsole.log(\"tool\");\n"
  );
  assert.notEqual((await fs.stat(path.join(root, "bin/tool.js"))).mode & 0o111, 0);
});

test("command adoption resumes its exact completed quality pass without repeating it", async (t) => {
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
      files: [{ source: "bin/tool.js", target: "bin/tool.js", role: "primary" }],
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
  await convertProject({
    projectRoot: root,
    runner: planner(proposal, [])
  });
  const indexUrl = pathToFileURL(path.resolve("src/index.js")).href;
  const helpersUrl = pathToFileURL(path.resolve("test/oracle-helpers.js")).href;
  const completion = await runConversionHarness(`
import { convertProject } from ${JSON.stringify(indexUrl)};
import {
  COMMAND_PROGRAM,
  noChangeDeslopRunner,
  report,
  writeWorkspace
} from ${JSON.stringify(helpersUrl)};
await convertProject({
  projectRoot: ${JSON.stringify(root)},
  write: true,
  runner: async ({ mode, workspaceRoot }) => {
    await writeWorkspace(
      workspaceRoot,
      "genesis/bin/tool.js.md",
      COMMAND_PROGRAM.replaceAll("Example", "Tool").replaceAll("example", "tool")
    );
    return report(mode, "updated", "Drafted the tool command.");
  },
  deslopRunner: noChangeDeslopRunner,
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
  const journal = JSON.parse(await fs.readFile(
    path.join(gitDirectory, "genesis/convert/journal.json"),
    "utf8"
  ));
  assert.equal(journal.active.kind, "adopt-module");
  assert.equal(journal.active.preparedWrites, null);
  assert.equal(journal.active.quality.status, "completed");
  assert.equal(journal.active.candidate !== null, true);

  let compilerCalls = 0;
  let deslopCalls = 0;
  const resumed = await convertProjectPublic({
    projectRoot: root,
    resume: true,
    runner: async () => {
      compilerCalls += 1;
      throw new Error("Exact command adoption resume invoked the model.");
    },
    deslopRunner: async () => {
      deslopCalls += 1;
      throw new Error("Exact command adoption resume repeated Machine Deslop.");
    }
  });
  assert.equal(resumed.status, "completed");
  assert.equal(compilerCalls, 0);
  assert.equal(deslopCalls, 0);
  assert.equal(
    await fs.readFile(path.join(root, "bin/tool.js"), "utf8"),
    "#!/usr/bin/env node\nconsole.log(\"tool\");\n"
  );
});

test("mode-only command adoption proves its first binding through Machine Deslop", async (t) => {
  const source = "#!/usr/bin/env node\nconsole.log(\"tool\");\n";
  const root = await createGitProject(t, {
    "bin/tool.js": source
  }, {
    bin: { tool: "./bin/tool.js" }
  });
  const commandPath = path.join(root, "bin/tool.js");
  assert.equal((await fs.stat(commandPath)).mode & 0o111, 0);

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
  let deslopCalls = 0;
  const deslopRunner = async (request) => {
    deslopCalls += 1;
    return noChangeDeslopRunner(request);
  };

  await convertProject({ projectRoot: root, runner, deslopRunner });
  const converted = await convertProject({
    projectRoot: root,
    runner,
    deslopRunner,
    write: true
  });

  assert.equal(converted.status, "completed");
  assert.equal(deslopCalls, 1);
  assert.equal(await fs.readFile(commandPath, "utf8"), source);
  assert.notEqual((await fs.stat(commandPath)).mode & 0o111, 0);
  const ownership = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/ownership/bin/tool.js.md.json"),
    "utf8"
  ));
  assert.equal(ownership.schemaVersion, 5);
  const resultQuality = converted.results.find(
    ({ id }) => id === "implementation:genesis/bin/tool.js.md"
  ).quality;
  assert.equal(resultQuality.status, "completed");
  assert.equal(ownership.qualityPolicyHash, resultQuality.policyHash);
  assert.deepEqual(ownership.publicSurfaces, [{
    kind: "command",
    identity: "tool",
    provideIds: ["@/bin/tool.js.md#tool"]
  }]);
  const gitDirectory = (await git(root, [
    "rev-parse",
    "--path-format=absolute",
    "--git-dir"
  ])).trim();
  const journal = JSON.parse(await fs.readFile(
    path.join(gitDirectory, "genesis/convert/journal.json"),
    "utf8"
  ));
  assert.deepEqual(
    journal.completed.find(
      ({ id }) => id === "implementation:genesis/bin/tool.js.md"
    ).quality,
    resultQuality
  );
  assert.equal(
    ownership.files.find(({ role }) => role === "primary").mode,
    0o100755
  );
});

test("a new module receives established providers but final closure rejects their legacy surface ledger", async (t) => {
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
  await assert.rejects(
    convertProject({
      paths: ["src"],
      projectRoot: root,
      runner,
      write: true
    }),
    (error) => (
      error.code === "CONVERSION_PUBLIC_SURFACE_LEDGER_INVALID"
      && error.details.programPath === "genesis/src/existing.js.md"
    )
  );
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
  let releaseConcurrentDrafts;
  const concurrentDrafts = new Promise((resolve) => {
    releaseConcurrentDrafts = resolve;
  });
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
    if (active === 2) releaseConcurrentDrafts();
    let concurrencyTimeout;
    try {
      await Promise.race([
        concurrentDrafts,
        new Promise((_, reject) => {
          concurrencyTimeout = setTimeout(() => {
            reject(new Error("Program drafts did not enter the runner concurrently."));
          }, 5000);
        })
      ]);
    } finally {
      clearTimeout(concurrencyTimeout);
    }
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
    "implementation:genesis/src/beta.js.md",
    "program:authority"
  ]);
});

test("verification-failure resume accepts a structurally reconciled repair once stack Verify passes", async (t) => {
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
  assert.equal(synchronized.mode, "MACHINE_ASSESSMENT");
  assert.equal(synchronized.detectedMode, "IMPLEMENTATION_TO_PROGRAM");
  assert.equal(synchronized.status, "unchanged");
  assert.equal(synchronized.checkpointed, true);

  const resumed = await convertProject({
    projectRoot: root,
    resume: true,
    runner
  });
  assert.equal(resumed.status, "completed");
  await assert.rejects(
    fs.stat(path.join(root, "verification-side-effect.txt")),
    /ENOENT/u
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
  assert.equal(journal.schemaVersion, 4);
  assert.equal(journal.status, "completed");
  assert.deepEqual(resumed.journal.completed, [
    "program:genesis/src/api.js.md",
    "program:link",
    "implementation:genesis/src/api.js.md",
    "program:authority"
  ]);
});

test("resume fails closed when a legacy journal discarded installed Machine quality evidence", async (t) => {
  const root = await sourceOnlyProject(t);
  const runner = convertingRunner([]);
  const plan = await convertProject({ paths: ["src"], projectRoot: root, runner });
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
    expectedInputHash: plan.inputHash,
    expectedInputStates: plan.inputStates,
    completed: [{
      id: "implementation:genesis/src/api.js.md",
      kind: "align-module",
      changedPaths: ["src/api.js"]
    }],
    active: null,
    verificationFailure: null
  }, null, 2)}\n`);

  await assert.rejects(
    convertProject({ projectRoot: root, resume: true, runner }),
    (error) => (
      error.code === "CONVERSION_JOURNAL_UPGRADE_UNSAFE"
      && error.details.completedActions.includes(
        "implementation:genesis/src/api.js.md"
      )
    )
  );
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
  const installedIndex = converted.results.findIndex(
    ({ kind }) => kind === "align-module"
  );
  const installed = converted.results[installedIndex];
  assert.equal(installed.quality.status, "completed");
  await fs.rm(path.join(root, "genesis/blueprint.md"), { force: true });
  await fs.rm(path.join(root, ".genesis/program.json"), { force: true });
  const absent = { exists: false, hash: null, mode: null };
  const initialStates = new Map(
    plan.inputStates.map((entry) => [entry.path, entry.state])
  );
  const preparedWrites = [];
  for (const file of installed.changedPaths) {
    preparedWrites.push({
      path: file,
      before: initialStates.get(file) || absent,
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
  const interruptedJournal = {
    schemaVersion: 4,
    planId: plan.planId,
    status: "running",
    phase: "implementation-aligning",
    expectedInputHash: currentDiscovery.inputHash,
    completed: converted.results.slice(0, installedIndex).map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      changedPaths: entry.changedPaths,
      quality: entry.quality ?? null
    })),
    active: {
      id: installed.id,
      kind: installed.kind,
      inputHash: currentDiscovery.inputHash,
      inputStates: currentDiscovery.inputStates,
      preparedWrites,
      candidate: null,
      quality: installed.quality
    }
  };
  const writeInterruptedJournal = (quality) => fs.writeFile(
    journalPath,
    `${JSON.stringify({
      ...interruptedJournal,
      active: { ...interruptedJournal.active, quality }
    }, null, 2)}\n`
  );
  await writeInterruptedJournal(null);
  await assert.rejects(
    convertProject({ projectRoot: root, resume: true, runner }),
    (error) => (
      error.code === "CONVERSION_JOURNAL_INVALID"
      && /lacks (?:its )?required Machine Deslop evidence/u.test(error.message)
    )
  );
  await writeInterruptedJournal({
    schemaVersion: 1,
    status: "not-applicable",
    reason: "no-program-owned-source",
    runId: installed.quality.runId,
    policyHash: null,
    beforeIdentity: installed.quality.afterIdentity,
    afterIdentity: installed.quality.afterIdentity,
    inspectedFiles: [],
    changedFiles: [],
    findings: [],
    summary: "No Program-owned Machine source required a Deslop pass."
  });
  await assert.rejects(
    convertProject({ projectRoot: root, resume: true, runner }),
    (error) => (
      error.code === "CONVERSION_JOURNAL_INVALID"
      && /lacks (?:its )?required Machine Deslop evidence/u.test(error.message)
    )
  );
  await writeInterruptedJournal(installed.quality);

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
  assert.deepEqual(
    resumed.results.find(({ id }) => id === installed.id).quality,
    installed.quality
  );
  const recoveredJournal = JSON.parse(await fs.readFile(journalPath, "utf8"));
  assert.deepEqual(
    recoveredJournal.completed.find(({ id }) => id === installed.id).quality,
    installed.quality
  );
  assert.equal(
    events.some((event) => event.code === "CONVERSION_ACTION_RECOVERED"),
    true
  );
});

test("resume reuses a completed pre-install alignment quality pass after an abrupt exit", async (t) => {
  const root = await sourceOnlyProject(t);
  await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner: convertingRunner([])
  });
  const indexUrl = pathToFileURL(path.resolve("src/index.js")).href;
  const helpersUrl = pathToFileURL(path.resolve("test/oracle-helpers.js")).href;
  const completion = await runConversionHarness(`
import fs from "node:fs/promises";
import path from "node:path";
import { convertProject } from ${JSON.stringify(indexUrl)};
import { noChangeDeslopRunner, report, writeWorkspace } from ${JSON.stringify(helpersUrl)};
const projectRoot = ${JSON.stringify(root)};
const program = ${JSON.stringify(apiProgram())};
await convertProject({
  projectRoot,
  write: true,
  runner: async ({ mode, workspaceRoot }) => {
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    if (context.task === "draft-program") {
      await writeWorkspace(workspaceRoot, "genesis/src/api.js.md", program);
      return report(mode, "updated", "Drafted the reviewed API Program.");
    }
    const helper = await fs.readFile(path.join(workspaceRoot, "src/helper.js"), "utf8");
    await writeWorkspace(workspaceRoot, "src/api/helper.js", helper);
    await fs.rm(path.join(workspaceRoot, "src/helper.js"));
    await writeWorkspace(workspaceRoot, "src/api.js", [
      "import { helper } from './api/helper.js';",
      "export function run(value) { return helper(value); }",
      ""
    ].join("\\n"));
    await writeWorkspace(workspaceRoot, "test/api.test.js", [
      "import assert from 'node:assert/strict';",
      "import { run } from '../src/api.js';",
      "assert.equal(run(2), 4);",
      ""
    ].join("\\n"));
    return report(mode, "updated", "Aligned the reviewed API implementation.");
  },
  deslopRunner: noChangeDeslopRunner,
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
  const journalPath = path.join(gitDirectory, "genesis/convert/journal.json");
  const interrupted = JSON.parse(await fs.readFile(journalPath, "utf8"));
  assert.equal(interrupted.active.kind, "align-module");
  assert.equal(interrupted.active.preparedWrites, null);
  assert.equal(interrupted.active.quality.status, "completed");
  assert.equal(
    interrupted.active.qualityCandidateIdentity,
    interrupted.active.quality.afterIdentity
  );

  let compilerCalls = 0;
  let deslopCalls = 0;
  const candidateSource = path.join(
    interrupted.active.candidate.directory,
    "workspace/src/api.js"
  );
  const exactCandidateSource = await fs.readFile(candidateSource);
  await fs.writeFile(candidateSource, "export const tampered = true;\n");
  await assert.rejects(
    convertProjectPublic({
      projectRoot: root,
      resume: true,
      runner: async () => {
        compilerCalls += 1;
        throw new Error("Tampered quality resume invoked the conversion model.");
      },
      deslopRunner: async () => {
        deslopCalls += 1;
        throw new Error("Tampered quality resume repeated Machine Deslop.");
      }
    }),
    (error) => error.code === "CONVERSION_CANDIDATE_QUALITY_CHANGED"
  );
  assert.equal(compilerCalls, 0);
  assert.equal(deslopCalls, 0);
  await fs.writeFile(candidateSource, exactCandidateSource);

  const resumed = await convertProjectPublic({
    projectRoot: root,
    resume: true,
    runner: async () => {
      compilerCalls += 1;
      throw new Error("Exact quality resume invoked the conversion model.");
    },
    deslopRunner: async () => {
      deslopCalls += 1;
      throw new Error("Exact quality resume repeated Machine Deslop.");
    }
  });
  assert.equal(resumed.status, "completed");
  assert.equal(compilerCalls, 0);
  assert.equal(deslopCalls, 0);
  assert.deepEqual(
    resumed.results.find(({ kind }) => kind === "align-module").quality,
    interrupted.active.quality
  );
});

test("conversion journal rejects unbounded persisted Machine quality evidence", async (t) => {
  const root = await sourceOnlyProject(t);
  const runner = convertingRunner([]);
  await convertProject({ paths: ["src"], projectRoot: root, runner });
  await convertProject({ paths: ["src"], projectRoot: root, runner, write: true });
  const gitDirectory = (await git(root, [
    "rev-parse",
    "--path-format=absolute",
    "--git-dir"
  ])).trim();
  const journalPath = path.join(gitDirectory, "genesis/convert/journal.json");
  const journal = JSON.parse(await fs.readFile(journalPath, "utf8"));
  const evidence = journal.completed.find(({ quality }) => quality !== null);
  evidence.quality.summary = "x".repeat(4097);
  await fs.writeFile(journalPath, `${JSON.stringify(journal, null, 2)}\n`);

  await assert.rejects(
    convertProject({ projectRoot: root, resume: true, runner }),
    (error) => error.code === "CONVERSION_JOURNAL_INVALID"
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

test("a partial Genesis pair requires Machine quality before deterministic first binding", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, {
    exports: "./src/greet.js"
  });
  let calls = 0;
  const authorityProposal = {
    schemaVersion: 4,
    status: "ready",
    summary: "Accept the existing greeting capability as the complete application.",
    blueprint: conversionBlueprint("The application greets a named person with the accepted public greeting."),
    modules: [],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
    diagnostics: []
  };
  const plannerOnly = async ({ mode, prompt, workspaceRoot }) => {
    calls += 1;
    assert.equal(mode, "CONVERT_PROJECT");
    assert.match(prompt, /complete current application Blueprint/u);
    await writeConversionProposal(workspaceRoot, authorityProposal);
    return report(mode, "updated", authorityProposal.summary, {
      implementationChanges: []
    });
  };
  const plan = await convertProject({ projectRoot: root, runner: plannerOnly });
  assert.equal(plan.status, "planned");
  assert.deepEqual(plan.deterministicActions.map((entry) => entry.kind), [
    "create-ownership",
    "refresh-projection"
  ]);
  const firstBindingAction = conversionActions(plan).find(
    (action) => action.id === "existing:genesis/src/greet.js.md"
  );
  assert.equal(firstBindingAction.kind, "repair-metadata");
  assert.equal(firstBindingAction.machineQualityRequired, true);
  assert.equal(calls, 1);

  let deslopCalls = 0;
  const converted = await convertProject({
    projectRoot: root,
    runner: plannerOnly,
    deslopRunner: async (request) => {
      deslopCalls += 1;
      assert.match(request.prompt, /genesis\/src\/greet\.js\.md/u);
      assert.equal(request.prompt.includes("genesis/blueprint.md"), false);
      return noChangeDeslopRunner(request);
    },
    write: true
  });
  assert.equal(converted.status, "completed");
  assert.equal(calls, 1);
  assert.equal(deslopCalls, 1);
  assert.equal(
    converted.results.find(
      (result) => result.id === "existing:genesis/src/greet.js.md"
    ).quality.status,
    "completed"
  );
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
  assert.equal(
    await fs.readFile(path.join(root, "genesis/blueprint.md"), "utf8"),
    authorityProposal.blueprint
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
  const authorityProposal = {
    schemaVersion: 4,
    status: "ready",
    summary: "Accept the greeting capability as the complete application.",
    blueprint: conversionBlueprint("The application greets a named person with the accepted public greeting."),
    modules: [],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
    diagnostics: []
  };
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    calls.push(mode);
    if (mode === "CONVERT_PROJECT") {
      assert.match(prompt, /complete current application Blueprint/u);
      await writeConversionProposal(workspaceRoot, authorityProposal);
      return report(mode, "updated", authorityProposal.summary, {
        implementationChanges: []
      });
    }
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
  assert.deepEqual(calls, ["CONVERT_PROJECT"]);

  const converted = await convertProject({
    projectRoot: root,
    runner,
    write: true
  });
  assert.equal(converted.status, "completed");
  assert.deepEqual(calls, ["CONVERT_PROJECT", "CREATE_IMPLEMENTATION"]);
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

test("conversion resumes sync-backed creation from its completed quality checkpoint", async (t) => {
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
  const authorityProposal = {
    schemaVersion: 4,
    status: "ready",
    summary: "Accept the greeting capability as the complete application.",
    blueprint: conversionBlueprint("The application greets a named person with the accepted public greeting."),
    modules: [],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
    diagnostics: []
  };
  await convertProject({
    projectRoot: root,
    runner: planner(authorityProposal, [])
  });
  const indexUrl = pathToFileURL(path.resolve("src/index.js")).href;
  const helpersUrl = pathToFileURL(path.resolve("test/oracle-helpers.js")).href;
  const completion = await runConversionHarness(`
import { convertProject } from ${JSON.stringify(indexUrl)};
import { noChangeDeslopRunner, report, writeWorkspace } from ${JSON.stringify(helpersUrl)};
await convertProject({
  projectRoot: ${JSON.stringify(root)},
  write: true,
  runner: async ({ mode, workspaceRoot }) => {
    await writeWorkspace(
      workspaceRoot,
      "src/greet.js",
      "export function greet(name) { return 'Hello, ' + name + '!'; }\\n"
    );
    return report(mode, "updated", "Created the missing implementation.");
  },
  deslopRunner: noChangeDeslopRunner,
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
  const journal = JSON.parse(await fs.readFile(
    path.join(gitDirectory, "genesis/convert/journal.json"),
    "utf8"
  ));
  assert.equal(journal.active.kind, "create-implementation");
  assert.equal(journal.active.candidate, null);
  assert.equal(journal.active.preparedWrites, null);
  assert.equal(journal.active.quality.status, "completed");
  await fs.rm(path.join(gitDirectory, "genesis/locks"), {
    recursive: true,
    force: true
  });

  let compilerCalls = 0;
  let deslopCalls = 0;
  const resumed = await convertProjectPublic({
    projectRoot: root,
    resume: true,
    runner: async () => {
      compilerCalls += 1;
      throw new Error("Exact sync-backed resume invoked the compiler model.");
    },
    deslopRunner: async () => {
      deslopCalls += 1;
      throw new Error("Exact sync-backed resume repeated Machine Deslop.");
    }
  });
  assert.equal(resumed.status, "completed");
  assert.equal(compilerCalls, 0);
  assert.equal(deslopCalls, 0);
  assert.equal(
    await fs.readFile(path.join(root, "src/greet.js"), "utf8"),
    "export function greet(name) { return 'Hello, ' + name + '!'; }\n"
  );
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

test("conversion blocks an unknown-source project that cannot form a Program", async (t) => {
  const nativeSource = "int retained_native(void) { return 42; }\n";
  const root = await createGitProject(t, {
    "native/retained.c": nativeSource
  });
  const proposal = {
    schemaVersion: 2,
    status: "blocked",
    summary: "No supported Program boundary can be recovered from the native source.",
    modules: [],
    finalArtifacts: [{
      path: "native/retained.c",
      reason: "The unbound source is retained; conversion does not reinterpret its language."
    }],
    diagnostics: [
      "A Blueprint cannot be accepted without at least one complete Program boundary."
    ]
  };
  const calls = [];
  const runner = planner(proposal, calls);

  const planned = await convertProject({ projectRoot: root, runner });
  assert.equal(planned.status, "blocked");
  await assert.rejects(
    convertProject({
      projectRoot: root,
      runner,
      write: true
    }),
    (error) => error.code === "CONVERSION_PLAN_BLOCKED"
  );
  assert.equal(
    await fs.readFile(path.join(root, "native/retained.c"), "utf8"),
    nativeSource
  );
  await assert.rejects(
    fs.access(path.join(root, ".genesis/final-artifacts.json")),
    /ENOENT/u
  );
});

test("a sparse implementation anchor adopts its generator-authored Program family without touching unrelated work", async (t) => {
  const catalogHint = "JSKIT generated the catalogue feature family and records/catalog.lock is related retained evidence.";
  const root = await createGitProject(t, {
    "genesis/stack.md": `${STACK_SOURCE}
## Commands

### Project

- Verify \`catalog\`: \`node\` \`test/catalog.test.js\`
`,
    "genesis/retired.md": GREETING_PROGRAM,
    "TODO_retired.md": "Retire this completed planning note.\n",
    "notes/unrelated.txt": "original note\n"
  });
  await fs.rm(path.join(root, "genesis/retired.md"));
  await fs.rm(path.join(root, "TODO_retired.md"));
  const program = `# Catalogue search

Finds catalogue entries whose names contain supplied text.

## Boundary

\`library\`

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
  await writeWorkspace(root, "records/catalog.lock", "catalog generator revision 1\n");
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
    blueprint: conversionBlueprint("The application provides the complete generated catalogue capability."),
    modules: [{
      genesisFile: "genesis/packages/catalog/index.js.md",
      primary: "packages/catalog/index.js",
      environment: "project",
      publicBoundary: "library",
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
      },
      {
        path: "records/catalog.lock",
        anchor: "packages/catalog/index.js",
        disposition: "retained-evidence",
        evidence: [{
          kind: "compilation-hint",
          source: "hint:1",
          reason: "The caller exactly named this changed non-source asset as related retained evidence."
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
    const context = conversionPlannerContext(prompt);
    assert.deepEqual(context.fileAnchors, ["packages/catalog/index.js"]);
    assert.equal(Array.isArray(context.workingTreeChanges), true);
    assert.deepEqual(
      context.workingTreeChanges.filter((entry) => entry.status === "deleted"),
      [{ path: "TODO_retired.md", status: "deleted" }, {
        path: "genesis/retired.md",
        status: "deleted"
      }]
    );
    assert.deepEqual(
      context.controllerAccountedChanges.filter(
        (entry) => entry.reason === "deleted-absence"
      ),
      [{
        path: "TODO_retired.md",
        status: "deleted",
        reason: "deleted-absence"
      }, {
        path: "genesis/retired.md",
        status: "deleted",
        reason: "deleted-absence"
      }]
    );
    assert.deepEqual(
      context.compilationHints,
      [catalogHint]
    );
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
    compilationHints: [catalogHint],
    projectRoot: root,
    runner
  });
  assert.equal(planned.status, "planned");
  assert.deepEqual(planned.fileAnchors, ["packages/catalog/index.js"]);
  assert.equal(planned.semanticProposal.modules[0].programDisposition, "preserve");
  assert.equal(planned.anchorExpansion.length, 9);
  assert.deepEqual(planned.unrelatedChangedPaths, proposal.unrelatedPaths);
  assert.equal(
    planned.anchorExpansion.some((entry) => entry.path.endsWith("retired.md")),
    false
  );
  assert.equal(
    planned.unrelatedChangedPaths.some((entry) => entry.path.endsWith("retired.md")),
    false
  );
  assert.equal(plannerCalls.length, 1);

  const validationContext = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: ["packages/catalog/index.js"],
    gitContext: validationContext,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path)
  });
  const hintOnlyOwnedImplementation = structuredClone(proposal);
  hintOnlyOwnedImplementation.anchorExpansion.find(
    (entry) => entry.path === "packages/catalog/normalize.js"
  ).evidence = [{
    kind: "compilation-hint",
    source: "hint:1",
    reason: "A caller hint alone cannot grant Machine ownership."
  }];
  assert.throws(
    () => validateConversionProposal(
      hintOnlyOwnedImplementation,
      discovery,
      { compilationHints: [catalogHint], technologyStack }
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /cannot grant adoption or write authority/u.test(error.message)
      && error.details.disposition === "owned-implementation"
    )
  );

  const hintOnlyTestMigration = structuredClone(proposal);
  hintOnlyTestMigration.modules[0].testMigrations = [{
    path: "test/catalog.test.js",
    reason: "Migrate the exact direct catalogue consumer."
  }];
  const testExpansion = hintOnlyTestMigration.anchorExpansion.find(
    (entry) => entry.path === "test/catalog.test.js"
  );
  testExpansion.disposition = "test-migration";
  testExpansion.evidence = [{
    kind: "compilation-hint",
    source: "hint:1",
    reason: "A caller hint alone cannot grant a test write."
  }];
  assert.throws(
    () => validateConversionProposal(
      hintOnlyTestMigration,
      discovery,
      { compilationHints: [catalogHint], technologyStack }
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /cannot grant adoption or write authority/u.test(error.message)
      && error.details.disposition === "test-migration"
    )
  );

  const selectedAssetDiscovery = structuredClone(discovery);
  selectedAssetDiscovery.scopes.push({ path: "records", directory: true });
  assert.throws(
    () => validateConversionProposal(
      proposal,
      selectedAssetDiscovery,
      { compilationHints: [catalogHint], technologyStack }
    ),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /cannot grant adoption or write authority/u.test(error.message)
      && error.details.path === "records/catalog.lock"
    )
  );
  const changedContract = structuredClone(proposal);
  changedContract.modules[0].publicSymbols[0].name = "findCatalog";
  assert.throws(
    () => validateConversionProposal(changedContract, discovery, {
      compilationHints: [catalogHint],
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
      compilationHints: [catalogHint],
      technologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /leaves working-tree changes unclassified/u.test(error.message)
    )
  );
  const legacyUnclassifiedDirtyPaths = structuredClone(proposal);
  legacyUnclassifiedDirtyPaths.schemaVersion = 2;
  legacyUnclassifiedDirtyPaths.modules[0].files = [
    legacyUnclassifiedDirtyPaths.modules[0].files[0]
  ];
  legacyUnclassifiedDirtyPaths.finalArtifacts = [];
  delete legacyUnclassifiedDirtyPaths.anchorExpansion;
  delete legacyUnclassifiedDirtyPaths.unrelatedPaths;
  delete legacyUnclassifiedDirtyPaths.packageBoundaryChanges;
  for (const module of legacyUnclassifiedDirtyPaths.modules) {
    delete module.publicSurfaces;
  }
  assert.throws(
    () => validateConversionProposal(legacyUnclassifiedDirtyPaths, discovery, {
      compilationHints: [catalogHint],
      technologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /leaves working-tree changes unclassified/u.test(error.message)
    )
  );
  const deletedAsUnrelated = structuredClone(proposal);
  deletedAsUnrelated.unrelatedPaths.push({
    path: "TODO_retired.md",
    reason: "A deleted planning note cannot be represented as retained work."
  });
  assert.throws(
    () => validateConversionProposal(deletedAsUnrelated, discovery, {
      compilationHints: [catalogHint],
      technologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /cannot be classified as unrelated/u.test(error.message)
    )
  );
  const tamperedControllerAccounting = structuredClone(discovery);
  tamperedControllerAccounting.controllerAccountedChanges =
    tamperedControllerAccounting.controllerAccountedChanges.filter(
      (entry) => entry.path !== "genesis/retired.md"
    );
  assert.throws(
    () => validateConversionProposal(proposal, tamperedControllerAccounting, {
      compilationHints: [catalogHint],
      technologyStack
    }),
    (error) => (
      error.code === "CONVERSION_PROPOSAL_INVALID"
      && /do not match deterministic authority and absence facts/u.test(error.message)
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
      compilationHints: [catalogHint],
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
      compilationHints: [catalogHint],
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
      compilationHints: [catalogHint],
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
  const realization = await inspectBinding({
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
