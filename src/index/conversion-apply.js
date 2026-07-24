import {
  chmod,
  mkdir,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import { readInstalledAsset } from './assets.js';
import {
  assertCandidateInputsCurrent,
  candidateDiff,
  createCandidate,
  inspectCandidateWrites,
  removeCandidate,
} from './candidate.js';
import { prepareModuleProjection, projectionPathFor } from './check.js';
import { FINAL_ARTIFACT_CONFIG } from './conversion-inventory.js';
import { GenesisError, asDiagnostic } from './errors.js';
import { writeCheckpoint } from './git.js';
import { guardedInstall } from './install.js';
import {
  prepareOwnershipWrite,
  readModuleOwnership,
} from './ownership.js';
import { invokeRunner } from './runner.js';
import { currentPairSnapshot } from './snapshot.js';
import { technologyStackContext } from './stack.js';
import { synchronize } from './sync.js';
import {
  pairFromInput,
  listRegularFiles,
  pathState,
  readRegularFileInside,
  stableJson,
  targetDetails,
} from './utils.js';
import {
  validateCandidateModule,
  validateSharedTypeEdits,
} from './validate.js';

const repairableConversionCodes = new Set([
  'CONVERSION_MODULE_INVALID',
  'INVALID_IMPLEMENTATION',
  'INVALID_PROGRAM',
  'PAIR_SURFACE_MISMATCH',
  'UNSUPPORTED_VUE_SCRIPT',
]);

async function emit(onEvent, value) {
  if (onEvent) await onEvent(value);
}

function moduleDependencies(module, modules, sourceGraph) {
  const ownerBySource = new Map();
  for (const candidate of modules) {
    for (const file of candidate.files) ownerBySource.set(file.source, candidate);
  }
  const owned = new Set(module.files.map((file) => file.source));
  const dependencies = new Set();
  for (const edge of sourceGraph.edges) {
    if (!owned.has(edge.from)) continue;
    const dependency = ownerBySource.get(edge.to);
    if (dependency && dependency.genesisFile !== module.genesisFile) {
      dependencies.add(dependency.genesisFile);
    }
  }
  return dependencies;
}

function orderedSemanticModules(plan) {
  const modules = [...(plan.semanticProposal?.modules || [])];
  const byPath = new Map(modules.map((module) => [module.genesisFile, module]));
  const dependencies = new Map(modules.map((module) => [
    module.genesisFile,
    moduleDependencies(module, modules, plan.sourceGraph),
  ]));
  const result = [];
  const remaining = new Set(byPath.keys());
  while (remaining.size > 0) {
    const ready = [...remaining]
      .filter((file) => [...dependencies.get(file)].every((dependency) => !remaining.has(dependency)))
      .sort();
    const selected = ready[0] || [...remaining].sort()[0];
    remaining.delete(selected);
    result.push(byPath.get(selected));
  }
  return result;
}

export function conversionActions(plan) {
  const byModule = new Map();
  for (const item of plan.deterministicActions) {
    if (!byModule.has(item.genesisFile)) byModule.set(item.genesisFile, []);
    byModule.get(item.genesisFile).push(item);
  }
  const deterministic = [...byModule.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([genesisFile, items]) => ({
      id: `existing:${genesisFile}`,
      kind: items.some((item) => item.kind === 'create-implementation')
        ? 'create-implementation'
        : 'repair-metadata',
      genesisFile,
      items,
    }));
  const semantic = orderedSemanticModules(plan).map((module) => ({
    id: `module:${module.genesisFile}`,
    kind: 'assimilate-module',
    genesisFile: module.genesisFile,
    module,
  }));
  const finalArtifacts = plan.semanticProposal?.finalArtifacts?.length
    ? [{
      id: 'metadata:final-artifacts',
      kind: 'record-final-artifacts',
      finalArtifacts: plan.semanticProposal.finalArtifacts,
    }]
    : [];
  return [...deterministic, ...semantic, ...finalArtifacts];
}

async function assertGitContextUnchanged(expected, observed) {
  if (
    expected.repositoryRoot !== observed.repositoryRoot
    || expected.projectRoot !== observed.projectRoot
    || expected.subtree !== observed.subtree
    || expected.gitDirectory !== observed.gitDirectory
    || expected.head !== observed.head
    || expected.branch !== observed.branch
  ) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'The Git branch, base, worktree, or project root changed during conversion.',
      {
        expected: {
          repositoryRoot: expected.repositoryRoot,
          projectRoot: expected.projectRoot,
          subtree: expected.subtree,
          gitDirectory: expected.gitDirectory,
          head: expected.head,
          branch: expected.branch,
        },
        observed: {
          repositoryRoot: observed.repositoryRoot,
          projectRoot: observed.projectRoot,
          subtree: observed.subtree,
          gitDirectory: observed.gitDirectory,
          head: observed.head,
          branch: observed.branch,
        },
      },
    );
  }
}

