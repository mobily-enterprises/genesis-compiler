import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  PROGRAM_PROPOSAL_MAX_FILE_BYTES,
  PROGRAM_PROPOSAL_MAX_FILES,
  PROGRAM_PROPOSAL_MAX_OPERATIONS,
  PROGRAM_PROPOSAL_MAX_TOTAL_BYTES,
  PROGRAM_PROPOSAL_MAX_TURNS,
  inspectProgramProposalInput,
  proposeProgram,
  validateCompleteProgramProposal,
  validateProgramProposal,
} from '../src/index/program-proposer.js';
import {
  isDiscoverableProgramPath,
  isNeutralProgramProposalPath,
} from '../src/index/program-paths.js';
import {
  DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES,
  DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS,
} from '../src/index/direct-codex-role.js';
import { buildCodexResponseFormatSchema } from '../src/index/runner.js';

const blueprintSource = `# Blueprint

Create a greeting application. BLUEPRINT_PRODUCT_SENTINEL
`;

const serviceSource = `# Greeting service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`greet()\`

#### Parameters

* \`name\`: Name to greet.

#### What it does

It returns a greeting for \`name\`.

#### Returns

The greeting text.
`;

const pageSource = `# Home page

## Boundary

\`component\`

## Uses

- Nothing outside this file.

## Provides

### \`HomePage\`

The browser invokes this page at \`/home\`.
`;

const unresolvedPageSource = pageSource.replace(
  '- Nothing outside this file.',
  '- [`missing()`](@/missing.md#missing)',
);

const unknownDefaultSource = pageSource.replace(
  'The browser invokes this page at `/home`.',
  'The browser invokes this page at `/home`.\n\nIt uses an [unknown behavior](default:unknown.behavior@1).',
);

const missingBoundarySource = pageSource.replace('## Boundary\n\n`component`\n\n', '');

const implementationSpecificPageSource = pageSource.replace(
  'The browser invokes this page at `/home`.',
  'The page is implemented as a Vue component.',
);

function proposal(files, {
  deletes = [],
  replacements = [],
  rewrites = [],
  schemaVersion = 3,
  strategy = 'incremental',
} = {}) {
  const operations = [
    ...Object.entries(files).map(([filePath, source]) => ({
      action: 'write',
      path: filePath,
      source,
    })),
    ...rewrites.map(({ path: filePath, source }) => ({
      action: 'rewrite',
      path: filePath,
      source,
    })),
    ...replacements.map(({ path: filePath, before, after }) => ({
      action: 'replace',
      path: filePath,
      before,
      after,
    })),
    ...deletes.map((filePath) => ({ action: 'delete', path: filePath })),
  ].sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
  return {
    schemaVersion,
    strategy,
    operations,
  };
}

function complete(files) {
  return Object.entries(files).map(([filePath, source]) => ({ path: filePath, source }));
}

function withSession(value, sessionId = 'author-program-session', budget = {}) {
  Object.defineProperty(value, 'runner', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: Object.freeze({ sessionId, ...budget }),
  });
  return value;
}

async function fixture(t, { currentProgram = null } = {}) {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-program-proposer-project-'));
  const privateRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-program-proposer-private-'));
  t.after(() => Promise.all([
    rm(projectRoot, { recursive: true, force: true }),
    rm(privateRoot, { recursive: true, force: true }),
  ]));
  await mkdir(path.join(projectRoot, 'genesis'), { recursive: true });
  await mkdir(path.join(projectRoot, 'src'), { recursive: true });
  await writeFile(path.join(projectRoot, 'genesis/blueprint.md'), blueprintSource);
  await writeFile(
    path.join(projectRoot, 'genesis/stack.md'),
    '# Stack\n\nSTACK_TECHNOLOGY_SENTINEL\n',
  );
  await writeFile(
    path.join(projectRoot, 'src/private.js'),
    'export const SOURCE_IMPLEMENTATION_SENTINEL = true;\n',
  );
  if (currentProgram) {
    await writeFile(path.join(projectRoot, 'genesis/greeting.md'), currentProgram);
  }
  return { projectRoot, privateRoot };
}

