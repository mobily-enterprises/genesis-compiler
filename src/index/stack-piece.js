import { GenesisError } from './errors.js';
import {
  markdownSection,
  normalizedMarkdownSection,
  scanMarkdownHeadings,
} from './markdown.js';
import {
  parseStackBoundaryHarnessGuidance,
  parseStackCapabilities,
  parseStackSemanticDefaultGuidance,
} from './stack-capabilities.js';
import { assertHarnessEnvironmentAuthority } from './boundary-harness.js';
import { parseStackCommandLines } from './stack-command.js';
import { normalizeSubstrateStrategyId } from './substrate-strategies.js';
import { normalizeSource, sha256 } from './utils.js';

export const STACK_PIECE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
export const STACK_PIECE_SECTIONS = Object.freeze([
  'Capabilities',
  'Execution environments',
  'Environment',
  'Seeding',
  'Development',
  'Deslop',
  'Semantic defaults',
  'Boundary harness',
  'Commands',
]);
export function stackPieceSectionKey(name) {
  return ({
    'Boundary harness': 'boundaryHarness',
    'Execution environments': 'executionEnvironments',
    'Semantic defaults': 'semanticDefaults',
  })[name] || name.toLowerCase();
}
const METADATA_SECTIONS = new Set([
  'Description',
  'Requires',
  'Conflicts',
  'Agent skill',
  'Technology profile',
  'Substrate strategy',
]);
const ALLOWED_SECTIONS = new Set([
  ...METADATA_SECTIONS,
  ...STACK_PIECE_SECTIONS,
]);
const SECTION_ORDER = Object.freeze([
  'Description',
  'Requires',
  'Conflicts',
  'Agent skill',
  'Technology profile',
  'Substrate strategy',
  ...STACK_PIECE_SECTIONS,
]);

function pieceDiagnostic(piecePath, message, details = {}) {
  throw new GenesisError('STACK_PIECE_INVALID', message, {
    path: piecePath,
    ...details,
  });
}

export function normalizeStackPieceId(value, {
  code = 'STACK_PIECE_INVALID',
  field = 'piece',
} = {}) {
  const id = String(value ?? '').trim();
  if (!STACK_PIECE_ID_PATTERN.test(id)) {
    throw new GenesisError(
      code,
      `Stack ${field} must use lowercase letters, digits, and single hyphens.`,
      { [field]: value },
    );
  }
  return id;
}

function parsePieceReferences(lines, section, piecePath, label) {
  if (!section) return [];
  const content = lines.slice(section.start, section.end);
  const nonblank = content
    .map((line, index) => ({
      line,
      number: section.start + index + 1,
    }))
    .filter((entry) => entry.line.trim());
  if (nonblank.length === 0) {
    pieceDiagnostic(
      piecePath,
      `${label} must explicitly list piece ids or use \`- Nothing.\`.`,
      { section: label },
    );
  }
  if (
    nonblank.length === 1
    && /^- Nothing\.[ \t]*$/u.test(nonblank[0].line)
  ) {
    return [];
  }

  const ids = nonblank.map((entry) => {
    const match = entry.line.match(/^- `([a-z0-9]+(?:-[a-z0-9]+)*)`[ \t]*$/u);
    if (!match) {
      pieceDiagnostic(
        piecePath,
        `${label} entries must use \`- \\\`piece-id\\\`\` or \`- Nothing.\`.`,
        { line: entry.number, observed: entry.line },
      );
    }
    return match[1];
  });
  const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
  if (duplicate) {
    pieceDiagnostic(piecePath, `${label} contains a duplicate stack piece.`, {
      piece: duplicate,
    });
  }
  return ids;
}

