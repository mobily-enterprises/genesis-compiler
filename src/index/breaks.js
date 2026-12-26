import { cp, lstat, mkdir, mkdtemp, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { gitContext, inspectionRoot } from './git.js';
import { PASSES } from './passes.js';
import { runGit, runGitText, runPassingOutput } from './process.js';
import { readRegularFile, refuseLinkedFolders, writeFileAtomic } from './utils.js';

// A deliberate break proves a test that guards a protection which already held: the product is broken on purpose,
// the test is seen failing, and the break is put back. Each break swaps one exact text that occurs once, is recorded in
// a register every agent checks, and is reverted by swapping that text back, never by restoring a whole file, so
// another agent's edits elsewhere in the file survive.

function fail(code, message) {
  throw new GenesisError(code, message);
}

const occurrences = (text, part) => text.split(part).length - 1;

const LOCK_WAIT_MS = 10_000;
const LOCK_STEP_MS = 25;
const COPY_BATCH = 32;

// The register's folder is in Git's own directory, which the agent writes: a link in place of it, or of `genesis` above
// it, is refused, so the register and its lock are never read, written or deleted where the link leads.
async function breakFiles(root) {
  const folder = path.resolve(root, await runGitText(root, ['rev-parse', '--git-path', 'genesis/passes']));
  await refuseLinkedFolders(path.dirname(folder), folder, 'BREAK_FOLDER_LINKED');
  return { folder, register: path.join(folder, 'breaks.json'), lock: path.join(folder, 'breaks.lock') };
}

// One apply or revert at a time: the lock folder exists only while one of them reads and rewrites the register and the
// file, so breaks a pass's helper agents make at once never drop each other's record or text. A revert waits for it
// rather than leaving its break applied.
async function locked(files, work) {
  await mkdir(files.folder, { recursive: true });
  for (let waited = 0; ; waited += LOCK_STEP_MS) {
    try { await mkdir(files.lock); break; } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      if (waited >= LOCK_WAIT_MS) fail('BREAK_BUSY', `Another break operation has held ${files.lock} for ${LOCK_WAIT_MS / 1000} s; if none is running, remove that folder.`);
      await new Promise((resolve) => { setTimeout(resolve, LOCK_STEP_MS); });
    }
  }
  try { return await work(); } finally { await rm(files.lock, { recursive: true, force: true }); }
}

async function readRegister(file) {
  try { return JSON.parse(await readRegularFile(file)); } catch (error) {
    if (error?.code === 'ENOENT') return { applied: [] };
    throw error;
  }
}

function projectPath(root, file) {
  if (typeof file !== 'string' || !file || path.isAbsolute(file) || file.split(/[\\/]/u).includes('..')) {
    fail('BREAK_INVALID', `A break's file is a project-relative path: ${JSON.stringify(file)}.`);
  }
  return path.join(root, file);
}

// A break's file, refused when it lies outside the project once the links on its way are followed: a link in the
// project, committed or not (`vendor -> /elsewhere`), would lead the swap's write there. Returned with its links
// followed, so a link to a file in the project is read and written as that file. One not there yet passes, and its read
// fails as before.
async function projectFile(root, file) {
  const location = projectPath(root, file);
  const target = await realpath(location).catch(() => null);
  if (target && !within(await realpath(root), target)) {
    fail('BREAK_INVALID', `A break's file lies outside the project through a link: ${JSON.stringify(file)}; a break swaps text only in the project's own files.`);
  }
  return target ?? location;
}

// A break's text, read while the lock is held only from a regular file: a FIFO there would hang the read, and with it
// every other agent waiting on the lock.
async function breakText(location, file) {
  try { return await readRegularFile(location); } catch (error) {
    if (error?.code === 'FILE_NOT_REGULAR') fail('BREAK_INVALID', `A break's file ${JSON.stringify(file)} is not a regular file; a break swaps text only in one.`);
    throw error;
  }
}

