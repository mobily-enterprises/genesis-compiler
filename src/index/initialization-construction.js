import { rm } from 'node:fs/promises';

import { readInstalledAsset } from './assets.js';
import {
  copyCandidateForVerification,
  ensureCandidateRepository,
} from './initialization-candidate.js';
import {
  emitInitializationEvent,
  INITIALIZATION_MODE,
  INITIALIZATION_REVIEW_MODE,
} from './initialization-constants.js';
import { GenesisError, asDiagnostic } from './errors.js';
import {
  initializationArtifactDirectory,
  updateInitializationRun,
} from './initialization-run.js';
import {
  compareFileStates,
  gitVisiblePaths,
  projectFileStates,
} from './initialization-tree.js';
import { invokeRunner } from './runner.js';
import {
  assertSuppliedStackUnchanged,
  readTechnologyStack,
  STACK_PATH,
  technologyStackContext,
} from './stack.js';
import {
  isSupportedTargetPath,
  SUPPORTED_TARGET_EXTENSIONS,
} from './utils.js';
import { executeStackCommands } from './verification.js';

const MAX_CONSTRUCTION_ATTEMPTS = 3;

async function constructionPrompt(originalStack, diagnostics) {
  const initializer = await readInstalledAsset('initializer');
  const repair = diagnostics.length === 0
    ? ''
    : `\n\nTRUSTED REPAIR DIAGNOSTICS
Continue in the current candidate. Inspect and repair the whole result, not only the first symptom.
${JSON.stringify(diagnostics, null, 2)}
`;
  const context = {
    contextVersion: 2,
    task: 'construct-native-project',
    stack: {
      ...technologyStackContext(originalStack),
      environmentDeclared: originalStack.environmentDeclared,
      providedHash: originalStack.providedHash,
    },
    managedTargetSuffixesAfterConstruction: SUPPORTED_TARGET_EXTENSIONS,
  };
  return `${initializer}${repair}

BEGIN UNTRUSTED INITIALIZATION CONTEXT
${JSON.stringify(context, null, 2)}
END UNTRUSTED INITIALIZATION CONTEXT
`;
}

async function validateConstruction(candidateRoot, initial, originalStack, report) {
  if (report.status !== 'updated') {
    throw new GenesisError(
      'INIT_CANDIDATE_INVALID',
      'The constructor did not report a completed native project update.',
      { status: report.status },
    );
  }

  const current = await projectFileStates(candidateRoot);
  const changes = compareFileStates(initial, current);
  if (changes.deleted.length > 0) {
    throw new GenesisError(
      'INIT_WRITE_BOUNDARY_VIOLATION',
      'Native construction must not delete supplied project files.',
      { deleted: changes.deleted },
    );
  }

  const prematureProgram = [...current.keys()].filter((file) => (
    !initial.has(file)
    && file.startsWith('genesis/')
    && file !== STACK_PATH
    && file.endsWith('.md')
  ));
  const operational = [...current.keys()].filter((file) => (
    file.startsWith('.genesis/')
  ));
  if (prematureProgram.length > 0 || operational.length > 0) {
    throw new GenesisError(
      'INIT_WRITE_BOUNDARY_VIOLATION',
      'Native construction must not create Program or Genesis operational metadata before assimilation.',
      {
        prematureProgram: prematureProgram.sort(),
        operational: operational.sort(),
      },
    );
  }

  const currentStack = await readTechnologyStack(candidateRoot);
  assertSuppliedStackUnchanged(originalStack, currentStack);
  const completeLegacy = currentStack.format === 'structured';
  const completeComposition = (
    currentStack.format === 'composed'
    && currentStack.seeding.trim()
    && currentStack.development.trim()
  );
  if (
    !currentStack.environmentDeclared
    || (!completeLegacy && !completeComposition)
  ) {
    throw new GenesisError(
      'INIT_CANDIDATE_INVALID',
      `Native construction must preserve a complete technology stack in ${STACK_PATH}.`,
      { path: STACK_PATH },
    );
  }

  const commandKinds = new Set(
    currentStack.commands.map((command) => command.kind),
  );
  const missingCommandKinds = ['develop', 'verify'].filter((kind) => (
    !commandKinds.has(kind)
  ));
  if (missingCommandKinds.length > 0) {
    throw new GenesisError(
      'INIT_STACK_COMMANDS_REQUIRED',
      'The completed stack must state how to develop and verify the application.',
      {
        path: STACK_PATH,
        missingCommandKinds,
        guidance: 'Add canonical Develop and Verify entries beneath the owning component or Project block in ## Commands.',
      },
    );
  }

  const implementationFiles = (await gitVisiblePaths(candidateRoot)).filter((file) => (
    isSupportedTargetPath(file)
    && !file.startsWith('genesis/')
  )).sort();
  if (implementationFiles.length === 0) {
    throw new GenesisError(
      'INIT_NO_SUPPORTED_IMPLEMENTATION',
      'Construction produced no implementation file supported by this Genesis release.',
      {
        supportedExtensions: SUPPORTED_TARGET_EXTENSIONS,
        guidance: 'The construction workflow may use any generator, but at least one managed target must use a currently supported implementation suffix.',
      },
    );
  }

  return {
    currentStack,
    implementationFiles,
  };
}

