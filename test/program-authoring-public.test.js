import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  access,
  readFile,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { authorProgramProject } from '../src/index/program-authoring.js';
import { gitContext } from '../src/index/git.js';
import { readProgramReceipt } from '../src/index/program-receipt.js';
import {
  loadReadyProposal,
  readyProposalStoreRoot,
  withReadyProposalAttempt,
} from '../src/index/ready-proposal-store.js';
import { sha256, stableJson } from '../src/index/utils.js';
import { createGitProject } from './oracle-helpers.js';

const executeFile = promisify(execFile);
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const executable = path.join(packageRoot, 'bin/genesis.js');

const INITIAL_BLUEPRINT = `# Blueprint

Create a small greeting application.
`;

const UPDATED_BLUEPRINT = `# Blueprint

Create a small book catalogue application that lists books.
`;

const REWORDED_BLUEPRINT = `# Blueprint

Create a small application that greets people.
`;

const ADDITIVE_BLUEPRINT = `${INITIAL_BLUEPRINT.trimEnd()}

Also expose a public About page at \`/about\` that says this application greets people.
`;

const FRIENDLY_BLUEPRINT = `# Blueprint

Create a small greeting application that returns a friendly greeting.
`;

const GREETING_PROGRAM = `# Greeting service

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

const BOOKS_PROGRAM = `# Books service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`listBooks()\`

#### Parameters

No parameters.

#### What it does

It returns the current book catalogue.

#### Returns

The books in the catalogue.
`;

const FRIENDLY_GREETING_PROGRAM = GREETING_PROGRAM.replace(
  'It returns a greeting for `name`.',
  'It returns a friendly greeting for `name`.',
);

const ABOUT_PROGRAM = `# About page

## Boundary

\`component\`

## Uses

- Nothing outside this file.

## Provides

### \`AboutPage\`

The browser invokes this page at \`/about\`.

It says this application greets people.
`;

const INVALID_PROGRAM = `# Invalid module

## Uses

- Nothing outside this file.

## Provides

### \`invalid()\`

This intentionally has no Boundary section.
`;

function proposal(files, { deletes = [], rewrites = [] } = {}) {
  return {
    schemaVersion: 3,
    strategy: 'incremental',
    operations: [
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
      ...deletes.map((filePath) => ({ action: 'delete', path: filePath })),
    ].sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0),
  };
}

function withSession(value, sessionId = 'single-program-author-session') {
  Object.defineProperty(value, 'runner', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: Object.freeze({ sessionId }),
  });
  return value;
}

function queuedRunner(values, calls, sessionId = 'single-program-author-session') {
  const queue = [...values];
  return async (request) => {
    calls.push(request);
    assert.equal(request.mode, 'AUTHOR_PROGRAM');
    assert.equal(request.persistent, true);
    const value = queue.shift();
    assert.ok(value, 'The single Program author was called more often than expected.');
    await request.onEvent({
      type: 'genesis.codex.progress',
      code: 'CODEX_TURN_COMPLETED',
      message: 'Codex completed its candidate turn.',
      details: {
        mode: 'AUTHOR_PROGRAM',
        usage: {
          input_tokens: 11,
          cached_input_tokens: 3,
          output_tokens: 5,
          reasoning_output_tokens: 2,
        },
      },
    });
    return withSession(structuredClone(value), sessionId);
  };
}

async function fixture(t) {
  return createGitProject(t, {
    'genesis/blueprint.md': INITIAL_BLUEPRINT,
    'genesis/stack.md': '# Stack\n\n## Components\n\nSTACK_TECHNOLOGY_SENTINEL\n',
  });
}

async function missing(file) {
  await assert.rejects(access(file), { code: 'ENOENT' });
}

