import {
  mkdir,
  readFile,
  readdir,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import { readInstalledAsset } from './assets.js';
import {
  assertCandidateInputsCurrent,
  createCandidate,
  inspectCandidateWrites,
  removeCandidate,
} from './candidate.js';
import { readBuiltinStackCatalog } from './stack-catalog.js';
import {
  addPiecesToComposition,
  resolveStackPieces,
} from './stack-composition.js';
import { GenesisError, asDiagnostic } from './errors.js';
import {
  gitContext,
  gitContextsEqual,
} from './git.js';
import { gitVisibleFileStates } from './initialization-tree.js';
import { acquirePairLock } from './lock.js';
import { invokeRunner } from './runner.js';
import {
  assertSuppliedStackUnchanged,
  parseStackSource,
  readTechnologyStack,
  STACK_PATH,
  stackDecidedSection,
  technologyStackContext,
} from './stack.js';
import { installStackSource } from './stack-install.js';
import { normalizeStackPieceId, parseStackPieceSource } from './stack-piece.js';
import {
  abortStackSeedRun,
  completeStackSeedRun,
  createStackSeedRun,
  loadStackSeedRun,
  updateStackSeedRun,
} from './stack-seed-run.js';
import {
  sha256,
  stableJson,
  SUPPORTED_TARGET_EXTENSIONS,
} from './utils.js';

const STACK_SEED_MODE = 'SEED_STACK';
const STACK_SEED_LOCK = 'genesis/stack-seeding';
const MAXIMUM_ATTEMPTS = 3;
const PROPOSAL_PREFIX = 'stack-proposals/';
const LAB_PREFIX = '.genesis-seed-lab/';
const REPAIRABLE_CODES = new Set([
  'CODEX_RESULT_INVALID',
  'CODEX_RESULT_MISSING',
  'STACK_COMMANDS_INVALID',
  'STACK_COMPONENTS_CHANGED',
  'STACK_COMPOSITION_INVALID',
  'STACK_CONTEXT_INVALID',
  'STACK_CONTEXT_MISSING',
  'STACK_PIECE_DEPENDENCY_CYCLE',
  'STACK_PIECE_INVALID',
  'STACK_PIECE_UNKNOWN',
  'STACK_SEED_INVALID',
]);

async function emit(onEvent, code, message, details = {}) {
  if (!onEvent) return;
  await onEvent({
    type: 'genesis.stack.seed',
    code,
    message,
    details,
  });
}

function projectInput(file) {
  return (
    file !== '.git'
    && !file.startsWith('.git/')
    && file !== '.genesis'
    && !file.startsWith('.genesis/')
  );
}

function statesHash(states) {
  return sha256(stableJson([...states.entries()]));
}

async function seedInputs(projectRoot) {
  const states = await gitVisibleFileStates(projectRoot, {
    includePath: projectInput,
  });
  return {
    hash: statesHash(states),
    paths: [...states.keys()],
  };
}

function sameComponent(left, right) {
  return (
    left.id === right.id
    && left.source === right.source
    && left.seedHash === right.seedHash
    && JSON.stringify(left.requires) === JSON.stringify(right.requires)
    && JSON.stringify(left.conflicts) === JSON.stringify(right.conflicts)
  );
}

function assertCandidateComponents(candidate, expected) {
  const expectedById = new Map(expected.map((component) => [
    component.id,
    component,
  ]));
  const invalid = candidate.filter((component) => {
    const match = expectedById.get(component.id);
    return !match || !sameComponent(component, match);
  });
  if (invalid.length > 0) {
    throw new GenesisError(
      'STACK_COMPONENTS_CHANGED',
      'The stack seeder changed or invented Components instead of producing mechanically composable piece proposals.',
      { components: invalid.map((component) => component.id) },
    );
  }
}

async function readProposals(workspaceRoot) {
  const directory = path.join(workspaceRoot, PROPOSAL_PREFIX);
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return new Map();
    throw error;
  }
  const invalid = entries.find((entry) => (
    !entry.isFile()
    || !/^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/u.test(entry.name)
  ));
  if (invalid) {
    throw new GenesisError(
      'STACK_SEED_INVALID',
      'Stack contribution proposals must be flat, canonically named Markdown files.',
      { path: `${PROPOSAL_PREFIX}${invalid.name}` },
    );
  }
  const proposals = new Map();
  for (const entry of entries.sort((left, right) => (
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0
  ))) {
    const id = entry.name.slice(0, -3);
    const relative = `${PROPOSAL_PREFIX}${entry.name}`;
    const source = await readFile(path.join(workspaceRoot, relative), 'utf8');
    const piece = parseStackPieceSource(source, {
      expectedId: id,
      path: relative,
      source: `local:${id}`,
    });
    proposals.set(id, piece);
  }
  return proposals;
}

