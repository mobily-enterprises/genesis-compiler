import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { initialize, inspectProject } from '../src/index.js';
import { checkProject } from '../src/index/check.js';
import { inspectProjectContent } from '../src/index/project-inspection.js';
import { testProject } from './helpers.js';

const exec = promisify(execFile);
async function project(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-opening-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await exec('git', ['init', '--quiet'], { cwd: root });
  return root;
}

test('an initialized blank project remains seedable, and inspection writes nothing', async (t) => {
  const root = await project(t);
  assert.equal((await inspectProject({ projectRoot: root })).state, 'new');
  assert.match((await initialize({ projectRoot: root })).guidance,
    /\nReady for a new project\. Open your agent or list ready-made starting points with genesis templates list\.$/u);
  const before = await exec('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root });
  const result = await inspectProject({ projectRoot: root });
  assert.equal(result.state, 'new');
  assert.equal(result.templateEligible, true);
  assert.equal(result.projectFormat.status, 'current');
  const after = await exec('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root });
  assert.equal(before.stdout, after.stdout);
});

test('init ignores the derived Cities without claiming an authored .gitignore', async (t) => {
  const older = await project(t);
  await writeFile(path.join(older, '.gitignore'), '/.genesis/machine-city.json\n/.genesis/program-city.json\n');
  assert.equal((await inspectProject({ projectRoot: older })).templateEligible, true, 'an earlier release\'s ignore lines remain Genesis bootstrap');
  const root = await project(t);
  await initialize({ projectRoot: root });
  // The Cities' lines, then the block of the copies Genesis writes into the project.
  const copies = '# Genesis writes its own Agent Skill copies here, from the Genesis that runs it; genesis skills sync regenerates them\n/.agents/skills/genesis-*/\n/.agents/skills/.genesis-managed.json\n/.claude/skills/genesis-*\n/.opencode/plugins/genesis-project-guidance.js\n';
  const lines = `/.genesis/machine-city.json\n/.genesis/program-city.json\n/.genesis/call-web.json\n${copies}`;
  assert.equal(await readFile(path.join(root, '.gitignore'), 'utf8'), lines);
  await initialize({ projectRoot: root });
  assert.equal(await readFile(path.join(root, '.gitignore'), 'utf8'), lines);
  assert.equal((await inspectProject({ projectRoot: root })).templateEligible, true);

  const authored = await project(t);
  await writeFile(path.join(authored, '.gitignore'), 'dist\n.genesis/program-city.json');
  await initialize({ projectRoot: authored });
  assert.equal(await readFile(path.join(authored, '.gitignore'), 'utf8'),
    `dist\n.genesis/program-city.json\n/.genesis/machine-city.json\n/.genesis/call-web.json\n${copies}`);
  assert.equal((await inspectProject({ projectRoot: authored })).state, 'adoption');
});

test('init on mature or unfamiliar source keeps the adoption decision', async (t) => {
  const root = await project(t);
  await writeFile(path.join(root, 'application.unfamiliar'), 'existing implementation');
  assert.equal((await inspectProject({ projectRoot: root })).state, 'adoption');
  assert.match((await initialize({ projectRoot: root })).guidance,
    /\nExisting application detected\. Initialization has not documented it: .* Do not seed this repository\.$/u);
  const result = await inspectProject({ projectRoot: root });
  assert.equal(result.state, 'adoption');
  assert.equal(result.templateEligible, false);
  assert.equal(await readFile(path.join(root, 'application.unfamiliar'), 'utf8'), 'existing implementation');
});

test('init on a described project with source says to open the agent and continue', async (t) => {
  const root = await testProject(t, { files: { 'src/app.js': 'export const app = true;\n' } });
  const initialized = await initialize({ projectRoot: root });
  assert.equal(initialized.inspection.state, 'ready', JSON.stringify(initialized.inspection.diagnostics));
  assert.match(initialized.guidance, /\nOpen your agent to continue\. Session startup does not run application verification\.$/u);
});

test('OpenCode generated plugin scaffolding keeps a blank project seedable without hiding authored files', async (t) => {
  const root = await project(t);
  await initialize({ projectRoot: root });
  const directory = path.join(root, '.opencode');
  const dependencies = { '@opencode-ai/plugin': '1.18.31' };
  await writeFile(path.join(directory, '.gitignore'), 'node_modules\npackage.json\npackage-lock.json\nbun.lock\n.gitignore');
  await writeFile(path.join(directory, 'package.json'), JSON.stringify({ dependencies }));
  await writeFile(path.join(directory, 'package-lock.json'), JSON.stringify({
    name: '.opencode', lockfileVersion: 3, packages: { '': { dependencies } },
  }));
  const before = await exec('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root });
  assert.equal((await inspectProject({ projectRoot: root })).templateEligible, true);
  const after = await exec('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root });
  assert.equal(before.stdout, after.stdout);

  await writeFile(path.join(directory, 'plugins', 'custom.js'), 'export default () => ({});');
  assert.equal((await inspectProject({ projectRoot: root })).templateEligible, false);
  await rm(path.join(directory, 'plugins', 'custom.js'));
  await writeFile(path.join(directory, 'package.json'), JSON.stringify({
    dependencies, scripts: { start: 'node app.js' },
  }));
  assert.equal((await inspectProject({ projectRoot: root })).templateEligible, false);
  await writeFile(path.join(directory, 'package.json'), 'null');
  assert.equal((await inspectProject({ projectRoot: root })).templateEligible, false);
});

test('custom content in a formerly excluded directory is never an empty project', async (t) => {
  const root = await project(t);
  await initialize({ projectRoot: root });
  await mkdir(path.join(root, '.codex', 'tools'));
  await writeFile(path.join(root, '.codex', 'tools', 'app.py'), 'print("hello")');
  assert.equal((await inspectProject({ projectRoot: root })).templateEligible, false);
});

test('opening excludes dependency paths at enumeration but retains ignored application files', async (t) => {
  const root = await project(t);
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\nprivate-app/\n');
  for (const relative of ['node_modules/pkg/index.js', 'nested/node_modules/pkg/index.js', 'private-app/main.py']) {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await writeFile(path.join(root, relative), 'existing content');
  }
  const content = await inspectProjectContent(root);
  assert.equal(content.kind, 'existing');
  assert.ok(content.existingPaths.includes('private-app/main.py'));
  assert.ok(content.paths.every((file) => !file.split('/').includes('node_modules')));
  assert.equal((await inspectProject({ projectRoot: root })).templateEligible, false);
});

// The kind alone skips listing ignored files only while visible files already hold content; with none visible, an
// application Git ignores is still found.
test('a kind-only inspection still finds an application only Git ignores', async (t) => {
  const root = await project(t);
  await mkdir(path.join(root, '.git', 'info'), { recursive: true });
  await writeFile(path.join(root, '.git', 'info', 'exclude'), 'private-app/\n');
  await mkdir(path.join(root, 'private-app'));
  await writeFile(path.join(root, 'private-app', 'main.py'), 'print("hello")');
  assert.deepEqual(await inspectProjectContent(root, { kindOnly: true }), { kind: 'existing' });
  assert.deepEqual(await inspectProjectContent(root), { kind: 'existing', existingPaths: ['private-app/main.py'], paths: ['private-app/main.py'] });
});

test('old, missing, invalid, and future format markers require attention, never seeding', async (t) => {
  const root = await project(t);
  await initialize({ projectRoot: root });
  for (const [source, status] of [['2\n', 'outdated'], ['invalid', 'invalid'], ['999\n', 'newer']]) {
    await writeFile(path.join(root, 'genesis/version'), source);
    const result = await inspectProject({ projectRoot: root });
    assert.equal(result.state, 'attention');
    assert.equal(result.projectFormat.status, status);
    assert.equal(result.templateEligible, false);
  }
  await rm(path.join(root, 'genesis/version'));
  const unversioned = await inspectProject({ projectRoot: root });
  assert.equal(unversioned.projectFormat.status, 'unversioned');
  assert.equal(unversioned.state, 'attention');
  assert.equal(unversioned.templateEligible, false);
});

test('a missing Stack in a versioned project is a repair case', async (t) => {
  const root = await project(t);
  await initialize({ projectRoot: root });
  await rm(path.join(root, 'genesis/stack.md'));
  const result = await inspectProject({ projectRoot: root });
  assert.equal(result.state, 'attention');
  assert.equal(result.templateEligible, false);
});

test('opening offers pending Stack proposals as warnings beside independent diagnostics', async (t) => {
  const root = await testProject(t, {
    materializeContracts: false,
    syncSkills: false,
    files: {
      'genesis/blueprint.md': '# Wrong title\n',
      'genesis/subsystems.md': '# Subsystems\n\n## `app` Application\n\nOwns application data.\n\n'
        + '### Source\n- Directory `.`\n\n### Program\n- Nothing.\n\n'
        + '### Data owned\n- Table `database` `app` `people`\n\n### Data used\n- Nothing.\n',
    },
  });
  const result = await inspectProject({ projectRoot: root });
  assert.equal(result.state, 'attention');
  // No selected component declares the `database` resource the Program's table is in.
  assert.deepEqual(result.diagnostics.map(({ code }) => code), ['BLUEPRINT_INVALID', 'SUBSYSTEMS_INVALID']);
  assert.match(result.diagnostics[1].message, /Undeclared Stack resource: database\./u);
  assert.equal(result.warnings[0].code, 'STACK_SECTION_PROPOSALS_PENDING');
  assert.ok(result.warnings[0].details.sections.some(({ name }) => name === 'Connected development'));
});

test('opening and check surface an unresolved Stack section decision', async (t) => {
  const root = await testProject(t, { stack: ['nodejs', 'python'], syncSkills: false });
  const opened = await inspectProject({ projectRoot: root });
  // The decision is offered as a warning, never a reason to repair the Stack.
  assert.deepEqual(opened.diagnostics, []);
  const decisions = opened.warnings.filter(({ code }) => code === 'STACK_SECTION_DECISION_PENDING');
  assert.deepEqual(decisions.map(({ details }) => details.sources), [['component:nodejs', 'component:python']]);
  const checked = await checkProject({ projectRoot: root });
  assert.equal(checked.stack, 'valid');
  assert.equal(checked.status, 'attention');
  assert.equal(checked.diagnostics[0].code, 'STACK_SECTION_DECISION_PENDING');
  assert.match(checked.guidance, /Author one complete project `## Connected development` section/u);
  assert.match(checked.guidance, /`component:python` proposes:[\s\S]*Default package type: `pip`/u);
});
