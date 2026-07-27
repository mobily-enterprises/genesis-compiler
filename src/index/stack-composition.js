import { GenesisError } from './errors.js';
import {
  markdownSection,
  normalizedMarkdownSection,
  scanMarkdownHeadings,
} from './markdown.js';
import {
  normalizeStackPieceId,
  STACK_PIECE_SECTIONS,
  stackPieceSectionKey,
} from './stack-piece.js';
import { normalizeSource } from './utils.js';

export const COMPOSED_STACK_SECTIONS = Object.freeze([
  'Components',
  'Provided',
  ...STACK_PIECE_SECTIONS,
  'Context',
]);
const REQUIRED_COMPOSED_SECTIONS = Object.freeze([
  'Components',
  'Provided',
  'Environment',
  'Seeding',
  'Development',
  'Commands',
]);
const CONTRIBUTION_SECTION_NAMES = Object.freeze([
  ...STACK_PIECE_SECTIONS,
  'Context',
]);
const CONTRIBUTION_KEYS = Object.freeze(
  CONTRIBUTION_SECTION_NAMES.map((name) => (
    name === 'Execution environments' ? 'executionEnvironments' : name.toLowerCase()
  )),
);
function contributionName(key) {
  return key === 'executionEnvironments'
    ? 'Execution environments'
    : `${key[0].toUpperCase()}${key.slice(1)}`;
}
function compositionDiagnostic(message, details = {}) {
  throw new GenesisError('STACK_COMPOSITION_INVALID', message, {
    path: 'genesis/stack.md',
    ...details,
  });
}

function parseIdList(value, field, line) {
  if (!value) return [];
  const ids = value.split(', ').map((entry) => {
    const match = entry.match(/^`([a-z0-9]+(?:-[a-z0-9]+)*)`$/u);
    if (!match) {
      compositionDiagnostic(
        `Component ${field} must be a comma-separated list of backticked piece ids.`,
        { line, observed: value },
      );
    }
    return match[1];
  });
  const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
  if (duplicate) {
    compositionDiagnostic(`Component ${field} contains duplicate ${duplicate}.`, {
      line,
      component: duplicate,
    });
  }
  return ids;
}

function parseComponentLine(source, line) {
  const match = source.match(
    /^- `([a-z0-9]+(?:-[a-z0-9]+)*)` from `([^`\s]+)` at `(sha256:[0-9a-f]{64})`((?:; (?:requires|conflicts) .+)*)$/u,
  );
  if (!match) {
    compositionDiagnostic(
      'Every Components entry must identify its id, source, seed hash, and optional requires/conflicts lists.',
      { line, observed: source },
    );
  }
  const clauses = {};
  if (match[4]) {
    for (const clause of match[4].slice(2).split('; ')) {
      const parsed = clause.match(/^(requires|conflicts) (.+)$/u);
      if (!parsed || Object.hasOwn(clauses, parsed[1])) {
        compositionDiagnostic('A Components entry has malformed or duplicate clauses.', {
          line,
          observed: source,
        });
      }
      clauses[parsed[1]] = parsed[2];
    }
  }
  return {
    id: match[1],
    source: match[2],
    seedHash: match[3],
    requires: parseIdList(clauses.requires, 'requires', line),
    conflicts: parseIdList(clauses.conflicts, 'conflicts', line),
    line,
  };
}

function parseComponents(lines, section) {
  const entries = lines.slice(section.start, section.end)
    .map((line, index) => ({
      source: line,
      line: section.start + index + 1,
    }))
    .filter((entry) => entry.source.trim())
    .map((entry) => parseComponentLine(entry.source, entry.line));
  const duplicate = entries.find((entry, index) => (
    entries.findIndex((candidate) => candidate.id === entry.id) !== index
  ));
  if (duplicate) {
    compositionDiagnostic('The Components ledger contains a duplicate piece.', {
      line: duplicate.line,
      component: duplicate.id,
    });
  }
  const ids = new Set(entries.map((entry) => entry.id));
  for (const entry of entries) {
    if (entry.requires.includes(entry.id) || entry.conflicts.includes(entry.id)) {
      compositionDiagnostic('A component cannot require or conflict with itself.', {
        line: entry.line,
        component: entry.id,
      });
    }
    const missing = entry.requires.filter((id) => !ids.has(id));
    if (missing.length > 0) {
      compositionDiagnostic('A component dependency is absent from the ledger.', {
        line: entry.line,
        component: entry.id,
        missing,
      });
    }
    const contradiction = entry.requires.find((id) => entry.conflicts.includes(id));
    if (contradiction) {
      compositionDiagnostic('A component both requires and conflicts with another component.', {
        line: entry.line,
        component: entry.id,
        contradictory: contradiction,
      });
    }
    const installedConflict = entry.conflicts.find((id) => ids.has(id));
    if (installedConflict) {
      compositionDiagnostic('The Components ledger contains an installed conflict.', {
        line: entry.line,
        component: entry.id,
        conflictsWith: installedConflict,
      });
    }
  }
  const ordered = topologicalComponentOrder(entries);
  if (entries.some((entry, index) => entry.id !== ordered[index].id)) {
    compositionDiagnostic('Components are not in canonical dependency order.', {
      observed: entries.map((entry) => entry.id),
      expected: ordered.map((entry) => entry.id),
    });
  }
  return ordered;
}

function contributionBlocks(lines, headings, section, components) {
  const inside = headings.filter((heading) => (
    heading.level === 3
    && heading.index >= section.start
    && heading.index < section.end
  ));
  const loose = lines.slice(section.start, inside[0]?.index ?? section.end)
    .some((line) => line.trim());
  if (loose) {
    compositionDiagnostic(
      `${section.heading.name} content must be nested beneath a component or Project heading.`,
      { line: section.start + 1 },
    );
  }
  const blocks = new Map();
  const known = new Set(components.map((component) => component.id));
  for (const heading of inside) {
    const idMatch = heading.name.match(/^`([a-z0-9]+(?:-[a-z0-9]+)*)`$/u);
    const key = heading.name === 'Project' ? 'project' : idMatch?.[1];
    if (!key) {
      compositionDiagnostic(
        `${section.heading.name} contribution headings must be \`### \\\`piece-id\\\`\` or \`### Project\`.`,
        { line: heading.index + 1, observed: heading.name },
      );
    }
    if (key !== 'project' && !known.has(key)) {
      compositionDiagnostic('A contribution names a component absent from the ledger.', {
        line: heading.index + 1,
        component: key,
        section: section.heading.name,
      });
    }
    if (blocks.has(key)) {
      compositionDiagnostic('A component may contribute only once to each stack section.', {
        line: heading.index + 1,
        component: key,
        section: section.heading.name,
      });
    }
    const range = markdownSection(lines, headings, heading);
    blocks.set(key, {
      content: normalizedMarkdownSection(lines, range),
      line: heading.index + 1,
    });
  }
  return blocks;
}

