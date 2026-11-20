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
 * contract (`genesisContracts.passRuns`), it has a pass when its skills folder holds the pass's workflow skill, and it
 * runs each pass's Deep run when its package also declares the deep-run contract (`genesisContracts.deepRuns`).
 * @param {string} projectRoot the project's repository root
 */
export async function projectPassSupport(projectRoot) {
  hostManifest ??= projectGenesis().then(({ root }) => readManifest(root));
  const [genesis, host] = await Promise.all([projectGenesis({ projectRoot }), hostManifest]);
  const own = await readManifest(genesis.root);
  const named = `This Genesis source (genesis-compiler ${own.version})`;
  const declared = own.genesisContracts?.passRuns;
  let unavailable = null;
  if (declared !== GENESIS_CONTRACTS.passRuns) {
    unavailable = declared
      ? `${named} runs passes differently from genesis-compiler ${host.version}. Update the older of the two.`
      : `${named} cannot run passes.`;
  }
  const has = (pass) => genesis.coreSkills.includes(`genesis-${pass.task}`);
  return {
    /** Why the Genesis that serves the project runs no pass; null when it runs them. */
    unavailable,
    /** Whether the Genesis that serves the project has the pass's task, which its prompt needs even when no pass is recorded. */
    has,
    /** Whether the Genesis that serves the project runs each pass's Deep run: its package declares this deep-run contract. */
    deep: unavailable === null && own.genesisContracts.deepRuns === GENESIS_CONTRACTS.deepRuns,
    /** Why the Genesis that serves the project cannot run this pass; null when it can. */
    unavailableFor: (pass) => unavailable ?? (has(pass) ? null : `${named} has no ${pass.title}.`),
  };
}
