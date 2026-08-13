import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { runCli } from "../src/cli.js";
import { sha256, stableJson } from "../src/index/utils.js";
import {
  COMMAND_PROGRAM,
  GREETING_PROGRAM,
  createGitProject,
  writeFixtureProgramReceipt,
  writeFiles
} from "./oracle-helpers.js";

const executeFile = promisify(execFile);
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const executable = path.join(packageRoot, "bin/genesis.js");

function executeWithEarlyStdoutClose(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [executable, ...args], {
      cwd: packageRoot,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdoutBytes = 0;
    const stderr = [];
    child.stdout.once("data", (chunk) => {
      stdoutBytes += chunk.length;
      child.stdout.destroy();
    });
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({
      code,
      signal,
      stderr: Buffer.concat(stderr).toString("utf8"),
      stdoutBytes
    }));
  });
}

async function createAgentDocsNodePath(t) {
  const dependencyRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "genesis-cli-agent-docs-")
  );
  t.after(() => fs.rm(dependencyRoot, { recursive: true, force: true }));
  const packageDirectory = path.join(
    dependencyRoot,
    "node_modules/@jskit-ai/agent-docs"
  );
  await fs.mkdir(path.join(packageDirectory, "skills/jskit"), {
    recursive: true
  });
  await fs.writeFile(
    path.join(packageDirectory, "package.json"),
    `${JSON.stringify({
      name: "@jskit-ai/agent-docs",
      version: "0.1.114"
    })}\n`
  );
  await fs.writeFile(
    path.join(packageDirectory, "skills/jskit/SKILL.md"),
    `---
name: jskit
description: Build, extend, troubleshoot, review, and verify JSKIT applications.
---

# JSKIT

Use JSKIT's native CLI and managed application conventions.
`
  );
  return path.join(dependencyRoot, "node_modules");
}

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
  assert.match(result.stdout, /genesis binding <program-or-implementation>/u);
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
  assert.match(result.stdout, /genesis realize \[Program\]/u);
  assert.match(result.stdout, /genesis realize --write/u);
  assert.match(result.stdout, /genesis realize \[Program\] --in-place/u);
  assert.doesNotMatch(result.stdout, /genesis realize --resume/u);
  assert.match(result.stdout, /genesis realize --abort/u);
  assert.doesNotMatch(result.stdout, /^\s*genesis init(?:\s|$)/mu);
  assert.match(result.stdout, /genesis blueprint init/u);
  assert.match(result.stdout, /^\s*genesis program$/mu);
  assert.doesNotMatch(result.stdout, /genesis program --resume/u);
  assert.match(result.stdout, /genesis program --write/u);
  assert.match(result.stdout, /genesis program --abort/u);
  assert.match(result.stdout, /^\s*genesis update$/mu);
  assert.match(result.stdout, /genesis update --resolve-from <blueprint\|program>/u);
  assert.match(result.stdout, /^\s*genesis next$/mu);
  assert.match(result.stdout, /genesis next --resolve-from <blueprint\|program>/u);
  assert.match(result.stdout, /genesis sway <guidance\.\.\.>/u);
  assert.match(result.stdout, /^\s*genesis interrupt$/mu);
  assert.match(result.stdout, /genesis stack init/u);
  assert.match(result.stdout, /genesis stack list/u);
  assert.match(result.stdout, /genesis stack add <piece\.\.\.>/u);
  assert.doesNotMatch(result.stdout, /genesis stack resolve/u);
  assert.doesNotMatch(result.stdout, /genesis seed-stack/u);
  assert.match(result.stdout, /genesis check --write/u);
  assert.match(result.stdout, /genesis check --realized/u);
  assert.match(result.stdout, /genesis agent-prompt/u);
  assert.match(result.stdout, /--hint <text>/u);
  assert.match(result.stdout, /--codex-app-server <unix:\/\/\.\.\.>/u);
  assert.match(result.stdout, /--codex-session <thread-id>/u);
  assert.doesNotMatch(
    result.stdout,
    /bounded realization evidence|different explicit realization|Missing realization/u,
  );
  assert.doesNotMatch(result.stdout, /--registered-node-runtime-root/u);
  assert.match(result.stdout, /--jsonl/u);
  assert.match(result.stdout, /genesis help --verbose/u);
  assert.equal(result.stderr, "");
});

