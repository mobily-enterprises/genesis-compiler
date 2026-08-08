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
  assert.match(result.stdout, /genesis realization <program-or-implementation>/u);
  assert.match(result.stdout, /genesis sync --changed/u);
  assert.match(result.stdout, /genesis convert \[path\.\.\.\] --write/u);
  assert.match(result.stdout, /genesis convert --resume/u);
  assert.match(result.stdout, /genesis convert --abort/u);
  assert.match(result.stdout, /genesis move <module> <new-Program-path>/u);
  assert.match(
    result.stdout,
    /genesis rebind <module> --target <implementation>/u
  );
  assert.match(result.stdout, /genesis rebind --resume/u);
  assert.match(result.stdout, /genesis rebind --abort/u);
  assert.match(result.stdout, /genesis remove <module> --write/u);
  assert.match(result.stdout, /genesis init/u);
  assert.match(result.stdout, /genesis stack init/u);
  assert.match(result.stdout, /genesis stack list/u);
  assert.match(result.stdout, /genesis stack add <piece\.\.\.>/u);
  assert.match(result.stdout, /genesis stack resolve/u);
  assert.match(result.stdout, /genesis seed-stack \[piece\.\.\.\]/u);
  assert.match(result.stdout, /genesis seed-stack --abort/u);
  assert.match(result.stdout, /genesis check --realized/u);
  assert.match(result.stdout, /genesis agent-prompt/u);
  assert.match(result.stdout, /--hint <text>/u);
  assert.match(result.stdout, /--jsonl/u);
  assert.match(result.stdout, /genesis help --verbose/u);
  assert.equal(result.stderr, "");
});

