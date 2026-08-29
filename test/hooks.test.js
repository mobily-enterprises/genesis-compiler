import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFile, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { initialize } from '../src/index.js';
import {
  authorizeCodexTurn,
  codexAdoptionRecommendation,
  codexSessionContext,
  completeCodexTurn,
  discardCodexTurn,
  recordCodexTurn,
} from '../src/index/codex-hooks.js';
import { testProject } from './helpers.js';

const exec = promisify(execFile);
const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const cli = fileURLToPath(new URL('../bin/genesis.js', import.meta.url));

function hookInput(root, overrides = {}) {
  return {
    cwd: root,
    session_id: '019f-test-session',
    turn_id: '019f-test-turn',
    ...overrides,
  };
}

function runHookCli(root, action, input) {
  const result = spawnSync(process.execPath, [cli, 'hook', action], {
    cwd: root,
    encoding: 'utf8',
    input: JSON.stringify(input),
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function authorizeHookCli(root, input) {
  const result = spawnSync(process.execPath, [cli, 'hook', 'authorize'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, CODEX_SESSION_ID: input.session_id },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'authorize: authorized\n');
}

async function recordAuthorizedTurn(input) {
  await recordCodexTurn({ input });
  assert.equal((await authorizeCodexTurn({
    projectRoot: input.cwd,
    sessionId: input.session_id,
  })).status, 'authorized');
}

async function commitStaged(root, message = 'Test commit') {
  await exec('git', [
    '-c', 'user.name=Genesis Tests',
    '-c', 'user.email=genesis-tests@example.com',
    'commit', '--quiet', '-m', message,
  ], { cwd: root });
}

async function commitAll(root, message = 'Test commit') {
  await exec('git', ['add', '-A'], { cwd: root });
  await commitStaged(root, message);
}

async function addPostChangeCustomization(root, component, instruction) {
  await mkdir(path.join(root, 'genesis/stack'), { recursive: true });
  await writeFile(path.join(root, `genesis/stack/${component}.md`), `# Stack customization: ${component}

## Add

### Post-change

- ${instruction}
`);
}

test('init installs an empty Stack and merges bounded Codex hooks', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-init-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await exec('git', ['init', '--quiet'], { cwd: root });
  await mkdir(path.join(root, '.codex'), { recursive: true });
  await writeFile(path.join(root, '.codex/hooks.json'), JSON.stringify({
    hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'existing-context' }] }] },
  }));

  const first = await initialize({ projectRoot: root });
  const second = await initialize({ projectRoot: root });
  const hooks = JSON.parse(await readFile(path.join(root, '.codex/hooks.json'), 'utf8'));

  assert.equal(first.status, 'updated');
  assert.equal(second.status, 'unchanged');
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
  assert.equal(hooks.hooks.SessionStart[0].hooks[0].command, 'existing-context');
  assert.deepEqual(Object.keys(hooks.hooks).sort(), ['SessionEnd', 'SessionStart', 'Stop', 'UserPromptSubmit']);
  for (const command of ['genesis hook session', 'genesis hook begin', 'genesis hook stop', 'genesis hook end']) {
    assert.equal(JSON.stringify(hooks).includes(command), true);
  }

  const sessionCommand = hooks.hooks.SessionStart
    .flatMap((group) => group.hooks)
    .find(({ command }) => command.includes('genesis hook session')).command;
  assert.doesNotMatch(sessionCommand, /genesis\.js/u);
  if (process.platform !== 'win32') {
    const fallback = sessionCommand.match(/; else (.+); fi$/u)?.[1];
    assert.ok(fallback);
    const { stdout } = await exec('/bin/sh', ['-c', fallback], { cwd: packageRoot });
    assert.match(stdout, /This is a Genesis-enriched project/u);
  }
});

