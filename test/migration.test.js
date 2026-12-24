import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { check, initialize, migrate } from '../src/index.js';
import { readStack } from '../src/index/stack.js';
import { runCliInProcess, testProject, writeSubsystemMap } from './helpers.js';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../bin/genesis.js', import.meta.url));
const LIGHT_PROJECT = Object.freeze({ stack: [], stackPackages: [], syncSkills: false });
// A checked project has its Agent Skills: missing ones fail the check, which these tests do not test.
const CHECKED_PROJECT = Object.freeze({ stack: [], stackPackages: [] });

test('check exposes the project format state and required host action', async (t) => {
  const currentRoot = await testProject(t, CHECKED_PROJECT);
  const current = await check({ projectRoot: currentRoot });
  assert.deepEqual(current.projectFormat, {
    path: 'genesis/version',
    status: 'current',
    projectVersion: 3,
    supportedVersion: 3,
    action: null,
  });

  const unversionedRoot = await testProject(t, {
    ...CHECKED_PROJECT,
    projectFormatVersion: null,
  });
  const unversioned = await check({ projectRoot: unversionedRoot });
  assert.equal(unversioned.status, 'attention');
  assert.equal(unversioned.projectFormat.status, 'unversioned');
  assert.equal(unversioned.projectFormat.action, 'migrate');
  assert.equal(unversioned.diagnostics[0].code, 'PROJECT_FORMAT_UNVERSIONED');

  const outdatedRoot = await testProject(t, {
    ...CHECKED_PROJECT,
    projectFormatVersion: 0,
  });
  const outdated = await check({ projectRoot: outdatedRoot });
  assert.equal(outdated.status, 'attention');
  assert.equal(outdated.projectFormat.status, 'outdated');
  assert.equal(outdated.projectFormat.action, 'migrate');
  assert.equal(outdated.diagnostics[0].code, 'PROJECT_FORMAT_OUTDATED');

  const newerRoot = await testProject(t, {
    ...CHECKED_PROJECT,
    projectFormatVersion: 4,
  });
  const newer = await check({ projectRoot: newerRoot });
  assert.equal(newer.status, 'blocked');
  assert.equal(newer.projectFormat.status, 'newer');
  assert.equal(newer.projectFormat.action, 'update-genesis');
  assert.equal(newer.diagnostics[0].code, 'PROJECT_FORMAT_NEWER');

  const invalidRoot = await testProject(t, CHECKED_PROJECT);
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
  assert.equal(first.summary, 'Migrated Genesis project format from unversioned to 3.');
  assert.equal(first.fromVersion, null);
  assert.equal(first.toVersion, 3);
  assert.equal(first.projectFormat.status, 'current');
  assert.equal(first.check.projectFormat.status, 'current');
  assert.equal(first.changedFiles.includes('genesis/version'), true);
  assert.equal(first.changedFiles.includes('genesis/engineering.md'), true);
  assert.equal(await readFile(path.join(root, 'genesis/version'), 'utf8'), '3\n');
  await access(path.join(root, 'genesis/collaboration.md'));
  await access(path.join(root, '.agents/skills/genesis-project/SKILL.md'));

  const second = await migrate({ projectRoot: root });
  assert.equal(second.status, 'unchanged');
  assert.equal(second.summary, 'Genesis project format 3 is current.');
  assert.deepEqual(second.changedFiles, []);
});

