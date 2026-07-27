import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  initializeProject,
  readAgentPrompt,
  statusFile
} from "../src/index.js";
import {
  parseStackSource
} from "../src/index/stack.js";
import {
  createGitProject,
  git,
  report,
  writeConversionProposal,
  writeWorkspace
} from "./oracle-helpers.js";

const HELLO_PROGRAM = `# Hello command

Writes one greeting so the minimum application proves its command boundary.

## Boundary

\`command\`

## Uses

- Nothing outside this file.

## Provides

### \`hello\`

#### Parameters

No parameters.

#### What it does

It writes exactly \`Hello from Genesis\` followed by a line ending to standard
output and completes successfully.

#### Returns

No direct value; the process status is zero.
`;

const INITIALIZED_STACK = `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Environment

- No environment variables were supplied.

## Decided

- Keep the minimum application dependency-free.

### Commands

- Develop \`application\`: \`node\` \`./bin/hello.js\`
- Verify \`command\`: \`node\` \`./bin/hello.js\`
`;

function constructor(stackSource = INITIALIZED_STACK) {
  return async ({ mode, workspaceRoot }) => {
    assert.equal(mode, "INITIALIZE_PROJECT");
    await writeWorkspace(workspaceRoot, "genesis/stack.md", stackSource);
    await writeWorkspace(workspaceRoot, "bin/hello.js",
      "#!/usr/bin/env node\nconsole.log(\"Hello from Genesis\");\n", 0o755);
    await writeWorkspace(workspaceRoot, ".gitignore", "node_modules/\ndist/\n");
    await writeWorkspace(workspaceRoot, "package.json", `${JSON.stringify({
      name: "initialized-example",
      private: true,
      type: "module",
      bin: {
        hello: "./bin/hello.js"
      },
      scripts: {
        test: "node ./bin/hello.js"
      }
    }, null, 2)}\n`);
    return report(mode, "updated", "Constructed the native command.", {
      implementationChanges: ["Created the working command application."]
    });
  };
}

function reviewer() {
  return async ({ mode }) => {
    assert.equal(mode, "REVIEW_INITIALIZATION");
    return report(mode, "unchanged", "The native construction conforms to the stack.");
  };
}

function conversionRunner() {
  return async ({ mode, prompt, workspaceRoot }) => {
    assert.equal(mode, "CONVERT_PROJECT");
    if (prompt.includes("GENESIS EXISTING-CODEBASE PLANNER")) {
      await writeConversionProposal(workspaceRoot, {
        schemaVersion: 2,
        status: "ready",
        summary: "Use the executable command as the one public module.",
        modules: [{
          genesisFile: "genesis/hello-command.md",
          environment: "project",
          publicBoundary: "command",
          primary: "bin/hello.js",
          files: [{
            source: "bin/hello.js",
            target: "bin/hello.js",
            role: "primary"
          }],
          publicSymbols: [{
            name: "hello",
            kind: "command",
            reason: "The package executable is the external boundary."
          }],
          implementationChanges: [],
          testMigrations: [],
          reason: "The executable is the complete public application boundary."
        }],
        finalArtifacts: [],
        diagnostics: []
      });
      return report(mode, "updated", "Planned one public command module.");
    }
    const context = JSON.parse(await fs.readFile(
      path.join(workspaceRoot, ".genesis/context.json"),
      "utf8"
    ));
    if (context.task === "draft-program") {
      assert.match(prompt, /GENESIS EXISTING-CODEBASE PROGRAM DRAFTER/u);
      await writeWorkspace(
        workspaceRoot,
        "genesis/hello-command.md",
        HELLO_PROGRAM
      );
      return report(mode, "updated", "Drafted the public command module.");
    }
    assert.equal(context.task, "align-implementation");
    assert.match(prompt, /GENESIS EXISTING-CODEBASE IMPLEMENTATION ALIGNER/u);
    return report(mode, "unchanged", "The command implementation already aligns.");
  };
}

