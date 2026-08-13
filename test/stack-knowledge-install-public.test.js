import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { checkProgramTree } from '../src/index/check.js';
import { addStackPieces } from '../src/index/stack-add.js';
import { createGitProject } from './oracle-helpers.js';

const executeFile = promisify(execFile);

const SKILL_SOURCE = `---
name: jskit
description: Build and maintain JSKIT applications with JSKIT-native tooling.
---

Use the package-owned JSKIT generators.
`;

const PROFILE_SOURCE = `# Genesis technology profile: JSKIT

Map neutral Program boundaries to JSKIT-native surfaces.
`;
const NODE_SKILL_SOURCE = `---
name: nodejs
description: Build and verify standalone Node.js command-line tools and libraries.
---

Use package exports and bin entries as public boundaries.
`;
const NODE_PROFILE_SOURCE = `# Genesis technology profile: Node.js

Map neutral command and library boundaries to Node.js package surfaces.
`;

async function packageRoot(t, name, version) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-stack-install-knowledge-'));
  await fs.writeFile(path.join(root, 'package.json'), `${JSON.stringify({ name, version })}\n`);
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  return root;
}

async function knowledgeFixture(t) {
  const skillPackageRoot = await packageRoot(t, '@jskit-ai/agent-docs', '0.1.114');
  const genesisPackageRoot = await packageRoot(t, 'genesis-compiler', '6.5.4');
  const skillRoot = path.join(skillPackageRoot, 'skills', 'jskit');
  await fs.mkdir(path.join(skillRoot, 'agents'), { recursive: true });
  await fs.writeFile(path.join(skillRoot, 'SKILL.md'), SKILL_SOURCE);
  await fs.writeFile(
    path.join(skillRoot, 'agents', 'openai.yaml'),
    'interface:\n  display_name: JSKIT\n',
  );
  await fs.mkdir(path.join(genesisPackageRoot, 'technology-profiles'), { recursive: true });
  await fs.writeFile(
    path.join(genesisPackageRoot, 'technology-profiles', 'jskit.md'),
    PROFILE_SOURCE,
  );
  await fs.mkdir(
    path.join(genesisPackageRoot, 'skills', 'nodejs', 'agents'),
    { recursive: true },
  );
  await fs.writeFile(
    path.join(genesisPackageRoot, 'skills', 'nodejs', 'SKILL.md'),
    NODE_SKILL_SOURCE,
  );
  await fs.writeFile(
    path.join(genesisPackageRoot, 'skills', 'nodejs', 'agents', 'openai.yaml'),
    'interface:\n  display_name: Node.js\n',
  );
  await fs.writeFile(
    path.join(genesisPackageRoot, 'technology-profiles', 'nodejs.md'),
    NODE_PROFILE_SOURCE,
  );
  return {
    skillRoot,
    packageRoots: {
      '@jskit-ai/agent-docs': skillPackageRoot,
      'genesis-compiler': genesisPackageRoot,
    },
  };
}

test('stack install emits schema 8 with exact skill-directory, profile, substrate, and Deslop identities', async (t) => {
  const root = await createGitProject(t);
  await fs.rm(path.join(root, 'genesis', 'stack.md'));
  const fixture = await knowledgeFixture(t);

  const installed = await addStackPieces({
    packageRoots: fixture.packageRoots,
    pieces: ['jskit'],
    projectRoot: root,
  });
  assert.equal(installed.applied, true);
  const projection = JSON.parse(await fs.readFile(
    path.join(root, '.genesis', 'stack.json'),
    'utf8',
  ));
  assert.equal(projection.schemaVersion, 8);
  assert.deepEqual(projection.substrate, {
    component: 'jskit',
    strategy: 'jskit-substrate@1',
  });
  assert.match(projection.knowledgeHash, /^sha256:[0-9a-f]{64}$/u);
  const component = projection.components.find(({ id }) => id === 'jskit');
  assert.deepEqual(
    Object.keys(component.agentSkill),
    [
      'contentHash',
      'directory',
      'directoryHash',
      'directoryManifest',
      'name',
      'packageName',
      'packageVersion',
      'path',
    ],
  );
  assert.equal(component.agentSkill.name, 'jskit');
  assert.equal(component.agentSkill.packageName, '@jskit-ai/agent-docs');
  assert.equal(component.agentSkill.packageVersion, '0.1.114');
  assert.equal(component.agentSkill.directory, 'skills/jskit');
  assert.equal(component.agentSkill.path, 'skills/jskit/SKILL.md');
  assert.match(component.agentSkill.contentHash, /^sha256:[0-9a-f]{64}$/u);
  assert.match(component.agentSkill.directoryHash, /^sha256:[0-9a-f]{64}$/u);
  assert.deepEqual(
    component.agentSkill.directoryManifest.map(({ path: filePath }) => filePath),
    ['SKILL.md', 'agents/openai.yaml'],
  );
  assert.deepEqual(component.technologyProfile, {
    name: 'jskit',
    packageName: 'genesis-compiler',
    packageVersion: '6.5.4',
    path: 'technology-profiles/jskit.md',
    contentHash: component.technologyProfile.contentHash,
  });
  assert.match(component.technologyProfile.contentHash, /^sha256:[0-9a-f]{64}$/u);
  const node = projection.components.find(({ id }) => id === 'nodejs');
  assert.equal(node.agentSkill.name, 'nodejs');
  assert.equal(node.agentSkill.packageName, 'genesis-compiler');
  assert.equal(node.agentSkill.packageVersion, '6.5.4');
  assert.equal(node.agentSkill.directory, 'skills/nodejs');
  assert.deepEqual(
    node.agentSkill.directoryManifest.map(({ path: filePath }) => filePath),
    ['SKILL.md', 'agents/openai.yaml'],
  );
  assert.equal(node.technologyProfile.name, 'nodejs');
  assert.equal(node.technologyProfile.path, 'technology-profiles/nodejs.md');
  assert.doesNotMatch(JSON.stringify(projection), /instructions|packageRoot/u);
  const checked = await checkProgramTree({
    packageRoots: fixture.packageRoots,
    projectRoot: root,
    requireRealized: false,
    writeProjections: false,
  });
  assert.equal(checked.stack.projectionCurrent, true);
  assert.equal(checked.stack.projectionUpdated, false);

  const firstDirectoryHash = component.agentSkill.directoryHash;
  await fs.appendFile(
    path.join(fixture.skillRoot, 'agents', 'openai.yaml'),
    '  default_prompt: Use JSKIT.\n',
  );
  const stale = await checkProgramTree({
    packageRoots: fixture.packageRoots,
    projectRoot: root,
    requireRealized: false,
    writeProjections: false,
  });
  assert.equal(stale.stack.projectionCurrent, false);
  assert.equal(stale.stack.projectionUpdated, false);
  const refreshed = await addStackPieces({
    packageRoots: fixture.packageRoots,
    pieces: ['jskit'],
    projectRoot: root,
  });
  assert.equal(refreshed.status, 'unchanged');
  assert.equal(refreshed.applied, true);
  assert.deepEqual(refreshed.changedFiles, ['.genesis/stack.json']);
  const updated = JSON.parse(await fs.readFile(
    path.join(root, '.genesis', 'stack.json'),
    'utf8',
  ));
  assert.notEqual(
    updated.components.find(({ id }) => id === 'jskit').agentSkill.directoryHash,
    firstDirectoryHash,
  );
});

