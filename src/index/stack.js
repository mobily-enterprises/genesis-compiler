import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { syncProjectSkills } from './agent-skills.js';
import { GenesisError } from './errors.js';
import {
  normalizeStackPackageName,
  readStackCatalog,
} from './stack-catalog.js';
import {
  composeStackCityPresentation,
  parseProjectCityExclusionLines,
} from './stack-city-presentation.js';
import { parseUiDiscovery } from './stack-ui-discovery.js';
import { parsePackageDiscovery } from './stack-package-discovery.js';
import { resolveStackPieces } from './stack-composition.js';
import {
  parseStackEnvironmentDefaultLines,
} from './stack-environment-defaults.js';
import {
  parseStackEnvironmentFileLines,
} from './stack-environment-files.js';
import {
  opaqueStackSections,
  trimStackSectionLines,
} from './stack-section.js';
import {
  materializeStackProjectContracts,
  renderStackPreparationPrompt,
  pendingStackDecisionDiagnostics,
  pendingStackSectionsDiagnostic,
  projectOwnedStackContracts,
  unadoptedVerificationLines,
  stackPieceContractNames,
} from './stack-project-contracts.js';
import { parseStackVerificationLines, requireDistinctVerificationLabels } from './stack-verification.js';
import {
  applyStackPieceCustomization,
  normalizeStackPieceId,
  parseStackPieceCustomizationSource,
  parseStackResourceLines,
} from './stack-piece.js';
import { PASSES } from './passes.js';
import { STACK_PATH } from './paths.js';
import { sha256, stableJson, writeFileAtomic } from './utils.js';

const COMPONENT_LINE = /^- `([a-z0-9]+(?:-[a-z0-9]+)*)`$/u;
const STACK_PACKAGE_LINE = /^- `((?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)`$/u;
export const EMPTY_STACK_SOURCE = '# Stack\n\n## Components\n';
export const STACK_SECTIONS = new Set([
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
  verificationLines = null,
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
    ...(verificationLines === null
      ? []
      : ['', '## Verification', '', ...trimStackSectionLines(verificationLines)]),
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
  const newlySelectedPieces = selectedPieces.filter(({ id }) => !existing.includes(id));
  const selectedPackages = [...new Set([
    ...declaredPackages,
    ...selectedPieces.map(({ stackPackage }) => stackPackage).filter(Boolean),
  ])].sort();
  const projectContracts = materializeStackProjectContracts({
    components: selectedPieces,
    knownSectionNames: STACK_SECTIONS,
    newComponents: newlySelectedPieces,
    sections,
  });
  const { addedResources, keptResources } = projectContracts;
  const verificationCommands = projectContracts.verificationLines === null ? null : requireDistinctVerificationLabels(
    parseStackVerificationLines(projectContracts.verificationLines, { path: STACK_PATH }),
    { path: STACK_PATH },
  );
  // A Verification that declares none (empty, or `- Nothing.`) stays as the project wrote it.
  const verificationLines = verificationCommands === null ? null : verificationCommands.length === 0
    ? projectContracts.verificationLines
    : verificationCommands.map(({ label, argv }) => `- Verify \`${label}\`: ${argv.map((value) => `\`${value}\``).join(' ')}`);
  const resourceLines = projectContracts.resourceLines;
  parseStackResourceLines(resourceLines === null ? undefined : resourceLines, { path: STACK_PATH });
  const environmentDefaultLines = projectContracts.environmentDefaultLines;
  parseStackEnvironmentDefaultLines(
    environmentDefaultLines === null ? undefined : environmentDefaultLines,
    { path: STACK_PATH },
  );
  const environmentFileLines = projectContracts.environmentFileLines;
  parseStackEnvironmentFileLines(
    environmentFileLines === null ? undefined : environmentFileLines,
    { path: STACK_PATH },
  );
  const rendered = renderStack({
    componentIds: selected,
    environmentDefaultLines,
    environmentFileLines,
    resourceLines,
    extensionSections: projectContracts.extensionSections,
    stackPackages: selectedPackages,
    verificationLines,
  });
  const stackChanged = rendered !== source;
  if (stackChanged) await writeFileAtomic(location, rendered);
  const stack = await readStack(projectRoot, { stackPackages: availablePackages });
  const { unresolvedSections } = stack;
  const skills = await syncProjectSkills({
    projectRoot,
    stack,
  });
  const changedFiles = [
    ...(stackChanged ? [STACK_PATH] : []),
    ...skills.changedFiles,
  ].sort();
  return {
    status: changedFiles.length > 0 ? 'updated' : 'unchanged',
    summary: stackChanged
      ? `Selected Stack components: ${selected.join(', ')}.${addedResourcesSummary(addedResources)}`
      : unchangedSelectionSummary(skills.changedFiles),
    components: selected,
    addedResources,
    changedFiles,
    diagnostics: [
      ...unresolvedSections.map(({ diagnostic }) => diagnostic),
      ...skills.diagnostics,
    ],
    prompt: renderStackPreparationPrompt({
      appendedResources: sections.has('Resources') ? addedResources : [],
      components: stack.components,
      materializedSections: projectContracts.materializedSections,
      newlySelected: newlySelectedPieces.map(({ id }) => id),
      projectContracts: stack.projectContracts,
      // Resources is reviewed only where the project's own declaration of a new component's resource was kept.
      reviewSections: [...new Set(newlySelectedPieces.flatMap(stackPieceContractNames))]
        .filter((name) => sections.has(name) && (name !== 'Resources' || keptResources.length > 0)),
      // Verification stays the project's own; the prompt lists what the selected components propose that it lacks.
      unadoptedVerification: sections.has('Verification')
        ? unadoptedVerificationLines(stack.components, stack.verificationCommands)
        : [],
      unresolvedSections,
    }),
  };
}

function unchangedSelectionSummary(skillFiles) {
  if (skillFiles.length === 0) return 'Every requested Stack component and Agent Skill is already selected.';
  const names = [...new Set(skillFiles.map((file) => file.match(/^\.agents\/skills\/([^/]+)\//u)?.[1]).filter(Boolean))];
  return `Every requested Stack component is already selected. Refreshed Agent Skill copies: ${
    names.length > 0 ? names.join(', ') : skillFiles.join(', ')}.`;
}

function addedResourcesSummary(addedResources) {
  if (addedResources.length === 0) return '';
  const named = addedResources.map(({ id, kind }) => `\`${id}\` (\`${kind}\`)`).join(', ');
  return ` Added resource${addedResources.length === 1 ? '' : 's'} ${named} to \`## Resources\`.`;
}