export function topologicalComponentOrder(entries) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const temporary = new Set();
  const permanent = new Set();
  const output = [];

  function visit(id, trail = []) {
    if (permanent.has(id)) return;
    if (temporary.has(id)) {
      const start = trail.indexOf(id);
      compositionDiagnostic('Stack component dependencies contain a cycle.', {
        cycle: [...trail.slice(start), id],
      });
    }
    const entry = byId.get(id);
    if (!entry) {
      compositionDiagnostic('A stack component dependency is unavailable.', {
        component: id,
      });
    }
    temporary.add(id);
    for (const dependency of [...entry.requires].sort()) {
      visit(dependency, [...trail, id]);
    }
    temporary.delete(id);
    permanent.add(id);
    output.push(entry);
  }

  for (const id of [...byId.keys()].sort()) visit(id);
  return output;
}

export function parseComposedStackSource(value) {
  const source = normalizeSource(value);
  const { headings, lines } = scanMarkdownHeadings(source);
  const h1 = headings.filter((heading) => heading.level === 1);
  const h2 = headings.filter((heading) => heading.level === 2);
  if (!h2.some((heading) => heading.name === 'Components')) return null;
  if (
    h1.length !== 1
    || h1[0].name !== 'Stack'
    || h1[0].index > h2[0].index
  ) {
    compositionDiagnostic(
      'A composed stack must contain exactly one `# Stack` title before its peer sections.',
      {
        titles: h1.map((heading) => ({
          line: heading.index + 1,
          name: heading.name,
        })),
      },
    );
  }

  const unexpected = h2.find((heading) => (
    !COMPOSED_STACK_SECTIONS.includes(heading.name)
  ));
  if (unexpected) {
    compositionDiagnostic('A composed stack contains an unsupported peer section.', {
      line: unexpected.index + 1,
      section: unexpected.name,
      allowedSections: COMPOSED_STACK_SECTIONS,
    });
  }
  const duplicate = h2.find((heading, index) => (
    h2.findIndex((candidate) => candidate.name === heading.name) !== index
  ));
  if (duplicate) {
    compositionDiagnostic('A composed stack may contain each peer section only once.', {
      line: duplicate.index + 1,
      section: duplicate.name,
    });
  }
  const positions = new Map(h2.map((heading) => [heading.name, heading]));
  const missing = REQUIRED_COMPOSED_SECTIONS.filter((name) => !positions.has(name));
  if (missing.length > 0) {
    compositionDiagnostic('A composed stack is missing required peer sections.', {
      missing,
    });
  }
  const observedOrder = h2.map((heading) => COMPOSED_STACK_SECTIONS.indexOf(heading.name));
  if (observedOrder.some((position, index) => (
    index > 0 && position < observedOrder[index - 1]
  ))) {
    compositionDiagnostic('Composed stack peer sections are not in canonical order.', {
      observed: h2.map((heading) => heading.name),
      expected: COMPOSED_STACK_SECTIONS,
    });
  }

  const sections = new Map(h2.map((heading) => [
    heading.name,
    {
      heading,
      ...markdownSection(lines, headings, heading),
    },
  ]));
  const components = parseComponents(lines, sections.get('Components'));
  const provided = normalizedMarkdownSection(lines, sections.get('Provided'));
  if (!provided) {
    compositionDiagnostic('A composed stack must retain user intent under ## Provided.');
  }

  const blocks = Object.fromEntries(CONTRIBUTION_KEYS.map((key) => {
    const name = contributionName(key);
    const section = sections.get(name);
    return [
      key,
      section ? contributionBlocks(lines, headings, section, components) : new Map(),
    ];
  }));
  for (const component of components) {
    const missingContributions = ['seeding', 'development'].filter((key) => (
      !blocks[key].get(component.id)?.content
    ));
    if (missingContributions.length > 0) {
      compositionDiagnostic(
        'Every installed component must retain non-empty Seeding and Development blocks.',
        {
          component: component.id,
          missingSections: missingContributions,
        },
      );
    }
  }
  return {
    source,
    provided,
    components,
    blocks,
    sections,
  };
}

