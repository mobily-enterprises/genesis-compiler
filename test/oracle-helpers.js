import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { installedAssetPath } from "../src/index/assets.js";
import { readBlueprint } from "../src/index/blueprint.js";
import { readProgramGraph } from "../src/index/graph.js";
import {
  buildProgramReceipt,
  PROGRAM_RECEIPT_PATH,
} from "../src/index/program-receipt.js";
import { loadSemanticDefaultCatalog } from "../src/index/semantic-default-catalog.js";

const executeFile = promisify(execFile);

const GREETING_PROGRAM = `# Greeting

Produces a personalized greeting.

## Uses

- Nothing outside this file.

## Provides

### \`greet()\`

#### Parameters

* \`name\`: the recipient name as text

#### What it does

It places \`Hello, \` before \`name\` and \`!\` after it.

#### Returns

The resulting greeting as text.
`;

const COMMAND_PROGRAM = `# Example command

## Uses

- Nothing outside this file.

## Provides

### \`example\`

#### Parameters

No parameters.

#### What it does

It completes successfully without producing output.

#### Returns

No direct value; the process status is zero.
`;

const STACK_SOURCE = `# Stack

## Components

- \`nodejs\` from \`builtin:nodejs\` at \`sha256:f325722f2c8cc87a4afe378cd1e43e08abfedbe338808863b14731db00f9d109\`
`;

async function writeFiles(root, files) {
  for (const [relativePath, source] of Object.entries(files)) {
    const absolutePath = path.join(root, ...relativePath.split("/"));
    await fs.mkdir(path.dirname(absolutePath), { recursive: true });
    await fs.writeFile(absolutePath, source, "utf8");
  }
}

async function git(root, args) {
  const result = await executeFile("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024
  });
  return result.stdout;
}

async function createGitProject(t, files = {}, packageManifest = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "genesis-v2-oracle-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await writeFiles(root, {
    ...(packageManifest === null ? {} : {
      "package.json": `${JSON.stringify({
        name: "genesis-oracle-fixture",
        private: true,
        type: "module",
        ...packageManifest
      }, null, 2)}\n`
    }),
    "genesis/stack.md": STACK_SOURCE,
    ...files
  });
  await git(root, ["init", "--quiet"]);
  await git(root, ["add", "--all"]);
  await git(root, [
    "-c", "user.name=Genesis Oracle",
    "-c", "user.email=oracle@local",
    "commit", "--quiet", "-m", "fixture"
  ]);
  return root;
}

async function writeFixtureProgramReceipt(root, description, { lineEnding = "\n" } = {}) {
  const blueprintSource = `# Blueprint\n\n${description}\n`.replaceAll(
    "\n",
    lineEnding
  );
  await writeFiles(root, { "genesis/blueprint.md": blueprintSource });
  const [blueprint, modules, semanticDefaultCatalog] = await Promise.all([
    readBlueprint(root, { required: true, requireDescription: true }),
    readProgramGraph(root),
    loadSemanticDefaultCatalog(installedAssetPath("semanticDefaultCatalog")),
  ]);
  const receipt = buildProgramReceipt({
    blueprint,
    modules,
    semanticDefaultCatalog,
  });
  await writeFiles(root, {
    [PROGRAM_RECEIPT_PATH]: `${JSON.stringify(receipt, null, 2)}\n`,
  });
  return blueprintSource;
}

async function acceptFixtureProgramAuthority(root, description, options = {}) {
  const blueprintSource = await writeFixtureProgramReceipt(root, description, options);
  await git(root, ["add", "genesis/blueprint.md", PROGRAM_RECEIPT_PATH]);
  await git(root, [
    "-c", "user.name=Genesis Oracle",
    "-c", "user.email=oracle@local",
    "commit", "--quiet", "-m", "Accept fixture Blueprint and Program",
  ]);
  return blueprintSource;
}

function report(
  mode,
  status = "updated",
  summary = "Oracle candidate",
  changes = {}
) {
  return {
    status,
    mode,
    summary,
    programChanges: changes.programChanges ?? [],
    implementationChanges: changes.implementationChanges ?? (
      status === "updated"
        ? ["Applied the requested managed implementation change."]
        : []
    ),
    preservedImplementationDetails: [],
    sharedDefinitionProposals: [],
    diagnostics: [],
    verificationPerformed: status === "unchanged"
      ? ["Compared the complete public Program surface and managed implementation."]
      : [],
    verificationStillRequired: []
  };
}

