import assert from 'node:assert/strict';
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
    return 'Vibe64 session rules.';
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
  assert.match(first.output, /HOST CONTEXT\n\nVibe64 session rules\./u);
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
