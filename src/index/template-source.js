import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { GenesisError } from './errors.js';
import { runGit, runGitText } from './process.js';
import { claudeSkillLinkTarget } from './claude-hooks.js';

/**
 * A template's folder of its branch (`folder` in genesis.templates.json): one repository can hold several starters,
 * each in a folder whose files become the project's root. Names start with no dot, so `.`, `..` and `.git` never match.
 */
export const TEMPLATE_FOLDER = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/u;

// Every Git command here runs in a scratch repository this module removes once read. A fetch would start Git's automatic
// maintenance (and, before Git 2.29, its automatic gc), which detaches and would go on writing in a folder being removed.
const NO_AUTO_MAINTENANCE = ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0'];
const scratchGit = (root, args, options) => runGit(root, [...NO_AUTO_MAINTENANCE, ...args], options);
const scratchGitText = (root, args, options) => runGitText(root, [...NO_AUTO_MAINTENANCE, ...args], options);

// Code points HFS+ (macOS) ignores in names, as Git's is_hfs_dotgit lists them.
const HFS_IGNORABLE = /[\u200C-\u200F\u202A-\u202E\u206A-\u206F\uFEFF]/gu;

/**
 * Whether some file system opens a path part as the project's own `.git`, or as `.` or `..`, as Git's verify_path
 * refuses them: HFS+ ignores case and the code points above; NTFS ignores case and trailing dots and spaces, reads
 * `git~1` as the short name of `.git`, and `.git::$INDEX_ALLOCATION` (anything after a colon is a stream) as `.git`.
 */
function opensAsGitOrParent(part) {
  const name = part.replace(HFS_IGNORABLE, '').split(':')[0].replace(/[. ]+$/u, '').toLowerCase();
  return name === '' || name === '.git' || name === 'git~1';
}

function validateSource(repository, branch) {
  if (typeof repository !== 'string' || !repository || repository.startsWith('-')) {
    throw new GenesisError('TEMPLATE_SOURCE_INVALID', 'A template repository is required.');
  }
  if (!path.isAbsolute(repository)) {
    let url;
    try { url = new URL(repository); } catch { /* diagnosed below */ }
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) {
      throw new GenesisError('TEMPLATE_SOURCE_INVALID', 'Template sources must be HTTPS repositories or explicit local absolute paths.');
    }
  }
  if (typeof branch !== 'string' || !branch || branch.startsWith('-')) {
    throw new GenesisError('TEMPLATE_SOURCE_INVALID', 'A template branch is required.');
  }
}

/** Fetch one commit of the branch into a new bare scratch repository at `root`, and return its revision. */
async function fetchBranch(root, repository, branch) {
  await scratchGit(root, ['init', '--bare', '--quiet']);
  await scratchGit(root, ['check-ref-format', `refs/heads/${branch}`]);
  await scratchGit(root, ['fetch', '--quiet', '--depth=1', '--no-tags', '--', repository, `refs/heads/${branch}`], { timeoutMs: 120_000 });
  return scratchGitText(root, ['rev-parse', 'FETCH_HEAD^{commit}']);
}

/** Read every listed blob through one `git cat-file --batch` process, in listing order. */
async function readBlobs(root, entries) {
  if (entries.length === 0) return [];
  const { stdout } = await scratchGit(root, ['cat-file', '--batch'], {
    input: `${entries.map(({ object }) => object).join('\n')}\n`,
    // Each blob is preceded by "<object> blob <size>\n" and followed by "\n".
    maxBytes: entries.reduce((total, { size }) => total + size + 128, 0),
  });
  const blobs = [];
  let offset = 0;
  for (const { object, size } of entries) {
    const headerEnd = stdout.indexOf(0x0a, offset);
    const header = headerEnd === -1 ? '' : stdout.subarray(offset, headerEnd).toString('utf8');
    const start = headerEnd + 1;
    if (header !== `${object} blob ${size}` || stdout.length < start + size + 1) {
      throw new GenesisError('TEMPLATE_SOURCE_INVALID', `Git did not return template blob ${object}.`);
    }
    blobs.push(stdout.subarray(start, start + size));
    offset = start + size + 1;
  }
  return blobs;
}

/**
 * One ordinary file of a branch's root, or null when the branch has none: fetch the branch and read that one blob,
 * whatever else the branch holds, so the cost follows the file and not the repository.
 */
