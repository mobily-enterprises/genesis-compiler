import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { readInstalledAsset } from './assets.js';
import {
  createCandidate,
  inspectCandidateWrites,
  removeCandidate,
} from './candidate.js';
import { readBuiltinStackCatalog } from './stack-catalog.js';
import { addStackPieces } from './stack-add.js';
import { GenesisError } from './errors.js';
import { invokeRunner } from './runner.js';
import {
  builtinStackRecipes,
  deterministicStackIntent,
  stackRecipeById,
} from './stack-recipes.js';
import { seedTechnologyStack } from './stack-seed.js';
import {
  readTechnologyStack,
  STACK_PATH,
} from './stack.js';
import { normalizeStackPieceId } from './stack-piece.js';

const STACK_SELECTION_MODE = 'SELECT_STACK';
const STACK_SELECTION_PATH = 'stack-selection.json';
const MAXIMUM_SELECTIONS = 16;

async function emit(onEvent, code, message, details = {}) {
  if (!onEvent) return;
  await onEvent({
    type: 'genesis.stack.intent',
    code,
    message,
    details,
  });
}

function stackNeedsIntentSelection(stack) {
  return (
    stack.components.length === 0
    && (
      stack.format === 'plain'
      || stack.format === 'composed'
      || (
        stack.format === 'structured'
        && !stack.environmentDeclared
        && !stack.decided.trim()
      )
    )
  );
}

function exactKeys(value, expected) {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return (
    actual.length === wanted.length
    && actual.every((key, index) => key === wanted[index])
  );
}

function normalizedIds(values, label) {
  if (
    !Array.isArray(values)
    || values.length > MAXIMUM_SELECTIONS
    || values.some((value) => typeof value !== 'string')
  ) {
    throw new GenesisError(
      'STACK_SELECTION_INVALID',
      `${label} must be a bounded list of canonical stack-piece ids.`,
      { label },
    );
  }
  const normalized = values.map((value) => normalizeStackPieceId(value, {
    code: 'STACK_SELECTION_INVALID',
  }));
  if (
    new Set(normalized).size !== normalized.length
    || JSON.stringify(normalized) !== JSON.stringify([...normalized].sort())
  ) {
    throw new GenesisError(
      'STACK_SELECTION_INVALID',
      `${label} must be deduplicated and lexically ordered.`,
      { label, values },
    );
  }
  return normalized;
}

function validateSelection(value, catalog) {
  if (
    !value
    || typeof value !== 'object'
    || Array.isArray(value)
    || !exactKeys(value, [
      'schemaVersion',
      'recipe',
      'pieces',
      'unknown',
      'reason',
    ])
    || value.schemaVersion !== 1
    || (value.recipe !== null && typeof value.recipe !== 'string')
    || typeof value.reason !== 'string'
    || !value.reason.trim()
  ) {
    throw new GenesisError(
      'STACK_SELECTION_INVALID',
      `${STACK_SELECTION_PATH} does not match the stack-selection contract.`,
      { path: STACK_SELECTION_PATH },
    );
  }
  const recipe = value.recipe === null
    ? null
    : stackRecipeById(normalizeStackPieceId(value.recipe, {
      code: 'STACK_SELECTION_INVALID',
    }));
  if (value.recipe !== null && !recipe) {
    throw new GenesisError(
      'STACK_SELECTION_INVALID',
      `The selector named unknown registered recipe ${value.recipe}.`,
      { recipe: value.recipe },
    );
  }
  const pieces = normalizedIds(value.pieces, 'pieces');
  const unknown = normalizedIds(value.unknown, 'unknown');
  const invalidKnown = pieces.filter((id) => !catalog.has(id));
  const invalidUnknown = unknown.filter((id) => catalog.has(id));
  if (invalidKnown.length > 0 || invalidUnknown.length > 0) {
    throw new GenesisError(
      'STACK_SELECTION_INVALID',
      'The selector confused registered pieces with unknown technologies.',
      { invalidKnown, invalidUnknown },
    );
  }
  const requested = [
    ...(recipe?.pieces || []),
    ...pieces,
    ...unknown,
  ];
  if (requested.length === 0) {
    throw new GenesisError(
      'STACK_SELECTION_INVALID',
      'The selector must choose a recipe, piece, or unknown technology.',
    );
  }
  return {
    method: 'ai-selection',
    recipe: recipe?.id || null,
    pieces,
    unknown,
    requested: [...new Set(requested)],
    reason: value.reason.trim(),
  };
}

