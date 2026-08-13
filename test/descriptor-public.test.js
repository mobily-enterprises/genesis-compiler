import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import descriptor from "../package.descriptor.mjs";
import {
  installedAssetNames,
  installedAssetUrl
} from "../src/index/assets.js";

const execFileAsync = promisify(execFile);
const assetUrls = Object.fromEntries(
  installedAssetNames().map((name) => [name, installedAssetUrl(name)])
);

test("the external Vibe64 descriptor has the exact public package shape", () => {
  assert.deepEqual(descriptor, {
    packageVersion: 1,
    packageId: "genesis-compiler",
    version: "0.1.0",
    kind: "runtime",
    description: "Owns Blueprint-to-Program compilation, Program-to-Machine realization with mandatory quality review, deterministic navigation, reconciliation and conversion, and streamed steerable Codex app-server execution through the Genesis library and CLI.",
    dependsOn: [],
    capabilities: {
      provides: ["library.genesis"],
      requires: []
    },
    runtime: {
      server: { providers: [] },
      client: { providers: [] }
    },
    metadata: {
      apiSummary: {
        surfaces: [
          {
            subpath: ".",
            summary: "Exposes deterministic project checking, Blueprint/Program reconciliation, stateless one-step navigation, mandatory Machine quality, synchronization/conversion, and standalone or shared app-server run control."
          },
          {
            subpath: "./cli",
            summary: "Exposes command-line checking, update, one-step next, live reasoning summaries, stdin-first steering, sway fallback, and interruption through the standalone Genesis entrypoint."
          }
        ],
        containerTokens: {
          server: [],
          client: []
        }
      },
      jskit: {
        scaffoldShape: "library-v1",
        scaffoldMode: "manual",
        lane: "default"
      }
    },
    mutations: {
      dependencies: {
        runtime: {
          "@babel/parser": "^7.29.3",
          "@jskit-ai/agent-docs": "latest",
          "@vue/compiler-dom": "^3.5.34",
          "@vue/compiler-sfc": "^3.5.34",
          "yaml": "^2.9.0"
        },
        dev: {}
      },
      packageJson: { scripts: {} },
      procfile: {},
      files: [],
      text: []
    }
  });
  assert.equal(Object.isFrozen(descriptor), true);
  assert.equal(Object.isFrozen(descriptor.metadata), true);
  assert.equal(Object.isFrozen(descriptor.metadata.apiSummary.surfaces), true);
  assert.equal(Object.isFrozen(descriptor.metadata.apiSummary.surfaces[0]), true);
  assert.equal(Object.isFrozen(descriptor.mutations.dependencies.runtime), true);
});

test("the npm package includes the simplified lifecycle authorities once", async () => {
  const manifest = JSON.parse(await fs.readFile(
    new URL("../package.json", import.meta.url),
    "utf8",
  ));
  assert.equal(
    manifest.description,
    "Compiles a living Blueprint into Program and a managed, quality-reviewed Machine with streamed steerable execution.",
  );
  assert.deepEqual(manifest.exports, {
    ".": "./src/index.js",
    "./cli": "./src/cli.js",
  });
  assert.equal(manifest.dependencies["@jskit-ai/agent-docs"], "latest");
  for (const directory of [
    ".genesis/ownership",
    "docs/stack-piece-authoring.md",
    "docs/vibe64-app-server-integration.md",
    "prompts",
    "schemas",
    "skills",
    "src",
    "technology-profiles",
  ]) {
    assert.equal(
      manifest.files.filter((entry) => entry === directory).length,
      1,
      directory,
    );
  }
});

test("the packed tutorial retains every package-local documentation target", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const { stdout } = await execFileAsync("npm", [
    "pack",
    "--dry-run",
    "--json",
    "--ignore-scripts",
  ], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });
  const files = new Set(JSON.parse(stdout)[0].files.map(({ path }) => path));
  for (const target of [
    "README.md",
    "docs/stack-piece-authoring.md",
    "docs/vibe64-app-server-integration.md",
  ]) assert.equal(files.has(target), true, target);
});

