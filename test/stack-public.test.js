import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  checkProgram,
  syncChanged as syncChangedPublic,
  synchronizeFile as synchronizeFilePublic
} from "../src/index.js";
import {
  parseStackSource,
  readTechnologyStack
} from "../src/index/stack.js";
import { addStackPieces } from "../src/index/stack-add.js";
import {
  GREETING_PROGRAM,
  createGitProject,
  noChangeDeslopRunner,
  report,
  writeFiles,
  writeWorkspace
} from "./oracle-helpers.js";

function synchronizeFile(options) {
  return synchronizeFilePublic({ deslopRunner: noChangeDeslopRunner, ...options });
}

function syncChanged(options) {
  return syncChangedPublic({ deslopRunner: noChangeDeslopRunner, ...options });
}

test("check treats stack as optional realization context rather than a Program module", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM
  }, {
    exports: "./src/greet.js"
  });
  const checked = await checkProgram({ projectRoot: root });
  assert.equal(checked.stack.path, "genesis/stack.md");
  assert.equal(
    checked.files.some((file) => file.programPath === "genesis/stack.md"),
    false
  );

  await fs.rm(path.join(root, "genesis/stack.md"));
  const missing = await checkProgram({ projectRoot: root });
  assert.equal(missing.status, "ok");
  assert.equal(missing.program, "ok");
  assert.equal(missing.machine, "incomplete");
  assert.equal(missing.stack, null);
  assert.equal(
    missing.diagnostics.some((entry) => entry.code === "STACK_REQUIRED"),
    false
  );

  const strict = await checkProgram({ projectRoot: root, realized: true });
  assert.equal(strict.status, "invalid");
  assert.equal(strict.program, "ok");
  assert.equal(strict.machine, "incomplete");
  assert.equal(
    strict.diagnostics.some((entry) => entry.code === "STACK_REQUIRED"),
    true
  );
});

test("stack headings inside fenced examples are data while extra structural headings are rejected", async (t) => {
  const validRoot = await createGitProject(t, {
    "genesis/stack.md": "# Stack\n\n## Provided\n\nUse this example:\n\n```markdown\n## Not a stack section\n```\n\n## Decided\n\n- Use Node.js.\n"
  });
  assert.equal((await checkProgram({ projectRoot: validRoot })).status, "ok");

  const invalidRoot = await createGitProject(t, {
    "genesis/stack.md": "# Stack\n\n## Provided\n\n- Use Node.js.\n\n## Libraries\n\n- None.\n\n## Decided\n\n- Use ESM.\n"
  });
  const checked = await checkProgram({ projectRoot: invalidRoot });
  assert.equal(checked.status, "invalid");
  assert.equal(
    checked.diagnostics.some((entry) => entry.code === "STACK_INVALID"),
    true
  );
});

test("stack commands produce deterministic technology-agnostic operational metadata", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Create a server-rendered application.

## Environment

- \`DATABASE_HOST\`: \`database.internal\`
- \`DATABASE_PORT\`: \`3306\`

## Decided

- Use the selected project toolchain.

### Commands

- Prepare \`dependencies\`: \`toolbox\` \`prepare\` \`--clean\`
- Develop \`application\`: \`toolbox\` \`serve\`
- Verify \`tests\`: \`toolbox\` \`check\` \`tests\`
- Verify \`build\`: \`toolbox\` \`check\` \`build\`
`
  });
  const checked = await checkProgram({ projectRoot: root, write: true });
  assert.equal(checked.status, "ok");
  assert.equal(
    (await readTechnologyStack(root)).environment,
    "- `DATABASE_HOST`: `database.internal`\n- `DATABASE_PORT`: `3306`"
  );
  assert.deepEqual(
    checked.stack.commands.map(({ kind, label, argv }) => ({ kind, label, argv })),
    [
      {
        kind: "prepare",
        label: "dependencies",
        argv: ["toolbox", "prepare", "--clean"]
      },
      {
        kind: "develop",
        label: "application",
        argv: ["toolbox", "serve"]
      },
      {
        kind: "verify",
        label: "tests",
        argv: ["toolbox", "check", "tests"]
      },
      {
        kind: "verify",
        label: "build",
        argv: ["toolbox", "check", "build"]
      }
    ]
  );
  const projection = JSON.parse(
    await fs.readFile(path.join(root, ".genesis/stack.json"), "utf8")
  );
  assert.equal(Object.hasOwn(projection, "environment"), false);
  assert.deepEqual(
    projection,
    {
      schemaVersion: 8,
      stackPath: "genesis/stack.md",
      sourceHash: checked.stack.sourceHash,
      providedHash: checked.stack.providedHash,
      deslop: {
        schemaVersion: 1,
        universal: {
          id: "genesis-deslop@1",
          contentHash: projection.deslop.universal.contentHash
        },
        components: []
      },
      commands: checked.stack.commands.map(({ kind, label, argv }) => ({
        kind,
        label,
        argv
      })),
      capabilities: [],
      executionEnvironments: [
        {
          id: "project",
          kind: "project",
          owner: "project",
          components: [],
          dependencies: [],
          constraints: [],
          source: null,
          implicit: true
        }
      ],
      semanticDefaults: [],
      boundaryHarness: []
    }
  );
});

