import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { initialize } from '../src/index.js';
import {
  codexAdoptionRecommendation,
} from '../src/index/codex-hooks.js';
import { projectSessionContext } from '../src/index/session-context.js';
import { GenesisProjectGuidance } from '../plugins/opencode/project-guidance.js';
import { testProject } from './helpers.js';

const exec = promisify(execFile);
const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const cli = fileURLToPath(new URL('../bin/genesis.js', import.meta.url));

function legacyHookCommand(action) {
  const local = `const {runCli}=await import('genesis-compiler/cli');process.exitCode=await runCli(['hook','${action}'])`;
  return `if command -v genesis >/dev/null 2>&1; then genesis hook ${action}; else node --input-type=module --eval "${local}"; fi`;
}

async function runCli(root, ...args) {
  try {
    return await exec(process.execPath, [cli, ...args], { cwd: root });
  } catch (error) {
    return error;
  }
}

test('init installs agent session guidance and removes obsolete Genesis lifecycle hooks', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-init-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await exec('git', ['init', '--quiet'], { cwd: root });
  await mkdir(path.join(root, '.codex'), { recursive: true });
  await writeFile(path.join(root, '.codex/hooks.json'), `${JSON.stringify({
    description: 'User-owned project hooks.',
    projectMetadata: { owner: 'user' },
    hooks: {
      SessionEnd: [{ hooks: [{ type: 'command', command: legacyHookCommand('end') }] }],
      SessionStart: [{
        hooks: [
          { type: 'command', command: 'existing-context' },
          { type: 'command', command: legacyHookCommand('session') },
        ],
      }],
      Stop: [{ hooks: [{ type: 'command', command: legacyHookCommand('stop') }] }],
      UserPromptSubmit: [{
        hooks: [
          { type: 'command', command: legacyHookCommand('begin') },
          { type: 'command', command: 'user-owned-prompt-hook' },
        ],
      }],
    },
  }, null, 2)}\n`);

  const first = await initialize({ projectRoot: root });
  const second = await initialize({ projectRoot: root });
  const hooks = JSON.parse(await readFile(path.join(root, '.codex/hooks.json'), 'utf8'));

  assert.equal(first.status, 'updated');
  assert.equal(second.status, 'unchanged');
  assert.equal(hooks.description, 'User-owned project hooks.');
  assert.deepEqual(hooks.projectMetadata, { owner: 'user' });
  assert.equal(await readFile(path.join(root, 'genesis/blueprint.md'), 'utf8'), '# Blueprint\n\n');
  assert.match(
    await readFile(path.join(root, 'genesis/engineering.md'), 'utf8'),
    /## Profile\n\n- `focused\.v1`/u,
  );
  assert.equal(await readFile(path.join(root, 'genesis/stack.md'), 'utf8'), '# Stack\n\n## Components\n');
  for (const skill of ['genesis-project', 'genesis-program', 'genesis-deslop']) {
    assert.match(
      await readFile(path.join(root, `.agents/skills/${skill}/SKILL.md`), 'utf8'),
      new RegExp(`^---\\nname: ${skill}\\n`, 'u'),
    );
  }
  assert.match(
    await readFile(path.join(root, '.opencode/plugins/genesis-project-guidance.js'), 'utf8'),
    /export const GenesisProjectGuidance/u,
  );

  assert.deepEqual(Object.keys(hooks.hooks).sort(), ['SessionStart', 'UserPromptSubmit']);
  assert.equal(JSON.stringify(hooks).includes('genesis hook begin'), false);
  assert.equal(JSON.stringify(hooks).includes('genesis hook stop'), false);
  assert.equal(JSON.stringify(hooks).includes('genesis hook end'), false);
  assert.equal(JSON.stringify(hooks).includes('user-owned-prompt-hook'), true);
  assert.equal(JSON.stringify(hooks).includes('existing-context'), true);
  const sessionHooks = hooks.hooks.SessionStart
    .flatMap((group) => group.hooks)
    .filter(({ command = '' }) => command.includes('genesis hook session'));
  assert.equal(sessionHooks.length, 1);
  assert.equal(hooks.hooks.SessionStart.at(-1).matcher, '^(startup|clear|compact)$');

  const fallback = sessionHooks[0].command.match(/; else (.+); fi$/u)?.[1];
  assert.ok(fallback);
  if (process.platform !== 'win32') {
    const { stdout } = await exec('/bin/sh', ['-c', fallback], { cwd: packageRoot });
    assert.match(stdout, /This is a Genesis-enriched project/u);
  }
});

