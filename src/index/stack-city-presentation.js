import { GenesisError } from './errors.js';

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const IGNORE_LINE = /^- Ignore `([^`]+)`[ \t]*$/u;
const MATCH_LINE = /^- Match `([^`]+)` as `([^`]+)`: `([^`]+)\/\*\*`[ \t]*$/u;
const FALLBACK_LINE = /^- Fallback `([^`]+)` as `([^`]+)`[ \t]*$/u;
const REGEXP_SPECIAL = /[.+^${}()|[\]\\]/u;
const compiledGlobPatterns = new Map();

function invalid(piecePath, message, code = 'STACK_PIECE_INVALID') {
  throw new GenesisError(code, message, { path: piecePath });
}

function normalizedPrefix(value, piecePath) {
  const prefix = String(value || '').trim();
  if (
    !prefix
    || prefix.startsWith('/')
    || prefix.includes('\\')
    || /[*?\[\]{}!]/u.test(prefix)
    || prefix.split('/').some((segment) => !segment || ['.', '..'].includes(segment))
  ) {
    invalid(piecePath, '## City regions match paths must be canonical project-relative prefixes.');
  }
  return prefix;
}

function normalizedGlob(value, piecePath, { code, section = 'City regions' } = {}) {
  const pattern = String(value || '').trim();
  if (
    !pattern
    || pattern.startsWith('/')
    || pattern.includes('\\')
    || pattern.includes('***')
    || /[?\[\]{}!]/u.test(pattern)
    || pattern.split('/').some((segment) => !segment || ['.', '..'].includes(segment))
  ) {
    invalid(
      piecePath,
      `## ${section} ignore patterns must be canonical project-relative globs using only * and ** wildcards.`,
      code,
    );
  }
  return pattern;
}

function regionIdentity(id, title, piecePath) {
  if (!ID_PATTERN.test(id)) {
    invalid(piecePath, '## City regions ids must use lowercase letters, digits, and single hyphens.');
  }
  if (!title.trim()) invalid(piecePath, '## City regions titles must not be empty.');
  return { id, title: title.trim() };
}

function globExpression(pattern) {
  if (compiledGlobPatterns.has(pattern)) return compiledGlobPatterns.get(pattern);
  let expression = '^';
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (character === '*' && pattern[index + 1] === '*') {
      if (pattern[index + 2] === '/') {
        expression += '(?:[^/]+/)*';
        index += 2;
      } else {
        expression += '.*';
        index += 1;
      }
    } else if (character === '*') {
      expression += '[^/]*';
    } else {
      expression += REGEXP_SPECIAL.test(character) ? `\\${character}` : character;
    }
  }
  const compiled = new RegExp(`${expression}$`, 'u');
  compiledGlobPatterns.set(pattern, compiled);
  return compiled;
}

export function cityPathExcluded(filePath, exclusions = []) {
  return exclusions.some((pattern) => globExpression(pattern).test(filePath));
}

/**
 * A City presentation declaration is one complete, ordered contract. Ignore
 * globs remove non-product files before Machine City is emitted. Matching
 * prefixes are explicit Stack facts; one final fallback owns every remaining
 * path. Genesis resolves both region and campus placement, so renderers never
 * classify or filter repository paths.
 */
export function parseStackCityPresentationLines(lines, { path = 'stack piece' } = {}) {
  if (lines === undefined) return { exclusions: [], regions: [] };
  const content = lines.filter((line) => line.trim());
  if (content.length === 0 || (content.length === 1 && content[0].trim() === '- Nothing.')) {
    return { exclusions: [], regions: [] };
  }
  const exclusions = [];
  const regions = [];
  let regionDeclarationStarted = false;
  content.forEach((line, index) => {
    const ignore = line.match(IGNORE_LINE);
    if (ignore) {
      if (regionDeclarationStarted) {
        invalid(path, '## City regions Ignore entries must precede Match and Fallback entries.');
      }
      exclusions.push(normalizedGlob(ignore[1], path));
      return;
    }
    regionDeclarationStarted = true;
    const match = line.match(MATCH_LINE);
    if (match) {
      const identity = regionIdentity(match[1], match[2], path);
      regions.push({
        ...identity,
        fallback: false,
        pathPrefix: normalizedPrefix(match[3], path),
      });
      return;
    }
    const fallback = line.match(FALLBACK_LINE);
    if (fallback) {
      if (index !== content.length - 1) {
        invalid(path, '## City regions fallback must be the final declaration.');
      }
      regions.push({
        ...regionIdentity(fallback[1], fallback[2], path),
        fallback: true,
        pathPrefix: null,
      });
      return;
    }
    invalid(
      path,
      '## City regions entries must use Ignore with a glob, Match with an id, title, and path/**, or one final Fallback.',
    );
  });
  if (new Set(exclusions).size !== exclusions.length) {
    invalid(path, '## City regions contains a duplicate ignore pattern.');
  }
  if (new Set(regions.map(({ id }) => id)).size !== regions.length) {
    invalid(path, '## City regions contains a duplicate region id.');
  }
  const matches = regions.filter(({ fallback }) => !fallback);
  if (new Set(matches.map(({ pathPrefix }) => pathPrefix)).size !== matches.length) {
    invalid(path, '## City regions contains a duplicate path prefix.');
  }
  if (regions.filter(({ fallback }) => fallback).length !== 1) {
    invalid(path, '## City regions requires exactly one final fallback.');
  }
  for (const [index, left] of matches.entries()) {
    if (matches.slice(index + 1).some((right) => (
      left.pathPrefix.startsWith(`${right.pathPrefix}/`)
      || right.pathPrefix.startsWith(`${left.pathPrefix}/`)
    ))) {
      invalid(path, '## City regions match prefixes must not overlap.');
    }
  }
  return { exclusions, regions };
}

/**
 * A project's own `## City exclusions` section removes paths no selected
 * component can know about, such as example fixtures. It uses the City regions
 * Ignore grammar and adds to the component exclusions.
 */
export function parseProjectCityExclusionLines(lines, { path }) {
  if (lines === undefined) return [];
  const content = lines.filter((line) => line.trim());
  if (content.length === 1 && content[0].trim() === '- Nothing.') return [];
  const options = { code: 'STACK_INVALID', section: 'City exclusions' };
  const exclusions = content.map((line) => {
    const ignore = line.match(IGNORE_LINE);
    if (!ignore) invalid(path, '## City exclusions entries must each be one Ignore with a glob.', options.code);
    return normalizedGlob(ignore[1], path, options);
  });
  if (exclusions.length === 0 || new Set(exclusions).size !== exclusions.length) {
    invalid(path, '## City exclusions needs distinct Ignore entries or `- Nothing.`.', options.code);
  }
  return exclusions;
}

export function composeStackCityPresentation(components = []) {
  const owners = components.filter((component) => (
    component.cityRegions.length > 0 || component.cityExclusions.length > 0
  ));
  if (owners.length === 0) return { exclusions: [], regions: [] };
  if (owners.length > 1) {
    throw new GenesisError(
      'STACK_CITY_PRESENTATION_AMBIGUOUS',
      `Stack components ${owners.map(({ id }) => id).join(', ')} declare competing City presentation contracts.`,
      { components: owners.map(({ id }) => id) },
    );
  }
  return {
    exclusions: [...owners[0].cityExclusions],
    regions: owners[0].cityRegions.map((region) => ({
      ...region,
      component: owners[0].id,
    })),
  };
}
