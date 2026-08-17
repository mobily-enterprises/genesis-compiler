import { gitContext } from './git.js';
import { readStack } from './stack.js';
import { sha256, stableJson, uniqueSorted } from './utils.js';
import { GENESIS_CONTRACTS } from './contracts.js';

/** Read the Stack's production recipe without provisioning or publishing anything. */
export async function inspectProjectDeployment({ projectRoot, stackPackages = [] } = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const stack = await readStack(root, { stackPackages });
  const diagnostics = [...stack.deployment.diagnostics];
  let status = 'unconfigured';
  if (diagnostics.length > 0) status = 'blocked';
  else if (stack.deployment.steps.length > 0) status = 'ready';
  const recipe = {
    version: stack.deployment.version,
    artifact: stack.deployment.artifact,
    workdir: stack.deployment.workdir,
    runtimeRequirements: stack.deployment.runtimeRequirements,
    readiness: stack.deployment.readiness,
    steps: stack.deployment.steps,
  };
  return {
    contract: GENESIS_CONTRACTS.deployment,
    status,
    stackHash: stack.identityHash,
    recipeHash: status === 'ready' ? sha256(stableJson(recipe)) : '',
    components: stack.components.map(({ id }) => id),
    source: stack.deployment.source,
    runtimeRequirements: uniqueSorted(stack.deployment.runtimeRequirements),
    resources: stack.resources,
    ...recipe,
    diagnostics,
  };
}
