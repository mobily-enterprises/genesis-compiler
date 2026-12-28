import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { access, chmod, mkdtemp, mkdir, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { initialize, inspectAgentIntegrations, setProcessStarter, syncAgentIntegrations } from '../src/index.js';
import {
  codexAdoptionRecommendation,
  inspectCodexHooks,
  installCodexHooks,
} from '../src/index/codex-hooks.js';
import { projectSessionContext } from '../src/index/session-context.js';
import { inspectClaudeHooks, installClaudeHooks } from '../src/index/claude-hooks.js';
import { CLAUDE_SESSION_PARTS } from '../src/index/claude-session.js';
import { genesisHookCommand } from '../src/index/hook-command.js';
import { GenesisProjectGuidance } from '../plugins/opencode/project-guidance.js';
import { HOST_CONTEXT_VARIABLES, OWN_GIT_ENVIRONMENT, hostStarter, initGitRepository, runCliInProcess, testProject } from './helpers.js';

const exec = promisify(execFile);
const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const cli = fileURLToPath(new URL('../bin/genesis.js', import.meta.url));

function legacyHookCommand(action) {
  const local = `const {runCli}=await import('genesis-compiler/cli');process.exitCode=await runCli(['hook','${action}'])`;
  return `if command -v genesis >/dev/null 2>&1; then genesis hook ${action}; else node --input-type=module --eval "${local}"; fi`;
}

function runCli(root, args, options) {
  return runCliInProcess([...args, '--project-root', root], options);
}

// A Claude session part's slice of the guide, without its heading.
const partText = (part) => part.replace(/^Genesis session guidance, part \d+ of \d+ \(read in numeric order\):\n/u, '');

// A project whose node_modules holds this Genesis, and a folder holding only node and the named commands from PATH:
// run with that folder as PATH, no genesis command is found.
async function projectWithOwnGenesis(t, commands) {
  const root = await testProject(t, { stack: [] });
  await mkdir(path.join(root, 'node_modules'), { recursive: true });
  await symlink(packageRoot, path.join(root, 'node_modules/genesis-compiler'), 'dir');
  const bin = await mkdtemp(path.join(os.tmpdir(), 'genesis-no-command-'));
  t.after(() => rm(bin, { recursive: true, force: true }));
  for (const name of commands) {
    let found;
    for (const directory of process.env.PATH.split(path.delimiter).filter(Boolean)) {
      found ??= await access(path.join(directory, name)).then(() => path.join(directory, name), () => undefined);
    }
    assert.ok(found, `${name} is on PATH`);
    await symlink(found, path.join(bin, name));
  }
  await symlink(process.execPath, path.join(bin, 'node'));
  return { root, bin };
}

// A real process, for the one test that proves the hook reads its native input from stdin.
async function runCliWithInput(root, args, { environment, input }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args], {
      cwd: root,
      env: environment,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => resolve({ code, stderr, stdout }));
    child.stdin.end(input);
  });
}

async function writeHostContextResolver(directory) {
  const filePath = path.join(directory, 'host-context-resolver');
  await writeFile(filePath, [
    '#!/usr/bin/env node',
    "let source = '';",
    "process.stdin.setEncoding('utf8');",
    "process.stdin.on('data', (chunk) => { source += chunk; });",
    "process.stdin.on('end', () => {",
    '  const input = JSON.parse(source);',
    "  process.stdout.write(JSON.stringify({ kind: 'contribution', text: `Host ${input.scope} context for ${input.providerSessionId}; kind=${input.data.conversationKind}` }));",
    '});',
    '',
  ].join('\n'));
  await chmod(filePath, 0o755);
  return filePath;
}

test('init installs agent session guidance and removes obsolete Genesis lifecycle hooks', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-init-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initGitRepository(root);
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
  assert.match(
    await readFile(path.join(root, 'genesis/collaboration.md'), 'utf8'),
    /## Tone\n\n- `encouraging`/u,
  );
  assert.equal(await readFile(path.join(root, 'genesis/stack.md'), 'utf8'), '# Stack\n\n## Components\n');
  for (const skill of ['genesis-project', 'genesis-program', 'genesis-deslop', 'genesis-ui-pass', 'genesis-identity-pass', 'genesis-quality-pass', 'genesis-data-pass', 'genesis-security-pass', 'genesis-ux-pass', 'genesis-speed-pass', 'genesis-test-pass', 'genesis-ui-masterclass-pass', 'genesis-review', 'genesis-master-pass']) {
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
  assert.equal(hooks.hooks.SessionStart.at(-1).matcher, '^(startup|resume|clear|compact)$');
  const turnHooks = hooks.hooks.UserPromptSubmit
    .flatMap((group) => group.hooks)
    .filter(({ command = '' }) => command.includes('genesis hook turn'));
  assert.equal(turnHooks.length, 1);
  assert.equal(hooks.hooks.SessionStart.at(-1).hooks[0].additionalContextLimit, 0);
  assert.equal(turnHooks[0].additionalContextLimit, 512);

  const fallback = sessionHooks[0].command.match(/; else (.+); fi$/u)?.[1];
  assert.ok(fallback);
  if (process.platform !== 'win32') {
    const { stdout } = await exec('/bin/sh', ['-c', fallback], { cwd: packageRoot });
    assert.match(stdout, /This is a Genesis-enriched project/u);
  }
});

test('fresh init writes Codex hook configuration accepted by stable Codex, with the project skill', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-fresh-hooks-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initGitRepository(root);

  await initialize({ projectRoot: root });
  const hooks = JSON.parse(await readFile(path.join(root, '.codex/hooks.json'), 'utf8'));
  await access(path.join(root, '.agents/skills/genesis-project/SKILL.md'));

  assert.deepEqual(Object.keys(hooks), ['hooks']);
  assert.equal(hooks.hooks.SessionStart.length, 1);
  assert.equal(hooks.hooks.SessionStart[0].matcher, '^(startup|resume|clear|compact)$');
  assert.equal(hooks.hooks.UserPromptSubmit.length, 1);
  // The skill and its sanity checks guide arrive with the hooks; their wording is test/engineering.test.js's.
  await access(path.join(root, '.agents/skills/genesis-project/references/sanity-checks.md'));
});

test('init installs Claude lifecycle hooks with native context output', async (t) => {
  const root = await testProject(t, { stack: [] });
  await initialize({ projectRoot: root });
  const claude = JSON.parse(await readFile(path.join(root, '.claude/settings.json'), 'utf8'));
  const codex = JSON.parse(await readFile(path.join(root, '.codex/hooks.json'), 'utf8'));
  assert.deepEqual(Object.keys(claude.hooks), ['SessionStart', 'UserPromptSubmit']);
  assert.equal(claude.hooks.SessionStart[0].matcher, '^(startup|resume|clear|compact)$');
  for (const event of ['SessionStart', 'UserPromptSubmit']) {
    const hook = claude.hooks[event][0].hooks[0];
    assert.equal(hook.command.includes('--claude-part'), event === 'SessionStart');
    assert.ok(!codex.hooks[event][0].hooks[0].command.includes('--claude-part'));
    assert.deepEqual(Object.keys(hook), ['type', 'command', 'timeout']);
  }
  const fallback = claude.hooks.SessionStart[0].hooks[0].command.match(/; else (.+); fi$/u)[1];
  if (process.platform !== 'win32') {
    const { stdout } = await exec('/bin/sh', ['-c', fallback], { cwd: packageRoot });
    assert.match(stdout, /This is a Genesis-enriched project/u);
    assert.ok(stdout.length < 10000);
  }
  assert.equal(claude.hooks.SessionStart[0].hooks.length, CLAUDE_SESSION_PARTS);
  assert.equal((await inspectClaudeHooks({ projectRoot: root })).status, 'current');
  assert.deepEqual((await installClaudeHooks({ projectRoot: root })).changedFiles, []);
  const context = await projectSessionContext({ projectRoot: root });
  for (const name of ['genesis-project', 'genesis-program', 'genesis-deslop', 'genesis-ui-pass', 'genesis-identity-pass', 'genesis-quality-pass', 'genesis-data-pass', 'genesis-security-pass', 'genesis-ux-pass', 'genesis-speed-pass', 'genesis-test-pass', 'genesis-ui-masterclass-pass', 'genesis-review', 'genesis-master-pass']) {
    assert.ok(context.output.includes(`Path: \`.agents/skills/${name}/SKILL.md\``));
    assert.equal(await readlink(path.join(root, `.claude/skills/${name}`)), `../../.agents/skills/${name}`);
  }
});

