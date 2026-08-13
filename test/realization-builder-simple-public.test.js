import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import {
  DIRECT_CODEX_MAX_JSONL_BYTES,
} from '../src/index/direct-codex-role.js';
import { GenesisError } from '../src/index/errors.js';
import {
  REALIZATION_BUILDER_MAX_PROMPT_BYTES,
  REALIZATION_PROPOSAL_MAX_TURNS,
  proposeRealization,
  validateRealizationProposal,
} from '../src/index/realization-builder.js';
import { REALIZATION_CANDIDATE_INVENTORY_CHANGED_REASON } from '../src/index/realization-candidate.js';
import {
  inspectRealizationInput,
  inspectRealizationProposalInput,
  validateRetainedRealizationInput,
} from '../src/index/realization-input.js';
import { buildOwnershipManifest, ownershipPathFor } from '../src/index/ownership.js';
import { readBuiltinStackPiece } from '../src/index/stack-catalog.js';
import { resolveStackKnowledge } from '../src/index/stack-knowledge.js';
import { buildCodexResponseFormatSchema } from '../src/index/runner.js';
import {
  buildStackProjection,
  readTechnologyStack,
  resolveTechnologyStackSource,
} from '../src/index/stack.js';
import { sha256, stableJson } from '../src/index/utils.js';

const execFile = promisify(execFileCallback);

const BLUEPRINT_SOURCE = `# Blueprint

## Provided

Create a small greeting web application. BLUEPRINT_REALIZATION_SENTINEL
`;

const SERVICE_SOURCE = `# Greeting service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`getGreeting()\`

#### Parameters

No parameters.

#### What it does

It returns the greeting text.

#### Returns

The greeting text.
`;

const PAGE_SOURCE = `# Greeting page

## Boundary

\`component\`

## Uses

- [\`loadGreeting()\`](@/service.md#getgreeting)

## Provides

### \`GreetingPage\`

The browser invokes this page at \`/greeting\` and displays \`loadGreeting()\`.
`;

const ABOUT_SOURCE = `# About page

## Boundary

\`component\`

## Uses

- Nothing outside this file.

## Provides

### \`AboutPage\`

The browser invokes this page at \`/about\` and displays a short description of the application.
`;

const SKILL_SOURCE = `---
name: jskit
description: Scaffold, build, extend, troubleshoot, verify, and review JSKIT applications.
---

Use the native JSKIT scaffolder. Read the [exact guide](references/exact-guide.md).
`;
const SKILL_RESOURCE_SOURCE = `# Exact guide

AGENT_SKILL_RESOURCE_SENTINEL: use the package-owned scaffold command.
`;
const PROFILE_SOURCE = `# Genesis technology profile: JSKIT

TECHNOLOGY_PROFILE_SENTINEL: group each selected page into its native JSKIT surface.
`;

async function git(root, args) {
  return (await execFile('git', args, { cwd: root, encoding: 'utf8' })).stdout.trim();
}

async function put(root, relative, source, mode = null) {
  const target = path.join(root, ...relative.split('/'));
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, source);
  if (mode !== null) await (await import('node:fs/promises')).chmod(target, mode);
}

async function knowledgePackages(t) {
  const skillRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-simple-skill-'));
  const genesisRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-simple-profile-'));
  t.after(() => Promise.all([
    rm(skillRoot, { recursive: true, force: true }),
    rm(genesisRoot, { recursive: true, force: true }),
  ]));
  await put(skillRoot, 'package.json', `${JSON.stringify({
    name: '@jskit-ai/agent-docs',
    version: '0.1.114',
  })}\n`);
  await put(skillRoot, 'skills/jskit/SKILL.md', SKILL_SOURCE);
  await put(
    skillRoot,
    'skills/jskit/references/exact-guide.md',
    SKILL_RESOURCE_SOURCE,
  );
  await put(genesisRoot, 'package.json', `${JSON.stringify({
    name: 'genesis-compiler',
    version: '1.0.0',
  })}\n`);
  await put(genesisRoot, 'technology-profiles/jskit.md', PROFILE_SOURCE);
  await Promise.all([
    ['skills/nodejs/SKILL.md', new URL('../skills/nodejs/SKILL.md', import.meta.url)],
    [
      'skills/nodejs/agents/openai.yaml',
      new URL('../skills/nodejs/agents/openai.yaml', import.meta.url),
    ],
    [
      'technology-profiles/nodejs.md',
      new URL('../technology-profiles/nodejs.md', import.meta.url),
    ],
  ].map(async ([relative, source]) => put(
    genesisRoot,
    relative,
    await readFile(source, 'utf8'),
  )));
  return {
    skillRoot,
    packageRoots: {
      '@jskit-ai/agent-docs': skillRoot,
      'genesis-compiler': genesisRoot,
    },
  };
}

async function compactStackSource() {
  const [nodejs, jskit] = await Promise.all([
    readBuiltinStackPiece('nodejs'),
    readBuiltinStackPiece('jskit'),
  ]);
  return `# Stack

## Components

- \`nodejs\` from \`builtin:nodejs\` at \`${nodejs.sourceHash}\`
- \`jskit\` from \`builtin:jskit\` at \`${jskit.sourceHash}\`; requires \`nodejs\`
`;
}

function receiptSource() {
  return stableJson({
    schemaVersion: 2,
    programLanguageVersion: 2,
    defaultCatalogVersion: 1,
    blueprint: { path: 'genesis/blueprint.md', contentHash: sha256(BLUEPRINT_SOURCE) },
    programFiles: [
      { path: 'genesis/page.md', contentHash: sha256(PAGE_SOURCE) },
      { path: 'genesis/service.md', contentHash: sha256(SERVICE_SOURCE) },
    ],
    defaultReferences: [],
  });
}

async function projectFixture(t, { ownedService = false } = {}) {
  const knowledge = await knowledgePackages(t);
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-simple-realization-'));
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  const stackSource = await compactStackSource();
  const stack = await resolveTechnologyStackSource(stackSource);
  const stackKnowledge = await resolveStackKnowledge(stack, {
    packageRoots: knowledge.packageRoots,
  });
  await put(projectRoot, '.gitignore', 'node_modules/\n.genesis/ownership/\n.genesis/stack.json\n');
  await put(projectRoot, 'package.json', `${JSON.stringify({
    name: 'simple-realization-fixture',
    private: true,
    type: 'module',
  }, null, 2)}\n`);
  await put(projectRoot, 'genesis/blueprint.md', BLUEPRINT_SOURCE);
  await put(projectRoot, 'genesis/page.md', PAGE_SOURCE);
  await put(projectRoot, 'genesis/service.md', SERVICE_SOURCE);
  await put(projectRoot, 'genesis/stack.md', stackSource);
  await put(projectRoot, '.genesis/program.json', receiptSource());
  await put(
    projectRoot,
    '.genesis/stack.json',
    stableJson(buildStackProjection(stack, { knowledge: stackKnowledge })),
  );
  if (ownedService) {
    await put(projectRoot, 'src/service.js', 'export const getGreeting = () => "Hello";\n');
    const ownership = buildOwnershipManifest('genesis/service.md', [], {
      environment: 'server',
      primaryPath: 'src/service.js',
      boundaryEvidence: [
        {
          kind: 'program-contract',
          source: 'genesis/service.md',
          reason: 'The accepted service Program owns this implementation.',
        },
        {
          kind: 'transport-server',
          source: '/api/greeting',
          symbols: ['getGreeting()'],
          reason: 'The server exposes the accepted greeting Provide through GET /api/greeting.',
        },
      ],
      publicSurfaces: [{
        kind: 'http',
        identity: 'GET /api/greeting',
        provideIds: ['@/service.md#getgreeting'],
      }],
    });
    await put(
      projectRoot,
      ownershipPathFor('genesis/service.md'),
      stableJson(ownership),
    );
  }
  await git(projectRoot, ['init', '--quiet', '--initial-branch=main']);
  await git(projectRoot, ['add', '--all']);
  await git(projectRoot, [
    '-c', 'user.name=Genesis Test',
    '-c', 'user.email=genesis-test@localhost',
    'commit', '--quiet', '-m', 'fixture',
  ]);
  return { projectRoot, knowledge };
}

