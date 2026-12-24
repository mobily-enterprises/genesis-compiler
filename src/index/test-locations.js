import { GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import { visiblePaths } from './project-files.js';
import { readStack } from './stack.js';
import { normalizeRelative } from './utils.js';

const LOCATION_LINE = /^- `([^`]+)`$/u;

function canonical(location) {
  try { return normalizeRelative(location); } catch { return null; }
}

// The project's declared test locations: `## Test locations` in genesis/stack.md, each a backticked project-relative
// file or folder (ending in `/`), or `- Nothing.`. Null when the section is absent.
function testLocations(stack) {
  const section = stack.extensions.find(({ name }) => name === 'Test locations');
  if (!section) return null;
  const lines = section.lines.map((line) => line.trim()).filter(Boolean);
  if (lines.length === 1 && lines[0] === '- Nothing.') return [];
  return lines.map((line) => {
    const location = LOCATION_LINE.exec(line)?.[1];
    // Only a canonical path can match the paths Git lists: no `./`, `//`, `.` or `..` segment, nothing absolute, and a
    // folder's one trailing `/` (normalizing keeps it, and folds a doubled one).
    if (!location || canonical(location) !== location) {
      throw new GenesisError('TEST_LOCATIONS_INVALID', `genesis/stack.md \`## Test locations\`: "${line}" is not an entry; write each as - \`path/to/file\` or - \`path/to/folder/\`, or the one line - Nothing.`);
    }
    return location;
  });
}

/** Whether a project file is at or below one of the declared test locations, whether or not it is still there. */
export const atTestLocation = (locations, file) => locations.some((location) => (location.endsWith('/') ? file.startsWith(location) : file === location));

/**
 * The project's test files, as its Stack declares them: the Git-visible files (tracked, and untracked but not ignored)
 * at or below each `## Test locations` entry. The Review pass leaves exactly these out of its ledger, so a
 * host writing that ledger asks here rather than deriving tests from names. `declared` is false, with no files,
 * when the project declares no locations: Review then judges the whole suite, as it did before.
 */
export async function inspectProjectTests({ projectRoot, rootMode = 'repository', stackPackages = [] } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Tests' });
  const locations = testLocations(await readStack(root, { stackPackages }));
  if (locations === null) return { declared: false, locations: [], files: [] };
  const visible = await visiblePaths(root);
  // A folder written without its `/` would be read as a file and match nothing.
  for (const location of locations) {
    if (!location.endsWith('/') && !visible.includes(location) && visible.some((file) => file.startsWith(`${location}/`))) {
      throw new GenesisError('TEST_LOCATIONS_INVALID', `genesis/stack.md \`## Test locations\`: \`${location}\` is a folder; `
        + `add its trailing \`/\`: - \`${location}/\`.`);
    }
  }
  return { declared: true, locations, files: visible.filter((file) => atTestLocation(locations, file)) };
}
