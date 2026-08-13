import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  chmod,
  mkdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { authorProgramProject } from '../src/index/program-authoring.js';
import { checkProgramTree } from '../src/index/check.js';
import { prepareRealizationCandidate } from '../src/index/realization-candidate.js';
import { createSimpleRealizationProjectController } from '../src/index/simple-realization-project.js';
import { readBuiltinStackPiece } from '../src/index/stack-catalog.js';
import { createSubstrateStrategyRegistry } from '../src/index/substrate-strategies.js';
import { SUBSTRATE_QUALITY_PATH } from '../src/index/substrate-quality.js';
import { sha256 } from '../src/index/utils.js';
import {
  acceptFixtureProgramAuthority,
  createGitProject,
  noChangeDeslopRunner,
} from './oracle-helpers.js';

function createTestRealizationController(services) {
  const controller = createSimpleRealizationProjectController(services);
  return (request) => controller({
    deslopRunner: noChangeDeslopRunner,
    ...request,
  });
}

function ownershipFileIdentities(files) {
  return files.map(({ path: filePath, role }) => ({ path: filePath, role }));
}

const INITIAL_BLUEPRINT = `# Blueprint

## Provided

Create a command that prints a greeting.
`;

const EVOLVED_BLUEPRINT = `# Blueprint

## Provided

Create a command that prints a greeting.

Add an About page at \`/about\`.
`;

const GREETING_PROGRAM = `# Greeting command

## Boundary

\`command\`

## Uses

- Nothing outside this file.

## Provides

### \`greet\`

#### Parameters

No parameters.

#### What it does

It prints a greeting and completes successfully.

#### Returns

No direct value; the process status is zero.
`;

const ABOUT_PAGE_PROGRAM = `# About page

## Boundary

\`component\`

## Uses

- Nothing outside this file.

## Provides

### \`AboutPage\`

The browser invokes this page at \`/about\` and displays information about the application.
`;

const GREETING_SOURCE = '#!/usr/bin/env node\nconsole.log("Hello!");\n';
const ABOUT_PAGE_SOURCE = 'export const AboutPage = { path: "/about", title: "About" };\n';
const INITIAL_ROUTER_SOURCE = '{"routes":["greet"]}\n';
const ABOUT_ROUTER_SOURCE = '{"routes":["greet","about"]}\n';

function testSubstrateStrategy({ filePath = 'src/router.json' } = {}) {
  let enabled = false;
  const inspect = async ({ projectRoot }) => {
    if (!enabled) {
      return { strategy: 'jskit-substrate@1', complete: true, files: [] };
    }
    let source;
    try {
      source = await readFile(path.join(projectRoot, filePath), 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') {
        return { strategy: 'jskit-substrate@1', complete: true, files: [] };
      }
      throw error;
    }
    const routes = JSON.parse(source).routes;
    return {
      strategy: 'jskit-substrate@1',
      complete: true,
      files: [{
        path: filePath,
        kind: 'container',
        contentHash: sha256(source),
        remainderHash: sha256('test-router-container@1'),
        records: routes.map((route) => ({ id: `route:${route}`, hash: sha256(route) })),
      }],
    };
  };
  return {
    disable() {
      enabled = false;
    },
    enable() {
      enabled = true;
    },
    strategy: {
      id: 'jskit-substrate@1',
      editableSharedKinds: ['container'],
      inspect,
      async validateTransition({ operation, previous, next }) {
      const before = new Map(previous.files.map((file) => [file.path, file]));
      const after = new Map(next.files.map((file) => [file.path, file]));
      for (const file of previous.files) {
        const retained = after.get(file.path);
        assert.ok(retained, `substrate retains ${file.path}`);
        const retainedRecords = new Map((retained.records || []).map((record) => [record.id, record]));
        for (const record of file.records || []) {
          if (operation === 'additive-realization') {
            assert.deepEqual(retainedRecords.get(record.id), record, `substrate retains ${record.id}`);
          }
        }
      }
        return {
          status: 'valid',
          changedPaths: [...new Set([...before.keys(), ...after.keys()])]
            .filter((filePath) => before.get(filePath)?.contentHash !== after.get(filePath)?.contentHash)
            .sort(),
        };
      },
    },
  };
}

function withSession(value, sessionId) {
  Object.defineProperty(value, 'runner', {
    enumerable: false,
    value: Object.freeze({ sessionId }),
  });
  return value;
}