async function candidateFixture(t, projectRoot) {
  const candidateRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-simple-candidate-'));
  await rm(candidateRoot, { recursive: true, force: true });
  t.after(() => rm(candidateRoot, { recursive: true, force: true }));
  await execFile('git', ['clone', '--quiet', '--no-hardlinks', projectRoot, candidateRoot]);
  for (const relative of ['.genesis/stack.json', '.genesis/ownership']) {
    await cp(
      path.join(projectRoot, ...relative.split('/')),
      path.join(candidateRoot, ...relative.split('/')),
      { recursive: true, force: true },
    ).catch((error) => {
      if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
    });
  }
  return candidateRoot;
}

async function addAboutProgram(projectRoot) {
  await put(projectRoot, 'genesis/about.md', ABOUT_SOURCE);
  const receiptPath = path.join(projectRoot, '.genesis/program.json');
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
  receipt.programFiles.push({
    path: 'genesis/about.md',
    contentHash: sha256(ABOUT_SOURCE),
  });
  receipt.programFiles.sort((left, right) => (
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0
  ));
  await writeFile(receiptPath, stableJson(receipt));
  await git(projectRoot, ['add', 'genesis/about.md', '.genesis/program.json']);
  await git(projectRoot, [
    '-c', 'user.name=Genesis Test',
    '-c', 'user.email=genesis-test@localhost',
    'commit', '--quiet', '-m', 'add About Program',
  ]);
}

function withSession(
  value,
  sessionId = 'realization-builder-session',
  budget = {},
) {
  Object.defineProperty(value, 'runner', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: Object.freeze({ sessionId, ...budget }),
  });
  return value;
}

function moduleManifest(programPath, primary, surface) {
  return {
    programPath,
    environment: programPath === 'genesis/service.md' ? 'server' : 'browser',
    primary,
    surfaces: [surface],
  };
}

function completeManifest() {
  return {
    schemaVersion: 1,
    status: 'ready',
    code: '',
    message: '',
    modules: [
      moduleManifest('genesis/page.md', 'src/page.js', {
        kind: 'browser',
        identity: '/greeting',
        provideIds: ['@/page.md#greetingpage'],
      }),
      moduleManifest('genesis/service.md', 'src/service.js', {
        kind: 'http',
        identity: 'GET /api/greeting',
        provideIds: ['@/service.md#getgreeting'],
      }),
    ],
  };
}

function emptySubstrateTransition(input) {
  return {
    strategy: input.substrate.selection.strategy,
    changedPaths: [],
    transitionHash: sha256('empty-test-substrate-transition'),
    manifest: {
      schemaVersion: 1,
      strategy: input.substrate.selection.strategy,
      files: [],
    },
  };
}

function promptAuthority(prompt) {
  const start = prompt.lastIndexOf('\n\n{');
  assert.notEqual(start, -1);
  return JSON.parse(prompt.slice(start + 2));
}

async function captureInitialPrompt({ candidateRoot, knowledge, projectRoot }) {
  const stopped = new Error('initial prompt captured');
  let prompt = null;
  await assert.rejects(
    proposeRealization({
      projectRoot,
      candidateRoot,
      packageRoots: knowledge.packageRoots,
      runner: async (request) => {
        prompt = request.prompt;
        throw stopped;
      },
    }),
    (error) => error === stopped,
  );
  assert.notEqual(prompt, null);
  return prompt;
}

async function replaceBlueprint(projectRoot, source, message) {
  const receiptPath = path.join(projectRoot, '.genesis/program.json');
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
  receipt.blueprint.contentHash = sha256(source);
  await writeFile(path.join(projectRoot, 'genesis/blueprint.md'), source);
  await writeFile(receiptPath, stableJson(receipt));
  await git(projectRoot, ['add', 'genesis/blueprint.md', '.genesis/program.json']);
  await git(projectRoot, [
    '-c', 'user.name=Genesis Test',
    '-c', 'user.email=genesis-test@localhost',
    'commit', '--quiet', '-m', message,
  ]);
}

test('realization proposal schema is strict, bounded, and model-response compatible', async () => {
  const schema = JSON.parse(await readFile(
    new URL('../schemas/realization-proposal.schema.json', import.meta.url),
    'utf8',
  ));
  assert.equal(schema.type, 'object');
  assert.equal(Object.hasOwn(schema, 'oneOf'), false);
  assert.deepEqual(
    schema.required,
    ['schemaVersion', 'status', 'modules', 'code', 'message'],
  );
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.modules.maxItems, 64);
  assert.deepEqual(schema.properties.status.enum, ['ready', 'blocked']);
  assert.deepEqual(schema.$defs.module.required, [
    'programPath',
    'environment',
    'primary',
    'surfaces',
  ]);
  assert.equal(Object.hasOwn(schema.$defs.module.properties, 'auxiliaries'), false);
  assert.equal(Object.hasOwn(schema.$defs.module.properties, 'boundaryEvidence'), false);
  assert.doesNotThrow(() => buildCodexResponseFormatSchema(
    schema,
    'REALIZE_PROJECT result',
  ));
});

test('realization result discriminant is enforced after flat model schema validation', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const input = await inspectRealizationInput({
    projectRoot,
    packageRoots: knowledge.packageRoots,
  });
  assert.deepEqual(
    validateRealizationProposal({
      schemaVersion: 1,
      status: 'blocked',
      modules: [],
      code: 'RESOURCE_UNAVAILABLE',
      message: 'The selected resource is unavailable.',
    }, { input, candidateFiles: [] }),
    {
      status: 'blocked',
      code: 'RESOURCE_UNAVAILABLE',
      message: 'The selected resource is unavailable.',
    },
  );
  assert.throws(
    () => validateRealizationProposal({
      ...completeManifest(),
      code: 'SHOULD_BE_EMPTY',
    }, { input, candidateFiles: [] }),
    (error) => error.code === 'REALIZATION_PROPOSAL_INVALID'
      && /diagnostic fields/u.test(error.message),
  );
  assert.throws(
    () => validateRealizationProposal({
      schemaVersion: 1,
      status: 'blocked',
      modules: [completeManifest().modules[0]],
      code: 'RESOURCE_UNAVAILABLE',
      message: 'The selected resource is unavailable.',
    }, { input, candidateFiles: [] }),
    (error) => error.code === 'REALIZATION_PROPOSAL_INVALID'
      && /blocked realization report/u.test(error.message),
  );
});

