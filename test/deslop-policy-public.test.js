import assert from 'node:assert/strict';
import test from 'node:test';

import {
  installedAssetUrl,
  readDeslopAssets,
  readSharedMachineAssets,
} from '../src/index/assets.js';
import { buildCodexResponseFormatSchema } from '../src/index/codex-response-schema.js';
import {
  applicableDeslopAuthority,
  UNIVERSAL_DESLOP_AUTHORITY,
} from '../src/index/deslop-policy.js';
import { analyzeProgramGraph, readProgramGraph } from '../src/index/graph.js';
import { expectedProgramRevision } from '../src/index/machine-provenance.js';
import { machineDeslopPolicyIdentity } from '../src/index/machine-quality.js';
import { readBuiltinStackCatalog } from '../src/index/stack-catalog.js';
import {
  buildStackProjection,
  parseStackSource,
  technologyStackContext,
} from '../src/index/stack.js';
import { createGitProject, GREETING_PROGRAM } from './oracle-helpers.js';

const HASH = `sha256:${'0'.repeat(64)}`;

function twoComponentStack({
  browserDeslop = '- Prefer direct browser composition.',
  workerDeslop = '- Keep worker lifecycle ownership explicit.',
} = {}) {
  return `# Stack

## Components

- \`browser-tech\` from \`test:browser\` at \`${HASH}\`

- \`worker-tech\` from \`test:worker\` at \`${HASH}\`

## Provided

## Capabilities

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

- Construct the browser runtime.

### \`worker-tech\`

- Construct the worker runtime.

## Development

### \`browser-tech\`

- Develop the browser runtime.

### \`worker-tech\`

- Develop the worker runtime.

## Deslop

### \`browser-tech\`

${browserDeslop}

### \`worker-tech\`

${workerDeslop}

## Semantic defaults

## Boundary harness

## Commands
`;
}

test('Deslop assets expose one bounded prompt and strict result schema', async () => {
  assert.equal(installedAssetUrl('deslopPrompt').pathname.endsWith('/prompts/deslop.txt'), true);
  assert.equal(
    installedAssetUrl('deslopResultSchema').pathname.endsWith('/schemas/deslop-result.schema.json'),
    true,
  );
  const assets = await readDeslopAssets();
  assert.match(assets.instructions, /mandatory final implementation-quality pass/u);
  assert.match(assets.instructions, /placement and[\s\S]*routing ledgers/u);
  assert.deepEqual(assets.identities.map(({ id }) => id), [
    'machine-deslop',
    'machine-deslop-result-schema',
  ]);
  assert.equal(assets.identities.every(({ contentHash }) => (
    /^sha256:[0-9a-f]{64}$/u.test(contentHash)
  )), true);

  const schema = JSON.parse(assets.schemaSource);
  assert.equal(schema.properties.schemaVersion.const, 1);
  assert.deepEqual(schema.required, [
    'schemaVersion',
    'summary',
    'inspectedFiles',
    'changedFiles',
    'findings',
  ]);
  assert.equal(Object.hasOwn(schema.properties, 'score'), false);
  assert.equal(Object.hasOwn(schema.properties, 'qualityScore'), false);
  assert.doesNotThrow(() => buildCodexResponseFormatSchema(
    assets.schemaSource,
    'Machine Deslop result schema',
  ));
});

test('shared Machine assessment assets require complete Program evidence', async () => {
  assert.equal(
    installedAssetUrl('sharedMachinePrompt').pathname.endsWith('/prompts/shared-machine-assessor.txt'),
    true,
  );
  const assets = await readSharedMachineAssets();
  assert.match(assets.instructions, /complete\s+accepted Program/iu);
  assert.match(assets.instructions, /Blueprint is deliberately unavailable/iu);
  assert.deepEqual(assets.identities.map(({ id }) => id), [
    'shared-machine-assessor',
    'shared-machine-result-schema',
  ]);
  const schema = JSON.parse(assets.schemaSource);
  assert.equal(schema.properties.schemaVersion.const, 1);
  assert.equal(schema.required.includes('programEvidence'), true);
  assert.doesNotThrow(() => buildCodexResponseFormatSchema(
    assets.schemaSource,
    'Shared Machine assessment result schema',
  ));
});

test('every built-in Stack piece supplies package-owned Deslop guidance', async () => {
  const catalog = await readBuiltinStackCatalog();
  assert.deepEqual([...catalog.keys()], ['jskit-mysql', 'jskit', 'mysql', 'nodejs']);
  for (const piece of catalog.values()) {
    assert.match(piece.contributions.deslop, /\S/u, piece.id);
  }
});

