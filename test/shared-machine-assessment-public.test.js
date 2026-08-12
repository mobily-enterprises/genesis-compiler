import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  runSharedMachineAssessment,
  sharedMachineAssessmentIdentity,
} from '../src/index/shared-machine-assessment.js';
import { projectFileStates } from '../src/index/initialization-tree.js';

const HASH = `sha256:${'0'.repeat(64)}`;
const PROGRAM = Object.freeze([
  { path: 'genesis/a.md', source: '# A\n' },
  { path: 'genesis/b.md', source: '# B\n' },
]);

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-shared-assessment-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'src/router.js'), 'export const routes = ["extra"];\n');
  await writeFile(path.join(root, 'src/module.js'), 'export const moduleValue = 1;\n');
  return root;
}

function coverage(paths) {
  return [
    {
      programPath: 'genesis/a.md',
      relevance: 'relevant',
      evidence: 'A owns the route required in this shared container.',
      paths,
    },
    {
      programPath: 'genesis/b.md',
      relevance: 'not-relevant',
      evidence: 'B has no route or placement behavior.',
      paths: [],
    },
  ];
}

function authority(paths) {
  return {
    program: PROGRAM,
    stack: {
      substrate: { strategy: 'test-substrate@1', component: 'test-runtime' },
      components: [{
        id: 'test-runtime',
        source: null,
        manifestHash: HASH,
        requires: [],
        substrateStrategy: 'test-substrate@1',
      }],
    },
    sharedSubstrate: { strategy: 'test-substrate@1', paths },
  };
}

function withRunnerSession(value, sessionId = 'thread-shared-assessment') {
  Object.defineProperty(value, 'runner', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: Object.freeze({ sessionId }),
  });
  return value;
}

test('shared assessment rewrites only its exact unit and retains complete Program evidence', async (t) => {
  const root = await fixture(t);
  const evidence = await runSharedMachineAssessment({
    authority: authority(['src/router.js']),
    onEvent() {
      throw new Error('a progress observer cannot reject accepted evidence');
    },
    runner: async ({ workspaceRoot, writePaths }) => {
      await writeFile(path.join(workspaceRoot, 'src/router.js'), 'export const routes = [];\n');
      return {
        schemaVersion: 1,
        summary: 'Removed the route absent from the accepted Program.',
        inspectedFiles: writePaths,
        changedFiles: writePaths,
        programEvidence: coverage(writePaths),
        findings: [{
          requirement: 'Shared routes must realize only accepted Program behavior.',
          evidence: 'The extra route had no accepted Program owner.',
          paths: writePaths,
          resolution: 'Removed the extra registration.',
        }],
      };
    },
    semanticInputHash: HASH,
    workspaceRoot: root,
    writePaths: ['src/router.js'],
  });
  assert.deepEqual(evidence.changedFiles, ['src/router.js']);
  assert.deepEqual(evidence.programEvidence.map(({ programPath }) => programPath), [
    'genesis/a.md',
    'genesis/b.md',
  ]);
  assert.match(sharedMachineAssessmentIdentity(evidence), /^sha256:[0-9a-f]{64}$/u);
});

test('shared assessment requires every unchanged write path in its inspection record', async (t) => {
  const root = await fixture(t);
  const writePaths = ['src/module.js', 'src/router.js'];
  let observedPrompt = null;
  const evidence = await runSharedMachineAssessment({
    authority: authority(writePaths),
    runner: async ({ prompt }) => {
      observedPrompt = prompt;
      return {
        schemaVersion: 1,
        summary: 'The complete shared unit already matches Program.',
        inspectedFiles: writePaths,
        changedFiles: [],
        programEvidence: coverage(['src/router.js']),
        findings: [],
      };
    },
    semanticInputHash: HASH,
    workspaceRoot: root,
    writePaths: [...writePaths].reverse(),
  });

  assert.match(
    observedPrompt,
    /Read every path in writePaths completely, including paths you leave unchanged/u,
  );
  assert.match(
    observedPrompt,
    /inspectedFiles must reproduce the complete exact writePaths set in canonical order/u,
  );
  assert.deepEqual(evidence.inspectedFiles, writePaths);
});