test('realization input freezes all authority and an unchanged dirty file cannot become a primary', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const input = await inspectRealizationProposalInput({
    projectRoot,
    packageRoots: knowledge.packageRoots,
  });

  assert.deepEqual(input.request, {
    programPaths: [],
    selectedProgramPaths: ['genesis/page.md', 'genesis/service.md'],
  });
  assert.match(input.inputIdentity, /^sha256:[0-9a-f]{64}$/u);
  assert.equal(input.blueprint.source, BLUEPRINT_SOURCE);
  assert.equal(input.receipt.value.blueprint.contentHash, sha256(BLUEPRINT_SOURCE));
  assert.match(input.semanticDefaultCatalog.source, /"catalogVersion"/u);
  assert.equal(input.stack.projectionSource, stableJson(input.stack.projection));
  assert.equal(input.knowledge.components[0].agentSkill.instructions.includes('native JSKIT'), true);
  assert.equal(
    input.knowledge.components[0].agentSkill.referencedResources[0].source,
    SKILL_RESOURCE_SOURCE,
  );
  assert.match(
    input.knowledge.components[0].technologyProfile.instructions,
    /TECHNOLOGY_PROFILE_SENTINEL/u,
  );
  assert.deepEqual(input.assets.map(({ id }) => id), [
    'realization-builder',
    'realization-proposal-schema',
  ]);
  assert.equal(
    input.projectFiles.some(({ path: filePath }) => filePath === '.genesis/stack.json'),
    false,
  );
  assert.equal(Object.isFrozen(input), true);
  assert.equal(Object.isFrozen(input.knowledge.components[0].agentSkill.referencedResources[0]), true);

  const firstIdentity = input.inputIdentity;
  await put(
    projectRoot,
    'controller-only.txt',
    'CONTROLLER_ONLY_PROJECT_STATE_SENTINEL\n',
  );
  const projectStateChanged = await inspectRealizationInput({
    projectRoot,
    packageRoots: knowledge.packageRoots,
  });
  assert.notEqual(projectStateChanged.inputIdentity, firstIdentity);
  assert.equal(
    projectStateChanged.projectFiles.some(({ path: filePath }) => filePath === 'controller-only.txt'),
    true,
  );
  assert.deepEqual(projectStateChanged.dirtyProjectPaths, ['controller-only.txt']);
  const changedDirtyFiles = [
    ...projectStateChanged.projectFiles.map((file) => (
      file.path === 'controller-only.txt'
        ? { ...file, contentHash: sha256('OVERWRITTEN\n') }
        : file
    )),
    {
      path: 'src/page.js',
      contentHash: sha256('export const GreetingPage = "/greeting";\n'),
      mode: 0o100644,
    },
    {
      path: 'src/service.js',
      contentHash: sha256('export const getGreeting = () => "Hello";\n'),
      mode: 0o100644,
    },
  ];
  const dirtyClaim = completeManifest();
  const dirtyPrimary = structuredClone(dirtyClaim);
  dirtyPrimary.modules[0].primary = 'controller-only.txt';
  assert.throws(
    () => validateRealizationProposal(dirtyPrimary, {
      input: projectStateChanged,
      substrateTransition: emptySubstrateTransition(projectStateChanged),
      candidateFiles: [
        ...projectStateChanged.projectFiles,
        {
          path: 'src/page.js',
          contentHash: sha256('export const GreetingPage = "/greeting";\n'),
          mode: 0o100644,
        },
        {
          path: 'src/service.js',
          contentHash: sha256('export const getGreeting = () => "Hello";\n'),
          mode: 0o100644,
        },
      ],
    }),
    (error) => error.code === 'REALIZATION_PROPOSAL_INVALID'
      && /primary may not adopt a dirty project file/u.test(error.message)
      && error.details.path === 'controller-only.txt',
  );
  assert.throws(
    () => validateRealizationProposal(dirtyClaim, {
      input: projectStateChanged,
      candidateFiles: changedDirtyFiles,
      substrateTransition: emptySubstrateTransition(projectStateChanged),
    }),
    (error) => error.code === 'REALIZATION_PROPOSAL_INVALID'
      && /dirty project file/u.test(error.message)
      && error.details.path === 'controller-only.txt',
  );
  await writeFile(
    path.join(knowledge.skillRoot, 'skills/jskit/references/exact-guide.md'),
    `${SKILL_RESOURCE_SOURCE}\nChanged.\n`,
  );
  await assert.rejects(
    inspectRealizationInput({
      projectRoot,
      packageRoots: knowledge.packageRoots,
    }),
    (error) => error.code === 'STACK_PROJECTION_STALE',
  );
});

test('retained input accepts implementation work but rejects changed Program authority', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const input = await inspectRealizationInput({
    projectRoot,
    packageRoots: knowledge.packageRoots,
  });
  await put(projectRoot, 'src/partial.js', 'export const partial = true;\n');
  assert.equal(
    (await validateRetainedRealizationInput(projectRoot, structuredClone(input))).inputIdentity,
    input.inputIdentity,
  );
  await put(projectRoot, 'genesis/page.md', `${PAGE_SOURCE}\nChanged accepted behavior.\n`);
  await assert.rejects(
    validateRetainedRealizationInput(projectRoot, structuredClone(input)),
    (error) => error?.code === 'REALIZATION_INPUT_CHANGED',
  );
});

test('controller derives exact browser-to-server evidence and accepts more than 256 auxiliaries', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const input = await inspectRealizationInput({
    projectRoot,
    packageRoots: knowledge.packageRoots,
  });
  const generated = Array.from({ length: 257 }, (_, index) => ({
    path: `src/generated/file-${String(index).padStart(3, '0')}.js`,
    contentHash: sha256(`export const value${index} = ${index};\n`),
    mode: 0o100644,
  }));
  const proposal = validateRealizationProposal(completeManifest(), {
    input,
    substrateTransition: emptySubstrateTransition(input),
    candidateFiles: [
      ...input.projectFiles,
      {
        path: 'src/page.js',
        contentHash: sha256('export const GreetingPage = "/greeting";\n'),
        mode: 0o100644,
      },
      {
        path: 'src/service.js',
        contentHash: sha256('export const getGreeting = () => "Hello";\n'),
        mode: 0o100644,
      },
      ...generated,
    ],
  });

  assert.equal(proposal.modules[0].auxiliaries.length, 0);
  assert.deepEqual(proposal.modules[1].auxiliaries, generated.map(({ path: filePath }) => filePath));
  assert.deepEqual(proposal.modules.map(({ boundaryEvidence }) => boundaryEvidence), [
    [{
      kind: 'transport-client',
      source: '/api/greeting',
      symbols: ['loadGreeting()'],
      reason: 'Binds accepted cross-environment Uses through GET /api/greeting.',
    }],
    [{
      kind: 'transport-server',
      source: '/api/greeting',
      symbols: ['getGreeting()'],
      reason: 'Exposes accepted cross-environment Provides through GET /api/greeting.',
    }],
  ]);
});

test('realization proposal validation refuses every baseline deletion', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const input = await inspectRealizationInput({
    projectRoot,
    packageRoots: knowledge.packageRoots,
  });
  const candidateFiles = [
    ...input.projectFiles.filter(({ path: filePath }) => filePath !== 'package.json'),
    {
      path: 'src/page.js',
      contentHash: sha256('export const GreetingPage = "/greeting";\n'),
      mode: 0o100644,
    },
    {
      path: 'src/service.js',
      contentHash: sha256('export const getGreeting = () => "Hello";\n'),
      mode: 0o100644,
    },
  ];
  assert.throws(
    () => validateRealizationProposal(completeManifest(), {
      input,
      candidateFiles,
      substrateTransition: emptySubstrateTransition(input),
    }),
    (error) => error.code === 'REALIZATION_PROPOSAL_INVALID'
      && /may not delete a baseline project file/u.test(error.message)
      && error.details.path === 'package.json',
  );
});

