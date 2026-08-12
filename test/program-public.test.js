import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  authorProgram,
  buildProgramProjection,
  checkProgram,
  definePromptRunner,
  parseProgram,
  readProgramAuthorPrompt,
  realizeProject,
  synchronizeFile as synchronizeFilePublic
} from "../src/index.js";
import {
  GREETING_PROGRAM,
  createGitProject,
  noChangeDeslopRunner,
  report,
  writeWorkspace,
  writeFiles
} from "./oracle-helpers.js";

function synchronizeFile(options) {
  return synchronizeFilePublic({ deslopRunner: noChangeDeslopRunner, ...options });
}

test("the public Program facade has no generation-resume control", () => {
  assert.doesNotMatch(String(authorProgram), /\bresume\b/u);
});

test("exports only the public library operations", async () => {
  const library = await import("../src/index.js");
  assert.deepEqual(Object.keys(library).sort(), [
    "addStack",
    "authorProgram",
    "buildProgramProjection",
    "checkProgram",
    "convertProject",
    "createProjectAppServerRunner",
    "definePromptRunner",
    "initializeBlueprint",
    "initializeStack",
    "inspectBinding",
    "inspectProjectActiveRun",
    "interruptProjectActiveRun",
    "listStackPieces",
    "moveModule",
    "nextProject",
    "parseProgram",
    "publishProjectAppServerRun",
    "readAgentPrompt",
    "readProgramAuthorPrompt",
    "realizeProject",
    "rebindModule",
    "removeModule",
    "startProjectAppServerRun",
    "statusFile",
    "swayProjectActiveRun",
    "syncChanged",
    "synchronizeFile",
    "updateProject"
  ]);
});

test("the public Machine facade exposes only the simplified builder lifecycle", async () => {
  const source = String(realizeProject);
  assert.doesNotMatch(
    source,
    /\bregisteredNodeRuntimeRoot\b|\bresume\b/u,
  );
  await assert.rejects(
    realizeProject({
      projectRoot: ".",
      runner: "not-a-runner",
    }),
    (error) => error.code === "REALIZATION_REQUEST_INVALID",
  );
});

test("Program declares the stable language-independent diagnostic surface", async () => {
  const types = await fs.readFile(
    fileURLToPath(new URL("../genesis/types.md", import.meta.url)),
    "utf8"
  );
  assert.match(types, /stable machine-readable identity/u);
  assert.match(types, /structured `details`/u);
  assert.match(types, /optional actionable `guidance`/u);
  assert.match(types, /An established code keeps its meaning/u);
  assert.doesNotMatch(
    types,
    /\b(?:CODEX|JSKIT|NODE|TARGET_ADAPTER|PROJECT_INSTALL_JOURNAL)_/u,
  );
});

test("parses the three-part public function format", () => {
  const parsed = parseProgram(GREETING_PROGRAM, {
    programPath: "genesis/src/greet.js.md"
  });
  assert.equal(parsed.valid, true);
  assert.equal(parsed.title, "Greeting");
  assert.deepEqual(parsed.provides[0].parameters, [{
    description: "`name`: the recipient name as text",
    fields: [],
    name: "name"
  }]);
  assert.match(parsed.provides[0].behavior, /Hello/u);
  assert.match(parsed.provides[0].returns, /greeting/u);
});

test("rejects behavior that is not scoped to a provided identity", () => {
  const parsed = parseProgram(GREETING_PROGRAM.replace(
    "## Provides\n",
    "## Provides\n\nEvery operation silently follows this policy.\n",
  ), {
    programPath: "genesis/src/greet.js.md",
  });
  assert.equal(parsed.valid, false);
  assert.deepEqual(
    parsed.diagnostics.filter((entry) => (
      entry.code === "UNSCOPED_PROGRAM_PROVIDE_CONTENT"
    )).map((entry) => entry.line),
    [11],
  );
});

