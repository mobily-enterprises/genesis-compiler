import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  addStack,
  initializeStack,
  listStackPieces
} from "../src/index.js";
import {
  parseStackSource,
  readTechnologyStack,
  technologyStackContext
} from "../src/index/stack.js";
import {
  addStackPieces
} from "../src/index/stack-add.js";
import {
  parseStackPieceSource
} from "../src/index/stack-piece.js";
import {
  createGitProject
} from "./oracle-helpers.js";

async function addRegisteredStack(t, options) {
  const packageRoot = await fs.mkdtemp(path.join(os.tmpdir(), "genesis-stack-skill-"));
  t.after(() => fs.rm(packageRoot, { recursive: true, force: true }));
  await fs.mkdir(path.join(packageRoot, "skills/jskit"), { recursive: true });
  await fs.writeFile(path.join(packageRoot, "package.json"), `${JSON.stringify({
    name: "@jskit-ai/agent-docs",
    version: "0.1.114"
  })}\n`);
  await fs.writeFile(path.join(packageRoot, "skills/jskit/SKILL.md"), `---
name: jskit
description: Build, extend, troubleshoot, review, and verify JSKIT applications.
---

# JSKIT

Use JSKIT's native CLI and managed application conventions.
`);
  return addStackPieces({
    ...options,
    packageRoots: { "@jskit-ai/agent-docs": packageRoot }
  });
}

test("the built-in stack catalog resolves the JSKIT MySQL dependency closure", async () => {
  const catalog = await listStackPieces();
  assert.deepEqual(
    catalog.map(({ id, requires }) => ({ id, requires })),
    [
      { id: "jskit", requires: ["nodejs"] },
      { id: "jskit-mysql", requires: ["jskit", "mysql"] },
      { id: "mysql", requires: [] },
      { id: "nodejs", requires: [] }
    ]
  );
  for (const piece of catalog) {
    assert.match(piece.description, /\S/u);
    assert.match(piece.sourceHash, /^sha256:[0-9a-f]{64}$/u);
  }
  const jskit = catalog.find(({ id }) => id === "jskit");
  const nodejs = catalog.find(({ id }) => id === "nodejs");
  assert.equal(nodejs.agentSkill, "nodejs");
  assert.equal(nodejs.technologyProfile, "nodejs");
  assert.equal(jskit.agentSkill, "jskit");
  assert.equal(jskit.technologyProfile, "jskit");
  assert.deepEqual(jskit.semanticDefaults, [
    "form.create@1",
    "form.create@2",
    "form.edit@1",
    "page.list@1",
    "page.detail@1",
    "confirmation.destructive@1",
    "presentation.pending@1",
    "presentation.validation@1",
    "presentation.recoverable-error@1"
  ]);
});

test("stack init creates only the empty deterministic skeleton", async (t) => {
  const root = await createGitProject(t);
  await fs.rm(path.join(root, "genesis/stack.md"));

  const preview = await initializeStack({
    projectRoot: root,
    write: false
  });
  assert.equal(preview.applied, false);
  assert.deepEqual(preview.changedFiles, ["genesis/stack.md"]);
  await assert.rejects(
    fs.access(path.join(root, "genesis/stack.md")),
    (error) => error.code === "ENOENT"
  );

  const created = await initializeStack({ projectRoot: root });
  assert.equal(created.applied, true);
  assert.match(created.guidance, /stack add <piece\.\.\.>/u);
  assert.match(created.guidance, /Product behavior belongs in genesis\/blueprint\.md and Program/u);
  assert.equal(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    "# Stack\n\n## Components\n"
  );

  const repeated = await initializeStack({ projectRoot: root });
  assert.equal(repeated.status, "unchanged");
  assert.deepEqual(repeated.changedFiles, []);

  await fs.appendFile(
    path.join(root, "genesis/stack.md"),
    "\n- A real application.\n"
  );
  await assert.rejects(
    initializeStack({ projectRoot: root }),
    (error) => error.code === "STACK_ALREADY_EXISTS"
  );
});

