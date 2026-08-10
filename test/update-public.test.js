import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { gitContext } from '../src/index/git.js';
import { readProgramReceipt } from '../src/index/program-receipt.js';
import {
  inspectReadyProposalKind,
  readyProposalStoreRoot,
} from '../src/index/ready-proposal-store.js';
import { updateProject } from '../src/index/update.js';
import {
  createGitProject,
  writeFixtureProgramReceipt,
  writeFiles,
} from './oracle-helpers.js';

const ACCEPTED_PROGRAM = `# Greeting service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`greet()\`

#### Parameters

* \`name\`: the recipient name as text

#### What it does

It returns Hello followed by \`name\`.

#### Returns

The greeting text.
`;

const WINNING_PROGRAM = ACCEPTED_PROGRAM.replace('Hello', 'Welcome');
const WINNING_BLUEPRINT = `# Blueprint

The application welcomes a named person and returns the resulting greeting text.
`;

const BLUEPRINT_PROGRAM = ACCEPTED_PROGRAM.replace(
  'It returns Hello followed by `name`.',
  'It returns Hello followed by `name` and an exclamation mark.',
);

function withSession(value, sessionId) {
  Object.defineProperty(value, 'runner', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: Object.freeze({ sessionId }),
  });
  return value;
}

function programProposal(source = BLUEPRINT_PROGRAM) {
  return withSession({
    schemaVersion: 2,
    strategy: 'replacement',
    operations: [{ action: 'write', path: 'genesis/greeting.md', source }],
  }, 'update-program-author-session');
}

function blueprintProposal(source = WINNING_BLUEPRINT) {
  return withSession({ schemaVersion: 1, source }, 'update-blueprint-session');
}

async function fixture(t) {
  const root = await createGitProject(t, {
    'genesis/greeting.md': ACCEPTED_PROGRAM,
    'src/greeting.js': 'export const MACHINE_SOURCE_SENTINEL = true;\n',
    '.genesis/ownership/greeting.md.json': 'OWNERSHIP_SENTINEL\n',
    '.genesis/substrate.json': 'SUBSTRATE_SENTINEL\n',
  });
  await writeFixtureProgramReceipt(root, 'BLUEPRINT_ACCEPTED_SENTINEL: greet a named person.');
  return root;
}

async function retainedBytes(root) {
  return Object.fromEntries(await Promise.all([
    'package.json',
    'genesis/stack.md',
    'src/greeting.js',
    '.genesis/ownership/greeting.md.json',
    '.genesis/substrate.json',
  ].map(async (relative) => [
    relative,
    await fs.readFile(path.join(root, ...relative.split('/')), 'utf8'),
  ])));
}

test('current authority converges without a model call or project write', async (t) => {
  const root = await fixture(t);
  const before = await retainedBytes(root);
  const result = await updateProject({
    projectRoot: root,
    runner: async () => assert.fail('current authority must not call a model'),
  });
  assert.equal(result.status, 'unchanged');
  assert.equal(result.direction, null);
  assert.equal(result.machine.status, 'not-updated');
  assert.deepEqual(result.nextAction.argv, ['genesis', 'next']);
  assert.deepEqual(await retainedBytes(root), before);
});

