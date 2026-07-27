const RECIPES = Object.freeze([
  Object.freeze({
    id: 'web-application',
    description: 'The current default full-stack web application: JSKIT with MySQL.',
    pieces: Object.freeze(['jskit-mysql']),
  }),
]);

const PIECE_ALIASES = Object.freeze([
  Object.freeze({
    id: 'jskit',
    patterns: Object.freeze([
      /\bjskit(?:-ai)?\b/iu,
      /\bvue(?:\.js)?\b/iu,
    ]),
  }),
  Object.freeze({
    id: 'mysql',
    patterns: Object.freeze([
      /\bmysql\b/iu,
    ]),
  }),
  Object.freeze({
    id: 'nodejs',
    patterns: Object.freeze([
      /\bnode(?:\.js|js)?\b/iu,
    ]),
  }),
]);

const WEB_INTENT = /\b(?:web[ \t-]*(?:app|application|site)|website)\b/iu;
const EXPLICIT_TECHNOLOGY_CUE = /\b(?:built|implemented|written|powered)[ \t-]+(?:in|with|using)\b|\b(?:framework|runtime|database|toolchain|platform|library)[ \t:-]+|\b(?:use|using)[ \t]+/iu;
const MECHANICAL_FILLER = new Set([
  'a',
  'an',
  'and',
  'app',
  'application',
  'as',
  'backend',
  'build',
  'create',
  'database',
  'for',
  'frontend',
  'javascript',
  'make',
  'module',
  'modules',
  'on',
  'project',
  'running',
  'stack',
  'the',
  'use',
  'using',
  'web',
  'website',
  'with',
]);

export function builtinStackRecipes() {
  return RECIPES.map((recipe) => ({
    ...recipe,
    pieces: [...recipe.pieces],
  }));
}

export function stackRecipeById(id) {
  return RECIPES.find((recipe) => recipe.id === id) || null;
}

function explicitPieces(provided) {
  return PIECE_ALIASES
    .filter((entry) => entry.patterns.some((pattern) => pattern.test(provided)))
    .map((entry) => entry.id);
}

function unmatchedTechnologyWords(provided) {
  let residual = provided.normalize('NFKC').toLowerCase();
  for (const entry of PIECE_ALIASES) {
    for (const pattern of entry.patterns) {
      const flags = [...new Set(`${pattern.flags}g`.split(''))].join('');
      residual = residual.replace(new RegExp(pattern.source, flags), ' ');
    }
  }
  return residual
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim()
    .split(/\s+/u)
    .filter(Boolean)
    .filter((word) => !MECHANICAL_FILLER.has(word));
}

function integrationSelection(ids) {
  const selected = new Set(ids);
  if (selected.has('jskit') && selected.has('mysql')) {
    selected.delete('jskit');
    selected.delete('mysql');
    selected.add('jskit-mysql');
  }
  return [...selected].sort();
}

export function deterministicStackIntent(provided) {
  const matched = explicitPieces(provided);
  const unmatched = unmatchedTechnologyWords(provided);
  if (matched.length > 0 && unmatched.length === 0) {
    if (WEB_INTENT.test(provided)) {
      return {
        method: 'registered-default',
        recipe: 'web-application',
        pieces: [],
        unknown: [],
        reason: 'Selected the registered web recipe after mechanically matching every explicitly named technology.',
      };
    }
    return {
      method: 'registered-alias',
      recipe: null,
      pieces: integrationSelection(matched),
      unknown: [],
      reason: 'Matched explicitly named registered technologies.',
    };
  }

  if (
    WEB_INTENT.test(provided)
    && unmatched.length === 0
    && !EXPLICIT_TECHNOLOGY_CUE.test(provided)
  ) {
    return {
      method: 'registered-default',
      recipe: 'web-application',
      pieces: [],
      unknown: [],
      reason: 'Selected the registered default recipe for an otherwise unconstrained web application.',
    };
  }

  return null;
}