test("the executable treats an early stdout consumer close as a clean pipe end", async () => {
  const result = await executeWithEarlyStdoutClose(["help", "--verbose"]);

  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.signal, null);
  assert.equal(result.stdoutBytes > 0, true);
  assert.doesNotMatch(result.stderr, /EPIPE|Unhandled 'error' event|node:events/u);
});

test("the executable does not swallow genuine stdout errors", async () => {
  const injected = [
    `process.argv = [process.execPath, ${JSON.stringify(executable)}, "--help"];`,
    "setImmediate(() => {",
    "  const error = Object.assign(new Error('synthetic stdout failure'), { code: 'EIO' });",
    "  process.stdout.emit('error', error);",
    "});",
    `await import(${JSON.stringify(new URL("../bin/genesis.js", import.meta.url).href)});`,
    ""
  ].join("\n");

  await assert.rejects(
    executeFile(process.execPath, ["--input-type=module", "--eval", injected], {
      cwd: packageRoot,
      encoding: "utf8"
    }),
    (error) => (
      error.code === 1
      && /synthetic stdout failure/u.test(error.stderr)
      && /code: 'EIO'/u.test(error.stderr)
    )
  );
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
    "genesis blueprint init",
    "genesis program",
    "genesis program --write",
    "genesis program --abort",
    "genesis update",
    "genesis update --resolve-from <blueprint|program>",
    "genesis update --write",
    "genesis update --abort",
    "genesis next",
    "genesis next --resolve-from <blueprint|program>",
    "genesis sway <guidance...>",
    "genesis interrupt",
    "genesis stack init",
    "genesis stack list",
    "genesis stack add <piece...>",
    "genesis realize [Program]",
    "genesis realize [Program] --in-place",
    "genesis realize --write",
    "genesis realize --abort",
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
    "genesis binding <program-or-implementation>",
    "genesis status <program-or-implementation>",
    "genesis <program-or-implementation>",
    "genesis sync <program-or-implementation>",
    "genesis compile <Program>",
    "genesis sync --changed",
    "genesis check",
    "genesis check --write",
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
  assert.match(result.stdout, /genesis\/blueprint\.md/u);
  assert.match(result.stdout, /genesis program --write/u);
  assert.match(result.stdout, /stack-independent|select technology independently/iu);
  assert.match(result.stdout, /genesis realize --write/u);
  assert.doesNotMatch(result.stdout, /genesis realize --resume/u);
  assert.doesNotMatch(result.stdout, /--registered-node-runtime-root/u);
  assert.match(result.stdout, /observable public behavior/iu);
  assert.match(
    result.stdout,
    /genesis (?:realize|sync) genesis\/[a-z0-9./_-]+\.md/iu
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
    "# Stack\n\n## Components\n"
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
  assert.match(human.stdout, /Select registered components with `genesis stack add <piece\.\.\.>`/u);
  assert.match(human.stdout, /Product behavior belongs in genesis\/blueprint\.md and Program/u);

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

test("blueprint init creates its skeleton once through human, JSON, and JSON-lines output", async (t) => {
  const root = await createGitProject(t);
  const blueprintPath = path.join(root, "genesis/blueprint.md");

  const preview = await executeFile(process.execPath, [
    executable,
    "blueprint",
    "init",
    "--project-root",
    root,
    "--dry-run",
    "--json"
  ], { encoding: "utf8" });
  const previewValue = JSON.parse(preview.stdout);
  assert.equal(previewValue.mode, "INITIALIZE_BLUEPRINT");
  assert.equal(previewValue.applied, false);
  await assert.rejects(fs.access(blueprintPath), (error) => error.code === "ENOENT");

  const human = await executeFile(process.execPath, [
    executable,
    "blueprint",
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
  assert.equal(human.stdout.match(/Created genesis\/blueprint\.md\./gu)?.length, 1);
  assert.match(human.stdout, /Describe the complete current product after the title/u);
  assert.equal(await fs.readFile(blueprintPath, "utf8"), "# Blueprint\n\n");

  await fs.rm(blueprintPath);
  const json = await executeFile(process.execPath, [
    executable,
    "blueprint",
    "init",
    "--project-root",
    root,
    "--json"
  ], { encoding: "utf8" });
  assert.equal(json.stderr, "");
  assert.equal(JSON.parse(json.stdout).mode, "INITIALIZE_BLUEPRINT");

  await fs.rm(blueprintPath);
  const jsonl = await executeFile(process.execPath, [
    executable,
    "blueprint",
    "init",
    "--project-root",
    root,
    "--jsonl"
  ], { encoding: "utf8" });
  assert.equal(jsonl.stderr, "");
  const records = jsonl.stdout.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(records.filter(({ code }) => code === "BLUEPRINT_INITIALIZED").length, 1);
  assert.equal(records.at(-1).type, "genesis.result");
  assert.equal(records.at(-1).command, "blueprint");

  await assert.rejects(
    executeFile(process.execPath, [executable, "blueprint", "unknown"], {
      encoding: "utf8"
    }),
    (error) => error.code === 1 && /^CLI_BLUEPRINT_ACTION_REQUIRED:/u.test(error.stderr)
  );
  await assert.rejects(
    executeFile(process.execPath, [executable, "blueprint", "init", "--write"], {
      encoding: "utf8"
    }),
    (error) => error.code === 1 && /^CLI_OPTION_NOT_APPLICABLE:/u.test(error.stderr)
  );
});

test("next executes one transition while check stays read-only until explicit repair", async (t) => {
  const nextRoot = await createGitProject(t);
  const next = await executeFile(process.execPath, [
    executable,
    "next",
    "--project-root",
    nextRoot,
    "--json"
  ], { encoding: "utf8" });
  const nextValue = JSON.parse(next.stdout);
  assert.equal(nextValue.mode, "NEXT_PROJECT");
  assert.equal(nextValue.transition.id, "initialize-blueprint");
  assert.equal(
    await fs.readFile(path.join(nextRoot, "genesis/blueprint.md"), "utf8"),
    "# Blueprint\n\n"
  );
  await assert.rejects(
    fs.access(path.join(nextRoot, ".genesis/program.json")),
    (error) => error.code === "ENOENT"
  );

  const checkRoot = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM
  }, { exports: "./src/greet.js" });
  const projectionPath = path.join(
    checkRoot,
    ".genesis/index/src/greet.js.md.json"
  );
  const readOnly = await executeFile(process.execPath, [
    executable,
    "check",
    "--project-root",
    checkRoot,
    "--json"
  ], { encoding: "utf8" });
  assert.equal(JSON.parse(readOnly.stdout).files[0].projectionUpdated, false);
  await assert.rejects(fs.access(projectionPath), (error) => error.code === "ENOENT");

  const repaired = await executeFile(process.execPath, [
    executable,
    "check",
    "--write",
    "--project-root",
    checkRoot,
    "--json"
  ], { encoding: "utf8" });
  assert.equal(JSON.parse(repaired.stdout).files[0].projectionUpdated, true);
  await fs.access(projectionPath);
});

test("human check and update output expose exact structured review boundaries", async (t) => {
  const blueprintOnly = await createGitProject(t, {
    "genesis/blueprint.md": "# Blueprint\n\nProvide a greeting.\n"
  });
  const checked = await executeFile(process.execPath, [
    executable,
    "check",
    "--project-root",
    blueprintOnly
  ], { encoding: "utf8" });
  assert.match(checked.stdout, /Program structure: ok/u);
  assert.match(checked.stdout, /Machine structure: complete/u);
  assert.match(checked.stdout, /Program state: missing/u);
  assert.match(checked.stdout, /genesis program --write \(review required\)/u);
  assert.match(checked.stdout, /Next command: genesis next/u);

  const conflict = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM
  }, { exports: "./src/greet.js" });
  await writeFixtureProgramReceipt(conflict, "Provide a greeting.");
  await writeFiles(conflict, {
    "genesis/blueprint.md": "# Blueprint\n\nProvide a warm greeting.\n",
    "genesis/src/greet.js.md": GREETING_PROGRAM.replace("greeting", "warm greeting")
  });
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "update",
      "--project-root",
      conflict
    ], { encoding: "utf8" }),
    (error) => (
      error.code === 2
      && /Choice: genesis update --resolve-from blueprint/u.test(error.stdout)
      && /Choice: genesis update --resolve-from program/u.test(error.stdout)
    )
  );
});

