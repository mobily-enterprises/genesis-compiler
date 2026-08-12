import assert from 'node:assert/strict';
import { execFile as execFileCallback, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import {
  abortReadyProposal,
  inspectReadyProposalKind,
  inspectReadyProposalState,
  loadReadyProposal,
  loadReadyProposalForInstall,
  readyProposalStoreRoot,
  withReadyProposalAttempt,
} from '../src/index/ready-proposal-store.js';
import { gitContext } from '../src/index/git.js';
import { sha256, stableJson } from '../src/index/utils.js';

const execFile = promisify(execFileCallback);
const PROGRAM_INPUT = sha256('frozen Program authoring inputs');
const REALIZATION_INPUT = sha256('frozen realization inputs');
const INSTALLATION_PLAN = sha256('frozen installation plan');

async function fixture(t, prefix = 'genesis-ready-proposal-') {
  const storeRoot = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(storeRoot, { force: true, recursive: true }));
  return storeRoot;
}

function options(storeRoot, overrides = {}) {
  return {
    storeRoot,
    kind: 'program',
    inputIdentity: PROGRAM_INPUT,
    ...overrides,
  };
}

async function writeCandidate(candidateRoot, files) {
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(candidateRoot, ...relative.split('/'));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content);
  }
  const manifest = [];
  for (const [candidatePath, content] of Object.entries(files)) {
    const info = await fs.stat(path.join(candidateRoot, ...candidatePath.split('/')));
    manifest.push({
      path: candidatePath,
      contentHash: sha256(content),
      mode: info.mode & 0o177777,
    });
  }
  return manifest.sort((left, right) => (
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0
  ));
}

async function treePaths(root, relative = '') {
  const directory = relative ? path.join(root, ...relative.split('/')) : root;
  const entries = (await fs.readdir(directory, { withFileTypes: true }))
    .sort((left, right) => left.name.localeCompare(right.name));
  const result = [];
  for (const entry of entries) {
    const entryPath = relative ? `${relative}/${entry.name}` : entry.name;
    result.push(entry.isDirectory() ? `${entryPath}/` : entryPath);
    if (entry.isDirectory()) result.push(...await treePaths(root, entryPath));
  }
  return result;
}

async function createReady(t, overrides = {}) {
  const storeRoot = overrides.storeRoot || await fixture(t);
  const selected = options(storeRoot, overrides);
  const files = {
    'genesis/books.md': '# Books\n',
    'genesis/types.md': '# Types\n',
  };
  const result = await withReadyProposalAttempt(selected, async (attempt) => {
    const manifest = await writeCandidate(attempt.candidateRoot, files);
    await attempt.markReady(manifest, { installationPlanHash: INSTALLATION_PLAN });
    return 'generated';
  });
  return { files, result, selected, storeRoot };
}

async function writeGeneratingProposal(storeRoot, overrides = {}) {
  const selected = options(storeRoot, overrides);
  const currentRoot = path.join(storeRoot, 'current');
  await fs.mkdir(path.join(currentRoot, 'candidate'), { recursive: true });
  await fs.writeFile(path.join(currentRoot, 'proposal.json'), stableJson({
    schemaVersion: 1,
    status: 'generating',
    kind: selected.kind,
    inputIdentity: selected.inputIdentity,
  }));
  return selected;
}

async function git(cwd, args) {
  return execFile('git', args, { cwd });
}

function hasForbiddenState(value) {
  const forbidden = /^(?:model|session|phase|role|diagnostic)/iu;
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, child]) => (
    forbidden.test(key) || hasForbiddenState(child)
  ));
}

test('proposal kinds share one deterministic per-project root under the Git common directory', async (t) => {
  const parent = await fixture(t, 'genesis-ready-project-root-');
  const repository = path.join(parent, 'repository');
  const linked = path.join(parent, 'linked');
  await fs.mkdir(repository);
  await git(repository, ['init']);
  await git(repository, ['config', 'user.email', 'ready-proposal@example.invalid']);
  await git(repository, ['config', 'user.name', 'Ready Proposal']);
  await fs.writeFile(path.join(repository, 'README.md'), '# Fixture\n');
  await git(repository, ['add', 'README.md']);
  await git(repository, ['commit', '-m', 'fixture']);
  await git(repository, ['worktree', 'add', '-b', 'linked-ready-proposal', linked]);

  const mainContext = await gitContext(repository);
  const linkedContext = await gitContext(linked);
  const mainStore = await readyProposalStoreRoot(mainContext);
  const repeated = await readyProposalStoreRoot(mainContext);
  const linkedStore = await readyProposalStoreRoot(linkedContext);

  assert.equal(mainStore, repeated);
  assert.notEqual(mainStore, linkedStore);
  const commonPrefix = path.join(mainContext.gitDirectory, 'genesis', 'proposals');
  assert.equal(path.dirname(mainStore), commonPrefix);
  assert.equal(path.dirname(linkedStore), commonPrefix);
  assert.match(path.basename(mainStore), /^[0-9a-f]{64}$/u);
  assert.match(path.basename(linkedStore), /^[0-9a-f]{64}$/u);
});

