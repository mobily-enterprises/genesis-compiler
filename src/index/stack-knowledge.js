import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { GenesisError } from './errors.js';

const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);

async function readGuidance(file, label) {
  try {
    const source = await readFile(file, 'utf8');
    if (!source.trim()) throw new Error('empty file');
    return source;
  } catch (error) {
    throw new GenesisError(
      'STACK_KNOWLEDGE_UNAVAILABLE',
      `Could not read selected ${label}: ${file}.`,
      { cause: error.code || error.message },
    );
  }
}

function skillBody(source) {
  if (!source.startsWith('---\n')) return source.trim();
  const end = source.indexOf('\n---\n', 4);
  return end === -1 ? source.trim() : source.slice(end + 5).trim();
}

async function componentKnowledge(component) {
  if (!component.knowledge) {
    return { component: component.id, skill: null, references: [] };
  }
  const knowledgeRoot = component.knowledge.package
    ? path.dirname(require.resolve(`${component.knowledge.package}/package.json`))
    : packageRoot;
  const skillPath = path.join(knowledgeRoot, component.knowledge.skill);
  const [skill, references] = await Promise.all([
    readGuidance(skillPath, `${component.id} skill`),
    Promise.all(component.knowledge.references.map(async (relative) => ({
      path: relative,
      source: await readGuidance(path.join(knowledgeRoot, relative), `${component.id} reference`),
    }))),
  ]);
  return {
    component: component.id,
    skill: skillBody(skill),
    references,
  };
}

/** Loads only the package-relative guidance declared by selected Stack pieces. */
export async function resolveStackKnowledge(stack) {
  if (!stack || !Array.isArray(stack.components)) {
    throw new GenesisError('STACK_KNOWLEDGE_STACK_INVALID', 'Stack knowledge requires selected components.');
  }
  return { components: await Promise.all(stack.components.map(componentKnowledge)) };
}

export function renderStackKnowledge(knowledge) {
  return knowledge.components.map(({ component, skill, references }) => [
    `## Selected component: ${component}`,
    ...(skill ? [
      '',
      '### Skill',
      '',
      skill,
      ...references.flatMap((reference) => [
        '',
        `#### ${reference.path}`,
        '',
        reference.source,
      ]),
    ] : []),
  ].join('\n')).join('\n\n');
}
