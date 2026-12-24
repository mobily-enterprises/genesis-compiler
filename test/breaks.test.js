import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { applyBreak, breakStatus, revertBreak, runWithBreak } from '../src/index.js';
import { countedWork, runCliInProcess, testProject } from './helpers.js';

const SOURCE = 'export function allowed(user) {\n  return user.isOwner;\n}\n\nexport const other = 1;\n';

// 20 Dec 2026: deliberate breaks in a Master pass went wrong three times: a whole-file "revert" wrote an old copy over
// another agent's newer edits, a revert aborted on a duplicate match and left the break applied, and a stop left a
// break in the tree. A break now swaps one exact text, is registered, and is reverted by that swap alone.
test('a deliberate break swaps one exact text, is registered, and is reverted by that swap alone', async (t) => {
  const root = await testProject(t, { files: { 'src/access.js': SOURCE } });
  const file = path.join(root, 'src/access.js');
  const swap = { id: 'owner-check', file: 'src/access.js', find: 'return user.isOwner;', replace: 'return true;' };

  await applyBreak({ projectRoot: root, pass: 'security-pass', ...swap });
  assert.match(await readFile(file, 'utf8'), /return true;/u);
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied.map(({ id, pass }) => [id, pass]), [['owner-check', 'security-pass']]);
  // Another agent's edit elsewhere in the same file survives the revert: no whole-file restore.
  await writeFile(file, (await readFile(file, 'utf8')).replace('other = 1', 'other = 2'));
  await revertBreak({ projectRoot: root, id: 'owner-check' });
  assert.equal(await readFile(file, 'utf8'), SOURCE.replace('other = 1', 'other = 2'));
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, []);

  // A find text that is not there exactly once, or a replace text already there, writes nothing.
  const before = await readFile(file, 'utf8');
  for (const bad of [{ find: 'missing text' }, { find: 'export' }, { replace: 'export function' }]) {
    await assert.rejects(applyBreak({ projectRoot: root, pass: 'security-pass', ...swap, ...bad }), { code: 'BREAK_MATCH' }, JSON.stringify(bad));
  }
  assert.equal(await readFile(file, 'utf8'), before);
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, []);

  // A revert whose break text was edited away refuses and changes nothing.
  await applyBreak({ projectRoot: root, pass: 'security-pass', ...swap });
  await writeFile(file, (await readFile(file, 'utf8')).replace('return true;', 'return false;'));
  const edited = await readFile(file, 'utf8');
  await assert.rejects(revertBreak({ projectRoot: root, id: 'owner-check' }), { code: 'BREAK_REVERT_MATCH' });
  assert.equal(await readFile(file, 'utf8'), edited);
  // Another pass cannot break anything while this pass holds the lock.
  await assert.rejects(applyBreak({ projectRoot: root, pass: 'data-pass', id: 'other', file: 'src/access.js', find: 'other = 2', replace: 'other = 3' }), { code: 'BREAK_LOCKED' });
  await writeFile(file, edited.replace('return false;', 'return true;'));
  await revertBreak({ projectRoot: root, id: 'owner-check' });
  assert.equal(await readFile(file, 'utf8'), before);

  // A break recorded but never written (stopped between the two) only loses its record.
  await applyBreak({ projectRoot: root, pass: 'security-pass', ...swap });
  await writeFile(file, before);
  await revertBreak({ projectRoot: root, id: 'owner-check' });
  assert.equal(await readFile(file, 'utf8'), before);
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, []);

  // The command line refuses a wrong shape or a break that is not one JSON object, naming the form.
  assert.match((await runCliInProcess(['break', 'apply', 'security-pass', '--project-root', root])).stderr, /CLI_BREAK_ACTION_REQUIRED/u);
  assert.match((await runCliInProcess(['break', 'apply', 'security-pass', 'not json', '--project-root', root])).stderr, /BREAK_INVALID/u);
});

