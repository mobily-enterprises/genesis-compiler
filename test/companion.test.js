import assert from 'node:assert/strict';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  checkCompanion,
  realizeCompanion,
  refreshCompanionProgram,
} from '../src/index/companion.js';
import { attachSession, roleResult, testProject } from './helpers.js';

const programSource = `# Notes API

Source: \`src/notes.js\`
Subsystem: \`src\`

Stores notes.

## Public contract

\`listNotes()\` returns the current notes.
`;

async function writeProgram(root) {
  const file = path.join(root, 'genesis/program/src/notes.js.md');
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, programSource);
}

test('realize edits the local tree, deslops, verifies, refreshes Program, and records currentness', async (t) => {
  const root = await testProject(t, {
    files: {
      'src/notes.js': 'export function listNotes() { return []; }\n',
      'verify.js': 'process.exit(0);\n',
    },
    commands: ['- Verify `focused`: `node` `verify.js`'],
  });
  const calls = [];
  const runner = async (request) => {
    calls.push(request);
    assert.equal(request.workspaceRoot, root);
    assert.equal(typeof request.outputSchema, 'object');
    assert.equal(Object.hasOwn(request, 'outputSchemaPath'), false);
    if (request.phase === 'build') {
      await writeFile(path.join(root, 'src/notes.js'), 'export function listNotes() { return ["built"]; }\n');
    } else if (request.phase === 'deslop') {
      const source = await readFile(path.join(root, 'src/notes.js'), 'utf8');
      assert.match(source, /built/u);
    } else if (request.phase === 'program') {
      await writeProgram(root);
    }
    return attachSession(roleResult(request.phase), `thread-${request.phase}`);
  };

  const result = await realizeCompanion({ projectRoot: root, runner });
  assert.equal(result.status, 'completed');
  assert.deepEqual(calls.map(({ phase }) => phase), ['build', 'deslop', 'program']);
  assert.match(calls[0].prompt, /SELECTED STACK KNOWLEDGE/u);
  assert.match(calls[1].prompt, /SELECTED STACK DESLOP GUIDANCE/u);
  assert.equal(calls[1].prompt.includes('SELECTED STACK KNOWLEDGE'), false);
  assert.equal(calls[2].prompt.includes('SELECTED STACK KNOWLEDGE'), false);
  assert.deepEqual(result.subsystems, ['src']);
  assert.equal((await checkCompanion({ projectRoot: root })).program, 'current');
  await assert.rejects(access(path.join(root, '.genesis/run.json')));
  const state = JSON.parse(await readFile(path.join(root, '.genesis/companion.json'), 'utf8'));
  assert.deepEqual(state.verification, [{ label: 'focused', argv: ['node', 'verify.js'] }]);
  assert.equal(typeof state.program, 'string');
  assert.deepEqual(Object.keys(state).sort(), ['codebase', 'inputs', 'program', 'schemaVersion', 'verification']);
});

test('a failed phase preserves local work and resumes its exact thread', async (t) => {
  const root = await testProject(t, { files: { 'src/notes.js': 'export const notes = [];\n' } });
  let attempt = 0;
  const seen = [];
  const runner = async (request) => {
    seen.push({ phase: request.phase, sessionId: request.sessionId });
    if (request.phase === 'build' && attempt++ === 0) {
      await writeFile(path.join(root, 'src/notes.js'), 'export const notes = ["preserved"];\n');
      const error = new Error('network stopped');
      error.details = { sessionId: 'thread-build' };
      throw error;
    }
    if (request.phase === 'program') await writeProgram(root);
    return attachSession(roleResult(), `thread-${request.phase}`);
  };

  const failed = await realizeCompanion({ projectRoot: root, runner });
  assert.equal(failed.status, 'blocked');
  assert.equal(await readFile(path.join(root, 'src/notes.js'), 'utf8'), 'export const notes = ["preserved"];\n');
  const saved = JSON.parse(await readFile(path.join(root, '.genesis/run.json'), 'utf8'));
  assert.equal(saved.phase, 'build');
  assert.equal(saved.status, 'failed');
  assert.equal(saved.sessions.build, 'thread-build');
  assert.equal(saved.workspaceRoot, root);
  assert.match(saved.diagnostic, /network stopped/u);

  const completed = await realizeCompanion({ projectRoot: root, runner });
  assert.equal(completed.status, 'completed');
  assert.deepEqual(seen.slice(0, 2), [
    { phase: 'build', sessionId: null },
    { phase: 'build', sessionId: 'thread-build' },
  ]);
});