test('Program operation schema and validator enforce exact bounded canonical output', async () => {
  const schema = JSON.parse(await readFile(
    new URL('../schemas/program-proposal.schema.json', import.meta.url),
    'utf8',
  ));
  assert.deepEqual(schema.required, ['schemaVersion', 'strategy', 'operations']);
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.schemaVersion.const, 3);
  assert.equal(schema.properties.operations.maxItems, PROGRAM_PROPOSAL_MAX_OPERATIONS);
  const operationSchemas = Object.fromEntries(schema.properties.operations.items.oneOf.map((item) => (
    [item.properties.action.const, item]
  )));
  assert.deepEqual(Object.keys(operationSchemas).sort(), ['delete', 'rewrite', 'write']);
  assert.equal(
    operationSchemas.rewrite.properties.source.maxLength,
    PROGRAM_PROPOSAL_MAX_FILE_BYTES,
  );
  assert.equal(operationSchemas.write.properties.source.maxLength, PROGRAM_PROPOSAL_MAX_FILE_BYTES);
  assert.equal(operationSchemas.rewrite.additionalProperties, false);
  assert.deepEqual(operationSchemas.rewrite.required, ['action', 'path', 'source']);
  const legacyProgramPath = 'genesis/src/HomePage.vue.md';
  assert.equal(new RegExp(
    operationSchemas.rewrite.properties.path.pattern,
    'u',
  ).test(legacyProgramPath), true);
  assert.equal(new RegExp(
    operationSchemas.delete.properties.path.pattern,
    'u',
  ).test(legacyProgramPath), true);
  const responseSchema = buildCodexResponseFormatSchema(schema, 'AUTHOR_PROGRAM result');
  assert.deepEqual(responseSchema.required, ['schemaVersion', 'strategy', 'operations']);
  assert.deepEqual(
    responseSchema.properties.operations.items.anyOf.map((item) => (
      item.properties.action.const
    )),
    ['rewrite', 'write', 'delete'],
  );
  assert.equal(responseSchema.properties.operations.items.anyOf.some((item) => (
    Object.hasOwn(item.properties, 'before') || Object.hasOwn(item.properties, 'after')
  )), false);

  const validated = validateProgramProposal(proposal({
    'genesis/home-page.md': pageSource,
  }));
  assert.equal(validated.operations[0].path, 'genesis/home-page.md');
  assert.equal(validated.strategy, 'incremental');
  assert.equal(Object.isFrozen(validated.operations[0]), true);
  assert.doesNotThrow(() => validateProgramProposal(proposal({
    'genesis/a-b.md': pageSource,
    'genesis/a.b.md': pageSource,
    'genesis/a_b.md': pageSource,
  })));
  const largeSide = 'x'.repeat(200 * 1024);
  const boundedLegacyEnvelope = validateProgramProposal(proposal({}, {
    replacements: ['a', 'b'].map((name) => ({
      path: `genesis/${name}.md`,
      before: largeSide,
      after: largeSide.replace(/^x/u, name),
    })),
    schemaVersion: 2,
  }));
  assert.equal(boundedLegacyEnvelope.schemaVersion, 2);
  assert.equal(boundedLegacyEnvelope.inputBytes, largeSide.length * 2);
  assert.equal(boundedLegacyEnvelope.outputBytes, largeSide.length * 2);
  assert.throws(
    () => validateProgramProposal(proposal({}, {
      replacements: ['a', 'b', 'c'].map((name) => ({
        path: `genesis/${name}.md`,
        before: largeSide,
        after: largeSide.replace(/^x/u, name),
      })),
      schemaVersion: 2,
    })),
    (error) => (
      error.code === 'PROGRAM_PROPOSAL_INVALID'
      && /combined total size limit/u.test(error.message)
    ),
  );
  const largeRewriteEnvelope = validateProgramProposal(proposal({}, {
    rewrites: ['a', 'b', 'c'].map((name) => ({
      path: `genesis/${name}.md`,
      source: largeSide.replace(/^x/u, name),
    })),
  }));
  assert.equal(largeRewriteEnvelope.inputBytes, 0);
  assert.equal(largeRewriteEnvelope.outputBytes, largeSide.length * 3);

  const invalidValues = [
    { ...proposal({ 'genesis/home-page.md': pageSource }), invented: true },
    proposal({ 'genesis/../outside.md': pageSource }),
    proposal({ 'genesis/blueprint.md': pageSource }),
    proposal({ 'genesis/stack.md': pageSource }),
    proposal({ 'genesis/Home.md': pageSource }),
    { schemaVersion: 3, strategy: 'incremental', operations: [
      { action: 'write', path: 'genesis/z.md', source: pageSource },
      { action: 'write', path: 'genesis/a.md', source: pageSource },
    ] },
    { schemaVersion: 3, strategy: 'incremental', operations: [
      { action: 'write', path: 'genesis/a.md', source: pageSource },
      { action: 'write', path: 'genesis/a.md', source: serviceSource },
    ] },
    proposal({
      'genesis/large.md': 'x'.repeat(PROGRAM_PROPOSAL_MAX_FILE_BYTES + 1),
    }),
    proposal({}, {
      replacements: [{ path: 'genesis/a.md', before: 'old\n', after: 'new\n' }],
    }),
    proposal({}, {
      rewrites: Array.from({ length: 6 }, (_, index) => ({
        path: `genesis/output-${index}.md`,
        source: largeSide,
      })),
    }),
    proposal({}, {
      replacements: Array.from({ length: 6 }, (_, index) => ({
        path: `genesis/input-${index}.md`,
        before: largeSide,
        after: 'replacement\n',
      })),
      schemaVersion: 2,
    }),
    proposal({}, {
      rewrites: [
        { path: 'genesis/a.md', source: 'new\n' },
        { path: 'genesis/a.md', source: 'newer\n' },
      ],
    }),
  ];
  for (const value of invalidValues) {
    assert.throws(
      () => validateProgramProposal(value),
      (error) => error.code === 'PROGRAM_PROPOSAL_INVALID',
    );
  }

  assert.throws(
    () => validateProgramProposal({
      schemaVersion: 3,
      strategy: 'incremental',
      operations: Array.from({ length: PROGRAM_PROPOSAL_MAX_OPERATIONS + 1 }, (_, index) => ({
        action: 'write',
        path: `genesis/module-${String(index).padStart(3, '0')}.md`,
        source: pageSource,
      })),
    }),
    (error) => error.code === 'PROGRAM_PROPOSAL_INVALID',
  );
});