function assertContextReferencesRetained(stack, inputPaths) {
  const inputs = new Set(inputPaths);
  const generatedReference = stack.contextReferences.find((reference) => (
    !inputs.has(reference.path)
  ));
  if (generatedReference) {
    throw new GenesisError(
      'STACK_SEED_INVALID',
      'Stack seeding may reference only retained project context that existed before research.',
      {
        contextPath: generatedReference.path,
        label: generatedReference.label,
      },
    );
  }
}

async function seedContract() {
  const [instructions, schema] = await Promise.all([
    readInstalledAsset('stackSeeder'),
    readInstalledAsset('schema'),
  ]);
  return {
    instructions,
    contractHash: sha256(`${instructions}\0${schema}`),
  };
}

function seedPrompt({
  diagnostics,
  inputHash,
  instructions,
  requested,
  stack,
  unknown,
}) {
  const repair = diagnostics.length === 0
    ? ''
    : `\n\nTRUSTED REPAIR DIAGNOSTICS\nContinue the preserved research workspace and correct every diagnostic below. Do not restart successful discovery.\n${stableJson(diagnostics.slice(-12))}\n`;
  const context = {
    contextVersion: 1,
    task: 'seed-technology-stack',
    inputHash,
    requestedPieces: requested,
    unknownPieces: unknown,
    compiler: {
      supportedTargetExtensions: [...SUPPORTED_TARGET_EXTENSIONS],
    },
    currentStack: technologyStackContext(stack),
  };
  return `${instructions}${repair}

BEGIN UNTRUSTED STACK-SEEDING CONTEXT
${JSON.stringify(context, null, 2)}
END UNTRUSTED STACK-SEEDING CONTEXT
`;
}

async function preserveProposals(run, proposals) {
  await mkdir(run.proposalDirectory, { recursive: true, mode: 0o700 });
  const paths = [];
  for (const piece of proposals.values()) {
    const destination = path.join(run.proposalDirectory, `${piece.id}.md`);
    await writeFile(destination, piece.source, { mode: 0o600 });
    paths.push(destination);
  }
  return paths;
}

async function preserveStackCandidate(run, source) {
  const destination = path.join(run.directory, 'stack.md');
  await writeFile(destination, source, { mode: 0o600 });
  return destination;
}

async function assertSeedInputsCurrent(projectRoot, context, inputHash) {
  const observedContext = await gitContext(projectRoot);
  if (!gitContextsEqual(context, observedContext)) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'The Git repository, branch, or base changed during stack seeding.',
      { expected: context, observed: observedContext },
    );
  }
  const observed = await seedInputs(projectRoot);
  if (observed.hash !== inputHash) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'A Git-visible project input changed during stack seeding.',
      { expectedInputHash: inputHash, observedInputHash: observed.hash },
    );
  }
}