test('unavailable saved thread falls back once in the same local tree', async (t) => {
  const root = await testProject(t, { files: { 'src/notes.js': 'export const notes = [];\n' } });
  let first = true;
  const firstRunner = async (request) => {
    if (first) {
      first = false;
      const error = new Error('interrupted');
      error.details = { sessionId: 'thread-old' };
      throw error;
    }
    return roleResult();
  };
  assert.equal((await realizeCompanion({ projectRoot: root, runner: firstRunner })).status, 'blocked');

  const sessions = [];
  const runner = async (request) => {
    sessions.push(request.sessionId);
    if (request.sessionId === 'thread-old') {
      const error = new Error('missing');
      error.code = 'CODEX_APP_SERVER_SESSION_RESUME_FAILED';
      throw error;
    }
    if (request.phase === 'program') await writeProgram(root);
    return attachSession(roleResult(), `thread-${request.phase}`);
  };
  assert.equal((await realizeCompanion({ projectRoot: root, runner })).status, 'completed');
  assert.deepEqual(sessions.slice(0, 2), ['thread-old', null]);
});

test('changed Blueprint restarts build with fresh sessions while preserving the tree', async (t) => {
  const root = await testProject(t, { files: { 'src/notes.js': 'export const notes = [];\n' } });
  const failing = async () => {
    const error = new Error('pause');
    error.details = { sessionId: 'thread-old' };
    throw error;
  };
  await realizeCompanion({ projectRoot: root, runner: failing });
  await writeFile(path.join(root, 'genesis/blueprint.md'), '# Blueprint\n\nChanged intent.\n');
  const sessions = [];
  const runner = async (request) => {
    sessions.push(request.sessionId);
    if (request.phase === 'program') await writeProgram(root);
    return attachSession(roleResult(), `thread-${request.phase}`);
  };
  assert.equal((await realizeCompanion({ projectRoot: root, runner })).status, 'completed');
  assert.equal(sessions[0], null);
});

test('abort clears only saved continuation state', async (t) => {
  const root = await testProject(t, { files: { 'src/notes.js': 'keep me\n' } });
  await mkdir(path.join(root, '.genesis'), { recursive: true });
  await writeFile(path.join(root, '.genesis/run.json'), '{"schemaVersion":1}\n');
  const result = await realizeCompanion({ abort: true, projectRoot: root });
  assert.equal(result.status, 'aborted');
  assert.equal(await readFile(path.join(root, 'src/notes.js'), 'utf8'), 'keep me\n');
  await assert.rejects(access(path.join(root, '.genesis/run.json')));
});

test('program refresh maps meaningful files to source-directory subsystems', async (t) => {
  const root = await testProject(t, { files: { 'src/notes.js': 'export const notes = [];\n' } });
  const result = await refreshCompanionProgram({
    projectRoot: root,
    runner: async (request) => {
      assert.equal(request.phase, 'program');
      await writeProgram(root);
      return attachSession(roleResult(), 'thread-program');
    },
  });
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.programFiles, ['genesis/program/src/notes.js.md']);
  assert.deepEqual(result.subsystems, ['src']);
});

test('phase write boundaries report but do not erase local files', async (t) => {
  const root = await testProject(t, { files: { 'src/notes.js': 'before\n' } });
  const result = await realizeCompanion({
    projectRoot: root,
    runner: async (request) => {
      if (request.phase === 'build') {
        await writeFile(path.join(root, 'genesis/blueprint.md'), '# Blueprint\n\nmodel edit\n');
      }
      return roleResult();
    },
  });
  assert.equal(result.status, 'blocked');
  assert.equal(result.diagnostics[0].code, 'COMPANION_PHASE_WRITE_BOUNDARY_VIOLATED');
  assert.match(await readFile(path.join(root, 'genesis/blueprint.md'), 'utf8'), /model edit/u);
});

test('a failed build without file events still gives Deslop the real changed files', async (t) => {
  const root = await testProject(t, { files: { 'src/notes.js': 'before\n' } });
  let attempt = 0;
  const seen = [];
  const runner = async (request) => {
    if (request.phase === 'build' && attempt++ === 0) {
      await writeFile(path.join(root, 'src/notes.js'), 'changed before disconnect\n');
      throw new Error('connection lost before file events');
    }
    if (request.phase === 'deslop') seen.push(request.prompt);
    if (request.phase === 'program') await writeProgram(root);
    return attachSession(roleResult(), `thread-${request.phase}`);
  };
  assert.equal((await realizeCompanion({ projectRoot: root, runner })).status, 'blocked');
  assert.equal((await realizeCompanion({ projectRoot: root, runner })).status, 'completed');
  assert.match(seen[0], /src\/notes\.js/u);
});

test('standalone Program refresh cannot replace a saved realization phase', async (t) => {
  const root = await testProject(t, { files: { 'src/notes.js': 'before\n' } });
  assert.equal((await realizeCompanion({
    projectRoot: root,
    runner: async () => { throw new Error('resume this build'); },
  })).status, 'blocked');

  let called = false;
  const result = await refreshCompanionProgram({
    projectRoot: root,
    runner: async () => { called = true; return roleResult(); },
  });
  assert.equal(result.status, 'blocked');
  assert.equal(result.diagnostics[0].code, 'COMPANION_RUN_PHASE_CONFLICT');
  assert.equal(called, false);
  const saved = JSON.parse(await readFile(path.join(root, '.genesis/run.json'), 'utf8'));
  assert.equal(saved.phase, 'build');
  assert.match(saved.diagnostic, /resume this build/u);
});

