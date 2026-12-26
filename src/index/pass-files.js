import { lstat, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import {
  appendLedger, appendTicks, checkedBy, ledgerCounts, openRun, passCommandName, passContext, readLedger, readTicks,
  refuse, settleRead,
} from './pass-state.js';
import { runGitText } from './process.js';

// The files a pass reads: a tick says a path was read, with the file's Git blob id then, so a later change to it shows;
// `add` puts a path on the ledger to be read, and `leave-out` takes an unread one off it with a reason, settled by a
// person's own leave-out. Every command checks every path before it writes a line, and settles the read step after.

// The paths named, repo-relative and posix, each once: an absolute path, a `..` or a line break in one is refused.
function ledgerPaths(files) {
  if (!Array.isArray(files) || files.length === 0) refuse('PASS_FILES_REQUIRED', 'Name at least one file.');
  const invalid = files.filter((file) => typeof file !== 'string' || /[\0\n\r]/u.test(file)
    || path.posix.isAbsolute(file.replaceAll('\\', '/')) || path.win32.isAbsolute(file)
    || file.replaceAll('\\', '/').split('/').includes('..'));
  if (invalid.length > 0) {
    refuse('PASS_PATH_INVALID', `Name files by their path in the project, with no .. and not absolute: ${invalid.map((file) => JSON.stringify(file)).join(', ')}.`, { paths: invalid });
  }
  return [...new Set(files.map((file) => path.posix.normalize(file.replaceAll('\\', '/'))))];
}

const notInLedger = (paths) => refuse(
  'PASS_NOT_IN_LEDGER',
  `${paths.join(', ')} ${paths.length === 1 ? 'is' : 'are'} not on this run's ledger; put ${paths.length === 1 ? 'it' : 'them'} there with \`${passCommandName()} add\`.`,
  { paths },
);

// The run, its folder and the project root, with the ledger and ticks as they are.
async function passFiles({ pass, ...options }) {
  const { root, stateRoot } = await passContext(options);
  const { run, folder } = await openRun(stateRoot, pass);
  const [ledger, ticks] = await Promise.all([readLedger(folder), readTicks(folder)]);
  return { root, run, folder, ledger, ticks };
}

const unreadAfter = async (folder) => ledgerCounts(await readLedger(folder), await readTicks(folder)).unread.length;

/**
 * Ticks `files` as read: the first tick of a path counts, with when, by whom and its Git blob id now; a repeat goes in
 * `already` and writes nothing. Refused for a path off the ledger (PASS_NOT_IN_LEDGER) or left out or waiting
 * (PASS_LEFT_OUT), before anything is written. `unread` is the ledger's unread count after.
 * @returns {Promise<{ ticked: string[], already: string[], unread: number }>}
 */
export async function tickPassFiles({ pass = null, files, by = 'agent', now = new Date(), ...options } = {}) {
  const paths = ledgerPaths(files);
  const who = checkedBy(by, ['agent', 'person']);
  const { root, folder, ledger, ticks } = await passFiles({ pass, ...options });
  const off = paths.filter((file) => !ledger.has(file));
  if (off.length > 0) notInLedger(off);
  const leftOut = paths.filter((file) => ledger.get(file).state !== 'unread');
  if (leftOut.length > 0) {
    refuse('PASS_LEFT_OUT', `${leftOut.join(', ')} ${leftOut.length === 1 ? 'is' : 'are'} left out of this run; put ${leftOut.length === 1 ? 'it' : 'them'} back with \`${passCommandName()} add\` to read ${leftOut.length === 1 ? 'it' : 'them'}.`, { paths: leftOut });
  }
  const ticked = paths.filter((file) => !ticks.has(file));
  const already = paths.filter((file) => ticks.has(file));
  if (ticked.length > 0) {
    // One Git call hashes every file as it is now, as `git hash-object -- <file>` would; a file gone since has none.
    const present = [];
    for (const file of ticked) if (await lstat(path.join(root, file)).then(() => true, () => false)) present.push(file);
    const hashed = present.length === 0 ? []
      : (await runGitText(root, ['hash-object', '--stdin-paths'], { input: `${present.join('\n')}\n` })).split('\n');
    const blobs = new Map(present.map((file, index) => [file, hashed[index]]));
    const at = now.toISOString();
    await appendTicks(folder, ticked.map((file) => ({ path: file, at, by: who, blob: blobs.get(file) ?? '' })));
    await settleRead(root, folder, who);
  }
  return { ticked, already, unread: await unreadAfter(folder) };
}

// Whether `file` is a regular, non-empty file inside the project, reached through no link.
async function projectFile(root, file) {
  const full = path.join(await realpath(root), file);
  try {
    if (await realpath(full) !== full) return false;
    const info = await stat(full);
    return info.isFile() && info.size > 0;
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return false;
    throw error;
  }
}

/**
 * Puts `files` on the ledger or takes them off it, checking every one before it writes a line, then settles the read
 * step.
 * - `add`: a path off the ledger, left out or waiting becomes unread, `added by <by>`; it must be a regular, non-empty
 *   file in the project reached through no link (PASS_NOT_A_FILE). Answers `{ added, already, unread }`, an unread
 *   path in `already`.
 * - `leave-out`: an unread, unticked path is left out with `reason` (PASS_REASON_REQUIRED) when a person leaves it out,
 *   else waits for a person, who settles it with their own leave-out. Answers `{ leftOut, waiting, already, unread }`,
 *   a ticked path in `already`, read, and so is one already left out, or already waiting when not left out by a person.
 * `unread` is the ledger's unread count after.
 */
export async function setPassFiles({ pass = null, action, files, reason = null, by = 'agent', ...options } = {}) {
  if (!['add', 'leave-out'].includes(action)) refuse('PASS_ACTION_INVALID', `The action is add or leave-out, not ${JSON.stringify(action)}.`);
  const paths = ledgerPaths(files);
  const who = checkedBy(by, ['agent', 'person']);
  const why = typeof reason === 'string' ? reason.trim() : '';
  if (action === 'leave-out' && !why) refuse('PASS_REASON_REQUIRED', `Say why with --reason: \`${passCommandName()} leave-out <file>... --reason <why>\`.`);
  const { root, folder, ledger, ticks } = await passFiles({ pass, ...options });

  if (action === 'add') {
    const added = paths.filter((file) => ledger.get(file)?.state !== 'unread');
    const notFiles = [];
    for (const file of added) if (!await projectFile(root, file)) notFiles.push(file);
    if (notFiles.length > 0) {
      refuse('PASS_NOT_A_FILE', `${notFiles.join(', ')} ${notFiles.length === 1 ? 'is not a regular, non-empty file' : 'are not regular, non-empty files'} in the project reached through no link.`, { paths: notFiles });
    }
    await appendLedger(folder, added.map((file) => ({ path: file, state: 'unread', info: `added by ${who}` })));
    await settleRead(root, folder, who);
    return { added, already: paths.filter((file) => !added.includes(file)), unread: await unreadAfter(folder) };
  }

  const off = paths.filter((file) => !ledger.has(file));
  if (off.length > 0) notInLedger(off);
  const state = who === 'person' ? 'left-out' : 'waiting';
  // A ticked path stays read; one left out stays so, and a waiting one waits on until a person leaves it out.
  const moved = paths.filter((file) => {
    const current = ledger.get(file).state;
    return current === 'unread' ? !ticks.has(file) : current === 'waiting' && state === 'left-out';
  });
  await appendLedger(folder, moved.map((file) => ({ path: file, state, info: why })));
  await settleRead(root, folder, who);
  return {
    leftOut: state === 'left-out' ? moved : [],
    waiting: state === 'waiting' ? moved : [],
    already: paths.filter((file) => !moved.includes(file)),
    unread: await unreadAfter(folder),
  };
}