export async function readGitFile({ repository, branch, file, maxBytes = 1024 * 1024, scratchRoot = os.tmpdir() }) {
  validateSource(repository, branch);
  const temporaryRoot = await mkdtemp(path.join(scratchRoot, 'genesis-template-source-'));
  try {
    const revision = await fetchBranch(temporaryRoot, repository, branch);
    const listing = (await scratchGit(temporaryRoot, ['ls-tree', '-lz', '--full-tree', revision, '--', file])).stdout.toString('utf8');
    const item = listing.split('\0').find(Boolean);
    if (!item) return null;
    const separator = item.indexOf('\t');
    const [mode, type, object, size] = item.slice(0, separator).split(/ +/u);
    if (item.slice(separator + 1) !== file || !['100644', '100755'].includes(mode) || type !== 'blob') {
      throw new GenesisError('TEMPLATE_TREE_INVALID', `${file} is not an ordinary file on branch ${branch}.`);
    }
    if (Number(size) > maxBytes) throw new GenesisError('TEMPLATE_TREE_TOO_LARGE', `${file} exceeds ${maxBytes} bytes.`);
    const [contents] = await readBlobs(temporaryRoot, [{ object, size: Number(size) }]);
    return contents;
  } finally { await rm(temporaryRoot, { recursive: true, force: true }); }
}

/**
 * Fetch a branch once and read ordinary blobs; never execute or check out remote hooks/filters. With a folder, only that
 * folder's files are read, checked and counted, at paths without it: the folder is the project's root.
 * The scratch repository is created below scratchRoot (the system temporary directory by default).
 */
export async function readGitSnapshot({ repository, branch, folder = '', scratchRoot = os.tmpdir() }) {
  validateSource(repository, branch);
  if (folder !== '' && (typeof folder !== 'string' || !TEMPLATE_FOLDER.test(folder))) {
    throw new GenesisError('TEMPLATE_SOURCE_INVALID', 'A template folder is a relative path of plain names.');
  }
  const prefix = folder ? `${folder}/` : '';
  const temporaryRoot = await mkdtemp(path.join(scratchRoot, 'genesis-template-source-'));
  try {
    const revision = await fetchBranch(temporaryRoot, repository, branch);
    // The long listing carries each blob's size, so the limits hold before any content is read.
    const tree = await scratchGit(temporaryRoot, ['ls-tree', '-rlz', '--full-tree', revision]);
    const entries = [];
    let bytes = 0;
    let fileCount = 0;
    for (const item of tree.stdout.toString('utf8').split('\0').filter(Boolean)) {
      const separator = item.indexOf('\t');
      const [mode, type, object, size] = item.slice(0, separator).split(/ +/u);
      const listed = item.slice(separator + 1);
      // Another starter's files, beside this template's folder, are not this template's.
      if (prefix && !listed.startsWith(prefix)) continue;
      const name = listed.slice(prefix.length);
      if (!['100644', '100755', '120000'].includes(mode) || type !== 'blob' || path.isAbsolute(name)
        || name.includes('\\') || name.split('/').some(opensAsGitOrParent)) {
        throw new GenesisError('TEMPLATE_TREE_INVALID', `Template contains an unsupported path or file: ${name}.`);
      }
      if (mode === '120000') {
        // Only short Claude skill links are accepted; never read a large one.
        if (Number(size) > 1024) throw new GenesisError('TEMPLATE_TREE_INVALID', `Template contains an unsupported link: ${name}.`);
      } else {
        bytes += Number(size);
        fileCount += 1;
        if (bytes > 64 * 1024 * 1024 || fileCount > 10_000) {
          throw new GenesisError('TEMPLATE_TREE_TOO_LARGE', 'Template exceeds the source size limit.');
        }
      }
      entries.push({ mode, object, name, size: Number(size) });
    }
    if (prefix && entries.length === 0) {
      throw new GenesisError('TEMPLATE_TREE_INVALID', `Template folder ${folder} holds no files on branch ${branch}.`);
    }
    const blobs = await readBlobs(temporaryRoot, entries);
    const files = [];
    for (const [index, { mode, name }] of entries.entries()) {
      if (mode === '120000') {
        const target = claudeSkillLinkTarget(name);
        if (!target || !blobs[index].equals(Buffer.from(target))) {
          throw new GenesisError('TEMPLATE_TREE_INVALID', `Template contains an unsupported link: ${name}.`);
        }
        // Regenerate these through initialization from the canonical skill files.
        continue;
      }
      files.push({ path: name, contents: blobs[index], mode: mode === '100755' ? 0o777 : 0o666 });
    }
    return { repository, branch, ...(folder ? { folder } : {}), revision, files };
  } finally { await rm(temporaryRoot, { recursive: true, force: true }); }
}