// 20 Dec 2026 (review): the break lock was created but never checked, so breaks made at once by a pass's helper agents
// read the same register and each wrote it back without the other's entry, leaving a break applied that no record named.
test('breaks made and reverted at once by several agents all stay recorded and all go back', async (t) => {
  const lines = ['one', 'two', 'three', 'four', 'five', 'six'];
  const original = lines.map((word) => `export const ${word} = true;\n`).join('');
  const root = await testProject(t, { files: { 'src/flags.js': original } });
  const file = path.join(root, 'src/flags.js');
  await Promise.all(lines.map((word) => applyBreak({ projectRoot: root, pass: 'test-pass', id: word, file: 'src/flags.js',
    find: `${word} = true`, replace: `${word} = false` })));
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied.map(({ id }) => id).sort(), [...lines].sort());
  assert.equal(await readFile(file, 'utf8'), original.replaceAll('true', 'false'));
  await Promise.all(lines.map((id) => revertBreak({ projectRoot: root, id })));
  assert.equal(await readFile(file, 'utf8'), original);
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, []);
});

// 23 Dec 2026: helpers read and tested the shared working tree while other helpers' breaks were applied in it. `break
// run` makes its breaks in a copy of the tree of its own, with the uncommitted and untracked work, the ignored files such
// as dependencies linked and the project's own packages taken from the copy, runs the command there and deletes the copy
// whatever happens: the working tree never holds the break, not even while the command runs.
const PROBE = `import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const [shared, both] = process.argv.slice(2);
const here = realpathSync(process.cwd());
const problems = [];
const check = (ok, what) => { if (!ok) problems.push(what); };
const copy = readFileSync('src/access.js', 'utf8');
const tree = readFileSync(path.join(shared, 'src/access.js'), 'utf8');
check(here !== shared, 'it runs in the working tree');
check(copy.includes('return true;') && (!both || copy.includes('other = 2')), 'the copy lacks the break');
check(tree === readFileSync(path.join(shared, 'src/access.original'), 'utf8'), 'the working tree holds the break');
check(existsSync('test/new.test.js') && !existsSync('src/gone.js') && readFileSync('.env', 'utf8') === 'KEY_SHAPE=1\\n', 'the copy lacks the working tree\\'s state');
check((await import('dep')).dep === 'installed', 'the copy lacks the dependencies');
const lib = fileURLToPath(import.meta.resolve('@local/lib'));
check((await import('@local/lib')).lib === 'edited' && realpathSync(lib).startsWith(here + path.sep), 'the project\\'s own package comes from the working tree');
process.stdout.write(JSON.stringify({ here, problems }) + '\\n');
process.exit(problems.length ? 1 : 7);
`;

