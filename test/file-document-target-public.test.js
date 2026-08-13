import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { discoverConversion } from '../src/index/conversion-inventory.js';
import { validateConversionProposal } from '../src/index/conversion-plan.js';
import {
  analyzeFileDocumentSource,
  directFileDocumentTargets,
} from '../src/index/file-document.js';
import { gitContext } from '../src/index/git.js';
import { buildOwnershipManifest } from '../src/index/ownership.js';
import { pairFromRealization } from '../src/index/realization.js';
import {
  deriveDocumentAuxiliaryAnchors,
  validateRealizationProposal,
} from '../src/index/realization-builder.js';
import { resolveRealizationInput } from '../src/index/resolver.js';
import { normalizeFileDocumentIdentity } from '../src/index/public-surface.js';
import {
  verifyRealizationPublicContracts,
  verifyRealizationPublicStructure,
} from '../src/index/simple-public-verification.js';
import { readTechnologyStack } from '../src/index/stack.js';
import { sha256 } from '../src/index/utils.js';
import { validateCandidateModule } from '../src/index/validate.js';
import { createGitProject } from './oracle-helpers.js';

const PROGRAM_PATH = 'genesis/guide.md';
const PROVIDE_ID = '@/guide.md#genesisguide';
const DOCUMENT_PROGRAM = `# Product guide

## Boundary

\`document\`

## Uses

- Nothing outside this file.

## Provides

### \`GenesisGuide\`

The complete human-readable product guide.
`;

const README = `# Product guide

This is the complete guide.

- [Operating notes](docs/operating.md)
- [Integration notes](docs/integration.md)
`;

const SUPPORT = Object.freeze({
  'docs/integration.md': '# Integration notes\n\nHow a host presents the guide.\n',
  'docs/operating.md': '# Operating notes\n\nHow a person uses the product.\n',
});

function state(filePath, source) {
  return {
    path: filePath,
    contentHash: sha256(source),
    mode: 0o100644,
    bytes: Buffer.byteLength(source),
  };
}

function realizationInput() {
  return {
    inputIdentity: sha256('file-document-input'),
    request: { selectedProgramPaths: [PROGRAM_PATH] },
    programFiles: [{
      path: PROGRAM_PATH,
      source: DOCUMENT_PROGRAM,
      boundary: 'document',
      provideIds: [PROVIDE_ID],
      uses: [],
    }],
    stack: {
      executionEnvironments: [{ id: 'project', kind: 'project', dependencies: [] }],
    },
    ownership: [],
    dirtyProjectPaths: [],
    missingProjectPaths: [],
    projectFiles: [state(PROGRAM_PATH, DOCUMENT_PROGRAM)],
    substrate: { selection: null, legacyOwnership: [] },
  };
}

function documentProposal(surface = {
  kind: 'file-document',
  identity: 'README.md',
  provideIds: [PROVIDE_ID],
}) {
  return {
    schemaVersion: 1,
    status: 'ready',
    code: '',
    message: '',
    modules: [{
      programPath: PROGRAM_PATH,
      environment: 'project',
      primary: 'README.md',
      surfaces: [surface],
    }],
  };
}

function candidateFiles(extra = []) {
  return [
    state(PROGRAM_PATH, DOCUMENT_PROGRAM),
    state('README.md', README),
    ...Object.entries(SUPPORT).map(([filePath, source]) => state(filePath, source)),
    ...extra,
  ];
}

function documentAuxiliaryAnchors() {
  return new Map(Object.keys(SUPPORT).map((filePath) => [filePath, 'README.md']));
}

