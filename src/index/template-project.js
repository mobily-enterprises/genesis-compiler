import { lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseBlueprintSource } from './blueprint.js';
import { buildProjectIndex } from './code-index.js';
import { GenesisError } from './errors.js';
import { GENESIS_CONTRACTS } from './contracts.js';
import { inspectionRoot } from './git.js';
import { initializeProject } from './init.js';
import { GENESIS_BOOTSTRAP_PATHS, inspectProject } from './project-inspection.js';
import { runGit, runGitText } from './process.js';
import { listTemplates, resolveTemplate } from './template-catalog.js';
import { readGitSnapshot } from './template-source.js';
import { materializeProjectStackContracts, readStack } from './stack.js';
import { inspectSubsystemsAtRoot } from './subsystems.js';
import { writeFileAtomic } from './utils.js';
import { claudeSkillLinkTarget } from './claude-hooks.js';

function sections(source) {
  const result = new Map();
  let name = '';
  let fence = false;
  for (const line of source.split('\n')) {
    if (/^```/u.test(line)) fence = !fence;
    const heading = !fence && line.match(/^## (.+)$/u);
    if (heading) { name = heading[1]; result.set(name, []); }
    else if (name) result.get(name).push(line);
  }
  return result;
}

// Existing authored sections remain whole. The template contributes only missing sections.
function mergeTemplateStack(templateSource, existingSource) {
  const template = sections(templateSource);
  const existing = sections(existingSource);
  for (const [name, lines] of existing) {
    if (['Components', 'Stack packages'].includes(name)) {
      template.set(name, [...new Set([...(template.get(name) || []), ...lines].map((line) => line.trim()).filter(Boolean))]);
    } else template.set(name, lines);
  }
  return `# Stack\n\n${[...template].map(([name, lines]) => `## ${name}\n\n${lines.join('\n').trim()}`).join('\n\n')}\n`;
}

async function existingFile(root, name) {
  const location = path.join(root, name);
  try {
    const state = await lstat(location);
    if (state.isSymbolicLink()) {
      const linkTarget = claudeSkillLinkTarget(name);
      if (linkTarget && await readlink(location) === linkTarget) return { contents: Buffer.from(linkTarget), linkTarget };
    }
    if (!state.isFile()) throw new GenesisError('TEMPLATE_DESTINATION_CONFLICT', `Template destination is not an ordinary file: ${name}.`);
    return { contents: await readFile(location), linkTarget: null };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function filesBelow(root, relative = '') {
  const files = [];
  for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
    if (!relative && entry.name === '.git') continue;
    const name = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...await filesBelow(root, name));
    else if (entry.isFile() || entry.isSymbolicLink()) files.push({ path: name, ...await existingFile(root, name), mode: (await lstat(path.join(root, name))).mode & 0o111 ? 0o777 : 0o666 });
    else throw new GenesisError('TEMPLATE_TREE_INVALID', `Template contains a non-ordinary file: ${name}.`);
  }
  return files;
}

async function assertSeedable(root, stackPackages) {
  const inspection = await inspectProject({ projectRoot: root, rootMode: 'directory', stackPackages });
  if (!inspection.templateEligible) {
    throw new GenesisError('TEMPLATE_PROJECT_NOT_EMPTY', 'This project contains existing content or Genesis needs attention. Its source was preserved.', { inspection });
  }
}

/** Apply one complete source tree without changing Git history or running application commands. */
export async function applyTemplate({ projectRoot, templateId, stackPackages = [], templateSources = [], rootMode = 'repository' } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Template' });
  // The lock directory also holds the scratch repositories, so a host that
  // confines Git to the project accepts them and they never outlive the lock.
  const lockPath = path.resolve(root, await runGitText(root, ['rev-parse', '--git-path', 'genesis-template.lock']));
  try { await mkdir(lockPath); }
  catch (error) {
    if (error.code === 'EEXIST') {
      throw new GenesisError('TEMPLATE_PROJECT_BUSY', `Another template operation holds this project lock, ${lockPath}. `
        + 'When no template operation is running (one stopped before it finished), remove that folder and try again.', { lockPath });
    }
    throw error;
  }
  try {
    await assertSeedable(root, stackPackages);
    const { templates } = await listTemplates({ projectRoot: root, stackPackages, templateSources, scratchRoot: lockPath });
    const template = resolveTemplate(templates, String(templateId || ''));
    const preserved = new Map();
    // A seedable project's .gitignore can only be the one init wrote for the Cities.
    for (const name of [...GENESIS_BOOTSTRAP_PATHS, '.gitignore']) preserved.set(name, await existingFile(root, name));
    const snapshot = await readGitSnapshot({ ...template, scratchRoot: lockPath });
    const stagingRoot = await mkdtemp(path.join(lockPath, 'genesis-template-project-'));
    await runGit(stagingRoot, ['init', '--quiet']);
    for (const file of snapshot.files) {
      if (file.path.split('/').includes('node_modules') || file.path.split('/').some((part) => part === '.env' || part.startsWith('.env.') && part !== '.env.example')) {
        throw new GenesisError('TEMPLATE_TREE_INVALID', `Template contains private environment or installed dependencies: ${file.path}.`);
      }
      await mkdir(path.dirname(path.join(stagingRoot, file.path)), { recursive: true });
      await writeFile(path.join(stagingRoot, file.path), file.contents, { flag: 'wx', mode: file.mode });
    }
    const stackFile = await existingFile(stagingRoot, 'genesis/stack.md');
    if (!stackFile) throw new GenesisError('TEMPLATE_STACK_REQUIRED', 'A template must contain its complete genesis/stack.md.');
    const seedStack = await readStack(stagingRoot, { stackPackages });
    if (!seedStack.components.some(({ id }) => id === template.technology)) {
      throw new GenesisError('TEMPLATE_STACK_MISMATCH', 'The template Stack does not contain its advertised technology.');
    }
    for (const [name, previous] of preserved) {
      // Initialization below re-adds the City ignore lines to the template's own .gitignore.
      if (previous === null || name.startsWith('.genesis/') || name === '.gitignore') continue;
      const { contents, linkTarget } = previous;
      if (name === 'genesis/blueprint.md' && !parseBlueprintSource(contents.toString('utf8')).description) continue;
      if (name === 'genesis/subsystems.md' && (await inspectSubsystemsAtRoot(root)).status === 'empty') continue;
      let value = contents;
      if (name === 'genesis/stack.md') value = mergeTemplateStack(stackFile.contents.toString('utf8'), contents.toString('utf8'));
      const location = path.join(stagingRoot, name);
      await mkdir(path.dirname(location), { recursive: true });
      if (linkTarget) {
        await rm(location, { force: true });
        await symlink(linkTarget, location, 'dir');
      } else await writeFile(location, value);
    }
    // A new project starts complete: adopt the current proposals of the starter's
    // components for any section its Stack predates, as `genesis migrate` would.
    const { pendingSections } = await readStack(stagingRoot, { allowUnresolvedSections: true, stackPackages });
    if (pendingSections.length > 0) await materializeProjectStackContracts({ projectRoot: stagingRoot, stackPackages });
    await initializeProject({ projectRoot: stagingRoot, stackPackages });
    await buildProjectIndex({ projectRoot: stagingRoot, stackPackages });
    const prepared = await inspectProject({ projectRoot: stagingRoot, stackPackages });
    if (prepared.state !== 'ready') throw new GenesisError('TEMPLATE_PROJECT_INVALID', 'The prepared template does not contain a usable Genesis project.', { inspection: prepared });
    await assertSeedable(root, stackPackages);
    for (const [name, previous] of preserved) {
      const current = await existingFile(root, name);
      if ((previous === null) !== (current === null) || previous &&
        (previous.linkTarget !== current.linkTarget || !previous.contents.equals(current.contents))) {
        throw new GenesisError('TEMPLATE_DESTINATION_CHANGED', 'Project context changed while the template was being prepared. Nothing was applied.');
      }
    }
    const files = await filesBelow(stagingRoot);
    const applied = [];
    try {
      for (const file of files) {
        const previous = await existingFile(root, file.path);
        if (previous && previous.linkTarget === file.linkTarget && previous.contents.equals(file.contents)) continue;
        if (previous && !preserved.has(file.path)) throw new GenesisError('TEMPLATE_DESTINATION_CHANGED', `Existing project content was preserved: ${file.path}.`);
        await mkdir(path.dirname(path.join(root, file.path)), { recursive: true });
        if (file.linkTarget || previous?.linkTarget) {
          if (previous) throw new GenesisError('TEMPLATE_DESTINATION_CHANGED', `Existing project link was preserved: ${file.path}.`);
          await symlink(file.linkTarget, path.join(root, file.path), 'dir');
        } else if (previous) await writeFileAtomic(path.join(root, file.path), file.contents);
        else await writeFile(path.join(root, file.path), file.contents, { flag: 'wx', mode: file.mode });
        applied.push({ path: file.path, previous });
      }
    } catch (error) {
      for (const file of applied.reverse()) {
        if (file.previous) await writeFileAtomic(path.join(root, file.path), file.previous.contents);
        else await rm(path.join(root, file.path));
      }
      throw error;
    }
    return { contract: GENESIS_CONTRACTS.templateApplication, status: 'applied', template,
      source: { repository: snapshot.repository, branch: snapshot.branch, ...(snapshot.folder ? { folder: snapshot.folder } : {}),
        revision: snapshot.revision },
      changedFiles: applied.map(({ path: name }) => name).sort(),
      guidance: 'The starting application is ready for its declared workspace setup. No application commands or Git commits were run.',
    };
  } finally {
    await rm(lockPath, { recursive: true, force: true });
  }
}
