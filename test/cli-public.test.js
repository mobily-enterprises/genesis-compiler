import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { runCli } from "../src/cli.js";
import {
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
  assert.equal(result.stderr, "");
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

test("invalid CLI options fail with a stable readable diagnostic", async () => {
  await assert.rejects(
    executeFile(process.execPath, [executable, "sync", "--unknown"], {
      encoding: "utf8"
    }),
    (error) => error.code === 1 &&
      /^[^\n]+: Unknown option: --unknown\n$/u.test(error.stderr)
  );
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
