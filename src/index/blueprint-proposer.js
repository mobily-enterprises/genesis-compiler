import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { readInstalledAsset, installedAssetPath } from './assets.js';
import { parseBlueprintSource } from './blueprint.js';
import { buildCodexResponseFormatSchema } from './codex-response-schema.js';
import {
  DIRECT_CODEX_MAX_JSONL_BYTES,
  DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS,
  runDirectCodexRole,
} from './direct-codex-role.js';
import { GenesisError } from './errors.js';
import { readProgramReceipt, PROGRAM_RECEIPT_PATH } from './program-receipt.js';
import {
  validateMaterializedProgramCandidate,
} from './program-proposer.js';
import { loadSemanticDefaultCatalog } from './semantic-default-catalog.js';
import {
  pathState,
  readRegularFileInside,
  sha256,
  stableJson,
  stateIdentity,
} from './utils.js';

export const BLUEPRINT_PROPOSAL_SCHEMA_VERSION = 1;
export const BLUEPRINT_PROPOSAL_MAX_TURNS = 3;
export const BLUEPRINT_PROPOSAL_MAX_BYTES = 1024 * 1024;

const MODE = 'RECONCILE_BLUEPRINT_FROM_PROGRAM';
const BLUEPRINT_PATH = 'genesis/blueprint.md';
const OUTPUT_SCHEMA_PATH = 'authoring-assets/blueprint-proposal.schema.json';
const RESULT_PATH = 'output/blueprint-proposal.json';
const HASH = /^sha256:[0-9a-f]{64}$/u;

function requestInvalid(message, details = undefined) {
  throw new GenesisError('BLUEPRINT_PROPOSER_REQUEST_INVALID', message, details);
}

function inputInvalid(message, details = undefined) {
  throw new GenesisError('BLUEPRINT_PROPOSER_INPUT_INVALID', message, details);
}

function proposalInvalid(message, details = undefined) {
  throw new GenesisError('BLUEPRINT_PROPOSAL_INVALID', message, details);
}

function exactKeys(value, expected, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    proposalInvalid(`${label} must be an object.`);
  }
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (stableJson(actual) !== stableJson(wanted)) {
    proposalInvalid(`${label} has unexpected or missing fields.`, { actual, expected: wanted });
  }
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

export function validateBlueprintProposal(value) {
  exactKeys(value, ['schemaVersion', 'source'], 'Blueprint proposal');
  if (value.schemaVersion !== BLUEPRINT_PROPOSAL_SCHEMA_VERSION) {
    proposalInvalid('Blueprint proposal schema version is unsupported.', {
      expected: BLUEPRINT_PROPOSAL_SCHEMA_VERSION,
      observed: value.schemaVersion,
    });
  }
  if (
    typeof value.source !== 'string'
    || Buffer.from(value.source, 'utf8').toString('utf8') !== value.source
    || Buffer.byteLength(value.source, 'utf8') > BLUEPRINT_PROPOSAL_MAX_BYTES
  ) {
    proposalInvalid('Blueprint proposal must be bounded UTF-8 text.', {
      maximumBytes: BLUEPRINT_PROPOSAL_MAX_BYTES,
    });
  }
  let parsed;
  try {
    parsed = parseBlueprintSource(value.source, { requireDescription: true });
  } catch (error) {
    proposalInvalid(error.message, { causeCode: error.code || null });
  }
  const core = {
    schemaVersion: BLUEPRINT_PROPOSAL_SCHEMA_VERSION,
    source: parsed.source,
    contentHash: sha256(parsed.source),
  };
  return deepFreeze({
    ...core,
    proposalHash: sha256(stableJson(core)),
  });
}

async function canonicalProject(value) {
  if (typeof value !== 'string' || !value) {
    requestInvalid('Blueprint proposal inspection requires projectRoot.');
  }
  const absolute = path.resolve(value);
  let resolved;
  try {
    resolved = await realpath(absolute);
  } catch (error) {
    requestInvalid('Blueprint proposal inspection requires an existing project root.', {
      cause: error?.code || error?.message || String(error),
    });
  }
  if (resolved !== absolute) {
    requestInvalid('Blueprint proposal projectRoot must be a canonical physical path.');
  }
  return resolved;
}