test('Claude hook synchronization preserves user settings and hooks and refuses invalid settings', async (t) => {
  const root = await testProject(t, { stack: [] });
  const file = path.join(root, '.claude/settings.json');
  await mkdir(path.dirname(file), { recursive: true });
  const userHook = { type: 'command', command: 'user-session-context' };
  await writeFile(file, JSON.stringify({ permissions: { deny: ['Read(.env)'] },
    hooks: { SessionStart: [{ matcher: 'startup', hooks: [userHook,
      { type: 'command', command: legacyHookCommand('session') }] }],
    UserPromptSubmit: [{ hooks: [{ type: 'command', command: legacyHookCommand('turn') }] }] } }));
  assert.equal((await inspectClaudeHooks({ projectRoot: root })).status, 'outdated');
  await installClaudeHooks({ projectRoot: root });
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(saved.permissions, { deny: ['Read(.env)'] });
  assert.deepEqual(saved.hooks.SessionStart[0], { matcher: 'startup', hooks: [userHook] });
  assert.equal(saved.hooks.SessionStart.length, 2);
  assert.equal(saved.hooks.UserPromptSubmit.length, 1);
  assert.equal(saved.hooks.SessionStart[1].hooks.length, CLAUDE_SESSION_PARTS);
  assert.equal(saved.hooks.UserPromptSubmit[0].hooks[0].command, legacyHookCommand('turn'));
  await installClaudeHooks({ projectRoot: root });
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), saved);
  // An earlier release's four parts are Genesis's own: they give way to the current parts, never kept beside them.
  const earlier = structuredClone(saved);
  earlier.hooks.SessionStart[1].hooks = [1, 2, 3, 4].map((claudePart) => ({ type: 'command', command: genesisHookCommand('session', { claudePart }), timeout: 30 }));
  await writeFile(file, JSON.stringify(earlier));
  assert.equal((await inspectClaudeHooks({ projectRoot: root })).status, 'outdated');
  await installClaudeHooks({ projectRoot: root });
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), saved);
  for (const source of ['{', '[]', '{"hooks":[]}', '{"hooks":{"SessionStart":{}}}']) {
    await writeFile(file, source);
    await assert.rejects(installClaudeHooks({ projectRoot: root }), { code: 'CLAUDE_SETTINGS_INVALID' });
    assert.equal(await readFile(file, 'utf8'), source);
  }
});

test('session guidance refreshes project context without turn coordination', async (t) => {
  const root = await testProject(t, { stack: [], stackPackages: ['editable-stack'] });
  await writeFile(path.join(root, 'node_modules/editable-stack/stacks/pieces/zig.md'), [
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
  // 28 Dec 2026 (Mobilynet): a Test pass stopped on two questions that both had a recommended answer, and its report
  // said 113 files waited for the person, read from the ledger's history, when none did.
  assert.match(result.output, /a question that has a recommended answer does not stop the work\. Take the recommendation, list it under "Decisions taken" in the report, and go on/u);
  assert.match(result.output, /Ask the person only what you can't decide or do yourself \(a secret, a payment, something on their own computer\), and carry on with everything else\./u);
  assert.match(result.output, /only from the tool that owns it, such as `genesis pass status` or the plan's status, never from your reading of raw files\. Say "Waiting for you: none" when nothing waits\./u);
  // 28 Dec 2026 (owner): "Define 'later'."
  assert.match(result.output, /Anything you defer goes to `later\.md` in Git's own directory \(`git rev-parse --git-path genesis\/later\.md`\), one line each: `- <what> — deferred because <why> — <file:line> \(<work>, <date>\)`; tell the person every line you added at the end of the work\. Never defer silently\./u);
  assert.match(result.output, /Deslop only when explicitly requested/u);
  assert.match(result.output, /including progress updates and final responses/u);
  assert.match(result.output, /Do not announce that you are following project, UI, Stack, or Agent Skill guidance/u);
  assert.match(result.output, /your own changes for the current task, committed or uncommitted/u);
  assert.match(result.output, /explicit commits or ranges take precedence/u);
  assert.match(result.output, /dirty worktree is allowed/u);
  assert.doesNotMatch(result.output, /behavior-preserving committed scope/u);
  assert.match(result.output, /Selected Stack components may add technology-specific cleanup guidance/u);
  assert.match(result.output, /Available Stack components:.*`jskit`.*`nodejs`.*`python`.*`vue`.*`zig`/u);
  assert.doesNotMatch(result.output, /Available Stack components:.*genesis-stack/u);
  assert.match(result.output, /run `genesis stack list`/u);
  assert.match(result.output, /ask whether to add and prepare it, and wait for confirmation/u);
  assert.match(result.output, /run `genesis stack add <piece\.\.\.>` and follow its returned preparation prompt/u);
  assert.match(result.output, /then use `genesis context` and any installed technology skill/u);
  assert.match(result.output, /durable application contract/u);
  assert.ok(result.output.includes('\n- To change a selected Stack component\'s guidance or pass text for this project '
    + '(its UI rules, say), write `genesis/stack/<id>.md`, never the installed Stack package; see Project customization '
    + 'in `genesis --help`.\n'), result.output);
  assert.match(result.output, /Never infer dependency commands from a component id/u);
  assert.match(result.output, /If declined or unmatched, continue/u);
  assert.match(result.output, /without inventing a component/u);
  assert.doesNotMatch(result.output, /authorize|Stop hook|follow-up turn|turn-scoped/u);
  assert.doesNotMatch(result.output, /Public contract/u);
});

// 24 Dec 2026 (review): this test ran the real `genesis hook session` four times under OpenCode's five-second hook
// deadline; on a loaded test machine one run passed it, and the guide read as empty. What renders the guide is the CLI's
// tests' (the hook CLI and Codex tests here); this one proves the plugin's own part with a `genesis` that answers at once
// from what it was given: the directory it runs in, the project root, the session and the project's files then.
test('OpenCode uses the request directory and rerenders only for new or compacted sessions', async (t) => {
  const root = await testProject(t, { stack: [] });
  const executableRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-opencode-bin-'));
  const previousPath = process.env.PATH;
  t.after(async () => {
    process.env.PATH = previousPath;
    delete process.env.GENESIS_SESSION_CONTEXT_INSTALLED;
    await rm(executableRoot, { recursive: true, force: true });
  });
  // As the CLI does, nothing when the host installed the session context, and only its own text for a turn.
  await writeFile(path.join(executableRoot, 'genesis'), `#!${process.execPath}
const { readFileSync } = require('node:fs');
const [, scope, , projectRoot] = process.argv.slice(2);
const { sessionId } = JSON.parse(process.env.GENESIS_HOST_CONTEXT_INPUT);
if (scope === 'session' && process.env.GENESIS_SESSION_CONTEXT_INSTALLED === '1') process.exit(0);
const profile = readFileSync(projectRoot + '/genesis/engineering.md', 'utf8').match(/\`([a-z]+\\.v1)\`/u)[1];
process.stdout.write(scope === 'turn' ? 'Turn context for ' + sessionId : 'Engineering profile: ' + profile
  + '; session ' + sessionId + '; in ' + process.cwd() + '; root ' + projectRoot + '\\n');
`);
  await chmod(path.join(executableRoot, 'genesis'), 0o755);
  process.env.PATH = [executableRoot, previousPath].filter(Boolean).join(path.delimiter);
  const plugin = await GenesisProjectGuidance({
    directory: root,
    worktree: path.parse(root).root,
  });
  const first = Object.freeze({ system: [] });
  await plugin['experimental.chat.system.transform']({ sessionID: 'session-1' }, first);
  assert.deepEqual(first.system, [`Engineering profile: focused.v1; session session-1; in ${root}; root ${root}`]);

  const turn = {
    messages: [{
      info: { id: 'message-1', role: 'user', sessionID: 'session-1' },
      parts: [{
        id: 'part-1',
        messageID: 'message-1',
        sessionID: 'session-1',
        text: 'Hello',
        type: 'text',
      }],
    }],
  };
  await plugin['experimental.chat.messages.transform']({}, turn);
  await plugin['experimental.chat.messages.transform']({}, turn);
  assert.equal(turn.messages[0].parts.length, 2);
  assert.deepEqual(turn.messages[0].parts[1], {
    id: 'message-1_genesis_turn_context',
    messageID: 'message-1',
    sessionID: 'session-1',
    synthetic: true,
    text: 'Turn context for session-1',
    type: 'text',
  });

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

  process.env.GENESIS_SESSION_CONTEXT_INSTALLED = '1';
  const hostInstalled = { system: [] };
  await plugin['experimental.chat.system.transform']({ sessionID: 'session-3' }, hostInstalled);
  assert.deepEqual(hostInstalled.system, []);
});

// 24 Dec 2026 (review): run inside a hosted session, the hook tests sent their hooks to that session's real resolver,
// and the Codex turn hook test failed under its GENESIS_TURN_CONTEXT_ENABLED=0; the tests' own Git commands read the
// account's Git configuration, such as a global commit.gpgsign or core.hooksPath.
test('the test helpers leave no host context or Git configuration of the session running the suite', async (t) => {
  const names = [...HOST_CONTEXT_VARIABLES, ...Object.keys(OWN_GIT_ENVIRONMENT)];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  for (const name of HOST_CONTEXT_VARIABLES) process.env[name] = name === 'GENESIS_TURN_CONTEXT_ENABLED' ? '0' : '/host/resolver';
  process.env.GIT_CONFIG_GLOBAL = '/home/someone/.gitconfig';
  delete process.env.GIT_CONFIG_NOSYSTEM;
  // A fresh load of the helpers, as each test file's own load is.
  await import(`./helpers.js?host-session=${Date.now()}`);
  assert.deepEqual(HOST_CONTEXT_VARIABLES.filter((name) => name in process.env), []);
  assert.deepEqual(Object.fromEntries(Object.keys(OWN_GIT_ENVIRONMENT).map((name) => [name, process.env[name]])), OWN_GIT_ENVIRONMENT);
});

// 24 Dec 2026 (test pass): a test's commit started Git's automatic maintenance, which detaches and, after a commit of
// 100 loose objects or more, packs them into the test project's .git while t.after removes it: "ENOTEMPTY: directory
// not empty, rmdir '.../.git/objects/pack'". A commit that starts it names it in its trace, whatever it then does.
test('the tests\' own Git commits start no automatic Git maintenance', async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'genesis-no-maintenance-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  // The trace sits beside the project, so `git add -A` never commits it.
  const root = path.join(home, 'project');
  const trace = path.join(home, 'trace.json');
  await mkdir(root);
  await initGitRepository(root);
  await writeFile(path.join(root, 'file.txt'), 'one\n');
  const git = (args) => exec('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], {
    cwd: root, env: { ...process.env, GIT_TRACE2_EVENT: trace },
  });
  await git(['add', '-A']);
  await git(['commit', '-q', '-m', 'Snapshot']);
  const started = (await readFile(trace, 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line))
    .filter(({ event }) => event === 'child_start').map(({ argv }) => argv.join(' '));
  assert.deepEqual(started.filter((command) => /\b(?:maintenance|gc)\b/u.test(command)), []);
});

test('hook CLI exposes only discovery, session, and turn context', async (t) => {
  const root = await testProject(t, { stack: [] });
  const session = await runCli(root, ['hook', 'session']);
  assert.equal(session.code, 0);
  assert.match(session.stdout, /This is a Genesis-enriched project/u);
  // Every agent's opening list leads with its own test loop, which the engineering approach then gives in full.
  const loop = session.stdout.indexOf('\n- Your own test loop: make all of a step\'s changes, then run once, never after each small edit; the engineering approach\'s "Your own test loop" has the rest.\n');
  assert.ok(loop > 0 && loop < session.stdout.indexOf('\nENGINEERING APPROACH\n'));
  assert.ok(session.stdout.indexOf('\n### Your own test loop\n') > session.stdout.indexOf('\nENGINEERING APPROACH\n'));
  // Every session guide tells the agent to remove a task's copies and share installed dependencies, so they never fill
  // a disk.
  const taskCopies = session.stdout.indexOf('\n- A copy made for a task (a worktree, a clone, a scratch build or install) is removed as soon as its work lands or is dropped; its branch stays.');
  assert.ok(taskCopies > session.stdout.indexOf('\nENGINEERING APPROACH\n')
    && taskCopies < session.stdout.indexOf('\nCOLLABORATION APPROACH\n'));

  for (const obsolete of ['authorize', 'begin', 'stop', 'end']) {
    const result = await runCli(root, ['hook', obsolete]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Command hook requires exactly one of: discover, session, turn/u);
  }
});

// 28 Dec 2026 (vibe64-control): settings an older Genesis wrote ran session parts 1 to 12; this Genesis emits fewer, so
// every session start failed loudly on the rest, and rewriting the hooks kept them, as only the current parts were
// known as Genesis's own. Every session part is Genesis's own: a rewrite writes exactly the parts the CLI emits, and
// the session guidance and the refusal name the stale parts and the command that rewrites them.
test('Claude session hook parts this Genesis does not emit are named with their fix, and a rewrite drops them', async (t) => {
  const root = await testProject(t, { stack: [] });
  await installClaudeHooks({ projectRoot: root });
  const file = path.join(root, '.claude/settings.json');
  const current = JSON.parse(await readFile(file, 'utf8'));
  const stale = structuredClone(current);
  stale.hooks.SessionStart[0].hooks = Array.from({ length: CLAUDE_SESSION_PARTS + 8 }, (_, index) => ({
    type: 'command', command: genesisHookCommand('session', { claudePart: index + 1 }), timeout: 30,
  }));
  await writeFile(file, JSON.stringify(stale));
  const range = `${CLAUDE_SESSION_PARTS + 1}-${CLAUDE_SESSION_PARTS + 8}`;
  const line = `.claude/settings.json runs Genesis session hook parts ${range}, which this Genesis does not emit; run \`genesis init\` to rewrite the hooks.`;
  const inspected = await inspectClaudeHooks({ projectRoot: root });
  assert.equal(inspected.status, 'outdated');
  assert.deepEqual(inspected.warnings, [{ code: 'CLAUDE_HOOKS_STALE', message: line }]);
  assert.ok((await projectSessionContext({ projectRoot: root })).output.includes(line));
  const refused = await runCliInProcess(['hook', 'session', '--claude-part', String(CLAUDE_SESSION_PARTS + 1), '--project-root', root]);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /run `genesis init` to rewrite the Claude hooks/u);
  await installClaudeHooks({ projectRoot: root });
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), current);
});

