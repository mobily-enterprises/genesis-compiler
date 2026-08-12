import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import {
  createProjectAppServerRunner,
  inspectProjectActiveRun,
} from '../src/index/active-run-control.js';
import { gitVisibleFileStates } from '../src/index/initialization-tree.js';
import {
  machineQualityStateIdentity,
  runMachineDeslop,
} from '../src/index/machine-quality.js';
import { readBuiltinStackPiece } from '../src/index/stack-catalog.js';
import { resolveTechnologyStackSource } from '../src/index/stack.js';
import {
  FakeCodexAppServerConnection,
  waitForRunState,
} from './codex-app-server-fixture.js';

const execFile = promisify(execFileCallback);

async function put(root, relative, source) {
  const target = path.join(root, ...relative.split('/'));
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, source);
}

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-machine-quality-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const nodejs = await readBuiltinStackPiece('nodejs');
  const stack = await resolveTechnologyStackSource(`# Stack

## Components

- \`nodejs\` from \`builtin:nodejs\` at \`${nodejs.sourceHash}\`
`);
  await put(root, 'src/service.js', 'export function value() { return 1; }\n');
  await put(root, 'src/neighbor.js', 'export const neighbor = true;\n');
  await put(root, 'package.json', '{"type":"module"}\n');
  await execFile('git', ['init', '--quiet'], { cwd: root });
  await execFile('git', ['add', '--all'], { cwd: root });
  await execFile('git', [
    '-c', 'user.name=Genesis Test',
    '-c', 'user.email=genesis@example.test',
    'commit', '--quiet', '-m', 'fixture',
  ], { cwd: root });
  return { root, stack };
}

function modules() {
  return [{
    programPath: 'genesis/service.md',
    environment: 'project',
    primary: 'src/service.js',
    auxiliaries: [],
  }];
}

const authority = {
  blueprint: { path: 'genesis/blueprint.md', contentHash: 'sha256:test' },
  program: [{ path: 'genesis/service.md', source: '# Service' }],
};

function withRunnerSession(value, sessionId = 'thread-machine-deslop') {
  Object.defineProperty(value, 'runner', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: Object.freeze({ sessionId }),
  });
  return value;
}

test('Machine Deslop records a complete no-change quality pass', async (t) => {
  const { root, stack } = await fixture(t);
  const events = [];
  let checkpointed = null;
  const result = await runMachineDeslop({
    authority,
    modules: modules(),
    onCompleted: async (quality) => {
      checkpointed = structuredClone(quality);
    },
    onEvent: async (event) => {
      if (event.code === 'MACHINE_DESLOP_COMPLETED') {
        assert.equal(checkpointed?.status, 'completed');
      }
      events.push(event);
    },
    runId: 'quality-test',
    stack,
    workspaceRoot: root,
    runner: async ({ mode, phase, runId, writePaths }) => {
      assert.equal(mode, 'DESLOP_MACHINE');
      assert.equal(phase, 'machine-deslop');
      assert.equal(runId, 'quality-test');
      assert.deepEqual(writePaths, ['src/service.js']);
      return {
        schemaVersion: 1,
        summary: 'The selected implementation is already clear.',
        inspectedFiles: ['src/service.js'],
        changedFiles: [],
        findings: [],
      };
    },
  });
  assert.equal(result.status, 'completed');
  assert.deepEqual(checkpointed, result);
  assert.deepEqual(result.changedFiles, []);
  assert.match(result.policyHash, /^sha256:[0-9a-f]{64}$/u);
  assert.deepEqual(events.map(({ code }) => code), [
    'MACHINE_DESLOP_STARTED',
    'MACHINE_DESLOP_COMPLETED',
  ]);
});

