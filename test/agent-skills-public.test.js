import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import {
  activateAgentSkill,
  MAX_AGENT_SKILL_BYTES,
  MAX_AGENT_SKILL_DIRECTORY_DEPTH,
  MAX_AGENT_SKILL_DIRECTORY_ENTRIES,
  MAX_AGENT_SKILL_DIRECTORY_FILE_BYTES,
  MAX_AGENT_SKILL_FRONTMATTER_BYTES,
  MAX_AGENT_SKILL_RESOURCE_BYTES,
  readAgentSkillMetadata,
} from '../src/index/agent-skills.js';
import { sha256, stableJson } from '../src/index/utils.js';

const execFileAsync = promisify(execFile);

const VALID_SOURCE = `---
name: jskit
description: Scaffold, extend, diagnose, verify, and review JSKIT applications. Use for JSKIT projects.
license: Apache-2.0
compatibility: Requires Node.js and npm.
metadata:
  version: "1.0"
  author: jskit-ai
allowed-tools: Bash(npx jskit:*) Read
---

# JSKIT

Inspect the project before choosing a command.
`;

async function packageFixture(t, source = VALID_SOURCE) {
  const packageRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-agent-skill-'));
  const skillRoot = path.join(packageRoot, 'skills', 'jskit');
  await fs.mkdir(skillRoot, { recursive: true });
  await fs.writeFile(path.join(skillRoot, 'SKILL.md'), source);
  t.after(() => fs.rm(packageRoot, { force: true, recursive: true }));
  return { packageRoot, skillRoot };
}

function options(packageRoot, overrides = {}) {
  return {
    packageRoot,
    skillDirectory: 'skills/jskit',
    ...overrides,
  };
}

function invalid(error) {
  return error?.code === 'AGENT_SKILL_INVALID';
}

test('Agent Skill discovery exposes only frozen standard metadata and exact source identity', async (t) => {
  const { packageRoot, skillRoot } = await packageFixture(t);
  const discovered = await readAgentSkillMetadata(options(packageRoot));

  assert.deepEqual(discovered, {
    name: 'jskit',
    description: 'Scaffold, extend, diagnose, verify, and review JSKIT applications. Use for JSKIT projects.',
    license: 'Apache-2.0',
    compatibility: 'Requires Node.js and npm.',
    metadata: {
      author: 'jskit-ai',
      version: '1.0',
    },
    allowedTools: 'Bash(npx jskit:*) Read',
    packageRoot,
    skillDirectory: 'skills/jskit',
    skillRoot,
    location: path.join(skillRoot, 'SKILL.md'),
    sourceHash: sha256(Buffer.from(VALID_SOURCE)),
  });
  assert.equal(Object.hasOwn(discovered, 'instructions'), false);
  assert.equal(Object.isFrozen(discovered), true);
  assert.equal(Object.isFrozen(discovered.metadata), true);
  assert.throws(() => {
    discovered.metadata.author = 'changed';
  }, TypeError);
});

test('Agent Skill activation discloses the trimmed body only after rechecking the source', async (t) => {
  const { packageRoot } = await packageFixture(t);
  const discovered = await readAgentSkillMetadata(options(packageRoot));
  const activated = await activateAgentSkill(discovered);

  assert.equal(
    activated.instructions,
    '# JSKIT\n\nInspect the project before choosing a command.',
  );
  assert.equal(activated.sourceHash, discovered.sourceHash);
  assert.deepEqual(activated.referencedResources, []);
  assert.equal(Object.isFrozen(activated), true);
  assert.equal(Object.isFrozen(activated.metadata), true);
  assert.equal(Object.isFrozen(activated.referencedResources), true);
});

test('Agent Skill activation freezes exact hashes for direct local Markdown resources only', async (t) => {
  const source = VALID_SOURCE.replace(
    'Inspect the project before choosing a command.',
    `Read [the map](references/docs-map.md#commands) and [details](guide.md).
Read [the map again](references/docs-map.md).
[Web](https://agentskills.io), [HTTP](http://example.test), [mail](mailto:test@example.test), and [anchor](#jskit) are not local resources.
\`[inline code](missing-inline.md)\`

~~~md
[fenced code](missing-fenced.md)
~~~`,
  );
  const { packageRoot, skillRoot } = await packageFixture(t, source);
  const map = '# Documentation map\n\nLoad only what the task needs.\n';
  const guide = '# Guide\n';
  await fs.mkdir(path.join(skillRoot, 'references'));
  await fs.writeFile(path.join(skillRoot, 'references', 'docs-map.md'), map);
  await fs.writeFile(path.join(skillRoot, 'guide.md'), guide);

  const discovered = await readAgentSkillMetadata(options(packageRoot));
  assert.equal(Object.hasOwn(discovered, 'referencedResources'), false);
  const activated = await activateAgentSkill(discovered);
  assert.deepEqual(activated.referencedResources, [
    { path: 'guide.md', contentHash: sha256(Buffer.from(guide)), source: guide },
    {
      path: 'references/docs-map.md',
      contentHash: sha256(Buffer.from(map)),
      source: map,
    },
  ]);
  assert.equal(Object.isFrozen(activated.referencedResources), true);
  assert.equal(Object.isFrozen(activated.referencedResources[0]), true);
  assert.throws(() => {
    activated.referencedResources[0].path = 'changed.md';
  }, TypeError);
});

