import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { inspectProject, inspectProjectFormat } from '../src/index.js';
import { CURRENT_PROJECT_FORMAT_VERSION, writeProjectFormatVersion } from '../src/index/project-format.js';
import { initGitRepository } from './helpers.js';

async function project(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-format-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initGitRepository(root);
  return root;
}

test('public format inspection matches opening inspection and reads changes immediately', async (t) => {
  const root = await project(t);
  const inspect = async (status, action) => {
    const format = await inspectProjectFormat({ projectRoot: root });
    assert.equal(format.status, status);
    assert.equal(format.action, action);
    assert.deepEqual(format, (await inspectProject({ projectRoot: root })).projectFormat);
  };
  await inspect('uninitialized', 'init');
  await mkdir(path.join(root, 'genesis'));
  await writeFile(path.join(root, 'genesis/blueprint.md'), '# Blueprint\n');
  await inspect('unversioned', 'migrate');
  for (const [source, status, action] of [
    [`${CURRENT_PROJECT_FORMAT_VERSION}\n`, 'current', null],
    [`${CURRENT_PROJECT_FORMAT_VERSION - 1}\n`, 'outdated', 'migrate'],
    [`${CURRENT_PROJECT_FORMAT_VERSION + 1}\n`, 'newer', 'update-genesis'],
    ['invalid\n', 'invalid', 'repair'],
    // One canonical integer: a leading zero or a second line is no version, while CRLF line endings are.
    [`0${CURRENT_PROJECT_FORMAT_VERSION}\n`, 'invalid', 'repair'],
    [`${CURRENT_PROJECT_FORMAT_VERSION}\n\n`, 'invalid', 'repair'],
    [`${CURRENT_PROJECT_FORMAT_VERSION}\r\n`, 'current', null],
  ]) {
    await writeFile(path.join(root, 'genesis/version'), source);
    await inspect(status, action);
  }
  await rm(path.join(root, 'genesis/version'));
  await inspect('unversioned', 'migrate');
  // A version file that exists but cannot be read is a repair, naming why, never an unversioned project.
  await mkdir(path.join(root, 'genesis/version'));
  await inspect('invalid', 'repair');
  const { diagnostic } = await inspectProjectFormat({ projectRoot: root });
  assert.equal(diagnostic.code, 'PROJECT_FORMAT_INVALID');
  assert.equal(diagnostic.details.cause, 'EISDIR');
  assert.match(diagnostic.message, /^genesis\/version could not be read: /u);
});

test('a written format version is one canonical integer, and anything else is refused unwritten', async (t) => {
  const root = await project(t);
  await mkdir(path.join(root, 'genesis'));
  for (const version of [-1, 1.5, 'three']) {
    assert.throws(() => writeProjectFormatVersion(root, version), { code: 'PROJECT_FORMAT_INVALID' });
  }
  // Nothing was written: the project still has no format file.
  assert.equal((await inspectProjectFormat({ projectRoot: root })).status, 'uninitialized');
  await writeProjectFormatVersion(root, CURRENT_PROJECT_FORMAT_VERSION);
  assert.equal(await readFile(path.join(root, 'genesis/version'), 'utf8'), `${CURRENT_PROJECT_FORMAT_VERSION}\n`);
  assert.equal((await inspectProjectFormat({ projectRoot: root })).status, 'current');
});

test('format inspection discovers the repository without reading its index or Stack', async (t) => {
  const root = await project(t);
  const nested = path.join(root, 'src/nested');
  await mkdir(nested, { recursive: true });
  await mkdir(path.join(root, 'genesis'));
  await writeFile(path.join(root, 'genesis/version'), `${CURRENT_PROJECT_FORMAT_VERSION}\n`);
  await writeFile(path.join(root, 'genesis/stack.md'), 'not a valid Stack');
  // Repository discovery works, but any source inventory using ls-files fails.
  await writeFile(path.join(root, '.git/index'), 'unreadable index');
  // Refused by the source inventory's ls-files, not by the invalid Stack, which opening reports as a diagnostic.
  await assert.rejects(() => inspectProject({ projectRoot: root }), (error) => error.code === 'GIT_EXEC_FAILED'
    && error.details.args.includes('ls-files'));
  assert.equal((await inspectProjectFormat({ projectRoot: nested })).status, 'current');
});

test('format inspection retains the Git repository requirement', async (t) => {
  const root = await project(t);
  await rm(path.join(root, '.git'), { recursive: true });
  await assert.rejects(() => inspectProjectFormat({ projectRoot: root }), { code: 'GIT_REPOSITORY_REQUIRED' });
});

test('format inspection of an explicit directory root reads that directory without Git', async (t) => {
  const root = await project(t);
  await mkdir(path.join(root, 'genesis'));
  await writeFile(path.join(root, 'genesis/version'), `${CURRENT_PROJECT_FORMAT_VERSION}\n`);
  const expected = await inspectProjectFormat({ projectRoot: root });
  await rm(path.join(root, '.git'), { recursive: true });
  assert.deepEqual(await inspectProjectFormat({ projectRoot: root, rootMode: 'directory' }), expected);
  // The exact directory, never a containing project.
  await mkdir(path.join(root, 'nested'));
  assert.equal((await inspectProjectFormat({ projectRoot: path.join(root, 'nested'), rootMode: 'directory' })).status, 'uninitialized');
  for (const input of [
    { rootMode: 'unknown', projectRoot: root },
    { rootMode: 'directory' },
    { rootMode: 'directory', projectRoot: 'relative' },
    { rootMode: 'directory', projectRoot: path.join(root, 'genesis/version') },
  ]) await assert.rejects(inspectProjectFormat(input), TypeError);
});