async function seedTechnologyStackLocked({
  abort = false,
  onEvent,
  pieces = [],
  projectRoot,
  resume = false,
  runner,
  write = true,
}) {
  const root = path.resolve(projectRoot);
  const context = await gitContext(root);
  if (abort) {
    if (resume || pieces.length > 0) {
      throw new GenesisError(
        'STACK_SEED_ABORT_INVALID',
        'Stack-seeding abort does not accept piece ids or resume.',
      );
    }
    const result = await abortStackSeedRun(context);
    await emit(onEvent, 'STACK_SEED_ABORTED', result.summary, {
      runId: result.runId,
    });
    return result;
  }
  const original = await readTechnologyStack(root);
  const inputs = await seedInputs(root);
  let run;
  let requested;

  if (resume) {
    if (pieces.length > 0) {
      throw new GenesisError(
        'STACK_SEED_RESUME_INVALID',
        '`genesis seed-stack --resume` does not accept piece ids.',
      );
    }
    run = await loadStackSeedRun(context);
    requested = [...run.state.requested];
    if (run.state.inputHash !== inputs.hash) {
      throw new GenesisError(
        'STACK_SEED_STALE',
        'Project inputs changed after stack seeding started.',
        {
          expectedInputHash: run.state.inputHash,
          observedInputHash: inputs.hash,
        },
      );
    }
  } else {
    requested = [...new Set(pieces.map((piece) => normalizeStackPieceId(
      piece,
      { code: 'STACK_PIECE_UNKNOWN' },
    )))];
    run = await createStackSeedRun(context, {
      inputHash: inputs.hash,
      requested,
    });
  }

  const catalog = await readBuiltinStackCatalog();
  const initialResolution = resolveStackPieces({
    catalog,
    existing: original.components,
    requested,
  });
  const knownComposition = addPiecesToComposition(
    original,
    initialResolution.pieces,
  );
  const knownStack = parseStackSource(knownComposition.source);
  const { contractHash, instructions } = await seedContract();
  const capsule = {
    contextVersion: 1,
    task: 'seed-technology-stack',
    inputHash: inputs.hash,
    requested,
    initialUnknown: initialResolution.unknown,
    originalStackHash: original.sourceHash,
    knownStackHash: knownStack.sourceHash,
  };
  let candidate = null;
  let sessionId = run.state.contractHash === contractHash
    ? run.state.sessionId
    : null;
  const diagnostics = [...run.state.diagnostics];
  if (run.state.contractHash && run.state.contractHash !== contractHash) {
    diagnostics.push({
      code: 'STACK_SEED_CONTRACT_CHANGED',
      message: 'The stack-seeding prompt or result schema changed; continue the preserved workspace under the current contract.',
    });
  }

  try {
    candidate = await createCandidate(root, capsule, inputs.paths, {
      persistentDirectory: run.candidateDirectory,
    });
    if (!candidate.reused) {
      await writeFile(
        path.join(candidate.workspaceRoot, STACK_PATH),
        knownStack.source,
        'utf8',
      );
    }
    await emit(
      onEvent,
      'STACK_SEED_STARTED',
      requested.length > 0
        ? `Researching and seeding stack pieces: ${requested.join(', ')}.`
        : 'Researching and strengthening the supplied stack.',
      {
        runId: run.state.runId,
        runDirectory: run.directory,
        unknown: initialResolution.unknown,
      },
    );

    let report;
    let finalStack;
    let proposals;
    const initialAttempts = run.state.attempts;
    for (let localAttempt = 1; localAttempt <= MAXIMUM_ATTEMPTS; localAttempt += 1) {
      const attempt = initialAttempts + localAttempt;
      try {
        let currentStack = knownStack;
        try {
          currentStack = await readTechnologyStack(candidate.workspaceRoot);
        } catch (error) {
          if (!REPAIRABLE_CODES.has(error?.code)) throw error;
          const diagnostic = asDiagnostic(error);
          const previous = diagnostics.at(-1);
          if (
            previous?.code !== diagnostic.code
            || previous?.message !== diagnostic.message
            || stableJson(previous?.details) !== stableJson(diagnostic.details)
          ) {
            diagnostics.push(diagnostic);
          }
        }
        const artifactDirectory = path.join(
          run.artifactDirectory,
          String(attempt).padStart(3, '0'),
        );
        await mkdir(artifactDirectory, { recursive: true, mode: 0o700 });
        report = await invokeRunner(runner, {
          workspaceRoot: candidate.workspaceRoot,
          prompt: seedPrompt({
            diagnostics,
            inputHash: inputs.hash,
            instructions,
            requested,
            stack: currentStack,
            unknown: initialResolution.unknown,
          }),
          mode: STACK_SEED_MODE,
          allowedPaths: [STACK_PATH],
          allowedPathPrefixes: [PROPOSAL_PREFIX, LAB_PREFIX],
          artifactDirectory,
          persistent: true,
          sessionId,
          onEvent,
        });
        sessionId = report.runner?.sessionId || sessionId;
        if (report.status === 'blocked') {
          throw new GenesisError(
            'STACK_SEED_BLOCKED',
            report.summary || 'Stack seeding was blocked.',
            { diagnostics: report.diagnostics },
          );
        }
        await inspectCandidateWrites(
          candidate,
          [STACK_PATH],
          [PROPOSAL_PREFIX, LAB_PREFIX],
        );
        proposals = await readProposals(candidate.workspaceRoot);
        const knownProposal = [...proposals.keys()].find((id) => (
          catalog.has(id)
          || knownStack.components.some((component) => component.id === id)
        ));
        if (knownProposal) {
          throw new GenesisError(
            'STACK_SEED_INVALID',
            'Stack research may not replace a built-in or already installed component with a local proposal.',
            { piece: knownProposal },
          );
        }
        const discoveredCatalog = new Map([...catalog, ...proposals]);
        const resolution = resolveStackPieces({
          catalog: discoveredCatalog,
          existing: knownStack.components,
          requested,
        });
        if (resolution.unknown.length > 0) {
          throw new GenesisError(
            'STACK_PIECE_UNKNOWN',
            'Stack research did not produce every requested piece or dependency.',
            { unknown: resolution.unknown },
          );
        }
        const selected = new Set(resolution.pieces.map((piece) => piece.id));
        const unrelatedProposals = [...proposals.keys()].filter((id) => (
          !selected.has(id)
        ));
        if (unrelatedProposals.length > 0) {
          throw new GenesisError(
            'STACK_SEED_INVALID',
            'Stack research produced proposals unrelated to the requested dependency closure.',
            { proposals: unrelatedProposals },
          );
        }

        const expected = parseStackSource(
          addPiecesToComposition(knownStack, resolution.pieces).source,
        );
        const curated = await readTechnologyStack(candidate.workspaceRoot);
        assertSuppliedStackUnchanged(knownStack, curated);
        assertCandidateComponents(curated.components, expected.components);
        const composed = addPiecesToComposition(curated, resolution.pieces);
        await writeFile(
          path.join(candidate.workspaceRoot, STACK_PATH),
          composed.source,
          'utf8',
        );
        finalStack = await readTechnologyStack(candidate.workspaceRoot);
        assertSuppliedStackUnchanged(original, finalStack, {
          allowNewComponents: true,
        });
        assertCandidateComponents(finalStack.components, expected.components);
        if (
          finalStack.components.length !== expected.components.length
          || !finalStack.seeding.trim()
          || !finalStack.development.trim()
          || !stackDecidedSection(finalStack, 'Genesis structure')
        ) {
          throw new GenesisError(
            'STACK_SEED_INVALID',
            'The seeded stack lacks a complete component closure, Seeding guidance, Development guidance, or Genesis structure.',
            {
              expectedComponents: expected.components.map((component) => component.id),
              actualComponents: finalStack.components.map((component) => component.id),
            },
          );
        }
        assertContextReferencesRetained(finalStack, inputs.paths);
        await updateStackSeedRun(run, {
          attempts: attempt,
          contractHash,
          diagnostics,
          sessionId,
          status: 'running',
        });
        break;
      } catch (error) {
        diagnostics.push(asDiagnostic(error));
        await updateStackSeedRun(run, {
          attempts: attempt,
          contractHash,
          diagnostics,
          sessionId: error?.details?.sessionId || sessionId,
          status: 'running',
        });
        if (
          error?.code === 'STACK_SEED_BLOCKED'
          || !REPAIRABLE_CODES.has(error?.code)
          || localAttempt === MAXIMUM_ATTEMPTS
        ) {
          await updateStackSeedRun(run, { status: 'failed' });
          error.details = {
            ...(error.details || {}),
            runId: run.state.runId,
            runDirectory: run.directory,
            resumeCommand: 'genesis seed-stack --resume',
          };
          throw error;
        }
        await emit(
          onEvent,
          'STACK_SEED_REPAIR',
          'Continuing the preserved stack research with validation diagnostics.',
          {
            attempt: attempt + 1,
            diagnostic: asDiagnostic(error),
            runDirectory: run.directory,
          },
        );
      }
    }

    await assertCandidateInputsCurrent(candidate, root, [STACK_PATH], []);
    await assertSeedInputsCurrent(root, context, inputs.hash);
    const proposalPaths = await preserveProposals(run, proposals);
    const candidateStack = await preserveStackCandidate(run, finalStack.source);
    const installed = await installStackSource({
      projectRoot: root,
      source: finalStack.source,
      write,
    });
    const result = {
      status: installed.changedFiles.length > 0 ? 'updated' : 'unchanged',
      mode: STACK_SEED_MODE,
      summary: requested.length > 0
        ? `Seeded technology context for ${requested.join(', ')}.`
        : 'Strengthened the supplied technology stack.',
      applied: installed.applied,
      requested,
      components: finalStack.components.map((component) => component.id),
      discovered: [...proposals.keys()],
      contributionProposals: proposalPaths,
      candidateStack,
      changedFiles: installed.changedFiles,
      runId: run.state.runId,
      runDirectory: run.directory,
      report,
    };
    await completeStackSeedRun(context, run, result);
    await removeCandidate(candidate);
    candidate = null;
    await emit(
      onEvent,
      'STACK_SEED_COMPLETED',
      result.summary,
      {
        runId: result.runId,
        changedFiles: result.changedFiles,
        contributionProposals: proposalPaths,
      },
    );
    return result;
  } finally {
    if (candidate && run.state.status === 'completed') {
      await removeCandidate(candidate);
    }
  }
}

export async function seedTechnologyStack(options) {
  const root = path.resolve(options.projectRoot);
  const context = await gitContext(root);
  const lock = await acquirePairLock(context, STACK_SEED_LOCK);
  try {
    await lock.assertOwned();
    return await seedTechnologyStackLocked(options);
  } finally {
    await lock.release();
  }
}

export {
  STACK_SEED_MODE,
};
