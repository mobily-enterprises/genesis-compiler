import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { inspectionRoot } from '../src/index/git.js';

// inspection-root.test.js proves directory mode on a project and refuses a relative root; these are its other answers.
test('directory root mode reads the resolved directory it is given, and refuses a file', async (t) => {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'genesis-git-root-')));
  t.after(() => rm(home, { recursive: true, force: true }));
  const project = path.join(home, 'project');
  await mkdir(project);
  await symlink(project, path.join(home, 'linked'));
  await writeFile(path.join(home, 'notes.txt'), 'Notes.\n');
  // No Git repository: directory mode never starts Git.
  assert.equal(await inspectionRoot({ projectRoot: path.join(home, 'linked'), rootMode: 'directory', subject: 'Test' }), project);
  await assert.rejects(inspectionRoot({ projectRoot: path.join(home, 'notes.txt'), rootMode: 'directory', subject: 'Test' }),
    { name: 'TypeError', message: 'Directory inspection requires a directory.' });
  await assert.rejects(inspectionRoot({ projectRoot: path.join(home, 'missing'), rootMode: 'directory', subject: 'Test' }), { code: 'ENOENT' });
});
