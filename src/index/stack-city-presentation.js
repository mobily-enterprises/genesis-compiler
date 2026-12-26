import { GenesisError } from './errors.js';

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const IGNORE_LINE = /^- Ignore `([^`]+)`[ \t]*$/u;
const MATCH_LINE = /^- Match `([^`]+)` as `([^`]+)`: `([^`]+)\/\*\*`[ \t]*$/u;
const FALLBACK_LINE = /^- Fallback `([^`]+)` as `([^`]+)`[ \t]*$/u;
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

// A City glob's steps: a literal character, `*` (text within one folder),
// `**/` (any number of whole folders) or any other `**` (any text).
const NAME_TEXT = Symbol('name text');
const FOLDERS = Symbol('folders');
const ANY_TEXT = Symbol('any text');

function globSteps(pattern) {
  if (compiledGlobPatterns.has(pattern)) return compiledGlobPatterns.get(pattern);
  const steps = [];
  for (let index = 0; index < pattern.length; index += 1) {
    if (pattern[index] === '*' && pattern[index + 1] === '*') {
      const folders = pattern[index + 2] === '/';
      steps.push(folders ? FOLDERS : ANY_TEXT);
      index += folders ? 2 : 1;
    } else {
      steps.push(pattern[index] === '*' ? NAME_TEXT : pattern[index]);
    }
  }
  compiledGlobPatterns.set(pattern, steps);
  return steps;
}

// Follows every way the pattern can read the path at once, one path character
// at a time, so a match costs the path's length times the pattern's: a regular
// expression backtracks through every split of the path between several `**`,
// and a project's glob reaches every indexed path.
function globMatches(steps, filePath) {
  // at[step]: the path read so far can be followed by `step`; inFolder[step]:
  // it ends inside a folder name of the `**/` at `step`.
  let at = new Uint8Array(steps.length + 1);
  let inFolder = new Uint8Array(steps.length);
  let nextAt = new Uint8Array(steps.length + 1);
  let nextInFolder = new Uint8Array(steps.length);
  // A wildcard may match nothing, so reaching it also reaches the step after.
  const reach = (positions, step) => {
    for (let index = step; !positions[index]; index += 1) {
      positions[index] = 1;
      if (index === steps.length || typeof steps[index] === 'string') break;
    }
  };
  reach(at, 0);
  for (let index = 0; index < filePath.length; index += 1) {
    const character = filePath[index];
    nextAt.fill(0);
    nextInFolder.fill(0);
    for (let step = 0; step < steps.length; step += 1) {
      if (inFolder[step]) {
        if (character === '/') reach(nextAt, step);
        else nextInFolder[step] = 1;
      }
      if (!at[step]) continue;
      const kind = steps[step];
      if (kind === ANY_TEXT || (kind === NAME_TEXT && character !== '/')) reach(nextAt, step);
      else if (kind === FOLDERS) { if (character !== '/') nextInFolder[step] = 1; }
      else if (kind === character) reach(nextAt, step + 1);
    }
    [at, nextAt] = [nextAt, at];
    [inFolder, nextInFolder] = [nextInFolder, inFolder];
  }
  return at[steps.length] === 1;
}

export function cityPathExcluded(filePath, exclusions = []) {
  return exclusions.some((pattern) => globMatches(globSteps(pattern), filePath));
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
