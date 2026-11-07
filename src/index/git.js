import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import { fail } from './errors.js';
import { runGit } from './process.js';

/** Resolve the caller's working directory and the one Git repository that contains it. */
export async function gitContext(projectRoot = process.cwd()) {
  let root;
  try { root = await realpath(path.resolve(projectRoot)); } catch (error) {
    fail('GIT_PROJECT_ROOT_UNAVAILABLE', `Cannot resolve project root: ${projectRoot}. ${error.message}`, {
      stage: 'resolve-project-root',
      projectRoot,
      cause: error.code,
    });
  }
  let discovery;
  try {
    discovery = await runGit(root, ['rev-parse', '--show-toplevel'], { env: { LC_ALL: 'C' } });
  } catch (error) {
    const details = { ...error.details, stage: 'discover-worktree', projectRoot: root };
    if (/detected dubious ownership/iu.test(error?.details?.stderr || '')) {
      fail('GIT_REPOSITORY_UNTRUSTED', `Git rejected ownership of the project worktree: ${projectRoot}. The caller must explicitly trust this shared repository.`, details);
    }
    if (error?.details?.status === 128 && /^fatal: (?:not a git repository|this operation must be run in a work tree)/mu.test(error.details.stderr || '')) {
      fail('GIT_REPOSITORY_REQUIRED', `Project root is not inside a Git worktree: ${projectRoot}.`, details);
    }
    error.details = details;
    throw error;
  }
  // Git terminates this path with one newline; whitespace can belong to the path.
  const reportedRoot = discovery.stdout.toString('utf8').replace(/\n$/u, '');
  if (!path.isAbsolute(reportedRoot)) {
    fail('GIT_WORKTREE_PATH_INVALID', 'Git returned an empty or non-absolute worktree path.', {
      stage: 'resolve-worktree', projectRoot: root, reportedRoot,
    });
  }
  let repositoryRoot;
  try {
    repositoryRoot = await realpath(reportedRoot);
  } catch (error) {
    fail('GIT_WORKTREE_PATH_UNAVAILABLE', `Cannot resolve the worktree reported by Git: ${reportedRoot}. ${error.message}`, {
      stage: 'resolve-worktree', projectRoot: root, reportedRoot, cause: error.code,
    });
  }
  const relative = path.relative(repositoryRoot, root);
  if (relative === '..' || relative.startsWith(`..${path.sep}`)) {
    fail('GIT_WORKTREE_PATH_INVALID', `Project root is outside its reported Git worktree: ${projectRoot}.`, {
      stage: 'resolve-worktree', projectRoot: root, reportedRoot,
    });
  }
  return { workingDirectory: root, repositoryRoot };
}

/**
 * The root a read-only inspection reads. The default `repository` mode discovers the enclosing Git worktree with
 * its trust checks. `directory` reads exactly an explicit absolute directory without starting Git: a source
 * snapshot without Git metadata, or a host that already knows the project root. There is no fallback between them.
 */
export async function inspectionRoot({ projectRoot, rootMode = 'repository', subject }) {
  if (rootMode === 'repository') return (await gitContext(projectRoot)).repositoryRoot;
  if (rootMode !== 'directory') throw new TypeError(`${subject} rootMode must be repository or directory.`);
  if (typeof projectRoot !== 'string' || !path.isAbsolute(projectRoot)) {
    throw new TypeError('Directory inspection requires an explicit absolute projectRoot.');
  }
  const root = await realpath(projectRoot);
  if (!(await stat(root)).isDirectory()) throw new TypeError('Directory inspection requires a directory.');
  return root;
}