test('session hook gives short operating guidance without expanding the Program', async (t) => {
  const root = await testProject(t, { stack: [] });
  const result = await codexSessionContext({ projectRoot: root });
  assert.match(result.output, /npm exec --no -- genesis <arguments>/u);
  assert.match(result.output, /project-pinned version/u);
  assert.match(result.output, /only when that executable is already available on `PATH`/u);
  assert.match(result.output, /Genesis `context <path\.\.\.>` operation/u);
  assert.match(result.output, /Genesis `index <name-or-path>` operation/u);
  assert.doesNotMatch(result.output, /run `genesis (?:context|index|hook authorize)/u);
  assert.match(result.output, /Engineering profile: focused\.v1/u);
  assert.match(result.output, /smallest targeted change/u);
  assert.match(result.output, /ask the user to approve or clarify/u);
  assert.match(result.output, /Selected Stack components: none/u);
  assert.match(result.output, /Genesis `hook authorize` operation/u);
  assert.match(result.output, /silently run/u);
  assert.match(result.output, /internal Genesis bookkeeping, not a request for user permission/u);
  assert.match(result.output, /do not ask the user, announce successful authorization/u);
  assert.match(result.output, /Mention it only if the command fails/u);
  assert.match(result.output, /Authorization is turn-scoped/u);
  assert.match(result.output, /not again within the same active turn after it succeeds/u);
  assert.match(result.output, /Never authorize answer, explanation, review, diagnosis-only, reconciliation, or Deslop turns/u);
  assert.match(result.output, /Stop hook owns optional Stack Post-change work/u);
  assert.doesNotMatch(result.output, /final-summary/u);
  assert.doesNotMatch(result.output, /Public contract/u);
});

test('global discovery strongly recommends adoption only for existing uninitialized projects', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-discovery-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await exec('git', ['init', '--quiet'], { cwd: root });
  assert.equal((await codexAdoptionRecommendation({ projectRoot: root })).output, '');

  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 1;\n');
  const recommendation = await codexAdoptionRecommendation({ projectRoot: root });
  assert.match(recommendation.output, /strongly recommend preparing this existing project for guided editing/u);
  assert.match(recommendation.output, /Do not require the user to know Genesis terminology/u);
  assert.match(recommendation.output, /Genesis `adopt` operation yourself/u);
  assert.match(recommendation.output, /Do not run it without the user's approval/u);

  const cliOutput = runHookCli(root, 'discover');
  assert.match(cliOutput, /IMPORTANT GENESIS RECOMMENDATION/u);
  await initialize({ projectRoot: root });
  assert.equal((await codexAdoptionRecommendation({ projectRoot: root })).output, '');
});

test('hook CLI emits the Codex Stop JSON shape without a result wrapper', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  const input = hookInput(root, { turn_id: 'turn-cli' });
  assert.equal(runHookCli(root, 'begin', input), '');
  authorizeHookCli(root, input);
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 2;\n');

  const reconciliation = JSON.parse(runHookCli(root, 'stop', input));
  const deslop = JSON.parse(runHookCli(root, 'stop', { ...input, stop_hook_active: true }));
  const finished = JSON.parse(runHookCli(root, 'stop', { ...input, stop_hook_active: true }));

  assert.equal(reconciliation.decision, 'block');
  assert.match(reconciliation.reason, /automatic Genesis explanation turn/u);
  assert.match(reconciliation.reason, /ENGINEERING APPROACH/u);
  assert.match(reconciliation.reason, /src\/value\.js/u);
  assert.equal(deslop.decision, 'block');
  assert.match(deslop.reason, /final automatic Genesis Deslop turn/u);
  assert.match(deslop.reason, /smallest targeted change/u);
  assert.match(deslop.reason, /final user-facing answer for the original/u);
  assert.deepEqual(finished, {});
});

test('Stop schedules reconciliation and a terminal user-facing Deslop turn', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  const input = hookInput(root);
  await recordAuthorizedTurn(input);
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 2;\n');

  const reconciliation = await completeCodexTurn({ input: { ...input, stop_hook_active: false } });
  const deslop = await completeCodexTurn({ input: { ...input, stop_hook_active: true } });

  assert.equal(reconciliation.decision, 'block');
  assert.match(reconciliation.reason, /automatic Genesis explanation turn/u);
  assert.match(reconciliation.reason, /actual Git diff or\s+history/u);
  assert.match(reconciliation.reason, /src\/value\.js/u);
  assert.match(reconciliation.reason, /\.agents\/skills\/genesis-program\/SKILL\.md/u);
  assert.doesNotMatch(reconciliation.reason, /junior programmer/u);
  assert.equal(deslop.decision, 'block');
  assert.match(deslop.reason, /final automatic Genesis Deslop turn/u);
  assert.match(deslop.reason, /src\/value\.js/u);
  assert.match(deslop.reason, /\.agents\/skills\/genesis-deslop\/SKILL\.md/u);
  assert.match(deslop.reason, /location boundary, not permission to\s+implement other behavior/u);
  assert.match(deslop.reason, /may not complete, correct, or extend behavior/u);
  assert.match(deslop.reason, /even when it is inside a\s+changed path/u);
  assert.match(deslop.reason, /PROGRAM CITATION MAINTENANCE/u);
  assert.match(deslop.reason, /final user-facing answer for the original/u);
  assert.match(deslop.reason, /important implemented behavior/u);
  assert.match(deslop.reason, /do not mention automatic phases, hooks/u);
  assert.doesNotMatch(deslop.reason, /SELECTED STACK CLEANUP GUIDANCE/u);

  await writeFile(path.join(root, 'src/after-deslop.js'), 'export const ignored = true;\n');
  assert.deepEqual(
    await completeCodexTurn({ input: { ...input, stop_hook_active: true } }),
    {},
    'the Deslop phase is terminal after its user-facing response',
  );
});

test('automatic phases keep the completed implementation scope when unrelated work appears later', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  const input = hookInput(root, { turn_id: 'turn-frozen-scope' });
  await recordAuthorizedTurn(input);
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 2;\n');

  const reconciliation = await completeCodexTurn({ input });
  await writeFile(path.join(root, 'src/unrelated.js'), 'export const unrelated = true;\n');
  const deslop = await completeCodexTurn({ input: { ...input, stop_hook_active: true } });

  assert.match(reconciliation.reason, /src\/value\.js/u);
  assert.match(deslop.reason, /src\/value\.js/u);
  assert.doesNotMatch(deslop.reason, /src\/unrelated\.js/u);
});

test('Deslop excludes and reports an implementation path that changes after scope is frozen', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: {
      'src/stable.js': 'export const stable = 1;\n',
      'src/value.js': 'export const value = 1;\n',
    },
  });
  const input = hookInput(root, { turn_id: 'turn-drifted-scope' });
  await recordAuthorizedTurn(input);
  await writeFile(path.join(root, 'src/stable.js'), 'export const stable = 2;\n');
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 2;\n');

  await completeCodexTurn({ input });
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 3;\n');
  const deslop = await completeCodexTurn({ input: { ...input, stop_hook_active: true } });
  const [cleanupScope, excludedScope] = deslop.reason.split('### Concurrent changes excluded from cleanup');

  assert.match(cleanupScope, /src\/stable\.js/u);
  assert.doesNotMatch(cleanupScope, /src\/value\.js/u);
  assert.match(excludedScope, /Report them, but do not edit them/u);
  assert.match(excludedScope, /src\/value\.js/u);
});

test('Stop ignores project changes from a turn without implementation authorization', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  const input = hookInput(root, { turn_id: 'turn-not-authorized' });
  await recordCodexTurn({ input });
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 2;\n');

  assert.deepEqual(await completeCodexTurn({ input }), {});
  await assert.rejects(() => authorizeCodexTurn({
    projectRoot: root,
    sessionId: input.session_id,
  }), { code: 'CODEX_HOOK_TURN_UNAVAILABLE' });
});

test('implementation authorization is current-session scoped and idempotent', async (t) => {
  const root = await testProject(t, { stack: [] });
  const input = hookInput(root, { turn_id: 'turn-authorized' });
  await recordCodexTurn({ input });

  await assert.rejects(() => authorizeCodexTurn({
    projectRoot: root,
    sessionId: 'another-session',
  }), { code: 'CODEX_HOOK_TURN_UNAVAILABLE' });
  assert.equal((await authorizeCodexTurn({
    projectRoot: root,
    sessionId: input.session_id,
  })).status, 'authorized');
  assert.equal((await authorizeCodexTurn({
    projectRoot: root,
    sessionId: input.session_id,
  })).status, 'unchanged');
});

test('same-turn user follow-ups preserve implementation authorization and the original snapshot', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  const input = hookInput(root, { turn_id: 'turn-with-follow-up' });
  await recordAuthorizedTurn(input);
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 2;\n');

  assert.equal((await recordCodexTurn({ input })).status, 'preserved');
  const reconciliation = await completeCodexTurn({ input });

  assert.equal(reconciliation.decision, 'block');
  assert.match(reconciliation.reason, /src\/value\.js/u);
});

test('implementation authorization does not carry into a later question turn', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  const implementation = hookInput(root, { turn_id: 'turn-implementation' });
  await recordAuthorizedTurn(implementation);
  const question = { ...implementation, turn_id: 'turn-question' };
  assert.equal((await recordCodexTurn({ input: question })).status, 'recorded');
  await writeFile(path.join(root, 'src/value.js'), 'export const externalValue = 2;\n');

  assert.deepEqual(await completeCodexTurn({ input: question }), {});
  assert.equal((await authorizeCodexTurn({
    projectRoot: root,
    sessionId: question.session_id,
  })).status, 'authorized');
  await discardCodexTurn({ input: question });
});

test('question turns defer rather than erase cleanup for interrupted implementation', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  const interrupted = hookInput(root, { turn_id: 'turn-interrupted' });
  await recordAuthorizedTurn(interrupted);
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 2;\n');

  const question = { ...interrupted, turn_id: 'turn-question' };
  assert.equal((await recordCodexTurn({ input: question })).status, 'recorded');
  assert.deepEqual(await completeCodexTurn({ input: question }), {});

  const resumed = { ...interrupted, turn_id: 'turn-resumed' };
  assert.equal((await recordCodexTurn({ input: resumed })).status, 'recorded');
  assert.equal((await authorizeCodexTurn({
    projectRoot: root,
    sessionId: resumed.session_id,
  })).status, 'authorized');
  const reconciliation = await completeCodexTurn({ input: resumed });

  assert.equal(reconciliation.decision, 'block');
  assert.match(reconciliation.reason, /src\/value\.js/u);
  await writeFile(path.join(root, 'src/after-reconciliation.js'), 'export const external = true;\n');
  const deslop = await completeCodexTurn({ input: { ...resumed, stop_hook_active: true } });
  assert.doesNotMatch(deslop.reason, /src\/after-reconciliation\.js/u);
});

test('one authorized turn reconciles and Deslops every changed registered repository', async (t) => {
  const coordinatorRoot = await testProject(t, {
    stack: [],
    files: { 'src/online.js': 'export const online = 1;\n' },
  });
  const publicRoot = await testProject(t, {
    stack: [],
    files: { 'src/public.js': 'export const publicValue = 1;\n' },
  });
  const input = hookInput(coordinatorRoot, {
    session_id: `two-repositories-${path.basename(coordinatorRoot)}`,
    turn_id: 'turn-two-repositories',
  });
  assert.equal(runHookCli(coordinatorRoot, 'begin', input), '');
  authorizeHookCli(coordinatorRoot, input);
  authorizeHookCli(publicRoot, input);
  await writeFile(path.join(coordinatorRoot, 'src/online.js'), 'export const online = 2;\n');
  await writeFile(path.join(publicRoot, 'src/public.js'), 'export const publicValue = 2;\n');

  const reconciliation = JSON.parse(runHookCli(coordinatorRoot, 'stop', input));
  const deslop = JSON.parse(runHookCli(coordinatorRoot, 'stop', {
    ...input,
    stop_hook_active: true,
  }));

  for (const [root, changedPath] of [
    [coordinatorRoot, 'src/online.js'],
    [publicRoot, 'src/public.js'],
  ]) {
    assert.equal(reconciliation.reason.includes(`Repository: \`${root}\``), true);
    assert.equal(reconciliation.reason.includes(changedPath), true);
    assert.equal(deslop.reason.includes(`Repository: \`${root}\``), true);
    assert.equal(deslop.reason.includes(changedPath), true);
  }
  assert.match(deslop.reason, /Review and clean every\s+listed repository before responding/u);
  assert.deepEqual(JSON.parse(runHookCli(coordinatorRoot, 'stop', {
    ...input,
    stop_hook_active: true,
  })), {});
});