test('one complete Program proposal stays private, is reused without AI, and installs on write', async (t) => {
  const projectRoot = await fixture(t);
  const calls = [];
  const runner = queuedRunner([
    proposal({ 'genesis/greeting.md': GREETING_PROGRAM }),
  ], calls);

  const ready = await authorProgramProject({ projectRoot, runner });
  assert.equal(ready.status, 'ready');
  assert.equal(ready.applied, false);
  assert.equal(ready.generation.attempts, 1);
  assert.equal(ready.generation.modelTurns, 1);
  assert.deepEqual(ready.generation.tokenUsage, {
    measuredTurns: 1,
    inputTokens: 11,
    cachedInputTokens: 3,
    outputTokens: 5,
    reasoningOutputTokens: 2,
  });
  assert.equal(ready.generation.firstProposalPassed, true);
  assert.ok(ready.generation.modelMilliseconds >= 0);
  assert.ok(ready.generation.deterministicToolMilliseconds >= 0);
  assert.deepEqual(ready.programFiles, ['genesis/greeting.md']);
  assert.deepEqual(ready.changedFiles, [
    'genesis/greeting.md',
    '.genesis/index/greeting.md.json',
    '.genesis/program.json',
  ]);
  assert.match(ready.diff, /\+\+\+ b\/genesis\/greeting\.md/u);
  await missing(path.join(projectRoot, 'genesis/greeting.md'));
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0].prompt, /STACK_TECHNOLOGY_SENTINEL/u);
  assert.doesNotMatch(calls[0].prompt, /genesis-oracle-fixture/u);

  const reused = await authorProgramProject({
    projectRoot,
    runner: async () => assert.fail('A matching ready proposal must not call the model.'),
  });
  assert.equal(reused.status, 'ready');
  assert.equal(reused.generation.attempts, 0);
  assert.equal(reused.generation.modelTurns, 0);
  assert.equal(reused.generation.tokenUsage, null);
  assert.deepEqual(reused.changedFiles, ready.changedFiles);

  const installed = await authorProgramProject({ projectRoot, write: true });
  assert.equal(installed.status, 'updated');
  assert.equal(installed.applied, true);
  assert.deepEqual(installed.programFiles, ['genesis/greeting.md']);
  assert.equal(await readFile(path.join(projectRoot, 'genesis/greeting.md'), 'utf8'), GREETING_PROGRAM);
  assert.equal((await readProgramReceipt(projectRoot)).status, 'current');

  const unchanged = await authorProgramProject({
    projectRoot,
    runner: async () => assert.fail('A current living Blueprint and Program require no model call.'),
  });
  assert.equal(unchanged.status, 'unchanged');
  assert.equal(unchanged.generation.attempts, 0);
  assert.equal(unchanged.generation.modelTurns, 0);
  assert.deepEqual(unchanged.changedFiles, []);
});

test('rewrite becomes the exact reviewed installation plan and current accepted Program', async (t) => {
  const projectRoot = await fixture(t);
  await authorProgramProject({
    projectRoot,
    runner: queuedRunner([proposal({ 'genesis/greeting.md': GREETING_PROGRAM })], []),
  });
  await authorProgramProject({ projectRoot, write: true });
  await writeFile(path.join(projectRoot, 'genesis/blueprint.md'), FRIENDLY_BLUEPRINT);

  const calls = [];
  const ready = await authorProgramProject({
    projectRoot,
    runner: queuedRunner([proposal({}, {
      rewrites: [{
        path: 'genesis/greeting.md',
        source: FRIENDLY_GREETING_PROGRAM,
      }],
    })], calls, 'rewrite-install-session'),
  });
  assert.equal(ready.status, 'ready');
  assert.deepEqual(ready.programFiles, ['genesis/greeting.md']);
  assert.equal(ready.changedFiles.includes('genesis/greeting.md'), true);
  assert.match(ready.diff, /friendly greeting/u);
  assert.equal(
    await readFile(path.join(projectRoot, 'genesis/greeting.md'), 'utf8'),
    GREETING_PROGRAM,
  );
  assert.match(calls[0].prompt, /rewrite operation/u);

  const reused = await authorProgramProject({
    projectRoot,
    runner: async () => assert.fail('The exact ready rewrite must be reused without a model call.'),
  });
  assert.deepEqual(reused.changedFiles, ready.changedFiles);

  const installed = await authorProgramProject({ projectRoot, write: true });
  assert.equal(installed.status, 'updated');
  assert.equal(
    await readFile(path.join(projectRoot, 'genesis/greeting.md'), 'utf8'),
    FRIENDLY_GREETING_PROGRAM,
  );
  assert.equal((await readProgramReceipt(projectRoot)).status, 'current');
});