test('one ready proposal persists canonical identities and an exact candidate manifest', async (t) => {
  const { result, selected, storeRoot } = await createReady(t);
  assert.equal(result.started, true);
  assert.equal(result.value, 'generated');
  assert.equal(result.proposal.status, 'ready');
  assert.equal(result.proposal.kind, 'program');
  assert.equal(result.proposal.inputIdentity, PROGRAM_INPUT);
  assert.equal(
    result.proposal.candidateManifestHash,
    sha256(stableJson(result.proposal.candidateManifest)),
  );
  const { proposalHash, ...core } = {
    schemaVersion: result.proposal.schemaVersion,
    status: result.proposal.status,
    kind: result.proposal.kind,
    inputIdentity: result.proposal.inputIdentity,
    candidateManifest: result.proposal.candidateManifest,
    candidateManifestHash: result.proposal.candidateManifestHash,
    installationPlanHash: result.proposal.installationPlanHash,
    proposalHash: result.proposal.proposalHash,
  };
  assert.equal(proposalHash, sha256(stableJson(core)));
  assert.equal(Object.isFrozen(result.proposal), true);
  assert.equal(Object.isFrozen(result.proposal.candidateManifest), true);
  assert.equal(Object.isFrozen(result.proposal.candidateManifest[0]), true);
  assert.equal(hasForbiddenState(result.proposal), false);
  assert.equal(
    await fs.readFile(path.join(storeRoot, 'current', 'proposal.json'), 'utf8'),
    stableJson({ ...core, proposalHash }),
  );

  const loaded = await loadReadyProposal(selected);
  assert.deepEqual(loaded, result.proposal);
  const lockObserved = await loadReadyProposal(selected, async (proposal) => {
    await fs.access(path.join(storeRoot, 'lifecycle.lock'));
    return proposal.proposalHash;
  });
  assert.equal(lockObserved, proposalHash);
  await assert.rejects(fs.access(path.join(storeRoot, 'lifecycle.lock')), { code: 'ENOENT' });
});

test('read-only lifecycle inspection exposes only normalized current ready identity', async (t) => {
  await t.test('absent inspection creates no store path', async (subtest) => {
    const parent = await fixture(subtest, 'genesis-ready-read-only-absent-');
    const storeRoot = path.join(parent, 'never-created');
    assert.deepEqual(await inspectReadyProposalState({ storeRoot }), {
      status: 'absent',
      kind: null,
      direction: null,
      installInProgress: false,
      inputIdentity: null,
      proposalHash: null,
    });
    assert.equal(await inspectReadyProposalKind({ storeRoot }), null);
    await assert.rejects(fs.access(storeRoot), { code: 'ENOENT' });
  });

  for (const [kind, expected, inputIdentity] of [
    ['program', { kind: 'program', direction: null }, PROGRAM_INPUT],
    ['realization', { kind: 'machine', direction: null }, REALIZATION_INPUT],
    ['update-from-blueprint', { kind: 'update', direction: 'blueprint' }, PROGRAM_INPUT],
    ['update-from-program', { kind: 'update', direction: 'program' }, PROGRAM_INPUT],
  ]) {
    await t.test(kind, async (subtest) => {
      const { result, storeRoot } = await createReady(subtest, { kind, inputIdentity });
      const before = await treePaths(storeRoot);
      const state = await inspectReadyProposalState({ storeRoot });
      assert.deepEqual(state, {
        status: 'ready',
        ...expected,
        installInProgress: false,
        inputIdentity,
        proposalHash: result.proposal.proposalHash,
      });
      assert.equal(Object.isFrozen(state), true);
      assert.deepEqual(await inspectReadyProposalKind({ storeRoot }), expected);
      assert.deepEqual(await treePaths(storeRoot), before);
      await assert.rejects(fs.access(path.join(storeRoot, 'lifecycle.lock')), { code: 'ENOENT' });
    });
  }

  await t.test('generating is not an install action', async (subtest) => {
    const storeRoot = await fixture(subtest);
    await writeGeneratingProposal(storeRoot);
    const before = await treePaths(storeRoot);
    assert.deepEqual(await inspectReadyProposalState({ storeRoot }), {
      status: 'generating',
      kind: 'program',
      direction: null,
      installInProgress: false,
      inputIdentity: PROGRAM_INPUT,
      proposalHash: null,
    });
    await assert.rejects(
      inspectReadyProposalKind({ storeRoot }),
      (error) => error?.code === 'READY_PROPOSAL_REQUIRED',
    );
    assert.deepEqual(await treePaths(storeRoot), before);
    await assert.rejects(fs.access(path.join(storeRoot, 'lifecycle.lock')), { code: 'ENOENT' });
  });

  await t.test('install journal presence is classified without reading or changing it', async (subtest) => {
    const { result, storeRoot } = await createReady(subtest, { kind: 'update-from-program' });
    const journal = path.join(storeRoot, 'current', 'install', 'journal.json');
    await fs.mkdir(path.dirname(journal), { recursive: true });
    await fs.writeFile(journal, 'JOURNAL_SENTINEL\n');
    const before = await treePaths(storeRoot);
    assert.deepEqual(await inspectReadyProposalState({ storeRoot }), {
      status: 'ready',
      kind: 'update',
      direction: 'program',
      installInProgress: true,
      inputIdentity: PROGRAM_INPUT,
      proposalHash: result.proposal.proposalHash,
    });
    assert.equal(await fs.readFile(journal, 'utf8'), 'JOURNAL_SENTINEL\n');
    assert.deepEqual(await treePaths(storeRoot), before);
    await assert.rejects(fs.access(path.join(storeRoot, 'lifecycle.lock')), { code: 'ENOENT' });
  });

  await t.test('candidate bytes are revalidated', async (subtest) => {
    const { storeRoot } = await createReady(subtest, { kind: 'update-from-program' });
    await fs.writeFile(
      path.join(storeRoot, 'current', 'candidate', 'genesis', 'books.md'),
      '# Replaced behind review\n',
    );
    await assert.rejects(
      inspectReadyProposalState({ storeRoot }),
      (error) => error?.code === 'READY_PROPOSAL_INVALID' && /candidate bytes/u.test(error.message),
    );
    await assert.rejects(fs.access(path.join(storeRoot, 'lifecycle.lock')), { code: 'ENOENT' });
  });
});

