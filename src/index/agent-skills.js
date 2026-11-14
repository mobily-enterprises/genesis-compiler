import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { fromMarkdown } from 'mdast-util-from-markdown';
import { parse as parseYaml } from 'yaml';

import { asDiagnostic, GenesisError } from './errors.js';
import { claudeSkillLinks } from './claude-hooks.js';
import { MASTER_PASS, PASSES } from './passes.js';
import { sha256, stableJson, writeFileAtomic } from './utils.js';

const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
const SKILLS_ROOT = '.agents/skills';
const MANIFEST_PATH = `${SKILLS_ROOT}/.genesis-managed.json`;
const MANIFEST_VERSION = 1;
const HASH = /^sha256:[0-9a-f]{64}$/u;
const SKILL_FIELDS = new Set([
  'name',
  'description',
  'license',
  'compatibility',
  'metadata',
  'allowed-tools',
]);

// This release's Genesis workflow skills: the project and Program skills, one for each pass and one for the Master
// pass. Its skills directory holds exactly these, as every release's does (see projectGenesis).
export const CORE_SKILL_NAMES = Object.freeze([
  'genesis-project',
  'genesis-program',
  ...PASSES.map(({ task }) => `genesis-${task}`),
  `genesis-${MASTER_PASS.task}`,
]);

function invalidSkill(message, details = {}) {
  throw new GenesisError('AGENT_SKILL_INVALID', message, details);
}

function validSkillName(value) {
  if (typeof value !== 'string') return false;
  const name = value.normalize('NFKC');
  return name.length > 0
    && name.length <= 64
    && name === name.toLowerCase()
    && !name.startsWith('-')
    && !name.endsWith('-')
    && !name.includes('--')
    && [...name].every((character) => character === '-' || /[\p{L}\p{N}]/u.test(character));
}

function frontmatter(source, location) {
  const normalized = source.replace(/\r\n?/gu, '\n');
  if (!normalized.startsWith('---\n')) invalidSkill(`Agent Skill is missing YAML frontmatter: ${location}.`);
  const end = normalized.indexOf('\n---\n', 4);
  if (end === -1) invalidSkill(`Agent Skill frontmatter is not closed: ${location}.`);
  let metadata;
  try {
    metadata = parseYaml(normalized.slice(4, end));
  } catch (error) {
    invalidSkill(`Agent Skill frontmatter is invalid YAML: ${location}.`, { cause: error.message });
  }
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    invalidSkill(`Agent Skill frontmatter must be a mapping: ${location}.`);
  }
  return metadata;
}

function markdownDestinations(tree) {
  const destinations = [];
  const nodes = [tree];
  while (nodes.length > 0) {
    const node = nodes.pop();
    if (['definition', 'image', 'link'].includes(node?.type) && typeof node.url === 'string') {
      destinations.push(Object.freeze({ line: node.position?.start?.line, url: node.url }));
    }
    if (Array.isArray(node?.children)) nodes.push(...node.children);
  }
  return Object.freeze(destinations.sort((left, right) => (left.line || 0) - (right.line || 0)));
}

// Link destinations by Markdown content hash. A skill plan validates every Markdown file of every selected skill,
// and one operation builds several plans (synchronization, inspection, context, prompts), so the same skill text was
// parsed again each time; the full CommonMark parse was 40% of the test suite's CPU. The destinations depend only on
// the text, so each distinct text is parsed once per process. Whether each local target exists is still checked on
// every validation.
const MAX_PARSED_MARKDOWN = 256;
const parsedMarkdownDestinations = new Map();

function markdownDestinationsOf(source) {
  const key = sha256(source);
  let destinations = parsedMarkdownDestinations.get(key);
  if (!destinations) {
    destinations = markdownDestinations(fromMarkdown(source));
    if (parsedMarkdownDestinations.size >= MAX_PARSED_MARKDOWN) {
      parsedMarkdownDestinations.delete(parsedMarkdownDestinations.keys().next().value);
    }
    parsedMarkdownDestinations.set(key, destinations);
  }
  return destinations;
}

