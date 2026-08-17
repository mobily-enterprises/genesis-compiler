import assert from 'node:assert/strict';
import test from 'node:test';

import {
  GENESIS_CONTRACTS,
  inspectDeployment,
  inspectEnvironment,
  inspectLaunch,
  inspectWorkspaceSetup,
  verify,
} from '../src/index.js';
import { testProject } from './helpers.js';

test('operational inspectors expose exact stable contract identities', async (t) => {
  const root = await testProject(t, {
    commands: ['- Verify `Focused`: `node` `--test`'],
    deployment: [
      '- Workdir: `.`',
      '- Runtimes: `nodejs`',
      '- Ready when: `GET` `/health` returns `200`',
      '- Serve `Start`: `node` `server.js`',
    ],
    environmentDefaults: ['- Default `APP_MODE`: `development`'],
    launch: [
      '### Target `app`: Run app',
      '',
      '- Default.',
      '- Runtimes: `nodejs`',
      '- Ready when: `GET` `/health` returns `200`',
      '- Serve `Start`: `node` `server.js`',
    ],
    workspaceSetup: ['- Prepare `Install` with `nodejs`: `npm` `install`'],
  });

  assert.equal((await inspectWorkspaceSetup({ projectRoot: root })).contract, GENESIS_CONTRACTS.workspaceSetup);
  assert.equal((await inspectEnvironment({ projectRoot: root })).contract, GENESIS_CONTRACTS.environment);
  assert.equal((await inspectLaunch({ projectRoot: root })).contract, GENESIS_CONTRACTS.launch);
  assert.equal((await inspectDeployment({ projectRoot: root })).contract, GENESIS_CONTRACTS.deployment);
  assert.equal(GENESIS_CONTRACTS.deployment, 'genesis.deployment.v2');
  assert.equal((await verify({
    processRunner: async () => {},
    projectRoot: root,
  })).contract, GENESIS_CONTRACTS.verification);
});