test('Stop composes one Post-change turn before reconciliation and carries its files forward', async (t) => {
  const root = await testProject(t, {
    stack: ['vue'],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  await addPostChangeCustomization(root, 'nodejs', 'Run the Node.js generated-client audit.');
  await addPostChangeCustomization(root, 'vue', 'Run the Vue generated-client audit.');
  const input = hookInput(root, { turn_id: 'turn-post-change' });
  await recordAuthorizedTurn(input);
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 2;\n');

  const postChange = await completeCodexTurn({ input });
  assert.equal(postChange.decision, 'block');
  assert.match(postChange.reason, /one automatic Stack Post-change turn/u);
  assert.match(postChange.reason, /COMPOSED STACK POST-CHANGE WORK/u);
  assert.match(postChange.reason, /ENGINEERING APPROACH/u);
  assert.match(postChange.reason, /SELECTED STACK GUIDANCE/u);
  assert.doesNotMatch(postChange.reason, /SELECTED STACK CLEANUP GUIDANCE/u);
  assert.equal(postChange.reason.match(/Run the Node\.js generated-client audit\./gu)?.length, 1);
  assert.equal(postChange.reason.match(/Run the Vue generated-client audit\./gu)?.length, 1);
  assert.ok(
    postChange.reason.indexOf('Run the Node.js generated-client audit.')
      < postChange.reason.indexOf('Run the Vue generated-client audit.'),
  );

  await writeFile(path.join(root, 'src/generated.js'), 'export const generated = true;\n');
  const reconciliation = await completeCodexTurn({ input: { ...input, stop_hook_active: true } });
  assert.match(reconciliation.reason, /automatic Genesis explanation turn/u);
  assert.match(reconciliation.reason, /src\/value\.js/u);
  assert.match(reconciliation.reason, /src\/generated\.js/u);

  await writeFile(path.join(root, 'src/after-post-change.js'), 'export const external = true;\n');
  const deslop = await completeCodexTurn({ input: { ...input, stop_hook_active: true } });
  assert.match(deslop.reason, /final automatic Genesis Deslop turn/u);
  assert.match(deslop.reason, /src\/value\.js/u);
  assert.match(deslop.reason, /src\/generated\.js/u);
  assert.doesNotMatch(deslop.reason, /src\/after-post-change\.js/u);
  assert.deepEqual(
    await completeCodexTurn({ input: { ...input, stop_hook_active: true } }),
    {},
  );
});

test('Post-change phase survives separate CLI processes and cannot recurse', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs'],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  await addPostChangeCustomization(root, 'nodejs', 'Run the persisted Post-change check.');
  const input = hookInput(root, { turn_id: 'turn-post-change-cli' });
  assert.equal(runHookCli(root, 'begin', input), '');
  authorizeHookCli(root, input);
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 2;\n');

  const postChange = JSON.parse(runHookCli(root, 'stop', input));
  const reconciliation = JSON.parse(runHookCli(root, 'stop', { ...input, stop_hook_active: true }));
  const deslop = JSON.parse(runHookCli(root, 'stop', { ...input, stop_hook_active: true }));
  const finished = JSON.parse(runHookCli(root, 'stop', { ...input, stop_hook_active: true }));

  assert.match(postChange.reason, /persisted Post-change check/u);
  assert.doesNotMatch(reconciliation.reason, /COMPOSED STACK POST-CHANGE WORK/u);
  assert.match(reconciliation.reason, /automatic Genesis explanation turn/u);
  assert.match(deslop.reason, /final automatic Genesis Deslop turn/u);
  assert.deepEqual(finished, {});
});

test('Post-change phase aborts on an ordinary Stop or SessionEnd', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs'],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  await addPostChangeCustomization(root, 'nodejs', 'Run the optional audit.');

  const interrupted = hookInput(root, { turn_id: 'turn-post-change-interrupted' });
  await recordAuthorizedTurn(interrupted);
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 2;\n');
  assert.match((await completeCodexTurn({ input: interrupted })).reason, /optional audit/u);
  assert.deepEqual(await completeCodexTurn({ input: interrupted }), {});
  assert.deepEqual(
    await completeCodexTurn({ input: { ...interrupted, stop_hook_active: true } }),
    {},
  );

  const ended = hookInput(root, { turn_id: 'turn-post-change-ended' });
  await recordAuthorizedTurn(ended);
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 3;\n');
  assert.match((await completeCodexTurn({ input: ended })).reason, /optional audit/u);
  await discardCodexTurn({ input: ended });
  assert.deepEqual(
    await completeCodexTurn({ input: { ...ended, stop_hook_active: true } }),
    {},
  );
});

