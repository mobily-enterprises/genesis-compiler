import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  addStack,
  initializeStack,
  listStackPieces,
  resolveStack,
  seedStack
} from "../src/index.js";
import {
  parseStackSource,
  technologyStackContext
} from "../src/index/stack.js";
import {
  addStackPieces
} from "../src/index/stack-add.js";
import {
  materializeStackIntent
} from "../src/index/stack-intent.js";
import {
  parseStackPieceSource
} from "../src/index/stack-piece.js";
import {
  createGitProject,
  report,
  writeWorkspace
} from "./oracle-helpers.js";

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
  assert.match(created.guidance, /then run `genesis init`/u);
  assert.match(created.guidance, /stack add <piece\.\.\.>.*explicitly/u);
  assert.equal(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    "# Stack\n\n## Provided\n"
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

test("stack pieces reject malformed metadata and preserve free-form guidance", () => {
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
`, {
    expectedId: "example",
    source: "test:example"
  });
  assert.equal(piece.id, "example");
  assert.match(piece.contributions.development, /Keep helpers private/u);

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

test("stack add mechanically migrates a legacy stack and installs dependencies once", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

- Build a JSKIT application with MySQL.

## Environment

- \`PROJECT_ONLY\` is supplied by the host.

## Decided

- Retain this project-specific decision.

### Commands

- Verify \`project check\`: \`node\` \`--check\` \`src/local.js\`
`
  });

  const preview = await addStack({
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

  const installed = await addStack({
    pieces: ["jskit-mysql"],
    projectRoot: root
  });
  assert.equal(installed.applied, true);
  const source = await fs.readFile(path.join(root, "genesis/stack.md"), "utf8");
  const stack = parseStackSource(source);
  assert.equal(stack.format, "composed");
  assert.deepEqual(stack.components.map(({ id }) => id), [
    "nodejs",
    "jskit",
    "mysql",
    "jskit-mysql"
  ]);
  assert.match(stack.provided, /Build a JSKIT application with MySQL/u);
  assert.match(stack.environment, /PROJECT_ONLY/u);
  assert.match(stack.development, /Retain this project-specific decision/u);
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

  const projection = JSON.parse(await fs.readFile(
    path.join(root, ".genesis/stack.json"),
    "utf8"
  ));
  assert.equal(projection.schemaVersion, 3);
  assert.deepEqual(
    projection.components.map(({ id }) => id),
    stack.components.map(({ id }) => id)
  );

  const repeated = await addStack({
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
      && /seed-stack unknown-framework/u.test(error.details.guidance)
    )
  );
  assert.equal(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    before
  );
});

test("minimal web intent selects and mechanically composes the registered default without AI", async (t) => {
  const provided = "Make a web app.";
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

${provided}
`
  });
  let calls = 0;
  const result = await resolveStack({
    projectRoot: root,
    runner: async () => {
      calls += 1;
      throw new Error("The registered web default must not invoke AI.");
    }
  });

  assert.equal(calls, 0);
  assert.equal(result.mode, "RESOLVE_STACK");
  assert.equal(result.selection.method, "registered-default");
  assert.equal(result.selection.recipe, "web-application");
  const stack = parseStackSource(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8")
  );
  assert.equal(stack.provided, provided);
  assert.deepEqual(
    stack.components.map(({ id }) => id),
    ["nodejs", "jskit", "mysql", "jskit-mysql"]
  );

  const converged = await materializeStackIntent({
    projectRoot: root,
    runner: async () => {
      throw new Error("Established Components must not be reinterpreted.");
    }
  });
  assert.equal(converged.selected, false);
  assert.deepEqual(converged.changedFiles, []);
});

test("minimal web intent dry-run previews the complete recipe without changing the stack", async (t) => {
  const source = `# Stack

## Provided

Make a web app.
`;
  const root = await createGitProject(t, {
    "genesis/stack.md": source
  });
  const result = await resolveStack({
    projectRoot: root,
    write: false,
    runner: async () => {
      throw new Error("The registered web default must not invoke AI.");
    }
  });

  assert.equal(result.applied, false);
  assert.equal(result.selection.recipe, "web-application");
  assert.deepEqual(result.composition.components, [
    "nodejs",
    "jskit",
    "mysql",
    "jskit-mysql"
  ]);
  assert.equal(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    source
  );
});

test("explicit registered technologies are matched and composed without AI", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

Use JSKIT and MySQL.
`
  });
  const result = await materializeStackIntent({
    projectRoot: root,
    runner: async () => {
      throw new Error("Known registered technologies must not invoke AI.");
    }
  });

  assert.equal(result.selection.method, "registered-alias");
  assert.deepEqual(result.selection.requested, ["jskit-mysql"]);
  assert.deepEqual(result.composition.components, [
    "nodejs",
    "jskit",
    "mysql",
    "jskit-mysql"
  ]);
});

