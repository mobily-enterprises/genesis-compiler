import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  moveModule,
  synchronizeFile as synchronizeFilePublic
} from "../src/index.js";
import { analyzePythonSource } from "../src/index/python.js";
import {
  INSTALLED_TARGET_EXTENSIONS,
  installedTargetAdapters,
  targetAdapterCommandEntrypoint,
  targetAdapterForPath,
  targetDescriptor
} from "../src/index/target-adapters.js";
import {
  createGitProject,
  noChangeDeslopRunner,
  report,
  writeWorkspace
} from "./oracle-helpers.js";

function synchronizeFile(options) {
  return synchronizeFilePublic({ deslopRunner: noChangeDeslopRunner, ...options });
}

test("installed target adapters expose one complete common contract", () => {
  const adapters = installedTargetAdapters();
  assert.deepEqual(adapters.map((adapter) => adapter.id), [
    "javascript",
    "python",
    "vue",
    "html",
    "document"
  ]);
  for (const adapter of adapters) {
    assert.equal(Object.isFrozen(adapter), true);
    assert.equal(Object.isFrozen(adapter.capabilities), true);
    assert.equal(Object.isFrozen(adapter.operations), true);
    if (adapter.commandEntrypoint) {
      assert.equal(Object.isFrozen(adapter.commandEntrypoint), true);
    }
    assert.equal(typeof adapter.promptAsset, "string");
    assert.equal(typeof adapter.validation, "string");
    assert.deepEqual(adapter.capabilities, {
      programToImplementation: true,
      implementationToProgram: true,
      reconciliation: true,
      syntaxValidation: true,
      publicSurfaceExtraction: true,
      linkageValidation: true,
      pathReferenceRewrite: !["python", "document"].includes(adapter.id)
    });
    assert.deepEqual(Object.keys(adapter.operations).sort(), [
      "candidateDiagnostics",
      "implementationToProgram",
      "linkageValidation",
      "pathReferenceRewrite",
      "programToImplementation",
      "publicSurfaceExtraction",
      "reconciliation",
      "syntaxValidation",
      "targetRecognition"
    ]);
  }
  assert.deepEqual(new Set(INSTALLED_TARGET_EXTENSIONS), new Set([
    ".js",
    ".mjs",
    ".py",
    ".vue",
    ".html",
    ".md"
  ]));
  assert.deepEqual(targetAdapterCommandEntrypoint("javascript"), {
    defaultShebang: "#!/usr/bin/env node"
  });
  assert.deepEqual(targetAdapterCommandEntrypoint("python"), {
    defaultShebang: "#!/usr/bin/env python3"
  });
  assert.equal(targetAdapterCommandEntrypoint("vue"), null);
  assert.equal(targetAdapterCommandEntrypoint("html"), null);
  assert.equal(targetAdapterCommandEntrypoint("document"), null);
});

test("adapter recognition is stable and reports an unavailable bound target", () => {
  assert.equal(targetAdapterForPath("src/service.js").id, "javascript");
  assert.equal(targetAdapterForPath("src/service.mjs").id, "javascript");
  assert.equal(targetAdapterForPath("server/service.py").id, "python");
  assert.equal(targetAdapterForPath("src/App.vue").id, "vue");
  assert.equal(targetAdapterForPath("public/index.html").id, "html");
  assert.equal(targetAdapterForPath("README.md").id, "document");
  assert.equal(targetAdapterForPath("src/service.c"), null);
  assert.deepEqual(targetDescriptor("src/service.js"), {
    adapter: "javascript",
    extension: ".js",
    kind: "javascript",
    prompt: "javascript",
    validation: "javascript"
  });
  assert.deepEqual(targetDescriptor("server/service.py"), {
    adapter: "python",
    extension: ".py",
    kind: "python",
    prompt: "python",
    validation: "python"
  });
  assert.deepEqual(targetDescriptor("README.md"), {
    adapter: "document",
    extension: ".md",
    kind: "document",
    prompt: "document",
    validation: "document"
  });
  assert.throws(
    () => targetDescriptor("src/service.c", { required: true }),
    (error) => (
      error.code === "TARGET_ADAPTER_UNAVAILABLE"
      && error.details.targetPath === "src/service.c"
    )
  );
});

