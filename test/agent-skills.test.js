import assert from 'node:assert/strict';
import { access, chmod, lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  inspectProjectSkills,
  syncProjectSkills,
} from '../src/index/agent-skills.js';
import { initializeProject } from '../src/index/init.js';
import { checkProject } from '../src/index/check.js';
import { addStackPieces, readStack } from '../src/index/stack.js';
import { testProject } from './helpers.js';

const CORE_SKILLS = ['genesis-deslop', 'genesis-program', 'genesis-project'];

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

  const result = await syncProjectSkills({ projectRoot: root, stack: await readStack(root) });
  const inspected = await inspectProjectSkills({ projectRoot: root, stack: await readStack(root) });
  const repaired = JSON.parse(await readFile(manifestPath, 'utf8'));

  assert.equal(result.diagnostics.some(({ code }) => code === 'AGENT_SKILL_CUSTOMIZED'), false);
  assert.notEqual(repaired.skills['genesis-project'].hash, `sha256:${'0'.repeat(64)}`);
  assert.equal(inspected.status, 'current');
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
