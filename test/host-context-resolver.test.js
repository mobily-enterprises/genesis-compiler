import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { resolveConfiguredHostContext } from '../src/index/host-context-resolver.js';

// The resolver contract at its own seam: what the configured command is sent, and which answers are refused. The
// hook tests (hooks.test.js) prove the same resolver through `genesis hook`; these are the cases they do not reach.
// The resolver answers RESPONSE when the environment sets it, otherwise a contribution holding the request it read.
const RESOLVER = `#!${process.execPath}
let input = ''; for await (const chunk of process.stdin) input += chunk;
process.stdout.write(process.env.RESPONSE ?? JSON.stringify({ kind: 'contribution', text: input }));
`;

let root;
let resolver;
test.before(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'genesis-host-resolver-')));
  resolver = path.join(root, 'resolver.mjs');
  await writeFile(resolver, RESOLVER, { mode: 0o700 });
});
test.after(() => rm(root, { recursive: true, force: true }));

const resolve = (environment, options = {}) => resolveConfiguredHostContext({
  environment: { GENESIS_HOST_CONTEXT_RESOLVER: resolver, ...environment }, projectRoot: root, ...options,
});
const refusal = (message) => ({ code: 'HOST_CONTEXT_RESOLVER_FAILED', message });

test('no configured resolver, or only whitespace, resolves nothing and runs nothing', async () => {
  for (const command of [undefined, '', '   ']) {
    assert.equal(await resolveConfiguredHostContext({
      environment: command === undefined ? {} : { GENESIS_HOST_CONTEXT_RESOLVER: command }, projectRoot: root,
    }), null, JSON.stringify(command));
  }
});

test('the resolver is sent its scope, session, parent sessions and the host data, one JSON line on stdin', async () => {
  const sent = async (...args) => (await resolve(...args)).text;
  assert.equal(await sent({}), '{"scope":"session","providerSessionId":null,"data":null}\n');
  assert.equal(
    await sent({ GENESIS_HOST_CONTEXT_RESOLVER_DATA: ' {"conversationKind":"main"} ' }, {
      scope: 'turn', providerSessionId: 'child', parentSessionIds: ['parent'],
    }),
    '{"scope":"turn","providerSessionId":"child","parentSessionIds":["parent"],"data":{"conversationKind":"main"}}\n',
  );
});

test('host data that is not JSON is refused naming its variable', async () => {
  await assert.rejects(
    resolve({ GENESIS_HOST_CONTEXT_RESOLVER_DATA: '{conversationKind: main}' }),
    refusal('GENESIS_HOST_CONTEXT_RESOLVER_DATA must contain JSON.'),
  );
});

test('an answer with any key beside kind and text, or that is no object, is refused', async () => {
  for (const response of [
    '{"kind":"contribution","text":"host addition","extra":true}',
    '[{"kind":"contribution","text":"host addition"}]',
    'null',
    '"delivery"',
  ]) {
    await assert.rejects(resolve({ RESPONSE: response }), refusal('Invalid host context delivery result.'), response);
  }
  assert.deepEqual(await resolve({ RESPONSE: '{"kind":"contribution","text":"host addition"}' }), {
    kind: 'contribution', text: 'host addition',
  });
  assert.equal(await resolve({ RESPONSE: '{"kind":"unclaimed"}' }), null);
});
