import { gitContext } from './git.js';
import { missingStackResources } from './stack-preflight.js';
import { readStack } from './stack.js';

function distinct(values = []) {
  return [...new Set(values)].sort();
}

/** Read the Stack's launch declaration without choosing or starting a runtime. */
export async function inspectProjectLaunch({
  environment = process.env,
  projectRoot,
} = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const stack = await readStack(root);
  const diagnostics = missingStackResources({ environment, resources: stack.resources });
  const disabledReason = diagnostics.length === 0
    ? null
    : diagnostics.map(({ message }) => message).join(' ');
  const targets = stack.launchTargets.map((target) => ({
    ...target,
    available: diagnostics.length === 0,
    disabledReason,
  }));
  let status = 'ready';
  if (targets.length === 0) status = 'unconfigured';
  else if (diagnostics.length > 0) status = 'blocked';
  return {
    status,
    stackHash: stack.identityHash,
    components: stack.components.map(({ id }) => id),
    runtimeRequirements: distinct(targets.flatMap((target) => target.runtimeRequirements)),
    resources: stack.resources,
    targets,
    diagnostics,
  };
}