function renderIds(ids) {
  return ids.map((id) => `\`${id}\``).join(', ');
}

function renderComponent(component) {
  const clauses = [];
  if (component.requires.length > 0) {
    clauses.push(`requires ${renderIds(component.requires)}`);
  }
  if (component.conflicts.length > 0) {
    clauses.push(`conflicts ${renderIds(component.conflicts)}`);
  }
  return `- \`${component.id}\` from \`${component.source}\` at \`${component.seedHash}\`${
    clauses.length > 0 ? `; ${clauses.join('; ')}` : ''
  }`;
}

function nestContribution(content) {
  if (!content) return '';
  const { headings, lines } = scanMarkdownHeadings(content);
  const headingLines = new Set(headings.map((heading) => heading.index));
  return lines.map((line, index) => (
    headingLines.has(index) ? `#${line}` : line
  )).join('\n').trim();
}

function renderContributionSection(name, blocks, components) {
  const output = [`## ${name}`];
  for (const component of components) {
    const block = blocks.get(component.id);
    if (!block?.content) continue;
    output.push(`### \`${component.id}\``, block.content);
  }
  const project = blocks.get('project');
  if (project?.content) output.push('### Project', project.content);
  return output.join('\n\n');
}

export function renderComposedStack({
  provided,
  components,
  blocks,
}) {
  const ordered = topologicalComponentOrder(components);
  const sections = [
    '# Stack',
    ['## Components', ...ordered.map(renderComponent)].join('\n\n'),
    `## Provided\n\n${provided.trim()}`,
  ];
  for (const name of STACK_PIECE_SECTIONS) {
    sections.push(renderContributionSection(
      name,
      blocks[stackPieceSectionKey(name)] || new Map(),
      ordered,
    ));
  }
  const context = blocks.context || new Map();
  if ([...context.values()].some((block) => block.content)) {
    sections.push(renderContributionSection('Context', context, ordered));
  }
  return normalizeSource(`${sections.join('\n\n')}\n`);
}