const legacyWithProgram = async (t, module) => {
  const root = await testProject(t, { ...LIGHT_PROJECT, projectFormatVersion: null });
  await writeSubsystemMap(root, [['demo', ['genesis/program/demo/help.md'], '.']]);
  await mkdir(path.join(root, 'genesis/program/demo'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/demo/help.md'), module);
  return root;
};

test('a legacy project whose Program cites a source since removed still migrates', async (t) => {
  const root = await legacyWithProgram(t, '# Help\n\nExplains help.\n\n## Sources\n\n- Main: `src/gone.js`\n\n## Public contract\n\nHelps.\n');
  assert.equal((await migrate({ projectRoot: root })).status, 'updated');
  assert.equal(await readFile(path.join(root, 'genesis/version'), 'utf8'), '3\n');
});

test('a legacy project whose Program cannot be read is not migrated', async (t) => {
  const root = await legacyWithProgram(t, '# Help\n\nExplains help.\n');
  await assert.rejects(
    migrate({ projectRoot: root }),
    (error) => error.code === 'PROJECT_FORMAT_MIGRATION_UNAVAILABLE' && error.details?.cause?.code === 'PROGRAM_INVALID',
  );
  await assert.rejects(access(path.join(root, 'genesis/version')), { code: 'ENOENT' });
});

test('format 1 migration snapshots effective component operations as project contracts', async (t) => {
  const root = await testProject(t, {
    stack: ['jskit-mysql'],
    projectFormatVersion: 1,
    materializeContracts: false,
    syncSkills: false,
  });

  const result = await migrate({ projectRoot: root });
  const stack = await readFile(path.join(root, 'genesis/stack.md'), 'utf8');

  assert.equal(result.toVersion, 3);
  assert.equal(await readFile(path.join(root, 'genesis/version'), 'utf8'), '3\n');
  await access(path.join(root, 'genesis/collaboration.md'));
  assert.match(stack, /## Resources\n\n```json genesis-resource/u);
  assert.match(stack, /"database": "DB_NAME"/u);
  assert.match(stack, /## Environment defaults\n\n- Default `DB_CLIENT`: `mysql2`/u);
  assert.match(stack, /## Verification\n\n- Verify `jskit check`: `npm` `run` `jskit:check`\n[\s\S]*- Verify `browser tests on the production build`: `npm` `run` `test:e2e`/u);
  assert.match(stack, /## Outputs\n\n### Target `app`: Run app/u);
  assert.doesNotMatch(stack, /db:prepare/u);
  assert.equal(result.changedFiles.includes('genesis/stack.md'), true);
});

test('format 2 migration adds the portable collaboration declaration', async (t) => {
  const root = await testProject(t, {
    ...LIGHT_PROJECT,
    projectFormatVersion: 2,
  });

  const result = await migrate({ projectRoot: root });
  const source = await readFile(path.join(root, 'genesis/collaboration.md'), 'utf8');

  assert.equal(result.toVersion, 3);
  assert.equal(await readFile(path.join(root, 'genesis/version'), 'utf8'), '3\n');
  assert.match(source, /## Tone\n\n- `encouraging`/u);
  assert.equal(result.changedFiles.includes('genesis/collaboration.md'), true);
});

test('migrate removes only the legacy Genesis hook description', async (t) => {
  const root = await testProject(t, {
    ...LIGHT_PROJECT,
    projectFormatVersion: null,
  });
  await mkdir(path.join(root, '.codex'), { recursive: true });
  await writeFile(path.join(root, '.codex/hooks.json'), `${JSON.stringify({
    description: 'Genesis project hooks.',
    projectMetadata: { owner: 'user' },
    hooks: {
      Notification: [{
        matcher: 'permission_prompt',
        hooks: [{ type: 'command', command: 'user-owned-notification' }],
      }],
    },
  }, null, 2)}\n`);

  const result = await migrate({ projectRoot: root });
  const hooks = JSON.parse(await readFile(path.join(root, '.codex/hooks.json'), 'utf8'));

  assert.equal(result.changedFiles.includes('.codex/hooks.json'), true);
  assert.equal(Object.hasOwn(hooks, 'description'), false);
  assert.deepEqual(hooks.projectMetadata, { owner: 'user' });
  assert.equal(JSON.stringify(hooks.hooks.Notification).includes('user-owned-notification'), true);
  assert.equal(hooks.hooks.SessionStart.length, 1);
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
    projectFormatVersion: 4,
  });

  await assert.rejects(
    migrate({ projectRoot: root }),
    (error) => error.code === 'PROJECT_FORMAT_NEWER',
  );
  assert.equal(await readFile(path.join(root, 'genesis/version'), 'utf8'), '4\n');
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
    ...CHECKED_PROJECT,
    projectFormatVersion: 0,
  });

  // The real binary, once, proves the check command end to end.
  const checked = await exec(process.execPath, [
    cli, 'check', '--project-root', root, '--json',
  ]);
  const checkResult = JSON.parse(checked.stdout);
  assert.equal(checked.stderr, '');
  assert.equal(checkResult.projectFormat.status, 'outdated');
  assert.equal(checkResult.projectFormat.action, 'migrate');
  assert.equal(checkResult.warnings[0].code, 'PROJECT_FORMAT_OUTDATED');

  const catalog = await runCliInProcess(['engineering', 'list', '--project-root', root]);
  assert.equal(catalog.code, 0, catalog.stderr);
  assert.match(catalog.stderr, /^WARNING: Project format 0 is older/u);

  const blocked = await runCliInProcess(['prompt', '--project-root', root, '--json']);
  assert.equal(blocked.code, 1);
  assert.equal(JSON.parse(blocked.stderr).code, 'PROJECT_FORMAT_OUTDATED');

  // The real binary, once, proves the migrate command end to end.
  const migrated = await exec(process.execPath, [
    cli, 'migrate', '--project-root', root, '--json',
  ]);
  const migration = JSON.parse(migrated.stdout);
  assert.equal(migration.status, 'updated');
  assert.equal(migration.projectFormat.status, 'current');
  assert.equal(migration.warnings[0].code, 'PROJECT_FORMAT_OUTDATED');

  const currentCatalog = await runCliInProcess(['engineering', 'list', '--project-root', root]);
  assert.equal(currentCatalog.code, 0);
  assert.equal(currentCatalog.stderr, '');
});

test('migration completes and reports competing Stack sections as a project decision', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs', 'python'],
    projectFormatVersion: 1,
    materializeContracts: false,
    syncSkills: false,
  });

  const result = await migrate({ projectRoot: root });
  const stackPath = path.join(root, 'genesis/stack.md');
  const source = await readFile(stackPath, 'utf8');
  assert.equal(result.toVersion, 3);
  assert.equal(await readFile(path.join(root, 'genesis/version'), 'utf8'), '3\n');
  assert.doesNotMatch(source, /## Connected development/u);
  const ambiguities = result.diagnostics.filter(({ code }) => code === 'STACK_SECTION_AMBIGUOUS');
  assert.equal(ambiguities.length, 1);
  assert.deepEqual(ambiguities[0].details.sources, ['component:nodejs', 'component:python']);
  assert.match(result.prompt, /1\. Decide `## Connected development` first\./u);
  // Migration selected nothing and made nothing project-owned in this read: the prompt opens with the decision.
  assert.doesNotMatch(result.prompt, /Genesis selected/u);
  assert.match(result.prompt, /^# Prepare the selected Stack\n\nThe selected Stack \(`nodejs`, `python`\) needs a project decision/u);
  assert.match(result.prompt, /## Project decisions required[\s\S]*Proposal from `component:python`:\n\n~~~markdown\n- Default package type: `pip`\n~~~/u);
  // Migration reports the decision once, as the hard STACK_SECTION_AMBIGUOUS, never again as check's warning.
  assert.equal(result.diagnostics.some(({ code }) => code === 'STACK_SECTION_DECISION_PENDING'), false);
  // Ordinary reads keep working and report the decision as pending.
  assert.deepEqual((await readStack(root)).unresolvedSections.map(({ name }) => name), ['Connected development']);
  const checked = await check({ projectRoot: root });
  assert.equal(checked.stack, 'valid');
  assert.equal(checked.status, 'attention');
  assert.ok(checked.diagnostics.some(({ code }) => code === 'STACK_SECTION_DECISION_PENDING'));
  assert.equal(checked.diagnostics.some(({ code }) => code === 'STACK_SECTION_AMBIGUOUS'), false);

  const printed = await runCliInProcess(['migrate', '--project-root', root]);
  assert.equal(printed.code, 0, printed.stderr);
  assert.match(printed.stdout, /STACK_SECTION_AMBIGUOUS: Selected Stack components propose competing `## Connected development` sections/u);
  assert.match(printed.stdout, /## Project decisions required/u);

  await writeFile(stackPath, `${source.trimEnd()}\n\n## Connected development\n\n- Default package type: \`npm\`\n`);
  const decided = await migrate({ projectRoot: root });
  assert.equal(decided.diagnostics.some(({ code }) => code === 'STACK_SECTION_AMBIGUOUS'), false);
  assert.equal(decided.prompt, undefined);
  assert.equal((await check({ projectRoot: root })).stack, 'valid');
});

test('migrate refuses a project Genesis was never initialized in, writing nothing', async (t) => {
  const root = await testProject(t, LIGHT_PROJECT);
  await rm(path.join(root, 'genesis'), { recursive: true });

  await assert.rejects(
    migrate({ projectRoot: root }),
    (error) => error.code === 'PROJECT_INITIALIZATION_REQUIRED' && /Run `genesis init` first\./u.test(error.message),
  );
  await assert.rejects(access(path.join(root, 'genesis')));
});