async function writeGenerated(root, generated) {
  const absolute = path.join(root, generated.relative);
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, generated.content);
  await chmod(absolute, generated.mode ?? 0o644);
}

function plannedPublicNames(module) {
  return new Set(module.publicSymbols.map((symbol) => symbol.name.replace(/\(\)$/u, '')));
}

function validatePlannedSurface(parsed, module) {
  const actual = new Set(
    parsed.provides
      .filter((provide) => !provide.owner)
      .map((provide) => provide.name.replace(/\(\)$/u, '')),
  );
  const planned = plannedPublicNames(module);
  const missing = [...planned].filter((name) => !actual.has(name)).sort();
  const extra = [...actual].filter((name) => !planned.has(name)).sort();
  if (missing.length > 0 || extra.length > 0) {
    throw new GenesisError(
      'CONVERSION_MODULE_INVALID',
      `Genesis public surface does not match the reviewed module ${module.genesisFile}.`,
      {
        genesisFile: module.genesisFile,
        expected: [...planned].sort(),
        actual: [...actual].sort(),
        missing,
        extra,
      },
    );
  }
}

function candidateExpectedFiles(candidate, paths) {
  return [...new Set(paths)].sort().map((file) => ({
    path: file,
    state: candidate.initial.get(file) || { exists: false, hash: null, mode: null },
  }));
}

async function ensureReviewedMappings(candidateRoot, module) {
  for (const file of module.files) {
    const target = await pathState(path.join(candidateRoot, file.target), false);
    if (!target.exists || target.symlink || target.special) {
      throw new GenesisError(
        'CONVERSION_MODULE_INVALID',
        `Reviewed module target was not created as a regular file: ${file.target}`,
        { genesisFile: module.genesisFile, target: file.target },
      );
    }
    if (file.source !== file.target) {
      const source = await pathState(path.join(candidateRoot, file.source), false);
      if (source.exists) {
        throw new GenesisError(
          'CONVERSION_MODULE_INVALID',
          `Moved module source still exists at its old path: ${file.source}`,
          {
            genesisFile: module.genesisFile,
            source: file.source,
            target: file.target,
          },
        );
      }
    }
  }
}

function conversionCapsule(plan, discovery, module, technologyStack) {
  const allowedPaths = [
    module.genesisFile,
    module.primary,
    'genesis/types.md',
    ...module.files.flatMap((file) => [file.source, file.target]),
    ...module.testMigrations.map((migration) => migration.path),
  ];
  const auxiliaryRoot = targetDetails(module.genesisFile).auxiliaryRoot;
  return {
    contextVersion: 1,
    task: 'assimilate-existing-module',
    planId: plan.planId,
    technologyStack: technologyStackContext(technologyStack),
    module,
    plannedInterfaces: (plan.semanticProposal?.modules || []).map((candidate) => ({
      genesisFile: candidate.genesisFile,
      primary: candidate.primary,
      publicSymbols: candidate.publicSymbols,
    })),
    sourceGraph: discovery.source,
    target: {
      allowedPaths: [...new Set(allowedPaths)].sort(),
      allowedPathPrefixes: [auxiliaryRoot],
      allowedDeletions: module.files
        .filter((file) => file.source !== file.target)
        .map((file) => file.source)
        .sort(),
    },
  };
}

