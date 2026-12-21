import { GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import { runGit, runGitText } from './process.js';
import { projectSourceLines, sourceSize, untrackedFiles } from './source-size.js';
import { readStack } from './stack.js';
import { inspectProjectTests } from './test-locations.js';

/** The lines of context a changed range is read with on each side, beyond the lines the change itself touched. */
export const CHANGE_CONTEXT_LINES = 10;
/** The share of the project's source lines at which a run since a commit covers the whole app instead. */
export const CHANGE_FALLBACK_SHARE = 0.5;

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/u;

// Each file's new-side hunks in `git diff --unified=0`: where each starts and how many lines it adds, from the
// `+start,count` of its header, and the files the diff removes. A file whose diff has no hunk (a mode change, a binary
// file) has none.
function diffHunks(text) {
  const files = new Map();
  const removed = [];
  let source = null;
  let current = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) current = null;
    else if (line.startsWith('--- ')) source = line.slice(4).replace(/^a\//u, '');
    else if (line.startsWith('+++ ')) {
      const target = line.slice(4);
      current = target === '/dev/null' ? null : target.replace(/^b\//u, '');
      if (current) files.set(current, []);
      else if (source !== '/dev/null') removed.push(source);
    } else if (current) {
      const hunk = HUNK.exec(line);
      if (hunk) files.get(current).push({ start: Number(hunk[1]), count: hunk[2] === undefined ? 1 : Number(hunk[2]) });
    }
  }
  return { files, removed };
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
 * source counts, as a pass's whole-app run counts it; the review also leaves out its declared test files. One Git diff
 * and one walk of the source, whatever the size of the history.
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
  const [sources, tests, diff, untracked] = await Promise.all([
    projectSourceLines(root, stack),
    pass === 'review' ? inspectProjectTests({ projectRoot: root, rootMode: 'directory', stackPackages }) : null,
    // Unquoted paths, so a name outside ASCII matches the source it names.
    runGit(root, ['-c', 'core.quotePath=false', 'diff', '--unified=0', '--no-color', '--no-renames', '--no-ext-diff', '--relative', commit, '--']),
    // `git diff <commit>` leaves out new files not yet committed; they are changes too, read whole.
    untrackedFiles(root),
  ]);
  const left = new Set(tests?.files ?? []);
  const changed = diffHunks(diff.stdout.toString('utf8'));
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
    deleted: changed.removed.filter((file) => !left.has(file)).sort(),
    changedLines,
    sourceLines,
    share,
    threshold: CHANGE_FALLBACK_SHARE,
    fallback: share >= CHANGE_FALLBACK_SHARE,
  };
}
