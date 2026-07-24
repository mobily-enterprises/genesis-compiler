import path from 'node:path';

import { checkProgramTree } from './check.js';
import {
  applyExistingModule,
  applyFinalArtifacts,
  applySemanticModule,
  conversionActions,
} from './conversion-apply.js';
import {
  beginJournalAction,
  completeConversionJournal,
  completeJournalAction,
  newConversionJournal,
  prepareJournalAction,
  readConversionJournal,
  resetJournalAction,
  writeConversionJournal,
} from './conversion-journal.js';
import {
  assertCompatiblePlan,
  buildConversionPlan,
  loadConversionPlan,
  persistConversionPlan,
  requestConversionProposal,
} from './conversion-plan.js';
import { discoverConversion } from './conversion-inventory.js';
import { GenesisError } from './errors.js';
import { changedGitPaths, gitContext } from './git.js';
import { readTechnologyStack } from './stack.js';
import {
  pathState,
  statesEqual,
} from './utils.js';
import { executeStackCommands } from './verification.js';

async function emit(onEvent, value) {
  if (onEvent) await onEvent(value);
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
      tests: discovery.inventory.tests.length,
      finalArtifacts: discovery.inventory.finalArtifacts.length,
      deterministicActions: discovery.deterministicActions.length,
      semanticPlanningRequired: discovery.semanticPlanningRequired,
      blocked: discovery.blocked,
    },
  };
}

function verifyProject(projectRoot, stack, onEvent) {
  return executeStackCommands({
    projectRoot,
    stack,
    kinds: ['verify'],
    failureCode: () => 'CONVERSION_VERIFICATION_FAILED',
    commandStarted: (command) => emit(onEvent, {
      type: 'genesis.conversion',
      code: 'CONVERSION_VERIFICATION_COMMAND',
      message: `Verifying the converted project: ${command.label}.`,
      details: {
        kind: command.kind,
        label: command.label,
        argv: command.argv,
      },
    }),
  });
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
      discovery.inputHash,
    );
    await emit(onEvent, {
      type: 'genesis.conversion',
      code: 'CONVERSION_ACTION_RECOVERED',
      message: `Recovered fully installed conversion action: ${action.id}.`,
      details: { id: action.id, changedPaths },
    });
    return recovered;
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

async function executeReviewedPlan({
  root,
  context,
  plan,
  discovery,
  resume,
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
          || plan.inventory.ownershipConflicts,
      },
    );
  }
  if (!resume) {
    assertCompatiblePlan(plan, context, discovery);
    const dirty = await changedGitPaths(context, context.head);
    if (dirty.length > 0) {
      throw new GenesisError(
        'CONVERSION_DIRTY_WORKTREE',
        'Conversion application requires the reviewed clean Git starting state.',
        { changedPaths: dirty },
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
  }
  if (journal.expectedInputHash !== discovery.inputHash) {
    throw new GenesisError(
      'CONVERSION_RESUME_INPUT_CHANGED',
      'Project inputs differ from the last accepted conversion step.',
      {
        planId: plan.planId,
        expectedInputHash: journal.expectedInputHash,
        actualInputHash: discovery.inputHash,
        active: journal.active,
      },
    );
  }

  const completed = new Set(journal.completed.map((entry) => entry.id));
  const results = [];
  let currentDiscovery = discovery;
  for (const action of conversionActions(plan)) {
    if (completed.has(action.id)) continue;
    journal = await beginJournalAction(context, journal, action, currentDiscovery);
    await emit(onEvent, {
      type: 'genesis.conversion',
      code: 'CONVERSION_ACTION_STARTED',
      message: `Conversion action started: ${action.id}.`,
      details: { id: action.id, kind: action.kind },
    });
    const onInstallPrepared = async ({ writes }) => {
      journal = await prepareJournalAction(context, journal, action, writes);
    };
    let result;
    if (action.kind === 'assimilate-module') {
      result = await applySemanticModule({
        projectRoot: root,
        context,
        plan,
        discovery: currentDiscovery,
        action,
        runner,
        onEvent,
        observeGitContext: () => gitContext(root),
        onInstallPrepared,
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
      currentDiscovery.inputHash,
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

  const checked = await checkProgramTree({ projectRoot: root });
  if (checked.status !== 'ok') {
    throw new GenesisError(
      'CONVERSION_PROGRAM_CHECK_FAILED',
      'Converted Genesis project has structural, graph, or ownership diagnostics.',
      {
        diagnostics: [
          ...(checked.diagnostics || []),
          ...checked.files.flatMap((file) => file.diagnostics),
        ],
      },
    );
  }
  const verification = await verifyProject(root, technologyStack, onEvent);
  const finalDiscovery = await discoverConversion({
    projectRoot: root,
    scopeDefinitions: plan.scopes,
    gitContext: context,
    stackContextPaths: technologyStack.contextFiles.map((file) => file.path),
  });
  const remaining = finalDiscovery.inventory.supportedUnowned
    .filter((file) => file.inScope);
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
        supportedUnowned: remaining,
        ownershipConflicts: finalDiscovery.inventory.ownershipConflicts,
      },
    );
  }
  journal = await completeConversionJournal(context, journal, finalDiscovery.inputHash);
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
  write = false,
  resume = false,
  runner,
  onEvent,
}) {
  const root = path.resolve(projectRoot);
  const context = await gitContext(root);
  const technologyStack = await readTechnologyStack(root);
  const stackContextPaths = technologyStack.contextFiles.map((file) => file.path);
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
  const discovery = await discoverConversion({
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
      projectRoot: root,
      discovery,
      technologyStack,
      runner,
      onEvent,
    }));
  }
  const plan = buildConversionPlan({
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
