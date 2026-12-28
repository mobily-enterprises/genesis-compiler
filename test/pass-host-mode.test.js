import assert from 'node:assert/strict';
import test from 'node:test';

import { generatePrompt, inspectPasses } from '../src/index.js';
import { testProject } from './helpers.js';

// Under a host (GENESIS_PASS_HOST), the host runs a pass's start and its review, and finishes it (and the whole Verification when the person asks); the
// prompt names only what the agent runs, through the host's command. Without one, the agent runs every step.

const HOST_RUNS = ['start', 'step reviewed', 'review', 'verify', 'finish', 'abandon', 'queue'];
const AGENT_RUNS = ['tick', 'add', 'leave-out', 'finding'];
// The pass command run as an operation: `<command> <operation>`, in code or flowing text.
const runs = (prompt, command, operation) => prompt.replace(/\s+/gu, ' ').includes(`${command} ${operation}`);

async function prompts(t, environment) {
  const saved = Object.fromEntries(Object.keys(environment).map((name) => [name, process.env[name]]));
  Object.assign(process.env, environment);
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  const root = await testProject(t, { stack: [] });
  const listing = await inspectPasses({ projectRoot: root });
  const passes = await Promise.all(listing.passes.map(async (pass) => ({
    id: pass.id,
    prompt: (await generatePrompt({ projectRoot: root, task: pass.id, request: pass.runs[0].request })).prompt,
  })));
  const master = (await generatePrompt({ projectRoot: root, task: 'master-pass', request: listing.master.runs[0].request })).prompt;
  return { passes, master };
}

test('standalone, a pass prompt names every step for the agent to run, and no host', async (t) => {
  const { passes, master } = await prompts(t, { GENESIS_PASS_HOST: '', GENESIS_PASS_COMMAND: '' });
  for (const { id, prompt } of passes) {
    for (const operation of [...HOST_RUNS.filter((name) => name !== 'queue'), ...AGENT_RUNS]) {
      assert.ok(runs(prompt, 'genesis pass', operation), `${id}: genesis pass ${operation}`);
    }
    assert.doesNotMatch(prompt, /\[(?:standalone|host|end)\]|\{pass(?:Command|Host)?\}/u, id);
    assert.doesNotMatch(prompt, /the host, started this run/u, id);
  }
  for (const operation of ['queue add', 'queue next', 'finish', 'verify']) {
    assert.ok(runs(master, 'genesis pass', operation), `Master: genesis pass ${operation}`);
  }
});

test('under a host, a pass prompt names only the agent\'s steps, through the host\'s command, and what the host runs', async (t) => {
  const { passes, master } = await prompts(t, { GENESIS_PASS_HOST: 'vibe64', GENESIS_PASS_COMMAND: 'vibe64-helper pass' });
  for (const { id, prompt } of passes) {
    for (const operation of HOST_RUNS) {
      assert.ok(!runs(prompt, 'vibe64-helper pass', operation), `${id}: the host runs ${operation}`);
      assert.ok(!runs(prompt, 'genesis pass', operation), `${id}: genesis pass ${operation}`);
    }
    for (const operation of AGENT_RUNS) assert.ok(runs(prompt, 'vibe64-helper pass', operation), `${id}: vibe64-helper pass ${operation}`);
    assert.ok(prompt.replace(/\s+/gu, ' ').includes('vibe64, the host, started this run for the request'), id);
    assert.ok(prompt.replace(/\s+/gu, ' ').includes('End your turn when no ledger file is unread and every finding is recorded; files waiting for the person are the host\'s to show.'), id);
    assert.doesNotMatch(prompt, /\[(?:standalone|host|end)\]|\{pass(?:Command|Host)?\}/u, id);
  }
  for (const operation of HOST_RUNS) assert.ok(!runs(master, 'vibe64-helper pass', operation), `Master: the host runs ${operation}`);
  assert.ok(master.includes('vibe64, the host, runs the queue.'));
});
