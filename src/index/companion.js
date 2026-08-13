import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import { readInstalledAsset } from './assets.js';
import { readBlueprint } from './blueprint.js';
import { isCodexThreadId } from './codex-identities.js';
import { GenesisError, asDiagnostic } from './errors.js';
import { gitContext } from './git.js';
import { compareFileStates, gitVisibleFileStates } from './initialization-tree.js';
import {
  clearCompanionRun,
  companionInputIdentity,
  COMPANION_PROGRAM_ROOT,
  COMPANION_STATE_PATH,
  inspectCompanionState,
  readCompanionRun,
  writeCompanionState,
  writeCompanionRun,
} from './companion-program.js';
import { companionStackModel, readCompanionStack } from './companion-stack.js';
import { preflightStackResources } from './stack-preflight.js';
import { resolveStackKnowledge } from './stack-knowledge.js';
import { executeStackCommands } from './verification.js';
import { acquireRunLock } from './run-lock.js';
import { deepFreeze, normalizeRelative, stableJson } from './utils.js';

const PHASES = Object.freeze(['build', 'deslop', 'verify', 'program']);
const COMPANION_LOCK_PATH = '.genesis/run.lock';
const ROLE_ASSET = Object.freeze({
  build: 'companionBuild',
  deslop: 'companionDeslop',
  program: 'companionProgram',
});
async function emit(onEvent, code, message, details = {}) {
  if (!onEvent) return;
  try {
    await onEvent(Object.freeze({
      type: 'genesis.companion',
      code,
      message,
      details: Object.freeze(details),
    }));
  } catch {
    // Progress observers do not control the workflow.
  }
}

async function withCompanionLock(projectRoot, operation) {
  const lockPath = path.join(projectRoot, COMPANION_LOCK_PATH);
  await mkdir(path.dirname(lockPath), { recursive: true });
  const lock = await acquireRunLock({
    lockPath,
    runId: 'genesis-companion',
    concurrentCode: 'COMPANION_RUN_ACTIVE',
    concurrentMessage: 'Another Genesis workflow is active in this project.',
  });
  try {
    return await operation();
  } finally {
    await lock.release();
  }
}

function phaseIndex(phase) {
  const index = PHASES.indexOf(phase);
  return index === -1 ? 0 : index;
}

function codePath(file) {
  const first = file.split('/')[0];
  return !['.genesis', 'genesis'].includes(first);
}

function mergeFiles(...groups) {
  return [...new Set(groups.flat())].sort();
}

function phaseWriteViolation(phase, changed) {
  const forbidden = phase === 'program'
    ? changed.filter((file) => (
      !file.startsWith(`${COMPANION_PROGRAM_ROOT}/`)
      && file !== '.genesis/run.json'
    ))
    : changed.filter((file) => !codePath(file) && file !== '.genesis/run.json');
  if (forbidden.length === 0) return;
  throw new GenesisError(
    'COMPANION_PHASE_WRITE_BOUNDARY_VIOLATED',
    phase === 'program'
      ? `Program refresh changed files outside ${COMPANION_PROGRAM_ROOT}: ${forbidden.join(', ')}.`
      : `${phase} changed Genesis input or state files: ${forbidden.join(', ')}.`,
    { phase, paths: forbidden },
  );
}

function affectedSubsystems(files) {
  return [...new Set(files.map((file) => path.posix.dirname(file)))].sort();
}

function projectFiles(files) {
  return files.filter(codePath).sort();
}

function knowledgePrompt(knowledge) {
  return knowledge.components.map(({ component, skill, references }) => [
    `## Selected component: ${component}`,
    ...(skill ? [
      '',
      '### Skill',
      '',
      skill,
      ...references.flatMap((resource) => [
        '',
        `#### ${resource.path}`,
        '',
        resource.source,
      ]),
    ] : []),
  ].join('\n')).join('\n\n');
}

