import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { convertProject } from '../src/index.js';
import { conversionActions } from '../src/index/conversion-apply.js';
import { discoverConversion } from '../src/index/conversion-inventory.js';
import {
  buildConversionPlan,
  validateConversionProposal,
} from '../src/index/conversion-plan.js';
import { gitContext } from '../src/index/git.js';
import { ownershipPathFor } from '../src/index/ownership.js';
import { readTechnologyStack } from '../src/index/stack.js';
import {
  acceptFixtureProgramAuthority,
  createGitProject,
  noChangeDeslopRunner,
  readContext,
  report,
  STACK_SOURCE,
  writeFiles,
} from './oracle-helpers.js';

const PROGRAM_PATH = 'genesis/src/assets.js.md';
const PRIMARY_PATH = 'src/assets.js';
const RESOURCE_PATH = 'prompts/agent.txt';
const PROGRAM = `# Runtime assets

## Boundary

\`library\`

## Uses

- Nothing outside this file.

## Provides

### \`readAsset()\`

#### Parameters

* \`name\`: an installed asset name.

#### What it does

It reads the selected installed asset.

#### Returns

The installed asset text.
`;
const PRIMARY = [
  "import { readFile } from 'node:fs/promises';",
  "const root = new URL('../', import.meta.url);",
  "const assets = { agent: new URL('prompts/agent.txt', root) };",
  "export function readAsset(name) { return readFile(assets[name], 'utf8'); }",
  '',
].join('\n');

async function resourceFixture(t) {
  const root = await createGitProject(t, {
    'genesis/stack.md': `${STACK_SOURCE}
## Commands

### Project

- Verify \`runtime resource fixture\`: \`node\` \`-e\` \`process.exit(0)\`
`,
    [PROGRAM_PATH]: PROGRAM,
    [PRIMARY_PATH]: PRIMARY,
    [RESOURCE_PATH]: 'Initial installed prompt.\n',
  }, { exports: `./${PRIMARY_PATH}` });
  const blueprint = await acceptFixtureProgramAuthority(
    root,
    'The product reads its installed runtime assets.',
  );
  await writeFiles(root, {
    [RESOURCE_PATH]: 'Reviewed installed prompt.\n',
  });
  const context = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    paths: [PROGRAM_PATH, PRIMARY_PATH],
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((entry) => entry.path),
  });
  return { blueprint, context, discovery, root, technologyStack };
}