test('document references use one safe Markdown resolver', () => {
  const source = `# Reference forms

[Inline](docs/inline.md#section)
[Root](/docs/root.md?view=complete)
[Full][operations]
[Collapsed][]
[Shortcut]

[operations]: <docs/operations.md#running> "Operations"
[collapsed]: docs/collapsed.md
[shortcut]: docs/shortcut.md

<!-- [Commented](docs/commented.md) -->

    [Indented code](docs/indented.md)

~~~md
[Fenced code](docs/fenced.md)
~~~

\`docs/code-reference.md\`
\`[Inline code](docs/inline-code.md)\`
`;
  assert.deepEqual(directFileDocumentTargets(source, 'README.md'), [
    'docs/code-reference.md',
    'docs/collapsed.md',
    'docs/inline.md',
    'docs/operations.md',
    'docs/root.md',
    'docs/shortcut.md',
  ]);
  assert.deepEqual(
    analyzeFileDocumentSource(source).imports.map(({ source: reference }) => reference),
    [
      './docs/code-reference.md',
      './docs/collapsed.md',
      './docs/inline.md#section',
      './docs/operations.md#running',
      './docs/shortcut.md',
      '/docs/root.md?view=complete',
    ],
  );
  for (const privatePath of [
    '.genesis/private.md',
    '.genesis-builder/private.md',
    '.genesis-proposal/private.md',
    '.git/private.md',
    'genesis/private.md',
    'node_modules/private.md',
  ]) {
    assert.throws(
      () => normalizeFileDocumentIdentity(privatePath),
      /safe Markdown project file/u,
    );
  }
});

test('a document Program binds a Markdown primary and validates the complete file', async (t) => {
  const ownership = buildOwnershipManifest(PROGRAM_PATH, Object.keys(SUPPORT), {
    primaryPath: 'README.md',
  });
  const root = await createGitProject(t, {
    [PROGRAM_PATH]: DOCUMENT_PROGRAM,
    'README.md': README,
    ...SUPPORT,
  });
  const pair = pairFromRealization(root, PROGRAM_PATH, ownership);

  assert.equal(pair.target.adapter, 'document');
  assert.equal(pair.targetKind, 'document');
  await validateCandidateModule(root, pair);

  await mkdir(path.join(root, '.genesis'), { recursive: true });
  await writeFile(path.join(root, '.genesis', 'private.md'), '# Private state\n');
  await assert.rejects(
    resolveRealizationInput({
      allowImport: true,
      inputPath: '.genesis/private.md',
      projectRoot: root,
    }),
    (error) => error.code === 'UNSUPPORTED_INPUT_PATH',
  );

  await writeFile(
    path.join(root, PROGRAM_PATH),
    DOCUMENT_PROGRAM.replace(
      '- Nothing outside this file.',
      '- [`renderGuide()`](@/guide-engine.md#renderguide)',
    ),
  );
  await validateCandidateModule(root, pair, {
    allowedUnresolvedProgramProviders: ['@/guide-engine.md#renderguide'],
  });

  await writeFile(path.join(root, 'README.md'), '# Product guide\n\nNo supporting links remain.\n');
  await assert.rejects(
    validateCandidateModule(root, pair, {
      allowedUnresolvedProgramProviders: ['@/guide-engine.md#renderguide'],
    }),
    (error) => error.code === 'INVALID_IMPLEMENTATION'
      && /own exactly its directly referenced Markdown support/u.test(error.message)
      && error.details.expectedAuxiliaries.length === 0
      && error.details.observedAuxiliaries.length === 2,
  );

  await writeFile(path.join(root, 'README.md'), README);
  const integrationPath = path.join(root, 'docs', 'integration.md');
  await rm(integrationPath);
  await symlink('operating.md', integrationPath);
  await assert.rejects(
    validateCandidateModule(root, pair, {
      allowedUnresolvedProgramProviders: ['@/guide-engine.md#renderguide'],
    }),
    (error) => error.code === 'INVALID_IMPLEMENTATION',
  );
  await rm(integrationPath);
  await writeFile(integrationPath, SUPPORT['docs/integration.md']);

  await writeFile(path.join(root, 'README.md'), '# First title\n\n# Second title\n');
  await assert.rejects(
    validateCandidateModule(root, pair, {
      allowedUnresolvedProgramProviders: ['@/guide-engine.md#renderguide'],
    }),
    (error) => error.code === 'INVALID_IMPLEMENTATION'
      && /exactly one meaningful level-one title/u.test(error.message),
  );
});