function promptAuthority(prompt) {
  const invocation = prompt.indexOf('\n\nREALIZE_PROJECT INVOCATION\n\n');
  const json = prompt.indexOf('\n\n{', invocation);
  assert.notEqual(invocation, -1, 'builder receives the realization invocation');
  assert.notEqual(json, -1, 'builder receives one complete frozen JSON authority');
  return JSON.parse(prompt.slice(json + 2));
}

async function put(root, relative, source, mode = null) {
  const absolute = path.join(root, ...relative.split('/'));
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, source);
  if (mode !== null) await chmod(absolute, mode);
}

async function acceptedInitialProgram(t, substrateStrategies) {
  const [nodejs, jskit] = await Promise.all([
    readBuiltinStackPiece('nodejs'),
    readBuiltinStackPiece('jskit'),
  ]);
  const root = await createGitProject(t, {
    'genesis/blueprint.md': INITIAL_BLUEPRINT,
    'genesis/stack.md': `# Stack

## Components

- \`nodejs\` from \`builtin:nodejs\` at \`${nodejs.sourceHash}\`
- \`jskit\` from \`builtin:jskit\` at \`${jskit.sourceHash}\`; requires \`nodejs\`
`,
  });
  const proposal = await authorProgramProject({
    projectRoot: root,
    runner: async () => withSession({
      schemaVersion: 3,
      strategy: 'incremental',
      operations: [{
        action: 'write',
        path: 'genesis/greeting.md',
        source: GREETING_PROGRAM,
      }],
    }, 'initial-program-session'),
  });
  assert.equal(proposal.status, 'ready', JSON.stringify(proposal.diagnostics));
  assert.equal(proposal.generation.modelTurns, 1);
  assert.equal((await authorProgramProject({ projectRoot: root, write: true })).status, 'updated');
  await checkProgramTree({
    projectRoot: root,
    requireRealized: false,
    substrateStrategies,
    writeProjections: true,
  });
  return root;
}

test('fresh realization establishes exact stack substrate seams outside Program ownership', async (t) => {
  const testSubstrate = testSubstrateStrategy();
  testSubstrate.enable();
  const substrateStrategies = createSubstrateStrategyRegistry([testSubstrate.strategy]);
  const root = await acceptedInitialProgram(t, substrateStrategies);
  const controller = createTestRealizationController({
    prepareRealizationCandidate: (options) => prepareRealizationCandidate({
      ...options,
      verify: false,
    }),
    substrateStrategies,
  });

  const ready = await controller({
    projectRoot: root,
    runner: async ({ workspaceRoot }) => {
      await put(workspaceRoot, 'src/greet.mjs', GREETING_SOURCE, 0o755);
      await put(workspaceRoot, 'src/router.json', INITIAL_ROUTER_SOURCE);
      return withSession({
        schemaVersion: 1,
        status: 'ready',
        code: '',
        message: '',
        modules: [{
          programPath: 'genesis/greeting.md',
          environment: 'command-line',
          primary: 'src/greet.mjs',
          surfaces: [{
            kind: 'command',
            identity: 'greet',
            provideIds: ['@/greeting.md#greet'],
          }],
        }],
      }, 'fresh-substrate-session');
    },
  });
  assert.equal(ready.status, 'ready', JSON.stringify(ready.diagnostics));
  assert.equal(ready.changedFiles.includes('.genesis/substrate.json'), true);
  assert.equal((await controller({ projectRoot: root, write: true })).status, 'updated');
  assert.deepEqual(
    JSON.parse(await readFile(path.join(root, '.genesis/substrate.json'), 'utf8')).files,
    [{ path: 'src/router.json', kind: 'container' }],
  );
  const initialOwnership = JSON.parse(await readFile(
    path.join(root, '.genesis/ownership/greeting.md.json'),
    'utf8',
  ));
  assert.deepEqual(
    ownershipFileIdentities(initialOwnership.files),
    [{ path: 'src/greet.mjs', role: 'primary' }],
  );
  const checked = await checkProgramTree({
    projectRoot: root,
    requireRealized: true,
    substrateStrategies,
  });
  assert.equal(checked.status, 'ok', JSON.stringify(checked.diagnostics));
  assert.equal(checked.substrate.migrationRequired, false);
  assert.equal(checked.substrate.quality.status, 'not-applicable');
  assert.equal((await controller({
    projectRoot: root,
    runner: async () => {
      throw new Error('fresh installed substrate must converge without a model');
    },
  })).status, 'unchanged');

  await writeFile(
    path.join(root, '.gitignore'),
    'src/router.json\n',
  );
  const hiddenSubstrate = await checkProgramTree({
    projectRoot: root,
    requireRealized: true,
    substrateStrategies,
    writeProjections: false,
  });
  assert.equal(hiddenSubstrate.status, 'invalid');
  assert.equal(
    hiddenSubstrate.diagnostics.some(({ code }) => (
      code === 'SUBSTRATE_INVENTORY_NOT_GIT_VISIBLE'
    )),
    true,
    'check rejects a substrate file hidden from the Git-visible project inventory',
  );
});