function pieceSections(source, piecePath) {
  const { headings, lines } = scanMarkdownHeadings(source);
  const h1 = headings.filter((heading) => heading.level === 1);
  const h2 = headings.filter((heading) => heading.level === 2);
  if (h1.length !== 1) {
    pieceDiagnostic(piecePath, 'A stack piece must contain exactly one H1 title.');
  }
  const title = h1[0].name.match(/^Stack piece: ([a-z0-9]+(?:-[a-z0-9]+)*)$/u);
  if (!title) {
    pieceDiagnostic(
      piecePath,
      'A stack piece title must use `# Stack piece: piece-id`.',
      { line: h1[0].index + 1, observed: h1[0].name },
    );
  }
  if (h1[0].index > h2[0]?.index) {
    pieceDiagnostic(piecePath, 'The stack piece title must precede its sections.');
  }

  const unexpected = h2.filter((heading) => !ALLOWED_SECTIONS.has(heading.name));
  if (unexpected.length > 0) {
    pieceDiagnostic(piecePath, 'A stack piece contains an unsupported H2 section.', {
      line: unexpected[0].index + 1,
      section: unexpected[0].name,
      allowedSections: [...ALLOWED_SECTIONS],
    });
  }
  const duplicate = h2.find((heading, index) => (
    h2.findIndex((candidate) => candidate.name === heading.name) !== index
  ));
  if (duplicate) {
    pieceDiagnostic(piecePath, 'A stack piece may contain each H2 section only once.', {
      line: duplicate.index + 1,
      section: duplicate.name,
    });
  }
  const positions = h2.map((heading) => SECTION_ORDER.indexOf(heading.name));
  if (positions.some((position, index) => (
    index > 0 && position < positions[index - 1]
  ))) {
    pieceDiagnostic(piecePath, 'Stack piece sections are not in canonical order.', {
      observed: h2.map((heading) => heading.name),
      expected: SECTION_ORDER,
    });
  }

  const sections = new Map(h2.map((heading) => [
    heading.name,
    {
      heading,
      ...markdownSection(lines, headings, heading),
    },
  ]));
  for (const required of ['Description', 'Requires', 'Deslop']) {
    if (!sections.has(required)) {
      pieceDiagnostic(piecePath, `A stack piece requires ## ${required}.`, {
        missingSection: required,
      });
    }
  }
  return {
    headings,
    id: title[1],
    lines,
    sections,
  };
}

function parseOptionalIdentity(lines, section, piecePath, label) {
  if (!section) return null;
  const content = lines.slice(section.start, section.end)
    .map((line, index) => ({
      source: line,
      line: section.start + index + 1,
    }))
    .filter((entry) => entry.source.trim());
  const match = content.length === 1
    ? content[0].source.match(/^- `([a-z0-9]+(?:-[a-z0-9]+)*)`[ \t]*$/u)
    : null;
  if (!match) {
    pieceDiagnostic(
      piecePath,
      `The ## ${label} section must contain exactly one canonical backticked name.`,
      {
        section: label,
        ...(content[0] ? { line: content[0].line } : {}),
      },
    );
  }
  return match[1];
}