function canonicalCommand(command) {
  const kind = `${command.kind[0].toUpperCase()}${command.kind.slice(1)}`;
  return `- ${kind} \`${command.label}\`: ${command.argv.map((value) => `\`${value}\``).join(' ')}`;
}

function legacyDevelopment(stack) {
  if (!stack.decided) return '';
  const lines = stack.source.split('\n');
  const { headings } = scanMarkdownHeadings(stack.source);
  const decided = headings.find((heading) => (
    heading.level === 2 && heading.name === 'Decided'
  ));
  if (!decided) return stack.decided;
  const decidedRange = markdownSection(lines, headings, decided);
  const excluded = headings
    .filter((heading) => (
      heading.level === 3
      && heading.index >= decidedRange.start
      && heading.index < decidedRange.end
      && ['Commands', 'Context'].includes(heading.name)
    ))
    .map((heading) => markdownSection(lines, headings, heading));
  const retained = lines.slice(decidedRange.start, decidedRange.end)
    .filter((line, index) => {
      const absolute = decidedRange.start + index;
      return !excluded.some((section) => (
        absolute >= section.start - 1 && absolute < section.end
      ));
    })
    .join('\n')
    .trim();
  return nestContribution(retained);
}

export function compositionFromStack(stack) {
  if (stack.format === 'composed') {
    return {
      provided: stack.provided,
      components: stack.components.map((component) => ({ ...component })),
      blocks: Object.fromEntries(CONTRIBUTION_KEYS.map((key) => [
        key,
        new Map([...stack.componentBlocks[key]].map(([id, block]) => [
          id,
          { ...block },
        ])),
      ])),
    };
  }

  const blocks = Object.fromEntries(CONTRIBUTION_KEYS.map((key) => [key, new Map()]));
  if (stack.environment) {
    blocks.environment.set('project', {
      content: nestContribution(stack.environment),
    });
  }
  const development = legacyDevelopment(stack);
  if (development) {
    blocks.development.set('project', { content: development });
  }
  if (stack.commands.length > 0) {
    blocks.commands.set('project', {
      content: stack.commands.map(canonicalCommand).join('\n'),
    });
  }
  if (stack.contextReferences.length > 0) {
    blocks.context.set('project', {
      content: stack.contextReferences
        .map((reference) => `- [${reference.label}](project:${reference.path})`)
        .join('\n'),
    });
  }
  return {
    provided: stack.provided,
    components: [],
    blocks,
  };
}

export function addPiecesToComposition(stack, pieces) {
  const composition = compositionFromStack(stack);
  const existing = new Map(composition.components.map((component) => [
    component.id,
    component,
  ]));
  const added = [];
  for (const piece of pieces) {
    if (existing.has(piece.id)) continue;
    const component = {
      id: piece.id,
      source: piece.origin || `local:${piece.id}`,
      seedHash: piece.sourceHash,
      requires: [...piece.requires],
      conflicts: [...piece.conflicts],
    };
    composition.components.push(component);
    existing.set(component.id, component);
    added.push(piece.id);
    for (const key of STACK_PIECE_SECTIONS.map(stackPieceSectionKey)) {
      const content = piece.contributions[key];
      if (!content) continue;
      composition.blocks[key].set(piece.id, {
        content: nestContribution(content),
      });
    }
  }
  return {
    ...composition,
    added,
    source: renderComposedStack(composition),
  };
}

export function resolveStackPieces({
  catalog,
  existing = [],
  requested,
}) {
  const present = new Map(existing.map((component) => [component.id, component]));
  const selected = new Map();
  const unknown = new Set();
  const temporary = new Set();
  const trail = [];

  function select(idValue) {
    const id = normalizeStackPieceId(idValue, {
      code: 'STACK_PIECE_UNKNOWN',
    });
    if (present.has(id) || selected.has(id)) return;
    const piece = catalog.get(id);
    if (!piece) {
      unknown.add(id);
      return;
    }
    if (temporary.has(id)) {
      const start = trail.indexOf(id);
      throw new GenesisError(
        'STACK_PIECE_DEPENDENCY_CYCLE',
        'Stack piece dependencies contain a cycle.',
        { cycle: [...trail.slice(start), id] },
      );
    }
    temporary.add(id);
    trail.push(id);
    for (const dependency of piece.requires) select(dependency);
    trail.pop();
    temporary.delete(id);
    selected.set(id, piece);
  }

  for (const id of requested) select(id);
  if (unknown.size > 0) {
    return {
      pieces: [...selected.values()],
      unknown: [...unknown].sort(),
    };
  }
  const combined = [
    ...present.values(),
    ...[...selected.values()].map((piece) => ({
      id: piece.id,
      requires: piece.requires,
      conflicts: piece.conflicts,
    })),
  ];
  const ids = new Set(combined.map((entry) => entry.id));
  const conflicts = combined.flatMap((entry) => (
    entry.conflicts
      .filter((id) => ids.has(id))
      .map((id) => [entry.id, id].sort())
  ));
  const uniqueConflicts = [...new Map(conflicts.map((pair) => [pair.join('\0'), pair])).values()];
  if (uniqueConflicts.length > 0) {
    throw new GenesisError(
      'STACK_PIECE_CONFLICT',
      'The selected stack pieces contain explicit conflicts.',
      { conflicts: uniqueConflicts },
    );
  }
  const ordered = topologicalComponentOrder(combined);
  return {
    pieces: ordered
      .map((entry) => selected.get(entry.id))
      .filter(Boolean),
    unknown: [],
  };
}
