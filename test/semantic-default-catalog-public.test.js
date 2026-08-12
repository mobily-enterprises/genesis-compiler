import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import {
  assertSemanticDefaultCatalogCompatibility,
  loadSemanticDefaultCatalog,
  semanticDefaultEntry,
  semanticDefaultHash,
  semanticDefaultIncludeClosure,
  validateSemanticDefaultCatalog,
} from '../src/index/semantic-default-catalog.js';

const catalogUrl = new URL('../semantic-defaults/catalog.v1.json', import.meta.url);
const expectedIds = [
  'form.create@1',
  'form.create@2',
  'form.edit@1',
  'page.list@1',
  'page.detail@1',
  'confirmation.destructive@1',
  'presentation.pending@1',
  'presentation.validation@1',
  'presentation.recoverable-error@1',
];

function copy(value) {
  return JSON.parse(JSON.stringify(value));
}

function leaf(id, assertionKey = 'observable') {
  return {
    id,
    title: `Default ${id}`,
    exclusiveGroup: null,
    appliesTo: {
      boundaryKinds: ['component'],
      provideKinds: ['component'],
      subject: 'none',
      requiresStructuredFields: false,
      minimumFields: 0,
      minimumIdentityFields: 0,
      minimumEditableFields: 0,
    },
    includes: [],
    fieldSelection: null,
    navigation: null,
    overrideSlots: [],
    assertions: [{ key: assertionKey, text: 'The behavior is observable.' }],
  };
}

function tinyCatalog(entries) {
  return { schemaVersion: 1, catalogVersion: 1, entries };
}

test('loads all nine packaged semantic defaults with stable recursive hashes', async () => {
  const catalog = await loadSemanticDefaultCatalog(catalogUrl);
  const fromPath = await loadSemanticDefaultCatalog(fileURLToPath(catalogUrl));

  assert.equal(catalog.catalogVersion, 2);
  assert.deepEqual(catalog.entries.map(({ id }) => id), expectedIds);
  assert.equal(Object.isFrozen(catalog), true);
  assert.equal(Object.isFrozen(catalog.entries), true);
  assert.throws(() => {
    catalog.entries[0].title = 'Mutated in memory';
  }, TypeError);

  for (const id of expectedIds) {
    assert.ok(semanticDefaultEntry(catalog, id));
    assert.match(semanticDefaultHash(catalog, id), /^sha256:[0-9a-f]{64}$/u);
    assert.equal(semanticDefaultHash(catalog, id), semanticDefaultHash(fromPath, id));
  }
  assert.equal(
    semanticDefaultHash(catalog, 'form.create@1'),
    'sha256:78157ff411d4a8a5d7456d15e8edd542ab085bcaea98c8ed4f57e334ef3f7086',
  );
  const previousValue = copy(catalog);
  previousValue.catalogVersion = 1;
  previousValue.entries = previousValue.entries.filter(({ id }) => id !== 'form.create@2');
  const previous = validateSemanticDefaultCatalog(previousValue);
  assertSemanticDefaultCatalogCompatibility(previous, catalog);
  assert.equal(
    semanticDefaultHash(previous, 'form.create@1'),
    semanticDefaultHash(catalog, 'form.create@1'),
  );
  assert.deepEqual(
    semanticDefaultIncludeClosure(catalog, 'form.edit@1'),
    [
      'presentation.pending@1',
      'presentation.validation@1',
      'presentation.recoverable-error@1',
    ],
  );
  assert.equal(semanticDefaultEntry(catalog, 'absent.default@1'), null);
});

test('accepts fixed stay navigation and rejects unknown catalog navigation rules', async () => {
  const installed = await loadSemanticDefaultCatalog(catalogUrl);
  assert.deepEqual(semanticDefaultEntry(installed, 'form.create@2').navigation, {
    afterSave: 'unique-used-detail-if-present',
    onCancel: 'stay',
  });

  const invalid = copy(installed);
  invalid.entries.find(({ id }) => id === 'form.create@2').navigation.onCancel = 'go-back';
  assert.throws(
    () => validateSemanticDefaultCatalog(invalid),
    (error) => error.code === 'SEMANTIC_DEFAULT_CATALOG_INVALID'
      && error.details.id === 'form.create@2'
      && error.details.key === 'onCancel',
  );
});