test('Machine Deslop inspects resources exactly while keeping them outside its write set', async (t) => {
  const { root, stack } = await fixture(t);
  await put(root, 'prompts/service.txt', 'Retained service instructions.\n');
  let invocation = null;
  const result = await runMachineDeslop({
    authority,
    modules: [{ ...modules()[0], resources: ['prompts/service.txt'] }],
    stack,
    workspaceRoot: root,
    runner: async ({ inspectionPaths, prompt, writePaths }) => {
      invocation = { inspectionPaths, prompt, writePaths };
      return {
        schemaVersion: 1,
        summary: 'The source and its retained resource are coherent.',
        inspectedFiles: inspectionPaths,
        changedFiles: [],
        findings: [],
      };
    },
  });

  assert.deepEqual(invocation.inspectionPaths, [
    'prompts/service.txt',
    'src/service.js',
  ]);
  assert.deepEqual(invocation.writePaths, ['src/service.js']);
  assert.match(
    invocation.prompt,
    /"inspectionPaths":\s*\[\s*"prompts\/service\.txt",\s*"src\/service\.js"\s*\]/u,
  );
  assert.match(
    invocation.prompt,
    /"writePaths":\s*\[\s*"src\/service\.js"\s*\]/u,
  );
  assert.match(
    invocation.prompt,
    /Read every path in inspectionPaths completely, including paths you leave unchanged/u,
  );
  assert.match(
    invocation.prompt,
    /inspectedFiles must reproduce the complete exact inspectionPaths set/u,
  );
  assert.match(
    invocation.prompt,
    /Every supplied write path is managed source and must remain present/u,
  );
  assert.match(
    invocation.prompt,
    /Do not delete, rename, relocate, or replace a managed file/u,
  );
  assert.deepEqual(result.inspectedFiles, invocation.inspectionPaths);
});

test('Machine Deslop rejects an inspection report that omits an unchanged path', async (t) => {
  const { root, stack } = await fixture(t);
  await put(root, 'src/placementTopology.js', 'export const topology = {};\n');

  await assert.rejects(runMachineDeslop({
    authority,
    sharedPaths: ['src/service.js', 'src/placementTopology.js'],
    stack,
    workspaceRoot: root,
    runner: async () => ({
      schemaVersion: 1,
      summary: 'Inspected only the file with a finding.',
      inspectedFiles: ['src/service.js'],
      changedFiles: [],
      findings: [],
    }),
  }), (error) => {
    assert.equal(error.code, 'MACHINE_DESLOP_INVALID');
    assert.equal(error.message, 'Machine Deslop did not inspect the complete exact inspection set.');
    assert.deepEqual(error.details, {
      expected: ['src/placementTopology.js', 'src/service.js'],
      observed: ['src/service.js'],
    });
    return true;
  });
});

test('Machine Deslop retries one clerical report failure from the exact restored state', async (t) => {
  const { root, stack } = await fixture(t);
  await put(root, 'src/placementTopology.js', 'export const topology = {};\n');
  const sourcePath = path.join(root, 'src/service.js');
  const original = await readFile(sourcePath, 'utf8');
  const expectedInspection = ['src/placementTopology.js', 'src/service.js'];
  const roleStateDirectories = [];
  let runnerCalls = 0;
  let completedCalls = 0;

  const result = await runMachineDeslop({
    authority,
    onCompleted: async () => {
      completedCalls += 1;
    },
    sharedPaths: expectedInspection,
    stack,
    workspaceRoot: root,
    runner: async (request) => {
      runnerCalls += 1;
      roleStateDirectories.push(request.roleStateDirectory);
      if (runnerCalls === 1) {
        assert.equal(Object.hasOwn(request, 'sessionId'), false);
        await put(root, 'src/service.js', 'export function value() { return 2; }\n');
        return withRunnerSession({
          schemaVersion: 1,
          summary: 'Changed one file and only listed that file as inspected.',
          inspectedFiles: ['src/service.js'],
          changedFiles: ['src/service.js'],
          findings: [{
            rule: 'Use the clearest constant implementation.',
            evidence: 'The original function wrapped one constant.',
            paths: ['src/service.js'],
            resolution: 'Changed the returned constant.',
          }],
        }, 'thread-clerical-retry');
      }

      assert.equal(request.sessionId, 'thread-clerical-retry');
      assert.equal(await readFile(sourcePath, 'utf8'), original);
      assert.match(request.prompt, /Every previous edit has been rolled back to the exact pre-pass state/u);
      assert.match(request.prompt, /This is the only retry/u);
      await put(root, 'src/service.js', 'export function value() { return 3; }\n');
      return withRunnerSession({
        schemaVersion: 1,
        summary: 'Re-read the exact set and reported the reapplied edit completely.',
        inspectedFiles: expectedInspection,
        changedFiles: ['src/service.js'],
        findings: [{
          rule: 'Use the clearest constant implementation.',
          evidence: 'The restored function wrapped one constant.',
          paths: ['src/service.js'],
          resolution: 'Reapplied the justified constant change.',
        }],
      }, 'thread-clerical-retry');
    },
  });

  assert.equal(runnerCalls, 2);
  assert.equal(completedCalls, 1);
  assert.equal(roleStateDirectories[0], roleStateDirectories[1]);
  assert.deepEqual(result.inspectedFiles, expectedInspection);
  assert.deepEqual(result.changedFiles, ['src/service.js']);
  assert.equal(await readFile(sourcePath, 'utf8'), 'export function value() { return 3; }\n');
});

