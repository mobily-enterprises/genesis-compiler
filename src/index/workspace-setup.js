import { gitContext } from './git.js';
import { readStack } from './stack.js';
import { sha256, stableJson, uniqueSorted } from './utils.js';

/** Read the Stack's workspace preparation recipe without executing it. */
export async function inspectProjectWorkspaceSetup({
  projectRoot,
} = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const stack = await readStack(root);
  const diagnostics = stack.workspaceSetup.diagnostics;
  let status = 'unconfigured';
  if (diagnostics.length > 0) status = 'blocked';
  else if (stack.workspaceSetup.steps.length > 0) status = 'ready';
  const recipeHash = status === 'ready'
    ? sha256(stableJson({ version: 1, steps: stack.workspaceSetup.steps }))
    : '';
  return {
    status,
    stackHash: stack.identityHash,
    recipeHash,
    components: stack.components.map(({ id }) => id),
    source: stack.workspaceSetup.source,
    runtimeRequirements: uniqueSorted(
      stack.workspaceSetup.steps.flatMap((step) => step.runtimeRequirements),
    ),
    steps: stack.workspaceSetup.steps,
    diagnostics,
  };
}