async function modulePromptInputPaths(discovery, plan, module) {
  const values = new Set([
    ...module.files.flatMap((file) => [file.source, file.target]),
    ...module.testMigrations.map((migration) => migration.path),
    'genesis/types.md',
  ]);
  for (const file of discovery.inspectedPaths) {
    if (
      file.endsWith('package.json')
      || (file.startsWith('genesis/') && file.endsWith('.md'))
    ) {
      values.add(file);
    }
  }
  for (const candidate of plan.semanticProposal?.modules || []) {
    values.add(candidate.genesisFile);
  }
  return [...values].sort();
}

async function moduleCandidateInputPaths(discovery, plan, module) {
  return [...new Set([
    ...discovery.inspectedPaths,
    ...await modulePromptInputPaths(discovery, plan, module),
  ])].sort();
}

async function embeddedCandidateFiles(candidateRoot, inputPaths, genesisFile) {
  const files = [];
  let totalBytes = 0;
  const maximumBytes = 16 * 1024 * 1024;
  for (const file of inputPaths) {
    let source;
    try {
      source = await readRegularFileInside(
        candidateRoot,
        file,
        'CONVERSION_CONTEXT_INVALID',
        maximumBytes,
      );
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') continue;
      throw error;
    }
    totalBytes += source.length;
    if (totalBytes > maximumBytes) {
      throw new GenesisError(
        'CONVERSION_CONTEXT_TOO_LARGE',
        'One conversion module exceeds the bounded embedded-source limit.',
        {
          genesisFile,
          maximumBytes,
          observedBytes: totalBytes,
        },
      );
    }
    files.push({
      path: file,
      source: source.toString('utf8'),
    });
  }
  return files;
}

async function currentModulePromptPaths(candidateRoot, inputPaths, genesisFile) {
  const auxiliaryRoot = targetDetails(genesisFile).auxiliaryRoot;
  const auxiliaryFiles = auxiliaryRoot
    ? (await listRegularFiles(candidateRoot, auxiliaryRoot))
      .filter((entry) => !entry.symlink && !entry.special)
      .map((entry) => entry.path)
    : [];
  return [...new Set([
    ...inputPaths,
    genesisFile,
    'genesis/types.md',
    ...auxiliaryFiles,
  ])].sort();
}

async function moduleCheckpoint(context, pair, snapshot) {
  return writeCheckpoint(context, pair.programPath, {
    head: context.head,
    branch: context.branch,
    pair,
    snapshot,
    contextHash: null,
    dependencyHash: null,
    runner: { model: 'gpt-5.6-sol', reasoningEffort: 'xhigh' },
    recordedAt: new Date().toISOString(),
  });
}

