import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { constants, existsSync } from 'node:fs';
import { mkdir, open, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { applyBreak, breakStatus, revertBreak, runWithBreak, setProcessStarter } from '../src/index.js';
import { countedWork, hostStarter, runCliInProcess, testProject } from './helpers.js';

const SOURCE = 'export function allowed(user) {\n  return user.isOwner;\n}\n\nexport const other = 1;\n';
// The break most tests make: SOURCE's owner check, swapped to let anyone in.
const OWNER_CHECK = { id: 'owner-check', file: 'src/access.js', find: 'return user.isOwner;', replace: 'return true;' };

// 20 Dec 2026: deliberate breaks in a Master pass went wrong three times: a whole-file "revert" wrote an old copy over
// another agent's newer edits, a revert aborted on a duplicate match and left the break applied, and a stop left a
// break in the tree. A break now swaps one exact text, is registered, and is reverted by that swap alone.
test('a deliberate break swaps one exact text, is registered, and is reverted by that swap alone', async (t) => {
  const root = await testProject(t, { files: { 'src/access.js': SOURCE } });
  const file = path.join(root, 'src/access.js');

  await applyBreak({ projectRoot: root, pass: 'security-pass', ...OWNER_CHECK });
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
    await assert.rejects(applyBreak({ projectRoot: root, pass: 'security-pass', ...OWNER_CHECK, ...bad }), { code: 'BREAK_MATCH' }, JSON.stringify(bad));
  }
  assert.equal(await readFile(file, 'utf8'), before);
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, []);

  // A revert whose break text was edited away refuses and changes nothing.
  await applyBreak({ projectRoot: root, pass: 'security-pass', ...OWNER_CHECK });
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
  await applyBreak({ projectRoot: root, pass: 'security-pass', ...OWNER_CHECK });
  await writeFile(file, before);
  await revertBreak({ projectRoot: root, id: 'owner-check' });
  assert.equal(await readFile(file, 'utf8'), before);
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, []);

  // The command line refuses a wrong shape or a break that is not one JSON object, naming the form.
  assert.match((await runCliInProcess(['break', 'apply', 'security-pass', '--project-root', root])).stderr, /CLI_BREAK_ACTION_REQUIRED/u);
  // 26 Dec 2026 (security pass): an action named like a property every object inherits passed for one and fell
  // through to break run.
  for (const action of ['constructor', 'valueOf', 'toString']) {
    assert.match((await runCliInProcess(['break', action, 'security-pass', '{}', '--project-root', root, '--', 'true'])).stderr, /CLI_BREAK_ACTION_REQUIRED/u, action);
  }
  assert.match((await runCliInProcess(['break', 'apply', 'security-pass', 'not json', '--project-root', root])).stderr, /BREAK_INVALID/u);

  // The command line applies, lists and reverts a break as the library does.
  const cli = async (args) => {
    const result = await runCliInProcess([...args, '--project-root', root, '--json']);
    assert.equal(result.code, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  await cli(['break', 'apply', 'security-pass', JSON.stringify(OWNER_CHECK)]);
  assert.deepEqual((await cli(['break', 'status'])).applied.map(({ id }) => id), ['owner-check']);
  assert.equal((await cli(['break', 'revert', 'owner-check'])).action, 'reverted');
  assert.equal(await readFile(file, 'utf8'), before);
  assert.deepEqual((await cli(['break', 'status'])).applied, []);
  // As text: what was done to which file, and each break applied, with its pass, file and time.
  const text = async (args) => (await runCliInProcess([...args, '--project-root', root])).stdout;
  assert.equal(await text(['break', 'apply', 'security-pass', JSON.stringify(OWNER_CHECK)]), 'owner-check: applied in src/access.js\n');
  const { appliedAt } = (await breakStatus({ projectRoot: root })).applied[0];
  assert.equal(await text(['break', 'status']), `owner-check: security-pass, src/access.js, applied ${appliedAt}\n`);
  assert.equal(await text(['break', 'revert', 'owner-check']), 'owner-check: reverted in src/access.js\n');
  assert.equal(await readFile(file, 'utf8'), before);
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

test('break run breaks a copy of the tree of its own, never the working tree, and deletes the copy whatever happens', { skip: process.platform === 'win32' && 'the project links a package with a symbolic link' }, async (t) => {
  const { root, worktrees } = await breakProject(t);
  const file = path.join(root, 'src/access.js');
  const probe = (...args) => [process.execPath, 'probe.mjs', root, ...args];

  // The command line: the command runs in the copy with the break, its output and status pass on, the copy goes.
  const cli = await runCliInProcess(['break', 'run', 'test-pass', JSON.stringify(OWNER_CHECK), '--project-root', root, '--', ...probe()]);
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
  assert.equal(await runWithBreak({ projectRoot: root, pass: 'test-pass', breaks: [OWNER_CHECK, other], command: probe('both') }), 7);
  const both = await runCliInProcess(['break', 'run', 'test-pass', JSON.stringify([OWNER_CHECK, other]), '--project-root', root, '--', ...probe('both')]);
  assert.equal(both.code, 7, `${both.stdout}\n${both.stderr}`);

  // The command is terminated, or a break cannot be made: nothing is left, in the tree or beside it.
  assert.equal(await runWithBreak({ projectRoot: root, pass: 'test-pass', ...OWNER_CHECK, command: [process.execPath, '-e', 'process.kill(process.pid, "SIGTERM")'] }), 1);
  await assert.rejects(runWithBreak({ projectRoot: root, pass: 'test-pass', ...OWNER_CHECK, find: 'missing text', command: probe() }), { code: 'BREAK_MATCH' });
  assert.equal(await worktrees(), 1);
  assert.equal(await readFile(file, 'utf8'), SOURCE);

  // `break run` itself is terminated: it passes the signal to its command and still deletes the copy before it exits.
  const killsItsRunner = `process.stdout.write(process.cwd() + '\\n'); process.kill(process.ppid, 'SIGTERM'); setTimeout(() => {}, 3000);`;
  const genesis = new URL('../bin/genesis.js', import.meta.url).pathname;
  const run = await promisify(execFile)(process.execPath, [genesis, 'break', 'run', 'test-pass', JSON.stringify(OWNER_CHECK), '--project-root', root,
    '--', process.execPath, '-e', killsItsRunner], { timeout: 20_000 }).catch((error) => error);
  // 143 (128 + SIGTERM), never the status of the command the signal ended (1 until 24 Dec 2026).
  assert.equal(run.code, 143, run.stderr);
  assert.equal(existsSync(run.stdout.split('\n')[0]), false, run.stdout);
  assert.equal(await worktrees(), 1);
  assert.equal(await readFile(file, 'utf8'), SOURCE);
});

// 24 Dec 2026 (review question 17): genesis caught SIGTERM to stop what it started, and exited 0 when that work then
// completed, so a caller that stopped it read a full answer, as the OpenCode adapter once read an empty guide.
test('genesis exits 143 after SIGTERM even when the work it stopped then completes', { skip: process.platform === 'win32' && 'POSIX signals: genesis is sent SIGTERM' }, async (t) => {
  const { root, worktrees } = await breakProject(t);
  const swap = { id: 'swap', file: 'src/access.js', find: 'return user.isOwner;', replace: 'return !user.isOwner;' };
  const finishesAnyway = `process.on('SIGTERM', () => process.exit(0)); process.kill(process.ppid, 'SIGTERM'); setTimeout(() => {}, 3000);`;
  const genesis = new URL('../bin/genesis.js', import.meta.url).pathname;
  const run = await promisify(execFile)(process.execPath, [genesis, 'break', 'run', 'test-pass', JSON.stringify(swap), '--project-root', root,
    '--', process.execPath, '-e', finishesAnyway], { timeout: 20_000 }).catch((error) => error);
  assert.equal(run.code, 143, `${run.stdout}\n${run.stderr}`);
  assert.equal(await worktrees(), 1);
});

// 24 Dec 2026 (review): the copy links the working tree's ignored files and each dependency, so a break in `.env`, in
// build output or in a dependency was written through the link into the working tree's own file, and deleting the
// copy never put it back. The copy takes a file of its own before such a break.
test('break run breaks an ignored or dependency file in its copy, never through a link into the working tree', { skip: process.platform === 'win32' && 'the project links a package with a symbolic link' }, async (t) => {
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
test('break run runs a command that takes -h, and with --json keeps standard output for its one result', { skip: process.platform === 'win32' && 'break run links files into its copy, which Windows refuses without the right to make symbolic links' }, async (t) => {
  const root = await testProject(t, { files: { 'src/access.js': SOURCE } });
  const git = (args) => promisify(execFile)('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root });
  await git(['add', '-A']);
  await git(['commit', '-q', '-m', 'Start']);
  const swap = JSON.stringify(OWNER_CHECK);
  const command = [process.execPath, '-e', 'process.stdout.write(`ran ${process.argv.at(-1)}\\n`); process.exit(7)', '--', '-h'];

  const help = await runCliInProcess(['break', 'run', 'test-pass', swap, '--project-root', root, '--', ...command]);
  assert.equal(help.code, 7, `${help.stdout}\n${help.stderr}`);
  assert.equal(help.stdout, 'ran -h\n');

  const json = await runCliInProcess(['break', 'run', 'test-pass', swap, '--project-root', root, '--json', '--', ...command]);
  assert.equal(json.code, 7, `${json.stdout}\n${json.stderr}`);
  assert.deepEqual(JSON.parse(json.stdout), { commandStatus: 7 });
  assert.match(json.stderr, /^ran -h$/mu);
});

// 24 Dec 2026 (review): the refusals that keep a break inside the project and its register honest had no test.
test('a break names a file inside the project, or is refused before anything is recorded or written', async (t) => {
  const root = await testProject(t, { files: { 'src/access.js': SOURCE } });
  const outside = path.join(path.dirname(root), `${path.basename(root)}-outside.js`);
  for (const file of ['../outside.js', 'src/../../outside.js', outside, '']) {
    await assert.rejects(applyBreak({ projectRoot: root, pass: 'security-pass', id: 'escape', file, find: 'return user.isOwner;', replace: 'return true;' }),
      { code: 'BREAK_INVALID', message: `A break's file is a project-relative path: ${JSON.stringify(file)}.` }, file);
  }
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, []);
  assert.equal(await readFile(path.join(root, 'src/access.js'), 'utf8'), SOURCE);
  assert.equal(existsSync(outside), false);
});

// A link in the project, committed or not, leads a break's write wherever it points: a break, or a revert of a
// register entry, swaps text only in a file that is still in the project once its links are followed.
test('a break or a revert never writes through a link to outside the project', async (t) => {
  const root = await testProject(t, { files: { 'src/access.js': SOURCE } });
  const outside = `${root}-outside`;
  await mkdir(outside);
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, 'app.conf'), 'SECRET=0\n');
  await symlink(outside, path.join(root, 'vendorlink'));
  await symlink(path.join(outside, 'app.conf'), path.join(root, 'src/app.conf'));
  for (const file of ['vendorlink/app.conf', 'src/app.conf']) {
    await assert.rejects(applyBreak({ projectRoot: root, pass: 'security-pass', id: 'linked', file, find: 'SECRET=0', replace: 'SECRET=1' }),
      { code: 'BREAK_INVALID', message: /outside the project/u }, file);
  }
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, []);
  // A register entry planted for a linked file is refused too, and stays recorded.
  const planted = { id: 'planted', pass: 'security-pass', file: 'vendorlink/app.conf', find: 'SECRET=1', replace: 'SECRET=0', appliedAt: '2026-12-26T00:00:00Z' };
  await mkdir(path.join(root, '.git/genesis/passes'), { recursive: true });
  await writeFile(path.join(root, '.git/genesis/passes/breaks.json'), JSON.stringify({ applied: [planted] }));
  await assert.rejects(revertBreak({ projectRoot: root, id: 'planted' }), { code: 'BREAK_INVALID', message: /outside the project/u });
  assert.equal(await readFile(path.join(outside, 'app.conf'), 'utf8'), 'SECRET=0\n');
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, [planted]);
});

