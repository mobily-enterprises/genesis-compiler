import { realpath } from 'node:fs/promises';
import path from 'node:path';

import { installedAssetPath } from './assets.js';
import { parseBlueprintSource } from './blueprint.js';
import {
  BLUEPRINT_PROPOSAL_MAX_BYTES,
  inspectBlueprintProposalInput,
} from './blueprint-proposer.js';
import { GenesisError } from './errors.js';
import { projectInstallPlanHash } from './project-install.js';
import {
  buildProgramReceipt,
  PROGRAM_RECEIPT_PATH,
} from './program-receipt.js';
import { validateMaterializedProgramCandidate } from './program-proposer.js';
import { loadSemanticDefaultCatalog } from './semantic-default-catalog.js';
import {
  listRegularFiles,
  pathState,
  readRegularFileInside,
  stableJson,
  stateIdentity,
  textDecoder,
} from './utils.js';

export const BLUEPRINT_CANDIDATE_SCHEMA_VERSION = 1;
const BLUEPRINT_PATH = 'genesis/blueprint.md';

function invalid(message, details = undefined) {
  throw new GenesisError('BLUEPRINT_CANDIDATE_INVALID', message, details);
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
  if (resolved !== absolute) invalid(`${label} must be a canonical physical path.`);
  return resolved;
}

async function candidateBlueprint(candidateRoot) {
  const entries = await listRegularFiles(candidateRoot);
  if (
    entries.length !== 1
    || entries[0].path !== BLUEPRINT_PATH
    || entries[0].symlink
    || entries[0].special
  ) {
    invalid('A ready Blueprint candidate must contain exactly genesis/blueprint.md.', {
      paths: entries.map(({ path: entryPath }) => entryPath),
    });
  }
  let source;
  try {
    source = textDecoder.decode(await readRegularFileInside(
      candidateRoot,
      BLUEPRINT_PATH,
      'BLUEPRINT_CANDIDATE_INVALID',
      BLUEPRINT_PROPOSAL_MAX_BYTES,
    ));
  } catch (error) {
    if (error?.code === 'BLUEPRINT_CANDIDATE_INVALID') throw error;
    invalid('A ready Blueprint candidate must be bounded UTF-8 text.', {
      cause: error?.message || String(error),
    });
  }
  return parseBlueprintSource(source, { requireDescription: true });
}

async function currentSource(projectRoot, relative) {
  const state = await pathState(path.join(projectRoot, ...relative.split('/')), false);
  if (state.symlink || state.special) {
    invalid('A Blueprint installation target is symbolic or special.', { path: relative });
  }
  if (!state.exists) return null;
  return textDecoder.decode(await readRegularFileInside(projectRoot, relative));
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
    `+++ b/${relative}`,
    `@@ -1,${oldLines.length} +1,${newLines.length} @@`,
    ...oldLines.map((line) => `-${line}`),
    ...newLines.map((line) => `+${line}`),
  ].join('\n');
}

async function guardedWrite(projectRoot, relative, content) {
  const before = stateIdentity(await pathState(
    path.join(projectRoot, ...relative.split('/')),
    false,
  ));
  if (before.symlink || before.special) {
    invalid('A Blueprint installation target is symbolic or special.', { path: relative });
  }
  return {
    action: 'write',
    path: relative,
    content,
    mode: 0o644,
    before,
  };
}

/**
 * Revalidates one full Blueprint and derives exactly two authority writes:
 * Blueprint first and its complete-Program receipt last. Program and Machine
 * bytes are deliberately outside the installation plan.
 */
export async function prepareBlueprintCandidate({
  candidateRoot,
  expectedInputHash = null,
  projectRoot,
} = {}) {
  const [project, candidate] = await Promise.all([
    canonicalDirectory(projectRoot, 'Blueprint projectRoot'),
    canonicalDirectory(candidateRoot, 'Blueprint candidateRoot'),
  ]);
  if (
    expectedInputHash !== null
    && !/^sha256:[0-9a-f]{64}$/u.test(expectedInputHash)
  ) invalid('Blueprint candidate expectedInputHash must be a SHA-256 identity.');
  const assertExpectedInput = async () => {
    if (expectedInputHash === null) return;
    const observed = await inspectBlueprintProposalInput({ projectRoot: project });
    if (observed.inputHash !== expectedInputHash) {
      throw new GenesisError(
        'BLUEPRINT_PROPOSER_INPUT_CHANGED',
        'The ready Blueprint no longer matches its frozen complete Program.',
        { expectedInputHash, observedInputHash: observed.inputHash },
      );
    }
  };
  await assertExpectedInput();
  const [blueprint, catalog] = await Promise.all([
    candidateBlueprint(candidate),
    loadSemanticDefaultCatalog(installedAssetPath('semanticDefaultCatalog')),
  ]);
  const validated = await validateMaterializedProgramCandidate(project, catalog);
  if (validated.modules.length === 0 || validated.diagnostics.length > 0) {
    invalid('The frozen winning Program is empty or invalid.', {
      diagnostics: validated.diagnostics,
    });
  }
  const modules = [...validated.modules].sort((left, right) => (
    left.programPath.localeCompare(right.programPath)
  ));
  const receipt = buildProgramReceipt({
    blueprint,
    modules,
    semanticDefaultCatalog: catalog,
  });
  const beforeBlueprint = await currentSource(project, BLUEPRINT_PATH);
  const receiptSource = stableJson(receipt);
  const beforeReceipt = await currentSource(project, PROGRAM_RECEIPT_PATH);
  const operations = [];
  if (beforeBlueprint !== blueprint.source) {
    operations.push(await guardedWrite(project, BLUEPRINT_PATH, blueprint.source));
  }
  if (beforeReceipt !== receiptSource) {
    operations.push(await guardedWrite(project, PROGRAM_RECEIPT_PATH, receiptSource));
  }
  if (
    operations.some(({ path: operationPath }) => ![
      BLUEPRINT_PATH,
      PROGRAM_RECEIPT_PATH,
    ].includes(operationPath))
    || (
      operations.some(({ path: operationPath }) => operationPath === PROGRAM_RECEIPT_PATH)
      && operations.at(-1).path !== PROGRAM_RECEIPT_PATH
    )
  ) {
    invalid('Blueprint reconciliation prepared an operation outside exact authority files.');
  }
  await assertExpectedInput();
  return deepFreeze({
    schemaVersion: BLUEPRINT_CANDIDATE_SCHEMA_VERSION,
    status: 'ready',
    blueprintPath: BLUEPRINT_PATH,
    blueprintSource: blueprint.source,
    programFiles: modules.map(({ programPath }) => programPath),
    changedFiles: operations.map(({ path: operationPath }) => operationPath),
    diff: fileDiff(BLUEPRINT_PATH, beforeBlueprint, blueprint.source),
    operations,
    installationPlanHash: operations.length === 0
      ? null
      : projectInstallPlanHash(operations),
    receipt,
  });
}
