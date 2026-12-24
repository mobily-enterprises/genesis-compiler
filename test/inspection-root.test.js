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
  inspectTests,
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
  const made = await testProject(t, { blueprint: 'The nested application.', files: {
    'src/value.js': 'export const value = 1;\n',
    'genesis/program/values/read.md': '# Read a value\n\n## Sources\n\n- Main: `src/value.js`\n\n## Public contract\n\nReturns the nested value.\n',
  } });
  await writeSubsystemMap(made, [['values', ['genesis/program/values/read.md'], '.']]);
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
  // Context names the path from the nested project and reads the nested project's Program, which cites it.
  const context = await getContext({ ...scope, paths: ['src/value.js'] });
  assert.deepEqual([context.paths, context.modules.map((module) => module.path)], [['src/value.js'], ['genesis/program/values/read.md']]);
  assert.ok(context.context.includes('Requested paths: `src/value.js`'), context.context);
  assert.match(context.context, /Returns the nested value\./u);

  // Git's status and diff name the nested project's files from the project, never from the repository's root.
  await writeFile(path.join(nested, 'src/value.js'), 'export const value = 2;\n');
  const changes = await gitVisibleFileChanges(nested);
  assert.ok(changes.changed.includes('src/value.js'), changes.changed.join(', '));
  assert.equal(changes.unchanged.has('src/value.js'), false);
  assert.ok(changes.unchanged.has('genesis/blueprint.md'));
  // A new file not yet committed is a change too: here the .gitignore that skills sync just wrote.
  assert.deepEqual(await changedSince(nested, base), ['src/value.js', '.gitignore']);
});

// 24 Dec 2026: `genesis check` dropped --root-mode and checked the outer project, and `genesis stack add` wrote the
// nested Stack, then rebuilt and wrote the outer project's City files.
test('check and stack add on the command line take the directory root mode of a nested project', async (t) => {
  const outer = await testProject(t, { blueprint: 'The outer application.' });
  const made = await testProject(t, { blueprint: 'The nested application.', files: { 'src/value.js': 'export const value = 1;\n' } });
  const nested = path.join(outer, 'public');
  await cp(made, nested, { recursive: true, filter: (source) => path.basename(source) !== '.git' });
  // The outer project's Blueprint describes nothing, so a check of the outer project is invalid.
  await writeFile(path.join(outer, 'genesis/blueprint.md'), '# Blueprint\n');
  await git(outer, ['add', '-A']);
  await git(outer, ['commit', '-q', '-m', 'Nest a project']);
  const scope = { projectRoot: nested, rootMode: 'directory' };
  const exists = (file) => access(file).then(() => true, () => false);

  const checked = await runCliInProcess(['check', '--root-mode', 'directory', '--project-root', nested, '--json']);
  assert.equal(checked.code, 0, checked.stderr);
  assert.equal(JSON.parse(checked.stdout).blueprint, 'valid');
  assert.deepEqual(JSON.parse(checked.stdout), JSON.parse(JSON.stringify(await check(scope))));

  const added = await runCliInProcess(['stack', 'add', 'python', '--root-mode', 'directory', '--project-root', nested, '--json']);
  assert.equal(added.code, 0, added.stderr);
  assert.match(await readFile(path.join(nested, 'genesis/stack.md'), 'utf8'), /- `python`/u);
  assert.ok(await exists(path.join(nested, '.genesis/machine-city.json')));
  assert.equal(await exists(path.join(outer, '.genesis')), false);
  assert.doesNotMatch(await readFile(path.join(outer, 'genesis/stack.md'), 'utf8'), /python/u);
});