test('selection skips owned modules and an already-owned operand is unchanged authority', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t, { ownedService: true });
  const page = await inspectRealizationInput({
    projectRoot,
    packageRoots: knowledge.packageRoots,
    programPaths: ['genesis/page.md'],
  });
  assert.deepEqual(page.request.selectedProgramPaths, ['genesis/page.md']);
  assert.equal(page.ownership[0].programPath, 'genesis/service.md');
  assert.match(page.ownership[0].source, /src\/service\.js/u);

  const service = await inspectRealizationInput({
    projectRoot,
    packageRoots: knowledge.packageRoots,
    programPaths: ['genesis/service.md'],
  });
  assert.deepEqual(service.request.selectedProgramPaths, []);
  await assert.rejects(
    inspectRealizationInput({
      projectRoot,
      packageRoots: knowledge.packageRoots,
      programPaths: ['genesis/page.md', 'genesis/service.md'],
    }),
    (error) => error.code === 'REALIZATION_INPUT_INVALID',
  );
});

test('initial authority uses lossless sorted compact JSON when pretty JSON would exceed the prompt bound', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const baselineCandidateRoot = await candidateFixture(t, projectRoot);
  const baselinePrompt = await captureInitialPrompt({
    candidateRoot: baselineCandidateRoot,
    knowledge,
    projectRoot,
  });
  const baselineAuthority = promptAuthority(baselinePrompt);
  const baselineJsonStart = baselinePrompt.lastIndexOf('\n\n{') + 2;
  const baselinePrettyPrompt = `${baselinePrompt.slice(0, baselineJsonStart)}${stableJson(baselineAuthority)}`;
  const compactBytes = Buffer.byteLength(baselinePrompt, 'utf8');
  const prettyBytes = Buffer.byteLength(baselinePrettyPrompt, 'utf8');
  const prettyOverhead = prettyBytes - compactBytes;
  assert.equal(prettyOverhead > 1, true);
  assert.equal(compactBytes < REALIZATION_BUILDER_MAX_PROMPT_BYTES, true);

  const remainingCompactBytes = Math.max(1, Math.floor(prettyOverhead / 2));
  const fillerBytes = REALIZATION_BUILDER_MAX_PROMPT_BYTES
    - compactBytes
    - remainingCompactBytes;
  assert.equal(fillerBytes > 0, true);
  const blueprintSource = `${BLUEPRINT_SOURCE}${'X'.repeat(fillerBytes)}`;
  await replaceBlueprint(
    projectRoot,
    blueprintSource,
    'make pretty realization authority exceed its bound',
  );
  const candidateRoot = await candidateFixture(t, projectRoot);
  let observedPrompt = null;
  const result = await proposeRealization({
    projectRoot,
    candidateRoot,
    packageRoots: knowledge.packageRoots,
    runner: async (request) => {
      observedPrompt = request.prompt;
      await put(candidateRoot, 'src/page.js', 'export const GreetingPage = "/greeting";\n');
      await put(candidateRoot, 'src/service.js', 'export const getGreeting = () => "Hello";\n');
      return withSession(completeManifest());
    },
  });

  assert.equal(result.status, 'ready');
  const observedBytes = Buffer.byteLength(observedPrompt, 'utf8');
  assert.equal(observedBytes, compactBytes + fillerBytes);
  assert.equal(observedBytes <= REALIZATION_BUILDER_MAX_PROMPT_BYTES, true);
  const authority = promptAuthority(observedPrompt);
  const expectedAuthority = structuredClone(baselineAuthority);
  expectedAuthority.inputIdentity = authority.inputIdentity;
  expectedAuthority.blueprint.source = blueprintSource;
  assert.deepEqual(authority, expectedAuthority);
  const jsonStart = observedPrompt.lastIndexOf('\n\n{') + 2;
  assert.equal(
    observedPrompt.slice(jsonStart),
    JSON.stringify(JSON.parse(stableJson(authority))),
  );
  const prettyPrompt = `${observedPrompt.slice(0, jsonStart)}${stableJson(authority)}`;
  assert.equal(
    Buffer.byteLength(prettyPrompt, 'utf8') > REALIZATION_BUILDER_MAX_PROMPT_BYTES,
    true,
  );
});

test('irreducibly oversized compact initial authority fails before the runner with exact bounds', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const baselineCandidateRoot = await candidateFixture(t, projectRoot);
  const baselinePrompt = await captureInitialPrompt({
    candidateRoot: baselineCandidateRoot,
    knowledge,
    projectRoot,
  });
  const baselineBytes = Buffer.byteLength(baselinePrompt, 'utf8');
  const fillerBytes = REALIZATION_BUILDER_MAX_PROMPT_BYTES;
  await replaceBlueprint(
    projectRoot,
    `${BLUEPRINT_SOURCE}${'X'.repeat(fillerBytes)}`,
    'make compact realization authority exceed its bound',
  );
  const candidateRoot = await candidateFixture(t, projectRoot);
  let runnerCalls = 0;
  await assert.rejects(
    proposeRealization({
      projectRoot,
      candidateRoot,
      packageRoots: knowledge.packageRoots,
      runner: async () => {
        runnerCalls += 1;
        assert.fail('an oversized initial prompt must fail before the runner');
      },
    }),
    (error) => {
      assert.equal(error.code, 'REALIZATION_BUILDER_PROMPT_TOO_LARGE');
      assert.deepEqual(error.details, {
        phase: 'initial',
        bytes: baselineBytes + fillerBytes,
        maximumBytes: REALIZATION_BUILDER_MAX_PROMPT_BYTES,
      });
      return true;
    },
  );
  assert.equal(runnerCalls, 0);
});

