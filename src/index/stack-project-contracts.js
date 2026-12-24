import { GenesisError } from './errors.js';
import { STACK_PATH } from './paths.js';
import { composeStackEnvironmentDefaults } from './stack-environment-defaults.js';
import { composeStackEnvironmentFiles } from './stack-environment-files.js';
import { parseStackResourceLines, stackResourceDeclaration } from './stack-piece.js';
import {
  composeStackSections,
  opaqueStackSections,
  trimStackSectionLines,
} from './stack-section.js';

const PROJECT_CONTRACT_NAMES = [
  'Resources',
  'Environment defaults',
  'Environment files',
  'Verification',
];

/**
 * The selected components' Verification commands, each identical one once. A label two different commands share is
 * prefixed with each one's component id, so the project's section names every command once.
 */
function distinctVerificationCommands(components) {
  const seen = new Set();
  const commands = components
    .flatMap(({ id, verificationCommands }) => verificationCommands.map((command) => ({ component: id, ...command })))
    .filter(({ label, argv }) => {
      const key = JSON.stringify([label, argv]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const uses = new Map();
  for (const { label } of commands) uses.set(label, (uses.get(label) || 0) + 1);
  return commands.map(({ component, label, argv }) => ({
    label: uses.get(label) > 1 ? `${component} ${label}` : label,
    argv,
  }));
}

/** Each component's resources, in selected Stack order, with the component that proposes them. */
function componentResources(components) {
  return components.flatMap(({ id, resources }) => resources.map((resource) => ({ component: id, resource })));
}

function resourceLines(entries) {
  if (entries.length === 0) return null;
  return entries.flatMap(({ resource }, index) => [
    ...(index > 0 ? [''] : []),
    '```json genesis-resource',
    JSON.stringify(stackResourceDeclaration(resource), null, 2),
    '```',
  ]);
}

function resourceConflict({ component, resource }, declared) {
  const fromProject = declared.source === 'project';
  return new GenesisError(
    'STACK_RESOURCE_CONFLICT',
    [
      `Stack component \`${component}\` declares resource \`${resource.id}\` (\`${resource.kind}\`), but`,
      fromProject
        ? `${STACK_PATH} already declares \`${resource.id}\` (\`${declared.kind}\`).`
        : `Stack component \`${declared.source}\` also declares \`${resource.id}\` (\`${declared.kind}\`).`,
      fromProject
        ? `Rename or remove the project's \`${resource.id}\` in \`## Resources\`, with the application's use of it, or select a component whose resource matches it.`
        : 'Select only one of them.',
    ].join(' '),
    {
      path: STACK_PATH,
      resource: resource.id,
      declared,
      proposed: { source: component, kind: resource.kind },
    },
  );
}

/**
 * The project's own Resources with each newly selected component's resource appended. A resource whose id the
 * project already declares with the same kind stays as the project wrote it (kept); one with another kind refuses
 * the selection, naming both. The project's lines are never rewritten; a section declaring nothing is replaced.
 */
function adoptNewResources(lines, newComponents) {
  const proposed = componentResources(newComponents);
  if (proposed.length === 0) return { lines, added: [], kept: [] };
  const own = parseStackResourceLines(lines, { path: STACK_PATH });
  const declared = new Map(own.map(({ id, kind }) => [id, { source: 'project', kind }]));
  const added = [];
  const kept = [];
  for (const entry of proposed) {
    const previous = declared.get(entry.resource.id);
    if (!previous) {
      declared.set(entry.resource.id, { source: entry.component, kind: entry.resource.kind });
      added.push(entry);
    } else if (previous.kind !== entry.resource.kind) {
      throw resourceConflict(entry, previous);
    } else if (previous.source === 'project') {
      kept.push(entry);
    }
  }
  if (added.length === 0) return { lines, added, kept };
  const ownLines = own.length > 0 ? [...lines, ''] : [];
  return { lines: [...ownLines, ...resourceLines(added)], added, kept };
}

/**
 * The selected components' resources for a Stack that declares none yet, by the rule a later selection follows: the
 * first declaration of an id is written once, another of the same kind adds nothing, and another kind refuses the
 * selection naming both. A read only lists the proposal, so it keeps the first and never refuses.
 */
function composedComponentResources(components, adopt) {
  const declared = new Map();
  const composed = [];
  for (const entry of componentResources(components)) {
    const previous = declared.get(entry.resource.id);
    if (!previous) {
      declared.set(entry.resource.id, { source: entry.component, kind: entry.resource.kind });
      composed.push(entry);
    } else if (previous.kind !== entry.resource.kind && adopt) {
      throw resourceConflict(entry, previous);
    }
  }
  return composed;
}

function resourceEntry({ component, resource }) {
  return { component, ...stackResourceDeclaration(resource) };
}

const defaultLine = ({ name, value }) => `- Default \`${name}\`: \`${value}\``;

// Conflicting defaults refuse a selection; a read, which adopts nothing, lists every one as the pending proposal.
function environmentDefaultLines(components, adopt) {
  let defaults;
  try {
    defaults = composeStackEnvironmentDefaults(components);
  } catch (error) {
    if (adopt || error?.code !== 'STACK_ENVIRONMENT_DEFAULTS_INVALID') throw error;
    return [...new Set(components.flatMap(({ environmentDefaults }) => environmentDefaults.map(defaultLine)))];
  }
  if (defaults.length === 0) return null;
  return defaults.map(defaultLine);
}

function environmentFileLines(components) {
  const files = composeStackEnvironmentFiles(components, null);
  if (files.length === 0) return null;
  return files.map(({ path }) => `- Dotenv \`${path}\``);
}

/** One `## Verification` line, as selection writes it. */
export const verifyLine = ({ label, argv }) => `- Verify \`${label}\`: ${argv.map((value) => `\`${value}\``).join(' ')}`;

function verificationLines(components) {
  const commands = distinctVerificationCommands(components);
  if (commands.length === 0) return null;
  return commands.map(verifyLine);
}

/**
 * The selected components' Verify lines, as selection would write them, whose command the project's own Verification
 * does not run under any label. Selection never adds them to an existing section; its prompt lists them.
 */
export function unadoptedVerificationLines(components, projectCommands) {
  const run = new Set(projectCommands.map(({ argv }) => JSON.stringify(argv)));
  return distinctVerificationCommands(components)
    .filter(({ argv }) => !run.has(JSON.stringify(argv)))
    .map(verifyLine);
}

// `resources` are the components' composed resources, proposed when the project declares none of its own.
function componentGenesisContracts(components, sections, adopt, resources) {
  return new Map([
    ['Resources', sections.has('Resources') ? null : resourceLines(resources)],
    ['Environment defaults', sections.has('Environment defaults')
      ? null
      : environmentDefaultLines(components, adopt)],
    ['Environment files', sections.has('Environment files')
      ? null
      : environmentFileLines(components)],
    ['Verification', sections.has('Verification') ? null : verificationLines(components)],
  ].filter(([, lines]) => lines !== null));
}

export function stackPieceContractNames(piece) {
  return [
    ...(piece.resources.length > 0 ? ['Resources'] : []),
    ...(piece.environmentDefaults.length > 0 ? ['Environment defaults'] : []),
    ...(piece.environmentFiles.length > 0 ? ['Environment files'] : []),
    ...(piece.verificationCommands.length > 0 ? ['Verification'] : []),
    ...piece.extensions.map(({ name }) => name),
  ];
}

function contractSections({
  adoptProposals,
  components,
  knownSectionNames,
  newComponents = [],
  sections,
}) {
  const composedResources = sections.has('Resources') ? [] : composedComponentResources(components, adoptProposals);
  const genesisContracts = componentGenesisContracts(components, sections, adoptProposals, composedResources);
  const materializedSections = [];
  const pendingSections = [];
  const projectLines = new Map();
  const propose = (name, lines) => {
    if (!adoptProposals) {
      pendingSections.push({ name, lines });
      return;
    }
    projectLines.set(name, lines);
    materializedSections.push(name);
  };

  for (const name of PROJECT_CONTRACT_NAMES) {
    if (sections.has(name)) {
      projectLines.set(name, trimStackSectionLines(sections.get(name)));
    } else if (genesisContracts.has(name)) {
      propose(name, genesisContracts.get(name));
    }
  }
  // Selecting a component adds its resources to a project that already declares its own; every other existing
  // section stays as the project wrote it.
  let resources = { added: [], kept: [] };
  if (adoptProposals && sections.has('Resources')) {
    resources = adoptNewResources(projectLines.get('Resources'), newComponents);
    projectLines.set('Resources', resources.lines);
  } else if (materializedSections.includes('Resources')) {
    resources = { added: composedResources, kept: [] };
  }

  const extensions = composeStackSections(
    components,
    opaqueStackSections(sections, knownSectionNames),
  );
  const unresolvedSections = [];
  for (const extension of extensions) {
    const [diagnostic] = extension.diagnostics;
    if (diagnostic) {
      unresolvedSections.push({ name: extension.name, diagnostic });
      continue;
    }
    const lines = trimStackSectionLines(extension.lines);
    if (sections.has(extension.name)) projectLines.set(extension.name, lines);
    else propose(extension.name, lines);
  }

  return {
    addedResources: resources.added.map(resourceEntry),
    keptResources: resources.kept.map(resourceEntry),
    environmentDefaultLines: projectLines.get('Environment defaults') ?? null,
    environmentFileLines: projectLines.get('Environment files') ?? null,
    extensionSections: [...projectLines.entries()]
      .filter(([name]) => !PROJECT_CONTRACT_NAMES.includes(name))
      .map(([name, lines]) => ({ name, lines })),
    materializedSections,
    pendingSections,
    projectContracts: [...projectLines].map(([name, lines]) => ({ name, lines })),
    resourceLines: projectLines.get('Resources') ?? null,
    unresolvedSections,
    verificationLines: projectLines.get('Verification') ?? null,
  };
}

/**
 * Adopt every selected proposal missing from the project (add and migration), and the resources of `newComponents`,
 * the components this selection adds, into a project's existing Resources.
 */
export function materializeStackProjectContracts(options) {
  return contractSections({ ...options, adoptProposals: true });
}

/**
 * Read only project-owned contracts. A proposal the project has not adopted,
 * such as a section a newer component release introduced, stays pending and
 * outside the effective Stack. Competing proposals are a project decision the
 * result lists in `unresolvedSections`; a read never refuses the Stack for them.
 */
export function projectOwnedStackContracts(options) {
  return contractSections({ ...options, adoptProposals: false });
}

/**
 * One warning per heading whose competing proposals the project has not decided, quoting each proposal. Selection and
 * migration report the same decision as the hard `STACK_SECTION_AMBIGUOUS`.
 */
export function pendingStackDecisionDiagnostics(unresolvedSections) {
  return unresolvedSections.map(({ diagnostic }) => ({
    code: 'STACK_SECTION_DECISION_PENDING',
    message: diagnostic.message,
    details: diagnostic.details,
  }));
}

/** One warning naming the proposals a project has not adopted yet. */
export function pendingStackSectionsDiagnostic(pendingSections, components) {
  if (pendingSections.length === 0) return null;
  const headings = pendingSections.map(({ name }) => `\`## ${name}\``).join(', ');
  const ids = components.map(({ id }) => id).join(' ');
  return {
    code: 'STACK_SECTION_PROPOSALS_PENDING',
    message: `Selected Stack components propose sections missing from genesis/stack.md: ${headings}. They are not part of the project Stack until adopted. Review them against the application, then adopt them with \`genesis stack add ${ids}\` or author the sections yourself.`,
    details: { sections: pendingSections.map(({ name, lines }) => ({ name, lines })) },
  };
}