test("neutral Program declares its technology-independent public boundary", () => {
  const source = GREETING_PROGRAM.replace(
    "\n## Uses",
    "\n## Boundary\n\n`service`\n\n## Uses"
  );
  const parsed = parseProgram(source, {
    programPath: "genesis/greeting-service.md"
  });
  assert.equal(parsed.valid, true, JSON.stringify(parsed.diagnostics));
  assert.equal(parsed.boundaryKind, "service");
  assert.equal(parsed.provides[0].kind, "function");

  const missing = parseProgram(GREETING_PROGRAM, {
    programPath: "genesis/greeting-service.md"
  });
  assert.equal(missing.valid, false);
  assert.equal(missing.diagnostics.some((entry) => (
    entry.code === "PROGRAM_BOUNDARY_REQUIRED"
  )), true);

  const command = parseProgram(source
    .replace("`service`", "`command`")
    .replace("### `greet()`", "### `greet`"), {
    programPath: "genesis/greeting-command.md"
  });
  assert.equal(command.valid, true, JSON.stringify(command.diagnostics));
  assert.equal(command.provides[0].kind, "command");
});

test("a library may declare one technology-independent external consumer boundary", () => {
  const source = GREETING_PROGRAM.replace(
    "\n## Uses",
    "\n## Boundary\n\n`library`\n\nExternal consumers: Applications outside this Program graph call the distributed library.\n\n## Uses"
  );
  const parsed = parseProgram(source, {
    programPath: "genesis/greeting-library.md"
  });
  assert.equal(parsed.valid, true, JSON.stringify(parsed.diagnostics));
  assert.equal(
    parsed.externalConsumers,
    "Applications outside this Program graph call the distributed library."
  );

  const malformed = parseProgram(source.replace(
    "distributed library.",
    "distributed library"
  ), { programPath: "genesis/greeting-library.md" });
  assert.equal(malformed.valid, false);
  assert.equal(malformed.externalConsumers, null);
  assert.equal(malformed.diagnostics.some((entry) => (
    entry.code === "INVALID_EXTERNAL_CONSUMERS"
  )), true);

  const wrongKind = parseProgram(source.replace("`library`", "`service`"), {
    programPath: "genesis/greeting-service.md"
  });
  assert.equal(wrongKind.valid, false);
  assert.equal(wrongKind.diagnostics.some((entry) => (
    entry.code === "INVALID_EXTERNAL_CONSUMERS"
  )), true);
});

test("parses positional and object arguments without flattening them", () => {
  const source = GREETING_PROGRAM.replace(
    "* `name`: the recipient name as text",
    "* `prefix`: text placed first\n* an object containing:\n  * `name`: recipient text\n  * `punctuation`: optional text defaulting to `!`"
  );
  const parsed = parseProgram(source, { programPath: "genesis/src/greet.js.md" });
  assert.equal(parsed.valid, true);
  assert.deepEqual(parsed.provides[0].parameters.map((parameter) => ({
    fields: parameter.fields.map((field) => field.name),
    name: parameter.name
  })), [
    { fields: [], name: "prefix" },
    { fields: ["name", "punctuation"], name: null }
  ]);
});

test("reports malformed operation sections instead of guessing", () => {
  const parsed = parseProgram(
    GREETING_PROGRAM.replace("#### Returns", "#### Result"),
    { programPath: "genesis/src/greet.js.md" }
  );
  assert.equal(parsed.valid, false);
  assert.equal(parsed.diagnostics.some((entry) => (
    entry.code === "INVALID_RETURNS_COUNT"
  )), true);
  assert.equal(parsed.diagnostics.some((entry) => (
    entry.code === "UNEXPECTED_OPERATION_SECTION"
  )), true);

  const ambiguousUse = parseProgram(GREETING_PROGRAM.replace(
    "- Nothing outside this file.",
    "- [`format()`](@/src/first.js.md#format)\n- [`format()`](@/src/second.js.md#format)"
  ), { programPath: "genesis/src/greet.js.md" });
  assert.equal(ambiguousUse.valid, false);
  assert.equal(ambiguousUse.diagnostics.some((entry) => (
    entry.message.includes("format()")
  )), true);

  const duplicateUse = parseProgram(GREETING_PROGRAM.replace(
    "- Nothing outside this file.",
    "- [`format()`](@/src/format.js.md#format)\n- [`format()`](@/src/format.js.md#format)"
  ), { programPath: "genesis/src/greet.js.md" });
  assert.equal(duplicateUse.valid, false);

  const describedUse = parseProgram(GREETING_PROGRAM.replace(
    "- Nothing outside this file.",
    "- [`format()`](@/src/format.js.md#format) formats the greeting"
  ), { programPath: "genesis/src/greet.js.md" });
  assert.equal(describedUse.valid, false);
  assert.equal(describedUse.diagnostics.some((entry) => (
    entry.code === "INVALID_PROGRAM_USE"
    && /no trailing text/u.test(entry.message)
  )), true);
});