export async function noChangeDeslopRunner({ writePaths, inspectionPaths = writePaths }) {
  return {
    schemaVersion: 1,
    summary: "The fixture Machine source already follows its Deslop policy.",
    inspectedFiles: inspectionPaths,
    changedFiles: [],
    findings: []
  };
}

function ownershipManifest(genesisFile, files, boundary = null) {
  return `${JSON.stringify({
    schemaVersion: 1,
    genesisFile,
    ...(boundary === null ? {} : { boundary }),
    files
  }, null, 2)}\n`;
}

function compatibleEvidence(evidence, symbol) {
  const name = symbol.replace(/\(\)$/u, "");
  return evidence.filter((entry) => (
    !entry.symbols
    || entry.symbols.includes(symbol)
    || entry.symbols.includes(name)
  ));
}

function completeConversionProposal(proposal, context) {
  const value = structuredClone(proposal);
  if (value.status !== "ready") {
    if (!Object.hasOwn(value, "blueprint")) value.blueprint = null;
    return value;
  }
  if (!Object.hasOwn(value, "blueprint")) {
    const capabilities = value.modules.map((module) => {
      const symbols = module.publicSymbols.map((symbol) => symbol.name).join(", ");
      return `- ${module.reason} Public capabilities: ${symbols}.`;
    });
    value.blueprint = [
      "# Blueprint",
      "",
      "The application provides the complete product capabilities listed below.",
      "",
      ...capabilities,
      ""
    ].join("\n");
  }
  const required = new Map(
    (context.requiredExternalBoundaries || []).map((entry) => [entry.path, entry])
  );
  const edges = context.sourceGraph?.edges || [];
  for (const module of value.modules) {
    const external = required.get(module.primary);
    let evidence;
    if (external) {
      module.boundary = "external";
      evidence = structuredClone(external.evidence);
    } else {
      const consumers = edges.filter((edge) => (
        !edge.test && edge.to === module.primary
      ));
      if (consumers.length > 0) {
        module.boundary = "shared";
        evidence = consumers.map((edge) => ({
          kind: "production-consumers",
          source: edge.from,
          reason: `${edge.from} directly consumes ${module.primary}.`
        }));
      } else {
        module.boundary = "external";
        evidence = [{
          kind: "explicit-decision",
          source: "genesis/stack.md",
          reason: `The reviewed stack establishes ${module.primary} as an external module.`
        }];
      }
    }
    for (const symbol of module.publicSymbols) {
      let symbolEvidence = compatibleEvidence(evidence, symbol.name);
      if (symbolEvidence.length === 0) {
        const decision = {
          kind: "explicit-decision",
          source: "genesis/stack.md",
          reason: `The reviewed conversion establishes ${symbol.name} as public.`
        };
        evidence.push(decision);
        symbolEvidence = [decision];
      }
      symbol.evidence = structuredClone(symbolEvidence);
    }
    module.boundaryEvidence = evidence;
  }
  return value;
}

async function writeConversionProposal(workspaceRoot, proposal) {
  const context = JSON.parse(await fs.readFile(
    path.join(workspaceRoot, ".genesis/context.json"),
    "utf8"
  ));
  const completed = completeConversionProposal(proposal, context);
  await writeWorkspace(
    workspaceRoot,
    ".genesis/conversion-proposal.json",
    `${JSON.stringify(completed, null, 2)}\n`
  );
  return completed;
}

async function readContext(workspaceRoot) {
  return JSON.parse(await fs.readFile(
    path.join(workspaceRoot, ".genesis/context.json"),
    "utf8"
  ));
}

async function writeWorkspace(workspaceRoot, relativePath, source, mode = null) {
  const absolutePath = path.join(workspaceRoot, ...relativePath.split("/"));
  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await fs.writeFile(absolutePath, source, "utf8");
  if (mode !== null) {
    await fs.chmod(absolutePath, mode);
  }
}

export {
  COMMAND_PROGRAM,
  GREETING_PROGRAM,
  STACK_SOURCE,
  acceptFixtureProgramAuthority,
  completeConversionProposal,
  createGitProject,
  git,
  ownershipManifest,
  readContext,
  report,
  writeConversionProposal,
  writeFixtureProgramReceipt,
  writeFiles,
  writeWorkspace
};
