import { GenesisError } from './errors.js';
import { composeStackEnvironmentDefaults } from './stack-environment-defaults.js';
import { composeStackEnvironmentFiles } from './stack-environment-files.js';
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

function distinctVerificationCommands(components) {
  const seen = new Set();
  return components.flatMap(({ verificationCommands }) => verificationCommands)
    .filter(({ label, argv }) => {
      const key = JSON.stringify([label, argv]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function projectResource(resource) {
  return {
    id: resource.id,
    kind: resource.kind,
    environmentAlternatives: resource.environmentAlternatives.map((alternative) => ({
      bindings: alternative.bindings,
      ...(alternative.allowEmpty.length > 0 ? { allowEmpty: alternative.allowEmpty } : {}),
      ...(alternative.preferred ? { preferred: true } : {}),
    })),
    ...(Object.keys(resource.optionalBindings).length > 0
      ? { optionalBindings: resource.optionalBindings }
      : {}),
  };
}

function resourceLines(components) {
  const resources = components.flatMap(({ resources }) => resources);
  if (resources.length === 0) return null;
  return resources.flatMap((resource, index) => [
    ...(index > 0 ? [''] : []),
    '```json genesis-resource',
    JSON.stringify(projectResource(resource), null, 2),
    '```',
  ]);
}

function environmentDefaultLines(components) {
  const defaults = composeStackEnvironmentDefaults(components);
  if (defaults.length === 0) return null;
  return defaults.map(({ name, value }) => `- Default \`${name}\`: \`${value}\``);
}

function environmentFileLines(components) {
  const files = composeStackEnvironmentFiles(components, null);
  if (files.length === 0) return null;
  return files.map(({ path }) => `- Dotenv \`${path}\``);
}

function verificationLines(components) {
  const commands = distinctVerificationCommands(components);
  if (commands.length === 0) return null;
  return commands.map(({ label, argv }) => (
    `- Verify \`${label}\`: ${argv.map((value) => `\`${value}\``).join(' ')}`
  ));
}

function componentGenesisContracts(components, sections) {
  return new Map([
    ['Resources', sections.has('Resources') ? null : resourceLines(components)],
    ['Environment defaults', sections.has('Environment defaults')
      ? null
      : environmentDefaultLines(components)],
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

function contractSections({ components, knownSectionNames, sections }) {
  const genesisContracts = componentGenesisContracts(components, sections);
  const materializedSections = [];
  const projectLines = new Map();

  for (const name of PROJECT_CONTRACT_NAMES) {
    if (sections.has(name)) {
      projectLines.set(name, trimStackSectionLines(sections.get(name)));
    } else if (genesisContracts.has(name)) {
      projectLines.set(name, genesisContracts.get(name));
      materializedSections.push(name);
    }
  }

  const extensions = composeStackSections(
    components,
    opaqueStackSections(sections, knownSectionNames),
  );
  for (const extension of extensions) {
    const [diagnostic] = extension.diagnostics;
    if (diagnostic) {
      throw new GenesisError(diagnostic.code, diagnostic.message, diagnostic.details);
    }
    projectLines.set(extension.name, trimStackSectionLines(extension.lines));
    if (!sections.has(extension.name)) materializedSections.push(extension.name);
  }

  return {
    environmentDefaultLines: projectLines.get('Environment defaults') ?? null,
    environmentFileLines: projectLines.get('Environment files') ?? null,
    extensionSections: [...projectLines.entries()]
      .filter(([name]) => !PROJECT_CONTRACT_NAMES.includes(name))
      .map(([name, lines]) => ({ name, lines })),
    materializedSections,
    projectContracts: [...projectLines].map(([name, lines]) => ({ name, lines })),
    resourceLines: projectLines.get('Resources') ?? null,
    verificationLines: projectLines.get('Verification') ?? null,
  };
}

export function materializeStackProjectContracts(options) {
  return contractSections(options);
}

export function requireMaterializedStackProjectContracts(options) {
  const result = contractSections(options);
  if (result.materializedSections.length > 0) {
    const headings = result.materializedSections.map((name) => `\`## ${name}\``);
    throw new GenesisError(
      'STACK_PROJECT_CONTRACTS_INCOMPLETE',
      `Selected Stack components require project-owned contracts missing from genesis/stack.md: ${headings.join(', ')}. Run \`genesis migrate\` for an older project or re-run the confirmed \`genesis stack add\` operation for a current project.`,
      { sections: result.materializedSections },
    );
  }
  return result;
}

function contractBlocks(projectContracts) {
  if (projectContracts.length === 0) {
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

export function renderStackPreparationPrompt({
  components,
  materializedSections = [],
  newlySelected = [],
  projectContracts = [],
  reviewSections = [],
} = {}) {
  if (newlySelected.length === 0 && materializedSections.length === 0) return '';
  const selected = components.map(({ id }) => `\`${id}\``).join(', ');
  return [
    '# Prepare the selected Stack',
    '',
    `Genesis selected ${selected} and made its concrete operation proposals project-owned in \`genesis/stack.md\`. That file is now the durable contract for this application; future catalog releases must not silently change it.`,
    ...(materializedSections.length > 0 ? [
      '',
      `Materialized contract headings: ${materializedSections.map((name) => `\`## ${name}\``).join(', ')}.`,
    ] : []),
    ...(reviewSections.length > 0 ? [
      '',
      `These existing project contracts remained authoritative while the new components were added: ${reviewSections.map((name) => `\`## ${name}\``).join(', ')}. Reconcile them against the newly selected technology using source evidence; Genesis deliberately did not overwrite them.`,
    ] : []),
    '',
    'Continue this same task now:',
    '',
    '1. Read `genesis/blueprint.md`, `genesis/engineering.md`, and the complete `genesis/stack.md`, then run `genesis context .` (or the relevant source paths).',
    '2. Load every applicable installed Agent Skill and follow the selected technology’s authoritative guidance before creating dependencies or source.',
    '3. For a new project, implement the source and commands so every project contract below is true. For existing source, inspect reality first and change a complete project section when the inherited proposal is not already true; do not add compatibility code merely to imitate a proposal.',
    '4. Keep each consumer-owned section opaque to Genesis. Validate it with the consumer or framework that owns its grammar and behavior.',
    '5. Establish or update the non-technical Blueprint and affected Program explanations as the product becomes concrete.',
    '6. Run `genesis check`, resolve structural or incomplete-contract diagnostics, and run `genesis verify` only after the declared verification commands exist. Passing verification is evidence for those commands, not proof of every consumer operation.',
    '',
    '## Project contracts to satisfy',
    '',
    ...contractBlocks(projectContracts),
  ].join('\n').trimEnd();
}
