import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  installedAssetNames,
  installedAssetUrl,
} from '../src/index/assets.js';
import { buildCodexResponseFormatSchema } from '../src/index/runner.js';

const assetUrls = Object.fromEntries(
  installedAssetNames().map((name) => [name, installedAssetUrl(name)]),
);

// These are the only schemas selected as Codex --output-schema values by the
// Blueprint -> Program -> Machine lifecycle. Synchronization and
// conversion retain their independent contracts, but realization itself is one
// builder role rather than the retired multi-role pipeline.
const AI_FACING_SCHEMAS = Object.freeze([
  ['AUTHOR_PROGRAM', 'programProposalSchema'],
  ['RECONCILE_BLUEPRINT_FROM_PROGRAM', 'blueprintProposalSchema'],
  ['REALIZE_PROJECT', 'realizationProposalSchema'],
]);

const REMOVED_RESPONSE_KEYWORDS = new Set([
  '$schema',
  '$id',
  '$comment',
  'title',
  'oneOf',
  'allOf',
  'if',
  'then',
  'else',
  'not',
  'default',
  'examples',
  'format',
  'maxItems',
  'maxLength',
  'maximum',
  'minItems',
  'minLength',
  'minimum',
  'multipleOf',
  'pattern',
  'uniqueItems',
]);

test('the simplified Blueprint, Program, and realization assets are registered exactly once', () => {
  for (const [asset, suffix] of [
    ['blueprintReconciler', '/prompts/blueprint-reconciler.txt'],
    ['blueprintProposalSchema', '/schemas/blueprint-proposal.schema.json'],
    ['programAuthor', '/prompts/program-author.txt'],
    ['programProposalSchema', '/schemas/program-proposal.schema.json'],
    ['realizationBuilder', '/prompts/realization-builder.txt'],
    ['realizationProposalSchema', '/schemas/realization-proposal.schema.json'],
  ]) {
    assert.ok(assetUrls[asset] instanceof URL, asset);
    assert.equal(assetUrls[asset].pathname.endsWith(suffix), true, asset);
    assert.equal(
      Object.values(assetUrls).filter((value) => value.href === assetUrls[asset].href).length,
      1,
      `${asset} is registered more than once`,
    );
  }
  for (const retired of [
    'realizationBindingPlanner',
    'realizationBindingPlanSchema',
    'substrateConstructor',
    'substrateConstructorReportSchema',
    'substrateInventory',
    'substrateInventorySchema',
    'nativeSubstrateProvenanceSchema',
  ]) assert.equal(Object.hasOwn(assetUrls, retired), false, retired);
});