test('Stop refreshes Cities after reconciliation and again after Deslop', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs'],
    files: { 'src/value.js': 'export function value() { return 1; }\n' },
  });
  const input = hookInput(root, { turn_id: 'turn-city-refresh' });
  await recordAuthorizedTurn(input);
  await writeFile(path.join(root, 'src/value.js'), 'export function value() { return 2; }\n');

  await completeCodexTurn({ input });
  await mkdir(path.join(root, 'genesis/program/value'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/value/read.md'), [
    '# Read the value',
    '',
    'Explains the public value operation.',
    '',
    '## Sources',
    '',
    '- `src/value.js`',
    '',
    '## Public contract',
    '',
    '`value()` returns the current value.',
    '',
  ].join('\n'));
  const deslop = await completeCodexTurn({ input: { ...input, stop_hook_active: true } });
  const reconciledMachine = JSON.parse(await readFile(path.join(root, '.genesis/machine-city.json'), 'utf8'));
  const reconciledProgram = JSON.parse(await readFile(path.join(root, '.genesis/program-city.json'), 'utf8'));

  assert.equal(deslop.decision, 'block');
  assert.deepEqual(reconciledMachine.functions.map(({ name }) => name), ['value']);
  assert.deepEqual(reconciledProgram.buildings.map(({ name }) => name), ['read']);

  await writeFile(path.join(root, 'src/value.js'), [
    'export function value() { return normalize(2); }',
    'function normalize(input) { return input; }',
    '',
  ].join('\n'));
  assert.deepEqual(
    await completeCodexTurn({ input: { ...input, stop_hook_active: true } }),
    {},
  );
  const finalMachine = JSON.parse(await readFile(path.join(root, '.genesis/machine-city.json'), 'utf8'));

  assert.notEqual(finalMachine.codeHash, reconciledMachine.codeHash);
  assert.deepEqual(finalMachine.functions.map(({ name }) => name), ['value', 'normalize']);
  assert.deepEqual(
    await completeCodexTurn({ input: { ...input, stop_hook_active: true } }),
    {},
  );
});

