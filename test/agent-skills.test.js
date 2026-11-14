import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, chmod, cp, lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { generatePrompt, getContext, inspectSkills, projectSessionContext, syncSkills } from '../src/index.js';

import {
  CORE_SKILL_NAMES,
  inspectProjectSkills,
  syncProjectSkills,
} from '../src/index/agent-skills.js';
import { initializeProject } from '../src/index/init.js';
import { checkProject } from '../src/index/check.js';
import { addStackPieces, readStack } from '../src/index/stack.js';
import { runCliInProcess, testProject } from './helpers.js';

const CORE_SKILLS = [
  'genesis-data-pass',
  'genesis-deslop',
  'genesis-identity-pass',
  'genesis-master-pass',
  'genesis-program',
  'genesis-project',
  'genesis-quality-pass',
  'genesis-review',
  'genesis-security-pass',
  'genesis-speed-pass',
  'genesis-ui-pass',
  'genesis-ux-pass',
];
const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../bin/genesis.js', import.meta.url));

async function skillTreeModes(directory) {
  const entries = [];
  async function visit(location) {
    const info = await lstat(location);
    entries.push({ location, mode: info.mode & 0o777, directory: info.isDirectory() });
    if (!info.isDirectory()) return;
    for (const entry of await readdir(location)) await visit(path.join(location, entry));
  }
  await visit(directory);
  return entries;
}