test("reviewed Project capability facts can supply exact version evidence", () => {
  const hash = `sha256:${"0".repeat(64)}`;
  const source = (componentVersion = "") => `# Stack

## Components

- \`runtime\` from \`test:runtime\` at \`${hash}\`

## Provided

## Capabilities

### \`runtime\`

- \`technology:runtime\`${componentVersion}

### Project

- \`technology:runtime\` version \`22.14.0\`

## Execution environments

## Environment

## Seeding

### \`runtime\`

- Seed it.

## Development

### \`runtime\`

- Develop it.

## Deslop

### \`runtime\`

- Nothing beyond the universal policy.

## Semantic defaults

## Boundary harness

## Commands
`;

  const stack = parseStackSource(source());
  assert.deepEqual(stack.capabilities, [{
    id: "technology:runtime",
    kind: "technology",
    subject: "runtime",
    version: "22.14.0",
    source: {
      kind: "project",
      decisionId: stack.capabilities[0].source.decisionId,
      line: stack.capabilities[0].source.line
    }
  }]);
  assert.match(stack.capabilities[0].source.decisionId, /^sha256:[0-9a-f]{64}$/u);

  assert.throws(
    () => parseStackSource(source(" version `21.0.0`")),
    (error) => error.code === "STACK_CAPABILITY_AMBIGUOUS"
  );
});

test("the Codex result schema excludes retired stack research modes", async () => {
  const schema = JSON.parse(await fs.readFile(
    new URL("../schemas/synchronizer-result.schema.json", import.meta.url),
    "utf8"
  ));
  assert.equal(
    schema.properties.mode.enum.includes("RESOLVE_STACK"),
    false
  );
  assert.equal(
    schema.properties.mode.enum.includes("SEED_STACK"),
    false
  );
  assert.equal(
    schema.properties.mode.enum.includes("SELECT_STACK"),
    false
  );
});

