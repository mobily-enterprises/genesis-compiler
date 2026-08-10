import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  inspectBinding,
  rebindModule,
  statusFile,
  synchronizeFile
} from "../src/index.js";
import {
  GREETING_PROGRAM,
  createGitProject,
  report,
  writeWorkspace
} from "./oracle-helpers.js";

const PROGRAM = GREETING_PROGRAM.replace(
  "\n## Uses",
  "\n## Boundary\n\n`library`\n\n## Uses"
);

const STACK = `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Execution environments

### \`server\`

- Kind: \`server\`.

## Environment

- No environment variables were supplied.

## Decided

- Keep the fixture dependency-free.

### Commands

- Verify \`public contract\`: \`node\` \`--test\` \`test/public.test.js\`
`;

function realization(primary, auxiliaries = []) {
  return `${JSON.stringify({
    schemaVersion: 3,
    programFile: "genesis/greeting.md",
    environment: "server",
    boundary: "external",
    boundaryEvidence: [{
      kind: "package-export",
      source: "package.json",
      symbols: ["greet()"],
      reason: "The package export exposes the greeting library."
    }],
    files: [
      { path: primary, role: "primary" },
      ...auxiliaries.map((file) => ({ path: file, role: "auxiliary" }))
    ]
  }, null, 2)}\n`;
}

async function fixture(t) {
  return createGitProject(t, {
    "genesis/stack.md": STACK,
    "genesis/greeting.md": PROGRAM,
    ".genesis/ownership/greeting.md.json": realization("src/greeting.js"),
    "src/greeting.js":
      "export function greet(name) { return `Hello, ${name}!`; }\n",
    "test/public.test.js": `import assert from "node:assert/strict";
import test from "node:test";
import { greet } from "../src/greeting.js";

test("public greeting", () => {
  assert.equal(greet("Ada"), "Hello, Ada!");
});
`
  }, {
    exports: "./src/greeting.js"
  });
}

async function rebindRunner({ mode, workspaceRoot }) {
  await writeWorkspace(
    workspaceRoot,
    "src/greeting-next.mjs",
    "export function greet(name) { return `Hello, ${name}!`; }\n"
  );
  await writeWorkspace(
    workspaceRoot,
    "src/greeting.js",
    'export { greet } from "./greeting-next.mjs";\n'
  );
  return report(mode);
}

test("ordinary synchronization cannot claim explicit rebind authority", async (t) => {
  const root = await fixture(t);
  await fs.writeFile(
    path.join(root, ".genesis/ownership/greeting.md.json"),
    realization("src/greeting-next.mjs", ["src/greeting.js"])
  );
  let runnerCalled = false;

  await assert.rejects(
    synchronizeFile({
      inputPath: "genesis/greeting.md",
      operation: "compile",
      projectRoot: root,
      runner: async () => {
        runnerCalled = true;
        throw new Error("An unreviewed rebind reached the compiler.");
      }
    }),
    (error) => (
      error.code === "SYNCHRONIZATION_BINDING_AUTHORITY_CHANGED"
      && /rebind/u.test(error.details?.guidance || "")
    )
  );
  assert.equal(runnerCalled, false);
});

