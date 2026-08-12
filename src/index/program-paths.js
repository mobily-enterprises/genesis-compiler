const PROGRAM_PREFIX = 'genesis/';

const IMPLEMENTATION_MIRROR_DIRECTORIES = new Set([
  'app',
  'apps',
  'bin',
  'build',
  'dist',
  'lib',
  'libs',
  'node_modules',
  'package',
  'packages',
  'public',
  'source',
  'src',
  'test',
  'tests',
  'vendor',
]);

const IMPLEMENTATION_FILE_SUFFIX = /\.(?:astro|c|cc|cjs|clj|cljs|coffee|cpp|cs|cshtml|css|cxx|dart|eex|elm|env|ex|exs|fs|fsx|go|gql|graphql|h|handlebars|hbs|heex|hpp|htm|html|ini|java|js|json|jsx|kt|kts|less|lock|lua|mjs|php|pl|pm|proto|py|r|razor|rb|rs|sass|scala|scss|sh|sql|svelte|swift|toml|ts|tsx|vue|wasm|xml|yaml|yml)(?:\.md)?$/u;

export const BLUEPRINT_PATH = 'genesis/blueprint.md';
export const STACK_PATH = 'genesis/stack.md';
export const TYPES_PATH = 'genesis/types.md';

export const RESERVED_PROGRAM_PATHS = Object.freeze([
  Object.freeze({
    discoverable: false,
    path: BLUEPRINT_PATH,
    projectable: false,
    realizable: false,
    role: 'blueprint-input',
  }),
  Object.freeze({
    discoverable: false,
    path: STACK_PATH,
    projectable: false,
    realizable: false,
    role: 'stack-authority',
  }),
  Object.freeze({
    discoverable: true,
    path: TYPES_PATH,
    projectable: true,
    realizable: false,
    role: 'shared-types',
  }),
]);

function reservedEntry(value) {
  return RESERVED_PROGRAM_PATHS.find((entry) => (
    value === entry.path || value.startsWith(`${entry.path}/`)
  )) || null;
}

export function programPathRole(value) {
  return reservedEntry(value)?.role || null;
}

export function isGenesisMarkdownPath(value) {
  return typeof value === 'string'
    && value.startsWith(PROGRAM_PREFIX)
    && value.length > PROGRAM_PREFIX.length
    && value.endsWith('.md')
    && !value.includes('\\')
    && !value.split('/').some((segment) => segment === '.' || segment === '..');
}

export function isDiscoverableProgramPath(value) {
  if (!isGenesisMarkdownPath(value)) return false;
  const entry = reservedEntry(value);
  return entry ? value === entry.path && entry.discoverable : true;
}

export function isOrdinaryProgramModulePath(value) {
  return isGenesisMarkdownPath(value) && programPathRole(value) === null;
}

/**
 * Blueprint-first authoring uses semantic Program identities. Existing projects may
 * still contain target-bound compatibility paths, so discovery and parsing do
 * not use this narrower predicate.
 */
export function isNeutralProgramProposalPath(value) {
  if (!isDiscoverableProgramPath(value)) return false;
  if (value === TYPES_PATH) return true;
  const relative = value.slice(PROGRAM_PREFIX.length);
  const segments = relative.split('/');
  if (relative.endsWith('.md.md')) return false;
  if (segments.slice(0, -1).some((segment) => (
    IMPLEMENTATION_MIRROR_DIRECTORIES.has(segment)
  ))) return false;
  return !segments.some((segment) => IMPLEMENTATION_FILE_SUFFIX.test(segment));
}

export function isProjectableProgramPath(value) {
  if (!isGenesisMarkdownPath(value)) return false;
  const entry = reservedEntry(value);
  return entry ? value === entry.path && entry.projectable : true;
}

export function isReservedProgramPath(value) {
  return programPathRole(value) !== null;
}
