import { GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import { visiblePaths } from './project-files.js';
import { readStack } from './stack.js';

const LOCATION_LINE = /^- `([^`]+)`$/u;

// The project's declared test locations: `## Test locations` in genesis/stack.md, each a backticked project-relative
// file or folder (ending in `/`), or `- Nothing.`. Null when the section is absent.
function testLocations(stack) {
  const section = stack.extensions.find(({ name }) => name === 'Test locations');
  if (!section) return null;
  const lines = section.lines.map((line) => line.trim()).filter(Boolean);
  if (lines.length === 1 && lines[0] === '- Nothing.') return [];
  return lines.map((line) => {
    const location = LOCATION_LINE.exec(line)?.[1];
    if (!location || location.startsWith('/') || location.split('/').includes('..') || location === '.') {
      throw new GenesisError('TEST_LOCATIONS_INVALID', `genesis/stack.md \`## Test locations\`: "${line}" is not an entry; write each as - \`path/to/file\` or - \`path/to/folder/\`, or the one line - Nothing.`);
    }
    return location;
  });
}

/**
 * The project's test files, as its Stack declares them: the Git-visible files (tracked, and untracked but not ignored)
 * at or below each `## Test locations` entry. The Review pass leaves exactly these out of its deep run's inventory, so a
 * host checking that inventory asks here rather than deriving tests from names. `declared` is false, with no files,
 * when the project declares no locations: Review then judges the whole suite, as it did before.
 */
export async function inspectProjectTests({ projectRoot, rootMode = 'repository', stackPackages = [] } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Tests' });
  const locations = testLocations(await readStack(root, { stackPackages }));
  if (locations === null) return { declared: false, locations: [], files: [] };
  const covers = (file) => locations.some((location) => (location.endsWith('/') ? file.startsWith(location) : file === location));
  return { declared: true, locations, files: (await visiblePaths(root)).filter(covers) };
}