test('an unchanged ordinary start reuses a ready proposal without invoking generation', async (t) => {
  const { result: first, selected, storeRoot } = await createReady(t);
  let invoked = false;
  const second = await withReadyProposalAttempt(selected, async () => {
    invoked = true;
    throw new Error('must not run');
  });

  assert.equal(invoked, false);
  assert.equal(second.started, false);
  assert.deepEqual(second.proposal, first.proposal);
  await assert.rejects(fs.access(path.join(storeRoot, 'abandoned')), { code: 'ENOENT' });
});

test('install load recovers a partial proposal by kind and exposes its frozen identity', async (t) => {
  const { selected, storeRoot } = await createReady(t);
  const journal = path.join(storeRoot, 'current', 'install', 'journal.json');
  await fs.mkdir(path.dirname(journal), { recursive: true });
  await fs.writeFile(journal, stableJson({ status: 'partially-applied' }));

  const observed = await loadReadyProposalForInstall({
    storeRoot,
    kind: 'program',
  }, async (installation) => {
    await fs.access(path.join(storeRoot, 'lifecycle.lock'));
    assert.equal(installation.inputIdentity, selected.inputIdentity);
    assert.equal(installation.kind, selected.kind);
    assert.equal(installation.candidateRoot, path.join(storeRoot, 'current', 'candidate'));
    assert.equal(installation.installJournalPath, journal);
    assert.equal(Object.isFrozen(installation), true);
    assert.equal(Object.isFrozen(installation.candidateManifest), true);
    assert.equal(
      await fs.readFile(installation.installJournalPath, 'utf8'),
      stableJson({ status: 'partially-applied' }),
    );
    return installation.proposalHash;
  });

  assert.equal(typeof observed, 'string');
  await fs.access(path.join(storeRoot, 'current', 'proposal.json'));
  await fs.access(journal);
  await assert.rejects(fs.access(path.join(storeRoot, 'lifecycle.lock')), { code: 'ENOENT' });
});

test('install finalization atomically retires current with its completed journal', async (t) => {
  const { result, storeRoot } = await createReady(t);
  const journal = path.join(storeRoot, 'current', 'install', 'journal.json');
  await fs.mkdir(path.dirname(journal), { recursive: true });
  await fs.writeFile(journal, stableJson({ status: 'completed' }));

  const value = await loadReadyProposalForInstall({
    storeRoot,
    kind: 'program',
  }, async (installation) => {
    assert.equal(installation.proposalHash, result.proposal.proposalHash);
    await fs.access(installation.installJournalPath);
    await installation.finalize();
    await assert.rejects(fs.access(path.join(storeRoot, 'current')), { code: 'ENOENT' });
    await fs.access(path.join(storeRoot, 'lifecycle.lock'));
    await assert.rejects(
      installation.finalize(),
      (error) => error?.code === 'READY_PROPOSAL_CONFLICT',
    );
    return 'installed';
  });

  assert.equal(value, 'installed');
  await assert.rejects(fs.access(path.join(storeRoot, 'current')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(storeRoot, 'lifecycle.lock')), { code: 'ENOENT' });
  await fs.access(path.join(storeRoot, 'garbage'));
  await assert.rejects(
    loadReadyProposalForInstall({ storeRoot, kind: 'program' }, async () => {}),
    (error) => error?.code === 'READY_PROPOSAL_REQUIRED',
  );
});

