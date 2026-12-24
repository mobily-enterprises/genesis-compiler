import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  HOST_CONTEXT_MAX_BYTES,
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

// 32 KiB until 30 Nov 2026, when a host's session rules had been moved out of its always-loaded guidance only to keep
// room under it (Vibe64's largest session contribution with those rules back is 32,400 bytes): the owner chose richer
// guidance over squeezing it, so a session took 40 KiB, about a quarter above that. 40 KiB until 10 Dec 2026, when the
// owner lifted Vibe64's host guidance cap for its test machine rules, which its room for new rules had no space for. 48 KiB
// until 24 Dec 2026, when Vibe64's session guidance reached 43,246 bytes and its guard for 4 KiB of spare room failed:
// the owner chose more spare room.
test('session host guidance accepts 64 KiB of UTF-8 text whole', async (t) => {
  const root = await testProject(t);
  assert.equal(HOST_CONTEXT_MAX_BYTES.session, 64 * 1024);
  for (const text of ['x'.repeat(64 * 1024), 'é'.repeat(32 * 1024)]) {
    const result = await projectSessionContext({ projectRoot: root, hostDriverInput: { scope: 'session' }, hostDriver: () => text });
    assert.ok(result.output.endsWith(`HOST CONTEXT\n\n${text}`));
    assert.deepEqual(result.warnings, []);
  }
});

// A host contribution over its bound never costs the project its Genesis guidance (Vibe64's release 9 sessions lost
// all of it when theirs passed 24 KiB): Genesis keeps its own composition whole and cuts only the host's part, at the
// last whole line that fits, ending it with a line that says so, and warns with the sizes so the host can log them.
test('an oversized session host contribution is cut at a line, says so, and leaves Genesis guidance whole', async (t) => {
  const root = await testProject(t);
  const options = { projectRoot: root, hostDriverInput: { scope: 'session' } };
  const whole = await projectSessionContext({ ...options, hostDriver: () => 'Host rule.' });
  const genesisPart = whole.output.slice(0, whole.output.indexOf('HOST CONTEXT'));
  const lines = Array.from({ length: 72 }, (_, index) => `Rule ${index}: ${'é'.repeat(500)}`);
  const text = lines.join('\n');
  const bytes = Buffer.byteLength(text, 'utf8');
  assert.ok(bytes > 64 * 1024);
  const result = await projectSessionContext({ ...options, hostDriver: () => text });
  assert.ok(result.output.startsWith(genesisPart), 'Genesis guidance is kept whole');
  const host = result.output.slice(genesisPart.length + 'HOST CONTEXT\n\n'.length);
  assert.ok(Buffer.byteLength(host, 'utf8') <= 64 * 1024);
  const kept = host.split('\n');
  const marker = kept.pop();
  assert.ok(kept.length > 0 && kept.length < lines.length);
  assert.deepEqual(kept, lines.slice(0, kept.length), 'whole lines, in order, from the start');
  const keptBytes = Buffer.byteLength(kept.join('\n'), 'utf8');
  assert.equal(marker, `[The host's guidance ends here: Genesis left out its last ${bytes - keptBytes} of ${bytes} bytes, `
    + 'over the 65536 a session takes.]');
  assert.deepEqual(result.warnings, [{
    code: 'HOST_CONTEXT_TRUNCATED',
    message: `The registered host driver's session contribution is ${bytes} bytes, over the 65536 Genesis takes: `
      + `Genesis kept its first ${keptBytes} bytes, whole lines, and left out the rest.`,
  }]);
  // A first line too long to keep leaves only the line saying so.
  const single = await projectSessionContext({ ...options, hostDriver: () => 'x'.repeat(72 * 1024) });
  assert.ok(single.output.endsWith('HOST CONTEXT\n\n[The host\'s guidance ends here: Genesis left out its last 73728 of '
    + '73728 bytes, over the 65536 a session takes.]'));
  assert.equal(single.warnings[0].code, 'HOST_CONTEXT_TRUNCATED');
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
  // Each refusal says what is wrong: the same code covers every one of them.
  await assert.rejects(
    projectTurnContext({
      hostDriver,
      hostDriverInput: { scope: 'session' },
    }),
    { code: 'HOST_CONTEXT_INVALID', message: 'The turn context lane requires host input with scope `turn`.' },
  );
  await assert.rejects(
    projectTurnContext({ hostDriverInput: { scope: 'turn' } }),
    { code: 'HOST_CONTEXT_INVALID', message: 'Host context input requires an explicitly registered host driver.' },
  );
  await assert.rejects(
    projectTurnContext({ hostDriver: 'not a function', hostDriverInput: { scope: 'turn' } }),
    { code: 'HOST_CONTEXT_INVALID', message: 'The registered host driver must be a function.' },
  );
});

