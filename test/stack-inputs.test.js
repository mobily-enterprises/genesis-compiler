import assert from 'node:assert/strict';
import test from 'node:test';
import {
  composeStackEnvironmentDefaults,
  parseStackEnvironmentDefaultLines,
  withStackEnvironmentDefaults,
} from '../src/index/stack-environment-defaults.js';
import { missingStackResources, stackResourceInputs } from '../src/index/stack-preflight.js';

// The Stack's resource inputs and Environment defaults as plain values: no project, process or file.
const resource = {
  id: 'database',
  environmentAlternatives: [
    { bindings: { host: 'DB_HOST', password: 'DB_PASSWORD' }, allowEmpty: ['password'] },
    { bindings: { url: 'DATABASE_URL' }, allowEmpty: [] },
  ],
};
const project = [{ component: 'project', resource }];

test('an unexpanded placeholder or a blank value is a missing input, and only an allowed binding may be empty', () => {
  const missing = (environment) => missingStackResources({ environment, resources: project }).map(({ details }) => details.missing);
  assert.deepEqual(missing({ DB_HOST: 'localhost', DB_PASSWORD: '' }), []);
  assert.deepEqual(missing({ DATABASE_URL: 'mysql://example.invalid/app' }), []);
  // A shell that never set the name passes `$NAME` or `${NAME}` through as its text.
  for (const host of ['$DB_HOST', '${DB_HOST}', '  ${DB_HOST}  ', '   ', '']) {
    assert.deepEqual(missing({ DB_HOST: host, DB_PASSWORD: 'secret' }), [[['DB_HOST'], ['DATABASE_URL']]], JSON.stringify(host));
  }
  for (const url of ['$DATABASE_URL', '${DATABASE_URL}', '']) {
    assert.deepEqual(missing({ DATABASE_URL: url }), [[['DB_HOST', 'DB_PASSWORD'], ['DATABASE_URL']]], JSON.stringify(url));
  }
  // Only a string is a value, and only the environment's own.
  assert.deepEqual(missing({ DB_HOST: 5, DB_PASSWORD: 'secret' }), [[['DB_HOST'], ['DATABASE_URL']]]);
  assert.deepEqual(missing(Object.create({ DATABASE_URL: 'mysql://example.invalid/app' })), [[['DB_HOST', 'DB_PASSWORD'], ['DATABASE_URL']]]);
  // Another binding's `$NAME` is a value of its own, never this binding's placeholder.
  assert.deepEqual(missing({ DB_HOST: '$OTHER_HOST', DB_PASSWORD: 'secret' }), []);
});

test('a missing input names what is still absent, and the component that needs it', () => {
  const [partial] = missingStackResources({ environment: { DB_HOST: 'localhost' }, resources: project });
  assert.equal(partial.code, 'STACK_RESOURCE_MISSING');
  assert.equal(partial.message, "The project's `database` resource needs DB_HOST + DB_PASSWORD (missing DB_PASSWORD) OR DATABASE_URL.");
  assert.deepEqual(partial.details, {
    component: 'project', resource: 'database', alternatives: ['DB_HOST + DB_PASSWORD', 'DATABASE_URL'], missing: [['DB_PASSWORD'], ['DATABASE_URL']],
  });
  const [component] = missingStackResources({ environment: {}, resources: [{ component: 'mysql', resource }] });
  assert.equal(component.message, 'Stack component mysql requires database: DB_HOST + DB_PASSWORD OR DATABASE_URL.');
  assert.equal(component.details.component, 'mysql');
  for (const input of [{}, { environment: null, resources: [] }, { environment: {}, resources: {} }]) {
    assert.throws(() => missingStackResources(input), TypeError);
  }
});

test('resource inputs are unknown without the commands\' Env, and read the Stack\'s defaults beneath it', () => {
  const stack = { resources: project, environmentDefaults: [{ name: 'DB_PASSWORD', value: '' }, { name: 'DB_HOST', value: 'localhost' }] };
  assert.deepEqual(stackResourceInputs({ stack }), { status: 'unknown', missing: [] });
  assert.deepEqual(stackResourceInputs({ stack: { resources: [], environmentDefaults: [] } }), { status: 'present', missing: [] });
  assert.deepEqual(stackResourceInputs({ environment: {}, stack }), { status: 'present', missing: [] });
  // The Env's own value wins over the default, even when it is the missing one.
  const blank = stackResourceInputs({ environment: { DB_HOST: '${DB_HOST}' }, stack });
  assert.equal(blank.status, 'missing');
  assert.deepEqual(blank.missing.map(({ details }) => details.missing), [[['DB_HOST'], ['DATABASE_URL']]]);
});

test('Environment defaults read Nothing as none, and compose agreeing components into one sorted entry each', () => {
  assert.deepEqual(parseStackEnvironmentDefaultLines(undefined), []);
  assert.deepEqual(parseStackEnvironmentDefaultLines(['', '- Nothing.', '  ']), []);
  assert.deepEqual(parseStackEnvironmentDefaultLines(['', '  - Default `B_NAME`: `b value`  ', '- Default `A_NAME`: `a`']), [
    { name: 'B_NAME', value: 'b value' }, { name: 'A_NAME', value: 'a' },
  ]);
  assert.throws(() => parseStackEnvironmentDefaultLines(['', '  ']), (error) => error.code === 'STACK_ENVIRONMENT_DEFAULTS_INVALID'
    && error.message === '## Environment defaults needs at least one Default entry.');
  assert.throws(
    () => parseStackEnvironmentDefaultLines(['- Default `A`: `a`', '- Nothing.'], { path: 'genesis/stack.md' }),
    (error) => error.code === 'STACK_ENVIRONMENT_DEFAULTS_INVALID'
      && error.details.path === 'genesis/stack.md' && error.details.line === 2 && error.details.observed === '- Nothing.',
  );
  assert.deepEqual(composeStackEnvironmentDefaults([
    { id: 'mysql', environmentDefaults: [{ name: 'DB_PORT', value: '3306' }, { name: 'DB_CLIENT', value: 'mysql2' }] },
    { id: 'jskit-mysql', environmentDefaults: [{ name: 'DB_CLIENT', value: 'mysql2' }] },
    { id: 'nodejs', environmentDefaults: [] },
  ]), [
    { name: 'DB_CLIENT', value: 'mysql2', sources: ['component:mysql', 'component:jskit-mysql'] },
    { name: 'DB_PORT', value: '3306', sources: ['component:mysql'] },
  ]);
  assert.throws(() => composeStackEnvironmentDefaults([
    { id: 'mysql', environmentDefaults: [{ name: 'DB_CLIENT', value: 'mysql2' }] },
    { id: 'postgresql', environmentDefaults: [{ name: 'DB_CLIENT', value: 'pg' }] },
  ]), (error) => error.message === 'Stack components declare incompatible defaults for DB_CLIENT.'
    && error.details.path === 'component:postgresql' && JSON.stringify(error.details.sources) === '["component:mysql","component:postgresql"]');
  for (const environment of [null, [], 'DB_CLIENT=pg']) {
    assert.throws(() => withStackEnvironmentDefaults(environment, []), TypeError);
  }
});
