import assert from 'node:assert/strict';
import test from 'node:test';

import { parseUiDiscovery } from '../src/index/stack-ui-discovery.js';

// The Stack's UI discovery section, which only one refusal pinned (a filesystem discovery without a Page root): each
// other refusal names the Stack file and what to fix, and a section that is absent or `- Nothing.` says which it is.

const web = ['### Discovery `web`: Web pages', '- Adapter: `jskit`', '- Surface: `app`', '- Mode: `filesystem`', '- Page root: `src/pages`'];

test('an absent UI discovery section is unconfigured, and `- Nothing.` is configured with no discoveries', () => {
  assert.deepEqual(parseUiDiscovery(undefined), { status: 'unconfigured', discoveries: [] });
  assert.deepEqual(parseUiDiscovery(['', '- Nothing.', '']), { status: 'configured', discoveries: [] });
  assert.deepEqual(parseUiDiscovery([...web, '', '- Component root: `src/components`', '- Component root: `.`']), {
    status: 'configured',
    discoveries: [{
      id: 'web', title: 'Web pages', adapter: 'jskit', surface: 'app', mode: 'filesystem',
      pageRoots: ['src/pages'], registrations: [], componentRoots: ['src/components', '.'],
    }],
  });
});

test('UI discovery refuses stray lines, unsafe or repeated paths, repeated or malformed fields and incomplete or repeated discoveries', async (t) => {
  const refusals = [
    [['- Adapter: `jskit`', ...web], 'Invalid UI discovery entry: - Adapter: `jskit`'],
    [[...web, '- Page: `src/other`'], 'Invalid UI discovery entry: - Page: `src/other`'],
    [[...web, '- Page root: `../outside`'], 'Invalid Page root path: ../outside'],
    [[...web, '- Page root: `/srv/pages`'], 'Invalid Page root path: /srv/pages'],
    [[...web, '- Component root: `src\\components`'], 'Invalid Component root path: src\\components'],
    [[...web, '- Component root: `src//components`'], 'Invalid Component root path: src//components'],
    [[...web, '- Component root: `./src`'], 'Invalid Component root path: ./src'],
    [[...web, '- Page root: `src/pages`'], 'Duplicate Page root: src/pages'],
    [[...web, '- Surface: `admin`'], 'Duplicate Surface.'],
    [web.map((line) => line.replace('`jskit`', '`JSKIT`')), 'Invalid Adapter: JSKIT'],
    [[...web, ...web], 'Supply unique discovery entries or - Nothing.'],
    [[], 'Supply unique discovery entries or - Nothing.'],
    [web.filter((line) => !line.startsWith('- Surface')), 'web needs Adapter, Surface and registered/filesystem Mode.'],
    [web.map((line) => line.replace('`filesystem`', '`dynamic`')), 'web needs Adapter, Surface and registered/filesystem Mode.'],
    [web.map((line) => line.replace('`filesystem`', '`registered`')), 'web needs Registration.'],
  ];
  // Each refusal is its own subtest, so one run names every one that stops refusing.
  for (const [index, [lines, message]] of refusals.entries()) {
    await t.test(`${index + 1}: ${message}`, () => assert.throws(() => parseUiDiscovery(lines, { path: 'genesis/stack.md' }),
      (error) => error.code === 'UI_DISCOVERY_INVALID' && error.message === `genesis/stack.md: ${message}`));
  }
});
