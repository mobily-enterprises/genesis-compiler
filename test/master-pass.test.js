import assert from 'node:assert/strict';
import test from 'node:test';

import { masterPassSection } from '../src/index/master-pass.js';
import { PASSES } from '../src/index/passes.js';

const pass = (task) => PASSES.find((entry) => entry.task === task);
const run = { request: 'Master pass the whole app.' };
const ledger = '.git/genesis/passes/master-pass.md';
const lines = (section) => section.split('\n').filter((line) => /^\d+\. /u.test(line));

// prompt.test.js drives the section through generatePrompt with plain paths; a host's folder may hold a space or a quote.
test("each pass's line gives a connected root with a space or a quote as one shell word", () => {
  const section = masterPassSection({ run, passes: [pass('review'), pass('deslop')], ledger,
    connectedRoots: ['/srv/kit', '/srv/my kit', "/srv/it's", '/srv/$HOME;rm'] });
  const options = " --connected-root /srv/kit --connected-root '/srv/my kit' --connected-root '/srv/it'\\''s' --connected-root '/srv/$HOME;rm'";
  assert.deepEqual(lines(section), [
    `1. Review: \`prompt --task review "Review the whole app."${options}\``,
    `2. Deslop: \`prompt --task deslop "Deslop the whole app."${options}\``,
  ]);
});

// The project's Genesis has two passes that run only when named; a Genesis with one says it in the singular.
test('the section names one pass it leaves out in the singular and several in the plural', () => {
  const [identity, masterclass] = [pass('identity-pass'), pass('ui-masterclass-pass')];
  const one = masterPassSection({ run, passes: [pass('review')], left: [identity], ledger });
  assert.ok(one.includes(`It leaves out the ${identity.title}, which runs only when a request names it.`), one);
  const both = masterPassSection({ run, passes: [pass('review')], left: [identity, masterclass], ledger });
  assert.ok(both.includes(`It leaves out the ${identity.title} and the ${masterclass.title}, which run only when a request names them.`), both);
  assert.doesNotMatch(masterPassSection({ run, passes: [pass('review')], ledger }), /It leaves out/u);
});