async function rolePrompt({ affected, diagnostic, knowledge, phase, projectRoot, stack }) {
  const instructions = await readInstalledAsset(ROLE_ASSET[phase]);
  const context = {
    phase,
    projectRoot,
    stack: companionStackModel(stack),
    affectedFiles: affected,
    affectedSubsystems: affectedSubsystems(affected),
    previousDiagnostic: diagnostic || null,
  };
  return [
    instructions,
    '',
    'CURRENT CONTEXT',
    '',
    '```json',
    stableJson(context).trimEnd(),
    '```',
    ...(phase === 'build' ? [
      '',
      'SELECTED STACK KNOWLEDGE',
      '',
      knowledgePrompt(knowledge) || 'No additional technology instructions.',
    ] : []),
    ...(phase === 'deslop' ? [
      '',
      'SELECTED STACK DESLOP GUIDANCE',
      '',
      stack.deslop || 'No additional technology-specific Deslop guidance.',
    ] : []),
  ].join('\n');
}

function normalizedRoleResult(result, phase) {
  if (
    !result
    || !['completed', 'blocked'].includes(result.status)
    || typeof result.summary !== 'string'
    || typeof result.diagnostic !== 'string'
  ) {
    throw new GenesisError(
      'COMPANION_RESULT_INVALID',
      `Genesis ${phase} returned a malformed result.`,
    );
  }
  return result;
}

function sessionFrom(value) {
  const session = value?.runner?.sessionId || value?.details?.sessionId;
  return isCodexThreadId(session) ? session : null;
}

async function runRole({
  affected,
  knowledge,
  onEvent,
  phase,
  projectRoot,
  runner,
  stack,
  state,
}) {
  const beforeRole = await gitVisibleFileStates(projectRoot);
  let result;
  const outputSchema = JSON.parse(await readInstalledAsset('companionResultSchema'));
  const prompt = await rolePrompt({
    affected,
    diagnostic: state.diagnostic,
    knowledge,
    phase,
    projectRoot,
    stack,
  });
  const roleEvent = async (event) => {
    if (event?.code === 'CODEX_THREAD_STARTED' && isCodexThreadId(event.details?.threadId)) {
      state.sessions = { ...(state.sessions || {}), [phase]: event.details.threadId };
      await writeCompanionRun(projectRoot, state);
    }
    if (phase === 'build' && event?.code === 'CODEX_FILE_CHANGE') {
      const reported = (event.details?.paths || []).flatMap((file) => {
        try {
          const canonical = normalizeRelative(file);
          return canonical && codePath(canonical) ? [canonical] : [];
        } catch {
          return [];
        }
      });
      state.affected = [...new Set([...(state.affected || []), ...projectFiles(reported)])].sort();
      await writeCompanionRun(projectRoot, state);
    }
    if (onEvent) {
      try { await onEvent(event); } catch { /* Progress observers do not control work. */ }
    }
  };
  const invoke = (sessionId) => runner({
    phase,
    workspaceRoot: projectRoot,
    outputSchema,
    prompt,
    sessionId,
    onEvent: roleEvent,
  });
  let activeSession = isCodexThreadId(state.sessions?.[phase]) ? state.sessions[phase] : null;
  try {
    state.status = 'running';
    state.diagnostic = null;
    await writeCompanionRun(projectRoot, state);
    await emit(onEvent, 'COMPANION_PHASE_STARTED', `Genesis started ${phase} in the local project.`, { phase });
    try {
      result = await invoke(activeSession);
    } catch (error) {
      const observedSession = sessionFrom(error) || activeSession;
      if (observedSession) {
        state.sessions = { ...(state.sessions || {}), [phase]: observedSession };
      }
      if (activeSession !== null && error?.code === 'CODEX_APP_SERVER_SESSION_RESUME_FAILED') {
        await emit(
          onEvent,
          'COMPANION_SESSION_REPLACED',
          `The prior ${phase} thread was unavailable; Genesis is continuing in the same local tree with a fresh thread.`,
          { phase, sessionId: activeSession },
        );
        activeSession = null;
        delete state.sessions[phase];
        await writeCompanionRun(projectRoot, state);
        result = await invoke(null);
      } else throw error;
    }
    result = normalizedRoleResult(result, phase);
    const changed = compareFileStates(beforeRole, await gitVisibleFileStates(projectRoot)).changed;
    if (phase === 'build') {
      state.affected = mergeFiles(state.affected || [], changed.filter(codePath));
    }
    phaseWriteViolation(phase, changed);
    const observedSession = sessionFrom(result);
    if (observedSession) state.sessions = { ...(state.sessions || {}), [phase]: observedSession };
    state.diagnostic = result.status === 'blocked' ? result.diagnostic || result.summary : null;
    await writeCompanionRun(projectRoot, {
      ...state,
      phase,
      status: result.status,
      diagnostic: state.diagnostic,
    });
    if (result.status === 'blocked') {
      throw new GenesisError(
        'COMPANION_PHASE_BLOCKED',
        result.diagnostic || result.summary,
        { phase, sessionId: observedSession },
      );
    }
    await emit(onEvent, 'COMPANION_PHASE_COMPLETED', `Genesis completed ${phase}.`, { phase });
    return result;
  } catch (error) {
    let failure = error;
    const changed = compareFileStates(beforeRole, await gitVisibleFileStates(projectRoot)).changed;
    if (phase === 'build') {
      state.affected = mergeFiles(state.affected || [], changed.filter(codePath));
    }
    try { phaseWriteViolation(phase, changed); } catch (boundaryError) { failure = boundaryError; }
    const observedSession = sessionFrom(failure) || sessionFrom(error);
    if (observedSession) state.sessions = { ...(state.sessions || {}), [phase]: observedSession };
    state.diagnostic = failure.message;
    await writeCompanionRun(projectRoot, {
      ...state,
      phase,
      status: 'failed',
      diagnostic: failure.message,
    });
    throw failure;
  }
}

