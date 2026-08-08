import { rm } from 'node:fs/promises';
import path from 'node:path';

import { checkProgramTree } from './check.js';
import {
  adoptSemanticImplementation,
  alignSemanticImplementation,
  applyExistingModule,
  applyFinalArtifacts,
  conversionActions,
  discardPreparedSemanticProgramDraft,
  draftSemanticProgram,
  installPreparedSemanticProgramDraft,
  pendingAlignmentBlockers,
  prepareSemanticProgramDraft,
  preparedDraftChangesSharedTypes,
  reconcileSemanticOwnership,
  validateSemanticProgramGraph,
} from './conversion-apply.js';
import {
  assertConversionPlanContract,
} from './conversion-contract.js';
import {
  beginJournalAction,
  completeConversionJournal,
  completeJournalAction,
  newConversionJournal,
  prepareJournalAction,
  readConversionJournal,
  recordConversionVerificationFailure,
  refreshConversionJournalInput,
  reopenCompletedJournalAction,
  resetJournalAction,
  updateJournalCandidate,
  writeConversionJournal,
} from './conversion-journal.js';
import { copyCandidateForVerification } from './initialization-candidate.js';
import {
  assertCompatiblePlan,
  buildConversionPlan,
  loadConversionPlan,
  privateConversionDirectory,
  persistConversionPlan,
  requestConversionProposal,
} from './conversion-plan.js';
import { discoverConversion } from './conversion-inventory.js';
import { GenesisError } from './errors.js';
import { changedGitPaths, gitContext } from './git.js';
import { status as synchronizationStatus } from './sync.js';
import {
  resolveTechnologyStack,
  stackContextIncomplete,
} from './stack-resolution.js';
import { readTechnologyStack, STACK_PATH, STACK_PROJECTION_PATH } from './stack.js';
import {
  normalizeCompilationHints,
  pathState,
  statesEqual,
} from './utils.js';
import { executeStackCommands } from './verification.js';

async function emit(onEvent, value) {
  if (onEvent) await onEvent(value);
}

const STACK_REPAIRABLE_PROGRAM_DIAGNOSTICS = new Set([
  'IMPOSSIBLE_ENVIRONMENT_DEPENDENCY',
  'REALIZATION_ENVIRONMENT_MISSING',
]);

function programCheckDiagnostics(checked) {
  return [
    ...(checked.diagnostics || []),
    ...checked.files.flatMap((file) => (
      file.diagnostics.map((diagnostic) => ({
        ...diagnostic,
        programPath: file.programPath,
      }))
    )),
  ];
}

function discoveryEvent(discovery) {
  return {
    type: 'genesis.conversion',
    code: 'CONVERSION_DISCOVERED',
    message: discovery.blocked
      ? 'Conversion discovery found blocking ownership conflicts.'
      : discovery.semanticPlanningRequired
        ? 'Conversion discovery requires semantic module planning.'
        : discovery.deterministicActions.length > 0
          ? 'Conversion discovery found deterministic metadata or counterpart work.'
          : 'Conversion discovery found no actionable gaps.',
    details: {
      completeModules: discovery.inventory.completeModules.length,
      partialModules: discovery.inventory.partialModules.length,
      supportedUnowned: discovery.inventory.supportedUnowned.length,
      unsupportedProduction: discovery.inventory.unsupportedProduction.length,
      unclassified: discovery.inventory.unclassified.length,
      tests: discovery.inventory.tests.length,
      finalArtifacts: discovery.inventory.finalArtifacts.length,
      fileAnchors: discovery.fileAnchors,
      anchoredPrograms: discovery.inventory.anchoredPrograms?.length || 0,
      workingTreeChanges: discovery.workingTreeChanges,
      deterministicActions: discovery.deterministicActions.length,
      semanticPlanningRequired: discovery.semanticPlanningRequired,
      anchorDiagnostics: discovery.anchorDiagnostics,
      blocked: discovery.blocked,
    },
  };
}

async function verifyProject(projectRoot, stack, onEvent) {
  const verificationRoot = await copyCandidateForVerification(projectRoot);
  try {
    return await executeStackCommands({
      projectRoot: verificationRoot,
      stack,
      kinds: ['prepare', 'verify'],
      failureCode: (command) => (
        command.kind === 'prepare'
          ? 'CONVERSION_PREPARATION_FAILED'
          : 'CONVERSION_VERIFICATION_FAILED'
      ),
      commandStarted: (command) => emit(onEvent, {
        type: 'genesis.conversion',
        code: command.kind === 'prepare'
          ? 'CONVERSION_PREPARATION_COMMAND'
          : 'CONVERSION_VERIFICATION_COMMAND',
        message: `${command.kind === 'prepare' ? 'Preparing' : 'Verifying'} the disposable converted project: ${command.label}.`,
        details: {
          kind: command.kind,
          label: command.label,
          argv: command.argv,
        },
      }),
    });
  } catch (error) {
    if (error && typeof error === 'object') {
      error.details = {
        ...(error.details || {}),
        verificationRoot,
      };
    }
    throw error;
  } finally {
    await rm(verificationRoot, { recursive: true, force: true }).catch(() => {});
  }
}

const OUTPUT_TOKEN_BOUNDARIES = new Set([
  '(', ')', '[', ']', '{', '}', '<', '>', ',', ':', ';', '=', '|',
]);
const OUTPUT_TOKEN_QUOTES = ['"', "'", '`'];

function outputTokenBoundary(character) {
  return character === undefined
    || /\s/u.test(character)
    || OUTPUT_TOKEN_BOUNDARIES.has(character);
}

