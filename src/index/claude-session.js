import { lstat, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { HOST_CONTEXT_MAX_BYTES } from './host-context.js';
import { runGitText } from './process.js';
import { isAtomicTemporary, readRegularFile, refuseLinkedFolders, sha256, writeFileAtomic } from './utils.js';

// Claude spills each hook output over 10,000 characters to a file, so its session hooks deliver the guide in parts of
// at most this many characters, each below that spill with its heading.
export const CLAUDE_PART_CHARACTERS = 9000;
// The project's own guidance: the operating guide, the engineering and collaboration approaches and the skill catalogue.
export const CLAUDE_GUIDE_MAX_CHARACTERS = 36000;
const HOST_HEADING = '\n\nHOST CONTEXT\n\n';
// Enough parts for the guide at its cap beside the host's part at its bound (a byte is at most one UTF-16 character),
// so a host using all of its bound never costs Claude the guide.
export const CLAUDE_SESSION_PARTS = Math.ceil(
  (CLAUDE_GUIDE_MAX_CHARACTERS + HOST_HEADING.length + HOST_CONTEXT_MAX_BYTES.session) / CLAUDE_PART_CHARACTERS,
);
export const CLAUDE_SESSION_CAPACITY = CLAUDE_SESSION_PARTS * CLAUDE_PART_CHARACTERS;

const count = (value) => value.toLocaleString('en-US');

/**
 * How many characters of a composed session guide are the host's: all of a complete host delivery, or what follows the
 * HOST CONTEXT heading for a host contribution.
 * @param {string} output the composed guide
 * @param {{ kind: 'contribution' | 'delivery' } | null} hostContext what the host resolver returned, if anything
 */
export function hostPartCharacters(output, hostContext) {
  if (hostContext?.kind === 'delivery') return output.length;
  if (hostContext?.kind !== 'contribution') return 0;
  const heading = output.lastIndexOf(HOST_HEADING);
  return heading < 0 ? 0 : output.length - heading - HOST_HEADING.length;
}

/**
 * Claude's part `part` of the guide, with its heading, or '' when the guide ends before it. A guide over the parts'
 * capacity is never delivered in part: part 1 says why, naming the part over its own bound, and the others are empty.
 * @param {string} output the composed guide
 * @param {number} part from 1 to CLAUDE_SESSION_PARTS
 * @param {number} hostCharacters how many of its characters are the host's (hostPartCharacters)
 */
export function claudeSessionPart(output, part, hostCharacters) {
  if (output.length > CLAUDE_SESSION_CAPACITY) {
    if (part !== 1) return '';
    const project = output.length - hostCharacters;
    const hostOver = hostCharacters > HOST_CONTEXT_MAX_BYTES.session;
    const over = hostOver
      ? `the host's part is ${count(hostCharacters)} characters, over its ${count(HOST_CONTEXT_MAX_BYTES.session)}, beside the project guidance of ${count(project)}`
      : `the project guidance is ${count(project)} characters, over its ${count(CLAUDE_GUIDE_MAX_CHARACTERS)}, beside the host's part of ${count(hostCharacters)}`;
    const shorten = hostOver ? "the host's guidance" : 'the project guidance';
    return `GENESIS GUIDANCE UNAVAILABLE: The session guide is ${count(output.length)} characters, over the `
      + `${count(CLAUDE_SESSION_CAPACITY)} the ${CLAUDE_SESSION_PARTS} Claude session hooks deliver: ${over}. The guide was `
      + `not delivered. Tell the user before doing project work. Shorten ${shorten} and restart the conversation to load `
      + 'it completely.\n';
  }
  let start = (part - 1) * CLAUDE_PART_CHARACTERS;
  let end = start + CLAUDE_PART_CHARACTERS;
  // Keep UTF-16 surrogate pairs together at the shared part boundaries.
  if (/[\uDC00-\uDFFF]/u.test(output[start] || '')) start--;
  if (/[\uDC00-\uDFFF]/u.test(output[end] || '')) end--;
  const text = output.slice(start, end);
  return text
    ? `Genesis session guidance, part ${part} of ${Math.ceil(output.length / CLAUDE_PART_CHARACTERS)} (read in numeric order):\n${text}`
    : '';
}

// Claude starts the session parts together: part 1 renders the guide once into a file of the session, and the others
// read it instead of each running the resolver, Git, a skills sync and the whole render for a slice.
// How long a part waits for part 1's render before rendering the guide itself, well within the hooks' 30 seconds.
export const CLAUDE_SESSION_WAIT_MS = 10_000;
// A render is this start's when part 1 wrote it at most this long before the reading part started. A resume, clear or
// compaction keeps the session id, and an earlier start's render is older.
export const CLAUDE_SESSION_FRESH_MS = 5_000;
const CLAUDE_SESSION_RETENTION_MS = 24 * 60 * 60 * 1000;
const POLL_MS = 50;
// Claude's session ids are UUIDs; anything else that could leave the folder or hide in it has no shared render.
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

/**
 * Where a Claude session's render lives: `<Git common directory>/genesis/claude-session/<session id>.json`, which Git
 * never lists. Null, so each part renders the guide itself, for no or an unusual session id, or outside Git.
 */
export async function claudeSessionRenderFile(projectRoot, sessionId) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return null;
  try {
    const common = await runGitText(projectRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    return path.join(common, 'genesis', 'claude-session', `${sessionId}.json`);
  } catch {
    return null;
  }
}

// A session's render, or the temporary writeFileAtomic left of one: the only files the cleanup deletes.
const renderName = (name) => {
  const render = isAtomicTemporary(name) ? name.replace(/\.[^.]+\.tmp$/u, '') : name;
  return render.endsWith('.json') && SESSION_ID.test(render.slice(0, -'.json'.length));
};

/**
 * Part 1 writes its render whole, with its hash, then removes the sessions' renders older than a day. The folder is in
 * the Git directory, which the agent writes: a link in place of it, or of the folder holding it, is refused, and the
 * cleanup deletes only regular files named as renders.
 */
export async function writeClaudeSessionRender(file, { text, hostCharacters }) {
  const renderedAt = Date.now();
  const directory = path.dirname(file);
  await refuseLinkedFolders(path.dirname(directory), directory, 'CLAUDE_SESSION_LINKED');
  await writeFileAtomic(file, `${JSON.stringify({ hash: sha256(text), renderedAt, hostCharacters, text })}\n`);
  await Promise.all((await readdir(directory, { withFileTypes: true })).filter((entry) => entry.isFile() && renderName(entry.name)).map(async ({ name }) => {
    const entry = path.join(directory, name);
    try {
      const info = await lstat(entry);
      if (info.isFile() && renderedAt - info.mtimeMs > CLAUDE_SESSION_RETENTION_MS) await rm(entry, { force: true });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }));
}

/**
 * Part 1's render for this start of the session: `read` with its text and host characters once a render written at
 * or after `since` is there and matches its hash, `mismatch` at once when it does not, or `timeout` after `waitMs`.
 */
export async function readClaudeSessionRender(file, { since, waitMs = CLAUDE_SESSION_WAIT_MS, pollMs = POLL_MS }) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    let record = null;
    try {
      record = JSON.parse(await readRegularFile(file));
    } catch (error) {
      // A render in a FIFO or behind a link is none Genesis wrote: it does not match, and is never waited on or followed.
      if (error.code === 'FILE_NOT_REGULAR') return { status: 'mismatch' };
      if (!(error instanceof SyntaxError) && !['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
    }
    if (typeof record?.renderedAt === 'number' && record.renderedAt >= since) {
      if (typeof record.text !== 'string' || record.hash !== sha256(record.text) || !Number.isInteger(record.hostCharacters)) {
        return { status: 'mismatch' };
      }
      return { status: 'read', text: record.text, hostCharacters: record.hostCharacters };
    }
    if (Date.now() >= deadline) return { status: 'timeout' };
    await delay(pollMs);
  }
}
