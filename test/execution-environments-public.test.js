import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  checkProgram,
  syncChanged
} from "../src/index.js";
import {
  assertEnvironmentDependency,
  parseExecutionEnvironments
} from "../src/index/execution-environments.js";
import {
  buildStackProjection,
  parseStackSource,
  technologyStackContext
} from "../src/index/stack.js";
import {
  createGitProject,
  noChangeDeslopRunner,
  readContext,
  report,
  writeFiles,
  writeWorkspace
} from "./oracle-helpers.js";

const FULL_STACK = `# Stack

## Provided

- Build a browser application backed by a server.

## Execution environments

### \`browser\`

- Kind: \`browser\`.
- May use: \`server\` via \`transport\`.
- Runs through browser platform APIs.

### \`server\`

- Kind: \`server\`.
- Runs in a server process.

## Environment

- No environment variables were supplied.

## Decided

- Browser-to-server interaction uses a transport boundary.
`;

const SERVICE_PROGRAM = `# Greeting service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`greet()\`

#### Parameters

* \`name\`: the recipient name as text

#### What it does

It produces a greeting for \`name\`.

#### Returns

The greeting as text.
`;

const CLIENT_PROGRAM = `# Greeting interface

## Boundary

\`library\`

## Uses

- [\`greet()\`](@/greeting-service.md#greet)

## Provides

### \`displayGreeting()\`

#### Parameters

* \`name\`: the recipient name as text

#### What it does

It requests a greeting for \`name\` through [\`greet()\`](@/greeting-service.md#greet) and displays it.

#### Returns

No direct value.
`;

function realization(programFile, environment, primary, boundaryEvidence = []) {
  return `${JSON.stringify({
    schemaVersion: 3,
    programFile,
    environment,
    boundary: "external",
    boundaryEvidence: [
      {
        kind: "explicit-decision",
        source: "fixture",
        reason: "The fixture exposes this Program boundary to its test consumer."
      },
      ...boundaryEvidence
    ],
    files: [{ path: primary, role: "primary" }]
  }, null, 2)}\n`;
}

const TRANSPORT_RESOURCE = "/api/greeting";

const CLIENT_TRANSPORT_EVIDENCE = [{
  kind: "transport-client",
  source: TRANSPORT_RESOURCE,
  symbols: ["greet()"],
  reason: "The browser realization obtains greetings through this transport resource."
}];

const SERVER_TRANSPORT_EVIDENCE = [{
  kind: "transport-server",
  source: TRANSPORT_RESOURCE,
  symbols: ["greet()"],
  reason: "The server realization provides greetings through this transport resource."
}];

test("stack projects independent browser and server environments deterministically", () => {
  const stack = parseStackSource(FULL_STACK);
  assert.deepEqual(
    stack.executionEnvironments.map(({ id, kind }) => ({ id, kind })),
    [
      { id: "browser", kind: "browser" },
      { id: "server", kind: "server" }
    ]
  );
  assert.deepEqual(
    stack.executionEnvironments.map(({ components }) => components),
    [[], []]
  );
  assert.deepEqual(
    assertEnvironmentDependency(stack, "browser", "server"),
    { environment: "server", mode: "transport" }
  );
  assert.deepEqual(buildStackProjection(stack), buildStackProjection(
    parseStackSource(FULL_STACK)
  ));
});

test("browser environments cannot declare in-process server access", () => {
  assert.throws(
    () => parseStackSource(FULL_STACK.replace(
      "via `transport`",
      "via `in-process`"
    )),
    (error) => error.code === "STACK_EXECUTION_ENVIRONMENTS_INVALID"
  );
});