function initOptions(root, values = {}) {
  return {
    initializerRunner: constructor(),
    projectRoot: root,
    reviewerRunner: reviewer(),
    runner: conversionRunner(),
    ...values
  };
}

test("init does not reject a supplied file merely because its language has no target adapter", async (t) => {
  const root = await createGitProject(t, {
    "src/main.c": "int main(void) { return 0; }\n"
  });
  let constructionCalls = 0;
  const result = await initializeProject(initOptions(root, {
    initializerRunner: async ({ mode }) => {
      constructionCalls += 1;
      return report(mode, "blocked",
        "Deliberately stopped after proving that construction was reached.");
    }
  }));

  assert.equal(constructionCalls, 1);
  assert.equal(result.status, "blocked");
  assert.equal(
    await fs.readFile(path.join(root, "src/main.c"), "utf8"),
    "int main(void) { return 0; }\n"
  );
  await initializeProject({ projectRoot: root, abort: true });
});

test("init mechanically resolves a minimal web request before native construction", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

Make a web app.
`
  });
  let constructionCalls = 0;
  const result = await initializeProject({
    projectRoot: root,
    runner: async () => {
      throw new Error("The registered web recipe must not require an AI selector.");
    },
    initializerRunner: async ({ mode, workspaceRoot }) => {
      constructionCalls += 1;
      assert.equal(mode, "INITIALIZE_PROJECT");
      const stack = parseStackSource(await fs.readFile(
        path.join(workspaceRoot, "genesis/stack.md"),
        "utf8"
      ));
      assert.equal(stack.provided, "Make a web app.");
      assert.deepEqual(
        stack.components.map(({ id }) => id),
        ["nodejs", "jskit", "mysql", "jskit-mysql"]
      );
      return report(
        mode,
        "blocked",
        "Stopped after proving automatic stack resolution."
      );
    }
  });

  assert.equal(constructionCalls, 1);
  assert.equal(result.status, "blocked");
  assert.deepEqual(
    parseStackSource(await fs.readFile(
      path.join(root, "genesis/stack.md"),
      "utf8"
    )).components.map(({ id }) => id),
    ["nodejs", "jskit", "mysql", "jskit-mysql"]
  );
  await initializeProject({ projectRoot: root, abort: true });
});

test("init dry-run previews minimal web stack selection without construction or writes", async (t) => {
  const source = `# Stack

## Provided

Make a web app.
`;
  const root = await createGitProject(t, {
    "genesis/stack.md": source
  });
  let constructionCalls = 0;
  const result = await initializeProject({
    projectRoot: root,
    write: false,
    runner: async () => {
      throw new Error("The registered web recipe must not require an AI selector.");
    },
    initializerRunner: async () => {
      constructionCalls += 1;
      throw new Error("Dry-run must stop after previewing required stack composition.");
    }
  });

  assert.equal(constructionCalls, 0);
  assert.equal(result.applied, false);
  assert.equal(result.phase, "stack-selection");
  assert.equal(result.selection.recipe, "web-application");
  assert.deepEqual(result.stackComposition.components, [
    "nodejs",
    "jskit",
    "mysql",
    "jskit-mysql"
  ]);
  assert.equal(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    source
  );
});

test("init constructs natively, assimilates Program, verifies, and checkpoints", async (t) => {
  const root = await createGitProject(t);
  const events = [];
  const result = await initializeProject(initOptions(root, {
    onEvent: async (entry) => events.push(entry)
  }));

  assert.equal(result.status, "updated");
  assert.equal(result.mode, "INITIALIZE_PROJECT");
  assert.equal(result.applied, true);
  assert.deepEqual(result.programFiles, ["genesis/hello-command.md"]);
  assert.equal(result.implementationFiles.includes("bin/hello.js"), true);
  assert.deepEqual(
    result.verification.map((entry) => entry.argv),
    [["node", "./bin/hello.js"]]
  );
  assert.equal(
    await fs.readFile(path.join(root, "bin/hello.js"), "utf8"),
    "#!/usr/bin/env node\nconsole.log(\"Hello from Genesis\");\n"
  );
  assert.equal((await fs.stat(path.join(root, "bin/hello.js"))).mode & 0o111, 0o111);
  assert.equal(
    (await statusFile({
      inputPath: "genesis/hello-command.md",
      projectRoot: root
    })).reconciled,
    true
  );
  assert.equal(events.some((entry) => entry.code === "INIT_CONSTRUCTION_ACCEPTED"), true);
  assert.equal(events.some((entry) => entry.code === "INIT_ASSIMILATION_COMPLETED"), true);
  assert.equal(events.some((entry) => entry.code === "INIT_COMPLETED"), true);
});

test("init enriches missing conversion context inside its private candidate and replans", async (t) => {
  const root = await createGitProject(t);
  const baseConversionRunner = conversionRunner();
  const resolvedStack = `${INITIALIZED_STACK.trimEnd()}

### Genesis structure

- Treat the package executable as the public command primary.
`;
  let constructions = 0;
  let plannerCalls = 0;
  let resolverCalls = 0;
  const baseConstructor = constructor();
  const runner = async (request) => {
    if (request.mode === "RESOLVE_STACK") {
      resolverCalls += 1;
      await writeWorkspace(
        request.workspaceRoot,
        "genesis/stack.md",
        resolvedStack
      );
      return report(
        request.mode,
        "updated",
        "Recorded the missing executable ownership convention."
      );
    }
    if (
      request.mode === "CONVERT_PROJECT"
      && request.prompt.includes("GENESIS EXISTING-CODEBASE PLANNER")
    ) {
      plannerCalls += 1;
      const result = await baseConversionRunner(request);
      if (plannerCalls === 1) {
        const proposalPath = path.join(
          request.workspaceRoot,
          ".genesis/conversion-proposal.json"
        );
        const proposal = JSON.parse(await fs.readFile(proposalPath, "utf8"));
        proposal.diagnostics = [
          "STACK_CONTEXT_INCOMPLETE: define the executable ownership convention."
        ];
        await fs.writeFile(
          proposalPath,
          `${JSON.stringify(proposal, null, 2)}\n`
        );
        return report(
          request.mode,
          "updated",
          "STACK_CONTEXT_INCOMPLETE: define the executable ownership convention."
        );
      }
      return result;
    }
    return baseConversionRunner(request);
  };

  const initialized = await initializeProject(initOptions(root, {
    initializerRunner: async (request) => {
      constructions += 1;
      return baseConstructor(request);
    },
    runner
  }));

  assert.equal(initialized.applied, true);
  assert.equal(constructions, 1);
  assert.equal(plannerCalls, 2);
  assert.equal(resolverCalls >= 2, true);
  assert.match(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    /Treat the package executable as the public command primary/u
  );
  assert.equal(
    (await statusFile({
      inputPath: "genesis/hello-command.md",
      projectRoot: root
    })).reconciled,
    true
  );
});

test("a custom initialization verifier receives a disposable source copy", async (t) => {
  const root = await createGitProject(t);
  const result = await initializeProject(initOptions(root, {
    verifier: async ({ workspaceRoot }) => {
      await writeWorkspace(workspaceRoot, "verification-only.txt", "temporary\n");
      return [];
    }
  }));

  assert.equal(result.applied, true);
  await assert.rejects(
    fs.stat(path.join(root, "verification-only.txt")),
    /ENOENT/u
  );
});

test("init and its accepted checkpoint work before the first project commit", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "genesis-init-unborn-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await git(root, ["init", "--quiet"]);
  await writeWorkspace(root, "genesis/stack.md", INITIALIZED_STACK);

  const result = await initializeProject(initOptions(root));

  assert.equal(result.applied, true);
  assert.equal(
    (await statusFile({
      inputPath: "genesis/hello-command.md",
      projectRoot: root
    })).reconciled,
    true
  );
  await assert.rejects(git(root, ["rev-parse", "--verify", "HEAD"]));
});

test("init dry-run preserves a ready candidate and resume installs it without reconstructing", async (t) => {
  const root = await createGitProject(t);
  let constructions = 0;
  const base = constructor();
  const options = initOptions(root, {
    initializerRunner: async (request) => {
      constructions += 1;
      return base(request);
    },
    write: false
  });
  const preview = await initializeProject(options);

  assert.equal(preview.applied, false);
  assert.match(preview.diff, /genesis\/hello-command\.md/u);
  await assert.rejects(fs.stat(path.join(root, "bin/hello.js")), /ENOENT/u);
  assert.equal(constructions, 1);

  const installed = await initializeProject({
    ...options,
    resume: true,
    write: true
  });
  assert.equal(installed.applied, true);
  assert.equal(constructions, 1);
  assert.match(await fs.readFile(path.join(root, "bin/hello.js"), "utf8"), /Hello from Genesis/u);
});

test("init accepts a plain user stack and canonicalizes it without changing its meaning", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": "A dependency-free command-line application.\n"
  });
  const baseConstructor = constructor();
  const baseConversionRunner = conversionRunner();
  const result = await initializeProject(initOptions(root, {
    runner: async (request) => {
      if (request.mode === "SELECT_STACK") {
        await writeWorkspace(
          request.workspaceRoot,
          "stack-selection.json",
          `${JSON.stringify({
            schemaVersion: 1,
            recipe: null,
            pieces: ["nodejs"],
            unknown: [],
            reason: "A dependency-free command-line application can use the registered Node.js runtime."
          }, null, 2)}\n`
        );
        return report(request.mode, "updated", "Selected Node.js.");
      }
      return baseConversionRunner(request);
    },
    initializerRunner: async (request) => {
      const composed = await fs.readFile(
        path.join(request.workspaceRoot, "genesis/stack.md"),
        "utf8"
      );
      const native = await baseConstructor(request);
      await writeWorkspace(
        request.workspaceRoot,
        "genesis/stack.md",
        composed.replace(
          "## Commands\n",
          `## Commands

### Project

- Develop \`application\`: \`node\` \`./bin/hello.js\`
- Verify \`command\`: \`node\` \`./bin/hello.js\`
`
        )
      );
      return native;
    }
  }));

  assert.equal(result.applied, true);
  assert.match(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    /## Components[\s\S]*`nodejs`[\s\S]*## Provided[\s\S]*A dependency-free command-line application\.[\s\S]*## Environment[\s\S]*## Development/u
  );
});