test("stack add writes only a compact ledger and resolves package manifest facts", async (t) => {
  const root = await createGitProject(t);
  await fs.rm(path.join(root, "genesis/stack.md"));

  await addRegisteredStack(t, { pieces: ["jskit-mysql"], projectRoot: root });
  const source = await fs.readFile(path.join(root, "genesis/stack.md"), "utf8");
  assert.match(source, /^# Stack\n\n## Components$/mu);
  assert.doesNotMatch(
    source,
    /^## (?:Provided|Seeding|Development|Semantic defaults|Boundary harness|Context)$/mu
  );

  const stack = await readTechnologyStack(root);
  assert.equal(stack.format, "ledger");
  assert.deepEqual(stack.components.map(({ id }) => id), [
    "nodejs",
    "jskit",
    "mysql",
    "jskit-mysql"
  ]);
  const jskit = stack.components.find(({ id }) => id === "jskit");
  assert.equal(jskit.agentSkill, "jskit");
  assert.equal(jskit.technologyProfile, "jskit");
  assert.equal(stack.commands.some(({ label }) => label === "production build"), true);
  assert.equal(stack.boundaryHarness.some(({ component }) => component === "jskit"), true);

  const projection = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/stack.json"),
    "utf8"
  ));
  assert.equal(projection.schemaVersion, 8);
  assert.equal(projection.deslop.schemaVersion, 1);
  assert.deepEqual(
    projection.deslop.components.map(({ component }) => component),
    ["nodejs", "jskit", "mysql", "jskit-mysql"]
  );
  assert.deepEqual(projection.substrate, {
    component: "jskit",
    strategy: "jskit-substrate@1"
  });
  const projectedJskit = projection.components.find(({ id }) => id === "jskit");
  assert.equal(projectedJskit.agentSkill.name, "jskit");
  assert.equal(projectedJskit.agentSkill.packageVersion, "0.1.114");
  assert.match(projectedJskit.agentSkill.directoryHash, /^sha256:[0-9a-f]{64}$/u);
  assert.equal(projectedJskit.technologyProfile.name, "jskit");

  const replacement = `${jskit.seedHash.slice(0, -1)}${
    jskit.seedHash.endsWith("0") ? "1" : "0"
  }`;
  await fs.writeFile(
    path.join(root, "genesis/stack.md"),
    source.replace(jskit.seedHash, replacement)
  );
  await assert.rejects(
    readTechnologyStack(root),
    (error) => (
      error.code === "STACK_COMPONENT_MANIFEST_MISMATCH"
      && error.details.field === "manifestHash"
    )
  );
});

test("stack add refreshes every selected manifest and resolves newly required dependencies", async (t) => {
  const catalog = await listStackPieces();
  const currentJskit = catalog.find(({ id }) => id === "jskit");
  const staleHash = `${currentJskit.sourceHash.slice(0, -1)}${
    currentJskit.sourceHash.endsWith("0") ? "1" : "0"
  }`;
  const projectCommand = "- Verify `project check`: `node` `--check` `src/local.js`";
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Components

- \`jskit\` from \`builtin:old-jskit\` at \`${staleHash}\`; conflicts \`old-runtime\`

## Commands

### Project

${projectCommand}
`
  });
  const events = [];

  const refreshed = await addRegisteredStack(t, {
    onEvent: async (event) => events.push(event),
    pieces: ["jskit"],
    projectRoot: root
  });

  assert.equal(refreshed.status, "updated");
  assert.equal(refreshed.applied, true);
  assert.deepEqual(refreshed.requested, ["jskit"]);
  assert.deepEqual(refreshed.added, ["nodejs"]);
  assert.deepEqual(refreshed.refreshed, ["jskit"]);
  assert.deepEqual(refreshed.dependenciesAdded, ["nodejs"]);
  assert.deepEqual(refreshed.alreadyPresent, ["jskit"]);
  assert.deepEqual(refreshed.changedFiles, [
    "genesis/stack.md",
    ".genesis/stack.json"
  ]);
  assert.match(refreshed.summary, /Composed 1 stack piece/u);
  assert.match(refreshed.summary, /Refreshed 1 selected component manifest/u);
  assert.deepEqual(
    events.at(-1).details.refreshed,
    ["jskit"]
  );

  const source = await fs.readFile(path.join(root, "genesis/stack.md"), "utf8");
  const installed = parseStackSource(source);
  assert.deepEqual(installed.components.map(({ id }) => id), [
    "nodejs",
    "jskit"
  ]);
  const installedJskit = installed.components.find(({ id }) => id === "jskit");
  assert.deepEqual(
    {
      source: installedJskit.source,
      seedHash: installedJskit.seedHash,
      requires: installedJskit.requires,
      conflicts: installedJskit.conflicts
    },
    {
      source: "builtin:jskit",
      seedHash: currentJskit.sourceHash,
      requires: currentJskit.requires,
      conflicts: currentJskit.conflicts
    }
  );
  assert.equal(source.includes(projectCommand), true);
  await readTechnologyStack(root);

  const repeated = await addRegisteredStack(t, {
    pieces: ["jskit"],
    projectRoot: root
  });
  assert.equal(repeated.status, "unchanged");
  assert.deepEqual(repeated.added, []);
  assert.deepEqual(repeated.refreshed, []);
  assert.deepEqual(repeated.changedFiles, []);
});

