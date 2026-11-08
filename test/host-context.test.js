import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  projectSessionContext,
  projectTurnContext,
} from '../src/index.js';
import { testProject } from './helpers.js';

test('session context composes one explicitly supplied host-driver contribution', async (t) => {
  const root = await testProject(t);
  const calls = [];
  const hostDriver = async (input) => {
    calls.push(input);
    return 'Host session rules.';
  };
  const input = {
    scope: 'session',
    conversationKind: 'main',
    session: { managedPreview: true },
  };
  const first = await projectSessionContext({
    hostDriver,
    hostDriverInput: input,
    projectRoot: root,
  });
  const second = await projectSessionContext({
    hostDriver,
    hostDriverInput: input,
    projectRoot: root,
  });

  assert.equal(first.contract, 'genesis.session-context.v1');
  assert.equal(first.identity, second.identity);
  assert.match(first.output, /COLLABORATION APPROACH/u);
  assert.match(first.output, /Be warm, encouraging/u);
  assert.match(first.output, /HOST CONTEXT\n\nHost session rules\./u);
  assert.deepEqual(calls, [input, input]);
});

test('session host guidance accepts 24 KiB of UTF-8 text and rejects overflow without truncation', async (t) => {
  const root = await testProject(t);
  for (const text of ['x'.repeat(24 * 1024), 'é'.repeat(12 * 1024)]) {
    const options = { projectRoot: root, hostDriverInput: { scope: 'session' } };
    const result = await projectSessionContext({ ...options, hostDriver: () => text });
    assert.ok(result.output.endsWith(`HOST CONTEXT\n\n${text}`));
    await assert.rejects(
      projectSessionContext({ ...options, hostDriver: () => `${text}x` }),
      (error) => error.code === 'HOST_CONTEXT_INVALID' && /exceeds 24576 bytes/u.test(error.message),
    );
  }
});

test('turn context accepts only the requested lane and labels driver output untrusted', async () => {
  const hostDriver = ({ actor }) => `Current actor: ${JSON.stringify(actor.preferredAddressName)}`;
  const result = await projectTurnContext({
    hostDriver,
    hostDriverInput: {
      scope: 'turn',
      actor: { preferredAddressName: 'Merc' },
    },
  });

  assert.equal(result.contract, 'genesis.turn-context.v1');
  assert.equal(result.trust, 'untrusted');
  assert.equal(result.output, 'Current actor: "Merc"');
  await assert.rejects(
    projectTurnContext({
      hostDriver,
      hostDriverInput: { scope: 'session' },
    }),
    (error) => error.code === 'HOST_CONTEXT_INVALID',
  );
  await assert.rejects(
    projectTurnContext({ hostDriverInput: { scope: 'turn' } }),
    (error) => error.code === 'HOST_CONTEXT_INVALID',
  );
});

test('host-driver output is normalized and turn output is tightly bounded', async () => {
  const empty = await projectTurnContext({
    hostDriver: () => ' \r\n ',
    hostDriverInput: { scope: 'turn' },
  });
  assert.equal(empty.output, '');

  await assert.rejects(
    projectTurnContext({
      hostDriver: () => 'x'.repeat(513),
      hostDriverInput: { scope: 'turn' },
    }),
    (error) => error.code === 'HOST_CONTEXT_INVALID',
  );
  await assert.rejects(
    projectTurnContext({
      hostDriver: () => ({ output: 'not text' }),
      hostDriverInput: { scope: 'turn' },
    }),
    (error) => error.code === 'HOST_CONTEXT_INVALID',
  );
});

test('session context names the file, line and text Genesis cannot read so the agent can repair it', async (t) => {
  const entry = '- Verify `changed`: `npm` `run` `test:changed` (while working: only the tests a change can affect)';
  const root = await testProject(t, { commands: [entry], materializeContracts: false, syncSkills: false });
  const { output } = await projectSessionContext({ projectRoot: root });
  assert.match(output, /Project opening state: attention\./u);
  assert.ok(output.includes('- Genesis needs attention: genesis/stack.md (line 1 of its section): '
    + 'Every verification command and argument must be one separate non-empty backticked value. '
    + `Found: ${JSON.stringify(entry)}. Next action: repair.`), output);
  assert.match(output, /Selected Stack components: unavailable; run the Genesis `check` operation\./u);
});

test('session context names an unreadable Blueprint and the package.json skill location', async (t) => {
  const root = await testProject(t);
  await writeFile(path.join(root, 'genesis/blueprint.md'), 'A product without its title.\n');
  await writeFile(path.join(root, 'package.json'), '{ "name": "app", }\n');
  const { output, warnings } = await projectSessionContext({ projectRoot: root });
  assert.ok(output.includes('- Genesis needs attention: genesis/blueprint.md: Blueprint needs one `# Blueprint` title.'), output);
  assert.match(output, /- Agent Skill maintenance: package\.json is not valid JSON, so the project's genesis-compiler skills cannot be located: /u);
  assert.deepEqual(warnings.map(({ code, details }) => [code, details.path]), [['AGENT_SKILL_SOURCE_INVALID', 'package.json']]);
});

test('session context names an agent integration file Genesis cannot read', async (t) => {
  const root = await testProject(t);
  await writeFile(path.join(root, '.claude/settings.json'), '{ "permissions": { "allow": [] }, }\n');
  const { output, warnings } = await projectSessionContext({ projectRoot: root });
  assert.match(output, /- Agent integration maintenance: \.claude\/settings\.json is not valid JSON: /u);
  assert.deepEqual(warnings.map(({ code }) => code), ['CLAUDE_SETTINGS_INVALID']);
});
