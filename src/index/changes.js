import { GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import { runGit, runGitText } from './process.js';
import { ownSource, projectSourceLines, sourceSize, stackPackageRoots, untrackedFiles } from './source-size.js';
import { readStack } from './stack.js';
import { atTestLocation, inspectProjectTests } from './test-locations.js';

/** The lines of context a changed range is read with on each side, beyond the lines the change itself touched. */
export const CHANGE_CONTEXT_LINES = 10;
/** The share of the project's source lines at which a run since a commit covers the whole app instead. */
export const CHANGE_FALLBACK_SHARE = 0.5;

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/u;

const ESCAPES = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11 };

// A name as a `---`/`+++` line gives it, without its `a/` or `b/`: Git ends one holding a space with a tab, and quotes
// one holding a quote, a backslash or a control character, C-style, even with `core.quotePath=false`.
function diffName(raw) {
  let name = raw.replace(/\t$/u, '');
  if (name.length > 1 && name.startsWith('"') && name.endsWith('"')) {
    const body = Buffer.from(name.slice(1, -1), 'utf8');
    const bytes = [];
    for (let index = 0; index < body.length; index += 1) {
      if (body[index] !== 0x5c) { bytes.push(body[index]); continue; }
      index += 1;
      const next = String.fromCharCode(body[index]);
      if (/[0-7]/u.test(next)) {
        bytes.push(Number.parseInt(body.subarray(index, index + 3).toString('latin1'), 8));
        index += 2;
      } else bytes.push(ESCAPES[next] ?? body[index]);
    }
    name = Buffer.from(bytes).toString('utf8');
  }
  return name.replace(/^[ab]\//u, '');
}

// Each file's new-side hunks in `git diff --unified=0`: where each starts and how many lines it adds, from the
// `+start,count` of its header, and the files the diff removes. A file whose diff has no hunk (a mode change, a binary
// file) has none. A `---`/`+++` line names a file only in a file's header, before its first hunk: in a hunk it is a
// changed line, such as an added "++ more" or a removed "-- note". The diff is read as it comes, chunk by chunk: a
// changed line is skipped to its end unread, so only the headers are ever held, whatever the diff's size.
function diffHunks() {
  const files = new Map();
  const removed = [];
  let source = null;
  let current = null;
  let header = false;
  let pending = [];
  let skipping = false;
  let atStart = true;
  const line = (text) => {
    if (text.startsWith('diff --git ')) {
      current = null;
      header = true;
    } else if (header && text.startsWith('--- ')) source = text === '--- /dev/null' ? '/dev/null' : diffName(text.slice(4));
    else if (header && text.startsWith('+++ ')) {
      current = text === '+++ /dev/null' ? null : diffName(text.slice(4));
      if (current) files.set(current, []);
      else if (source !== '/dev/null') removed.push(source);
    } else if (text.startsWith('@@ ')) {
      header = false;
      const hunk = HUNK.exec(text);
      if (hunk && current) files.get(current).push({ start: Number(hunk[1]), count: hunk[2] === undefined ? 1 : Number(hunk[2]) });
    }
  };
  const flush = () => {
    if (!skipping && pending.length) line(Buffer.concat(pending).toString('utf8'));
    pending = [];
    skipping = false;
    atStart = true;
  };
  return {
    push(chunk) {
      let at = 0;
      while (at < chunk.length) {
        // Inside a hunk, a line opening with a change mark (or "\ No newline") is a changed line.
        if (atStart) skipping = !header && [0x2b, 0x2d, 0x20, 0x5c].includes(chunk[at]);
        atStart = false;
        const end = chunk.indexOf(0x0a, at);
        if (!skipping) pending.push(chunk.subarray(at, end === -1 ? chunk.length : end));
        if (end === -1) return;
        flush();
        at = end + 1;
      }
    },
    end() {
      flush();
      return { files, removed };
    },
  };
}

// A file's ranges to read: each hunk's new-side lines (a deletion-only hunk, its anchor line), widened by the context
// lines on each side, kept within the file, and merged where they overlap or touch.
function fileRanges(hunks, lineCount) {
  const last = Math.max(lineCount, 1);
  const ranges = hunks
    .map(({ start, count }) => (count === 0 ? [start, start + 1] : [start, start + count - 1]))
    .map(([from, to]) => [Math.max(1, from - CHANGE_CONTEXT_LINES), Math.min(last, to + CHANGE_CONTEXT_LINES)])
    .sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [from, to] of ranges) {
    const previous = merged.at(-1);
    if (previous && from <= previous.end + 1) previous.end = Math.max(previous.end, to);
    else merged.push({ start: from, end: to });
  }
  return merged;
}