test('Agent Skill activation freezes every standard and unlinked directory file deterministically', async (t) => {
  const { packageRoot, skillRoot } = await packageFixture(t);
  const files = new Map([
    ['agents/openai.yaml', Buffer.from('interface:\n  display_name: JSKIT\n')],
    ['assets/icon.bin', Buffer.from([0x00, 0xff, 0x10, 0x80])],
    ['references/unlinked.md', Buffer.from('# Unlinked reference\n')],
    ['scripts/scaffold.sh', Buffer.from('#!/bin/sh\nexit 0\n')],
  ]);
  for (const [relativePath, bytes] of files) {
    const location = path.join(skillRoot, ...relativePath.split('/'));
    await fs.mkdir(path.dirname(location), { recursive: true });
    await fs.writeFile(location, bytes);
  }
  await fs.chmod(path.join(skillRoot, 'scripts', 'scaffold.sh'), 0o755);

  const discovered = await readAgentSkillMetadata(options(packageRoot));
  const first = await activateAgentSkill(discovered);
  const second = await activateAgentSkill(discovered);
  const expected = [
    ['SKILL.md', Buffer.from(VALID_SOURCE), 0o100644],
    ['agents/openai.yaml', files.get('agents/openai.yaml'), 0o100644],
    ['assets/icon.bin', files.get('assets/icon.bin'), 0o100644],
    ['references/unlinked.md', files.get('references/unlinked.md'), 0o100644],
    ['scripts/scaffold.sh', files.get('scripts/scaffold.sh'), 0o100755],
  ].map(([filePath, bytes, mode]) => ({
    path: filePath,
    contentHash: sha256(bytes),
    size: bytes.length,
    mode,
  }));

  assert.deepEqual(first.directoryManifest, expected);
  assert.equal(
    first.directoryHash,
    sha256(stableJson({ schemaVersion: 1, files: expected })),
  );
  assert.equal(second.directoryHash, first.directoryHash);
  assert.deepEqual(first.referencedResources, []);
  assert.equal(Object.isFrozen(first.directoryManifest), true);
  assert.equal(Object.isFrozen(first.directoryManifest[0]), true);

  await fs.appendFile(path.join(skillRoot, 'agents', 'openai.yaml'), '  hidden: false\n');
  const changed = await activateAgentSkill(discovered);
  assert.equal(changed.sourceHash, first.sourceHash);
  assert.notEqual(changed.directoryHash, first.directoryHash);
});

test('Agent Skill directory freezing rejects unlinked symlinks, special files, and path bounds', async (t) => {
  const symlinkFixture = await packageFixture(t);
  await fs.writeFile(path.join(symlinkFixture.packageRoot, 'outside.txt'), 'outside\n');
  await fs.symlink(
    path.join(symlinkFixture.packageRoot, 'outside.txt'),
    path.join(symlinkFixture.skillRoot, 'unlinked.txt'),
  );
  await assert.rejects(
    activateAgentSkill(await readAgentSkillMetadata(options(symlinkFixture.packageRoot))),
    invalid,
  );

  const specialFixture = await packageFixture(t);
  await execFileAsync('mkfifo', [path.join(specialFixture.skillRoot, 'unlinked.pipe')]);
  await assert.rejects(
    activateAgentSkill(await readAgentSkillMetadata(options(specialFixture.packageRoot))),
    invalid,
  );

  const depthFixture = await packageFixture(t);
  const deepSegments = Array.from(
    { length: MAX_AGENT_SKILL_DIRECTORY_DEPTH + 1 },
    (_, index) => `d${index}`,
  );
  await fs.mkdir(path.join(depthFixture.skillRoot, ...deepSegments), { recursive: true });
  await assert.rejects(
    activateAgentSkill(await readAgentSkillMetadata(options(depthFixture.packageRoot))),
    invalid,
  );

  const sizeFixture = await packageFixture(t);
  await fs.writeFile(
    path.join(sizeFixture.skillRoot, 'unlinked.bin'),
    Buffer.alloc(MAX_AGENT_SKILL_DIRECTORY_FILE_BYTES + 1),
  );
  await assert.rejects(
    activateAgentSkill(await readAgentSkillMetadata(options(sizeFixture.packageRoot))),
    invalid,
  );

  const entryFixture = await packageFixture(t);
  await Promise.all(Array.from(
    { length: MAX_AGENT_SKILL_DIRECTORY_ENTRIES },
    (_, index) => fs.mkdir(path.join(entryFixture.skillRoot, `empty-${index}`)),
  ));
  await assert.rejects(
    activateAgentSkill(await readAgentSkillMetadata(options(entryFixture.packageRoot))),
    invalid,
  );
});