test('an initialized project contains standard Genesis Agent Skills and managed metadata', async (t) => {
  const root = await testProject(t, { stack: [] });
  const manifest = JSON.parse(await readFile(
    path.join(root, '.agents/skills/.genesis-managed.json'),
    'utf8',
  ));

  assert.deepEqual(Object.keys(manifest.skills).sort(), CORE_SKILLS);
  for (const name of CORE_SKILLS) {
    const source = await readFile(path.join(root, `.agents/skills/${name}/SKILL.md`), 'utf8');
    assert.match(source, new RegExp(`^---\\nname: ${name}\\n`, 'u'));
    if (name !== 'genesis-program') {
      assert.match(source, /Read the repository-root `package\.json`/u);
      assert.match(source, /manifest's `name` is `genesis-compiler`/u);
      assert.match(source, /npm exec --no -- genesis\s+<arguments>/u);
      assert.match(source, /Otherwise, do not try `npm exec`/u);
      assert.match(source, /command -v genesis/u);
      assert.match(source, /Do not use a[\s\S]+`genesis --version` as an availability probe/u);
      assert.match(source, /Never install or update Genesis/u);
      assert.match(source, /Follow the configured Collaboration approach for user-facing updates/u);
      assert.doesNotMatch(source, /otherwise-required work update about\s+using Genesis/u);
      assert.match(source, /Successful invocation resolution is routine/u);
      assert.match(source, /never describe direct `PATH` use as a fallback/u);
      assert.match(source, /only when resolution fails or the user\s+explicitly asks/u);
    }
    await access(path.join(root, `.agents/skills/${name}/agents/openai.yaml`));
  }
  await assert.rejects(access(path.join(root, '.agents/skills/nodejs/SKILL.md')));
});

test('Genesis-managed project files honor a shared-workspace umask', async (t) => {
  const previousUmask = process.umask(0o007);
  let root;
  try {
    root = await testProject(t, { stack: [], syncSkills: false });
    await rm(path.join(root, 'genesis'), { force: true, recursive: true });
    await initializeProject({ projectRoot: root });
  } finally {
    process.umask(previousUmask);
  }
  const entries = (await Promise.all([
    '.agents/skills',
    '.codex',
    'genesis',
  ].map((relative) => skillTreeModes(path.join(root, relative))))).flat();

  assert.equal(entries.length > 1, true);
  for (const entry of entries) {
    assert.equal(entry.mode & 0o007, 0, entry.location);
    assert.equal(entry.mode & 0o060, 0o060, entry.location);
    if (entry.directory) assert.equal(entry.mode & 0o010, 0o010, entry.location);
  }
});

test('a Stack package may install an externally owned complete skill directory', async (t) => {
  const stackPackages = ['external-skill-stack'];
  const root = await testProject(t, { stack: [], stackPackages });
  const result = await addStackPieces({ pieces: ['example-framework'], projectRoot: root, stackPackages });

  assert.equal(result.changedFiles.includes('.agents/skills/example-framework/SKILL.md'), true);
  for (const file of [
    'SKILL.md',
    'agents/openai.yaml',
    'references/operations.md',
  ]) await access(path.join(root, '.agents/skills/example-framework', file));
  assert.match(
    await readFile(path.join(root, '.agents/skills/example-framework/references/operations.md'), 'utf8'),
    /complete\s+directory/u,
  );
  const inspected = await inspectProjectSkills({ projectRoot: root, stack: await readStack(root) });
  assert.equal(inspected.status, 'current');
  assert.equal(inspected.skills.some(({ name }) => name === 'example-framework'), true);
});

test('check reports a missing local Markdown reference in a managed skill', async (t) => {
  const root = await testProject(t, { stack: [] });
  const skill = path.join(root, '.agents/skills/genesis-program/SKILL.md');
  await writeFile(skill, `${await readFile(skill, 'utf8')}\n[Missing](references/missing.md)\n`);

  const result = await checkProject({ projectRoot: root });
  const diagnostic = result.diagnostics.find(({ code }) => code === 'AGENT_SKILL_INVALID');
  const [reference] = diagnostic.details.references;

  assert.equal(result.status, 'invalid');
  assert.equal(result.skills, 'invalid');
  assert.equal(Number.isInteger(reference.line), true);
  assert.equal(reference.path, 'SKILL.md');
  assert.equal(reference.reason, 'missing');
  assert.equal(reference.target, 'references/missing.md');
});

test('check reports a local Markdown reference whose target disappeared after an earlier check of the same text', async (t) => {
  const root = await testProject(t, { stack: [] });
  const skillRoot = path.join(root, '.agents/skills/genesis-program');
  const notes = path.join(skillRoot, 'references/notes.md');
  await mkdir(path.dirname(notes), { recursive: true });
  await writeFile(notes, '# Notes\n');
  const skill = path.join(skillRoot, 'SKILL.md');
  await writeFile(skill, `${await readFile(skill, 'utf8')}\n[Notes](references/notes.md)\n`);

  const before = await checkProject({ projectRoot: root });
  await rm(notes);
  const after = await checkProject({ projectRoot: root });
  const diagnostic = after.diagnostics.find(({ code }) => code === 'AGENT_SKILL_INVALID');

  assert.equal(before.diagnostics.some(({ code }) => code === 'AGENT_SKILL_INVALID'), false);
  assert.equal(after.skills, 'invalid');
  assert.deepEqual(
    diagnostic.details.references.map(({ path: file, reason, target }) => ({ file, reason, target })),
    [{ file: 'SKILL.md', reason: 'missing', target: 'references/notes.md' }],
  );
});

test('check rejects a local Markdown reference that escapes the managed skill root', async (t) => {
  const root = await testProject(t, { stack: [] });
  const skill = path.join(root, '.agents/skills/genesis-program/SKILL.md');
  const outside = path.join(root, '.agents/reference/autogen/PATTERN_INDEX.md');
  await mkdir(path.dirname(outside), { recursive: true });
  await writeFile(outside, '# Outside the skill\n');
  await writeFile(
    skill,
    `${await readFile(skill, 'utf8')}\n[Pattern index](../../reference/autogen/PATTERN_INDEX.md)\n`,
  );

  const result = await checkProject({ projectRoot: root });
  const diagnostic = result.diagnostics.find(({ code }) => code === 'AGENT_SKILL_INVALID');
  const [reference] = diagnostic.details.references;

  assert.equal(result.status, 'invalid');
  assert.equal(result.skills, 'invalid');
  assert.equal(reference.reason, 'outside-skill');
  assert.equal(reference.target, '../../reference/autogen/PATTERN_INDEX.md');
});

test('skill synchronization preserves a locally customized managed skill', async (t) => {
  const root = await testProject(t, { stack: [] });
  const location = path.join(root, '.agents/skills/genesis-deslop/SKILL.md');
  const customized = `${await readFile(location, 'utf8')}\nProject cleanup rule.\n`;
  await writeFile(location, customized);

  const result = await syncProjectSkills({ projectRoot: root, stack: await readStack(root) });
  const inspected = await inspectProjectSkills({ projectRoot: root, stack: await readStack(root) });

  assert.equal(await readFile(location, 'utf8'), customized);
  assert.equal(result.diagnostics.some(({ code }) => code === 'AGENT_SKILL_CUSTOMIZED'), true);
  assert.equal(inspected.status, 'customized');
});

test('skill synchronization repairs stale ownership metadata for an authoritative current copy', async (t) => {
  const root = await testProject(t, { stack: [] });
  const manifestPath = path.join(root, '.agents/skills/.genesis-managed.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.skills['genesis-project'].hash = `sha256:${'0'.repeat(64)}`;
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  assert.equal((await inspectSkills({ projectRoot: root })).status, 'outdated');

  const result = await syncProjectSkills({ projectRoot: root, stack: await readStack(root) });
  const inspected = await inspectProjectSkills({ projectRoot: root, stack: await readStack(root) });
  const repaired = JSON.parse(await readFile(manifestPath, 'utf8'));

  assert.equal(result.diagnostics.some(({ code }) => code === 'AGENT_SKILL_CUSTOMIZED'), false);
  assert.notEqual(repaired.skills['genesis-project'].hash, `sha256:${'0'.repeat(64)}`);
  assert.equal(inspected.status, 'current');
  assert.deepEqual(result.changedFiles, ['.agents/skills/.genesis-managed.json']);
});

test('CLI and API detect an installed package upgrade and explicitly synchronize only managed skills', async (t) => {
  const root = await testProject(t, {
    stack: ['example-framework'],
    stackPackages: ['external-skill-stack'],
    commands: ['- Verify `sentinel`: `node` `-e` `require("fs").writeFileSync("verification-ran", "yes")`'],
  });
  const relativeSkill = '.agents/skills/example-framework/SKILL.md';
  const skillPath = path.join(root, relativeSkill);
  const original = await readFile(skillPath, 'utf8');
  const expected = `${original}\nUse the updated package guidance.\n`;
  await writeFile(path.join(root, 'node_modules/external-skill-stack/skills/example-framework/SKILL.md'), expected);
  const manifestPath = path.join(root, '.agents/skills/.genesis-managed.json');
  const originalManifest = await readFile(manifestPath, 'utf8');
  const projectFiles = ['blueprint.md', 'collaboration.md', 'engineering.md', 'stack.md', 'version'];
  const projectBefore = await Promise.all(projectFiles.map((name) => readFile(path.join(root, 'genesis', name), 'utf8')));

  const inspection = await inspectSkills({ projectRoot: root });
  assert.equal(inspection.status, 'outdated');
  assert.equal(inspection.skills.find(({ name }) => name === 'example-framework').status, 'outdated');
  assert.equal(inspection.diagnostics[0].code, 'AGENT_SKILL_OUTDATED');
  const checked = await checkProject({ projectRoot: root });
  assert.equal(checked.skills, 'outdated');
  assert.equal(checked.status, 'attention');
  assert.match(checked.guidance, /genesis skills sync/u);
  const context = await getContext({ paths: ['.'], projectRoot: root });
  const session = await projectSessionContext({ projectRoot: root });
  for (const result of [context, session]) {
    assert.equal(result.warnings.some(({ code }) => code === 'AGENT_SKILL_OUTDATED'), true);
  }
  assert.match(session.output, /genesis skills sync/u);
  for (const command of [['check'], ['inspect', 'skills'], ['context', '.']]) {
    const plain = await runCliInProcess([...command, '--project-root', root]);
    assert.equal(plain.code, 0, plain.stderr);
    assert.match(plain.stdout + plain.stderr, /AGENT_SKILL_OUTDATED/u);
    assert.match(plain.stdout + plain.stderr, /genesis skills sync/u);
  }
  const json = await runCliInProcess(['inspect', 'skills', '--project-root', root, '--json']);
  assert.equal(json.code, 0, json.stderr);
  const { inspection: target, ...cliInspection } = JSON.parse(json.stdout);
  assert.equal(target, 'skills');
  assert.deepEqual(cliInspection, inspection);
  assert.equal(json.stderr, '');
  assert.equal(await readFile(skillPath, 'utf8'), original);
  assert.equal(await readFile(manifestPath, 'utf8'), originalManifest);

  // The real binary, once, proves the skills command end to end.
  const synced = await exec(process.execPath, [cli, 'skills', 'sync', '--project-root', root, '--json']);
  const result = JSON.parse(synced.stdout);
  assert.equal(result.status, 'updated');
  assert.equal(result.inspection.status, 'current');
  assert.equal(result.changedFiles.includes(relativeSkill), true);
  assert.equal(result.changedFiles.every((file) => file.startsWith('.agents/skills/')), true);
  assert.equal(await readFile(skillPath, 'utf8'), expected);
  const repeated = await syncSkills({ projectRoot: root });
  assert.equal(repeated.status, 'unchanged');
  assert.deepEqual(repeated.changedFiles, []);
  assert.equal(repeated.inspection.status, 'current');
  const plainSync = await runCliInProcess(['skills', 'sync', '--project-root', root]);
  assert.equal(plainSync.code, 0, plainSync.stderr);
  assert.match(plainSync.stdout, /skills: unchanged/u);
  assert.deepEqual(await Promise.all(projectFiles.map((name) => readFile(path.join(root, 'genesis', name), 'utf8'))), projectBefore);
  for (const absent of ['.genesis', '.codex', '.opencode', 'verification-ran']) {
    await assert.rejects(access(path.join(root, absent)), { code: 'ENOENT' });
  }
});

test('upgrading a skill package preserves both customized and unmanaged project copies', async (t) => {
  for (const ownership of ['customized', 'unmanaged']) {
    const root = await testProject(t, {
      stack: ['example-framework'],
      stackPackages: ['external-skill-stack'],
    });
    const location = path.join(root, '.agents/skills/example-framework/SKILL.md');
    const original = await readFile(location, 'utf8');
    const custom = `${original}\nKeep this project-specific instruction.\n`;
    await writeFile(location, custom);
    await writeFile(path.join(root, 'node_modules/external-skill-stack/skills/example-framework/SKILL.md'), `${original}\nNew upstream instruction.\n`);
    if (ownership === 'unmanaged') {
      const manifestPath = path.join(root, '.agents/skills/.genesis-managed.json');
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      delete manifest.skills['example-framework'];
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    }
    const before = await inspectSkills({ projectRoot: root });
    assert.equal(before.skills.find(({ name }) => name === 'example-framework').status, ownership);
    const result = await syncSkills({ projectRoot: root });
    assert.equal(result.inspection.status, 'customized');
    assert.equal(result.changedFiles.includes('.agents/skills/example-framework/SKILL.md'), false);
    assert.equal(await readFile(location, 'utf8'), custom);
  }
});

test('a project-pinned compiler owns its skills even when a different compiler embeds the API', async (t) => {
  const root = await testProject(t, { stack: [] });
  const pinned = path.join(root, 'node_modules/genesis-compiler');
  await mkdir(pinned, { recursive: true });
  await writeFile(path.join(pinned, 'package.json'), JSON.stringify({ name: 'genesis-compiler', version: '1.0.0' }));
  await cp(new URL('../skills/', import.meta.url), path.join(pinned, 'skills'), { recursive: true });
  const location = path.join(pinned, 'skills/genesis-project/SKILL.md');
  const expected = `${await readFile(location, 'utf8')}\nGuidance from the project-pinned release.\n`;
  await writeFile(location, expected);
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ dependencies: { 'genesis-compiler': '1.0.0' } }));

  assert.equal((await inspectSkills({ projectRoot: root })).status, 'outdated');
  const result = await syncSkills({ projectRoot: root });
  assert.equal(result.inspection.status, 'current');
  assert.equal(await readFile(path.join(root, '.agents/skills/genesis-project/SKILL.md'), 'utf8'), expected);

  await rm(pinned, { recursive: true });
  await assert.rejects(syncSkills({ projectRoot: root }), { code: 'AGENT_SKILL_UNAVAILABLE' });
  assert.equal(await readFile(path.join(root, '.agents/skills/genesis-project/SKILL.md'), 'utf8'), expected);
});