/**
 * Applies one deliberate break: `find`, which must occur exactly once in `file`, becomes `replace`, which must not
 * occur there yet. One pass holds breaks at a time, as the register shows; the break is recorded there before the file
 * changes. Nothing is written when any check fails.
 */
export async function applyBreak({ projectRoot, rootMode = 'repository', pass, id, file, find, replace } = {}) {
  if (!PASSES.some(({ task }) => task === pass)) fail('BREAK_INVALID', `${JSON.stringify(pass)} is not a pass.`);
  if (typeof id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(id)) fail('BREAK_INVALID', 'A break\'s id is lowercase letters, digits and hyphens.');
  if (typeof find !== 'string' || !find || typeof replace !== 'string' || find === replace) {
    fail('BREAK_INVALID', 'A break swaps a nonempty find text for a different replace text.');
  }
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Break' });
  const location = await projectFile(root, file);
  const files = await breakFiles(root);
  return locked(files, async () => {
    const register = await readRegister(files.register);
    if (register.applied.some((entry) => entry.id === id)) fail('BREAK_INVALID', `A break named ${id} is already applied.`);
    const holder = register.applied.find((entry) => entry.pass !== pass);
    if (holder) {
      fail('BREAK_LOCKED', `${holder.pass} holds the break lock with ${holder.id} in ${holder.file}; wait until it reverts. If no agent `
        + `of ${holder.pass} is running, run genesis break revert ${holder.id}; the breaks applied are recorded in ${files.register}.`);
    }
    const text = await breakText(location, file);
    const found = occurrences(text, find);
    if (found !== 1) fail('BREAK_MATCH', `The find text occurs ${found} times in ${file}; a break swaps text that occurs exactly once.`);
    if (occurrences(text, replace) !== 0) fail('BREAK_MATCH', `The replace text already occurs in ${file}; choose text the revert can find exactly once.`);
    const entry = { id, pass, file, find, replace, appliedAt: new Date().toISOString().replace(/\.\d{3}Z$/u, 'Z') };
    await writeFileAtomic(files.register, `${JSON.stringify({ applied: [...register.applied, entry] }, null, 2)}\n`);
    await writeFile(location, text.replace(find, () => replace));
    return entry;
  });
}

/**
 * Reverts one break by swapping its replace text, which must occur exactly once, back to its find text, then removes it
 * from the register. Nothing changes when the replace text is not found exactly once.
 */
export async function revertBreak({ projectRoot, rootMode = 'repository', id } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Break' });
  const files = await breakFiles(root);
  return locked(files, async () => {
    const register = await readRegister(files.register);
    const entry = register.applied.find((candidate) => candidate.id === id);
    if (!entry) fail('BREAK_UNKNOWN', `No break named ${JSON.stringify(id)} is applied.`);
    // A break whose file can no longer be read safely stays recorded, holding every other pass's breaks, until the person
    // clears it by hand.
    const stuck = (error) => {
      if (error?.code !== 'BREAK_INVALID') throw error;
      fail('BREAK_INVALID', `${error.message} It cannot be reverted: put its find text back in place of its replace text by hand, `
        + `then remove the entry ${JSON.stringify(id)} from ${files.register}.`);
    };
    const location = await projectFile(root, entry.file).catch(stuck);
    const text = await breakText(location, entry.file).catch(stuck);
    const found = occurrences(text, entry.replace);
    // Recorded but never written (stopped between the two): the find text is still there once, so only the record goes.
    const unwritten = found === 0 && occurrences(text, entry.find) === 1;
    if (found !== 1 && !unwritten) {
      fail('BREAK_REVERT_MATCH', `The break's text occurs ${found} times in ${entry.file}, so it cannot be put back safely; restore `
        + `that one swap by hand and run genesis break revert ${id} again.`);
    }
    if (!unwritten) await writeFile(location, text.replace(entry.replace, () => entry.find));
    await writeFileAtomic(files.register, `${JSON.stringify({ applied: register.applied.filter((candidate) => candidate !== entry) }, null, 2)}\n`);
    return entry;
  });
}