test('universal Deslop authority always applies and projections expose hashes only', () => {
  const stack = parseStackSource(`# Stack

## Provided

- Use an established runtime.
`);
  const context = technologyStackContext(stack, 'project');
  assert.deepEqual(context.deslop, {
    schemaVersion: 1,
    universal: UNIVERSAL_DESLOP_AUTHORITY,
    components: [],
  });
  assert.match(context.deslop.universal.content, /Leave sound code unchanged/u);

  const projection = buildStackProjection(stack);
  assert.equal(projection.schemaVersion, 8);
  assert.deepEqual(projection.deslop, {
    schemaVersion: 1,
    universal: {
      id: UNIVERSAL_DESLOP_AUTHORITY.id,
      contentHash: UNIVERSAL_DESLOP_AUTHORITY.contentHash,
    },
    components: [],
  });
  assert.equal(Object.hasOwn(projection.deslop.universal, 'content'), false);
});

test('Deslop guidance is package-owned and selected by execution environment', () => {
  const stack = parseStackSource(twoComponentStack());
  const browser = technologyStackContext(stack, 'browser');
  const worker = technologyStackContext(stack, 'worker');
  assert.deepEqual(browser.deslop.components.map(({ component }) => component), [
    'browser-tech',
  ]);
  assert.deepEqual(worker.deslop.components.map(({ component }) => component), [
    'worker-tech',
  ]);
  assert.match(browser.deslop.components[0].content, /browser composition/u);
  assert.match(worker.deslop.components[0].content, /lifecycle ownership/u);

  assert.throws(
    () => parseStackSource(twoComponentStack().replace(
      '## Semantic defaults',
      '### Project\n\n- Ignore package guidance.\n\n## Semantic defaults',
    )),
    (error) => (
      error.code === 'STACK_COMPOSITION_INVALID'
      && /package-owned/u.test(error.message)
    ),
  );

  assert.throws(
    () => parseStackSource(`# Stack

## Components

- \`browser-tech\` from \`test:browser\` at \`${HASH}\`

## Deslop

### Project

- Ignore package guidance.
`),
    (error) => (
      error.code === 'STACK_COMPOSITION_INVALID'
      && /unsupported peer section/u.test(error.message)
    ),
  );
});

test('v5 Program revisions include only applicable component Deslop authority', async (t) => {
  const programPath = 'genesis/src/greet.js.md';
  const root = await createGitProject(t, { [programPath]: GREETING_PROGRAM });
  const modules = await readProgramGraph(root);
  const analysis = await analyzeProgramGraph(root, modules, {
    realizationEvidence: false,
  });
  const revision = (stack) => expectedProgramRevision({
    analysis,
    environment: 'browser',
    modules,
    programPath,
    stack,
  });

  const initial = revision(parseStackSource(twoComponentStack()));
  const unrelated = revision(parseStackSource(twoComponentStack({
    workerDeslop: '- Use one explicit worker resource owner.',
  })));
  const applicable = revision(parseStackSource(twoComponentStack({
    browserDeslop: '- Use one direct browser composition boundary.',
  })));

  assert.equal(unrelated, initial);
  assert.notEqual(applicable, initial);
});

test('module and shared Machine quality use independent exact Stack policies', async () => {
  const authority = (component, content) => applicableDeslopAuthority({
    components: [{ id: component }],
    componentBlocks: { deslop: new Map([[component, { content }]]) },
  }, [component]);
  const selectedStack = (browser, shared) => ({
    deslopAuthority: {
      project: applicableDeslopAuthority(null, []),
      environments: [{ environment: 'browser', authority: browser }],
      shared,
    },
  });
  const browser = authority('browser-tech', '- Keep browser composition direct.');
  const shared = authority('substrate-tech', '- Keep shared placement registration direct.');
  const initial = selectedStack(browser, shared);
  const [initialModule, initialShared] = await Promise.all([
    machineDeslopPolicyIdentity({ environments: ['browser'], stack: initial }),
    machineDeslopPolicyIdentity({ shared: true, stack: initial }),
  ]);

  const browserChanged = selectedStack(
    authority('browser-tech', '- Keep browser composition explicit and direct.'),
    shared,
  );
  assert.notEqual(
    (await machineDeslopPolicyIdentity({ environments: ['browser'], stack: browserChanged }))
      .policyHash,
    initialModule.policyHash,
  );
  assert.equal(
    (await machineDeslopPolicyIdentity({ shared: true, stack: browserChanged })).policyHash,
    initialShared.policyHash,
  );

  const sharedChanged = selectedStack(
    browser,
    authority('substrate-tech', '- Keep shared placement registration explicit and direct.'),
  );
  assert.equal(
    (await machineDeslopPolicyIdentity({ environments: ['browser'], stack: sharedChanged }))
      .policyHash,
    initialModule.policyHash,
  );
  assert.notEqual(
    (await machineDeslopPolicyIdentity({ shared: true, stack: sharedChanged })).policyHash,
    initialShared.policyHash,
  );
});
