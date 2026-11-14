import assert from 'node:assert/strict';
import test from 'node:test';

import {
  GENESIS_CONTRACTS,
  inspectDerivedArtifacts,
  inspectEnvironment,
  inspectStackSection,
  verify,
} from '../src/index.js';
import { testProject } from './helpers.js';

test('operational inspectors expose exact stable contract identities', async (t) => {
  const root = await testProject(t, {
    commands: ['- Verify `Focused`: `node` `--test`'],
    sections: [{
      name: 'Host operation',
      lines: ['- Invoke: `node` `scripts/host-operation.js`'],
    }],
    environmentDefaults: ['- Default `APP_MODE`: `development`'],
  });

  assert.equal((await inspectEnvironment({ projectRoot: root })).contract, GENESIS_CONTRACTS.environment);
  assert.equal((await inspectStackSection({
    name: 'Host operation',
    projectRoot: root,
  })).contract, GENESIS_CONTRACTS.stackSection);
  assert.deepEqual(inspectDerivedArtifacts(), {
    contract: GENESIS_CONTRACTS.derivedArtifacts,
    artifacts: [
      { id: 'machine-city', path: '.genesis/machine-city.json', recreator: 'index-codebase' },
      { id: 'program-city', path: '.genesis/program-city.json', recreator: 'index-codebase' },
      { id: 'call-web', path: '.genesis/call-web.json', recreator: 'index-codebase' },
    ],
  });
  assert.equal(GENESIS_CONTRACTS.derivedArtifacts, 'genesis.derived-artifacts.v1');
  assert.equal(GENESIS_CONTRACTS.collaboration, 'genesis.collaboration.v1');
  assert.equal(GENESIS_CONTRACTS.engineering, 'genesis.engineering.v1');
  assert.equal(GENESIS_CONTRACTS.environment, 'genesis.environment.v2');
  assert.equal(GENESIS_CONTRACTS.promptTasks, 'genesis.prompt-tasks.v1');
  assert.equal(GENESIS_CONTRACTS.passes, 'genesis.passes.v1');
  assert.equal(GENESIS_CONTRACTS.passRuns, 'genesis.pass-runs.v1');
  assert.equal(GENESIS_CONTRACTS.deepRuns, 'genesis.deep-runs.v1');
  assert.equal(GENESIS_CONTRACTS.sessionContext, 'genesis.session-context.v1');
  assert.equal(GENESIS_CONTRACTS.stackSection, 'genesis.stack-section.v1');
  assert.equal(GENESIS_CONTRACTS.turnContext, 'genesis.turn-context.v1');
  assert.equal((await verify({
    processRunner: async () => {},
    projectRoot: root,
  })).contract, GENESIS_CONTRACTS.verification);
});