test('a project pinned to an older compiler is planned the core skills its release has, so it needs no preparation', async (t) => {
  const root = await testProject(t, { stack: [] });
  const pinned = path.join(root, 'node_modules/genesis-compiler');
  // genesis-compiler 1.10.19 predates the identity, quality and data passes: its skills folder holds these four.
  const release = ['genesis-deslop', 'genesis-program', 'genesis-project', 'genesis-ui-pass'];
  await mkdir(path.join(pinned, 'skills'), { recursive: true });
  for (const name of release) {
    await cp(new URL(`../skills/${name}/`, import.meta.url), path.join(pinned, 'skills', name), { recursive: true });
  }
  await writeFile(path.join(pinned, 'package.json'), JSON.stringify({ name: 'genesis-compiler', version: '1.10.19' }));
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ devDependencies: { 'genesis-compiler': '1.10.19' } }));

  const result = await syncSkills({ projectRoot: root });
  assert.deepEqual(result.skills, release);
  assert.equal(result.inspection.status, 'current');
  assert.deepEqual(result.inspection.diagnostics, []);
  // The newer copies this compiler installed before the pin are released, never kept or borrowed.
  const installed = await readdir(path.join(root, '.agents/skills'), { withFileTypes: true });
  assert.deepEqual(installed.filter((entry) => entry.isDirectory()).map(({ name }) => name).sort(), release);
  const session = await projectSessionContext({ projectRoot: root });
  assert.deepEqual(session.warnings.filter(({ code }) => String(code).startsWith('AGENT_SKILL')), []);
  const prompt = await generatePrompt({ projectRoot: root, task: 'deslop' });
  assert.match(prompt.prompt, /`genesis-deslop` —/u);
  assert.doesNotMatch(prompt.prompt, /genesis-identity-pass/u);

  // A pinned package without its skills folder is a broken install, which preparation restores.
  await rm(path.join(pinned, 'skills'), { recursive: true });
  await assert.rejects(syncSkills({ projectRoot: root }), { code: 'AGENT_SKILL_UNAVAILABLE' });
});

