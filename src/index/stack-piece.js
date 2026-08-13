import { GenesisError } from './errors.js';
import { parseStackCommandLines } from './stack-command.js';
import { normalizeSource, sha256 } from './utils.js';

const STACK_PIECE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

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

function invalid(piecePath, message, details = {}) {
  throw new GenesisError('STACK_PIECE_INVALID', message, { path: piecePath, ...details });
}

function sections(source) {
  const lines = source.split('\n');
  const result = new Map();
  let current = null;
  for (let index = 0; index < lines.length; index += 1) {
    const heading = lines[index].match(/^##\s+(.+?)\s*$/u);
    if (heading) {
      current = heading[1];
      if (!result.has(current)) result.set(current, []);
    } else if (current) result.get(current).push(lines[index]);
  }
  return result;
}

function textSection(all, name) {
  return (all.get(name) || []).join('\n').trim();
}

function idList(all, name, piecePath, { required = false } = {}) {
  const lines = (all.get(name) || []).filter((line) => line.trim());
  if (lines.length === 0) {
    if (required) invalid(piecePath, `Stack piece requires ## ${name}.`);
    return [];
  }
  if (lines.length === 1 && /^- Nothing\.[ \t]*$/u.test(lines[0])) return [];
  const ids = lines.map((line) => {
    const match = line.match(/^- `([a-z0-9]+(?:-[a-z0-9]+)*)`[ \t]*$/u);
    if (!match) invalid(piecePath, `## ${name} must list backticked component ids or \`- Nothing.\`.`);
    return match[1];
  });
  if (new Set(ids).size !== ids.length) invalid(piecePath, `## ${name} contains a duplicate id.`);
  return ids;
}

function knowledge(all, piecePath) {
  const lines = (all.get('Knowledge') || []).filter((line) => line.trim());
  if (lines.length === 0) return null;
  const values = {};
  for (const line of lines) {
    const match = line.match(/^- (Package|Skill|Reference): `([^`\r\n]+)`[ \t]*$/u);
    if (!match) invalid(piecePath, '## Knowledge entries must be Package, Skill, or Reference.');
    if (match[1] === 'Package') {
      if (values.package || !/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/u.test(match[2])) {
        invalid(piecePath, '## Knowledge accepts one npm package name.');
      }
      values.package = match[2];
      continue;
    }
    if (match[2].includes('\0') || match[2].startsWith('/') || match[2].split('/').includes('..')) {
      invalid(piecePath, '## Knowledge accepts relative Skill and Reference paths only.');
    }
    const key = match[1] === 'Skill' ? 'skill' : 'references';
    if (key === 'skill') {
      if (values.skill) invalid(piecePath, '## Knowledge accepts one Skill path.');
      values.skill = match[2];
    } else {
      values.references ||= [];
      values.references.push(match[2]);
    }
  }
  if (!values.skill) invalid(piecePath, '## Knowledge references require one Skill path.');
  return Object.freeze({
    package: values.package || null,
    skill: values.skill,
    references: Object.freeze(values.references || []),
  });
}

function resources(all, piecePath) {
  const source = textSection(all, 'Resources');
  if (!source) return [];
  const blocks = [...source.matchAll(/```json genesis-resource\s*\n([\s\S]*?)\n```/gu)];
  const outside = source.replace(/```json genesis-resource\s*\n[\s\S]*?\n```/gu, '').trim();
  if (outside || blocks.length === 0) {
    invalid(piecePath, '## Resources may contain only `json genesis-resource` fenced objects.');
  }
  const parsed = blocks.map((match) => {
    let resource;
    try { resource = JSON.parse(match[1]); } catch (error) {
      invalid(piecePath, `A Stack resource is invalid JSON: ${error.message}`);
    }
    if (
      !resource
      || typeof resource.id !== 'string'
      || !STACK_PIECE_ID_PATTERN.test(resource.id)
      || !Array.isArray(resource.environmentAlternatives)
      || resource.environmentAlternatives.length === 0
    ) {
      invalid(piecePath, 'A Stack resource needs an id and at least one environment alternative.');
    }
    const environmentAlternatives = resource.environmentAlternatives.map((alternative) => {
      const required = alternative?.required;
      const allowEmpty = alternative?.allowEmpty || [];
      if (
        !Array.isArray(required)
        || !Array.isArray(allowEmpty)
      ) {
        invalid(piecePath, `Stack resource ${resource.id} has an invalid environment alternative.`);
      }
      const names = [...required, ...allowEmpty];
      if (
        required.length === 0
        || names.some((name) => typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name))
        || allowEmpty.some((name) => !required.includes(name))
        || new Set(required).size !== required.length
        || new Set(allowEmpty).size !== allowEmpty.length
      ) invalid(piecePath, `Stack resource ${resource.id} has an invalid environment alternative.`);
      return Object.freeze({ required: Object.freeze([...required]), allowEmpty: Object.freeze([...allowEmpty]) });
    });
    return Object.freeze({ id: resource.id, environmentAlternatives: Object.freeze(environmentAlternatives) });
  });
  if (new Set(parsed.map(({ id }) => id)).size !== parsed.length) {
    invalid(piecePath, '## Resources contains a duplicate resource id.');
  }
  return parsed;
}

/**
 * Stack pieces are guidance, not a second programming language. Genesis reads
 * only the few sections it uses and deliberately ignores explanatory sections.
 */
export function parseStackPieceSource(value, {
  expectedId,
  path: piecePath = 'stack piece',
} = {}) {
  const source = normalizeSource(value);
  const title = source.match(/^# Stack piece: ([a-z0-9]+(?:-[a-z0-9]+)*)\s*$/mu);
  if (!title) invalid(piecePath, 'Stack piece needs `# Stack piece: piece-id`.');
  const id = normalizeStackPieceId(title[1]);
  if (expectedId && id !== expectedId) invalid(piecePath, `Stack piece id must be ${expectedId}.`);
  const all = sections(source);
  const description = textSection(all, 'Description');
  const deslop = textSection(all, 'Deslop');
  if (!description || !deslop) invalid(piecePath, 'Stack piece needs Description and Deslop guidance.');
  const commands = parseStackCommandLines(all.get('Commands') || [], { path: piecePath });
  return Object.freeze({
    id,
    sourceHash: sha256(source),
    description,
    requires: Object.freeze(idList(all, 'Requires', piecePath, { required: true })),
    conflicts: Object.freeze(idList(all, 'Conflicts', piecePath)),
    knowledge: knowledge(all, piecePath),
    resources: Object.freeze(resources(all, piecePath)),
    commands: Object.freeze(commands.map(({ line: _line, ...command }) => Object.freeze(command))),
    deslop,
  });
}
