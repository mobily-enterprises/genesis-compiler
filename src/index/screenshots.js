import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import { runGitText } from './process.js';

// A pass's screenshots of a committed state are kept in Git's own directory, never committed, and named after the
// commit they show, so a later pass reuses a picture only while HEAD is that commit and the tree is clean. A picture of
// uncommitted work describes nothing that can be found again: it stays in the pass's own folder instead.

function fail(code, message) {
  throw new GenesisError(code, message);
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const THEMES = ['light', 'dark'];
const NAME = /^([0-9a-f]+)__([a-z0-9]+(?:-[a-z0-9]+)*)__([a-z0-9]+(?:-[a-z0-9]+)*)__([1-9][0-9]*)__(light|dark)__([a-z0-9]+(?:-[a-z0-9]+)*)\.png$/u;

// The folder, the short HEAD and whether the tree is clean, read at once. A repository with no commit yet has no HEAD
// and nothing a screenshot could show, so it counts as not clean.
async function screenshotState(projectRoot, rootMode) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Screenshot' });
  const [folder, commit, status] = await Promise.all([
    runGitText(root, ['rev-parse', '--git-path', 'genesis/passes/screens']),
    runGitText(root, ['rev-parse', '--short', 'HEAD']).catch(() => null),
    runGitText(root, ['status', '--porcelain', '--untracked-files=normal']),
  ]);
  return { folder: path.resolve(root, folder), commit, clean: commit !== null && status === '' };
}

function screenshotParts({ screen, state = 'default', width, theme, role = 'guest' }) {
  for (const [part, value] of Object.entries({ screen, state, role })) {
    if (typeof value !== 'string' || !SLUG.test(value)) fail('SHOTS_INVALID', `A screenshot's ${part} is lowercase letters, digits and hyphens: ${JSON.stringify(value)}.`);
  }
  const pixels = typeof width === 'string' && /^[1-9][0-9]*$/u.test(width) ? Number(width) : width;
  if (!Number.isSafeInteger(pixels) || pixels < 1) fail('SHOTS_INVALID', `A screenshot's width is a positive integer: ${JSON.stringify(width)}.`);
  if (!THEMES.includes(theme)) fail('SHOTS_INVALID', `A screenshot's theme is light or dark: ${JSON.stringify(theme)}.`);
  return [screen, state, pixels, theme, role];
}

async function pictures(folder) {
  try {
    return (await readdir(folder, { withFileTypes: true })).filter((entry) => entry.isFile() && entry.name.endsWith('.png')).map(({ name }) => name).sort();
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
}

/**
 * The path a screenshot of the committed state takes: `<short HEAD>__<screen>__<state>__<width>__<theme>__<role>.png`
 * in Git's own directory, created when missing. It refuses a tree with changes not yet committed. It writes no picture.
 * @returns {Promise<{ path: string, name: string, commit: string }>}
 */
export async function screenshotPath({ projectRoot, rootMode = 'repository', ...shot } = {}) {
  const parts = screenshotParts(shot);
  const { folder, commit, clean } = await screenshotState(projectRoot, rootMode);
  if (!clean) {
    fail('SHOTS_DIRTY', 'The tree has changes not yet committed: commit first, since a kept screenshot shows a commit. '
      + 'Pictures of work not yet committed stay in the pass\'s own folder.');
  }
  await mkdir(folder, { recursive: true });
  const name = `${[commit, ...parts].join('__')}.png`;
  return { path: path.join(folder, name), name, commit };
}

// Every picture in the folder, sorted, each with its parts when it is valid.
async function inventory(projectRoot, rootMode) {
  const { folder, commit, clean } = await screenshotState(projectRoot, rootMode);
  const valid = [];
  const stale = [];
  const ofHead = [];
  for (const name of await pictures(folder)) {
    const match = NAME.exec(name);
    if (!match || match[1] !== commit) { stale.push(name); continue; }
    ofHead.push(name);
    if (!clean) continue;
    const [, , screen, state, width, theme, role] = match;
    valid.push({ name, path: path.join(folder, name), screen, state, width: Number(width), theme, role });
  }
  return { folder, commit, clean, valid, stale, ofHead };
}

/**
 * The kept screenshots: valid ones were taken at HEAD and the tree is still clean; pictures of another commit, and
 * any not named by the pattern, are stale. Pictures of HEAD are neither while the tree is dirty.
 */
export async function listScreenshots({ projectRoot, rootMode = 'repository' } = {}) {
  const { commit, clean, valid, stale } = await inventory(projectRoot, rootMode);
  return { commit, clean, valid, stale };
}

/**
 * Deletes every screenshot of another commit, or every screenshot with `all`. Pictures of HEAD stay while the tree is
 * dirty: they are not valid then, but are again once the work is committed or put back.
 */
export async function pruneScreenshots({ projectRoot, rootMode = 'repository', all = false } = {}) {
  const { folder, stale, ofHead } = await inventory(projectRoot, rootMode);
  const removed = (all ? [...ofHead, ...stale] : stale).sort();
  await Promise.all(removed.map((name) => rm(path.join(folder, name), { force: true })));
  return { removed };
}