function proposalFor(discovery, blueprint) {
  const packageEvidence = discovery.source.files
    .find((entry) => entry.path === PRIMARY_PATH)
    .boundaryEvidence
    .find((entry) => entry.kind === 'package-export');
  const programEvidence = {
    kind: 'program-contract',
    source: PROGRAM_PATH,
    symbols: ['readAsset'],
    reason: 'The accepted Program defines readAsset.',
  };
  return {
    schemaVersion: 5,
    status: 'ready',
    summary: 'Bind the accepted runtime-asset library and its immutable prompt.',
    blueprint,
    modules: [{
      genesisFile: PROGRAM_PATH,
      primary: PRIMARY_PATH,
      environment: 'project',
      publicBoundary: 'library',
      boundary: 'external',
      boundaryEvidence: [packageEvidence, programEvidence],
      files: [{ source: PRIMARY_PATH, target: PRIMARY_PATH, role: 'primary' }],
      publicSymbols: [{
        name: 'readAsset',
        kind: 'function',
        reason: 'The package and accepted Program expose readAsset.',
        evidence: [packageEvidence, programEvidence],
      }],
      publicSurfaces: [{
        kind: 'package-export',
        identity: 'genesis-oracle-fixture#readAsset',
        symbols: ['readAsset'],
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: 'The accepted package root realizes the runtime-asset library.',
    }],
    packageBoundaryChanges: [],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
    diagnostics: [],
  };
}

test('conversion derives immutable resources without granting planner write authority', async (t) => {
  const {
    blueprint,
    context,
    discovery,
    technologyStack,
  } = await resourceFixture(t);
  assert.deepEqual(discovery.inventory.runtimeResources, [{
    path: RESOURCE_PATH,
    consumers: [PRIMARY_PATH],
    inScope: true,
  }]);
  assert.deepEqual(
    discovery.controllerAccountedChanges.filter(({ path }) => path === RESOURCE_PATH),
    [{ path: RESOURCE_PATH, status: 'modified', reason: 'runtime-resource-authority' }],
  );

  const proposal = proposalFor(discovery, blueprint);
  const validated = validateConversionProposal(proposal, discovery, {
    currentBlueprint: {
      source: blueprint,
      contentHash: discovery.inventory.programAuthority.blueprintContentHash,
    },
    technologyStack,
  });
  assert.deepEqual(validated.modules[0].resources, [RESOURCE_PATH]);
  assert.deepEqual(validated.modules[0].files, [{
    source: PRIMARY_PATH,
    target: PRIMARY_PATH,
    role: 'primary',
  }]);
  assert.deepEqual(validated.modules[0].newlyManagedPaths, [
    RESOURCE_PATH,
    PRIMARY_PATH,
  ]);
  assert.equal(validated.modules[0].machineQualityRequired, true);

  const plan = buildConversionPlan({ context, discovery, proposal: validated });
  const action = conversionActions(plan).find(
    (entry) => entry.id === `implementation:${PROGRAM_PATH}`,
  );
  assert.equal(action.kind, 'align-module');
  assert.deepEqual(action.module.resources, [RESOURCE_PATH]);
  assert.equal(action.machineQualityRequired, true);

  const writableResource = structuredClone(proposal);
  writableResource.modules[0].files.push({
    source: RESOURCE_PATH,
    target: RESOURCE_PATH,
    role: 'auxiliary',
  });
  assert.throws(
    () => validateConversionProposal(writableResource, discovery, {
      currentBlueprint: {
        source: blueprint,
        contentHash: discovery.inventory.programAuthority.blueprintContentHash,
      },
      technologyStack,
    }),
    (error) => error.code === 'CONVERSION_PROPOSAL_INVALID',
  );

  const ambiguous = structuredClone(discovery);
  ambiguous.inventory.runtimeResources[0].consumers.push('src/unowned-reader.js');
  assert.throws(
    () => validateConversionProposal(proposal, ambiguous, {
      currentBlueprint: {
        source: blueprint,
        contentHash: discovery.inventory.programAuthority.blueprintContentHash,
      },
      technologyStack,
    }),
    (error) => error.code === 'CONVERSION_RESOURCE_OWNER_AMBIGUOUS',
  );
});

test('conversion first-binds resources read-only and records exact v6 provenance', async (t) => {
  const {
    blueprint,
    discovery,
    root,
  } = await resourceFixture(t);
  const proposal = proposalFor(discovery, blueprint);
  let plannerCalls = 0;
  const planner = async ({ mode, workspaceRoot }) => {
    plannerCalls += 1;
    await writeFiles(workspaceRoot, {
      '.genesis/conversion-proposal.json': `${JSON.stringify(proposal, null, 2)}\n`,
    });
    return report(mode, 'updated', proposal.summary, { implementationChanges: [] });
  };
  const paths = [PROGRAM_PATH, PRIMARY_PATH];
  const planned = await convertProject({
    deslopRunner: noChangeDeslopRunner,
    paths,
    projectRoot: root,
    runner: planner,
  });
  assert.equal(planned.status, 'planned');
  assert.equal(plannerCalls, 1);

  let alignmentCalls = 0;
  let qualityCalls = 0;
  const completed = await convertProject({
    projectRoot: root,
    runner: async ({
      allowedPaths,
      denyPaths,
      mode,
      workspaceRoot,
    }) => {
      alignmentCalls += 1;
      const capsule = await readContext(workspaceRoot);
      assert.equal(capsule.task, 'align-implementation');
      assert.deepEqual(capsule.target.readOnlyResourcePaths, [RESOURCE_PATH]);
      assert.deepEqual(capsule.target.denyPaths, [RESOURCE_PATH]);
      assert.equal(allowedPaths.includes(RESOURCE_PATH), false);
      assert.deepEqual(denyPaths, [RESOURCE_PATH]);
      assert.equal(
        await fs.readFile(path.join(workspaceRoot, RESOURCE_PATH), 'utf8'),
        'Reviewed installed prompt.\n',
      );
      return report(mode, 'unchanged', 'The accepted implementation already aligns.', {
        implementationChanges: [],
      });
    },
    deslopRunner: async (request) => {
      qualityCalls += 1;
      assert.equal(request.writePaths.includes(RESOURCE_PATH), false);
      assert.equal(request.inspectionPaths.includes(RESOURCE_PATH), true);
      return noChangeDeslopRunner(request);
    },
    write: true,
  });
  assert.equal(completed.status, 'completed');
  assert.equal(alignmentCalls, 1);
  assert.equal(qualityCalls, 1);
  assert.equal(
    await fs.readFile(path.join(root, RESOURCE_PATH), 'utf8'),
    'Reviewed installed prompt.\n',
  );
  const ownership = JSON.parse(await fs.readFile(
    path.join(root, ownershipPathFor(PROGRAM_PATH)),
    'utf8',
  ));
  assert.equal(ownership.schemaVersion, 6);
  assert.deepEqual(
    ownership.files.map(({ path: file, role }) => ({ path: file, role })),
    [
      { path: PRIMARY_PATH, role: 'primary' },
      { path: RESOURCE_PATH, role: 'resource' },
    ],
  );

  const converged = await discoverConversion({
    projectRoot: root,
    paths,
    gitContext: await gitContext(root),
    stackContextPaths: [],
  });
  assert.equal(converged.semanticPlanningRequired, false);
  assert.deepEqual(converged.deterministicActions, []);
});