test('the public stack API resolves exact JSKIT knowledge through the normal Genesis dependency', async (t) => {
  const root = await createGitProject(t);
  const genesisEntry = new URL('../src/index.js', import.meta.url).href;
  const environment = { ...process.env };
  delete environment.NODE_PATH;
  const script = `
    import { addStack } from ${JSON.stringify(genesisEntry)};
    const result = await addStack({
      pieces: ['jskit'],
      projectRoot: ${JSON.stringify(root)},
    });
    process.stdout.write(JSON.stringify(result));
  `;
  const { stdout } = await executeFile(
    process.execPath,
    ['--input-type=module', '--eval', script],
    {
      cwd: root,
      encoding: 'utf8',
      env: environment,
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  const result = JSON.parse(stdout);
  assert.equal(result.applied, true);
  assert.equal(result.components.includes('jskit'), true);

  const projection = JSON.parse(await fs.readFile(
    path.join(root, '.genesis', 'stack.json'),
    'utf8',
  ));
  const component = projection.components.find(({ id }) => id === 'jskit');
  const installedAgentDocs = JSON.parse(await fs.readFile(
    new URL('../node_modules/@jskit-ai/agent-docs/package.json', import.meta.url),
    'utf8',
  ));
  assert.equal(component.agentSkill.packageName, '@jskit-ai/agent-docs');
  assert.equal(component.agentSkill.packageVersion, installedAgentDocs.version);
  assert.equal(component.agentSkill.directory, 'skills/jskit');
});

test('a standalone Node.js stack freezes the package-owned standard skill and profile', async (t) => {
  const root = await createGitProject(t);
  await fs.rm(path.join(root, 'genesis', 'stack.md'));

  await addStackPieces({ pieces: ['nodejs'], projectRoot: root });
  const projection = JSON.parse(await fs.readFile(
    path.join(root, '.genesis', 'stack.json'),
    'utf8',
  ));
  assert.equal(projection.schemaVersion, 8);
  assert.equal(projection.components.length, 1);
  const [nodejs] = projection.components;
  assert.equal(nodejs.id, 'nodejs');
  assert.equal(nodejs.agentSkill.name, 'nodejs');
  assert.equal(nodejs.agentSkill.packageName, 'genesis-compiler');
  assert.equal(nodejs.agentSkill.directory, 'skills/nodejs');
  assert.equal(nodejs.agentSkill.path, 'skills/nodejs/SKILL.md');
  assert.deepEqual(
    nodejs.agentSkill.directoryManifest.map(({ path: filePath }) => filePath),
    ['SKILL.md', 'agents/openai.yaml'],
  );
  assert.equal(nodejs.technologyProfile.name, 'nodejs');
  assert.equal(nodejs.technologyProfile.packageName, 'genesis-compiler');
  assert.equal(nodejs.technologyProfile.path, 'technology-profiles/nodejs.md');
  assert.match(projection.knowledgeHash, /^sha256:[0-9a-f]{64}$/u);
});

test('stack install resolves selected knowledge before preview or write acceptance', async (t) => {
  for (const write of [false, true]) {
    const root = await createGitProject(t);
    await fs.rm(path.join(root, 'genesis', 'stack.md'));
    const fixture = await knowledgeFixture(t);
    const missingRoot = path.join(fixture.skillRoot, 'missing-package-root');
    await assert.rejects(
      addStackPieces({
        packageRoots: {
          ...fixture.packageRoots,
          '@jskit-ai/agent-docs': missingRoot,
        },
        pieces: ['jskit'],
        projectRoot: root,
        write,
      }),
      (error) => error?.code === 'STACK_KNOWLEDGE_UNAVAILABLE',
    );
    await assert.rejects(
      fs.access(path.join(root, 'genesis', 'stack.md')),
      (error) => error?.code === 'ENOENT',
    );
    await assert.rejects(
      fs.access(path.join(root, '.genesis', 'stack.json')),
      (error) => error?.code === 'ENOENT',
    );
  }
});
