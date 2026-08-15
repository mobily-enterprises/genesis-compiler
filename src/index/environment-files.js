import { gitContext } from './git.js';
import { readStack } from './stack.js';
import { missingStackResources } from './stack-preflight.js';

/** Inspect Stack environment requirements without returning or writing values. */
export async function inspectProjectEnvironment({ environment = process.env, projectRoot } = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const stack = await readStack(root);
  const diagnostics = missingStackResources({ environment, resources: stack.resources });
  const configured = stack.environmentFiles.length > 0 || stack.resources.length > 0;
  return {
    status: !configured ? 'unconfigured' : diagnostics.length > 0 ? 'missing-inputs' : 'ready',
    stackHash: stack.identityHash,
    components: stack.components.map(({ id }) => id),
    files: stack.environmentFiles,
    resources: stack.resources,
    diagnostics,
  };
}