function localReferencePath(url) {
  const value = String(url || '').trim();
  if (
    !value
    || value.startsWith('#')
    || value.startsWith('?')
    || value.startsWith('/')
    || /^[a-z][a-z\d+.-]*:/iu.test(value)
  ) return null;
  const separator = value.search(/[?#]/u);
  const encodedPath = separator === -1 ? value : value.slice(0, separator);
  if (!encodedPath) return null;
  try {
    return { path: decodeURIComponent(encodedPath) };
  } catch {
    return { error: 'malformed', path: encodedPath };
  }
}

function outsideDirectory(directory, target) {
  const relative = path.relative(directory, target);
  return relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
}

async function validateMarkdownReferences(directory, files) {
  const root = path.resolve(directory);
  const problems = [];
  for (const file of files.filter(({ path: filePath }) => filePath.endsWith('.md'))) {
    const location = path.join(root, file.path);
    let destinations;
    try {
      destinations = markdownDestinationsOf(await readFile(location, 'utf8'));
    } catch (error) {
      invalidSkill(`Agent Skill Markdown is invalid: ${location}.`, {
        cause: error.message,
        path: file.path,
      });
    }
    for (const destination of destinations) {
      const local = localReferencePath(destination.url);
      if (!local) continue;
      const problem = {
        path: file.path,
        target: destination.url,
        ...(destination.line ? { line: destination.line } : {}),
      };
      if (local.error) {
        problems.push({ ...problem, reason: local.error });
        continue;
      }
      const target = path.resolve(path.dirname(location), local.path);
      if (outsideDirectory(root, target)) {
        problems.push({ ...problem, reason: 'outside-skill' });
        continue;
      }
      try {
        await lstat(target);
      } catch (error) {
        if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
        problems.push({ ...problem, reason: 'missing' });
      }
    }
  }
  if (problems.length > 0) {
    invalidSkill(
      `Agent Skill contains ${problems.length} unresolved or non-portable local Markdown reference${problems.length === 1 ? '' : 's'}: ${directory}.`,
      { references: problems },
    );
  }
}

async function skillTree(directory, relative = '') {
  const entries = await readdir(path.join(directory, relative), { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) invalidSkill(`Agent Skill contains a symbolic link: ${child}.`);
    if (entry.isDirectory()) {
      files.push(...await skillTree(directory, child));
      continue;
    }
    if (!entry.isFile()) invalidSkill(`Agent Skill contains a non-file entry: ${child}.`);
    const location = path.join(directory, child);
    const [content, info] = await Promise.all([readFile(location), lstat(location)]);
    files.push({
      path: child,
      hash: sha256(content),
      mode: (info.mode & 0o100) === 0 ? 0o100644 : 0o100755,
    });
  }
  return files;
}

async function describeSkill(directory, source) {
  let info;
  try { info = await lstat(directory); } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return null;
    throw error;
  }
  if (!info.isDirectory() || info.isSymbolicLink()) {
    invalidSkill(`Agent Skill must be an ordinary directory: ${directory}.`);
  }
  const skillFile = path.join(directory, 'SKILL.md');
  let skillSource;
  try { skillSource = await readFile(skillFile, 'utf8'); } catch (error) {
    invalidSkill(`Agent Skill is missing SKILL.md: ${directory}.`, { cause: error.code || error.message });
  }
  const metadata = frontmatter(skillSource, skillFile);
  const unexpected = Object.keys(metadata).filter((field) => !SKILL_FIELDS.has(field));
  if (unexpected.length > 0) {
    invalidSkill(`Agent Skill frontmatter contains unsupported fields: ${unexpected.sort().join(', ')}.`);
  }
  const { name } = metadata;
  const description = typeof metadata.description === 'string' ? metadata.description.trim() : '';
  if (
    !validSkillName(name)
    || name.normalize('NFKC') !== path.basename(directory).normalize('NFKC')
  ) invalidSkill(`Agent Skill name must match its directory and use the standard lowercase format: ${directory}.`);
  if (!description || description.length > 1024) {
    invalidSkill(`Agent Skill description must contain 1-1024 characters: ${skillFile}.`);
  }
  if (
    metadata.compatibility !== undefined
    && (typeof metadata.compatibility !== 'string' || metadata.compatibility.length > 500)
  ) invalidSkill(`Agent Skill compatibility must be a string of at most 500 characters: ${skillFile}.`);
  if (metadata.license !== undefined && typeof metadata.license !== 'string') {
    invalidSkill(`Agent Skill license must be a string: ${skillFile}.`);
  }
  if (metadata['allowed-tools'] !== undefined && typeof metadata['allowed-tools'] !== 'string') {
    invalidSkill(`Agent Skill allowed-tools must be a string: ${skillFile}.`);
  }
  if (
    metadata.metadata !== undefined
    && (
      !metadata.metadata
      || typeof metadata.metadata !== 'object'
      || Array.isArray(metadata.metadata)
      || Object.values(metadata.metadata).some((value) => typeof value !== 'string')
    )
  ) invalidSkill(`Agent Skill metadata must map strings to strings: ${skillFile}.`);
  const files = await skillTree(directory);
  await validateMarkdownReferences(directory, files);
  return {
    name,
    description,
    directory,
    source,
    files,
    hash: sha256(stableJson(files)),
  };
}

async function packageDirectory(packageName, resolveFrom = null, { projectOnly = false } = {}) {
  const roots = [
    ...(resolveFrom
      ? createRequire(path.join(resolveFrom, 'package.json')).resolve.paths(packageName) || []
      : []),
    ...(projectOnly ? [] : require.resolve.paths(packageName) || []),
  ];
  for (const modulesRoot of [...new Set(roots)]) {
    const manifest = path.join(modulesRoot, packageName, 'package.json');
    try {
      const value = JSON.parse(await readFile(manifest, 'utf8'));
      if (value?.name === packageName) return path.dirname(manifest);
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) {
        throw new GenesisError(
          'AGENT_SKILL_UNAVAILABLE',
          `Cannot read selected Agent Skill package ${packageName}: ${error.message}.`,
          { package: packageName },
        );
      }
    }
  }
  throw new GenesisError(
    'AGENT_SKILL_UNAVAILABLE',
    `Selected Agent Skill package is unavailable: ${packageName}.`,
    { package: packageName },
  );
}