test('fresh init writes Codex hook configuration accepted by stable Codex', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-fresh-hooks-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await exec('git', ['init', '--quiet'], { cwd: root });

  await initialize({ projectRoot: root });
  const hooks = JSON.parse(await readFile(path.join(root, '.codex/hooks.json'), 'utf8'));
  const projectSkill = await readFile(path.join(root, '.agents/skills/genesis-project/SKILL.md'), 'utf8');

  assert.deepEqual(Object.keys(hooks), ['hooks']);
  assert.equal(hooks.hooks.SessionStart.length, 1);
  assert.equal(hooks.hooks.SessionStart[0].matcher, '^(startup|clear|compact)$');
  assert.match(projectSkill, /Run the Genesis `stack list` operation as the first technology action/u);
  assert.match(projectSkill, /Would you like me to add it to this project and prepare\s+the app with its official guidance/u);
  assert.match(projectSkill, /Do not run `stack add <piece\.\.\.>`\s+without that confirmation/u);
  assert.match(projectSkill, /synchronize any authoritative Agent Skill declared by that\s+component/u);
  assert.match(projectSkill, /load the applicable installed skill if present/u);
  assert.match(projectSkill, /Never\s+infer an installation command from a component id/u);
  assert.match(projectSkill, /do not invent one/u);
  assert.doesNotMatch(projectSkill, /\bJSKIT\b/u);
});

test('session guidance refreshes project context without turn coordination', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, 'node_modules/genesis-stack/stacks/pieces/zig.md'), [
    '# Stack piece: zig',
    '',
    '## Description',
    '',
    'Zig package and build conventions.',
    '',
    '## Requires',
    '',
    '- Nothing.',
    '',
  ].join('\n'));
  const result = await projectSessionContext({ projectRoot: root });

  assert.match(result.output, /genesis context <path\.\.\.>/u);
  assert.match(result.output, /genesis index <name-or-path\.\.\.>/u);
  assert.match(result.output, /Engineering profile: focused\.v1/u);
  assert.match(result.output, /Selected Stack components: none/u);
  assert.match(result.output, /loaded for a new session and refreshed after compaction/u);
  assert.match(result.output, /what is being built, who or what will use or invoke it/u);
  assert.match(result.output, /Stack confirmation is not product intent/u);
  assert.match(result.output, /one smallest implementation path/u);
  assert.match(result.output, /authoritative technology documentation when the catalog has no match/u);
  assert.match(result.output, /Do not survey alternatives, clone whole technology repositories/u);
  assert.match(result.output, /State anything not proven/u);
  assert.match(result.output, /Deslop only when explicitly requested/u);
  assert.match(result.output, /selected Stack components may add technology-specific cleanup guidance/u);
  assert.match(result.output, /Available Stack components:.*`jskit`.*`nodejs`.*`python`.*`vue`.*`zig`/u);
  assert.doesNotMatch(result.output, /Available Stack components:.*genesis-stack/u);
  assert.match(result.output, /run `genesis stack list`/u);
  assert.match(result.output, /ask whether to add and prepare it, and wait for confirmation/u);
  assert.match(result.output, /run `genesis stack add <piece\.\.\.>` and follow its returned preparation prompt/u);
  assert.match(result.output, /then use `genesis context` and any installed technology skill/u);
  assert.match(result.output, /durable application contract/u);
  assert.match(result.output, /Never infer dependency commands from a component id/u);
  assert.match(result.output, /If declined or unmatched, continue/u);
  assert.match(result.output, /without inventing a component/u);
  assert.doesNotMatch(result.output, /authorize|Stop hook|follow-up turn|turn-scoped/u);
  assert.doesNotMatch(result.output, /Public contract/u);
});

