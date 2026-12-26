import { GenesisError } from './errors.js';
import { parseStackCityPresentationLines } from './stack-city-presentation.js';
import { parseStackEnvironmentDefaultLines } from './stack-environment-defaults.js';
import { parseStackEnvironmentFileLines } from './stack-environment-files.js';
import { PASSES } from './passes.js';
import { opaqueStackSections } from './stack-section.js';
import { parseStackVerificationLines } from './stack-verification.js';
import { normalizeSource } from './utils.js';

const STACK_PIECE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const RESOURCE_SEMANTIC_PATTERN = /^[a-z][A-Za-z0-9]*$/u;
const ENVIRONMENT_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const STACK_CUSTOMIZATION_TITLE = /^# Stack customization: ([a-z0-9]+(?:-[a-z0-9]+)*)\s*$/u;
const STACK_CUSTOMIZATION_FIELDS = new Map([
  ['Description', 'description'],
  ['Guidance', 'guidance'],
  ['Adoption', 'adoption'],
  ['Post-change', 'postChange'],
  ...PASSES.map(({ section, field }) => [section, field]),
]);
/** The `### <field>` headings a project customization takes, in order: the parser's own list, which `genesis --help` shows. */
export const STACK_CUSTOMIZATION_FIELD_NAMES = Object.freeze([...STACK_CUSTOMIZATION_FIELDS.keys()]);
const CUSTOMIZATION_FIELD_LIST = STACK_CUSTOMIZATION_FIELD_NAMES
  .map((name, index, names) => (index === names.length - 1 ? `or ${name}` : name))
  .join(', ');
const STACK_PIECE_SECTIONS = new Set([
  'Adoption',
  'City regions',
  'Conflicts',
  'Description',
  'Environment defaults',
  'Environment files',
  'Guidance',
  'Indexers',
  'Post-change',
  'Requires',
  'Resources',
  'Skill',
  'Verification',
  ...PASSES.map(({ section }) => section),
]);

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