test('rewrite installation rejects a changed frozen target before applying its plan', async (t) => {
  const projectRoot = await fixture(t);
  await authorProgramProject({
    projectRoot,
    runner: queuedRunner([proposal({ 'genesis/greeting.md': GREETING_PROGRAM })], []),
  });
  await authorProgramProject({ projectRoot, write: true });
  await writeFile(path.join(projectRoot, 'genesis/blueprint.md'), FRIENDLY_BLUEPRINT);
  await authorProgramProject({
    projectRoot,
    runner: queuedRunner([proposal({}, {
      rewrites: [{
        path: 'genesis/greeting.md',
        source: FRIENDLY_GREETING_PROGRAM,
      }],
    })], []),
  });

  const concurrentSource = GREETING_PROGRAM.replace('Name to greet.', 'Current name to greet.');
  await writeFile(path.join(projectRoot, 'genesis/greeting.md'), concurrentSource);
  await assert.rejects(
    authorProgramProject({ projectRoot, write: true }),
    (error) => error.code === 'PROGRAM_PROPOSER_INPUT_CHANGED',
  );
  assert.equal(
    await readFile(path.join(projectRoot, 'genesis/greeting.md'), 'utf8'),
    concurrentSource,
  );
});

test('a semantic no-change proposal is explicit in API, JSON, and human review output', async (t) => {
  const projectRoot = await fixture(t);
  await authorProgramProject({
    projectRoot,
    runner: queuedRunner([
      proposal({ 'genesis/greeting.md': GREETING_PROGRAM }),
    ], []),
  });
  await authorProgramProject({ projectRoot, write: true });
  await writeFile(path.join(projectRoot, 'genesis/blueprint.md'), REWORDED_BLUEPRINT);

  const ready = await authorProgramProject({
    projectRoot,
    runner: queuedRunner([proposal({})], []),
  });
  assert.equal(ready.status, 'ready');
  assert.equal(ready.semanticDisposition, 'already-current');
  assert.match(ready.summary, /already expresses every guarantee/u);
  assert.match(ready.guidance, /semantic no-change assertion/u);
  assert.match(ready.guidance, /program --abort/u);
  assert.equal(ready.diff, '');
  assert.deepEqual(ready.changedFiles, ['.genesis/program.json']);

  const plain = await executeFile(process.execPath, [
    executable,
    'program',
    '--project-root',
    projectRoot,
  ], { encoding: 'utf8' });
  assert.match(plain.stdout, /accepted Program already expresses the changed Blueprint/u);
  assert.match(plain.stdout, /Semantic disposition: already-current/u);
  assert.match(plain.stdout, /program --abort/u);

  const json = await executeFile(process.execPath, [
    executable,
    'program',
    '--project-root',
    projectRoot,
    '--json',
  ], { encoding: 'utf8' });
  const structured = JSON.parse(json.stdout);
  assert.equal(structured.semanticDisposition, 'already-current');
  assert.match(structured.summary, /accepted Program already expresses the changed Blueprint/u);
  assert.match(structured.guidance, /semantic no-change assertion/u);
});

test('a changed living Blueprint replaces the complete Program and removes obsolete files', async (t) => {
  const projectRoot = await fixture(t);
  await authorProgramProject({
    projectRoot,
    runner: queuedRunner([
      proposal({ 'genesis/greeting.md': GREETING_PROGRAM }),
    ], []),
  });
  await authorProgramProject({ projectRoot, write: true });
  await writeFile(path.join(projectRoot, 'genesis/blueprint.md'), UPDATED_BLUEPRINT);
  assert.equal((await readProgramReceipt(projectRoot)).status, 'blueprint-stale');

  const calls = [];
  const ready = await authorProgramProject({
    projectRoot,
    runner: queuedRunner([
      proposal(
        { 'genesis/books.md': BOOKS_PROGRAM },
        { deletes: ['genesis/greeting.md'] },
      ),
    ], calls, 'living-blueprint-update-session'),
  });
  assert.equal(ready.status, 'ready');
  assert.equal(ready.generation.attempts, 1);
  assert.deepEqual(ready.programFiles, ['genesis/books.md']);
  assert.deepEqual(ready.changedFiles, [
    'genesis/books.md',
    'genesis/greeting.md',
    '.genesis/index/books.md.json',
    '.genesis/index/greeting.md.json',
    '.genesis/program.json',
  ]);
  assert.match(calls[0].prompt, /CURRENT ACCEPTED PROGRAM/u);
  assert.match(calls[0].prompt, /Greeting service/u);

  const installed = await authorProgramProject({ projectRoot, write: true });
  assert.equal(installed.status, 'updated');
  assert.equal(await readFile(path.join(projectRoot, 'genesis/books.md'), 'utf8'), BOOKS_PROGRAM);
  await missing(path.join(projectRoot, 'genesis/greeting.md'));
  await missing(path.join(projectRoot, '.genesis/index/greeting.md.json'));
  const receipt = await readProgramReceipt(projectRoot);
  assert.equal(receipt.status, 'current');
  assert.deepEqual(receipt.receipt.programFiles.map(({ path: filePath }) => filePath), [
    'genesis/books.md',
  ]);
});