// Writes `content` once to the FIFO `fifo` when a reader has it open, so a read that waits on it ends rather than hangs;
// the returned stop ends the trying, as a read that refused the FIFO never opens it.
function feedOnce(fifo, content) {
  let stopped = false;
  const fed = (async () => {
    while (!stopped) {
      const handle = await open(fifo, constants.O_WRONLY | constants.O_NONBLOCK).catch((error) => {
        if (error.code === 'ENXIO') return null;
        throw error;
      });
      if (handle) {
        // A reader that refused the FIFO may have closed it already.
        try { await handle.write(content); } catch (error) {
          if (!['EPIPE', 'EAGAIN'].includes(error.code)) throw error;
        } finally { await handle.close(); }
        return;
      }
      await new Promise((resolve) => { setTimeout(resolve, 20); });
    }
  })();
  return () => { stopped = true; return fed; };
}

// 26 Dec 2026 (security pass review): the break's file was read with a plain read while the lock was held, so a FIFO
// there hung the break, every other agent's waited on the lock, and a killed process left it behind.
test('a break or a revert refuses a file that is no regular file, without waiting on it, and frees the lock', { skip: process.platform === 'win32' && 'FIFOs are POSIX' }, async (t) => {
  const root = await testProject(t, { files: { 'src/access.js': SOURCE } });
  const fifo = path.join(root, 'src/pipe.js');
  const lock = path.join(root, '.git/genesis/passes/breaks.lock');
  await promisify(execFile)('mkfifo', [fifo]);
  const refused = async (work) => {
    // Fed text holding neither the find nor the replace text, so a read that waited ends refused without writing.
    const stop = feedOnce(fifo, 'unrelated\n');
    try {
      await assert.rejects(work(), (error) => {
        assert.equal(error.code, 'BREAK_INVALID', error.message);
        assert.match(error.message, /"src\/pipe\.js" is not a regular file/u);
        return true;
      });
    } finally { await stop(); }
    assert.equal(existsSync(lock), false);
  };
  await refused(() => applyBreak({ projectRoot: root, pass: 'security-pass', id: 'pipe', file: 'src/pipe.js', find: OWNER_CHECK.find, replace: OWNER_CHECK.replace }));
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, []);
  const planted = { id: 'pipe', pass: 'security-pass', file: 'src/pipe.js', find: OWNER_CHECK.find, replace: OWNER_CHECK.replace, appliedAt: '2026-12-26T00:00:00Z' };
  await writeFile(path.join(root, '.git/genesis/passes/breaks.json'), JSON.stringify({ applied: [planted] }));
  await refused(() => revertBreak({ projectRoot: root, id: 'pipe' }));
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, [planted]);
});

