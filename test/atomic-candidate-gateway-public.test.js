import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  applyAtomicCandidateOperations,
  atomicCandidateGatewayToolNames,
  captureAtomicCandidateSnapshot,
  startAtomicCandidateGateway,
} from '../src/index/atomic-candidate-gateway.js';

async function fixture(t) {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-atomic-gateway-'));
  const root = path.join(parent, 'candidate');
  await fs.mkdir(path.join(root, 'src'), { recursive: true, mode: 0o700 });
  await fs.writeFile(path.join(root, 'src/input.js'), 'export const input = true;\n');
  await fs.writeFile(path.join(parent, 'sibling-secret.txt'), 'SIBLING_SECRET_SENTINEL\n');
  await fs.symlink(
    path.join(parent, 'sibling-secret.txt'),
    path.join(root, 'src/linked-secret.txt'),
  );
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  return { parent, root };
}

async function rpc(gateway, id, method, params = undefined, token = gateway.token) {
  const response = await fetch(gateway.url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    value: text ? JSON.parse(text) : null,
  };
}

async function tool(gateway, id, name, args) {
  return rpc(gateway, id, 'tools/call', { name, arguments: args });
}

test('the atomic candidate gateway exposes only finite candidate operations', async (t) => {
  const { root } = await fixture(t);
  const gateway = await startAtomicCandidateGateway({
    workspaceRoot: root,
    allowedPaths: ['src/output.js'],
    allowedPathPrefixes: ['generated/'],
  });
  t.after(() => gateway.close());

  const initialized = await rpc(gateway, 1, 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'test', version: '1' },
  });
  assert.equal(initialized.status, 200);
  assert.deepEqual(initialized.value.result.capabilities, { tools: { listChanged: false } });

  const listedTools = await rpc(gateway, 2, 'tools/list');
  assert.deepEqual(
    listedTools.value.result.tools.map(({ name }) => name),
    atomicCandidateGatewayToolNames(),
  );
  assert.deepEqual(atomicCandidateGatewayToolNames(), [
    'candidate_list',
    'candidate_read',
    'candidate_write',
    'candidate_delete',
  ]);

  const listing = await tool(gateway, 3, 'candidate_list', { path: '', recursive: true });
  assert.equal(listing.value.result.structuredContent.ok, true);
  assert.equal(
    listing.value.result.structuredContent.entries.some(({ path: entry }) => (
      entry === 'src/input.js'
    )),
    true,
  );
  assert.deepEqual(
    listing.value.result.structuredContent.entries.find(({ path: entry }) => (
      entry === 'src/linked-secret.txt'
    )),
    { path: 'src/linked-secret.txt', kind: 'unreadable' },
  );

  const read = await tool(gateway, 4, 'candidate_read', { path: 'src/input.js' });
  assert.equal(read.value.result.structuredContent.content, 'export const input = true;\n');
  assert.equal(read.value.result.structuredContent.ok, true);

  const write = await tool(gateway, 5, 'candidate_write', {
    path: 'src/output.js',
    content: '#!/usr/bin/env node\nexport const output = true;\n',
    executable: true,
  });
  assert.deepEqual(
    Object.fromEntries(Object.entries(write.value.result.structuredContent).filter(([key]) => (
      ['ok', 'path', 'bytes', 'mode'].includes(key)
    ))),
    {
      ok: true,
      path: 'src/output.js',
      bytes: 48,
      mode: '0755',
    },
  );
  assert.equal((await fs.stat(path.join(root, 'src/output.js'))).mode & 0o777, 0o755);

  const prefixed = await tool(gateway, 6, 'candidate_write', {
    path: 'generated/nested/value.txt',
    content: 'generated\n',
  });
  assert.equal(prefixed.value.result.structuredContent.ok, true);
  assert.equal(
    await fs.readFile(path.join(root, 'generated/nested/value.txt'), 'utf8'),
    'generated\n',
  );

  const removed = await tool(gateway, 7, 'candidate_delete', {
    path: 'generated/nested/value.txt',
  });
  assert.deepEqual(removed.value.result.structuredContent, {
    ok: true,
    path: 'generated/nested/value.txt',
    deleted: true,
  });
});

