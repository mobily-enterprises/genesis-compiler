import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { classifyProjectKind } from '../src/index/project-files.js';

const exec = promisify(execFile);

test('project kind ignores Genesis setup and dependency files but detects implementation', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-project-kind-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await exec('git', ['init', '--quiet'], { cwd: root });

  const setupFiles = {
    '.agents/skills/genesis-project/SKILL.md': '# Skill\n',
    '.codex/hooks.json': '{}\n',
    '.genesis/machine-city.json': '{}\n',
    '.opencode/plugins/genesis-project-guidance.js': 'export const plugin = true;\n',
    'genesis/blueprint.md': '# Blueprint\n',
    'node_modules/example/index.js': 'export const dependency = true;\n',
  };
  for (const [file, source] of Object.entries(setupFiles)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), source);
  }

  assert.equal(await classifyProjectKind({ projectRoot: root }), 'new');
  assert.equal(await classifyProjectKind({
    projectRoot: root,
    stackComponents: [{ id: 'nodejs' }],
  }), 'existing');

  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'src/records.custom'), 'existing project content\n');
  assert.equal(await classifyProjectKind({ projectRoot: root }), 'existing');
});