test('rejects unknown includes, include cycles, and non-canonical include order', () => {
  assert.throws(
    () => validateSemanticDefaultCatalog(tinyCatalog([
      { ...leaf('feature.root@1'), includes: ['feature.absent@1'] },
    ])),
    (error) => error.code === 'SEMANTIC_DEFAULT_CATALOG_INVALID'
      && /does not exist/u.test(error.message),
  );

  assert.throws(
    () => validateSemanticDefaultCatalog(tinyCatalog([
      { ...leaf('feature.left@1'), includes: ['feature.right@1'] },
      { ...leaf('feature.right@1'), includes: ['feature.left@1'] },
    ])),
    (error) => error.code === 'SEMANTIC_DEFAULT_CATALOG_INVALID'
      && /cycle/u.test(error.message),
  );

  assert.throws(
    () => validateSemanticDefaultCatalog(tinyCatalog([
      { ...leaf('feature.root@1'), includes: ['feature.second@1', 'feature.first@1'] },
      leaf('feature.first@1'),
      leaf('feature.second@1'),
    ])),
    (error) => error.code === 'SEMANTIC_DEFAULT_CATALOG_INVALID'
      && /catalog order/u.test(error.message),
  );
});

test('rejects duplicate identities, assertion keys, and invalid shapes', () => {
  assert.throws(
    () => validateSemanticDefaultCatalog(tinyCatalog([
      leaf('feature.same@1'),
      leaf('feature.same@1'),
    ])),
    (error) => error.code === 'SEMANTIC_DEFAULT_CATALOG_INVALID'
      && /duplicate id/u.test(error.message),
  );

  const duplicateAssertion = leaf('feature.assertions@1');
  duplicateAssertion.assertions.push({
    key: duplicateAssertion.assertions[0].key,
    text: 'A second meaning under the same local key.',
  });
  assert.throws(
    () => validateSemanticDefaultCatalog(tinyCatalog([duplicateAssertion])),
    (error) => error.code === 'SEMANTIC_DEFAULT_CATALOG_INVALID'
      && /duplicate assertion key/u.test(error.message),
  );

  const extraField = leaf('feature.shape@1');
  extraField.implementationHint = 'forbidden';
  assert.throws(
    () => validateSemanticDefaultCatalog(tinyCatalog([extraField])),
    (error) => error.code === 'SEMANTIC_DEFAULT_CATALOG_INVALID'
      && /fixed contract/u.test(error.message),
  );
});

test('rejects changed same-id meaning but permits unrelated versioned additions', async () => {
  const original = await loadSemanticDefaultCatalog(catalogUrl);
  const changedValue = copy(original);
  const changedEntry = changedValue.entries.find(({ id }) => id === 'presentation.pending@1');
  changedEntry.assertions[0].text = 'Changed behavior under an existing identity.';
  const changed = validateSemanticDefaultCatalog(changedValue);

  assert.notEqual(
    semanticDefaultHash(original, 'presentation.pending@1'),
    semanticDefaultHash(changed, 'presentation.pending@1'),
  );
  assert.notEqual(
    semanticDefaultHash(original, 'form.edit@1'),
    semanticDefaultHash(changed, 'form.edit@1'),
  );
  assert.throws(
    () => assertSemanticDefaultCatalogCompatibility(original, changed),
    (error) => error.code === 'SEMANTIC_DEFAULT_CATALOG_MISMATCH'
      && error.details.id === 'form.create@1',
  );

  const extendedValue = copy(original);
  extendedValue.entries.push(leaf('presentation.empty@2', 'empty-visible'));
  const extended = validateSemanticDefaultCatalog(extendedValue);
  assertSemanticDefaultCatalogCompatibility(original, extended);
  for (const id of expectedIds) {
    assert.equal(semanticDefaultHash(original, id), semanticDefaultHash(extended, id));
  }
});

test('requires an explicit local catalog path or URL', async () => {
  await assert.rejects(
    loadSemanticDefaultCatalog(),
    (error) => error.code === 'SEMANTIC_DEFAULT_CATALOG_INVALID'
      && /explicit path or URL/u.test(error.message),
  );
  await assert.rejects(
    loadSemanticDefaultCatalog(new URL('https://example.invalid/catalog.json')),
    (error) => error.code === 'SEMANTIC_DEFAULT_CATALOG_INVALID'
      && /file protocol/u.test(error.message),
  );
});
