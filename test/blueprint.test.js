import assert from 'node:assert/strict';
import test from 'node:test';

import { parseBlueprintSource } from '../src/index/blueprint.js';

test('a Blueprint\'s description is the text under its title, required when asked', () => {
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
  // Two titles, text before the title, and no title at all.
  for (const source of ['# Blueprint\n\nA\n\n# Blueprint\n\nB\n', 'Intro\n# Blueprint\n\nA\n', 'Notes app\n', '']) {
    assert.throws(() => parseBlueprintSource(source), (error) => error.code === 'BLUEPRINT_INVALID', source);
  }
  assert.equal(parseBlueprintSource('\n\n# Blueprint\n\nA\n').description, 'A');
});
