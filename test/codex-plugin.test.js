import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { installCodex } from '../src/index.js';
import { runCliInProcess } from './helpers.js';

test('Codex plugin installer adds the Genesis marketplace and plugin idempotently', async (t) => {
  const packageManifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-codex-plugin-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = path.join(root, 'bin');
  const statePath = path.join(root, 'state.json');
  await mkdir(bin, { recursive: true });
  const executable = path.join(bin, process.platform === 'win32' ? 'codex.cmd' : 'codex');
  const script = `#!/usr/bin/env node
const fs = require('node:fs');
const statePath = process.env.FAKE_CODEX_STATE;
const state = fs.existsSync(statePath)
  ? JSON.parse(fs.readFileSync(statePath, 'utf8'))
  : { marketplaces: [], installed: [], commands: [] };
const args = process.argv.slice(2);
state.commands.push(args);
if (args.join(' ') === 'plugin marketplace list --json') {
  process.stdout.write(JSON.stringify({ marketplaces: state.marketplaces }));
} else if (args[0] === 'plugin' && args[1] === 'marketplace' && args[2] === 'add') {
  state.marketplaces.push({ name: 'genesis', root: args[3] });
  process.stdout.write('{}');
} else if (args.join(' ') === 'plugin list --json') {
  process.stdout.write(JSON.stringify({ installed: state.installed }));
} else if (args[0] === 'plugin' && args[1] === 'add') {
  state.installed = [{ pluginId: 'genesis@genesis', version: '${packageManifest.version}', enabled: true }];
  process.stdout.write('{}');
} else {
  process.stderr.write('unexpected fake Codex command: ' + args.join(' '));
  process.exitCode = 2;
}
fs.writeFileSync(statePath, JSON.stringify(state));
`;
  await writeFile(executable, script);
  if (process.platform !== 'win32') await chmod(executable, 0o755);
  const environment = {
    ...process.env,
    FAKE_CODEX_STATE: statePath,
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
  };

  // The first install through the command line, which hands its own environment to the installer.
  const installed = await runCliInProcess(['codex', 'install', '--project-root', root, '--json'], {
    environment: { FAKE_CODEX_STATE: statePath, PATH: environment.PATH },
  });
  assert.equal(installed.code, 0, installed.stderr);
  const first = JSON.parse(installed.stdout);
  const second = await installCodex({ environment });
  const state = JSON.parse(await readFile(statePath, 'utf8'));

  assert.equal(first.status, 'updated');
  assert.equal(second.status, 'unchanged');
  assert.equal(state.commands.filter((args) => args[0] === 'plugin' && args[1] === 'marketplace' && args[2] === 'add').length, 1);
  assert.equal(state.commands.filter((args) => args[0] === 'plugin' && args[1] === 'add').length, 1);
});

test('packaged Genesis plugin contains the pre-prompt discovery hook', async () => {
  const packageManifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const manifest = JSON.parse(await readFile(new URL('../plugins/genesis/.codex-plugin/plugin.json', import.meta.url), 'utf8'));
  const hooks = JSON.parse(await readFile(new URL('../plugins/genesis/hooks.json', import.meta.url), 'utf8'));
  assert.equal(manifest.name, 'genesis');
  assert.equal(manifest.version, packageManifest.version);
  assert.equal(hooks.hooks.SessionStart[0].matcher, '^(startup|resume)$');
  assert.equal(hooks.hooks.SessionStart[0].hooks[0].command.includes('genesis hook discover'), true);
  assert.equal(hooks.hooks.SessionStart[0].hooks[0].additionalContextLimit <= 1200, true);
});
