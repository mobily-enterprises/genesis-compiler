import { realpath } from 'node:fs/promises';
import path from 'node:path';

import { installedAssetPath } from './assets.js';
import { projectionPathFor } from './check.js';
import { GenesisError } from './errors.js';
import { programInstallPlanHash } from './program-install.js';
import { isDiscoverableProgramPath } from './program-paths.js';
import {
  buildProgramReceipt,
  PROGRAM_RECEIPT_PATH,
} from './program-receipt.js';
import {
  PROGRAM_PROPOSAL_MAX_FILE_BYTES,
  inspectProgramProposalInput,
  validateCompleteProgramProposal,
  validateMaterializedProgramCandidate,
} from './program-proposer.js';
import { buildProjection } from './projection.js';
import {
  loadSemanticDefaultCatalog,
} from './semantic-default-catalog.js';
import { readBlueprint } from './blueprint.js';
import {
  listRegularFiles,
  pathState,
  readRegularFileInside,
  stateIdentity,
  stableJson,
  textDecoder,
} from './utils.js';

export const PROGRAM_CANDIDATE_SCHEMA_VERSION = 1;

function invalid(message, details = undefined) {
  throw new GenesisError('PROGRAM_CANDIDATE_INVALID', message, details);
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

async function canonicalDirectory(value, label) {
  if (typeof value !== 'string' || !value) invalid(`${label} is required.`);
  const absolute = path.resolve(value);
  let resolved;
  try {
    resolved = await realpath(absolute);
  } catch (error) {
    invalid(`${label} must be an existing directory.`, {
      path: absolute,
      cause: error?.code || error?.message || String(error),
    });
  }
  if (resolved !== absolute) {
    invalid(`${label} must be a canonical physical path.`, { path: absolute, resolved });
  }
  return resolved;
}

async function candidateProposal(candidateRoot) {
  const entries = await listRegularFiles(candidateRoot);
  const invalidEntry = entries.find(({ symlink, special }) => symlink || special);
  if (invalidEntry) {
    invalid('The ready Program contains a symbolic or special entry.', {
      path: invalidEntry.path,
    });
  }
  const files = [];
  for (const entry of entries.sort((left, right) => compareText(left.path, right.path))) {
    let source;
    try {
      source = textDecoder.decode(await readRegularFileInside(
        candidateRoot,
        entry.path,
        'PROGRAM_CANDIDATE_INVALID',
        PROGRAM_PROPOSAL_MAX_FILE_BYTES,
      ));
    } catch (error) {
      if (error?.code === 'PROGRAM_CANDIDATE_INVALID') throw error;
      invalid('The ready Program must contain bounded UTF-8 files.', {
        path: entry.path,
        cause: error?.message || String(error),
      });
    }
    files.push({ path: entry.path, source });
  }
  return validateCompleteProgramProposal(files, { checkNeutrality: false });
}

async function currentProgramFiles(projectRoot) {
  const entries = (await listRegularFiles(projectRoot, 'genesis'))
    .filter(({ path: filePath }) => isDiscoverableProgramPath(filePath))
    .sort((left, right) => compareText(left.path, right.path));
  const unsafe = entries.find(({ symlink, special }) => symlink || special);
  if (unsafe) invalid('The current Program contains a symbolic or special path.', {
    path: unsafe.path,
  });
  const files = [];
  for (const entry of entries) {
    files.push({
      path: entry.path,
      source: textDecoder.decode(await readRegularFileInside(projectRoot, entry.path)),
    });
  }
  return files;
}

async function currentSource(projectRoot, relative) {
  const state = await pathState(path.join(projectRoot, ...relative.split('/')), false);
  if (state.symlink || state.special) {
    invalid('A Program installation target is symbolic or special.', { path: relative });
  }
  if (!state.exists) return null;
  try {
    return textDecoder.decode(await readRegularFileInside(
      projectRoot,
      relative,
      'PROGRAM_CANDIDATE_INVALID',
    ));
  } catch (error) {
    if (error?.code === 'PROGRAM_CANDIDATE_INVALID') throw error;
    invalid('A Program installation target is not UTF-8 text.', {
      path: relative,
      cause: error?.message || String(error),
    });
  }
}

function fileDiff(relative, before, after) {
  if (before === after) return '';
  const lines = (source) => (
    source === null || source === '' ? [] : source.replace(/\n$/u, '').split('\n')
  );
  const oldLines = lines(before);
  const newLines = lines(after);
  return [
    `--- ${before === null ? '/dev/null' : `a/${relative}`}`,
    `+++ ${after === null ? '/dev/null' : `b/${relative}`}`,
    `@@ -1,${oldLines.length} +1,${newLines.length} @@`,
    ...oldLines.map((line) => `-${line}`),
    ...newLines.map((line) => `+${line}`),
  ].join('\n');
}

async function changedWrite(projectRoot, relative, content) {
  return (await currentSource(projectRoot, relative)) === content
    ? null
    : { action: 'write', path: relative, content, mode: 0o644 };
}

async function existingDelete(projectRoot, relative) {
  return (await currentSource(projectRoot, relative)) === null
    ? null
    : { action: 'delete', path: relative };
}

/**
 * Reloads an exact ready Program, revalidates it, and derives the complete
 * Program/projection/receipt promotion without writing the project.
 */
export async function prepareProgramCandidate({
  authority = 'preserve',
  candidateRoot,
  expectedInputHash = null,
  projectRoot,
  semanticDefaultCatalog = null,
} = {}) {
  const [project, candidate] = await Promise.all([
    canonicalDirectory(projectRoot, 'Program projectRoot'),
    canonicalDirectory(candidateRoot, 'Program candidateRoot'),
  ]);
  if (
    expectedInputHash !== null
    && !/^sha256:[0-9a-f]{64}$/u.test(expectedInputHash)
  ) {
    invalid('Program candidate expectedInputHash must be a SHA-256 identity.');
  }
  if (!['preserve', 'blueprint'].includes(authority)) {
    invalid('Program candidate authority must be preserve or blueprint.');
  }
  const assertExpectedInput = async () => {
    if (expectedInputHash === null) return;
    const observed = await inspectProgramProposalInput({
      authority,
      projectRoot: project,
    });
    if (observed.inputHash !== expectedInputHash) {
      throw new GenesisError(
        'PROGRAM_PROPOSER_INPUT_CHANGED',
        'The ready Program no longer matches its frozen Blueprint, Program, or authoring assets.',
        { expectedInputHash, observedInputHash: observed.inputHash },
      );
    }
  };
  await assertExpectedInput();
  const catalog = semanticDefaultCatalog || await loadSemanticDefaultCatalog(
    installedAssetPath('semanticDefaultCatalog'),
  );
  const proposal = await candidateProposal(candidate);
  const validated = await validateMaterializedProgramCandidate(candidate, catalog);
  if (validated.diagnostics.length > 0) {
    invalid('The ready Program failed deterministic validation.', {
      diagnostics: validated.diagnostics,
    });
  }

  const modules = [...validated.modules].sort((left, right) => (
    compareText(left.programPath, right.programPath)
  ));
  const blueprint = await readBlueprint(project, {
    required: true,
    requireDescription: true,
  });
  const receipt = buildProgramReceipt({
    blueprint,
    modules,
    semanticDefaultCatalog: catalog,
  });
  const candidateByPath = new Map(modules.map((module) => [module.programPath, module]));
  const current = await currentProgramFiles(project);
  const currentPaths = new Set(current.map(({ path: filePath }) => filePath));
  const candidatePaths = new Set(candidateByPath.keys());
  const programPaths = [...new Set([...currentPaths, ...candidatePaths])].sort(compareText);
  const operations = [];
  const diffs = [];

  for (const programPath of programPaths) {
    const before = current.find(({ path: filePath }) => filePath === programPath)?.source ?? null;
    const after = candidateByPath.get(programPath)?.source ?? null;
    if (before === after) continue;
    operations.push(after === null
      ? { action: 'delete', path: programPath }
      : { action: 'write', path: programPath, content: after, mode: 0o644 });
    diffs.push(fileDiff(programPath, before, after));
  }

  for (const programPath of programPaths) {
    const projectionPath = projectionPathFor(programPath);
    const module = candidateByPath.get(programPath);
    if (!module) {
      const operation = await existingDelete(project, projectionPath);
      if (operation) operations.push(operation);
      continue;
    }
    const projection = buildProjection({
      parsedProgram: module.parsed,
      programPath: module.programPath,
      programSource: module.source,
      resolvedDefaults: validated.analysis.resolvedDefaultsByPath.get(module.programPath),
    });
    const operation = await changedWrite(project, projectionPath, stableJson(projection));
    if (operation) operations.push(operation);
  }

  const receiptOperation = await changedWrite(
    project,
    PROGRAM_RECEIPT_PATH,
    stableJson(receipt),
  );
  if (receiptOperation) operations.push(receiptOperation);

  const guardedOperations = [];
  for (const operation of operations) {
    const before = stateIdentity(await pathState(
      path.join(project, ...operation.path.split('/')),
      false,
    ));
    if (before.symlink || before.special) {
      invalid('A Program installation target is symbolic or special.', {
        path: operation.path,
      });
    }
    guardedOperations.push({ ...operation, before });
  }
  await assertExpectedInput();

  const candidateFiles = proposal.files.map(({ path: filePath, contentHash }) => ({
    path: filePath,
    contentHash,
  }));
  return deepFreeze({
    schemaVersion: PROGRAM_CANDIDATE_SCHEMA_VERSION,
    status: 'ready',
    proposalHash: proposal.proposalHash,
    candidateFiles,
    programFiles: candidateFiles.map(({ path: filePath }) => filePath),
    changedFiles: guardedOperations.map(({ path: operationPath }) => operationPath),
    diff: diffs.join('\n\n'),
    operations: guardedOperations,
    installationPlanHash: programInstallPlanHash(guardedOperations),
    receipt,
  });
}