test('Stop ignores unchanged work and Genesis documentation changes', async (t) => {
  const root = await testProject(t, { stack: [], files: { 'src/value.js': 'export const value = 1;\n' } });
  const first = hookInput(root, { turn_id: 'turn-unchanged' });
  await recordAuthorizedTurn(first);
  assert.deepEqual(await completeCodexTurn({ input: first }), {});

  const second = hookInput(root, { turn_id: 'turn-genesis' });
  await recordAuthorizedTurn(second);
  await writeFile(path.join(root, 'genesis/blueprint.md'), '# Blueprint\n\nChanged intent.\n');
  const skill = path.join(root, '.agents/skills/genesis-deslop/SKILL.md');
  await writeFile(skill, `${await readFile(skill, 'utf8')}\nProject cleanup guidance.\n`);
  assert.deepEqual(await completeCodexTurn({ input: second }), {});
});

test('Stop discards an empty normalized path instead of scheduling Deslop', async (t) => {
  const root = await testProject(t, { stack: [], files: { 'src/value.js': 'export const value = 1;\n' } });
  const input = hookInput(root, { turn_id: 'turn-empty-path' });
  await recordAuthorizedTurn(input);
  const { stdout } = await exec('git', ['rev-parse', '--git-path', 'genesis/hooks'], { cwd: root });
  const stateDirectory = path.resolve(root, stdout.trim());
  const [stateName] = await readdir(stateDirectory);
  const statePath = path.join(stateDirectory, stateName);
  const state = JSON.parse(await readFile(statePath, 'utf8'));
  await writeFile(statePath, JSON.stringify({
    ...state,
    changedPaths: ['', '.'],
    phase: 'reconcile',
  }));

  assert.deepEqual(await completeCodexTurn({
    input: { ...input, stop_hook_active: true },
  }), {});
  await assert.rejects(() => readFile(statePath, 'utf8'), { code: 'ENOENT' });
});

