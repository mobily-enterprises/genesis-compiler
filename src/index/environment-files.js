import { gitContext } from './git.js';
import { readStack } from './stack.js';

/** Read Stack-declared environment projections without reading or writing values. */
export async function inspectProjectEnvironmentFiles({ projectRoot } = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const stack = await readStack(root);
  return {
    status: stack.environmentFiles.length > 0 ? 'ready' : 'unconfigured',
    stackHash: stack.identityHash,
    components: stack.components.map(({ id }) => id),
    files: stack.environmentFiles,
  };
}