test("browser and server environments may consume one universal runtime in-process", () => {
  const stack = parseStackSource(FULL_STACK
    .replace(
      "- May use: `server` via `transport`.",
      "- May use: `shared-runtime` via `in-process`.\n- May use: `server` via `transport`."
    )
    .replace(
      "### `server`\n\n- Kind: `server`.",
      [
        "### `shared-runtime`",
        "",
        "- Kind: `universal`.",
        "- Runs unchanged in browser and server hosts.",
        "",
        "### `server`",
        "",
        "- Kind: `server`.",
        "- May use: `shared-runtime` via `in-process`."
      ].join("\n")
    ));

  assert.deepEqual(
    assertEnvironmentDependency(stack, "browser", "shared-runtime"),
    { environment: "shared-runtime", mode: "in-process" }
  );
  assert.deepEqual(
    assertEnvironmentDependency(stack, "server", "shared-runtime"),
    { environment: "shared-runtime", mode: "in-process" }
  );
  assert.equal(
    stack.executionEnvironments.find(({ id }) => id === "shared-runtime").kind,
    "universal"
  );
});

test("a universal environment cannot expose an in-process server transitively", () => {
  const unsafeStack = FULL_STACK
    .replace(
      "- May use: `server` via `transport`.",
      "- May use: `shared-runtime` via `in-process`.\n- May use: `server` via `transport`."
    )
    .replace(
      "### `server`\n\n- Kind: `server`.",
      [
        "### `shared-runtime`",
        "",
        "- Kind: `universal`.",
        "- May use: `server` via `in-process`.",
        "- Runs unchanged in browser and server hosts.",
        "",
        "### `server`",
        "",
        "- Kind: `server`."
      ].join("\n")
    );

  assert.throws(
    () => parseStackSource(unsafeStack),
    (error) => (
      error.code === "STACK_EXECUTION_ENVIRONMENTS_INVALID"
      && /universal environment may use only another universal environment/u.test(
        error.message
      )
      && error.details.environment === "shared-runtime"
      && error.details.dependencies[0].kind === "server"
    )
  );
});

test("stack components merge compatible execution-environment fragments deterministically", () => {
  const fragments = new Map([
    ["runtime", {
      content: `#### \`server\`

- Kind: \`server\`.
- Components: \`runtime\`.
- May use: \`worker\` via \`transport\`.
- Runs the public service.
`,
      line: 1
    }],
    ["database", {
      content: `#### \`server\`

- Kind: \`server\`.
- Components: \`database\`.
- Uses the database runtime.

#### \`worker\`

- Kind: \`worker\`.
- Components: \`database\`.
`,
      line: 10
    }]
  ]);
  const environments = parseExecutionEnvironments({
    composed: true,
    componentBlocks: fragments,
    components: ["runtime", "database"]
  });
  assert.deepEqual(environments, [
    {
      id: "server",
      kind: "server",
      owner: "project",
      components: ["runtime", "database"],
      dependencies: [{ environment: "worker", mode: "transport" }],
      constraints: [
        "- Runs the public service.",
        "- Uses the database runtime."
      ],
      source: { line: 1 }
    },
    {
      id: "worker",
      kind: "worker",
      owner: "database",
      components: ["database"],
      dependencies: [],
      constraints: [],
      source: { line: 16 }
    }
  ]);
  assert.throws(
    () => parseExecutionEnvironments({
      composed: true,
      componentBlocks: new Map([
        ...fragments,
        ["database", {
          content: `#### \`server\`

- Kind: \`browser\`.
- Components: \`database\`.

#### \`worker\`

- Kind: \`worker\`.
- Components: \`database\`.
`,
          line: 10
        }]
      ]),
      components: ["runtime", "database"]
    }),
    (error) => (
      error.code === "STACK_EXECUTION_ENVIRONMENTS_INVALID"
      && /disagree about their runtime kind/u.test(error.message)
    )
  );
});

test("atomic compiler context includes only the selected environment and its direct dependencies", () => {
  const stack = parseStackSource(FULL_STACK);
  const browser = technologyStackContext(stack, "browser");
  assert.equal(browser.executionEnvironment.id, "browser");
  assert.deepEqual(
    browser.executionEnvironments.map((environment) => environment.id),
    ["browser", "server"]
  );
  const server = technologyStackContext(stack, "server");
  assert.deepEqual(
    server.executionEnvironments.map((environment) => environment.id),
    ["server"]
  );
  assert.notEqual(browser.applicableHash, server.applicableHash);
});

