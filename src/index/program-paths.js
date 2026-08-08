const PROGRAM_PREFIX = 'genesis/';

export const SEED_PATH = 'genesis/seed.md';
export const STACK_PATH = 'genesis/stack.md';
export const TYPES_PATH = 'genesis/types.md';

export const RESERVED_PROGRAM_PATHS = Object.freeze([
  Object.freeze({
    discoverable: false,
    path: SEED_PATH,
    projectable: false,
    realizable: false,
    role: 'seed-input',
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

export function isProjectableProgramPath(value) {
  if (!isGenesisMarkdownPath(value)) return false;
  const entry = reservedEntry(value);
  return entry ? value === entry.path && entry.projectable : true;
}

export function isReservedProgramPath(value) {
  return programPathRole(value) !== null;
}
