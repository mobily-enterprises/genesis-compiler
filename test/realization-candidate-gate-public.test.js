import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { checkProgramTree } from '../src/index/check.js';
import { prepareRealizationCandidate } from '../src/index/realization-candidate.js';
import { captureGitVisibleProjectState } from '../src/index/realization-input.js';
import { sha256, stableJson } from '../src/index/utils.js';
import { createGitProject, writeFiles } from './oracle-helpers.js';

const STACK_SOURCE = `# Stack

## Provided

- Build a browser application backed by a server.

## Execution environments

### \`browser\`

- Kind: \`browser\`.
- May use: \`server\` via \`transport\`.
- Runs through browser platform APIs.

### \`server\`

- Kind: \`server\`.
- Runs in a server process.

## Environment

- No environment variables were supplied.

## Decided

- Browser-to-server interaction uses a transport boundary.
`;

const BLUEPRINT_SOURCE = `# Blueprint

## Provided

Build a greeting page backed by a greeting service.
`;

const SERVICE_SOURCE = `# Greeting service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`greet()\`

#### Parameters

* \`name\`: the recipient name as text

#### What it does

It produces a greeting for \`name\`.

#### Returns

The greeting as text.
`;

const PAGE_SOURCE = `# Greeting page

## Boundary

\`component\`

## Uses

- [\`greet()\`](@/greeting-service.md#greet)

## Provides

### \`GreetingPage\`

The browser invokes this page at \`/greeting\` and displays [\`greet()\`](@/greeting-service.md#greet).
`;

const UNRELATED_SOURCE = `# Unrelated page

## Boundary

\`component\`

## Uses

- Nothing outside this file.

## Provides

### \`UnrelatedPage\`

The browser invokes this page at \`/unrelated\` and displays unrelated content.
`;

const PROGRAM_SOURCES = {
  'genesis/greeting-page.md': PAGE_SOURCE,
  'genesis/greeting-service.md': SERVICE_SOURCE,
  'genesis/unrelated-page.md': UNRELATED_SOURCE,
};

const SELECTED_PROGRAM_PATHS = [
  'genesis/greeting-page.md',
  'genesis/greeting-service.md',
];

function receiptSource() {
  return stableJson({
    schemaVersion: 1,
    programLanguageVersion: 2,
    defaultCatalogVersion: 1,
    blueprint: {
      path: 'genesis/blueprint.md',
      contentHash: sha256(BLUEPRINT_SOURCE),
    },
    programFiles: Object.entries(PROGRAM_SOURCES)
      .map(([programPath, source]) => ({
        path: programPath,
        contentHash: sha256(source),
      })),
    defaultReferences: [],
  });
}

async function emptyCandidateRoot(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-candidate-gate-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function realizationManifest(files, boundaryEvidence) {
  return {
    schemaVersion: 1,
    files,
    modules: [
      {
        programPath: 'genesis/greeting-page.md',
        environment: 'browser',
        primary: 'src/greeting-page.js',
        auxiliaries: [],
        boundaryEvidence: boundaryEvidence.client,
        surfaces: [{
          kind: 'browser',
          identity: '/greeting',
          provideIds: ['@/greeting-page.md#greetingpage'],
        }],
      },
      {
        programPath: 'genesis/greeting-service.md',
        environment: 'server',
        primary: 'src/greeting-service.js',
        auxiliaries: [],
        boundaryEvidence: boundaryEvidence.server,
        surfaces: [{
          kind: 'http',
          identity: 'GET /api/greeting',
          provideIds: ['@/greeting-service.md#greet'],
        }],
      },
    ],
  };
}

function qualityEvidence() {
  return {
    schemaVersion: 1,
    status: 'completed',
    runId: 'candidate-gate',
    policyHash: sha256('policy'),
    beforeIdentity: sha256('before'),
    afterIdentity: sha256('after'),
    summary: 'Inspected the selected Machine source.',
    inspectedFiles: ['src/greeting-page.js', 'src/greeting-service.js'],
    changedFiles: [],
    findings: [],
  };
}

test('realization candidate rejects invalid metadata but permits unrelated incompleteness', async (t) => {
  const projectRoot = await createGitProject(t, {
    '.genesis/program.json': receiptSource(),
    'genesis/blueprint.md': BLUEPRINT_SOURCE,
    'genesis/stack.md': STACK_SOURCE,
    ...PROGRAM_SOURCES,
  }, null);
  const before = await captureGitVisibleProjectState(projectRoot);
  const input = {
    inputIdentity: sha256('candidate-gate-fixture'),
    projectFiles: before.files,
    ownership: [],
    selectedProgramPaths: SELECTED_PROGRAM_PATHS,
  };

  await writeFiles(projectRoot, {
    'src/greeting-page.js': 'export const GreetingPage = "/greeting";\n',
    'src/greeting-service.js': 'export function greet(name) { return `Hello, ${name}!`; }\n',
  });
  const after = await captureGitVisibleProjectState(projectRoot);
  const files = after.files.filter(({ path: filePath }) => (
    !filePath.startsWith('genesis/') && !filePath.startsWith('.genesis/')
  )).map(({ path: filePath, contentHash, mode }) => ({
    path: filePath,
    contentHash,
    mode,
  }));

  const invalidCandidateRoot = await emptyCandidateRoot(t);
  await assert.rejects(
    prepareRealizationCandidate({
      projectRoot,
      workRoot: projectRoot,
      candidateRoot: invalidCandidateRoot,
      input,
      manifest: realizationManifest(files, { client: [], server: [] }),
      quality: qualityEvidence(),
      verify: false,
    }),
    (error) => (
      error.code === 'REALIZATION_CANDIDATE_INVALID'
      && error.details.diagnostics.some(({ code }) => code === 'TRANSPORT_BINDING_MISSING')
    ),
  );

  const source = '/api/greeting';
  const validCandidateRoot = await emptyCandidateRoot(t);
  const candidate = await prepareRealizationCandidate({
    projectRoot,
    workRoot: projectRoot,
    candidateRoot: validCandidateRoot,
    input,
    manifest: realizationManifest(files, {
      client: [{
        kind: 'transport-client',
        source,
        symbols: ['greet()'],
        reason: 'The browser obtains its greeting through this transport resource.',
      }],
      server: [{
        kind: 'transport-server',
        source,
        symbols: ['greet()'],
        reason: 'The server exposes its greeting through this transport resource.',
      }],
    }),
    quality: qualityEvidence(),
    verify: false,
  });
  assert.equal(candidate.status, 'ready');
  assert.equal(Object.hasOwn(candidate.input, 'projectRoot'), false);

  const checked = await checkProgramTree({
    projectRoot: validCandidateRoot,
    requireRealized: false,
    writeProjections: false,
  });
  assert.equal(checked.program, 'ok');
  assert.equal(checked.machine, 'incomplete');
  assert.deepEqual(checked.unboundModules, ['genesis/unrelated-page.md']);
});
