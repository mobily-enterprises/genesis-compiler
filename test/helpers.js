import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { syncProjectSkills } from '../src/index/agent-skills.js';
import { readStack } from '../src/index/stack.js';

const exec = promisify(execFile);

export async function testProject(t, {
  blueprint = 'A small application.',
  files = {},
  stack = ['nodejs'],
  commands = [],
  environmentDefaults = null,
  environmentFiles = null,
  deployment = null,
  workspaceSetup = null,
  launch = null,
  resources = null,
  syncSkills = true,
} = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await exec('git', ['init', '--quiet'], { cwd: root });
  await mkdir(path.join(root, 'genesis'), { recursive: true });
  await writeFile(path.join(root, 'genesis/blueprint.md'), `# Blueprint\n\n${blueprint}\n`);
  await writeFile(path.join(root, 'genesis/stack.md'), [
    '# Stack',
    '',
    '## Components',
    ...stack.map((id) => `- \`${id}\``),
    ...(resources === null ? [] : ['', '## Resources', '', ...resources]),
    ...(environmentDefaults === null ? [] : ['', '## Environment defaults', '', ...environmentDefaults]),
    ...(environmentFiles === null ? [] : ['', '## Environment files', '', ...environmentFiles]),
    ...(workspaceSetup === null ? [] : ['', '## Workspace setup', '', ...workspaceSetup]),
    ...(commands.length ? ['', '## Commands', '', ...commands] : []),
    ...(launch === null ? [] : ['', '## Launch', '', ...launch]),
    ...(deployment === null ? [] : ['', '## Deployment', '', ...deployment]),
    '',
  ].join('\n'));
  for (const [file, source] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), source);
  }
  if (syncSkills) await syncProjectSkills({ projectRoot: root, stack: await readStack(root) });
  return root;
}