// A project's core skills are its Genesis's skills folder, so this release's folder must hold exactly its own list.
test('this compiler\'s skills folder holds exactly its core skills', async () => {
  assert.deepEqual([...CORE_SKILL_NAMES].sort(), CORE_SKILLS);
  assert.deepEqual((await readdir(new URL('../skills/', import.meta.url))).sort(), CORE_SKILLS);
});

test('shared group ACL execute bits do not turn a non-executable skill document into a customization', async (t) => {
  const root = await testProject(t, { stack: [] });
  const skill = path.join(root, '.agents/skills/genesis-project/SKILL.md');
  await chmod(skill, 0o670);

  const inspected = await inspectProjectSkills({ projectRoot: root, stack: await readStack(root) });

  assert.equal(inspected.status, 'current');
  assert.equal(inspected.diagnostics.length, 0);
});

test('skill synchronization preserves an unmanaged project skill with a selected name', async (t) => {
  const stackPackages = ['external-skill-stack'];
  const root = await testProject(t, { stack: [], stackPackages });
  const directory = path.join(root, '.agents/skills/example-framework');
  const source = `---
name: example-framework
description: Project-owned framework instructions.
---

# Project framework
`;
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'SKILL.md'), source);

  const result = await addStackPieces({ pieces: ['example-framework'], projectRoot: root, stackPackages });

  assert.equal(await readFile(path.join(directory, 'SKILL.md'), 'utf8'), source);
  assert.equal(result.diagnostics.some(({ code }) => code === 'AGENT_SKILL_EXTERNAL'), true);
});

