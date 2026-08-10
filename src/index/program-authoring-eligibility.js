import path from 'node:path';

import { GenesisError } from './errors.js';
import {
  BLUEPRINT_PATH,
  isDiscoverableProgramPath,
  STACK_PATH,
} from './program-paths.js';
import { inspectProgramProposalInput } from './program-proposer.js';
import { PROGRAM_RECEIPT_PATH, readProgramReceipt } from './program-receipt.js';
import { REALIZATION_INDEX_PATH } from './realization.js';
import { readBlueprint } from './blueprint.js';
import { STACK_PROJECTION_PATH } from './stack.js';
import { targetAdapterForPath } from './target-adapters.js';
import {
  listRegularFiles,
  pathState,
  sha256,
  stableJson,
} from './utils.js';

export const PROGRAM_AUTHORING_ELIGIBILITY_SCHEMA_VERSION = 4;

const SOURCE_LIKE = /\.(?:asm|bash|c|cc|cjs|clj|cljs|cpp|cs|css|cxx|dart|ex|exs|erl|fs|fsx|go|groovy|h|hpp|hrl|hs|java|jl|jsx|kt|kts|less|lua|m|mm|ml|php|r|rb|rs|s|sass|scala|scss|sh|sol|sql|swift|ts|tsx|zig|zsh)$/iu;
const ASSET = /\.(?:avif|bmp|csv|gif|ico|jpe?g|mp3|mp4|ogg|otf|pdf|png|svg|ttf|wasm|webm|webp|woff2?)$/iu;
const NATIVE_INPUT = /(?:^|\/)(?:app\.json|build\.gradle(?:\.kts)?|bun\.lockb?|Cargo\.(?:lock|toml)|CMakeLists\.txt|composer\.(?:json|lock)|Dockerfile(?:\.[a-z0-9_-]+)?|Gemfile(?:\.lock)?|go\.(?:mod|sum)|gradle\.properties|Makefile|meson\.build|mix\.(?:exs|lock)|npm-shrinkwrap\.json|package(?:-lock)?\.json|package\.descriptor\.mjs|Pipfile(?:\.lock)?|pnpm-lock\.yaml|pom\.xml|Procfile|pyproject\.toml|requirements(?:[-.][a-z0-9_-]+)?\.txt|setup\.cfg|settings\.gradle(?:\.kts)?|tox\.ini|yarn\.lock)$/iu;
const NATIVE_CONFIGURATION = /(?:^|\/)(?:\.(?:editorconfig|eslintrc\.[cm]?[jt]s|gitattributes|gitignore|npmrc|nvmrc|prettierignore)|(?:babel|eslint|jest|knex|next|nuxt|playwright|postcss|prettier|rollup|svelte|tailwind|vite|vitest|vue|webpack)\.config\.[cm]?[jt]s|(?:jsconfig|tsconfig)(?:\.[a-z0-9_-]+)?\.json|docker-compose(?:\.[a-z0-9_-]+)?\.ya?ml)$/iu;

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function invalidPath(relative, kind) {
  throw new GenesisError(
    'PROGRAM_AUTHORING_PATH_INVALID',
    `Program authoring requires regular project paths: ${relative}`,
    { path: relative, kind },
  );
}

function documentationOrAsset(relative) {
  const segments = relative.split('/');
  return segments.some((segment) => ['assets', 'docs', 'documentation'].includes(segment))
    || /(?:^|\/)(?:COPYING|LICENSE|README)(?:\.|$)/iu.test(relative)
    || ASSET.test(relative);
}

function testInput(relative) {
  const segments = relative.split('/');
  return segments.some((segment) => ['test', 'tests', '__tests__'].includes(segment))
    || /(?:^|\.)(?:test|spec)\.[^/]+$/u.test(path.posix.basename(relative));
}