async function exactFileState(projectRoot, relative) {
  const state = await pathState(path.join(projectRoot, ...relative.split('/')), false);
  if (state.symlink || state.special) {
    inputInvalid('Blueprint reconciliation inputs must be regular files or absence.', {
      path: relative,
    });
  }
  return stateIdentity(state);
}

async function captureContext(projectRoot) {
  const [instructions, schemaSource, catalog, receipt] = await Promise.all([
    readInstalledAsset('blueprintReconciler'),
    readInstalledAsset('blueprintProposalSchema'),
    loadSemanticDefaultCatalog(installedAssetPath('semanticDefaultCatalog')),
    readProgramReceipt(projectRoot),
  ]);
  if (
    !receipt.present
    || !receipt.valid
    || receipt.catalogCurrent !== true
    || !['program-stale', 'program-and-blueprint-stale'].includes(receipt.status)
  ) {
    inputInvalid('Program-to-Blueprint reconciliation requires one valid divergent Program receipt.', {
      receipt: {
        path: receipt.path,
        status: receipt.status,
        valid: receipt.valid,
        programCurrent: receipt.programCurrent,
        blueprintCurrent: receipt.blueprintCurrent,
        catalogCurrent: receipt.catalogCurrent,
      },
    });
  }
  const validated = await validateMaterializedProgramCandidate(projectRoot, catalog);
  if (validated.modules.length === 0 || validated.diagnostics.length > 0) {
    inputInvalid('The winning complete Program is empty or invalid.', {
      diagnostics: validated.diagnostics,
    });
  }
  const [blueprintState, receiptState] = await Promise.all([
    exactFileState(projectRoot, BLUEPRINT_PATH),
    exactFileState(projectRoot, PROGRAM_RECEIPT_PATH),
  ]);
  const programFiles = validated.modules
    .map((module) => ({
      path: module.programPath,
      source: module.source,
      contentHash: sha256(module.source),
    }))
    .sort((left, right) => left.path.localeCompare(right.path));
  const assets = [
    { id: 'blueprint-reconciler', contentHash: sha256(instructions) },
    { id: 'blueprint-proposal-schema', contentHash: sha256(schemaSource) },
    { id: 'semantic-default-catalog', contentHash: sha256(stableJson(catalog)) },
  ];
  const identity = {
    schemaVersion: 1,
    blueprint: { path: BLUEPRINT_PATH, state: blueprintState },
    receipt: {
      path: PROGRAM_RECEIPT_PATH,
      state: receiptState,
      status: receipt.status,
    },
    programFiles: programFiles.map(({ path: filePath, contentHash }) => ({
      path: filePath,
      contentHash,
    })),
    assets,
  };
  return {
    snapshot: deepFreeze({
      inputs: {
        blueprint: identity.blueprint,
        receipt: identity.receipt,
        programFiles,
      },
      assets,
      inputHash: sha256(stableJson(identity)),
    }),
    instructions,
    schemaSource,
  };
}

/** Returns the exact Program-winner identity without invoking a model. */
export async function inspectBlueprintProposalInput({ projectRoot } = {}) {
  const root = await canonicalProject(projectRoot);
  return (await captureContext(root)).snapshot;
}

function completeProgram(files) {
  return files.map((file) => [
    `--- BEGIN ${file.path} ---`,
    file.source,
    `--- END ${file.path} ---`,
  ].join('\n')).join('\n\n');
}

function initialPrompt(instructions, files) {
  return `${instructions.trim()}\n\nPROGRAM-WINNER INVOCATION\n\nThe complete Program below is the sole product authority. Distill it into one complete high-level Blueprint for the whole application; do not transcribe or paraphrase it provision by provision. Return a Blueprint, never a patch, merge, module summary, exhaustive Program restatement, or change log. No prior Blueprint, Machine, stack, ownership, substrate, native manifest, or implementation source is available or authoritative. Do not request any of them. Return only the value required by blueprint-proposal.schema.json.\n\nCOMPLETE CURRENT PROGRAM\n\n${completeProgram(files)}\n`;
}