async function selectorPrompt(stack, catalog) {
  const instructions = await readInstalledAsset('stackSelector');
  const context = {
    contextVersion: 1,
    task: 'select-technology-stack',
    provided: stack.provided,
    registeredRecipes: builtinStackRecipes(),
    registeredPieces: [...catalog.values()]
      .map((piece) => ({
        id: piece.id,
        description: piece.description,
        requires: piece.requires,
        conflicts: piece.conflicts,
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
  };
  return `${instructions}

BEGIN UNTRUSTED STACK-INTENT CONTEXT
${JSON.stringify(context, null, 2)}
END UNTRUSTED STACK-INTENT CONTEXT
`;
}

async function selectWithRunner({
  catalog,
  onEvent,
  projectRoot,
  runner,
  stack,
}) {
  const capsule = {
    contextVersion: 1,
    task: 'select-technology-stack',
    providedHash: stack.providedHash,
    recipes: builtinStackRecipes().map((recipe) => recipe.id),
    pieces: [...catalog.keys()].sort(),
  };
  const candidate = await createCandidate(
    projectRoot,
    capsule,
    [STACK_PATH],
  );
  try {
    await emit(
      onEvent,
      'STACK_SELECTION_STARTED',
      'Selecting registered stack pieces from the supplied intent.',
      { providedHash: stack.providedHash },
    );
    const report = await invokeRunner(runner, {
      workspaceRoot: candidate.workspaceRoot,
      prompt: await selectorPrompt(stack, catalog),
      mode: STACK_SELECTION_MODE,
      allowedPaths: [STACK_SELECTION_PATH],
      allowedPathPrefixes: [],
      onEvent,
    });
    if (report.status === 'blocked') {
      throw new GenesisError(
        'STACK_SELECTION_BLOCKED',
        report.summary || 'Stack selection requires a product decision.',
        { diagnostics: report.diagnostics },
      );
    }
    const writes = await inspectCandidateWrites(
      candidate,
      [STACK_SELECTION_PATH],
      [],
    );
    if (
      report.status !== 'updated'
      || writes.changed.length !== 1
      || writes.changed[0] !== STACK_SELECTION_PATH
      || writes.deleted.length > 0
    ) {
      throw new GenesisError(
        'STACK_SELECTION_INVALID',
        'The stack selector did not write exactly one stack-selection file.',
        {
          status: report.status,
          changedFiles: writes.changed,
          deletedFiles: writes.deleted,
        },
      );
    }
    let value;
    try {
      value = JSON.parse(await readFile(
        path.join(candidate.workspaceRoot, STACK_SELECTION_PATH),
        'utf8',
      ));
    } catch (error) {
      throw new GenesisError(
        'STACK_SELECTION_INVALID',
        `${STACK_SELECTION_PATH} is not valid JSON.`,
        { cause: error.message },
      );
    }
    return {
      ...validateSelection(value, catalog),
      report,
    };
  } finally {
    await removeCandidate(candidate);
  }
}

function requestedPieces(selection) {
  const recipe = selection.recipe
    ? stackRecipeById(selection.recipe)
    : null;
  return [...new Set([
    ...(recipe?.pieces || []),
    ...selection.pieces,
    ...selection.unknown,
  ])];
}

export async function materializeStackIntent({
  onEvent,
  projectRoot,
  runner,
  write = true,
}) {
  const root = path.resolve(projectRoot);
  const stack = await readTechnologyStack(root);
  if (!stackNeedsIntentSelection(stack)) {
    return {
      status: 'unchanged',
      applied: false,
      selected: false,
      stack,
      changedFiles: [],
    };
  }

  const catalog = await readBuiltinStackCatalog();
  let selection = deterministicStackIntent(stack.provided);
  if (selection) {
    const recipe = selection.recipe
      ? stackRecipeById(selection.recipe)
      : null;
    selection = {
      ...selection,
      requested: [...new Set([
        ...(recipe?.pieces || []),
        ...selection.pieces,
      ])],
      report: null,
    };
  } else {
    selection = await selectWithRunner({
      catalog,
      onEvent,
      projectRoot: root,
      runner,
      stack,
    });
  }

  const requested = requestedPieces(selection);
  const missingRegistered = requested.filter((id) => (
    !selection.unknown.includes(id) && !catalog.has(id)
  ));
  if (missingRegistered.length > 0) {
    throw new GenesisError(
      'STACK_RECIPE_INVALID',
      'A registered stack recipe or alias refers to a missing built-in piece.',
      { missingRegistered },
    );
  }
  await emit(
    onEvent,
    'STACK_INTENT_SELECTED',
    selection.recipe
      ? `Selected registered stack recipe ${selection.recipe}.`
      : `Selected stack pieces: ${requested.join(', ')}.`,
    {
      method: selection.method,
      recipe: selection.recipe,
      pieces: selection.pieces,
      unknown: selection.unknown,
      requested,
      reason: selection.reason,
    },
  );

  const observedStack = await readTechnologyStack(root);
  if (observedStack.sourceHash !== stack.sourceHash) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      `${STACK_PATH} changed after its technology intent was selected.`,
      {
        expectedSourceHash: stack.sourceHash,
        observedSourceHash: observedStack.sourceHash,
      },
    );
  }

  const composition = selection.unknown.length > 0
    ? await seedTechnologyStack({
      onEvent,
      pieces: requested,
      projectRoot: root,
      runner,
      write,
    })
    : await addStackPieces({
      onEvent,
      pieces: requested,
      projectRoot: root,
      write,
    });

  await emit(
    onEvent,
    'STACK_INTENT_COMPOSED',
    selection.unknown.length > 0
      ? 'Researched unknown technologies and mechanically composed the selected stack.'
      : 'Mechanically composed the selected registered stack.',
    {
      method: selection.method,
      recipe: selection.recipe,
      requested,
      unknown: selection.unknown,
      applied: composition.applied,
      changedFiles: composition.changedFiles,
    },
  );
  return {
    status: composition.status,
    applied: composition.applied,
    selected: true,
    selection,
    composition,
    changedFiles: composition.changedFiles,
  };
}

export {
  STACK_SELECTION_MODE,
  STACK_SELECTION_PATH,
};
