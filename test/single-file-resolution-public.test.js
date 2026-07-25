import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  statusFile,
  syncChanged,
  synchronizeFile
} from "../src/index.js";
import {
  GREETING_PROGRAM,
  createGitProject,
  ownershipManifest,
  readContext,
  report,
  writeFiles,
  writeWorkspace
} from "./oracle-helpers.js";

const GREETING_SOURCE =
  "export function greet(name) { return `Hello, ${name}!`; }\n";

const LINE_TOTAL_PROGRAM = `# Line total

Calculates a merchandise line total.

## Uses

- Nothing outside this file.

## Provides

### \`lineTotal()\`

#### Parameters

* \`unitPrice\`: the price of one unit as a number
* \`quantity\`: the number of units as a number

#### What it does

It multiplies \`unitPrice\` by \`quantity\`.

#### Returns

The resulting total as a number.
`;

const WELCOME_PROGRAM = `# Welcome

Produces a greeting through the established greeting module.

## Uses

- [\`greet()\`](@/src/greet.js.md#greet)

## Provides

### \`welcome()\`

#### Parameters

* \`name\`: the recipient name as text

#### What it does

It calls \`greet()\` with \`name\`.

#### Returns

The text returned by \`greet()\`.
`;

const FILE_NAME_PROGRAM = `# File name

Extracts a file name from a path.

## Uses

- [\`basename()\`](package:npm/node:path#basename)

## Provides

### \`fileName()\`

#### Parameters

* \`value\`: a path as text

#### What it does

It calls \`basename()\` with \`value\`.

#### Returns

The text returned by \`basename()\`.
`;

const PANEL_PROGRAM = `# Panel

Displays a titled panel.

## Uses

- Nothing outside this file.

## Provides

### \`Panel\`

The component displays its \`title\` text in a heading.
`;

const PANEL_PAGE_PROGRAM = `# Panel page

Displays the established panel component.

## Uses

- [\`Panel\`](@/src/Panel.vue.md#panel)

## Provides

### \`PanelPage\`

The component displays \`Panel\` with the title \`Welcome\`.
`;

function neverRunner(message) {
  return async () => {
    throw new Error(message);
  };
}

test("an owned auxiliary refuses direct synchronization and identifies its owner", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    ".genesis/ownership/src/greet.js.md.json": ownershipManifest(
      "genesis/src/greet.js.md",
      [
        { path: "src/greet.js", role: "primary" },
        { path: "src/greet/format.js", role: "auxiliary" }
      ]
    ),
    "src/greet.js": 'export { greet } from "./greet/format.js";\n',
    "src/greet/format.js": GREETING_SOURCE
  }, { exports: "./src/greet.js" });

  await assert.rejects(
    synchronizeFile({
      inputPath: "src/greet/format.js",
      projectRoot: root,
      runner: neverRunner("An owned auxiliary reached the runner.")
    }),
    (error) => {
      assert.equal(error.code, "IMPLEMENTATION_OWNED_AS_AUXILIARY");
      assert.equal(error.details.inputPath, "src/greet/format.js");
      assert.equal(error.details.ownerGenesisFile, "genesis/src/greet.js.md");
      assert.equal(
        error.details.ownershipManifest,
        ".genesis/ownership/src/greet.js.md.json"
      );
      return true;
    }
  );
});

test("a fixed-path owned auxiliary resolves through exact metadata instead of directory shape", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    ".genesis/ownership/src/greet.js.md.json": ownershipManifest(
      "genesis/src/greet.js.md",
      [
        { path: "src/greet.js", role: "primary" },
        { path: "vite.shared.mjs", role: "auxiliary" }
      ]
    ),
    "src/greet.js": GREETING_SOURCE,
    "vite.shared.mjs": "export const sharedViteConfig = {};\n"
  }, { exports: "./src/greet.js" });

  await assert.rejects(
    synchronizeFile({
      inputPath: "vite.shared.mjs",
      projectRoot: root,
      runner: neverRunner("A fixed-path auxiliary reached the runner.")
    }),
    (error) => {
      assert.equal(error.code, "IMPLEMENTATION_OWNED_AS_AUXILIARY");
      assert.equal(error.details.inputPath, "vite.shared.mjs");
      assert.equal(error.details.ownerGenesisFile, "genesis/src/greet.js.md");
      return true;
    }
  );
});

