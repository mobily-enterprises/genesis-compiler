import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  buildStackKnowledgeProjection,
  resolveStackKnowledge,
} from '../src/index/stack-knowledge.js';
import { sha256, stableJson } from '../src/index/utils.js';

const SKILL_SOURCE = `---
name: jskit
description: Build, extend, troubleshoot, verify, and review JSKIT applications.
---

Use JSKIT's package-owned generators and verification commands. Read the
[documentation map](references/docs-map.md) only when the task needs it.
`;
const SKILL_RESOURCE_SOURCE = `# Documentation map

Load only the JSKIT documentation needed for the current task.
`;
const SKILL_AGENT_SOURCE = `interface:
  display_name: JSKIT
  short_description: Work with JSKIT applications
`;
const PROFILE_SOURCE = `# Genesis technology profile: JSKIT

Map neutral Program boundaries into JSKIT-native surfaces.
`;
const NODE_SKILL_SOURCE = `---
name: nodejs
description: Build and verify standalone Node.js command-line tools and libraries.
---

Use package exports and bin entries as the public Node.js boundaries.
`;
const NODE_SKILL_AGENT_SOURCE = `interface:
  display_name: Node.js
  short_description: Work with Node.js packages
`;
const NODE_PROFILE_SOURCE = `# Genesis technology profile: Node.js

Map neutral command and library boundaries into Node.js package surfaces.
`;

async function packageRoot(t, name, version) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-stack-knowledge-'));
  await fs.writeFile(path.join(root, 'package.json'), `${JSON.stringify({ name, version })}\n`);
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  return root;
}

async function fixture(t) {
  const skillPackageRoot = await packageRoot(t, '@jskit-ai/agent-docs', '0.1.114');
  const genesisPackageRoot = await packageRoot(t, 'genesis-compiler', '0.4.5');
  await fs.mkdir(path.join(skillPackageRoot, 'skills', 'jskit'), { recursive: true });
  await fs.writeFile(
    path.join(skillPackageRoot, 'skills', 'jskit', 'SKILL.md'),
    SKILL_SOURCE,
  );
  await fs.mkdir(
    path.join(skillPackageRoot, 'skills', 'jskit', 'references'),
    { recursive: true },
  );
  await fs.writeFile(
    path.join(skillPackageRoot, 'skills', 'jskit', 'references', 'docs-map.md'),
    SKILL_RESOURCE_SOURCE,
  );
  await fs.mkdir(
    path.join(skillPackageRoot, 'skills', 'jskit', 'agents'),
    { recursive: true },
  );
  await fs.writeFile(
    path.join(skillPackageRoot, 'skills', 'jskit', 'agents', 'openai.yaml'),
    SKILL_AGENT_SOURCE,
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
    NODE_SKILL_AGENT_SOURCE,
  );
  await fs.writeFile(
    path.join(genesisPackageRoot, 'technology-profiles', 'nodejs.md'),
    NODE_PROFILE_SOURCE,
  );
  return {
    skillPackageRoot,
    genesisPackageRoot,
    packageRoots: {
      '@jskit-ai/agent-docs': skillPackageRoot,
      'genesis-compiler': genesisPackageRoot,
    },
  };
}

function hydratedStack(overrides = {}) {
  return {
    format: 'ledger',
    catalogResolved: true,
    components: [
      { id: 'jskit', agentSkill: 'jskit', technologyProfile: 'jskit' },
      { id: 'nodejs', agentSkill: 'nodejs', technologyProfile: 'nodejs' },
    ],
    ...overrides,
  };
}