test('selecting Vue does not install over an unmanaged stock Vue skill', async (t) => {
  const root = await testProject(t, { stack: [] });
  const directory = path.join(root, '.agents/skills/vue');
  const source = `---
name: vue
description: Stock Vue instructions owned outside Genesis.
---

# Stock Vue
`;
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'SKILL.md'), source);

  await addStackPieces({ pieces: ['vue'], projectRoot: root });

  assert.equal(await readFile(path.join(directory, 'SKILL.md'), 'utf8'), source);
  const manifest = JSON.parse(await readFile(
    path.join(root, '.agents/skills/.genesis-managed.json'),
    'utf8',
  ));
  assert.equal(Object.hasOwn(manifest.skills, 'vue'), false);
  assert.deepEqual((await readStack(root)).components.map(({ id }) => id), ['nodejs', 'vue']);
});

test('deselecting a Stack component removes only its unmodified managed skill', async (t) => {
  const root = await testProject(t, {
    stack: ['example-framework'],
    stackPackages: ['external-skill-stack'],
  });
  await writeFile(path.join(root, 'genesis/stack.md'), '# Stack\n\n## Components\n');

  const result = await syncProjectSkills({ projectRoot: root, stack: await readStack(root) });

  assert.equal(result.changedFiles.includes('.agents/skills/example-framework/SKILL.md'), true);
  await assert.rejects(access(path.join(root, '.agents/skills/example-framework/SKILL.md')));
  await access(path.join(root, '.agents/skills/genesis-project/SKILL.md'));
});

test('check reports an invalid selected Agent Skill', async (t) => {
  const root = await testProject(t, { stack: [] });
  const skill = path.join(root, '.agents/skills/genesis-program/SKILL.md');
  await writeFile(skill, '');

  const result = await checkProject({ projectRoot: root });

  assert.equal(result.status, 'invalid');
  assert.equal(result.skills, 'invalid');
  assert.equal(result.diagnostics.some(({ code }) => code === 'AGENT_SKILL_INVALID'), true);
});
