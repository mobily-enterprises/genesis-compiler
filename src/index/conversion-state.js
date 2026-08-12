import path from 'node:path';

import { readConversionJournal } from './conversion-journal.js';
import { discoverConversion } from './conversion-inventory.js';
import {
  assertCompatiblePlan,
  loadConversionPlan,
  readConversionPlannerRun,
} from './conversion-plan.js';
import { asDiagnostic, GenesisError } from './errors.js';
import { gitContext } from './git.js';
import { readTechnologyStack } from './stack.js';

function state(status, {
  diagnostic = null,
  journalStatus = null,
  planId = null,
  planStatus = null,
  plannerCandidateDirectory = null,
  plannerStatus = null,
} = {}) {
  return Object.freeze({
    status,
    planId,
    planStatus,
    plannerStatus,
    plannerCandidateDirectory,
    journalStatus,
    ...(diagnostic === null ? {} : { diagnostic }),
  });
}

async function conversionStack(projectRoot) {
  const stack = await readTechnologyStack(projectRoot);
  if (stack.format !== 'ledger' || stack.catalogResolved !== true) {
    throw new GenesisError(
      'STACK_COMPACTION_REQUIRED',
      'Conversion requires an explicit compact registered stack ledger.',
      { path: stack.path, format: stack.format },
    );
  }
  return stack;
}

function resumeBaseCurrent(plan, context) {
  return plan.base.branch === context.branch
    && plan.base.head === context.head
    && plan.base.subtree === context.subtree;
}

/**
 * Reads the persisted conversion lifecycle without changing its plan, journal,
 * candidates, migration version, or project files.
 */
export async function inspectConversionState({ projectRoot } = {}) {
  try {
    const root = path.resolve(projectRoot);
    const context = await gitContext(root);
    const [plan, journal, plannerRun] = await Promise.all([
      loadConversionPlan(context),
      readConversionJournal(context, { writeMigration: false }),
      readConversionPlannerRun(context),
    ]);

    if (plan === null && journal === null && plannerRun !== null) {
      return state(
        plannerRun.status === 'failed' ? 'planning-failed' : 'planning',
        {
          diagnostic: plannerRun.diagnostic,
          plannerCandidateDirectory: plannerRun.candidateDirectory,
          plannerStatus: plannerRun.status,
        },
      );
    }
    if (plan === null && journal === null) return state('absent');
    if (journal?.status === 'running') {
      if (plan === null || journal.planId !== plan.planId) {
        return state('invalid', {
          diagnostic: {
            code: 'CONVERSION_PLAN_JOURNAL_CONFLICT',
            message: 'The unfinished conversion journal does not match the reviewed plan.',
            details: {
              journalPlanId: journal.planId,
              planId: plan?.planId || null,
            },
          },
          journalStatus: journal.status,
          planId: plan?.planId || null,
          planStatus: plan?.status || null,
        });
      }
      if (!resumeBaseCurrent(plan, context)) {
        return state('invalid', {
          diagnostic: {
            code: 'CONVERSION_PLAN_STALE',
            message: 'The branch, base, or project subtree changed during conversion.',
          },
          journalStatus: journal.status,
          planId: plan.planId,
          planStatus: plan.status,
        });
      }
      await conversionStack(root);
      return state('running', {
        journalStatus: journal.status,
        planId: plan.planId,
        planStatus: plan.status,
      });
    }
    if (plan === null) {
      return state('invalid', {
        diagnostic: {
          code: 'CONVERSION_PLAN_REQUIRED',
          message: 'Conversion journal history exists without its reviewed plan.',
        },
        journalStatus: journal?.status || null,
      });
    }
    if (journal?.status === 'completed' && journal.planId === plan.planId) {
      return state('completed', {
        journalStatus: journal.status,
        planId: plan.planId,
        planStatus: plan.status,
      });
    }
    if (plan.status === 'blocked') {
      return state('blocked', {
        journalStatus: journal?.status || null,
        planId: plan.planId,
        planStatus: plan.status,
      });
    }
    if (!['converged', 'planned'].includes(plan.status)) {
      return state('invalid', {
        diagnostic: {
          code: 'CONVERSION_PLAN_INVALID',
          message: 'The reviewed conversion plan has an unsupported lifecycle status.',
        },
        journalStatus: journal?.status || null,
        planId: plan.planId,
        planStatus: plan.status,
      });
    }

    const stack = await conversionStack(root);
    const discovery = await discoverConversion({
      gitContext: context,
      projectRoot: root,
      scopeDefinitions: plan.scopes,
      stackContextPaths: stack.contextFiles.map((file) => file.path),
    });
    try {
      assertCompatiblePlan(plan, context, discovery);
      return state('ready', {
        journalStatus: journal?.status || null,
        planId: plan.planId,
        planStatus: plan.status,
      });
    } catch (error) {
      if (error?.code !== 'CONVERSION_PLAN_STALE') throw error;
      return state('stale', {
        diagnostic: asDiagnostic(error),
        journalStatus: journal?.status || null,
        planId: plan.planId,
        planStatus: plan.status,
      });
    }
  } catch (error) {
    return state('invalid', { diagnostic: asDiagnostic(error) });
  }
}
