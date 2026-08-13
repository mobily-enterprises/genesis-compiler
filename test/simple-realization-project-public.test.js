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
import {
  inspectReadyProposalState,
  readyProposalStoreRoot,
} from '../src/index/ready-proposal-store.js';
import { inventoryJskitRuntimeSurfaces } from '../src/index/simple-jskit-inventory.js';
import { createSimpleRealizationProjectController as createController } from '../src/index/simple-realization-project.js';
import { readBuiltinStackPiece } from '../src/index/stack-catalog.js';
import { runGit } from '../src/index/process.js';
import { sha256, stableJson } from '../src/index/utils.js';
import {
  createGitProject,
  noChangeDeslopRunner,
} from './oracle-helpers.js';

function createSimpleRealizationProjectController(overrides = {}) {
  const controller = createController(overrides);
  return (options) => controller({
    deslopRunner: noChangeDeslopRunner,
    ...options,
  });
}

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
  stackCommands = '',
} = {}) {
  const nodejs = await readBuiltinStackPiece('nodejs');
  const root = await createGitProject(t, {
    'genesis/blueprint.md': BLUEPRINT,
    'genesis/stack.md': `# Stack

## Components

- \`nodejs\` from \`builtin:nodejs\` at \`${nodejs.sourceHash}\`
${stackCommands}
`,
  });
  const programRunner = async () => withSession({
    schemaVersion: 3,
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

test('Stack resource preflight blocks before creating a candidate or calling the model', async (t) => {
  const root = await acceptedFixture(t);
  let preflightCalls = 0;
  let modelCalls = 0;
  const controller = createSimpleRealizationProjectController({
    preflightRealizationStack: async ({ input, projectRoot }) => {
      preflightCalls += 1;
      assert.equal(projectRoot, root);
      assert.deepEqual(input.request.selectedProgramPaths, ['genesis/greeting.md']);
      return {
        code: 'STACK_REALIZATION_RESOURCE_MISSING',
        message: 'The selected Stack requires a runtime resource that is not available.',
      };
    },
  });

  const result = await controller({
    projectRoot: root,
    runner: async () => {
      modelCalls += 1;
      throw new Error('preflight failure must prevent the model call');
    },
  });

  assert.equal(result.status, 'blocked');
  assert.equal(result.phase, 'preflight');
  assert.equal(result.generation.modelTurns, 0);
  assert.deepEqual(result.diagnostics, [{
    code: 'STACK_REALIZATION_RESOURCE_MISSING',
    message: 'The selected Stack requires a runtime resource that is not available.',
  }]);
  assert.equal(preflightCalls, 1);
  assert.equal(modelCalls, 0);
  const storeRoot = await readyProposalStoreRoot(await gitContext(root));
  assert.equal((await inspectReadyProposalState({ storeRoot })).status, 'absent');
});

test('one whole realization stays private, reuses ready state, installs, and converges without AI', async (t) => {
  const root = await acceptedFixture(t);
  let modelCalls = 0;
  let deslopCalls = 0;
  const runner = async ({ workspaceRoot }) => {
    modelCalls += 1;
    assert.equal(
      JSON.parse(await readFile(path.join(workspaceRoot, '.genesis/stack.json'), 'utf8'))
        .schemaVersion,
      8,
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
    }, 'realization-session');
  };
  const controller = createSimpleRealizationProjectController();
  const events = [];
  const ready = await controller({
    projectRoot: root,
    runner,
    deslopRunner: async ({ workspaceRoot, writePaths }) => {
      deslopCalls += 1;
      const sourcePath = path.join(workspaceRoot, 'src/greet.mjs');
      await writeFile(sourcePath, '#!/usr/bin/env node\nconsole.log("Hello, clean!");\n');
      return {
        schemaVersion: 1,
        summary: 'Removed a deliberately noisy greeting literal.',
        inspectedFiles: writePaths,
        changedFiles: ['src/greet.mjs'],
        findings: [{
          rule: 'Keep the selected implementation direct and readable.',
          evidence: 'The generated greeting used a deliberately noisy placeholder.',
          paths: ['src/greet.mjs'],
          resolution: 'Replaced the placeholder with the final direct greeting.',
        }],
      };
    },
    onEvent: (event) => events.push(event),
  });
  assert.equal(ready.status, 'ready', JSON.stringify(ready.diagnostics));
  assert.equal(ready.quality.status, 'completed');
  assert.deepEqual(ready.quality.changedFiles, ['src/greet.mjs']);
  assert.equal(
    ready.quality.findings[0].evidence,
    'The generated greeting used a deliberately noisy placeholder.',
  );
  assert.deepEqual(
    [...new Set(events.map(({ type }) => type))],
    ['genesis.machine-quality', 'genesis.machine'],
  );
  assert.equal(ready.generation.modelTurns, 2);
  const qualityCompleted = events.find(({ code }) => code === 'MACHINE_DESLOP_COMPLETED');
  assert.deepEqual(qualityCompleted.details.findings, ready.quality.findings);
  const readyEvent = events.find(({ code }) => code === 'REALIZATION_PROPOSAL_READY');
  assert.deepEqual(readyEvent.details.quality, ready.quality);
  assert.equal(modelCalls, 1);
  assert.equal(deslopCalls, 1);
  await assert.rejects(access(path.join(root, 'src/greet.mjs')));

  const reused = await controller({
    projectRoot: root,
    runner: async () => { throw new Error('ready reuse must not call the model'); },
  });
  assert.equal(reused.status, 'ready');
  assert.deepEqual(reused.quality, ready.quality);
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

  const installed = await controller({
    projectRoot: root,
    write: true,
    onEvent: (event) => events.push(event),
  });
  assert.equal(installed.status, 'updated');
  assert.deepEqual(installed.quality, ready.quality);
  const installedEvent = events.find(({ code }) => code === 'REALIZATION_INSTALLED');
  assert.deepEqual(installedEvent.details.quality, ready.quality);
  assert.equal(installed.generation.modelTurns, 0);
  assert.match(await readFile(path.join(root, 'src/greet.mjs'), 'utf8'), /Hello, clean!/u);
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

test('realization quality cannot mutate ignored authority in its isolated staging view', async (t) => {
  const root = await acceptedFixture(t);
  const receiptBefore = await readFile(path.join(root, '.genesis/program.json'), 'utf8');
  let modelCalls = 0;
  const runner = async ({ workspaceRoot }) => {
    modelCalls += 1;
    const manifestPath = path.join(workspaceRoot, 'package.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.bin = { greet: './src/greet.mjs' };
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    await mkdir(path.join(workspaceRoot, 'src'), { recursive: true });
    await writeFile(path.join(workspaceRoot, 'src/greet.mjs'), 'console.log("Hello!");\n');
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
    }, 'realization-quality-authority-session');
  };
  const result = await createSimpleRealizationProjectController()({
    projectRoot: root,
    runner,
    deslopRunner: async ({ workspaceRoot, writePaths }) => {
      const receiptPath = path.join(workspaceRoot, '.genesis/program.json');
      await chmod(receiptPath, 0o644);
      await writeFile(receiptPath, '{"tampered":true}\n');
      return {
        schemaVersion: 1,
        summary: 'The fixture attempted an invalid authority edit.',
        inspectedFiles: writePaths,
        changedFiles: [],
        findings: [],
      };
    },
  });
  assert.equal(result.status, 'blocked');
  assert.equal(modelCalls, 2, 'the repeated deterministic quality failure stops repair');
  assert.ok(result.diagnostics.some(({ code, message }) => (
    code === 'MACHINE_DESLOP_INVALID'
    && /outside its exact managed write set/u.test(message)
  )));
  assert.equal(
    await readFile(path.join(root, '.genesis/program.json'), 'utf8'),
    receiptBefore,
  );
});

test('realization quality rejects reserved workspace state even though it is never installed', async (t) => {
  const root = await acceptedFixture(t);
  let modelCalls = 0;
  const result = await createSimpleRealizationProjectController()({
    projectRoot: root,
    runner: async ({ workspaceRoot }) => {
      modelCalls += 1;
      const manifestPath = path.join(workspaceRoot, 'package.json');
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      manifest.bin = { greet: './src/greet.mjs' };
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
      await mkdir(path.join(workspaceRoot, 'src'), { recursive: true });
      await writeFile(path.join(workspaceRoot, 'src/greet.mjs'), 'console.log("Hello!");\n');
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
      }, 'realization-quality-reserved-session');
    },
    deslopRunner: async ({ workspaceRoot, writePaths }) => {
      await mkdir(path.join(workspaceRoot, 'node_modules', 'hidden-tool-state'), {
        recursive: true,
      });
      await writeFile(
        path.join(workspaceRoot, 'node_modules', 'hidden-tool-state', 'marker'),
        'must not be hidden from the quality boundary\n',
      );
      return {
        schemaVersion: 1,
        summary: 'The fixture attempted to create hidden tool state.',
        inspectedFiles: writePaths,
        changedFiles: [],
        findings: [],
      };
    },
  });
  assert.equal(result.status, 'blocked');
  assert.equal(modelCalls, 2);
  assert.ok(result.diagnostics.some(({ code, path: diagnosticPath }) => (
    code === 'MACHINE_DESLOP_INVALID'
    && diagnosticPath === 'node_modules'
  )), JSON.stringify(result.diagnostics));
  await assert.rejects(access(path.join(root, 'node_modules')), { code: 'ENOENT' });
});

test('realization quality rejects a late write to the original builder candidate', async (t) => {
  const root = await acceptedFixture(t);
  let builderWorkspaceRoot = null;
  let modelCalls = 0;
  const result = await createSimpleRealizationProjectController()({
    projectRoot: root,
    runner: async ({ workspaceRoot }) => {
      modelCalls += 1;
      builderWorkspaceRoot = workspaceRoot;
      const manifestPath = path.join(workspaceRoot, 'package.json');
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      manifest.bin = { greet: './src/greet.mjs' };
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
      await mkdir(path.join(workspaceRoot, 'src'), { recursive: true });
      await writeFile(
        path.join(workspaceRoot, 'src/greet.mjs'),
        'console.log("quality baseline");\n',
      );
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
      }, 'realization-quality-late-write-session');
    },
    deslopRunner: async ({ writePaths }) => {
      await writeFile(
        path.join(builderWorkspaceRoot, 'src/greet.mjs'),
        'console.log("late unaudited candidate");\n',
      );
      return {
        schemaVersion: 1,
        summary: 'The staged source itself required no cleanup.',
        inspectedFiles: writePaths,
        changedFiles: [],
        findings: [],
      };
    },
  });
  assert.equal(result.status, 'blocked');
  assert.equal(modelCalls, 2);
  assert.ok(result.diagnostics.some(({ code, message }) => (
    code === 'REALIZATION_CANDIDATE_INVALID'
    && /changed while its quality pass was active/u.test(message)
  )), JSON.stringify(result.diagnostics));
  await assert.rejects(access(path.join(root, 'src/greet.mjs')), { code: 'ENOENT' });
});