/**
 * The project's own source the changes since `since` touch, as a pass's run since that commit reads it: each changed
 * file's ranges (the changed lines with their context), the lines changed, their share of the project's source lines,
 * and whether that share reaches the threshold at which the run covers the whole app instead. Only the project's own
 * source counts, as a pass's whole-app run counts it; the review also leaves out its declared test files. One Git diff,
 * read as it comes and never held whole, and one walk of the source, whatever the size of the history.
 */
export async function inspectProjectChanges({ projectRoot, rootMode = 'repository', since, pass = null, stackPackages = [] } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Changes' });
  const commit = typeof since === 'string' && /^[0-9a-f]{7,64}$/u.test(since)
    ? await runGitText(root, ['rev-parse', '--verify', '--quiet', `${since}^{commit}`]).catch(() => '')
    : '';
  const head = await runGitText(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).catch(() => '');
  if (!commit || !head || await runGitText(root, ['merge-base', commit, 'HEAD']).catch(() => '') !== commit) {
    throw new GenesisError('CHANGES_COMMIT_INVALID', `${JSON.stringify(since)} is not a commit in HEAD's history; name one by its hash.`);
  }
  const stack = await readStack(root, { stackPackages });
  const parser = diffHunks();
  const [sources, tests, , untracked] = await Promise.all([
    projectSourceLines(root, stack),
    pass === 'review' ? inspectProjectTests({ projectRoot: root, rootMode: 'directory', stackPackages }) : null,
    // Unquoted paths, so a name outside ASCII matches the source it names; the files' own lines, run through no diff
    // program or textconv filter the repository's attributes and config name.
    runGit(root, ['-c', 'core.quotePath=false', 'diff', '--unified=0', '--no-color', '--no-renames', '--no-ext-diff', '--no-textconv', '--relative', commit, '--'],
      { onStdout: (chunk) => parser.push(chunk) }),
    // `git diff <commit>` leaves out new files not yet committed; they are changes too, read whole.
    untrackedFiles(root),
  ]);
  const left = new Set(tests?.files ?? []);
  const own = ownSource(stackPackageRoots(stack));
  const changed = parser.end();
  const files = [];
  for (const [file, hunks] of changed.files) {
    if (!sources.has(file) || left.has(file) || hunks.length === 0) continue;
    const changedLines = hunks.reduce((total, { count }) => total + Math.max(count, 1), 0);
    files.push({ path: file, ranges: fileRanges(hunks, sources.get(file)), changedLines });
  }
  for (const file of untracked) {
    const count = sources.get(file);
    if (!count || left.has(file) || changed.files.has(file)) continue;
    files.push({ path: file, ranges: [{ start: 1, end: count }], changedLines: count });
  }
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  const changedLines = files.reduce((total, file) => total + file.changedLines, 0);
  const sourceLines = sourceSize(sources).lines;
  const share = sourceLines ? changedLines / sourceLines : 0;
  return {
    since: commit,
    sinceShort: await runGitText(root, ['rev-parse', '--short', commit]),
    head,
    files,
    // A removed file is listed when it was the project's own source, as the files the run reads are; the review leaves
    // out a removed test file by its declared location, since it is no longer on disk.
    deleted: changed.removed.filter((file) => own(file) && !atTestLocation(tests?.locations ?? [], file)).sort(),
    changedLines,
    sourceLines,
    share,
    threshold: CHANGE_FALLBACK_SHARE,
    fallback: share >= CHANGE_FALLBACK_SHARE,
  };
}