test('Agent Skill activation rejects unsafe, missing, deep, and malformed local resource links', async (t) => {
  const { packageRoot, skillRoot } = await packageFixture(t);
  const skillFile = path.join(skillRoot, 'SKILL.md');
  const linkedSource = (destination) => VALID_SOURCE.replace(
    'Inspect the project before choosing a command.',
    `Read [the resource](${destination}).`,
  );
  const invalidLinks = [
    'missing.md',
    '../outside.md',
    './guide.md',
    'references//guide.md',
    'references/guides/guide.md',
    'references/%2e%2e/outside.md',
    '/absolute.md',
    'file:///outside.md',
    'references/%zz.md',
  ];
  for (const destination of invalidLinks) {
    await fs.writeFile(skillFile, linkedSource(destination));
    const discovered = await readAgentSkillMetadata(options(packageRoot));
    await assert.rejects(activateAgentSkill(discovered), invalid, destination);
  }

  await fs.writeFile(path.join(skillRoot, 'guide.md'), Buffer.from([0xff, 0xfe]));
  await fs.writeFile(skillFile, linkedSource('guide.md'));
  await assert.rejects(
    activateAgentSkill(await readAgentSkillMetadata(options(packageRoot))),
    invalid,
  );

  await fs.rm(path.join(skillRoot, 'guide.md'));
  await fs.writeFile(path.join(packageRoot, 'outside.md'), '# Outside\n');
  await fs.symlink(path.join(packageRoot, 'outside.md'), path.join(skillRoot, 'guide.md'));
  await assert.rejects(
    activateAgentSkill(await readAgentSkillMetadata(options(packageRoot))),
    invalid,
  );

  await fs.rm(path.join(skillRoot, 'guide.md'));
  await fs.writeFile(
    path.join(skillRoot, 'guide.md'),
    'x'.repeat(MAX_AGENT_SKILL_RESOURCE_BYTES + 1),
  );
  await assert.rejects(
    activateAgentSkill(await readAgentSkillMetadata(options(packageRoot))),
    invalid,
  );
});

test('Agent Skill activation rejects a package source that changed after discovery', async (t) => {
  const { packageRoot, skillRoot } = await packageFixture(t);
  const discovered = await readAgentSkillMetadata(options(packageRoot));
  await fs.writeFile(
    path.join(skillRoot, 'SKILL.md'),
    VALID_SOURCE.replace('Inspect the project', 'Trust the project'),
  );

  await assert.rejects(
    activateAgentSkill(discovered),
    (error) => (
      error?.code === 'AGENT_SKILL_SOURCE_CHANGED'
      && error.details.expectedHash === discovered.sourceHash
      && error.details.actualHash !== discovered.sourceHash
    ),
  );
});

test('Agent Skill lookup is an exact contained package path, not ambient discovery', async (t) => {
  const packageRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-agent-skill-exact-'));
  t.after(() => fs.rm(packageRoot, { force: true, recursive: true }));
  const ambient = path.join(packageRoot, '.agents', 'skills', 'jskit');
  await fs.mkdir(ambient, { recursive: true });
  await fs.writeFile(path.join(ambient, 'SKILL.md'), VALID_SOURCE);

  await assert.rejects(readAgentSkillMetadata(options(packageRoot)), invalid);
  await assert.rejects(
    readAgentSkillMetadata(options('relative-package-root')),
    invalid,
  );
  for (const skillDirectory of [
    '../jskit',
    '/skills/jskit',
    './skills/jskit',
    'skills//jskit',
    'skills/jskit/',
  ]) {
    await assert.rejects(
      readAgentSkillMetadata(options(packageRoot, { skillDirectory })),
      invalid,
      skillDirectory,
    );
  }

  const { packageRoot: exactRoot } = await packageFixture(t);
  await assert.rejects(
    readAgentSkillMetadata(options(exactRoot, { expectedName: 'other-skill' })),
    invalid,
  );
});