test("mixed web intent never hides an explicitly named unknown technology behind the default", async (t) => {
  const source = `# Stack

## Provided

Make a Laravel web app with MySQL.
`;
  const root = await createGitProject(t, {
    "genesis/stack.md": source
  });
  let calls = 0;

  await assert.rejects(
    materializeStackIntent({
      projectRoot: root,
      runner: async ({ mode }) => {
        calls += 1;
        assert.equal(mode, "SELECT_STACK");
        return report(
          mode,
          "blocked",
          "The named unregistered technology must enter explicit selection."
        );
      }
    }),
    (error) => error.code === "STACK_SELECTION_BLOCKED"
  );
  assert.equal(calls, 1);
  assert.equal(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    source
  );
});

test("stack selection rejects invalid ids and concurrent Provided changes", async (t) => {
  const invalidRoot = await createGitProject(t, {
    "genesis/stack.md": "# Stack\n\n## Provided\n\nBuild with Example Runtime.\n"
  });
  await assert.rejects(
    materializeStackIntent({
      projectRoot: invalidRoot,
      runner: async ({ mode, workspaceRoot }) => {
        assert.equal(mode, "SELECT_STACK");
        await writeWorkspace(
          workspaceRoot,
          "stack-selection.json",
          `${JSON.stringify({
            schemaVersion: 1,
            recipe: null,
            pieces: [],
            unknown: ["nodejs"],
            reason: "Incorrectly classified a registered piece."
          }, null, 2)}\n`
        );
        return report(mode, "updated", "Selected an invalid record.");
      }
    }),
    (error) => error.code === "STACK_SELECTION_INVALID"
  );

  const concurrentSource = "# Stack\n\n## Provided\n\nBuild with Other Runtime.\n";
  const concurrentRoot = await createGitProject(t, {
    "genesis/stack.md": concurrentSource
  });
  await assert.rejects(
    materializeStackIntent({
      projectRoot: concurrentRoot,
      runner: async ({ mode, workspaceRoot }) => {
        assert.equal(mode, "SELECT_STACK");
        await writeWorkspace(
          workspaceRoot,
          "stack-selection.json",
          `${JSON.stringify({
            schemaVersion: 1,
            recipe: null,
            pieces: ["nodejs"],
            unknown: [],
            reason: "Selected a registered command-line runtime."
          }, null, 2)}\n`
        );
        await fs.appendFile(
          path.join(concurrentRoot, "genesis/stack.md"),
          "\nA concurrent product decision.\n"
        );
        return report(mode, "updated", "Selected one registered runtime.");
      }
    }),
    (error) => error.code === "CONCURRENT_PROJECT_CHANGE"
  );
  assert.match(
    await fs.readFile(path.join(concurrentRoot, "genesis/stack.md"), "utf8"),
    /A concurrent product decision/u
  );
});

test("ambiguous intent lets AI select ids but only durable seeding writes unknown guidance", async (t) => {
  const root = await createGitProject(t, {
    "genesis/stack.md": `# Stack

## Provided

Build the service with Example Runtime.
`
  });
  const modes = [];
  const result = await materializeStackIntent({
    projectRoot: root,
    runner: async ({ allowedPaths, mode, prompt, workspaceRoot }) => {
      modes.push(mode);
      if (mode === "SELECT_STACK") {
        assert.deepEqual(allowedPaths, ["stack-selection.json"]);
        assert.match(prompt, /"registeredRecipes"/u);
        await writeWorkspace(
          workspaceRoot,
          "stack-selection.json",
          `${JSON.stringify({
            schemaVersion: 1,
            recipe: null,
            pieces: [],
            unknown: ["example-runtime"],
            reason: "The request explicitly names an unregistered runtime."
          }, null, 2)}\n`
        );
        return report(mode, "updated", "Selected one unknown runtime.");
      }
      assert.equal(mode, "SEED_STACK");
      await writeWorkspace(
        workspaceRoot,
        "stack-proposals/example-runtime.md",
        `# Stack piece: example-runtime

## Description

An example runtime used to prove intent-driven discovery.

## Requires

- Nothing.

## Seeding

- Use the runtime's documented native generator.

## Development

### Genesis structure

- Commands are public boundaries and single-consumer helpers remain private.

## Commands

- Verify \`syntax\`: \`example-runtime\` \`verify\`
`
      );
      return report(mode, "updated", "Researched the selected runtime.");
    }
  });

  assert.deepEqual(modes, ["SELECT_STACK", "SEED_STACK"]);
  assert.equal(result.selected, true);
  assert.deepEqual(result.selection.unknown, ["example-runtime"]);
  assert.deepEqual(
    parseStackSource(
      await fs.readFile(path.join(root, "genesis/stack.md"), "utf8")
    ).components.map(({ id }) => id),
    ["example-runtime"]
  );
});

