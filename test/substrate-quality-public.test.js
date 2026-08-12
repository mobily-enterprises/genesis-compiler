import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { projectFileStates } from '../src/index/initialization-tree.js';
import { runMachineDeslop } from '../src/index/machine-quality.js';
import { runSharedMachineAssessment } from '../src/index/shared-machine-assessment.js';
import {
  buildSubstrateQuality,
  inspectSubstrateQuality,
  readSubstrateQuality,
  sharedMachineSemanticInputHash,
  substrateSourcePaths,
  SUBSTRATE_QUALITY_PATH,
} from '../src/index/substrate-quality.js';
import { sha256, stableJson } from '../src/index/utils.js';
import { noChangeDeslopRunner } from './oracle-helpers.js';

const EDITABLE_KINDS = Object.freeze(['container']);
const PROGRAM_SOURCE = '# Greeting\n\n## Provides\n\n### `Greet`\n\nPrint a greeting.\n';
const PROGRAM_FILES = Object.freeze([{
  path: 'genesis/greeting.md',
  contentHash: sha256(PROGRAM_SOURCE),
}]);

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-substrate-quality-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'src/placement.js'), 'export const placements = [];\n');
  return root;
}

function stack(guidance, manifestHash = sha256('test-runtime@1')) {
  return {
    substrate: { strategy: 'test-substrate@1', component: 'test-runtime' },
    components: [{
      id: 'test-runtime',
      manifestHash,
      requires: [],
      substrateStrategy: 'test-substrate@1',
    }],
    componentBlocks: {
      deslop: new Map([['test-runtime', { content: guidance }]]),
    },
  };
}

function inventory(rootSource, files = null) {
  return {
    strategy: 'test-substrate@1',
    complete: true,
    files: files || [{
      path: 'src/placement.js',
      kind: 'container',
      contentHash: sha256(rootSource),
    }],
  };
}

async function acceptQuality(root, selectedStack, programFiles = PROGRAM_FILES) {
  const source = await readFile(path.join(root, 'src/placement.js'));
  const selectedInventory = inventory(source);
  const semanticInputHash = sharedMachineSemanticInputHash({
    inventory: selectedInventory,
    programFiles,
    stack: selectedStack,
  });
  const assessment = await runSharedMachineAssessment({
    authority: {
      program: [{ path: 'genesis/greeting.md', source: PROGRAM_SOURCE }],
      stack: {
        substrate: { strategy: 'test-substrate@1', component: 'test-runtime' },
        components: [{
          id: 'test-runtime',
          source: null,
          manifestHash: sha256('test-runtime@1'),
          requires: [],
          substrateStrategy: 'test-substrate@1',
        }],
      },
      sharedSubstrate: {
        strategy: 'test-substrate@1',
        paths: ['src/placement.js'],
      },
    },
    captureState: () => projectFileStates(root),
    runner: async ({ writePaths }) => ({
      schemaVersion: 1,
      summary: 'The shared placement source realizes the accepted Program.',
      inspectedFiles: writePaths,
      changedFiles: [],
      programEvidence: [{
        programPath: 'genesis/greeting.md',
        relevance: 'relevant',
        evidence: 'The placement container is the shared registration boundary for greeting behavior.',
        paths: writePaths,
      }],
      findings: [],
    }),
    semanticInputHash,
    workspaceRoot: root,
    writePaths: ['src/placement.js'],
  });
  const deslop = await runMachineDeslop({
    authority: { program: [{ path: 'genesis/greeting.md', source: PROGRAM_SOURCE }] },
    captureState: () => projectFileStates(root),
    modules: [],
    runner: noChangeDeslopRunner,
    sharedPaths: ['src/placement.js'],
    stack: selectedStack,
    workspaceRoot: root,
  });
  const accepted = await buildSubstrateQuality({
    assessment,
    deslop,
    editableSharedKinds: EDITABLE_KINDS,
    inventory: selectedInventory,
    programFiles,
    projectRoot: root,
    stack: selectedStack,
  });
  await mkdir(path.join(root, '.genesis'), { recursive: true });
  await writeFile(path.join(root, SUBSTRATE_QUALITY_PATH), stableJson(accepted));
  return { accepted, inventory: selectedInventory };
}