test('Claude hook parts preserve all guidance, and --claude-part is refused outside its parts', async (t) => {
  const root = await testProject(t, { stack: [] });
  const resolver = await writeHostContextResolver(root);
  const environment = {
    GENESIS_HOST_CONTEXT_RESOLVER: resolver,
    GENESIS_HOST_CONTEXT_RESOLVER_DATA: JSON.stringify({ conversationKind: 'temporary' }),
  };
  const input = JSON.stringify({ session_id: 'claude-proof' });
  const projectRequirements = `${'Guidance line.\n'.repeat(700)}End marker. 🐕`;
  await writeFile(path.join(root, 'genesis/collaboration.md'), `# Collaboration approach\n\n## Tone\n\n- \`encouraging\`\n\n## Response length\n\n- \`concise\`\n\n## Assumed experience\n\n- \`comfortable\`\n\n## Explanation style\n\n- \`concise\`\n\n## Long checks\n\n- \`conservative\`\n\n## Project requirements\n\n${projectRequirements}\n`);
  let plain = await runCli(root, ['hook', 'session'], { environment, input });
  assert.equal(plain.code, 0);
  assert.ok(plain.stdout.length > 10000);
  // Put an astral character exactly across the first part boundary the project requirements reach.
  const start = plain.stdout.indexOf('Guidance line.');
  const boundary = 9000 * Math.ceil((start + 1) / 9000);
  const replacement = 'x'.repeat(boundary - 1 - start) + '🐕' + 'y'.repeat(1000);
  const collaborationFile = path.join(root, 'genesis/collaboration.md');
  await writeFile(collaborationFile, (await readFile(collaborationFile, 'utf8')).replace(projectRequirements, replacement));
  plain = await runCli(root, ['hook', 'session'], { environment, input });
  assert.equal(plain.stdout.slice(boundary - 1, boundary + 1), '🐕');
  const parts = [];
  for (let part = 1; part <= CLAUDE_SESSION_PARTS; part++) {
    const native = await runCli(root, ['hook', 'session', '--claude-part', String(part)], { environment, input });
    assert.equal(native.code, 0, native.stderr);
    assert.ok(native.stdout.length < 10000);
    parts.push(partText(native.stdout));
  }
  assert.equal(parts.join(''), plain.stdout.trimEnd());
  // Parts fill in order: once one is empty, every later one is too (how many fill depends on how long the baseline is).
  assert.ok(parts.every((part, index) => part === '' || parts.slice(0, index).every(Boolean)), 'a part follows an empty one');
  // An overflow is the test below's, which names the part over its bound.
  for (const args of [['hook', 'session', '--claude-part', '1', '--json'], ['hook', 'turn', '--claude-part', '1'], ['check', '--claude-part', '1'],
    ['hook', 'session', '--claude-part', '0'], ['hook', 'session', '--claude-part', String(CLAUDE_SESSION_PARTS + 1)]]) {
    const result = await runCli(root, args);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /CLI_OPTION_NOT_APPLICABLE/u);
  }
});