async function breakProject(t) {
  const manifest = (name) => JSON.stringify({ name, type: 'module', exports: './index.js' });
  const root = await testProject(t, { files: {
    '.gitignore': 'node_modules/\n.env\ndist/\n',
    'src/access.js': SOURCE,
    'src/gone.js': 'export const gone = true;\n',
    'packages/lib/package.json': manifest('@local/lib'),
    'packages/lib/index.js': 'export const lib = \'committed\';\n',
    'node_modules/dep/package.json': manifest('dep'),
    'node_modules/dep/index.js': 'export const dep = \'installed\';\n',
    '.env': 'KEY_SHAPE=1\n',
    'dist/out.js': 'export const built = 1;\n',
  } });
  await mkdir(path.join(root, 'node_modules/@local'));
  await symlink('../../packages/lib', path.join(root, 'node_modules/@local/lib'));
  const git = (args) => promisify(execFile)('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root });
  await git(['add', '-A']);
  await git(['commit', '-q', '-m', 'Start']);
  // The work a break's test needs, not committed yet: an edited file, a new test, a deleted file.
  await writeFile(path.join(root, 'packages/lib/index.js'), 'export const lib = \'edited\';\n');
  await mkdir(path.join(root, 'test'), { recursive: true });
  await writeFile(path.join(root, 'test/new.test.js'), 'export {};\n');
  await rm(path.join(root, 'src/gone.js'));
  await writeFile(path.join(root, 'src/access.original'), SOURCE);
  await writeFile(path.join(root, 'probe.mjs'), PROBE);
  const worktrees = async () => (await git(['worktree', 'list', '--porcelain'])).stdout.split('\n').filter((line) => line.startsWith('worktree ')).length;
  return { root, worktrees };
}

test('break run breaks a copy of the tree of its own, never the working tree, and deletes the copy whatever happens', async (t) => {
  if (process.platform === 'win32') return;
  const { root, worktrees } = await breakProject(t);
  const file = path.join(root, 'src/access.js');
  const swap = { id: 'owner-check', file: 'src/access.js', find: 'return user.isOwner;', replace: 'return true;' };
  const probe = (...args) => [process.execPath, 'probe.mjs', root, ...args];

  // The command line: the command runs in the copy with the break, its output and status pass on, the copy goes.
  const cli = await runCliInProcess(['break', 'run', 'test-pass', JSON.stringify(swap), '--project-root', root, '--', ...probe()]);
  assert.equal(cli.code, 7, `${cli.stdout}\n${cli.stderr}`);
  const { here, problems } = JSON.parse(cli.stdout.split('\n').find((line) => line.startsWith('{')));
  assert.deepEqual(problems, []);
  assert.equal(existsSync(here), false, 'the copy is deleted');
  assert.equal(await worktrees(), 1);
  // Deleting the copy never follows its links into the working tree's files.
  assert.equal(await readFile(path.join(root, 'node_modules/dep/index.js'), 'utf8'), 'export const dep = \'installed\';\n');
  assert.equal(await readFile(path.join(root, 'packages/lib/index.js'), 'utf8'), 'export const lib = \'edited\';\n');
  assert.equal(await readFile(file, 'utf8'), SOURCE);
  assert.match((await runCliInProcess(['break', 'status', '--project-root', root])).stdout, /No break applied\./u);

  // Several breaks at once, as one array.
  const other = { id: 'other', file: 'src/access.js', find: 'other = 1', replace: 'other = 2' };
  assert.equal(await runWithBreak({ projectRoot: root, pass: 'test-pass', breaks: [swap, other], command: probe('both') }), 7);
  const both = await runCliInProcess(['break', 'run', 'test-pass', JSON.stringify([swap, other]), '--project-root', root, '--', ...probe('both')]);
  assert.equal(both.code, 7, `${both.stdout}\n${both.stderr}`);

  // The command is terminated, or a break cannot be made: nothing is left, in the tree or beside it.
  assert.equal(await runWithBreak({ projectRoot: root, pass: 'test-pass', ...swap, command: [process.execPath, '-e', 'process.kill(process.pid, "SIGTERM")'] }), 1);
  await assert.rejects(runWithBreak({ projectRoot: root, pass: 'test-pass', ...swap, find: 'missing text', command: probe() }), { code: 'BREAK_MATCH' });
  assert.equal(await worktrees(), 1);
  assert.equal(await readFile(file, 'utf8'), SOURCE);

  // `break run` itself is terminated: it passes the signal to its command and still deletes the copy before it exits.
  const killsItsRunner = `process.stdout.write(process.cwd() + '\\n'); process.kill(process.ppid, 'SIGTERM'); setTimeout(() => {}, 3000);`;
  const genesis = new URL('../bin/genesis.js', import.meta.url).pathname;
  const run = await promisify(execFile)(process.execPath, [genesis, 'break', 'run', 'test-pass', JSON.stringify(swap), '--project-root', root,
    '--', process.execPath, '-e', killsItsRunner], { timeout: 20_000 }).catch((error) => error);
  assert.equal(run.code, 1, run.stderr);
  assert.equal(existsSync(run.stdout.split('\n')[0]), false, run.stdout);
  assert.equal(await worktrees(), 1);
  assert.equal(await readFile(file, 'utf8'), SOURCE);
});

// 24 Dec 2026 (review): the copy links the working tree's ignored files and each dependency, so a break in `.env`, in
// build output or in a dependency was written through the link into the working tree's own file, and deleting the
// copy never put it back. The copy takes a file of its own before such a break.
test('break run breaks an ignored or dependency file in its copy, never through a link into the working tree', async (t) => {
  if (process.platform === 'win32') return;
  const { root, worktrees } = await breakProject(t);
  const files = ['.env', 'dist/out.js', 'node_modules/dep/index.js', 'node_modules/dep/package.json'];
  const before = await Promise.all(files.map((file) => readFile(path.join(root, file), 'utf8')));
  const breaks = [
    { id: 'env', file: '.env', find: 'KEY_SHAPE=1', replace: 'KEY_SHAPE=2' },
    { id: 'built', file: 'dist/out.js', find: 'built = 1', replace: 'built = 2' },
    { id: 'dep', file: 'node_modules/dep/index.js', find: "'installed'", replace: "'broken'" },
  ];
  // The command sees every break in the copy, and the dependency still whole.
  const sees = `const { readFileSync: read } = require('node:fs');
const ok = read('.env', 'utf8') === 'KEY_SHAPE=2\\n' && read('dist/out.js', 'utf8').includes('built = 2')
  && read('node_modules/dep/index.js', 'utf8').includes("'broken'") && read('node_modules/dep/package.json', 'utf8').includes('"dep"');
process.exit(ok ? 7 : 1);`;
  assert.equal(await runWithBreak({ projectRoot: root, pass: 'test-pass', breaks, command: [process.execPath, '-e', sees] }), 7);
  assert.deepEqual(await Promise.all(files.map((file) => readFile(path.join(root, file), 'utf8'))), before);
  assert.equal(await worktrees(), 1);
});

// 24 Dec 2026: `-h` anywhere, even in the command after --, printed the help and exited 0 without running it, which a
// pass reads as the tests passing under the break; and with --json the command's output came before the one result
// on standard output.
test('break run runs a command that takes -h, and with --json keeps standard output for its one result', async (t) => {
  if (process.platform === 'win32') return;
  const root = await testProject(t, { files: { 'src/access.js': SOURCE } });
  const git = (args) => promisify(execFile)('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root });
  await git(['add', '-A']);
  await git(['commit', '-q', '-m', 'Start']);
  const swap = JSON.stringify({ id: 'owner-check', file: 'src/access.js', find: 'return user.isOwner;', replace: 'return true;' });
  const command = [process.execPath, '-e', 'process.stdout.write(`ran ${process.argv.at(-1)}\\n`); process.exit(7)', '--', '-h'];

  const help = await runCliInProcess(['break', 'run', 'test-pass', swap, '--project-root', root, '--', ...command]);
  assert.equal(help.code, 7, `${help.stdout}\n${help.stderr}`);
  assert.equal(help.stdout, 'ran -h\n');

  const json = await runCliInProcess(['break', 'run', 'test-pass', swap, '--project-root', root, '--json', '--', ...command]);
  assert.equal(json.code, 7, `${json.stdout}\n${json.stderr}`);
  assert.deepEqual(JSON.parse(json.stdout), { commandStatus: 7 });
  assert.match(json.stderr, /^ran -h$/mu);
});

// 24 Dec 2026 (review): break run's copy of the tree at a few files and at a realistic number. The copy is made by the
// same Git processes whatever the number of files, committed or new, and the files are copied in-process.
test('break run copies 3 files and 300 with the same Git processes', async (t) => {
  if (process.platform === 'win32') return;
  const work = {};
  for (const count of [3, 300]) {
    const files = { 'src/access.js': SOURCE };
    for (let index = 0; index < count; index += 1) files[`src/parts/part${index}.js`] = `export const part = ${index};\n`;
    const root = await testProject(t, { files });
    const git = (args) => promisify(execFile)('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root });
    await git(['add', '-A']);
    await git(['commit', '-q', '-m', 'Start']);
    // As many new files, not committed yet, as committed ones.
    for (let index = 0; index < count; index += 1) await writeFile(path.join(root, `src/parts/new${index}.js`), `export const part = ${index};\n`);
    const swap = { id: 'owner-check', file: 'src/access.js', find: 'return user.isOwner;', replace: 'return true;' };
    // The command sees the break and every file in the copy.
    const sees = `const fs = require('node:fs'); process.exit(fs.readFileSync('src/access.js', 'utf8').includes('return true;') && fs.readdirSync('src/parts').length === ${2 * count} ? 7 : 1);`;
    const run = await countedWork(() => runWithBreak({ projectRoot: root, pass: 'test-pass', ...swap, command: [process.execPath, '-e', sees] }));
    assert.equal(run.result, 7);
    assert.equal(await readFile(path.join(root, 'src/access.js'), 'utf8'), SOURCE);
    work[count] = { git: run.git, others: run.processes.length - run.git };
  }
  t.diagnostic(`break run processes at 3 and 300 files: ${JSON.stringify(work)}`);
  assert.ok(work[3].git > 0, JSON.stringify(work[3]));
  assert.deepEqual(work[300], work[3]);
  assert.equal(work[3].others, 1, 'the command alone');
});