test("verbose help explains every command and provides miniature tutorials", async () => {
  const result = await executeFile(process.execPath, [
    executable,
    "help",
    "--verbose"
  ], {
    encoding: "utf8",
    env: {
      ...process.env,
      FORCE_COLOR: "0"
    }
  });

  const commands = [
    "genesis stack init",
    "genesis stack list",
    "genesis stack add <piece...>",
    "genesis seed-stack [piece...]",
    "genesis seed-stack --resume",
    "genesis seed-stack --abort",
    "genesis stack resolve",
    "genesis init",
    "genesis init --resume",
    "genesis init --abort",
    "genesis import <implementation>",
    "genesis convert [path...]",
    "genesis convert [path...] --write",
    "genesis convert --resume",
    "genesis convert --abort",
    "genesis move <module> <new-Program-path>",
    "genesis rebind <module> --target <implementation> [--environment <id>]",
    "genesis rebind <module> --target <implementation> [--environment <id>] --write",
    "genesis rebind --resume",
    "genesis rebind --abort",
    "genesis remove <module>",
    "genesis remove <module> --write",
    "genesis realization <program-or-implementation>",
    "genesis status <program-or-implementation>",
    "genesis <program-or-implementation>",
    "genesis sync <program-or-implementation>",
    "genesis compile <Program>",
    "genesis sync --changed",
    "genesis check",
    "genesis check --realized",
    "genesis author-prompt",
    "genesis agent-prompt"
  ];
  let previousCommandIndex = -1;
  for (const command of commands) {
    const signature = new RegExp(
      `^\\s*${command.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}\\s*$`,
      "mu"
    );
    const match = signature.exec(result.stdout);
    assert.ok(match, `Missing verbose-help command: ${command}`);
    const commandIndex = match.index;
    assert.ok(
      commandIndex > previousCommandIndex,
      `${command} must follow the preceding workflow command`
    );
    previousCommandIndex = commandIndex;
  }
  assert.match(result.stdout, /(?:START|CREATE) A NEW PROJECT/iu);
  assert.match(result.stdout, /Make a web app/u);
  assert.match(result.stdout, /genesis init/u);
  assert.match(
    result.stdout,
    /genesis (?:sync )?genesis\/[a-z0-9./_-]+\.md/iu
  );
  assert.match(result.stdout, /--hint <text>/u);
  assert.match(result.stdout, /ADOPT AN EXISTING PROJECT/iu);
  assert.match(result.stdout, /genesis convert --write/u);
  assert.doesNotMatch(result.stdout, /\u001b\[/u);
  assert.equal(result.stderr, "");

  const alias = await executeFile(process.execPath, [
    executable,
    "--help",
    "--verbose"
  ], {
    encoding: "utf8",
    env: {
      ...process.env,
      FORCE_COLOR: "0"
    }
  });
  assert.equal(alias.stdout, result.stdout);
  assert.equal(alias.stderr, "");
});

test("stack list describes the deterministic built-in catalog without a project", async () => {
  const result = await executeFile(process.execPath, [
    executable,
    "stack",
    "list",
    "--json"
  ], { encoding: "utf8" });
  assert.equal(result.stderr, "");
  const value = JSON.parse(result.stdout);
  assert.equal(value.mode, "LIST_STACK_PIECES");
  assert.deepEqual(
    value.pieces.map(({ id }) => id),
    ["jskit", "jskit-mysql", "mysql", "nodejs"]
  );
  for (const piece of value.pieces) {
    assert.match(piece.description, /\S/u);
  }

  const human = await executeFile(process.execPath, [
    executable,
    "stack",
    "list"
  ], {
    encoding: "utf8",
    env: {
      ...process.env,
      FORCE_COLOR: "0"
    }
  });
  assert.match(human.stdout, /nodejs[\s\S]{0,40}Node\.js runtime/u);
  assert.match(human.stdout, /requires:\s*nodejs/iu);
  assert.doesNotMatch(human.stdout, /\u001b\[/u);
  assert.equal(human.stderr, "");

  const colorEnvironment = {
    ...process.env,
    FORCE_COLOR: "1"
  };
  delete colorEnvironment.NO_COLOR;
  const colored = await executeFile(process.execPath, [
    executable,
    "stack",
    "list"
  ], {
    encoding: "utf8",
    env: colorEnvironment
  });
  assert.match(colored.stdout, /\u001b\[[0-9;]*m/u);
  const uncolored = colored.stdout.replace(/\u001b\[[0-9;]*m/gu, "");
  assert.match(uncolored, /jskit[\s\S]{0,200}requires:\s*nodejs/iu);
  assert.match(uncolored, /4 stack pieces\.?/iu);
  assert.equal(colored.stderr, "");
});

test("stack init creates its skeleton through the CLI", async (t) => {
  const root = await createGitProject(t);
  await fs.rm(path.join(root, "genesis/stack.md"));
  const result = await executeFile(process.execPath, [
    executable,
    "stack",
    "init",
    "--project-root",
    root,
    "--json"
  ], { encoding: "utf8" });
  assert.equal(result.stderr, "");
  assert.equal(JSON.parse(result.stdout).mode, "INITIALIZE_STACK");
  assert.equal(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    "# Stack\n\n## Provided\n"
  );

  await fs.rm(path.join(root, "genesis/stack.md"));
  const human = await executeFile(process.execPath, [
    executable,
    "stack",
    "init",
    "--project-root",
    root
  ], {
    encoding: "utf8",
    env: {
      ...process.env,
      FORCE_COLOR: "0"
    }
  });
  assert.equal(human.stderr, "");
  assert.equal(
    human.stdout.match(/Created genesis\/stack\.md\./gu)?.length,
    1
  );
  assert.match(human.stdout, /Describe the application under ## Provided/u);

  await fs.rm(path.join(root, "genesis/stack.md"));
  const jsonl = await executeFile(process.execPath, [
    executable,
    "stack",
    "init",
    "--project-root",
    root,
    "--jsonl"
  ], { encoding: "utf8" });
  assert.equal(jsonl.stderr, "");
  const records = jsonl.stdout.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(records.filter(({ code }) => code === "STACK_INITIALIZED").length, 1);
  assert.equal(records.at(-1).type, "genesis.result");
});

test("seed-stack abort reaches the stack-seeding lifecycle", async (t) => {
  const root = await createGitProject(t);
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "seed-stack",
      "--abort",
      "--project-root",
      root
    ], { encoding: "utf8" }),
    (error) => (
      error.code === 1
      && /STACK_SEED_RUN_REQUIRED/u.test(error.stderr)
      && !/CLI_OPTION_NOT_APPLICABLE/u.test(error.stderr)
    )
  );
});

test("stack add composes a known dependency closure without invoking Codex", async (t) => {
  const root = await createGitProject(t);
  const result = await executeFile(process.execPath, [
    executable,
    "stack",
    "add",
    "jskit-mysql",
    "--project-root",
    root,
    "--json"
  ], { encoding: "utf8" });
  assert.equal(result.stderr, "");
  const value = JSON.parse(result.stdout);
  assert.equal(value.mode, "ADD_STACK_PIECES");
  assert.deepEqual(value.added, [
    "nodejs",
    "jskit",
    "mysql",
    "jskit-mysql"
  ]);
  assert.match(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    /- `jskit-mysql` from `builtin:jskit-mysql`/u
  );
});

test("stack resolve maps Make a web app to the registered web recipe without Codex", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": "# Stack\n\n## Provided\n\nMake a web app.\n"
  });
  const fakeBin = path.join(root, "fake-no-ai-bin");
  await fs.mkdir(fakeBin, { recursive: true });
  await fs.writeFile(
    path.join(fakeBin, "codex"),
    "#!/bin/sh\nprintf 'unexpected Codex invocation\\n' >&2\nexit 97\n",
    { mode: 0o755 }
  );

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
  assert.equal(resolved.selection.recipe, "web-application");
  assert.deepEqual(resolved.composition.components, [
    "nodejs",
    "jskit",
    "mysql",
    "jskit-mysql"
  ]);
});