// 26 Dec 2026 (security pass review): the screenshots and Claude-session folders refused a link in place of their
// folder in the Git directory, but the break register wrote breaks.json and made and removed breaks.lock wherever a
// linked `.git/genesis` or `.git/genesis/passes` led.
test('a break, a revert and the status refuse a register folder that is a link, writing nothing where it points', async (t) => {
  const root = await testProject(t, { files: { 'src/access.js': SOURCE } });
  const outside = path.join(root, '.git/outside');
  const genesis = path.join(root, '.git/genesis');
  for (const [link, target] of [[genesis, outside], [path.join(genesis, 'passes'), outside]]) {
    await rm(genesis, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
    await mkdir(outside, { recursive: true });
    await mkdir(path.dirname(link), { recursive: true });
    await symlink(target, link);
    for (const [name, work] of [
      ['apply', () => applyBreak({ projectRoot: root, pass: 'security-pass', ...OWNER_CHECK })],
      ['revert', () => revertBreak({ projectRoot: root, id: 'owner-check' })],
      ['status', () => breakStatus({ projectRoot: root })],
    ]) {
      await assert.rejects(work(), { code: 'BREAK_FOLDER_LINKED', message: /is a link;.*Remove the link\./u }, `${name} through ${link}`);
    }
    assert.deepEqual(await readdir(outside), [], link);
  }
  assert.equal(await readFile(path.join(root, 'src/access.js'), 'utf8'), SOURCE);
});

// 26 Dec 2026 (security pass review): a break whose file had since come to lie behind a link out of the project could
// not be reverted, so its entry stayed and every other pass was refused BREAK_LOCKED, neither message naming a way out.
test('a break that can no longer be reverted, and the lock it holds, each say how to clear it', async (t) => {
  const root = await testProject(t, { files: { 'src/access.js': SOURCE } });
  const register = path.join(root, '.git/genesis/passes/breaks.json');
  const outside = `${root}-outside`;
  await mkdir(outside);
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, 'x.js'), 'return true;\n');
  await mkdir(path.dirname(register), { recursive: true });
  const stuck = { id: 'stuck', pass: 'security-pass', file: 'lib/x.js', find: 'return false;', replace: 'return true;', appliedAt: '2026-12-26T00:00:00Z' };
  await writeFile(register, JSON.stringify({ applied: [stuck] }));
  await symlink(outside, path.join(root, 'lib'));

  await assert.rejects(applyBreak({ projectRoot: root, pass: 'data-pass', id: 'other', file: 'src/access.js', find: 'other = 1', replace: 'other = 2' }), (error) => {
    assert.equal(error.code, 'BREAK_LOCKED', error.message);
    assert.ok(error.message.includes('genesis break revert stuck'), error.message);
    assert.ok(error.message.includes(register), error.message);
    return true;
  });
  await assert.rejects(revertBreak({ projectRoot: root, id: 'stuck' }), (error) => {
    assert.equal(error.code, 'BREAK_INVALID', error.message);
    assert.match(error.message, /outside the project/u);
    assert.match(error.message, /by hand/u);
    assert.ok(error.message.includes(`remove the entry "stuck" from ${register}`), error.message);
    return true;
  });
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, [stuck]);
  assert.equal(await readFile(path.join(outside, 'x.js'), 'utf8'), 'return true;\n');
});