async function resolveLocator(locator) {
  const root = locator.package
    ? await packageDirectory(locator.package, locator.resolveFrom)
    : locator.root || packageRoot;
  const directory = path.join(root, locator.path);
  const source = locator.source || (
    locator.package
      ? `npm:${locator.package}/${locator.path}`
      : `genesis:${locator.path}`
  );
  const skill = await describeSkill(directory, source);
  // A selected skill the installed package does not contain is missing from the project's dependencies, not malformed.
  if (!skill) {
    throw new GenesisError('AGENT_SKILL_UNAVAILABLE', `Selected Agent Skill is unavailable: ${directory}.`, { path: directory });
  }
  return { ...skill, component: locator.component };
}

// The Genesis a project's core skills come from: Genesis's own source repository, the installed genesis-compiler the
// project declares (even when a different compiler embeds this API), or else this compiler.
async function projectGenesisRoot(projectRoot) {
  if (!projectRoot) return packageRoot;
  let manifest;
  try { manifest = JSON.parse(await readFile(path.join(projectRoot, 'package.json'), 'utf8')); } catch (error) {
    // The manifest says whether the project declares its own genesis-compiler skills.
    if (error instanceof SyntaxError) {
      throw new GenesisError('AGENT_SKILL_SOURCE_INVALID',
        `package.json is not valid JSON, so the project's genesis-compiler skills cannot be located: ${error.message}.`,
        { path: 'package.json' });
    }
    if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
  }
  if (manifest?.name === 'genesis-compiler') return projectRoot;
  const declared = ['dependencies', 'devDependencies', 'optionalDependencies'].some((field) => (
    Object.hasOwn(manifest?.[field] || {}, 'genesis-compiler')
  ));
  return declared ? packageDirectory('genesis-compiler', projectRoot, { projectOnly: true }) : packageRoot;
}