// A customization is the project's own file: each refusal names it, what to change, and where the grammar is.
function invalidCustomization(piecePath, message) {
  invalid(piecePath, `${piecePath}: ${message} See Project customization in \`genesis --help\`.`);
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

function customizationSections(source, piecePath) {
  const result = { add: {}, override: {} };
  const seenModes = new Set();
  let mode = null;
  let field = null;
  let content = [];

  function finishField() {
    if (!field) return;
    const value = content.join('\n').trim();
    if (!value) {
      invalidCustomization(piecePath, `\`### ${field}\` under \`## ${mode}\` is empty; write its text below it or remove the heading.`);
    }
    result[mode.toLowerCase()][STACK_CUSTOMIZATION_FIELDS.get(field)] = value;
    field = null;
    content = [];
  }

  for (const line of source.split('\n')) {
    if (STACK_CUSTOMIZATION_TITLE.test(line)) continue;
    const modeHeading = line.match(/^##\s+(.+?)\s*$/u);
    if (modeHeading) {
      finishField();
      if (!['Add', 'Override'].includes(modeHeading[1])) {
        invalidCustomization(piecePath, `\`## ${modeHeading[1]}\` is not a customization section; use \`## Override\` or \`## Add\`.`);
      }
      if (seenModes.has(modeHeading[1])) {
        invalidCustomization(piecePath, `has \`## ${modeHeading[1]}\` twice; keep one, with each field below it once.`);
      }
      mode = modeHeading[1];
      seenModes.add(mode);
      continue;
    }
    const fieldHeading = line.match(/^###\s+(.+?)\s*$/u);
    if (fieldHeading) {
      finishField();
      if (!mode) {
        invalidCustomization(piecePath, `\`### ${fieldHeading[1]}\` must be below \`## Override\` or \`## Add\`.`);
      }
      if (!STACK_CUSTOMIZATION_FIELDS.has(fieldHeading[1])) {
        invalidCustomization(piecePath, `\`### ${fieldHeading[1]}\` is not a customization field; use ${CUSTOMIZATION_FIELD_LIST}.`);
      }
      const key = STACK_CUSTOMIZATION_FIELDS.get(fieldHeading[1]);
      if (Object.hasOwn(result[mode.toLowerCase()], key)) {
        invalidCustomization(piecePath, `has \`### ${fieldHeading[1]}\` twice under \`## ${mode}\`; merge them into one.`);
      }
      field = fieldHeading[1];
      continue;
    }
    if (/^#{1,3}\s+/u.test(line)) {
      invalidCustomization(piecePath, `Unknown customization heading \`${line.trim()}\`: after its one \`# Stack customization: <id>\` `
        + 'title come only `## Override` and `## Add`, each with `### <field>` headings.');
    }
    if (field) content.push(line);
    else if (line.trim()) {
      invalidCustomization(piecePath, `has text outside a field, ${JSON.stringify(line.trim())}; put it below a \`### <field>\` `
        + 'heading in `## Override` or `## Add`.');
    }
  }
  finishField();
  if (Object.values(result).every((values) => Object.keys(values).length === 0)) {
    invalidCustomization(piecePath, 'adds or overrides nothing; put `### <field>` text below `## Override` or `## Add`, or delete the file.');
  }
  return result;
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

function skill(all, piecePath) {
  const lines = (all.get('Skill') || []).filter((line) => line.trim());
  if (lines.length === 0) return null;
  const values = {};
  for (const line of lines) {
    const match = line.match(/^- (Package|Path): `([^`\r\n]+)`[ \t]*$/u);
    if (!match) invalid(piecePath, '## Skill entries must be Package or Path.');
    if (match[1] === 'Package') {
      if (values.package || !/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/u.test(match[2])) {
        invalid(piecePath, '## Skill accepts one npm package name.');
      }
      values.package = match[2];
      continue;
    }
    if (
      match[2].includes('\0')
      || match[2].includes('\\')
      || match[2].startsWith('/')
      || match[2].split('/').some((part) => !part || ['.', '..'].includes(part))
    ) {
      invalid(piecePath, '## Skill accepts one relative directory Path.');
    }
    if (values.path) invalid(piecePath, '## Skill accepts one Path.');
    values.path = match[2];
  }
  if (!values.path) invalid(piecePath, '## Skill requires one Path.');
  return {
    package: values.package || null,
    path: values.path,
  };
}

/**
 * A Stack section's resources. A piece's (`piece`) may also fix bindings: the semantics its framework's code reads from
 * exactly the environment names the piece binds them to, which genesis check holds a project's resource to.
 */
export function parseStackResourceLines(lines, {
  path: resourcePath = 'stack resources',
  piece = false,
} = {}) {
  try {
    return parseResourceLines(lines, resourcePath, piece);
  } catch (error) {
    // A project's own `## Resources` is the project Stack's, not a catalogue piece's.
    if (piece || error?.code !== 'STACK_PIECE_INVALID') throw error;
    throw new GenesisError('STACK_RESOURCES_INVALID', error.message, error.details);
  }
}

const RESOURCE_FENCE = '```json genesis-resource';

// The section's resource fences and whether any text stands outside them, read
// line by line: a regular expression rescans the rest of the section from each
// fence that never closes. A fence's content starts at its first line holding
// more than whitespace and ends before the next line starting with ```.
function resourceFences(source) {
  const blocks = [];
  let outside = false;
  let block = null;
  for (let line of source.split('\n')) {
    if (block) {
      if (!block.length && !line.trim()) continue;
      if (!block.length || !line.startsWith('```')) {
        block.push(line);
        continue;
      }
      blocks.push(block.join('\n'));
      block = null;
      // What follows a closing fence on its line is outside it, or opens the next.
      line = line.slice(3);
    }
    const text = line.trimStart();
    if (text.startsWith(RESOURCE_FENCE) && !text.slice(RESOURCE_FENCE.length).trim()) block = [];
    else if (text) outside = true;
  }
  return { blocks, outside: outside || block !== null };
}

function parseResourceLines(lines, resourcePath, piece) {
  if (lines === undefined) return [];
  const source = lines.join('\n').trim();
  if (!source) return [];
  if (source === '- Nothing.') return [];
  const { blocks, outside } = resourceFences(source);
  if (outside || blocks.length === 0) {
    invalid(resourcePath, '## Resources may contain only `json genesis-resource` fenced objects.');
  }
  const parsed = blocks.map((content) => {
    let resource;
    try { resource = JSON.parse(content); } catch (error) {
      invalid(resourcePath, `A Stack resource is invalid JSON: ${error.message}`);
    }
    if (
      !resource
      || typeof resource !== 'object'
      || Array.isArray(resource)
      || Object.keys(resource).some((name) => ![
        'environmentAlternatives',
        'id',
        'kind',
        'optionalBindings',
        ...(piece ? ['fixedBindings'] : []),
      ].includes(name))
      || typeof resource.id !== 'string'
      || !STACK_PIECE_ID_PATTERN.test(resource.id)
      || typeof resource.kind !== 'string'
      || !STACK_PIECE_ID_PATTERN.test(resource.kind)
      || !Array.isArray(resource.environmentAlternatives)
      || resource.environmentAlternatives.length === 0
    ) {
      invalid(resourcePath, 'A Stack resource needs an id, kind, and at least one environment alternative.');
    }
    const optionalBindings = normalizeResourceBindings(
      resource.optionalBindings === undefined ? {} : resource.optionalBindings,
      resourcePath,
      resource.id,
      { allowEmpty: true },
    );
    const optionalSemantics = new Set(Object.keys(optionalBindings));
    const environmentAlternatives = resource.environmentAlternatives.map((alternative) => {
      if (!alternative || typeof alternative !== 'object' || Array.isArray(alternative)) {
        invalid(resourcePath, `Stack resource ${resource.id} has an invalid environment alternative.`);
      }
      const unknown = Object.keys(alternative).filter((name) => (
        !['allowEmpty', 'bindings', 'preferred'].includes(name)
      ));
      const allowEmpty = alternative.allowEmpty === undefined ? [] : alternative.allowEmpty;
      if (
        unknown.length > 0
        || !Array.isArray(allowEmpty)
        || (alternative.preferred !== undefined && typeof alternative.preferred !== 'boolean')
      ) {
        invalid(resourcePath, `Stack resource ${resource.id} has an invalid environment alternative.`);
      }
      const bindings = normalizeResourceBindings(
        alternative.bindings,
        resourcePath,
        resource.id,
      );
      const semantics = Object.keys(bindings);
      if (
        allowEmpty.some((semantic) => !semantics.includes(semantic))
        || allowEmpty.some((semantic) => typeof semantic !== 'string')
        || new Set(allowEmpty).size !== allowEmpty.length
        || semantics.some((semantic) => optionalSemantics.has(semantic))
        || Object.values(bindings).some((name) => Object.values(optionalBindings).includes(name))
      ) {
        invalid(resourcePath, `Stack resource ${resource.id} has an invalid environment alternative.`);
      }
      return {
        allowEmpty: [...allowEmpty].sort(),
        bindings,
        preferred: alternative.preferred === true,
      };
    });
    if (environmentAlternatives.filter(({ preferred }) => preferred).length !== 1) {
      invalid(resourcePath, `Stack resource ${resource.id} needs exactly one preferred environment alternative.`);
    }
    const semanticByEnvironment = new Map(Object.entries(optionalBindings).map(([semantic, name]) => [
      name,
      semantic,
    ]));
    for (const alternative of environmentAlternatives) {
      for (const [semantic, name] of Object.entries(alternative.bindings)) {
        if (semanticByEnvironment.has(name) && semanticByEnvironment.get(name) !== semantic) {
          invalid(resourcePath, `Stack resource ${resource.id} assigns conflicting meanings to ${name}.`);
        }
        semanticByEnvironment.set(name, semantic);
      }
    }
    const fixedBindings = resource.fixedBindings === undefined ? [] : resource.fixedBindings;
    if (!Array.isArray(fixedBindings) || new Set(fixedBindings).size !== fixedBindings.length) {
      invalid(resourcePath, `Stack resource ${resource.id} has invalid fixed bindings.`);
    }
    for (const semantic of fixedBindings) {
      if (![...semanticByEnvironment.values()].includes(semantic)) {
        invalid(resourcePath, `Stack resource ${resource.id} fixes ${semantic}, which it does not bind.`);
      }
    }
    return {
      id: resource.id,
      kind: resource.kind,
      environmentAlternatives,
      optionalBindings,
      ...(piece ? { fixedBindings: [...fixedBindings].sort() } : {}),
    };
  });
  if (new Set(parsed.map(({ id }) => id)).size !== parsed.length) {
    invalid(resourcePath, '## Resources contains a duplicate resource id.');
  }
  return parsed;
}

/**
 * A parsed resource as its `json genesis-resource` declaration: what `stack add` writes into a project and what the
 * catalogue listing gives, without the defaults the parser fills in (an empty allowEmpty, a false preferred, no
 * optional bindings).
 */
export function stackResourceDeclaration(resource) {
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

function normalizeResourceBindings(value, resourcePath, resourceId, {
  allowEmpty = false,
} = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    invalid(resourcePath, `Stack resource ${resourceId} has invalid semantic environment bindings.`);
  }
  const entries = Object.entries(value).sort(([left], [right]) => left.localeCompare(right));
  if (!allowEmpty && entries.length === 0) {
    invalid(resourcePath, `Stack resource ${resourceId} has an empty environment alternative.`);
  }
  if (
    entries.some(([semantic, name]) => (
      !RESOURCE_SEMANTIC_PATTERN.test(semantic)
      || typeof name !== 'string'
      || !ENVIRONMENT_NAME_PATTERN.test(name)
    ))
    || new Set(entries.map(([, name]) => name)).size !== entries.length
  ) {
    invalid(resourcePath, `Stack resource ${resourceId} has invalid semantic environment bindings.`);
  }
  return Object.fromEntries(entries);
}

function resources(all, piecePath) {
  return parseStackResourceLines(all.has('Resources') ? all.get('Resources') : undefined, {
    path: piecePath,
    piece: true,
  });
}

/**
 * Stack pieces are guidance, not a second programming language. Genesis reads
 * only its own small grammar and preserves every other section as opaque data
 * for the consumer that named it.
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
  const guidance = textSection(all, 'Guidance');
  const adoption = textSection(all, 'Adoption');
  const postChange = textSection(all, 'Post-change');
  if (!description) invalid(piecePath, 'Stack piece needs Description.');
  const verificationCommands = parseStackVerificationLines(
    all.get('Verification') || [],
    { path: piecePath },
  );
  const cityPresentation = parseStackCityPresentationLines(
    all.has('City regions') ? all.get('City regions') : undefined,
    { path: piecePath },
  );
  const environmentDefaults = parseStackEnvironmentDefaultLines(
    all.has('Environment defaults') ? all.get('Environment defaults') : undefined,
    { path: piecePath },
  );
  const environmentFiles = parseStackEnvironmentFileLines(
    all.has('Environment files') ? all.get('Environment files') : undefined,
    { path: piecePath },
  );
  return {
    id,
    description,
    guidance,
    adoption,
    postChange,
    requires: idList(all, 'Requires', piecePath, { required: true }),
    conflicts: idList(all, 'Conflicts', piecePath),
    indexers: idList(all, 'Indexers', piecePath),
    skill: skill(all, piecePath),
    resources: resources(all, piecePath),
    verificationCommands: verificationCommands.map(({ line: _line, ...command }) => command),
    cityExclusions: cityPresentation.exclusions,
    cityRegions: cityPresentation.regions,
    environmentDefaults,
    environmentFiles: environmentFiles || [],
    extensions: opaqueStackSections(all, STACK_PIECE_SECTIONS),
    ...Object.fromEntries(PASSES.map(({ section, field }) => [field, textSection(all, section)])),
  };
}

export function parseStackPieceCustomizationSource(value, {
  expectedId,
  path: piecePath = 'stack customization',
} = {}) {
  const source = normalizeSource(value);
  const titles = source.split('\n')
    .map((line) => line.match(STACK_CUSTOMIZATION_TITLE))
    .filter(Boolean);
  if (titles.length !== 1) {
    invalidCustomization(piecePath, `needs exactly one title line, \`# Stack customization: ${expectedId || '<id>'}\`.`);
  }
  const id = normalizeStackPieceId(titles[0][1]);
  if (expectedId && id !== expectedId) {
    invalidCustomization(piecePath, `must be titled \`# Stack customization: ${expectedId}\`, the component it is named for, not ${id}.`);
  }
  return {
    id,
    ...customizationSections(source, piecePath),
  };
}

function customizedText(original, override, addition) {
  return [override ?? original, addition].filter(Boolean).join('\n\n');
}

export function applyStackPieceCustomization(piece, customization) {
  return {
    ...piece,
    description: customizedText(
      piece.description,
      customization.override.description,
      customization.add.description,
    ),
    guidance: customizedText(
      piece.guidance,
      customization.override.guidance,
      customization.add.guidance,
    ),
    adoption: customizedText(
      piece.adoption,
      customization.override.adoption,
      customization.add.adoption,
    ),
    postChange: customizedText(
      piece.postChange,
      customization.override.postChange,
      customization.add.postChange,
    ),
    ...Object.fromEntries(PASSES.map(({ field }) => [
      field,
      customizedText(piece[field], customization.override[field], customization.add[field]),
    ])),
  };
}
