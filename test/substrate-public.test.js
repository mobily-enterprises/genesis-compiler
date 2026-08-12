import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  assertSubstrateInventoryProjectState,
  buildSubstrateManifest,
  normalizeSubstrateInventory,
  parseSubstrateManifest,
} from '../src/index/substrate.js';
import {
  createSubstrateStrategyRegistry,
} from '../src/index/substrate-strategies.js';
import { sha256 } from '../src/index/utils.js';

test('substrate authority is exact, versioned, and backed by Git-visible file identity', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-substrate-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'src'), { recursive: true });
  const source = '{"routes":["book"]}\n';
  await writeFile(path.join(root, 'src/router.json'), source);
  const inventory = normalizeSubstrateInventory({
    strategy: 'test-substrate@1',
    complete: true,
    files: [{
      path: 'src/router.json',
      kind: 'container',
      contentHash: sha256(source),
      records: [{ id: 'route:book', hash: sha256('book') }],
      remainderHash: sha256('router@1'),
    }],
  });

  assert.deepEqual(parseSubstrateManifest(buildSubstrateManifest(inventory)), {
    schemaVersion: 1,
    strategy: 'test-substrate@1',
    files: [{ path: 'src/router.json', kind: 'container' }],
  });
  await assert.rejects(
    assertSubstrateInventoryProjectState({ inventory, projectFiles: [], projectRoot: root }),
    (error) => error.code === 'SUBSTRATE_INVENTORY_NOT_GIT_VISIBLE'
      && error.details.path === 'src/router.json',
  );
  await assert.rejects(
    assertSubstrateInventoryProjectState({
      inventory,
      projectFiles: [{
        path: 'src/router.json',
        contentHash: sha256('stale'),
        mode: 0o100644,
      }],
      projectRoot: root,
    }),
    (error) => error.code === 'SUBSTRATE_INVENTORY_NOT_GIT_VISIBLE',
  );
  await assert.doesNotReject(assertSubstrateInventoryProjectState({
    inventory,
    projectFiles: [{
      path: 'src/router.json',
      contentHash: sha256(source),
      mode: 0o100644,
    }],
    projectRoot: root,
  }));
});

test('substrate strategy registries reject duplicates and unavailable identities', () => {
  const strategy = {
    id: 'test-substrate@1',
    inspect() {},
    validateTransition() {},
  };
  assert.throws(
    () => createSubstrateStrategyRegistry([strategy, strategy]),
    (error) => error.code === 'SUBSTRATE_STRATEGY_INVALID',
  );
  const registry = createSubstrateStrategyRegistry([strategy]);
  assert.equal(registry.resolve('test-substrate@1').id, 'test-substrate@1');
  assert.deepEqual(registry.resolve('test-substrate@1').editableSharedKinds, []);
  assert.throws(
    () => registry.resolve('missing-substrate@1'),
    (error) => error.code === 'SUBSTRATE_STRATEGY_UNAVAILABLE',
  );
  assert.throws(
    () => createSubstrateStrategyRegistry([{
      ...strategy,
      editableSharedKinds: ['ledger'],
    }]),
    (error) => error.code === 'SUBSTRATE_STRATEGY_INVALID'
      && /only the container kind/u.test(error.message),
  );
});