test('one REALIZE_PROJECT turn edits the private worktree and returns a controller-bound complete manifest with usage', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  await put(
    projectRoot,
    'controller-only.txt',
    'CONTROLLER_ONLY_PROJECT_STATE_SENTINEL\n',
  );
  await git(projectRoot, ['add', 'controller-only.txt']);
  await git(projectRoot, [
    '-c', 'user.name=Genesis Test',
    '-c', 'user.email=genesis-test@localhost',
    'commit', '--quiet', '-m', 'controller-only input',
  ]);
  const candidateRoot = await candidateFixture(t, projectRoot);
  const requests = [];
  const result = await proposeRealization({
    projectRoot,
    candidateRoot,
    packageRoots: knowledge.packageRoots,
    programPaths: ['genesis/page.md'],
    runner: async (request) => {
      requests.push(request);
      assert.equal(Object.isFrozen(request), true);
      assert.equal(request.mode, 'REALIZE_PROJECT');
      assert.equal(request.workspaceRoot, candidateRoot);
      assert.match(request.inputIdentity, /^sha256:[0-9a-f]{64}$/u);
      assert.deepEqual(request.allowedOutputPaths, [request.resultPath]);
      const responseSchema = JSON.parse(await readFile(request.outputSchemaPath, 'utf8'));
      assert.equal(responseSchema.type, 'object');
      assert.equal(Object.hasOwn(responseSchema, 'anyOf'), false);
      assert.deepEqual(responseSchema.properties.status.enum, ['ready', 'blocked']);
      assert.match(request.prompt, /BLUEPRINT_REALIZATION_SENTINEL/u);
      assert.doesNotMatch(request.prompt, /AGENT_SKILL_RESOURCE_SENTINEL/u);
      assert.match(request.prompt, /TECHNOLOGY_PROFILE_SENTINEL/u);
      assert.match(request.prompt, /return one complete realization proposal/u);
      assert.match(request.prompt, /bounded construction task/u);
      assert.match(request.prompt, /Do not run `npm test`/u);
      assert.match(request.prompt, /No tool-action quota applies/u);
      assert.match(request.prompt, /one bounded source-level coverage pass/u);
      assert.match(
        request.prompt,
        /every selected Program Provide's stated[\s\S]*behavior,[\s\S]*every accepted `Uses` edge[\s\S]*every named semantic default/u,
      );
      assert.match(request.prompt, /not a reason to run tests/u);
      assert.match(request.prompt, /Preserve stack-native lifecycle, readiness, and\s+inventory surfaces/u);
      assert.match(request.prompt, /they are infrastructure, not starter product behavior/u);
      assert.match(request.prompt, /Remove or\s+adapt generated tests that still name\s+any starter surface you replace/u);
      assert.match(request.prompt, /do not leave known-stale scaffold tests/u);
      assert.match(request.prompt, /activated\s+Skill references are the complete manual/u);
      assert.match(request.prompt, /empty `write_stdin` poll with `yield_time_ms: 300000`/u);
      assert.match(request.prompt, /Never invent or probe fallback credentials/u);
      assert.match(request.prompt, /inspect or manually write secret values or `.env`/u);
      assert.match(
        request.prompt,
        /exact selected package operation may manage its\s+normal ignored local environment file/u,
      );
      assert.match(request.prompt, /return the\s+schema's `blocked` result immediately/u);
      assert.match(request.prompt, /literal shell placeholder such as `\$NAME` or `\$\{NAME\}`/u);
      assert.match(request.prompt, /invoke `sudo` to bypass the\s+declared resource authority/u);
      assert.match(request.prompt, /one single-token executable name/u);
      assert.match(request.prompt, /exact\s+key in the root Node package's `package\.json#bin` map/u);
      assert.match(request.prompt, /`package\.json#scripts`[\s\S]*never a[\s\S]*substitute for `bin`/u);
      assert.match(request.prompt, /Do not return auxiliaries or boundary\s+evidence/u);
      assert.equal(
        Buffer.byteLength(request.prompt, 'utf8') <= REALIZATION_BUILDER_MAX_PROMPT_BYTES,
        true,
      );
      assert.doesNotMatch(request.prompt, /CONTROLLER_ONLY_PROJECT_STATE_SENTINEL/u);
      assert.doesNotMatch(
        request.prompt,
        /acceptedProgramReceipt|candidateInventory|projectionSource|packageRoot/u,
      );
      const authority = promptAuthority(request.prompt);
      const jskitSkill = authority.activatedKnowledge.components
        .find(({ component }) => component === 'jskit').agentSkill;
      assert.match(jskitSkill.directoryHash, /^sha256:[0-9a-f]{64}$/u);
      assert.deepEqual(jskitSkill.referencedResources, [{
        path: 'references/exact-guide.md',
        contentHash: sha256(SKILL_RESOURCE_SOURCE),
      }]);
      assert.equal(Object.hasOwn(jskitSkill.referencedResources[0], 'source'), false);
      assert.equal(
        await readFile(
          path.join(candidateRoot, jskitSkill.resourceRoot, jskitSkill.referencedResources[0].path),
          'utf8',
        ),
        SKILL_RESOURCE_SOURCE,
      );
      assert.equal(Object.hasOwn(request.availableBounds, 'modelMilliseconds'), false);
      assert.equal(request.availableBounds.jsonlBytes, DIRECT_CODEX_MAX_JSONL_BYTES);
      assert.deepEqual(Object.keys(request.availableBounds).sort(), [
        'jsonlBytes',
      ]);
      assert.equal(Object.isFrozen(request.availableBounds), true);
      assert.match(
        request.prompt,
        /Each primary\s+must be one existing regular implementation file/u,
      );
      assert.match(request.prompt, /Return only project-relative paths/u);
      assert.match(request.prompt, /Public identities must include\s+installed runtime route prefixes/u);
      assert.match(
        request.prompt,
        /Do not rerun a controller-owned\s+Prepare or Verify command/u,
      );
      await put(candidateRoot, 'src/page.js', 'export const GreetingPage = "/greeting";\n');
      await put(candidateRoot, 'src/service.js', 'export const getGreeting = () => "Hello";\n');
      await put(candidateRoot, 'src/shared-a.js', 'export const sharedA = true;\n');
      await put(candidateRoot, 'src/shared-z.js', 'export const sharedZ = true;\n');
      await request.onEvent({
        code: 'CODEX_TURN_COMPLETED',
        details: {
          usage: {
            input_tokens: 100,
            cached_input_tokens: 25,
            output_tokens: 30,
            reasoning_output_tokens: 10,
          },
        },
      });
      return withSession(completeManifest());
    },
    validateCandidate: async ({ proposal }) => {
      assert.equal(proposal.modules.length, 2);
      assert.deepEqual(proposal.modules.map((module) => ({
        programPath: module.programPath,
        auxiliaries: module.auxiliaries,
        boundaryEvidence: module.boundaryEvidence,
      })), [
        {
          programPath: 'genesis/page.md',
          auxiliaries: [],
          boundaryEvidence: [{
            kind: 'transport-client',
            source: '/api/greeting',
            symbols: ['loadGreeting()'],
            reason: 'Binds accepted cross-environment Uses through GET /api/greeting.',
          }],
        },
        {
          programPath: 'genesis/service.md',
          auxiliaries: ['src/shared-a.js', 'src/shared-z.js'],
          boundaryEvidence: [{
            kind: 'transport-server',
            source: '/api/greeting',
            symbols: ['getGreeting()'],
            reason: 'Exposes accepted cross-environment Provides through GET /api/greeting.',
          }],
        },
      ]);
      return [];
    },
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.attempts, 1);
  assert.equal(result.sessionId, 'realization-builder-session');
  assert.deepEqual(result.changedPaths, [
    'src/page.js',
    'src/service.js',
    'src/shared-a.js',
    'src/shared-z.js',
  ]);
  assert.equal(
    result.modules.some((module) => module.auxiliaries.includes('controller-only.txt')),
    false,
  );
  assert.equal(result.files.some(({ path: filePath }) => filePath === 'genesis/page.md'), false);
  assert.equal(result.files.some(({ path: filePath }) => filePath === 'src/page.js'), true);
  assert.equal(result.files.some(({ path: filePath }) => filePath.startsWith('.genesis-builder/')), false);
  assert.match(result.proposalHash, /^sha256:[0-9a-f]{64}$/u);
  assert.deepEqual(result.usage.tokenUsage, {
    measuredTurns: 1,
    inputTokens: 100,
    cachedInputTokens: 25,
    outputTokens: 30,
    reasoningOutputTokens: 10,
  });
  assert.equal(result.usage.modelTurns, 1);
  assert.equal(result.usage.repairCount, 0);
  assert.equal(result.usage.firstProposalPassed, true);
  assert.equal(requests.length, 1);
  assert.deepEqual(result.modules.map(({ programPath, primary }) => ({ programPath, primary })), [
    { programPath: 'genesis/page.md', primary: 'src/page.js' },
    { programPath: 'genesis/service.md', primary: 'src/service.js' },
  ]);
  await assert.rejects(readFile(path.join(projectRoot, 'src/page.js')), { code: 'ENOENT' });
  await assert.rejects(readFile(path.join(candidateRoot, '.genesis-builder/.gitignore')), { code: 'ENOENT' });
});

test('controller validation stabilizes a Verify-generated tracked rewrite in one model turn', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const candidateRoot = await candidateFixture(t, projectRoot);
  const initialGeneratedSource = 'declare const routes: "/books/_components";\n';
  const verifiedGeneratedSource = 'declare const routes: "/books";\n';
  let modelCalls = 0;
  let validationCalls = 0;

  const result = await proposeRealization({
    projectRoot,
    candidateRoot,
    packageRoots: knowledge.packageRoots,
    programPaths: ['genesis/page.md'],
    runner: async ({ workspaceRoot }) => {
      modelCalls += 1;
      await put(workspaceRoot, 'src/page.js', 'export const GreetingPage = "/greeting";\n');
      await put(workspaceRoot, 'src/service.js', 'export const getGreeting = () => "Hello";\n');
      await put(workspaceRoot, 'src/typed-router.d.ts', initialGeneratedSource);
      return withSession(completeManifest());
    },
    validateCandidate: async ({ candidateRoot: validatedRoot, proposal }) => {
      validationCalls += 1;
      const generated = proposal.files.find(({ path: filePath }) => (
        filePath === 'src/typed-router.d.ts'
      ));
      assert.equal(
        generated.contentHash,
        sha256(validationCalls === 1 ? initialGeneratedSource : verifiedGeneratedSource),
      );
      if (validationCalls === 1) {
        await put(validatedRoot, 'src/typed-router.d.ts', verifiedGeneratedSource);
        return [{
          code: 'REALIZATION_CANDIDATE_INVALID',
          message: 'Realization manifest file inventory differs from the exact candidate tree.',
          reason: REALIZATION_CANDIDATE_INVENTORY_CHANGED_REASON,
        }];
      }
      return [];
    },
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.attempts, 1);
  assert.equal(modelCalls, 1);
  assert.equal(validationCalls, 2);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(
    result.files.find(({ path: filePath }) => filePath === 'src/typed-router.d.ts').contentHash,
    sha256(verifiedGeneratedSource),
  );
  assert.equal(
    result.modules.find(({ programPath }) => programPath === 'genesis/service.md')
      .auxiliaries.includes('src/typed-router.d.ts'),
    true,
  );
});

test('controller validation rejects a generated inventory that never stabilizes', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const candidateRoot = await candidateFixture(t, projectRoot);
  let modelCalls = 0;
  let validationCalls = 0;

  const result = await proposeRealization({
    projectRoot,
    candidateRoot,
    packageRoots: knowledge.packageRoots,
    programPaths: ['genesis/page.md'],
    runner: async ({ workspaceRoot }) => {
      modelCalls += 1;
      await put(workspaceRoot, 'src/page.js', 'export const GreetingPage = "/greeting";\n');
      await put(workspaceRoot, 'src/service.js', 'export const getGreeting = () => "Hello";\n');
      return withSession(completeManifest());
    },
    validateCandidate: async ({ candidateRoot: validatedRoot }) => {
      validationCalls += 1;
      await put(
        validatedRoot,
        'src/typed-router.d.ts',
        `declare const validationPass: ${validationCalls};\n`,
      );
      return [{
        code: 'REALIZATION_CANDIDATE_INVALID',
        message: 'Realization manifest file inventory differs from the exact candidate tree.',
        reason: REALIZATION_CANDIDATE_INVENTORY_CHANGED_REASON,
      }];
    },
  });

  assert.equal(result.status, 'blocked');
  assert.equal(result.attempts, 1);
  assert.equal(modelCalls, 1);
  assert.equal(validationCalls, 2);
  assert.equal(result.diagnostics.length, 1);
  assert.equal(result.diagnostics[0].code, 'REALIZATION_CANDIDATE_INVALID');
  assert.match(result.diagnostics[0].message, /did not reach a stable file inventory after 2 controller passes/u);
});

test('JSKIT substrate rejections become bounded repair diagnostics', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const candidateRoot = await candidateFixture(t, projectRoot);
  const requests = [];

  const result = await proposeRealization({
    projectRoot,
    candidateRoot,
    packageRoots: knowledge.packageRoots,
    programPaths: ['genesis/page.md'],
    runner: async (request) => {
      requests.push(request);
      await put(request.workspaceRoot, 'src/page.js', 'export const GreetingPage = "/greeting";\n');
      await put(request.workspaceRoot, 'src/service.js', 'export const getGreeting = () => "Hello";\n');
      if (requests.length === 1) {
        await put(
          request.workspaceRoot,
          'src/placement.js',
          '// jskit:ui-generator.page.link:home:/greeting\n',
        );
      } else {
        await rm(path.join(request.workspaceRoot, 'src/placement.js'));
      }
      return withSession(completeManifest(), 'jskit-substrate-repair-session');
    },
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.attempts, 2);
  assert.equal(result.usage.repairCount, 1);
  assert.equal(result.usage.firstProposalPassed, false);
  assert.equal(requests.length, 2);
  assert.match(
    requests[1].prompt,
    /JSKIT_SUBSTRATE_UNSUPPORTED: JSKIT authority markers exist without \.jskit\/lock\.json/u,
  );
  assert.match(requests[1].prompt, /"path": "\.jskit\/lock\.json"/u);
});

test('an About-only prompt discloses Agent Skill reference paths and lets the builder read one on demand', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t, { ownedService: true });
  await addAboutProgram(projectRoot);
  const candidateRoot = await candidateFixture(t, projectRoot);
  const result = await proposeRealization({
    projectRoot,
    candidateRoot,
    packageRoots: knowledge.packageRoots,
    programPaths: ['genesis/about.md'],
    runner: async (request) => {
      const authority = promptAuthority(request.prompt);
      assert.deepEqual(
        authority.program.map(({ path: programPath, selected }) => ({ programPath, selected })),
        [{ programPath: 'genesis/about.md', selected: true }],
      );
      assert.doesNotMatch(request.prompt, /AGENT_SKILL_RESOURCE_SENTINEL/u);
      const skill = authority.activatedKnowledge.components
        .find(({ component }) => component === 'jskit').agentSkill;
      const [resource] = skill.referencedResources;
      assert.deepEqual(resource, {
        path: 'references/exact-guide.md',
        contentHash: sha256(SKILL_RESOURCE_SOURCE),
      });
      assert.equal(Object.hasOwn(resource, 'source'), false);
      const candidatePath = `${skill.resourceRoot}/${resource.path}`;
      assert.equal(await readFile(path.join(request.workspaceRoot, candidatePath), 'utf8'), SKILL_RESOURCE_SOURCE);
      assert.equal(await git(request.workspaceRoot, ['check-ignore', candidatePath]), candidatePath);
      await put(candidateRoot, 'src/about.js', 'export const AboutPage = "/about";\n');
      return withSession({
        schemaVersion: 1,
        status: 'ready',
        code: '',
        message: '',
        modules: [moduleManifest('genesis/about.md', 'src/about.js', {
          kind: 'browser',
          identity: '/about',
          provideIds: ['@/about.md#aboutpage'],
        })],
      });
    },
  });
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.changedPaths, ['src/about.js']);
  assert.equal(result.files.some(({ path: filePath }) => filePath.startsWith('.genesis-builder/')), false);
});