function auditResponseSchema(node, location, observations) {
  if (Array.isArray(node)) {
    node.forEach((entry, index) => {
      auditResponseSchema(entry, `${location}[${index}]`, observations);
    });
    return;
  }
  if (node === null || typeof node !== 'object') return;

  for (const keyword of REMOVED_RESPONSE_KEYWORDS) {
    assert.equal(
      Object.hasOwn(node, keyword),
      false,
      `${location} retained unsupported response keyword ${keyword}`,
    );
  }
  if (Object.hasOwn(node, 'const') || Object.hasOwn(node, 'enum')) {
    assert.equal(
      Object.hasOwn(node, 'type'),
      true,
      `${location} has const/enum without an explicit response type`,
    );
  }
  if (node.type === 'object' && node.properties) {
    const properties = Object.keys(node.properties).sort();
    const required = [...(node.required || [])].sort();
    assert.deepEqual(required, properties, `${location} exposes an optional model property`);
    assert.equal(node.additionalProperties, false, `${location} permits an invented property`);
  }
  if (
    node.type === 'object'
    && !node.properties
    && node.additionalProperties
    && typeof node.additionalProperties === 'object'
  ) {
    observations.schemaValuedAdditionalProperties.push(location);
  }
  if (typeof node.$ref === 'string') {
    assert.match(node.$ref, /^#\//u, `${location} uses a nonlocal response-schema reference`);
  }
  for (const [key, value] of Object.entries(node)) {
    auditResponseSchema(value, `${location}.${key}`, observations);
  }
}

test('Blueprint, Program, and realization each expose one Codex result schema', async () => {
  assert.equal(AI_FACING_SCHEMAS.length, 3);
  assert.equal(new Set(AI_FACING_SCHEMAS.map(([, asset]) => asset)).size, 3);

  const projectedByMode = new Map();
  const observations = { schemaValuedAdditionalProperties: [] };
  for (const [mode, asset] of AI_FACING_SCHEMAS) {
    assert.ok(assetUrls[asset] instanceof URL, `${mode} lacks installed schema asset ${asset}`);
    const strictSource = await readFile(assetUrls[asset]);
    const projected = buildCodexResponseFormatSchema(strictSource, `${mode} result schema`);
    assert.equal(projected.type, 'object', `${mode} result root is not an object`);
    if (mode === 'REALIZE_PROJECT') {
      assert.equal(projected.anyOf.length, 2, 'REALIZE_PROJECT lacks ready/blocked alternatives');
      assert.deepEqual(
        projected.anyOf.map((entry) => entry.properties.status?.const || 'ready'),
        ['ready', 'blocked'],
      );
    } else {
      assert.equal(Object.hasOwn(projected, 'anyOf'), false, `${mode} uses a root anyOf`);
    }
    auditResponseSchema(projected, mode, observations);
    projectedByMode.set(mode, projected);
  }

  assert.deepEqual(observations.schemaValuedAdditionalProperties, []);
});

test('unsupported result schemas fail locally with the stable schema diagnostic', () => {
  assert.throws(
    () => buildCodexResponseFormatSchema('{', 'Broken role result schema'),
    (error) => (
      error.code === 'CODEX_RESULT_SCHEMA_UNSUPPORTED'
      && error.message === 'Broken role result schema is not valid JSON.'
    ),
  );
  assert.throws(
    () => buildCodexResponseFormatSchema({
      type: 'object',
      additionalProperties: false,
      required: [],
      properties: { optional: { type: 'string' } },
    }),
    (error) => (
      error.code === 'CODEX_RESULT_SCHEMA_UNSUPPORTED'
      && error.details.properties[0] === 'optional'
    ),
  );
});

test('a discriminator-exclusive oneOf becomes an idempotent installed response anyOf', () => {
  const strict = {
    type: 'object',
    additionalProperties: false,
    required: ['operations'],
    properties: {
      operations: {
        type: 'array',
        maxItems: 3,
        items: {
          oneOf: ['write', 'delete', 'replace'].map((operation) => ({
            type: 'object',
            additionalProperties: false,
            required: ['operation', 'path'],
            properties: {
              operation: { const: operation },
              path: { type: 'string', minLength: 1 },
            },
          })),
        },
      },
    },
  };
  const frozenInput = structuredClone(strict);
  const projected = buildCodexResponseFormatSchema(strict, 'Atomic runner result schema');
  assert.deepEqual(strict, frozenInput);
  assert.equal(Object.hasOwn(projected.properties.operations, 'maxItems'), false);
  assert.equal(Object.hasOwn(projected.properties.operations.items, 'oneOf'), false);
  assert.deepEqual(
    projected.properties.operations.items.anyOf.map((operation) => (
      operation.properties.operation.const
    )),
    ['write', 'delete', 'replace'],
  );
  assert.equal(
    projected.properties.operations.items.anyOf.every((operation) => (
      operation.properties.operation.type === 'string'
      && operation.additionalProperties === false
    )),
    true,
  );
  assert.deepEqual(
    buildCodexResponseFormatSchema(projected, 'Projected atomic runner result schema'),
    projected,
  );
});

test('response projection fails closed for overlapping or unsupported composition', () => {
  const variant = (kind) => ({
    type: 'object',
    additionalProperties: false,
    required: ['kind'],
    properties: { kind: { type: 'string', const: kind } },
  });
  assert.throws(
    () => buildCodexResponseFormatSchema({
      type: 'object',
      additionalProperties: false,
      required: ['value'],
      properties: {
        value: { oneOf: [variant('same'), variant('same')] },
      },
    }, 'Overlapping result schema'),
    (error) => (
      error.code === 'CODEX_RESULT_SCHEMA_UNSUPPORTED'
      && error.details.keyword === 'oneOf'
      && error.details.location === '$.properties.value.oneOf'
    ),
  );
  assert.throws(
    () => buildCodexResponseFormatSchema({
      type: 'object',
      additionalProperties: false,
      required: ['value'],
      properties: {
        value: {
          oneOf: [variant('one')],
          anyOf: [variant('two')],
        },
      },
    }, 'Ambiguous result schema'),
    (error) => (
      error.code === 'CODEX_RESULT_SCHEMA_UNSUPPORTED'
      && error.details.keyword === 'oneOf'
    ),
  );
  for (const keyword of [
    'allOf',
    'dependentRequired',
    'dependentSchemas',
    'if',
    'then',
    'else',
    'not',
  ]) {
    assert.throws(
      () => buildCodexResponseFormatSchema({
        type: 'object',
        additionalProperties: false,
        required: ['value'],
        properties: { value: { [keyword]: [] } },
      }, `${keyword} result schema`),
      (error) => (
        error.code === 'CODEX_RESULT_SCHEMA_UNSUPPORTED'
        && error.details.keyword === keyword
        && error.details.location === '$.properties.value'
      ),
      keyword,
    );
  }
});