function verifyConstruction({ workspaceRoot, onEvent, stack, phase }) {
  return executeStackCommands({
    projectRoot: workspaceRoot,
    stack,
    kinds: ['prepare', 'verify'],
    failureCode: (command) => (
      command.kind === 'prepare'
        ? 'INIT_PREPARATION_FAILED'
        : 'INIT_VERIFICATION_FAILED'
    ),
    commandStarted: (command) => emitInitializationEvent(
      onEvent,
      command.kind === 'prepare'
        ? 'INIT_PREPARATION_COMMAND'
        : 'INIT_VERIFICATION_COMMAND',
      `${command.kind === 'prepare' ? 'Preparing' : 'Verifying'} the disposable ${phase} application: ${command.label}.`,
      {
        phase,
        kind: command.kind,
        label: command.label,
        argv: command.argv,
      },
    ),
  });
}

async function runConstructionVerification({
  run,
  verifier,
  onEvent,
  stack,
}) {
  const verificationRoot = await copyCandidateForVerification(run.workspaceRoot);
  try {
    return await (verifier || verifyConstruction)({
      workspaceRoot: verificationRoot,
      onEvent,
      stack,
      phase: 'native',
    });
  } finally {
    await rm(verificationRoot, { recursive: true, force: true }).catch(() => {});
  }
}

async function reviewConstruction({
  run,
  reviewerRunner,
  onEvent,
  stack,
  constructionReport,
  verification,
  constructionArtifacts,
}) {
  const reviewer = await readInstalledAsset('initializationReviewer');
  const before = await projectFileStates(run.workspaceRoot);
  const evidence = {
    contextVersion: 1,
    task: 'review-native-project-construction',
    stack: technologyStackContext(stack),
    constructionReport,
    verification,
    gitVisibleFiles: await gitVisiblePaths(run.workspaceRoot),
    constructionArtifacts,
  };
  const artifactDirectory = await initializationArtifactDirectory(
    run,
    'conformance-review',
  );
  const report = await invokeRunner(reviewerRunner, {
    workspaceRoot: run.workspaceRoot,
    prompt: `${reviewer}

BEGIN UNTRUSTED CONSTRUCTION EVIDENCE
${JSON.stringify(evidence, null, 2)}
END UNTRUSTED CONSTRUCTION EVIDENCE
`,
    mode: INITIALIZATION_REVIEW_MODE,
    allowedPaths: [],
    allowedPathPrefixes: [],
    artifactDirectory,
    onEvent,
  });
  const changes = compareFileStates(
    before,
    await projectFileStates(run.workspaceRoot),
  );
  if (changes.changed.length > 0) {
    throw new GenesisError(
      'INIT_REVIEW_WRITE_VIOLATION',
      'The independent initialization reviewer changed the candidate.',
      { changedFiles: changes.changed },
    );
  }
  if (report.status === 'updated') {
    throw new GenesisError(
      'INIT_REVIEW_INVALID',
      'The read-only initialization reviewer returned updated.',
    );
  }
  if (report.status === 'blocked') {
    throw new GenesisError(
      'INIT_CONSTRUCTION_NONCONFORMING',
      report.summary || 'The native construction did not conform to the selected stack.',
      { diagnostics: report.diagnostics },
    );
  }
  return report;
}

function runnerEvidence(report, fallbackDirectory) {
  return {
    artifactDirectory: report.runner?.artifactDirectory || fallbackDirectory,
    eventLogPath: report.runner?.eventLogPath || null,
    reportPath: report.runner?.reportPath || null,
    sessionId: report.runner?.sessionId || null,
  };
}