test('shared managed source has separate quality provenance and one reviewed repair transition', async (t) => {
  const testSubstrate = testSubstrateStrategy({ filePath: 'src/router.js' });
  testSubstrate.enable();
  const substrateStrategies = createSubstrateStrategyRegistry([testSubstrate.strategy]);
  const root = await acceptedInitialProgram(t, substrateStrategies);
  const controller = createTestRealizationController({
    prepareRealizationCandidate: (options) => prepareRealizationCandidate({
      ...options,
      verify: false,
    }),
    substrateStrategies,
  });

  let sharedAssessmentPrompt = null;
  let sharedDeslopPrompt = null;
  let assessmentCalls = 0;
  const assessmentRunner = async (request) => {
    assessmentCalls += 1;
    sharedAssessmentPrompt = request.prompt;
    await assert.rejects(
      readFile(path.join(request.workspaceRoot, 'genesis/blueprint.md'), 'utf8'),
      (error) => error?.code === 'ENOENT',
    );
    const current = await readFile(path.join(request.workspaceRoot, 'src/router.js'), 'utf8');
    const changed = current === ABOUT_ROUTER_SOURCE;
    if (changed) {
      await writeFile(path.join(request.workspaceRoot, 'src/router.js'), INITIAL_ROUTER_SOURCE);
    }
    return {
      schemaVersion: 1,
      summary: changed
        ? 'Removed the route absent from the complete accepted Program.'
        : 'The shared route container matches the complete accepted Program.',
      inspectedFiles: request.writePaths,
      changedFiles: changed ? request.writePaths : [],
      programEvidence: [{
        programPath: 'genesis/greeting.md',
        relevance: 'relevant',
        evidence: 'The greet route registration is present in the shared router.',
        paths: request.writePaths,
      }],
      findings: changed ? [{
        requirement: 'Do not expose behavior absent from the accepted Program.',
        evidence: 'The about route had no accepted Program module.',
        paths: request.writePaths,
        resolution: 'Removed the unauthorized about route registration.',
      }] : [],
    };
  };
  const deslopRunner = async (request) => {
    if (request.prompt.includes('"sharedSubstrate"')) {
      sharedDeslopPrompt = request.prompt;
      await assert.rejects(
        readFile(path.join(request.workspaceRoot, 'genesis/blueprint.md'), 'utf8'),
        (error) => error?.code === 'ENOENT',
      );
    }
    return noChangeDeslopRunner(request);
  };
  const ready = await controller({
    projectRoot: root,
    deslopRunner,
    runner: async (request) => {
      if (request.mode === 'ASSESS_SHARED_MACHINE') return assessmentRunner(request);
      const { workspaceRoot } = request;
      await put(workspaceRoot, 'src/greet.mjs', GREETING_SOURCE, 0o755);
      await put(workspaceRoot, 'src/router.js', INITIAL_ROUTER_SOURCE);
      return withSession({
        schemaVersion: 1,
        status: 'ready',
        code: '',
        message: '',
        modules: [{
          programPath: 'genesis/greeting.md',
          environment: 'command-line',
          primary: 'src/greet.mjs',
          surfaces: [{
            kind: 'command',
            identity: 'greet',
            provideIds: ['@/greeting.md#greet'],
          }],
        }],
      }, 'shared-quality-source-session');
    },
  });
  assert.equal(ready.status, 'ready', JSON.stringify(ready.diagnostics));
  assert.match(sharedAssessmentPrompt, /It prints a greeting and completes successfully\./u);
  assert.match(sharedDeslopPrompt, /It prints a greeting and completes successfully\./u);
  assert.doesNotMatch(sharedAssessmentPrompt, /genesis\/blueprint\.md/u);
  assert.doesNotMatch(sharedDeslopPrompt, /genesis\/blueprint\.md/u);
  assert.equal(assessmentCalls, 1);
  assert.equal(ready.generation.modelTurns, 4);
  assert.deepEqual(ready.quality.inspectedFiles, ['src/greet.mjs']);
  assert.deepEqual(ready.sharedQuality.assessment.inspectedFiles, ['src/router.js']);
  assert.deepEqual(ready.sharedQuality.deslop.inspectedFiles, ['src/router.js']);
  assert.notEqual(
    ready.quality.policyHash,
    ready.sharedQuality.deslop.policyHash,
    'Program-owned and shared source use independently selected Stack policy',
  );
  assert.equal(ready.changedFiles.includes(SUBSTRATE_QUALITY_PATH), true);
  assert.equal((await controller({ projectRoot: root, write: true })).status, 'updated');

  const accepted = JSON.parse(await readFile(path.join(root, SUBSTRATE_QUALITY_PATH), 'utf8'));
  assert.deepEqual(accepted.files.map(({ path: filePath }) => filePath), ['src/router.js']);
  assert.deepEqual(accepted.assessment.inspectedFiles, ['src/router.js']);
  assert.deepEqual(accepted.deslop.inspectedFiles, ['src/router.js']);
  assert.equal(typeof accepted.assessmentHash, 'string');
  assert.equal(typeof accepted.deslopHash, 'string');
  let checked = await checkProgramTree({
    projectRoot: root,
    requireRealized: true,
    substrateStrategies,
  });
  assert.equal(checked.substrate.quality.status, 'current');
  checked = await checkProgramTree({
    projectRoot: root,
    requireRealized: true,
    substrateStrategies,
  });
  assert.equal(checked.update.outcome, 'done');

  await writeFile(path.join(root, 'src/router.js'), ABOUT_ROUTER_SOURCE);
  checked = await checkProgramTree({
    projectRoot: root,
    requireRealized: false,
    substrateStrategies,
    writeProjections: false,
  });
  assert.equal(checked.substrate.quality.status, 'modified');
  assert.equal(checked.update.layers[2].status, 'modified');
  assert.deepEqual(checked.update.nextAction.operation.argv, ['genesis', 'realize']);

  const qualityReady = await controller({
    projectRoot: root,
    deslopRunner,
    runner: async (request) => {
      assert.equal(request.mode, 'ASSESS_SHARED_MACHINE');
      return assessmentRunner(request);
    },
  });
  assert.equal(qualityReady.status, 'ready');
  assert.equal(qualityReady.generation.modelTurns, 2);
  assert.deepEqual(qualityReady.selectedModules, []);
  assert.deepEqual(qualityReady.changedFiles, ['src/router.js', SUBSTRATE_QUALITY_PATH]);
  assert.equal(
    await readFile(path.join(root, 'src/router.js'), 'utf8'),
    ABOUT_ROUTER_SOURCE,
    'review keeps the public source untouched',
  );
  assert.equal(assessmentCalls, 2);
  let interrupted = false;
  await assert.rejects(controller({
    projectRoot: root,
    write: true,
    installFaultInjector: async ({ point }) => {
      if (!interrupted && point === 'operation-applied') {
        interrupted = true;
        throw new Error('simulated shared quality install interruption');
      }
    },
  }), /simulated shared quality install interruption/u);
  assert.equal(interrupted, true);
  assert.equal(
    await readFile(path.join(root, 'src/router.js'), 'utf8'),
    INITIAL_ROUTER_SOURCE,
    'the first journaled source operation was durable before recovery',
  );
  assert.equal((await controller({ projectRoot: root, write: true })).status, 'updated');
  checked = await checkProgramTree({
    projectRoot: root,
    requireRealized: true,
    substrateStrategies,
  });
  assert.equal(checked.substrate.quality.status, 'current');
  checked = await checkProgramTree({
    projectRoot: root,
    requireRealized: true,
    substrateStrategies,
  });
  assert.equal(checked.update.outcome, 'done');

  testSubstrate.disable();
  await rm(path.join(root, 'src/router.js'));
  await rm(path.join(root, '.genesis/substrate.json'));
  checked = await checkProgramTree({
    projectRoot: root,
    requireRealized: false,
    substrateStrategies,
    writeProjections: false,
  });
  assert.equal(checked.substrate.quality.status, 'not-applicable');
  assert.equal(checked.substrate.quality.cleanupRequired, true);
  assert.equal(checked.update.layers[2].substrateStatus, 'migration-required');
  assert.deepEqual(checked.update.nextAction.operation.argv, ['genesis', 'realize']);
  const cleanupReady = await controller({
    projectRoot: root,
    runner: async () => {
      throw new Error('orphan cleanup must not invoke a model');
    },
  });
  assert.equal(cleanupReady.status, 'ready');
  assert.equal(cleanupReady.generation.modelTurns, 0);
  assert.equal(cleanupReady.changedFiles.includes(SUBSTRATE_QUALITY_PATH), true);
  assert.equal((await controller({ projectRoot: root, write: true })).status, 'updated');
  await assert.rejects(
    readFile(path.join(root, SUBSTRATE_QUALITY_PATH), 'utf8'),
    (error) => error?.code === 'ENOENT',
  );
  checked = await checkProgramTree({
    projectRoot: root,
    requireRealized: true,
    substrateStrategies,
  });
  assert.equal(checked.substrate.quality.status, 'not-applicable');
  assert.equal(checked.substrate.quality.cleanupRequired, false);
});