test('Stop ignores pre-existing dirty work that is only committed', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  await commitAll(root, 'Initial files');
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 2;\n');
  const input = hookInput(root, { turn_id: 'turn-commit-dirty' });
  await recordAuthorizedTurn(input);
  await commitAll(root, 'Commit existing work');

  assert.deepEqual(await completeCodexTurn({ input }), {});
});

test('Stop ignores pre-existing staged and untracked work that is only committed', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: {
      'src/staged.js': 'export const staged = true;\n',
      'src/untracked.js': 'export const untracked = true;\n',
    },
  });
  await exec('git', ['add', 'src/staged.js'], { cwd: root });
  const input = hookInput(root, { turn_id: 'turn-commit-staged-untracked' });
  await recordAuthorizedTurn(input);
  await commitAll(root, 'Commit staged and untracked work');

  assert.deepEqual(await completeCodexTurn({ input }), {});
});

test('Stop ignores a pre-existing deletion that is only committed', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  await commitAll(root, 'Initial files');
  await rm(path.join(root, 'src/value.js'));
  const input = hookInput(root, { turn_id: 'turn-commit-deletion' });
  await recordAuthorizedTurn(input);
  await commitAll(root, 'Commit existing deletion');

  assert.deepEqual(await completeCodexTurn({ input }), {});
});

