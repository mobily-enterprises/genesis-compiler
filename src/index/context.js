import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { asDiagnostic, GenesisError } from './errors.js';
import { gitContext } from './git.js';
import { inspectProgram } from './program.js';
import { readStack } from './stack.js';
import { renderStackKnowledge, resolveStackKnowledge } from './stack-knowledge.js';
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

export async function contextForProjectPaths({ paths, projectRoot } = {}) {
  if (!Array.isArray(paths) || paths.length === 0) {
    throw new GenesisError('CONTEXT_PATH_REQUIRED', 'Genesis context requires at least one project path.');
  }
  const location = await gitContext(projectRoot);
  const root = location.repositoryRoot;
  const targets = [...new Set(paths.map((value) => projectPath(root, location.projectRoot, value)))];
  const [program, stack] = await Promise.all([
    inspectProgram(root).catch((error) => ({
      status: 'invalid',
      modules: [],
      diagnostic: asDiagnostic(error),
    })),
    readStack(root),
  ]);
  const modules = program.modules.filter((module) => targets.some((target) => citesTarget(module, target)));
  const moduleSources = await Promise.all(modules.map(async (module) => ({
    ...module,
    source: await readFile(path.join(root, module.path), 'utf8'),
  })));
  const knowledge = renderStackKnowledge(await resolveStackKnowledge(stack));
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
    '## Relevant Program',
    '',
    ...programDetails,
    ...stackSummary(stack),
    ...(knowledge ? ['', '## Stack knowledge', '', knowledge] : []),
    '',
    '## Verification',
    '',
    ...(stack.commands.length === 0
      ? ['No verification commands are configured.']
      : stack.commands.map(({ label, argv }) => `- ${label}: ${argv.map((value) => `\`${value}\``).join(' ')}`)),
    '',
  ].join('\n');
  return {
    status: 'ready',
    paths: targets,
    modules: moduleSources.map(({ source: _source, ...module }) => module),
    components: stack.components.map(({ id }) => id),
    verificationCommands: stack.commands.map(({ label, argv }) => ({ label, argv })),
    warnings: program.diagnostic ? [program.diagnostic] : [],
    context: output,
  };
}
