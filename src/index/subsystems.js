import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { inspectionRoot } from './git.js';
import { readStack } from './stack.js';
import { GenesisError } from './errors.js';
import { normalizeRelative, sha256, stableJson } from './utils.js';

export const SUBSYSTEMS_PATH = 'genesis/subsystems.md';
export const EMPTY_SUBSYSTEMS_SOURCE = '# Subsystems\n\n- Nothing.\n';

/** The subsystem whose directory holds `file`: the deepest Source directory containing it, `.` holding the rest. */
export function subsystemOwning(subsystems, file) {
  return subsystems
    .filter((entry) => entry.sourceRoot === '.' || file.startsWith(`${entry.sourceRoot}/`))
    .sort((left, right) => (right.sourceRoot === '.' ? 0 : right.sourceRoot.length) - (left.sourceRoot === '.' ? 0 : left.sourceRoot.length))[0];
}

/**
 * The project's subsystem map. The default `rootMode: 'repository'` discovers the enclosing Git worktree; `'directory'`
 * reads an explicit absolute directory the caller knows is the project root, starting no Git process.
 */
export async function inspectSubsystems({ projectRoot = process.cwd(), rootMode = 'repository', stackPackages = [] } = {}) {
  return inspectSubsystemsAtRoot(await inspectionRoot({ projectRoot, rootMode, subject: 'Subsystems' }), { stackPackages });
}