test("compact stacks allow only narrow Project technology overrides", async () => {
  const nodejs = (await listStackPieces()).find(({ id }) => id === "nodejs");
  const ledger = `# Stack

## Components

- \`nodejs\` from \`builtin:nodejs\` at \`${nodejs.sourceHash}\`
`;
  const projectOverride = parseStackSource(`${ledger}
## Commands

### Project

- Verify \`smoke\`: \`npm\` \`test\`
`);
  assert.equal(projectOverride.format, "ledger");
  assert.deepEqual(projectOverride.commands.map(({ label }) => label), ["smoke"]);

  assert.throws(
    () => parseStackSource(`${ledger}
## Context

### Project

- [Product notes](project:docs/product.md)
`),
    (error) => error.code === "STACK_COMPOSITION_INVALID"
  );
  assert.throws(
    () => parseStackSource(`${ledger}
## Environment

### \`nodejs\`

- Copy component prose here.
`),
    (error) => (
      error.code === "STACK_COMPOSITION_INVALID"
      && /package-owned component manifest/u.test(error.message)
    )
  );
});

test("stack pieces reject malformed metadata and preserve free-form guidance", () => {
  const manifest = parseStackPieceSource(`# Stack piece: compact-runtime

## Description

A compact package-owned component manifest.

## Requires

- Nothing.

## Agent skill

- \`compact-runtime\`

## Technology profile

- \`compact-runtime\`

## Capabilities

- \`technology:compact-runtime\`

## Deslop

- Nothing beyond the universal policy.
`);
  assert.equal(manifest.agentSkill, "compact-runtime");
  assert.equal(manifest.technologyProfile, "compact-runtime");
  assert.equal(manifest.contributions.seeding, "");
  assert.equal(manifest.contributions.development, "");

  const piece = parseStackPieceSource(`# Stack piece: example

## Description

An example runtime.

## Requires

- Nothing.

## Seeding

- Use the native generator.

## Development

### Genesis structure

- Keep helpers private.

## Deslop

- Keep the implementation direct.
`, {
    expectedId: "example",
    source: "test:example"
  });
  assert.equal(piece.id, "example");
  assert.match(piece.contributions.development, /Keep helpers private/u);
  assert.match(piece.contributions.deslop, /implementation direct/u);

  assert.throws(
    () => parseStackPieceSource(`# Stack piece: missing-deslop

## Description

Missing mandatory quality guidance.

## Requires

- Nothing.
`),
    (error) => (
      error.code === "STACK_PIECE_INVALID"
      && error.details.missingSection === "Deslop"
    )
  );

  assert.throws(
    () => parseStackPieceSource(`# Stack piece: broken

## Description

A broken example.

## Requires

- \`missing spaces\`

## Seeding

- Seed it.

## Development

- Develop it.

## Deslop

- Nothing beyond the universal policy.
`),
    (error) => error.code === "STACK_PIECE_INVALID"
  );
  assert.throws(
    () => parseStackPieceSource(`# Stack piece: empty

## Description

An empty-requirement example.

## Requires

## Seeding

- Seed it.

## Development

- Develop it.

## Deslop

- Nothing beyond the universal policy.
`),
    (error) => (
      error.code === "STACK_PIECE_INVALID"
      && /explicitly list piece ids/u.test(error.message)
    )
  );
  assert.throws(
    () => parseStackPieceSource(`# Stack piece: badly-nested

## Description

A badly nested example.

## Requires

- Nothing.

## Seeding

###### Invalid nested heading

## Development

- Develop it.

## Deslop

- Nothing beyond the universal policy.
`),
    (error) => (
      error.code === "STACK_PIECE_INVALID"
      && /headings must be H3 through H5/u.test(error.message)
    )
  );
  assert.throws(
    () => parseStackSource(`# Wrong title

## Components

## Provided

- Build an example.

## Environment

## Seeding

### Project

- Seed it.

## Development

### Project

#### Genesis structure

- Keep helpers private.

## Commands
`),
    (error) => (
      error.code === "STACK_COMPOSITION_INVALID"
      && /# Stack/u.test(error.message)
    )
  );
});

