import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { runCli } from "../src/cli.js";
import {
  COMMAND_PROGRAM,
  GREETING_PROGRAM,
  createGitProject
} from "./oracle-helpers.js";

const executeFile = promisify(execFile);
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const executable = path.join(packageRoot, "bin/genesis.js");

test("exports only the public CLI entrypoint", async () => {
  const module = await import("../src/cli.js");
  assert.deepEqual(Object.keys(module), ["runCli"]);
  assert.equal(typeof runCli, "function");
});

test("the executable prints help without requiring a project", async () => {
  const result = await executeFile(process.execPath, [executable, "--help"], {
    encoding: "utf8"
  });
  assert.match(result.stdout, /genesis <program-or-implementation>/u);
  assert.match(result.stdout, /genesis sync --changed/u);
  assert.match(result.stdout, /genesis convert \[path\.\.\.\] --write/u);
  assert.match(result.stdout, /genesis convert --resume/u);
  assert.match(result.stdout, /genesis init/u);
  assert.match(result.stdout, /genesis stack resolve/u);
  assert.match(result.stdout, /genesis agent-prompt/u);
  assert.match(result.stdout, /--jsonl/u);
  assert.equal(result.stderr, "");
});

test("stack resolve explicitly expands and installs technology context", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": "# Stack\n\nUse Node.js.\n"
  });
  const fakeBin = path.join(root, "fake-stack-bin");
  await fs.mkdir(fakeBin, { recursive: true });
  const fakeCodex = `#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const output = args[args.indexOf("--output-last-message") + 1];
fs.writeFileSync(path.join(process.cwd(), "genesis/stack.md"), ${JSON.stringify(`# Stack

## Provided

Use Node.js.

## Environment

- No environment variables were supplied.

## Decided

- Use ECMAScript modules.

### Genesis structure

- Executable tool configuration is a Program primary.

### Commands

- Develop \`application\`: \`node\` \`src/index.js\`
- Verify \`syntax\`: \`node\` \`--check\` \`src/index.js\`
`)});
fs.writeFileSync(output, JSON.stringify({
  status: "updated",
  mode: "RESOLVE_STACK",
  summary: "Expanded stack context.",
  programChanges: [],
  implementationChanges: [],
  preservedImplementationDetails: [],
  sharedDefinitionProposals: [],
  diagnostics: [],
  verificationPerformed: [],
  verificationStillRequired: []
}));
`;
  const fakeExecutable = path.join(fakeBin, "codex");
  await fs.writeFile(fakeExecutable, fakeCodex, { mode: 0o755 });
  const result = await executeFile(process.execPath, [
    executable,
    "stack",
    "resolve",
    "--project-root",
    root,
    "--json"
  ], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${fakeBin}:${process.env.PATH}`
    }
  });
  assert.equal(result.stderr, "");
  const resolved = JSON.parse(result.stdout);
  assert.equal(resolved.applied, true);
  assert.match(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    /### Genesis structure/u
  );
});

test("the executable returns the strict author prompt", async () => {
  const result = await executeFile(process.execPath, [executable, "author-prompt"], {
    encoding: "utf8",
    maxBuffer: 2 * 1024 * 1024
  });
  assert.match(result.stdout, /THE GOLDEN MODULE RULE/u);
  assert.match(result.stdout, /#### Parameters/u);
  assert.match(result.stdout, /Tests never count as consumers/u);
});

test("the executable returns the project-agent workflow prompt", async () => {
  const result = await executeFile(process.execPath, [executable, "agent-prompt"], {
    encoding: "utf8",
    maxBuffer: 2 * 1024 * 1024
  });
  assert.match(result.stdout, /project-development agent/u);
  assert.match(result.stdout, /genesis init/u);
  assert.match(result.stdout, /implementation defect/u);
  assert.match(result.stdout, /After every direct managed-implementation change/u);
  assert.match(result.stdout, /run synchronization again and require it to[\s\S]*converge/u);
  assert.match(result.stdout, /never infer a convention from physical proximity/u);
});

test("JSON-lines mode emits one machine-readable final result", async (t) => {
  const root = await createGitProject(t);
  const result = await executeFile(process.execPath, [
    executable,
    "check",
    "--project-root",
    root,
    "--jsonl"
  ], { encoding: "utf8" });
  assert.equal(result.stderr, "");
  const lines = result.stdout.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].type, "genesis.result");
  assert.equal(lines[0].command, "check");
  assert.equal(lines[0].result.stack.path, "genesis/stack.md");
});

test("invalid CLI options fail with a stable readable diagnostic", async () => {
  await assert.rejects(
    executeFile(process.execPath, [executable, "sync", "--unknown"], {
      encoding: "utf8"
    }),
    (error) => error.code === 1 &&
      /^[^\n]+: Unknown option: --unknown\n$/u.test(error.stderr)
  );
});

test("init defaults its project root to cwd in an unborn Git repository", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "genesis-cli-unborn-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await executeFile("git", ["init", "--quiet"], {
    cwd: root,
    encoding: "utf8"
  });

  await assert.rejects(
    executeFile(process.execPath, [executable, "init"], {
      cwd: root,
      encoding: "utf8"
    }),
    (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /^STACK_REQUIRED: Genesis requires genesis\/stack\.md/u);
      assert.doesNotMatch(error.stderr, /GIT_EXEC_FAILED/u);
      return true;
    }
  );
});