test("atomic compiler context filters capability, default, and harness guidance by environment", () => {
  const hash = `sha256:${"0".repeat(64)}`;
  const stack = parseStackSource(`# Stack

## Components

- \`browser-tech\` from \`test:browser\` at \`${hash}\`

- \`worker-tech\` from \`test:worker\` at \`${hash}\`

## Provided

## Capabilities

### \`browser-tech\`

- \`platform:browser\`

### \`worker-tech\`

- \`platform:worker\`

## Execution environments

### \`browser-tech\`

#### \`browser\`

- Kind: \`browser\`.
- Components: \`browser-tech\`.

### \`worker-tech\`

#### \`worker\`

- Kind: \`worker\`.
- Components: \`worker-tech\`.

## Environment

## Seeding

### \`browser-tech\`

- Seed the browser.

### \`worker-tech\`

- Seed the worker.

## Development

### \`browser-tech\`

- Develop the browser.

### \`worker-tech\`

- Develop the worker.

## Deslop

### \`browser-tech\`

- Keep browser composition direct.

### \`worker-tech\`

- Keep worker lifecycle ownership explicit.

## Semantic defaults

### \`browser-tech\`

#### \`page.detail@1\`

- Render it through the browser component.

## Boundary harness

### \`worker-tech\`

#### \`service\`

\`\`\`json genesis-boundary-harness
{
  "schemaVersion": 1,
  "adapter": "fixture-http@1",
  "role": "primary",
  "invocationKinds": ["http"],
  "lifecycle": {
    "disposable": true,
    "start": {
      "argv": ["node", "worker.js"],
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

## Commands
`);

  const browser = technologyStackContext(stack, "browser");
  assert.deepEqual(browser.capabilities.map(({ id }) => id), ["platform:browser"]);
  assert.deepEqual(browser.semanticDefaults.map(({ id }) => id), ["page.detail@1"]);
  assert.deepEqual(browser.boundaryHarness, []);
  assert.deepEqual(
    browser.deslop.components.map(({ component }) => component),
    ["browser-tech"]
  );
  assert.match(browser.deslop.components[0].content, /browser composition/u);

  const worker = technologyStackContext(stack, "worker");
  assert.deepEqual(worker.capabilities.map(({ id }) => id), ["platform:worker"]);
  assert.deepEqual(worker.semanticDefaults, []);
  assert.deepEqual(worker.boundaryHarness.map(({ kind }) => kind), ["service"]);
  assert.deepEqual(
    worker.deslop.components.map(({ component }) => component),
    ["worker-tech"]
  );
  assert.match(worker.deslop.components[0].content, /lifecycle ownership/u);
  assert.notEqual(browser.applicableHash, worker.applicableHash);
});

test("check validates Program dependencies through environment permissions", async (t) => {
  const files = {
    "genesis/stack.md": FULL_STACK,
    "genesis/greeting-service.md": SERVICE_PROGRAM,
    "genesis/greeting-interface.md": CLIENT_PROGRAM,
    ".genesis/ownership/greeting-service.md.json": realization(
      "genesis/greeting-service.md",
      "server",
      "server/greeting.js",
      SERVER_TRANSPORT_EVIDENCE
    ),
    ".genesis/ownership/greeting-interface.md.json": realization(
      "genesis/greeting-interface.md",
      "browser",
      "client/greeting.js",
      CLIENT_TRANSPORT_EVIDENCE
    ),
    "server/greeting.js": `const greetingResource = "${TRANSPORT_RESOURCE}";\nexport function greet(name) { return \`Hello \${name}\`; }\n`,
    "client/greeting.js": `export async function displayGreeting(name) { await fetch("${TRANSPORT_RESOURCE}?name=" + encodeURIComponent(name)); }\n`
  };
  const accepted = await createGitProject(t, files);
  assert.equal((await checkProgram({ projectRoot: accepted, write: true })).status, "ok");

  const blocked = await createGitProject(t, {
    ...files,
    "genesis/stack.md": FULL_STACK.replace(
      "- May use: `server` via `transport`.\n",
      ""
    )
  });
  const checked = await checkProgram({ projectRoot: blocked });
  assert.equal(checked.status, "invalid");
  assert.equal(
    checked.files.flatMap((file) => file.diagnostics).some((entry) => (
      entry.code === "IMPOSSIBLE_ENVIRONMENT_DEPENDENCY"
    )),
    true
  );

  const projection = JSON.parse(await fs.readFile(
    path.join(accepted, ".genesis/stack.json"),
    "utf8"
  ));
  assert.equal(projection.schemaVersion, 8);
});