test("ownership resolution precedes suffix support for CSS and JSON auxiliaries", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    ".genesis/ownership/src/greet.js.md.json": ownershipManifest(
      "genesis/src/greet.js.md",
      [
        { path: "src/greet.js", role: "primary" },
        { path: "styles/greeting.css", role: "auxiliary" },
        { path: "config/greeting.json", role: "auxiliary" }
      ]
    ),
    "src/greet.js": GREETING_SOURCE,
    "styles/greeting.css": ".greeting { color: blue; }\n",
    "config/greeting.json": "{\"punctuation\":\"!\"}\n"
  }, { exports: "./src/greet.js" });

  for (const inputPath of [
    "styles/greeting.css",
    "config/greeting.json"
  ]) {
    await assert.rejects(
      synchronizeFile({
        inputPath,
        projectRoot: root,
        runner: neverRunner("An owned non-primary auxiliary reached the runner.")
      }),
      (error) => (
        error.code === "IMPLEMENTATION_OWNED_AS_AUXILIARY"
        && error.details.inputPath === inputPath
        && error.details.ownerGenesisFile === "genesis/src/greet.js.md"
      )
    );
  }
});

test("syncChanged schedules an owner when an unsupported-suffix auxiliary changes", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    ".genesis/ownership/src/greet.js.md.json": ownershipManifest(
      "genesis/src/greet.js.md",
      [
        { path: "src/greet.js", role: "primary" },
        { path: "styles/greeting.css", role: "auxiliary" }
      ]
    ),
    "src/greet.js": GREETING_SOURCE,
    "styles/greeting.css": ".greeting { color: blue; }\n"
  }, { exports: "./src/greet.js" });
  await writeFiles(root, {
    "styles/greeting.css": ".greeting { color: green; }\n"
  });
  let calls = 0;
  const result = await syncChanged({
    projectRoot: root,
    runner: async ({ mode }) => {
      calls += 1;
      assert.equal(mode, "IMPLEMENTATION_TO_PROGRAM");
      return report(
        mode,
        "unchanged",
        "The CSS change is a private presentation refinement."
      );
    }
  });

  assert.equal(calls, 1);
  assert.deepEqual(
    result.results.map((entry) => entry.pair.programPath),
    ["genesis/src/greet.js.md"]
  );
  assert.deepEqual(result.skippedPaths, []);
});

test("an owned primary resolves through reverse ownership metadata", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    ".genesis/ownership/src/greet.js.md.json": ownershipManifest(
      "genesis/src/greet.js.md",
      [{ path: "src/greet.js", role: "primary" }]
    ),
    "src/greet.js": GREETING_SOURCE
  }, { exports: "./src/greet.js" });

  const result = await statusFile({
    inputPath: "src/greet.js",
    projectRoot: root
  });
  assert.equal(result.pair.programPath, "genesis/src/greet.js.md");
  assert.equal(
    result.discovery.some((entry) => entry.code === "IMPLEMENTATION_OWNER_RESOLVED"),
    true
  );
});

test("ordinary sync refuses an unowned implementation without invoking AI", async (t) => {
  const root = await createGitProject(t, {
    "src/line-total.js":
      "export function lineTotal(unitPrice, quantity) { return unitPrice * quantity; }\n"
  });

  await assert.rejects(
    synchronizeFile({
      inputPath: "src/line-total.js",
      projectRoot: root,
      runner: neverRunner("Unowned sync reached the runner.")
    }),
    (error) => {
      assert.equal(error.code, "UNOWNED_IMPLEMENTATION");
      assert.equal(
        error.details.mechanicalProgramPath,
        "genesis/src/line-total.js.md"
      );
      assert.match(error.details.guidance, /genesis import src\/line-total\.js/u);
      return true;
    }
  );
});

