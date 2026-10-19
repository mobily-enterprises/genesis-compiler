import { GenesisError } from './errors.js';

export function trimStackSectionLines(lines = []) {
  const result = [...lines];
  while (result[0]?.trim() === '') result.shift();
  while (result.at(-1)?.trim() === '') result.pop();
  return result;
}

export function normalizeStackSectionName(value, {
  code = 'STACK_SECTION_INVALID',
  field = 'section',
} = {}) {
  const name = String(value ?? '').trim();
  if (!name || /[\0\r\n]/u.test(name) || /^#/u.test(name)) {
    throw new GenesisError(code, 'Stack section names must be non-empty single lines.', {
      [field]: value,
    });
  }
  return name;
}

export function opaqueStackSections(sections, knownNames) {
  return [...sections.entries()]
    .filter(([name]) => !knownNames.has(name))
    .map(([name, lines]) => ({
      name: normalizeStackSectionName(name),
      lines: trimStackSectionLines(lines),
    }));
}

function requirementClosures(components) {
  const byId = new Map(components.map((component) => [component.id, component]));
  const closures = new Map();
  const closure = (id) => {
    if (closures.has(id)) return closures.get(id);
    const required = new Set();
    closures.set(id, required);
    for (const dependency of byId.get(id)?.requires || []) {
      if (!byId.has(dependency) || dependency === id) continue;
      required.add(dependency);
      for (const transitive of closure(dependency)) required.add(transitive);
    }
    return required;
  };
  for (const { id } of components) closure(id);
  return closures;
}

function quotedProposal({ source, lines }) {
  return [`- \`${source}\` proposes:`, '', '  ~~~markdown', ...lines.map((line) => (line ? `  ${line}` : '')), '  ~~~'];
}

/** Render the actionable decision message for one unresolved section. */
export function unresolvedStackSectionMessage(name, proposals) {
  return [
    `Selected Stack components propose competing \`## ${name}\` sections and none supersedes the others: ${proposals.map(({ source }) => source).join(', ')}.`,
    `Author one complete project \`## ${name}\` section in genesis/stack.md that chooses between these proposals; Genesis never merges them or picks one.`,
    '',
    ...proposals.flatMap(quotedProposal),
  ].join('\n');
}

/**
 * Compose consumer-owned Stack sections without interpreting their contents.
 * An existing project declaration wins. Otherwise a component's proposal
 * supersedes the proposals of selected components it transitively requires;
 * exactly one remaining proposal is materialized, and several remaining
 * proposals are an unresolved project decision.
 */
export function composeStackSections(components = [], projectSections = []) {
  const projectByName = new Map(projectSections.map((section) => [section.name, section]));
  const closures = requirementClosures(components);
  const componentByName = new Map();
  for (const component of components) {
    for (const section of component.extensions || []) {
      const declarations = componentByName.get(section.name) || [];
      declarations.push({
        ...section,
        component: component.id,
        source: `component:${component.id}`,
      });
      componentByName.set(section.name, declarations);
    }
  }
  const names = [...new Set([...projectByName.keys(), ...componentByName.keys()])].sort();
  return names.map((name) => {
    const project = projectByName.get(name);
    if (project) {
      return {
        name,
        lines: [...project.lines],
        source: 'project',
        diagnostics: [],
      };
    }
    const declarations = componentByName.get(name) || [];
    const remaining = declarations.filter(({ component }) => !declarations.some((other) => (
      other.component !== component && closures.get(other.component)?.has(component)
    )));
    if (remaining.length === 1) {
      return {
        name,
        lines: [...remaining[0].lines],
        source: remaining[0].source,
        diagnostics: [],
      };
    }
    const proposals = remaining
      .map(({ source, lines }) => ({ source, lines: trimStackSectionLines(lines) }))
      .sort((left, right) => left.source.localeCompare(right.source));
    const sources = proposals.map(({ source }) => source);
    return {
      name,
      lines: [],
      source: null,
      diagnostics: [{
        code: 'STACK_SECTION_AMBIGUOUS',
        message: unresolvedStackSectionMessage(name, proposals),
        details: { name, sources, proposals },
      }],
    };
  });
}