test('metadata-only substrate migration preserves a schema-v1 accepted boundary', async (t) => {
  const testSubstrate = testSubstrateStrategy();
  const substrateStrategies = createSubstrateStrategyRegistry([testSubstrate.strategy]);
  const programPath = 'genesis/src/greet.mjs.md';
  const [nodejs, jskit] = await Promise.all([
    readBuiltinStackPiece('nodejs'),
    readBuiltinStackPiece('jskit'),
  ]);
  const root = await createGitProject(t, {
    'genesis/blueprint.md': INITIAL_BLUEPRINT,
    [programPath]: GREETING_PROGRAM,
    'genesis/stack.md': `# Stack

## Components

- \`nodejs\` from \`builtin:nodejs\` at \`${nodejs.sourceHash}\`
- \`jskit\` from \`builtin:jskit\` at \`${jskit.sourceHash}\`; requires \`nodejs\`
`,
  });
  await acceptFixtureProgramAuthority(root, 'Create a command that prints a greeting.');
  await checkProgramTree({
    projectRoot: root,
    requireRealized: false,
    substrateStrategies,
    writeProjections: true,
  });
  await put(root, 'src/greet.mjs', GREETING_SOURCE, 0o755);
  await put(root, 'src/router.json', INITIAL_ROUTER_SOURCE);
  await put(root, '.genesis/ownership/src/greet.mjs.md.json', `${JSON.stringify({
    schemaVersion: 1,
    genesisFile: programPath,
    boundary: 'external',
    files: [
      { path: 'src/greet.mjs', role: 'primary' },
      { path: 'src/router.json', role: 'auxiliary' },
    ],
  }, null, 2)}\n`);
  testSubstrate.enable();
  await new Promise((resolve, reject) => execFile(
    'git',
    ['add', '--all'],
    { cwd: root },
    (error) => (error ? reject(error) : resolve()),
  ));
  await new Promise((resolve, reject) => execFile(
    'git',
    ['-c', 'user.name=Genesis Test', '-c', 'user.email=test@genesis.invalid', 'commit', '--quiet', '-m', 'legacy boundary'],
    { cwd: root },
    (error) => (error ? reject(error) : resolve()),
  ));

  const controller = createTestRealizationController({
    prepareRealizationCandidate: (options) => prepareRealizationCandidate({
      ...options,
      verify: false,
    }),
    substrateStrategies,
  });
  const ready = await controller({
    projectRoot: root,
    runner: async () => {
      throw new Error('metadata-only migration must not call a model');
    },
  });
  assert.equal(ready.status, 'ready');
  assert.deepEqual(ready.selectedModules, []);
  assert.equal(ready.generation.modelTurns, 0);
  assert.equal((await controller({ projectRoot: root, write: true })).status, 'updated');

  const migrated = JSON.parse(await readFile(
    path.join(root, '.genesis/ownership/src/greet.mjs.md.json'),
    'utf8',
  ));
  assert.equal(migrated.schemaVersion, 5);
  assert.equal(migrated.boundary, 'external');
  assert.deepEqual(migrated.boundaryEvidence, [{
    kind: 'legacy-binding',
    source: '.genesis/ownership/src/greet.mjs.md.json',
    reason: 'Preserved exact accepted schema-v1 boundary during provenance migration.',
  }]);
  assert.deepEqual(ownershipFileIdentities(migrated.files), [
    { path: 'src/greet.mjs', role: 'primary' },
  ]);
});

