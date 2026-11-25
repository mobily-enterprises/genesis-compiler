import { inspectionRoot } from './git.js';
import { readStack } from './stack.js';
import { stackResourceInputs } from './stack-preflight.js';
import { GENESIS_CONTRACTS } from './contracts.js';

/**
 * Inspect Stack environment requirements without returning supplied host values. `environment` is the Env the
 * project's commands receive, which only the caller knows; without it the declared resources' inputs are `unknown`.
 */
export async function inspectProjectEnvironment({
  environment = null,
  projectRoot,
  rootMode = 'repository',
  stackPackages = [],
} = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Environment' });
  const stack = await readStack(root, { stackPackages });
  const { status: inputs, missing: diagnostics } = stackResourceInputs({ environment, stack });
  const configured = stack.environmentDefaults.length > 0
    || stack.environmentFiles.length > 0
    || stack.resources.length > 0;
  return {
    contract: GENESIS_CONTRACTS.environment,
    status: !configured ? 'unconfigured' : { unknown: 'unknown', missing: 'missing-inputs', present: 'ready' }[inputs],
    stackHash: stack.identityHash,
    components: stack.components.map(({ id }) => id),
    environmentDefaults: stack.environmentDefaults,
    files: stack.environmentFiles,
    resources: stack.resources,
    diagnostics,
  };
}