/**
 * The project's own Genesis: its root and the names of its core skills, which are the directories of its skills
 * folder. That Genesis is the one authority for what the project has, so a project pinned to an older
 * genesis-compiler is planned the skills its release has: a skill this compiler added since is not selected for it,
 * and none is taken from this compiler. Without projectRoot, this compiler's own.
 */
export async function projectGenesis({ projectRoot } = {}) {
  const root = await projectGenesisRoot(projectRoot);
  const skills = path.join(root, 'skills');
  let entries;
  try { entries = await readdir(skills, { withFileTypes: true }); } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
    throw new GenesisError('AGENT_SKILL_UNAVAILABLE', `Genesis Agent Skills are unavailable: ${skills}.`, { path: skills });
  }
  return {
    root,
    coreSkills: entries.filter((entry) => entry.isDirectory()).map(({ name }) => name).sort(),
  };
}

/** Resolves the project's own Genesis workflow skills plus authoritative selected Stack skills. */
export async function projectSkillPlan(stack, { projectRoot } = {}) {
  const genesis = await projectGenesis({ projectRoot });
  const locators = [
    ...genesis.coreSkills.map((name) => ({
      component: null,
      package: null,
      path: `skills/${name}`,
      root: genesis.root,
      source: `genesis:skills/${name}`,
    })),
    ...(stack?.components || []).flatMap((component) => (
      component.skill ? [{ ...component.skill, component: component.id }] : []
    )),
  ];
  const resolved = await Promise.all(locators.map(resolveLocator));
  const skills = new Map();
  for (const skill of resolved) {
    const previous = skills.get(skill.name);
    if (previous && previous.hash !== skill.hash) {
      throw new GenesisError(
        'AGENT_SKILL_COLLISION',
        `Selected Stack sources provide different Agent Skills named ${skill.name}.`,
        { name: skill.name, sources: [previous.source, skill.source] },
      );
    }
    if (!previous) skills.set(skill.name, skill);
  }
  return [...skills.values()].sort((left, right) => left.name.localeCompare(right.name));
}

async function readManifest(projectRoot) {
  const location = path.join(projectRoot, MANIFEST_PATH);
  let value;
  try { value = JSON.parse(await readFile(location, 'utf8')); } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) {
      return { location, value: { schemaVersion: MANIFEST_VERSION, skills: {} } };
    }
    throw new GenesisError('AGENT_SKILLS_MANIFEST_INVALID', `${MANIFEST_PATH} is invalid: ${error.message}.`);
  }
  const valid = value
    && typeof value === 'object'
    && !Array.isArray(value)
    && value.schemaVersion === MANIFEST_VERSION
    && value.skills
    && typeof value.skills === 'object'
    && !Array.isArray(value.skills)
    && Object.entries(value.skills).every(([name, record]) => (
      validSkillName(name)
      && record
      && typeof record === 'object'
      && Object.keys(record).sort().join(',') === 'hash,source'
      && HASH.test(record.hash)
      && typeof record.source === 'string'
      && record.source.length > 0
    ));
  if (!valid) throw new GenesisError('AGENT_SKILLS_MANIFEST_INVALID', `${MANIFEST_PATH} has an invalid shape.`);
  return { location, value };
}

async function replaceSkill(source, target) {
  const temporary = `${target}.${randomUUID()}.tmp`;
  const backup = `${target}.${randomUUID()}.backup`;
  await mkdir(path.dirname(target), { recursive: true });
  let replaced = false;
  try {
    await copySkillTree(source, temporary);
    try {
      await rename(target, backup);
      replaced = true;
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
    }
    await rename(temporary, target);
  } catch (error) {
    if (replaced) {
      await rm(target, { recursive: true, force: true }).catch(() => {});
      await rename(backup, target).catch(() => {});
    }
    throw error;
  } finally {
    await rm(temporary, { recursive: true, force: true });
    await rm(backup, { recursive: true, force: true });
  }
}