test("resolve-from is bounded to update and a current next conflict", async (t) => {
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "check",
      "--resolve-from",
      "blueprint"
    ], { encoding: "utf8" }),
    (error) => error.code === 1 && /^CLI_OPTION_NOT_APPLICABLE:/u.test(error.stderr)
  );
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "next",
      "--resolve-from",
      "neither"
    ], { encoding: "utf8" }),
    (error) => error.code === 1 && /^CLI_INVALID_OPTION_VALUE:/u.test(error.stderr)
  );

  const root = await createGitProject(t, {
    "genesis/blueprint.md": "# Blueprint\n\nProvide a greeting.\n"
  });
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "next",
      "--resolve-from",
      "program",
      "--project-root",
      root
    ], { encoding: "utf8" }),
    (error) => error.code === 1 && /^NEXT_REQUEST_INVALID:/u.test(error.stderr)
  );
});

test("the retired Seed command is not an alias for Blueprint authority", async () => {
  await assert.rejects(
    executeFile(process.execPath, [executable, "seed", "init"], {
      encoding: "utf8",
    }),
    (error) => (
      error.code === 1
      && !/BLUEPRINT_INITIALIZED/u.test(error.stdout || "")
      && !/BLUEPRINT_INITIALIZED/u.test(error.stderr || "")
    ),
  );
});