test('shared assessment retries one clerical report failure from exact restored state', async (t) => {
  const root = await fixture(t);
  const writePaths = ['src/module.js', 'src/router.js'];
  const routerPath = path.join(root, 'src/router.js');
  const originalRouter = await readFile(routerPath, 'utf8');
  const roleStateDirectories = [];
  let runnerCalls = 0;

  const evidence = await runSharedMachineAssessment({
    authority: authority(writePaths),
    runner: async (request) => {
      runnerCalls += 1;
      roleStateDirectories.push(request.roleStateDirectory);
      if (runnerCalls === 1) {
        assert.equal(Object.hasOwn(request, 'sessionId'), false);
        await writeFile(routerPath, 'export const routes = [];\n');
        return withRunnerSession({
          schemaVersion: 1,
          summary: 'Changed the route but omitted the unchanged shared file.',
          inspectedFiles: ['src/router.js'],
          changedFiles: ['src/router.js'],
          programEvidence: coverage(['src/router.js']),
          findings: [{
            requirement: 'Shared routes must realize only accepted Program behavior.',
            evidence: 'The extra route had no accepted Program owner.',
            paths: ['src/router.js'],
            resolution: 'Removed the extra registration.',
          }],
        }, 'thread-shared-clerical-retry');
      }

      assert.equal(request.sessionId, 'thread-shared-clerical-retry');
      assert.equal(await readFile(routerPath, 'utf8'), originalRouter);
      assert.match(
        request.prompt,
        /Every previous edit has been rolled back to the exact pre-pass state/u,
      );
      assert.match(request.prompt, /This is the only retry/u);
      await writeFile(routerPath, 'export const routes = [];\n');
      return withRunnerSession({
        schemaVersion: 1,
        summary: 'Removed the route and reported the complete inspection.',
        inspectedFiles: writePaths,
        changedFiles: ['src/router.js'],
        programEvidence: coverage(['src/router.js']),
        findings: [{
          requirement: 'Shared routes must realize only accepted Program behavior.',
          evidence: 'The restored extra route had no accepted Program owner.',
          paths: ['src/router.js'],
          resolution: 'Reapplied removal of the extra registration.',
        }],
      }, 'thread-shared-clerical-retry');
    },
    semanticInputHash: HASH,
    workspaceRoot: root,
    writePaths,
  });

  assert.equal(runnerCalls, 2);
  assert.equal(roleStateDirectories[0], roleStateDirectories[1]);
  assert.deepEqual(evidence.inspectedFiles, writePaths);
  assert.deepEqual(evidence.changedFiles, ['src/router.js']);
  assert.equal(await readFile(routerPath, 'utf8'), 'export const routes = [];\n');
});

test('shared assessment rejects a second clerical failure and restores original bytes', async (t) => {
  const root = await fixture(t);
  const writePaths = ['src/module.js', 'src/router.js'];
  const routerPath = path.join(root, 'src/router.js');
  const originalRouter = await readFile(routerPath, 'utf8');
  let runnerCalls = 0;

  await assert.rejects(runSharedMachineAssessment({
    authority: authority(writePaths),
    runner: async ({ sessionId }) => {
      runnerCalls += 1;
      assert.equal(sessionId, runnerCalls === 1 ? undefined : 'thread-shared-two-bad-reports');
      assert.equal(await readFile(routerPath, 'utf8'), originalRouter);
      await writeFile(routerPath, `export const routes = [${runnerCalls}];\n`);
      return withRunnerSession({
        schemaVersion: 1,
        summary: 'Again omitted the unchanged shared file.',
        inspectedFiles: ['src/router.js'],
        changedFiles: ['src/router.js'],
        programEvidence: coverage(['src/router.js']),
        findings: [{
          requirement: 'Shared routes must realize only accepted Program behavior.',
          evidence: 'The route was changed.',
          paths: ['src/router.js'],
          resolution: 'Changed the route.',
        }],
      }, 'thread-shared-two-bad-reports');
    },
    semanticInputHash: HASH,
    workspaceRoot: root,
    writePaths,
  }), (error) => error?.code === 'SHARED_MACHINE_ASSESSMENT_INVALID'
    && /complete exact write set/u.test(error.message));

  assert.equal(runnerCalls, 2);
  assert.equal(await readFile(routerPath, 'utf8'), originalRouter);
});

test('shared assessment never retries a transport failure', async (t) => {
  const root = await fixture(t);
  const routerPath = path.join(root, 'src/router.js');
  const originalRouter = await readFile(routerPath, 'utf8');
  let runnerCalls = 0;
  await assert.rejects(runSharedMachineAssessment({
    authority: authority(['src/router.js']),
    runner: async () => {
      runnerCalls += 1;
      await writeFile(routerPath, 'export const routes = [];\n');
      const error = new Error('transport stopped');
      error.code = 'SHARED_MACHINE_ASSESSMENT_ROLE_FAILED';
      error.details = { sessionId: 'thread-shared-transport-failure' };
      throw error;
    },
    semanticInputHash: HASH,
    workspaceRoot: root,
    writePaths: ['src/router.js'],
  }), { code: 'SHARED_MACHINE_ASSESSMENT_ROLE_FAILED' });
  assert.equal(runnerCalls, 1);
  assert.equal(await readFile(routerPath, 'utf8'), originalRouter);
});