test("interactive reasoning progress uses color instead of Markdown bold markers", async (t) => {
  const root = await createGitProject(t);
  const fakeBin = path.join(root, "fake-bin");
  await fs.mkdir(fakeBin, { recursive: true });
  const initializedStack = `# Stack

## Provided

- Use JavaScript modules running on Node.js.

## Environment

- No environment variables were supplied.

## Decided

- Keep test fixtures dependency-free.

### Commands

- Develop \`application\`: \`node\` \`./bin/example.js\`
- Verify \`syntax\`: \`node\` \`--check\` \`./bin/example.js\`
`;
  const fakeCodex = `#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const prompt = fs.readFileSync(0, "utf8");
const args = process.argv.slice(2);
const output = args[args.indexOf("--output-last-message") + 1];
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
  fs.writeFileSync(path.join(process.cwd(), "genesis/stack.md"), ${JSON.stringify(initializedStack)});
  fs.mkdirSync(path.join(process.cwd(), "bin"), { recursive: true });
  fs.writeFileSync(path.join(process.cwd(), "bin/example.js"), "#!/usr/bin/env node\\nprocess.exitCode = 0;\\n");
  fs.chmodSync(path.join(process.cwd(), "bin/example.js"), 0o755);
  fs.writeFileSync(path.join(process.cwd(), ".gitignore"), "node_modules/\\ndist/\\n");
  fs.writeFileSync(path.join(process.cwd(), "package.json"), JSON.stringify({
    name: "colored-progress-fixture",
    private: true,
    type: "module",
    bin: { example: "./bin/example.js" }
  }, null, 2) + "\\n");
} else if (planning) {
  fs.mkdirSync(path.join(process.cwd(), ".genesis"), { recursive: true });
  fs.writeFileSync(path.join(process.cwd(), ".genesis/conversion-proposal.json"), JSON.stringify({
    schemaVersion: 1,
    status: "ready",
    summary: "Use the command as the one public module.",
    modules: [{
      genesisFile: "genesis/bin/example.js.md",
      primary: "bin/example.js",
      files: [{ source: "bin/example.js", target: "bin/example.js", role: "primary" }],
      publicSymbols: [{ name: "example", kind: "command", reason: "package executable boundary" }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The executable is the external application boundary."
    }],
    finalArtifacts: [],
    diagnostics: []
  }, null, 2) + "\\n");
} else if (drafting) {
  fs.mkdirSync(path.join(process.cwd(), "genesis/bin"), { recursive: true });
  fs.writeFileSync(path.join(process.cwd(), "genesis/bin/example.js.md"), ${JSON.stringify(COMMAND_PROGRAM)});
} else if (aligning) {
  // The framework-native command implementation already matches Program.
}
process.stdout.write(JSON.stringify({
  type: "item.completed",
  item: { type: "reasoning", text: "**Planning colored output**" }
}) + "\\n");
fs.writeFileSync(output, JSON.stringify({
  status: reviewing ? "unchanged" : "updated",
  mode,
  summary: "Prepared the candidate.",
  programChanges: drafting ? ["Created Program."] : [],
  implementationChanges: constructing ? ["Created implementation."] : [],
  preservedImplementationDetails: [],
  sharedDefinitionProposals: [],
  diagnostics: [],
  verificationPerformed: [],
  verificationStillRequired: []
}));
`;
  const fakeExecutable = path.join(fakeBin, "codex");
  await fs.writeFile(fakeExecutable, fakeCodex, { mode: 0o755 });
  const colorEnvironment = { ...process.env };
  delete colorEnvironment.NO_COLOR;

  const result = await executeFile(process.execPath, [
    executable,
    "init",
    "--project-root",
    root,
    "--dry-run"
  ], {
    encoding: "utf8",
    env: {
      ...colorEnvironment,
      FORCE_COLOR: "1",
      PATH: `${fakeBin}:${process.env.PATH}`
    }
  });

  assert.match(
    result.stderr,
    /\u001b\[36mPlanning colored output\u001b\[0m/u
  );
  assert.doesNotMatch(result.stderr, /\*\*Planning colored output\*\*/u);
});

test("sync tells the CLI user to import an unowned implementation explicitly", async (t) => {
  const root = await createGitProject(t, {
    "src/line-total.js":
      "export function lineTotal(price, quantity) { return price * quantity; }\n"
  });
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "sync",
      "src/line-total.js",
      "--project-root",
      root,
      "--json"
    ], { encoding: "utf8" }),
    (error) => {
      assert.equal(error.code, 1);
      const diagnostic = JSON.parse(error.stderr);
      assert.equal(diagnostic.code, "UNOWNED_IMPLEMENTATION");
      assert.match(
        diagnostic.details.guidance,
        /genesis import src\/line-total\.js/u
      );
      return true;
    }
  );
});

test("status on a wide module emits no process-listener warning", async (t) => {
  const files = {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  };
  for (let index = 0; index < 12; index += 1) {
    files[`src/greet/private-${index}.js`] = `export const privateValue${index} = ${index};\n`;
  }
  const root = await createGitProject(t, files, { exports: "./src/greet.js" });
  const result = await executeFile(process.execPath, [
    executable,
    "status",
    "genesis/src/greet.js.md",
    "--project-root",
    root,
    "--json"
  ], { encoding: "utf8" });
  assert.equal(result.stderr, "");
  assert.equal(JSON.parse(result.stdout).mode, "NO_CHANGE");
});

test("convert accepts multiple adoption scopes and emits its deterministic plan", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js": "export function greet(name) { return `Hello, ${name}!`; }\n"
  }, {
    exports: "./src/greet.js"
  });
  const result = await executeFile(process.execPath, [
    executable,
    "convert",
    "genesis/src/greet.js.md",
    "src/greet.js",
    "--project-root",
    root,
    "--json"
  ], { encoding: "utf8" });
  assert.equal(result.stderr, "");
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.status, "planned");
  assert.deepEqual(plan.scopes.map((scope) => scope.path), [
    "genesis/src/greet.js.md",
    "src/greet.js"
  ]);
  assert.equal(plan.semanticProposal, null);
});