test('Machine Deslop rejects two clerical report failures and restores the original', async (t) => {
  const { root, stack } = await fixture(t);
  await put(root, 'src/placementTopology.js', 'export const topology = {};\n');
  const sourcePath = path.join(root, 'src/service.js');
  const original = await readFile(sourcePath, 'utf8');
  let runnerCalls = 0;

  await assert.rejects(runMachineDeslop({
    authority,
    sharedPaths: ['src/placementTopology.js', 'src/service.js'],
    stack,
    workspaceRoot: root,
    runner: async ({ sessionId }) => {
      runnerCalls += 1;
      assert.equal(await readFile(sourcePath, 'utf8'), original);
      assert.equal(sessionId, runnerCalls === 1 ? undefined : 'thread-two-bad-reports');
      await put(root, 'src/service.js', `export function value() { return ${runnerCalls + 1}; }\n`);
      return withRunnerSession({
        schemaVersion: 1,
        summary: 'Repeated an incomplete inspection report.',
        inspectedFiles: ['src/service.js'],
        changedFiles: ['src/service.js'],
        findings: [{
          rule: 'Use the clearest constant implementation.',
          evidence: 'The function wrapped one constant.',
          paths: ['src/service.js'],
          resolution: 'Changed the returned constant.',
        }],
      }, 'thread-two-bad-reports');
    },
  }), (error) => {
    assert.equal(error.code, 'MACHINE_DESLOP_INVALID');
    assert.equal(error.message, 'Machine Deslop did not inspect the complete exact inspection set.');
    return true;
  });

  assert.equal(runnerCalls, 2);
  assert.equal(await readFile(sourcePath, 'utf8'), original);
});

test('Machine Deslop rejects and rolls back a resource write', async (t) => {
  const { root, stack } = await fixture(t);
  const resource = 'prompts/service.txt';
  const original = 'Retained service instructions.\n';
  await put(root, resource, original);

  await assert.rejects(
    runMachineDeslop({
      authority,
      modules: [{ ...modules()[0], resources: [resource] }],
      stack,
      workspaceRoot: root,
      runner: async ({ inspectionPaths, workspaceRoot }) => {
        await put(workspaceRoot, resource, 'Model-authored replacement.\n');
        return {
          schemaVersion: 1,
          summary: 'Attempted to rewrite immutable evidence.',
          inspectedFiles: inspectionPaths,
          changedFiles: [resource],
          findings: [{
            rule: 'Invalid resource rewrite.',
            evidence: 'The resource was treated as source.',
            paths: [resource],
            resolution: 'Replaced the resource.',
          }],
        };
      },
    }),
    (error) => error?.code === 'MACHINE_DESLOP_INVALID'
      && error.details?.path === resource,
  );
  assert.equal(await readFile(path.join(root, resource), 'utf8'), original);
});