// A break is the agent's JSON: from it Genesis takes the swap alone, never where or for which pass it runs.
test('a break given on the command line with any key but id, file, find and replace is refused, writing nothing', async (t) => {
  const root = await testProject(t, { files: { 'src/access.js': SOURCE } });
  const git = (args) => promisify(execFile)('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root });
  await git(['add', '-A']);
  await git(['commit', '-q', '-m', 'Start']);
  const run = (swap) => runCliInProcess(['break', 'run', 'test-pass', JSON.stringify(swap), '--project-root', root, '--', process.execPath, '-e', 'process.exit(7)']);
  const apply = (swap) => runCliInProcess(['break', 'apply', 'security-pass', JSON.stringify(swap), '--project-root', root]);
  for (const extra of [{ projectRoot: root }, { rootMode: 'directory' }, { pass: 'data-pass' }]) {
    for (const [name, result] of [['run', await run({ ...OWNER_CHECK, ...extra })], ['run array', await run([{ ...OWNER_CHECK, ...extra }])], ['apply', await apply({ ...OWNER_CHECK, ...extra })]]) {
      assert.notEqual(result.code, 0, `${name} ${JSON.stringify(extra)}`);
      assert.match(result.stderr, /BREAK_INVALID/u, `${name} ${JSON.stringify(extra)}: ${result.stderr}`);
    }
  }
  for (const value of [null, 'text', 3]) assert.match((await apply(value)).stderr, /BREAK_INVALID/u, JSON.stringify(value));
  assert.equal(await readFile(path.join(root, 'src/access.js'), 'utf8'), SOURCE);
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, []);
});

