import { execFile } from 'node:child_process';
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { syncProjectSkills } from '../src/index/agent-skills.js';
import { COLLABORATION_SKELETON_SOURCE } from '../src/index/collaboration.js';
import { CURRENT_PROJECT_FORMAT_VERSION } from '../src/index/project-format.js';
import { addStackPieces, readStack } from '../src/index/stack.js';

const exec = promisify(execFile);
const catalogRoot = path.resolve('packages/genesis-stack');
const externalSkillStackFixture = path.resolve('test/fixtures/external-skill-stack');
const usageWebFixtures = path.resolve('test/fixtures/usage-web');

export async function testProject(t, {
  blueprint = 'A small application.',
  files = {},
  stack = ['nodejs'],
  commands = [],
  environmentDefaults = null,
  environmentFiles = null,
  sections = [],
  resources = null,
  projectFormatVersion = CURRENT_PROJECT_FORMAT_VERSION,
  stackPackages = ['genesis-stack'],
  materializeContracts = true,
  syncSkills = true,
} = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await exec('git', ['init', '--quiet'], { cwd: root });
  if (stackPackages.includes('genesis-stack')) {
    const installedCatalog = path.join(root, 'node_modules/genesis-stack');
    await cp(catalogRoot, installedCatalog, { recursive: true });
  }
  if (stackPackages.includes('external-skill-stack')) {
    await cp(
      externalSkillStackFixture,
      path.join(root, 'node_modules/external-skill-stack'),
      { recursive: true },
    );
  }
  await mkdir(path.join(root, 'genesis'), { recursive: true });
  if (projectFormatVersion !== null) {
    await writeFile(path.join(root, 'genesis/version'), `${projectFormatVersion}\n`);
  }
  await writeFile(path.join(root, 'genesis/blueprint.md'), `# Blueprint\n\n${blueprint}\n`);
  if (projectFormatVersion !== null && projectFormatVersion >= 3) {
    await writeFile(
      path.join(root, 'genesis/collaboration.md'),
      COLLABORATION_SKELETON_SOURCE,
    );
  }
  await writeFile(path.join(root, 'genesis/engineering.md'), [
    '# Engineering approach',
    '',
    '## Profile',
    '',
    '- `focused.v1`',
    '',
    '## Project requirements',
    '',
    '- Nothing.',
    '',
  ].join('\n'));
  await writeFile(path.join(root, 'genesis/stack.md'), [
    '# Stack',
    ...(stackPackages.length > 0
      ? ['', '## Stack packages', ...stackPackages.map((name) => `- \`${name}\``)]
      : []),
    '',
    '## Components',
    ...(materializeContracts ? [] : stack.map((id) => `- \`${id}\``)),
    ...(resources === null ? [] : ['', '## Resources', '', ...resources]),
    ...(environmentDefaults === null ? [] : ['', '## Environment defaults', '', ...environmentDefaults]),
    ...(environmentFiles === null ? [] : ['', '## Environment files', '', ...environmentFiles]),
    ...(commands.length ? ['', '## Verification', '', ...commands] : []),
    ...sections.flatMap(({ name, lines }) => ['', `## ${name}`, '', ...lines]),
    '',
  ].join('\n'));
  for (const [file, source] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), source);
  }
  if (materializeContracts && stack.length > 0) {
    await addStackPieces({ pieces: stack, projectRoot: root, stackPackages });
  }
  if (syncSkills) await syncProjectSkills({ projectRoot: root, stack: await readStack(root) });
  return root;
}

export async function writeSubsystemMap(root, entries) {
  await writeFile(path.join(root, 'genesis/subsystems.md'), '# Subsystems\n\n' + entries.map(([id, modules, sourceRoot]) =>
    `## \`${id}\` ${id}\n\nOwns ${id}.\n\n### Source\n- Directory \`${sourceRoot}\`\n\n### Program\n${modules.map((file) => `- \`${file}\``).join('\n') || '- Nothing.'}\n\n### Data owned\n- Nothing.\n\n### Data used\n- Nothing.\n`
  ).join('\n'));
}

/** A project holding one `test/fixtures/usage-web/<language>` fixture; shebang files are executable. */
export async function usageWebProject(t, language, { ignored = true, files: extra = {} } = {}) {
  const directory = path.join(usageWebFixtures, language);
  const files = {};
  for (const entry of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) files[path.relative(directory, path.join(entry.parentPath, entry.name))] = await readFile(path.join(entry.parentPath, entry.name), 'utf8');
  }
  const root = await testProject(t, {
    stack: [language === 'javascript' ? 'nodejs' : language],
    files: { ...files, ...(ignored ? { '.gitignore': '/.genesis/call-web.json\n' } : {}), ...extra },
  });
  for (const [file, source] of Object.entries(files)) if (source.startsWith('#!')) await chmod(path.join(root, file), 0o755);
  return root;
}