function lineIncludesQuotedPath(line, candidate) {
  for (const quote of OUTPUT_TOKEN_QUOTES) {
    if (candidate.includes(quote)) continue;
    const quoted = `${quote}${candidate}${quote}`;
    let from = 0;
    while (from <= line.length) {
      const index = line.indexOf(quoted, from);
      if (index === -1) break;
      const before = index === 0 ? undefined : line[index - 1];
      const end = index + quoted.length;
      const after = end === line.length ? undefined : line[end];
      if (outputTokenBoundary(before) && outputTokenBoundary(after)) return true;
      from = index + 1;
    }
  }
  return false;
}

function outputIncludesExactPath(output, file, verificationRoot) {
  const normalizedOutput = output.replaceAll('\\', '/');
  const normalizedRoot = typeof verificationRoot === 'string'
    ? verificationRoot.replaceAll('\\', '/').replace(/\/$/u, '')
    : null;
  const candidates = new Set([
    file,
    `./${file}`,
    ...(normalizedRoot ? [`${normalizedRoot}/${file}`] : []),
  ]);
  for (const line of normalizedOutput.split(/\r?\n/u)) {
    const trimmed = line.trim();
    for (const candidate of candidates) {
      if (trimmed === candidate || lineIncludesQuotedPath(line, candidate)) return true;
    }
  }
  return false;
}

function verificationRepairablePaths(plan, error, expectedInputStates = []) {
  const output = [
    error?.message,
    error?.details?.stdout,
    error?.details?.stderr,
  ].filter(Boolean).join('\n');
  const verificationRoot = error?.details?.verificationRoot;
  const unrelated = new Set(
    (plan.unrelatedChangedPaths || []).map((entry) => entry.path),
  );
  const frozenInputs = new Set(
    expectedInputStates
      .filter((entry) => entry?.state?.exists && !entry.state.symlink && !entry.state.special)
      .map((entry) => entry.path),
  );
  const reviewed = new Set([
    ...(plan.anchorExpansion || [])
      .filter((entry) => ['final-artifact', 'retained-evidence'].includes(entry.disposition))
      .map((entry) => entry.path),
    ...(plan.semanticProposal?.finalArtifacts || []).map((entry) => entry.path),
  ]);
  const namedRelated = [...reviewed]
    .filter((file) => (
      !unrelated.has(file)
      && frozenInputs.has(file)
      && outputIncludesExactPath(output, file, verificationRoot)
    ));
  const preparationCoupled = (
    error?.code === 'CONVERSION_PREPARATION_FAILED'
    && namedRelated.length > 0
  )
    ? (plan.inventory?.finalArtifacts || [])
      .map((entry) => entry.path)
      .filter((file) => (
        !reviewed.has(file)
        && frozenInputs.has(file)
        && outputIncludesExactPath(output, file, verificationRoot)
      ))
    : [];
  return [...new Set([...namedRelated, ...preparationCoupled])].sort();
}

function assertResumeBase(plan, context) {
  if (
    plan.base.branch !== context.branch
    || plan.base.head !== context.head
    || plan.base.subtree !== context.subtree
  ) {
    throw new GenesisError(
      'CONVERSION_PLAN_STALE',
      'The branch, base, or project subtree changed since conversion planning.',
      {
        expected: plan.base,
        actual: {
          branch: context.branch,
          head: context.head,
          subtree: context.subtree,
        },
      },
    );
  }
}

function conversionInputMap(values) {
  return new Map(values.map((entry) => [entry.path, entry.state]));
}

function changedInputsOutsidePreparedWrites(active, discovery) {
  const excluded = new Set((active.preparedWrites || []).map((entry) => entry.path));
  const before = conversionInputMap(active.inputStates);
  const current = conversionInputMap(discovery.inputStates);
  const paths = new Set([...before.keys(), ...current.keys()]);
  const changed = [];
  for (const file of paths) {
    if (excluded.has(file)) continue;
    const absent = { exists: false, hash: null, mode: null };
    if (!statesEqual(before.get(file) || absent, current.get(file) || absent)) {
      changed.push(file);
    }
  }
  return changed.sort();
}

async function activeActionDisposition(projectRoot, active, discovery) {
  if (!active.preparedWrites || active.preparedWrites.length === 0) {
    return {
      status: discovery.inputHash === active.inputHash ? 'not-installed' : 'unsafe',
      changedInputs: [],
      writes: [],
    };
  }
  const changedInputs = changedInputsOutsidePreparedWrites(active, discovery);
  if (changedInputs.length > 0) {
    return { status: 'unsafe', changedInputs, writes: [] };
  }
  const observed = [];
  for (const write of active.preparedWrites) {
    observed.push({
      write,
      state: await pathState(path.join(projectRoot, write.path), false),
    });
  }
  if (observed.every(({ write, state }) => statesEqual(write.after, state))) {
    return { status: 'installed', changedInputs, writes: [] };
  }
  if (observed.every(({ write, state }) => statesEqual(write.before, state))) {
    return { status: 'not-installed', changedInputs, writes: [] };
  }
  return {
    status: 'unsafe',
    changedInputs,
    writes: observed
      .map(({ write, state }) => ({
        path: write.path,
        disposition: statesEqual(write.before, state)
          ? 'before'
          : statesEqual(write.after, state)
            ? 'after'
            : 'neither',
        expectedBefore: write.before,
        expectedAfter: write.after,
        observed: state,
      })),
  };
}