// 24 Dec 2026 (test pass): the refusals of a break's own shape, and a swap whose texts hold `$` patterns, had no test.
test('a break that is not one named swap by a pass is refused before anything is recorded or written', async (t) => {
  const root = await testProject(t, { files: { 'src/access.js': SOURCE } });
  const swap = { pass: 'security-pass', ...OWNER_CHECK };
  const refusal = (work) => work.then(() => 'applied', (error) => `${error.code}: ${error.message}`);
  await applyBreak({ projectRoot: root, ...swap });
  const refused = [
    await refusal(applyBreak({ projectRoot: root, ...swap, pass: 'lunch-pass' })),
    await refusal(applyBreak({ projectRoot: root, ...swap, id: 'Owner check' })),
    await refusal(applyBreak({ projectRoot: root, ...swap, id: 'empty', find: '' })),
    await refusal(applyBreak({ projectRoot: root, ...swap, id: 'same', replace: swap.find })),
    await refusal(applyBreak({ projectRoot: root, ...swap, find: 'other = 1', replace: 'other = 2' })),
    await refusal(runWithBreak({ projectRoot: root, ...swap, command: [] })),
    await refusal(runWithBreak({ projectRoot: root, ...swap, breaks: [], command: [process.execPath, '-e', 'process.exit(7)'] })),
  ];
  assert.deepEqual(refused, [
    'BREAK_INVALID: "lunch-pass" is not a pass.',
    'BREAK_INVALID: A break\'s id is lowercase letters, digits and hyphens.',
    'BREAK_INVALID: A break swaps a nonempty find text for a different replace text.',
    'BREAK_INVALID: A break swaps a nonempty find text for a different replace text.',
    'BREAK_INVALID: A break named owner-check is already applied.',
    'BREAK_INVALID: Give the command to run after --.',
    'BREAK_INVALID: Give one break, or an array of breaks.',
  ]);
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied.map(({ id }) => id), ['owner-check']);
  assert.equal(await readFile(path.join(root, 'src/access.js'), 'utf8'), SOURCE.replace(swap.find, swap.replace));
  await revertBreak({ projectRoot: root, id: 'owner-check' });

  // Each text is written as it is: `$&` or `$$` is no replacement pattern, in the break or in its revert.
  const priced = 'export const label = \'$& total\';\n';
  await writeFile(path.join(root, 'src/price.js'), priced);
  await applyBreak({ projectRoot: root, pass: 'security-pass', id: 'price', file: 'src/price.js', find: '\'$& total\'', replace: '\'$$ broken\'' });
  const broken = await readFile(path.join(root, 'src/price.js'), 'utf8');
  await revertBreak({ projectRoot: root, id: 'price' });
  assert.deepEqual([broken, await readFile(path.join(root, 'src/price.js'), 'utf8')], ['export const label = \'$$ broken\';\n', priced]);
});