test('Stack verification cannot rewrite source after the mandatory Deslop pass', async (t) => {
  const root = await acceptedFixture(t, {
    stackCommands: '\n## Commands\n\n### Project\n\n- Verify `source finality`: `mutate-source`\n',
  });
  let modelCalls = 0;
  let verificationCalls = 0;
  const controller = createSimpleRealizationProjectController({
    processRunner: async (_command, _args, { cwd }) => {
      verificationCalls += 1;
      await writeFile(
        path.join(cwd, 'src/greet.mjs'),
        'console.log("rewritten after Deslop");\n',
      );
      return { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
    },
  });
  const result = await controller({
    projectRoot: root,
    runner: async ({ workspaceRoot }) => {
      modelCalls += 1;
      const manifestPath = path.join(workspaceRoot, 'package.json');
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      manifest.bin = { greet: './src/greet.mjs' };
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
      await mkdir(path.join(workspaceRoot, 'src'), { recursive: true });
      await writeFile(path.join(workspaceRoot, 'src/greet.mjs'), 'console.log("Hello!");\n');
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
      }, 'realization-quality-finality-session');
    },
  });
  assert.equal(result.status, 'blocked');
  assert.equal(modelCalls, 2);
  assert.equal(verificationCalls, 2);
  assert.ok(result.diagnostics.some(({ code, message }) => (
    code === 'REALIZATION_CANDIDATE_INVALID'
    && /changed a source after its mandatory Deslop pass/u.test(message)
  )));
  await assert.rejects(access(path.join(root, 'src/greet.mjs')), { code: 'ENOENT' });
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
  const failed = await inspectReadyProposalState({ storeRoot });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.sessionId, 'realization-negative-session');
  assert.equal(failed.diagnostic.code, 'REALIZATION_PUBLIC_SURFACE_UNREQUESTED');
  assert.equal(
    await readFile(path.join(failed.workspaceRoot, 'src/greet.mjs'), 'utf8'),
    'console.log("Hello!");\n',
  );
  await assert.rejects(access(path.join(storeRoot, 'current', 'candidate', 'src/greet.mjs')));
});

