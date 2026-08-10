import path from 'node:path';

import { readBuiltinStackCatalog } from './stack-catalog.js';
import {
  addPiecesToComposition,
  resolveStackPieces,
} from './stack-composition.js';
import { GenesisError } from './errors.js';
import { installStackSource } from './stack-install.js';
import {
  parseStackSource,
  readUnresolvedTechnologyStack,
  STACK_SKELETON_SOURCE,
} from './stack.js';
import { normalizeStackPieceId } from './stack-piece.js';

async function emit(onEvent, code, message, details = {}) {
  if (!onEvent) return;
  await onEvent({
    type: 'genesis.stack',
    code,
    message,
    details,
  });
}

export async function addStackPieces({
  packageRoots,
  projectRoot,
  pieces,
  onEvent,
  write = true,
}) {
  const root = path.resolve(projectRoot);
  const requested = [...new Set(pieces.map((piece) => normalizeStackPieceId(
    piece,
    { code: 'STACK_PIECE_UNKNOWN' },
  )))];
  if (requested.length === 0) {
    throw new GenesisError(
      'STACK_PIECE_REQUIRED',
      'genesis stack add requires at least one stack piece.',
    );
  }

  await emit(
    onEvent,
    'STACK_ADD_STARTED',
    `Resolving stack pieces: ${requested.join(', ')}.`,
    { requested },
  );
  const stack = await readUnresolvedTechnologyStack(root, { required: false })
    || parseStackSource(STACK_SKELETON_SOURCE);
  const catalog = await readBuiltinStackCatalog();
  const resolution = resolveStackPieces({
    catalog,
    existing: stack.components,
    requested,
  });

  if (resolution.unknown.length > 0) {
    throw new GenesisError(
      'STACK_PIECE_UNKNOWN',
      `No premade stack piece exists for: ${resolution.unknown.join(', ')}.`,
      {
        unknown: resolution.unknown,
        guidance: 'Unknown technologies are unsupported in the initial release. Run `genesis stack list` and select a registered stack piece.',
      },
    );
  }

  const composed = addPiecesToComposition(stack, resolution.pieces);
  const installed = await installStackSource({
    projectRoot: root,
    packageRoots,
    source: composed.source,
    write,
  });
  const requestedSet = new Set(requested);
  const dependenciesAdded = composed.added.filter((id) => !requestedSet.has(id));
  const alreadyPresent = requested.filter((id) => (
    stack.components.some((component) => component.id === id)
  ));
  await emit(
    onEvent,
    'STACK_ADD_COMPLETED',
    [
      ...(composed.added.length > 0
        ? [`Added stack pieces: ${composed.added.join(', ')}.`]
        : []),
      ...(composed.refreshed.length > 0
        ? [`Refreshed stack pieces: ${composed.refreshed.join(', ')}.`]
        : []),
    ].join(' ') || 'Every requested stack piece was already present.',
    {
      requested,
      added: composed.added,
      refreshed: composed.refreshed,
      dependenciesAdded,
      alreadyPresent,
      applied: installed.applied,
    },
  );
  const ledgerUpdated = (
    composed.added.length > 0 || composed.refreshed.length > 0
  );
  return {
    status: ledgerUpdated ? 'updated' : 'unchanged',
    mode: 'ADD_STACK_PIECES',
    summary: [
      ...(composed.added.length > 0
        ? [`Composed ${composed.added.length} stack piece${composed.added.length === 1 ? '' : 's'} into genesis/stack.md.`]
        : []),
      ...(composed.refreshed.length > 0
        ? [`Refreshed ${composed.refreshed.length} selected component manifest${composed.refreshed.length === 1 ? '' : 's'} in genesis/stack.md.`]
        : []),
    ].join(' ') || 'Every requested stack piece is already present.',
    applied: installed.applied,
    requested,
    added: composed.added,
    refreshed: composed.refreshed,
    dependenciesAdded,
    alreadyPresent,
    components: installed.stack.components.map((component) => component.id),
    changedFiles: installed.changedFiles,
  };
}
