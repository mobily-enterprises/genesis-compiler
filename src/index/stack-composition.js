import { GenesisError } from './errors.js';

function orderedClosure(catalog, selected, unknown, visiting, ordered) {
  for (const id of selected) {
    if (ordered.some((piece) => piece.id === id)) continue;
    const piece = catalog.get(id);
    if (!piece) {
      unknown.add(id);
      continue;
    }
    if (visiting.has(id)) {
      throw new GenesisError('STACK_DEPENDENCY_CYCLE', `Stack component dependency cycle includes ${id}.`);
    }
    visiting.add(id);
    orderedClosure(catalog, piece.requires, unknown, visiting, ordered);
    visiting.delete(id);
    ordered.push(piece);
  }
}

/** Adds dependency closure and rejects only real unknown or conflicting pieces. */
export function resolveStackPieces({ catalog, existing = [], requested = [] } = {}) {
  const unknown = new Set();
  const pieces = [];
  orderedClosure(catalog, [...new Set([...existing, ...requested])], unknown, new Set(), pieces);
  const installed = new Set(pieces.map(({ id }) => id));
  for (const piece of pieces) {
    const conflict = piece.conflicts.find((id) => installed.has(id));
    if (conflict) {
      throw new GenesisError(
        'STACK_PIECE_CONFLICT',
        `Stack components ${piece.id} and ${conflict} conflict.`,
        { component: piece.id, conflict },
      );
    }
  }
  return Object.freeze({ pieces: Object.freeze(pieces), unknown: Object.freeze([...unknown].sort()) });
}