test("retired stack AI workflows cannot run against a compact ledger", async (t) => {
  const source = "# Stack\n\n## Components\n";
  const root = await createGitProject(t, {
    "genesis/stack.md": source
  });
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "stack",
      "resolve",
      "--project-root",
      root
    ], { encoding: "utf8" }),
    (error) => (
      error.code === 1
      && /^CLI_STACK_ACTION_REQUIRED:/u.test(error.stderr)
    )
  );
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "seed-stack",
      "--resume",
      "--project-root",
      root
    ], { encoding: "utf8" }),
    (error) => (
      error.code === 1
      && /^CLI_OPTION_NOT_APPLICABLE:/u.test(error.stderr)
    )
  );
  assert.equal(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    source
  );
});

test("stack add composes a known dependency closure without invoking Codex", async (t) => {
  const agentDocsNodePath = await createAgentDocsNodePath(t);
  const root = await createGitProject(t, {
    "genesis/blueprint.md": "# Blueprint\n\nBuild a web application with JSKIT and MySQL.\n",
    "genesis/stack.md": "# Stack\n\n## Components\n"
  });
  const result = await executeFile(process.execPath, [
    executable,
    "stack",
    "add",
    "jskit-mysql",
    "--project-root",
    root,
    "--json"
  ], {
    encoding: "utf8",
    env: {
      ...process.env,
      NODE_PATH: agentDocsNodePath
    }
  });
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
  const beforeUnknown = await fs.readFile(
    path.join(root, "genesis/stack.md"),
    "utf8"
  );
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "stack",
      "add",
      "unknown-framework",
      "--project-root",
      root
    ], { encoding: "utf8" }),
    (error) => (
      error.code === 1
      && /STACK_PIECE_UNKNOWN:/u.test(error.stderr)
      && /unsupported in the initial release/u.test(error.stderr)
      && /genesis stack list/u.test(error.stderr)
      && !/seed-stack/u.test(error.stderr)
    )
  );
  assert.equal(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    beforeUnknown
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
  assert.match(result.stdout, /genesis blueprint init/u);
  assert.match(result.stdout, /genesis program --write/u);
  assert.match(result.stdout, /genesis realize --write/u);
  assert.match(result.stdout, /implementation defect/u);
  assert.match(result.stdout, /edit `genesis\/blueprint\.md`[\s\S]*genesis program --write/u);
  assert.match(result.stdout, /accepted, replaceable projection/u);
  assert.match(
    result.stdout,
    /only `### Project` machine facts beneath `## Capabilities`,[\s\S]*`## Commands`/u
  );
  assert.match(result.stdout, /After every direct managed-implementation change/u);
  assert.match(result.stdout, /run synchronization again and require it to[\s\S]*converge/u);
  assert.match(result.stdout, /`CODEX_REASONING_SUMMARY`[\s\S]*prefixed with `genesis:`/u);
  assert.match(result.stdout, /`genesis sway <guidance>`[\s\S]*exact active turn/u);
  assert.doesNotMatch(result.stdout, /For a feature[^\n]*edit Program first/u);
  assert.doesNotMatch(result.stdout, /`## Seeding`|`## Development`|`## Context`|Genesis structure/u);
});