test('a targeted task view includes its owned provider but omits unrelated controller state', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t, { ownedService: true });
  await put(projectRoot, 'unrelated.txt', 'UNRELATED_TARGET_STATE_SENTINEL\n');
  await git(projectRoot, ['add', 'unrelated.txt']);
  await git(projectRoot, [
    '-c', 'user.name=Genesis Test',
    '-c', 'user.email=genesis-test@localhost',
    'commit', '--quiet', '-m', 'unrelated target state',
  ]);
  const candidateRoot = await candidateFixture(t, projectRoot);
  const result = await proposeRealization({
    projectRoot,
    candidateRoot,
    packageRoots: knowledge.packageRoots,
    programPaths: ['genesis/page.md'],
    runner: async (request) => {
      const authority = promptAuthority(request.prompt);
      assert.deepEqual(
        authority.program.map(({ path: programPath, selected }) => ({ programPath, selected })),
        [
          { programPath: 'genesis/page.md', selected: true },
          { programPath: 'genesis/service.md', selected: false },
        ],
      );
      assert.deepEqual(
        authority.existingOwnership.map(({ programPath }) => programPath),
        ['genesis/service.md'],
      );
      assert.doesNotMatch(request.prompt, /UNRELATED_TARGET_STATE_SENTINEL/u);
      await put(candidateRoot, 'src/page.js', 'export const GreetingPage = "/greeting";\n');
      return withSession({
        schemaVersion: 1,
        status: 'ready',
        code: '',
        message: '',
        modules: [completeManifest().modules[0]],
      });
    },
  });
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.changedPaths, ['src/page.js']);
  assert.deepEqual(result.modules[0].boundaryEvidence, [{
    kind: 'transport-client',
    source: '/api/greeting',
    symbols: ['loadGreeting()'],
    reason: 'Binds accepted cross-environment Uses through GET /api/greeting.',
  }]);
});