async function copySkillTree(source, target) {
  const info = await lstat(source);
  if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile())) {
    invalidSkill(`Agent Skill contains a non-ordinary entry: ${source}.`);
  }
  if (info.isDirectory()) {
    await mkdir(target, { mode: 0o777 });
    const entries = await readdir(source, { withFileTypes: true });
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      await copySkillTree(path.join(source, entry.name), path.join(target, entry.name));
    }
    return;
  }
  const mode = (info.mode & 0o100) === 0 ? 0o666 : 0o777;
  await writeFile(target, await readFile(source), { flag: 'wx', mode });
}

function targetFiles(skill) {
  return skill.files.map(({ path: file }) => `${SKILLS_ROOT}/${skill.name}/${file}`);
}

function skillStatus(installed, managed, expected) {
  if (!installed) return 'missing';
  if (!managed) return 'unmanaged';
  if (installed.hash !== managed.hash && installed.hash !== expected.hash) return 'customized';
  if (installed.hash !== expected.hash || managed.hash !== expected.hash || managed.source !== expected.source) {
    return 'outdated';
  }
  return 'current';
}

/** Installs only Genesis-owned or authoritative Stack-declared skills. */
export async function syncProjectSkills({ projectRoot, stack } = {}) {
  const desired = await projectSkillPlan(stack, { projectRoot });
  const desiredNames = new Set(desired.map(({ name }) => name));
  const manifest = await readManifest(projectRoot);
  const changedFiles = [];
  const diagnostics = [];

  for (const skill of desired) {
    const target = path.join(projectRoot, SKILLS_ROOT, skill.name);
    const installed = await describeSkill(target, `project:${skill.name}`);
    const managed = Object.hasOwn(manifest.value.skills, skill.name)
      ? manifest.value.skills[skill.name]
      : null;
    const status = skillStatus(installed, managed, skill);
    if (status === 'missing') {
      await replaceSkill(skill.directory, target);
      manifest.value.skills[skill.name] = { hash: skill.hash, source: skill.source };
      changedFiles.push(...targetFiles(skill));
      continue;
    }
    if (status === 'unmanaged') {
      diagnostics.push({
        code: 'AGENT_SKILL_EXTERNAL',
        message: `Preserved existing project Agent Skill ${skill.name}; Genesis does not own it.`,
        details: { name: skill.name, path: `${SKILLS_ROOT}/${skill.name}/SKILL.md` },
      });
      continue;
    }
    if (status === 'customized') {
      diagnostics.push({
        code: 'AGENT_SKILL_CUSTOMIZED',
        message: `Preserved locally modified Agent Skill ${skill.name}.`,
        details: { name: skill.name, path: `${SKILLS_ROOT}/${skill.name}/SKILL.md` },
      });
      continue;
    }
    if (status === 'outdated') {
      if (installed.hash !== skill.hash) {
        await replaceSkill(skill.directory, target);
        changedFiles.push(...targetFiles(installed), ...targetFiles(skill));
      }
      manifest.value.skills[skill.name] = { hash: skill.hash, source: skill.source };
    }
  }

  for (const [name, record] of Object.entries(manifest.value.skills)) {
    if (desiredNames.has(name)) continue;
    const target = path.join(projectRoot, SKILLS_ROOT, name);
    const installed = await describeSkill(target, `project:${name}`);
    if (installed?.hash === record.hash) {
      await rm(target, { recursive: true, force: true });
      changedFiles.push(...targetFiles(installed));
    } else if (installed) {
      diagnostics.push({
        code: 'AGENT_SKILL_PRESERVED',
        message: `Preserved modified deselected Agent Skill ${name} and released Genesis ownership.`,
        details: { name, path: `${SKILLS_ROOT}/${name}/SKILL.md` },
      });
    }
    delete manifest.value.skills[name];
  }

  const rendered = stableJson(manifest.value);
  let previous = null;
  try { previous = await readFile(manifest.location, 'utf8'); } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
  }
  if (rendered !== previous) {
    await writeFileAtomic(manifest.location, rendered);
    changedFiles.push(MANIFEST_PATH);
  }
  const links = await claudeSkillLinks(projectRoot, true);
  changedFiles.push(...links.changedFiles);
  diagnostics.push(...(links.warnings || []));
  return {
    status: changedFiles.length > 0 ? 'updated' : 'unchanged',
    changedFiles: [...new Set(changedFiles)].sort(),
    diagnostics,
    skills: desired.map(({ name }) => name),
  };
}