function category(relative) {
  if (relative === BLUEPRINT_PATH) return 'blueprint';
  if (relative === STACK_PATH) return 'stack';
  if (isDiscoverableProgramPath(relative)) return 'program';
  if (relative === PROGRAM_RECEIPT_PATH) return 'program-receipt';
  if (relative.startsWith('.genesis/ownership/')) return 'ownership';
  if (relative === REALIZATION_INDEX_PATH || relative.startsWith('.genesis/index/')) {
    return 'realization';
  }
  if (relative.startsWith('.genesis/')) {
    return [STACK_PROJECTION_PATH, '.genesis/final-artifacts.json'].includes(relative)
      ? 'retained-input'
      : 'genesis-operational';
  }
  if (testInput(relative)) return 'test-input';
  if (documentationOrAsset(relative)) return 'retained-input';
  if (NATIVE_INPUT.test(relative) || NATIVE_CONFIGURATION.test(relative)) return 'native-input';
  const adapter = targetAdapterForPath(relative);
  if (adapter) return 'implementation-source';
  if (SOURCE_LIKE.test(relative)) return 'implementation-source';
  return 'retained-input';
}

async function capture(projectRoot) {
  const [blueprint, discovered] = await Promise.all([
    readBlueprint(projectRoot, { required: true, requireDescription: true }),
    listRegularFiles(projectRoot),
  ]);
  const unsafe = discovered.find(({ symlink, special }) => symlink || special);
  if (unsafe) invalidPath(unsafe.path, unsafe.symlink ? 'symlink' : 'special');

  const files = [];
  for (const entry of discovered) {
    const state = await pathState(path.join(projectRoot, ...entry.path.split('/')), false);
    if (state.symlink || state.special) {
      invalidPath(entry.path, state.symlink ? 'symlink' : 'special');
    }
    files.push({
      path: entry.path,
      category: category(entry.path),
      contentHash: state.hash,
      mode: state.mode,
    });
  }
  const receipt = await readProgramReceipt(projectRoot);
  return {
    blueprint: {
      path: blueprint.path,
      source: blueprint.source,
      contentHash: blueprint.contentHash,
    },
    files,
    receipt,
  };
}

function sameProposalInputs(captured, proposalInput) {
  const comparePath = (left, right) => (
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0
  );
  const expectedPrograms = captured.files
    .filter(({ category: kind }) => kind === 'program')
    .map(({ path: filePath, contentHash }) => ({ path: filePath, contentHash }))
    .sort(comparePath);
  const observedPrograms = proposalInput.inputs.programFiles.map(({
    path: filePath,
    contentHash,
  }) => ({ path: filePath, contentHash })).sort(comparePath);
  return captured.blueprint.contentHash === proposalInput.inputs.blueprint.contentHash
    && stableJson(expectedPrograms) === stableJson(observedPrograms);
}

function inventory(captured) {
  const paths = (kind) => captured.files
    .filter(({ category: categoryValue }) => categoryValue === kind)
    .map(({ path: filePath }) => filePath)
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  return {
    blueprint: captured.blueprint,
    files: captured.files,
    programFiles: paths('program'),
    implementationSources: paths('implementation-source'),
    ownershipPaths: paths('ownership'),
    realizationPaths: paths('realization'),
    operationalPaths: paths('genesis-operational'),
  };
}

function staleAcceptedProgram(captured) {
  throw new GenesisError(
    'PROGRAM_AUTHORING_STATE_INVALID',
    'The accepted Program, receipt, or semantic-default catalog is stale or invalid.',
    {
      receipt: captured.receipt,
      programFiles: inventory(captured).programFiles,
      guidance: 'Restore or intentionally repair accepted Program authority before authoring again.',
    },
  );
}

function unchanged(captured) {
  const selectedInventory = inventory(captured);
  const snapshot = {
    schemaVersion: PROGRAM_AUTHORING_ELIGIBILITY_SCHEMA_VERSION,
    status: 'unchanged',
    mode: 'unchanged',
    eligible: false,
    project: { projectRoot: path.resolve(captured.projectRoot) },
    receipt: captured.receipt,
    programFiles: selectedInventory.programFiles,
    runInputs: null,
    inventory: selectedInventory,
  };
  return deepFreeze({ ...snapshot, inventoryHash: sha256(stableJson(snapshot)) });
}