function parseOptionalSubstrateStrategy(lines, section, piecePath) {
  if (!section) return null;
  const content = lines.slice(section.start, section.end)
    .map((line, index) => ({
      source: line,
      line: section.start + index + 1,
    }))
    .filter((entry) => entry.source.trim());
  const match = content.length === 1
    ? content[0].source.match(/^- `([^`]+)`[ \t]*$/u)
    : null;
  if (!match) {
    pieceDiagnostic(
      piecePath,
      'The ## Substrate strategy section must contain exactly one canonical backticked versioned identity.',
      {
        section: 'Substrate strategy',
        ...(content[0] ? { line: content[0].line } : {}),
      },
    );
  }
  try {
    return normalizeSubstrateStrategyId(match[1]);
  } catch (error) {
    pieceDiagnostic(piecePath, error.message, {
      section: 'Substrate strategy',
      strategy: match[1],
      line: content[0].line,
    });
  }
}

function contribution(sourceLines, headings, section, piecePath) {
  if (!section) return '';
  const invalidHeading = headings.find((heading) => (
    heading.index >= section.start
    && heading.index < section.end
    && (heading.level < 3 || heading.level === 6)
  ));
  if (invalidHeading) {
    pieceDiagnostic(
      piecePath,
      'Stack piece contribution headings must be H3 through H5 so they remain valid when nested beneath a component.',
      { line: invalidHeading.index + 1, level: invalidHeading.level },
    );
  }
  return normalizedMarkdownSection(sourceLines, section);
}

export function parseStackPieceSource(value, {
  expectedId = null,
  path = '<stack-piece>',
  source = null,
} = {}) {
  const normalized = normalizeSource(value);
  const parsed = pieceSections(normalized, path);
  if (expectedId !== null && parsed.id !== normalizeStackPieceId(expectedId)) {
    pieceDiagnostic(path, 'The stack piece title does not match its catalog id.', {
      expectedId,
      actualId: parsed.id,
    });
  }

  const description = normalizedMarkdownSection(
    parsed.lines,
    parsed.sections.get('Description'),
  );
  if (
    !description
    || description.includes('\n')
    || /^[-#>*]/u.test(description)
  ) {
    pieceDiagnostic(
      path,
      'The ## Description section must contain one concise plain-text paragraph.',
    );
  }

  const requires = parsePieceReferences(
    parsed.lines,
    parsed.sections.get('Requires'),
    path,
    'Requires',
  );
  const conflicts = parsePieceReferences(
    parsed.lines,
    parsed.sections.get('Conflicts'),
    path,
    'Conflicts',
  );
  if (requires.includes(parsed.id)) {
    pieceDiagnostic(path, 'A stack piece cannot require itself.', {
      piece: parsed.id,
    });
  }

  const agentSkill = parseOptionalIdentity(
    parsed.lines,
    parsed.sections.get('Agent skill'),
    path,
    'Agent skill',
  );
  const technologyProfile = parseOptionalIdentity(
    parsed.lines,
    parsed.sections.get('Technology profile'),
    path,
    'Technology profile',
  );
  const substrateStrategy = parseOptionalSubstrateStrategy(
    parsed.lines,
    parsed.sections.get('Substrate strategy'),
    path,
  );
  if (conflicts.includes(parsed.id)) {
    pieceDiagnostic(path, 'A stack piece cannot conflict with itself.', {
      piece: parsed.id,
    });
  }
  const contradictory = requires.find((id) => conflicts.includes(id));
  if (contradictory) {
    pieceDiagnostic(path, 'A stack piece cannot both require and conflict with another piece.', {
      piece: parsed.id,
      contradictory,
    });
  }

  const contributions = Object.fromEntries(STACK_PIECE_SECTIONS.map((name) => [
    stackPieceSectionKey(name),
    contribution(
      parsed.lines,
      parsed.headings,
      parsed.sections.get(name),
      path,
    ),
  ]));
  if (!contributions.deslop) {
    pieceDiagnostic(
      path,
      'The ## Deslop section must contain package-owned guidance or `- Nothing beyond the universal policy.`.',
      { section: 'Deslop' },
    );
  }
  const commandSection = parsed.sections.get('Commands');
  const commands = commandSection
    ? parseStackCommandLines(
      parsed.lines.slice(commandSection.start, commandSection.end),
      {
        path,
        lineOffset: commandSection.start,
        requireCommands: true,
      },
    )
    : [];
  const capabilitiesSection = parsed.sections.get('Capabilities');
  const capabilities = capabilitiesSection
    ? parseStackCapabilities(
      parsed.lines.slice(
        capabilitiesSection.start,
        capabilitiesSection.end,
      ).join('\n'),
      {
        path,
        lineOffset: capabilitiesSection.start,
        requireCapabilities: true,
        source: { kind: 'component', component: parsed.id },
      },
    )
    : [];
  const semanticDefaultsSection = parsed.sections.get('Semantic defaults');
  const semanticDefaults = semanticDefaultsSection
    ? parseStackSemanticDefaultGuidance(
      parsed.lines.slice(
        semanticDefaultsSection.start,
        semanticDefaultsSection.end,
      ).join('\n'),
      {
        path,
        lineOffset: semanticDefaultsSection.start,
        entryLevel: 3,
        component: parsed.id,
        requireGuidance: true,
      },
    )
    : [];
  const boundaryHarnessSection = parsed.sections.get('Boundary harness');
  const boundaryHarness = boundaryHarnessSection
    ? parseStackBoundaryHarnessGuidance(
      parsed.lines.slice(
        boundaryHarnessSection.start,
        boundaryHarnessSection.end,
      ).join('\n'),
      {
        path,
        lineOffset: boundaryHarnessSection.start,
        entryLevel: 3,
        component: parsed.id,
        requireGuidance: true,
      },
    )
    : [];
  assertHarnessEnvironmentAuthority(boundaryHarness, contributions.environment);

  return {
    id: parsed.id,
    description,
    source: normalized,
    sourceHash: sha256(normalized),
    origin: source,
    requires,
    conflicts,
    agentSkill,
    technologyProfile,
    substrateStrategy,
    contributions,
    commands,
    capabilities,
    semanticDefaults,
    boundaryHarness,
  };
}
