import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import { PASSES } from './passes.js';
import { runGitText, runPassingOutput } from './process.js';
import { writeFileAtomic } from './utils.js';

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

async function breakFiles(root) {
  const folder = path.resolve(root, await runGitText(root, ['rev-parse', '--git-path', 'genesis/passes']));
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
  try { return JSON.parse(await readFile(file, 'utf8')); } catch (error) {
    if (error?.code === 'ENOENT') return { applied: [] };
    throw error;
  }
}

function projectFile(root, file) {
  if (typeof file !== 'string' || !file || path.isAbsolute(file) || file.split(/[\\/]/u).includes('..')) {
    fail('BREAK_INVALID', `A break's file is a project-relative path: ${JSON.stringify(file)}.`);
  }
  return path.join(root, file);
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
  const location = projectFile(root, file);
  const files = await breakFiles(root);
  return locked(files, async () => {
    const register = await readRegister(files.register);
    if (register.applied.some((entry) => entry.id === id)) fail('BREAK_INVALID', `A break named ${id} is already applied.`);
    const holder = register.applied.find((entry) => entry.pass !== pass);
    if (holder) fail('BREAK_LOCKED', `${holder.pass} holds the break lock with ${holder.id} in ${holder.file}; wait until it reverts.`);
    const text = await readFile(location, 'utf8');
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
    const location = projectFile(root, entry.file);
    const text = await readFile(location, 'utf8');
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

/**
 * Applies a break, runs `command` (an argv array) with its output passed on, and reverts the break whatever happens: when
 * the command fails, and when this process is interrupted or terminated. Returns the command's exit status.
 */
export async function runWithBreak({ projectRoot, rootMode = 'repository', command, ...breakOptions } = {}) {
  if (!Array.isArray(command) || command.length === 0) fail('BREAK_INVALID', 'Give the command to run after --.');
  const entry = await applyBreak({ projectRoot, rootMode, ...breakOptions });
  try {
    return await runPassingOutput(command[0], command.slice(1), { cwd: projectRoot ?? process.cwd() });
  } finally {
    await revertBreak({ projectRoot, rootMode, id: entry.id });
  }
}
