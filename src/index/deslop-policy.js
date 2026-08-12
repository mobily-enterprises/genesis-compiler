import { deepFreeze, sha256 } from './utils.js';

export const UNIVERSAL_DESLOP_POLICY_ID = 'genesis-deslop@1';

export const UNIVERSAL_DESLOP_POLICY = `# Genesis Deslop policy

Improve the implementation without changing its accepted product meaning,
public behavior, or architectural boundaries.

- Consolidate genuinely repeated logic and small helpers when one clear owner
  can express the behavior directly.
- Remove unnecessary wrappers, indirection, dead code, contradictory code, and
  speculative abstractions.
- Prefer readable modules with one coherent responsibility and explicit data
  flow over hidden coupling or duplicated state.
- Use the selected technology's established facilities and conventions instead
  of reimplementing framework or runtime plumbing.
- Keep naming, validation, error handling, resource ownership, and lifecycle
  handling consistent within the affected implementation.
- Preserve every accepted Program Provide, Uses edge, type, public surface,
  observable effect, meaningful failure, and semantic default.
- Do not edit protected substrate, generated projections, lock state, tests,
  Blueprint, Program, or Stack authority.
- Do not introduce formatting-only churn, unrelated cleanup, a broader public
  API, or abstractions for hypothetical future requirements.
- Every implementation edit must address a concrete observed quality problem.
- Leave sound code unchanged.`;

export const UNIVERSAL_DESLOP_AUTHORITY = deepFreeze({
  id: UNIVERSAL_DESLOP_POLICY_ID,
  contentHash: sha256(UNIVERSAL_DESLOP_POLICY),
  content: UNIVERSAL_DESLOP_POLICY,
});

function componentAuthority(component, content) {
  return {
    component,
    contentHash: sha256(content),
    content,
  };
}

/**
 * Returns the immutable universal policy plus only the package-owned guidance
 * belonging to components selected for one execution environment.
 */
export function applicableDeslopAuthority(stack, componentIds) {
  const selected = componentIds instanceof Set
    ? componentIds
    : new Set(componentIds || []);
  const blocks = stack?.componentBlocks?.deslop || new Map();
  const components = (stack?.components || [])
    .filter(({ id }) => selected.has(id))
    .map(({ id }) => [id, blocks.get(id)?.content || ''])
    .filter(([, content]) => content)
    .map(([id, content]) => componentAuthority(id, content));
  return deepFreeze({
    schemaVersion: 1,
    universal: { ...UNIVERSAL_DESLOP_AUTHORITY },
    components,
  });
}

export function projectedDeslopAuthority(authority) {
  return deepFreeze({
    schemaVersion: authority.schemaVersion,
    universal: {
      id: authority.universal.id,
      contentHash: authority.universal.contentHash,
    },
    components: authority.components.map(({ component, contentHash }) => ({
      component,
      contentHash,
    })),
  });
}

function stackComponents(stack) {
  return stack?.projection?.components || stack?.components || [];
}

function stackSubstrate(stack) {
  return stack?.projection?.substrate || stack?.substrate || null;
}

/** Returns the substrate owner's exact dependency closure in stable order. */
export function substrateComponentIds(stack) {
  const components = stackComponents(stack);
  const selection = stackSubstrate(stack);
  if (!selection?.component) return [];
  const byId = new Map(components.map((component) => [component.id, component]));
  const selected = new Set();
  const visit = (id) => {
    if (selected.has(id)) return;
    const component = byId.get(id);
    if (!component) return;
    selected.add(id);
    for (const dependency of component.requires || []) visit(dependency);
  };
  visit(selection.component);
  return [...selected].sort();
}

/** Selects Deslop authority only for the Stack component that owns substrate and its requirements. */
export function substrateDeslopAuthority(stack) {
  const ids = substrateComponentIds(stack);
  return applicableDeslopAuthority(stack, ids.length > 0 ? ids : []);
}
