import assert from 'node:assert/strict';
import test from 'node:test';

import { parseBlueprintSource } from '../src/index/blueprint.js';

test('Blueprint is one non-technical free-form product description', () => {
  const value = parseBlueprintSource('# Blueprint\n\nThe app starts with the list of notes.\n', {
    requireDescription: true,
  });
  assert.equal(value.description, 'The app starts with the list of notes.');
  assert.throws(
    () => parseBlueprintSource('# Blueprint\n\n', { requireDescription: true }),
    (error) => error.code === 'BLUEPRINT_INVALID',
  );
});

test('a Blueprint has exactly one title, with nothing but blank lines before it', () => {
  for (const source of ['# Blueprint\n\nA\n\n# Blueprint\n\nB\n', 'Intro\n# Blueprint\n\nA\n']) {
    assert.throws(() => parseBlueprintSource(source), (error) => error.code === 'BLUEPRINT_INVALID', source);
  }
  assert.equal(parseBlueprintSource('\n\n# Blueprint\n\nA\n').description, 'A');
});
