import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { minimatch } from 'minimatch';
import { extractCodeIndexes } from './ast-grep.js';
import { readRegularFile, sha256 } from '../utils.js';

// The most of a declaration or entry file read; a larger one is not inspected.
const MAX_BYTES = 4 * 1024 * 1024;

const canonical = value => typeof value === 'string' && value.length > 0 && value !== '.' && !path.posix.isAbsolute(value) && path.posix.normalize(value) === value && !/[\\\0]/u.test(value) && !value.split('/').includes('..');
const packageName = value => typeof value === 'string' && /^(?:@[a-zA-Z0-9._-]+\/)?[a-zA-Z0-9._-]+$/u.test(value) && !value.split('/').some(part => part === '.' || part === '..');

// npm owns manifest and export semantics. Read direct declarations and their
// public entry files only; never walk dependency trees or enumerate internals.
export async function inspectNpmPackages({ projectRoot, discovery, files, indexedFiles = [], cacheRoot = null, signal }) {
  const known = new Map(files.map(file => [file.path, file]));
  const packages = []; const inputs = []; const diagnostics = [];
  const manifests = new Map(); const workspaceScopes = []; const byRoot = new Map();
  async function read(relative, { indexed = false } = {}) {
    signal?.throwIfAborted();
    if (!canonical(relative)) return null;
    try {
      for (let index = 0, parts = relative.split('/'); index < parts.length; index++) if ((await lstat(path.join(projectRoot, ...parts.slice(0, index + 1)))).isSymbolicLink()) return null;
      // At most MAX_BYTES and one more are read, only from a regular file: a FIFO would hang the read, a huge file fill
      // memory before its size was checked.
      const bytes = await readRegularFile(path.join(projectRoot, relative), { maxBytes: MAX_BYTES, encoding: null });
      if (!Buffer.from(bytes.toString('utf8'), 'utf8').equals(bytes)) return null;
      const hash = sha256(bytes);
      if (indexed && known.get(relative)?.hash !== hash) throw new Error(`Package declaration changed: ${relative}`);
      if (!indexed) inputs.push({ path: relative, hash });
      return { path: relative, hash, source: bytes.toString('utf8') };
    } catch (error) { if (['ENOENT', 'ENOTDIR', 'FILE_NOT_REGULAR', 'FILE_TOO_LARGE'].includes(error.code)) return null; throw error; }
  }
  // Workspace ownership comes from each declared workspace root, including
  // manifests in packages which do not repeat their parent's workspaces field.
  for (const manifest of discovery.manifests) {
    if (!known.has(manifest)) continue;
    const input = await read(manifest, { indexed: true });
    if (!input) { diagnostics.push({ code: 'NPM_MANIFEST_UNAVAILABLE', path: manifest, message: 'The declared dependency manifest cannot be read safely.' }); continue; }
    let document;
    try { document = JSON.parse(input.source); if (!document || typeof document !== 'object' || Array.isArray(document)) throw new TypeError('Manifest must be an object'); } catch { diagnostics.push({ code: 'NPM_MANIFEST_INVALID', path: manifest, message: 'The direct dependency manifest is invalid JSON.' }); continue; }
    manifests.set(manifest, { input, document });
    const declaration = Array.isArray(document.workspaces?.packages) ? document.workspaces.packages : document.workspaces;
    const patterns = []; const exclusions = [];
    for (const declared of Array.isArray(declaration) ? declaration : []) {
      if (typeof declared !== 'string') continue;
      const prefix = declared.match(/^!+/u)?.[0] || '';
      const pattern = declared.slice(prefix.length).replace(/^\.\//u, '').replace(/\/$/u, '');
      if (!canonical(pattern)) continue;
      if (prefix.length % 2) exclusions.push(pattern);
      else {
        // npm lets a later positive pattern override preceding exclusions.
        for (let index = exclusions.length - 1; index >= 0; index--) if (minimatch(pattern, exclusions[index])) exclusions.splice(index, 1);
        patterns.push(pattern);
      }
    }
    if (!patterns.length) continue;
    const workspaces = new Map();
    for (const candidate of known.keys()) {
      if (!candidate.endsWith('/package.json')) continue;
      const directory = path.posix.dirname(candidate);
      const relative = path.posix.relative(path.posix.dirname(manifest), directory);
      if (!patterns.some(pattern => minimatch(relative, pattern)) || exclusions.some(pattern => minimatch(relative, pattern, { dot: true }))) continue;
      const workspace = await read(candidate, { indexed: true });
      let definition; try { definition = workspace && JSON.parse(workspace.source); } catch { continue; }
      if (!definition || !packageName(definition.name)) continue;
      if (workspaces.has(definition.name)) { workspaces.set(definition.name, null); diagnostics.push({ code: 'NPM_WORKSPACE_AMBIGUOUS', path: candidate, message: `${definition.name}: multiple declared workspace roots; ownership is unresolved.` }); }
      else workspaces.set(definition.name, directory);
    }
    workspaceScopes.push({ directory: path.posix.dirname(manifest), workspaces });
  }
  const entries = [];
  for (const [manifest, { input, document }] of manifests) {
    const parent = path.posix.dirname(manifest);
    const scope = workspaceScopes.filter(entry => entry.directory === '.' || parent === entry.directory || parent.startsWith(`${entry.directory}/`)).sort((a, b) => b.directory.length - a.directory.length)[0];
    const declarations = new Map();
    for (const kind of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) for (const [name, requested] of Object.entries(document[kind] || {})) {
      if (!packageName(name) || typeof requested !== 'string') continue;
      if (!declarations.has(name)) declarations.set(name, { requested, kinds: [] });
      declarations.get(name).kinds.push(kind);
    }
    for (const [name, declaration] of declarations) {
      let root = path.posix.join(parent, discovery.packageRoot, name);
      const ownedRoot = declaration.requested.startsWith('file:') ? path.posix.normalize(path.posix.join(parent, declaration.requested.slice(5))) : scope?.workspaces.get(name);
      const ownedManifest = ownedRoot ? path.posix.join(ownedRoot, 'package.json') : null;
      const owned = ownedManifest && canonical(ownedManifest) && known.has(ownedManifest);
      let metadata = owned ? await read(ownedManifest, { indexed: true }) : null;
      if (owned) root = ownedRoot;
      else {
        // npm hoists installations. Resolve the nearest safe installation inside
        // this project; custom Stack package roots retain their exact meaning.
        let directory = parent;
        while (true) {
          const candidate = path.posix.join(directory, discovery.packageRoot, name);
          metadata = await read(`${candidate}/package.json`);
          if (metadata) { root = candidate; break; }
          if (directory === '.' || discovery.packageRoot !== 'node_modules') break;
          directory = path.posix.dirname(directory);
        }
      }
      const identity = `${root}:${name}`;
      const existing = byRoot.get(identity);
      const declared = { manifest, requested: declaration.requested, dependencyKinds: declaration.kinds };
      if (existing) {
        existing.declarations.push(declared); existing.evidence.push({ path: input.path, hash: input.hash });
        existing.dependencyKinds = [...new Set([...existing.dependencyKinds, ...declaration.kinds])];
        continue;
      }
      let definition;
      try { definition = metadata ? JSON.parse(metadata.source) : null; } catch { definition = null; }
      const record = { id: `package:npm:${identity}`, manager: 'npm', name, root, opaque: !owned, requested: declaration.requested, version: typeof definition?.version === 'string' ? definition.version : null, dependencyKinds: declaration.kinds, manifest, declarations: [declared], evidence: [{ path: input.path, hash: input.hash }], entryPoints: [], symbolCoverage: 'unsupported', metadata: metadata ? { path: metadata.path, hash: metadata.hash } : null };
      packages.push(record); byRoot.set(identity, record);
      if (!definition) { diagnostics.push({ code: 'NPM_INTERFACE_UNAVAILABLE', path: manifest, message: `${name}: installed public-interface metadata is unavailable.` }); continue; }
      function targets(value) {
        const result = []; const pending = [{ value, conditions: [] }];
        while (pending.length && result.length < 512) {
          signal?.throwIfAborted();
          const entry = pending.pop();
          if (typeof entry.value === 'string') result.push({ target: entry.value, conditions: entry.conditions });
          else if (entry.conditions.length < 32 && entry.value && typeof entry.value === 'object') {
            const children = Object.entries(entry.value);
            for (let index = children.length - 1; index >= 0; index--) {
              const [condition, child] = children[index];
              pending.push({ value: child, conditions: [...entry.conditions, Array.isArray(entry.value) ? `fallback:${condition}` : condition] });
            }
          }
        }
        if (pending.length) diagnostics.push({ code: 'NPM_EXPORTS_PARTIAL', path: metadata.path, message: `${name}: the public export declaration exceeds inspection limits.` });
        return result;
      }
      const exported = definition.exports;
      const definitions = exported == null ? [ ['.', { default: definition.main || './index.js', ...(definition.types || definition.typings ? { types: definition.types || definition.typings } : {}) }] ]
        : typeof exported === 'object' && !Array.isArray(exported) && Object.keys(exported).some(key => key.startsWith('.')) ? Object.entries(exported) : [['.', exported]];
      for (const [importPath, value] of definitions) for (const entry of targets(value)) {
        if (importPath !== '.' && !importPath.startsWith('./')) continue;
        const relative = entry.target.replace(/^\.\//u, '');
        const publicPath = path.posix.join(record.root, relative);
        const point = { importPath, target: entry.target, conditions: entry.conditions, file: canonical(relative) && canonical(publicPath) ? publicPath : null, symbols: [], coverage: 'unsupported' };
        record.entryPoints.push(point);
        if (entry.target.includes('*') || !point.file || !/\.(?:[cm]?js|jsx|tsx?|vue)$/u.test(point.file)) continue;
        if (owned && !known.has(point.file)) {
          diagnostics.push({ code: 'NPM_INTERFACE_UNAVAILABLE', path: point.file, message: `${name}: the project-owned public entry is outside the indexed source inventory.` });
          continue;
        }
        const file = await read(point.file, { indexed: Boolean(known.has(point.file)) });
        if (file) entries.push({ record, point, file });
      }
    }
  }
  const projectIndexes = new Map(indexedFiles.map(file => [file.path, file]));
  const candidates = [...new Map(entries.filter(entry => projectIndexes.get(entry.file.path)?.hash !== entry.file.hash).map(entry => [entry.file.path, { path: entry.file.path, hash: entry.file.hash, mode: 0o100644, publicEntry: true }])).values()];
  // Entry files share the project's extraction cache, so unchanged packages are not parsed again.
  const result = candidates.length ? await extractCodeIndexes({ indexers: ['javascript'], files: candidates, projectRoot, signal, cacheRoot }) : { contributions: [], diagnostics: [], cacheLocations: [] };
  diagnostics.push(...result.diagnostics);
  const indexed = new Map([...projectIndexes, ...result.contributions.flatMap(contribution => contribution.files.map(file => [file.path, file]))]);
  // A file's surface is computed once: barrels that share re-exported files
  // (a diamond) would otherwise repeat it once per path through them. Only a
  // surface whose walk never met the cycle or depth guard is kept, since that
  // one does not depend on the path that reached it.
  const surfaces = new Map();
  function publicSurface(filePath) {
    return [...surfaceOf(filePath, new Set()).surface];
  }
  function surfaceOf(filePath, visited) {
    if (surfaces.has(filePath)) return { surface: surfaces.get(filePath), bounded: false };
    const contribution = indexed.get(filePath);
    if (!contribution) return { surface: [], bounded: false };
    if (visited.has(filePath) || visited.size >= 32) return { surface: [], bounded: true };
    let bounded = false;
    const branch = new Set([...visited, filePath]);
    const surface = [...(contribution.functions || []), ...(contribution.symbols || [])].filter(symbol => symbol.visibility === 'public').map(symbol => ({ ...symbol, sourceFile: filePath, sourceHash: contribution.hash, sourceName: symbol.name, sourceQualifiedName: symbol.qualifiedName }));
    // Follow only already indexed project source. External packages remain
    // opaque: neither their internals nor their transitive dependencies are read.
    if (known.has(filePath)) for (const reference of contribution.dependencies || []) {
      if (reference.kind !== 're-export' || !reference.specifier?.startsWith('.') || !reference.exports?.length) continue;
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(filePath), reference.specifier));
      const target = [base, ...['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.vue'].map(extension => base + extension), ...['.js', '.ts', '.tsx', '.jsx'].map(extension => base + '/index' + extension)].find(candidate => known.has(candidate) && indexed.has(candidate));
      if (!target) continue;
      const { surface: available, bounded: below } = surfaceOf(target, branch);
      bounded ||= below;
      for (const exposure of reference.exports) for (const symbol of available) {
        const exported = symbol.exportName || symbol.name;
        if (exposure.name === '*' ? exported === 'default' : exposure.name !== exported) continue;
        const name = exposure.name === '*' ? symbol.name : exposure.alias;
        surface.push({ ...symbol, name, qualifiedName: name, exportName: name });
      }
    }
    const names = new Map();
    for (const symbol of surface) {
      const name = symbol.exportName || symbol.qualifiedName || symbol.name;
      const previous = names.get(name);
      if (!names.has(name)) names.set(name, [symbol]);
      else if (!previous || previous[0].sourceFile !== symbol.sourceFile) names.set(name, null);
      else if (!previous.some(entry => entry.start?.line === symbol.start?.line && entry.start?.column === symbol.start?.column)) previous.push(symbol);
    }
    const result = [...names.values()].filter(Boolean).flat();
    if (!bounded) surfaces.set(filePath, result);
    return { surface: result, bounded };
  }
  for (const { record, point, file } of entries) {
    const contribution = indexed.get(file.path);
    if (!contribution) continue;
    point.hash = file.hash; point.coverage = 'partial'; record.symbolCoverage = 'partial';
    point.symbols = publicSurface(file.path);
  }
  return { packages, inputs: [...new Map(inputs.map(input => [input.path, input])).values()], diagnostics, cacheLocations: result.cacheLocations };
}

// Metadata and entry files live outside Git's inventory. Recheck those exact
// inputs before publishing, including ancestor links; a race retains the index.
export async function recheckNpmInputs(projectRoot, inputs, signal) {
  for (const input of inputs) {
    signal?.throwIfAborted();
    try {
      const parts = input.path.split('/');
      for (let index = 0; index < parts.length; index++) if ((await lstat(path.join(projectRoot, ...parts.slice(0, index + 1)))).isSymbolicLink()) throw new Error('Symbolic link');
      if (sha256(await readRegularFile(path.join(projectRoot, input.path), { maxBytes: MAX_BYTES, encoding: null })) !== input.hash) throw new Error('Content changed');
    } catch (error) {
      signal?.throwIfAborted();
      throw new Error(`Public package interface changed during architecture analysis: ${input.path}`, { cause: error });
    }
  }
}