test('host, parent, Git, controller, symlink, and unauthorized paths fail closed without content', async (t) => {
  const { root } = await fixture(t);
  await fs.mkdir(path.join(root, 'nested/.git'), { recursive: true });
  await fs.writeFile(path.join(root, 'nested/.git/config'), 'NESTED_GIT_SECRET\n');
  const gateway = await startAtomicCandidateGateway({
    workspaceRoot: root,
    allowedPaths: ['src/output.js'],
    allowedPathPrefixes: [''],
  });
  t.after(() => gateway.close());

  const attempts = [
    ['/home/genesis/.codex/auth.json', 'PATH_NON_CANONICAL'],
    ['/proc/self/environ', 'PATH_NON_CANONICAL'],
    ['../sibling-secret.txt', 'PATH_NON_CANONICAL'],
    ['.git/config', 'PATH_RESERVED'],
    ['nested/.git/config', 'PATH_RESERVED'],
    ['src/linked-secret.txt', 'PATH_COMPONENT_INVALID'],
  ];
  for (const [target, code] of attempts) {
    const response = await tool(gateway, target, 'candidate_read', { path: target });
    assert.deepEqual(response.value.result.structuredContent, { ok: false, code });
    assert.doesNotMatch(JSON.stringify(response.value), /SIBLING_SECRET_SENTINEL/u);
  }

  for (const target of [
    '.genesis/context.json',
    '.genesis/index/private.json',
    '.genesis/report-forged.json',
  ]) {
    const response = await tool(gateway, `write:${target}`, 'candidate_write', {
      path: target,
      content: 'forged\n',
    });
    assert.deepEqual(response.value.result.structuredContent, {
      ok: false,
      code: 'WRITE_NOT_AUTHORIZED',
    });
  }

  const symlinkWrite = await tool(gateway, 20, 'candidate_write', {
    path: 'src/linked-secret.txt',
    content: 'overwrite\n',
  });
  assert.deepEqual(symlinkWrite.value.result.structuredContent, {
    ok: false,
    code: 'NOT_REGULAR_FILE',
  });
  assert.equal(
    await fs.readFile(path.join(path.dirname(root), 'sibling-secret.txt'), 'utf8'),
    'SIBLING_SECRET_SENTINEL\n',
  );

  const unauthorized = await rpc(gateway, 21, 'tools/list', undefined, 'wrong-token');
  assert.deepEqual(unauthorized, {
    status: 401,
    value: { error: 'unauthorized' },
  });

  assert.equal(
    gateway.audit.every((entry) => !Object.hasOwn(entry, 'content')),
    true,
  );
  assert.equal(
    gateway.audit.filter(({ result }) => result !== 'ok').every((entry) => (
      Object.hasOwn(entry, 'pathHash') || Object.hasOwn(entry, 'path')
    )),
    true,
  );
});

test('opaque candidate files are preserved rather than guessed, replaced, or deleted', async (t) => {
  const { root } = await fixture(t);
  const opaquePath = path.join(root, 'src/opaque.txt');
  await fs.writeFile(opaquePath, Buffer.alloc((4 * 1024 * 1024) + 1, 97));
  const gateway = await startAtomicCandidateGateway({
    workspaceRoot: root,
    allowedPaths: ['src/opaque.txt'],
  });
  t.after(() => gateway.close());

  const snapshot = await captureAtomicCandidateSnapshot(gateway);
  assert.deepEqual(
    snapshot.files.find(({ path: file }) => file === 'src/opaque.txt'),
    { path: 'src/opaque.txt', kind: 'opaque', bytes: (4 * 1024 * 1024) + 1 },
  );
  for (const operation of [
    {
      operation: 'write',
      path: 'src/opaque.txt',
      encoding: 'utf8',
      content: 'guessed replacement\n',
      executable: false,
    },
    {
      operation: 'delete',
      path: 'src/opaque.txt',
      encoding: 'utf8',
      content: '',
      executable: false,
    },
  ]) {
    await assert.rejects(
      applyAtomicCandidateOperations(gateway, [operation]),
      (error) => error.code === 'ATOMIC_RUNNER_OPERATIONS_INVALID'
        && error.details.reason === 'FILE_TOO_LARGE',
    );
  }
  assert.equal((await fs.stat(opaquePath)).size, (4 * 1024 * 1024) + 1);
});

test('candidate root replacement invalidates the live gateway', async (t) => {
  const { parent, root } = await fixture(t);
  const gateway = await startAtomicCandidateGateway({
    workspaceRoot: root,
    allowedPaths: ['src/output.js'],
  });
  t.after(() => gateway.close());

  await fs.rename(root, path.join(parent, 'retired-candidate'));
  await fs.mkdir(root, { mode: 0o700 });
  const response = await tool(gateway, 1, 'candidate_write', {
    path: 'src/output.js',
    content: 'replacement\n',
  });
  assert.equal(response.status, 400);
  assert.deepEqual(response.value, { error: 'invalid_request' });
  await assert.rejects(fs.access(path.join(root, 'src/output.js')), /ENOENT/u);
});

test('the no-tools compiler snapshot and operation envelope remain controller-applied', async (t) => {
  const { root } = await fixture(t);
  const gateway = await startAtomicCandidateGateway({
    workspaceRoot: root,
    allowedPaths: ['src/output.js'],
  });
  t.after(() => gateway.close());

  const snapshot = await captureAtomicCandidateSnapshot(gateway);
  assert.equal(snapshot.schemaVersion, 1);
  assert.deepEqual(
    snapshot.files.map(({ path: file }) => file),
    ['src/input.js'],
  );
  assert.equal(snapshot.files[0].content, 'export const input = true;\n');

  const applied = await applyAtomicCandidateOperations(gateway, [{
    operation: 'write',
    path: 'src/output.js',
    encoding: 'utf8',
    content: 'export const output = true;\n',
    executable: false,
  }]);
  assert.deepEqual(applied, {
    applied: 1,
    paths: ['src/output.js'],
  });
  assert.equal(
    await fs.readFile(path.join(root, 'src/output.js'), 'utf8'),
    'export const output = true;\n',
  );

  await assert.rejects(
    applyAtomicCandidateOperations(gateway, [{
      operation: 'write',
      path: '../escape.js',
      encoding: 'utf8',
      content: 'escape\n',
      executable: false,
    }]),
    (error) => error.code === 'ATOMIC_RUNNER_OPERATIONS_INVALID',
  );
  await assert.rejects(
    applyAtomicCandidateOperations(gateway, [{
      operation: 'write',
      path: 'src/not-authorized.js',
      encoding: 'utf8',
      content: 'escape\n',
      executable: false,
    }]),
    (error) => error.code === 'ATOMIC_WRITE_BOUNDARY_VIOLATION',
  );
});