test("seed-stack performs durable unknown-piece discovery and preserves a contribution proposal", async (t) => {
  const root = await createGitProject(t);
  let calls = 0;
  const result = await seedStack({
    pieces: ["example-runtime"],
    projectRoot: root,
    runner: async ({ allowedPathPrefixes, mode, prompt, workspaceRoot }) => {
      calls += 1;
      assert.equal(mode, "SEED_STACK");
      assert.deepEqual(allowedPathPrefixes, [
        "stack-proposals/",
        ".genesis-seed-lab/"
      ]);
      assert.match(prompt, /"unknownPieces": \[\s*"example-runtime"/u);
      await writeWorkspace(
        workspaceRoot,
        "stack-proposals/example-runtime.md",
        `# Stack piece: example-runtime

## Description

An example runtime used to prove unknown-piece discovery.

## Requires

- Nothing.

## Environment

- \`EXAMPLE_PORT\` optionally selects the listener port.

## Seeding

- Use the runtime's native project generator and retain its lockfile.

## Development

### Genesis structure

- Executable commands are Program primaries; single-consumer helpers remain private.

## Commands

- Verify \`syntax\`: \`node\` \`--check\` \`src/index.js\`
`
      );
      await writeWorkspace(
        workspaceRoot,
        ".genesis-seed-lab/evidence.txt",
        "native generator inspected\n"
      );
      return report(mode, "updated", "Researched the example runtime.");
    }
  });

  assert.equal(calls, 1);
  assert.equal(result.mode, "SEED_STACK");
  assert.equal(result.applied, true);
  assert.deepEqual(result.discovered, ["example-runtime"]);
  assert.equal(result.contributionProposals.length, 1);
  assert.match(result.candidateStack, /stack\.md$/u);
  assert.match(
    await fs.readFile(result.candidateStack, "utf8"),
    /### `example-runtime`/u
  );
  assert.match(
    await fs.readFile(result.contributionProposals[0], "utf8"),
    /^# Stack piece: example-runtime$/mu
  );
  const stack = parseStackSource(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8")
  );
  assert.deepEqual(stack.components.map(({ id }) => id), ["example-runtime"]);
  assert.match(stack.development, /single-consumer helpers remain private/u);
  await assert.rejects(
    fs.access(path.join(root, ".genesis-seed-lab")),
    (error) => error.code === "ENOENT"
  );
});

test("stack seeding rejects proposals that replace known catalog pieces", async (t) => {
  const root = await createGitProject(t);
  let calls = 0;
  await assert.rejects(
    seedStack({
      pieces: ["unknown-runtime"],
      projectRoot: root,
      runner: async ({ mode, workspaceRoot }) => {
        calls += 1;
        const proposal = (id) => `# Stack piece: ${id}

## Description

A proposed native runtime.

## Requires

- Nothing.

## Seeding

- Use the native scaffolder.

## Development

### Genesis structure

- Commands are public boundaries and helpers remain private.
`;
        await writeWorkspace(
          workspaceRoot,
          "stack-proposals/unknown-runtime.md",
          proposal("unknown-runtime")
        );
        await writeWorkspace(
          workspaceRoot,
          "stack-proposals/nodejs.md",
          proposal("nodejs")
        );
        return report(mode, "updated", "Proposed stack pieces.");
      }
    }),
    (error) => (
      error.code === "STACK_SEED_INVALID"
      && error.details.piece === "nodejs"
    )
  );
  assert.equal(calls, 3);
});

test("stack seeding gives an invalid candidate a real diagnostic repair turn", async (t) => {
  const root = await createGitProject(t);
  let calls = 0;
  const result = await seedStack({
    pieces: ["jskit"],
    projectRoot: root,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      calls += 1;
      const stackPath = path.join(workspaceRoot, "genesis/stack.md");
      const source = await fs.readFile(stackPath, "utf8");
      if (calls === 1) {
        await fs.writeFile(
          stackPath,
          source.replace(
            "- Prepare `dependencies`: `npm` `ci`",
            "- Synchronize `dependencies`: `npm` `ci`"
          ),
          "utf8"
        );
      } else {
        assert.match(prompt, /STACK_COMMANDS_INVALID/u);
        assert.match(prompt, /Synchronize `dependencies`/u);
        await fs.writeFile(
          stackPath,
          source.replace(
            "- Synchronize `dependencies`: `npm` `ci`",
            "- Prepare `dependencies`: `npm` `ci`"
          ),
          "utf8"
        );
      }
      return report(mode, "updated", "Repaired stack command grammar.");
    }
  });

  assert.equal(calls, 2);
  assert.equal(result.status, "updated");
  assert.match(
    await fs.readFile(path.join(root, "genesis/stack.md"), "utf8"),
    /- Prepare `dependencies`: `npm` `ci`/u
  );
});