test("init never allows native construction to rewrite Provided", async (t) => {
  const root = await createGitProject(t);
  let attempts = 0;
  await assert.rejects(
    initializeProject(initOptions(root, {
      initializerRunner: async ({ mode, workspaceRoot }) => {
        attempts += 1;
        await writeWorkspace(
          workspaceRoot,
          "genesis/stack.md",
          INITIALIZED_STACK.replace("JavaScript modules running on Node.js", "Ruby")
        );
        await writeWorkspace(workspaceRoot, "bin/hello.js", "console.log('hello');\n");
        return report(mode);
      }
    })),
    (error) => error.code === "STACK_PROVIDED_CHANGED"
      && typeof error.details?.runDirectory === "string"
  );
  assert.equal(attempts, 3);
  assert.match(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    /JavaScript modules/u
  );
});

test("init never allows native construction to rewrite supplied Environment", async (t) => {
  const supplied = INITIALIZED_STACK.replace(
    "- No environment variables were supplied.",
    "- `DATABASE_HOST`: `database.internal`"
  );
  const root = await createGitProject(t, { "genesis/stack.md": supplied });

  await assert.rejects(
    initializeProject(initOptions(root, {
      initializerRunner: constructor(
        supplied.replace("database.internal", "other.internal")
      )
    })),
    (error) => error.code === "STACK_ENVIRONMENT_CHANGED"
  );
  assert.match(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    /database\.internal/u
  );
});