test('stack knowledge resolves exact frozen package identities and activated instructions', async (t) => {
  const values = await fixture(t);
  const result = await resolveStackKnowledge(hydratedStack(), {
    packageRoots: values.packageRoots,
  });

  const directoryManifest = [
    { path: 'SKILL.md', source: SKILL_SOURCE },
    { path: 'agents/openai.yaml', source: SKILL_AGENT_SOURCE },
    { path: 'references/docs-map.md', source: SKILL_RESOURCE_SOURCE },
  ].map(({ path: filePath, source }) => ({
    path: filePath,
    contentHash: sha256(Buffer.from(source)),
    size: Buffer.byteLength(source),
    mode: 0o100644,
  }));
  const directoryHash = sha256(stableJson({
    schemaVersion: 1,
    files: directoryManifest,
  }));
  const nodeDirectoryManifest = [
    { path: 'SKILL.md', source: NODE_SKILL_SOURCE },
    { path: 'agents/openai.yaml', source: NODE_SKILL_AGENT_SOURCE },
  ].map(({ path: filePath, source }) => ({
    path: filePath,
    contentHash: sha256(Buffer.from(source)),
    size: Buffer.byteLength(source),
    mode: 0o100644,
  }));
  const nodeDirectoryHash = sha256(stableJson({
    schemaVersion: 1,
    files: nodeDirectoryManifest,
  }));
  const expectedComponents = [
    {
      component: 'jskit',
      agentSkill: {
        name: 'jskit',
        description: 'Build, extend, troubleshoot, verify, and review JSKIT applications.',
        packageName: '@jskit-ai/agent-docs',
        packageVersion: '0.1.114',
        directory: 'skills/jskit',
        path: 'skills/jskit/SKILL.md',
        contentHash: sha256(Buffer.from(SKILL_SOURCE)),
        directoryHash,
        directoryManifest,
        instructions: "Use JSKIT's package-owned generators and verification commands. Read the\n"
          + '[documentation map](references/docs-map.md) only when the task needs it.',
        referencedResources: [
          {
            path: 'references/docs-map.md',
            contentHash: sha256(Buffer.from(SKILL_RESOURCE_SOURCE)),
            source: SKILL_RESOURCE_SOURCE,
          },
        ],
        packageRoot: values.skillPackageRoot,
      },
      technologyProfile: {
        name: 'jskit',
        packageName: 'genesis-compiler',
        packageVersion: '0.4.5',
        path: 'technology-profiles/jskit.md',
        contentHash: sha256(Buffer.from(PROFILE_SOURCE)),
        instructions: '# Genesis technology profile: JSKIT\n\nMap neutral Program boundaries into JSKIT-native surfaces.',
        packageRoot: values.genesisPackageRoot,
      },
    },
    {
      component: 'nodejs',
      agentSkill: {
        name: 'nodejs',
        description: 'Build and verify standalone Node.js command-line tools and libraries.',
        packageName: 'genesis-compiler',
        packageVersion: '0.4.5',
        directory: 'skills/nodejs',
        path: 'skills/nodejs/SKILL.md',
        contentHash: sha256(Buffer.from(NODE_SKILL_SOURCE)),
        directoryHash: nodeDirectoryHash,
        directoryManifest: nodeDirectoryManifest,
        instructions: 'Use package exports and bin entries as the public Node.js boundaries.',
        referencedResources: [],
        packageRoot: values.genesisPackageRoot,
      },
      technologyProfile: {
        name: 'nodejs',
        packageName: 'genesis-compiler',
        packageVersion: '0.4.5',
        path: 'technology-profiles/nodejs.md',
        contentHash: sha256(Buffer.from(NODE_PROFILE_SOURCE)),
        instructions: '# Genesis technology profile: Node.js\n\nMap neutral command and library boundaries into Node.js package surfaces.',
        packageRoot: values.genesisPackageRoot,
      },
    },
  ];
  assert.deepEqual(result.components, expectedComponents);
  const projectedComponents = [{
    component: 'jskit',
    agentSkill: {
      name: 'jskit',
      packageName: '@jskit-ai/agent-docs',
      packageVersion: '0.1.114',
      directory: 'skills/jskit',
      path: 'skills/jskit/SKILL.md',
      contentHash: sha256(Buffer.from(SKILL_SOURCE)),
      directoryHash,
      directoryManifest,
    },
    technologyProfile: {
      name: 'jskit',
      packageName: 'genesis-compiler',
      packageVersion: '0.4.5',
      path: 'technology-profiles/jskit.md',
      contentHash: sha256(Buffer.from(PROFILE_SOURCE)),
    },
  }, {
    component: 'nodejs',
    agentSkill: {
      name: 'nodejs',
      packageName: 'genesis-compiler',
      packageVersion: '0.4.5',
      directory: 'skills/nodejs',
      path: 'skills/nodejs/SKILL.md',
      contentHash: sha256(Buffer.from(NODE_SKILL_SOURCE)),
      directoryHash: nodeDirectoryHash,
      directoryManifest: nodeDirectoryManifest,
    },
    technologyProfile: {
      name: 'nodejs',
      packageName: 'genesis-compiler',
      packageVersion: '0.4.5',
      path: 'technology-profiles/nodejs.md',
      contentHash: sha256(Buffer.from(NODE_PROFILE_SOURCE)),
    },
  }];
  const identity = { schemaVersion: 2, components: projectedComponents };
  assert.equal(result.schemaVersion, 2);
  assert.equal(result.knowledgeHash, sha256(stableJson(identity)));
  assert.deepEqual(buildStackKnowledgeProjection(result), {
    ...identity,
    knowledgeHash: result.knowledgeHash,
  });
  assert.doesNotMatch(stableJson(buildStackKnowledgeProjection(result)), /instructions|packageRoot/u);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.components), true);
  assert.equal(Object.isFrozen(result.components[0].agentSkill), true);
  assert.equal(Object.isFrozen(result.components[0].agentSkill.referencedResources), true);
  assert.equal(Object.isFrozen(result.components[0].agentSkill.referencedResources[0]), true);
  assert.throws(() => {
    result.components[0].agentSkill.instructions = 'changed';
  }, TypeError);
});

