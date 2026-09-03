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
