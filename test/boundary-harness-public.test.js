import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

import {
  assertHarnessEnvironmentAuthority,
  composeApplicableBoundaryHarnesses,
  parseBoundaryHarnessMechanics,
  stackNativeBoundariesFromHarnesses,
} from '../src/index/boundary-harness.js';
import { parseStackPieceSource } from '../src/index/stack-piece.js';
import { sha256 } from '../src/index/utils.js';

async function piece(id) {
  return parseStackPieceSource(
    await fs.readFile(new URL(`../stacks/pieces/${id}.md`, import.meta.url), 'utf8'),
    { expectedId: id, path: `test:${id}` },
  );
}

test('both JSKIT MySQL resource harnesses own the mysql2 migration dialect', async () => {
  const mysql = await piece('jskit-mysql');
  assert.deepEqual(mysql.boundaryHarness.map(({ kind }) => kind), ['component', 'service']);
  for (const harness of mysql.boundaryHarness) {
    assert.equal(harness.mechanics.resources.length, 1);
    const migrationEnvironment = harness.mechanics.resources[0].migrate.environment;
    assert.equal(migrationEnvironment.set.DB_CLIENT, 'mysql2');
    assert.equal(migrationEnvironment.set.DB_NAME, '{{schema}}');
    assert.equal(migrationEnvironment.inherit.includes('DB_CLIENT'), false);
  }
});

test('JSKIT primary and MySQL resource harnesses compose canonically without AI choice', async () => {
  const jskit = await piece('jskit');
  const mysql = await piece('jskit-mysql');
  const bindings = [{ invocationKinds: ['http'] }];
  const forward = composeApplicableBoundaryHarnesses({
    boundaryHarness: [...jskit.boundaryHarness, ...mysql.boundaryHarness],
  }, bindings);
  const reversed = composeApplicableBoundaryHarnesses({
    boundaryHarness: [...mysql.boundaryHarness, ...jskit.boundaryHarness].reverse(),
  }, bindings);
  assert.deepEqual(forward, reversed);
  assert.equal(forward.length, 1);
  const mechanics = parseBoundaryHarnessMechanics(forward[0].content);
  assert.equal(mechanics.adapter, 'jskit-web@1');
  assert.equal(mechanics.role, 'primary');
  assert.deepEqual(mechanics.resources.map(({ id, strategy }) => ({ id, strategy })), [{
    id: 'database',
    strategy: 'mysql-schema@1',
  }]);
  assert.equal(mechanics.resources[0].connection.callerDatabaseDisposable, false);
  assert.equal(mechanics.resources[0].schemaName, 'genesis_{{runId}}');

  const native = stackNativeBoundariesFromHarnesses(forward, sha256('stack'));
  assert.deepEqual(native.map(({ surfaceKind, identity }) => ({ surfaceKind, identity })), [{
    surfaceKind: 'http',
    identity: 'GET /api/bootstrap',
  }, {
    surfaceKind: 'http',
    identity: 'GET /api/health',
  }, {
    surfaceKind: 'http',
    identity: 'HEAD /api/bootstrap',
  }, {
    surfaceKind: 'http',
    identity: 'HEAD /api/health',
  }]);
});

test('JSKIT component and document boundaries authorize only the exact native browser fallback', async () => {
  const jskit = await piece('jskit');
  const mysql = await piece('jskit-mysql');
  const component = jskit.boundaryHarness.find(({ kind }) => kind === 'component');
  const document = jskit.boundaryHarness.find(({ kind }) => kind === 'document');
  assert.ok(component);
  assert.ok(document);
  const nativeSurfaces = [
    { kind: 'browser', identity: '/:pathMatch(.*)*' },
    { kind: 'http', identity: 'GET /api/bootstrap' },
    { kind: 'http', identity: 'GET /api/health' },
    { kind: 'http', identity: 'HEAD /api/bootstrap' },
    { kind: 'http', identity: 'HEAD /api/health' },
  ];
  for (const boundary of [component, document]) {
    assert.equal(boundary.mechanics.adapter, 'jskit-web@1');
    assert.deepEqual(boundary.mechanics.invocationKinds, ['browser']);
    assert.deepEqual(boundary.mechanics.inventory.nativeSurfaces, nativeSurfaces);
  }
  const composed = composeApplicableBoundaryHarnesses({
    boundaryHarness: [...jskit.boundaryHarness, ...mysql.boundaryHarness],
  }, [{ invocationKinds: ['browser'] }]);
  assert.equal(composed.length, 1);
  const mechanics = parseBoundaryHarnessMechanics(composed[0].content);
  assert.deepEqual(mechanics.invocationKinds, ['browser']);
  assert.deepEqual(mechanics.resources.map(({ id, strategy }) => ({ id, strategy })), [{
    id: 'database',
    strategy: 'mysql-schema@1',
  }]);
});

test('structured harnesses reject prose, secret constants, unknown tokens, and undeclared inputs', () => {
  assert.throws(
    () => parseBoundaryHarnessMechanics('- Open it in a browser.'),
    (error) => error.code === 'STACK_BOUNDARY_HARNESS_INVALID',
  );
  const source = `\`\`\`json genesis-boundary-harness
{
  "schemaVersion": 1,
  "adapter": "fixture@1",
  "role": "primary",
  "invocationKinds": ["command"],
  "lifecycle": {
    "disposable": true,
    "start": null,
    "setup": [{
      "argv": ["node", "setup.js"],
      "environment": { "inherit": ["FIXTURE_HOST"], "set": {} },
      "idempotent": true
    }],
    "reset": [],
    "cleanup": []
  },
  "resources": [],
  "inventory": { "strategy": "fixture@1", "nativeSurfaces": [] }
}
\`\`\``;
  const mechanics = parseBoundaryHarnessMechanics(source);
  assert.throws(
    () => assertHarnessEnvironmentAuthority([
      { kind: 'command', component: 'fixture', mechanics },
    ], ''),
    (error) => error.code === 'STACK_BOUNDARY_HARNESS_INVALID',
  );
  assert.throws(
    () => parseBoundaryHarnessMechanics(source.replace(
      '"set": {}',
      '"set": { "FIXTURE_PASSWORD": "copied-secret" }',
    )),
    (error) => error.code === 'STACK_BOUNDARY_HARNESS_INVALID',
  );
  assert.throws(
    () => parseBoundaryHarnessMechanics(source.replace('node", "setup.js', 'node", "{{unknown}}')),
    (error) => error.code === 'STACK_BOUNDARY_HARNESS_INVALID',
  );
});
