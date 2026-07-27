import { GenesisError } from './errors.js';
import {
  markdownSection,
  normalizedMarkdownSection,
  scanMarkdownHeadings,
} from './markdown.js';
import { parseStackCommandLines } from './stack-command.js';
import { normalizeSource, sha256 } from './utils.js';

export const STACK_PIECE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
export const STACK_PIECE_SECTIONS = Object.freeze([
  'Execution environments',
  'Environment',
  'Seeding',
  'Development',
  'Commands',
]);
export function stackPieceSectionKey(name) {
  return name === 'Execution environments'
    ? 'executionEnvironments'
    : name.toLowerCase();
}
const METADATA_SECTIONS = new Set(['Description', 'Requires', 'Conflicts']);
const ALLOWED_SECTIONS = new Set([
  ...METADATA_SECTIONS,
  ...STACK_PIECE_SECTIONS,
]);
const SECTION_ORDER = Object.freeze([
  'Description',
  'Requires',
  'Conflicts',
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
  for (const required of ['Description', 'Requires', 'Seeding', 'Development']) {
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
  for (const required of ['seeding', 'development']) {
    if (!contributions[required]) {
      pieceDiagnostic(path, `The ## ${required[0].toUpperCase()}${required.slice(1)} contribution cannot be empty.`);
    }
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

  return {
    id: parsed.id,
    description,
    source: normalized,
    sourceHash: sha256(normalized),
    origin: source,
    requires,
    conflicts,
    contributions,
    commands,
  };
}
