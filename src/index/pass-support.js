import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { projectGenesis } from './agent-skills.js';
import { GENESIS_CONTRACTS } from './contracts.js';

let hostManifest;

async function readManifest(directory) {
  return JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8'));
}

/**
 * Which of this Genesis's passes the Genesis that serves the project runs. A pass's prompt sends the agent to that
 * Genesis's workflow skill, and its PASS RECORD step to that Genesis's `passes done`. That is this Genesis for every
 * project, whatever genesis-compiler its package.json declares, so every pass runs; only Genesis's own source
 * repository serves its own, which decides from what it ships: it runs passes when its package declares this pass-run
 * contract (`genesisContracts.passRuns`) and this deep-run contract (`genesisContracts.deepRuns`), since every pass
 * reads every file of its scope, and it has a pass when its skills folder holds the pass's workflow skill. A source
 * that declares the pass-run contract alone predates passes that read every file, so it runs none rather than a
 * lighter one.
 * @param {string} projectRoot the project's repository root
 */
export async function projectPassSupport(projectRoot) {
  hostManifest ??= projectGenesis().then(({ root }) => readManifest(root));
  const [genesis, host] = await Promise.all([projectGenesis({ projectRoot }), hostManifest]);
  const own = await readManifest(genesis.root);
  const named = `This Genesis source (genesis-compiler ${own.version})`;
  const differently = `${named} runs passes differently from genesis-compiler ${host.version}. Update the older of the two.`;
  const { passRuns, deepRuns } = own.genesisContracts ?? {};
  let unavailable = null;
  if (passRuns !== GENESIS_CONTRACTS.passRuns) {
    unavailable = passRuns ? differently : `${named} cannot run passes.`;
  } else if (deepRuns !== GENESIS_CONTRACTS.deepRuns) {
    unavailable = deepRuns ? differently : `${named} cannot run passes: it predates passes that read every file of their scope.`;
  }
  const has = (pass) => genesis.coreSkills.includes(`genesis-${pass.task}`);
  return {
    /** Why the Genesis that serves the project runs no pass; null when it runs them. */
    unavailable,
    /** Whether the Genesis that serves the project has the pass's task, which its prompt needs even when no pass is recorded. */
    has,
    /** Why the Genesis that serves the project cannot run this pass; null when it can. */
    unavailableFor: (pass) => unavailable ?? (has(pass) ? null : `${named} has no ${pass.title}.`),
  };
}