test("keeps types implicit and excludes Markdown links and code examples", () => {
  const source = GREETING_PROGRAM.replace(
    "The resulting greeting as text.",
    "A [Greeting result]; `[Not a type]`, ``[Still not a type]` inside one tick``, ```[Also not a type]```, `````[Not a type at any delimiter length]`````, and [`link`](@/other.md#link) are examples."
  );
  const parsed = parseProgram(source, { programPath: "genesis/src/greet.js.md" });
  assert.deepEqual(parsed.typeReferences.map((entry) => entry.name), ["Greeting result"]);
});

test("a Vue Program may use a semantic component name instead of its filename", () => {
  const source = `# Home route host

Hosts the public home route.

## Uses

- Nothing outside this file.

## Provides

### \`HomeRouteHost\`

The component presents the currently matched home child route.
`;
  const parsed = parseProgram(source, {
    programPath: "genesis/src/pages/home.vue.md"
  });

  assert.equal(parsed.valid, true);
  assert.deepEqual(parsed.provides.map(({ kind, name }) => ({ kind, name })), [{
    kind: "component",
    name: "HomeRouteHost"
  }]);
});

function counterProgram() {
  return `# Counters

Creates and advances named counters.

## Uses

- Nothing outside this file.

## Provides

- The exported class [\`Counter\`](#class-counter).

## Class \`Counter\`

Tracks one numeric value.

### \`constructor()\`

#### Parameters

* \`initialValue\`: the starting number

#### What it does

It creates a counter whose value is \`initialValue\`.

#### Returns

The new \`Counter\`.

### \`increment()\`

#### Parameters

No parameters.

#### What it does

It increases the counter's value by one.

#### Returns

The resulting number.

### \`static fromText()\`

#### Parameters

* \`source\`: text containing one number

#### What it does

It creates a counter from the number in \`source\`.

#### Returns

The new \`Counter\`.
`;
}