test("stack-piece v2 facts and guidance are strict and remain non-semantic", () => {
  const piece = parseStackPieceSource(`# Stack piece: example

## Description

An example browser runtime.

## Requires

- Nothing.

## Capabilities

- \`technology:example\` version \`1.2.3\`
- \`platform:browser\`

## Seeding

- Use the native generator.

## Development

- Keep private helpers private.

## Deslop

- Keep the implementation direct.

## Semantic defaults

### \`form.edit@1\`

- Render the accepted fields through the native form controls.

## Boundary harness

### \`component\`

\`\`\`json genesis-boundary-harness
{
  "schemaVersion": 1,
  "adapter": "fixture-browser@1",
  "role": "primary",
  "invocationKinds": ["browser"],
  "lifecycle": {
    "disposable": true,
    "start": {
      "argv": ["node", "fixture-server.js"],
      "environment": { "inherit": [], "set": { "PORT": "{{port}}" } },
      "listener": {
        "host": "127.0.0.1",
        "port": "ephemeral",
        "portEnvironment": "PORT",
        "baseUrl": "http://{{host}}:{{port}}"
      },
      "readiness": {
        "kind": "http",
        "method": "GET",
        "path": "/health",
        "statuses": [200],
        "intervalMs": 100,
        "timeoutMs": 1000
      }
    },
    "setup": [],
    "reset": [],
    "cleanup": []
  },
  "resources": [],
  "inventory": { "strategy": "fixture-router@1", "nativeSurfaces": [] }
}
\`\`\`
`, { expectedId: "example", path: "test:example" });

  assert.deepEqual(
    piece.capabilities.map(({ id, version }) => ({ id, version })),
    [
      { id: "technology:example", version: "1.2.3" },
      { id: "platform:browser", version: null }
    ]
  );
  assert.deepEqual(piece.semanticDefaults.map(({ id }) => id), ["form.edit@1"]);
  assert.deepEqual(piece.boundaryHarness.map(({ kind }) => kind), ["component"]);
  assert.match(piece.semanticDefaults[0].content, /native form controls/u);

  assert.throws(
    () => parseStackPieceSource(`# Stack piece: invalid-version

## Description

An invalid version.

## Requires

- Nothing.

## Capabilities

- \`technology:example\` version \`v1\`

## Seeding

- Seed it.

## Development

- Develop it.

## Deslop

- Nothing beyond the universal policy.
`),
    (error) => error.code === "STACK_CAPABILITY_INVALID"
  );
  assert.throws(
    () => parseStackPieceSource(`# Stack piece: unknown-default

## Description

Unknown default guidance.

## Requires

- Nothing.

## Seeding

- Seed it.

## Development

- Develop it.

## Deslop

- Nothing beyond the universal policy.

## Semantic defaults

### \`form.unknown@1\`

- Guess what it means.
`),
    (error) => error.code === "STACK_SEMANTIC_DEFAULT_UNKNOWN"
  );
  assert.throws(
    () => parseStackPieceSource(`# Stack piece: invalid-harness

## Description

Invalid harness guidance.

## Requires

- Nothing.

## Seeding

- Seed it.

## Development

- Develop it.

## Deslop

- Nothing beyond the universal policy.

## Boundary harness

### \`repository\`

- Inspect private storage.
`),
    (error) => error.code === "STACK_BOUNDARY_HARNESS_INVALID"
  );
});