test('Stop follows up when pre-existing dirty work is modified and committed', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  await commitAll(root, 'Initial files');
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 2;\n');
  const input = hookInput(root, { turn_id: 'turn-modify-dirty' });
  await recordAuthorizedTurn(input);
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 3;\n');
  await commitAll(root, 'Implement new value');

  const reconciliation = await completeCodexTurn({ input });
  assert.equal(reconciliation.decision, 'block');
  assert.match(reconciliation.reason, /src\/value\.js/u);
});

test('Stop follows up when a clean file is modified and committed', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  await commitAll(root, 'Initial files');
  const input = hookInput(root, { turn_id: 'turn-modify-clean' });
  await recordAuthorizedTurn(input);
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 2;\n');
  await commitAll(root, 'Implement new value');

  const reconciliation = await completeCodexTurn({ input });
  assert.equal(reconciliation.decision, 'block');
  assert.match(reconciliation.reason, /src\/value\.js/u);
});

test('Stop follows up only on new work when old work is committed too', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: {
      'src/new.js': 'export const newValue = 1;\n',
      'src/old.js': 'export const oldValue = 1;\n',
    },
  });
  await commitAll(root, 'Initial files');
  await writeFile(path.join(root, 'src/old.js'), 'export const oldValue = 2;\n');
  const input = hookInput(root, { turn_id: 'turn-mixed-work' });
  await recordAuthorizedTurn(input);
  await exec('git', ['add', 'src/old.js'], { cwd: root });
  await commitStaged(root, 'Commit old work');
  await writeFile(path.join(root, 'src/new.js'), 'export const newValue = 2;\n');

  const reconciliation = await completeCodexTurn({ input });
  assert.equal(reconciliation.decision, 'block');
  assert.match(reconciliation.reason, /src\/new\.js/u);
  assert.doesNotMatch(reconciliation.reason, /src\/old\.js/u);
});