test("the Python adapter reports a missing analyzer capability precisely", async (t) => {
  const emptyPath = await fs.mkdtemp(path.join(os.tmpdir(), "genesis-no-python-"));
  t.after(() => fs.rm(emptyPath, { recursive: true, force: true }));
  const previousPath = process.env.PATH;
  process.env.PATH = emptyPath;
  try {
    await assert.rejects(
      analyzePythonSource("value = 1\n", "value.py"),
      (error) => (
        error.code === "TARGET_ADAPTER_CAPABILITY_UNAVAILABLE"
        && error.details.adapter === "python"
        && error.details.capability === "python3"
      )
    );
  } finally {
    process.env.PATH = previousPath;
  }
});

test("a target-bound Python move blocks before applying an unsafe import rewrite", async (t) => {
  const programFile = "genesis/server/greeting.py.md";
  const primary = "server/greeting.py";
  const implementation = `__all__ = ["greet"]\n\ndef greet():\n    return "Hello"\n`;
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Run the greeting service with Python.

## Execution environments

### \`server\`

- Kind: \`server\`.

## Environment

- No environment variables were supplied.

## Decided

- Use Python 3 without external packages.
`,
    [programFile]: `# Greeting

Produces a greeting.

## Boundary

\`library\`

## Uses

- Nothing outside this file.

## Provides

### \`greet()\`

#### Parameters

No parameters.

#### What it does

It returns \`Hello\`.

#### Returns

The greeting text.
`,
    [primary]: implementation,
    ".genesis/ownership/server/greeting.py.md.json": `${JSON.stringify({
      schemaVersion: 3,
      programFile,
      environment: "server",
      boundary: "external",
      boundaryEvidence: [{
        kind: "explicit-decision",
        source: "genesis/stack.md",
        reason: "The fixture explicitly exposes this library."
      }],
      files: [{ path: primary, role: "primary" }]
    }, null, 2)}\n`
  });

  await assert.rejects(
    moveModule({
      destinationProgramPath: "genesis/server/salutation.py.md",
      inputPath: programFile,
      projectRoot: root
    }),
    (error) => (
      error.code === "TARGET_ADAPTER_CAPABILITY_UNAVAILABLE"
      && error.details.adapter === "python"
      && error.details.operation === "pathReferenceRewrite"
    )
  );
  assert.equal(
    await fs.readFile(path.join(root, primary), "utf8"),
    implementation
  );
});

test("the Python adapter compiles a neutral module and converges", async (t) => {
  const programFile = "genesis/greeting.md";
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Run the greeting service with Python.

## Execution environments

### \`server\`

- Kind: \`server\`.

## Environment

- No environment variables were supplied.

## Decided

- Use Python 3 without external packages.
`,
    [programFile]: `# Greeting

Produces a personalized greeting.

## Boundary

\`library\`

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
`,
    ".genesis/ownership/greeting.md.json": `${JSON.stringify({
      schemaVersion: 3,
      programFile,
      environment: "server",
      boundaryEvidence: [],
      files: [{ path: "server/greeting.py", role: "primary" }]
    }, null, 2)}\n`
  });

  let calls = 0;
  const created = await synchronizeFile({
    inputPath: programFile,
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      calls += 1;
      assert.equal(mode, "CREATE_IMPLEMENTATION");
      await writeWorkspace(
        workspaceRoot,
        "server/greeting.py",
        `__all__ = ["greet"]\n\ndef greet(name):\n    return f"Hello, {name}!"\n`
      );
      return report(mode);
    }
  });
  assert.equal(created.status, "updated");
  assert.equal(calls, 1);
  assert.match(
    await fs.readFile(`${root}/server/greeting.py`, "utf8"),
    /def greet\(name\)/u
  );

  const converged = await synchronizeFile({
    inputPath: "server/greeting.py",
    projectRoot: root,
    runner: async () => {
      throw new Error("A reconciled Python module invoked AI.");
    }
  });
  assert.equal(converged.mode, "NO_CHANGE");
  assert.equal(converged.status, "unchanged");
});