test('host-driver output is normalized and turn output is tightly bounded', async () => {
  const empty = await projectTurnContext({
    hostDriver: () => ' \r\n ',
    hostDriverInput: { scope: 'turn' },
  });
  assert.equal(empty.output, '');
  const lines = await projectTurnContext({
    hostDriver: () => '\r\nFirst.\r\nSecond.\rThird.\n',
    hostDriverInput: { scope: 'turn' },
  });
  assert.equal(lines.output, 'First.\nSecond.\nThird.');

  // Over its 512 bytes, a turn's host part is cut the same way, with the same warning.
  assert.equal(HOST_CONTEXT_MAX_BYTES.turn, 512);
  const cut = await projectTurnContext({
    hostDriver: () => `First line.\n${'x'.repeat(600)}`,
    hostDriverInput: { scope: 'turn' },
  });
  assert.equal(cut.output, "First line.\n[The host's guidance ends here: Genesis left out its last 601 of 612 bytes, over the "
    + '512 a turn takes.]');
  assert.deepEqual(cut.warnings.map(({ code }) => code), ['HOST_CONTEXT_TRUNCATED']);
  assert.equal(empty.warnings, undefined, 'a turn within its bound carries no warnings');
  await assert.rejects(
    projectTurnContext({
      hostDriver: () => ({ output: 'not text' }),
      hostDriverInput: { scope: 'turn' },
    }),
    { code: 'HOST_CONTEXT_INVALID', message: 'The registered host driver must return plain text.' },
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

test('session context gives a new, an adopting and a ready project each its own opening instructions', async (t) => {
  const source = { 'src/value.js': 'export const value = 1;\n' };
  const opening = async (options) => (await projectSessionContext({ projectRoot: await testProject(t, options) })).output;
  const fresh = await opening({});
  const adopting = await opening({ blueprint: '', files: source });
  const ready = await opening({ files: source });
  const newLine = /^- This directory contains only bootstrap files\. Offer a ready-made template \(`genesis templates list`\)/mu;
  const adoptionLine = /^- Existing project content needs description and configuration\..* Run `genesis adopt` and follow its prompt;/mu;
  assert.match(fresh, /^Project opening state: new\.$/mu);
  assert.match(fresh, newLine);
  assert.doesNotMatch(fresh, adoptionLine);
  assert.match(adopting, /^Project opening state: adoption\.$/mu);
  assert.match(adopting, adoptionLine);
  assert.doesNotMatch(adopting, newLine);
  assert.match(ready, /^Project opening state: ready\.$/mu);
  assert.doesNotMatch(ready, newLine);
  assert.doesNotMatch(ready, adoptionLine);
  assert.doesNotMatch(ready, /Genesis needs attention/u);
});

test("session context names an unreadable Blueprint, and a project's unreadable package.json is the project's own", async (t) => {
  const root = await testProject(t);
  await writeFile(path.join(root, 'genesis/blueprint.md'), 'A product without its title.\n');
  await writeFile(path.join(root, 'package.json'), '{ "name": "app", }\n');
  const { output, warnings } = await projectSessionContext({ projectRoot: root });
  assert.ok(output.includes('- Genesis needs attention: genesis/blueprint.md: Blueprint needs one `# Blueprint` title.'), output);
  // Genesis serves its own skills whatever the manifest says, so it reports nothing about it.
  assert.doesNotMatch(output, /Agent Skill maintenance|genesis-compiler/u);
  assert.deepEqual(warnings, []);
});

test('session context names an agent integration file Genesis cannot read', async (t) => {
  const root = await testProject(t);
  await writeFile(path.join(root, '.claude/settings.json'), '{ "permissions": { "allow": [] }, }\n');
  const { output, warnings } = await projectSessionContext({ projectRoot: root });
  assert.match(output, /- Agent integration maintenance: \.claude\/settings\.json is not valid JSON: /u);
  assert.deepEqual(warnings.map(({ code }) => code), ['CLAUDE_SETTINGS_INVALID']);
});
