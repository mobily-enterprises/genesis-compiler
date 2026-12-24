import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { inspectProjectSkills, renderAgentSkillCatalog } from './agent-skills.js';
import { indexedFunctions } from './code-index.js';
import { asDiagnostic, GenesisError } from './errors.js';
import { readEngineering } from './engineering.js';
import { gitContext, inspectionRoot } from './git.js';
import { inspectProgram } from './program.js';
import { readStack } from './stack.js';
import { normalizeRelative } from './utils.js';

function projectPath(projectRoot, workingDirectory, value) {
  const absolute = path.resolve(workingDirectory, String(value));
  return normalizeRelative(path.relative(projectRoot, absolute));
}

function citesTarget(module, target) {
  return module.sources.some((source) => (
    !target || source === target || source.startsWith(`${target}/`)
  ));
}

function stackSummary(stack) {
  if (stack.components.length === 0) return ['## Selected Stack', '', 'No Stack components are selected.'];
  return [
    '## Selected Stack',
    '',
    ...stack.components.map(({ id, description }) => `- \`${id}\` — ${description}`),
  ];
}

function stackGuidance(stack) {
  if (!stack.guidance) return [];
  return [
    '',
    '## Selected Stack guidance',
    '',
    stack.guidance,
    '',
  ];
}

function stackContracts(stack) {
  if (stack.projectContracts.length === 0) return [];
  return [
    '',
    '## Project Stack contracts',
    '',
    'These exact project-owned sections in `genesis/stack.md` are authoritative. Genesis executes only Verification; each other named consumer owns its section.',
    '',
    ...stack.projectContracts.flatMap(({ name, lines }) => [
      `### \`## ${name}\``,
      '',
      '```markdown',
      ...lines,
      '```',
      '',
    ]),
  ];
}

export async function contextForProjectPaths({ paths, projectRoot, rootMode = 'repository', stackPackages = [] } = {}) {
  if (!Array.isArray(paths) || paths.length === 0) {
    throw new GenesisError('CONTEXT_PATH_REQUIRED', 'Genesis context requires at least one project path.');
  }
  // A nested project's paths are relative to the project, never to the repository around it.
  const location = rootMode === 'directory'
    ? { repositoryRoot: await inspectionRoot({ projectRoot, rootMode, subject: 'Context' }) }
    : await gitContext(projectRoot);
  const root = location.repositoryRoot;
  const targets = [...new Set(paths.map((value) => projectPath(root, location.workingDirectory ?? root, value)))];
  const [program, stack, engineering] = await Promise.all([
    inspectProgram(root, { stackPackages }).catch((error) => ({
      status: 'invalid',
      modules: [],
      diagnostic: asDiagnostic(error),
    })),
    readStack(root, { stackPackages }),
    readEngineering(root),
  ]);
  const modules = program.modules.filter((module) => targets.some((target) => citesTarget(module, target)));
  const moduleSources = await Promise.all(modules.map(async (module) => ({
    ...module,
    source: await readFile(path.join(root, module.path), 'utf8'),
  })));
  const projectSkills = await inspectProjectSkills({ projectRoot: root, stack });
  // Only the requested paths' files are indexed, so the context costs what those paths cost.
  const { functions, diagnostics: indexDiagnostics } = await indexedFunctions({ root, stack, paths: targets });
  const skills = renderAgentSkillCatalog(projectSkills.skills);
  let programDetails;
  if (program.diagnostic) {
    programDetails = [`Program could not be used: ${program.diagnostic.code}: ${program.diagnostic.message}`];
  } else if (moduleSources.length === 0) {
    programDetails = ['No Program module cites these paths. Inspect the code normally; do not invent a subsystem mapping.'];
  } else {
    programDetails = moduleSources.flatMap((module) => [
      `### ${module.path}`,
      '',
      module.source.trim(),
      '',
    ]);
  }
  const output = [
    '# Genesis context',
    '',
    `Requested paths: ${targets.map((target) => `\`${target || '.'}\``).join(', ')}`,
    '',
    'Use Program as a concise, fallible explanation. Code, tests, and runtime behavior remain the evidence.',
    '',
    '## Relevant subsystems',
    '',
    ...(['missing', 'empty'].includes(program.subsystemMap?.status) ? ['The subsystem map needs authoring. Before implementation, create genesis/subsystems.md from source, schema, and existing Program; preserve existing explanations and require explicit directory roots and Program membership.'] : []),
    ...((program.subsystemMap?.subsystems || []).filter((entry) => targets.includes('') || modules.some((module) => module.subsystem === entry.id)).map((entry) => JSON.stringify(entry, null, 2))),
    '',
    '## Relevant Program',
    '',
    ...programDetails,
    '## Engineering approach',
    '',
    `Profile: \`${engineering.profile.id}\` — ${engineering.profile.description}`,
    '',
    engineering.guidance,
    '',
    ...stackSummary(stack),
    ...stackGuidance(stack),
    ...stackContracts(stack),
    '',
    '## Existing functions',
    '',
    ...(functions.length === 0
      ? ['No indexed function is declared in these paths.']
      : functions.slice(0, 100).map((entry) => (
        `- ${entry.visibility} \`${entry.qualifiedName}(${entry.parameters.join(', ')})\` — \`${entry.path}:${entry.line}\``
      ))),
    ...(functions.length > 100 ? [`- ... and ${functions.length - 100} more; run the Genesis \`index ${targets.join(' ')}\` operation.`] : []),
    '',
    'Search the Machine City before adding a helper or public operation; reuse an existing function when it already owns the behavior.',
    ...(skills ? ['', '## Agent Skills', '', skills] : []),
    '',
    '## Verification',
    '',
    ...(stack.verificationCommands.length === 0
      ? ['No verification commands are configured.']
      : stack.verificationCommands.map(({ label, argv }) => `- ${label}: ${argv.map((value) => `\`${value}\``).join(' ')}`)),
    '',
  ].join('\n');
  return {
    status: 'ready',
    paths: targets,
    modules: moduleSources.map(({ source: _source, ...module }) => module),
    subsystems: (program.subsystemMap?.subsystems || []).filter((entry) => targets.includes('') || modules.some((module) => module.subsystem === entry.id)),
    components: stack.components.map(({ id }) => id),
    engineeringProfile: engineering.profile.id,
    verificationCommands: stack.verificationCommands.map(({ label, argv }) => ({ label, argv })),
    warnings: [
      ...(program.diagnostic ? [program.diagnostic] : []),
      ...projectSkills.diagnostics,
      ...indexDiagnostics,
    ],
    functions,
    context: output,
  };
}