// 24 Dec 2026 (review question 1): the four Claude parts carried at most 36,000 characters while a host may send
// 64 KiB, so a host part of about 30 KB left every Claude session with no guide, and the refusal blamed the project.
// The parts now carry the guide's cap and the host's bound together, and a refusal names the part over its own bound.
test('Claude hook parts carry a host part at its bound beside the guide, and an overflow names the part over its bound', async (t) => {
  const root = await testProject(t, { stack: [] });
  await installClaudeHooks({ projectRoot: root });
  const settings = JSON.parse(await readFile(path.join(root, '.claude/settings.json'), 'utf8'));
  const parts = settings.hooks.SessionStart[0].hooks.map(({ command }) => command.match(/--claude-part (\d+);/u)[1]);
  assert.deepEqual(parts, parts.map((_, index) => String(index + 1)));
  const kindFile = path.join(root, 'host-kind');
  const textFile = path.join(root, 'host-text');
  const resolver = path.join(root, 'sized-owner.mjs');
  await writeFile(resolver, `#!${process.execPath}
import { readFileSync } from 'node:fs';
for await (const chunk of process.stdin) void chunk;
process.stdout.write(JSON.stringify({ kind: readFileSync(${JSON.stringify(kindFile)}, 'utf8'), text: readFileSync(${JSON.stringify(textFile)}, 'utf8') }));
`, { mode: 0o700 });
  const environment = { GENESIS_HOST_CONTEXT_RESOLVER: resolver };
  const deliver = async (sessionId) => {
    const delivered = [];
    for (const part of parts) {
      const result = await runCli(root, ['hook', 'session', '--claude-part', part], { environment, input: JSON.stringify({ session_id: sessionId }) });
      assert.equal(result.code, 0, result.stderr);
      assert.ok(result.stdout.length < 10000);
      delivered.push(result.stdout);
    }
    return delivered;
  };

  await writeFile(kindFile, 'contribution');
  await writeFile(textFile, 'x'.repeat(64 * 1024));
  const plain = await runCli(root, ['hook', 'session'], { environment, input: '{"session_id":"at-bound"}' });
  assert.equal(plain.code, 0, plain.stderr);
  const atBound = await deliver('at-bound');
  assert.equal(atBound.map(partText).join(''),
    plain.stdout.trimEnd());

  await writeFile(kindFile, 'delivery');
  await writeFile(textFile, 'D'.repeat(120000));
  const [hostOver, ...hostRest] = await deliver('host-over');
  assert.match(hostOver, /^GENESIS GUIDANCE UNAVAILABLE: The session guide is 120,000 characters, over the [\d,]+ the \d+ Claude session hooks deliver: the host's part is 120,000 characters, over its 65,536, beside the project guidance of 0\. The guide was not delivered\..* Shorten the host's guidance and restart/u);
  assert.deepEqual(hostRest, hostRest.map(() => ''));

  await writeFile(kindFile, 'contribution');
  await writeFile(textFile, 'y'.repeat(60000));
  await writeFile(path.join(root, 'genesis/collaboration.md'), `# Collaboration approach\n\n## Tone\n\n- \`encouraging\`\n\n## Response length\n\n- \`concise\`\n\n## Assumed experience\n\n- \`comfortable\`\n\n## Explanation style\n\n- \`concise\`\n\n## Long checks\n\n- \`conservative\`\n\n## Project requirements\n\n${'Guidance line.\n'.repeat(4000)}`);
  const [projectOver, ...projectRest] = await deliver('project-over');
  assert.match(projectOver, /^GENESIS GUIDANCE UNAVAILABLE: The session guide is [\d,]+ characters, over the [\d,]+ the \d+ Claude session hooks deliver: the project guidance is [\d,]+ characters, over its 36,000, beside the host's part of 60,000\. The guide was not delivered\..* Shorten the project guidance and restart/u);
  assert.doesNotMatch(projectOver, /Guidance line|yyy/u);
  assert.deepEqual(projectRest, projectRest.map(() => ''));
});

// 24 Dec 2026 (review question 2): each Claude part ran the resolver, Git, a skills sync and the whole render, and kept
// only its own slice, with nothing to show the slices came from one text. Part 1 now renders once for the session.
test('Claude session start renders the guide once, in part 1, and the other parts slice that render', async (t) => {
  const root = await testProject(t, { stack: [] });
  const calls = path.join(root, 'resolver-calls');
  const resolver = path.join(root, 'counted-owner.mjs');
  await writeFile(resolver, `#!${process.execPath}
import { appendFileSync } from 'node:fs';
for await (const chunk of process.stdin) void chunk;
appendFileSync(${JSON.stringify(calls)}, 'called\\n');
process.stdout.write(JSON.stringify({ kind: 'contribution', text: 'Host rules. '.repeat(1500) }));
`, { mode: 0o700 });
  const environment = { GENESIS_HOST_CONTEXT_RESOLVER: resolver };
  const input = JSON.stringify({ session_id: 'render-once' });
  const resolverCalls = async () => (await readFile(calls, 'utf8')).split('\n').filter(Boolean).length;
  const plain = await runCli(root, ['hook', 'session'], { environment, input });
  assert.equal(plain.code, 0, plain.stderr);
  await rm(calls);

  const first = await runCli(root, ['hook', 'session', '--claude-part', '1'], { environment, input });
  assert.equal(first.code, 0, first.stderr);
  const record = JSON.parse(await readFile(path.join(root, '.git/genesis/claude-session/render-once.json'), 'utf8'));
  assert.equal(record.text, plain.stdout.trimEnd());
  // A change after part 1 rendered is not in the other parts: they slice part 1's render, and run no resolver.
  const collaborationFile = path.join(root, 'genesis/collaboration.md');
  const collaboration = await readFile(collaborationFile, 'utf8');
  await writeFile(collaborationFile, `${collaboration.trimEnd()}\n\n- Changed after part 1.\n`);
  const parts = [partText(first.stdout)];
  for (let part = 2; part <= CLAUDE_SESSION_PARTS; part++) {
    const result = await runCli(root, ['hook', 'session', '--claude-part', String(part)], { environment, input });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stderr, '');
    parts.push(partText(result.stdout));
  }
  assert.ok(parts[1], 'the guide reaches part 2');
  assert.equal(parts.join(''), plain.stdout.trimEnd());
  assert.equal(await resolverCalls(), 1);

  // A render that does not match its hash is never sliced: the part renders the guide itself and says so.
  const recordFile = path.join(root, '.git/genesis/claude-session/render-once.json');
  await writeFile(recordFile, JSON.stringify({ ...record, renderedAt: Date.now(), text: `${record.text} tampered` }));
  const fallback = await runCli(root, ['hook', 'session', '--claude-part', '2'], { environment, input });
  assert.equal(fallback.code, 0, fallback.stderr);
  assert.match(fallback.stderr, /^WARNING: CLAUDE_SESSION_RENDER_UNAVAILABLE: Part 1's render for this session does not match its hash\. Part 2 rendered the guide itself\.\n/u);
  assert.doesNotMatch(fallback.stdout, /tampered/u);
  assert.equal(await resolverCalls(), 2);
});

// 24 Dec 2026 (review): the session id was read only for a host resolver, so without one, as for most Claude users,
// every one of the parts still rendered the whole guide.
test('Claude session start renders the guide once without a host resolver too', async (t) => {
  const root = await testProject(t, { stack: [] });
  const input = JSON.stringify({ session_id: 'no-host' });
  const plain = await runCli(root, ['hook', 'session']);
  assert.equal(plain.code, 0, plain.stderr);
  const first = await runCli(root, ['hook', 'session', '--claude-part', '1'], { input });
  assert.equal(first.code, 0, first.stderr);
  const record = JSON.parse(await readFile(path.join(root, '.git/genesis/claude-session/no-host.json'), 'utf8'));
  assert.equal(record.text, plain.stdout.trimEnd());
  const collaborationFile = path.join(root, 'genesis/collaboration.md');
  await writeFile(collaborationFile, `${(await readFile(collaborationFile, 'utf8')).trimEnd()}\n\n- Changed after part 1.\n`);
  const parts = [partText(first.stdout)];
  for (let part = 2; part <= CLAUDE_SESSION_PARTS; part++) {
    const result = await runCli(root, ['hook', 'session', '--claude-part', String(part)], { input });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stderr, '');
    parts.push(partText(result.stdout));
  }
  assert.equal(parts.join(''), plain.stdout.trimEnd());

  // A render part 1 cannot save still gives part 1, and says the other parts render the guide themselves.
  const unsavable = path.join(root, '.git/genesis/claude-session/unsaved.json');
  await mkdir(unsavable);
  const unsaved = await runCli(root, ['hook', 'session', '--claude-part', '1'], { input: JSON.stringify({ session_id: 'unsaved' }) });
  assert.equal(unsaved.code, 0, unsaved.stderr);
  assert.match(unsaved.stderr, /^WARNING: CLAUDE_SESSION_RENDER_UNSAVED: The other parts render the guide themselves: .+\n$/u);
  assert.match(unsaved.stdout, /^Genesis session guidance, part 1 of \d+ \(read in numeric order\):\n./u);
});