test("sway and interrupt fail clearly when no app-server turn is active", async (t) => {
  const root = await createGitProject(t);
  for (const command of [["sway", "Keep categories optional."], ["interrupt"]]) {
    await assert.rejects(
      executeFile(process.execPath, [
        executable,
        ...command,
        "--project-root",
        root,
        "--jsonl",
      ], { encoding: "utf8" }),
      (error) => {
        assert.equal(error.code, 1);
        const response = JSON.parse(error.stdout.trim());
        assert.equal(response.type, "genesis.error");
        assert.equal(response.diagnostic.code, "GENESIS_ACTIVE_RUN_NOT_FOUND");
        return true;
      },
    );
  }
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

test("binding replaces the old read-only realization command", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js":
      "export function greet(name) { return `Hello, ${name}!`; }\n",
  }, {
    exports: "./src/greet.js",
  });
  const result = await executeFile(process.execPath, [
    executable,
    "binding",
    "genesis/src/greet.js.md",
    "--project-root",
    root,
    "--json",
  ], { encoding: "utf8" });
  const binding = JSON.parse(result.stdout);
  assert.equal(binding.programFile, "genesis/src/greet.js.md");
  assert.equal(binding.primary, "src/greet.js");
  assert.equal(result.stderr, "");

  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "realization",
      "genesis/src/greet.js.md",
    ], { encoding: "utf8" }),
    (error) => (
      error.code === 1
      && /^CLI_UNKNOWN_COMMAND:/u.test(error.stderr)
      && /genesis binding/u.test(error.stderr)
    ),
  );
});

test("CLI model transitions share the published app-server runner and Machine Deslop runner", async (t) => {
  const source = await fs.readFile(new URL("../src/cli.js", import.meta.url), "utf8");
  const executionSource = source.slice(source.indexOf("async function executeCommand"));
  const commandBody = /case "realize":(?<body>[\s\S]*?)case "blueprint":/u.exec(executionSource)?.groups?.body;
  assert.match(commandBody, /realizeProject\(\{/u);
  assert.match(commandBody, /programPaths: inputPath === null \? \[\] : \[inputPath\]/u);
  assert.match(commandBody, /runner: appServerRunner\(\)/u);
  assert.match(commandBody, /deslopRunner: appServerRunner\(\)/u);
  assert.doesNotMatch(
    commandBody,
    /\bresume\b|\bregisteredNodeRuntimeRoot\b/u,
  );
  const expected = new Map([
    ["next", ["runner", "deslopRunner"]],
    ["update", ["runner"]],
    ["convert", ["runner", "deslopRunner"]],
    ["program", ["runner"]],
    ["move", ["deslopRunner"]],
    ["rebind", ["runner", "deslopRunner"]],
    ["sync", ["runner", "deslopRunner"]],
    ["import", ["runner", "deslopRunner"]],
    ["compile", ["runner", "deslopRunner"]],
  ]);
  for (const [command, properties] of expected) {
    const body = new RegExp(
      `case "${command}":[\\s\\S]*?(?=\\n    case "|\\n    default:)`,
      "u",
    ).exec(executionSource)?.[0];
    assert.equal(typeof body, "string", `missing ${command} CLI case`);
    for (const property of properties) {
      assert.match(body, new RegExp(`${property}: appServerRunner\\(\\)`, "u"));
    }
  }

  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js":
      "export function greet(name) { return `Hello, ${name}!`; }\n",
  }, {
    exports: "./src/greet.js",
  });
  const result = await executeFile(process.execPath, [
    executable,
    "realize",
    "--abort",
    "--project-root",
    root,
    "--jsonl",
  ], { encoding: "utf8" });
  assert.equal(result.stderr, "");
  const records = result.stdout.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(records.at(-1).type, "genesis.result");
  assert.equal(records.at(-1).command, "realize");
  assert.equal(records.at(-1).result.status, "unchanged");

  const humanAbort = await executeFile(process.execPath, [
    executable,
    "realize",
    "--abort",
    "--project-root",
    root,
  ], { encoding: "utf8" });
  assert.match(humanAbort.stderr, /^Discarding the private Machine proposal\.\.\.$/mu);
  assert.equal(
    humanAbort.stdout.match(/There is no private Machine proposal to discard\./gu)?.length,
    1,
  );
});