test("init supplies exact stack Context and preserves the references", async (t) => {
  const supplied = `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Environment

- No environment variables were supplied.

## Decided

- Follow the selected command convention.

### Context

- [Command convention](project:docs/commands.md)
`;
  const initialized = `${supplied}

### Commands

- Develop \`application\`: \`node\` \`./bin/hello.js\`
- Verify \`command\`: \`node\` \`./bin/hello.js\`
`;
  const root = await createGitProject(t, {
    "genesis/stack.md": supplied,
    "docs/commands.md": "Commands write one result and exit successfully.\n",
    "docs/nearby.md": "Commands remain running forever.\n"
  });
  const base = constructor(initialized);
  const result = await initializeProject(initOptions(root, {
    initializerRunner: async (request) => {
      assert.match(request.prompt, /Commands write one result and exit successfully/u);
      assert.doesNotMatch(request.prompt, /Commands remain running forever/u);
      return base(request);
    },
    write: false
  }));

  assert.equal(result.status, "updated");
  assert.equal(result.applied, false);
  await initializeProject({ projectRoot: root, abort: true });
});

test("init preserves supplied files even when the generated Git ignore rules exclude them", async (t) => {
  const root = await createGitProject(t, {
    ".gitignore": "config/local.txt\n",
    "config/local.txt": "supplied local input\n"
  });
  const base = constructor();
  const result = await initializeProject(initOptions(root, {
    initializerRunner: async (request) => {
      const completed = await base(request);
      await writeWorkspace(
        request.workspaceRoot,
        ".gitignore",
        "config/local.txt\nnode_modules/\ndist/\n"
      );
      return completed;
    }
  }));

  assert.equal(result.applied, true);
  assert.equal(
    await fs.readFile(path.join(root, "config/local.txt"), "utf8"),
    "supplied local input\n"
  );
  assert.equal(result.changedFiles.includes("config/local.txt"), false);
});