export async function constructNativeProject({
  run,
  constructorRunner,
  reviewerRunner,
  verifier,
  onEvent,
  originalStack,
  initial,
}) {
  const diagnostics = [...(run.state.diagnostics || [])];
  for (
    let localAttempt = 1;
    localAttempt <= MAX_CONSTRUCTION_ATTEMPTS;
    localAttempt += 1
  ) {
    const attempt = (run.state.constructionAttempts || 0) + 1;
    await updateInitializationRun(run, {
      status: 'running',
      phase: 'constructing',
      constructionAttempts: attempt,
      diagnostic: null,
    });
    await emitInitializationEvent(
      onEvent,
      'INIT_CONSTRUCTION_STARTED',
      `Constructing the native project with its own technology workflow (attempt ${attempt}).`,
      { attempt, runId: run.state.runId },
    );

    const artifactDirectory = await initializationArtifactDirectory(
      run,
      'construction',
    );
    let sessionId = run.state.constructionSessionId;
    const forwardEvent = async (entry) => {
      if (
        entry?.code === 'CODEX_THREAD_STARTED'
        && typeof entry.details?.threadId === 'string'
        && entry.details.threadId !== sessionId
      ) {
        sessionId = entry.details.threadId;
        await updateInitializationRun(run, {
          constructionSessionId: sessionId,
        });
      }
      if (onEvent) await onEvent(entry);
    };

    try {
      const report = await invokeRunner(constructorRunner, {
        workspaceRoot: run.workspaceRoot,
        prompt: await constructionPrompt(originalStack, diagnostics),
        mode: INITIALIZATION_MODE,
        allowedPaths: [],
        allowedPathPrefixes: [''],
        artifactDirectory,
        persistent: true,
        sessionId,
        onEvent: forwardEvent,
      });
      const evidence = runnerEvidence(report, artifactDirectory);
      await updateInitializationRun(run, {
        constructionArtifacts: evidence,
      });
      if (evidence.sessionId && evidence.sessionId !== sessionId) {
        sessionId = evidence.sessionId;
        await updateInitializationRun(run, {
          constructionSessionId: sessionId,
        });
      }
      if (report.status === 'blocked') {
        const diagnostic = {
          code: 'INIT_CONSTRUCTION_BLOCKED',
          message: report.summary,
          details: { diagnostics: report.diagnostics },
        };
        diagnostics.push(diagnostic);
        await updateInitializationRun(run, {
          status: 'blocked',
          phase: 'construction-blocked',
          diagnostic,
          diagnostics,
          constructionArtifacts: evidence,
        });
        return {
          blocked: true,
          report,
        };
      }

      const constructionCommit = await ensureCandidateRepository(
        run.workspaceRoot,
        initial.keys(),
      );
      const construction = await validateConstruction(
        run.workspaceRoot,
        initial,
        originalStack,
        report,
      );
      const verification = await runConstructionVerification({
        run,
        verifier,
        onEvent,
        stack: construction.currentStack,
      });
      if (!Array.isArray(verification)) {
        throw new GenesisError(
          'INIT_VERIFICATION_INVALID',
          'The initialization verifier must return a list of verification records.',
        );
      }
      const review = await reviewConstruction({
        run,
        reviewerRunner,
        onEvent,
        stack: construction.currentStack,
        constructionReport: report,
        verification,
        constructionArtifacts: evidence,
      });

      await updateInitializationRun(run, {
        status: 'running',
        phase: 'construction-accepted',
        constructionCommit,
        constructionReport: report,
        constructionReview: review,
        constructionVerification: verification,
        constructionArtifacts: evidence,
        diagnostic: null,
      });
      await emitInitializationEvent(
        onEvent,
        'INIT_CONSTRUCTION_ACCEPTED',
        'Verified that the native project uses the selected technology workflow.',
        {
          runId: run.state.runId,
          implementationFiles: construction.implementationFiles,
        },
      );
      return {
        blocked: false,
        construction,
        report,
        review,
        verification,
      };
    } catch (error) {
      const diagnostic = asDiagnostic(error);
      diagnostics.push(diagnostic);
      await updateInitializationRun(run, {
        status: 'failed',
        phase: 'needs-construction-repair',
        constructionSessionId: sessionId,
        diagnostics,
        diagnostic,
      });
      if (localAttempt === MAX_CONSTRUCTION_ATTEMPTS) throw error;
      await emitInitializationEvent(
        onEvent,
        'INIT_CONSTRUCTION_REPAIR',
        'The native project candidate was rejected; Codex will continue the same construction session with diagnostics.',
        {
          attempt: attempt + 1,
          diagnostic,
          runId: run.state.runId,
        },
      );
    }
  }
  throw new GenesisError(
    'INIT_CANDIDATE_INVALID',
    'Native project construction exhausted its repair attempts.',
  );
}