// 24 Dec 2026 (test pass): the command's folder in the copy, and the copy's Git index, had no test. A test or a Genesis
// command run there sees the working tree's changes against HEAD, as it would in the working tree.
test('break run runs its command in the folder asked for, in a copy whose Git sees the working tree\'s changes', { skip: process.platform === 'win32' && 'the project links a package with a symbolic link' }, async (t) => {
  const { root } = await breakProject(t);
  const report = `const { execFileSync } = require('node:child_process');
const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const status = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' });
process.stdout.write(JSON.stringify({ folder: require('node:path').relative(top, process.cwd()), status: status.split('\\n').filter(Boolean).sort() }));`;
  let output = '';
  const stdout = { write: (chunk) => { output += chunk; } };
  assert.equal(await runWithBreak({ projectRoot: path.join(root, 'src'), pass: 'test-pass', ...OWNER_CHECK, stdout, command: [process.execPath, '-e', report] }), 0);
  assert.deepEqual(JSON.parse(output), {
    folder: 'src',
    status: [' D src/gone.js', ' M packages/lib/index.js', ' M src/access.js', '?? probe.mjs', '?? src/access.original', '?? test/new.test.js'],
  });
});

test('a revert of a break that is not applied is refused, naming it, and changes nothing', async (t) => {
  const root = await testProject(t, { files: { 'src/access.js': SOURCE } });
  await applyBreak({ projectRoot: root, pass: 'security-pass', ...OWNER_CHECK });
  await assert.rejects(revertBreak({ projectRoot: root, id: 'owner-chek' }), { code: 'BREAK_UNKNOWN', message: 'No break named "owner-chek" is applied.' });
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied.map(({ id }) => id), ['owner-check']);
  assert.match(await readFile(path.join(root, 'src/access.js'), 'utf8'), /return true;/u);
  await revertBreak({ projectRoot: root, id: 'owner-check' });
  await assert.rejects(revertBreak({ projectRoot: root, id: 'owner-check' }), { code: 'BREAK_UNKNOWN' });
});