test('completed pre-ready work is discarded while a stale ready proposal is abandoned', async (t) => {
  const storeRoot = await fixture(t);
  const selected = options(storeRoot);
  const first = await withReadyProposalAttempt(selected, async (attempt) => {
    await fs.writeFile(path.join(attempt.candidateRoot, 'partial.txt'), 'partial');
    return 'blocked';
  });
  assert.equal(first.proposal.status, 'generating');
  assert.deepEqual(Object.keys(first.proposal).sort(), [
    'candidateRoot',
    'currentRoot',
    'inputIdentity',
    'installJournalPath',
    'kind',
    'proposalPath',
    'schemaVersion',
    'status',
    'storeRoot',
  ].sort());
  await assert.rejects(fs.access(path.join(storeRoot, 'current')), { code: 'ENOENT' });
  assert.deepEqual(await fs.readdir(path.join(storeRoot, 'garbage')), []);
  await assert.rejects(fs.access(path.join(storeRoot, 'abandoned')), { code: 'ENOENT' });

  const second = await withReadyProposalAttempt(selected, async (attempt) => {
    assert.deepEqual(await fs.readdir(attempt.candidateRoot), []);
    const manifest = await writeCandidate(attempt.candidateRoot, { 'genesis/types.md': '# Types\n' });
    await attempt.markReady(manifest);
  });
  assert.equal(second.started, true);
  assert.equal(second.proposal.status, 'ready');

  const changed = options(storeRoot, { inputIdentity: sha256('changed Program inputs') });
  const third = await withReadyProposalAttempt(changed, async (attempt) => {
    assert.deepEqual(await fs.readdir(attempt.candidateRoot), []);
    return 'blocked';
  });
  assert.equal(third.started, true);
  assert.equal(third.proposal.status, 'generating');
  await assert.rejects(fs.access(path.join(storeRoot, 'current')), { code: 'ENOENT' });
  const abandoned = await fs.readdir(path.join(storeRoot, 'abandoned'));
  assert.equal(abandoned.length, 1);
  await fs.access(path.join(storeRoot, 'abandoned', abandoned[0], 'proposal.json'));
});

test('pre-ready failures are discarded but ready proposals and install journals are preserved', async (t) => {
  const failedRoot = await fixture(t, 'genesis-ready-failed-cleanup-');
  const failure = new Error('generation failed');
  await assert.rejects(
    withReadyProposalAttempt(options(failedRoot), async (attempt) => {
      await fs.writeFile(path.join(attempt.candidateRoot, 'partial.txt'), 'partial');
      throw failure;
    }),
    (error) => error === failure,
  );
  await assert.rejects(fs.access(path.join(failedRoot, 'current')), { code: 'ENOENT' });

  const readyRoot = await fixture(t, 'genesis-ready-failed-after-ready-');
  const readyFailure = new Error('failed after ready');
  await assert.rejects(
    withReadyProposalAttempt(options(readyRoot), async (attempt) => {
      const manifest = await writeCandidate(attempt.candidateRoot, {
        'genesis/books.md': '# Books\n',
      });
      await attempt.markReady(manifest);
      throw readyFailure;
    }),
    (error) => error === readyFailure,
  );
  const preservedReady = await loadReadyProposal(options(readyRoot));
  assert.equal(preservedReady.status, 'ready');

  const journalRoot = await fixture(t, 'genesis-ready-journal-preserved-');
  await assert.rejects(
    withReadyProposalAttempt(options(journalRoot), async (attempt) => {
      await fs.mkdir(path.dirname(attempt.installJournalPath), { recursive: true });
      await fs.writeFile(attempt.installJournalPath, '{}\n');
      return 'blocked';
    }),
    (error) => error?.code === 'READY_PROPOSAL_INSTALL_IN_PROGRESS',
  );
  await fs.access(path.join(journalRoot, 'current', 'proposal.json'));
  await fs.access(path.join(journalRoot, 'current', 'install', 'journal.json'));
});