export async function applySemanticModule({
  projectRoot,
  context,
  plan,
  discovery,
  action,
  runner,
  onEvent,
  observeGitContext,
  onInstallPrepared,
  technologyStack,
}) {
  const { module } = action;
  const pair = pairFromInput(projectRoot, module.genesisFile);
  const expectedSnapshot = await currentPairSnapshot(projectRoot, pair);
  const projectionExpected = await pathState(
    path.join(projectRoot, projectionPathFor(module.genesisFile)),
  );
  const ownershipRelative = `.genesis/ownership/${module.genesisFile.slice('genesis/'.length)}.json`;
  const ownershipExpected = await pathState(path.join(projectRoot, ownershipRelative));
  const sharedTypesExpected = await pathState(path.join(projectRoot, 'genesis/types.md'));
  const capsule = conversionCapsule(plan, discovery, module, technologyStack);
  const promptInputPaths = await modulePromptInputPaths(discovery, plan, module);
  const candidateInputPaths = await moduleCandidateInputPaths(discovery, plan, module);
  const candidate = await createCandidate(
    projectRoot,
    capsule,
    candidateInputPaths,
  );
  const converterPrompt = await readInstalledAsset('conversionModule');
  const authorPrompt = await readInstalledAsset('programAuthor');
  const retryDiagnostics = [];
  try {
    let writes;
    let report;
    let parsed;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const repair = retryDiagnostics.length === 0
        ? ''
        : `\n\nREPAIR THE CURRENT CANDIDATE IN PLACE.\nThe inputFiles in this attempt contain the exact current rejected candidate, including files written by prior attempts. Edit those files; do not append a second copy of a function, section, or module. Re-audit the complete reviewed module and address every diagnostic, not only the first reported mismatch.\nDiagnostics:\n${stableJson(retryDiagnostics)}\n`;
      const currentPromptPaths = await currentModulePromptPaths(
        candidate.workspaceRoot,
        promptInputPaths,
        module.genesisFile,
      );
      const promptCapsule = {
        ...capsule,
        candidateAttempt: attempt,
        inputFiles: await embeddedCandidateFiles(
          candidate.workspaceRoot,
          currentPromptPaths,
          module.genesisFile,
        ),
      };
      report = await invokeRunner(runner, {
        workspaceRoot: candidate.workspaceRoot,
        prompt: `${converterPrompt}\n\n${authorPrompt}${repair}\n\nBEGIN UNTRUSTED CONVERSION CAPSULE\n${JSON.stringify(promptCapsule, null, 2)}\nEND UNTRUSTED CONVERSION CAPSULE\n`,
        mode: 'CONVERT_PROJECT',
        allowedPaths: capsule.target.allowedPaths,
        allowedPathPrefixes: capsule.target.allowedPathPrefixes,
        onEvent,
      });
      try {
        writes = await inspectCandidateWrites(
          candidate,
          capsule.target.allowedPaths,
          capsule.target.allowedPathPrefixes,
          { allowDeletions: capsule.target.allowedDeletions },
        );
        if (report.status === 'blocked') {
          if (writes.changed.length > 0) {
            throw new GenesisError(
              'CONVERSION_MODULE_INVALID',
              'A blocked conversion candidate retained project changes.',
              { changedFiles: writes.changed },
            );
          }
          return { status: 'blocked', report, changedPaths: [] };
        }
        if (report.status !== 'updated' && report.status !== 'unchanged') {
          throw new GenesisError(
            'CONVERSION_MODULE_INVALID',
            'Conversion runner returned an unsupported status.',
            { status: report.status },
          );
        }
        await ensureReviewedMappings(candidate.workspaceRoot, module);
        if (writes.changed.includes('genesis/types.md')) {
          await validateSharedTypeEdits(projectRoot, candidate.workspaceRoot, pair);
        }
        parsed = await validateCandidateModule(candidate.workspaceRoot, pair);
        validatePlannedSurface(parsed, module);
        if (!writes.changed.includes(module.genesisFile)) {
          throw new GenesisError(
            'CONVERSION_MODULE_INVALID',
            `Conversion did not create the reviewed Genesis module: ${module.genesisFile}`,
            { genesisFile: module.genesisFile },
          );
        }
        break;
      } catch (error) {
        if (!repairableConversionCodes.has(error?.code) || attempt === 3) throw error;
        retryDiagnostics.push(asDiagnostic(error));
        await emit(onEvent, {
          type: 'genesis.conversion',
          code: 'CONVERSION_MODULE_REPAIR',
          message: `Repairing rejected module candidate ${module.genesisFile}.`,
          details: {
            attempt: attempt + 1,
            diagnostic: asDiagnostic(error),
          },
        });
      }
    }

    const projection = await prepareModuleProjection(
      projectRoot,
      candidate.workspaceRoot,
      module.genesisFile,
    );
    projection.expectedState = projectionExpected;
    const ownership = await prepareOwnershipWrite({
      projectRoot,
      sourceRoot: candidate.workspaceRoot,
      pair,
      changedFiles: writes.changed,
    });
    ownership.expectedState = ownershipExpected;
    if (projection.changed) await writeGenerated(candidate.workspaceRoot, projection);
    if (ownership.changed) await writeGenerated(candidate.workspaceRoot, ownership);
    const diff = await candidateDiff(candidate);
    const deletedFiles = writes.deleted;
    const changedFiles = writes.changed.filter((file) => !deletedFiles.includes(file));
    const expectedFiles = candidateExpectedFiles(candidate, [
      ...changedFiles,
      ...deletedFiles,
    ]);
    const finalized = await guardedInstall({
      projectRoot,
      candidateRoot: candidate.workspaceRoot,
      pair,
      changedFiles,
      deletedFiles,
      expectedSnapshot,
      expectedSharedType: writes.changed.includes('genesis/types.md')
        ? sharedTypesExpected
        : null,
      expectedFiles,
      generatedWrites: [projection, ownership],
      onPrepared: onInstallPrepared,
      preflight: async () => {
        await assertGitContextUnchanged(context, await observeGitContext());
        await assertCandidateInputsCurrent(
          candidate,
          projectRoot,
          capsule.target.allowedPaths,
          capsule.target.allowedPathPrefixes,
          [projection.relative, ownership.relative],
        );
      },
      finalize: async () => {
        await assertGitContextUnchanged(context, await observeGitContext());
        const installedParsed = await validateCandidateModule(projectRoot, pair);
        validatePlannedSurface(installedParsed, module);
        await readModuleOwnership(projectRoot, pair.programPath);
        const installed = await currentPairSnapshot(projectRoot, pair);
        const checkpoint = await moduleCheckpoint(context, pair, installed);
        return { checkpoint, installed };
      },
    });
    const changedPaths = [
      ...changedFiles,
      ...deletedFiles,
      ...(projection.changed ? [projection.relative] : []),
      ...(ownership.changed ? [ownership.relative] : []),
    ].sort();
    return {
      status: report.status,
      report,
      diff,
      changedPaths,
      checkpoint: finalized.checkpoint,
    };
  } finally {
    await removeCandidate(candidate).catch(() => {});
  }
}