function repairPrompt(diagnostics) {
  return `The previous full Blueprint response failed deterministic structure validation. Return the entire corrected high-level Blueprint, not a patch or provision-by-provision Program restatement. The complete Program from the first turn remains the sole authority. Preserve its product meaning but group detailed contracts into concise whole-product concepts. Do not add implementation, stack, Machine, ownership, or source facts.\n\nDETERMINISTIC DIAGNOSTICS\n\n${stableJson(diagnostics)}`;
}

async function canonicalPrivateRoot(projectRoot, privateRoot) {
  if (typeof privateRoot !== 'string' || !privateRoot) {
    requestInvalid('Blueprint proposer requires one privateRoot.');
  }
  let resolved;
  try {
    resolved = await realpath(path.resolve(privateRoot));
  } catch (error) {
    requestInvalid('Blueprint proposer privateRoot must already exist.', {
      cause: error?.code || error?.message || String(error),
    });
  }
  if (resolved !== path.resolve(privateRoot)) {
    requestInvalid('Blueprint proposer privateRoot must be canonical.');
  }
  const relative = path.relative(projectRoot, resolved);
  if (
    relative === ''
    || (
      relative !== '..'
      && !relative.startsWith(`..${path.sep}`)
      && !path.isAbsolute(relative)
      && relative !== '.git'
      && !relative.startsWith(`.git${path.sep}`)
    )
  ) {
    requestInvalid('Blueprint proposer privateRoot must not be in the public project tree.');
  }
  return resolved;
}

async function stageWorkspace(root, schemaSource) {
  const workspaceRoot = await mkdtemp(path.join(root, 'turn-'));
  await Promise.all([
    mkdir(path.join(workspaceRoot, 'authoring-assets'), { recursive: true, mode: 0o700 }),
    mkdir(path.join(workspaceRoot, 'output'), { recursive: true, mode: 0o700 }),
  ]);
  await Promise.all([
    writeFile(
      path.join(workspaceRoot, ...OUTPUT_SCHEMA_PATH.split('/')),
      stableJson(buildCodexResponseFormatSchema(schemaSource, 'Blueprint proposal schema')),
      { flag: 'wx', mode: 0o400 },
    ),
    writeFile(path.join(workspaceRoot, ...RESULT_PATH.split('/')), '', {
      flag: 'wx',
      mode: 0o600,
    }),
  ]);
  return workspaceRoot;
}

async function defaultRunner({
  availableBounds,
  mode,
  onEvent,
  outputSchemaPath,
  persistent,
  prompt,
  resultPath,
  roleStateDirectory,
  sessionId,
  workspaceRoot,
}) {
  if (!persistent || typeof roleStateDirectory !== 'string') {
    requestInvalid('Blueprint reconciliation requires persistent private role state.');
  }
  return runDirectCodexRole({
    disableTools: true,
    failureCode: 'BLUEPRINT_RECONCILIATION_ROLE_FAILED',
    maxJsonlBytes: availableBounds.jsonlBytes,
    maxMilliseconds: availableBounds.modelMilliseconds,
    mode,
    onEvent,
    outputSchemaPath,
    prompt,
    resultPath,
    resultInvalidCode: 'BLUEPRINT_RECONCILIATION_RESULT_INVALID',
    roleStateDirectory,
    sessionId,
    workspaceRoot,
  });
}

function runnerCount(value, key) {
  const count = value?.runner?.[key];
  return Number.isSafeInteger(count) && count >= 0 ? count : 0;
}