test("the retired behavioral-oracle modules and assets are not distributed", async () => {
  const source = await fs.readFile(
    new URL("../src/index/sync.js", import.meta.url),
    "utf8",
  );
  const retired = [
    "behavioral-verification-report.js",
    "boundary-executor.js",
    "execution-map.js",
    "legacy-realization-bindings.js",
    "realization-binding-plan.js",
    "realization-verification.js",
    "semantic-brief.js",
    "semantic-default-binding.js",
    "semantic-verification-evidence.js",
    "semantic-verification.js",
    "synchronization-conformance.js",
  ];
  const installedModules = await fs.readdir(
    new URL("../src/index/", import.meta.url),
  );
  for (const dependency of retired) {
    assert.equal(installedModules.includes(dependency), false, dependency);
    assert.equal(source.includes(dependency), false, dependency);
  }
  for (const name of [
    "semanticBrief",
    "executionMap",
    "conformanceReviewer",
    "semanticBriefSchema",
    "executionMapSchema",
    "behavioralVerificationReportSchema",
  ]) {
    assert.equal(Object.hasOwn(assetUrls, name), false, name);
  }
  assert.equal(source.includes("inspectSynchronizationConformance"), false);
  assert.equal(source.includes("verifySynchronizationCandidate"), false);
});

test("the package registers its complete Node.js skill and profile assets", () => {
  for (const [name, suffix] of [
    ["nodejsAgentSkill", "/skills/nodejs/SKILL.md"],
    ["nodejsAgentMetadata", "/skills/nodejs/agents/openai.yaml"],
    ["nodejsTechnologyProfile", "/technology-profiles/nodejs.md"],
  ]) {
    assert.ok(assetUrls[name] instanceof URL, name);
    assert.equal(assetUrls[name].pathname.endsWith(suffix), true, name);
    assert.equal(
      Object.values(assetUrls).filter((value) => value.href === assetUrls[name].href).length,
      1,
      name,
    );
  }
});

test("the package registers its stack-managed substrate authority schema", async () => {
  assert.ok(assetUrls.substrateSchema instanceof URL);
  assert.equal(
    assetUrls.substrateSchema.pathname.endsWith("/schemas/substrate.schema.json"),
    true,
  );
  assert.equal(
    Object.values(assetUrls)
      .filter((value) => value.href === assetUrls.substrateSchema.href).length,
    1,
  );
  const schema = JSON.parse(await fs.readFile(assetUrls.substrateSchema, "utf8"));
  assert.equal(schema.properties.schemaVersion.const, 1);
  assert.deepEqual(schema.properties.files.items.properties.kind.enum, [
    "container",
    "ledger",
    "projection",
  ]);
});