async function runCommands({ onEvent, projectRoot, stack }) {
  return executeStackCommands({
    projectRoot,
    stack,
    commandStarted: (command) => emit(onEvent, 'COMPANION_VERIFY_STARTED',
      `Verifying: ${command.label}.`, { command: command.argv, label: command.label }),
    commandCompleted: (command) => emit(onEvent, 'COMPANION_VERIFY_COMPLETED',
      `Verification passed: ${command.label}.`, { command: command.argv, label: command.label }),
    failureCode: () => 'COMPANION_VERIFY_FAILED',
  });
}

function initialRun(input, existing, affected = []) {
  if (existing?.inputIdentity === input.identity) {
    return {
      inputIdentity: input.identity,
      workspaceRoot: input.workspaceRoot,
      phase: PHASES.includes(existing.phase) ? existing.phase : 'build',
      status: existing.status || 'failed',
      diagnostic: existing.diagnostic || null,
      sessions: existing.sessions || {},
      affected: Array.isArray(existing.affected) ? existing.affected : [],
      verification: Array.isArray(existing.verification) ? existing.verification : [],
    };
  }
  return {
    inputIdentity: input.identity,
    workspaceRoot: input.workspaceRoot,
    phase: 'build',
    status: 'new',
    diagnostic: null,
    sessions: {},
    affected: [...affected],
    verification: [],
  };
}

function blockedResult(error, phase) {
  return deepFreeze({
    status: 'blocked',
    summary: error.message,
    phase,
    diagnostics: [asDiagnostic(error)],
    guidance: 'Fix the diagnostic and run the same Genesis command again. Local work and the phase thread are preserved.',
  });
}

async function programWarningResult({ before, error, projectRoot, summary, verification }) {
  const changedFiles = compareFileStates(
    before,
    await gitVisibleFileStates(projectRoot),
  ).changed;
  return deepFreeze({
    status: 'completed-with-warning',
    summary,
    phase: 'program',
    changedFiles,
    verification,
    diagnostics: [asDiagnostic(error)],
    guidance: 'The implementation was not rejected. Review its Git diff, then run genesis program or genesis realize to retry only the saved Program phase.',
  });
}

function isProgramOnlyFailure(error, phase) {
  return phase === 'program' && error?.code !== 'COMPANION_PHASE_WRITE_BOUNDARY_VIOLATED';
}

function preflightBlocked(preflight) {
  return deepFreeze({
    status: 'blocked',
    summary: preflight.message,
    phase: 'preflight',
    diagnostics: [{ code: preflight.code, message: preflight.message, details: preflight.details }],
    guidance: 'Supply the Stack-declared resource and run genesis realize again. No model turn was started.',
  });
}

