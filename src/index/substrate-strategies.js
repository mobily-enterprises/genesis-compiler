import { GenesisError } from './errors.js';
import { createJskitSubstrateStrategy } from './jskit-substrate.js';

export const SUBSTRATE_STRATEGY_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*@[1-9][0-9]*$/u;

export function normalizeSubstrateStrategyId(value, {
  code = 'SUBSTRATE_STRATEGY_INVALID',
} = {}) {
  if (typeof value !== 'string' || !SUBSTRATE_STRATEGY_ID_PATTERN.test(value)) {
    throw new GenesisError(
      code,
      'A substrate strategy must use one canonical versioned identity such as `jskit-project-substrate@1`.',
      { strategy: value },
    );
  }
  return value;
}

function normalizedStrategy(value) {
  if (
    !value
    || typeof value !== 'object'
    || Array.isArray(value)
    || typeof value.inspect !== 'function'
    || typeof value.validateTransition !== 'function'
  ) {
    throw new GenesisError(
      'SUBSTRATE_STRATEGY_INVALID',
      'A substrate strategy requires an id, inspect(), and validateTransition().',
    );
  }
  const editableSharedKinds = value.editableSharedKinds ?? [];
  if (
    !Array.isArray(editableSharedKinds)
    || editableSharedKinds.some((kind) => kind !== 'container')
    || new Set(editableSharedKinds).size !== editableSharedKinds.length
  ) {
    throw new GenesisError(
      'SUBSTRATE_STRATEGY_INVALID',
      'A substrate strategy may explicitly expose only the container kind as editable shared source.',
    );
  }
  return Object.freeze({
    id: normalizeSubstrateStrategyId(value.id),
    editableSharedKinds: Object.freeze([...editableSharedKinds].sort()),
    inspect: value.inspect,
    validateTransition: value.validateTransition,
  });
}

export function createSubstrateStrategyRegistry(strategies = []) {
  if (!Array.isArray(strategies)) {
    throw new GenesisError(
      'SUBSTRATE_STRATEGY_INVALID',
      'The substrate strategy registry must be constructed from a list.',
    );
  }
  const entries = new Map();
  for (const candidate of strategies) {
    const strategy = normalizedStrategy(candidate);
    if (entries.has(strategy.id)) {
      throw new GenesisError(
        'SUBSTRATE_STRATEGY_INVALID',
        `The substrate strategy registry repeats ${strategy.id}.`,
        { strategy: strategy.id },
      );
    }
    entries.set(strategy.id, strategy);
  }
  return Object.freeze({
    ids: Object.freeze([...entries.keys()].sort()),
    resolve(id) {
      const strategyId = normalizeSubstrateStrategyId(id);
      const strategy = entries.get(strategyId);
      if (!strategy) {
        throw new GenesisError(
          'SUBSTRATE_STRATEGY_UNAVAILABLE',
          `The selected stack substrate strategy ${strategyId} is unavailable.`,
          { strategy: strategyId },
        );
      }
      return strategy;
    },
  });
}

export const EMPTY_SUBSTRATE_STRATEGY_REGISTRY = createSubstrateStrategyRegistry();
export const BUILTIN_SUBSTRATE_STRATEGY_REGISTRY = createSubstrateStrategyRegistry([
  createJskitSubstrateStrategy(),
]);

export function substrateStrategyRegistry(value = null) {
  if (value === null || value === undefined) return BUILTIN_SUBSTRATE_STRATEGY_REGISTRY;
  if (Array.isArray(value)) return createSubstrateStrategyRegistry(value);
  if (
    typeof value === 'object'
    && value !== null
    && typeof value.resolve === 'function'
    && Array.isArray(value.ids)
  ) return value;
  throw new GenesisError(
    'SUBSTRATE_STRATEGY_INVALID',
    'substrateStrategies must be a strategy list or a substrate strategy registry.',
  );
}
