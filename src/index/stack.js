import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { syncProjectSkills } from './agent-skills.js';
import { GenesisError } from './errors.js';
import {
  normalizeStackPackageName,
  readStackCatalog,
} from './stack-catalog.js';
import { composeStackCityPresentation } from './stack-city-presentation.js';
import { resolveStackPieces } from './stack-composition.js';
import {
  composeStackEnvironmentDefaults,
  parseStackEnvironmentDefaultLines,
} from './stack-environment-defaults.js';
import {
  composeStackEnvironmentFiles,
  parseStackEnvironmentFileLines,
} from './stack-environment-files.js';
import {
  composeStackSections,
  opaqueStackSections,
  trimStackSectionLines,
} from './stack-section.js';
import { parseStackVerificationLines } from './stack-verification.js';
import {
  applyStackPieceCustomization,
  normalizeStackPieceId,
  parseStackPieceCustomizationSource,
  parseStackResourceLines,
} from './stack-piece.js';
import { STACK_PATH } from './paths.js';
import { sha256, stableJson, writeFileAtomic } from './utils.js';

const COMPONENT_LINE = /^- `([a-z0-9]+(?:-[a-z0-9]+)*)`$/u;
const STACK_PACKAGE_LINE = /^- `((?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)`$/u;
export const EMPTY_STACK_SOURCE = '# Stack\n\n## Components\n';
const STACK_SECTIONS = new Set([
  'Stack packages',
  'Components',
  'Resources',
  'Environment defaults',
  'Environment files',
  'Verification',
]);
const STACK_CUSTOMIZATION_ROOT = 'genesis/stack';