test("parses canonical class constructors and instance and static methods", () => {
  const source = counterProgram();
  const parsed = parseProgram(source, {
    programPath: "genesis/src/counter.js.md"
  });
  assert.equal(parsed.valid, true, JSON.stringify(parsed.diagnostics));
  assert.deepEqual(parsed.provides.map((provided) => ({
    kind: provided.kind,
    memberKind: provided.memberKind || null,
    name: provided.name,
    owner: provided.owner || null
  })), [
    { kind: "class", memberKind: null, name: "Counter", owner: null },
    { kind: "method", memberKind: "constructor", name: "constructor()", owner: "Counter" },
    { kind: "method", memberKind: "instance", name: "increment()", owner: "Counter" },
    { kind: "method", memberKind: "static", name: "fromText()", owner: "Counter" }
  ]);

  const projection = buildProgramProjection({
    programPath: "genesis/src/counter.js.md",
    programSource: source
  });
  assert.equal(new Set(projection.provides.map((provided) => provided.id)).size, 4);
  assert.equal(projection.provides.every((provided) => (
    provided.id.startsWith("@/src/counter.js.md#")
  )), true);
  assert.equal(projection.provides[3].memberKind, "static");

  const missingConstructor = parseProgram(
    source.replace(/### `constructor\(\)`[\s\S]*?(?=### `increment\(\)`)/u, ""),
    { programPath: "genesis/src/counter.js.md" }
  );
  assert.equal(missingConstructor.valid, false);

  const staticConstructor = parseProgram(
    source.replace("### `constructor()`", "### `static constructor()`"),
    { programPath: "genesis/src/counter.js.md" }
  );
  assert.equal(staticConstructor.valid, false);
});

test("rejects a candidate that changes a static class method into an instance method", async (t) => {
  const root = await createGitProject(t, {
    "genesis/src/counter.js.md": counterProgram()
  }, { exports: "./src/counter.js" });
  let attempts = 0;
  await synchronizeFile({
    inputPath: "genesis/src/counter.js.md",
    projectRoot: root,
    runner: async ({ mode, prompt, workspaceRoot }) => {
      attempts += 1;
      if (attempts === 2) {
        assert.match(prompt, /PAIR_SURFACE_MISMATCH/u);
        assert.match(prompt, /fromText\(\)/u);
        assert.match(prompt, /static/u);
      }
      await writeWorkspace(workspaceRoot, "src/counter.js", `export class Counter {
  constructor(initialValue) { this.value = initialValue; }
  increment() { this.value += 1; return this.value; }
  ${attempts === 1 ? "" : "static "}fromText(source) { return new Counter(Number(source)); }
}
`);
      return report(mode);
    }
  });
  assert.equal(attempts >= 2 && attempts <= 3, true);
});

test("accepts JavaScript's implicit zero-parameter class constructor", async (t) => {
  const providerProgram = `# Provider

Registers one application capability.

## Uses

- Nothing outside this file.

## Provides

- The exported class [\`Provider\`](#class-provider).

## Class \`Provider\`

Registers a capability with an application.

### \`constructor()\`

#### Parameters

No parameters.

#### What it does

It creates a provider ready to register its capability.

#### Returns

The new \`Provider\`.

### \`register()\`

#### Parameters

* \`app\`: the application receiving the capability

#### What it does

It marks \`app\` as ready.

#### Returns

No value.
`;
  const root = await createGitProject(t, {
    "genesis/src/provider.js.md": providerProgram,
    "src/provider.js":
      "export class Provider { register(app) { app.ready = true; } }\n"
  }, { exports: "./src/provider.js" });

  const result = await synchronizeFile({
    inputPath: "genesis/src/provider.js.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("An implicit default constructor must not invoke a runner.");
    }
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(result.status, "unchanged");
});

test("accepts an object argument retained as one named JavaScript binding", async (t) => {
  const program = `# Options

Normalizes supplied options.

## Uses

- Nothing outside this file.

## Provides

### \`normalizeOptions()\`

#### Parameters

* \`source\`: an optional object containing:
  * \`name\`: an optional name
  * \`enabled\`: an optional enabled flag

#### What it does

It returns a new object containing all fields supplied by \`source\`.

#### Returns

The normalized options object.
`;
  const root = await createGitProject(t, {
    "genesis/src/options.js.md": program,
    "src/options.js":
      "export function normalizeOptions(source = {}) { return { ...source }; }\n"
  }, { exports: "./src/options.js" });

  const result = await synchronizeFile({
    inputPath: "genesis/src/options.js.md",
    projectRoot: root,
    runner: async () => {
      throw new Error("An implementation-neutral object binding must not invoke a runner.");
    }
  });

  assert.equal(result.mode, "NO_CHANGE");
  assert.equal(result.status, "unchanged");
});

test("ignores headings and type syntax inside an info-string code fence", () => {
  const source = GREETING_PROGRAM.replace(
    "It places `Hello, ` before `name` and `!` after it.",
    "It preserves the requested greeting form.\n\n````markdown\n```\n#### Returns\nA [Not a project type].\n````\n\n~~~~text\n~~~\n#### Parameters\nAn [Also hidden type].\n~~~~"
  );
  const parsed = parseProgram(source, { programPath: "genesis/src/greet.js.md" });
  assert.equal(parsed.valid, true);
  assert.deepEqual(parsed.typeReferences, []);
  assert.equal(parsed.provides[0].returns, "The resulting greeting as text.");

  const carriageReturns = parseProgram(GREETING_PROGRAM.replaceAll("\n", "\r"), {
    programPath: "genesis/src/greet.js.md"
  });
  assert.equal(carriageReturns.valid, true);
  assert.equal(carriageReturns.source, GREETING_PROGRAM);
});

test("builds a deterministic schema-version-4 City projection", () => {
  const first = buildProgramProjection({
    programPath: "genesis/src/greet.js.md",
    programSource: GREETING_PROGRAM
  });
  const second = buildProgramProjection({
    programPath: "genesis/src/greet.js.md",
    programSource: GREETING_PROGRAM
  });
  assert.deepEqual(first, second);
  assert.equal(first.schemaVersion, 4);
  assert.deepEqual(first.defaultReferences, []);
  assert.equal(first.boundaryKind, "library");
  assert.equal(first.targetAdapter, "javascript");
  assert.equal(first.targetFile, "src/greet.js");
  assert.equal(first.auxiliaryRoot, "src/greet/");
  assert.equal(first.provides[0].id, "@/src/greet.js.md#greet");
  assert.equal(first.provides[0].parameters[0].name, "name");
});

test("the public projection API accepts a Machine binding without exposing internal realization vocabulary", () => {
  const projection = buildProgramProjection({
    binding: {
      environment: "server",
      files: [{ path: "server/greet.js", role: "primary" }],
    },
    programPath: "genesis/src/greet.js.md",
    programSource: GREETING_PROGRAM,
  });
  assert.equal(projection.environment, "server");
  assert.equal(projection.targetFile, "server/greet.js");
  assert.equal(projection.targetAdapter, "javascript");
});

test("classifies root Program libraries as generation dependencies", () => {
  const source = GREETING_PROGRAM.replace(
    "- Nothing outside this file.",
    "- [`Primary action`](@/interface.md#primary-action)"
  );
  const projection = buildProgramProjection({
    programPath: "genesis/src/greet.js.md",
    programSource: source
  });
  assert.equal(projection.uses[0].kind, "generation");
});

test("classifies targeted values and omits inapplicable projection fields", () => {
  const descriptor = buildProgramProjection({
    programPath: "genesis/package.descriptor.mjs.md",
    programSource: `# Descriptor

## Uses

- Nothing outside this file.

## Provides

### \`default\`

The exported descriptor value.
`
  });
  assert.equal(descriptor.provides[0].kind, "value");
  assert.equal(Object.hasOwn(descriptor.provides[0], "owner"), false);

  const command = buildProgramProjection({
    programPath: "genesis/bin/example.js.md",
    programSource: `# Example command

## Uses

- [\`run()\`](@/src/run.js.md#run)

## Provides

### \`example\`

#### Parameters

No parameters.

#### What it does

It calls \`run()\` without arguments.

#### Returns

No direct value.
`
  });
  assert.equal(command.provides[0].kind, "command");
  assert.equal(Object.hasOwn(command.provides[0], "owner"), false);
  assert.equal(Object.hasOwn(command.uses[0], "description"), false);
});

test("the packaged author prompt states the golden rule and canonical format", async () => {
  const prompt = await readProgramAuthorPrompt();
  assert.match(prompt, /Write the shortest complete Program/u);
  assert.match(prompt, /short Program plus immutable versioned semantic defaults/u);
  assert.match(
    prompt,
    /do not receive or choose a technology stack, execution environment, target\s+language/u
  );
  assert.match(prompt, /\[standard editing form\]\(default:form\.edit@1\) for \[Book\]/u);
  assert.match(prompt, /newly authored ordinary create form, select `form\.create@2`/u);
  assert.match(prompt, /cancel stays on the create form because no created subject identity exists yet/u);
  assert.match(
    prompt,
    /Do not expand that page with generic pending, validation, recoverable-error,\s+save, cancel, navigation, or all-fields prose/u
  );
  assert.match(prompt, /CONVERSION \/ ADOPTION SUPPLEMENT — NOT BLUEPRINT-FIRST AUTHORING/u);
  assert.match(prompt, /at least two distinct production Program\s+modules/u);
  assert.match(prompt, /External consumers: <one plain-text\s+sentence>/u);
  assert.match(prompt, /Tests never count as consumers/u);
  assert.match(prompt, /#### Parameters/u);
  assert.match(prompt, /#### What it does/u);
  assert.match(prompt, /#### Returns/u);
  assert.match(prompt, /Never name a private helper/u);
  assert.match(prompt, /The list marker and link must be the entire line/u);
  assert.match(prompt, /command uses its reviewed semantic public name/u);
  assert.match(prompt, /Do not\s+derive or alter that identity from the current implementation filename/u);
  assert.doesNotMatch(prompt, /command beneath `bin\/` uses its filename stem/u);
  assert.match(prompt, /- \[`BookListPage`\]\(@\/book-list-page\.md#booklistpage\)/u);
  assert.doesNotMatch(prompt, /\[`App`\]\(@\/src\/App\.vue\.md#app\)/u);
  assert.match(prompt, /Never use\s+native directory mirrors/u);
  assert.match(prompt, /- The exported class \[`Name`\]\(#class-name\)\./u);
  assert.match(prompt, /### `constructor\(\)`/u);
  assert.match(prompt, /### `static create\(\)`/u);
  assert.match(prompt, /`technologyStack\.contextFiles`/u);
  assert.match(prompt, /Never select conventions by scanning physical neighbors/u);
  assert.match(prompt, /unscoped prose is not\s+Program authority and is rejected/u);
  assert.match(
    prompt,
    /same externally visible progress, correction, stopping, isolation, and\s+cleanup outcomes without dictating the internal mechanism/u,
  );
  assert.match(prompt, /Do not prescribe a transport, vendor, process, callback shape/u);
  assert.match(
    prompt,
    /require late delivery to fail, while keeping private coordination details\s+out of Program/u,
  );
});

test("the Program author makes human workflows reachable without prescribing page topology", async () => {
  const prompt = await readProgramAuthorPrompt();
  assert.match(
    prompt,
    /do not mistake a collection of separately invokable routes,\s+commands, or components for a usable workflow/u,
  );
  assert.match(
    prompt,
    /Every promised action must be\s+reachable by explicit Program meaning from at least one ordinary product entry,\s+or have an explicitly intentional direct-entry contract in its owning Provide/u,
  );
  assert.match(prompt, /does not\s+prove that a person can discover or reach it/u);
  assert.match(prompt, /flow must also carry\s+that meaningful subject context/u);
  assert.match(
    prompt,
    /one boundary may own a cohesive workflow, a genuine navigation boundary may\s+compose several independently entered surfaces, or one-way transitions may\s+connect them/u,
  );
  assert.match(prompt, /Do not prescribe one page per action/u);
  assert.match(prompt, /or add reciprocal Uses/u);
  assert.match(prompt, /An explicitly direct-entry product remains valid/u);
  assert.match(prompt, /do not invent additional navigation/u);
});

test("the public prompt reader observes packaged prompt updates in one process", async (t) => {
  const packageRoot = fileURLToPath(new URL("../", import.meta.url));
  const copyRoot = await fs.mkdtemp(path.join(packageRoot, ".prompt-freshness-"));
  t.after(() => fs.rm(copyRoot, { force: true, recursive: true }));
  await Promise.all([
    fs.cp(path.join(packageRoot, "src"), path.join(copyRoot, "src"), { recursive: true }),
    fs.cp(path.join(packageRoot, "prompts"), path.join(copyRoot, "prompts"), { recursive: true }),
    fs.cp(
      path.join(packageRoot, "semantic-defaults"),
      path.join(copyRoot, "semantic-defaults"),
      { recursive: true }
    ),
    fs.copyFile(path.join(packageRoot, "package.json"), path.join(copyRoot, "package.json"))
  ]);
  const copiedLibrary = await import(pathToFileURL(path.join(copyRoot, "src/index.js")).href);
  const marker = "Prompt freshness marker.";
  assert.doesNotMatch(await copiedLibrary.readProgramAuthorPrompt(), new RegExp(marker, "u"));
  await fs.appendFile(path.join(copyRoot, "prompts/program-author.txt"), `\n${marker}\n`, "utf8");
  assert.match(await copiedLibrary.readProgramAuthorPrompt(), new RegExp(marker, "u"));
});

test("check separates external and one-consumer symbols without projecting invalid Program", async (t) => {
  const provider = GREETING_PROGRAM.replaceAll("greet", "formatGreeting");
  const consumer = `# Consumer\n\n## Uses\n\n- [\`formatGreeting()\`](@/src/provider.js.md#formatgreeting)\n\n## Provides\n\n### \`consume()\`\n\n#### Parameters\n\n* \`name\`: text\n\n#### What it does\n\nIt calls \`formatGreeting()\` with \`name\` and returns that result.\n\n#### Returns\n\nThe formatted text.\n`;
  const root = await createGitProject(t, {
    "genesis/src/provider.js.md": provider,
    "genesis/src/public.js.md": GREETING_PROGRAM,
    "genesis/src/consumer.js.md": consumer,
    "genesis/types.md": "# Types\n\n## Uses\n\n- Nothing outside this file.\n\n## Provides\n\n### `Unused shape`\n\nAn object with `value`.\n"
  }, {
    exports: { ".": "./src/public.js", "./consumer": "./src/consumer.js" }
  });

  const result = await checkProgram({ projectRoot: root });
  const providerCheck = result.files.find((file) => file.programPath.endsWith("provider.js.md"));
  const publicCheck = result.files.find((file) => file.programPath.endsWith("public.js.md"));
  assert.equal(result.status, "invalid");
  assert.equal(providerCheck.diagnostics.some((entry) => (
    entry.code === "PROGRAM_SYMBOL_HAS_TOO_FEW_PRODUCTION_CONSUMERS"
  )), true);
  assert.equal(publicCheck.provides[0].externallyInvoked, true);
  assert.deepEqual(providerCheck.provides[0].productionConsumers, [
    "genesis/src/consumer.js.md"
  ]);
  assert.equal(publicCheck.projectionUpdated, false);
  await assert.rejects(
    fs.access(path.join(root, ".genesis/index/src/public.js.md.json")),
    (error) => error.code === "ENOENT"
  );
  await assert.rejects(
    fs.access(path.join(root, ".genesis/index/realizations.json")),
    (error) => error.code === "ENOENT"
  );
  assert.equal(result.bindingIndex, null);

  await writeFiles(root, {
    "genesis/src/public.js.md": GREETING_PROGRAM.replace(
      "The resulting greeting as text.",
      "A [Missing public type]."
    )
  });
  const missingType = await checkProgram({ projectRoot: root });
  assert.equal(missingType.files.some((file) => file.diagnostics.some((entry) => (
    entry.code === "UNRESOLVED_PROGRAM_TYPE"
  ))), true);
});

test("check rejects Program tests and callables used only by tests", async (t) => {
  const helper = GREETING_PROGRAM.replaceAll("greet", "testHelper");
  const testConsumer = `# Test consumer

## Uses

- [\`testHelper()\`](@/src/helper.js.md#testhelper)

## Provides

### \`testCase()\`

#### Parameters

No parameters.

#### What it does

It calls \`testHelper()\` with \`test\`.

#### Returns

No value.
`;
  const root = await createGitProject(t, {
    "genesis/src/helper.js.md": helper,
    "genesis/test/helper.test.js.md": testConsumer
  });

  const result = await checkProgram({ projectRoot: root });
  const helperCheck = result.files.find((file) => file.programPath.endsWith("helper.js.md"));
  const testCheck = result.files.find((file) => file.programPath.includes("/test/"));
  assert.equal(result.status, "invalid");
  assert.equal(helperCheck.diagnostics.some((entry) => (
    entry.code === "TEST_ONLY_PROGRAM_SYMBOL"
  )), true);
  assert.equal(testCheck.diagnostics.some((entry) => (
    entry.code === "PROGRAM_TEST_MODULE_FORBIDDEN"
  )), true);
});