test("seed-stack resumes the preserved research workspace after interruption", async (t) => {
  const root = await createGitProject(t);
  const proposal = `# Stack piece: resumable-runtime

## Description

A runtime whose research can resume.

## Requires

- Nothing.

## Seeding

- Use the native scaffolder.

## Development

### Genesis structure

- Commands are public boundaries and their helpers are private.
`;
  let firstWorkspace;
  await assert.rejects(
    seedStack({
      pieces: ["resumable-runtime"],
      projectRoot: root,
      runner: async ({ workspaceRoot }) => {
        firstWorkspace = workspaceRoot;
        await writeWorkspace(
          workspaceRoot,
          "stack-proposals/resumable-runtime.md",
          proposal
        );
        throw new Error("simulated runner interruption");
      }
    }),
    /simulated runner interruption/u
  );
  await fs.access(path.join(firstWorkspace, "stack-proposals/resumable-runtime.md"));

  let resumedWorkspace;
  const resumed = await seedStack({
    projectRoot: root,
    resume: true,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      resumedWorkspace = workspaceRoot;
      assert.match(prompt, /simulated runner interruption/u);
      assert.equal(
        await fs.readFile(
          path.join(workspaceRoot, "stack-proposals/resumable-runtime.md"),
          "utf8"
        ),
        proposal
      );
      return report(mode, "updated", "Continued preserved stack research.");
    }
  });
  assert.equal(resumedWorkspace, firstWorkspace);
  assert.equal(resumed.applied, true);
  assert.deepEqual(resumed.discovered, ["resumable-runtime"]);
});

test("seed-stack abort discards an interrupted private research run", async (t) => {
  const root = await createGitProject(t);
  let interruptedWorkspace;
  await assert.rejects(
    seedStack({
      pieces: ["abandoned-runtime"],
      projectRoot: root,
      runner: async ({ workspaceRoot }) => {
        interruptedWorkspace = workspaceRoot;
        await writeWorkspace(
          workspaceRoot,
          ".genesis-seed-lab/evidence.txt",
          "incomplete research\n"
        );
        throw new Error("simulated abandoned research");
      }
    }),
    /simulated abandoned research/u
  );
  await fs.access(interruptedWorkspace);

  const aborted = await seedStack({
    abort: true,
    projectRoot: root
  });
  assert.equal(aborted.status, "aborted");
  assert.equal(aborted.applied, false);
  await assert.rejects(
    fs.access(interruptedWorkspace),
    (error) => error.code === "ENOENT"
  );
  await assert.rejects(
    seedStack({
      projectRoot: root,
      resume: true
    }),
    (error) => error.code === "STACK_SEED_RUN_REQUIRED"
  );
});

test("stack curation refines component and Project blocks without changing the ledger", async (t) => {
  const root = await createGitProject(t);
  await addStack({
    pieces: ["jskit"],
    projectRoot: root
  });
  const before = await fs.readFile(path.join(root, "genesis/stack.md"), "utf8");
  const ledger = parseStackSource(before).components;

  const result = await resolveStack({
    projectRoot: root,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      assert.match(prompt, /Refine the block belonging to the installed component/u);
      const current = await fs.readFile(
        path.join(workspaceRoot, "genesis/stack.md"),
        "utf8"
      );
      const refined = current
        .replace(
          "## Seeding\n\n### `nodejs`",
          "## Seeding\n\n### Project\n\n- This application keeps its generated shell.\n\n### `nodejs`"
        )
        .replace(
          "- Apply the minimum-public-surface rule.",
          "- Apply the minimum-public-surface rule.\n- Prefer the framework's installed agent documentation before remote discovery."
        );
      await writeWorkspace(
        workspaceRoot,
        "genesis/stack.md",
        refined
      );
      return report(mode, "updated", "Refined reusable and project stack facts.");
    }
  });

  assert.equal(result.applied, true);
  const after = result.stack;
  assert.deepEqual(
    after.components.map(({ id, source, seedHash, requires, conflicts }) => ({
      id,
      source,
      seedHash,
      requires,
      conflicts
    })),
    ledger.map(({ id, source, seedHash, requires, conflicts }) => ({
      id,
      source,
      seedHash,
      requires,
      conflicts
    }))
  );
  assert.match(after.seeding, /This application keeps its generated shell/u);
  assert.match(after.development, /installed agent documentation/u);
});