test('shared assessment never retries a rollback failure', async (t) => {
  const root = await fixture(t);
  const routerPath = path.join(root, 'src/router.js');
  let stateReads = 0;
  let runnerCalls = 0;

  await assert.rejects(runSharedMachineAssessment({
    authority: authority(['src/router.js']),
    captureState: async () => {
      stateReads += 1;
      const state = await projectFileStates(root);
      if (stateReads !== 4) return state;
      const router = state.get('src/router.js');
      return new Map(state).set('src/router.js', {
        ...router,
        hash: `sha256:${'f'.repeat(64)}`,
      });
    },
    runner: async () => {
      runnerCalls += 1;
      await writeFile(routerPath, 'export const routes = [];\n');
      return withRunnerSession({
        schemaVersion: 1,
        summary: 'Omitted its only inspected file.',
        inspectedFiles: [],
        changedFiles: ['src/router.js'],
        programEvidence: coverage(['src/router.js']),
        findings: [{
          requirement: 'Shared routes must realize only accepted Program behavior.',
          evidence: 'The extra route had no accepted Program owner.',
          paths: ['src/router.js'],
          resolution: 'Removed the extra registration.',
        }],
      }, 'thread-shared-rollback-failure');
    },
    semanticInputHash: HASH,
    workspaceRoot: root,
    writePaths: ['src/router.js'],
  }), { code: 'SHARED_MACHINE_ASSESSMENT_ROLLBACK_FAILED' });
  assert.equal(runnerCalls, 1);
});

test('shared assessment rejects incomplete Program evidence and every out-of-bound write', async (t) => {
  const incompleteRoot = await fixture(t);
  await assert.rejects(
    runSharedMachineAssessment({
      authority: authority(['src/router.js']),
      runner: async ({ writePaths }) => ({
        schemaVersion: 1,
        summary: 'Incomplete coverage is invalid.',
        inspectedFiles: writePaths,
        changedFiles: [],
        programEvidence: coverage(writePaths).slice(0, 1),
        findings: [],
      }),
      semanticInputHash: HASH,
      workspaceRoot: incompleteRoot,
      writePaths: ['src/router.js'],
    }),
    (error) => error?.code === 'SHARED_MACHINE_ASSESSMENT_INVALID'
      && /complete accepted Program/u.test(error.message),
  );

  let leakedRunnerCalled = false;
  await assert.rejects(
    runSharedMachineAssessment({
      authority: {
        ...authority(['src/router.js']),
        blueprint: { path: 'genesis/blueprint.md', source: 'forbidden' },
      },
      runner: async () => {
        leakedRunnerCalled = true;
      },
      semanticInputHash: HASH,
      workspaceRoot: incompleteRoot,
      writePaths: ['src/router.js'],
    }),
    (error) => error?.code === 'SHARED_MACHINE_ASSESSMENT_INVALID'
      && /unexpected or missing fields/u.test(error.message),
  );
  assert.equal(leakedRunnerCalled, false);

  const outsideRoot = await fixture(t);
  const outsideModulePath = path.join(outsideRoot, 'src/module.js');
  const originalOutsideModule = await readFile(outsideModulePath, 'utf8');
  let outsideRunnerCalls = 0;
  await assert.rejects(
    runSharedMachineAssessment({
      authority: authority(['src/router.js']),
      runner: async ({ workspaceRoot, writePaths }) => {
        outsideRunnerCalls += 1;
        await writeFile(path.join(workspaceRoot, 'src/module.js'), 'export const moduleValue = 2;\n');
        return withRunnerSession({
          schemaVersion: 1,
          summary: 'An outside write is invalid.',
          inspectedFiles: writePaths,
          changedFiles: [],
          programEvidence: coverage(writePaths),
          findings: [],
        }, 'thread-shared-boundary-failure');
      },
      semanticInputHash: HASH,
      workspaceRoot: outsideRoot,
      writePaths: ['src/router.js'],
    }),
    (error) => error?.code === 'SHARED_MACHINE_ASSESSMENT_INVALID'
      && /outside its exact boundary/u.test(error.message),
  );
  assert.equal(outsideRunnerCalls, 1);
  assert.equal(await readFile(outsideModulePath, 'utf8'), originalOutsideModule);
});