test("stack resolve mechanically composes an explicitly named registered runtime", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": "# Stack\n\nUse Node.js.\n"
  });
  const result = await executeFile(process.execPath, [
    executable,
    "stack",
    "resolve",
    "--project-root",
    root,
    "--json"
  ], { encoding: "utf8" });
  assert.equal(result.stderr, "");
  const resolved = JSON.parse(result.stdout);
  assert.equal(resolved.applied, true);
  assert.equal(resolved.selection.method, "registered-alias");
  assert.deepEqual(resolved.composition.components, ["nodejs"]);
  assert.match(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    /- `nodejs` from `builtin:nodejs`/u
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

test("check distinguishes valid prose from complete realization through the CLI", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "genesis-cli-program-only-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await executeFile("git", ["init", "--quiet"], { cwd: root });
  await fs.mkdir(path.join(root, "genesis"), { recursive: true });
  await fs.writeFile(path.join(root, "genesis/greeting.md"), `# Greeting service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`greet()\`

#### Parameters

No parameters.

#### What it does

It produces a greeting.

#### Returns

The greeting as text.
`, "utf8");

  const ordinary = await executeFile(process.execPath, [
    executable,
    "check",
    "--project-root",
    root,
    "--json"
  ], { encoding: "utf8" });
  const ordinaryResult = JSON.parse(ordinary.stdout);
  assert.equal(ordinaryResult.status, "ok");
  assert.equal(ordinaryResult.program, "ok");
  assert.equal(ordinaryResult.realization, "incomplete");

  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "check",
      "--realized",
      "--project-root",
      root,
      "--json"
    ], { encoding: "utf8" }),
    (error) => {
      assert.equal(error.code, 2);
      const strict = JSON.parse(error.stdout);
      assert.equal(strict.status, "invalid");
      assert.equal(strict.program, "ok");
      assert.equal(strict.realization, "incomplete");
      return true;
    }
  );
});