test("check rejects missing or mismatched cross-environment transport evidence", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": FULL_STACK,
    "genesis/greeting-service.md": SERVICE_PROGRAM,
    "genesis/greeting-interface.md": CLIENT_PROGRAM,
    ".genesis/ownership/greeting-service.md.json": realization(
      "genesis/greeting-service.md",
      "server",
      "server/greeting.js",
      SERVER_TRANSPORT_EVIDENCE
    ),
    ".genesis/ownership/greeting-interface.md.json": realization(
      "genesis/greeting-interface.md",
      "browser",
      "client/greeting.js",
      [{
        ...CLIENT_TRANSPORT_EVIDENCE[0],
        source: "/api/different"
      }]
    ),
    "server/greeting.js": `const greetingResource = "${TRANSPORT_RESOURCE}";\nexport function greet(name) { return \`Hello \${name}\`; }\n`,
    "client/greeting.js": "export async function displayGreeting(name) { return name; }\n"
  });
  const checked = await checkProgram({ projectRoot: root });
  assert.equal(checked.status, "invalid");
  assert.equal(
    checked.files.flatMap((file) => file.diagnostics).some((entry) => (
      entry.code === "TRANSPORT_BINDING_MISSING"
    )),
    true
  );
});

test("syncChanged resolves neutral modules and processes cross-environment providers first", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": FULL_STACK,
    "genesis/greeting-service.md": SERVICE_PROGRAM,
    "genesis/greeting-interface.md": CLIENT_PROGRAM,
    ".genesis/ownership/greeting-service.md.json": realization(
      "genesis/greeting-service.md",
      "server",
      "server/greeting.js",
      SERVER_TRANSPORT_EVIDENCE
    ),
    ".genesis/ownership/greeting-interface.md.json": realization(
      "genesis/greeting-interface.md",
      "browser",
      "client/greeting.js",
      CLIENT_TRANSPORT_EVIDENCE
    ),
    "server/greeting.js": `const greetingResource = "${TRANSPORT_RESOURCE}";\nexport function greet(name) { return \`Hello \${name}\`; }\n`,
    "client/greeting.js": `export async function displayGreeting(name) { await fetch("${TRANSPORT_RESOURCE}?name=" + encodeURIComponent(name)); }\n`
  });
  await writeFiles(root, {
    "genesis/greeting-service.md": SERVICE_PROGRAM.replace(
      "It produces a greeting for `name`.",
      "It produces a warm greeting for `name`."
    )
  });

  const calls = [];
  const result = await syncChanged({
    deslopRunner: noChangeDeslopRunner,
    projectRoot: root,
    runner: async ({ mode, workspaceRoot }) => {
      const context = await readContext(workspaceRoot);
      calls.push({
        environment: context.target.environment,
        mode,
        programPath: context.target.programPath
      });
      if (context.target.programPath === "genesis/greeting-service.md") {
        await writeWorkspace(
          workspaceRoot,
          "server/greeting.js",
          `const greetingResource = "${TRANSPORT_RESOURCE}";\nexport function greet(name) { return \`A warm hello, \${name}\`; }\n`
        );
        return report(mode);
      }
      return report(
        mode,
        "unchanged",
        "The browser boundary already conforms to the changed service contract."
      );
    }
  });

  assert.equal(result.status, "updated");
  assert.deepEqual(calls, [
    {
      environment: "server",
      mode: "PROGRAM_TO_IMPLEMENTATION",
      programPath: "genesis/greeting-service.md"
    },
    {
      environment: "browser",
      mode: "PROGRAM_TO_IMPLEMENTATION",
      programPath: "genesis/greeting-interface.md"
    }
  ]);
  assert.deepEqual(
    result.results.map((entry) => entry.pair.programPath),
    [
      "genesis/greeting-service.md",
      "genesis/greeting-interface.md"
    ]
  );
  assert.deepEqual(result.skippedPaths, []);
});