/** The subsystem map of a resolved project root. Table identities are declarations, never database queries or SQL identifiers. */
// The map's Tables are checked against the Stack read with the caller's Stack packages, as its own Stack read was.
export async function inspectSubsystemsAtRoot(projectRoot, { stackPackages = [] } = {}) {
  let source;
  try { source = await readFile(path.join(projectRoot, SUBSYSTEMS_PATH), 'utf8'); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { contract: 'genesis.subsystems.v0', status: 'missing', path: SUBSYSTEMS_PATH, subsystems: [] };
  }
  const invalid = (message) => { throw new GenesisError('SUBSYSTEMS_INVALID', `${SUBSYSTEMS_PATH}: ${message}`); };
  const lines = source.replace(/\r\n?/gu, '\n').trim().split('\n');
  if (lines.shift() !== '# Subsystems') invalid('Expected # Subsystems.');
  const subsystems = [];
  let current;
  let section;
  const sections = new Set();
  const finish = () => {
    if (!current) return;
    if (!current.description.trim() || !['source', 'program', 'dataOwned', 'dataUsed'].every(key => sections.has(key))) invalid(`Subsystem ${current.id} needs a responsibility and Source, Program, Data owned, Data used sections.`);
    if (current.sourceRoot === undefined) invalid(`Subsystem ${current.id} Source requires one Directory.`);
    current.description = current.description.trim();
    subsystems.push(current);
  };
  const empty = lines.join('\n').trim() === '- Nothing.';
  if (!empty && !lines.some((line) => line.trim())) invalid('An empty map must say - Nothing.');
  if (!empty) for (const line of lines) {
    if (!line.trim()) {
      if (current && !section) current.description += '\n';
      continue;
    }
    const heading = line.match(/^## `([a-z0-9]+(?:-[a-z0-9]+)*)` (\S.*)$/u);
    if (heading) {
      finish();
      current = { id: heading[1], title: heading[2], description: '', program: [], dataOwned: [], dataUsed: [] };
      section = null;
      sections.clear();
      continue;
    }
    if (!current) invalid('Expected a subsystem heading or - Nothing.');
    const sectionHeading = line.match(/^### (Source|Program|Data owned|Data used)$/u);
    if (sectionHeading) {
      section = { Source: 'source', Program: 'program', 'Data owned': 'dataOwned', 'Data used': 'dataUsed' }[sectionHeading[1]];
      if (sections.has(section)) invalid(`Duplicate ${sectionHeading[1]} section.`);
      sections.add(section);
      continue;
    }
    if (line.startsWith('#')) invalid(`Unexpected heading: ${line}`);
    if (!section) { current.description += `${line}\n`; continue; }
    if (section === 'source') {
      const match = line.match(/^- Directory `([^`]+)`$/u);
      const directory = match?.[1];
      if (!directory || current.sourceRoot !== undefined || directory.includes('\0') || directory.includes('\\') || directory.startsWith('/') || (directory !== '.' && directory.split('/').some(part => !part || part === '.' || part === '..'))) invalid('Source requires exactly one canonical project-relative Directory.');
      current.sourceRoot = directory;
      continue;
    }
    if (line === '- Nothing.') {
      if (current[section].length || current[`${section}Empty`]) invalid('Nothing must be the only section entry.');
      current[`${section}Empty`] = true;
      continue;
    }
    if (current[`${section}Empty`]) invalid('Nothing must be the only section entry.');
    if (section === 'program') {
      const match = line.match(/^- `([^`]+)`$/u);
      if (!match || !/^genesis\/program\/[a-z0-9-]+(?:\/[a-z0-9-]+)*\.md$/u.test(match[1]) || normalizeRelative(match[1]) !== match[1]) invalid(`Invalid Program reference: ${line}`);
      current.program.push(match[1]);
    } else {
      const match = line.match(/^- Table `([^`]+)` `([^`]+)` `([^`]+)`$/u);
      if (!match) invalid(`Expected Table resource, schema, and table: ${line}`);
      current[section].push({ resource: match[1], schema: match[2], table: match[3] });
    }
  }
  finish();
  const ids = new Set();
  const programs = new Set();
  const owners = new Map();
  const roots = new Set();
  for (const subsystem of subsystems) {
    if (ids.has(subsystem.id)) invalid(`Duplicate subsystem ${subsystem.id}.`);
    ids.add(subsystem.id);
    if (subsystem.sourceRoot !== undefined) {
      if (roots.has(subsystem.sourceRoot)) invalid(`Directory has multiple subsystem owners: ${subsystem.sourceRoot}.`);
      roots.add(subsystem.sourceRoot);
    }
    for (const key of ['program', 'dataOwned', 'dataUsed']) {
      if (!subsystem[key].length && !subsystem[`${key}Empty`]) invalid(`${subsystem.id}: empty sections must say - Nothing.`);
      delete subsystem[`${key}Empty`];
      const entries = subsystem[key].map((entry) => JSON.stringify(entry));
      if (new Set(entries).size !== entries.length) invalid(`${subsystem.id}: duplicate ${key} entry.`);
    }
    for (const file of subsystem.program) {
      if (programs.has(file)) invalid(`Program operation has multiple owners: ${file}.`);
      programs.add(file);
    }
    for (const table of subsystem.dataOwned) {
      const key = JSON.stringify(table);
      if (owners.has(key)) invalid(`Table has multiple owners: ${key}.`);
      owners.set(key, subsystem.id);
    }
  }
  const tables = subsystems.flatMap((entry) => [...entry.dataOwned, ...entry.dataUsed]);
  if (tables.length) {
    const stack = await readStack(projectRoot, { stackPackages });
    const resources = new Set(stack.resources.map(({ resource }) => resource.id));
    for (const table of tables) if (!resources.has(table.resource)) invalid(`Undeclared Stack resource: ${table.resource}.`);
  }
  for (const subsystem of subsystems) for (const table of subsystem.dataUsed) {
    const owner = owners.get(JSON.stringify(table));
    if (!owner || owner === subsystem.id) invalid(`${subsystem.id}: Data used must reference a table owned by another declared subsystem.`);
  }
  return { contract: 'genesis.subsystems.v0', status: subsystems.length ? 'valid' : 'empty', path: SUBSYSTEMS_PATH,
    identity: sha256(stableJson(subsystems)), subsystems };
}