export async function materializeProjectStackContracts({ projectRoot, stackPackages = [] }) {
  const source = await readFile(path.join(projectRoot, STACK_PATH), 'utf8');
  const selected = componentIds(parseSections(source));
  if (selected.length === 0) {
    return { changedFiles: [], diagnostics: [], materializedSections: [] };
  }
  const result = await addStackPieces({ pieces: selected, projectRoot, stackPackages });
  return {
    changedFiles: result.changedFiles,
    diagnostics: result.diagnostics,
  };
}

function composedProse(components, field) {
  return components
    .filter((piece) => piece[field])
    .map((piece) => `### \`${piece.id}\`\n\n${piece[field]}`)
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

async function readStackWithContractMode(projectRoot, {
  allowComponentContracts,
  stackPackages = [],
}) {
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
  const projectContracts = (allowComponentContracts
    ? materializeStackProjectContracts
    : projectOwnedStackContracts)({
    components,
    knownSectionNames: STACK_SECTIONS,
    sections,
  });
  const projectVerificationCommands = requireDistinctVerificationLabels(parseStackVerificationLines(
    projectContracts.verificationLines || [],
    { path: STACK_PATH },
  ), { path: STACK_PATH }).map(({ line: _line, ...command }) => command);
  const verificationCommands = projectVerificationCommands;
  const cityPresentation = composeStackCityPresentation(components);
  const resources = parseStackResourceLines(
    projectContracts.resourceLines === null ? undefined : projectContracts.resourceLines,
    { path: STACK_PATH },
  ).map((resource) => ({ component: 'project', resource }));
  const projectEnvironmentDefaults = parseStackEnvironmentDefaultLines(
    projectContracts.environmentDefaultLines === null
      ? undefined
      : projectContracts.environmentDefaultLines,
    { path: STACK_PATH },
  );
  const environmentDefaults = projectEnvironmentDefaults
    .map((entry) => ({ ...entry, sources: ['project'] }));
  const projectEnvironmentFiles = parseStackEnvironmentFileLines(
    projectContracts.environmentFileLines === null
      ? undefined
      : projectContracts.environmentFileLines,
    { path: STACK_PATH },
  );
  const environmentFiles = (projectEnvironmentFiles || [])
    .map((file) => ({ ...file, source: 'project' }));
  const extensions = projectContracts.extensionSections.map(({ name, lines }) => ({
    name,
    lines,
    source: 'project',
    diagnostics: [],
  }));
  const cityExclusions = [...new Set([
    ...cityPresentation.exclusions,
    ...parseProjectCityExclusionLines(
      extensions.find(entry => entry.name === 'City exclusions')?.lines,
      { path: STACK_PATH },
    ),
  ])];
  const uiDiscovery = parseUiDiscovery(extensions.find(entry => entry.name === 'UI discovery')?.lines, { path: STACK_PATH });
  const packageDiscovery = parsePackageDiscovery(extensions.find(entry => entry.name === 'Package discovery')?.lines, { path: STACK_PATH });
  return {
    path: STACK_PATH,
    identityHash: sha256(stableJson({
      stackPackages: declaredPackages,
      components: components.map(({ id }) => id),
      cityExclusions,
      cityRegions: cityPresentation.regions,
      verificationCommands: verificationCommands.map(({ label, argv }) => ({ label, argv })),
      environmentDefaults,
      environmentFiles,
      extensions,
      resources,
    })),
    components,
    stackPackages: declaredPackages,
    cityExclusions,
    cityRegions: cityPresentation.regions,
    uiDiscovery,
    packageDiscovery,
    verificationCommands,
    environmentDefaults,
    environmentFiles,
    extensions,
    projectContracts: projectContracts.projectContracts,
    pendingSections: projectContracts.pendingSections,
    unresolvedSections: projectContracts.unresolvedSections,
    resources,
    guidance: composedProse(components, 'guidance'),
    adoption: composedProse(components, 'adoption'),
    postChange: composedProse(components, 'postChange'),
    ...Object.fromEntries(PASSES.map(({ field }) => [field, composedProse(components, field)])),
  };
}

/**
 * Read the current-format Stack. Competing proposals the project has not decided never refuse it: the returned Stack
 * lists them in `unresolvedSections`, outside its effective sections.
 */
export function readStack(projectRoot, { stackPackages = [] } = {}) {
  return readStackWithContractMode(projectRoot, {
    allowComponentContracts: false,
    stackPackages,
  });
}

/**
 * Diagnostics and the preparation prompt for an operation where the person is choosing (migration): each undecided
 * heading is the hard `STACK_SECTION_AMBIGUOUS`, beside the warning for unadopted proposals.
 */
export function stackDecisionResult(stack) {
  return {
    diagnostics: [
      ...stack.unresolvedSections.map(({ diagnostic }) => diagnostic),
      ...stackPendingDiagnostics(stack, { decisions: false }),
    ],
    prompt: renderStackPreparationPrompt({
      components: stack.components,
      projectContracts: stack.projectContracts,
      unresolvedSections: stack.unresolvedSections,
    }),
  };
}

/**
 * Warnings for what the project has not adopted: proposals missing from it and, unless the caller reports them itself,
 * each undecided competing heading.
 */
export function stackPendingDiagnostics(stack, { decisions = true } = {}) {
  const diagnostic = pendingStackSectionsDiagnostic(stack.pendingSections, stack.components);
  return [
    ...(decisions ? pendingStackDecisionDiagnostics(stack.unresolvedSections) : []),
    ...(diagnostic ? [diagnostic] : []),
  ];
}

export function readLegacyStack(projectRoot, { stackPackages = [] } = {}) {
  return readStackWithContractMode(projectRoot, {
    allowComponentContracts: true,
    stackPackages,
  });
}

// A prompt's Stack context names each component; its Guidance reaches the prompt once, in SELECTED STACK GUIDANCE
// (and its Adoption guidance only in the adoption workflow's own section), never again here.
export function stackPromptContext(stack) {
  return {
    components: stack.components.map((piece) => ({
      id: piece.id,
      description: piece.description,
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