test('stack knowledge rejects JSKIT package-version drift and identities profile bytes', async (t) => {
  const values = await fixture(t);
  const first = await resolveStackKnowledge(hydratedStack(), {
    packageRoots: values.packageRoots,
  });

  await fs.writeFile(
    path.join(values.skillPackageRoot, 'package.json'),
    `${JSON.stringify({ name: '@jskit-ai/agent-docs', version: '1.2.4' })}\n`,
  );
  await assert.rejects(
    resolveStackKnowledge(hydratedStack(), {
      packageRoots: values.packageRoots,
    }),
    (error) => (
      error.code === 'STACK_KNOWLEDGE_UNAVAILABLE'
      && error.details.causeCode === 'STACK_KNOWLEDGE_PACKAGE_VERSION_MISMATCH'
      && error.details.expectedVersion === '0.1.114'
      && error.details.actualVersion === '1.2.4'
      && /@jskit-ai\/agent-docs@0\.1\.114/u.test(error.message)
    ),
  );
  await fs.writeFile(
    path.join(values.skillPackageRoot, 'package.json'),
    `${JSON.stringify({ name: '@jskit-ai/agent-docs', version: '0.1.114' })}\n`,
  );
  await fs.appendFile(
    path.join(values.genesisPackageRoot, 'technology-profiles', 'jskit.md'),
    '\nPrefer one native public surface per Program boundary.\n',
  );
  const second = await resolveStackKnowledge(hydratedStack(), {
    packageRoots: values.packageRoots,
  });

  assert.equal(second.components[0].agentSkill.packageVersion, '0.1.114');
  assert.notEqual(
    second.components[0].technologyProfile.contentHash,
    first.components[0].technologyProfile.contentHash,
  );
  assert.notEqual(second.knowledgeHash, first.knowledgeHash);
});

test('stack knowledge identity changes when an activated Agent Skill resource changes', async (t) => {
  const values = await fixture(t);
  const first = await resolveStackKnowledge(hydratedStack(), {
    packageRoots: values.packageRoots,
  });

  await fs.appendFile(
    path.join(values.skillPackageRoot, 'skills', 'jskit', 'references', 'docs-map.md'),
    '\nPrefer the narrowest relevant reference.\n',
  );
  const second = await resolveStackKnowledge(hydratedStack(), {
    packageRoots: values.packageRoots,
  });

  assert.equal(
    second.components[0].agentSkill.contentHash,
    first.components[0].agentSkill.contentHash,
  );
  assert.notEqual(
    second.components[0].agentSkill.referencedResources[0].contentHash,
    first.components[0].agentSkill.referencedResources[0].contentHash,
  );
  assert.notEqual(
    second.components[0].agentSkill.directoryHash,
    first.components[0].agentSkill.directoryHash,
  );
  assert.deepEqual(
    second.components[0].technologyProfile,
    first.components[0].technologyProfile,
  );
  assert.notEqual(second.knowledgeHash, first.knowledgeHash);
});