test('deterministic diagnostics repair the same private worktree in one preserved session', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const candidateRoot = await candidateFixture(t, projectRoot);
  const requests = [];
  const cumulativeUsage = [
    {
      input_tokens: 100,
      cached_input_tokens: 20,
      output_tokens: 30,
      reasoning_output_tokens: 10,
    },
    {
      input_tokens: 180,
      cached_input_tokens: 50,
      output_tokens: 55,
      reasoning_output_tokens: 18,
    },
    {
      input_tokens: 260,
      cached_input_tokens: 90,
      output_tokens: 80,
      reasoning_output_tokens: 25,
    },
  ];
  const result = await proposeRealization({
    projectRoot,
    candidateRoot,
    packageRoots: knowledge.packageRoots,
    programPaths: ['genesis/page.md'],
    runner: async (request) => {
      requests.push(request);
      if (request.turn === 1) {
        await put(candidateRoot, 'src/page.js', 'export const GreetingPage = "/greeting";\n');
        await put(candidateRoot, 'src/service.js', 'export const getGreeting = () => "Hello";\n');
      } else {
        assert.equal(
          request.availableBounds.jsonlBytes,
          DIRECT_CODEX_MAX_JSONL_BYTES - 200,
        );
        assert.equal(Object.hasOwn(request.availableBounds, 'modelMilliseconds'), false);
      }
      await request.onEvent({
        code: 'CODEX_TURN_COMPLETED',
        details: { usage: cumulativeUsage[request.turn - 1] },
      });
      const manifest = completeManifest();
      if (request.turn === 1) {
        manifest.modules[0].primary = 'src/missing.js';
      } else if (request.turn === 2) {
        manifest.modules[1].primary = 'src/page.js';
      }
      return withSession(
        manifest,
        'realization-builder-session',
        request.turn === 1
          ? {
            modelStartedActions: 3,
            commandToolActions: 2,
            fileChangeActions: 1,
            jsonlBytes: 200,
            toolResultBytes: 128,
          }
          : {},
      );
    },
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.attempts, 3);
  assert.equal(requests[0].sessionId, null);
  assert.equal(requests[1].sessionId, 'realization-builder-session');
  assert.equal(requests[2].sessionId, 'realization-builder-session');
  assert.equal(requests[0].workspaceRoot, requests[2].workspaceRoot);
  assert.match(requests[1].prompt, /claims a primary absent from the candidate/u);
  assert.match(requests[2].prompt, /installed realization primary must have exactly one selected owner/u);
  assert.doesNotMatch(requests[1].prompt, /AGENT_SKILL_RESOURCE_SENTINEL/u);
  assert.equal(result.usage.repairCount, 2);
  assert.equal(result.usage.firstProposalPassed, false);
  assert.deepEqual(result.usage.activity, {
    modelStartedActions: 3,
    commandToolActions: 2,
    fileChangeActions: 1,
    toolResultBytes: 128,
  });
  assert.deepEqual(result.usage.tokenUsage, {
    measuredTurns: 3,
    inputTokens: 260,
    cachedInputTokens: 90,
    outputTokens: 80,
    reasoningOutputTokens: 25,
  });
});

test('a retained workspace falls back to one fresh session when exact resume is unavailable', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const candidateRoot = await candidateFixture(t, projectRoot);
  await put(candidateRoot, 'src/retained.js', 'export const retained = true;\n');
  const requests = [];
  const events = [];
  const result = await proposeRealization({
    projectRoot,
    candidateRoot,
    packageRoots: knowledge.packageRoots,
    initialSessionId: 'retained-thread',
    resume: true,
    onEvent: async (event) => events.push(event),
    runner: async (request) => {
      requests.push(request);
      assert.equal(await readFile(path.join(candidateRoot, 'src/retained.js'), 'utf8'), (
        'export const retained = true;\n'
      ));
      if (request.sessionId === 'retained-thread') {
        throw new GenesisError(
          'CODEX_APP_SERVER_SESSION_RESUME_FAILED',
          'The retained thread is unavailable.',
        );
      }
      assert.equal(request.sessionId, null);
      await put(candidateRoot, 'src/page.js', 'export const page = true;\n');
      await put(candidateRoot, 'src/service.js', 'export const service = true;\n');
      return withSession(completeManifest(), 'fresh-thread');
    },
  });
  assert.equal(result.status, 'ready');
  assert.equal(result.sessionId, 'fresh-thread');
  assert.deepEqual(requests.map(({ sessionId }) => sessionId), ['retained-thread', null]);
  assert.equal(requests[0].workspaceRoot, candidateRoot);
  assert.equal(requests[1].workspaceRoot, candidateRoot);
  assert.equal(
    events.some(({ code }) => code === 'REALIZATION_SESSION_ROLLED_OVER'),
    true,
  );
});

