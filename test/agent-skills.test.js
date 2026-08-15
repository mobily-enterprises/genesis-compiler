import assert from 'node:assert/strict';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  inspectProjectSkills,
  syncProjectSkills,
} from '../src/index/agent-skills.js';
import { checkProject } from '../src/index/check.js';
import { addStackPieces, readStack } from '../src/index/stack.js';
import { testProject } from './helpers.js';

const CORE_SKILLS = ['genesis-deslop', 'genesis-program', 'genesis-project'];

test('an initialized project contains standard Genesis Agent Skills and managed metadata', async (t) => {
  const root = await testProject(t, { stack: [] });
  const manifest = JSON.parse(await readFile(
    path.join(root, '.agents/skills/.genesis-managed.json'),
    'utf8',
  ));

  assert.deepEqual(Object.keys(manifest.skills).sort(), CORE_SKILLS);
  for (const name of CORE_SKILLS) {
    assert.match(
      await readFile(path.join(root, `.agents/skills/${name}/SKILL.md`), 'utf8'),
      new RegExp(`^---\\nname: ${name}\\n`, 'u'),
    );
    await access(path.join(root, `.agents/skills/${name}/agents/openai.yaml`));
  }
  await assert.rejects(access(path.join(root, '.agents/skills/nodejs/SKILL.md')));
});

test('selecting JSKIT installs its authoritative complete skill directory', async (t) => {
  const root = await testProject(t, { stack: [] });
  const result = await addStackPieces({ pieces: ['jskit'], projectRoot: root });

  assert.equal(result.changedFiles.includes('.agents/skills/jskit/SKILL.md'), true);
  for (const file of [
    'SKILL.md',
    'agents/openai.yaml',
    'references/app-operations.md',
    'references/crud-operations.md',
    'references/material-3.md',
    'references/ui-operations.md',
  ]) await access(path.join(root, '.agents/skills/jskit', file));
  assert.match(
    await readFile(path.join(root, '.agents/skills/jskit/references/material-3.md'), 'utf8'),
    /shared action\s+feedback\/snackbar path/u,
  );
  const inspected = await inspectProjectSkills({ projectRoot: root, stack: await readStack(root) });
  assert.equal(inspected.status, 'current');
  assert.equal(inspected.skills.some(({ name }) => name === 'jskit'), true);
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

test('skill synchronization preserves an unmanaged project skill with a selected name', async (t) => {
  const root = await testProject(t, { stack: [] });
  const directory = path.join(root, '.agents/skills/jskit');
  const source = `---
name: jskit
description: Project-owned JSKIT instructions.
---

# Project JSKIT
`;
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'SKILL.md'), source);

  const result = await addStackPieces({ pieces: ['jskit'], projectRoot: root });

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
  const root = await testProject(t, { stack: ['nodejs', 'jskit'] });
  await writeFile(path.join(root, 'genesis/stack.md'), '# Stack\n\n## Components\n');

  const result = await syncProjectSkills({ projectRoot: root, stack: await readStack(root) });

  assert.equal(result.changedFiles.includes('.agents/skills/jskit/SKILL.md'), true);
  await assert.rejects(access(path.join(root, '.agents/skills/jskit/SKILL.md')));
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
