import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  MAX_TECHNOLOGY_PROFILE_BYTES,
  readTechnologyProfile,
} from '../src/index/technology-profiles.js';
import { sha256 } from '../src/index/utils.js';

const PROFILE = `# Genesis technology profile: JSKIT\r\n\r\nMap neutral Program boundaries into the selected JSKIT environments.\r\n`;
const PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url));
const INSTALLED_JSKIT_PROFILE_MAX_BYTES = 8_000;

async function packageFixture(t, source = PROFILE) {
  const packageRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-profile-'));
  const profileRoot = path.join(packageRoot, 'technology-profiles');
  await fs.mkdir(profileRoot, { recursive: true });
  await fs.writeFile(path.join(profileRoot, 'jskit.md'), source);
  t.after(() => fs.rm(packageRoot, { force: true, recursive: true }));
  return { packageRoot, profileRoot };
}

function options(packageRoot, overrides = {}) {
  return {
    packageRoot,
    profilePath: 'technology-profiles/jskit.md',
    ...overrides,
  };
}

function invalid(error) {
  return error?.code === 'TECHNOLOGY_PROFILE_INVALID';
}

test('technology profiles load as one exact frozen package-owned Markdown authority', async (t) => {
  const { packageRoot, profileRoot } = await packageFixture(t);
  const profile = await readTechnologyProfile(options(packageRoot));

  assert.deepEqual(profile, {
    name: 'jskit',
    packageRoot,
    profilePath: 'technology-profiles/jskit.md',
    profileRoot,
    location: path.join(profileRoot, 'jskit.md'),
    contentHash: sha256(Buffer.from(PROFILE)),
    instructions: '# Genesis technology profile: JSKIT\n\nMap neutral Program boundaries into the selected JSKIT environments.',
  });
  assert.equal(Object.isFrozen(profile), true);
  assert.throws(() => {
    profile.instructions = 'changed';
  }, TypeError);
});

