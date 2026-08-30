import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { check, initialize, migrate } from '../src/index.js';
import { testProject } from './helpers.js';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../bin/genesis.js', import.meta.url));
const LIGHT_PROJECT = Object.freeze({ stack: [], stackPackages: [], syncSkills: false });

test('check exposes the project format state and required host action', async (t) => {
  const currentRoot = await testProject(t, LIGHT_PROJECT);
  const current = await check({ projectRoot: currentRoot });
  assert.deepEqual(current.projectFormat, {
    path: 'genesis/version',
    status: 'current',
    projectVersion: 1,
    supportedVersion: 1,
    action: null,
  });

  const unversionedRoot = await testProject(t, {
    ...LIGHT_PROJECT,
    projectFormatVersion: null,
  });
  const unversioned = await check({ projectRoot: unversionedRoot });
  assert.equal(unversioned.status, 'attention');
  assert.equal(unversioned.projectFormat.status, 'unversioned');
  assert.equal(unversioned.projectFormat.action, 'migrate');
  assert.equal(unversioned.diagnostics[0].code, 'PROJECT_FORMAT_UNVERSIONED');

  const outdatedRoot = await testProject(t, {
    ...LIGHT_PROJECT,
    projectFormatVersion: 0,
  });
  const outdated = await check({ projectRoot: outdatedRoot });
  assert.equal(outdated.status, 'attention');
  assert.equal(outdated.projectFormat.status, 'outdated');
  assert.equal(outdated.projectFormat.action, 'migrate');
  assert.equal(outdated.diagnostics[0].code, 'PROJECT_FORMAT_OUTDATED');

  const newerRoot = await testProject(t, {
    ...LIGHT_PROJECT,
    projectFormatVersion: 2,
  });
  const newer = await check({ projectRoot: newerRoot });
  assert.equal(newer.status, 'blocked');
  assert.equal(newer.projectFormat.status, 'newer');
  assert.equal(newer.projectFormat.action, 'update-genesis');
  assert.equal(newer.diagnostics[0].code, 'PROJECT_FORMAT_NEWER');

  const invalidRoot = await testProject(t, LIGHT_PROJECT);
  await writeFile(path.join(invalidRoot, 'genesis/version'), 'not-a-version\n');
  const invalid = await check({ projectRoot: invalidRoot });
  assert.equal(invalid.status, 'invalid');
  assert.equal(invalid.projectFormat.status, 'invalid');
  assert.equal(invalid.projectFormat.action, 'repair');
  assert.equal(invalid.diagnostics[0].code, 'PROJECT_FORMAT_INVALID');
});

test('migrate upgrades a recognized legacy project and converges', async (t) => {
  const root = await testProject(t, {
    ...LIGHT_PROJECT,
    projectFormatVersion: null,
  });
  await rm(path.join(root, 'genesis/engineering.md'));

  const first = await migrate({ projectRoot: root });
  assert.equal(first.status, 'updated');
  assert.equal(first.fromVersion, null);
  assert.equal(first.toVersion, 1);
  assert.equal(first.projectFormat.status, 'current');
  assert.equal(first.check.projectFormat.status, 'current');
  assert.equal(first.changedFiles.includes('genesis/version'), true);
  assert.equal(first.changedFiles.includes('genesis/engineering.md'), true);
  assert.equal(await readFile(path.join(root, 'genesis/version'), 'utf8'), '1\n');
  await access(path.join(root, '.agents/skills/genesis-project/SKILL.md'));

  const second = await migrate({ projectRoot: root });
  assert.equal(second.status, 'unchanged');
  assert.deepEqual(second.changedFiles, []);
});

test('migrate leaves an unrecognized legacy project unversioned', async (t) => {
  const root = await testProject(t, {
    ...LIGHT_PROJECT,
    projectFormatVersion: null,
  });
  await writeFile(path.join(root, 'genesis/stack.md'), '# Retired Stack\n');

  await assert.rejects(
    migrate({ projectRoot: root }),
    (error) => error.code === 'PROJECT_FORMAT_MIGRATION_UNAVAILABLE',
  );
  await assert.rejects(access(path.join(root, 'genesis/version')));
});

test('migrate never downgrades a project created by a newer Genesis', async (t) => {
  const root = await testProject(t, {
    ...LIGHT_PROJECT,
    projectFormatVersion: 2,
  });

  await assert.rejects(
    migrate({ projectRoot: root }),
    (error) => error.code === 'PROJECT_FORMAT_NEWER',
  );
  assert.equal(await readFile(path.join(root, 'genesis/version'), 'utf8'), '2\n');
});

test('init rejects an existing unversioned project before writing', async (t) => {
  const root = await testProject(t, {
    ...LIGHT_PROJECT,
    projectFormatVersion: null,
  });
  await rm(path.join(root, 'genesis/engineering.md'));

  await assert.rejects(
    initialize({ projectRoot: root }),
    (error) => error.code === 'PROJECT_FORMAT_UNVERSIONED',
  );
  await assert.rejects(access(path.join(root, 'genesis/engineering.md')));
  await assert.rejects(access(path.join(root, 'genesis/version')));
});

test('CLI warns consistently and gives JSON hosts a migration signal', async (t) => {
  const root = await testProject(t, {
    ...LIGHT_PROJECT,
    projectFormatVersion: 0,
  });

  const checked = await exec(process.execPath, [
    cli, 'check', '--project-root', root, '--json',
  ]);
  const checkResult = JSON.parse(checked.stdout);
  assert.equal(checked.stderr, '');
  assert.equal(checkResult.projectFormat.status, 'outdated');
  assert.equal(checkResult.projectFormat.action, 'migrate');
  assert.equal(checkResult.warnings[0].code, 'PROJECT_FORMAT_OUTDATED');

  const catalog = await exec(process.execPath, [
    cli, 'engineering', 'list', '--project-root', root,
  ]);
  assert.match(catalog.stderr, /^WARNING: Project format 0 is older/u);

  const blocked = await exec(process.execPath, [
    cli, 'prompt', '--project-root', root, '--json',
  ]).catch((error) => error);
  assert.equal(blocked.code, 1);
  assert.equal(JSON.parse(blocked.stderr).code, 'PROJECT_FORMAT_OUTDATED');

  const migrated = await exec(process.execPath, [
    cli, 'migrate', '--project-root', root, '--json',
  ]);
  const migration = JSON.parse(migrated.stdout);
  assert.equal(migration.status, 'updated');
  assert.equal(migration.projectFormat.status, 'current');
  assert.equal(migration.warnings[0].code, 'PROJECT_FORMAT_OUTDATED');

  const currentCatalog = await exec(process.execPath, [
    cli, 'engineering', 'list', '--project-root', root,
  ]);
  assert.equal(currentCatalog.stderr, '');
});
