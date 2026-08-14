import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { fail } from './errors.js';
import { runProcess } from './process.js';

const MARKETPLACE_NAME = 'genesis';
const PLUGIN_ID = 'genesis@genesis';
const packageRoot = fileURLToPath(new URL('../../', import.meta.url));

function parseCodexJson(result, operation) {
  try {
    return JSON.parse(result.stdout.toString('utf8'));
  } catch (error) {
    fail('CODEX_PLUGIN_INSTALL_FAILED', `Codex returned invalid JSON while ${operation}: ${error.message}.`);
  }
}

async function canonicalPath(value) {
  try { return await realpath(value); } catch { return path.resolve(value); }
}

export async function installCodexPlugin({ environment = process.env } = {}) {
  const desiredRoot = await canonicalPath(packageRoot);
  const marketplaceResult = await runProcess('codex', ['plugin', 'marketplace', 'list', '--json'], {
    env: environment,
    code: 'CODEX_PLUGIN_INSTALL_FAILED',
  });
  const marketplaces = parseCodexJson(marketplaceResult, 'listing plugin marketplaces').marketplaces || [];
  const existingMarketplace = marketplaces.find(({ name }) => name === MARKETPLACE_NAME);
  if (existingMarketplace) {
    const existingRoot = await canonicalPath(existingMarketplace.root);
    if (existingRoot !== desiredRoot) {
      fail(
        'CODEX_PLUGIN_MARKETPLACE_CONFLICT',
        `Codex marketplace ${MARKETPLACE_NAME} already points to ${existingRoot}, not ${desiredRoot}.`,
      );
    }
  } else {
    await runProcess('codex', ['plugin', 'marketplace', 'add', desiredRoot, '--json'], {
      env: environment,
      code: 'CODEX_PLUGIN_INSTALL_FAILED',
    });
  }

  const [pluginListResult, manifestSource] = await Promise.all([
    runProcess('codex', ['plugin', 'list', '--json'], {
      env: environment,
      code: 'CODEX_PLUGIN_INSTALL_FAILED',
    }),
    readFile(path.join(desiredRoot, 'plugins/genesis/.codex-plugin/plugin.json'), 'utf8'),
  ]);
  const installed = (parseCodexJson(pluginListResult, 'listing installed plugins').installed || [])
    .find(({ pluginId }) => pluginId === PLUGIN_ID);
  const version = JSON.parse(manifestSource).version;
  if (!installed || installed.version !== version || installed.enabled !== true) {
    await runProcess('codex', ['plugin', 'add', PLUGIN_ID, '--json'], {
      env: environment,
      code: 'CODEX_PLUGIN_INSTALL_FAILED',
    });
  }

  const changed = !existingMarketplace || !installed || installed.version !== version || installed.enabled !== true;
  return {
    status: changed ? 'updated' : 'unchanged',
    summary: changed
      ? 'Installed the Genesis discovery hook for Codex.'
      : 'The Genesis discovery hook is already installed for Codex.',
    changedFiles: [],
    guidance: 'Start a new Codex session to use it. Existing projects without Genesis will receive the adoption recommendation before the first user prompt.',
  };
}