test('the live Genesis guide pair owns exactly the README documents it directly names', async () => {
  const repositoryRoot = path.resolve('.');
  const supportPaths = [
    'docs/stack-piece-authoring.md',
    'docs/vibe64-app-server-integration.md',
  ];
  const sources = Object.fromEntries(await Promise.all([
    PROGRAM_PATH,
    'README.md',
    ...supportPaths,
  ].map(async (filePath) => [
    filePath,
    await readFile(path.join(repositoryRoot, filePath), 'utf8'),
  ])));
  assert.deepEqual(
    directFileDocumentTargets(sources['README.md'], 'README.md'),
    supportPaths,
  );

  const ownership = buildOwnershipManifest(PROGRAM_PATH, supportPaths, {
    primaryPath: 'README.md',
  });
  const pair = pairFromRealization(repositoryRoot, PROGRAM_PATH, ownership);
  await validateCandidateModule(repositoryRoot, pair);
});

test('conversion treats explicitly selected Markdown as document source and otherwise retains it', async (t) => {
  const root = await createGitProject(t, {
    [PROGRAM_PATH]: DOCUMENT_PROGRAM,
    'README.md': README,
    'docs/unrelated.md': '# Unrelated notes\n\nNot part of the product guide.\n',
    ...SUPPORT,
  });
  const context = await gitContext(root);
  const unscoped = await discoverConversion({ projectRoot: root, gitContext: context });
  assert.equal(
    unscoped.inventory.finalArtifacts.some(({ path: filePath }) => filePath === 'README.md'),
    true,
  );

  const selected = await discoverConversion({
    projectRoot: root,
    gitContext: context,
    paths: [PROGRAM_PATH, 'README.md'],
  });
  assert.deepEqual(
    selected.inventory.supportedUnowned
      .map(({ path: filePath }) => filePath)
      .filter((filePath) => filePath.endsWith('.md')),
    ['README.md'],
  );
  const supportedInScope = new Set(
    selected.inventory.supportedUnowned
      .filter(({ inScope }) => inScope)
      .map(({ path: filePath }) => filePath),
  );
  assert.deepEqual(
    selected.source.files
      .filter(({ boundary, boundaryKind, path: filePath }) => (
        boundary && boundaryKind === 'document' && supportedInScope.has(filePath)
      ))
      .map(({ path: filePath }) => filePath),
    ['README.md'],
  );
  const readmeEvidence = selected.source.files.find(({ path: filePath }) => (
    filePath === 'README.md'
  ));
  assert.equal(readmeEvidence.boundaryKind, 'document');
  assert.deepEqual(readmeEvidence.boundaryEvidence.map(({ kind }) => kind), ['document']);
  assert.deepEqual(
    selected.source.edges
      .filter(({ from }) => from === 'README.md')
      .map(({ to }) => to),
    ['docs/integration.md', 'docs/operating.md'],
  );
  for (const supportPath of Object.keys(SUPPORT)) {
    const supportEvidence = selected.source.files.find(({ path: filePath }) => (
      filePath === supportPath
    ));
    assert.ok(supportEvidence, supportPath);
    assert.equal(supportEvidence.boundary, false);
    assert.equal(supportEvidence.boundaryKind, null);
  }

  const documentEvidence = {
    kind: 'document',
    source: 'README.md',
    reason: 'README.md is the independently loaded product guide.',
  };
  const programEvidence = {
    kind: 'program-contract',
    source: PROGRAM_PATH,
    symbols: ['GenesisGuide'],
    reason: 'The selected Program fixes the exact guide document identity.',
  };
  const proposal = {
    schemaVersion: 5,
    status: 'ready',
    summary: 'Adopt README and its two directly linked supporting documents as one guide.',
    blueprint: '# Blueprint\n\nThe product publishes a complete human-readable guide.\n',
    modules: [{
      genesisFile: PROGRAM_PATH,
      primary: 'README.md',
      environment: 'project',
      publicBoundary: 'document',
      boundary: 'external',
      boundaryEvidence: [documentEvidence, programEvidence],
      files: [
        { source: 'README.md', target: 'README.md', role: 'primary' },
        ...Object.keys(SUPPORT).map((filePath) => ({
          source: filePath,
          target: filePath,
          role: 'auxiliary',
        })),
      ],
      publicSymbols: [{
        name: 'GenesisGuide',
        kind: 'document',
        reason: 'The selected Program names the complete product guide.',
        evidence: [programEvidence],
      }],
      publicSurfaces: [{
        kind: 'file-document',
        identity: 'README.md',
        symbols: ['GenesisGuide'],
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: 'README is the exact guide boundary and directly references both supporting documents.',
    }],
    packageBoundaryChanges: [],
    finalArtifacts: [],
    anchorExpansion: Object.keys(SUPPORT).map((filePath) => ({
      path: filePath,
      anchor: 'README.md',
      disposition: 'owned-implementation',
      evidence: [{
        kind: 'source-edge',
        source: 'README.md',
        reason: 'README directly references this supporting document.',
      }],
    })),
    unrelatedPaths: [],
    diagnostics: [],
  };
  const technologyStack = await readTechnologyStack(root);
  const validated = validateConversionProposal(proposal, selected, { technologyStack });
  assert.deepEqual(
    validated.modules[0].files.map(({ source }) => source),
    ['README.md', 'docs/integration.md', 'docs/operating.md'],
  );

  const wrongIdentity = structuredClone(proposal);
  wrongIdentity.modules[0].publicSurfaces[0].identity = 'docs/operating.md';
  assert.throws(
    () => validateConversionProposal(wrongIdentity, selected, { technologyStack }),
    (error) => error.code === 'CONVERSION_PROPOSAL_INVALID'
      && /exact module primary path/u.test(error.message)
      && error.details.primary === 'README.md',
  );

  const missingLinkedSupport = structuredClone(proposal);
  missingLinkedSupport.modules[0].files = missingLinkedSupport.modules[0].files
    .filter(({ role }) => role === 'primary');
  assert.throws(
    () => validateConversionProposal(missingLinkedSupport, selected, { technologyStack }),
    (error) => error.code === 'CONVERSION_PROPOSAL_INVALID'
      && /exactly its directly linked Markdown support/u.test(error.message)
      && error.details.expectedAuxiliaries.length === 2
      && error.details.observedAuxiliaries.length === 0,
  );

  const unrelatedDocument = structuredClone(proposal);
  unrelatedDocument.modules[0].files.push({
    source: 'docs/unrelated.md',
    target: 'docs/unrelated.md',
    role: 'auxiliary',
  });
  assert.throws(
    () => validateConversionProposal(unrelatedDocument, selected, { technologyStack }),
    (error) => error.code === 'CONVERSION_PROPOSAL_INVALID'
      && /Module source was not discovered/u.test(error.message)
      && error.details.source === 'docs/unrelated.md',
  );
});

test('realization maps the named document to README and owns only its Markdown support', () => {
  const input = realizationInput();
  const proposal = validateRealizationProposal(documentProposal(), {
    input,
    candidateFiles: candidateFiles(),
    documentAuxiliaryAnchors: documentAuxiliaryAnchors(),
  });
  assert.equal(proposal.modules[0].primary, 'README.md');
  assert.deepEqual(proposal.modules[0].auxiliaries, Object.keys(SUPPORT).sort());
  assert.deepEqual(proposal.modules[0].surfaces, [{
    kind: 'file-document',
    identity: 'README.md',
    provideIds: [PROVIDE_ID],
  }]);

  const unchangedInput = realizationInput();
  unchangedInput.projectFiles = candidateFiles();
  const unchanged = validateRealizationProposal(documentProposal(), {
    input: unchangedInput,
    candidateFiles: candidateFiles(),
    documentAuxiliaryAnchors: documentAuxiliaryAnchors(),
  });
  assert.deepEqual(
    unchanged.modules[0].auxiliaries,
    Object.keys(SUPPORT).sort(),
    'directly linked baseline documents remain owned support even when unchanged',
  );

  assert.throws(
    () => validateRealizationProposal(documentProposal({
      kind: 'document',
      identity: '/guide',
      provideIds: [PROVIDE_ID],
    }), {
      input,
      candidateFiles: candidateFiles(),
      documentAuxiliaryAnchors: documentAuxiliaryAnchors(),
    }),
    (error) => error.code === 'REALIZATION_PROPOSAL_INVALID'
      && /exactly its named document Provide/u.test(error.message),
  );

  assert.throws(
    () => validateRealizationProposal(documentProposal(), {
      input,
      candidateFiles: candidateFiles([
        state('src/unexpected.js', 'export const unexpected = true;\n'),
      ]),
      documentAuxiliaryAnchors: documentAuxiliaryAnchors(),
    }),
    (error) => error.code === 'REALIZATION_PROPOSAL_INVALID'
      && /only directly referenced Markdown supporting documents/u.test(error.message)
      && error.details.path === 'src/unexpected.js',
  );

  assert.throws(
    () => validateRealizationProposal(documentProposal(), {
      input,
      candidateFiles: candidateFiles([
        state('docs/unrelated.md', '# Unrelated notes\n'),
      ]),
      documentAuxiliaryAnchors: documentAuxiliaryAnchors(),
    }),
    (error) => error.code === 'REALIZATION_PROPOSAL_INVALID'
      && /only directly referenced Markdown supporting documents/u.test(error.message)
      && error.details.path === 'docs/unrelated.md',
  );
});

test('realization routes support to its exact document anchor and rejects ambiguous ownership', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-document-routing-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'docs'), { recursive: true });

  const referenceProgramPath = 'genesis/reference.md';
  const referenceProvideId = '@/reference.md#referenceguide';
  const referenceProgram = DOCUMENT_PROGRAM
    .replace('# Product guide', '# Reference guide')
    .replace('### `GenesisGuide`', '### `ReferenceGuide`');
  const readme = '# Product guide\n\n[Operations](/docs/operating.md#start)\n';
  const guide = '# Reference guide\n\n[Integration][details]\n\n[details]: docs/integration.md\n';
  const shared = '# Shared notes\n';
  const sources = {
    [PROGRAM_PATH]: DOCUMENT_PROGRAM,
    [referenceProgramPath]: referenceProgram,
    'README.md': readme,
    'GUIDE.md': guide,
    'docs/integration.md': SUPPORT['docs/integration.md'],
    'docs/operating.md': SUPPORT['docs/operating.md'],
    'docs/shared.md': shared,
  };
  await Promise.all(Object.entries(sources).map(async ([filePath, source]) => {
    await mkdir(path.dirname(path.join(root, filePath)), { recursive: true });
    await writeFile(path.join(root, filePath), source);
  }));
  const files = Object.entries(sources).map(([filePath, source]) => state(filePath, source));
  const input = {
    inputIdentity: sha256('multiple-file-documents'),
    request: { selectedProgramPaths: [PROGRAM_PATH, referenceProgramPath] },
    programFiles: [{
      path: PROGRAM_PATH,
      source: DOCUMENT_PROGRAM,
      boundary: 'document',
      provideIds: [PROVIDE_ID],
      uses: [],
    }, {
      path: referenceProgramPath,
      source: referenceProgram,
      boundary: 'document',
      provideIds: [referenceProvideId],
      uses: [],
    }],
    stack: {
      executionEnvironments: [{ id: 'project', kind: 'project', dependencies: [] }],
    },
    ownership: [],
    dirtyProjectPaths: [],
    missingProjectPaths: [],
    projectFiles: files,
    substrate: { selection: null, legacyOwnership: [] },
  };
  const proposal = {
    schemaVersion: 1,
    status: 'ready',
    code: '',
    message: '',
    modules: [{
      programPath: PROGRAM_PATH,
      environment: 'project',
      primary: 'README.md',
      surfaces: [{
        kind: 'file-document',
        identity: 'README.md',
        provideIds: [PROVIDE_ID],
      }],
    }, {
      programPath: referenceProgramPath,
      environment: 'project',
      primary: 'GUIDE.md',
      surfaces: [{
        kind: 'file-document',
        identity: 'GUIDE.md',
        provideIds: [referenceProvideId],
      }],
    }],
  };
  const anchors = await deriveDocumentAuxiliaryAnchors(root, proposal, files, input);
  assert.deepEqual([...anchors].sort(([left], [right]) => left.localeCompare(right)), [
    ['docs/integration.md', 'GUIDE.md'],
    ['docs/operating.md', 'README.md'],
  ]);
  const validated = validateRealizationProposal(proposal, {
    input,
    candidateFiles: files,
    documentAuxiliaryAnchors: anchors,
  });
  assert.deepEqual(
    validated.modules.map(({ primary, auxiliaries }) => ({ primary, auxiliaries })),
    [{ primary: 'README.md', auxiliaries: ['docs/operating.md'] }, {
      primary: 'GUIDE.md',
      auxiliaries: ['docs/integration.md'],
    }],
  );

  await writeFile(path.join(root, 'README.md'), '# Product guide\n\n[Shared](docs/shared.md)\n');
  await writeFile(path.join(root, 'GUIDE.md'), '# Reference guide\n\n[Shared](docs/shared.md)\n');
  await assert.rejects(
    deriveDocumentAuxiliaryAnchors(root, proposal, files, input),
    (error) => error.code === 'REALIZATION_PROPOSAL_INVALID'
      && /more than one selected document owner/u.test(error.message)
      && error.details.ambiguous[0].path === 'docs/shared.md',
  );
});