test('Codex session hook resolves host context from its native session id', async (t) => {
  const root = await testProject(t, { stack: [] });
  const executableRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-codex-resolver-'));
  t.after(() => rm(executableRoot, { recursive: true, force: true }));
  const resolver = await writeHostContextResolver(executableRoot);
  const result = await runCliWithInput(root, ['hook', 'session'], {
    environment: {
      ...process.env,
      GENESIS_HOST_CONTEXT_RESOLVER: resolver,
      GENESIS_HOST_CONTEXT_RESOLVER_DATA: JSON.stringify({ conversationKind: 'temporary-task' }),
    },
    input: JSON.stringify({ session_id: 'codex-session-1' }),
  });

  assert.equal(result.code, 0);
  assert.match(
    result.stdout,
    /HOST CONTEXT\n\nHost session context for codex-session-1; kind=temporary-task/u,
  );
});

test('Codex turn hook resolves only host turn context from its native session id', async (t) => {
  const root = await testProject(t, { stack: [] });
  const executableRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-codex-turn-resolver-'));
  t.after(() => rm(executableRoot, { recursive: true, force: true }));
  const resolver = await writeHostContextResolver(executableRoot);
  const result = await runCli(root, ['hook', 'turn'], {
    environment: {
      GENESIS_HOST_CONTEXT_RESOLVER: resolver,
      GENESIS_HOST_CONTEXT_RESOLVER_DATA: JSON.stringify({ conversationKind: 'main' }),
      GENESIS_SESSION_CONTEXT_INSTALLED: '1',
    },
    input: JSON.stringify({ session_id: 'codex-session-1' }),
  });

  assert.equal(result.code, 0);
  assert.equal(
    result.stdout,
    'Host turn context for codex-session-1; kind=main\n',
  );
  assert.equal(result.stderr, '');
});

test('Codex session hook stays empty when a host already installed complete session context', async (t) => {
  const root = await testProject(t, { stack: [] });
  const result = await runCli(root, ['hook', 'session'], {
    environment: {
      GENESIS_SESSION_CONTEXT_INSTALLED: '1',
    },
    input: JSON.stringify({ session_id: 'codex-session-1' }),
  });

  assert.equal(result.code, 0);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '');
});

// A host's native hook input is bounded: at most 16 KiB on standard input and at most 32 native parent ids.
test('hook input up to 16 KiB and 32 parent ids reaches the host resolver, and more is refused', async (t) => {
  const root = await testProject(t, { stack: [] });
  const executableRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-hook-input-'));
  t.after(() => rm(executableRoot, { recursive: true, force: true }));
  const resolver = await writeHostContextResolver(executableRoot);
  const environment = {
    GENESIS_HOST_CONTEXT_RESOLVER: resolver,
    GENESIS_HOST_CONTEXT_RESOLVER_DATA: JSON.stringify({ conversationKind: 'main' }),
  };
  const sized = (bytes) => {
    const pad = 'x'.repeat(bytes - JSON.stringify({ session_id: 's', pad: '' }).length);
    return JSON.stringify({ session_id: 's', pad });
  };
  const outcome = ({ code, stdout, stderr }) => (code === 0 ? stdout : `${code} ${stderr}`);
  const stdin = (input) => runCliWithInput(root, ['hook', 'turn'], { environment: { ...process.env, ...environment }, input });
  const parents = (count) => runCli(root, ['hook', 'turn'], { environment, input: JSON.stringify({
    session_id: 's', parentSessionIds: Array.from({ length: count }, (_, index) => `parent-${index}`),
  }) });
  const accepted = 'Host turn context for s; kind=main\n';
  const refusedSize = '1 HOST_CONTEXT_INPUT_INVALID: The host hook input exceeds 16 KiB.\n';
  const refusedParents = '1 HOST_CONTEXT_INPUT_INVALID: Native parent session ids must be a bounded list of strings.\n';
  assert.deepEqual(
    [outcome(await stdin(sized(16 * 1024))), outcome(await stdin(sized(16 * 1024 + 1))),
      outcome(await parents(32)), outcome(await parents(33))],
    [accepted, refusedSize, accepted, refusedParents],
  );
});

test('global discovery recommends adoption only for existing uninitialized projects', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-discovery-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initGitRepository(root);
  assert.equal((await codexAdoptionRecommendation({ projectRoot: root })).output, '');

  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 1;\n');
  const recommendation = await codexAdoptionRecommendation({ projectRoot: root });
  assert.match(recommendation.output, /strongly recommend preparing this existing project for guided editing/u);
  assert.match(recommendation.output, /Do not require the user to know Genesis terminology/u);
  assert.match(recommendation.output, /Do not run it without the user's approval/u);

  const cliResult = await runCli(root, ['hook', 'discover']);
  assert.equal(cliResult.code, 0);
  assert.match(cliResult.stdout, /IMPORTANT GENESIS RECOMMENDATION/u);
  await initialize({ projectRoot: root });
  assert.equal((await codexAdoptionRecommendation({ projectRoot: root })).output, '');

  // Discovery runs in whatever folder Codex starts in: outside any Git worktree it recommends nothing and never fails.
  const loose = await mkdtemp(path.join(os.tmpdir(), 'genesis-discovery-loose-'));
  t.after(() => rm(loose, { recursive: true, force: true }));
  await writeFile(path.join(loose, 'value.js'), 'export const value = 1;\n');
  assert.deepEqual(await codexAdoptionRecommendation({ projectRoot: loose }), { status: 'not-applicable', output: '' });
});

test('Codex hooks report missing, outdated and current, and refuse a hooks file Genesis cannot read without writing it', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-codex-hooks-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const options = { projectRoot: root, rootMode: 'directory' };
  const location = path.join(root, '.codex/hooks.json');
  assert.deepEqual(await inspectCodexHooks(options), { status: 'missing' });
  assert.deepEqual(await installCodexHooks(options), { status: 'updated', changedFiles: ['.codex/hooks.json'] });
  assert.deepEqual(await inspectCodexHooks(options), { status: 'current' });
  assert.deepEqual(await installCodexHooks(options), { status: 'unchanged', changedFiles: [] });
  const current = await readFile(location, 'utf8');
  await writeFile(location, `${JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'user-stop' }] }] } }, null, 2)}\n`);
  assert.deepEqual(await inspectCodexHooks(options), { status: 'outdated' });
  await installCodexHooks(options);
  const merged = JSON.parse(await readFile(location, 'utf8'));
  assert.deepEqual(Object.keys(merged.hooks), ['Stop', 'SessionStart', 'UserPromptSubmit']);
  assert.deepEqual(merged.hooks.Stop, [{ hooks: [{ type: 'command', command: 'user-stop' }] }]);
  for (const event of ['SessionStart', 'UserPromptSubmit']) assert.deepEqual(merged.hooks[event], JSON.parse(current).hooks[event]);

  for (const [source, reason] of [
    ['{ "hooks": ', 'is not valid hook configuration: '],
    ['[]', 'is not valid hook configuration: expected an object.'],
    ['{"hooks":[]}', 'is not valid hook configuration: hooks must be an object.'],
    ['{"hooks":{"Stop":{}}}', 'hooks.Stop must be an array.'],
  ]) {
    await writeFile(location, source);
    for (const operation of [inspectCodexHooks, installCodexHooks]) {
      await assert.rejects(operation(options), (error) => error.code === 'CODEX_HOOKS_INVALID'
        && error.message.startsWith('.codex/hooks.json ') && error.message.includes(reason), `${operation.name}: ${source}`);
    }
    assert.equal(await readFile(location, 'utf8'), source, source);
  }
});

