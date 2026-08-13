import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { readBuiltinStackCatalog } from './stack-catalog.js';
import { parseStackCommandLines } from './stack-command.js';
import { resolveStackPieces } from './stack-composition.js';
import { normalizeStackPieceId } from './stack-piece.js';
import { STACK_PATH } from './program-paths.js';
import { sha256, stableJson } from './utils.js';

const COMPONENT_LINE = /^- `([a-z0-9]+(?:-[a-z0-9]+)*)`(?:\s.*)?$/u;
const COMPANION_STACK_SKELETON = '# Stack\n\n## Components\n';

function section(lines, name) {
  const start = lines.findIndex((line) => line.trim() === `## ${name}`);
  if (start === -1) return [];
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s+/u.test(lines[index])) {
      end = index;
      break;
    }
  }
  return lines.slice(start + 1, end);
}

function componentIds(lines) {
  const componentLines = section(lines, 'Components').filter((line) => line.trim());
  return componentLines.map((line) => {
    const match = line.trim().match(COMPONENT_LINE);
    if (!match) {
      throw new GenesisError(
        'STACK_INVALID',
        'Each Stack component must be one bullet beginning with its backticked component id.',
        { path: STACK_PATH, observed: line },
      );
    }
    return normalizeStackPieceId(match[1]);
  });
}

function requestedComponents(lines) {
  const ids = componentIds(lines);
  if (ids.length === 0) {
    throw new GenesisError(
      'STACK_REQUIRED',
      `${STACK_PATH} must select at least one component under ## Components.`,
    );
  }
  return ids;
}

function resolveComponents(catalog, requested) {
  const resolution = resolveStackPieces({ catalog, requested });
  if (resolution.unknown.length > 0) {
    throw new GenesisError(
      'STACK_PIECE_UNKNOWN',
      `No installed Stack piece exists for ${resolution.unknown.join(', ')}.`,
      { components: resolution.unknown },
    );
  }
  return resolution.pieces;
}

function renderStack(componentIdsValue, commandLines = []) {
  return [
    '# Stack',
    '',
    '## Components',
    ...componentIdsValue.map((id) => `- \`${id}\``),
    ...(commandLines.length > 0 ? ['', '## Commands', ...commandLines] : []),
    '',
  ].join('\n');
}

export async function addCompanionStackPieces({ pieces, projectRoot }) {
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
    source = COMPANION_STACK_SKELETON;
  }
  const lines = source.replace(/\r\n?/gu, '\n').split('\n');
  const existing = componentIds(lines);
  const catalog = await readBuiltinStackCatalog();
  const resolution = resolveStackPieces({ catalog, existing, requested });
  if (resolution.unknown.length > 0) {
    throw new GenesisError(
      'STACK_PIECE_UNKNOWN',
      `No installed Stack component exists for ${resolution.unknown.join(', ')}.`,
      { components: resolution.unknown },
    );
  }
  const selected = resolution.pieces.map(({ id }) => id);
  const commandLines = section(lines, 'Commands')
    .filter((line) => line.trimStart().startsWith('- Verify '));
  const rendered = renderStack(selected, commandLines);
  if (rendered === source) {
    return Object.freeze({
      status: 'unchanged',
      summary: 'Every requested Stack component is already selected.',
      components: selected,
      changedFiles: [],
    });
  }
  await mkdir(path.dirname(location), { recursive: true });
  await writeFile(location, rendered);
  return Object.freeze({
    status: 'updated',
    summary: `Selected Stack components: ${selected.join(', ')}.`,
    components: selected,
    changedFiles: [STACK_PATH],
  });
}

function distinctCommands(commands) {
  const seen = new Set();
  return commands.filter((command) => {
    const key = JSON.stringify([command.label, command.argv]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function resourceDeclarations(components) {
  const seen = new Set();
  return components.flatMap((piece) => piece.resources.map((resource) => ({
    component: piece.id,
    resource,
  })))
    .filter((declaration) => {
      const key = JSON.stringify([declaration.component, declaration.resource]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export async function readCompanionStack(projectRoot) {
  const location = path.join(projectRoot, STACK_PATH);
  let source;
  try {
    source = await readFile(location, 'utf8');
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) {
      throw new GenesisError(
        'STACK_REQUIRED',
        `Genesis requires ${STACK_PATH}. Run genesis stack add <piece...>.`,
      );
    }
    throw error;
  }
  if (!/^# Stack[ \t]*$/mu.test(source)) {
    throw new GenesisError('STACK_INVALID', `${STACK_PATH} needs one \`# Stack\` title.`);
  }
  const lines = source.replace(/\r\n?/gu, '\n').split('\n');
  const catalog = await readBuiltinStackCatalog();
  const components = resolveComponents(catalog, requestedComponents(lines));
  const projectCommands = parseStackCommandLines(
    section(lines, 'Commands').filter((line) => (
      !line.trim() || line.trimStart().startsWith('- Verify ')
    )),
    { path: STACK_PATH },
  ).map(({ line: _line, ...command }) => command);
  const componentCommands = components.flatMap((piece) => piece.commands);
  const commands = distinctCommands(projectCommands.length > 0 ? projectCommands : componentCommands);
  const resources = resourceDeclarations(components);
  return Object.freeze({
    path: STACK_PATH,
    identityHash: sha256(stableJson({
      components: components.map(({ id, sourceHash }) => ({ id, sourceHash })),
      commands: commands.map(({ label, argv }) => ({ label, argv })),
      resources,
    })),
    components,
    commands,
    resources,
    deslop: components
      .map((piece) => piece.deslop || '')
      .filter(Boolean)
      .join('\n\n'),
  });
}

export function companionStackModel(stack) {
  return {
    components: stack.components.map((piece) => ({
      id: piece.id,
      description: piece.description,
      requires: piece.requires,
    })),
    verifyCommands: stack.commands.map(({ label, argv }) => ({ label, argv })),
  };
}