test('a completion observer cannot roll back committed Machine quality evidence', async (t) => {
  const { root, stack } = await fixture(t);
  const observedEvents = [];
  let checkpointed = null;
  const expectedSource = 'export const value = () => 1;\n';
  const result = await runMachineDeslop({
    authority,
    modules: modules(),
    onCompleted: async (quality) => {
      checkpointed = structuredClone(quality);
    },
    onEvent: async (event) => {
      observedEvents.push(event.code);
      if (
        event.code === 'CODEX_REASONING_SUMMARY'
        || event.code === 'MACHINE_DESLOP_COMPLETED'
      ) {
        throw new Error(`simulated observer failure: ${event.code}`);
      }
    },
    runId: 'observer-failure-test',
    stack,
    workspaceRoot: root,
    runner: async ({ onEvent, workspaceRoot }) => {
      await onEvent({
        type: 'genesis.codex',
        code: 'CODEX_REASONING_SUMMARY',
        message: 'Simplifying the selected implementation.',
      });
      await put(workspaceRoot, 'src/service.js', expectedSource);
      return {
        schemaVersion: 1,
        summary: 'Removed an unnecessary function declaration.',
        inspectedFiles: ['src/service.js'],
        changedFiles: ['src/service.js'],
        findings: [{
          rule: 'Prefer the smallest clear implementation.',
          evidence: 'The declaration only returned one constant value.',
          paths: ['src/service.js'],
          resolution: 'Replaced the declaration with the direct exported value.',
        }],
      };
    },
  });

  assert.deepEqual(checkpointed, result);
  assert.notEqual(result.beforeIdentity, result.afterIdentity);
  assert.equal(
    result.afterIdentity,
    machineQualityStateIdentity(await gitVisibleFileStates(root)),
  );
  assert.equal(await readFile(path.join(root, 'src/service.js'), 'utf8'), expectedSource);
  assert.deepEqual(observedEvents, [
    'MACHINE_DESLOP_STARTED',
    'CODEX_REASONING_SUMMARY',
    'MACHINE_DESLOP_COMPLETED',
  ]);
});

test('Machine Deslop keeps controller evidence separate from its live app-server run id', async (t) => {
  const { root, stack } = await fixture(t);
  const evidenceRunId = `sha256:${'a'.repeat(64)}:attempt-1`;
  const connection = new FakeCodexAppServerConnection();
  const published = Promise.withResolvers();
  const runner = createProjectAppServerRunner({
    appServer: {
      mode: 'shared',
      connect: async () => connection,
    },
    onRun: async (run, request) => published.resolve({ request, run }),
    projectRoot: root,
  });
  const qualityPromise = runMachineDeslop({
    authority,
    modules: modules(),
    runId: evidenceRunId,
    runner,
    stack,
    workspaceRoot: root,
  });
  const { request, run } = await published.promise;
  const active = await waitForRunState(run, 'active');
  assert.match(run.runId, /^genesis-[a-zA-Z0-9-]+$/u);
  assert.notEqual(run.runId, evidenceRunId);
  assert.equal(request.runId, evidenceRunId);
  assert.equal(active.runId, run.runId);
  assert.equal((await inspectProjectActiveRun({ projectRoot: root })).state.runId, run.runId);
  connection.finishResult({
    schemaVersion: 1,
    summary: 'The selected implementation is already clear.',
    inspectedFiles: ['src/service.js'],
    changedFiles: [],
    findings: [],
  });
  const quality = await qualityPromise;
  assert.equal(quality.status, 'completed');
  assert.equal(quality.runId, evidenceRunId);
  await assert.rejects(
    inspectProjectActiveRun({ projectRoot: root }),
    (error) => error?.code === 'GENESIS_ACTIVE_RUN_NOT_FOUND',
  );
});

test('Machine Deslop always applies universal policy without a selected Stack', async (t) => {
  const { root } = await fixture(t);
  const result = await runMachineDeslop({
    authority,
    modules: modules(),
    stack: null,
    workspaceRoot: root,
    runner: async ({ prompt, writePaths }) => {
      assert.match(prompt, /"id": "genesis-deslop@1"/u);
      assert.match(prompt, /"components": \[\]/u);
      return {
        schemaVersion: 1,
        summary: 'The implementation follows the universal quality policy.',
        inspectedFiles: writePaths,
        changedFiles: [],
        findings: [],
      };
    },
  });
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.changedFiles, []);
});

test('Machine Deslop is not applicable when the boundary has no existing source', async (t) => {
  const { root, stack } = await fixture(t);
  let runnerCalled = false;
  const events = [];
  const result = await runMachineDeslop({
    authority,
    modules: [{
      ...modules()[0],
      primary: 'src/missing.js',
    }],
    onEvent: async (event) => events.push(event),
    stack,
    workspaceRoot: root,
    runner: async () => {
      runnerCalled = true;
      throw new Error('A source-free quality pass reached the model.');
    },
  });
  assert.equal(result.status, 'not-applicable');
  assert.equal(result.reason, 'no-program-owned-source');
  assert.deepEqual(result.inspectedFiles, []);
  assert.equal(result.beforeIdentity, result.afterIdentity);
  assert.equal(events.length, 1);
  assert.equal(events[0].code, 'MACHINE_DESLOP_COMPLETED');
  assert.deepEqual(events[0].details, {
    status: 'not-applicable',
    reason: 'no-program-owned-source',
    policyHash: null,
    beforeIdentity: result.beforeIdentity,
    afterIdentity: result.afterIdentity,
    inspectedFiles: [],
    changedFiles: [],
    findings: [],
  });
  assert.equal(runnerCalled, false);
});