/** The breaks still applied, which every agent reverts before anything else runs when it starts or resumes. */
export async function breakStatus({ projectRoot, rootMode = 'repository' } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Break' });
  return readRegister((await breakFiles(root)).register);
}

const listed = async (cwd, args) => (await runGit(cwd, args)).stdout.toString('utf8').split('\0').filter(Boolean);
const within = (folder, file) => !path.relative(folder, file).split(path.sep).includes('..');

// A link at `at` to the working tree's `target`, a junction for a folder on Windows.
async function link(target, at) {
  await mkdir(path.dirname(at), { recursive: true });
  await symlink(target, at, (await stat(target).catch(() => null))?.isDirectory() ? 'junction' : 'file');
}

// An ignored folder of the copy's own, such as a dependency folder, each entry (and each entry of an `@scope/` folder) a
// link to the working tree's, except a link to one of the project's own packages, such as a workspace, which links to
// the copy's, so its broken code runs.
async function linkedFolder(from, to, top, copy) {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const at = path.join(to, entry.name);
    if (entry.isDirectory() && entry.name.startsWith('@')) {
      await linkedFolder(source, at, top, copy);
      continue;
    }
    const target = entry.isSymbolicLink() ? await realpath(source).catch(() => null) : null;
    const own = target && within(top, target) && !path.relative(top, target).split(path.sep).includes('node_modules');
    await link(own ? path.join(copy, path.relative(top, target)) : source, at);
  }
}