test('selected Stack pieces enrich but do not replace the default Deslop pass', async (t) => {
  const root = await testProject(t, {
    stack: ['vue'],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  const input = hookInput(root, { turn_id: 'turn-stack' });
  await recordAuthorizedTurn(input);
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 3;\n');
  const reconciliation = await completeCodexTurn({ input });
  const deslop = await completeCodexTurn({ input: { ...input, stop_hook_active: true } });
  assert.doesNotMatch(reconciliation.reason, /SELECTED STACK CLEANUP GUIDANCE/u);
  assert.match(reconciliation.reason, /SELECTED STACK GUIDANCE/u);
  assert.match(reconciliation.reason, /warm query cache/u);
  assert.match(deslop.reason, /SELECTED STACK GUIDANCE/u);
  assert.match(deslop.reason, /SELECTED STACK CLEANUP GUIDANCE/u);
  assert.match(deslop.reason, /Preserve the package's existing module system/u);
  assert.match(deslop.reason, /\.agents\/skills\/genesis-deslop\/SKILL\.md/u);
  assert.deepEqual(
    await completeCodexTurn({ input: { ...input, stop_hook_active: true } }),
    {},
  );
});

test('automatic cleanup includes matching project Stack additions', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs'],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  await mkdir(path.join(root, 'genesis/stack'), { recursive: true });
  await writeFile(path.join(root, 'genesis/stack/nodejs.md'), `# Stack customization: nodejs

## Add

### Deslop

- Apply the project's adapter cleanup convention.
`);
  const input = hookInput(root, { turn_id: 'turn-project-stack' });
  await recordAuthorizedTurn(input);
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 5;\n');

  await completeCodexTurn({ input });
  const result = await completeCodexTurn({ input: { ...input, stop_hook_active: true } });

  assert.match(result.reason, /Apply the project's adapter cleanup convention/u);
  assert.match(result.reason, /Keep single-consumer helpers private/u);
});

test('SessionEnd discards an unfinished continuation sequence', async (t) => {
  const root = await testProject(t, { stack: [], files: { 'src/value.js': 'export const value = 1;\n' } });
  const input = hookInput(root, { turn_id: 'turn-ended' });
  await recordAuthorizedTurn(input);
  await writeFile(path.join(root, 'src/value.js'), 'export const value = 4;\n');
  const reconciliation = await completeCodexTurn({ input });
  assert.equal(reconciliation.decision, 'block');
  await discardCodexTurn({ input });
  assert.deepEqual(await completeCodexTurn({ input: { ...input, stop_hook_active: true } }), {});
});