test('OpenCode skips host-disabled turn hooks, caches empty results, and reports bounded hook diagnostics', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-hook-diagnostics-'));
  const executable = path.join(root, 'genesis');
  const trace = path.join(root, 'trace');
  // 26 Dec 2026 (security pass): only names holding KEY, TOKEN, SECRET, PASSWORD, CREDENTIAL, DSN or DATABASE_URL
  // were redacted, so the value of a connection URL, a personal access token or a session cookie reached the
  // diagnostic. Each of these names holds one too; the session's own XDG_SESSION_ID is no secret.
  const secrets = {
    GENESIS_TEST_REDIS_URL: 'redis://user:example-redis@cache', GENESIS_TEST_MONGO_URI: 'mongodb://example-mongo',
    GENESIS_TEST_GH_PAT: 'example-pat', GENESIS_TEST_DB_PASS: 'example-pass', GENESIS_TEST_BASIC_AUTH: 'example-auth',
    GENESIS_TEST_COOKIE: 'example-cookie', GENESIS_TEST_PRIVATE: 'example-confidential', GENESIS_TEST_SESSION: 'example-session',
  };
  const envNames = ['PATH', 'GENESIS_TURN_CONTEXT_ENABLED', 'GENESIS_TEST_API_KEY', 'XDG_SESSION_ID', 'NODE_TLS_REJECT_UNAUTHORIZED',
    'DATABASE_URL', ...Object.keys(secrets)];
  const previous = Object.fromEntries(envNames.map(name => [name, process.env[name]]));
  t.after(async () => {
    for (const name of envNames) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
    await rm(root, { recursive: true, force: true });
  });
  process.env.PATH = root;
  process.env.GENESIS_TURN_CONTEXT_ENABLED = '0';
  const plugin = await GenesisProjectGuidance({ directory: root });
  const turn = (id = 'message-1') => ({ messages: [{
    info: { id, role: 'user', sessionID: 'session-1' }, parts: [{ type: 'text', text: 'Hello' }],
  }] });
  const transform = input => plugin['experimental.chat.messages.transform']({}, input);
  const skipped = turn();
  await transform(skipped); // No executable exists. Disabled means no subprocess.
  assert.equal(skipped.messages[0].parts.length, 1);
  delete process.env.GENESIS_TURN_CONTEXT_ENABLED;
  async function script(source) {
    await writeFile(executable, `#!${process.execPath}\n${source}\n`);
    await chmod(executable, 0o755);
  }
  await script(`require('node:fs').appendFileSync(${JSON.stringify(trace)}, 'called\\n');`);
  await Promise.all([transform(turn('empty')), transform(turn('empty'))]);
  await transform(turn('empty'));
  assert.equal(await readFile(trace, 'utf8'), 'called\n');
  await transform(turn('next'));
  assert.equal(await readFile(trace, 'utf8'), 'called\ncalled\n');
  await plugin.event({ event: { type: 'session.compacted', properties: { sessionID: 'session-1' } } });
  await transform(turn('next'));
  assert.equal(await readFile(trace, 'utf8'), 'called\ncalled\ncalled\n');

  process.env.GENESIS_TEST_API_KEY = 'example-private-key';
  Object.assign(process.env, secrets, { XDG_SESSION_ID: '2' });
  await script(`process.stderr.write('Resolver failed: ' + process.env.GENESIS_TEST_API_KEY + ' '
    + ${JSON.stringify(Object.keys(secrets))}.map((name) => process.env[name]).join(' ') + ' session 2 ' + 'x'.repeat(2000)); process.exit(7);`);
  let diagnostic;
  await assert.rejects(transform(turn('failure')), error => {
    diagnostic = JSON.parse(error.message.slice('GENESIS_HOOK_FAILURE '.length));
    assert.equal(diagnostic.scope, 'turn');
    assert.equal(diagnostic.outcome, 'failed');
    assert.equal(diagnostic.code, 7);
    assert.equal(diagnostic.signal, null);
    assert.equal(diagnostic.timeoutMs, 5000);
    assert.ok(diagnostic.elapsedMs >= 0);
    assert.ok(diagnostic.stderr.length <= 1500);
    assert.match(diagnostic.stderr, /Resolver failed: \[redacted\]/u);
    assert.doesNotMatch(error.message, /example-private-key/u);
    assert.ok(diagnostic.stderr.startsWith(`Resolver failed: ${Array(9).fill('[redacted]').join(' ')} session 2 x`), diagnostic.stderr);
    return true;
  });
  // 26 Dec 2026 (review): values were replaced one after another in environment order, so the 0 of
  // NODE_TLS_REJECT_UNAUTHORIZED (its name holds AUTH) went first: every 0 in the text became [redacted], the
  // connection URL no longer matched and its password reached the diagnostic.
  delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  delete process.env.DATABASE_URL;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  process.env.DATABASE_URL = 'postgres://u:secretpw@db:5430/x';
  await script("process.stderr.write('Connecting to ' + process.env.DATABASE_URL + ' failed after 0 retries'); process.exit(3);");
  await assert.rejects(transform(turn('url-failure')), error => {
    diagnostic = JSON.parse(error.message.slice('GENESIS_HOOK_FAILURE '.length));
    assert.doesNotMatch(error.message, /secretpw/u);
    assert.equal(diagnostic.stderr, 'Connecting to [redacted] failed after 0 retries');
    return true;
  });
  await script("process.stdout.write('Recovered context');");
  const retried = turn('failure');
  await transform(retried);
  assert.equal(retried.messages[0].parts[1].text, 'Recovered context');

  // The deadline is five seconds, as the failure above reports; a shorter one proves the same handling without the wait.
  await script('setInterval(() => {}, 1000);');
  const bounded = await GenesisProjectGuidance({ directory: root, hookTimeoutMs: 300 });
  await assert.rejects(bounded['experimental.chat.messages.transform']({}, turn('timeout')), error => {
    diagnostic = JSON.parse(error.message.slice('GENESIS_HOOK_FAILURE '.length));
    assert.equal(diagnostic.outcome, 'timeout');
    assert.equal(diagnostic.signal, 'SIGTERM');
    assert.equal(diagnostic.timeoutMs, 300);
    assert.ok(diagnostic.elapsedMs >= 300);
    return true;
  });
  // 24 Dec 2026 (review): a hook that handles SIGTERM and exits 0 at the deadline read as an empty answer, since
  // execFile stops reading its output when it kills it; under load the session guide then silently went missing.
  await script("process.on('SIGTERM', () => process.exit(0)); setInterval(() => {}, 1000);");
  await assert.rejects(bounded['experimental.chat.messages.transform']({}, turn('graceful-timeout')), error => {
    diagnostic = JSON.parse(error.message.slice('GENESIS_HOOK_FAILURE '.length));
    assert.equal(diagnostic.outcome, 'timeout');
    return true;
  });
  await rm(executable);
  await assert.rejects(transform(turn('missing')), error => {
    diagnostic = JSON.parse(error.message.slice('GENESIS_HOOK_FAILURE '.length));
    assert.equal(diagnostic.outcome, 'unavailable');
    assert.equal(diagnostic.code, 'ENOENT');
    return true;
  });
});

test('host-disabled turn hooks do not invoke the host resolver through the CLI', async (t) => {
  const root = await testProject(t, { stack: [] });
  const result = await runCli(root, ['hook', 'turn'], {
    environment: {
      GENESIS_TURN_CONTEXT_ENABLED: '0',
      GENESIS_HOST_CONTEXT_RESOLVER: '/does-not-exist',
    },
    input: JSON.stringify({ session_id: 'hosted-session' }),
  });
  assert.equal(result.code, 0);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '');
});

test('hosts refresh the generated OpenCode adapter without migrating authored project files', async (t) => {
  const { inspectOpenCodePlugin, syncOpenCodePlugin } = await import('../src/index.js');
  const root = await testProject(t, { stack: [] });
  const location = path.join(root, '.opencode/plugins/genesis-project-guidance.js');
  assert.deepEqual(await inspectOpenCodePlugin({ projectRoot: root }), { status: 'missing' });
  await mkdir(path.dirname(location), { recursive: true });
  const blueprint = await readFile(path.join(root, 'genesis/blueprint.md'), 'utf8');
  await writeFile(location, '// Outdated generated adapter\n');
  assert.deepEqual(await inspectOpenCodePlugin({ projectRoot: root }), { status: 'outdated' });
  const custom = path.join(root, '.opencode/plugins/custom.js');
  await writeFile(custom, '// Authored plugin\n');
  const result = await syncOpenCodePlugin({ projectRoot: root });
  assert.deepEqual(result, { status: 'updated', changedFiles: ['.opencode/plugins/genesis-project-guidance.js'] });
  assert.equal(await readFile(location, 'utf8'), await readFile(path.join(packageRoot, 'plugins/opencode/project-guidance.js'), 'utf8'));
  assert.deepEqual(await syncOpenCodePlugin({ projectRoot: root }), { status: 'unchanged', changedFiles: [] });
  assert.deepEqual(await inspectOpenCodePlugin({ projectRoot: root }), { status: 'current' });
  assert.equal(await readFile(custom, 'utf8'), '// Authored plugin\n');
  assert.equal(await readFile(path.join(root, 'genesis/blueprint.md'), 'utf8'), blueprint);
});