/** Proposes one reviewed full Blueprint from a frozen complete Program. */
export async function proposeBlueprint({
  expectedInputHash = null,
  onEvent = null,
  privateRoot,
  projectRoot,
  runner = null,
} = {}) {
  if (
    (runner !== null && typeof runner !== 'function')
    || (onEvent !== null && typeof onEvent !== 'function')
    || (expectedInputHash !== null && !HASH.test(expectedInputHash))
  ) requestInvalid('Blueprint proposer received an invalid optional request value.');
  const project = await canonicalProject(projectRoot);
  const privateDirectory = await canonicalPrivateRoot(project, privateRoot);
  const context = await captureContext(project);
  if (expectedInputHash !== null && context.snapshot.inputHash !== expectedInputHash) {
    throw new GenesisError(
      'BLUEPRINT_PROPOSER_INPUT_CHANGED',
      'The winning Program no longer matches the frozen Blueprint proposal input.',
      { expectedInputHash, observedInputHash: context.snapshot.inputHash },
    );
  }
  const invocationRoot = await mkdtemp(path.join(privateDirectory, 'blueprint-proposal-'));
  const roleStateDirectory = path.join(invocationRoot, 'role-state');
  await mkdir(roleStateDirectory, { recursive: true, mode: 0o700 });
  const workspaceRoot = await stageWorkspace(invocationRoot, context.schemaSource);
  const invoke = runner || defaultRunner;
  let attempts = 0;
  let sessionId = null;
  let prompt = initialPrompt(
    context.instructions,
    context.snapshot.inputs.programFiles,
  );
  let previousFailureHash = null;
  let lastProposal = null;
  let lastDiagnostics = [];
  let modelMilliseconds = 0;
  let jsonlBytes = 0;
  try {
    while (attempts < BLUEPRINT_PROPOSAL_MAX_TURNS) {
      attempts += 1;
      const started = performance.now();
      const returned = await invoke(deepFreeze({
        workspaceRoot,
        prompt,
        mode: MODE,
        outputSchemaPath: OUTPUT_SCHEMA_PATH,
        resultPath: RESULT_PATH,
        allowedOutputPaths: [RESULT_PATH],
        availableBounds: {
          jsonlBytes: Math.max(0, DIRECT_CODEX_MAX_JSONL_BYTES - jsonlBytes),
          modelMilliseconds: Math.max(
            1,
            Math.floor(DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS - modelMilliseconds),
          ),
        },
        onEvent,
        persistent: true,
        sessionId,
        roleStateDirectory,
        turn: attempts,
        inputIdentity: context.snapshot.inputHash,
      }));
      modelMilliseconds += performance.now() - started;
      jsonlBytes += runnerCount(returned, 'jsonlBytes');
      const returnedSession = returned?.runner?.sessionId;
      if (typeof returnedSession !== 'string' || !/^[a-zA-Z0-9-]{1,256}$/u.test(returnedSession)) {
        requestInvalid('Blueprint reconciler must return one stable session id.');
      }
      if (sessionId !== null && returnedSession !== sessionId) {
        requestInvalid('Blueprint reconciler changed model session during deterministic repair.');
      }
      sessionId = returnedSession;
      try {
        lastProposal = validateBlueprintProposal(returned);
        lastDiagnostics = [];
      } catch (error) {
        if (error?.code !== 'BLUEPRINT_PROPOSAL_INVALID') throw error;
        lastProposal = null;
        lastDiagnostics = [{
          code: error.code,
          message: error.message,
        }];
      }
      if (lastDiagnostics.length === 0) {
        const observed = await captureContext(project);
        if (observed.snapshot.inputHash !== context.snapshot.inputHash) {
          throw new GenesisError(
            'BLUEPRINT_PROPOSER_INPUT_CHANGED',
            'Blueprint reconciliation inputs changed while the proposal was running.',
            {
              expectedInputHash: context.snapshot.inputHash,
              observedInputHash: observed.snapshot.inputHash,
            },
          );
        }
        return deepFreeze({
          status: 'ready',
          attempts,
          sessionId,
          inputHash: context.snapshot.inputHash,
          source: lastProposal.source,
          contentHash: lastProposal.contentHash,
          proposalHash: lastProposal.proposalHash,
          diagnostics: [],
          usage: null,
        });
      }
      const failureHash = sha256(stableJson(lastDiagnostics));
      if (
        failureHash === previousFailureHash
        || attempts === BLUEPRINT_PROPOSAL_MAX_TURNS
      ) break;
      previousFailureHash = failureHash;
      prompt = repairPrompt(lastDiagnostics);
    }
    return deepFreeze({
      status: 'blocked',
      attempts,
      sessionId,
      inputHash: context.snapshot.inputHash,
      source: null,
      contentHash: null,
      proposalHash: null,
      diagnostics: lastDiagnostics,
      usage: null,
    });
  } finally {
    await rm(invocationRoot, { recursive: true, force: true });
  }
}
