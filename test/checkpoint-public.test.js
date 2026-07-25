import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  applicableCheckpoint,
  checkpointKey,
  gitContext,
  removeCheckpoints,
  writeCheckpoint,
  writeCheckpoints
} from "../src/index/git.js";
import { runGitText } from "../src/index/process.js";
import { currentPairSnapshot } from "../src/index/snapshot.js";
import {
  pairFromInput,
  sha256,
  stableJson
} from "../src/index/utils.js";
import {
  createGitProject,
  git
} from "./oracle-helpers.js";

const SIMPLE_PROGRAM = `# Value

## Uses

- Nothing outside this file.

## Provides

### \`value()\`

#### Parameters

No parameters.

#### What it does

It returns one number.

#### Returns

The number.
`;

function stateFor(context, pair, snapshot, recordedAt = "2026-01-01T00:00:00.000Z") {
  return {
    head: context.head,
    branch: context.branch,
    pair,
    snapshot,
    contextHash: null,
    dependencyHash: null,
    runner: { model: "gpt-5.6-sol", reasoningEffort: "xhigh" },
    recordedAt
  };
}

function moduleFilename(context, programPath) {
  const key = checkpointKey(context, programPath);
  return `${createHash("sha256").update(key).digest("hex")}.json`;
}

async function treeEntries(root) {
  const listing = await git(root, [
    "ls-tree",
    "-r",
    "refs/worktree/genesis/state"
  ]);
  return new Map(
    listing.trim().split("\n").filter(Boolean).map((line) => {
      const match = line.match(/^100644 blob ([0-9a-f]+)\t(.+)$/u);
      assert.ok(match, `Unexpected private-state tree entry: ${line}`);
      return [match[2], match[1]];
    })
  );
}

test("private accepted state is sharded and one module update preserves every unrelated blob", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/alpha.js.md": SIMPLE_PROGRAM,
    "genesis/src/beta.js.md": SIMPLE_PROGRAM,
    "src/alpha.js": "export function value() { return 1; }\n",
    "src/beta.js": "export function value() { return 2; }\n"
  });
  const context = await gitContext(root);
  const alphaPair = pairFromInput(root, "genesis/src/alpha.js.md");
  const betaPair = pairFromInput(root, "genesis/src/beta.js.md");
  const alphaState = stateFor(
    context,
    alphaPair,
    await currentPairSnapshot(root, alphaPair)
  );
  const betaState = stateFor(
    context,
    betaPair,
    await currentPairSnapshot(root, betaPair)
  );

  await writeCheckpoints(context, [
    { programPath: alphaPair.programPath, moduleState: alphaState },
    { programPath: betaPair.programPath, moduleState: betaState }
  ]);
  const before = await treeEntries(root);
  assert.deepEqual([...before.keys()].sort(), [
    `modules/${moduleFilename(context, alphaPair.programPath)}`,
    `modules/${moduleFilename(context, betaPair.programPath)}`,
    "schema.json"
  ].sort());
  assert.equal(before.has("state.json"), false);
  assert.equal(
    (await applicableCheckpoint(context, alphaPair)).applicable,
    true
  );
  assert.equal(
    (await applicableCheckpoint(context, betaPair)).applicable,
    true
  );

  await writeCheckpoint(
    context,
    alphaPair.programPath,
    stateFor(
      context,
      alphaPair,
      alphaState.snapshot,
      "2026-01-02T00:00:00.000Z"
    )
  );
  const after = await treeEntries(root);
  const alphaFile = `modules/${moduleFilename(context, alphaPair.programPath)}`;
  const betaFile = `modules/${moduleFilename(context, betaPair.programPath)}`;
  assert.notEqual(after.get(alphaFile), before.get(alphaFile));
  assert.equal(after.get(betaFile), before.get(betaFile));

  await removeCheckpoints(context, [betaPair.programPath]);
  const removed = await treeEntries(root);
  assert.equal(removed.has(alphaFile), true);
  assert.equal(removed.has(betaFile), false);
});

function fileState(content) {
  return {
    exists: true,
    hash: sha256(content),
    mode: 0o100644,
    content: content.toString("base64")
  };
}

function absentState() {
  return { exists: false, hash: null, mode: null };
}

function largeModule(context, name, content) {
  const pair = {
    programPath: `genesis/src/${name}.js.md`,
    implementationPath: `src/${name}.js`,
    auxiliaryRoot: `src/${name}/`
  };
  return stateFor(context, pair, {
    program: fileState(content),
    implementation: absentState(),
    auxiliaries: {}
  });
}

test("many accepted modules may exceed the former aggregate size limit when each shard is bounded", async (t) => {
  const root = await createGitProject(t);
  const context = await gitContext(root);
  const alphaContent = Buffer.alloc(7 * 1024 * 1024, 0x61);
  const betaContent = Buffer.alloc(7 * 1024 * 1024, 0x62);
  const alpha = largeModule(context, "alpha", alphaContent);
  const beta = largeModule(context, "beta", betaContent);
  assert.ok(
    Buffer.byteLength(stableJson({
      version: 1,
      modules: {
        [checkpointKey(context, alpha.pair.programPath)]: alpha,
        [checkpointKey(context, beta.pair.programPath)]: beta
      }
    })) > 16 * 1024 * 1024
  );

  await writeCheckpoints(context, [
    { programPath: alpha.pair.programPath, moduleState: alpha },
    { programPath: beta.pair.programPath, moduleState: beta }
  ]);
  assert.equal(
    (await applicableCheckpoint(context, alpha.pair)).applicable,
    true
  );
  assert.equal(
    (await applicableCheckpoint(context, beta.pair)).applicable,
    true
  );
});

test("the next checkpoint write migrates a valid legacy aggregate without losing modules", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/alpha.js.md": SIMPLE_PROGRAM,
    "genesis/src/beta.js.md": SIMPLE_PROGRAM,
    "src/alpha.js": "export function value() { return 1; }\n",
    "src/beta.js": "export function value() { return 2; }\n"
  });
  const context = await gitContext(root);
  const alphaPair = pairFromInput(root, "genesis/src/alpha.js.md");
  const betaPair = pairFromInput(root, "genesis/src/beta.js.md");
  const alphaState = stateFor(
    context,
    alphaPair,
    await currentPairSnapshot(root, alphaPair)
  );
  const legacy = stableJson({
    version: 1,
    modules: {
      [checkpointKey(context, alphaPair.programPath)]: alphaState
    }
  });
  const blob = await runGitText(root, ["hash-object", "-w", "--stdin"], {
    input: legacy
  });
  const tree = await runGitText(root, ["mktree"], {
    input: `100644 blob ${blob}\tstate.json\n`
  });
  const commit = await runGitText(root, [
    "-c", "user.name=Genesis Oracle",
    "-c", "user.email=oracle@local",
    "commit-tree", tree
  ], {
    input: "Legacy private state\n"
  });
  await git(root, [
    "update-ref",
    "refs/worktree/genesis/state",
    commit
  ]);
  assert.equal(
    (await applicableCheckpoint(context, alphaPair)).applicable,
    true
  );

  await writeCheckpoint(
    context,
    betaPair.programPath,
    stateFor(
      context,
      betaPair,
      await currentPairSnapshot(root, betaPair)
    )
  );
  const entries = await treeEntries(root);
  assert.equal(entries.has("state.json"), false);
  assert.equal(entries.has("schema.json"), true);
  assert.equal(
    (await applicableCheckpoint(context, alphaPair)).applicable,
    true
  );
  assert.equal(
    (await applicableCheckpoint(context, betaPair)).applicable,
    true
  );
});
