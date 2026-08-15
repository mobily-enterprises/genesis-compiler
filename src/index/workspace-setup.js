import { access } from 'node:fs/promises';
import path from 'node:path';

import { gitContext } from './git.js';
import { readStack } from './stack.js';
import { sha256, stableJson, uniqueSorted } from './utils.js';

export async function inspectWorkspaceSetupForStack({ projectRoot: root, stack }) {
  const diagnostics = [...stack.workspaceSetup.diagnostics];
  const applicableSteps = [];
  if (diagnostics.length === 0) {
    const waitingFor = [];
    for (const step of stack.workspaceSetup.steps) {
      if (step.runWhen) {
        try {
          await access(path.join(root, step.runWhen));
          applicableSteps.push(step);
        } catch (error) {
          if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
        }
        continue;
      }
      applicableSteps.push(step);
      if (!step.readyWhen) continue;
      try {
        await access(path.join(root, step.readyWhen));
      } catch (error) {
        if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
        waitingFor.push(step.readyWhen);
      }
    }
    if (waitingFor.length > 0) {
      const paths = uniqueSorted(waitingFor);
      diagnostics.push({
        code: 'STACK_WORKSPACE_SETUP_WAITING',
        message: `Workspace setup is waiting for project ${paths.length === 1 ? 'path' : 'paths'}: ${paths.join(', ')}.`,
        details: { paths },
      });
    }
  }
  const waiting = diagnostics.some(({ code }) => code === 'STACK_WORKSPACE_SETUP_WAITING');
  const blocked = diagnostics.some(({ code }) => code !== 'STACK_WORKSPACE_SETUP_WAITING');
  let status = 'unconfigured';
  if (blocked) status = 'blocked';
  else if (!waiting && applicableSteps.length > 0) status = 'ready';
  const recipeHash = status === 'ready'
    ? sha256(stableJson({ version: 1, steps: applicableSteps }))
    : '';
  return {
    status,
    stackHash: stack.identityHash,
    recipeHash,
    components: stack.components.map(({ id }) => id),
    source: stack.workspaceSetup.source,
    runtimeRequirements: uniqueSorted(
      applicableSteps.flatMap((step) => step.runtimeRequirements),
    ),
    steps: applicableSteps,
    diagnostics,
  };
}

/** Read the Stack's workspace preparation recipe without executing it. */
export async function inspectProjectWorkspaceSetup({
  projectRoot,
} = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const stack = await readStack(root);
  return inspectWorkspaceSetupForStack({ projectRoot: root, stack });
}