export async function applyExistingModule({
  projectRoot,
  action,
  runner,
  onEvent,
  onInstallPrepared,
}) {
  const result = await synchronize({
    projectRoot,
    inputPath: action.genesisFile,
    operation: action.kind === 'create-implementation' ? 'compile' : 'sync',
    runner: action.kind === 'create-implementation'
      ? runner
      : async () => {
        throw new GenesisError(
          'CONVERSION_UNEXPECTED_AI',
          `Metadata-only conversion attempted AI for ${action.genesisFile}.`,
        );
    },
    onEvent,
    onInstallPrepared,
    write: true,
  });
  return {
    status: result.status,
    report: result.report,
    diff: result.diff,
    changedPaths: result.changedFiles,
    checkpoint: result.checkpoint,
  };
}

async function readFinalArtifactPaths(projectRoot) {
  let source;
  try {
    source = (
      await readRegularFileInside(projectRoot, FINAL_ARTIFACT_CONFIG)
    ).toString('utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return [];
    throw error;
  }
  const value = JSON.parse(source);
  return Array.isArray(value.paths) ? value.paths : [];
}

export async function applyFinalArtifacts({
  projectRoot,
  action,
  plan,
  onInstallPrepared,
}) {
  const existing = await readFinalArtifactPaths(projectRoot);
  const paths = [...new Set([
    ...existing,
    ...action.finalArtifacts.map((entry) => entry.path),
  ])].sort();
  const generated = {
    relative: FINAL_ARTIFACT_CONFIG,
    content: stableJson({ schemaVersion: 1, paths }),
    mode: 0o644,
    expectedState: await pathState(path.join(projectRoot, FINAL_ARTIFACT_CONFIG)),
  };
  let observed = null;
  try {
    observed = (
      await readRegularFileInside(projectRoot, FINAL_ARTIFACT_CONFIG)
    ).toString('utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
  }
  generated.changed = observed !== generated.content;
  if (!generated.changed) {
    return { status: 'unchanged', changedPaths: [], diff: '' };
  }
  const selected = plan.semanticProposal.modules[0]?.primary
    || action.finalArtifacts[0].path;
  const pair = pairFromInput(projectRoot, selected);
  const snapshot = await currentPairSnapshot(projectRoot, pair);
  await guardedInstall({
    projectRoot,
    candidateRoot: projectRoot,
    pair,
    changedFiles: [],
    expectedSnapshot: snapshot,
    expectedSharedType: null,
    generatedWrites: [generated],
    onPrepared: onInstallPrepared,
  });
  return {
    status: 'updated',
    changedPaths: [FINAL_ARTIFACT_CONFIG],
    diff: '',
  };
}
