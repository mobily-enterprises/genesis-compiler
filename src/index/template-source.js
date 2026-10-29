import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { GenesisError } from './errors.js';
import { runGit, runGitText } from './process.js';
import { claudeSkillLinkTarget } from './claude-hooks.js';

function validateRepository(repository) {
  if (typeof repository !== 'string' || !repository || repository.startsWith('-')) {
    throw new GenesisError('TEMPLATE_SOURCE_INVALID', 'A template repository is required.');
  }
  if (path.isAbsolute(repository)) return;
  let url;
  try { url = new URL(repository); } catch { /* diagnosed below */ }
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) {
    throw new GenesisError('TEMPLATE_SOURCE_INVALID', 'Template sources must be HTTPS repositories or explicit local absolute paths.');
  }
}

/**
 * Fetch a branch once and read ordinary blobs; never execute or check out remote hooks/filters.
 * The scratch repository is created below scratchRoot (the system temporary directory by default).
 */
export async function readGitSnapshot({ repository, branch, scratchRoot = os.tmpdir() }) {
  validateRepository(repository);
  if (typeof branch !== 'string' || !branch || branch.startsWith('-')) {
    throw new GenesisError('TEMPLATE_SOURCE_INVALID', 'A template branch is required.');
  }
  const temporaryRoot = await mkdtemp(path.join(scratchRoot, 'genesis-template-source-'));
  try {
    await runGit(temporaryRoot, ['init', '--bare', '--quiet']);
    await runGit(temporaryRoot, ['check-ref-format', `refs/heads/${branch}`]);
    await runGit(temporaryRoot, ['fetch', '--quiet', '--depth=1', '--no-tags', '--', repository, `refs/heads/${branch}`], { timeoutMs: 120_000 });
    const revision = await runGitText(temporaryRoot, ['rev-parse', 'FETCH_HEAD^{commit}']);
    const tree = await runGit(temporaryRoot, ['ls-tree', '-rz', '--full-tree', revision]);
    const files = [];
    let bytes = 0;
    for (const item of tree.stdout.toString('utf8').split('\0').filter(Boolean)) {
      const separator = item.indexOf('\t');
      const [mode, type, object] = item.slice(0, separator).split(' ');
      const name = item.slice(separator + 1);
      if (!['100644', '100755', '120000'].includes(mode) || type !== 'blob' || path.isAbsolute(name)
        || name.includes('\\') || name.split('/').some((part) => !part || ['.', '..', '.git'].includes(part.toLowerCase()))) {
        throw new GenesisError('TEMPLATE_TREE_INVALID', `Template contains an unsupported path or file: ${name}.`);
      }
      const blob = await runGit(temporaryRoot, ['cat-file', 'blob', object]);
      if (mode === '120000') {
        const target = claudeSkillLinkTarget(name);
        if (!target || !blob.stdout.equals(Buffer.from(target))) {
          throw new GenesisError('TEMPLATE_TREE_INVALID', `Template contains an unsupported link: ${name}.`);
        }
        // Regenerate these through initialization from the canonical skill files.
        continue;
      }
      bytes += blob.stdout.length;
      if (bytes > 64 * 1024 * 1024 || files.length >= 10_000) {
        throw new GenesisError('TEMPLATE_TREE_TOO_LARGE', 'Template exceeds the source size limit.');
      }
      files.push({ path: name, contents: blob.stdout, mode: mode === '100755' ? 0o777 : 0o666 });
    }
    return { repository, branch, revision, files };
  } finally { await rm(temporaryRoot, { recursive: true, force: true }); }
}