test("invalid CLI options fail with a stable readable diagnostic", async () => {
  await assert.rejects(
    executeFile(process.execPath, [executable, "sync", "--unknown"], {
      encoding: "utf8"
    }),
    (error) => (
      error.code === 1
      && /^CLI_UNKNOWN_OPTION:.*--unknown/mu.test(error.stderr)
    )
  );
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "convert",
      "--resume",
      "--dry-run"
    ], {
      encoding: "utf8"
    }),
    (error) => (
      error.code === 1
      && /^CLI_CONFLICTING_OPTIONS:/u.test(error.stderr)
    )
  );
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "convert",
      "src",
      "--abort"
    ], {
      encoding: "utf8"
    }),
    (error) => (
      error.code === 1
      && /^CLI_PATH_WITH_ABORT:/u.test(error.stderr)
    )
  );
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "move",
      "src/value.js"
    ], {
      encoding: "utf8"
    }),
    (error) => (
      error.code === 1
      && /^CLI_MISSING_PATH:/u.test(error.stderr)
    )
  );
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "rebind",
      "genesis/catalog.md"
    ], {
      encoding: "utf8"
    }),
    (error) => (
      error.code === 1
      && /^CLI_MISSING_OPTION:/u.test(error.stderr)
    )
  );
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "rebind",
      "--resume",
      "--target",
      "src/catalog.py"
    ], {
      encoding: "utf8"
    }),
    (error) => (
      error.code === 1
      && /^CLI_OPTION_NOT_APPLICABLE:/u.test(error.stderr)
    )
  );
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "sync",
      "--changed",
      "--hint",
      "The generator created one stock feature."
    ], {
      encoding: "utf8"
    }),
    (error) => (
      error.code === 1
      && /^CLI_OPTION_NOT_APPLICABLE:/u.test(error.stderr)
    )
  );
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "sync",
      "genesis/greeting.md",
      "--realized"
    ], { encoding: "utf8" }),
    (error) => (
      error.code === 1
      && /^CLI_OPTION_NOT_APPLICABLE:/u.test(error.stderr)
    )
  );
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "check",
      "genesis/greeting.md",
      "--realized"
    ], { encoding: "utf8" }),
    (error) => (
      error.code === 1
      && /^CLI_EXTRA_PATH:/u.test(error.stderr)
    )
  );
});

test("one-module CLI synchronization accepts ordered compilation hints", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js":
      "export function greet(name) { return `Hello, ${name}!`; }\n"
  });
  const result = await executeFile(process.execPath, [
    executable,
    "sync",
    "genesis/src/greet.js.md",
    "--project-root",
    root,
    "--hint",
    "The native generator created this established module.",
    "--hint",
    "Keep the generated package layout.",
    "--json"
  ], {
    encoding: "utf8"
  });
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.mode, "NO_CHANGE");
  assert.equal(parsed.status, "unchanged");
  assert.equal(result.stderr, "");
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
      assert.match(error.stderr, /^STACK_REQUIRED:.*genesis\/stack\.md/iu);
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
      boundary: "external",
      boundaryEvidence: [
        {
          kind: "package-export",
          source: "package.json",
          reason: "The package manifest exposes bin/example.js."
        },
        {
          kind: "command",
          source: "bin/example.js",
          reason: "bin/example.js is an executable process entrypoint."
        }
      ],
      files: [{ source: "bin/example.js", target: "bin/example.js", role: "primary" }],
      publicSymbols: [{
        name: "example",
        kind: "command",
        reason: "package executable boundary",
        evidence: [{
          kind: "command",
          source: "bin/example.js",
          reason: "bin/example.js is an executable process entrypoint."
        }]
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: "The executable is the external application boundary."
    }],
    finalArtifacts: [{
      path: "fake-bin/codex",
      reason: "The test harness executable remains outside managed application source."
    }],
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
    "--hint",
    "A native generator established this module pair.",
    "--project-root",
    root,
    "--json"
  ], { encoding: "utf8" });
  assert.equal(result.stderr, "");
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.status, "planned");
  assert.deepEqual(plan.compilationHints, [
    "A native generator established this module pair."
  ]);
  assert.deepEqual(plan.scopes.map((scope) => scope.path), [
    "genesis/src/greet.js.md",
    "src/greet.js"
  ]);
  assert.equal(plan.semanticProposal, null);
});