// The wait runs on a fake clock: the lock is polled every 25 ms for at most 10 s.
test('a break waits while another holds the lock, and is refused when the lock stays held, writing nothing', async (t) => {
  const root = await testProject(t, { files: { 'src/access.js': SOURCE } });
  const lock = path.join(root, '.git/genesis/passes/breaks.lock');
  const swap = { pass: 'security-pass', ...OWNER_CHECK };
  const STEP_MS = 25;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // Each time the waiter parks on its next poll timer, counted, so the fake clock moves only once it waits on it: the
  // real file and Git work between polls takes as long as it takes (until 24 Dec 2026 a budget of event-loop turns ran
  // out on a loaded machine).
  const fakeTimeout = globalThis.setTimeout;
  let parks = 0;
  let wake = () => {};
  globalThis.setTimeout = (callback, delay, ...rest) => {
    const timer = fakeTimeout(callback, delay, ...rest);
    if (delay === STEP_MS) { parks += 1; wake(); }
    return timer;
  };
  // Advances the fake clock one poll at a time until `work` settles, calling `at(elapsed)` on the way; the elapsed fake
  // time at the end. A waiter that keeps polling past a minute of fake time is a hang; one that stops both polling and
  // settling ends at the file's time limit.
  const waited = async (work, at = () => {}) => {
    const outcome = work.then((value) => ({ value }), (error) => ({ error }));
    const settled = outcome.then(() => true);
    let elapsed = 0;
    for (let ticked = parks; ;) {
      const parked = new Promise((resolve) => { wake = resolve; if (parks > ticked) resolve(); }).then(() => false);
      if (await Promise.race([settled, parked])) break;
      assert.ok(elapsed < 60_000, 'the break never stopped waiting');
      ticked += 1;
      t.mock.timers.tick(STEP_MS);
      elapsed += STEP_MS;
      await at(elapsed);
    }
    return { ...await outcome, elapsed };
  };

  try {
    await mkdir(lock, { recursive: true });
    const busy = await waited(applyBreak({ projectRoot: root, ...swap }));
    assert.equal(busy.error?.code, 'BREAK_BUSY', String(busy.error ?? 'applied'));
    assert.match(busy.error.message, /has held .*breaks\.lock for 10 s; if none is running, remove that folder\./u);
    assert.ok(busy.elapsed >= 10_000, `${busy.elapsed} ms`);
    assert.equal(await readFile(path.join(root, 'src/access.js'), 'utf8'), SOURCE);
    assert.deepEqual((await breakStatus({ projectRoot: root })).applied, []);
    assert.equal(existsSync(lock), true, 'the other holder keeps its lock');

    // Released during the wait, the lock is taken and the break made.
    let released = false;
    const freed = await waited(applyBreak({ projectRoot: root, ...swap }), async (elapsed) => {
      if (!released && elapsed >= 2_000) { released = true; await rm(lock, { recursive: true }); }
    });
    assert.equal(freed.error, undefined, String(freed.error));
    assert.match(await readFile(path.join(root, 'src/access.js'), 'utf8'), /return true;/u);
    assert.equal(existsSync(lock), false);
  } finally {
    globalThis.setTimeout = fakeTimeout;
  }
});

