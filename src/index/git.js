import { realpath } from 'node:fs/promises';
import path from 'node:path';

import { fail } from './errors.js';
import { runGitText } from './process.js';

/** Resolve the caller's working directory and the one Git repository that contains it. */
export async function gitContext(projectRoot = process.cwd()) {
  let root;
  try { root = await realpath(path.resolve(projectRoot)); } catch (error) {
    fail('GIT_REPOSITORY_REQUIRED', `Project root does not exist: ${projectRoot}.`, {
      cause: error.code || error.message,
    });
  }
  let repositoryRoot;
  try {
    repositoryRoot = await realpath(path.resolve(await runGitText(root, ['rev-parse', '--show-toplevel'])));
  } catch (error) {
    if (/detected dubious ownership/iu.test(error?.details?.stderr || '')) {
      fail('GIT_REPOSITORY_UNTRUSTED', `Git rejected ownership of the project worktree: ${projectRoot}. The caller must explicitly trust this shared repository.`, {
        cause: error.code,
      });
    }
    fail('GIT_REPOSITORY_REQUIRED', `Project root is not inside a Git worktree: ${projectRoot}.`);
  }
  const relative = path.relative(repositoryRoot, root);
  if (relative === '..' || relative.startsWith(`..${path.sep}`)) {
    fail('GIT_REPOSITORY_REQUIRED', `Project root is outside its reported Git worktree: ${projectRoot}.`);
  }
  return { workingDirectory: root, repositoryRoot };
}