test('one project workflow runs at a time', async (t) => {
  const root = await testProject(t, { files: { 'src/notes.js': 'before\n' } });
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const running = realizeCompanion({
    projectRoot: root,
    runner: async () => {
      entered.resolve();
      await release.promise;
      throw new Error('stop after lock test');
    },
  });
  await entered.promise;
  await assert.rejects(
    refreshCompanionProgram({ projectRoot: root, runner: async () => roleResult() }),
    (error) => error.code === 'COMPANION_RUN_ACTIVE',
  );
  release.resolve();
  assert.equal((await running).status, 'blocked');
});

test('failed verification returns to the build thread for repair', async (t) => {
  const root = await testProject(t, {
    files: {
      'src/notes.js': 'export const notes = [];\n',
      'verify.js': 'process.exit(1);\n',
    },
    commands: ['- Verify `focused`: `node` `verify.js`'],
  });
  const sessions = [];
  const runner = async (request) => {
    sessions.push({ phase: request.phase, sessionId: request.sessionId });
    if (request.phase === 'build' && request.sessionId === 'thread-build') {
      await writeFile(path.join(root, 'verify.js'), 'process.exit(0);\n');
    }
    if (request.phase === 'program') await writeProgram(root);
    return attachSession(roleResult(), `thread-${request.phase}`);
  };

  const failed = await realizeCompanion({ projectRoot: root, runner });
  assert.equal(failed.status, 'blocked');
  assert.equal(failed.diagnostics[0].code, 'COMPANION_VERIFY_FAILED');
  const saved = JSON.parse(await readFile(path.join(root, '.genesis/run.json'), 'utf8'));
  assert.equal(saved.phase, 'build');
  assert.match(saved.diagnostic, /node exited unsuccessfully/u);

  assert.equal((await realizeCompanion({ projectRoot: root, runner })).status, 'completed');
  assert.deepEqual(sessions.filter(({ phase }) => phase === 'build'), [
    { phase: 'build', sessionId: null },
    { phase: 'build', sessionId: 'thread-build' },
  ]);
});

test('a failed Program refresh warns without rejecting verified implementation', async (t) => {
  const root = await testProject(t, {
    files: {
      'src/notes.js': 'export const notes = [];\n',
      'verify.js': 'process.exit(0);\n',
    },
    commands: ['- Verify `focused`: `node` `verify.js`'],
  });
  const calls = [];
  const runner = async (request) => {
    calls.push({ phase: request.phase, sessionId: request.sessionId });
    if (request.phase === 'build') {
      await writeFile(path.join(root, 'src/notes.js'), 'export const notes = ["verified"];\n');
    }
    if (request.phase === 'program' && request.sessionId === null) {
      const error = new Error('Program explanation unavailable');
      error.details = { sessionId: 'thread-program' };
      throw error;
    }
    if (request.phase === 'program') await writeProgram(root);
    return attachSession(roleResult(), `thread-${request.phase}`);
  };

  const warned = await realizeCompanion({ projectRoot: root, runner });
  assert.equal(warned.status, 'completed-with-warning');
  assert.equal(warned.phase, 'program');
  assert.deepEqual(warned.verification, [{ label: 'focused', argv: ['node', 'verify.js'] }]);
  assert.match(warned.summary, /implementation was not rejected|Code changes/u);
  const saved = JSON.parse(await readFile(path.join(root, '.genesis/run.json'), 'utf8'));
  assert.equal(saved.phase, 'program');
  assert.equal(saved.status, 'failed');
  assert.equal(saved.sessions.program, 'thread-program');

  const completed = await realizeCompanion({ projectRoot: root, runner });
  assert.equal(completed.status, 'completed');
  assert.deepEqual(calls.filter(({ phase }) => phase === 'program'), [
    { phase: 'program', sessionId: null },
    { phase: 'program', sessionId: 'thread-program' },
  ]);
});

test('standalone Program failure is a resumable warning', async (t) => {
  const root = await testProject(t, { files: { 'src/notes.js': 'export const notes = [];\n' } });
  const result = await refreshCompanionProgram({
    projectRoot: root,
    runner: async () => {
      const error = new Error('Program model disconnected');
      error.details = { sessionId: 'thread-program' };
      throw error;
    },
  });
  assert.equal(result.status, 'completed-with-warning');
  const saved = JSON.parse(await readFile(path.join(root, '.genesis/run.json'), 'utf8'));
  assert.equal(saved.phase, 'program');
  assert.equal(saved.sessions.program, 'thread-program');
});

test('Program changing implementation remains blocked because verification is invalidated', async (t) => {
  const root = await testProject(t, { files: { 'src/notes.js': 'before\n' } });
  const result = await refreshCompanionProgram({
    projectRoot: root,
    runner: async () => {
      await writeFile(path.join(root, 'src/notes.js'), 'changed by Program phase\n');
      return attachSession(roleResult(), 'thread-program');
    },
  });
  assert.equal(result.status, 'blocked');
  assert.equal(result.diagnostics[0].code, 'COMPANION_PHASE_WRITE_BOUNDARY_VIOLATED');
});