test('stack knowledge identity changes for an unlinked standard Agent Skill file', async (t) => {
  const values = await fixture(t);
  const first = await resolveStackKnowledge(hydratedStack(), {
    packageRoots: values.packageRoots,
  });

  await fs.appendFile(
    path.join(values.skillPackageRoot, 'skills', 'jskit', 'agents', 'openai.yaml'),
    '  default_prompt: Use JSKIT.\n',
  );
  const second = await resolveStackKnowledge(hydratedStack(), {
    packageRoots: values.packageRoots,
  });

  assert.equal(second.components[0].agentSkill.contentHash, first.components[0].agentSkill.contentHash);
  assert.deepEqual(second.components[0].agentSkill.referencedResources, first.components[0].agentSkill.referencedResources);
  assert.notEqual(second.components[0].agentSkill.directoryHash, first.components[0].agentSkill.directoryHash);
  assert.notEqual(second.knowledgeHash, first.knowledgeHash);
});

test('stack knowledge accepts only a hydrated compact ledger with exact registrations', async (t) => {
  const values = await fixture(t);
  const options = { packageRoots: values.packageRoots };
  const invalidStack = (error) => error?.code === 'STACK_KNOWLEDGE_STACK_INVALID';
  const invalidRegistration = (error) => (
    error?.code === 'STACK_KNOWLEDGE_REGISTRATION_INVALID'
  );

  await assert.rejects(
    resolveStackKnowledge(hydratedStack({ catalogResolved: false }), options),
    invalidStack,
  );
  await assert.rejects(
    resolveStackKnowledge(hydratedStack({ format: 'composed' }), options),
    invalidStack,
  );
  await assert.rejects(
    resolveStackKnowledge(hydratedStack({
      components: [
        { id: 'jskit', agentSkill: 'jskit', technologyProfile: 'jskit' },
        { id: 'jskit', agentSkill: 'jskit', technologyProfile: 'jskit' },
      ],
    }), options),
    invalidStack,
  );
  await assert.rejects(
    resolveStackKnowledge(hydratedStack({
      components: [{ id: 'jskit', agentSkill: null, technologyProfile: 'jskit' }],
    }), options),
    invalidRegistration,
  );
  await assert.rejects(
    resolveStackKnowledge(hydratedStack({
      components: [{ id: 'custom', agentSkill: 'jskit', technologyProfile: 'jskit' }],
    }), options),
    invalidRegistration,
  );
});

test('missing or invalid registered package assets fail with an actionable diagnostic', async (t) => {
  const values = await fixture(t);
  const missingRoot = path.join(values.skillPackageRoot, 'not-installed');
  await assert.rejects(
    resolveStackKnowledge(hydratedStack(), {
      packageRoots: {
        ...values.packageRoots,
        '@jskit-ai/agent-docs': missingRoot,
      },
    }),
    (error) => {
      assert.equal(error.code, 'STACK_KNOWLEDGE_UNAVAILABLE');
      assert.equal(error.details.component, 'jskit');
      assert.equal(error.details.packageName, '@jskit-ai/agent-docs');
      assert.equal(error.details.expectedVersion, '0.1.114');
      assert.equal(error.details.actualVersion, null);
      assert.equal(error.details.path, 'skills/jskit/SKILL.md');
      assert.match(
        error.message,
        /Install `@jskit-ai\/agent-docs@0\.1\.114` with that exact asset/u,
      );
      return true;
    },
  );

  await fs.writeFile(
    path.join(values.skillPackageRoot, 'package.json'),
    `${JSON.stringify({ name: 'wrong-package', version: '0.1.114' })}\n`,
  );
  await assert.rejects(
    resolveStackKnowledge(hydratedStack(), { packageRoots: values.packageRoots }),
    (error) => (
      error?.code === 'STACK_KNOWLEDGE_UNAVAILABLE'
      && error.details.causeCode === 'STACK_KNOWLEDGE_PACKAGE_INVALID'
    ),
  );
});