async function abortConversion(context, projectRoot) {
  const [plan, journal] = await Promise.all([
    loadConversionPlan(context),
    readConversionJournal(context),
  ]);
  if (!plan && !journal) {
    throw new GenesisError(
      'CONVERSION_RUN_REQUIRED',
      'No unfinished conversion plan or journal exists to abort.',
    );
  }
  if (
    plan
    && journal
    && journal.planId !== plan.planId
    && journal.status !== 'completed'
  ) {
    throw new GenesisError(
      'CONVERSION_ABORT_PLAN_CONFLICT',
      'The saved conversion plan does not match the unfinished conversion journal.',
      {
        planId: plan.planId,
        journalPlanId: journal.planId,
        guidance: 'Resume or deliberately recover the unfinished journal before discarding another reviewed plan.',
      },
    );
  }
  const currentJournal = plan && journal?.planId !== plan.planId
    ? null
    : journal;
  if (currentJournal?.status === 'completed') {
    throw new GenesisError(
      'CONVERSION_ABORT_COMPLETED',
      'The conversion journal is already complete and is not an unfinished run.',
      { planId: currentJournal.planId },
    );
  }
  if ((currentJournal?.completed || []).length > 0) {
    throw new GenesisError(
      'CONVERSION_ABORT_PARTIAL_INSTALLATION',
      'Conversion actions are already installed; refusing to hide a partially converted project.',
      {
        planId: currentJournal.planId,
        completed: currentJournal.completed,
        guidance: 'Resume the conversion, or deliberately revert the installed project changes with Git before discarding its private record.',
      },
    );
  }
  const prepared = currentJournal?.active?.preparedWrites || [];
  if (prepared.length > 0) {
    const observed = await Promise.all(prepared.map(async (write) => ({
      path: write.path,
      before: write.before,
      after: write.after,
      current: await pathState(path.join(projectRoot, write.path), false),
    })));
    if (!observed.every((entry) => statesEqual(entry.current, entry.before))) {
      throw new GenesisError(
        'CONVERSION_ABORT_UNSAFE',
        'The active conversion action is wholly or partly present in the project.',
        {
          planId: journal.planId,
          writes: observed.map((entry) => ({
            path: entry.path,
            disposition: statesEqual(entry.current, entry.after)
              ? 'after'
              : statesEqual(entry.current, entry.before)
                ? 'before'
                : 'neither',
          })),
          guidance: 'Resume so Genesis can recover the journal, or inspect and deliberately revert the project changes.',
        },
      );
    }
  }
  const directory = privateConversionDirectory(context);
  await rm(directory, { recursive: true, force: true });
  return {
    status: 'aborted',
    mode: 'ABORT_CONVERSION',
    summary: 'Discarded the untouched unfinished conversion plan and private candidates.',
    applied: false,
    planId: plan?.planId || currentJournal?.planId || null,
    changedFiles: [],
    runDirectory: directory,
  };
}

async function recoverActiveAction({
  context,
  discovery,
  journal,
  onEvent,
  plan,
  projectRoot,
}) {
  if (!journal.active) return journal;
  const action = conversionActions(plan).find((entry) => entry.id === journal.active.id);
  if (!action || action.kind !== journal.active.kind) {
    throw new GenesisError(
      'CONVERSION_JOURNAL_INVALID',
      'The active conversion action does not belong to the reviewed plan.',
      {
        active: journal.active,
        planId: plan.planId,
      },
    );
  }
  const disposition = await activeActionDisposition(
    projectRoot,
    journal.active,
    discovery,
  );
  if (disposition.status === 'unsafe') {
    throw new GenesisError(
      'CONVERSION_RESUME_INPUT_CHANGED',
      'The interrupted action is neither fully installed nor safely untouched.',
      {
        planId: plan.planId,
        active: journal.active,
        actualInputHash: discovery.inputHash,
        changedInputs: disposition.changedInputs,
        unmatchedWrites: disposition.writes,
      },
    );
  }
  if (disposition.status === 'installed') {
    const changedPaths = journal.active.preparedWrites.map((entry) => entry.path);
    const recovered = await completeJournalAction(
      context,
      journal,
      action,
      changedPaths,
      discovery,
    );
    await emit(onEvent, {
      type: 'genesis.conversion',
      code: 'CONVERSION_ACTION_RECOVERED',
      message: `Recovered fully installed conversion action: ${action.id}.`,
      details: { id: action.id, changedPaths },
    });
    return recovered;
  }
  const blockers = pendingAlignmentBlockers(
    plan,
    journal.completed.map((entry) => entry.id),
    journal.active,
  );
  if (blockers.length > 0) {
    const deferred = await resetJournalAction(context, journal);
    await emit(onEvent, {
      type: 'genesis.conversion',
      code: 'CONVERSION_ACTION_RESTARTED',
      message: `Deferred untouched conversion action until its reviewed dependency is aligned: ${action.id}.`,
      details: {
        id: action.id,
        candidateDirectory: journal.active.candidate?.directory || null,
        blockers,
      },
    });
    return deferred;
  }
  if (journal.active.candidate) {
    await emit(onEvent, {
      type: 'genesis.conversion',
      code: 'CONVERSION_CANDIDATE_RESUMED',
      message: `Resuming preserved conversion candidate: ${action.id}.`,
      details: {
        id: action.id,
        candidateDirectory: journal.active.candidate.directory,
        attempt: journal.active.candidate.attempt,
      },
    });
    return journal;
  }
  const reset = await resetJournalAction(context, journal);
  await emit(onEvent, {
    type: 'genesis.conversion',
    code: 'CONVERSION_ACTION_RESTARTED',
    message: `Restarting conversion action that installed no files: ${action.id}.`,
    details: { id: action.id },
  });
  return reset;
}

function changedInputPaths(expectedInputs, currentInputs) {
  const expected = new Map((expectedInputs || []).map((entry) => [
    entry.path,
    entry.state,
  ]));
  const current = new Map((currentInputs || []).map((entry) => [
    entry.path,
    entry.state,
  ]));
  return [...new Set([...expected.keys(), ...current.keys()])]
    .filter((file) => {
      if (!expected.has(file) || !current.has(file)) return true;
      return !statesEqual(expected.get(file), current.get(file));
    })
    .sort();
}