test("init rejects removal of a supplied stack Context reference", async (t) => {
  const supplied = `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Environment

- No environment variables were supplied.

## Decided

### Context

- [Command convention](project:docs/commands.md)
`;
  const root = await createGitProject(t, {
    "genesis/stack.md": supplied,
    "docs/commands.md": "Commands exit successfully.\n"
  });

  await assert.rejects(
    initializeProject(initOptions(root)),
    (error) => error.code === "STACK_CONTEXT_CHANGED"
  );
});

test("init refuses an existing implementation tree before invoking AI", async (t) => {
  const root = await createGitProject(t, {
    "src/existing.js": "export const existing = true;\n"
  });
  await assert.rejects(
    initializeProject({
      initializerRunner: async () => {
        throw new Error("Existing source reached the constructor.");
      },
      projectRoot: root
    }),
    (error) => error.code === "INIT_EXISTING_IMPLEMENTATION"
  );
});

test("init accepts the deterministic stack projection but no established module metadata", async (t) => {
  const root = await createGitProject(t, {
    ".genesis/stack.json": "{}\n"
  });
  const result = await initializeProject(initOptions(root));
  assert.equal(result.status, "updated");
  assert.equal(result.applied, true);
  assert.equal(
    JSON.parse(
      await fs.readFile(path.join(root, ".genesis/stack.json"), "utf8")
    ).stackPath,
    "genesis/stack.md"
  );

  const established = await createGitProject(t, {
    ".genesis/ownership/src/example.js.md.json": "{}\n"
  });
  await assert.rejects(
    initializeProject(initOptions(established)),
    (error) => (
      error.code === "INIT_ALREADY_ESTABLISHED"
      && error.details.operationalFiles.includes(
        ".genesis/ownership/src/example.js.md.json"
      )
    )
  );
});