// 24 Dec 2026: the turn hook, which runs on every turn, asked Git for the project and read its format, and warned on
// every turn about an outdated project, though with no host resolver its output is always empty.
test('the turn hook with no host resolver starts no process and reads no project', async (t) => {
  const root = await testProject(t, { stack: [], projectFormatVersion: 2 });
  const calls = [];
  const previous = setProcessStarter(hostStarter(calls));
  let result;
  try {
    result = await runCli(root, ['hook', 'turn'], { environment: { GENESIS_HOST_CONTEXT_RESOLVER: undefined } });
  } finally {
    setProcessStarter(previous);
  }
  assert.deepEqual(result, { code: 0, stdout: '', stderr: '' });
  assert.deepEqual(calls.map(({ command, args }) => [command, ...args].join(' ')), []);
});

// 24 Dec 2026: with Genesis a dependency of the project and no genesis command on PATH, Claude and Codex ran the
// project's own Genesis and OpenCode reported its guidance unavailable on every chat.
test('OpenCode runs the project\'s own Genesis when no genesis command is on PATH', { skip: process.platform === 'win32' && 'PATH holds symbolic links to node and git' }, async (t) => {
  // Only node and git on PATH.
  const { root, bin } = await projectWithOwnGenesis(t, ['git']);
  const previous = process.env.PATH;
  t.after(() => { process.env.PATH = previous; });
  process.env.PATH = bin;
  const plugin = await GenesisProjectGuidance({ directory: root });
  const output = { system: [] };
  await plugin['experimental.chat.system.transform']({ sessionID: 'session-1' }, output);
  assert.equal(output.system.length, 1);
  assert.match(output.system[0], /This is a Genesis-enriched project/u);
  // A call with nowhere to put the guide adds nothing and fails nothing.
  await plugin['experimental.chat.system.transform']({ sessionID: 'session-1' });
});

test('OpenCode forwards verified native parent ids for host command trust while retaining the child identity', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-child-context-'));
  const previous = process.env.PATH;
  t.after(async () => { process.env.PATH = previous; await rm(root, { recursive: true, force: true }); });
  const executable = path.join(root, 'genesis');
  await writeFile(executable, `#!${process.execPath}\nprocess.stdout.write(process.env.GENESIS_HOST_CONTEXT_INPUT);\n`);
  await chmod(executable, 0o755);
  process.env.PATH = root;
  const parents = { grandchild: 'child', child: 'parent' };
  const plugin = await GenesisProjectGuidance({ directory: root, client: { session: {
    async get({ path: { id } }) { return { data: { parentID: parents[id] } }; },
  } } });
  const output = { system: [] };
  await plugin['experimental.chat.system.transform']({ sessionID: 'grandchild' }, output);
  assert.deepEqual(JSON.parse(output.system[0]), { sessionId: 'grandchild', parentSessionIds: ['child', 'parent'] });
});

// 24 Dec 2026 (test pass): no test gave the plugin a session ancestry that loops or that the client cannot read, or
// ended a session, so the loop guard, the refusal and the deleted session's cache could go without a failing test.
test('OpenCode stops at a looping ancestry, refuses one it cannot read without caching it, and forgets a deleted session', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-ancestry-'));
  const previous = process.env.PATH;
  t.after(async () => { process.env.PATH = previous; await rm(root, { recursive: true, force: true }); });
  const trace = path.join(root, 'trace');
  await writeFile(path.join(root, 'genesis'), `#!${process.execPath}
require('node:fs').appendFileSync(${JSON.stringify(trace)}, 'x');
process.stdout.write(JSON.stringify({ ...JSON.parse(process.env.GENESIS_HOST_CONTEXT_INPUT), call: require('node:fs').readFileSync(${JSON.stringify(trace)}, 'utf8').length }));
`);
  await chmod(path.join(root, 'genesis'), 0o755);
  process.env.PATH = root;
  const parents = { self: 'self', child: 'parent', parent: 'grandparent', grandparent: 'parent' };
  let readable = false;
  const plugin = await GenesisProjectGuidance({ directory: root, client: { session: {
    async get({ path: { id } }) { return id === 'unreadable' && !readable ? { error: { status: 500 } } : { data: { parentID: parents[id] } }; },
  } } });
  const render = async (sessionID) => {
    const output = { system: [] };
    await plugin['experimental.chat.system.transform']({ sessionID }, output);
    return JSON.parse(output.system[0]);
  };
  // Each step is a subtest, so a break of one fails that step and the rest still run.
  await t.test('a session that is its own parent has no parents', async () => {
    assert.deepEqual((await render('self')).parentSessionIds, []);
  });
  await t.test('an ancestry that loops stops at the first parent seen again', async () => {
    assert.deepEqual((await render('child')).parentSessionIds, ['parent', 'grandparent']);
  });
  await t.test('an ancestry the client cannot read is refused', async () => {
    await assert.rejects(render('unreadable'), /^Error: Genesis could not read the native session ancestry\.$/u);
  });
  await t.test('a refused session is read again on its next turn', async () => {
    readable = true;
    assert.deepEqual((await render('unreadable')).parentSessionIds, []);
  });
  await t.test('a session renders once until it is deleted', async () => {
    const { call } = await render('child');
    assert.equal((await render('child')).call, call);
    await plugin.event({ event: { type: 'session.deleted', properties: { info: { id: 'child' } } } });
    assert.equal((await render('child')).call, (await readFile(trace, 'utf8')).length);
    assert.notEqual((await readFile(trace, 'utf8')).length, call);
  });
});

test('agent integration refresh installs missing adapters and is read-only until synchronized', async (t) => {
  const root = await testProject(t);
  await rm(path.join(root, '.claude/skills'), { recursive: true, force: true });
  const before = await inspectAgentIntegrations({ projectRoot: root });
  assert.equal(before.status, 'missing');
  assert.deepEqual(Object.keys(before.integrations), ['codex', 'claude', 'opencode']);
  await assert.rejects(readFile(path.join(root, '.claude/settings.json')), { code: 'ENOENT' });
  const first = await syncAgentIntegrations({ projectRoot: root });
  assert.equal(first.status, 'updated');
  assert.deepEqual(first.changedFiles, ['.claude/settings.json', '.claude/skills/genesis-data-pass', '.claude/skills/genesis-deslop', '.claude/skills/genesis-identity-pass', '.claude/skills/genesis-master-pass', '.claude/skills/genesis-program', '.claude/skills/genesis-project', '.claude/skills/genesis-quality-pass', '.claude/skills/genesis-review', '.claude/skills/genesis-security-pass', '.claude/skills/genesis-speed-pass', '.claude/skills/genesis-test-pass', '.claude/skills/genesis-ui-masterclass-pass', '.claude/skills/genesis-ui-pass', '.claude/skills/genesis-ux-pass', '.codex/hooks.json', '.opencode/plugins/genesis-project-guidance.js']);
  assert.equal((await inspectAgentIntegrations({ projectRoot: root })).status, 'current');
  assert.deepEqual(await syncAgentIntegrations({ projectRoot: root }), { status: 'unchanged', changedFiles: [] });
  await rm(path.join(root, '.claude/settings.json'));
  assert.equal((await inspectAgentIntegrations({ projectRoot: root })).integrations.claude.status, 'missing');
  assert.deepEqual((await syncAgentIntegrations({ projectRoot: root })).changedFiles, ['.claude/settings.json']);
  // An adapter's warning reaches the caller of the sync: a user-owned Claude skill is kept, and the sync says so.
  await rm(path.join(root, '.claude/skills/genesis-program'));
  await mkdir(path.join(root, '.claude/skills/genesis-program'));
  await writeFile(path.join(root, '.claude/skills/genesis-program/SKILL.md'), 'User-owned Claude skill.');
  const kept = await syncAgentIntegrations({ projectRoot: root });
  assert.deepEqual([kept.status, kept.warnings?.map(({ code }) => code)], ['unchanged', ['CLAUDE_SKILL_OVERRIDE']]);
});

test('Claude skill links follow canonical edits and preserve native customizations', async (t) => {
  const root = await testProject(t, { stack: [] });
  await initialize({ projectRoot: root });
  const canonical = path.join(root, '.agents/skills/genesis-project/SKILL.md');
  await writeFile(canonical, `${await readFile(canonical, 'utf8')}\nProject-specific rule.\n`);
  assert.match(await readFile(path.join(root, '.claude/skills/genesis-project/SKILL.md'), 'utf8'), /Project-specific rule/u);
  const override = path.join(root, '.claude/skills/genesis-program');
  await rm(override);
  await mkdir(override);
  await writeFile(path.join(override, 'SKILL.md'), 'User-owned Claude skill.');
  await rm(path.join(root, '.agents/skills/genesis-deslop'), { recursive: true });
  const result = await installClaudeHooks({ projectRoot: root });
  assert.deepEqual(result.changedFiles, ['.claude/skills/genesis-deslop']);
  assert.equal(result.warnings[0].code, 'CLAUDE_SKILL_OVERRIDE');
  assert.equal(await readFile(path.join(override, 'SKILL.md'), 'utf8'), 'User-owned Claude skill.');
  assert.equal((await inspectClaudeHooks({ projectRoot: root })).status, 'current');
});