function inspect(root, selectedInventory, selectedStack, programFiles = PROGRAM_FILES) {
  return inspectSubstrateQuality({
    editableSharedKinds: EDITABLE_KINDS,
    inventory: selectedInventory,
    programFiles,
    projectRoot: root,
    stack: selectedStack,
  });
}

test('one shared unit distinguishes Program, Stack policy, Stack strategy, byte, and mode drift', async (t) => {
  const root = await fixture(t);
  const originalStack = stack('Keep placement composition direct and readable.');
  const accepted = await acceptQuality(root, originalStack);

  const current = await inspect(root, accepted.inventory, originalStack);
  assert.equal(current.status, 'current');
  assert.equal(current.inputStatus, 'current');
  assert.equal(current.outputStatus, 'current');
  assert.equal(current.assessmentHash, accepted.accepted.assessmentHash);
  assert.equal(current.deslopHash, accepted.accepted.deslopHash);

  const policyOutdated = await inspect(
    root,
    accepted.inventory,
    stack('Keep placement composition explicit, direct, and readable.'),
  );
  assert.equal(policyOutdated.status, 'outdated');
  assert.equal(policyOutdated.inputStatus, 'outdated');
  assert.equal(policyOutdated.outputStatus, 'current');

  const programOutdated = await inspect(root, accepted.inventory, originalStack, [{
    path: 'genesis/greeting.md',
    contentHash: sha256(`${PROGRAM_SOURCE}\nNew accepted behavior.\n`),
  }]);
  assert.equal(programOutdated.status, 'outdated');
  assert.notEqual(programOutdated.expectedSemanticInputHash, current.semanticInputHash);

  const stackOutdated = await inspect(
    root,
    accepted.inventory,
    stack('Keep placement composition direct and readable.', sha256('test-runtime@2')),
  );
  assert.equal(stackOutdated.status, 'outdated');
  assert.notEqual(stackOutdated.expectedSemanticInputHash, current.semanticInputHash);

  const replacementInventory = {
    ...accepted.inventory,
    strategy: 'replacement-substrate@1',
  };
  const replacementStack = {
    ...originalStack,
    substrate: { strategy: 'replacement-substrate@1', component: 'test-runtime' },
    components: originalStack.components.map((component) => ({
      ...component,
      substrateStrategy: 'replacement-substrate@1',
    })),
  };
  const strategyOutdated = await inspect(root, replacementInventory, replacementStack);
  assert.equal(strategyOutdated.status, 'outdated');
  assert.equal(strategyOutdated.outputStatus, 'current');

  await writeFile(path.join(root, 'src/placement.js'), 'export const placements = ["books"];\n');
  const modified = await inspect(
    root,
    inventory(await readFile(path.join(root, 'src/placement.js'))),
    originalStack,
  );
  assert.equal(modified.status, 'modified');
  assert.equal(modified.inputStatus, 'current');
  assert.equal(modified.outputStatus, 'modified');
  assert.deepEqual(modified.files, [{ path: 'src/placement.js', status: 'modified' }]);

  const originalSource = 'export const placements = [];\n';
  await writeFile(path.join(root, 'src/placement.js'), originalSource);
  await chmod(path.join(root, 'src/placement.js'), 0o755);
  const modeModified = await inspect(root, inventory(originalSource), originalStack);
  assert.equal(modeModified.status, 'modified');

  const both = await inspect(root, inventory(originalSource), originalStack, [{
    path: 'genesis/greeting.md',
    contentHash: sha256(`${PROGRAM_SOURCE}\nChanged while Machine also drifted.\n`),
  }]);
  assert.equal(both.status, 'modified');
  assert.equal(both.inputStatus, 'outdated');
  assert.equal(both.outputStatus, 'modified');
});