test('Machine Deslop includes extensionless root script auxiliaries', async (t) => {
  const { root, stack } = await fixture(t);
  await put(root, 'scripts/helper', '#!/bin/sh\nprintf helper\n');
  await put(root, 'bin/tool', '#!/bin/sh\nprintf tool\n');
  await execFile('git', ['add', '--all'], { cwd: root });
  const result = await runMachineDeslop({
    authority,
    modules: [{
      ...modules()[0],
      auxiliaries: ['bin/tool', 'scripts/helper'],
    }],
    stack,
    workspaceRoot: root,
    runner: async ({ writePaths }) => ({
      schemaVersion: 1,
      summary: 'The source boundary is already clear.',
      inspectedFiles: writePaths,
      changedFiles: [],
      findings: [],
    }),
  });
  assert.deepEqual(result.inspectedFiles, [
    'bin/tool',
    'scripts/helper',
    'src/service.js',
  ]);
});

test('Machine Deslop cannot delete or chmod a managed source file', async (t) => {
  for (const mutation of ['delete', 'chmod']) {
    await t.test(mutation, async () => {
      const { root, stack } = await fixture(t);
      let runnerCalls = 0;
      await assert.rejects(runMachineDeslop({
        authority,
        modules: modules(),
        stack,
        workspaceRoot: root,
        runner: async ({ workspaceRoot }) => {
          runnerCalls += 1;
          const target = path.join(workspaceRoot, 'src/service.js');
          if (mutation === 'delete') await rm(target);
          else await chmod(target, 0o755);
          return withRunnerSession({
            schemaVersion: 1,
            summary: `Attempted an owned-source ${mutation}.`,
            inspectedFiles: ['src/service.js'],
            changedFiles: ['src/service.js'],
            findings: [{
              rule: `Do not ${mutation} source during quality review.`,
              evidence: 'The change is structural rather than a source simplification.',
              paths: ['src/service.js'],
              resolution: `Attempted ${mutation}.`,
            }],
          });
        },
      }), (error) => (
        error.code === 'MACHINE_DESLOP_INVALID'
        && error.details?.path === 'src/service.js'
      ));
      assert.equal(runnerCalls, 1);
    });
  }
});

test('Machine Deslop never retries transport or budget failures', async (t) => {
  for (const code of ['MACHINE_DESLOP_ROLE_FAILED', 'DIRECT_CODEX_BUDGET_EXCEEDED']) {
    await t.test(code, async () => {
      const { root, stack } = await fixture(t);
      let runnerCalls = 0;
      const failure = new Error(`simulated ${code}`);
      failure.code = code;
      failure.details = { sessionId: 'thread-failed-deslop' };
      await assert.rejects(runMachineDeslop({
        authority,
        modules: modules(),
        stack,
        workspaceRoot: root,
        runner: async () => {
          runnerCalls += 1;
          throw failure;
        },
      }), (error) => error === failure);
      assert.equal(runnerCalls, 1);
    });
  }
});

test('Machine Deslop rejects malformed quality evidence without changing source', async (t) => {
  const { root, stack } = await fixture(t);
  const before = await readFile(path.join(root, 'src/service.js'), 'utf8');
  await assert.rejects(runMachineDeslop({
    authority,
    modules: modules(),
    stack,
    workspaceRoot: root,
    runner: async () => ({
      schemaVersion: 1,
      summary: 'Claims an unsupported finding.',
      inspectedFiles: ['src/service.js'],
      changedFiles: [],
      findings: [{
        rule: 'Unsupported evidence path.',
        evidence: 'The path is outside the exact inspection set.',
        paths: ['src/neighbor.js'],
        resolution: 'No valid resolution.',
      }],
    }),
  }), { code: 'MACHINE_DESLOP_INVALID' });
  assert.equal(await readFile(path.join(root, 'src/service.js'), 'utf8'), before);
});