test('one failed realization retains and resumes its exact workspace, input, diagnostic, and session', async (t) => {
  const storeRoot = await fixture(t, 'genesis-ready-failed-realization-');
  const selected = options(storeRoot, {
    kind: 'realization',
    inputIdentity: REALIZATION_INPUT,
    workspace: 'work',
  });
  const frozen = { schemaVersion: 1, inputIdentity: REALIZATION_INPUT, marker: 'frozen' };

  const first = await withReadyProposalAttempt(selected, async (attempt) => {
    assert.equal(attempt.resumed, false);
    assert.equal(attempt.replacedFailed, false);
    await attempt.saveFrozenInput(frozen);
    await fs.mkdir(attempt.workspaceRoot, { recursive: true });
    await fs.writeFile(path.join(attempt.workspaceRoot, 'partial.txt'), 'retained bytes');
    await attempt.markFailed({
      sessionId: 'thread-retained-1',
      diagnostic: { code: 'REALIZATION_BLOCKED', message: 'Needs one prerequisite.' },
      programPaths: ['genesis/notes.md'],
      workspace: 'work',
    });
    return 'failed';
  });
  assert.equal(first.proposal.status, 'failed');
  assert.equal(first.proposal.workspaceRoot, path.join(storeRoot, 'current', 'work'));
  assert.deepEqual(await inspectReadyProposalState({ storeRoot }), {
    status: 'failed',
    kind: 'machine',
    direction: null,
    installInProgress: false,
    inputIdentity: REALIZATION_INPUT,
    proposalHash: null,
    sessionId: 'thread-retained-1',
    workspace: 'work',
    workspaceRoot: path.join(storeRoot, 'current', 'work'),
    frozenInputPath: path.join(storeRoot, 'current', 'frozen-input.json'),
    diagnostic: { code: 'REALIZATION_BLOCKED', message: 'Needs one prerequisite.' },
    programPaths: ['genesis/notes.md'],
  });
  await assert.rejects(
    loadReadyProposal(selected),
    (error) => error?.code === 'READY_PROPOSAL_REQUIRED',
  );

  const second = await withReadyProposalAttempt(selected, async (attempt) => {
    assert.equal(attempt.resumed, true);
    assert.equal(attempt.sessionId, 'thread-retained-1');
    assert.deepEqual(attempt.diagnostic, {
      code: 'REALIZATION_BLOCKED',
      message: 'Needs one prerequisite.',
    });
    assert.equal(
      await fs.readFile(path.join(attempt.workspaceRoot, 'partial.txt'), 'utf8'),
      'retained bytes',
    );
    assert.equal(
      await fs.readFile(attempt.frozenInputPath, 'utf8'),
      stableJson(frozen),
    );
    await attempt.markFailed({
      sessionId: 'thread-retained-1',
      diagnostic: { code: 'STILL_BLOCKED', message: 'Still needs the prerequisite.' },
      programPaths: ['genesis/notes.md'],
      workspace: 'work',
    });
  });
  assert.equal(second.proposal.status, 'failed');
  assert.deepEqual(await fs.readdir(path.join(storeRoot, 'abandoned')).catch(() => []), []);

  const aborted = await abortReadyProposal({ storeRoot, kind: 'realization' });
  assert.equal(aborted.discarded, true);
  assert.equal(aborted.proposal.status, 'failed');
  await assert.rejects(fs.access(path.join(storeRoot, 'current')), { code: 'ENOENT' });
});

test('changed realization input archives the old failure and retains only the newest failure', async (t) => {
  const storeRoot = await fixture(t, 'genesis-ready-changed-realization-');
  const original = options(storeRoot, {
    kind: 'realization',
    inputIdentity: REALIZATION_INPUT,
    workspace: 'work',
  });
  await withReadyProposalAttempt(original, async (attempt) => {
    await attempt.saveFrozenInput({ inputIdentity: REALIZATION_INPUT });
    await fs.mkdir(attempt.workspaceRoot, { recursive: true });
    await fs.writeFile(path.join(attempt.workspaceRoot, 'old.txt'), 'old attempt');
    await attempt.markFailed({
      diagnostic: { code: 'OLD_FAILURE', message: 'Old input failed.' },
      workspace: 'work',
    });
  });

  const changedIdentity = sha256('changed realization inputs');
  const changed = { ...original, inputIdentity: changedIdentity };
  const replacement = await withReadyProposalAttempt(changed, async (attempt) => {
    assert.equal(attempt.resumed, false);
    assert.equal(attempt.replacedFailed, true);
    assert.deepEqual(await fs.readdir(attempt.workspaceRoot).catch(() => []), []);
    const archived = await fs.readdir(path.join(storeRoot, 'abandoned'));
    assert.equal(archived.length, 1);
    assert.equal(
      await fs.readFile(path.join(storeRoot, 'abandoned', archived[0], 'work', 'old.txt'), 'utf8'),
      'old attempt',
    );
    await attempt.saveFrozenInput({ inputIdentity: changedIdentity });
    await fs.mkdir(attempt.workspaceRoot, { recursive: true });
    await attempt.markFailed({
      diagnostic: { code: 'NEW_FAILURE', message: 'New input failed.' },
      workspace: 'work',
    });
  });
  assert.equal(replacement.proposal.status, 'failed');
  assert.deepEqual(await fs.readdir(path.join(storeRoot, 'abandoned')), []);
  const state = await inspectReadyProposalState({ storeRoot });
  assert.equal(state.inputIdentity, changedIdentity);
  assert.equal(state.diagnostic.code, 'NEW_FAILURE');
});