function reconciledResumePaths(plan, journal, discovery) {
  const allowed = new Set([
    'genesis/types.md',
    '.genesis/index/realizations.json',
    ...journal.completed.flatMap((entry) => entry.changedPaths),
    ...(journal.verificationFailure?.repairablePaths || []),
  ]);
  for (const module of plan.semanticProposal?.modules || []) {
    allowed.add(module.genesisFile);
    allowed.add(module.primary);
    for (const file of module.files) {
      allowed.add(file.source);
      allowed.add(file.target);
    }
  }
  for (const module of discovery.inventory.completeModules || []) {
    for (const file of [
      module.genesisFile,
      module.primary,
      module.ownershipPath,
      module.projectionPath,
    ]) {
      if (file) allowed.add(file);
    }
  }
  for (const file of [
    ...(discovery.inventory.ownedPrimaries || []),
    ...(discovery.inventory.ownedAuxiliaries || []),
  ]) {
    allowed.add(file.path);
  }
  return allowed;
}

async function acceptReconciledResumeInput({
  context,
  discovery,
  journal,
  onEvent,
  plan,
  projectRoot,
}) {
  if (
    journal.active !== null
    || journal.expectedInputHash === discovery.inputHash
  ) {
    return journal;
  }
  const completed = new Set(journal.completed.map((entry) => entry.id));
  const requiredImplementationActions = (plan.semanticProposal?.modules || [])
    .map((module) => `implementation:${module.genesisFile}`);
  if (!requiredImplementationActions.every((id) => completed.has(id))) {
    return journal;
  }
  const changedInputs = journal.expectedInputStates
    ? changedInputPaths(journal.expectedInputStates, discovery.inputStates)
    : await changedGitPaths(context, context.head);
  const allowed = reconciledResumePaths(plan, journal, discovery);
  const unexpectedInputs = changedInputs.filter((file) => !allowed.has(file));
  if (unexpectedInputs.length > 0) {
    return journal;
  }
  const remaining = [
    ...discovery.inventory.supportedUnowned,
    ...discovery.inventory.unsupportedProduction,
    ...discovery.inventory.unclassified,
  ].filter((file) => file.inScope);
  if (
    discovery.blocked
    || discovery.deterministicActions.length > 0
    || remaining.length > 0
  ) {
    return journal;
  }
  const moduleStatuses = await Promise.all(
    (discovery.inventory.completeModules || []).map(async (module) => {
      try {
        const result = await synchronizationStatus({
          inputPath: module.genesisFile,
          projectRoot,
        });
        return {
          genesisFile: module.genesisFile,
          mode: result.mode,
          reconciled: result.reconciled,
        };
      } catch (error) {
        return {
          genesisFile: module.genesisFile,
          mode: null,
          reconciled: false,
          error: {
            code: error.code || 'STATUS_FAILED',
            message: error.message,
          },
        };
      }
    }),
  );
  const pendingModules = moduleStatuses.filter((entry) => !entry.reconciled);
  if (pendingModules.length > 0) return journal;
  const checked = await checkProgramTree({
    projectRoot,
    writeProjections: false,
  });
  if (checked.status !== 'ok') return journal;
  const refreshed = await refreshConversionJournalInput(
    context,
    journal,
    discovery,
  );
  await emit(onEvent, {
    type: 'genesis.conversion',
    code: 'CONVERSION_RECONCILED_INPUT_ACCEPTED',
    message: 'Accepted separately synchronized module repairs before resuming conversion verification.',
    details: {
      planId: plan.planId,
      changedInputs,
      reconciledModules: moduleStatuses.map((entry) => entry.genesisFile),
    },
  });
  return refreshed;
}

