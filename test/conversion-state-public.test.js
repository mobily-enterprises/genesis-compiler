import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { checkProgram, convertProject } from '../src/index.js';
import {
  conversionJournalPath,
  readConversionJournal,
} from '../src/index/conversion-journal.js';
import { conversionPlannerRunPath } from '../src/index/conversion-plan.js';
import { inspectConversionState } from '../src/index/conversion-state.js';
import { gitContext } from '../src/index/git.js';
import { sha256, stableJson } from '../src/index/utils.js';
import { createGitProject, git } from './oracle-helpers.js';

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
  assert.equal(migrated.schemaVersion, 4);
  assert.equal(await fs.readFile(journalPath, 'utf8'), source);

  const checked = await checkProgram({ projectRoot: root });
  assert.equal(checked.update.outcome, 'blocked');
  assert.equal(
    checked.update.steps[0].operation.id,
    'repair-conversion-state',
  );
  assert.equal(await fs.readFile(journalPath, 'utf8'), source);
});

test('a failed planner-only run remains inspectable and can be aborted without project writes', async (t) => {
  const root = await createGitProject(t, {
    'src/api.js': 'export function run() { return true; }\n',
  }, {
    exports: { './api': './src/api.js' },
  });
  const beforeStatus = await git(root, [
    'status',
    '--porcelain=v1',
    '--untracked-files=all',
  ]);
  let plannerCalls = 0;
  await assert.rejects(
    convertProject({
      projectRoot: root,
      runner: async () => {
        plannerCalls += 1;
        const error = new Error('simulated conversion planning failure');
        error.code = 'FIXTURE_PLANNER_FAILED';
        throw error;
      },
    }),
    (error) => (
      error.code === 'FIXTURE_PLANNER_FAILED'
      && typeof error.details.candidateDirectory === 'string'
    ),
  );
  assert.equal(plannerCalls, 1);
  const context = await gitContext(root);
  const plannerRun = JSON.parse(await fs.readFile(
    conversionPlannerRunPath(context),
    'utf8',
  ));
  assert.equal(plannerRun.status, 'failed');
  assert.equal(plannerRun.diagnostic.code, 'FIXTURE_PLANNER_FAILED');

  const state = await inspectConversionState({ projectRoot: root });
  assert.equal(state.status, 'planning-failed');
  assert.equal(state.plannerStatus, 'failed');
  assert.equal(state.plannerCandidateDirectory, plannerRun.candidateDirectory);
  assert.equal(state.diagnostic.code, 'FIXTURE_PLANNER_FAILED');

  const checked = await checkProgram({ projectRoot: root });
  assert.equal(checked.update.outcome, 'command');
  assert.equal(
    checked.update.nextAction.operation.id,
    'abort-conversion',
  );
  assert.deepEqual(
    checked.update.nextAction.operation.argv,
    ['genesis', 'convert', '--abort'],
  );

  const aborted = await convertProject({ projectRoot: root, abort: true });
  assert.equal(aborted.status, 'aborted');
  assert.equal(aborted.plannerStatus, 'failed');
  await assert.rejects(fs.stat(aborted.runDirectory), /ENOENT/u);
  assert.equal(
    await git(root, [
      'status',
      '--porcelain=v1',
      '--untracked-files=all',
    ]),
    beforeStatus,
  );
  assert.equal(
    (await inspectConversionState({ projectRoot: root })).status,
    'absent',
  );
});