test('Machine Deslop bounds and sanitizes injected result text', async (t) => {
  const { root, stack } = await fixture(t);
  await assert.rejects(runMachineDeslop({
    authority,
    modules: modules(),
    stack,
    workspaceRoot: root,
    runner: async () => ({
      schemaVersion: 1,
      summary: `${'x'.repeat(4_096)}\u0000`,
      inspectedFiles: ['src/service.js'],
      changedFiles: [],
      findings: [],
    }),
  }), (error) => (
    error.code === 'MACHINE_DESLOP_INVALID'
    && /bounded safe text/u.test(error.message)
  ));
});

test('Machine Deslop binds every edit to a concrete finding', async (t) => {
  const { root, stack } = await fixture(t);
  const events = [];
  const result = await runMachineDeslop({
    authority,
    modules: modules(),
    onEvent: async (event) => events.push(event),
    stack,
    workspaceRoot: root,
    runner: async ({ workspaceRoot }) => {
      await put(workspaceRoot, 'src/service.js', 'export const value = () => 1;\n');
      return {
        schemaVersion: 1,
        summary: 'Removed an unnecessary function wrapper.',
        inspectedFiles: ['src/service.js'],
        changedFiles: ['src/service.js'],
        findings: [{
          rule: 'Remove unnecessary wrappers.',
          evidence: 'The named function only returned one constant.',
          paths: ['src/service.js'],
          resolution: 'Replaced it with the direct exported value function.',
        }],
      };
    },
  });
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.changedFiles, ['src/service.js']);
  const completed = events.find(({ code }) => code === 'MACHINE_DESLOP_COMPLETED');
  assert.equal(completed.details.status, 'completed');
  assert.equal(completed.details.beforeIdentity, result.beforeIdentity);
  assert.equal(completed.details.afterIdentity, result.afterIdentity);
  assert.deepEqual(completed.details.findings, result.findings);
  assert.equal(completed.details.findings[0].evidence, 'The named function only returned one constant.');
  assert.equal(
    await readFile(path.join(root, 'src/service.js'), 'utf8'),
    'export const value = () => 1;\n',
  );
});

test('Machine Deslop rejects every write outside its exact managed boundary', async (t) => {
  const { root, stack } = await fixture(t);
  let runnerCalls = 0;
  await assert.rejects(runMachineDeslop({
    authority,
    modules: modules(),
    stack,
    workspaceRoot: root,
    runner: async ({ workspaceRoot }) => {
      runnerCalls += 1;
      await put(workspaceRoot, 'src/neighbor.js', 'export const neighbor = false;\n');
      return withRunnerSession({
        schemaVersion: 1,
        summary: 'Changed unrelated code.',
        inspectedFiles: ['src/service.js'],
        changedFiles: [],
        findings: [],
      });
    },
  }), (error) => {
    assert.equal(error.code, 'MACHINE_DESLOP_INVALID');
    assert.equal(error.details.path, 'src/neighbor.js');
    return true;
  });
  assert.equal(runnerCalls, 1);
});

test('Machine Deslop cannot hide writes in operational authority paths', async (t) => {
  for (const mutation of [
    '.git/description',
    '.genesis/index/hidden.json',
    '.genesis/ownership/service.md.json',
    '.genesis/stack.json',
  ]) {
    await t.test(mutation, async () => {
      const { root, stack } = await fixture(t);
      const absoluteMutation = path.join(root, ...mutation.split('/'));
      const original = await readFile(absoluteMutation).catch((error) => {
        assert.equal(error.code, 'ENOENT');
        return null;
      });
      await assert.rejects(runMachineDeslop({
        authority,
        modules: modules(),
        stack,
        workspaceRoot: root,
        runner: async ({ workspaceRoot }) => {
          await put(workspaceRoot, mutation, '{}\n');
          return {
            schemaVersion: 1,
            summary: 'Attempted to hide an authority write.',
            inspectedFiles: ['src/service.js'],
            changedFiles: [],
            findings: [],
          };
        },
      }), (error) => (
        error.code === 'MACHINE_DESLOP_INVALID'
        && error.details?.path === mutation
      ));
      if (original === null) {
        await assert.rejects(readFile(absoluteMutation), { code: 'ENOENT' });
      } else {
        assert.deepEqual(await readFile(absoluteMutation), original);
      }
    });
  }
});