test("explicit import declares a closed source file as a new module", async (t) => {
  const root = await createGitProject(t, {
    "src/line-total.js":
      "export function lineTotal(unitPrice, quantity) { return unitPrice * quantity; }\n"
  });
  let observedContext;
  let observedPrompt;

  const result = await synchronizeFile({
    inputPath: "src/line-total.js",
    operation: "import",
    projectRoot: root,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      observedContext = await readContext(workspaceRoot);
      observedPrompt = prompt;
      await writeWorkspace(
        workspaceRoot,
        "genesis/src/line-total.js.md",
        LINE_TOTAL_PROGRAM
      );
      return report(mode);
    }
  });

  assert.equal(result.mode, "CREATE_PROGRAM");
  assert.equal(
    observedContext.sourceSurfaceEvidence.targetBoundary.reason,
    "explicit single-file import"
  );
  assert.equal(
    observedContext.sourceSurfaceEvidence.exports.find(
      (entry) => entry.name === "lineTotal"
    ).externallyInvoked,
    true
  );
  assert.deepEqual(
    JSON.parse(await fs.readFile(
      path.join(
        root,
        ".genesis/ownership/src/line-total.js.md.json"
      ),
      "utf8"
    )).files,
    [{ path: "src/line-total.js", role: "primary" }]
  );
  assert.match(
    observedPrompt,
    /the complete body of\n`## Uses` is exactly/u
  );
  assert.equal(
    (await statusFile({
      inputPath: "src/line-total.js",
      projectRoot: root
    })).pair.programPath,
    "genesis/src/line-total.js.md"
  );
});

test("an existing mechanical Program counterpart repairs missing ownership", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    "src/greet.js": GREETING_SOURCE
  }, { exports: "./src/greet.js" });

  const result = await synchronizeFile({
    inputPath: "src/greet.js",
    projectRoot: root,
    runner: neverRunner("Metadata repair invoked the runner.")
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(
    result.discovery.some((entry) => entry.code === "INCOMPLETE_MODULE_RESOLVED"),
    true
  );
  assert.deepEqual(
    JSON.parse(await fs.readFile(
      path.join(root, ".genesis/ownership/src/greet.js.md.json"),
      "utf8"
    )).files,
    [{ path: "src/greet.js", role: "primary" }]
  );
});

test("single-file import does not claim an existing same-named directory", async (t) => {
  const root = await createGitProject(t, {
    "src/orders.js": "export function orders() { return []; }\n",
    "src/orders/format.js": "export function formatOrder(order) { return order; }\n"
  });

  await assert.rejects(
    synchronizeFile({
      inputPath: "src/orders.js",
      operation: "import",
      projectRoot: root,
      runner: neverRunner("An ambiguous directory reached the runner.")
    }),
    (error) => {
      assert.equal(error.code, "SINGLE_FILE_CONVERSION_REQUIRED");
      assert.deepEqual(
        error.details.existingAuxiliaryPaths,
        ["src/orders/format.js"]
      );
      return true;
    }
  );
});

test("single-file import refuses a scattered unowned implementation dependency", async (t) => {
  const root = await createGitProject(t, {
    "src/orders.js": [
      'import { validateOrder } from "../legacy/validation.js";',
      "export function saveOrder(order) {",
      "  if (!validateOrder(order)) throw new Error(\"invalid\");",
      "  return order;",
      "}",
      ""
    ].join("\n"),
    "legacy/validation.js":
      "export function validateOrder(order) { return Boolean(order?.id); }\n"
  });

  await assert.rejects(
    synchronizeFile({
      inputPath: "src/orders.js",
      operation: "import",
      projectRoot: root,
      runner: neverRunner("A scattered dependency reached the runner.")
    }),
    (error) => {
      assert.equal(error.code, "SINGLE_FILE_CONVERSION_REQUIRED");
      assert.deepEqual(error.details.unresolvedDependencies, [{
        specifier: "../legacy/validation.js",
        target: "legacy/validation.js",
        reason: "dependency is another unowned implementation file"
      }]);
      return true;
    }
  );
});

test("single-file import refuses a non-relative project alias it cannot resolve", async (t) => {
  const root = await createGitProject(t, {
    "src/orders.js": [
      'import { validateOrder } from "@/legacy/validation.js";',
      "export function saveOrder(order) {",
      "  if (!validateOrder(order)) throw new Error(\"invalid\");",
      "  return order;",
      "}",
      ""
    ].join("\n"),
    "legacy/validation.js":
      "export function validateOrder(order) { return Boolean(order?.id); }\n"
  });

  await assert.rejects(
    synchronizeFile({
      inputPath: "src/orders.js",
      operation: "import",
      projectRoot: root,
      runner: neverRunner("An unresolved project alias reached the runner.")
    }),
    (error) => {
      assert.equal(error.code, "SINGLE_FILE_CONVERSION_REQUIRED");
      assert.deepEqual(error.details.unresolvedDependencies, [{
        specifier: "@/legacy/validation.js",
        reason: "non-relative dependency is not a runtime builtin or declared package"
      }]);
      return true;
    }
  );
});