function conflictingRunResult(run) {
  const error = new GenesisError(
    'COMPANION_RUN_PHASE_CONFLICT',
    `A saved ${run.phase} realization phase must be continued or aborted before a standalone Program refresh.`,
    { phase: run.phase, status: run.status },
  );
  return deepFreeze({
    status: 'blocked',
    summary: error.message,
    phase: run.phase,
    diagnostics: [asDiagnostic(error)],
    guidance: 'Run genesis realize to continue, or genesis realize --abort to discard only the saved continuation state.',
  });
}

export async function realizeCompanion({
  onEvent,
  projectRoot,
  runner,
  abort = false,
} = {}) {
  if (typeof projectRoot !== 'string' || (!abort && typeof runner !== 'function')) {
    throw new GenesisError('COMPANION_REQUEST_INVALID', 'Companion realization needs a project root and model runner.');
  }
  const root = (await gitContext(projectRoot)).projectRoot;
  return withCompanionLock(root, () => realizeLocked({ abort, onEvent, root, runner }));
}

export async function refreshCompanionProgram({ onEvent, projectRoot, runner } = {}) {
  const root = (await gitContext(projectRoot)).projectRoot;
  return withCompanionLock(root, () => refreshProgramLocked({ onEvent, root, runner }));
}

async function realizeLocked({ abort, onEvent, root, runner }) {
  if (abort) {
    await clearCompanionRun(root);
    return deepFreeze({
      status: 'aborted',
      summary: 'Discarded only the saved Genesis phase/thread state. Local project changes were left untouched.',
      phase: 'completed',
      diagnostics: [],
      guidance: 'Use Git to review or discard local code changes.',
    });
  }

  let stack;
  try {
    stack = await readCompanionStack(root);
    await readBlueprint(root, { required: true, requireDescription: true });
  } catch (error) {
    return blockedResult(error, 'preflight');
  }

  const [input, before, savedRun] = await Promise.all([
    companionInputIdentity(root, stack),
    gitVisibleFileStates(root),
    readCompanionRun(root),
  ]);
  const sameInput = savedRun?.inputIdentity === input.identity;
  if (savedRun !== null && !sameInput) {
    await emit(
      onEvent,
      'COMPANION_INPUT_CHANGED',
      'Blueprint, Stack selection, or selected Stack guidance changed; Genesis kept the local tree and started a fresh phase thread.',
      { previousPhase: savedRun.phase || null },
    );
  }
  const state = initialRun(input, sameInput ? savedRun : null, savedRun?.affected || []);

  if (state.phase === 'build') {
    const preflight = preflightStackResources({ resources: stack.resources });
    if (preflight) return preflightBlocked(preflight);
  }

  await writeCompanionRun(root, state);
  let affected = state.affected;
  const verification = [...state.verification];
  try {
    const knowledge = state.phase === 'build'
      ? await resolveStackKnowledge({ components: stack.components })
      : null;
    for (let index = phaseIndex(state.phase); index < PHASES.length; index += 1) {
      const phase = PHASES[index];
      state.phase = phase;
      if (phase === 'build') {
        await runRole({ affected, knowledge, onEvent, phase, projectRoot: root, runner, stack, state });
        affected = state.affected;
      } else if (phase === 'deslop' && affected.length > 0) {
        await runRole({ affected, knowledge, onEvent, phase, projectRoot: root, runner, stack, state });
      } else if (phase === 'verify' && stack.commands.length > 0) {
        verification.push(...await runCommands({ onEvent, projectRoot: root, stack }));
        state.verification = verification;
      } else if (phase === 'program') {
        await runRole({ affected, knowledge, onEvent, phase, projectRoot: root, runner, stack, state });
      }
      state.phase = PHASES[index + 1] || phase;
      state.status = 'completed';
      state.diagnostic = null;
      await writeCompanionRun(root, state);
    }
    const saved = await writeCompanionState({ projectRoot: root, stack, verification });
    await clearCompanionRun(root);
    const changedFiles = compareFileStates(before, await gitVisibleFileStates(root)).changed;
    if (!changedFiles.includes(COMPANION_STATE_PATH)) changedFiles.push(COMPANION_STATE_PATH);
    changedFiles.sort();
    return deepFreeze({
      status: 'completed',
      summary: 'Updated the local codebase, simplified it, verified declared commands, and refreshed its explanatory Program.',
      phase: 'completed',
      changedFiles,
      subsystems: saved.program.subsystems,
      diagnostics: [],
      guidance: 'Review the ordinary Git diff and commit it when satisfied.',
    });
  } catch (error) {
    const failedPhase = state.phase;
    if (state.phase === 'verify') state.phase = 'build';
    state.status = 'failed';
    state.diagnostic = error.message;
    await writeCompanionRun(root, state);
    if (isProgramOnlyFailure(error, failedPhase)) {
      return programWarningResult({
        before,
        error,
        projectRoot: root,
        summary: 'Code changes and declared verification completed, but the explanatory Program refresh did not.',
        verification,
      });
    }
    return blockedResult(error, state.phase);
  }
}

