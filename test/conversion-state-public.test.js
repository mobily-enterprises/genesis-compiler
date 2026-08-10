import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { checkProgram } from '../src/index.js';
import {
  conversionJournalPath,
  readConversionJournal,
} from '../src/index/conversion-journal.js';
import { gitContext } from '../src/index/git.js';
import { sha256, stableJson } from '../src/index/utils.js';
import { createGitProject } from './oracle-helpers.js';

test('read-only check migrates a legacy conversion journal only in memory', async (t) => {
  const root = await createGitProject(t);
  const context = await gitContext(root);
  const journalPath = conversionJournalPath(context);
  const legacy = {
    schemaVersion: 2,
    planId: sha256('legacy conversion plan'),
    status: 'running',
    expectedInputHash: sha256('legacy conversion input'),
    completed: [],
    active: null,
  };
  const source = stableJson(legacy);
  await fs.mkdir(path.dirname(journalPath), { recursive: true });
  await fs.writeFile(journalPath, source);

  const migrated = await readConversionJournal(context, {
    writeMigration: false,
  });
  assert.equal(migrated.schemaVersion, 3);
  assert.equal(await fs.readFile(journalPath, 'utf8'), source);

  const checked = await checkProgram({ projectRoot: root });
  assert.equal(checked.update.outcome, 'blocked');
  assert.equal(
    checked.update.steps[0].operation.id,
    'repair-conversion-state',
  );
  assert.equal(await fs.readFile(journalPath, 'utf8'), source);
});