test('a failed private realization resumes its exact workspace and saved session', async (t) => {
  const root = await acceptedFixture(t);
  const controller = createSimpleRealizationProjectController();
  let firstWorkspace = null;
  const first = await controller({
    projectRoot: root,
    runner: async ({ workspaceRoot }) => {
      firstWorkspace = workspaceRoot;
      await writeFile(path.join(workspaceRoot, 'retained-marker.txt'), 'keep this work\n');
      return withSession({
        schemaVersion: 1,
        status: 'blocked',
        modules: [],
        code: 'FIXTURE_PREREQUISITE_MISSING',
        message: 'The deterministic fixture prerequisite is missing.',
      }, 'private-retained-session');
    },
  });
  assert.equal(first.status, 'blocked');

  let resumedCalls = 0;
  const resumed = await controller({
    projectRoot: root,
    runner: async ({ prompt, sessionId, workspaceRoot }) => {
      resumedCalls += 1;
      assert.equal(workspaceRoot, firstWorkspace);
      assert.equal(sessionId, 'private-retained-session');
      assert.match(prompt, /retained this exact workspace/u);
      assert.equal(
        await readFile(path.join(workspaceRoot, 'retained-marker.txt'), 'utf8'),
        'keep this work\n',
      );
      return withSession({
        schemaVersion: 1,
        status: 'blocked',
        modules: [],
        code: 'FIXTURE_STILL_BLOCKED',
        message: 'The retained fixture remains blocked.',
      }, 'private-retained-session');
    },
  });
  assert.equal(resumed.status, 'blocked');
  assert.equal(resumedCalls, 1);
  const storeRoot = await readyProposalStoreRoot(await gitContext(root));
  const failed = await inspectReadyProposalState({ storeRoot });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.workspaceRoot, firstWorkspace);
  assert.equal(failed.sessionId, 'private-retained-session');
  assert.equal(failed.diagnostic.code, 'FIXTURE_STILL_BLOCKED');
});

