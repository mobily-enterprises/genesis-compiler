import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { inspectCodexHooks, installCodexHooks } from '../src/index/codex-hooks.js';

const local = (action) => `node --input-type=module --eval "const {runCli}=await import('genesis-compiler/cli');`
  + `process.exitCode=await runCli(['hook','${action}'])"`;

// 24 Dec 2026 (test pass, as review question 3 for the plugin's hook): Codex runs commandWindows in PowerShell, where a
// bare `genesis hook <action>` failed with command-not-found at every session start and prompt wherever `genesis` was
// not on PATH. On Windows, as on POSIX, the hook runs `genesis` where it is installed, else the project's own Genesis.
test('the project Codex hooks run genesis where it is installed, else the project\'s own Genesis, in PowerShell too', async (t) => {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-codex-hooks-'));
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  // A project whose hooks an earlier Genesis wrote, with the bare Windows commands.
  await mkdir(path.join(projectRoot, '.codex'));
  await writeFile(path.join(projectRoot, '.codex/hooks.json'), `${JSON.stringify({
    hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: 'genesis hook session', commandWindows: 'genesis hook session' }] }],
      UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'genesis hook turn', commandWindows: 'genesis hook turn' }] }],
    },
  }, null, 2)}\n`);
  assert.equal((await inspectCodexHooks({ projectRoot, rootMode: 'directory' })).status, 'outdated');

  assert.deepEqual(await installCodexHooks({ projectRoot, rootMode: 'directory' }), {
    status: 'updated', changedFiles: ['.codex/hooks.json'],
  });
  const { hooks } = JSON.parse(await readFile(path.join(projectRoot, '.codex/hooks.json'), 'utf8'));
  const commands = Object.fromEntries(Object.entries(hooks).map(([event, groups]) => [
    event, groups.flatMap((group) => group.hooks.map(({ command, commandWindows }) => ({ command, commandWindows }))),
  ]));
  assert.deepEqual(commands, {
    SessionStart: [{
      command: `if command -v genesis >/dev/null 2>&1; then genesis hook session; else ${local('session')}; fi`,
      commandWindows: `if (Get-Command genesis -ErrorAction SilentlyContinue) { genesis hook session } else { ${local('session')} }`,
    }],
    UserPromptSubmit: [{
      command: `if command -v genesis >/dev/null 2>&1; then genesis hook turn; else ${local('turn')}; fi`,
      commandWindows: `if (Get-Command genesis -ErrorAction SilentlyContinue) { genesis hook turn } else { ${local('turn')} }`,
    }],
  });
  assert.equal((await inspectCodexHooks({ projectRoot, rootMode: 'directory' })).status, 'current');
  assert.deepEqual(await installCodexHooks({ projectRoot, rootMode: 'directory' }), { status: 'unchanged', changedFiles: [] });
});