test('explicit abort clears a failed in-place attempt even with retained install progress', async (t) => {
  const storeRoot = await fixture(t, 'genesis-ready-in-place-abort-');
  const selected = options(storeRoot, {
    kind: 'realization',
    inputIdentity: REALIZATION_INPUT,
    workspace: 'in-place',
  });
  await withReadyProposalAttempt(selected, async (attempt) => {
    await attempt.saveFrozenInput({ inputIdentity: REALIZATION_INPUT });
    await fs.mkdir(path.dirname(attempt.installJournalPath), { recursive: true });
    await fs.writeFile(attempt.installJournalPath, '{"retained":"install progress"}\n');
    await attempt.markFailed({
      sessionId: 'thread-in-place-abort',
      diagnostic: { code: 'IN_PLACE_INTERRUPTED', message: 'Metadata installation stopped.' },
      workspace: 'in-place',
    });
  });

  const before = await inspectReadyProposalState({ storeRoot });
  assert.equal(before.status, 'failed');
  assert.equal(before.workspace, 'in-place');
  assert.equal(before.installInProgress, true);
  const aborted = await abortReadyProposal({ storeRoot, kind: 'realization' });
  assert.equal(aborted.discarded, true);
  assert.equal(aborted.proposal.status, 'failed');
  await assert.rejects(fs.access(path.join(storeRoot, 'current')), { code: 'ENOENT' });
});

test('the one store lock excludes Program and realization attempts from each other', async (t) => {
  const storeRoot = await fixture(t);
  let entered;
  let continueFirst;
  const started = new Promise((resolve) => { entered = resolve; });
  const continuePromise = new Promise((resolve) => { continueFirst = resolve; });
  const realization = withReadyProposalAttempt(options(storeRoot, {
    kind: 'realization',
    inputIdentity: REALIZATION_INPUT,
  }), async () => {
    entered();
    await continuePromise;
  });
  await started;

  await assert.rejects(
    withReadyProposalAttempt(options(storeRoot), async () => {}),
    (error) => error?.code === 'READY_PROPOSAL_CONCURRENT_CHANGE' && error.details.busy === true,
  );
  continueFirst();
  await realization;
});

test('one proposal kind never abandons or aborts another kind', async (t) => {
  const ready = await createReady(t, {
    kind: 'realization',
    inputIdentity: REALIZATION_INPUT,
  });
  await assert.rejects(
    withReadyProposalAttempt(options(ready.storeRoot), async () => {}),
    (error) => error?.code === 'READY_PROPOSAL_CONFLICT'
      && error.details.observedKind === 'realization',
  );
  await assert.rejects(
    abortReadyProposal({ storeRoot: ready.storeRoot, kind: 'program' }),
    (error) => error?.code === 'READY_PROPOSAL_CONFLICT'
      && error.details.observedKind === 'realization',
  );
  const preserved = await loadReadyProposal(ready.selected);
  assert.equal(preserved.proposalHash, ready.result.proposal.proposalHash);
});

test('mark-ready rejects non-canonical, escaping, incomplete, and false manifests', async (t) => {
  const storeRoot = await fixture(t);
  const result = await withReadyProposalAttempt(options(storeRoot), async (attempt) => {
    const manifest = await writeCandidate(attempt.candidateRoot, {
      'genesis/books.md': '# Books\n',
      'genesis/types.md': '# Types\n',
    });
    await assert.rejects(
      attempt.markReady([...manifest].reverse()),
      (error) => error?.code === 'READY_PROPOSAL_INVALID',
    );
    await assert.rejects(
      attempt.markReady([{
        path: '../outside',
        contentHash: sha256('outside'),
        mode: 0o100644,
      }]),
      (error) => error?.code === 'READY_PROPOSAL_INVALID',
    );
    await assert.rejects(
      attempt.markReady(manifest.slice(0, 1)),
      (error) => error?.code === 'READY_PROPOSAL_INVALID',
    );
    const falseHash = manifest.map((entry, index) => (
      index === 0 ? { ...entry, contentHash: sha256('false') } : entry
    ));
    await assert.rejects(
      attempt.markReady(falseHash),
      (error) => error?.code === 'READY_PROPOSAL_INVALID',
    );
    return attempt.markReady(manifest);
  });
  assert.equal(result.proposal.status, 'ready');
});

