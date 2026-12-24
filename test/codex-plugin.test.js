import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { installCodex } from '../src/index.js';
import { runCliInProcess } from './helpers.js';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));

// A fake `codex` on PATH that answers like the real one from a state file the test seeds, and records each command.
// `answers` replaces its answer to a command (its arguments joined by spaces) with this output and exit status.
async function fakeCodex(t, { marketplaces = [], installed = [], answers = {} } = {}) {
  const packageManifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-codex-plugin-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = path.join(root, 'bin');
  const statePath = path.join(root, 'state.json');
  await mkdir(bin, { recursive: true });
  await writeFile(statePath, JSON.stringify({ marketplaces, installed, answers, commands: [] }));
  const executable = path.join(bin, process.platform === 'win32' ? 'codex.cmd' : 'codex');
  const script = `#!/usr/bin/env node
const fs = require('node:fs');
const statePath = process.env.FAKE_CODEX_STATE;
const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
const args = process.argv.slice(2);
state.commands.push(args);
const answer = state.answers[args.join(' ')];
if (answer) {
  process.stdout.write(answer.stdout || '');
  process.stderr.write(answer.stderr || '');
  process.exitCode = answer.status || 0;
} else if (args.join(' ') === 'plugin marketplace list --json') {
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
  return {
    // Only what the fake needs: never the shell's own environment, which may hold a real Codex's settings.
    environment: { FAKE_CODEX_STATE: statePath, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
    version: packageManifest.version,
    state: async () => JSON.parse(await readFile(statePath, 'utf8')),
  };
}

const adds = (commands, kind) => commands.filter((args) => args[0] === 'plugin' && (
  kind === 'marketplace' ? args[1] === 'marketplace' && args[2] === 'add' : args[1] === 'add'
)).length;

test('Codex plugin installer adds the Genesis marketplace and plugin idempotently', async (t) => {
  const codex = await fakeCodex(t);

  // The first install through the command line, which hands its own environment to the installer.
  const installed = await runCliInProcess(['codex', 'install', '--project-root', packageRoot, '--json'], {
    environment: codex.environment,
  });
  assert.equal(installed.code, 0, installed.stderr);
  const first = JSON.parse(installed.stdout);
  const second = await installCodex({ environment: codex.environment });
  const { commands } = await codex.state();

  assert.equal(first.status, 'updated');
  assert.equal(second.status, 'unchanged');
  assert.equal(adds(commands, 'marketplace'), 1);
  assert.equal(adds(commands, 'plugin'), 1);
});

test('Codex plugin installer refuses a genesis marketplace that points elsewhere, changing nothing', async (t) => {
  const elsewhere = await mkdtemp(path.join(os.tmpdir(), 'genesis-other-marketplace-'));
  t.after(() => rm(elsewhere, { recursive: true, force: true }));
  const codex = await fakeCodex(t, { marketplaces: [{ name: 'genesis', root: elsewhere }] });

  await assert.rejects(
    installCodex({ environment: codex.environment }),
    (error) => error.code === 'CODEX_PLUGIN_MARKETPLACE_CONFLICT' && error.message.includes(elsewhere),
  );
  const { commands } = await codex.state();
  assert.equal(adds(commands, 'marketplace'), 0);
  assert.equal(adds(commands, 'plugin'), 0);
});

test('Codex plugin installer reinstalls the plugin when its installed version differs or it is disabled', async (t) => {
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  for (const installed of [
    { pluginId: 'genesis@genesis', version: '0.0.1', enabled: true },
    { pluginId: 'genesis@genesis', version, enabled: false },
  ]) {
    const codex = await fakeCodex(t, { marketplaces: [{ name: 'genesis', root: packageRoot }], installed: [installed] });

    const result = await installCodex({ environment: codex.environment });
    const { commands, installed: after } = await codex.state();

    assert.equal(result.status, 'updated', JSON.stringify(installed));
    assert.equal(adds(commands, 'marketplace'), 0);
    assert.equal(adds(commands, 'plugin'), 1, JSON.stringify(installed));
    assert.deepEqual(after, [{ pluginId: 'genesis@genesis', version, enabled: true }]);
  }
});

test('Codex plugin installer accepts a genesis marketplace whose root links to this Genesis', async (t) => {
  const links = await mkdtemp(path.join(os.tmpdir(), 'genesis-linked-marketplace-'));
  t.after(() => rm(links, { recursive: true, force: true }));
  const linked = path.join(links, 'genesis');
  await symlink(packageRoot, linked, 'dir');
  const codex = await fakeCodex(t, { marketplaces: [{ name: 'genesis', root: linked }] });

  const result = await installCodex({ environment: codex.environment });
  const { commands } = await codex.state();

  assert.equal(result.status, 'updated');
  assert.equal(adds(commands, 'marketplace'), 0);
  assert.equal(adds(commands, 'plugin'), 1);
});

test('Codex plugin installer fails, naming the step, when Codex answers with invalid JSON or fails', async (t) => {
  const current = [{ name: 'genesis', root: packageRoot }];
  const cases = [
    ['marketplaces not JSON', { marketplaces: current, answers: { 'plugin marketplace list --json': { stdout: 'Marketplaces:' } } },
      /^Codex returned invalid JSON while listing plugin marketplaces: /u],
    ['plugins not JSON', { marketplaces: current, answers: { 'plugin list --json': { stdout: 'Plugins:' } } },
      /^Codex returned invalid JSON while listing installed plugins: /u],
    ['marketplace add fails', { answers: { [`plugin marketplace add ${await realpath(packageRoot)} --json`]: { stderr: 'denied', status: 1 } } },
      /^codex failed: /u],
    ['plugin add fails', { marketplaces: current, answers: { 'plugin add genesis@genesis --json': { stderr: 'denied', status: 1 } } },
      /^codex failed: /u],
  ];
  const outcomes = [];
  for (const [label, seeded, message] of cases) {
    const codex = await fakeCodex(t, seeded);
    outcomes.push([label, await installCodex({ environment: codex.environment }).then(
      (result) => `resolved ${result.status}`,
      (error) => (message.test(error.message) ? error.code : `${error.code}: ${error.message}`),
    )]);
  }
  assert.deepEqual(outcomes, cases.map(([label]) => [label, 'CODEX_PLUGIN_INSTALL_FAILED']));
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
  // 24 Dec 2026 (test pass): the installer adds the package root as the `genesis` marketplace and installs
  // `genesis@genesis` from it, and the fake codex above never reads the marketplace file, so nothing held the file to
  // those names or to the plugin folder it points at.
  const marketplace = JSON.parse(await readFile(new URL('../.agents/plugins/marketplace.json', import.meta.url), 'utf8'));
  assert.equal(marketplace.name, 'genesis');
  assert.deepEqual(marketplace.plugins.map(({ name, source }) => [name, source]), [['genesis', { source: 'local', path: './plugins/genesis' }]]);
  const listed = JSON.parse(await readFile(path.join(packageRoot, marketplace.plugins[0].source.path, '.codex-plugin/plugin.json'), 'utf8'));
  assert.equal(listed.name, marketplace.plugins[0].name);
});

// 24 Dec 2026 (review question 3): on Windows Codex runs the hook in PowerShell, where a missing `genesis` made every
// session in any repository start with a command-not-found error; the guard keeps discovery silent there, as on POSIX.
test('the discovery hook runs genesis only where it is installed, on POSIX and in PowerShell', async () => {
  const hooks = JSON.parse(await readFile(new URL('../plugins/genesis/hooks.json', import.meta.url), 'utf8'));
  const [hook] = hooks.hooks.SessionStart[0].hooks;
  assert.equal(hook.command, 'if command -v genesis >/dev/null 2>&1; then genesis hook discover; fi');
  assert.equal(hook.commandWindows, 'if (Get-Command genesis -ErrorAction SilentlyContinue) { genesis hook discover }');
});