// A detached worktree of `commit` in the temporary folder, under `top`'s repository, its tracked files written by
// `fill` (checked out when none is given), and links to the working tree's ignored files (dependencies, `.env`, build
// output) wherever the copy has nothing of its own. Returns the copy's folder and `remove`, which deletes it, never
// following its links.
async function worktreeCopy(top, commit, prefix, fill = null) {
  const copy = await realpath(await mkdtemp(path.join(os.tmpdir(), prefix)));
  const remove = async () => {
    const removed = await runGit(top, ['worktree', 'remove', '--force', '--force', copy]).then(() => true, () => false);
    if (!removed) {
      await rm(copy, { recursive: true, force: true });
      await runGit(top, ['worktree', 'prune']).catch(() => {});
    }
  };
  try {
    await runGit(top, ['worktree', 'add', '--detach', ...(fill ? ['--no-checkout'] : []), '--quiet', copy, commit]);
    if (fill) await fill(copy);
    // An ignored folder is a folder of the copy's own holding links, never one link, which Git sees as a file that a
    // folder's ignore pattern (`dist/`) does not match, so a command in the copy would see it as new work.
    for (const entry of await listed(top, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'])) {
      const file = entry.replace(/\/$/u, '');
      const source = path.join(top, file);
      if (await lstat(path.join(copy, file)).catch(() => null)) continue;
      if ((await lstat(source)).isDirectory()) await linkedFolder(source, path.join(copy, file), top, copy);
      else await link(source, path.join(copy, file));
    }
  } catch (error) {
    await remove();
    throw error;
  }
  return { copy, remove };
}

/**
 * The working tree as it is now, in a copy of its own in the temporary folder, so a break made there is never seen by
 * the agents reading and testing the working tree: a worktree of HEAD holding the working tree's tracked and untracked
 * files as they are, uncommitted changes included, and links to its ignored ones (dependencies, `.env`, build output).
 * Returns the copy's folders and `remove`, which deletes it, never following its links.
 */
async function privateCopy(root) {
  const top = (await gitContext(root)).repositoryRoot;
  if (!(await runGitText(top, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).catch(() => ''))) {
    fail('BREAK_NO_COMMIT', 'A break runs in a copy of the tree made from HEAD, and this repository has no commit yet.');
  }
  const { copy, remove } = await worktreeCopy(top, 'HEAD', 'genesis-break-', async (into) => {
    // Copied in concurrent batches, so a large tree costs its copying, not one file's latency after another.
    const files = await listed(top, ['ls-files', '--cached', '--others', '--exclude-standard', '-z']);
    for (let index = 0; index < files.length; index += COPY_BATCH) {
      await Promise.all(files.slice(index, index + COPY_BATCH).map(async (file) => {
        const source = path.join(top, file);
        if (await lstat(source).catch(() => null)) await cp(source, path.join(into, file), { recursive: true, verbatimSymlinks: true });
      }));
    }
    await runGit(into, ['reset', '--quiet']);
  });
  return { top, copy, root: path.join(copy, path.relative(top, root)), remove };
}

/**
 * The project as `commit` holds it, in a copy of its own in the temporary folder: a worktree of that commit, checked
 * out, with links to the working tree's ignored files, so a command there runs with the project's dependencies.
 * Returns the copy's folders, `root` the project's root in it, and `remove`, which the caller always runs.
 */
export async function commitCopy(root, commit) {
  const top = (await gitContext(root)).repositoryRoot;
  const { copy, remove } = await worktreeCopy(top, commit, 'genesis-commit-');
  return { top, copy, root: path.join(copy, path.relative(top, root)), remove };
}

// Makes the copy's `file` its own before a break swaps text in it: each link on its path that leads out of the copy,
// such as an ignored file's or a dependency's, which a write would follow into the working tree, becomes a copy of what
// it links to. Refused when the file still lies outside the copy.
async function ownFile(copy, file) {
  let at = copy;
  for (const part of path.relative(copy, file).split(path.sep)) {
    at = path.join(at, part);
    const info = await lstat(at).catch(() => null);
    if (!info) return;
    if (!info.isSymbolicLink()) continue;
    const target = await realpath(at).catch(() => null);
    if (!target || within(copy, target)) continue;
    await rm(at);
    await cp(target, at, { recursive: true, verbatimSymlinks: true });
  }
  if (!within(copy, await realpath(file).catch(() => file))) fail('BREAK_INVALID', `${file} lies outside the copy a break runs in.`);
}

/**
 * Applies one break, or each of an array (`breaks`), in a copy of the working tree of its own, runs `command` (an argv
 * array) there with its output passed on, and deletes the copy whatever happens: when the command fails, and when this
 * process is interrupted or terminated. The working tree, where other agents read and test, never holds the break: a
 * break in a file the copy links to the working tree, an ignored file or a dependency's, is made in a copy of that file.
 * `stdout`, a writable stream, takes the command's standard output instead of this process's. Returns the command's
 * exit status.
 */
export async function runWithBreak({ projectRoot, rootMode = 'repository', pass, command, breaks, stdout, ...swap } = {}) {
  if (!Array.isArray(command) || command.length === 0) fail('BREAK_INVALID', 'Give the command to run after --.');
  const swaps = breaks ?? [swap];
  if (!Array.isArray(swaps) || swaps.length === 0) fail('BREAK_INVALID', 'Give one break, or an array of breaks.');
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Break' });
  const { top, copy, root: copyRoot, remove } = await privateCopy(root);
  try {
    for (const one of swaps) {
      // A break in a file the copy links to the working tree, such as `.env` or a dependency's, goes in a copy of it.
      if (typeof one?.file === 'string') await ownFile(copy, projectPath(copyRoot, one.file));
      // Only the swap comes from the break: where it is made, and for which pass, are this run's own.
      const { id, file, find, replace } = one ?? {};
      await applyBreak({ id, file, find, replace, projectRoot: copyRoot, rootMode: 'directory', pass });
    }
    // The command runs where it was asked to, in the copy: the same folder relative to the repository.
    const asked = await realpath(path.resolve(projectRoot ?? process.cwd()));
    const cwd = within(top, asked) ? path.join(copy, path.relative(top, asked)) : copyRoot;
    return await runPassingOutput(command[0], command.slice(1), { cwd, ...(stdout ? { stdout } : {}) });
  } finally {
    await remove();
  }
}