test("init resume replaces stale generated indexes without treating them as project authority", async (t) => {
  const root = await createGitProject(t);
  const options = initOptions(root, { write: false });
  const preview = await initializeProject(options);
  assert.equal(preview.applied, false);
  await writeWorkspace(
    root,
    ".genesis/index/realizations.json",
    `${JSON.stringify({ schemaVersion: 1, modules: [], files: [] }, null, 2)}\n`
  );

  const installed = await initializeProject({
    ...options,
    resume: true,
    write: true
  });

  assert.equal(installed.applied, true);
  const index = JSON.parse(
    await fs.readFile(path.join(root, ".genesis/index/realizations.json"), "utf8")
  );
  assert.deepEqual(
    index.modules.map((module) => module.programFile),
    ["genesis/hello-command.md"]
  );
});

test("failed initialization preserves its workspace and can be explicitly aborted", async (t) => {
  const root = await createGitProject(t);
  let thrown;
  try {
    await initializeProject(initOptions(root, {
      initializerRunner: async ({ mode, workspaceRoot }) => {
        await writeWorkspace(
          workspaceRoot,
          "genesis/stack.md",
          INITIALIZED_STACK
        );
        return report(mode);
      }
    }));
  } catch (error) {
    thrown = error;
  }
  assert.equal(thrown.code, "INIT_VERIFICATION_FAILED");
  assert.equal(typeof thrown.details?.workspaceRoot, "string");
  assert.equal(
    await fs.readFile(path.join(thrown.details.workspaceRoot, "genesis/stack.md"), "utf8"),
    INITIALIZED_STACK
  );
  assert.notEqual(
    await fs.readFile(path.join(thrown.details.workspaceRoot, "genesis/stack.md"), "utf8"),
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8")
  );

  const aborted = await initializeProject({ projectRoot: root, abort: true });
  assert.equal(aborted.status, "aborted");
  await assert.rejects(fs.stat(thrown.details.runDirectory), /ENOENT/u);
});

