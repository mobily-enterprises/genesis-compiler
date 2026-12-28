import assert from 'node:assert/strict';
import test from 'node:test';

import { masterPassSection } from '../src/index/master-pass.js';
import { PASSES } from '../src/index/passes.js';

const pass = (task) => PASSES.find((entry) => entry.task === task);
const run = { request: 'Master pass the whole app.' };

// Sets the pass environment for one test and restores it after.
function environment(t, values) {
  const saved = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]));
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
}

// prompt.test.js drives the section through generatePrompt with plain paths; a host's folder may hold a space or a quote.
test('the section gives a connected root with a space or a quote as one shell word', () => {
  const section = masterPassSection({ run, passes: [pass('review'), pass('deslop')],
    connectedRoots: ['/srv/kit', '/srv/my kit', "/srv/it's", '/srv/$HOME;rm'] });
  const options = "--connected-root /srv/kit --connected-root '/srv/my kit' --connected-root '/srv/it'\\''s' --connected-root '/srv/$HOME;rm'";
  assert.ok(section.includes(`Add \`${options}\` to each pass's prompt command.`), section);
  assert.doesNotMatch(masterPassSection({ run, passes: [pass('review')] }), /--connected-root/u);
});

test('the section names one pass it leaves out in the singular and several in the plural', () => {
  const [identity, masterclass] = [pass('identity-pass'), pass('ui-masterclass-pass')];
  const one = masterPassSection({ run, passes: [pass('review')], left: [identity] });
  assert.ok(one.includes(`It leaves out the ${identity.title}, which runs only when a request names it.`), one);
  const both = masterPassSection({ run, passes: [pass('review')], left: [identity, masterclass] });
  assert.ok(both.includes(`It leaves out the ${identity.title} and the ${masterclass.title}, which run only when a request names them.`), both);
  assert.doesNotMatch(masterPassSection({ run, passes: [pass('review')] }), /It leaves out/u);
});

// 1.12.0: a Master pass is the queue; its section lists the passes and the two commands that run them.
test('the section lists the passes in order and queues them over the whole app or since each one\'s last run', (t) => {
  environment(t, { GENESIS_PASS_HOST: undefined, GENESIS_PASS_COMMAND: undefined });
  const passes = [pass('review'), pass('security-pass'), pass('deslop')];
  const whole = masterPassSection({ run, passes });
  assert.deepEqual(whole.split('\n').filter((line) => /^\d+\. /u.test(line)), ['1. Review (review)', '2. Security pass (security-pass)', '3. Deslop (deslop)']);
  assert.ok(whole.includes('`genesis pass queue add review security-pass deslop --whole --verify end`\n`genesis pass queue next`'), whole);
  const since = masterPassSection({ run: { ...run, commit: 'abc1234' }, passes });
  assert.ok(since.startsWith('This request is a Master pass over the changes since commit abc1234, its last completed run, judged against the whole app: each pass runs over the changes since its own last completed run, or over the whole app when it has none.'), since);
  assert.ok(since.includes('`genesis pass queue add review security-pass deslop --since-last --verify end`'), since);
  for (const text of [whole, since]) assert.doesNotMatch(text, /ledger|passes log|## Steps/iu);
});

test('under a host the section leaves the queue to the host', (t) => {
  environment(t, { GENESIS_PASS_HOST: 'vibe64', GENESIS_PASS_COMMAND: 'vibe64-helper pass' });
  const section = masterPassSection({ run, passes: [pass('review'), pass('deslop')] });
  assert.ok(section.includes('vibe64, the host, runs the queue.'), section);
  assert.doesNotMatch(section, /queue add|queue next/u);
});