test('a living-Blueprint page addition realizes only its new unowned closure on the installed substrate', async (t) => {
  const testSubstrate = testSubstrateStrategy();
  const substrateStrategies = createSubstrateStrategyRegistry([testSubstrate.strategy]);
  const root = await acceptedInitialProgram(t, substrateStrategies);
  let technologyExecutions = 0;
  const controller = createTestRealizationController({
    // This lifecycle regression isolates deterministic selection, preservation,
    // proposal, and promotion. Public inventory/stack execution has its own
    // focused tests, so no native preparation or scaffolder is involved here.
    prepareRealizationCandidate: (options) => prepareRealizationCandidate({
      ...options,
      processRunner: async () => {
        technologyExecutions += 1;
        throw new Error('incremental lifecycle fixture must not execute technology tools');
      },
      verify: false,
    }),
    substrateStrategies,
  });

  const builderAuthorities = [];
  const initialReady = await controller({
    projectRoot: root,
    runner: async ({ prompt, workspaceRoot }) => {
      const authority = promptAuthority(prompt);
      assert.match(prompt, /may create new substrate seams/u);
      assert.deepEqual(authority.stack.substrate.files, []);
      builderAuthorities.push(authority);
      assert.deepEqual(authority.request, {
        programPaths: [],
        selectedProgramPaths: ['genesis/greeting.md'],
      });
      await put(workspaceRoot, 'src/greet.mjs', GREETING_SOURCE, 0o755);
      await put(workspaceRoot, 'src/router.json', INITIAL_ROUTER_SOURCE);
      return withSession({
        schemaVersion: 1,
        status: 'ready',
        code: '',
        message: '',
        modules: [{
          programPath: 'genesis/greeting.md',
          environment: 'command-line',
          primary: 'src/greet.mjs',
          surfaces: [{
            kind: 'command',
            identity: 'greet',
            provideIds: ['@/greeting.md#greet'],
          }],
        }],
      }, 'initial-realization-session');
    },
  });
  assert.equal(initialReady.status, 'ready', JSON.stringify(initialReady.diagnostics));
  assert.equal(initialReady.generation.modelTurns, 2);
  assert.equal((await controller({ projectRoot: root, write: true })).status, 'updated');
  const checkedInitial = await checkProgramTree({
    projectRoot: root,
    requireRealized: true,
    substrateStrategies,
  });
  assert.equal(checkedInitial.status, 'ok', JSON.stringify(checkedInitial.diagnostics));
  assert.equal(technologyExecutions, 0);

  const initialOwnership = JSON.parse(await readFile(
    path.join(root, '.genesis/ownership/greeting.md.json'),
    'utf8',
  ));
  assert.deepEqual(
    ownershipFileIdentities(initialOwnership.files),
    [
      { path: 'src/greet.mjs', role: 'primary' },
      { path: 'src/router.json', role: 'auxiliary' },
    ],
    'the fixture begins with the legacy anchor-owned shared router',
  );
  await writeFile(
    path.join(root, '.genesis/ownership/greeting.md.json'),
    `${JSON.stringify({
      schemaVersion: 3,
      programFile: 'genesis/greeting.md',
      environment: 'command-line',
      boundary: 'external',
      boundaryEvidence: [{
        kind: 'explicit-decision',
        source: 'genesis/stack.md',
        reason: 'The accepted stack exposes the greeting command.',
      }],
      files: ownershipFileIdentities(initialOwnership.files),
    }, null, 2)}\n`,
  );
  await rm(path.join(root, '.genesis/substrate.json'));
  testSubstrate.enable();

  const stablePaths = [
    'package.json',
    'genesis/stack.md',
    '.genesis/stack.json',
    'src/greet.mjs',
  ];
  const established = new Map(await Promise.all(stablePaths.map(async (relative) => [
    relative,
    await readFile(path.join(root, ...relative.split('/'))),
  ])));
  const greetingMode = (await stat(path.join(root, 'src/greet.mjs'))).mode & 0o777;
  let initialIndex = await readFile(
    path.join(root, '.genesis/index/realizations.json'),
  );
  await new Promise((resolve, reject) => execFile(
    'git',
    ['add', '--all'],
    { cwd: root },
    (error) => (error ? reject(error) : resolve()),
  ));
  await new Promise((resolve, reject) => execFile(
    'git',
    ['-c', 'user.name=Genesis Test', '-c', 'user.email=test@genesis.invalid', 'commit', '--quiet', '-m', 'initial realization'],
    { cwd: root },
    (error) => (error ? reject(error) : resolve()),
  ));

  const migrationOnly = await controller({
    projectRoot: root,
    runner: async () => {
      throw new Error('metadata-only substrate migration must use zero model turns');
    },
  });
  assert.equal(migrationOnly.status, 'ready');
  assert.equal(migrationOnly.generation.modelTurns, 0);
  assert.deepEqual(migrationOnly.selectedModules, []);
  assert.match(migrationOnly.summary, /metadata-only substrate authority migration/u);
  assert.match(migrationOnly.guidance, /ownership and substrate metadata diff/u);
  assert.deepEqual(migrationOnly.changedFiles, [
    '.genesis/ownership/greeting.md.json',
    '.genesis/substrate.json',
    '.genesis/index/realizations.json',
  ]);
  const installedMigration = await controller({ projectRoot: root, write: true });
  assert.equal(installedMigration.status, 'updated');
  assert.equal(installedMigration.generation.modelTurns, 0);
  const migratedOwnership = JSON.parse(await readFile(
    path.join(root, '.genesis/ownership/greeting.md.json'),
    'utf8',
  ));
  assert.deepEqual(
    ownershipFileIdentities(migratedOwnership.files),
    [{ path: 'src/greet.mjs', role: 'primary' }],
    'migration-only install peels the shared router from legacy Program ownership',
  );
  assert.equal(migratedOwnership.schemaVersion, 5);
  assert.equal(migratedOwnership.boundary, 'external');
  assert.deepEqual(migratedOwnership.boundaryEvidence, [{
    kind: 'explicit-decision',
    source: 'genesis/stack.md',
    reason: 'The accepted stack exposes the greeting command.',
  }]);
  assert.deepEqual(
    JSON.parse(await readFile(path.join(root, '.genesis/substrate.json'), 'utf8')).files,
    [{ path: 'src/router.json', kind: 'container' }],
  );
  const checkedMigration = await checkProgramTree({
    projectRoot: root,
    requireRealized: true,
    substrateStrategies,
  });
  assert.equal(checkedMigration.status, 'ok', JSON.stringify(checkedMigration.diagnostics));
  const convergedMigration = await controller({
    projectRoot: root,
    runner: async () => {
      throw new Error('installed migration must converge without a model');
    },
  });
  assert.equal(convergedMigration.status, 'unchanged');
  assert.equal(convergedMigration.generation.modelTurns, 0);
  initialIndex = await readFile(path.join(root, '.genesis/index/realizations.json'));

  await writeFile(path.join(root, 'genesis/blueprint.md'), EVOLVED_BLUEPRINT);
  let updateAuthorCalls = 0;
  const programReady = await authorProgramProject({
    projectRoot: root,
    runner: async () => {
      updateAuthorCalls += 1;
      return withSession({
        schemaVersion: 3,
        strategy: 'incremental',
        operations: [{
          action: 'write',
          path: 'genesis/about-page.md',
          source: ABOUT_PAGE_PROGRAM,
        }],
      }, 'incremental-program-session');
    },
  });
  assert.equal(programReady.status, 'ready', JSON.stringify(programReady.diagnostics));
  assert.equal(programReady.generation.modelTurns, 1);
  assert.equal(updateAuthorCalls, 1, 'one whole-Program author creates the complete update');
  assert.equal(programReady.changedFiles.includes('genesis/about-page.md'), true);
  assert.equal(
    programReady.changedFiles.includes('genesis/greeting.md'),
    false,
    'the complete proposal preserves the accepted greeting Program byte-for-byte',
  );
  const acceptedUpdate = await authorProgramProject({ projectRoot: root, write: true });
  assert.equal(acceptedUpdate.status, 'updated');
  assert.deepEqual(acceptedUpdate.programFiles, [
    'genesis/about-page.md',
    'genesis/greeting.md',
  ]);

  for (const [relative, before] of established) {
    assert.deepEqual(
      await readFile(path.join(root, ...relative.split('/'))),
      before,
      `${relative} survives the living-Blueprint Program update byte-for-byte`,
    );
  }
  assert.deepEqual(
    await readFile(path.join(root, '.genesis/index/realizations.json')),
    initialIndex,
    'accepting Program intent does not rebuild the installed realization',
  );

  let incrementalBuilderCalls = 0;
  const targetedReady = await controller({
    projectRoot: root,
    programPaths: ['genesis/about-page.md'],
    runner: async ({ prompt, workspaceRoot }) => {
      incrementalBuilderCalls += 1;
      const authority = promptAuthority(prompt);
      builderAuthorities.push(authority);
      assert.deepEqual(authority.request, {
        programPaths: ['genesis/about-page.md'],
        selectedProgramPaths: ['genesis/about-page.md'],
      });
      assert.deepEqual(
        authority.program.map(({ path: programPath, selected }) => ({ programPath, selected })),
        [
          { programPath: 'genesis/about-page.md', selected: true },
        ],
        'the builder receives only the selected add-only closure',
      );
      assert.deepEqual(
        authority.existingOwnership.map(({ programPath }) => programPath),
        [],
        'unrelated established ownership is excluded from the selected semantic closure',
      );
      assert.equal(
        await readFile(path.join(workspaceRoot, 'src/greet.mjs'), 'utf8'),
        GREETING_SOURCE,
        'the private candidate starts from the installed implementation',
      );
      assert.deepEqual(
        await readFile(path.join(workspaceRoot, '.genesis/ownership/greeting.md.json')),
        await readFile(path.join(root, '.genesis/ownership/greeting.md.json')),
        'the builder receives exact ignored legacy ownership authority',
      );
      await put(workspaceRoot, 'src/about-page.mjs', ABOUT_PAGE_SOURCE);
      await put(workspaceRoot, 'src/router.json', ABOUT_ROUTER_SOURCE);
      return withSession({
        schemaVersion: 1,
        status: 'ready',
        code: '',
        message: '',
        modules: [{
          programPath: 'genesis/about-page.md',
          environment: 'project',
          primary: 'src/about-page.mjs',
          surfaces: [{
            kind: 'document',
            identity: '/about',
            provideIds: ['@/about-page.md#aboutpage'],
          }],
        }],
      }, 'incremental-realization-session');
    },
  });
  assert.equal(targetedReady.status, 'ready', JSON.stringify(targetedReady.diagnostics));
  assert.equal(targetedReady.generation.modelTurns, 2);
  assert.equal(incrementalBuilderCalls, 1, 'targeted realization uses one builder turn');
  assert.deepEqual(targetedReady.selectedModules, ['genesis/about-page.md']);
  assert.deepEqual(targetedReady.changedFiles, [
    'src/about-page.mjs',
    'src/router.json',
    '.genesis/ownership/about-page.md.json',
    '.genesis/index/realizations.json',
  ]);
  assert.equal(technologyExecutions, 0, 'installed stack and substrate require no selection or scaffold');

  for (const [relative, before] of established) {
    assert.deepEqual(
      await readFile(path.join(root, ...relative.split('/'))),
      before,
      `${relative} remains untouched while the targeted proposal is private`,
    );
  }
  assert.deepEqual(
    await readFile(path.join(root, '.genesis/index/realizations.json')),
    initialIndex,
  );
  assert.deepEqual(
    ownershipFileIdentities(JSON.parse(await readFile(
      path.join(root, '.genesis/ownership/greeting.md.json'),
      'utf8',
    )).files),
    [{ path: 'src/greet.mjs', role: 'primary' }],
    'migrated greeting ownership remains unchanged while About is private',
  );
  assert.equal(
    await readFile(path.join(root, 'src/router.json'), 'utf8'),
    INITIAL_ROUTER_SOURCE,
    'the shared router remains private until reviewed installation',
  );

  const installed = await controller({ projectRoot: root, write: true });
  assert.equal(installed.status, 'updated');
  assert.equal(installed.generation.modelTurns, 0);
  assert.deepEqual(installed.selectedModules, ['genesis/about-page.md']);
  const checkedIncremental = await checkProgramTree({
    projectRoot: root,
    requireRealized: true,
    substrateStrategies,
  });
  assert.equal(checkedIncremental.status, 'ok', JSON.stringify(checkedIncremental.diagnostics));
  assert.equal(await readFile(path.join(root, 'src/about-page.mjs'), 'utf8'), ABOUT_PAGE_SOURCE);
  assert.equal(await readFile(path.join(root, 'src/router.json'), 'utf8'), ABOUT_ROUTER_SOURCE);
  assert.deepEqual(
    ownershipFileIdentities(JSON.parse(await readFile(
      path.join(root, '.genesis/ownership/greeting.md.json'),
      'utf8',
    )).files),
    [{ path: 'src/greet.mjs', role: 'primary' }],
    'legacy shared-router ownership migrates without changing the greeting primary',
  );
  assert.deepEqual(
    JSON.parse(await readFile(
      path.join(root, '.genesis/ownership/about-page.md.json'),
      'utf8',
    )).publicSurfaces,
    [{ kind: 'document', identity: '/about', provideIds: ['@/about-page.md#aboutpage'] }],
  );
  for (const [relative, before] of established) {
    assert.deepEqual(
      await readFile(path.join(root, ...relative.split('/'))),
      before,
      `${relative} remains byte-identical after the targeted install`,
    );
  }
  assert.equal((await stat(path.join(root, 'src/greet.mjs'))).mode & 0o777, greetingMode);
  assert.equal(technologyExecutions, 0);

  const unchanged = await controller({
    projectRoot: root,
    programPaths: ['genesis/about-page.md'],
    runner: async () => {
      throw new Error('an unchanged targeted rerun must invoke no builder');
    },
  });
  assert.equal(unchanged.status, 'unchanged');
  assert.equal(unchanged.generation.modelTurns, 0);
  assert.equal(incrementalBuilderCalls, 1);
  assert.equal(builderAuthorities.length, 2);
  assert.equal(technologyExecutions, 0);
});
