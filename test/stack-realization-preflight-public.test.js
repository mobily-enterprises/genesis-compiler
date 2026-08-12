import assert from 'node:assert/strict';
import test from 'node:test';

import { preflightRealizationStack } from '../src/index/stack-realization-preflight.js';

function mysqlResource(connection = {}) {
  return {
    stack: {
      realizationResources: [{
        component: 'custom-persistence',
        harnessKind: 'service',
        resource: {
          id: 'primary-store',
          strategy: 'mysql-schema@1',
          connection: {
            hostEnvironment: 'APP_SQL_HOST',
            portEnvironment: 'APP_SQL_PORT',
            databaseEnvironment: 'APP_SQL_DATABASE',
            userEnvironment: 'APP_SQL_USER',
            passwordEnvironment: 'APP_SQL_SECRET',
            ...connection,
          },
        },
      }],
    },
  };
}

test('stack-declared environment names block before a resource probe without DB-name assumptions', async () => {
  let calls = 0;
  const result = await preflightRealizationStack({
    input: mysqlResource(),
    projectRoot: '/project',
    environment: {
      APP_SQL_HOST: '127.0.0.1',
      APP_SQL_PORT: '3306',
      APP_SQL_DATABASE: '$APP_SQL_DATABASE',
    },
    processRunner: async () => { calls += 1; },
  });
  assert.equal(calls, 0);
  assert.equal(result.code, 'REALIZATION_STACK_PREFLIGHT_BLOCKED');
  assert.deepEqual(result.details.missing, [
    'APP_SQL_DATABASE',
    'APP_SQL_USER',
    'APP_SQL_SECRET',
  ]);
  assert.doesNotMatch(JSON.stringify(result), /DB_HOST|DB_PORT|DB_NAME|DB_USER|DB_PASSWORD/u);
});

test('mysql-schema preflight maps only its Stack declaration into a read-only connectivity probe', async () => {
  const calls = [];
  const environment = {
    APP_SQL_HOST: 'db.internal',
    APP_SQL_PORT: '3307',
    APP_SQL_DATABASE: 'disposable_notes',
    APP_SQL_USER: 'notes_builder',
    APP_SQL_SECRET: 'not-logged',
    UNRELATED: 'preserved',
  };
  const result = await preflightRealizationStack({
    input: mysqlResource(),
    projectRoot: '/project',
    environment,
    processRunner: async (...args) => { calls.push(args); },
  });
  assert.equal(result, null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'mariadb');
  assert.deepEqual(calls[0][1], [
    '--protocol=TCP',
    '--host=db.internal',
    '--port=3307',
    '--user=notes_builder',
    '--database=disposable_notes',
    '--batch',
    '--silent',
    '--execute=SELECT 1',
  ]);
  assert.equal(calls[0][2].cwd, '/project');
  assert.equal(calls[0][2].env.MYSQL_PWD, 'not-logged');
  assert.equal(calls[0][2].env.UNRELATED, 'preserved');
});

test('an unregistered Stack resource strategy blocks generically instead of guessing', async () => {
  const input = mysqlResource();
  input.stack.realizationResources[0].resource.strategy = 'another-store@1';
  const result = await preflightRealizationStack({
    input,
    projectRoot: '/project',
    environment: {},
    processRunner: async () => assert.fail('unknown strategy must not run a process'),
  });
  assert.equal(result.code, 'REALIZATION_STACK_PREFLIGHT_BLOCKED');
  assert.equal(result.details.strategy, 'another-store@1');
});