test('new proposals require semantic paths and prose without narrowing legacy Program discovery', () => {
  for (const filePath of [
    'genesis/home-page.md',
    'genesis/catalog/books-service.md',
    'genesis/types.md',
  ]) {
    assert.equal(isNeutralProgramProposalPath(filePath), true, filePath);
  }
  for (const filePath of [
    'genesis/bin/import-books.md',
    'genesis/packages/catalog.md',
    'genesis/src/home-page.md',
    'genesis/catalog.js/books-service.md',
    'genesis/home-page.vue.md',
    'genesis/index.html.md',
    'genesis/greeting-service.js.md',
  ]) {
    assert.equal(isDiscoverableProgramPath(filePath), true, filePath);
    assert.equal(isNeutralProgramProposalPath(filePath), false, filePath);
    assert.throws(
      () => validateCompleteProgramProposal(complete({ [filePath]: pageSource })),
      (error) => (
        error.code === 'PROGRAM_PROPOSAL_INVALID'
        && error.details.diagnostics[0].code === 'PROGRAM_PATH_NOT_NEUTRAL'
        && error.details.diagnostics[0].path === filePath
      ),
    );
  }

  assert.throws(
    () => validateCompleteProgramProposal(complete({
      'genesis/home-page.md': implementationSpecificPageSource,
    })),
    (error) => (
      error.code === 'PROGRAM_PROPOSAL_INVALID'
      && error.details.diagnostics[0].code === 'PROGRAM_PROSE_NOT_NEUTRAL'
      && error.details.diagnostics[0].path === 'genesis/home-page.md'
      && error.details.diagnostics[0].line > 0
    ),
  );
  assert.throws(
    () => validateCompleteProgramProposal(complete({
      'genesis/home-page.md': pageSource.replace(
        'The browser invokes this page at `/home`.',
        'The primary implementation file is `src/pages/Home.vue`.',
      ),
    })),
    (error) => (
      error.code === 'PROGRAM_PROPOSAL_INVALID'
      && error.details.diagnostics[0].code === 'PROGRAM_PROSE_NOT_NEUTRAL'
    ),
  );
  assert.throws(
    () => validateCompleteProgramProposal(complete({
      'genesis/home-page.md': pageSource.replace(
        '- Nothing outside this file.',
        '- [`render()`](package:npm/react#render)',
      ),
    })),
    (error) => (
      error.code === 'PROGRAM_PROPOSAL_INVALID'
      && error.details.diagnostics[0].code === 'PROGRAM_PROSE_NOT_NEUTRAL'
    ),
  );
  assert.throws(
    () => validateCompleteProgramProposal(complete({
      'genesis/home-page.md': pageSource.replace(
        'The browser invokes this page at `/home`.',
        'It persists each book in MySQL.',
      ),
    })),
    (error) => (
      error.code === 'PROGRAM_PROPOSAL_INVALID'
      && error.details.diagnostics[0].code === 'PROGRAM_PROSE_NOT_NEUTRAL'
    ),
  );
  assert.doesNotThrow(() => validateCompleteProgramProposal(complete({
    'genesis/home-page.md': pageSource.replace(
      'The browser invokes this page at `/home`.',
      'It accepts JSON product data at `https://example.test/exports/report.json`, emails it to `reader@example.test`, and preserves it.',
    ),
  })));
  assert.doesNotThrow(() => validateCompleteProgramProposal(complete({
    'genesis/home-page.md': pageSource.replace(
      'The browser invokes this page at `/home`.',
      'It catalogs books whose subject is JavaScript.',
    ),
  })));

  const manyImplementationDirectives = Object.fromEntries(Array.from(
    { length: PROGRAM_PROPOSAL_MAX_FILES },
    (_, index) => [
      `genesis/page-${String(index).padStart(3, '0')}.md`,
      implementationSpecificPageSource,
    ],
  ));
  assert.throws(
    () => validateCompleteProgramProposal(complete(manyImplementationDirectives)),
    (error) => (
      error.code === 'PROGRAM_PROPOSAL_INVALID'
      && error.details.diagnostics.length === 24
      && error.details.diagnostics.at(-1).code === 'PROGRAM_DIAGNOSTICS_TRUNCATED'
    ),
  );
});