async function refreshProgramLocked({ onEvent, root, runner }) {
  await readBlueprint(root, { required: true, requireDescription: true });
  const stack = await readCompanionStack(root);
  const [input, before, existing] = await Promise.all([
    companionInputIdentity(root, stack),
    gitVisibleFileStates(root),
    readCompanionRun(root),
  ]);
  if (existing !== null && existing.phase !== 'program') return conflictingRunResult(existing);
  const state = initialRun(input, existing);
  state.phase = 'program';
  try {
    await runRole({
      affected: [],
      knowledge: null,
      onEvent,
      phase: 'program',
      projectRoot: root,
      runner,
      stack,
      state,
    });
    const saved = await writeCompanionState({
      projectRoot: root,
      stack,
      verification: state.verification,
    });
    await clearCompanionRun(root);
    const changedFiles = compareFileStates(before, await gitVisibleFileStates(root)).changed;
    if (!changedFiles.includes(COMPANION_STATE_PATH)) {
      changedFiles.push(COMPANION_STATE_PATH);
      changedFiles.sort();
    }
    return deepFreeze({
      status: 'completed',
      summary: 'Refreshed the explanatory Program from the current codebase.',
      phase: 'completed',
      programFiles: saved.program.files,
      changedFiles,
      subsystems: saved.program.subsystems,
      diagnostics: [],
      guidance: 'Review the ordinary Git diff.',
    });
  } catch (error) {
    state.status = 'failed';
    state.diagnostic = error.message;
    await writeCompanionRun(root, state);
    if (isProgramOnlyFailure(error, 'program')) {
      return programWarningResult({
        before,
        error,
        projectRoot: root,
        summary: 'The explanatory Program refresh did not complete; the codebase was not rejected.',
        verification: state.verification,
      });
    }
    return blockedResult(error, 'program');
  }
}

export async function checkCompanion({ projectRoot } = {}) {
  const root = (await gitContext(projectRoot)).projectRoot;
  await readBlueprint(root, { required: true, requireDescription: true });
  const stack = await readCompanionStack(root);
  const state = await inspectCompanionState({ projectRoot: root, stack });
  const run = await readCompanionRun(root);
  return deepFreeze({
    status: state.status === 'invalid' ? 'invalid' : 'ok',
    blueprint: 'present',
    stack: 'present',
    program: state.status,
    codebase: state.current ? 'current' : state.status === 'missing' ? 'unrecorded' : 'changed',
    verification: state.saved?.verification || [],
    run: run === null ? null : {
      phase: run.phase,
      status: run.status,
      diagnostic: run.diagnostic,
    },
    subsystems: state.program?.subsystems || [],
    diagnostics: state.diagnostic ? [state.diagnostic] : [],
    guidance: state.current
      ? 'Saved identities match the current explanatory Program and Git-visible code. This is currentness evidence, not a proof of behavior.'
      : run
        ? 'Fix the saved diagnostic and run genesis realize to continue in the same local tree.'
        : 'Run genesis program to explain an existing codebase, or genesis realize to implement the Blueprint and refresh Program.',
  });
}
