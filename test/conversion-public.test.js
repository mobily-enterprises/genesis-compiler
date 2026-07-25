import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { convertProject } from "../src/index.js";
import {
  GREETING_PROGRAM,
  createGitProject,
  git,
  ownershipManifest,
  report,
  writeWorkspace
} from "./oracle-helpers.js";
import { discoverConversion } from "../src/index/conversion-inventory.js";
import {
  createCandidate,
  inspectCandidateWrites,
  removeCandidate
} from "../src/index/candidate.js";
import { gitContext } from "../src/index/git.js";
import { readTechnologyStack } from "../src/index/stack.js";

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
    await writeWorkspace(
      workspaceRoot,
      ".genesis/conversion-proposal.json",
      `${JSON.stringify(proposal, null, 2)}\n`
    );
    return report(mode, proposal.status === "blocked" ? "blocked" : "updated", proposal.summary, {
      implementationChanges: []
    });
  };
}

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

function convertingRunner(calls) {
  return async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      calls.push("plan");
      assert.match(prompt, /"technologyStack"/u);
      assert.match(prompt, /Use JavaScript modules running on Node\.js/u);
      assert.match(prompt, /Preserve mature implementation behavior and formatting/u);
      assert.match(prompt, /complete technology-specific conversion contract/u);
      assert.match(prompt, /Do not search the network, the host filesystem/u);
      assert.match(prompt, /Do not locate, install, or run Genesis/u);
      await writeWorkspace(
        workspaceRoot,
        ".genesis/conversion-proposal.json",
        `${JSON.stringify(readyProposal(), null, 2)}\n`
      );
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
    first.inventory.finalArtifacts.some((entry) => entry.path === "native/engine.c"),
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

test("conversion resolves a plain technology request before semantic planning", async (t) => {
  const root = await sourceOnlyProject(t);
  await writeWorkspace(
    root,
    "genesis/stack.md",
    "# Stack\n\nUse JavaScript modules running on Node.js.\n"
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
    assert.match(prompt, /single-consumer helper as exact private implementation/u);
    await writeWorkspace(
      workspaceRoot,
      ".genesis/conversion-proposal.json",
      `${JSON.stringify(readyProposal(), null, 2)}\n`
    );
    return report(mode, "updated", "Planned the API module.", {
      implementationChanges: []
    });
  };

  const result = await convertProject({
    paths: ["src"],
    projectRoot: root,
    runner
  });
  assert.equal(result.status, "planned");
  assert.deepEqual(calls, ["stack", "plan"]);
  assert.match(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    /### Genesis structure/u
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
      await writeWorkspace(
        workspaceRoot,
        ".genesis/conversion-proposal.json",
        `${JSON.stringify(proposal, null, 2)}\n`
      );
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
      await writeWorkspace(
        workspaceRoot,
        ".genesis/conversion-proposal.json",
        `${JSON.stringify(proposal, null, 2)}\n`
      );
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

test("missing stack context is curated once and semantic planning restarts", async (t) => {
  const root = await sourceOnlyProject(t);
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
      await writeWorkspace(
        workspaceRoot,
        ".genesis/conversion-proposal.json",
        `${JSON.stringify(blockedProposal, null, 2)}\n`
      );
      return report(mode, "blocked", blockedProposal.summary, {
        diagnostics: blockedProposal.diagnostics,
        implementationChanges: []
      });
    }
    assert.match(prompt, /Keep root-level framework support files/u);
    await writeWorkspace(
      workspaceRoot,
      ".genesis/conversion-proposal.json",
      `${JSON.stringify(readyProposal(), null, 2)}\n`
    );
    return report(mode, "updated", "Planned with resolved stack context.", {
      implementationChanges: []
    });
  };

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
      && /independentBoundaryConsumers/u.test(JSON.stringify(error.details))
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
  assert.deepEqual(
    JSON.parse(await fs.readFile(
      path.join(root, ".genesis/ownership/src/api.js.md.json"),
      "utf8"
    )).files,
    [
      { path: "src/api.js", role: "primary" },
      { path: "src/api/helper.js", role: "auxiliary" }
    ]
  );

  const statusBefore = await git(root, ["status", "--porcelain=v1", "--untracked-files=all"]);
  let unexpectedCalls = 0;
  const converged = await convertProject({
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
      await writeWorkspace(
        workspaceRoot,
        ".genesis/conversion-proposal.json",
        `${JSON.stringify(proposal, null, 2)}\n`
      );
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
      await writeWorkspace(
        workspaceRoot,
        ".genesis/conversion-proposal.json",
        `${JSON.stringify(proposal, null, 2)}\n`
      );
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
      await writeWorkspace(
        workspaceRoot,
        ".genesis/conversion-proposal.json",
        `${JSON.stringify(readyProposal(), null, 2)}\n`
      );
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
      await writeWorkspace(
        workspaceRoot,
        ".genesis/conversion-proposal.json",
        `${JSON.stringify(twoModuleProposal(), null, 2)}\n`
      );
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
    )).genesisFile,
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
    }],
    diagnostics: []
  };
  const runner = async ({ mode, prompt, workspaceRoot }) => {
    if (prompt.includes("EXISTING-CODEBASE PLANNER")) {
      await writeWorkspace(
        workspaceRoot,
        ".genesis/conversion-proposal.json",
        `${JSON.stringify(proposal, null, 2)}\n`
      );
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
      paths: ["src/legacy.js"],
      schemaVersion: 1
    }
  );
});