function contractBlocks(projectContracts, hasDecisions) {
  if (projectContracts.length === 0) {
    if (hasDecisions) return ['No other operation contract was proposed by these components.'];
    return [
      'No operation contract was proposed by these components. Inspect the application you are creating and declare only its real setup, verification, output, and other consumer operations before calling it ready.',
    ];
  }
  return projectContracts.flatMap(({ name, lines }) => [
    `### \`## ${name}\``,
    '',
    '~~~markdown',
    ...lines,
    '~~~',
    '',
  ]);
}

function decisionBlocks(unresolvedSections) {
  return unresolvedSections.flatMap(({ name, diagnostic }) => [
    `### \`## ${name}\``,
    '',
    ...diagnostic.details.proposals.flatMap(({ source, lines }) => [
      `Proposal from \`${source}\`:`,
      '',
      '~~~markdown',
      ...lines,
      '~~~',
      '',
    ]),
  ]);
}

export function renderStackPreparationPrompt({
  appendedResources = [],
  components,
  materializedSections = [],
  newlySelected = [],
  projectContracts = [],
  reviewSections = [],
  unadoptedVerification = [],
  unresolvedSections = [],
} = {}) {
  if (newlySelected.length === 0 && materializedSections.length === 0
    && unresolvedSections.length === 0) return '';
  const decisionHeadings = unresolvedSections.map(({ name }) => `\`## ${name}\``).join(', ');
  const steps = [
    ...(unresolvedSections.length > 0 ? [
      `Decide ${decisionHeadings} first. Selected components propose competing bodies and none requires the other, so Genesis left ${unresolvedSections.length === 1 ? 'that heading' : 'those headings'} unwritten. Author one complete project-owned section per heading in \`genesis/stack.md\`, choosing between the proposals quoted under “Project decisions required” for this application. Until then no undecided heading is part of the project Stack, and \`genesis check\` reports each as \`STACK_SECTION_DECISION_PENDING\`.`,
    ] : []),
    'Read `genesis/blueprint.md`, `genesis/engineering.md`, and the complete `genesis/stack.md`, then run `genesis context .` (or the relevant source paths).',
    'Load every applicable installed Agent Skill and follow the selected technology’s authoritative guidance before creating dependencies or source.',
    'For a new project, implement the source and commands so every project contract below is true. For existing source, inspect reality first and change a complete project section when the inherited proposal is not already true; do not add compatibility code merely to imitate a proposal.',
    'Keep each consumer-owned section opaque to Genesis. Validate it with the consumer or framework that owns its grammar and behavior.',
    'Establish or update the non-technical Blueprint and affected Program explanations as the product becomes concrete.',
    'Run `genesis check`, resolve structural or incomplete-contract diagnostics, and run `genesis verify` only after the declared verification commands exist. Passing verification is evidence for those commands, not proof of every consumer operation.',
  ];
  const selected = components.map(({ id }) => `\`${id}\``).join(', ');
  // Only a selection that chose or wrote something says it did; a read that found decisions (init, migration) opens
  // with them.
  const changed = newlySelected.length > 0 || materializedSections.length > 0;
  return [
    '# Prepare the selected Stack',
    '',
    changed
      ? `Genesis selected ${selected} and made their concrete operation proposals project-owned in \`genesis/stack.md\`. That file is now the durable contract for this application; future catalog releases must not silently change it.`
      : `The selected Stack (${selected}) needs a project decision in \`genesis/stack.md\`, the durable contract for this application: its components propose competing sections Genesis will not choose between.`,
    ...(materializedSections.length > 0 ? [
      '',
      `Materialized contract headings: ${materializedSections.map((name) => `\`## ${name}\``).join(', ')}.`,
    ] : []),
    ...(appendedResources.length > 0 ? [
      '',
      `Added to the existing \`## Resources\`: ${appendedResources.map(({ component, id, kind }) => (
        `\`${id}\` (\`${kind}\`, from \`${component}\`)`
      )).join(', ')}. The project's own resource declarations are unchanged.`,
    ] : []),
    ...(reviewSections.length > 0 ? [
      '',
      `These existing project contracts remained authoritative while the new components were added: ${reviewSections.map((name) => `\`## ${name}\``).join(', ')}. Reconcile them against the newly selected technology using source evidence; Genesis deliberately did not overwrite them.`,
    ] : []),
    ...(unadoptedVerification.length > 0 ? [
      '',
      'Verify lines the selected components propose that the project\'s `## Verification` has not adopted:',
      '',
      '~~~markdown',
      ...unadoptedVerification,
      '~~~',
      '',
      'Genesis left `## Verification` as the project wrote it. Add each line that is true of this application where the project runs it (a component\'s own Guidance may say where), and leave out the rest.',
    ] : []),
    ...(unresolvedSections.length > 0 ? [
      '',
      `Unresolved project decisions: ${decisionHeadings}.`,
    ] : []),
    '',
    'Continue this same task now:',
    '',
    ...steps.map((step, index) => `${index + 1}. ${step}`),
    ...(unresolvedSections.length > 0 ? [
      '',
      '## Project decisions required',
      '',
      ...trimStackSectionLines(decisionBlocks(unresolvedSections)),
    ] : []),
    '',
    '## Project contracts to satisfy',
    '',
    ...contractBlocks(projectContracts, unresolvedSections.length > 0),
  ].join('\n').trimEnd();
}