test('Blueprint-only divergence infers Blueprint and prepares one reviewed complete Program', async (t) => {
  const root = await fixture(t);
  const before = await retainedBytes(root);
  await writeFiles(root, {
    'genesis/blueprint.md': '# Blueprint\n\nGreet a named person with an exclamation mark.\n',
  });
  let calls = 0;
  const result = await updateProject({
    projectRoot: root,
    runner: async (request) => {
      calls += 1;
      assert.match(request.prompt, /sole winning product authority/u);
      assert.match(request.prompt, /NON-AUTHORITATIVE REFERENCE/u);
      return programProposal();
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.status, 'ready');
  assert.equal(result.direction, 'blueprint');
  assert.equal(result.applied, false);
  assert.deepEqual(result.nextAction, {
    id: 'update.install-reviewed',
    argv: ['genesis', 'update', '--write'],
    direction: 'blueprint',
    reviewRequired: true,
  });
  assert.deepEqual(await retainedBytes(root), before);
  assert.equal(
    await fs.readFile(path.join(root, 'genesis/greeting.md'), 'utf8'),
    ACCEPTED_PROGRAM,
  );

  const aborted = await updateProject({ projectRoot: root, abort: true });
  assert.equal(aborted.status, 'aborted');
  assert.equal(aborted.direction, 'blueprint');
  assert.deepEqual(await retainedBytes(root), before);
});

test('simultaneous divergence returns two explicit stateless choices and does nothing', async (t) => {
  const root = await fixture(t);
  const before = await retainedBytes(root);
  const beforeBlueprint = await fs.readFile(path.join(root, 'genesis/blueprint.md'), 'utf8');
  await writeFiles(root, {
    'genesis/blueprint.md': `${beforeBlueprint.trimEnd()}\n\nAlso show punctuation.\n`,
    'genesis/greeting.md': WINNING_PROGRAM,
  });
  let calls = 0;
  const result = await updateProject({
    projectRoot: root,
    runner: async () => { calls += 1; },
  });
  assert.equal(result.status, 'blocked');
  assert.equal(result.direction, null);
  assert.equal(result.diagnostics[0].code, 'BLUEPRINT_PROGRAM_CONFLICT');
  assert.equal(result.nextAction, null);
  assert.deepEqual(result.actions, [
    {
      id: 'update.propose-from-blueprint',
      argv: ['genesis', 'update', '--resolve-from', 'blueprint'],
      direction: 'blueprint',
      reviewRequired: false,
    },
    {
      id: 'update.propose-from-program',
      argv: ['genesis', 'update', '--resolve-from', 'program'],
      direction: 'program',
      reviewRequired: false,
    },
  ]);
  assert.equal(calls, 0);
  assert.deepEqual(await retainedBytes(root), before);
  assert.equal(
    await fs.readFile(path.join(root, 'genesis/greeting.md'), 'utf8'),
    WINNING_PROGRAM,
  );
});

test('Program-only divergence proposes and atomically accepts a full Blueprint while freezing all other bytes', async (t) => {
  const root = await fixture(t);
  const before = await retainedBytes(root);
  const oldBlueprint = await fs.readFile(path.join(root, 'genesis/blueprint.md'), 'utf8');
  await writeFiles(root, { 'genesis/greeting.md': WINNING_PROGRAM });
  let prompt = '';
  const ready = await updateProject({
    projectRoot: root,
    runner: async (request) => {
      prompt = request.prompt;
      return blueprintProposal();
    },
  });
  assert.equal(ready.status, 'ready');
  assert.equal(ready.direction, 'program');
  assert.deepEqual(ready.changedFiles, [
    'genesis/blueprint.md',
    '.genesis/program.json',
  ]);
  assert.match(prompt, /Welcome/u);
  for (const sentinel of [
    'BLUEPRINT_ACCEPTED_SENTINEL',
    'MACHINE_SOURCE_SENTINEL',
    'OWNERSHIP_SENTINEL',
    'SUBSTRATE_SENTINEL',
  ]) assert.doesNotMatch(prompt, new RegExp(sentinel, 'u'));
  assert.equal(
    await fs.readFile(path.join(root, 'genesis/blueprint.md'), 'utf8'),
    oldBlueprint,
  );
  assert.equal(
    await fs.readFile(path.join(root, 'genesis/greeting.md'), 'utf8'),
    WINNING_PROGRAM,
  );
  assert.deepEqual(await retainedBytes(root), before);

  const storeRoot = await readyProposalStoreRoot(await gitContext(root));
  assert.deepEqual(await inspectReadyProposalKind({ storeRoot }), {
    kind: 'update',
    direction: 'program',
  });

  const installed = await updateProject({
    projectRoot: root,
    write: true,
    runner: async () => assert.fail('install must not call a model'),
  });
  assert.equal(installed.status, 'updated');
  assert.equal(installed.direction, 'program');
  assert.deepEqual(installed.changedFiles, [
    'genesis/blueprint.md',
    '.genesis/program.json',
  ]);
  assert.equal(installed.machine.status, 'not-updated');
  assert.deepEqual(installed.nextAction.argv, ['genesis', 'next']);
  assert.equal(
    await fs.readFile(path.join(root, 'genesis/blueprint.md'), 'utf8'),
    WINNING_BLUEPRINT,
  );
  assert.equal(
    await fs.readFile(path.join(root, 'genesis/greeting.md'), 'utf8'),
    WINNING_PROGRAM,
  );
  assert.equal((await readProgramReceipt(root)).status, 'current');
  assert.deepEqual(await retainedBytes(root), before);
  assert.equal(await inspectReadyProposalKind({ storeRoot }), null);
});

test('Program-winner install recovers its exact two-write journal without another model call', async (t) => {
  const root = await fixture(t);
  const before = await retainedBytes(root);
  await writeFiles(root, { 'genesis/greeting.md': WINNING_PROGRAM });
  await updateProject({
    projectRoot: root,
    runner: async () => blueprintProposal(),
  });
  let interrupted = false;
  await assert.rejects(
    updateProject({
      projectRoot: root,
      write: true,
      installFaultInjector: ({ point, index }) => {
        if (!interrupted && point === 'operation-applied' && index === 0) {
          interrupted = true;
          throw new Error('simulated authority-install interruption');
        }
      },
    }),
    /simulated authority-install interruption/u,
  );
  assert.equal(interrupted, true);
  assert.equal(
    await fs.readFile(path.join(root, 'genesis/blueprint.md'), 'utf8'),
    WINNING_BLUEPRINT,
  );
  assert.equal((await readProgramReceipt(root)).status, 'program-and-blueprint-stale');

  const recovered = await updateProject({
    projectRoot: root,
    write: true,
    runner: async () => assert.fail('journal recovery must not call a model'),
  });
  assert.equal(recovered.status, 'updated');
  assert.deepEqual(recovered.changedFiles, [
    'genesis/blueprint.md',
    '.genesis/program.json',
  ]);
  assert.equal((await readProgramReceipt(root)).status, 'current');
  assert.deepEqual(await retainedBytes(root), before);
});

test('both-stale explicit Program resolution is persisted and stale inputs cannot be installed', async (t) => {
  const root = await fixture(t);
  const oldBlueprint = await fs.readFile(path.join(root, 'genesis/blueprint.md'), 'utf8');
  await writeFiles(root, {
    'genesis/blueprint.md': `${oldBlueprint.trimEnd()}\n\nA divergent Blueprint edit.\n`,
    'genesis/greeting.md': WINNING_PROGRAM,
  });
  const ready = await updateProject({
    projectRoot: root,
    resolveFrom: 'program',
    runner: async () => blueprintProposal(),
  });
  assert.equal(ready.status, 'ready');
  assert.equal(ready.direction, 'program');
  await writeFiles(root, {
    'genesis/greeting.md': WINNING_PROGRAM.replace('Welcome', 'Goodbye'),
  });
  await assert.rejects(
    updateProject({ projectRoot: root, write: true }),
    (error) => error.code === 'BLUEPRINT_PROPOSER_INPUT_CHANGED',
  );
  assert.match(
    await fs.readFile(path.join(root, 'genesis/blueprint.md'), 'utf8'),
    /divergent Blueprint edit/u,
  );
});

test('both-stale explicit Blueprint resolution replaces only Program authority and stops before Machine', async (t) => {
  const root = await fixture(t);
  const before = await retainedBytes(root);
  const winningBlueprint = '# Blueprint\n\nGreet a named person with an exclamation mark.\n';
  await writeFiles(root, {
    'genesis/blueprint.md': winningBlueprint,
    'genesis/greeting.md': WINNING_PROGRAM,
  });

  const ready = await updateProject({
    projectRoot: root,
    resolveFrom: 'blueprint',
    runner: async (request) => {
      assert.match(request.prompt, /sole winning product authority/u);
      assert.match(request.prompt, /CURRENT DIVERGENT PROGRAM \(NON-AUTHORITATIVE REFERENCE\)/u);
      return programProposal();
    },
  });
  assert.equal(ready.status, 'ready');
  assert.equal(ready.direction, 'blueprint');
  assert.equal(ready.nextAction.reviewRequired, true);
  assert.deepEqual(await retainedBytes(root), before);
  assert.equal(
    await fs.readFile(path.join(root, 'genesis/greeting.md'), 'utf8'),
    WINNING_PROGRAM,
  );

  const installed = await updateProject({ projectRoot: root, write: true });
  assert.equal(installed.status, 'updated');
  assert.equal(installed.direction, 'blueprint');
  assert.equal(installed.machine.status, 'not-updated');
  assert.equal(
    await fs.readFile(path.join(root, 'genesis/blueprint.md'), 'utf8'),
    winningBlueprint,
  );
  assert.equal(
    await fs.readFile(path.join(root, 'genesis/greeting.md'), 'utf8'),
    BLUEPRINT_PROGRAM,
  );
  assert.equal((await readProgramReceipt(root)).status, 'current');
  assert.deepEqual(await retainedBytes(root), before);
  assert.ok(installed.changedFiles.every((file) => (
    file === '.genesis/program.json'
    || file.startsWith('.genesis/index/')
    || file === 'genesis/greeting.md'
  )));
  assert.deepEqual(installed.nextAction.argv, ['genesis', 'next']);
});

test('a blocked explicit resolution retains the exact stateless retry action', async (t) => {
  const root = await fixture(t);
  const acceptedBlueprint = await fs.readFile(path.join(root, 'genesis/blueprint.md'), 'utf8');
  await writeFiles(root, {
    'genesis/blueprint.md': `${acceptedBlueprint.trimEnd()}\n\nA divergent Blueprint edit.\n`,
    'genesis/greeting.md': WINNING_PROGRAM,
  });
  const blocked = await updateProject({
    projectRoot: root,
    resolveFrom: 'program',
    runner: async () => blueprintProposal('# Blueprint\n'),
  });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.direction, 'program');
  assert.deepEqual(blocked.nextAction, {
    id: 'update.propose-from-program',
    argv: ['genesis', 'update', '--resolve-from', 'program'],
    direction: 'program',
    reviewRequired: false,
  });
});