test('Machine Deslop rejects a top-level dependency tree without traversing it', async (t) => {
  const { root, stack } = await fixture(t);
  await assert.rejects(runMachineDeslop({
    authority,
    modules: modules(),
    stack,
    workspaceRoot: root,
    runner: async ({ workspaceRoot }) => {
      await put(workspaceRoot, 'node_modules/deep/package/index.js', 'throw new Error("hidden");\n');
      return {
        schemaVersion: 1,
        summary: 'Attempted to create a dependency tree.',
        inspectedFiles: ['src/service.js'],
        changedFiles: [],
        findings: [],
      };
    },
  }), (error) => (
    error.code === 'MACHINE_DESLOP_INVALID'
    && error.details?.path === 'node_modules'
  ));
  await assert.rejects(readFile(
    path.join(root, 'node_modules/deep/package/index.js'),
  ), { code: 'ENOENT' });
});

test('Machine Deslop refuses a pre-existing opaque dependency tree before the model runs', async (t) => {
  const { root, stack } = await fixture(t);
  await put(root, 'node_modules/deep/package/index.js', 'export const hidden = true;\n');
  let runnerCalls = 0;
  await assert.rejects(runMachineDeslop({
    authority,
    modules: modules(),
    stack,
    workspaceRoot: root,
    runner: async () => {
      runnerCalls += 1;
      throw new Error('an opaque workspace must fail before the model');
    },
  }), (error) => (
    error.code === 'MACHINE_DESLOP_INVALID'
    && error.details?.path === 'node_modules'
  ));
  assert.equal(runnerCalls, 0);
  assert.equal(
    await readFile(path.join(root, 'node_modules/deep/package/index.js'), 'utf8'),
    'export const hidden = true;\n',
  );
});

test('Machine Deslop rejects an unreported exact edit', async (t) => {
  const { root, stack } = await fixture(t);
  await assert.rejects(runMachineDeslop({
    authority,
    modules: modules(),
    stack,
    workspaceRoot: root,
    runner: async ({ workspaceRoot }) => {
      await put(workspaceRoot, 'src/service.js', 'export const value = 1;\n');
      return {
        schemaVersion: 1,
        summary: 'No changes.',
        inspectedFiles: ['src/service.js'],
        changedFiles: [],
        findings: [],
      };
    },
  }), { code: 'MACHINE_DESLOP_INVALID' });
});

test('a rejected Machine Deslop pass cannot become the baseline of its retry', async (t) => {
  const { root, stack } = await fixture(t);
  const sourcePath = path.join(root, 'src/service.js');
  const original = await readFile(sourcePath, 'utf8');
  await assert.rejects(runMachineDeslop({
    authority,
    modules: modules(),
    stack,
    workspaceRoot: root,
    runner: async ({ workspaceRoot }) => {
      await put(
        workspaceRoot,
        'src/service.js',
        'export function value() { return 2; }\n',
      );
      return {
        schemaVersion: 1,
        summary: 'Changed the source but omitted its evidence.',
        inspectedFiles: ['src/service.js'],
        changedFiles: [],
        findings: [],
      };
    },
  }), { code: 'MACHINE_DESLOP_INVALID' });
  assert.equal(await readFile(sourcePath, 'utf8'), original);

  await assert.rejects(runMachineDeslop({
    authority,
    modules: modules(),
    stack,
    workspaceRoot: root,
    runner: async ({ workspaceRoot }) => {
      await put(
        workspaceRoot,
        'src/service.js',
        'export function value() { return 3; }\n',
      );
      throw new Error('simulated transport failure');
    },
  }), /simulated transport failure/u);
  assert.equal(await readFile(sourcePath, 'utf8'), original);

  const retried = await runMachineDeslop({
    authority,
    modules: modules(),
    stack,
    workspaceRoot: root,
    runner: async ({ workspaceRoot }) => {
      assert.equal(await readFile(path.join(workspaceRoot, 'src/service.js'), 'utf8'), original);
      return {
        schemaVersion: 1,
        summary: 'The restored source is already clear.',
        inspectedFiles: ['src/service.js'],
        changedFiles: [],
        findings: [],
      };
    },
  });
  assert.equal(retried.status, 'completed');
  assert.equal(await readFile(sourcePath, 'utf8'), original);
});