test('the installed JSKIT profile is a generic conditional Program-to-stack mapping', async () => {
  const profile = await readTechnologyProfile({
    packageRoot: PACKAGE_ROOT,
    profilePath: 'technology-profiles/jskit.md',
    expectedName: 'jskit',
  });
  assert.match(
    profile.instructions,
    /create-app <program-derived-app-name> --target \. --force --tenancy-mode <derived-tenancy-mode>/u,
  );
  assert.match(profile.instructions, /Program and its explicitly selected semantic\s+defaults own product behavior/u);
  assert.match(profile.instructions, /Omitted product\s+behavior remains omitted/u);
  assert.match(profile.instructions, /public application with no authentication, account, or workspace boundary/u);
  assert.match(profile.instructions, /Use `none` for\s+`<derived-tenancy-mode>` only when/u);
  assert.match(profile.instructions, /Do not create a nested application directory/u);
  assert.match(profile.instructions, /add package <registered-package> <exact-derived-options>/u);
  assert.match(profile.instructions, /add package database-runtime-mysql/u);
  for (const variable of ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) {
    assert.match(profile.instructions, new RegExp(`"\\$${variable}"`, 'u'));
  }
  assert.match(profile.instructions, /Never invent connection values/u);
  assert.match(profile.instructions, /inspect or print their values/u);
  assert.match(profile.instructions, /registered\s+package operation manage that file/u);
  assert.match(
    profile.instructions,
    /generate <registered-generator> <registered-operation> \\\s+<program-derived-target> <exact-derived-options>/u,
  );
  assert.match(profile.instructions, /A familiar product shape is not authority to choose an operation/u);
  assert.match(profile.instructions, /If any required placeholder remains unresolved, block instead of guessing/u);
  assert.match(profile.instructions, /complete exact command lane, execute it\s+directly/u);
  assert.match(profile.instructions, /Do not spend actions on `help`, `list`, `show`, `list-placements`/u);
  assert.match(profile.instructions, /Use discovery only when a required fact is\s+genuinely absent or the exact command fails/u);
  assert.match(profile.instructions, /Leave preparation,\s+lifecycle checks, builds, and public verification to the caller/u);
  assert.match(profile.instructions, /run `crud-server-generator scaffold`, then run `npm install`/u);
  assert.match(profile.instructions, /run `crud-ui-generator crud` from the generated\s+shared resource/u);
  assert.match(profile.instructions, /route-id parameter, displayed fields, and\s+navigation role from Program/u);
  assert.match(profile.instructions, /Do not substitute `feature-server-generator`, raw HTTP\s+routes/u);
  assert.match(profile.instructions, /exclude it through\s+Vue Router's literal `exclude` configuration/u);
  assert.match(profile.instructions, /`src\/typed-router\.d\.ts` is generated verification output and may remain\s+ignored/u);
  assert.match(profile.instructions, /Never assume a\s+surface name or prefix/u);
  assert.match(profile.instructions, /A nonempty `pagesRoot` is a real URL prefix/u);
  assert.match(profile.instructions, /Program\s+declares root-level routes that omit the installed prefix/u);
  assert.match(profile.instructions, /set\s+the selected surface's `pagesRoot` to the empty root/u);
  assert.match(profile.instructions, /Never generate beneath a prefixed directory and declare the\s+corresponding unprefixed route/u);
  assert.match(profile.instructions, /Remove an undeclared starter\s+surface only when unmanaged/u);
  assert.match(profile.instructions, /Preserve stack-native lifecycle, readiness, and inventory\s+surfaces/u);
  assert.match(profile.instructions, /infrastructure, not starter product behavior/u);
  assert.match(profile.instructions, /A directory, package descriptor, package manifest, lockfile,\s+configuration file, launcher, or generated metadata is not a primary/u);
  assert.match(profile.instructions, /Do not split, merge, or add Program meaning/u);
  assert.match(profile.instructions, /Apply only the exact defaults selected by Program/u);
  assert.match(profile.instructions, /A default does not authorize additional fields, controls, labels/u);
  assert.ok(
    Buffer.byteLength(profile.instructions, 'utf8') <= INSTALLED_JSKIT_PROFILE_MAX_BYTES,
    `installed JSKIT profile exceeds ${INSTALLED_JSKIT_PROFILE_MAX_BYTES} bytes`,
  );
  for (const mapping of [
    '| `component` | Browser-addressed JSKIT component or named placement | `browser` |',
    '| `document` | Browser document or installed routed document | `browser` |',
    '| `service` | Public HTTP operations owned by a server package | `server` |',
    '| `plugin` | Framework-loaded server descriptor or entrypoint | `server` |',
    '| `command` | Registered executable project command | `command-line` |',
    '| build entry | Framework configuration or browser build entry | `build` |',
  ]) {
    assert.ok(profile.instructions.includes(mapping), mapping);
  }
  assert.match(profile.instructions, /`shared-runtime` only when contract and dependencies are platform-neutral/u);
  assert.match(profile.instructions, /## Grouping and ownership/u);
  assert.match(profile.instructions, /## Surfaces and routing/u);

  for (const [label, forbidden] of [
    ['Book product names', /\bbooks?\b/iu],
    ['fixed home surface', /\bhome\b|surfaceDefinitions\.home|src\/pages\/home|\/home\b|surfaceId:\s*["']home/iu],
    ['fixed route or file names', /bookResource|bookId|packages\/books|registerRoutes|package\.descriptor\.mjs|\/api\b/iu],
    ['fixed generator options', /--resource-file|--id-param|--parent-title/iu],
    ['fixed delete command', /deleteCommand|writeMethod:\s*["']DELETE|UI_VIEW_API_URL/iu],
    ['fixed visibility helper', /ROUTE_VISIBILITY_PUBLIC|support\/visibility/iu],
    ['fixed command helper', /buildCommandOptions|runFor|isRunningFor/iu],
    ['prescribed UI seam', /uiResource|screen\.|router\.push|isRunning|readable feedback|CSRF/iu],
    ['prescribed delete UI', /\b(?:cancel|confirmation|dialog)\b/iu],
    ['enumerated stock defaults', /(?:form\.(?:create|edit)|page\.(?:list|detail)|confirmation\.destructive|presentation\.(?:pending|validation|recoverable-error))@1/u],
  ]) {
    assert.doesNotMatch(profile.instructions, forbidden, label);
  }
});

test('technology profile lookup uses one exact contained canonical path without discovery', async (t) => {
  const { packageRoot } = await packageFixture(t);
  for (const profilePath of [
    '../jskit.md',
    '/technology-profiles/jskit.md',
    './technology-profiles/jskit.md',
    'technology-profiles//jskit.md',
    'technology-profiles/jskit.md/',
    'technology-profiles/jskit.txt',
    'technology-profiles/JSKIT.md',
    'technology-profiles/jskit--mysql.md',
  ]) {
    await assert.rejects(
      readTechnologyProfile(options(packageRoot, { profilePath })),
      invalid,
      profilePath,
    );
  }
  await assert.rejects(readTechnologyProfile(options('relative-package')), invalid);
  await assert.rejects(
    readTechnologyProfile(options(packageRoot, { expectedName: 'mysql' })),
    invalid,
  );

  const ambient = path.join(packageRoot, '.agents', 'technology-profiles');
  await fs.mkdir(ambient, { recursive: true });
  await fs.writeFile(path.join(ambient, 'mysql.md'), '# MySQL\n');
  await assert.rejects(
    readTechnologyProfile(options(packageRoot, {
      profilePath: 'technology-profiles/mysql.md',
    })),
    invalid,
  );
});

test('technology profiles reject empty, invalid, special, symbolic, and oversized sources', async (t) => {
  const { packageRoot, profileRoot } = await packageFixture(t);
  const profileFile = path.join(profileRoot, 'jskit.md');

  await fs.writeFile(profileFile, ' \r\n\t');
  await assert.rejects(readTechnologyProfile(options(packageRoot)), invalid);

  await fs.writeFile(profileFile, Buffer.from([0xff, 0xfe]));
  await assert.rejects(readTechnologyProfile(options(packageRoot)), invalid);

  await fs.rm(profileFile);
  await fs.mkdir(profileFile);
  await assert.rejects(readTechnologyProfile(options(packageRoot)), invalid);

  await fs.rm(profileFile, { recursive: true });
  const outside = path.join(packageRoot, 'outside.md');
  await fs.writeFile(outside, PROFILE);
  await fs.symlink(outside, profileFile);
  await assert.rejects(readTechnologyProfile(options(packageRoot)), invalid);

  await fs.rm(profileFile);
  await fs.writeFile(profileFile, 'x'.repeat(MAX_TECHNOLOGY_PROFILE_BYTES + 1));
  await assert.rejects(readTechnologyProfile(options(packageRoot)), invalid);
});

test('technology profiles reject a symbolic directory inside the explicit package root', async (t) => {
  const packageRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-profile-link-'));
  const outsideRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-profile-outside-'));
  t.after(() => fs.rm(packageRoot, { force: true, recursive: true }));
  t.after(() => fs.rm(outsideRoot, { force: true, recursive: true }));
  await fs.writeFile(path.join(outsideRoot, 'jskit.md'), PROFILE);
  await fs.symlink(outsideRoot, path.join(packageRoot, 'technology-profiles'));

  await assert.rejects(readTechnologyProfile(options(packageRoot)), invalid);
});