// 24 Dec 2026: from a subdirectory, `genesis stack list` missed the project's recorded Stack package and listed the
// installed first-party catalogue, and `genesis stack add` wrote a second Stack in the subdirectory.
test('stack list and stack add from a subdirectory use the project of the Git worktree around it', async (t) => {
  const root = await testProject(t, { stackPackages: ['editable-stack'], files: { 'src/value.js': 'export const value = 1;\n' } });
  const sub = path.join(root, 'src');

  const listed = await runCliInProcess(['stack', 'list', '--project-root', sub, '--json']);
  assert.equal(listed.code, 0, listed.stderr);
  const packages = new Set(JSON.parse(listed.stdout).pieces.map(({ stackPackage }) => stackPackage));
  assert.deepEqual([...packages], ['editable-stack']);

  const added = await runCliInProcess(['stack', 'add', 'python', '--project-root', sub, '--json']);
  assert.equal(added.code, 0, added.stderr);
  await assert.rejects(access(path.join(sub, 'genesis/stack.md')), { code: 'ENOENT' });
  assert.match(await readFile(path.join(root, 'genesis/stack.md'), 'utf8'), /- `python`/u);
});

// 17 Dec 2026: Review leaves the project's test files out of its ledger, and a host proving that
// ledger must leave out exactly the same files, so it asks Genesis instead of guessing tests from names.
test('inspect tests lists the files under the declared test locations, and nothing when none are declared', async (t) => {
  const root = await testProject(t, { files: {
    'src/value.js': 'export const value = 1;\n',
    'test/value.test.js': 'test\n',
    'test/fixtures/data.json': '{}\n',
    'e2e/flow.spec.js': 'spec\n',
    'src/value.test.js': 'named like a test, not declared\n',
  } });
  assert.deepEqual(await inspectTests({ projectRoot: root }), { declared: false, locations: [], files: [] });
  const none = await runCliInProcess(['inspect', 'tests', '--project-root', root]);
  assert.equal(none.code, 0, none.stderr);
  assert.equal(none.stdout, '');

  const stack = path.join(root, 'genesis/stack.md');
  await writeFile(stack, `${await readFile(stack, 'utf8')}\n## Test locations\n\n- \`test/\`\n- \`e2e/flow.spec.js\`\n`);
  const declared = await inspectTests({ projectRoot: root });
  assert.deepEqual(declared, { declared: true, locations: ['test/', 'e2e/flow.spec.js'], files: ['e2e/flow.spec.js', 'test/fixtures/data.json', 'test/value.test.js'] });
  const plain = await runCliInProcess(['inspect', 'tests', '--project-root', root]);
  assert.equal(plain.stdout, 'e2e/flow.spec.js\ntest/fixtures/data.json\ntest/value.test.js\n');
  const json = JSON.parse((await runCliInProcess(['inspect', 'tests', '--project-root', root, '--json'])).stdout);
  assert.deepEqual([json.inspection, json.declared, json.files], ['tests', true, declared.files]);

  // Entries that would silently match nothing are refused: a `./` or `//` path, one outside the project or absolute,
  // and a folder without its `/`.
  const declared2 = await readFile(stack, 'utf8');
  for (const [entry, phrase] of [['./test/', 'is not an entry'], ['test//fixtures/', 'is not an entry'], ['test//', 'is not an entry'],
    ['../test/', 'is not an entry'], ['/test/', 'is not an entry'], ['test', 'add its trailing `/`']]) {
    await writeFile(stack, declared2.replace('- `test/`', `- \`${entry}\``));
    await assert.rejects(inspectTests({ projectRoot: root }), (error) => error.code === 'TEST_LOCATIONS_INVALID'
      && error.message.includes(phrase), entry);
  }
  await writeFile(stack, declared2);
  await writeFile(stack, (await readFile(stack, 'utf8')).replace('- `e2e/flow.spec.js`', '- e2e'));
  await assert.rejects(inspectTests({ projectRoot: root }), { code: 'TEST_LOCATIONS_INVALID' });
  await writeFile(stack, (await readFile(stack, 'utf8')).replace(/## Test locations[\s\S]*$/u, '## Test locations\n\n- Nothing.\n'));
  assert.deepEqual(await inspectTests({ projectRoot: root }), { declared: true, locations: [], files: [] });
});