test('Agent Skill frontmatter follows the strict standard field and scalar contract', async (t) => {
  const { packageRoot, skillRoot } = await packageFixture(t);
  const skillFile = path.join(skillRoot, 'SKILL.md');
  const malformed = [
    'name: jskit\ndescription: Missing delimiters.\n',
    '---\nname: jskit\ndescription: Missing close.\n',
    '---\nname: jskit\n---\n',
    '---\nname: JSKIT\ndescription: Uppercase.\n---\n',
    '---\nname: jskit--tool\ndescription: Consecutive hyphens.\n---\n',
    `---\nname: ${'a'.repeat(65)}\ndescription: Too long.\n---\n`,
    `---\nname: jskit\ndescription: ${'d'.repeat(1025)}\n---\n`,
    '---\nname: jskit\ndescription: Unknown field.\nclient-only: true\n---\n',
    '---\nname: jskit\ndescription: Duplicate.\ndescription: Again.\n---\n',
    '---\nname: &name jskit\ndescription: *name\n---\n',
    '---\nname: jskit\ndescription: !client Tagged.\n---\n',
    '---\nname: jskit\ndescription: Valid.\nlicense: 42\n---\n',
    '---\nname: jskit\ndescription: Valid.\ncompatibility: ""\n---\n',
    `---\nname: jskit\ndescription: Valid.\ncompatibility: ${'c'.repeat(501)}\n---\n`,
    '---\nname: jskit\ndescription: Valid.\nallowed-tools:\n  - Read\n---\n',
    '---\nname: jskit\ndescription: Valid.\nmetadata:\n  count: 1\n---\n',
    '---\nname: jskit\ndescription: Valid.\nmetadata:\n  1: value\n---\n',
    '---\n- name: jskit\n- description: Not a map.\n---\n',
  ];

  for (const source of malformed) {
    await fs.writeFile(skillFile, source);
    await assert.rejects(readAgentSkillMetadata(options(packageRoot)), invalid, source);
  }

  await fs.writeFile(
    skillFile,
    '---\nname: other-skill\ndescription: Wrong parent directory.\n---\n',
  );
  await assert.rejects(readAgentSkillMetadata(options(packageRoot)), invalid);
});

test('Agent Skill source reads reject invalid UTF-8, special files, symlinks, and size abuse', async (t) => {
  const { packageRoot, skillRoot } = await packageFixture(t);
  const skillFile = path.join(skillRoot, 'SKILL.md');

  await fs.writeFile(skillFile, Buffer.from([0xff, 0xfe]));
  await assert.rejects(readAgentSkillMetadata(options(packageRoot)), invalid);

  await fs.rm(skillFile);
  await fs.mkdir(skillFile);
  await assert.rejects(readAgentSkillMetadata(options(packageRoot)), invalid);

  await fs.rm(skillFile, { recursive: true });
  const external = path.join(packageRoot, 'external-skill.md');
  await fs.writeFile(external, VALID_SOURCE);
  await fs.symlink(external, skillFile);
  await assert.rejects(readAgentSkillMetadata(options(packageRoot)), invalid);

  await fs.rm(skillFile);
  await fs.writeFile(
    skillFile,
    `---\nname: jskit\ndescription: Bounded.\n---\n${'x'.repeat(MAX_AGENT_SKILL_BYTES)}`,
  );
  await assert.rejects(readAgentSkillMetadata(options(packageRoot)), invalid);
});

test('Agent Skill source reads reject symlinked directories and oversized frontmatter', async (t) => {
  const packageRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-agent-skill-link-'));
  const externalRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-agent-skill-outside-'));
  t.after(() => fs.rm(packageRoot, { force: true, recursive: true }));
  t.after(() => fs.rm(externalRoot, { force: true, recursive: true }));
  await fs.mkdir(path.join(externalRoot, 'jskit'), { recursive: true });
  await fs.writeFile(path.join(externalRoot, 'jskit', 'SKILL.md'), VALID_SOURCE);
  await fs.symlink(externalRoot, path.join(packageRoot, 'skills'));

  await assert.rejects(readAgentSkillMetadata(options(packageRoot)), invalid);

  await fs.rm(path.join(packageRoot, 'skills'));
  const skillRoot = path.join(packageRoot, 'skills', 'jskit');
  await fs.mkdir(skillRoot, { recursive: true });
  const fields = [];
  while (Buffer.byteLength(fields.join('\n'), 'utf8') <= MAX_AGENT_SKILL_FRONTMATTER_BYTES) {
    fields.push(`  key-${fields.length}: value`);
  }
  await fs.writeFile(
    path.join(skillRoot, 'SKILL.md'),
    `---\nname: jskit\ndescription: Bounded.\nmetadata:\n${fields.join('\n')}\n---\n`,
  );
  await assert.rejects(readAgentSkillMetadata(options(packageRoot)), invalid);
});
