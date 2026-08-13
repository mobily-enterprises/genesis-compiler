import assert from 'node:assert/strict';
import { access, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { initializeBlueprint } from '../src/index.js';
import { parseBlueprintSource } from '../src/index/blueprint.js';
import { testProject } from './helpers.js';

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

test('blueprint init writes directly and never overwrites authored intent', async (t) => {
  const root = await testProject(t);
  await writeFile(path.join(root, 'genesis/blueprint.md'), '# Blueprint\n\n');
  assert.equal((await initializeBlueprint({ projectRoot: root })).status, 'unchanged');
  assert.equal(await readFile(path.join(root, 'genesis/blueprint.md'), 'utf8'), '# Blueprint\n\n');

  await writeFile(path.join(root, 'genesis/blueprint.md'), '# Blueprint\n\nKeep this.\n');
  await assert.rejects(
    initializeBlueprint({ projectRoot: root }),
    (error) => error.code === 'BLUEPRINT_ALREADY_EXISTS',
  );
  await assert.rejects(access(path.join(root, '.git/genesis')));
});