test('incremental authoring preserves accepted legacy prose while linting only introduced text', async (t) => {
  const legacySource = serviceSource
    .replace(
      'It returns a greeting for `name`.',
      'It returns a greeting for `name`. It is implemented with Node.js.',
    )
    .replace(
      '- Nothing outside this file.',
      '- [`legacyRuntime()`](package:npm/legacy-runtime#legacyRuntime)',
    );
  const { projectRoot, privateRoot } = await fixture(t, { currentProgram: legacySource });
  const additive = await proposeProgram({
    projectRoot,
    privateRoot,
    runner: async () => withSession(proposal({ 'genesis/home-page.md': pageSource })),
  });
  assert.equal(additive.status, 'ready');
  assert.equal(additive.files.find(({ path: filePath }) => (
    filePath === 'genesis/greeting.md'
  )).source, legacySource);

  const corrected = legacySource.replace('Name to greet.', 'Name whose greeting is returned.');
  const wholeFile = await proposeProgram({
    projectRoot,
    privateRoot,
    runner: async () => withSession(proposal({}, {
      rewrites: [{
        path: 'genesis/greeting.md',
        source: corrected,
      }],
    })),
  });
  assert.equal(wholeFile.status, 'ready');
  assert.equal(wholeFile.files.find(({ path: filePath }) => (
    filePath === 'genesis/greeting.md'
  )).source, corrected);

  const newlySpecific = serviceSource.replace(
    'It returns a greeting for `name`.',
    'It returns a greeting for `name` using Node.js.',
  );
  const rejected = await proposeProgram({
    projectRoot,
    privateRoot,
    runner: async () => withSession(proposal({}, {
      rewrites: [{
        path: 'genesis/greeting.md',
        source: newlySpecific,
      }],
    })),
  });
  assert.equal(rejected.status, 'blocked');
  assert.equal(rejected.diagnostics[0].code, 'PROGRAM_PROSE_NOT_NEUTRAL');
});

