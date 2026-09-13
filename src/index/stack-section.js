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

/**
 * Compose consumer-owned Stack sections without interpreting their contents.
 * An existing project declaration wins; otherwise exactly one selected
 * component may propose a section for materialization under a given name.
 */
export function composeStackSections(components = [], projectSections = []) {
  const projectByName = new Map(projectSections.map((section) => [section.name, section]));
  const componentByName = new Map();
  for (const component of components) {
    for (const section of component.extensions || []) {
      const declarations = componentByName.get(section.name) || [];
      declarations.push({
        ...section,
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
    if (declarations.length === 1) {
      return {
        name,
        lines: [...declarations[0].lines],
        source: declarations[0].source,
        diagnostics: [],
      };
    }
    const sources = declarations.map(({ source }) => source).sort();
    return {
      name,
      lines: [],
      source: null,
      diagnostics: [{
        code: 'STACK_SECTION_AMBIGUOUS',
        message: `Selected Stack components provide competing \`${name}\` sections: ${sources.join(', ')}. Add one project \`## ${name}\` section to select the exact declaration.`,
        details: { name, sources },
      }],
    };
  });
}