/**
 * Decides only whether Program authoring is an initial proposal, a living-Blueprint
 * update, or already converged. Existing implementation is irrelevant to an
 * update whose accepted Program and default catalog are still exact.
 */
export async function inspectProgramAuthoringEligibility({
  authority = 'preserve',
  projectRoot,
} = {}) {
  if (
    typeof projectRoot !== 'string'
    || !projectRoot
    || !['preserve', 'blueprint'].includes(authority)
  ) {
    throw new GenesisError(
      'PROGRAM_AUTHORING_REQUEST_INVALID',
      'Program authoring eligibility requires projectRoot.',
    );
  }
  const root = path.resolve(projectRoot);
  const first = await capture(root);
  first.projectRoot = root;
  const second = await capture(root);
  second.projectRoot = root;
  if (stableJson(first) !== stableJson(second)) {
    throw new GenesisError(
      'PROGRAM_AUTHORING_INPUT_CHANGED',
      'Project inputs changed while Genesis inspected Program authoring eligibility.',
    );
  }

  const selectedInventory = inventory(second);
  const receipt = second.receipt;
  if (receipt.present) {
    if (receipt.status === 'current') return unchanged(second);
    const ordinaryUpdate = authority === 'preserve'
      && receipt.status === 'blueprint-stale'
      && receipt.programCurrent === true
      && receipt.catalogCurrent === true;
    const blueprintWins = authority === 'blueprint'
      && ['blueprint-stale', 'program-and-blueprint-stale'].includes(receipt.status)
      && receipt.blueprintCurrent === false
      && receipt.catalogCurrent === true;
    if (!ordinaryUpdate && !blueprintWins) staleAcceptedProgram(second);
  } else if (selectedInventory.programFiles.length > 0) {
    throw new GenesisError(
      'PROGRAM_RECEIPT_REQUIRED',
      'Program files exist without an accepted Program receipt.',
      { programFiles: selectedInventory.programFiles, receipt },
    );
  } else {
    const established = [
      ...selectedInventory.implementationSources,
      ...selectedInventory.ownershipPaths,
      ...selectedInventory.realizationPaths,
      ...selectedInventory.operationalPaths,
    ];
    if (established.length > 0) {
      throw new GenesisError(
        'PROGRAM_AUTHORING_REQUIRES_CONVERSION',
        'Implementation or realization state exists before an accepted Program.',
        {
          implementationSources: selectedInventory.implementationSources,
          establishedState: {
            ownershipPaths: selectedInventory.ownershipPaths,
            realizationPaths: selectedInventory.realizationPaths,
            operationalPaths: selectedInventory.operationalPaths,
          },
          guidance: 'Run `genesis convert` to adopt the existing project first.',
        },
      );
    }
  }

  if (authority === 'blueprint' && !receipt.present) staleAcceptedProgram(second);
  const proposalInput = await inspectProgramProposalInput({
    authority,
    projectRoot: root,
  });
  const finalCapture = await capture(root);
  finalCapture.projectRoot = root;
  if (
    stableJson(second) !== stableJson(finalCapture)
    || proposalInput.authority !== authority
    || !sameProposalInputs(finalCapture, proposalInput)
  ) {
    throw new GenesisError(
      'PROGRAM_AUTHORING_INPUT_CHANGED',
      'Project inputs changed while Genesis froze Program authoring inputs.',
    );
  }
  const mode = receipt.present ? 'update' : 'initial';
  const snapshot = {
    schemaVersion: PROGRAM_AUTHORING_ELIGIBILITY_SCHEMA_VERSION,
    status: 'eligible',
    mode,
    authority,
    eligible: true,
    project: { projectRoot: root },
    receipt,
    programFiles: selectedInventory.programFiles,
    runInputs: {
      ...proposalInput.inputs,
      assets: proposalInput.assets,
      inputHash: proposalInput.inputHash,
    },
    inventory: selectedInventory,
  };
  return deepFreeze({ ...snapshot, inventoryHash: sha256(stableJson(snapshot)) });
}
