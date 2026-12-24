import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { GENESIS_CONTRACTS } from './contracts.js';
import { TEMPLATE_FOLDER, readGitFile } from './template-source.js';
import { readStack } from './stack.js';
import { stackPackageDirectory } from './stack-catalog.js';

const NAME = /^[a-z][a-z0-9-]*$/u;
const ID = /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/u;

function templateCatalogError(message) {
  return new GenesisError('TEMPLATE_CATALOG_INVALID', message);
}

function parseTemplateCatalog(value, namespace) {
  if (!NAME.test(namespace) || value?.schemaVersion !== 1 || !Array.isArray(value.templates)) {
    throw templateCatalogError('A template catalogue requires a namespace, schemaVersion 1, and templates.');
  }
  const ids = new Set();
  return value.templates.map((entry) => {
    if (!ID.test(entry?.id) || ids.has(entry.id)
      || typeof entry.name !== 'string' || !entry.name.trim()
      || typeof entry.repository !== 'string' || !entry.repository
      || typeof entry.branch !== 'string' || !entry.branch
      || (entry.folder !== undefined && (typeof entry.folder !== 'string' || !TEMPLATE_FOLDER.test(entry.folder)))
      || entry.technology !== entry.id.split('/')[0]) {
      throw templateCatalogError(`Invalid or duplicate template in ${namespace}: ${entry?.id || '(missing id)'}.`);
    }
    ids.add(entry.id);
    return {
      id: `${namespace}:${entry.id}`,
      namespace,
      technology: entry.technology,
      variant: entry.id.split('/')[1],
      name: entry.name.trim(),
      description: typeof entry.description === 'string' ? entry.description.trim() : '',
      repository: entry.repository,
      branch: entry.branch,
      ...(entry.folder ? { folder: entry.folder } : {}),
    };
  });
}

async function installedCatalogs(stackPackages, projectRoot) {
  const sources = [];
  for (const packageName of stackPackages) {
    let resolved;
    try {
      resolved = await stackPackageDirectory(packageName, projectRoot);
    } catch (error) {
      if (error?.code === 'STACK_PACKAGE_UNAVAILABLE') throw templateCatalogError(`Configured Stack package is not installed: ${packageName}.`);
      throw error;
    }
    const declaration = resolved.manifest.genesis?.templates;
    if (!declaration) continue;
    if (!NAME.test(declaration.namespace) || declaration.path !== 'genesis.templates.json') {
      throw templateCatalogError(`Invalid template declaration in ${packageName}.`);
    }
    let catalog;
    try {
      catalog = JSON.parse(await readFile(path.join(resolved.directory, declaration.path), 'utf8'));
    } catch (error) {
      if (!(error instanceof SyntaxError) && !['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
      throw templateCatalogError(`${packageName}/genesis.templates.json is missing or not valid JSON.`);
    }
    sources.push({ namespace: declaration.namespace, catalog });
  }
  return sources;
}

/** Catalogues are explicit data sources. A Stack or Skill never implicitly installs a template. */
export async function listTemplates({ projectRoot = process.cwd(), stackPackages = [], templateSources = [], scratchRoot } = {}) {
  let recorded = [];
  try { recorded = (await readStack(projectRoot, { stackPackages })).stackPackages; } catch { /* Explicit sources also work before init. */ }
  stackPackages = [...new Set([...recorded, ...stackPackages])];
  const sources = [...await installedCatalogs(stackPackages, projectRoot), ...templateSources];
  const namespaces = new Set();
  const templates = [];
  for (const source of sources) {
    if (!NAME.test(source.namespace) || namespaces.has(source.namespace)) {
      throw templateCatalogError(`Duplicate or invalid template source namespace: ${source.namespace}.`);
    }
    namespaces.add(source.namespace);
    let catalog = source.catalog;
    if (!catalog) {
      const contents = await readGitFile({
        repository: source.repository, branch: source.branch || 'main', file: 'genesis.templates.json', scratchRoot,
      });
      if (!contents) throw templateCatalogError(`${source.namespace} does not contain genesis.templates.json.`);
      try { catalog = JSON.parse(contents.toString('utf8')); }
      catch { throw templateCatalogError(`${source.namespace}/genesis.templates.json is not valid JSON.`); }
    }
    templates.push(...parseTemplateCatalog(catalog, source.namespace));
  }
  return { contract: GENESIS_CONTRACTS.templates, templates };
}

export function resolveTemplate(templates, id) {
  const matches = templates.filter((entry) => entry.id === id || (!id.includes(':') && entry.id.split(':')[1] === id));
  if (matches.length !== 1) {
    throw new GenesisError(matches.length ? 'TEMPLATE_AMBIGUOUS' : 'TEMPLATE_NOT_FOUND',
      matches.length ? `Choose a catalogue-qualified template: ${matches.map(({ id: name }) => name).join(', ')}.`
        : `No configured template matches ${id}.`, { matches: matches.map(({ id: name }) => name) });
  }
  return matches[0];
}