test("CLI model workflows can reuse one explicit app-server and optional session", async (t) => {
  const root = await createGitProject(t);
  const endpoint = `unix://${path.join(root, "codex-app-server.sock")}`;
  const sessionId = "existing_codex_thread_123";

  for (const extraArguments of [
    ["--codex-app-server", endpoint],
    [
      "--codex-app-server",
      endpoint,
      "--codex-session",
      sessionId,
    ],
  ]) {
    const result = await executeFile(process.execPath, [
      executable,
      "realize",
      "--abort",
      "--project-root",
      root,
      ...extraArguments,
      "--json",
    ], { encoding: "utf8" });
    assert.equal(result.stderr, "");
    assert.equal(JSON.parse(result.stdout).status, "unchanged");
  }

  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "realize",
      "--abort",
      "--project-root",
      root,
      "--codex-session",
      sessionId,
    ], { encoding: "utf8" }),
    (error) => (
      error.code === 1
      && /^CLI_CODEX_SESSION_REQUIRES_APP_SERVER:/u.test(error.stderr)
      && /--codex-session requires --codex-app-server/u.test(error.stderr)
    ),
  );

  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "check",
      "--project-root",
      root,
      "--codex-app-server",
      endpoint,
    ], { encoding: "utf8" }),
    (error) => (
      error.code === 1
      && /^CLI_OPTION_NOT_APPLICABLE:/u.test(error.stderr)
    ),
  );

  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "program",
      "--codex-app-server",
    ], { encoding: "utf8" }),
    (error) => (
      error.code === 1
      && /^CLI_MISSING_OPTION_VALUE:/u.test(error.stderr)
    ),
  );

  const source = await fs.readFile(
    new URL("../src/cli.js", import.meta.url),
    "utf8",
  );
  const runnerSetupStart = source.indexOf("const appServerRunner = () =>");
  const runnerSetup = source.slice(
    runnerSetupStart,
    source.indexOf("switch (command)", runnerSetupStart),
  );
  assert.match(runnerSetup, /mode: "shared"/u);
  assert.match(
    runnerSetup,
    /connectSharedCodexAppServer\(\{[\s\S]*endpoint: options\.codexAppServer/u,
  );
  assert.match(runnerSetup, /sessionId: options\.codexSession/u);
});

test("human Codex reasoning summaries render one bullet per nonblank line", async () => {
  const source = await fs.readFile(
    new URL("../src/cli.js", import.meta.url),
    "utf8",
  );
  const formatter = source.slice(
    source.indexOf("function formatProgress"),
    source.indexOf("function createProgressWriter"),
  );

  assert.match(formatter, /event\.code === "CODEX_REASONING_SUMMARY"/u);
  assert.match(formatter, /\.split\(\/\\r\?\\n\/u\)/u);
  assert.match(formatter, /\.filter\(\(line\) => \/\\S\/u\.test\(line\)\)/u);
  assert.match(formatter, /\.map\(\(line\) => `• \$\{line\.trim\(\)\}`\)/u);
  assert.match(formatter, /\.join\("\\n"\)/u);
});