test("stack resolves only explicit project-root Context references", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Create a Vue application.

## Environment

- No environment variables were supplied.

## Decided

- Follow the project's documented interface conventions.

### Context

- [Vue interface conventions](project:docs/vue-interface.md)
`,
    "docs/vue-interface.md": "# Vue interface conventions\n\nUse one canonical action component.\n",
    "docs/nearby.md": "# Unselected nearby document\n\nNever infer this text.\n"
  });

  const stack = await readTechnologyStack(root);
  assert.deepEqual(
    stack.contextReferences.map(({ label, path: contextPath }) => ({
      label,
      path: contextPath
    })),
    [{
      label: "Vue interface conventions",
      path: "docs/vue-interface.md"
    }]
  );
  assert.deepEqual(
    stack.contextFiles.map(({ label, path: contextPath, source }) => ({
      label,
      path: contextPath,
      source
    })),
    [{
      label: "Vue interface conventions",
      path: "docs/vue-interface.md",
      source: "# Vue interface conventions\n\nUse one canonical action component.\n"
    }]
  );
  assert.match(stack.contextHash, /^sha256:/u);

  const checked = await checkProgram({ projectRoot: root, write: true });
  assert.equal(checked.status, "ok");
  assert.deepEqual(
    checked.stack.contextFiles.map(({ label, path: contextPath }) => ({
      label,
      path: contextPath
    })),
    [{
      label: "Vue interface conventions",
      path: "docs/vue-interface.md"
    }]
  );
  const projection = JSON.parse(
    await fs.readFile(path.join(root, ".genesis/stack.json"), "utf8")
  );
  assert.equal(Object.hasOwn(projection, "contextFiles"), false);
  assert.equal(Object.hasOwn(projection, "contextHash"), false);
  assert.doesNotMatch(JSON.stringify(stack.contextFiles), /Never infer this text/u);
});

test("stack Context references reject implicit, unsafe, and missing files", async (t) => {
  const outsideDecided = await createGitProject(t, {
    "genesis/stack.md": "# Stack\n\n## Provided\n\n- Use Node.js.\n\n### Context\n\n- [Rules](project:docs/rules.md)\n\n## Decided\n\n- Use ESM.\n",
    "docs/rules.md": "Rules.\n"
  });
  assert.equal((await checkProgram({ projectRoot: outsideDecided })).status, "invalid");

  const traversal = await createGitProject(t, {
    "genesis/stack.md": "# Stack\n\n## Provided\n\n- Use Node.js.\n\n## Decided\n\n### Context\n\n- [Rules](project:../rules.md)\n"
  });
  const traversalResult = await checkProgram({ projectRoot: traversal });
  assert.equal(
    traversalResult.diagnostics.some((entry) => entry.code === "STACK_CONTEXT_INVALID"),
    true
  );

  const missing = await createGitProject(t, {
    "genesis/stack.md": "# Stack\n\n## Provided\n\n- Use Node.js.\n\n## Decided\n\n### Context\n\n- [Rules](project:docs/missing.md)\n"
  });
  const missingResult = await checkProgram({ projectRoot: missing });
  assert.equal(
    missingResult.diagnostics.some((entry) => entry.code === "STACK_CONTEXT_MISSING"),
    true
  );

  const symbolic = await createGitProject(t, {
    "genesis/stack.md": "# Stack\n\n## Provided\n\n- Use Node.js.\n\n## Decided\n\n### Context\n\n- [Rules](project:docs/rules.md)\n",
    "real-rules.md": "Rules.\n"
  });
  await fs.mkdir(path.join(symbolic, "docs"), { recursive: true });
  await fs.symlink("../real-rules.md", path.join(symbolic, "docs/rules.md"));
  const symbolicResult = await checkProgram({ projectRoot: symbolic });
  assert.equal(
    symbolicResult.diagnostics.some((entry) => entry.code === "STACK_CONTEXT_INVALID"),
    true
  );
});

test("stack Context never turns an unowned source dependency into a closed import", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Environment

- No environment variables were supplied.

## Decided

### Context

- [Helper example](project:src/helper.js)
`,
    "src/main.js": "import { helper } from './helper.js';\nexport function main() { return helper(); }\n",
    "src/helper.js": "export function helper() { return 1; }\n"
  });

  await assert.rejects(
    synchronizeFile({
      inputPath: "src/main.js",
      operation: "import",
      projectRoot: root,
      runner: async () => {
        throw new Error("An architecturally open import reached the AI.");
      }
    }),
    (error) => (
      error.code === "SINGLE_FILE_CONVERSION_REQUIRED"
      && error.details.unresolvedDependencies.some((entry) => (
        entry.target === "src/helper.js"
        && entry.reason === "dependency is another unowned implementation file"
      ))
    )
  );
});

test("Environment is one peer section between Provided and Decided", async (t) => {
  const duplicateRoot = await createGitProject(t, {
    "genesis/stack.md": "# Stack\n\n## Provided\n\n- Use Node.js.\n\n## Environment\n\n- `PORT`: `3000`\n\n## Environment\n\n- `HOST`: `localhost`\n\n## Decided\n\n- Use ESM.\n"
  });
  const duplicate = await checkProgram({ projectRoot: duplicateRoot });
  assert.equal(duplicate.status, "invalid");
  assert.equal(
    duplicate.diagnostics.some((entry) => entry.code === "STACK_INVALID"),
    true
  );

  const misplacedRoot = await createGitProject(t, {
    "genesis/stack.md": "# Stack\n\n## Provided\n\n- Use Node.js.\n\n## Decided\n\n- Use ESM.\n\n## Environment\n\n- `PORT`: `3000`\n"
  });
  const misplaced = await checkProgram({ projectRoot: misplacedRoot });
  assert.equal(misplaced.status, "invalid");
  assert.equal(
    misplaced.diagnostics.some((entry) => entry.code === "STACK_INVALID"),
    true
  );
});

test("stack command grammar rejects prose and combined argv values", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Create an application.

## Decided

### Commands

- Develop \`application\`: \`toolbox serve\`
- Verify \`tests\`: \`toolbox\` \`check\`, then report success.
`
  });
  const checked = await checkProgram({ projectRoot: root });
  assert.equal(checked.status, "invalid");
  assert.equal(
    checked.diagnostics.some((entry) => entry.code === "STACK_COMMANDS_INVALID"),
    true
  );
});

