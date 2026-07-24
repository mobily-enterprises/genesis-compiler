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
  createGitProject,
  git,
  report,
  writeWorkspace
} from "./oracle-helpers.js";

const HELLO_PROGRAM = `# Hello command

Writes one greeting so the minimum application proves its command boundary.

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

function initializer(stackSource = INITIALIZED_STACK) {
  return async ({ mode, workspaceRoot }) => {
    assert.equal(mode, "INITIALIZE_PROGRAM");
    await writeWorkspace(workspaceRoot, "genesis/stack.md", stackSource);
    await writeWorkspace(workspaceRoot, "genesis/bin/hello.js.md", HELLO_PROGRAM);
    await writeWorkspace(workspaceRoot, "package.json", `${JSON.stringify({
      name: "initialized-example",
      private: true,
      type: "module",
      bin: {
        hello: "./bin/hello.js"
      },
      scripts: {
        build: "node --check ./bin/hello.js",
        test: "node ./bin/hello.js"
      }
    }, null, 2)}\n`);
    return report(mode, "updated", "Created the minimum command Program.", {
      programChanges: ["Created genesis/bin/hello.js.md."]
    });
  };
}

function compiler() {
  return async ({ mode, workspaceRoot }) => {
    assert.equal(mode, "CREATE_IMPLEMENTATION");
    await writeWorkspace(
      workspaceRoot,
      "bin/hello.js",
      "#!/usr/bin/env node\nconsole.log(\"Hello from Genesis\");\n"
    );
    return report(mode, "updated", "Created the command implementation.");
  };
}

test("init creates Program first, compiles it, verifies it, and checkpoints the result", async (t) => {
  const root = await createGitProject(t);
  const events = [];
  const result = await initializeProject({
    initializerRunner: initializer(),
    onEvent: async (entry) => events.push(entry),
    projectRoot: root,
    runner: compiler()
  });

  assert.equal(result.status, "updated");
  assert.equal(result.applied, true);
  assert.deepEqual(result.programFiles, ["genesis/bin/hello.js.md"]);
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
      inputPath: "genesis/bin/hello.js.md",
      projectRoot: root
    })).reconciled,
    true
  );
  assert.equal(events.some((entry) => entry.code === "INIT_PROGRAM_VALIDATED"), true);
  assert.equal(events.some((entry) => entry.code === "INIT_COMPLETED"), true);
});

test("init and its accepted checkpoint work before the first project commit", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "genesis-init-unborn-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await git(root, ["init", "--quiet"]);
  await writeWorkspace(root, "genesis/stack.md", INITIALIZED_STACK);

  const result = await initializeProject({
    initializerRunner: initializer(),
    projectRoot: root,
    runner: compiler()
  });

  assert.equal(result.applied, true);
  assert.equal(
    (await statusFile({
      inputPath: "genesis/bin/hello.js.md",
      projectRoot: root
    })).reconciled,
    true
  );
  await assert.rejects(
    git(root, ["rev-parse", "--verify", "HEAD"])
  );
});

test("init dry-run validates the complete candidate without installing it", async (t) => {
  const root = await createGitProject(t);
  const result = await initializeProject({
    initializerRunner: initializer(),
    projectRoot: root,
    runner: compiler(),
    write: false
  });

  assert.equal(result.applied, false);
  assert.match(result.diff, /genesis\/bin\/hello\.js\.md/u);
  await assert.rejects(fs.stat(path.join(root, "genesis/bin/hello.js.md")), /ENOENT/u);
  await assert.rejects(fs.stat(path.join(root, "bin/hello.js")), /ENOENT/u);
});

test("init accepts a plain user stack and canonicalizes it without changing its meaning", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": "A dependency-free command-line application.\n"
  });
  const baseInitializer = initializer(`# Stack

## Provided

A dependency-free command-line application.

## Environment

- No environment variables were supplied.

## Decided

- Use Node.js ECMAScript modules.

### Commands

- Develop \`application\`: \`node\` \`./bin/hello.js\`
- Verify \`command\`: \`node\` \`./bin/hello.js\`
`);
  const result = await initializeProject({
    initializerRunner: baseInitializer,
    projectRoot: root,
    runner: compiler()
  });

  assert.equal(result.applied, true);
  assert.match(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    /## Provided[\s\S]*A dependency-free command-line application\.[\s\S]*## Environment[\s\S]*## Decided/u
  );
});