test('an independently additive Blueprint requirement preserves every accepted Program byte', async (t) => {
  const projectRoot = await fixture(t);
  await authorProgramProject({
    projectRoot,
    runner: queuedRunner([
      proposal({ 'genesis/greeting.md': GREETING_PROGRAM }),
    ], []),
  });
  await authorProgramProject({ projectRoot, write: true });
  const acceptedBytes = await readFile(path.join(projectRoot, 'genesis/greeting.md'));

  await writeFile(path.join(projectRoot, 'genesis/blueprint.md'), ADDITIVE_BLUEPRINT);
  const calls = [];
  const ready = await authorProgramProject({
    projectRoot,
    runner: queuedRunner([
      proposal({ 'genesis/about-page.md': ABOUT_PROGRAM }),
    ], calls, 'independent-addition-session'),
  });

  assert.equal(ready.status, 'ready');
  assert.deepEqual(ready.programFiles, [
    'genesis/about-page.md',
    'genesis/greeting.md',
  ]);
  assert.deepEqual(ready.changedFiles, [
    'genesis/about-page.md',
    '.genesis/index/about-page.md.json',
    '.genesis/program.json',
  ]);
  assert.doesNotMatch(ready.diff, /genesis\/greeting\.md/u);
  assert.match(calls[0].prompt, /BYTE-PRESERVATION BASELINE/u);
  assert.match(calls[0].prompt, /Omitted accepted files are preserved byte-for-byte/u);
  assert.match(calls[0].prompt, /do not add reciprocal Uses, navigation, discoverability/u);
  assert.match(calls[0].prompt, /Also expose a public About page/u);

  const installed = await authorProgramProject({ projectRoot, write: true });
  assert.equal(installed.status, 'updated');
  assert.deepEqual(
    await readFile(path.join(projectRoot, 'genesis/greeting.md')),
    acceptedBytes,
  );
  assert.equal(
    await readFile(path.join(projectRoot, 'genesis/about-page.md'), 'utf8'),
    ABOUT_PROGRAM,
  );
  assert.equal((await readProgramReceipt(projectRoot)).status, 'current');
});

test('deterministic rejection is bounded and its completed private attempt is discarded', async (t) => {
  const projectRoot = await fixture(t);
  const calls = [];
  const blocked = await authorProgramProject({
    projectRoot,
    runner: queuedRunner([
      proposal({ 'genesis/invalid.md': INVALID_PROGRAM }),
      proposal({ 'genesis/invalid.md': INVALID_PROGRAM }),
    ], calls, 'bounded-repair-session'),
  });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.generation.attempts, 2);
  assert.equal(blocked.generation.repairCount, 1);
  assert.ok(blocked.diagnostics.some(({ code }) => code === 'PROGRAM_BOUNDARY_REQUIRED'));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].sessionId, 'bounded-repair-session');
  assert.match(calls[1].prompt, /DETERMINISTIC DIAGNOSTICS/u);
  assert.match(calls[1].prompt, /Omitted accepted files remain byte-identical/u);
  assert.match(calls[1].prompt, /one rewrite operation/u);
  assert.doesNotMatch(calls[1].prompt, /# Invalid module/u);
  await missing(path.join(projectRoot, 'genesis/invalid.md'));
  const storeRoot = await readyProposalStoreRoot(await gitContext(projectRoot));
  await missing(path.join(storeRoot, 'current'));

  const aborted = await authorProgramProject({ projectRoot, abort: true });
  assert.equal(aborted.status, 'unchanged');
  assert.equal(aborted.applied, false);
});