test("stack add composes registered pieces from an absent stack or exact skeleton", async (t) => {
  const absent = await createGitProject(t);
  await fs.rm(path.join(absent, "genesis/stack.md"));
  const installed = await addRegisteredStack(t, {
    pieces: ["jskit-mysql"],
    projectRoot: absent
  });
  assert.equal(installed.applied, true);
  const absentStack = parseStackSource(await fs.readFile(
    path.join(absent, "genesis/stack.md"),
    "utf8"
  ));
  assert.equal(absentStack.provided, "");
  assert.deepEqual(absentStack.components.map(({ id }) => id), [
    "nodejs",
    "jskit",
    "mysql",
    "jskit-mysql"
  ]);

  const skeleton = await createGitProject(t, {
    "genesis/stack.md": "# Stack\n\n## Components\n"
  });
  const skeletonResult = await addStack({
    pieces: ["nodejs"],
    projectRoot: skeleton
  });
  assert.equal(skeletonResult.applied, true);
  assert.equal(
    parseStackSource(await fs.readFile(
      path.join(skeleton, "genesis/stack.md"),
      "utf8"
    )).provided,
    ""
  );
  const nodeStack = await readTechnologyStack(skeleton);
  assert.deepEqual(
    nodeStack.executionEnvironments.map(({ id, kind, components, dependencies }) => ({
      id,
      kind,
      components,
      dependencies
    })),
    [
      {
        id: "command-line",
        kind: "command-line",
        components: ["nodejs"],
        dependencies: [{ environment: "node-library", mode: "in-process" }]
      },
      {
        id: "node-library",
        kind: "library-host",
        components: ["nodejs"],
        dependencies: []
      },
      {
        id: "project",
        kind: "project",
        components: ["nodejs"],
        dependencies: []
      }
    ]
  );
});