test('load-ready rejects non-canonical state, broken hashes, and changed candidate bytes', async (t) => {
  await t.test('non-canonical proposal bytes', async (subtest) => {
    const { selected, storeRoot } = await createReady(subtest);
    await fs.appendFile(path.join(storeRoot, 'current', 'proposal.json'), ' ');
    await assert.rejects(
      loadReadyProposal(selected),
      (error) => error?.code === 'READY_PROPOSAL_INVALID' && /not canonical/u.test(error.message),
    );
  });

  await t.test('broken proposal self hash', async (subtest) => {
    const { selected, storeRoot } = await createReady(subtest);
    const file = path.join(storeRoot, 'current', 'proposal.json');
    const proposal = JSON.parse(await fs.readFile(file, 'utf8'));
    proposal.proposalHash = sha256('false proposal');
    await fs.writeFile(file, stableJson(proposal));
    await assert.rejects(
      loadReadyProposal(selected),
      (error) => error?.code === 'READY_PROPOSAL_INVALID' && /proposal hash/u.test(error.message),
    );
  });

  await t.test('changed candidate', async (subtest) => {
    const { selected, storeRoot } = await createReady(subtest);
    await fs.writeFile(path.join(storeRoot, 'current', 'candidate', 'genesis', 'books.md'), '# Changed\n');
    await assert.rejects(
      loadReadyProposal(selected),
      (error) => error?.code === 'READY_PROPOSAL_INVALID' && /candidate bytes/u.test(error.message),
    );
  });

  await t.test('extra candidate', async (subtest) => {
    const { selected, storeRoot } = await createReady(subtest);
    await fs.writeFile(path.join(storeRoot, 'current', 'candidate', 'extra.txt'), 'extra');
    await assert.rejects(
      loadReadyProposal(selected),
      (error) => error?.code === 'READY_PROPOSAL_INVALID' && /candidate bytes/u.test(error.message),
    );
  });

  await t.test('symbolic candidate', async (subtest) => {
    const { selected, storeRoot } = await createReady(subtest);
    await fs.symlink(
      path.join(storeRoot, 'current', 'candidate', 'genesis', 'books.md'),
      path.join(storeRoot, 'current', 'candidate', 'linked.md'),
    );
    await assert.rejects(
      loadReadyProposal(selected),
      (error) => error?.code === 'READY_PROPOSAL_INVALID' && /symbolic or special/u.test(error.message),
    );
  });
});

test('abort discards generating and ready proposals but never crosses an install marker', async (t) => {
  const emptyRoot = await fixture(t, 'genesis-ready-abort-empty-');
  assert.deepEqual(await abortReadyProposal({ storeRoot: emptyRoot, kind: 'program' }), {
    discarded: false,
    proposal: null,
  });

  const generatingRoot = await fixture(t, 'genesis-ready-abort-generating-');
  await writeGeneratingProposal(generatingRoot);
  const generatingAbort = await abortReadyProposal({ storeRoot: generatingRoot, kind: 'program' });
  assert.equal(generatingAbort.discarded, true);
  assert.equal(generatingAbort.proposal.status, 'generating');
  await assert.rejects(fs.access(path.join(generatingRoot, 'current')), { code: 'ENOENT' });

  const ready = await createReady(t);
  const readyAbort = await abortReadyProposal({ storeRoot: ready.storeRoot, kind: 'program' });
  assert.equal(readyAbort.discarded, true);
  assert.equal(readyAbort.proposal.status, 'ready');

  const installing = await createReady(t);
  const journal = path.join(installing.storeRoot, 'current', 'install', 'journal.json');
  await fs.mkdir(path.dirname(journal), { recursive: true });
  await fs.writeFile(journal, '{}\n');
  await assert.rejects(
    abortReadyProposal({ storeRoot: installing.storeRoot, kind: 'program' }),
    (error) => error?.code === 'READY_PROPOSAL_INSTALL_IN_PROGRESS',
  );
  await assert.rejects(
    withReadyProposalAttempt({
      ...installing.selected,
      inputIdentity: sha256('stale after install started'),
    }, async () => {}),
    (error) => error?.code === 'READY_PROPOSAL_INSTALL_IN_PROGRESS',
  );
  await fs.access(path.join(installing.storeRoot, 'current', 'proposal.json'));

  let invoked = false;
  const unchanged = await withReadyProposalAttempt(installing.selected, async () => {
    invoked = true;
  });
  assert.equal(invoked, false);
  assert.equal(unchanged.started, false);
});

