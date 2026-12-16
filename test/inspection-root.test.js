import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, cp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import {
  check,
  generatePrompt,
  getContext,
  initialize,
  inspectSkills,
  inspectCollaboration,
  inspectPasses,
  inspectProject,
  inspectSubsystems,
  setProcessStarter,
  syncSkills,
} from '../src/index.js';
import { gitVisibleFileChanges } from '../src/index/project-files.js';
import { changedSince } from '../src/index/source-size.js';
import { hostStarter, runCliInProcess, testProject, writeSubsystemMap } from './helpers.js';

const exec = promisify(execFile);
const git = (root, args) => exec('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root });

// The inspections a host repeats for a project root it already knows, such as on every page of a session.
const INSPECTIONS = { inspectProject, inspectPasses, inspectCollaboration, inspectSubsystems };

async function readyProject(t) {
  const root = await testProject(t, {
    files: {
      'src/value.js': 'export const value = 1;\n',
      'genesis/program/values/read.md': '# Read a value\n\n## Sources\n\n- Main: `src/value.js`\n\n## Public contract\n\nReturns the value.\n',
    },
  });
  await writeSubsystemMap(root, [['values', ['genesis/program/values/read.md'], '.']]);
  await initialize({ projectRoot: root });
  return root;
}

/** Runs `operation` with a recording host starter and returns its result and the Git root discoveries it started. */
async function discoveries(operation) {
  const calls = [];
  const previous = setProcessStarter(hostStarter(calls));
  try {
    const result = await operation();
    return { result, discoveries: calls.filter(({ args }) => args.includes('--show-toplevel')).length };
  } finally {
    setProcessStarter(previous);
  }
}

test('directory root mode answers as repository mode, without asking Git for the root', async (t) => {
  const root = await readyProject(t);
  for (const [name, inspect] of Object.entries(INSPECTIONS)) {
    const repository = await discoveries(() => inspect({ projectRoot: root }));
    const directory = await discoveries(() => inspect({ projectRoot: root, rootMode: 'directory' }));
    assert.deepEqual(directory.result, repository.result, name);
    // Repository mode stays the default, and discovers the root once, however many parts of the project it reads.
    assert.equal(repository.discoveries, 1, `${name} in repository mode`);
    assert.equal(directory.discoveries, 0, `${name} in directory mode`);
  }
  assert.equal((await inspectProject({ projectRoot: root, rootMode: 'directory' })).state, 'ready');
});

test('directory root mode needs an explicit absolute directory, and no other root mode exists', async (t) => {
  const root = await readyProject(t);
  for (const [name, inspect] of Object.entries(INSPECTIONS)) {
    await assert.rejects(inspect({ projectRoot: 'relative/project', rootMode: 'directory' }), TypeError, name);
    await assert.rejects(inspect({ projectRoot: root, rootMode: 'nearest' }), /rootMode must be repository or directory/u, name);
  }
});

// 16 Dec 2026: a host moved one Genesis project into `public/` of another project's repository, which has its own
// Genesis files at its root. Skills sync, and every operation that found the project by asking Git for the worktree,
// wrote and read the outer project instead. Directory root mode takes the nested folder as the project, and the Git
// answers that name paths from the repository's root (status, diff) are named from the project.
test('a project nested inside another project\'s repository is its own project in directory root mode', async (t) => {
  const outer = await testProject(t, { blueprint: 'The outer application.' });
  const made = await testProject(t, { blueprint: 'The nested application.', files: { 'src/value.js': 'export const value = 1;\n' } });
  const nested = path.join(outer, 'public');
  await cp(made, nested, { recursive: true, filter: (source) => path.basename(source) !== '.git' });
  for (const copy of ['.agents', '.claude', '.opencode']) await rm(path.join(nested, copy), { recursive: true, force: true });
  await git(outer, ['add', '-A']);
  await git(outer, ['commit', '-q', '-m', 'Nest a project']);
  const base = (await git(outer, ['rev-parse', 'HEAD'])).stdout.trim();
  const scope = { projectRoot: nested, rootMode: 'directory' };
  const exists = (file) => access(file).then(() => true, () => false);
  const outerManifest = await readFile(path.join(outer, '.agents/skills/.genesis-managed.json'), 'utf8');

  // Skills sync writes the nested project's copies, the OpenCode plugin included, and leaves the outer project's alone.
  const synced = await syncSkills(scope);
  assert.ok(synced.changedFiles.includes('.agents/skills/genesis-project/SKILL.md'), synced.changedFiles.join(', '));
  assert.ok(await exists(path.join(nested, '.agents/skills/genesis-project/SKILL.md')));
  assert.ok(await exists(path.join(nested, '.opencode/plugins/genesis-project-guidance.js')));
  assert.equal(await readFile(path.join(outer, '.agents/skills/.genesis-managed.json'), 'utf8'), outerManifest);
  assert.equal((await inspectSkills(scope)).status, 'current');

  // The command line takes the same root mode.
  await rm(path.join(nested, '.agents/skills/genesis-review'), { recursive: true });
  const cli = await runCliInProcess(['skills', 'sync', '--root-mode', 'directory', '--project-root', nested, '--json']);
  assert.equal(cli.code, 0, cli.stderr);
  assert.ok(await exists(path.join(nested, '.agents/skills/genesis-review/SKILL.md')));

  // Prompts, checks and context read the nested project, its paths named from it.
  const { prompt } = await generatePrompt({ ...scope, task: 'work' });
  assert.match(prompt, /The nested application\./u);
  assert.doesNotMatch(prompt, /The outer application\./u);
  assert.equal((await check(scope)).blueprint, 'valid');
  assert.ok(await getContext({ ...scope, paths: ['src/value.js'] }));

  // Git's status and diff name the nested project's files from the project, never from the repository's root.
  await writeFile(path.join(nested, 'src/value.js'), 'export const value = 2;\n');
  const changes = await gitVisibleFileChanges(nested);
  assert.ok(changes.changed.includes('src/value.js'), changes.changed.join(', '));
  assert.equal(changes.unchanged.has('src/value.js'), false);
  assert.ok(changes.unchanged.has('genesis/blueprint.md'));
  assert.deepEqual(await changedSince(nested, base), ['src/value.js']);
});