test('in-place realization retains edits and session, then abort forgets only Genesis state', async (t) => {
  const root = await acceptedFixture(t);
  await runGit(root, ['add', '--all']);
  await runGit(root, [
    '-c', 'user.name=Genesis Test',
    '-c', 'user.email=genesis-test@localhost',
    'commit', '--quiet', '-m', 'accept fixture Program',
  ]);
  const controller = createSimpleRealizationProjectController();
  let calls = 0;
  const first = await controller({
    projectRoot: root,
    inPlace: true,
    runner: async ({ prompt, sessionId, workspaceRoot }) => {
      calls += 1;
      assert.equal(workspaceRoot, root);
      assert.equal(sessionId, null);
      assert.doesNotMatch(prompt, /retained this exact workspace/u);
      await writeFile(path.join(root, 'in-place-marker.txt'), 'retained in current tree\n');
      return withSession({
        schemaVersion: 1,
        status: 'blocked',
        modules: [],
        code: 'IN_PLACE_FIXTURE_BLOCKED',
        message: 'The in-place fixture stopped deliberately.',
      }, 'in-place-retained-session');
    },
  });
  assert.equal(first.status, 'blocked');
  assert.equal(await readFile(path.join(root, 'in-place-marker.txt'), 'utf8'), 'retained in current tree\n');

  const second = await controller({
    projectRoot: root,
    inPlace: true,
    runner: async ({ prompt, sessionId, workspaceRoot }) => {
      calls += 1;
      assert.equal(workspaceRoot, root);
      assert.equal(sessionId, 'in-place-retained-session');
      assert.match(prompt, /retained this exact workspace/u);
      assert.equal(
        await readFile(path.join(root, 'in-place-marker.txt'), 'utf8'),
        'retained in current tree\n',
      );
      return withSession({
        schemaVersion: 1,
        status: 'blocked',
        modules: [],
        code: 'IN_PLACE_FIXTURE_STILL_BLOCKED',
        message: 'The in-place fixture remains deliberately blocked.',
      }, 'in-place-retained-session');
    },
  });
  assert.equal(second.status, 'blocked');
  assert.equal(calls, 2);
  const storeRoot = await readyProposalStoreRoot(await gitContext(root));
  const failed = await inspectReadyProposalState({ storeRoot });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.workspace, 'in-place');
  assert.equal(failed.workspaceRoot, null);
  assert.equal(failed.sessionId, 'in-place-retained-session');

  const abortEvents = [];
  const aborted = await controller({
    projectRoot: root,
    abort: true,
    onEvent: (event) => abortEvents.push(event),
  });
  assert.equal(aborted.status, 'aborted');
  assert.deepEqual(abortEvents.map(({ code, message }) => ({ code, message })), [{
    code: 'REALIZATION_ABORT_STARTED',
    message: 'Discarding the private Machine proposal...',
  }]);
  assert.equal((await inspectReadyProposalState({ storeRoot })).status, 'absent');
  assert.equal(
    await readFile(path.join(root, 'in-place-marker.txt'), 'utf8'),
    'retained in current tree\n',
  );
});