/** Inspects the exact project copies without changing them. */
export async function inspectProjectSkills({ projectRoot, stack } = {}) {
  const desired = await projectSkillPlan(stack, { projectRoot });
  const manifest = await readManifest(projectRoot);
  const diagnostics = [];
  const skills = [];
  let customized = false;
  let invalid = false;
  let missing = false;
  let outdated = false;
  for (const expected of desired) {
    const target = path.join(projectRoot, SKILLS_ROOT, expected.name);
    let installed;
    try { installed = await describeSkill(target, `project:${expected.name}`); } catch (error) {
      invalid = true;
      diagnostics.push(asDiagnostic(error));
      continue;
    }
    if (!installed) {
      missing = true;
      diagnostics.push({
        code: 'AGENT_SKILL_MISSING',
        message: `Project Agent Skill is missing: ${SKILLS_ROOT}/${expected.name}/SKILL.md. Run \`genesis skills sync\` to install selected skills.`,
        details: { name: expected.name },
      });
      continue;
    }
    const managed = Object.hasOwn(manifest.value.skills, expected.name)
      ? manifest.value.skills[expected.name]
      : null;
    const status = skillStatus(installed, managed, expected);
    if (status === 'unmanaged') {
      customized = true;
      diagnostics.push({
        code: 'AGENT_SKILL_EXTERNAL',
        message: `Project Agent Skill ${expected.name} is externally managed; Genesis preserved it.`,
        details: { name: expected.name, path: `${SKILLS_ROOT}/${expected.name}/SKILL.md` },
      });
    } else if (status === 'customized') {
      customized = true;
      diagnostics.push({
        code: 'AGENT_SKILL_CUSTOMIZED',
        message: `Project Agent Skill ${expected.name} differs from its Genesis-managed source.`,
        details: { name: expected.name, path: `${SKILLS_ROOT}/${expected.name}/SKILL.md` },
      });
    } else if (status === 'outdated') {
      outdated = true;
      diagnostics.push({
        code: 'AGENT_SKILL_OUTDATED',
        message: `Project Agent Skill ${expected.name} is outdated relative to the installed source. Run \`genesis skills sync\` to update unmodified managed skills.`,
        details: { name: expected.name, path: `${SKILLS_ROOT}/${expected.name}/SKILL.md` },
      });
    }
    skills.push({
      name: installed.name,
      description: installed.description,
      path: `${SKILLS_ROOT}/${installed.name}/SKILL.md`,
      component: expected.component,
      status,
    });
  }
  return {
    status: invalid ? 'invalid' : missing ? 'missing' : outdated ? 'outdated' : customized ? 'customized' : 'current',
    diagnostics,
    skills,
  };
}

export function renderAgentSkillCatalog(skills) {
  if (!skills.length) return '';
  return [
    'The following Agent Skills are available for progressive loading. Read a matching',
    '`SKILL.md` completely before acting, and resolve its relative references from the',
    'skill directory. Load scripts, references, and assets only when needed.',
    '',
    ...skills.flatMap(({ name, description, path: skillPath }) => [
      `- \`${name}\` — ${description}`,
      `  Path: \`${skillPath}\``,
    ]),
  ].join('\n');
}