test("a stack change schedules every established target module as a dependency change", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, {
    exports: "./src/greet.js"
  });
  await synchronizeFile({
    inputPath: "genesis/src/greet.js.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("Initial metadata repair invoked AI.");
    }
  });
  await writeFiles(root, {
    "genesis/stack.md": "# Stack\n\n## Provided\n\n- Use JavaScript modules running on Node.js.\n\n## Decided\n\n- Keep test fixtures dependency-free.\n- Format greetings without external packages.\n"
  });

  let calls = 0;
  const result = await syncChanged({
    projectRoot: root,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      calls += 1;
      assert.equal(mode, "PROGRAM_TO_IMPLEMENTATION");
      assert.doesNotMatch(prompt, /Format greetings without external packages/u);
      const capsule = JSON.parse(
        await fs.readFile(path.join(workspaceRoot, ".genesis/context.json"), "utf8")
      );
      assert.match(
        capsule.technologyStack.decided,
        /Format greetings without external packages/u
      );
      return report(
        mode,
        "unchanged",
        "The implementation already conforms to the changed stack."
      );
    }
  });

  assert.equal(calls, 1);
  assert.equal(result.results.length, 1);
  assert.equal(result.skippedPaths.includes("genesis/stack.md"), false);
});

test("a referenced Context change schedules modules without inferring nearby files", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Environment

- No environment variables were supplied.

## Decided

- Follow the selected formatting convention.

### Context

- [Formatting convention](project:docs/formatting.md)
`,
    "docs/formatting.md": "Use compact greetings.\n",
    "docs/nearby.md": "Use a completely unrelated neighboring convention.\n",
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, {
    exports: "./src/greet.js"
  });
  await synchronizeFile({
    inputPath: "genesis/src/greet.js.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("Initial metadata repair invoked AI.");
    }
  });
  await writeFiles(root, {
    "docs/formatting.md": "Use compact greetings and preserve punctuation.\n"
  });

  let calls = 0;
  const result = await syncChanged({
    projectRoot: root,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      calls += 1;
      assert.equal(mode, "PROGRAM_TO_IMPLEMENTATION");
      assert.doesNotMatch(prompt, /Use compact greetings and preserve punctuation/u);
      assert.doesNotMatch(prompt, /completely unrelated neighboring convention/u);
      const capsule = JSON.parse(
        await fs.readFile(path.join(workspaceRoot, ".genesis/context.json"), "utf8")
      );
      assert.match(
        capsule.technologyStack.contextFiles[0].source,
        /Use compact greetings and preserve punctuation/u
      );
      assert.doesNotMatch(
        JSON.stringify(capsule),
        /completely unrelated neighboring convention/u
      );
      return report(
        mode,
        "unchanged",
        "The implementation already follows the explicit context."
      );
    }
  });

  assert.equal(calls, 1);
  assert.equal(result.results.length, 1);
  assert.equal(result.skippedPaths.includes("docs/formatting.md"), false);
});

test("a referenced Context change during generation blocks installation", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Environment

- No environment variables were supplied.

## Decided

### Context

- [Formatting convention](project:docs/formatting.md)
`,
    "docs/formatting.md": "Keep greetings compact.\n",
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, {
    exports: "./src/greet.js"
  });
  await synchronizeFile({
    inputPath: "genesis/src/greet.js.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("Initial metadata repair invoked AI.");
    }
  });
  await writeFiles(root, {
    "genesis/src/greet.js.md": GREETING_PROGRAM.replace(
      "Hello, ",
      "Welcome, "
    )
  });

  await assert.rejects(
    synchronizeFile({
      inputPath: "genesis/src/greet.js.md",
      projectRoot: root,
      runner: async ({ mode, workspaceRoot }) => {
        await writeFiles(root, {
          "docs/formatting.md": "Use a newly changed convention.\n"
        });
        await writeWorkspace(
          workspaceRoot,
          "src/greet.js",
          "export function greet(name) { return `Welcome, ${name}!`; }\n"
        );
        return report(mode);
      }
    }),
    (error) => (
      error.code === "CONCURRENT_PROJECT_CHANGE"
      && error.details.path === "docs/formatting.md"
    )
  );
  assert.equal(
    await fs.readFile(path.join(root, "src/greet.js"), "utf8"),
    "export function greet(name) { return `Hello, ${name}!`; }\n"
  );
});