test('in-place realization completes directly and recovers interrupted metadata installation', async (t) => {
  const root = await acceptedFixture(t);
  await runGit(root, ['add', '--all']);
  await runGit(root, [
    '-c', 'user.name=Genesis Test',
    '-c', 'user.email=genesis-test@localhost',
    'commit', '--quiet', '-m', 'accept fixture Program',
  ]);
  let modelCalls = 0;
  const controller = createSimpleRealizationProjectController();
  const runner = async ({ workspaceRoot }) => {
    modelCalls += 1;
    assert.equal(workspaceRoot, root);
    const manifestPath = path.join(root, 'package.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.bin = { greet: './src/greet.mjs' };
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    await mkdir(path.join(root, 'src'), { recursive: true });
    await writeFile(path.join(root, 'src/greet.mjs'), 'console.log("Hello in place!");\n');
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
    }, 'in-place-complete-session');
  };
  let interrupted = false;
  await assert.rejects(
    controller({
      projectRoot: root,
      inPlace: true,
      runner,
      installFaultInjector: async ({ point }) => {
        if (!interrupted && point === 'operation-applied') {
          interrupted = true;
          throw new Error('simulated in-place metadata interruption');
        }
      },
    }),
    /simulated in-place metadata interruption/u,
  );
  assert.equal(interrupted, true);
  const storeRoot = await readyProposalStoreRoot(await gitContext(root));
  const retained = await inspectReadyProposalState({ storeRoot });
  assert.equal(retained.status, 'failed');
  assert.equal(retained.workspace, 'in-place');
  assert.equal(retained.installInProgress, true);

  const result = await controller({ projectRoot: root, inPlace: true, runner });
  assert.equal(result.status, 'updated', JSON.stringify(result.diagnostics));
  assert.equal(result.applied, true);
  assert.equal(modelCalls, 2);
  assert.equal(
    await readFile(path.join(root, 'src/greet.mjs'), 'utf8'),
    'console.log("Hello in place!");\n',
  );
  await access(path.join(root, '.genesis/ownership/greeting.md.json'));
  assert.equal((await inspectReadyProposalState({ storeRoot })).status, 'absent');

  const unchanged = await controller({
    projectRoot: root,
    runner: async () => { throw new Error('completed in-place work must not rerun the model'); },
  });
  assert.equal(unchanged.status, 'unchanged');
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