test('an interrupted Program install rolls forward on write without another model call', async (t) => {
  const projectRoot = await fixture(t);
  const calls = [];
  await authorProgramProject({
    projectRoot,
    runner: queuedRunner([
      proposal({ 'genesis/greeting.md': GREETING_PROGRAM }),
    ], calls),
  });

  let interrupted = false;
  await assert.rejects(
    authorProgramProject({
      projectRoot,
      write: true,
      installFaultInjector: async ({ point }) => {
        if (!interrupted && point === 'operation-applied') {
          interrupted = true;
          throw new Error('TEST_INSTALL_INTERRUPTION');
        }
      },
    }),
    /TEST_INSTALL_INTERRUPTION/u,
  );
  assert.equal(interrupted, true);

  const recovered = await authorProgramProject({
    projectRoot,
    write: true,
    runner: async () => assert.fail('Install recovery must not call the Program author.'),
  });
  assert.equal(recovered.status, 'updated');
  assert.equal(recovered.applied, true);
  assert.equal(calls.length, 1);
  assert.equal(await readFile(path.join(projectRoot, 'genesis/greeting.md'), 'utf8'), GREETING_PROGRAM);
  assert.equal((await readProgramReceipt(projectRoot)).status, 'current');
});

test('write rejects a ready proposal after its living Blueprint changes', async (t) => {
  const projectRoot = await fixture(t);
  await authorProgramProject({
    projectRoot,
    runner: queuedRunner([
      proposal({ 'genesis/greeting.md': GREETING_PROGRAM }),
    ], []),
  });
  await writeFile(path.join(projectRoot, 'genesis/blueprint.md'), UPDATED_BLUEPRINT);

  await assert.rejects(
    authorProgramProject({ projectRoot, write: true }),
    (error) => error.code === 'PROGRAM_PROPOSER_INPUT_CHANGED',
  );
  await missing(path.join(projectRoot, 'genesis/greeting.md'));
  assert.equal((await readProgramReceipt(projectRoot)).status, 'absent');
});

test('write rejects a valid journal whose effects exceed the exact ready proposal', async (t) => {
  const projectRoot = await fixture(t);
  await authorProgramProject({
    projectRoot,
    runner: queuedRunner([
      proposal({ 'genesis/greeting.md': GREETING_PROGRAM }),
    ], []),
  });
  await assert.rejects(
    authorProgramProject({
      projectRoot,
      write: true,
      installFaultInjector: async ({ point }) => {
        if (point === 'journal-created') throw new Error('TEST_JOURNAL_CREATED');
      },
    }),
    /TEST_JOURNAL_CREATED/u,
  );

  const storeRoot = await readyProposalStoreRoot(await gitContext(projectRoot));
  const journalPath = path.join(storeRoot, 'current/install/journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8'));
  const content = 'not part of the Program proposal\n';
  journal.operations.push({
    index: journal.operations.length,
    action: 'write',
    path: 'unrelated.txt',
    before: { exists: false, hash: null, mode: null },
    after: { exists: true, hash: sha256(content), mode: 0o100644 },
    contentBase64: Buffer.from(content).toString('base64'),
  });
  await writeFile(journalPath, stableJson(journal));

  await assert.rejects(
    authorProgramProject({ projectRoot, write: true }),
    (error) => error.code === 'PROGRAM_INSTALL_IDENTITY_MISMATCH',
  );
  await missing(path.join(projectRoot, 'unrelated.txt'));
});

test('Program abort never discards a ready realization proposal', async (t) => {
  const projectRoot = await fixture(t);
  const storeRoot = await readyProposalStoreRoot(await gitContext(projectRoot));
  const inputIdentity = sha256('ready realization authority');
  const created = await withReadyProposalAttempt({
    storeRoot,
    kind: 'realization',
    inputIdentity,
  }, async (attempt) => {
    const content = 'realization candidate\n';
    const candidatePath = path.join(attempt.candidateRoot, 'candidate.txt');
    await writeFile(candidatePath, content);
    const candidateInfo = await stat(candidatePath);
    await attempt.markReady([
      {
        path: 'candidate.txt',
        contentHash: sha256(content),
        mode: candidateInfo.mode & 0o177777,
      },
    ], { installationPlanHash: sha256('realization install plan') });
  });

  await assert.rejects(
    authorProgramProject({ projectRoot, abort: true }),
    (error) => error.code === 'READY_PROPOSAL_CONFLICT'
      && error.details.observedKind === 'realization',
  );
  const preserved = await loadReadyProposal({
    storeRoot,
    kind: 'realization',
    inputIdentity,
  });
  assert.equal(preserved.proposalHash, created.proposal.proposalHash);
});