test('framework-reported activity and output bytes are informational', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const candidateRoot = await candidateFixture(t, projectRoot);
  const result = await proposeRealization({
    projectRoot,
    candidateRoot,
    packageRoots: knowledge.packageRoots,
    programPaths: ['genesis/page.md'],
    runner: async () => {
      await put(candidateRoot, 'src/page.js', 'export const GreetingPage = "/greeting";\n');
      await put(candidateRoot, 'src/service.js', 'export const getGreeting = () => "Hello";\n');
      return withSession(completeManifest(), 'framework-owned-session', {
        modelStartedActions: 10_000,
        commandToolActions: 9_000,
        fileChangeActions: 1_000,
        jsonlBytes: DIRECT_CODEX_MAX_JSONL_BYTES + 1,
        toolResultBytes: 300_000,
      });
    },
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.attempts, 1);
  assert.deepEqual(result.usage.activity, {
    modelStartedActions: 10_000,
    commandToolActions: 9_000,
    fileChangeActions: 1_000,
    toolResultBytes: 300_000,
  });
  assert.equal(result.usage.budget.observed.jsonlBytes, DIRECT_CODEX_MAX_JSONL_BYTES + 1);
  assert.equal(Object.hasOwn(result.usage.budget.limits, 'modelMilliseconds'), false);
  assert.equal(Object.hasOwn(result.usage.budget.observed, 'modelMilliseconds'), false);
  assert.equal(Object.hasOwn(result.usage.budget.limits, 'toolResultBytes'), false);
  assert.equal(Object.hasOwn(result.usage.budget.observed, 'toolResultBytes'), false);
  assert.equal(result.usage.modelMilliseconds >= 0, true);
});

test('an unchanged already-owned target uses zero model turns', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t, { ownedService: true });
  const candidateRoot = await candidateFixture(t, projectRoot);
  const result = await proposeRealization({
    projectRoot,
    candidateRoot,
    packageRoots: knowledge.packageRoots,
    programPaths: ['genesis/service.md'],
    runner: async () => assert.fail('unchanged realization must not call the model'),
  });
  assert.equal(result.status, 'unchanged');
  assert.equal(result.attempts, 0);
  assert.equal(result.usage.modelTurns, 0);
  assert.equal(result.usage.tokenUsage, null);
});

test('ready fails if an exact Agent Skill resource changes during the builder turn', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const candidateRoot = await candidateFixture(t, projectRoot);
  await assert.rejects(
    proposeRealization({
      projectRoot,
      candidateRoot,
      packageRoots: knowledge.packageRoots,
      runner: async () => {
        await put(candidateRoot, 'src/page.js', 'export const GreetingPage = "/greeting";\n');
        await put(candidateRoot, 'src/service.js', 'export const getGreeting = () => "Hello";\n');
        await writeFile(
          path.join(knowledge.skillRoot, 'skills/jskit/references/exact-guide.md'),
          `${SKILL_RESOURCE_SOURCE}\nChanged during generation.\n`,
        );
        return withSession(completeManifest());
      },
    }),
    (error) => error.code === 'REALIZATION_BUILDER_INPUT_CHANGED',
  );
});

test('a changed private Agent Skill reference is rejected and refreshed before repair', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const candidateRoot = await candidateFixture(t, projectRoot);
  let calls = 0;
  const requests = [];
  const result = await proposeRealization({
    projectRoot,
    candidateRoot,
    packageRoots: knowledge.packageRoots,
    runner: async (request) => {
      calls += 1;
      const authority = promptAuthority(request.turn === 1 ? request.prompt : requests[0]);
      const skill = authority.activatedKnowledge.components
        .find(({ component }) => component === 'jskit').agentSkill;
      const resourcePath = path.join(
        request.workspaceRoot,
        skill.resourceRoot,
        skill.referencedResources[0].path,
      );
      assert.equal(await readFile(resourcePath, 'utf8'), SKILL_RESOURCE_SOURCE);
      if (request.turn === 1) {
        requests.push(request.prompt);
        await put(candidateRoot, 'src/page.js', 'export const GreetingPage = "/greeting";\n');
        await put(candidateRoot, 'src/service.js', 'export const getGreeting = () => "Hello";\n');
        await rm(resourcePath);
        await writeFile(resourcePath, 'changed private reference\n');
      } else {
        assert.match(request.prompt, /controller-owned Agent Skill resources/u);
      }
      return withSession(completeManifest());
    },
  });
  assert.equal(result.status, 'ready');
  assert.equal(result.attempts, 2);
  assert.equal(calls, 2);
});

test('a large linked Agent Skill resource stays out of the prompt and remains available on demand', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const candidateRoot = await candidateFixture(t, projectRoot);
  const largeResource = `${SKILL_RESOURCE_SOURCE}\nLARGE_RESOURCE_ONLY_SENTINEL\n${'X'.repeat(REALIZATION_BUILDER_MAX_PROMPT_BYTES)}\n`;
  await writeFile(
    path.join(knowledge.skillRoot, 'skills/jskit/references/exact-guide.md'),
    largeResource,
  );
  const stack = await readTechnologyStack(projectRoot);
  const stackKnowledge = await resolveStackKnowledge(stack, {
    packageRoots: knowledge.packageRoots,
  });
  const projectionSource = stableJson(buildStackProjection(stack, {
    knowledge: stackKnowledge,
  }));
  await put(projectRoot, '.genesis/stack.json', projectionSource);
  await put(candidateRoot, '.genesis/stack.json', projectionSource);
  let calls = 0;
  const result = await proposeRealization({
    projectRoot,
    candidateRoot,
    packageRoots: knowledge.packageRoots,
    runner: async (request) => {
      calls += 1;
      assert.equal(
        Buffer.byteLength(request.prompt, 'utf8') <= REALIZATION_BUILDER_MAX_PROMPT_BYTES,
        true,
      );
      assert.doesNotMatch(request.prompt, /LARGE_RESOURCE_ONLY_SENTINEL/u);
      const skill = promptAuthority(request.prompt).activatedKnowledge.components
        .find(({ component }) => component === 'jskit').agentSkill;
      assert.equal(
        await readFile(path.join(request.workspaceRoot, skill.resourceRoot, skill.referencedResources[0].path), 'utf8'),
        largeResource,
      );
      await put(candidateRoot, 'src/page.js', 'export const GreetingPage = "/greeting";\n');
      await put(candidateRoot, 'src/service.js', 'export const getGreeting = () => "Hello";\n');
      return withSession(completeManifest());
    },
  });
  assert.equal(result.status, 'ready');
  assert.equal(calls, 1);
});

test('repeated deterministic failure stops early and proposal validation enforces complete selection', async (t) => {
  const { projectRoot, knowledge } = await projectFixture(t);
  const candidateRoot = await candidateFixture(t, projectRoot);
  let calls = 0;
  const result = await proposeRealization({
    projectRoot,
    candidateRoot,
    packageRoots: knowledge.packageRoots,
    programPaths: ['genesis/page.md'],
    runner: async () => {
      calls += 1;
      await put(candidateRoot, 'src/page.js', 'export const GreetingPage = "/greeting";\n');
      await put(candidateRoot, 'src/service.js', 'export const getGreeting = () => "Hello";\n');
      const manifest = completeManifest();
      manifest.modules[0].auxiliaries = [];
      return withSession(manifest);
    },
  });
  assert.equal(result.status, 'blocked');
  assert.equal(result.attempts, 2);
  assert.equal(calls, 2);
  assert.equal(result.attempts < REALIZATION_PROPOSAL_MAX_TURNS, true);

  const input = await inspectRealizationInput({
    projectRoot,
    packageRoots: knowledge.packageRoots,
    programPaths: ['genesis/page.md'],
  });
  assert.throws(
    () => validateRealizationProposal({
      schemaVersion: 1,
      status: 'ready',
      code: '',
      message: '',
      modules: [completeManifest().modules[0]],
    }, {
      input,
      candidateFiles: result.files,
    }),
    (error) => error.code === 'REALIZATION_PROPOSAL_INVALID'
      && /exactly cover/u.test(error.message),
  );
});