test('one AUTHOR_PROGRAM call returns a privately validated complete Program without stack or source', async (t) => {
  const { projectRoot, privateRoot } = await fixture(t, { currentProgram: serviceSource });
  const requests = [];
  const inspected = await inspectProgramProposalInput({ projectRoot });
  assert.equal(inspected.inputs.blueprint.source, blueprintSource);
  assert.equal(inspected.inputs.programFiles[0].path, 'genesis/greeting.md');
  assert.deepEqual(inspected.assets.map(({ id }) => id), [
    'program-author',
    'program-proposal-schema',
    'semantic-default-catalog',
  ]);
  assert.match(inspected.inputHash, /^sha256:[0-9a-f]{64}$/u);
  assert.equal(Object.isFrozen(inspected.inputs), true);
  const result = await proposeProgram({
    projectRoot,
    privateRoot,
    expectedInputHash: inspected.inputHash,
    runner: async (request) => {
      requests.push(request);
      assert.equal(JSON.parse(await readFile(
        path.join(request.workspaceRoot, request.outputSchemaPath),
        'utf8',
      )).properties.schemaVersion.const, 3);
      return withSession(proposal({
        'genesis/home-page.md': pageSource,
      }));
    },
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.attempts, 1);
  assert.equal(result.files.length, 2);
  assert.equal(result.sessionId, 'author-program-session');
  assert.deepEqual(result.usage.budget.limits, {
    jsonlBytes: DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES,
    modelMilliseconds: DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS,
  });
  assert.equal(result.usage.budget.limitScope, 'per-turn');
  assert.equal(result.usage.budget.observedScope, 'operation');
  assert.equal(result.usage.budget.maxTurns, PROGRAM_PROPOSAL_MAX_TURNS);
  assert.match(result.blueprintHash, /^sha256:[0-9a-f]{64}$/u);
  assert.match(result.inputHash, /^sha256:[0-9a-f]{64}$/u);
  assert.equal(requests.length, 1);
  assert.equal(Object.isFrozen(requests[0]), true);
  assert.equal(requests[0].mode, 'AUTHOR_PROGRAM');
  assert.equal(requests[0].turn, 1);
  assert.equal(requests[0].sessionId, null);
  assert.equal(requests[0].persistent, true);
  assert.equal(requests[0].inputIdentity, inspected.inputHash);
  assert.deepEqual(requests[0].allowedOutputPaths, ['output/program-proposal.json']);
  assert.deepEqual(requests[0].availableBounds, {
    jsonlBytes: DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES,
    modelMilliseconds: requests[0].availableBounds.modelMilliseconds,
  });
  assert.equal(
    requests[0].availableBounds.modelMilliseconds <= DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS,
    true,
  );
  assert.equal(requests[0].availableBounds.modelMilliseconds > 0, true);
  assert.equal(Object.isFrozen(requests[0].availableBounds), true);
  assert.match(requests[0].prompt, /BLUEPRINT_PRODUCT_SENTINEL/u);
  assert.match(requests[0].prompt, /Greeting service/u);
  assert.match(requests[0].prompt, /Do not manufacture a semantic boundary/u);
  assert.match(requests[0].prompt, /complete interface, command catalog/u);
  assert.match(requests[0].prompt, /A disconnected new\s+module cannot silently change/u);
  assert.match(requests[0].prompt, /changed cross-cutting\s+guarantee/u);
  assert.match(requests[0].prompt, /trace every materially distinct promise/u);
  assert.match(requests[0].prompt, /need not preserve the current Program's module\s+decomposition/u);
  assert.match(requests[0].prompt, /Never infer a\s+required Program shape from the current Machine/u);
  assert.match(requests[0].prompt, /generic hook, callback, extension point/u);
  assert.match(requests[0].prompt, /Do not stop after finding the first changed/u);
  assert.doesNotMatch(requests[0].prompt, /STACK_TECHNOLOGY_SENTINEL/u);
  assert.doesNotMatch(requests[0].prompt, /SOURCE_IMPLEMENTATION_SENTINEL/u);
  await assert.rejects(readFile(path.join(projectRoot, 'genesis/home-page.md')), {
    code: 'ENOENT',
  });
  assert.deepEqual(await readdir(privateRoot), []);
});

test('explicit Blueprint authority has a distinct frozen identity and treats divergent Program as reference only', async (t) => {
  const { projectRoot, privateRoot } = await fixture(t, { currentProgram: serviceSource });
  const ordinary = await inspectProgramProposalInput({ projectRoot });
  const winning = await inspectProgramProposalInput({
    authority: 'blueprint',
    projectRoot,
  });
  assert.equal(ordinary.authority, 'preserve');
  assert.equal(winning.authority, 'blueprint');
  assert.notEqual(winning.inputHash, ordinary.inputHash);

  let prompt = '';
  const result = await proposeProgram({
    authority: 'blueprint',
    expectedInputHash: winning.inputHash,
    privateRoot,
    projectRoot,
    runner: async (request) => {
      prompt = request.prompt;
      return withSession(proposal(
        { 'genesis/home-page.md': pageSource },
        { strategy: 'replacement' },
      ));
    },
  });
  assert.equal(result.status, 'ready');
  assert.match(prompt, /sole winning product authority/u);
  assert.match(prompt, /CURRENT DIVERGENT PROGRAM \(NON-AUTHORITATIVE REFERENCE\)/u);
  assert.match(prompt, /discard Program-only meaning/u);
  assert.doesNotMatch(prompt, /BYTE-PRESERVATION BASELINE/u);
  assert.match(prompt, /strategy "replacement"/u);
});

test('the proposer rejects a worktree-visible private root before creating it', async (t) => {
  const { projectRoot } = await fixture(t);
  const publicCandidateRoot = path.join(projectRoot, 'proposal-work');
  await assert.rejects(
    proposeProgram({
      projectRoot,
      privateRoot: publicCandidateRoot,
      runner: async () => assert.fail('invalid private root must not invoke the model'),
    }),
    (error) => error.code === 'PROGRAM_PROPOSER_REQUEST_INVALID',
  );
  await assert.rejects(readFile(publicCandidateRoot), { code: 'ENOENT' });
});

test('deterministic graph diagnostics repair the complete candidate in the same model session', async (t) => {
  const { projectRoot, privateRoot } = await fixture(t);
  const requests = [];
  const candidates = [
    proposal({ 'genesis/home-page.md': unresolvedPageSource }),
    proposal({ 'genesis/home-page.md': pageSource }),
  ];
  const result = await proposeProgram({
    projectRoot,
    privateRoot,
    runner: async (request) => {
      requests.push(request);
      if (request.turn === 2) {
        assert.equal(request.availableBounds.jsonlBytes, DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES);
      }
      return withSession(
        candidates[request.turn - 1],
        'author-program-session',
        request.turn === 1 ? { jsonlBytes: 100 } : {},
      );
    },
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.attempts, 2);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].mode, 'AUTHOR_PROGRAM');
  assert.equal(requests[1].mode, 'AUTHOR_PROGRAM');
  assert.equal(requests[1].sessionId, 'author-program-session');
  assert.equal(
    requests[1].availableBounds.modelMilliseconds,
    DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS,
  );
  assert.match(requests[1].prompt, /UNRESOLVED_PROGRAM_USE/u);
  assert.match(requests[1].prompt, /genesis\/home-page\.md/u);
  assert.match(requests[1].prompt, /@\/missing\.md#missing/u);
  assert.match(requests[1].prompt, /proposalHash/u);
  assert.doesNotMatch(requests[1].prompt, /The browser invokes this page/u);
});

test('rewrite handles a 100KB existing Program file in one turn without echoing before', async (t) => {
  const { projectRoot, privateRoot } = await fixture(t);
  const padding = 'reliably '.repeat(12 * 1024);
  const largeSource = serviceSource.replace(
    'It returns a greeting for `name`.',
    `It ${padding}returns a greeting for \`name\`.`,
  );
  const corrected = largeSource.replace('The greeting text.', 'The friendly greeting text.');
  assert.equal(Buffer.byteLength(largeSource, 'utf8') > 100 * 1024, true);
  assert.equal(Buffer.byteLength(corrected, 'utf8') < PROGRAM_PROPOSAL_MAX_FILE_BYTES, true);
  await writeFile(path.join(projectRoot, 'genesis/types.md'), largeSource);
  const requests = [];
  const result = await proposeProgram({
    projectRoot,
    privateRoot,
    runner: async (request) => {
      requests.push(request);
      return withSession(proposal({}, {
        rewrites: [{ path: 'genesis/types.md', source: corrected }],
      }));
    },
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.attempts, 1);
  assert.equal(requests.length, 1);
  assert.match(requests[0].prompt, /exactly one rewrite operation/u);
  assert.match(requests[0].prompt, /do not echo that file as a before value/u);
  assert.equal(result.files.find(({ path: filePath }) => (
    filePath === 'genesis/types.md'
  )).source, corrected);
});

test('rewrite rejects an absent path before candidate validation and does not echo frozen files in repair', async (t) => {
  const { projectRoot, privateRoot } = await fixture(t, { currentProgram: serviceSource });
  const requests = [];
  const result = await proposeProgram({
    projectRoot,
    privateRoot,
    runner: async (request) => {
      requests.push(request);
      return withSession(proposal({}, {
        rewrites: [{ path: 'genesis/absent.md', source: pageSource }],
      }));
    },
  });

  assert.equal(result.status, 'blocked');
  assert.equal(result.attempts, 2);
  assert.equal(result.diagnostics[0].path, 'genesis/absent.md');
  assert.match(result.diagnostics[0].message, /absent from the frozen Program/u);
  assert.match(requests[1].prompt, /Every changed existing file requires exactly one rewrite/u);
  assert.doesNotMatch(requests[1].prompt, /# Greeting service/u);
  assert.doesNotMatch(requests[1].prompt, /PREVIOUS COMPLETE OPERATION ENVELOPE/u);
});

test('legacy v2 replace remains controller-compatible but repairs to rewrite without frozen echo', async (t) => {
  const { projectRoot, privateRoot } = await fixture(t, { currentProgram: serviceSource });
  const corrected = serviceSource.replace(
    'It returns a greeting for `name`.',
    'It returns a friendly greeting for `name`.',
  );
  const compatible = await proposeProgram({
    projectRoot,
    privateRoot,
    runner: async () => withSession(proposal({}, {
      replacements: [{ path: 'genesis/greeting.md', before: serviceSource, after: corrected }],
      schemaVersion: 2,
    })),
  });
  assert.equal(compatible.status, 'ready');
  assert.equal(compatible.attempts, 1);

  const requests = [];
  const repaired = await proposeProgram({
    projectRoot,
    privateRoot,
    runner: async (request) => {
      requests.push(request);
      return withSession(request.turn === 1
        ? proposal({}, {
          replacements: [{ path: 'genesis/greeting.md', before: 'service', after: corrected }],
          schemaVersion: 2,
        })
        : proposal({}, {
          rewrites: [{ path: 'genesis/greeting.md', source: corrected }],
        }));
    },
  });

  assert.equal(repaired.status, 'ready');
  assert.equal(repaired.attempts, 2);
  assert.match(requests[1].prompt, /PROGRAM_WHOLE_FILE_REPLACEMENT_REQUIRED/u);
  assert.match(requests[1].prompt, /Convert each rejected legacy replace operation to rewrite/u);
  assert.match(requests[1].prompt, /do not copy or return the frozen file/u);
  assert.doesNotMatch(requests[1].prompt, /# Greeting service/u);
});

test('rewrite supports accepted legacy Program paths without relaxing new write paths', async (t) => {
  const { projectRoot, privateRoot } = await fixture(t);
  const legacyPath = 'genesis/src/HomePage.vue.md';
  await mkdir(path.join(projectRoot, 'genesis/src'), { recursive: true });
  await writeFile(path.join(projectRoot, legacyPath), pageSource);
  const corrected = pageSource.replace('/home', '/welcome');
  const result = await proposeProgram({
    projectRoot,
    privateRoot,
    runner: async () => withSession(proposal({}, {
      rewrites: [{ path: legacyPath, source: corrected }],
    })),
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.attempts, 1);
  assert.equal(result.files.find(({ path: filePath }) => filePath === legacyPath).source, corrected);
});

test('a native package diagnostic gives an exact technology-neutral repair rule', async (t) => {
  const { projectRoot, privateRoot } = await fixture(t);
  const requests = [];
  const packageSpecific = pageSource.replace(
    '- Nothing outside this file.',
    '- [`render()`](package:npm/example#render)',
  );
  const result = await proposeProgram({
    projectRoot,
    privateRoot,
    runner: async (request) => {
      requests.push(request);
      return withSession(proposal({
        'genesis/home-page.md': request.turn === 1 ? packageSpecific : pageSource,
      }));
    },
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.attempts, 2);
  assert.match(requests[0].prompt, /never use a `package:` destination/u);
  assert.match(requests[1].prompt, /link destination beginning `package:` is forbidden/u);
  assert.match(requests[1].prompt, /semantic `@\/module\.md#provider` link/u);
  assert.doesNotMatch(requests[1].prompt, /package:npm\/example/u);
});

test('target-bound paths and implementation prose are repaired before a proposal is ready', async (t) => {
  const { projectRoot, privateRoot } = await fixture(t);
  const requests = [];
  const candidates = [
    proposal({ 'genesis/src/home-page.vue.md': pageSource }),
    proposal({ 'genesis/home-page.md': implementationSpecificPageSource }),
    proposal({ 'genesis/home-page.md': pageSource }),
  ];
  const result = await proposeProgram({
    projectRoot,
    privateRoot,
    runner: async (request) => {
      requests.push(request);
      return withSession(candidates[request.turn - 1]);
    },
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.attempts, 3);
  assert.deepEqual(result.files.map(({ path: filePath }) => filePath), [
    'genesis/home-page.md',
  ]);
  assert.equal(requests.length, 3);
  for (const request of requests) {
    assert.deepEqual(request.availableBounds, {
      jsonlBytes: DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES,
      modelMilliseconds: DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS,
    });
  }
  assert.match(requests[1].prompt, /PROGRAM_PATH_NOT_NEUTRAL/u);
  assert.match(requests[1].prompt, /genesis\/src\/home-page\.vue\.md/u);
  assert.match(requests[2].prompt, /PROGRAM_PROSE_NOT_NEUTRAL/u);
  assert.match(requests[2].prompt, /genesis\/home-page\.md/u);
  assert.doesNotMatch(requests[2].prompt, /Vue component/u);
});

test('a framework runner is not blocked by its reported output-byte observations', async (t) => {
  const roots = await fixture(t);
  const result = await proposeProgram({
    ...roots,
    runner: async () => withSession(
      proposal({ 'genesis/home-page.md': pageSource }),
      'framework-owned-session',
      {
        jsonlBytes: DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES + 1,
        modelStartedActions: 1_000,
      },
    ),
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.attempts, 1);
  assert.equal(
    result.usage.budget.observed.jsonlBytes,
    DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES + 1,
  );
  assert.equal(result.usage.activity.modelStartedActions, 1_000);
  assert.equal(result.usage.modelMilliseconds >= 0, true);
});

test('ready requires one valid session identity and a still-current input hash', async (t) => {
  const missingSession = await fixture(t);
  await assert.rejects(
    proposeProgram({
      ...missingSession,
      runner: async () => proposal({ 'genesis/home-page.md': pageSource }),
    }),
    (error) => error.code === 'PROGRAM_PROPOSER_SESSION_REQUIRED',
  );

  const changed = await fixture(t);
  let calls = 0;
  await assert.rejects(
    proposeProgram({
      ...changed,
      runner: async () => {
        calls += 1;
        await writeFile(
          path.join(changed.projectRoot, 'genesis/blueprint.md'),
          blueprintSource.replace('greeting application', 'changed application'),
        );
        return withSession(proposal({ 'genesis/home-page.md': pageSource }));
      },
    }),
    (error) => error.code === 'PROGRAM_PROPOSER_INPUT_CHANGED',
  );
  assert.equal(calls, 1);
});

test('rewrite cannot become ready when its frozen target changes during AUTHOR_PROGRAM', async (t) => {
  const roots = await fixture(t, { currentProgram: serviceSource });
  const concurrentSource = serviceSource.replace('Name to greet.', 'Current name to greet.');
  const corrected = serviceSource.replace(
    'It returns a greeting for `name`.',
    'It returns a friendly greeting for `name`.',
  );
  await assert.rejects(
    proposeProgram({
      ...roots,
      runner: async () => {
        await writeFile(
          path.join(roots.projectRoot, 'genesis/greeting.md'),
          concurrentSource,
        );
        return withSession(proposal({}, {
          rewrites: [{ path: 'genesis/greeting.md', source: corrected }],
        }));
      },
    }),
    (error) => error.code === 'PROGRAM_PROPOSER_INPUT_CHANGED',
  );
  assert.equal(
    await readFile(path.join(roots.projectRoot, 'genesis/greeting.md'), 'utf8'),
    concurrentSource,
  );
  assert.deepEqual(await readdir(roots.privateRoot), []);
});

test('current Program evidence is bounded but may use a legacy discoverable path', async (t) => {
  const legacy = await fixture(t);
  await mkdir(path.join(legacy.projectRoot, 'genesis/src'), { recursive: true });
  await writeFile(
    path.join(legacy.projectRoot, 'genesis/src/HomePage.vue.md'),
    pageSource,
  );
  const requests = [];
  const result = await proposeProgram({
    ...legacy,
    runner: async (request) => {
      requests.push(request);
      return withSession(proposal(
        { 'genesis/home-page.md': pageSource },
        { deletes: ['genesis/src/HomePage.vue.md'] },
      ));
    },
  });
  assert.equal(result.status, 'ready');
  assert.match(requests[0].prompt, /genesis\/src\/HomePage\.vue\.md/u);

  const oversized = await fixture(t);
  await writeFile(
    path.join(oversized.projectRoot, 'genesis/legacy.md'),
    'x'.repeat(PROGRAM_PROPOSAL_MAX_FILE_BYTES + 1),
  );
  await assert.rejects(
    proposeProgram({
      ...oversized,
      runner: async () => assert.fail('oversized evidence must fail before the model'),
    }),
    (error) => error.code === 'PROGRAM_PROPOSER_INPUT_INVALID',
  );
});

test('parser, graph, and semantic-default failures consume no more than three total turns', async (t) => {
  const { projectRoot, privateRoot } = await fixture(t);
  const requests = [];
  const candidates = [
    proposal({ 'genesis/home-page.md': missingBoundarySource }),
    proposal({ 'genesis/home-page.md': unresolvedPageSource }),
    proposal({ 'genesis/home-page.md': unknownDefaultSource }),
  ];
  const result = await proposeProgram({
    projectRoot,
    privateRoot,
    runner: async (request) => {
      requests.push(request);
      return withSession(candidates[request.turn - 1]);
    },
  });

  assert.equal(PROGRAM_PROPOSAL_MAX_TURNS, 3);
  assert.equal(requests.length, PROGRAM_PROPOSAL_MAX_TURNS);
  assert.equal(result.status, 'blocked');
  assert.equal(result.attempts, PROGRAM_PROPOSAL_MAX_TURNS);
  assert.match(requests[1].prompt, /PROGRAM_BOUNDARY_REQUIRED/u);
  assert.match(requests[2].prompt, /UNRESOLVED_PROGRAM_USE/u);
  assert.ok(result.diagnostics.some(({ code }) => code === 'SEMANTIC_DEFAULT_UNKNOWN'));
  assert.ok(result.diagnostics.every((diagnostic) => (
    Object.keys(diagnostic).sort().join(',') === 'code,line,message,path'
  )));
});

test('the same canonical deterministic failure twice stops early and dependency cycles are rejected', async (t) => {
  const { projectRoot, privateRoot } = await fixture(t);
  const requests = [];
  const a = `# A page

## Boundary

\`component\`

## Uses

- [\`BPage\`](@/b.md#bpage)

## Provides

### \`APage\`

The browser invokes this page at \`/a\`.
`;
  const b = `# B page

## Boundary

\`component\`

## Uses

- [\`APage\`](@/a.md#apage)

## Provides

### \`BPage\`

The browser invokes this page at \`/b\`.
`;
  const cyclic = proposal({
    'genesis/a.md': a,
    'genesis/b.md': b,
  });
  const result = await proposeProgram({
    projectRoot,
    privateRoot,
    runner: async (request) => {
      requests.push(request);
      return withSession(structuredClone(cyclic));
    },
  });

  assert.equal(result.status, 'blocked');
  assert.equal(result.attempts, 2);
  assert.equal(requests.length, 2);
  assert.ok(result.diagnostics.some(({ code }) => code === 'PROGRAM_GRAPH_CYCLE'));
  assert.equal(requests[1].sessionId, 'author-program-session');
});
