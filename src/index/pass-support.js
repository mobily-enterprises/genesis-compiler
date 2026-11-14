import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { projectGenesis } from './agent-skills.js';
import { GENESIS_CONTRACTS } from './contracts.js';

// The npm option that keeps genesis-compiler in the manifest field the project declares it in.
const SAVE_OPTIONS = Object.freeze({
  dependencies: '--save',
  devDependencies: '--save-dev',
  optionalDependencies: '--save-optional',
});
let hostManifest;

async function readManifest(directory) {
  try {
    return JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8'));
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return null;
    throw error;
  }
}

/**
 * Which of this Genesis's passes the project's own Genesis runs. A pass's prompt sends the agent to that Genesis's
 * workflow skill, and its PASS RECORD step to that Genesis's `passes done`, so that Genesis alone decides, from what
 * it ships: it runs passes when its package declares this pass-run contract (`genesisContracts.passRuns`), and it has
 * a pass when its skills folder holds the pass's workflow skill, and it runs each pass's Deep run when its package also
 * declares the deep-run contract (`genesisContracts.deepRuns`). A project pinned to a release without either, or
 * whose pinned release is not installed, is told plainly, with the step that fixes it; nothing else stands in for
 * that release.
 * @param {string} projectRoot the project's repository root
 */
export async function projectPassSupport(projectRoot) {
  hostManifest ??= projectGenesis().then(({ root }) => readManifest(root));
  const [genesis, host, project] = await Promise.all([
    projectGenesis({ projectRoot }).catch((error) => {
      // A project that declares genesis-compiler without installing it has no Genesis to run a pass yet.
      if (error?.code === 'AGENT_SKILL_UNAVAILABLE') return null;
      throw error;
    }),
    hostManifest,
    readManifest(projectRoot),
  ]);
  const own = genesis && await readManifest(genesis.root);
  const named = `This project's Genesis (genesis-compiler ${own?.version || 'of unknown version'})`;
  const field = Object.keys(SAVE_OPTIONS).find((name) => Object.hasOwn(project?.[name] || {}, 'genesis-compiler'));
  const update = field
    ? `Update it to ${host.version} or later with npm install ${SAVE_OPTIONS[field]} genesis-compiler@${host.version}, then commit the change.`
    : `Update it to ${host.version} or later.`;
  const declared = own?.genesisContracts?.passRuns;
  let unavailable = null;
  if (!genesis) {
    unavailable = "This project's Genesis (genesis-compiler) is not installed. Install the project's dependencies with npm install.";
  } else if (declared !== GENESIS_CONTRACTS.passRuns) {
    unavailable = declared
      ? `${named} runs passes differently from genesis-compiler ${host.version}. Update the older of the two.`
      : `${named} cannot run passes. ${update}`;
  }
  const has = (pass) => Boolean(genesis?.coreSkills.includes(`genesis-${pass.task}`));
  return {
    /** Why the project's Genesis runs no pass, naming the update; null when it runs them. */
    unavailable,
    /** Whether the project's Genesis has the pass's task, which its prompt needs even when no pass is recorded. */
    has,
    /** Whether the project's Genesis runs each pass's Deep run: its package declares this deep-run contract. */
    deep: unavailable === null && own.genesisContracts.deepRuns === GENESIS_CONTRACTS.deepRuns,
    /** Why the project's Genesis cannot run this pass, naming the update; null when it can. */
    unavailableFor: (pass) => unavailable ?? (has(pass) ? null : `${named} has no ${pass.title}. ${update}`),
  };
}