test("rebind previews, verifies, and then installs only the matching proposal", async (t) => {
  const root = await fixture(t);

  const planned = await rebindModule({
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting-next.mjs",
    runner: rebindRunner
  });

  assert.equal(planned.status, "planned");
  assert.equal(planned.applied, false);
  assert.equal(planned.proposal.current.primary, "src/greeting.js");
  assert.equal(planned.proposal.requested.primary, "src/greeting-next.mjs");
  assert.deepEqual(planned.proposal.compatibilityFacades, ["src/greeting.js"]);
  assert.ok(planned.proposal.nativeManifests.includes("package.json"));
  assert.ok(planned.proposal.createdFiles.includes("src/greeting-next.mjs"));
  assert.equal(
    planned.proposal.changedFiles.includes("src/greeting-next.mjs"),
    false
  );
  await assert.rejects(
    fs.access(path.join(root, "src/greeting-next.mjs")),
    /ENOENT/u
  );
  assert.match(
    await fs.readFile(path.join(root, "src/greeting.js"), "utf8"),
    /function greet/u
  );

  const installed = await rebindModule({
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    targetPath: "src/greeting-next.mjs",
    write: true
  });

  assert.equal(installed.status, "updated");
  assert.equal(installed.applied, true);
  assert.equal(
    installed.proposal.proposalId,
    planned.proposal.proposalId
  );
  assert.match(
    await fs.readFile(path.join(root, "src/greeting.js"), "utf8"),
    /greeting-next\.mjs/u
  );
  assert.match(
    await fs.readFile(path.join(root, "src/greeting-next.mjs"), "utf8"),
    /function greet/u
  );

  const realizationResult = await inspectBinding({
    inputPath: "src/greeting.js",
    projectRoot: root
  });
  assert.equal(realizationResult.role, "auxiliary");
  assert.equal(realizationResult.primary, "src/greeting-next.mjs");
  assert.deepEqual(realizationResult.auxiliaries, ["src/greeting.js"]);

  const status = await statusFile({
    inputPath: "src/greeting-next.mjs",
    projectRoot: root
  });
  assert.equal(status.reconciled, true);

  const bindingPath = path.join(
    root,
    ".genesis/ownership/greeting.md.json"
  );
  const acceptedBindingSource = await fs.readFile(bindingPath, "utf8");
  const tamperedBinding = JSON.parse(acceptedBindingSource);
  tamperedBinding.boundaryEvidence[0].reason =
    "A valid-looking but unreviewed authority change.";
  await fs.writeFile(
    bindingPath,
    `${JSON.stringify(tamperedBinding, null, 2)}\n`
  );

  await assert.rejects(
    synchronizeFile({
      inputPath: "genesis/greeting.md",
      projectRoot: root,
      runner: async () => {
        throw new Error("Tampered binding authority reached the compiler.");
      }
    }),
    (error) => error.code === "SYNCHRONIZATION_BINDING_AUTHORITY_CHANGED"
  );

  await fs.writeFile(bindingPath, acceptedBindingSource);

  let runnerCalled = false;
  const synchronized = await synchronizeFile({
    inputPath: "genesis/greeting.md",
    projectRoot: root,
    runner: async () => {
      runnerCalled = true;
      throw new Error("A current explicitly rebound module reached the compiler.");
    }
  });
  assert.equal(synchronized.status, "unchanged");
  assert.equal(runnerCalled, false);
});

test("a failed proposal remains resumable and abort changes no project file", async (t) => {
  const root = await fixture(t);
  const before = await fs.readFile(path.join(root, "src/greeting.js"), "utf8");

  await assert.rejects(
    rebindModule({
      inputPath: "genesis/greeting.md",
      projectRoot: root,
      targetPath: "src/greeting-next.mjs",
      runner: async () => {
        throw new Error("simulated interruption");
      }
    }),
    (error) => (
      error.details?.resumeCommand === "genesis rebind --resume"
      && error.details?.abortCommand === "genesis rebind --abort"
    )
  );

  const aborted = await rebindModule({
    abort: true,
    projectRoot: root
  });
  assert.equal(aborted.status, "aborted");
  assert.equal(
    await fs.readFile(path.join(root, "src/greeting.js"), "utf8"),
    before
  );
  await assert.rejects(
    fs.access(path.join(root, "src/greeting-next.mjs")),
    /ENOENT/u
  );
});

test("resume continues the preserved candidate and a mismatched write is refused", async (t) => {
  const root = await fixture(t);
  let attempts = 0;

  await assert.rejects(
    rebindModule({
      inputPath: "genesis/greeting.md",
      projectRoot: root,
      targetPath: "src/greeting-next.mjs",
      runner: async (request) => {
        attempts += 1;
        if (attempts === 1) throw new Error("simulated interruption");
        return rebindRunner(request);
      }
    }),
    /simulated interruption/u
  );

  const resumed = await rebindModule({
    projectRoot: root,
    resume: true,
    runner: async (request) => {
      attempts += 1;
      return rebindRunner(request);
    }
  });
  assert.equal(resumed.status, "planned");
  assert.equal(attempts, 2);

  await assert.rejects(
    rebindModule({
      inputPath: "genesis/greeting.md",
      projectRoot: root,
      targetPath: "src/not-the-reviewed-target.mjs",
      write: true
    }),
    (error) => error.code === "REBIND_REQUEST_MISMATCH"
  );

  await rebindModule({
    abort: true,
    projectRoot: root
  });
});