test("the default runner enables shell and live documentation and resumes its session", async (t) => {
  const root = await createGitProject(t);
  const logRoot = await fs.mkdtemp(path.join(os.tmpdir(), "genesis-codex-log-"));
  t.after(() => fs.rm(logRoot, { recursive: true, force: true }));
  const argsLog = path.join(logRoot, "codex-args.jsonl");
  const fakeCodex = `#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const prompt = fs.readFileSync(0, "utf8");
const args = process.argv.slice(2);
let invocation = 0;
try {
  invocation = fs.readFileSync(process.env.FAKE_CODEX_ARGS_PATH, "utf8")
    .trim().split("\\n").filter(Boolean).length;
} catch {}
fs.appendFileSync(process.env.FAKE_CODEX_ARGS_PATH, JSON.stringify(args) + "\\n");
const outputIndex = args.indexOf("--output-last-message");
const constructing = prompt.includes("GENESIS NATIVE PROJECT CONSTRUCTOR");
const reviewing = prompt.includes("GENESIS INITIALIZATION CONFORMANCE REVIEWER");
const planning = prompt.includes("GENESIS EXISTING-CODEBASE PLANNER");
const drafting = prompt.includes("GENESIS EXISTING-CODEBASE PROGRAM DRAFTER");
const aligning = prompt.includes("GENESIS EXISTING-CODEBASE IMPLEMENTATION ALIGNER");
const mode = constructing
  ? "INITIALIZE_PROJECT"
  : reviewing
    ? "REVIEW_INITIALIZATION"
    : "CONVERT_PROJECT";
if (constructing) {
  fs.writeFileSync(path.join(process.cwd(), "genesis/stack.md"), ${JSON.stringify(INITIALIZED_STACK)});
  fs.writeFileSync(path.join(process.cwd(), ".gitignore"), "node_modules/\\ndist/\\n");
  if (invocation > 0) {
    fs.mkdirSync(path.join(process.cwd(), "bin"), { recursive: true });
    fs.writeFileSync(path.join(process.cwd(), "bin/hello.js"), "#!/usr/bin/env node\\nconsole.log(\\"Hello from Genesis\\");\\n");
    fs.chmodSync(path.join(process.cwd(), "bin/hello.js"), 0o755);
    fs.writeFileSync(path.join(process.cwd(), "package.json"), JSON.stringify({
      name: "default-runner-initialization",
      private: true,
      type: "module",
      bin: { hello: "./bin/hello.js" },
      scripts: { test: "node ./bin/hello.js" }
    }, null, 2) + "\\n");
  }
} else if (planning) {
  fs.mkdirSync(path.join(process.cwd(), ".genesis"), { recursive: true });
  fs.writeFileSync(
    path.join(process.cwd(), ".genesis/conversion-proposal.json"),
    JSON.stringify({
      schemaVersion: 1,
      status: "ready",
      summary: "Use the executable as the public module.",
      modules: [{
        genesisFile: "genesis/bin/hello.js.md",
        primary: "bin/hello.js",
        boundary: "external",
        boundaryEvidence: [
          {
            kind: "package-export",
            source: "package.json",
            reason: "The package manifest exposes bin/hello.js."
          },
          {
            kind: "command",
            source: "bin/hello.js",
            reason: "bin/hello.js is an executable process entrypoint."
          }
        ],
        files: [{ source: "bin/hello.js", target: "bin/hello.js", role: "primary" }],
        publicSymbols: [{
          name: "hello",
          kind: "command",
          reason: "The package executable is the external boundary.",
          evidence: [{
            kind: "command",
            source: "bin/hello.js",
            reason: "bin/hello.js is an executable process entrypoint."
          }]
        }],
        implementationChanges: [],
        testMigrations: [],
        reason: "The command is the complete public application boundary."
      }],
      finalArtifacts: [{
        path: "fake-bin/codex",
        reason: "The test harness executable remains outside managed application source."
      }],
      diagnostics: []
    }, null, 2) + "\\n"
  );
} else if (drafting) {
  fs.mkdirSync(path.join(process.cwd(), "genesis/bin"), { recursive: true });
  fs.writeFileSync(
    path.join(process.cwd(), "genesis/bin/hello.js.md"),
    ${JSON.stringify(HELLO_PROGRAM)}
  );
} else if (aligning) {
  // The generated command already conforms to the drafted Program.
}
process.stdout.write(JSON.stringify({ type: "thread.started", thread_id: "019fa111-1111-7111-8111-111111111111" }) + "\\n");
process.stdout.write(JSON.stringify({ type: "item.completed", item: { type: "reasoning", text: "**Using the native workflow**" } }) + "\\n");
fs.writeFileSync(args[outputIndex + 1], JSON.stringify({
  status: reviewing ? "unchanged" : "updated",
  mode,
  summary: constructing
    ? "Constructed the candidate."
    : reviewing
      ? "Conformance passed."
      : drafting
        ? "Drafted the Program."
        : "Aligned the implementation.",
  programChanges: drafting ? ["Created Program."] : [],
  implementationChanges: constructing ? ["Created implementation."] : [],
  preservedImplementationDetails: [],
  sharedDefinitionProposals: [],
  diagnostics: [],
  verificationPerformed: [],
  verificationStillRequired: []
}));
`;
  await writeWorkspace(root, "fake-bin/codex", fakeCodex, 0o755);
  const previousPath = process.env.PATH;
  const previousLog = process.env.FAKE_CODEX_ARGS_PATH;
  process.env.PATH = `${path.join(root, "fake-bin")}:${previousPath}`;
  process.env.FAKE_CODEX_ARGS_PATH = argsLog;
  try {
    const result = await initializeProject({ projectRoot: root });
    assert.equal(result.applied, true);
  } finally {
    process.env.PATH = previousPath;
    if (previousLog === undefined) delete process.env.FAKE_CODEX_ARGS_PATH;
    else process.env.FAKE_CODEX_ARGS_PATH = previousLog;
  }
  const calls = (await fs.readFile(argsLog, "utf8"))
    .trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(calls.length, 5);
  const disabled = (args, capability) => args.some((entry, index) => (
    entry === "--disable" && args[index + 1] === capability
  ));
  assert.equal(disabled(calls[0], "shell_tool"), false);
  assert.equal(disabled(calls[0], "web_search"), false);
  assert.equal(calls[0].some((entry) => entry === 'web_search="live"'), true);
  assert.equal(calls[0].includes("--dangerously-bypass-approvals-and-sandbox"), true);
  assert.deepEqual(calls[1].slice(0, 2), ["exec", "resume"]);
  assert.equal(calls[1].includes("019fa111-1111-7111-8111-111111111111"), true);
  assert.equal(calls[1].includes("--ephemeral"), false);
  assert.equal(calls[1].includes("--cd"), false);
  assert.equal(calls[1].includes("--color"), false);

});

