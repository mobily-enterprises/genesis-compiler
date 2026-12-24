import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { parseBlueprintSource, readBlueprint } from '../src/index/blueprint.js';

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

// 24 Dec 2026 (review): a `# Blueprint` line inside fenced code is description text, as the collaboration and
// engineering files already read fenced lines, never a second title.
test('a Blueprint\'s fenced code may hold a `# Blueprint` line', () => {
  const description = 'Notes start as Markdown:\n\n```markdown\n# Blueprint\n```';
  assert.equal(parseBlueprintSource(`# Blueprint\n\n${description}\n`).description, description);
});

test('a missing Blueprint reads as none, or is refused when required', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-blueprint-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal(await readBlueprint(root), null);
  await assert.rejects(readBlueprint(root, { required: true }), { code: 'BLUEPRINT_REQUIRED', message: 'Blueprint does not exist: genesis/blueprint.md.' });
  // A `genesis` file in place of the folder is a missing Blueprint too.
  await writeFile(path.join(root, 'genesis'), '');
  assert.equal(await readBlueprint(root), null);
  await assert.rejects(readBlueprint(root, { required: true }), { code: 'BLUEPRINT_REQUIRED' });
});