test("stack add preserves compact Project overrides and installs dependencies once", async (t) => {
  const root = await createGitProject(t, {
    "genesis/blueprint.md": `# Blueprint

## Provided

Build a JSKIT application with MySQL.
`,
    ".genesis/program.json": "{obsolete malformed receipt",
    "genesis/stack.md": `# Stack

## Components

## Environment

### Project

- \`PROJECT_ONLY\` is supplied by the host.

## Commands

### Project

- Verify \`project check\`: \`node\` \`--check\` \`src/local.js\`
`
  });

  const preview = await addRegisteredStack(t, {
    pieces: ["jskit-mysql"],
    projectRoot: root,
    write: false
  });
  assert.equal(preview.applied, false);
  assert.deepEqual(preview.added, [
    "nodejs",
    "jskit",
    "mysql",
    "jskit-mysql"
  ]);
  assert.deepEqual(preview.dependenciesAdded, ["nodejs", "jskit", "mysql"]);
  assert.deepEqual(preview.changedFiles, [
    "genesis/stack.md",
    ".genesis/stack.json"
  ]);

  const installed = await addRegisteredStack(t, {
    pieces: ["jskit-mysql"],
    projectRoot: root
  });
  assert.equal(installed.applied, true);
  assert.equal(Object.hasOwn(installed, "constraintEvaluations"), false);
  const source = await fs.readFile(path.join(root, "genesis/stack.md"), "utf8");
  const stack = await readTechnologyStack(root);
  assert.equal(stack.format, "ledger");
  assert.deepEqual(stack.components.map(({ id }) => id), [
    "nodejs",
    "jskit",
    "mysql",
    "jskit-mysql"
  ]);
  assert.equal(stack.provided, "");
  assert.match(stack.environment, /PROJECT_ONLY/u);
  assert.deepEqual(
    stack.executionEnvironments.map((environment) => ({
      id: environment.id,
      kind: environment.kind,
      owner: environment.owner,
      components: environment.components,
      dependencies: environment.dependencies
    })),
    [
      {
        id: "browser",
        kind: "browser",
        owner: "jskit",
        components: ["jskit"],
        dependencies: [
          { environment: "shared-runtime", mode: "in-process" },
          { environment: "server", mode: "transport" }
        ]
      },
      {
        id: "build",
        kind: "build-tool",
        owner: "jskit",
        components: ["nodejs", "jskit"],
        dependencies: [{ environment: "browser", mode: "build" }]
      },
      {
        id: "command-line",
        kind: "command-line",
        owner: "project",
        components: ["nodejs", "jskit", "mysql", "jskit-mysql"],
        dependencies: [{ environment: "node-library", mode: "in-process" }]
      },
      {
        id: "node-library",
        kind: "library-host",
        owner: "nodejs",
        components: ["nodejs"],
        dependencies: []
      },
      {
        id: "project",
        kind: "project",
        owner: "nodejs",
        components: ["nodejs"],
        dependencies: []
      },
      {
        id: "server",
        kind: "server",
        owner: "project",
        components: ["nodejs", "jskit", "mysql", "jskit-mysql"],
        dependencies: [
          { environment: "shared-runtime", mode: "in-process" },
          { environment: "browser", mode: "build" }
        ]
      },
      {
        id: "shared-runtime",
        kind: "universal",
        owner: "jskit",
        components: ["jskit"],
        dependencies: []
      }
    ]
  );
  assert.deepEqual(
    technologyStackContext(stack, "browser").components.map(({ id }) => id),
    ["nodejs", "jskit", "mysql", "jskit-mysql"]
  );
  assert.equal(
    stack.commands.some(({ label }) => label === "project check"),
    true
  );
  assert.deepEqual(stack.capabilities.map(({ id }) => id), [
    "technology:nodejs",
    "technology:jskit",
    "platform:web",
    "platform:browser",
    "capability:web-application",
    "technology:mysql",
    "capability:relational-database",
    "capability:mysql-persistence"
  ]);
  assert.deepEqual(
    stack.semanticDefaults.map(({ id, component }) => ({ id, component })),
    [
      "form.create@1",
      "form.create@2",
      "form.edit@1",
      "page.list@1",
      "page.detail@1",
      "confirmation.destructive@1",
      "presentation.pending@1",
      "presentation.validation@1",
      "presentation.recoverable-error@1"
    ].map((id) => ({ id, component: "jskit" }))
  );
  assert.equal(
    stack.boundaryHarness.some(({ kind, component }) => (
      kind === "component" && component === "jskit"
    )),
    true
  );

  const projection = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/stack.json"),
    "utf8"
  ));
  assert.equal(projection.schemaVersion, 8);
  assert.equal(projection.substrate.strategy, "jskit-substrate@1");
  assert.deepEqual(
    projection.components.map(({ id }) => id),
    stack.components.map(({ id }) => id)
  );
  assert.equal(projection.semanticDefaults.length, 9);
  assert.equal(
    projection.semanticDefaults.some((entry) => Object.hasOwn(entry, "content")),
    false
  );
  assert.equal(
    projection.boundaryHarness.some((entry) => Object.hasOwn(entry, "content")),
    false
  );

  const repeated = await addRegisteredStack(t, {
    pieces: ["jskit-mysql"],
    projectRoot: root
  });
  assert.equal(repeated.status, "unchanged");
  assert.equal(repeated.applied, false);
  assert.deepEqual(repeated.changedFiles, []);
  assert.equal(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    source
  );
});

test("stack add refuses an unknown piece without partially changing the stack", async (t) => {
  const root = await createGitProject(t);
  const before = await fs.readFile(path.join(root, "genesis/stack.md"), "utf8");
  await assert.rejects(
    addStackPieces({
      pieces: ["unknown-framework"],
      projectRoot: root
    }),
    (error) => (
      error.code === "STACK_PIECE_UNKNOWN"
      && /unsupported in the initial release/u.test(error.details.guidance)
      && /genesis stack list/u.test(error.details.guidance)
      && !/seed-stack/u.test(error.details.guidance)
    )
  );
  assert.equal(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    before
  );
});