test('only explicitly eligible container source participates; ledgers and projections never do', async (t) => {
  const root = await fixture(t);
  const source = await readFile(path.join(root, 'src/placement.js'));
  const selectedInventory = inventory(source, [
    { path: 'src/placement.js', kind: 'ledger', contentHash: sha256(source) },
    { path: 'src/router.js', kind: 'projection', contentHash: sha256('generated') },
  ]);
  assert.deepEqual(substrateSourcePaths(selectedInventory, EDITABLE_KINDS), []);
  const inspected = await inspect(root, selectedInventory, stack('Metadata is mechanical.'));
  assert.deepEqual(inspected, {
    status: 'not-applicable',
    inputStatus: 'not-applicable',
    outputStatus: 'not-applicable',
    reason: 'no-shared-managed-source',
    cleanupRequired: false,
    path: null,
    files: [],
  });
  assert.deepEqual(substrateSourcePaths(inventory(source), []), []);
});

test('missing and legacy authority are unproven, while an orphan is explicitly removable', async (t) => {
  const root = await fixture(t);
  const selectedStack = stack('Keep shared composition simple.');
  const source = await readFile(path.join(root, 'src/placement.js'));
  const selectedInventory = inventory(source);
  assert.equal((await inspect(root, selectedInventory, selectedStack)).status, 'unproven');

  await mkdir(path.join(root, '.genesis'), { recursive: true });
  await writeFile(path.join(root, SUBSTRATE_QUALITY_PATH), stableJson({
    schemaVersion: 1,
    evidence: { legacy: true },
  }));
  const legacy = await inspect(root, selectedInventory, selectedStack);
  assert.equal(legacy.status, 'unproven');
  assert.equal(legacy.reason, 'legacy-quality-authority');

  await rm(path.join(root, SUBSTRATE_QUALITY_PATH));
  await acceptQuality(root, selectedStack);
  const orphan = await inspectSubstrateQuality({
    editableSharedKinds: [],
    inventory: null,
    programFiles: PROGRAM_FILES,
    projectRoot: root,
    stack: selectedStack,
  });
  assert.equal(orphan.status, 'not-applicable');
  assert.equal(orphan.cleanupRequired, true);
  assert.equal(orphan.reason, 'orphaned-quality-authority');

  await writeFile(path.join(root, SUBSTRATE_QUALITY_PATH), '{"schemaVersion":2}\n');
  await assert.rejects(
    inspectSubstrateQuality({
      editableSharedKinds: [],
      inventory: null,
      programFiles: PROGRAM_FILES,
      projectRoot: root,
      stack: selectedStack,
    }),
    (error) => error?.code === 'SUBSTRATE_QUALITY_INVALID',
  );
});

test('persisted assessment and Deslop evidence are independently tamper-evident', async (t) => {
  const root = await fixture(t);
  const accepted = await acceptQuality(root, stack('Keep shared composition simple.'));
  const reread = await readSubstrateQuality(root, { required: true });
  assert.equal(reread.value.sourceRevision, accepted.accepted.sourceRevision);
  assert.equal(reread.value.assessmentHash, accepted.accepted.assessmentHash);
  assert.equal(reread.value.deslopHash, accepted.accepted.deslopHash);

  const value = JSON.parse(await readFile(path.join(root, SUBSTRATE_QUALITY_PATH), 'utf8'));
  value.assessment.summary = 'Tampered after acceptance.';
  await writeFile(path.join(root, SUBSTRATE_QUALITY_PATH), stableJson(value));
  await assert.rejects(
    readSubstrateQuality(root, { required: true }),
    (error) => error?.code === 'SUBSTRATE_QUALITY_INVALID',
  );
});