test('break run in a repository with no commit yet is refused, leaving no copy behind', async (t) => {
  const root = await testProject(t, { files: { 'src/access.js': SOURCE } });
  await assert.rejects(runWithBreak({ projectRoot: root, pass: 'test-pass', ...OWNER_CHECK, command: [process.execPath, '-e', 'process.exit(7)'] }), {
    code: 'BREAK_NO_COMMIT', message: 'A break runs in a copy of the tree made from HEAD, and this repository has no commit yet.',
  });
  const git = (args) => promisify(execFile)('git', args, { cwd: root });
  assert.equal((await git(['worktree', 'list', '--porcelain'])).stdout.split('\n').filter((line) => line.startsWith('worktree ')).length, 1);
  assert.equal(await readFile(path.join(root, 'src/access.js'), 'utf8'), SOURCE);
});

// 24 Dec 2026 (test pass): when Git cannot remove the copy, it is deleted and Git's record of it pruned; this had no test.
test('break run deletes its copy and prunes Git\'s record of it when Git cannot remove it', { skip: process.platform === 'win32' && 'the project links a package with a symbolic link' }, async (t) => {
  const { root, worktrees } = await breakProject(t);
  const calls = [];
  const own = hostStarter(calls);
  // Git refuses to remove the worktree, as when a file in it is held open.
  const previous = setProcessStarter((command, args, options) => {
    if (command === 'git' && args.includes('worktree') && args.includes('remove')) throw new Error('worktree remove refused');
    return own(command, args, options);
  });
  let output = '';
  let status;
  try {
    status = await runWithBreak({ projectRoot: root, pass: 'test-pass', ...OWNER_CHECK, stdout: { write: (chunk) => { output += chunk; } },
      command: [process.execPath, '-e', 'process.stdout.write(process.cwd())'] });
  } finally {
    setProcessStarter(previous);
  }
  const pruned = calls.some(({ command, args }) => command === 'git' && args.includes('worktree') && args.includes('prune'));
  assert.deepEqual({ status, copyLeft: existsSync(output), pruned, worktrees: await worktrees() },
    { status: 0, copyLeft: false, pruned: true, worktrees: 1 });
  assert.equal(await readFile(path.join(root, 'src/access.js'), 'utf8'), SOURCE);
});

// 24 Dec 2026 (review): break run's copy of the tree at a few files and at a realistic number. The copy is made by the
// same Git processes whatever the number of files, committed or new, and the files are copied in-process.
test('break run copies 3 files and 300 with the same Git processes', { skip: process.platform === 'win32' && 'break run links files into its copy, which Windows refuses without the right to make symbolic links' }, async (t) => {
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
    // The command sees the break and every file in the copy.
    const sees = `const fs = require('node:fs'); process.exit(fs.readFileSync('src/access.js', 'utf8').includes('return true;') && fs.readdirSync('src/parts').length === ${2 * count} ? 7 : 1);`;
    const run = await countedWork(() => runWithBreak({ projectRoot: root, pass: 'test-pass', ...OWNER_CHECK, command: [process.execPath, '-e', sees] }));
    assert.equal(run.result, 7);
    assert.equal(await readFile(path.join(root, 'src/access.js'), 'utf8'), SOURCE);
    work[count] = { git: run.git, others: run.processes.length - run.git };
  }
  t.diagnostic(`break run processes at 3 and 300 files: ${JSON.stringify(work)}`);
  assert.ok(work[3].git > 0, JSON.stringify(work[3]));
  assert.deepEqual(work[300], work[3]);
  assert.equal(work[3].others, 1, 'the command alone');
});