test('file-document public verification proves the exact primary and named Provide without a runtime harness', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-file-document-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'docs'), { recursive: true });
  await writeFile(path.join(root, 'README.md'), README);
  await Promise.all(Object.entries(SUPPORT).map(([filePath, source]) => (
    writeFile(path.join(root, ...filePath.split('/')), source)
  )));
  const manifest = {
    modules: [{
      programPath: PROGRAM_PATH,
      primary: 'README.md',
      auxiliaries: Object.keys(SUPPORT),
      surfaces: [{
        kind: 'file-document',
        identity: 'README.md',
        provideIds: [PROVIDE_ID],
      }],
    }],
  };
  const stack = { boundaryHarness: [], semanticDefaults: [] };
  const structure = await verifyRealizationPublicStructure({
    projectRoot: root,
    manifest,
    stack,
  });
  assert.deepEqual(structure.fileDocuments, [{
    kind: 'file-document',
    identity: 'README.md',
    reachable: true,
    evidence: { strategy: 'file-document@1', path: 'README.md' },
  }]);

  const contracts = await verifyRealizationPublicContracts({
    projectRoot: root,
    manifest,
    programFiles: [{ path: PROGRAM_PATH, source: DOCUMENT_PROGRAM }],
    stack,
  });
  assert.equal(contracts.inventories[0].strategy, 'file-document@1');
  assert.deepEqual(
    contracts.contracts.find(({ kind }) => kind === 'file-document-provide'),
    {
      kind: 'file-document-provide',
      programPath: PROGRAM_PATH,
      primary: 'README.md',
      provideId: PROVIDE_ID,
      status: 'passed',
    },
  );

  await writeFile(path.join(root, 'README.md'), '# Product guide\n\nNo supporting links remain.\n');
  await assert.rejects(
    verifyRealizationPublicContracts({
      projectRoot: root,
      manifest,
      programFiles: [{ path: PROGRAM_PATH, source: DOCUMENT_PROGRAM }],
      stack,
    }),
    (error) => error.code === 'REALIZATION_PUBLIC_CONTRACT_FAILED'
      && /direct Markdown support closure/u.test(error.message)
      && error.details.expectedAuxiliaries.length === 0
      && error.details.observedAuxiliaries.length === 2,
  );
  await writeFile(path.join(root, 'README.md'), README);

  const wrongProvide = structuredClone(manifest);
  wrongProvide.modules[0].surfaces[0].provideIds = ['@/guide.md#some-other-document'];
  await assert.rejects(
    verifyRealizationPublicContracts({
      projectRoot: root,
      manifest: wrongProvide,
      programFiles: [{ path: PROGRAM_PATH, source: DOCUMENT_PROGRAM }],
      stack,
    }),
    (error) => error.code === 'REALIZATION_PUBLIC_CONTRACT_FAILED'
      && /exact named document Provide/u.test(error.message),
  );
});