test("check distinguishes valid Program from a complete Machine through the CLI", async (t) => {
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
  assert.equal(ordinaryResult.machine, "incomplete");
  assert.equal(Object.hasOwn(ordinaryResult, "realization"), false);
  assert.equal(Object.hasOwn(ordinaryResult, "realizationIndex"), false);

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
      assert.equal(strict.machine, "incomplete");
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
  for (const [command, lifecyclePairs] of [
    ["program", [["--write", "--abort"]]],
    ["realize", [
      ["--write", "--abort"],
      ["--in-place", "--write"],
      ["--in-place", "--abort"],
    ]],
  ]) {
    for (const lifecycle of lifecyclePairs) {
      await assert.rejects(
        executeFile(process.execPath, [
          executable,
          command,
          ...lifecycle,
        ], {
          encoding: "utf8"
        }),
        (error) => (
          error.code === 1
          && /^CLI_CONFLICTING_OPTIONS:/u.test(error.stderr)
        )
      );
    }
  }
  await assert.rejects(
    executeFile(process.execPath, [executable, "program", "--resume"], {
      encoding: "utf8",
    }),
    (error) => (
      error.code === 1
      && /^CLI_OPTION_NOT_APPLICABLE:/u.test(error.stderr)
    ),
  );
  for (const retired of [
    ["--resume"],
    ["--registered-node-runtime-root", process.execPath],
  ]) {
    await assert.rejects(
      executeFile(process.execPath, [executable, "realize", ...retired], {
        encoding: "utf8",
      }),
      (error) => (
        error.code === 1
        && /^CLI_OPTION_NOT_APPLICABLE:/u.test(error.stderr)
      ),
    );
  }
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "program",
      "genesis/application.md"
    ], {
      encoding: "utf8"
    }),
    (error) => (
      error.code === 1
      && /^CLI_EXTRA_PATH:/u.test(error.stderr)
    )
  );
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "realize",
      "genesis/application.md",
      "genesis/extra.md",
    ], { encoding: "utf8" }),
    (error) => error.code === 1 && /^CLI_EXTRA_PATH:/u.test(error.stderr),
  );
  for (const lifecycle of ["--write", "--abort"]) {
    await assert.rejects(
      executeFile(process.execPath, [
        executable,
        "realize",
        "genesis/application.md",
        lifecycle,
      ], { encoding: "utf8" }),
      (error) => (
        error.code === 1
        && (lifecycle === "--abort"
          ? /^CLI_PATH_WITH_ABORT:/u
          : /^CLI_EXTRA_PATH:/u).test(error.stderr)
      ),
    );
  }
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "realize",
      "genesis/application.md",
      "--resume",
    ], { encoding: "utf8" }),
    (error) => (
      error.code === 1
      && /^CLI_OPTION_NOT_APPLICABLE:/u.test(error.stderr)
    ),
  );
  await assert.rejects(
    executeFile(process.execPath, [executable, "realize", "--dry-run"], {
      encoding: "utf8",
    }),
    (error) => error.code === 1 && /^CLI_OPTION_NOT_APPLICABLE:/u.test(error.stderr),
  );
  await assert.rejects(
    executeFile(process.execPath, [
      executable,
      "program",
      "genesis/application.md",
      "--resume"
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
      "program",
      "--dry-run"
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

test("the retired one-shot initializer has no CLI lifecycle command", async () => {
  for (const option of ["--resume", "--abort"]) {
    await assert.rejects(
      executeFile(process.execPath, [executable, "init", option], {
        cwd: packageRoot,
        encoding: "utf8",
      }),
      (error) => (
        error.code === 1
        && /^CLI_OPTION_NOT_APPLICABLE:/u.test(error.stderr)
        && !/INIT_(?:RUN|RESUME|REPLACED)/u.test(error.stderr)
      ),
    );
  }
});

test("interactive verbose help uses ANSI presentation without changing its words", async () => {
  const colorEnvironment = { ...process.env, FORCE_COLOR: "1" };
  delete colorEnvironment.NO_COLOR;
  const result = await executeFile(process.execPath, [
    executable,
    "help",
    "--verbose",
  ], {
    encoding: "utf8",
    env: colorEnvironment,
  });

  assert.match(result.stdout, /\u001b\[[0-9;]*m/u);
  const plain = result.stdout.replace(/\u001b\[[0-9;]*m/gu, "");
  assert.match(plain, /genesis program --write/u);
  assert.match(plain, /genesis realize --write/u);
  assert.match(plain, /genesis sync <program-or-implementation>/u);
  assert.equal(result.stderr, "");
});

test("sync routes an unowned implementation through complete conversion", async (t) => {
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
        /genesis convert src\/line-total\.js/u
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
  const blueprint = "# Blueprint\n\nThe application provides a personalized greeting.\n";
  const root = await createGitProject(t, {
    ".genesis/program.json": stableJson({
      schemaVersion: 2,
      programLanguageVersion: 2,
      defaultCatalogVersion: 1,
      blueprint: {
        path: "genesis/blueprint.md",
        contentHash: sha256(blueprint),
      },
      programFiles: [{
        path: "genesis/src/greet.js.md",
        contentHash: sha256(GREETING_PROGRAM),
      }],
      defaultReferences: [],
    }),
    "genesis/blueprint.md": blueprint,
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