async function executeReviewedPlan({
  root,
  context,
  plan,
  discovery,
  resume,
  allowDirtyStart,
  runner,
  onEvent,
  technologyStack,
}) {
  if (!plan) {
    throw new GenesisError(
      'CONVERSION_PLAN_REQUIRED',
      'No reviewed conversion plan exists. Run genesis convert without --write first.',
    );
  }
  if (plan.status === 'blocked') {
    throw new GenesisError(
      'CONVERSION_PLAN_BLOCKED',
      'The reviewed conversion plan contains blocking diagnostics.',
      {
        planId: plan.planId,
        diagnostics: plan.semanticProposal?.diagnostics
          || (
            plan.anchorDiagnostics?.length > 0
              ? plan.anchorDiagnostics
              : plan.inventory.ownershipConflicts
          ),
      },
    );
  }
  assertConversionPlanContract(plan, technologyStack);
  if (!resume) {
    assertCompatiblePlan(plan, context, discovery);
    const reviewedAnchorStart = (
      plan.fileAnchors?.length > 0
      && plan.scopes?.every((scope) => !scope.directory)
      && plan.semanticProposal?.schemaVersion >= 3
    );
    const dirty = allowDirtyStart
      ? []
      : await changedGitPaths(context, context.head);
    const unreviewedDirty = dirty.filter((file) => (
      file !== STACK_PATH && file !== STACK_PROJECTION_PATH
    ));
    if (!allowDirtyStart && !reviewedAnchorStart && unreviewedDirty.length > 0) {
      throw new GenesisError(
        'CONVERSION_DIRTY_WORKTREE',
        'Conversion application requires the reviewed clean Git starting state.',
        {
          changedPaths: unreviewedDirty,
          reviewedStackChanges: dirty.filter((file) => (
            file === STACK_PATH || file === STACK_PROJECTION_PATH
          )),
        },
      );
    }
  } else {
    assertResumeBase(plan, context);
  }

  let journal = await readConversionJournal(context);
  if (resume) {
    if (!journal || journal.planId !== plan.planId) {
      throw new GenesisError(
        'CONVERSION_JOURNAL_REQUIRED',
        'No compatible interrupted conversion journal exists.',
        { planId: plan.planId, journalPlanId: journal?.planId },
      );
    }
  } else if (journal?.status === 'running' && journal.planId === plan.planId) {
    throw new GenesisError(
      'CONVERSION_RESUME_REQUIRED',
      'This reviewed conversion already has an unfinished journal. Use genesis convert --resume.',
      { planId: plan.planId },
    );
  } else {
    journal = newConversionJournal(plan);
    await writeConversionJournal(context, journal);
  }

  if (resume) {
    journal = await recoverActiveAction({
      context,
      discovery,
      journal,
      onEvent,
      plan,
      projectRoot: root,
    });
    journal = await acceptReconciledResumeInput({
      context,
      discovery,
      journal,
      onEvent,
      plan,
      projectRoot: root,
    });
  }
  if (journal.expectedInputHash !== discovery.inputHash) {
    const changedInputs = journal.expectedInputStates
      ? changedInputPaths(journal.expectedInputStates, discovery.inputStates)
      : await changedGitPaths(context, context.head);
    throw new GenesisError(
      'CONVERSION_RESUME_INPUT_CHANGED',
      'Project inputs differ from the last accepted conversion step.',
      {
        planId: plan.planId,
        expectedInputHash: journal.expectedInputHash,
        actualInputHash: discovery.inputHash,
        active: journal.active,
        changedInputs,
        guidance: 'Synchronize intentional module repairs before resuming. Genesis accepts them only after every completed module is reconciled, the Program check passes, and no unowned or unrelated input changed.',
      },
    );
  }

  const completed = new Set(journal.completed.map((entry) => entry.id));
  const actions = conversionActions(plan);
  const prefetchedDrafts = new Map();
  const results = [];
  let currentDiscovery = discovery;
  for (let actionIndex = 0; actionIndex < actions.length; actionIndex += 1) {
    const action = actions[actionIndex];
    if (completed.has(action.id)) continue;
    const resumedActiveAction = journal.active?.id === action.id;
    if (!resumedActiveAction) {
      journal = await beginJournalAction(context, journal, action, currentDiscovery);
      await emit(onEvent, {
        type: 'genesis.conversion',
        code: 'CONVERSION_ACTION_STARTED',
        message: `Conversion action started: ${action.id}.`,
        details: { id: action.id, kind: action.kind },
      });
    }
    const onInstallPrepared = async ({ writes }) => {
      journal = await prepareJournalAction(context, journal, action, writes);
    };
    const onCandidateState = async (candidate) => {
      journal = await updateJournalCandidate(
        context,
        journal,
        action,
        candidate,
      );
    };
    const draftSerially = () => draftSemanticProgram({
      projectRoot: root,
      context,
      plan,
      discovery: currentDiscovery,
      action,
      runner,
      onEvent,
      observeGitContext: () => gitContext(root),
      onInstallPrepared,
      onCandidateState,
      activeCandidate: journal.active?.candidate,
      technologyStack,
    });
    let result;
    if (action.kind === 'draft-program') {
      const prefetched = prefetchedDrafts.get(action.id);
      prefetchedDrafts.delete(action.id);
      if (prefetched?.candidateState && !prefetched.serialRequired) {
        await onCandidateState(prefetched.candidateState);
      }
      if (prefetched?.error) throw prefetched.error;
      if (prefetched?.serialRequired) {
        await discardPreparedSemanticProgramDraft(prefetched.prepared);
        await emit(onEvent, {
          type: 'genesis.conversion',
          code: 'CONVERSION_PARALLEL_DRAFT_SERIALIZED',
          message: `Serializing Program draft ${action.genesisFile} because both workers changed shared types.`,
          details: {
            action: action.id,
            genesisFile: action.genesisFile,
          },
        });
      }
      if (prefetched?.prepared && !prefetched.serialRequired) {
        result = await installPreparedSemanticProgramDraft({
          prepared: prefetched.prepared,
          observeGitContext: () => gitContext(root),
          onInstallPrepared,
        });
      } else if (!resumedActiveAction) {
        const next = actions[actionIndex + 1];
        const mayPrefetch = next?.kind === 'draft-program'
          && next.draftLayer === action.draftLayer
          && !completed.has(next.id);
        if (mayPrefetch) {
          await emit(onEvent, {
            type: 'genesis.conversion',
            code: 'CONVERSION_PARALLEL_DRAFT_STARTED',
            message: `Drafting two independent Program modules concurrently: ${action.genesisFile} and ${next.genesisFile}.`,
            details: {
              actions: [action.id, next.id],
              maximumWorkers: 2,
              draftLayer: action.draftLayer,
            },
          });
          const common = {
            projectRoot: root,
            context,
            plan,
            discovery: currentDiscovery,
            runner,
            onEvent,
            technologyStack,
          };
          let nextCandidateState = null;
          const [currentOutcome, nextOutcome] = await Promise.allSettled([
            prepareSemanticProgramDraft({
              ...common,
              action,
              onCandidateState,
              activeCandidate: journal.active?.candidate,
            }),
            prepareSemanticProgramDraft({
              ...common,
              action: next,
              onCandidateState: async (candidate) => {
                nextCandidateState = candidate;
              },
              activeCandidate: null,
            }),
          ]);
          if (currentOutcome.status === 'rejected') throw currentOutcome.reason;
          const currentPrepared = currentOutcome.value;
          if (nextOutcome.status === 'rejected') {
            prefetchedDrafts.set(next.id, {
              candidateState: nextCandidateState,
              error: nextOutcome.reason,
            });
          } else {
            const nextPrepared = nextOutcome.value;
            const sharedTypeCollision = preparedDraftChangesSharedTypes(currentPrepared)
              && preparedDraftChangesSharedTypes(nextPrepared);
            prefetchedDrafts.set(next.id, sharedTypeCollision
              ? {
                candidateState: nextCandidateState,
                prepared: nextPrepared,
                serialRequired: true,
              }
              : {
                candidateState: nextCandidateState,
                prepared: nextPrepared,
                serialRequired: false,
              });
            await emit(onEvent, {
              type: 'genesis.conversion',
              code: sharedTypeCollision
                ? 'CONVERSION_PARALLEL_DRAFT_TYPE_COLLISION'
                : 'CONVERSION_PARALLEL_DRAFT_PREPARED',
              message: sharedTypeCollision
                ? `Both concurrent drafts changed genesis/types.md; ${next.genesisFile} will be regenerated serially after ${action.genesisFile} is installed.`
                : `Prepared two isolated Program drafts; installation remains serial and deterministic.`,
              details: {
                actions: [action.id, next.id],
                sharedTypeCollision,
              },
            });
          }
          result = await installPreparedSemanticProgramDraft({
            prepared: currentPrepared,
            observeGitContext: () => gitContext(root),
            onInstallPrepared,
          });
        } else result = await draftSerially();
      } else {
        result = await draftSerially();
      }
    } else if (action.kind === 'validate-program-graph') {
      result = await validateSemanticProgramGraph({
        projectRoot: root,
        plan,
        technologyStack,
      });
    } else if (action.kind === 'align-module') {
      result = await alignSemanticImplementation({
        projectRoot: root,
        context,
        plan,
        discovery: currentDiscovery,
        action,
        runner,
        onEvent,
        observeGitContext: () => gitContext(root),
        onInstallPrepared,
        onCandidateState,
        activeCandidate: journal.active?.candidate,
        technologyStack,
      });
    } else if (action.kind === 'adopt-module') {
      result = await adoptSemanticImplementation({
        projectRoot: root,
        context,
        plan,
        discovery: currentDiscovery,
        action,
        runner,
        onEvent,
        observeGitContext: () => gitContext(root),
        onInstallPrepared,
        onCandidateState,
        activeCandidate: journal.active?.candidate,
        technologyStack,
      });
    } else if (action.kind === 'record-final-artifacts') {
      result = await applyFinalArtifacts({
        projectRoot: root,
        action,
        plan,
        onInstallPrepared,
      });
    } else {
      result = await applyExistingModule({
        projectRoot: root,
        action,
        runner,
        onEvent,
        onInstallPrepared,
      });
    }
    results.push({ id: action.id, kind: action.kind, ...result });
    if (result.status === 'blocked') {
      if (stackContextIncomplete(result.report?.summary, result.report?.diagnostics)) {
        const reasons = [
          result.report?.summary,
          ...(result.report?.diagnostics || []),
        ].filter(Boolean);
        const stackResolution = await resolveTechnologyStack({
          projectRoot: root,
          operation: 'convert',
          runner,
          onEvent,
          reasons,
          force: true,
          write: true,
        });
        await emit(onEvent, {
          type: 'genesis.conversion',
          code: 'CONVERSION_REPLAN_REQUIRED',
          message: 'The stack was enriched with missing technology context; conversion must be replanned against it.',
          details: {
            planId: plan.planId,
            changedFiles: stackResolution.changedFiles,
          },
        });
        return {
          status: 'replan-required',
          planId: plan.planId,
          results,
          stackResolution: {
            changedFiles: stackResolution.changedFiles,
            sourceHash: stackResolution.stack.sourceHash,
          },
          guidance: 'Review genesis/stack.md, then run genesis convert again to create a new plan.',
          journal,
        };
      }
      return {
        status: 'blocked',
        planId: plan.planId,
        results,
        journal,
      };
    }
    currentDiscovery = await discoverConversion({
      projectRoot: root,
      scopeDefinitions: plan.scopes,
      gitContext: context,
      stackContextPaths: technologyStack.contextFiles.map((file) => file.path),
    });
    journal = await completeJournalAction(
      context,
      journal,
      action,
      result.changedPaths,
      currentDiscovery,
    );
    completed.add(action.id);
    await emit(onEvent, {
      type: 'genesis.conversion',
      code: 'CONVERSION_ACTION_COMPLETED',
      message: `Conversion action completed: ${action.id}.`,
      details: {
        id: action.id,
        kind: action.kind,
        changedPaths: result.changedPaths,
      },
    });
  }

  const reconciledOwnership = await reconcileSemanticOwnership({
    projectRoot: root,
    context,
    plan,
    observeGitContext: () => gitContext(root),
  });
  if (reconciledOwnership.status === 'updated') {
    results.push({
      id: 'metadata:ownership-reconcile',
      kind: 'repair-ownership',
      ...reconciledOwnership,
    });
    await emit(onEvent, {
      type: 'genesis.conversion',
      code: 'CONVERSION_OWNERSHIP_RECONCILED',
      message: 'Reconciled exact reviewed module ownership and accepted snapshots before final verification.',
      details: {
        changedPaths: reconciledOwnership.changedPaths,
        checkpointedModules: reconciledOwnership.checkpointedModules,
      },
    });
    currentDiscovery = await discoverConversion({
      projectRoot: root,
      scopeDefinitions: plan.scopes,
      gitContext: context,
      stackContextPaths: technologyStack.contextFiles.map((file) => file.path),
    });
    journal = await refreshConversionJournalInput(
      context,
      journal,
      currentDiscovery,
    );
  }
  let checked = await checkProgramTree({ projectRoot: root });
  if (checked.status !== 'ok') {
    const reasons = programCheckDiagnostics(checked).filter((diagnostic) => (
      STACK_REPAIRABLE_PROGRAM_DIAGNOSTICS.has(diagnostic.code)
    ));
    const reviewedStackState = (plan.inputStates || []).find(
      (entry) => entry.path === STACK_PATH,
    )?.state || null;
    const currentStackState = await pathState(path.join(root, STACK_PATH));
    let stackCurated = reviewedStackState !== null
      && !statesEqual(reviewedStackState, currentStackState);
    if (reasons.length > 0 && !stackCurated) {
      const stackResolution = await resolveTechnologyStack({
        projectRoot: root,
        operation: 'convert',
        runner,
        onEvent,
        reasons,
        force: true,
        write: true,
      });
      if (stackResolution.changedFiles.includes(STACK_PATH)) {
        stackCurated = true;
        technologyStack = stackResolution.stack;
        currentDiscovery = await discoverConversion({
          projectRoot: root,
          scopeDefinitions: plan.scopes,
          gitContext: context,
          stackContextPaths: technologyStack.contextFiles.map((file) => file.path),
        });
        journal = await refreshConversionJournalInput(
          context,
          journal,
          currentDiscovery,
        );
        await emit(onEvent, {
          type: 'genesis.conversion',
          code: 'CONVERSION_STACK_REPAIRED',
          message: 'The stack was enriched from an execution-environment diagnostic; Genesis is rechecking the complete Program.',
          details: {
            changedFiles: stackResolution.changedFiles,
            diagnostics: reasons,
          },
        });
        checked = await checkProgramTree({ projectRoot: root });
      }
    }
    if (checked.status !== 'ok' && stackCurated) {
      const repairDiagnostics = programCheckDiagnostics(checked).filter(
        (diagnostic) => (
          STACK_REPAIRABLE_PROGRAM_DIAGNOSTICS.has(diagnostic.code)
          && typeof diagnostic.programPath === 'string'
        ),
      );
      const modules = new Map(
        (plan.semanticProposal?.modules || []).map((module) => [
          module.genesisFile,
          module,
        ]),
      );
      const actions = new Map(
        conversionActions(plan).map((action) => [action.id, action]),
      );
      for (const programPath of [...new Set(
        repairDiagnostics.map((diagnostic) => diagnostic.programPath),
      )].sort()) {
        const module = modules.get(programPath);
        const action = actions.get(`implementation:${programPath}`);
        if (
          !module
          || module.programDisposition === 'preserve'
          || action?.kind !== 'adopt-module'
        ) continue;
        const diagnostics = repairDiagnostics.filter(
          (diagnostic) => diagnostic.programPath === programPath,
        );
        journal = await reopenCompletedJournalAction(
          context,
          journal,
          action,
          currentDiscovery,
        );
        await emit(onEvent, {
          type: 'genesis.conversion',
          code: 'CONVERSION_PROGRAM_REPAIR_STARTED',
          message: `Reopened the adopted module whose Program contradicts the curated stack: ${programPath}.`,
          details: {
            action: action.id,
            diagnostics,
          },
        });
        const onInstallPrepared = async ({ writes }) => {
          journal = await prepareJournalAction(
            context,
            journal,
            action,
            writes,
          );
        };
        const onCandidateState = async (candidate) => {
          journal = await updateJournalCandidate(
            context,
            journal,
            action,
            candidate,
          );
        };
        const repaired = await adoptSemanticImplementation({
          projectRoot: root,
          context,
          plan,
          discovery: currentDiscovery,
          action,
          runner,
          onEvent,
          observeGitContext: () => gitContext(root),
          onInstallPrepared,
          onCandidateState,
          activeCandidate: journal.active?.candidate,
          technologyStack,
        });
        if (repaired.status === 'blocked') {
          throw new GenesisError(
            'CONVERSION_PROGRAM_REPAIR_BLOCKED',
            `Program repair was blocked after stack curation: ${programPath}.`,
            {
              programPath,
              diagnostics,
              candidateDirectory: repaired.candidateDirectory,
            },
          );
        }
        currentDiscovery = await discoverConversion({
          projectRoot: root,
          scopeDefinitions: plan.scopes,
          gitContext: context,
          stackContextPaths: technologyStack.contextFiles.map((file) => file.path),
        });
        journal = await completeJournalAction(
          context,
          journal,
          action,
          repaired.changedPaths,
          currentDiscovery,
        );
        results.push({
          id: action.id,
          kind: 'repair-program',
          ...repaired,
        });
        await emit(onEvent, {
          type: 'genesis.conversion',
          code: 'CONVERSION_PROGRAM_REPAIRED',
          message: `Reconciled the adopted Program with the curated stack: ${programPath}.`,
          details: {
            action: action.id,
            changedPaths: repaired.changedPaths,
          },
        });
        checked = await checkProgramTree({ projectRoot: root });
        if (checked.status === 'ok') break;
      }
    }
  }
  if (checked.status !== 'ok') {
    throw new GenesisError(
      'CONVERSION_PROGRAM_CHECK_FAILED',
      'Converted Genesis project has structural, graph, or ownership diagnostics.',
      {
        diagnostics: programCheckDiagnostics(checked),
      },
    );
  }
  currentDiscovery = await discoverConversion({
    projectRoot: root,
    scopeDefinitions: plan.scopes,
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path),
  });
  journal = await refreshConversionJournalInput(
    context,
    journal,
    currentDiscovery,
  );
  let verification;
  try {
    verification = await verifyProject(root, technologyStack, onEvent);
  } catch (error) {
    if (
      error?.code === 'CONVERSION_PREPARATION_FAILED'
      || error?.code === 'CONVERSION_VERIFICATION_FAILED'
    ) {
      journal = await recordConversionVerificationFailure(
        context,
        journal,
        {
          code: error.code,
          repairablePaths: verificationRepairablePaths(
            plan,
            error,
            journal.expectedInputStates,
          ),
        },
      );
    }
    throw error;
  }
  const finalDiscovery = await discoverConversion({
    projectRoot: root,
    scopeDefinitions: plan.scopes,
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path),
  });
  const remaining = [
    ...finalDiscovery.inventory.supportedUnowned,
    ...finalDiscovery.inventory.unsupportedProduction,
    ...finalDiscovery.inventory.unclassified,
  ].filter((file) => file.inScope);
  if (
    finalDiscovery.blocked
    || finalDiscovery.deterministicActions.length > 0
    || remaining.length > 0
  ) {
    throw new GenesisError(
      'CONVERSION_DID_NOT_CONVERGE',
      'Conversion completed its reviewed actions but actionable gaps remain.',
      {
        deterministicActions: finalDiscovery.deterministicActions,
        remainingConversionCandidates: remaining,
        ownershipConflicts: finalDiscovery.inventory.ownershipConflicts,
      },
    );
  }
  journal = await completeConversionJournal(context, journal, finalDiscovery);
  return {
    status: 'completed',
    planId: plan.planId,
    results,
    verification,
    convergence: {
      inputHash: finalDiscovery.inputHash,
      completeModules: finalDiscovery.inventory.completeModules.length,
      remainingActions: 0,
    },
    journal: {
      status: journal.status,
      completed: journal.completed.map((entry) => entry.id),
    },
  };
}