test("init never allows its architecture agent to rewrite user-provided stack context", async (t) => {
  const root = await createGitProject(t);
  let attempts = 0;
  await assert.rejects(
    initializeProject({
      initializerRunner: async ({ mode, workspaceRoot }) => {
        attempts += 1;
        await writeWorkspace(
          workspaceRoot,
          "genesis/stack.md",
          "# Stack\n\n## Provided\n\n- Use Ruby.\n\n## Decided\n\n- Use no dependencies.\n"
        );
        await writeWorkspace(workspaceRoot, "genesis/bin/hello.js.md", HELLO_PROGRAM);
        return report(mode);
      },
      projectRoot: root,
      runner: compiler()
    }),
    (error) => error.code === "STACK_PROVIDED_CHANGED"
  );
  assert.equal(attempts, 3);
  assert.match(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    /Use JavaScript modules/u
  );
});

test("init never allows its architecture agent to rewrite supplied Environment", async (t) => {
  const supplied = `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Environment

- \`DATABASE_HOST\`: \`database.internal\`

## Decided

- Keep the minimum application dependency-free.
`;
  const changed = supplied.replace("database.internal", "other.internal");
  const root = await createGitProject(t, {
    "genesis/stack.md": supplied
  });

  await assert.rejects(
    initializeProject({
      initializerRunner: initializer(changed),
      projectRoot: root,
      runner: compiler()
    }),
    (error) => error.code === "STACK_ENVIRONMENT_CHANGED"
  );
  assert.match(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    /database\.internal/u
  );
});

test("init receives explicit stack Context and preserves its references", async (t) => {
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
  const baseInitializer = initializer(initialized);
  const result = await initializeProject({
    initializerRunner: async (request) => {
      assert.match(
        request.prompt,
        /Commands write one result and exit successfully/u
      );
      assert.doesNotMatch(request.prompt, /Commands remain running forever/u);
      return baseInitializer(request);
    },
    projectRoot: root,
    runner: compiler(),
    write: false
  });

  assert.equal(result.status, "updated");
  assert.equal(result.applied, false);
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
    initializeProject({
      initializerRunner: initializer(INITIALIZED_STACK),
      projectRoot: root,
      runner: compiler()
    }),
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
        throw new Error("Existing source reached the initializer.");
      },
      projectRoot: root
    }),
    (error) => error.code === "INIT_EXISTING_IMPLEMENTATION"
  );
});

test("the default runner creates its private report directory for a new project", async (t) => {
  const root = await createGitProject(t);
  const fakeCodex = `#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const prompt = fs.readFileSync(0, "utf8");
const args = process.argv.slice(2);
const outputIndex = args.indexOf("--output-last-message");
const initializing = prompt.includes('"task": "initialize-minimum-program"');
const mode = initializing ? "INITIALIZE_PROGRAM" : "CREATE_IMPLEMENTATION";
if (initializing) {
  fs.writeFileSync(
    path.join(process.cwd(), "genesis/stack.md"),
    ${JSON.stringify(INITIALIZED_STACK)}
  );
  fs.mkdirSync(path.join(process.cwd(), "genesis/bin"), { recursive: true });
  fs.writeFileSync(
    path.join(process.cwd(), "genesis/bin/hello.js.md"),
    ${JSON.stringify(HELLO_PROGRAM)}
  );
  fs.writeFileSync(
    path.join(process.cwd(), "package.json"),
    JSON.stringify({
      name: "default-runner-initialization",
      private: true,
      type: "module",
      bin: { hello: "./bin/hello.js" },
      scripts: { test: "node ./bin/hello.js" }
    }, null, 2) + "\\n"
  );
} else {
  fs.mkdirSync(path.join(process.cwd(), "bin"), { recursive: true });
  fs.writeFileSync(
    path.join(process.cwd(), "bin/hello.js"),
    "#!/usr/bin/env node\\nconsole.log(\\"Hello from Genesis\\");\\n"
  );
}
fs.writeFileSync(args[outputIndex + 1], JSON.stringify({
  status: "updated",
  mode,
  summary: "Created the candidate.",
  programChanges: initializing ? ["Created initial Program."] : [],
  implementationChanges: initializing ? [] : ["Created implementation."],
  preservedImplementationDetails: [],
  sharedDefinitionProposals: [],
  diagnostics: [],
  verificationPerformed: [],
  verificationStillRequired: []
}));
`;
  await writeWorkspace(root, "fake-bin/codex", fakeCodex, 0o755);
  const previousPath = process.env.PATH;
  process.env.PATH = `${path.join(root, "fake-bin")}:${previousPath}`;
  try {
    const result = await initializeProject({ projectRoot: root });
    assert.equal(result.status, "updated");
    assert.equal(result.applied, true);
  } finally {
    process.env.PATH = previousPath;
  }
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
