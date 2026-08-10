import assert from 'node:assert/strict';
import {
  access,
  chmod,
  mkdir,
  readFile,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { authorProgramProject } from '../src/index/program-authoring.js';
import { checkProgramTree } from '../src/index/check.js';
import { GenesisError } from '../src/index/errors.js';
import { gitContext } from '../src/index/git.js';
import { readyProposalStoreRoot } from '../src/index/ready-proposal-store.js';
import { inventoryJskitRuntimeSurfaces } from '../src/index/simple-jskit-inventory.js';
import { createSimpleRealizationProjectController } from '../src/index/simple-realization-project.js';
import { readBuiltinStackPiece } from '../src/index/stack-catalog.js';
import { sha256, stableJson } from '../src/index/utils.js';
import { createGitProject } from './oracle-helpers.js';

const BLUEPRINT = `# Blueprint

## Provided

Create a command that prints a greeting.
`;

const PROGRAM = `# Greeting command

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

function withSession(value, sessionId) {
  Object.defineProperty(value, 'runner', {
    enumerable: false,
    value: Object.freeze({ sessionId }),
  });
  return value;
}

async function acceptedFixture(t, {
  bypassAuthoringNeutrality = false,
  programSource = PROGRAM,
} = {}) {
  const nodejs = await readBuiltinStackPiece('nodejs');
  const root = await createGitProject(t, {
    'genesis/blueprint.md': BLUEPRINT,
    'genesis/stack.md': `# Stack

## Components

- \`nodejs\` from \`builtin:nodejs\` at \`${nodejs.sourceHash}\`
`,
  });
  const programRunner = async () => withSession({
    schemaVersion: 2,
    strategy: 'incremental',
    operations: [{
      action: 'write',
      path: 'genesis/greeting.md',
      source: bypassAuthoringNeutrality ? PROGRAM : programSource,
    }],
  }, 'program-session');
  assert.equal((await authorProgramProject({ projectRoot: root, runner: programRunner })).status, 'ready');
  assert.equal((await authorProgramProject({ projectRoot: root, write: true })).status, 'updated');
  if (bypassAuthoringNeutrality) {
    await writeFile(path.join(root, 'genesis/greeting.md'), programSource);
    const receiptPath = path.join(root, '.genesis/program.json');
    const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
    receipt.programFiles.find(({ path: programPath }) => (
      programPath === 'genesis/greeting.md'
    )).contentHash = sha256(programSource);
    await writeFile(receiptPath, stableJson(receipt));
  }
  await checkProgramTree({ projectRoot: root, requireRealized: false, writeProjections: true });
  return root;
}

test('an npm lifecycle script identity is rejected before the realization model runs', async (t) => {
  const root = await acceptedFixture(t, {
    bypassAuthoringNeutrality: true,
    programSource: PROGRAM.replace('### `greet`', '### `npm start`'),
  });
  let modelCalls = 0;
  await assert.rejects(
    createSimpleRealizationProjectController()({
      projectRoot: root,
      runner: async () => {
        modelCalls += 1;
        throw new Error('unsupported command identity must fail before the model');
      },
    }),
    (error) => error.code === 'REALIZATION_INPUT_INVALID'
      && error.details.identity === 'npm start'
      && /single-token/u.test(error.message)
      && /npm scripts/u.test(error.message),
  );
  assert.equal(modelCalls, 0);
});