test("the README teaches the living-Blueprint and compact-stack contract", async () => {
  const readme = await fs.readFile(new URL("../README.md", import.meta.url), "utf8");
  assert.match(
    readme,
    /grow the living Blueprint for an intended product change[\s\S]*review and install the complete Program/iu,
  );
  assert.match(
    readme,
    /Program and `genesis\/types\.md` are an[\s\S]*accepted, replaceable projection of the exact Blueprint/u,
  );
  assert.doesNotMatch(readme, /^### 1\. Change Program first$/mu);
  assert.match(
    readme,
    /only `### Project` machine facts beneath `## Capabilities`,[\s\S]*`## Commands`/u,
  );
  assert.match(readme, /New compact stacks contain no `## Provided`/u);
  assert.match(
    readme,
    /support `PROGRAM_TO_IMPLEMENTATION`,[\s\S]*`IMPLEMENTATION_TO_PROGRAM`,[\s\S]*`RECONCILE_BOTH`, and `NO_CHANGE`/u,
  );
  assert.doesNotMatch(readme, /reverse\/reconciliation sync is not currently supported/u);
  for (const reference of [
    "skills/jskit/references/app-operations.md",
    "skills/jskit/references/crud-operations.md",
    "skills/jskit/references/ui-operations.md",
  ]) {
    assert.equal(readme.includes(reference), true, reference);
  }
});

test("the public docs teach stateless one-step navigation and exact v5 currency", async () => {
  const [readme, agentPrompt, plan] = await Promise.all([
    fs.readFile(new URL("../README.md", import.meta.url), "utf8"),
    fs.readFile(new URL("../prompts/agent.txt", import.meta.url), "utf8"),
    fs.readFile(
      new URL("../BLUEPRINT_TO_PROGRAM_TO_MACHINE_PLAN.md", import.meta.url),
      "utf8",
    ),
  ]);

  assert.match(readme, /`genesis next` reruns that inspection and executes exactly one/iu);
  assert.match(readme, /no stored workflow plan, state token,[\s\S]*automatic chaining/iu);
  assert.match(readme, /`repair-generated-state`[\s\S]*`\["genesis", "check", "--write"\]`/u);
  assert.match(readme, /`programRevision` is deliberately selective[\s\S]*reachable Program dependency closure[\s\S]*Substrate/iu);
  assert.match(readme, /missing binding is `unbound`[\s\S]*Machine[\s\S]*`incomplete`[\s\S]*legacy binding[\s\S]*`unproven`/iu);
  assert.match(readme, /substrate status is independently `current`,[\s\S]*`migration-required`, or `invalid`/iu);
  assert.match(agentPrompt, /`genesis next` is a stateless convenience controller[\s\S]*executes at most the one currently selected operation/iu);
  assert.match(agentPrompt, /`genesis update --resolve-from blueprint\|program`[\s\S]*never merges/iu);
  assert.match(plan, /`next` stores no plan or state token[\s\S]*executes at most one operation/iu);
  assert.match(plan, /Version-five Program input identity[\s\S]*reachable Program dependency closure[\s\S]*excludes[\s\S]*substrate/iu);
  assert.match(readme, /no `--expect-state`/u);
});

test("the README is a complete runnable tutorial and documents live progress honestly", async () => {
  const readme = await fs.readFile(new URL("../README.md", import.meta.url), "utf8");

  for (const heading of [
    "Tutorial 1: create a new application",
    "Tutorial 2: make an intentional behavior change",
    "Tutorial 3: handle an implementation defect",
    "Tutorial 4: adopt existing source",
    "Tutorial 5: change architecture explicitly",
    "Tutorial 6: use `check` and `next` as the normal control loop",
    "Tutorial 7: resolve a Blueprint/Program conflict without merging",
    "Tutorial 8: drive Genesis from an IDE or controller",
    "Tutorial 9: understand the mandatory Machine Deslop pass",
  ]) {
    assert.equal(readme.includes(`## ${heading}`), true, heading);
  }

  assert.match(
    readme,
    /npm ci[\s\S]*DB_CLIENT=mysql2 npm run db:migrate[\s\S]*npm test[\s\S]*npm run build[\s\S]*DB_CLIENT=mysql2 npm start/u,
  );
  assert.match(
    readme,
    /initial full `genesis\/blueprint\.md`, complete[\s\S]*Program, accepted receipt, Machine bindings/u,
  );
  assert.match(
    readme,
    /`code: "CODEX_REASONING_SUMMARY"`[\s\S]*JSONL consumers receive the original bounded[\s\S]*summary in `message`/u,
  );
  assert.match(
    readme,
    /genesis sway "Keep categories optional\."[\s\S]*genesis interrupt[\s\S]*expected[\s-]*turn id/u,
  );
  assert.match(
    readme,
    /mandatory Machine Deslop pass[\s\S]*Every selected Stack component[\s\S]*There is intentionally no `genesis deslop`/u,
  );
  assert.match(
    readme,
    /one deliberately coarse shared Machine[\s\S]*schema version[\s\n]*2[\s\S]*assessment\/rebuild[\s\S]*Blueprint remains frozen in the outer controller/iu,
  );
  assert.match(
    readme,
    /Every later step comes from a fresh `check`/u,
  );
});