function parseSections(source) {
  const lines = source.replace(/\r\n?/gu, '\n').split('\n');
  if (lines.filter((line) => line.trim() === '# Stack').length !== 1) {
    throw new GenesisError('STACK_INVALID', `${STACK_PATH} needs exactly one \`# Stack\` title.`);
  }
  const sections = new Map();
  let current = null;
  for (const line of lines) {
    const heading = line.match(/^##\s+(.+?)\s*$/u);
    if (heading) {
      if (sections.has(heading[1])) {
        throw new GenesisError('STACK_INVALID', `Duplicate Stack section: ${heading[1]}.`);
      }
      current = [];
      sections.set(heading[1], current);
    } else if (current) current.push(line);
    else if (line.trim() && line.trim() !== '# Stack') {
      throw new GenesisError('STACK_INVALID', `${STACK_PATH} contains content outside a Stack section.`);
    }
  }
  if (!sections.has('Components')) {
    throw new GenesisError('STACK_INVALID', `${STACK_PATH} needs one \`## Components\` section.`);
  }
  return sections;
}

function componentIds(sections) {
  const componentLines = (sections.get('Components') || []).filter((line) => line.trim());
  const ids = componentLines.map((line) => {
    const match = line.trim().match(COMPONENT_LINE);
    if (!match) {
      throw new GenesisError(
        'STACK_INVALID',
        'Each Stack component must be exactly one bullet containing its backticked component id.',
        { path: STACK_PATH, observed: line },
      );
    }
    return normalizeStackPieceId(match[1]);
  });
  if (new Set(ids).size !== ids.length) {
    throw new GenesisError('STACK_INVALID', 'Stack contains a duplicate component id.', { path: STACK_PATH });
  }
  return ids;
}

function stackPackageNames(sections) {
  const lines = (sections.get('Stack packages') || []).filter((line) => line.trim());
  const names = lines.map((line) => {
    const match = line.trim().match(STACK_PACKAGE_LINE);
    if (!match) {
      throw new GenesisError(
        'STACK_INVALID',
        'Each Stack package must be exactly one bullet containing its backticked npm package name.',
        { path: STACK_PATH, observed: line },
      );
    }
    return normalizeStackPackageName(match[1]);
  });
  if (new Set(names).size !== names.length) {
    throw new GenesisError('STACK_INVALID', 'Stack contains a duplicate Stack package.', {
      path: STACK_PATH,
    });
  }
  return names;
}

function knownPieces(resolution) {
  if (resolution.unknown.length > 0) {
    throw new GenesisError(
      'STACK_PIECE_UNKNOWN',
      `No installed Stack piece exists for ${resolution.unknown.join(', ')}.`,
      { components: resolution.unknown },
    );
  }
  return resolution.pieces;
}

function renderStack({
  componentIds: componentIdsValue,
  environmentDefaultLines = null,
  environmentFileLines = null,
  resourceLines = null,
  extensionSections = [],
  stackPackages = [],
  verificationLines = [],
}) {
  return [
    '# Stack',
    ...(stackPackages.length > 0
      ? ['', '## Stack packages', ...stackPackages.map((name) => `- \`${name}\``)]
      : []),
    '',
    '## Components',
    ...componentIdsValue.map((id) => `- \`${id}\``),
    ...(resourceLines === null
      ? []
      : ['', '## Resources', '', ...trimStackSectionLines(resourceLines)]),
    ...(environmentDefaultLines === null
      ? []
      : ['', '## Environment defaults', '', ...trimStackSectionLines(environmentDefaultLines)]),
    ...(environmentFileLines === null
      ? []
      : ['', '## Environment files', '', ...trimStackSectionLines(environmentFileLines)]),
    ...(verificationLines.length > 0 ? ['', '## Verification', ...verificationLines] : []),
    ...extensionSections.flatMap(({ name, lines }) => (
      ['', `## ${name}`, '', ...trimStackSectionLines(lines)]
    )),
    '',
  ].join('\n');
}

export async function addStackPieces({ pieces, projectRoot, stackPackages = [] }) {
  if (!Array.isArray(pieces) || pieces.length === 0) {
    throw new GenesisError('STACK_PIECE_REQUIRED', 'genesis stack add requires at least one component.');
  }
  const requested = [...new Set(pieces.map((piece) => normalizeStackPieceId(
    piece,
    { code: 'STACK_PIECE_UNKNOWN' },
  )))];
  const location = path.join(projectRoot, STACK_PATH);
  let source;
  try {
    source = await readFile(location, 'utf8');
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
    source = EMPTY_STACK_SOURCE;
  }
  const sections = parseSections(source);
  const existing = componentIds(sections);
  const declaredPackages = stackPackageNames(sections);
  const availablePackages = [...new Set([
    ...declaredPackages,
    ...stackPackages.map(normalizeStackPackageName),
  ])].sort();
  const catalog = await readStackCatalog({ projectRoot, stackPackages: availablePackages });
  const selectedPieces = await Promise.all(
    knownPieces(resolveStackPieces({ catalog, existing, requested }))
      .map((piece) => customizePiece(projectRoot, piece)),
  );
  const selected = selectedPieces.map(({ id }) => id);
  const selectedPackages = [...new Set([
    ...declaredPackages,
    ...selectedPieces.map(({ stackPackage }) => stackPackage).filter(Boolean),
  ])].sort();
  const verificationLines = parseStackVerificationLines(
    sections.get('Verification') || [],
    { path: STACK_PATH },
  )
    .map(({ label, argv }) => `- Verify \`${label}\`: ${argv.map((value) => `\`${value}\``).join(' ')}`);
  const resourceLines = sections.has('Resources') ? sections.get('Resources') : null;
  parseStackResourceLines(resourceLines === null ? undefined : resourceLines, { path: STACK_PATH });
  const environmentDefaultLines = sections.has('Environment defaults')
    ? sections.get('Environment defaults')
    : null;
  parseStackEnvironmentDefaultLines(
    environmentDefaultLines === null ? undefined : environmentDefaultLines,
    { path: STACK_PATH },
  );
  const environmentFileLines = sections.has('Environment files')
    ? sections.get('Environment files')
    : null;
  parseStackEnvironmentFileLines(
    environmentFileLines === null ? undefined : environmentFileLines,
    { path: STACK_PATH },
  );
  const extensionSections = opaqueStackSections(sections, STACK_SECTIONS);
  const rendered = renderStack({
    componentIds: selected,
    environmentDefaultLines,
    environmentFileLines,
    resourceLines,
    extensionSections,
    stackPackages: selectedPackages,
    verificationLines,
  });
  const stackChanged = rendered !== source;
  if (stackChanged) await writeFileAtomic(location, rendered);
  const skills = await syncProjectSkills({
    projectRoot,
    stack: await readStack(projectRoot, { stackPackages: availablePackages }),
  });
  const changedFiles = [
    ...(stackChanged ? [STACK_PATH] : []),
    ...skills.changedFiles,
  ].sort();
  return {
    status: changedFiles.length > 0 ? 'updated' : 'unchanged',
    summary: stackChanged
      ? `Selected Stack components: ${selected.join(', ')}.`
      : 'Every requested Stack component and Agent Skill is already selected.',
    components: selected,
    changedFiles,
    diagnostics: skills.diagnostics,
  };
}

function distinctVerificationCommands(commands) {
  const seen = new Set();
  return commands.filter((command) => {
    const key = JSON.stringify([command.label, command.argv]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function resourceDeclarations(components) {
  return components.flatMap((piece) => piece.resources.map((resource) => ({
    component: piece.id,
    resource,
  })));
}

function composedProse(components, field) {
  return components
    .map((piece) => piece[field] || '')
    .filter(Boolean)
    .join('\n\n');
}

async function customizePiece(projectRoot, piece) {
  const relative = `${STACK_CUSTOMIZATION_ROOT}/${piece.id}.md`;
  let source;
  try {
    source = await readFile(path.join(projectRoot, relative), 'utf8');
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return piece;
    throw error;
  }
  return applyStackPieceCustomization(piece, parseStackPieceCustomizationSource(source, {
    expectedId: piece.id,
    path: relative,
  }));
}

export async function readStack(projectRoot, { stackPackages = [] } = {}) {
  const location = path.join(projectRoot, STACK_PATH);
  let source;
  try {
    source = await readFile(location, 'utf8');
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) {
      throw new GenesisError(
        'STACK_REQUIRED',
        `Genesis requires ${STACK_PATH}. Run genesis init first.`,
      );
    }
    throw error;
  }
  const sections = parseSections(source);
  const declaredPackages = stackPackageNames(sections);
  const availablePackages = [...new Set([
    ...declaredPackages,
    ...stackPackages.map(normalizeStackPackageName),
  ])].sort();
  const catalog = await readStackCatalog({ projectRoot, stackPackages: availablePackages });
  const components = await Promise.all(knownPieces(resolveStackPieces({
    catalog,
    requested: componentIds(sections),
  })).map((piece) => customizePiece(projectRoot, piece)));
  const projectVerificationCommands = parseStackVerificationLines(
    sections.get('Verification') || [],
    { path: STACK_PATH },
  ).map(({ line: _line, ...command }) => command);
  const componentVerificationCommands = components.flatMap((piece) => piece.verificationCommands);
  const verificationCommands = distinctVerificationCommands(
    projectVerificationCommands.length > 0
      ? projectVerificationCommands
      : componentVerificationCommands,
  );
  const cityPresentation = composeStackCityPresentation(components);
  const projectResources = sections.has('Resources')
    ? parseStackResourceLines(sections.get('Resources'), { path: STACK_PATH })
    : null;
  const resources = projectResources === null
    ? resourceDeclarations(components)
    : projectResources.map((resource) => ({ component: 'project', resource }));
  const projectEnvironmentDefaults = parseStackEnvironmentDefaultLines(
    sections.has('Environment defaults') ? sections.get('Environment defaults') : undefined,
    { path: STACK_PATH },
  );
  const environmentDefaults = sections.has('Environment defaults')
    ? projectEnvironmentDefaults.map((entry) => ({ ...entry, sources: ['project'] }))
    : composeStackEnvironmentDefaults(components);
  const projectEnvironmentFiles = parseStackEnvironmentFileLines(
    sections.has('Environment files') ? sections.get('Environment files') : undefined,
    { path: STACK_PATH },
  );
  const environmentFiles = composeStackEnvironmentFiles(components, projectEnvironmentFiles);
  const extensions = composeStackSections(
    components,
    opaqueStackSections(sections, STACK_SECTIONS),
  );
  return {
    path: STACK_PATH,
    identityHash: sha256(stableJson({
      stackPackages: declaredPackages,
      components: components.map(({ id }) => id),
      cityExclusions: cityPresentation.exclusions,
      cityRegions: cityPresentation.regions,
      verificationCommands: verificationCommands.map(({ label, argv }) => ({ label, argv })),
      environmentDefaults,
      environmentFiles,
      extensions,
      resources,
    })),
    components,
    stackPackages: declaredPackages,
    cityExclusions: cityPresentation.exclusions,
    cityRegions: cityPresentation.regions,
    verificationCommands,
    environmentDefaults,
    environmentFiles,
    extensions,
    resources,
    guidance: composedProse(components, 'guidance'),
    adoption: composedProse(components, 'adoption'),
    postChange: composedProse(components, 'postChange'),
    deslop: composedProse(components, 'deslop'),
  };
}

export function stackPromptContext(stack) {
  return {
    stackPackages: stack.stackPackages,
    components: stack.components.map((piece) => ({
      id: piece.id,
      description: piece.description,
      ...(piece.guidance ? { guidance: piece.guidance } : {}),
      ...(piece.adoption ? { adoption: piece.adoption } : {}),
      requires: piece.requires,
    })),
    cityExclusions: stack.cityExclusions,
    cityRegions: stack.cityRegions,
    verificationCommands: stack.verificationCommands.map(({ label, argv }) => ({ label, argv })),
    environmentDefaults: stack.environmentDefaults,
    resources: stack.resources,
    environmentFiles: stack.environmentFiles,
    extensions: stack.extensions.map(({ name, source, lines, diagnostics }) => ({
      name,
      source,
      content: lines.join('\n'),
      diagnostics,
    })),
  };
}