test('one unchanged project supports standalone and externally owned native conversations', async (t) => {
  const root = await testProject(t);
  await initialize({ projectRoot: root });
  const executable = path.join(root, 'delivery-owner.mjs');
  await writeFile(executable, `#!${process.execPath}
let input = ''; for await (const chunk of process.stdin) input += chunk;
const request = JSON.parse(input);
if (request.providerSessionId === 'failed') throw new Error('Declared owner unavailable');
const result = request.providerSessionId === 'managed' || request.parentSessionIds?.includes('managed')
  ? { kind: 'delivery', text: 'Current complete application instructions' }
  : request.providerSessionId === 'native' ? { kind: 'delivery', text: '' } : { kind: 'unclaimed' };
process.stdout.write(JSON.stringify(result));
`, { mode: 0o700 });
  const environment = { GENESIS_HOST_CONTEXT_RESOLVER: executable };
  const hooks = await readFile(path.join(root, '.codex/hooks.json'), 'utf8');
  for (const [input, expected] of [
    [{ session_id: 'standalone' }, /This is a Genesis-enriched project/u],
    [{ session_id: 'managed' }, /^Current complete application instructions\n$/u],
    [{ sessionId: 'child', parentSessionIds: ['managed'] }, /^Current complete application instructions\n$/u],
    [{ session_id: 'native' }, /^$/u],
  ]) {
    const result = await runCli(root, ['hook', 'session'], { environment, input: JSON.stringify(input) });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, expected);
  }
  const failed = await runCli(root, ['hook', 'session'], { environment, input: '{"session_id":"failed"}' });
  assert.notEqual(failed.code, 0);
  assert.equal(failed.stdout, '');
  assert.match(failed.stderr, /host context resolver failed/u);
  assert.equal(await readFile(path.join(root, '.codex/hooks.json'), 'utf8'), hooks);
});

test('complete host delivery precedes project inspection and resolves ownership once', async (t) => {
  const root = await testProject(t);
  await initialize({ projectRoot: root });
  await writeFile(path.join(root, 'genesis/version'), 'invalid-format');
  const bin = path.join(root, 'bin');
  await mkdir(bin);
  await writeFile(path.join(bin, 'git'), `#!${process.execPath}
process.stderr.write('Unexpected Git inspection'); process.exit(77);
`, { mode: 0o700 });
  const calls = path.join(root, 'resolver-calls');
  const resolver = path.join(root, 'owner.mjs');
  await writeFile(resolver, `#!${process.execPath}
import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(calls)}, 'called\\n');
let input = ''; for await (const chunk of process.stdin) input += chunk;
const { providerSessionId } = JSON.parse(input);
process.stdout.write(JSON.stringify(providerSessionId === 'unclaimed' ? { kind: 'unclaimed' }
  : providerSessionId === 'contribution' ? { kind: 'contribution', text: 'host addition' }
  : { kind: 'delivery', text: providerSessionId === 'empty' ? '' : 'Complete guide' }));
`, { mode: 0o700 });
  const environment = { PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    GENESIS_HOST_CONTEXT_RESOLVER: resolver };
  let count = 0;
  for (const [id, args, expected] of [
    ['owned', [], 'Complete guide\n'],
    ['empty', [], ''],
    ['owned', ['--claude-part', '1'], 'Genesis session guidance, part 1 of 1 (read in numeric order):\nComplete guide'],
    ['owned', ['--claude-part', '2'], ''],
  ]) {
    const result = await runCli(root, ['hook', 'session', ...args], {
      environment, input: JSON.stringify({ session_id: id }),
    });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, expected);
    assert.equal(result.stderr, '');
    assert.equal(await readFile(calls, 'utf8'), 'called\n'.repeat(++count));
  }
  for (const id of ['unclaimed', 'contribution']) {
    const result = await runCli(root, ['hook', 'session'], {
      environment, input: JSON.stringify({ session_id: id }),
    });
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /GIT_EXEC_FAILED: git failed: git exited with status 77/u);
    assert.equal(await readFile(calls, 'utf8'), 'called\n'.repeat(++count));
    const format = await runCli(root, ['hook', 'session'], {
      environment: { GENESIS_HOST_CONTEXT_RESOLVER: resolver }, input: JSON.stringify({ session_id: id }),
    });
    assert.equal(format.code, 0, format.stderr);
    assert.match(format.stderr, /WARNING: genesis\/version must contain exactly one non-negative integer/u);
    assert.equal(await readFile(calls, 'utf8'), 'called\n'.repeat(++count));
  }
});

test('host hand-off rejects malformed responses and delivery outside session scope', async (t) => {
  const root = await testProject(t);
  const resolver = path.join(root, 'invalid-owner');
  const environment = { GENESIS_HOST_CONTEXT_RESOLVER: resolver };
  for (const [response, scope] of [
    ['plain text', 'session'], ['{}', 'session'], ['{"kind":"unclaimed","text":"unexpected"}', 'session'],
    ['{"kind":"delivery","text":"owned"}', 'turn'], ['{"kind":"delivery","text":null}', 'session']
  ]) {
    await writeFile(resolver, `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(response)});\n`, { mode: 0o700 });
    const result = await runCli(root, ['hook', scope], { environment, input: '{"session_id":"managed"}' });
    assert.notEqual(result.code, 0);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /delivery result/u);
  }
});

// The resolver's JSON answer escapes the contribution, so its size limit follows the session bound: a contribution
// within that bound arrives whole, and a larger one is cut at a line like any other, never failing the render.
test('a resolver contribution up to the session bound arrives whole, and a larger one is cut', async (t) => {
  const root = await testProject(t);
  const textFile = path.join(root, 'host-text');
  const resolver = path.join(root, 'sized-owner.mjs');
  await writeFile(resolver, `#!${process.execPath}
import { readFileSync } from 'node:fs';
for await (const chunk of process.stdin) void chunk;
process.stdout.write(JSON.stringify({ kind: 'contribution', text: readFileSync(${JSON.stringify(textFile)}, 'utf8') }));
`, { mode: 0o700 });
  const environment = { GENESIS_HOST_CONTEXT_RESOLVER: resolver };
  const lines = (count) => Array.from({ length: count }, (_, index) => `Rule ${index}: "quoted"\tand\\escaped.`).join('\n');
  for (const text of ['x'.repeat(64 * 1024), lines(2000)]) {
    assert.ok(Buffer.byteLength(text, 'utf8') <= 64 * 1024);
    await writeFile(textFile, text);
    const result = await runCli(root, ['hook', 'session'], { environment, input: '{"session_id":"sized"}' });
    assert.equal(result.code, 0, result.stderr);
    assert.ok(result.stdout.endsWith(`HOST CONTEXT\n\n${text}\n`));
    assert.doesNotMatch(result.stderr, /HOST_CONTEXT_TRUNCATED/u);
  }
  await writeFile(textFile, lines(4000));
  const cut = await runCli(root, ['hook', 'session'], { environment, input: '{"session_id":"sized"}' });
  assert.equal(cut.code, 0, cut.stderr);
  assert.match(cut.stdout, /Rule 0: "quoted"/u);
  assert.match(cut.stdout, /\[The host's guidance ends here: Genesis left out its last \d+ of \d+ bytes, over the 65536 a session takes\.\]\n$/u);
  assert.match(cut.stderr, /WARNING: HOST_CONTEXT_TRUNCATED/u);
});

test('a hook command runs the project\'s own Genesis through node when no genesis command is on PATH', { skip: process.platform === 'win32' && 'PATH holds symbolic links to sh, node and git, and the hook runs through sh' }, async (t) => {
  // Only sh, node and git on PATH: `command -v genesis` fails and the hook takes its node branch.
  const { root, bin } = await projectWithOwnGenesis(t, ['sh', 'git']);
  const result = await new Promise((resolve) => {
    const child = spawn('sh', ['-c', genesisHookCommand('session', { claudePart: '1' })], {
      cwd: root,
      env: { PATH: bin, ...OWN_GIT_ENVIRONMENT },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(JSON.stringify({ session_id: 'no-command' }));
  });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Genesis session guidance, part 1 of \d+ \(read in numeric order\):\nThis is a Genesis-enriched project/u);
});