export async function convert({
  projectRoot,
  paths = [],
  compilationHints = [],
  write = false,
  resume = false,
  abort = false,
  allowDirtyStart = false,
  runner,
  onEvent,
}) {
  const normalizedHints = normalizeCompilationHints(compilationHints);
  const root = path.resolve(projectRoot);
  const context = await gitContext(root);
  if (abort) {
    if (resume || write || paths.length > 0 || normalizedHints.length > 0) {
      throw new GenesisError(
        'CONVERSION_ABORT_CONFLICT',
        'Conversion abort accepts no scopes, hints, resume, or write operation.',
        {
          compilationHints: normalizedHints,
          paths,
          resume,
          write,
        },
      );
    }
    return abortConversion(context, root);
  }
  if ((write || resume) && normalizedHints.length > 0) {
    throw new GenesisError(
      'CONVERSION_HINTS_PLAN_ONLY',
      'Conversion hints are accepted while creating the reviewed plan, not while writing or resuming it.',
      {
        compilationHints: normalizedHints,
        guidance: 'Plan again with the hints, review that saved plan, then apply or resume it without repeating --hint.',
      },
    );
  }
  let technologyStack = await readTechnologyStack(root);
  if (!write && !resume) {
    const stackResolution = await resolveTechnologyStack({
      projectRoot: root,
      operation: 'convert',
      runner,
      onEvent,
      write: false,
    });
    if (stackResolution.changedFiles.includes(STACK_PATH)) {
      throw new GenesisError(
        'CONVERSION_STACK_UPDATE_REQUIRED',
        'Conversion planning discovered missing technology context without changing the project.',
        {
          candidateDirectory: stackResolution.candidateDirectory,
          changedFiles: stackResolution.changedFiles,
          diff: stackResolution.diff,
          guidance: 'Run genesis stack resolve, review the stack change, then run genesis convert again.',
        },
      );
    }
    technologyStack = stackResolution.stack;
  }
  let stackContextPaths = technologyStack.contextFiles.map((file) => file.path);
  if (resume && paths.length > 0) {
    throw new GenesisError(
      'CONVERSION_RESUME_SCOPE_FORBIDDEN',
      'A resumed conversion uses the scope stored in its reviewed plan.',
      { paths },
    );
  }
  const savedPlan = write || resume ? await loadConversionPlan(context) : null;
  const effectivePaths = paths.length > 0
    ? paths
    : (write || resume) && savedPlan
      ? savedPlan.scopes.map((scope) => scope.path)
      : [];
  let discovery = await discoverConversion({
    projectRoot: root,
    paths: effectivePaths,
    scopeDefinitions: resume && savedPlan ? savedPlan.scopes : null,
    gitContext: context,
    stackContextPaths,
  });
  await emit(onEvent, discoveryEvent(discovery));

  if (write || resume) {
    return executeReviewedPlan({
      root,
      context,
      plan: savedPlan,
      discovery,
      resume,
      allowDirtyStart,
      runner,
      onEvent,
      technologyStack,
    });
  }

  let proposal = null;
  let plannerReport = null;
  if (!discovery.blocked && discovery.semanticPlanningRequired) {
    await emit(onEvent, {
      type: 'genesis.conversion',
      code: 'CONVERSION_PLANNING_STARTED',
      message: 'Isolated semantic conversion planning started.',
      details: { inputHash: discovery.inputHash },
    });
    ({ proposal, report: plannerReport } = await requestConversionProposal({
      compilationHints: normalizedHints,
      context,
      projectRoot: root,
      discovery,
      technologyStack,
      runner,
      onEvent,
    }));
    if (stackContextIncomplete(
      proposal?.summary,
      proposal?.diagnostics,
      plannerReport?.summary,
      plannerReport?.diagnostics,
    )) {
      const reasons = [
        proposal?.summary,
        ...(proposal?.diagnostics || []),
        plannerReport?.summary,
        ...(plannerReport?.diagnostics || []),
      ].filter(Boolean);
      const stackResolution = await resolveTechnologyStack({
        projectRoot: root,
        operation: 'convert',
        runner,
        onEvent,
        reasons: [...normalizedHints, ...reasons],
        force: true,
        write: false,
      });
      throw new GenesisError(
        'CONVERSION_STACK_UPDATE_REQUIRED',
        'Semantic planning identified missing technology context without changing the project.',
        {
          candidateDirectory: stackResolution.candidateDirectory,
          changedFiles: stackResolution.changedFiles,
          diff: stackResolution.diff,
          reasons,
          guidance: 'Run genesis stack resolve, review the stack change, then run genesis convert again.',
        },
      );
    }
  }
  const plan = buildConversionPlan({
    compilationHints: normalizedHints,
    context,
    discovery,
    proposal,
    plannerReport,
  });
  await persistConversionPlan(context, plan);
  await emit(onEvent, {
    type: 'genesis.conversion',
    code: 'CONVERSION_PLAN_SAVED',
    message: `Saved conversion plan ${plan.planId}.`,
    details: {
      planId: plan.planId,
      status: plan.status,
    },
  });
  return plan;
}