test("single-file import accepts a runtime built-in as a closed dependency", async (t) => {
  const root = await createGitProject(t, {
    "src/file-name.js": [
      'import { basename } from "node:path";',
      "export function fileName(value) { return basename(value); }",
      ""
    ].join("\n")
  });

  const result = await synchronizeFile({
    inputPath: "src/file-name.js",
    operation: "import",
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      await writeWorkspace(
        workspaceRoot,
        "genesis/src/file-name.js.md",
        FILE_NAME_PROGRAM
      );
      return report(mode);
    }
  });

  assert.equal(result.status, "updated");
  assert.equal(result.changedFiles.includes(
    "genesis/src/file-name.js.md"
  ), true);
});

test("single-file import may use an established public Genesis module", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    ".genesis/ownership/src/greet.js.md.json": ownershipManifest(
      "genesis/src/greet.js.md",
      [{ path: "src/greet.js", role: "primary" }]
    ),
    "src/greet.js": GREETING_SOURCE,
    "src/welcome.js": [
      'import { greet } from "./greet.js";',
      "export function welcome(name) { return greet(name); }",
      ""
    ].join("\n")
  }, {
    exports: {
      "./greet": "./src/greet.js"
    }
  });
  let observedContext;

  const result = await synchronizeFile({
    inputPath: "src/welcome.js",
    operation: "import",
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      observedContext = await readContext(workspaceRoot);
      await writeWorkspace(
        workspaceRoot,
        "genesis/src/welcome.js.md",
        WELCOME_PROGRAM
      );
      return report(mode);
    }
  });

  assert.equal(result.status, "updated");
  assert.deepEqual(
    observedContext.resolvedReferences.map((reference) => ({
      provider: reference.provider,
      symbol: reference.symbol,
      targetImport: reference.targetImport
    })),
    [{
      provider: "@/src/greet.js.md#greet",
      symbol: "greet",
      targetImport: "./greet.js"
    }]
  );
  assert.match(
    await fs.readFile(
      path.join(root, "genesis/src/welcome.js.md"),
      "utf8"
    ),
    /@\/src\/greet\.js\.md#greet/u
  );
});

test("single-file import refuses symbols absent from an established provider surface", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    ".genesis/ownership/src/greet.js.md.json": ownershipManifest(
      "genesis/src/greet.js.md",
      [{ path: "src/greet.js", role: "primary" }]
    ),
    "src/greet.js": GREETING_SOURCE,
    "src/farewell.js": [
      'import { farewell } from "./greet.js";',
      "export function sayFarewell(name) { return farewell(name); }",
      ""
    ].join("\n")
  });

  await assert.rejects(
    synchronizeFile({
      inputPath: "src/farewell.js",
      operation: "import",
      projectRoot: root,
      runner: neverRunner("A private provider symbol reached the runner.")
    }),
    (error) => {
      assert.equal(error.code, "SINGLE_FILE_CONVERSION_REQUIRED");
      assert.deepEqual(error.details.unresolvedDependencies, [{
        specifier: "./greet.js",
        target: "src/greet.js",
        reason: "dependency imports symbols absent from its public Genesis surface",
        owner: "genesis/src/greet.js.md",
        missingSymbols: ["farewell"]
      }]);
      return true;
    }
  );
});

test("single-file import recognizes an established Vue component default binding", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/Panel.vue.md": PANEL_PROGRAM,
    ".genesis/ownership/src/Panel.vue.md.json": ownershipManifest(
      "genesis/src/Panel.vue.md",
      [{ path: "src/Panel.vue", role: "primary" }]
    ),
    "src/Panel.vue": [
      "<script setup>",
      "defineProps({ title: String })",
      "</script>",
      "<template><h1>{{ title }}</h1></template>",
      ""
    ].join("\n"),
    "src/PanelPage.vue": [
      "<script setup>",
      'import Panel from "./Panel.vue"',
      "</script>",
      '<template><Panel title="Welcome" /></template>',
      ""
    ].join("\n")
  });
  let observedContext;

  const result = await synchronizeFile({
    inputPath: "src/PanelPage.vue",
    operation: "import",
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      observedContext = await readContext(workspaceRoot);
      await writeWorkspace(
        workspaceRoot,
        "genesis/src/PanelPage.vue.md",
        PANEL_PAGE_PROGRAM
      );
      return report(mode);
    }
  });

  assert.equal(result.status, "updated");
  assert.deepEqual(
    observedContext.resolvedReferences.map((reference) => ({
      provider: reference.provider,
      symbol: reference.symbol,
      targetImport: reference.targetImport
    })),
    [{
      provider: "@/src/Panel.vue.md#panel",
      symbol: "Panel",
      targetImport: "./Panel.vue"
    }]
  );
});