test('a stale dead owner leaves its generating attempt abandoned and starts from scratch', async (t) => {
  const storeRoot = await fixture(t);
  await writeGeneratingProposal(storeRoot);
  await fs.writeFile(path.join(storeRoot, 'current', 'candidate', 'partial.txt'), 'old partial');
  await fs.writeFile(path.join(storeRoot, 'lifecycle.lock'), stableJson({
    schemaVersion: 1,
    token: 'a'.repeat(48),
    host: os.hostname(),
    pid: 2147483647,
    processIdentity: null,
    startedAt: 0,
    runId: 'ready-proposal-store',
  }), { flag: 'wx', mode: 0o600 });

  const restarted = await withReadyProposalAttempt(options(storeRoot), async (attempt) => {
    assert.deepEqual(await fs.readdir(attempt.candidateRoot), []);
  });
  assert.equal(restarted.started, true);
  assert.equal(restarted.proposal.status, 'generating');
  await assert.rejects(fs.access(path.join(storeRoot, 'current')), { code: 'ENOENT' });
  const abandoned = await fs.readdir(path.join(storeRoot, 'abandoned'));
  assert.equal(abandoned.length, 1);
  assert.equal(
    await fs.readFile(path.join(storeRoot, 'abandoned', abandoned[0], 'candidate', 'partial.txt'), 'utf8'),
    'old partial',
  );
});

test('a hard-killed pre-ready owner is abandoned and the next invocation starts from scratch', async (t) => {
  const storeRoot = await fixture(t, 'genesis-ready-hard-kill-');
  const startedPath = path.join(storeRoot, 'child-started');
  const moduleUrl = new URL('../src/index/ready-proposal-store.js', import.meta.url).href;
  const script = `
    import fs from 'node:fs/promises';
    import path from 'node:path';
    import { withReadyProposalAttempt } from ${JSON.stringify(moduleUrl)};

    const [storeRoot, inputIdentity, startedPath] = process.argv.slice(1);
    await withReadyProposalAttempt({ storeRoot, kind: 'program', inputIdentity }, async (attempt) => {
      await fs.writeFile(path.join(attempt.candidateRoot, 'partial.txt'), 'hard-killed partial');
      await fs.writeFile(startedPath, 'started');
      setInterval(() => {}, 1_000);
      await new Promise(() => {});
    });
  `;
  const child = spawn(process.execPath, [
    '--input-type=module',
    '--eval',
    script,
    storeRoot,
    PROGRAM_INPUT,
    startedPath,
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
  t.after(() => {
    try {
      child.kill('SIGKILL');
    } catch (error) {
      if (error?.code !== 'ESRCH') throw error;
    }
  });

  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    try {
      await fs.access(startedPath);
      break;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      if (child.exitCode !== null) {
        assert.fail(`pre-ready owner exited before the kill: ${stderr}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  await fs.access(startedPath);
  assert.equal(child.kill('SIGKILL'), true);
  const [exitCode, signal] = await once(child, 'exit');
  assert.equal(exitCode, null);
  assert.equal(signal, 'SIGKILL');

  const restarted = await withReadyProposalAttempt(options(storeRoot), async (attempt) => {
    assert.deepEqual(await fs.readdir(attempt.candidateRoot), []);
  });
  assert.equal(restarted.started, true);
  assert.equal(restarted.proposal.status, 'generating');
  await assert.rejects(fs.access(path.join(storeRoot, 'current')), { code: 'ENOENT' });
  const abandoned = await fs.readdir(path.join(storeRoot, 'abandoned'));
  assert.equal(abandoned.length, 1);
  assert.equal(
    await fs.readFile(path.join(storeRoot, 'abandoned', abandoned[0], 'candidate', 'partial.txt'), 'utf8'),
    'hard-killed partial',
  );
});

test('proposal state rejects model, session, phase, role, and diagnostic persistence', async (t) => {
  for (const field of ['model', 'sessionId', 'phase', 'role', 'diagnostics']) {
    await t.test(field, async (subtest) => {
      const storeRoot = await fixture(subtest);
      await writeGeneratingProposal(storeRoot);
      const proposalPath = path.join(storeRoot, 'current', 'proposal.json');
      const proposal = JSON.parse(await fs.readFile(proposalPath, 'utf8'));
      proposal[field] = field === 'diagnostics' ? [] : 'forbidden';
      await fs.writeFile(proposalPath, stableJson(proposal));
      await assert.rejects(
        abortReadyProposal({ storeRoot, kind: 'program' }),
        (error) => error?.code === 'READY_PROPOSAL_INVALID'
          && /unexpected or missing fields/u.test(error.message),
      );
      const restarted = await withReadyProposalAttempt(options(storeRoot), async () => {});
      assert.equal(restarted.started, true);
      assert.equal(hasForbiddenState(restarted.proposal), false);
    });
  }
});