test('one whole realization stays private, reuses ready state, installs, and converges without AI', async (t) => {
  const root = await acceptedFixture(t);
  let modelCalls = 0;
  const runner = async ({ workspaceRoot }) => {
    modelCalls += 1;
    assert.equal(
      JSON.parse(await readFile(path.join(workspaceRoot, '.genesis/stack.json'), 'utf8'))
        .schemaVersion,
      6,
      'the builder worktree exposes the exact ignored compact-stack projection',
    );
    assert.equal(
      await readFile(path.join(workspaceRoot, '.genesis/program.json'), 'utf8'),
      await readFile(path.join(root, '.genesis/program.json'), 'utf8'),
      'the builder worktree exposes the exact ignored accepted Program receipt',
    );
    const manifestPath = path.join(workspaceRoot, 'package.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.bin = { greet: './src/greet.mjs' };
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const entry = path.join(workspaceRoot, 'src/greet.mjs');
    await mkdir(path.dirname(entry), { recursive: true });
    await writeFile(entry, '#!/usr/bin/env node\nconsole.log("Hello!");\n');
    await chmod(entry, 0o755);
    return withSession({
      schemaVersion: 1,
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
    }, 'realization-session');
  };
  const controller = createSimpleRealizationProjectController();
  const events = [];
  const ready = await controller({
    projectRoot: root,
    runner,
    onEvent: (event) => events.push(event),
  });
  assert.equal(ready.status, 'ready', JSON.stringify(ready.diagnostics));
  assert.deepEqual([...new Set(events.map(({ type }) => type))], ['genesis.machine']);
  assert.equal(ready.generation.modelTurns, 1);
  assert.equal(modelCalls, 1);
  await assert.rejects(access(path.join(root, 'src/greet.mjs')));

  const reused = await controller({
    projectRoot: root,
    runner: async () => { throw new Error('ready reuse must not call the model'); },
  });
  assert.equal(reused.status, 'ready');
  assert.equal(reused.generation.modelTurns, 0);
  assert.equal(modelCalls, 1);

  let interrupted = false;
  await assert.rejects(
    controller({
      projectRoot: root,
      write: true,
      installFaultInjector: async ({ point }) => {
        if (!interrupted && point === 'operation-applied') {
          interrupted = true;
          throw new Error('simulated installation interruption');
        }
      },
    }),
    /simulated installation interruption/u,
  );
  assert.equal(interrupted, true);

  const installed = await controller({ projectRoot: root, write: true });
  assert.equal(installed.status, 'updated');
  assert.equal(installed.generation.modelTurns, 0);
  assert.match(await readFile(path.join(root, 'src/greet.mjs'), 'utf8'), /Hello!/u);
  assert.equal((await stat(path.join(root, 'src/greet.mjs'))).mode & 0o777, 0o755);
  const installedOwnership = JSON.parse(await readFile(
    path.join(root, '.genesis/ownership/greeting.md.json'),
    'utf8',
  ));
  assert.equal(installedOwnership.schemaVersion, 5);
  assert.match(installedOwnership.programRevision, /^sha256:[0-9a-f]{64}$/u);
  assert.deepEqual(installedOwnership.files.find(({ path: filePath }) => (
    filePath === 'src/greet.mjs'
  )), {
    path: 'src/greet.mjs',
    role: 'primary',
    contentHash: sha256(await readFile(path.join(root, 'src/greet.mjs'))),
    mode: 0o100755,
  });
  for (const file of installedOwnership.files) {
    assert.match(file.contentHash, /^sha256:[0-9a-f]{64}$/u);
    assert.ok(file.mode === 0o100644 || file.mode === 0o100755);
  }
  assert.deepEqual(installedOwnership.publicSurfaces, [{
    kind: 'command',
    identity: 'greet',
    provideIds: ['@/greeting.md#greet'],
  }]);
  const bindingIndex = JSON.parse(await readFile(
    path.join(root, '.genesis/index/realizations.json'),
    'utf8',
  ));
  assert.equal(bindingIndex.schemaVersion, 2);
  assert.equal(bindingIndex.modules[0].bindingPath, '.genesis/ownership/greeting.md.json');
  assert.equal(Object.hasOwn(bindingIndex.modules[0], 'realizationPath'), false);

  const unchanged = await controller({
    projectRoot: root,
    runner: async () => { throw new Error('unchanged convergence must not call the model'); },
  });
  assert.equal(unchanged.status, 'unchanged');
  assert.equal(unchanged.generation.modelTurns, 0);
});

test('a candidate exposing an unrequested package command is blocked before ready', async (t) => {
  const root = await acceptedFixture(t);
  let modelCalls = 0;
  const runner = async ({ workspaceRoot }) => {
    modelCalls += 1;
    const manifestPath = path.join(workspaceRoot, 'package.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.bin = {
      debug: './src/debug.mjs',
      greet: './src/greet.mjs',
    };
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    await mkdir(path.join(workspaceRoot, 'src'), { recursive: true });
    await writeFile(path.join(workspaceRoot, 'src/debug.mjs'), 'console.log("debug");\n');
    await writeFile(path.join(workspaceRoot, 'src/greet.mjs'), 'console.log("Hello!");\n');
    return withSession({
      schemaVersion: 1,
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
    }, 'realization-negative-session');
  };

  const result = await createSimpleRealizationProjectController()({ projectRoot: root, runner });
  assert.equal(result.status, 'blocked');
  assert.equal(modelCalls, 2, 'an unchanged deterministic failure stops before the third turn');
  assert.equal(result.generation.modelTurns, 2);
  assert.deepEqual(result.diagnostics.map(({ code }) => code), [
    'REALIZATION_PUBLIC_SURFACE_UNREQUESTED',
  ]);
  await assert.rejects(access(path.join(root, 'src/greet.mjs')));
  await assert.rejects(access(path.join(root, 'src/debug.mjs')));
  const storeRoot = await readyProposalStoreRoot(await gitContext(root));
  await assert.rejects(access(path.join(storeRoot, 'current')), { code: 'ENOENT' });
});

test('a lifecycle repair receives bounded redacted command output without rerunning verification', async (t) => {
  const root = await acceptedFixture(t);
  let modelCalls = 0;
  const runner = async ({ prompt, workspaceRoot }) => {
    modelCalls += 1;
    if (modelCalls === 2) {
      assert.match(prompt, /schema exploded/u);
      assert.match(prompt, /DB_PASSWORD=<redacted:sensitive-argument>/u);
      assert.doesNotMatch(prompt, /never-print-this/u);
      assert.doesNotMatch(prompt, /LIFECYCLE_EARLY_OUTPUT/u);
      assert.doesNotMatch(prompt, /NOISY_LIFECYCLE_STDOUT/u);
    }
    const manifestPath = path.join(workspaceRoot, 'package.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.bin = { greet: './src/greet.mjs' };
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    await mkdir(path.join(workspaceRoot, 'src'), { recursive: true });
    await writeFile(path.join(workspaceRoot, 'src/greet.mjs'), 'console.log("Hello!");\n');
    return withSession({
      schemaVersion: 1,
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
    }, 'realization-diagnostic-session');
  };
  const lifecycleHarnesses = [{
    mechanics: {
      adapter: 'jskit-web@1',
      role: 'primary',
      inventory: { strategy: 'jskit-runtime@1' },
      lifecycle: {
        start: { argv: ['node', 'unused-server.js'] },
        setup: [{
          argv: ['node', '--eval', 'process.exit(1)'],
          environment: { inherit: [], set: {} },
        }],
        cleanup: [],
      },
    },
  }];
  const controller = createSimpleRealizationProjectController({
    prepareRealizationCandidate: async () => {
      await inventoryJskitRuntimeSurfaces({
        harnesses: lifecycleHarnesses,
        processRunner: async () => {
          throw new GenesisError(
            'REALIZATION_JSKIT_INVENTORY_FAILED',
            'node exited unsuccessfully.',
            {
              status: 19,
              signal: null,
              overflow: false,
              timedOut: false,
              observedBytes: 3_108,
              stderr: `LIFECYCLE_EARLY_OUTPUT ${'x'.repeat(1_000)}\nDB_PASSWORD=never-print-this\nSchema exploded while applying migration: schema exploded`,
              stdout: `NOISY_LIFECYCLE_STDOUT ${'o'.repeat(2_000)}`,
            },
          );
        },
        projectRoot: root,
      });
    },
  });

  const result = await controller({ projectRoot: root, runner });
  assert.equal(result.status, 'blocked');
  assert.equal(modelCalls, 2);
  assert.equal(result.diagnostics[0].code, 'REALIZATION_JSKIT_INVENTORY_FAILED');
  assert.match(result.diagnostics[0].message, /schema exploded/u);
  assert.match(result.diagnostics[0].message, /DB_PASSWORD=<redacted:sensitive-argument>/u);
  assert.doesNotMatch(result.diagnostics[0].message, /never-print-this/u);
  assert.doesNotMatch(result.diagnostics[0].message, /LIFECYCLE_EARLY_OUTPUT/u);
  assert.doesNotMatch(result.diagnostics[0].message, /NOISY_LIFECYCLE_STDOUT/u);
});