test("the agent prompt exposes the low-level Genesis workflow", async () => {
  const prompt = await readAgentPrompt();
  assert.match(prompt, /project-development agent/u);
  assert.match(prompt, /genesis\/stack\.md/u);
  assert.match(prompt, /feature or intentional behavior change, edit Program first/u);
  assert.match(prompt, /implementation defect/u);
  assert.match(prompt, /After every direct managed-implementation change/u);
  assert.match(prompt, /only corrects its realization, leave Program unchanged/u);
  assert.match(prompt, /changes or reveals missing public behavior/u);
  assert.match(prompt, /without copying\s+implementation mechanics/u);
  assert.match(prompt, /run synchronization again and require it to[\s\S]*converge/u);
  assert.match(prompt, /never infer a convention from physical proximity/u);
  assert.match(prompt, /genesis init/u);
});

test("initialization keeps compiler paths and disposable fixtures out of application authority", async () => {
  const constructorPrompt = await fs.readFile(
    new URL("../prompts/init.txt", import.meta.url),
    "utf8"
  );
  const reviewerPrompt = await fs.readFile(
    new URL("../prompts/init-review.txt", import.meta.url),
    "utf8"
  );

  assert.match(constructorPrompt, /candidate's absolute directory is Genesis compiler machinery/u);
  assert.match(constructorPrompt, /copy the Git-visible candidate into a disposable\s+directory/u);
  assert.match(constructorPrompt, /Never add a filesystem allowlist/u);
  assert.match(constructorPrompt, /visibly synthetic credential used only to start an[\s\S]*ephemeral local or CI service/u);
  assert.match(
    constructorPrompt,
    /Never search or read a parent directory[\s\S]*sibling or[\s\S]*unrelated checkout[\s\S]*prior Genesis candidate or proof/u
  );
  assert.match(
    constructorPrompt,
    /package manager may use its ordinary download cache[\s\S]*Do not inspect a host package cache/u
  );
  assert.match(reviewerPrompt, /no filesystem allowance, path exception/u);
  assert.match(reviewerPrompt, /compiler-owned candidate directory/u);
  assert.match(reviewerPrompt, /clearly synthetic value generated solely for an ephemeral local or CI[\s\S]*acceptable test fixture/u);
  const stackResolverPrompt = await fs.readFile(
    new URL("../prompts/stack-resolver.txt", import.meta.url),
    "utf8"
  );
  assert.match(
    stackResolverPrompt,
    /Never search or read a parent[\s\S]*sibling or unrelated checkout[\s\S]*host package cache/u
  );
  assert.match(
    stackResolverPrompt,
    /authoritative documentation for the exact[\s\S]*version recorded by this project's lock/u
  );
});