test("a conflicting reverse ownership claim blocks direct resolution", async (t) => {
  const helperProgram = GREETING_PROGRAM
    .replace("# Greeting", "# Helper")
    .replaceAll("greet", "helper");
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    ".genesis/ownership/src/greet.js.md.json": ownershipManifest(
      "genesis/src/greet.js.md",
      [
        { path: "src/greet.js", role: "primary" },
        { path: "src/greet/helper.js", role: "auxiliary" }
      ]
    ),
    "genesis/src/greet/helper.js.md": helperProgram,
    ".genesis/ownership/src/greet/helper.js.md.json": ownershipManifest(
      "genesis/src/greet/helper.js.md",
      [{ path: "src/greet/helper.js", role: "primary" }]
    ),
    "src/greet.js": GREETING_SOURCE,
    "src/greet/helper.js":
      "export function helper(name) { return name; }\n"
  });

  await assert.rejects(
    synchronizeFile({
      inputPath: "src/greet/helper.js",
      projectRoot: root,
      runner: neverRunner("Conflicting ownership reached the runner.")
    }),
    (error) => {
      assert.equal(error.code, "OWNERSHIP_CONFLICT");
      assert.equal(error.details.owners.length, 2);
      return true;
    }
  );
});

test("an unclaimed file inside an existing private root cannot be imported", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/greet.js.md": GREETING_PROGRAM,
    ".genesis/ownership/src/greet.js.md.json": ownershipManifest(
      "genesis/src/greet.js.md",
      [{ path: "src/greet.js", role: "primary" }]
    ),
    "src/greet.js": GREETING_SOURCE,
    "src/greet/new-helper.js":
      "export function newHelper(value) { return value; }\n"
  });

  await assert.rejects(
    synchronizeFile({
      inputPath: "src/greet/new-helper.js",
      operation: "import",
      projectRoot: root,
      runner: neverRunner("A reserved auxiliary path reached the runner.")
    }),
    (error) => {
      assert.equal(error.code, "SINGLE_FILE_CONVERSION_REQUIRED");
      assert.deepEqual(
        error.details.possibleOwners,
        ["genesis/src/greet.js.md"]
      );
      return true;
    }
  );
});

test("syncChanged refuses changed unowned production source but skips tests", async (t) => {
  const root = await createGitProject(t, {
    "src/unowned.js": "export const value = 1;\n",
    "tests/unowned.test.js": "export const observed = 1;\n"
  });
  await writeFiles(root, {
    "src/unowned.js": "export const value = 2;\n",
    "tests/unowned.test.js": "export const observed = 2;\n"
  });

  await assert.rejects(
    syncChanged({
      projectRoot: root,
      runner: neverRunner("Changed unowned source reached the runner.")
    }),
    (error) => {
      assert.equal(error.code, "UNOWNED_IMPLEMENTATION");
      assert.deepEqual(error.details.paths, ["src/unowned.js"]);
      return true;
    }
  );

  await writeFiles(root, {
    "src/unowned.js": "export const value = 1;\n"
  });
  const testOnly = await syncChanged({
    projectRoot: root,
    runner: neverRunner("A changed test reached the runner.")
  });
  assert.deepEqual(testOnly.results, []);
  assert.deepEqual(testOnly.skippedPaths, ["tests/unowned.test.js"]);
});

test("Vue single-file import detects an unowned script dependency", async (t) => {
  const root = await createGitProject(t, {
    "src/Panel.vue": [
      "<script setup>",
      'import { formatPanel } from "../legacy/panel-format.js"',
      "const label = formatPanel(\"Panel\")",
      "</script>",
      "<template><h1>{{ label }}</h1></template>",
      ""
    ].join("\n"),
    "legacy/panel-format.js":
      "export function formatPanel(value) { return value; }\n"
  });

  await assert.rejects(
    synchronizeFile({
      inputPath: "src/Panel.vue",
      operation: "import",
      projectRoot: root,
      runner: neverRunner("An ambiguous Vue import reached the runner.")
    }),
    (error) => {
      assert.equal(error.code, "SINGLE_FILE_CONVERSION_REQUIRED");
      assert.equal(
        error.details.unresolvedDependencies[0].target,
        "legacy/panel-format.js"
      );
      return true;
    }
  );
});