test('OpenCode keeps session guidance active and rerenders only for new or compacted sessions', async (t) => {
  const root = await testProject(t, { stack: [] });
  const executableRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-opencode-bin-'));
  const previousPath = process.env.PATH;
  t.after(async () => {
    process.env.PATH = previousPath;
    await rm(executableRoot, { recursive: true, force: true });
  });
  await symlink(cli, path.join(executableRoot, 'genesis'));
  process.env.PATH = [executableRoot, previousPath].filter(Boolean).join(path.delimiter);
  const plugin = await GenesisProjectGuidance({ directory: root });
  const first = Object.freeze({ system: [] });
  await plugin['experimental.chat.system.transform']({ sessionID: 'session-1' }, first);
  assert.equal(first.system.length, 1);
  assert.match(first.system[0], /Engineering profile: focused\.v1/u);

  await writeFile(path.join(root, 'genesis/engineering.md'), [
    '# Engineering approach',
    '',
    '## Profile',
    '',
    '- `durable.v1`',
    '',
    '## Project requirements',
    '',
    '- Nothing.',
    '',
  ].join('\n'));

  const continuing = { system: [] };
  await plugin['experimental.chat.system.transform']({ sessionID: 'session-1' }, continuing);
  assert.match(continuing.system[0], /Engineering profile: focused\.v1/u);
  await plugin['experimental.chat.system.transform']({ sessionID: 'session-1' }, continuing);
  assert.equal(continuing.system.length, 1);

  const newSession = { system: [] };
  await plugin['experimental.chat.system.transform']({ sessionID: 'session-2' }, newSession);
  assert.match(newSession.system[0], /Engineering profile: durable\.v1/u);

  await plugin.event({
    event: { properties: { sessionID: 'session-1' }, type: 'session.compacted' },
  });
  const compacted = { system: [] };
  await plugin['experimental.chat.system.transform']({ sessionID: 'session-1' }, compacted);
  assert.match(compacted.system[0], /Engineering profile: durable\.v1/u);
});

test('hook CLI exposes only discovery and session context', async (t) => {
  const root = await testProject(t, { stack: [] });
  const session = await runCli(root, 'hook', 'session');
  assert.equal(session.code, undefined);
  assert.match(session.stdout, /This is a Genesis-enriched project/u);

  for (const obsolete of ['authorize', 'begin', 'stop', 'end']) {
    const result = await runCli(root, 'hook', obsolete);
    assert.notEqual(result.code, undefined);
    assert.match(result.stderr, /Command hook requires exactly one of: discover, session/u);
  }
});

test('global discovery recommends adoption only for existing uninitialized projects', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-discovery-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await exec('git', ['init', '--quiet'], { cwd: root });
  assert.equal((await codexAdoptionRecommendation({ projectRoot: root })).output, '');

  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 1;\n');
  const recommendation = await codexAdoptionRecommendation({ projectRoot: root });
  assert.match(recommendation.output, /strongly recommend preparing this existing project for guided editing/u);
  assert.match(recommendation.output, /Do not require the user to know Genesis terminology/u);
  assert.match(recommendation.output, /Do not run it without the user's approval/u);

  const cliResult = await runCli(root, 'hook', 'discover');
  assert.equal(cliResult.code, undefined);
  assert.match(cliResult.stdout, /IMPORTANT GENESIS RECOMMENDATION/u);
  await initialize({ projectRoot: root });
  assert.equal((await codexAdoptionRecommendation({ projectRoot: root })).output, '');
});
