import { lstat } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import {
  directFileDocumentTargets,
  validateFileDocumentSource,
} from './file-document.js';
import { provideIdentity } from './graph.js';
import { parseProgramSource } from './parser.js';
import { runProcess } from './process.js';
import { inventoryJskitRuntimeSurfaces } from './simple-jskit-inventory.js';
import {
  httpRouteSurfaceIdentity,
  normalizeFileDocumentIdentity,
  normalizeHttpRoutePathTemplate,
  normalizeNodePackageCommandIdentity,
} from './public-surface.js';
import {
  compareText,
  deepFreeze,
  isNonArrayObject,
  normalizeRelative,
  readRegularFileInside,
  stableJson,
} from './utils.js';

const MAX_PACKAGE_BYTES = 1024 * 1024;
const MAX_ENTRY_BYTES = 32 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;
const WORKER_MARKER = '\nGENESIS_NODE_EXPORTS=';
const ROUTE_KINDS = new Set(['browser', 'document']);
const SURFACE_KINDS = new Set([
  'browser',
  'command',
  'document',
  'file-document',
  'http',
  'package-export',
  'plugin',
]);

const NODE_EXPORT_WORKER = String.raw`
import { pathToFileURL } from 'node:url';

let source = '';
for await (const chunk of process.stdin) source += chunk;
const input = JSON.parse(source);
try {
  const namespace = await import(pathToFileURL(input.path).href);
  const exports = Object.keys(namespace).sort().map((name) => ({
    name,
    type: typeof namespace[name],
  }));
  process.stdout.write(input.marker + JSON.stringify({ ok: true, exports }));
} catch (error) {
  process.stdout.write(input.marker + JSON.stringify({
    ok: false,
    error: error?.message || String(error),
  }));
  process.exitCode = 1;
}
`;

function fail(code, message, details = undefined) {
  throw new GenesisError(code, message, details);
}

function inventoryUnavailable(message, details = undefined) {
  fail('REALIZATION_PUBLIC_INVENTORY_UNAVAILABLE', message, {
    strategy: 'node-package@1',
    ...details,
  });
}

function canonicalEntryPath(value, label) {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.includes('\0')) {
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', `${label} must be a project-relative path.`, {
      path: value,
    });
  }
  let normalized;
  try {
    normalized = normalizeRelative(value.replace(/^\.\//u, ''));
  } catch {
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', `${label} must be a project-relative path.`, {
      path: value,
    });
  }
  if (
    !normalized
    || ['.git', '.genesis', 'genesis'].includes(normalized.split('/')[0])
  ) {
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', `${label} is not implementation code.`, {
      path: value,
    });
  }
  return normalized;
}

async function assertRegularEntry(projectRoot, relative, label) {
  await readRegularFileInside(
    projectRoot,
    relative,
    'REALIZATION_PUBLIC_INVENTORY_INVALID',
    MAX_ENTRY_BYTES,
  );
  const info = await lstat(path.join(projectRoot, ...relative.split('/')));
  if (!info.isFile() || info.isSymbolicLink()) {
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', `${label} is not a regular file.`, {
      path: relative,
    });
  }
}

async function readPackageManifest(projectRoot) {
  let value;
  try {
    value = JSON.parse((await readRegularFileInside(
      projectRoot,
      'package.json',
      'REALIZATION_PUBLIC_INVENTORY_INVALID',
      MAX_PACKAGE_BYTES,
    )).toString('utf8'));
  } catch (error) {
    if (error instanceof GenesisError) throw error;
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', 'The root package.json is malformed.', {
      cause: error?.message || String(error),
    });
  }
  if (!isNonArrayObject(value) || typeof value.name !== 'string' || !value.name.trim()) {
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', 'Node inventory requires one named root package.');
  }
  return value;
}

function packageBins(manifest) {
  if (manifest.bin === undefined) return new Map();
  if (typeof manifest.bin === 'string') {
    const name = manifest.name.replace(/^@[^/]+\//u, '');
    let identity;
    try {
      identity = normalizeNodePackageCommandIdentity(name);
    } catch {
      fail('REALIZATION_PUBLIC_INVENTORY_INVALID', 'package.json exposes a malformed command.', {
        name,
      });
    }
    return new Map([[
      identity,
      canonicalEntryPath(manifest.bin, 'Root package command'),
    ]]);
  }
  if (!isNonArrayObject(manifest.bin)) {
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', 'package.json#bin must be text or an object.');
  }
  const result = new Map();
  for (const name of Object.keys(manifest.bin).sort(compareText)) {
    let identity;
    try {
      identity = normalizeNodePackageCommandIdentity(name);
    } catch {
      fail('REALIZATION_PUBLIC_INVENTORY_INVALID', 'package.json exposes a malformed command.', {
        name,
      });
    }
    if (
      typeof manifest.bin[name] !== 'string'
    ) {
      fail('REALIZATION_PUBLIC_INVENTORY_INVALID', 'package.json exposes a malformed command.', {
        name,
      });
    }
    result.set(identity, canonicalEntryPath(manifest.bin[name], `Command ${identity}`));
  }
  return result;
}

function exportTarget(value, label) {
  if (value === null) return null;
  if (typeof value === 'string') return canonicalEntryPath(value, label);
  if (Array.isArray(value)) {
    inventoryUnavailable(
      `${label} uses an export-target array that this inventory adapter cannot enumerate.`,
      { feature: 'export-target-array', label },
    );
  }
  if (!isNonArrayObject(value)) {
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', `${label} has unsupported export conditions.`);
  }
  for (const condition of ['node', 'import', 'default']) {
    if (Object.hasOwn(value, condition)) return exportTarget(value[condition], label);
  }
  inventoryUnavailable(
    `${label} has valid conditional exports but no target supported by the Node import inventory adapter.`,
    {
      feature: 'conditional-export',
      label,
      conditions: Object.keys(value).sort(compareText),
    },
  );
}

function packageExportTargets(manifest) {
  if (manifest.exports === undefined) {
    if (manifest.main === undefined) return new Map();
    return new Map([['.', exportTarget(manifest.main, 'Root package main')]]);
  }
  if (typeof manifest.exports === 'string' || manifest.exports === null) {
    const target = exportTarget(manifest.exports, 'Root package export');
    return target === null ? new Map() : new Map([['.', target]]);
  }
  if (Array.isArray(manifest.exports)) {
    inventoryUnavailable(
      'package.json#exports uses an export-target array that this inventory adapter cannot enumerate.',
      { feature: 'export-target-array' },
    );
  }
  if (!isNonArrayObject(manifest.exports)) {
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', 'package.json#exports is unsupported.');
  }
  const keys = Object.keys(manifest.exports);
  const subpathMap = keys.some((key) => key.startsWith('.'));
  if (subpathMap && keys.some((key) => !key.startsWith('.'))) {
    fail(
      'REALIZATION_PUBLIC_INVENTORY_INVALID',
      'package.json#exports cannot mix subpaths and root conditions.',
    );
  }
  if (!subpathMap) {
    const target = exportTarget(manifest.exports, 'Root package export');
    return target === null ? new Map() : new Map([['.', target]]);
  }
  const result = new Map();
  for (const subpath of keys.sort(compareText)) {
    if (subpath.includes('*')) {
      if (manifest.exports[subpath] === null) continue;
      inventoryUnavailable(
        'Node inventory cannot exhaustively enumerate a package export pattern.',
        { feature: 'export-pattern', subpath },
      );
    }
    if (!/^\.(?:\/[A-Za-z0-9._/-]+)?$/u.test(subpath) || subpath.includes('//')) {
      fail(
        'REALIZATION_PUBLIC_INVENTORY_INVALID',
        'Node inventory found a malformed package export subpath.',
        { subpath },
      );
    }
    const target = exportTarget(manifest.exports[subpath], `Package export ${subpath}`);
    if (target !== null) result.set(subpath, target);
  }
  return result;
}

function packageExportIdentity(packageName, subpath, exportName) {
  const packagePath = subpath === '.' ? packageName : `${packageName}${subpath.slice(1)}`;
  return `${packagePath}#${exportName}`;
}

async function moduleExports(projectRoot, target, processRunner, timeoutMs) {
  let executed;
  try {
    executed = await processRunner(process.execPath, [
      '--input-type=module',
      '--eval',
      NODE_EXPORT_WORKER,
    ], {
      cwd: projectRoot,
      env: process.env,
      input: stableJson({
        marker: WORKER_MARKER,
        path: path.join(projectRoot, ...target.split('/')),
      }),
      timeout: timeoutMs,
      maxBytes: 1024 * 1024,
      code: 'REALIZATION_PUBLIC_INVENTORY_INVALID',
    });
  } catch (error) {
    fail(
      'REALIZATION_PUBLIC_INVENTORY_INVALID',
      'A public package export could not be imported.',
      {
        path: target,
        cause: error?.message || String(error),
      },
    );
  }
  const output = executed.stdout.toString('utf8');
  const marker = output.lastIndexOf(WORKER_MARKER);
  let decoded;
  try {
    decoded = marker < 0 ? null : JSON.parse(output.slice(marker + WORKER_MARKER.length));
  } catch {
    decoded = null;
  }
  if (
    !isNonArrayObject(decoded)
    || decoded.ok !== true
    || !Array.isArray(decoded.exports)
    || decoded.exports.some((entry) => (
      !isNonArrayObject(entry)
      || typeof entry.name !== 'string'
      || !entry.name
      || typeof entry.type !== 'string'
    ))
  ) {
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', 'A public package export returned no exact namespace.', {
      path: target,
      error: decoded?.error || null,
    });
  }
  return decoded.exports;
}

/** Exhaustively inventories the root Node package's public bin and export maps. */
export async function inventoryNodePackageSurfaces({
  processRunner = runProcess,
  projectRoot,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  if (typeof projectRoot !== 'string' || !projectRoot) {
    throw new TypeError('Node package inventory requires projectRoot.');
  }
  const root = path.resolve(projectRoot);
  const manifest = await readPackageManifest(root);
  const surfaces = [];
  for (const [name, target] of packageBins(manifest)) {
    await assertRegularEntry(root, target, `Command ${name}`);
    if (!/\.(?:cjs|js|mjs)$/u.test(target)) {
      fail(
        'REALIZATION_PUBLIC_INVENTORY_INVALID',
        'The registered Node command inventory supports JavaScript entries only.',
        { name, path: target },
      );
    }
    surfaces.push({
      kind: 'command',
      identity: name,
      reachable: true,
      evidence: { strategy: 'node-package@1', path: target },
    });
  }
  for (const [subpath, target] of packageExportTargets(manifest)) {
    await assertRegularEntry(root, target, `Package export ${subpath}`);
    const exported = await moduleExports(root, target, processRunner, timeoutMs);
    for (const entry of exported) {
      surfaces.push({
        kind: 'package-export',
        identity: packageExportIdentity(manifest.name, subpath, entry.name),
        reachable: true,
        evidence: {
          strategy: 'node-package@1',
          path: target,
          exportType: entry.type,
        },
      });
    }
  }
  surfaces.sort(surfaceOrder);
  const duplicate = surfaces.find((surface, index) => (
    index > 0 && surfaceKey(surface) === surfaceKey(surfaces[index - 1])
  ));
  if (duplicate) {
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', 'Node package inventory repeats a public surface.', {
      kind: duplicate.kind,
      identity: duplicate.identity,
    });
  }
  return deepFreeze({
    schemaVersion: 1,
    strategy: 'node-package@1',
    complete: true,
    surfaces,
  });
}

function canonicalSurfaceKind(value) {
  if (value === 'library') return 'package-export';
  return value;
}

function publicDomainKind(value) {
  const kind = canonicalSurfaceKind(value);
  return ROUTE_KINDS.has(kind) ? 'browser' : kind;
}

function normalizedSurface(value, label, { native = false } = {}) {
  if (!isNonArrayObject(value)) {
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', `${label} must be an object.`);
  }
  const kind = canonicalSurfaceKind(value.kind || value.surfaceKind);
  if (!SURFACE_KINDS.has(kind) || typeof value.identity !== 'string') {
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', `${label} has an unsupported public identity.`, {
      kind,
      identity: value.identity,
    });
  }
  let identity = value.identity;
  if (kind === 'http') {
    const separator = identity.indexOf(' ');
    try {
      identity = httpRouteSurfaceIdentity(
        identity.slice(0, separator),
        identity.slice(separator + 1),
      );
    } catch {
      fail('REALIZATION_PUBLIC_INVENTORY_INVALID', `${label} has a malformed HTTP identity.`, {
        identity,
      });
    }
  } else if (kind === 'file-document') {
    try {
      identity = normalizeFileDocumentIdentity(identity);
    } catch {
      fail('REALIZATION_PUBLIC_INVENTORY_INVALID', `${label} has a malformed file-document identity.`, {
        identity,
      });
    }
  } else if (ROUTE_KINDS.has(kind) && !native) {
    try {
      identity = normalizeHttpRoutePathTemplate(identity);
    } catch {
      fail('REALIZATION_PUBLIC_INVENTORY_INVALID', `${label} has a malformed route identity.`, {
        identity,
      });
    }
  } else if (
    !identity
    || identity !== identity.trim()
    || /[\u0000-\u001f\u007f]/u.test(identity)
  ) {
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', `${label} has a malformed identity.`, {
      identity,
    });
  }
  return { kind, identity };
}

function surfaceKey(value) {
  return `${publicDomainKind(value.kind)}\0${value.identity}`;
}

function surfaceOrder(left, right) {
  return compareText(publicDomainKind(left.kind), publicDomainKind(right.kind))
    || compareText(left.identity, right.identity)
    || compareText(left.kind, right.kind);
}

function ownedSurfaces(manifest) {
  if (!isNonArrayObject(manifest) || !Array.isArray(manifest.modules)) {
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', 'Public verification requires a realization manifest.');
  }
  const result = [];
  for (const module of manifest.modules) {
    if (typeof module?.programPath !== 'string' || !Array.isArray(module.surfaces)) {
      fail('REALIZATION_PUBLIC_INVENTORY_INVALID', 'A realization module has no surface ledger.');
    }
    for (const value of module.surfaces) {
      const surface = normalizedSurface(value, `Surface owned by ${module.programPath}`);
      result.push({
        ...surface,
        owner: module.programPath,
        provideIds: Array.isArray(value.provideIds) ? [...value.provideIds] : [],
      });
    }
  }
  result.sort(surfaceOrder);
  const duplicate = result.find((surface, index) => (
    index > 0 && surfaceKey(surface) === surfaceKey(result[index - 1])
  ));
  if (duplicate) {
    fail(
      'REALIZATION_PUBLIC_SURFACE_AMBIGUOUS',
      'One reachable public identity cannot have more than one Program owner.',
      {
        kind: publicDomainKind(duplicate.kind),
        identity: duplicate.identity,
        owners: result
          .filter((surface) => surfaceKey(surface) === surfaceKey(duplicate))
          .map(({ owner }) => owner),
      },
    );
  }
  return result;
}

function completeOwnershipManifest(manifest, existingOwnership) {
  if (!isNonArrayObject(manifest) || !Array.isArray(manifest.modules) || !Array.isArray(existingOwnership)) {
    fail(
      'REALIZATION_PUBLIC_INVENTORY_INVALID',
      'Public verification requires current modules and frozen existing ownership.',
    );
  }
  const modules = [...manifest.modules];
  const selected = new Set(modules.map(({ programPath }) => programPath));
  const seen = new Set(selected);
  for (const entry of existingOwnership) {
    const value = entry?.value || entry;
    const programPath = entry?.programPath || value?.programFile || value?.genesisFile;
    if (selected.has(programPath)) continue;
    if (
      typeof programPath !== 'string'
      || !isNonArrayObject(value)
      || value.programFile !== programPath
      || ![4, 5].includes(value.schemaVersion)
      || !Array.isArray(value.publicSurfaces)
    ) {
      fail(
        'REALIZATION_PUBLIC_SURFACE_LEDGER_REQUIRED',
        'An existing realization has no accepted public-surface ledger.',
        { programPath: typeof programPath === 'string' ? programPath : null },
      );
    }
    if (seen.has(programPath)) {
      fail(
        'REALIZATION_PUBLIC_INVENTORY_INVALID',
        'Frozen ownership repeats an existing Program module.',
        { programPath },
      );
    }
    seen.add(programPath);
    modules.push({
      programPath,
      surfaces: value.publicSurfaces,
      files: value.files,
    });
  }
  return { modules };
}

function nativeSurfaceLedger(value) {
  if (!Array.isArray(value)) {
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', 'Stack-native surfaces must be an array.');
  }
  const byKey = new Map();
  for (const entry of value) {
    const surface = normalizedSurface(entry, 'Stack-native surface', { native: true });
    const key = surfaceKey(surface);
    if (!byKey.has(key)) byKey.set(key, surface);
  }
  return [...byKey.values()].sort(surfaceOrder);
}

function observedSurfaceLedger(inventories) {
  if (!Array.isArray(inventories)) {
    fail('REALIZATION_PUBLIC_INVENTORY_INVALID', 'Public inventories must be an array.');
  }
  const result = [];
  for (const inventory of inventories) {
    if (
      !isNonArrayObject(inventory)
      || inventory.complete !== true
      || typeof inventory.strategy !== 'string'
      || !Array.isArray(inventory.surfaces)
    ) {
      fail(
        'REALIZATION_PUBLIC_INVENTORY_INCOMPLETE',
        'A registered public inventory did not prove completeness.',
        { strategy: inventory?.strategy || null },
      );
    }
    for (const value of inventory.surfaces) {
      const surface = normalizedSurface(value, `Observed ${inventory.strategy} surface`, {
        native: true,
      });
      if (value.reachable !== true) continue;
      result.push({
        ...surface,
        reachable: true,
        strategy: inventory.strategy,
        ...(value.evidence === undefined ? {} : { evidence: value.evidence }),
      });
    }
  }
  result.sort(surfaceOrder);
  const duplicate = result.find((surface, index) => (
    index > 0 && surfaceKey(surface) === surfaceKey(result[index - 1])
  ));
  if (duplicate) {
    fail(
      'REALIZATION_PUBLIC_INVENTORY_AMBIGUOUS',
      'More than one registered inventory claims the same reachable public surface.',
      {
        kind: publicDomainKind(duplicate.kind),
        identity: duplicate.identity,
        strategies: result
          .filter((surface) => surfaceKey(surface) === surfaceKey(duplicate))
          .map(({ strategy }) => strategy),
      },
    );
  }
  return result;
}

/**
 * Checks one exhaustive observed inventory against the complete one-owner
 * Program ledger and the stack's exact native exceptions.
 */
export function comparePublicSurfaceInventory({
  inventories,
  manifest,
  stackNativeSurfaces = [],
} = {}) {
  const owned = ownedSurfaces(manifest);
  const native = nativeSurfaceLedger(stackNativeSurfaces);
  const observed = observedSurfaceLedger(inventories);
  const ownedByKey = new Map(owned.map((surface) => [surfaceKey(surface), surface]));
  const nativeByKey = new Map(native.map((surface) => [surfaceKey(surface), surface]));
  const observedByKey = new Map(observed.map((surface) => [surfaceKey(surface), surface]));
  const collision = owned.find((surface) => nativeByKey.has(surfaceKey(surface)));
  if (collision) {
    fail(
      'REALIZATION_PUBLIC_SURFACE_AMBIGUOUS',
      'A Program-owned public surface cannot reuse a stack-native identity.',
      { kind: publicDomainKind(collision.kind), identity: collision.identity, owner: collision.owner },
    );
  }
  const missing = owned.filter((surface) => !observedByKey.has(surfaceKey(surface)));
  if (missing.length > 0) {
    const summary = missing.slice(0, 8).map(({ kind, identity, owner }) => (
      `${publicDomainKind(kind)} ${identity} owned by ${owner}`
    )).join('; ');
    fail(
      'REALIZATION_PUBLIC_SURFACE_MISSING',
      `Program-owned public surfaces are not reachable in the candidate: ${summary}`,
      {
        surfaces: missing.map(({ kind, identity, owner }) => ({ kind, identity, owner })),
      },
    );
  }
  const unexpected = observed.filter((surface) => (
    !ownedByKey.has(surfaceKey(surface)) && !nativeByKey.has(surfaceKey(surface))
  ));
  if (unexpected.length > 0) {
    const summary = unexpected.slice(0, 8).map(({ kind, identity, strategy }) => (
      `${publicDomainKind(kind)} ${identity} observed by ${strategy}`
    )).join('; ');
    fail(
      'REALIZATION_PUBLIC_SURFACE_UNREQUESTED',
      [
        `The candidate exposes surfaces that are neither Program-owned nor stack-native: ${summary}.`,
        'Resume the retained realization and remove accidental surfaces, or deliberately',
        'update Blueprint and review Program before starting a fresh realization.',
      ].join(' '),
      {
        surfaces: unexpected.map(({ kind, identity, strategy }) => ({ kind, identity, strategy })),
      },
    );
  }
  return deepFreeze({
    schemaVersion: 1,
    status: 'passed',
    owned,
    native,
    observed,
  });
}

function strategyKinds(harness) {
  const kinds = harness.mechanics.invocationKinds.map((kind) => (
    kind === 'library' ? 'package-export' : kind
  ));
  return new Set(kinds.flatMap((kind) => (
    kind === 'browser' || kind === 'document' ? ['browser', 'document'] : [kind]
  )));
}

function requiredStrategies(stack, requestedKinds) {
  if (!Array.isArray(stack?.boundaryHarness)) {
    fail(
      'REALIZATION_PUBLIC_INVENTORY_UNAVAILABLE',
      'The selected stack has no registered public-inventory harnesses.',
    );
  }
  const selected = new Map();
  for (const harness of stack.boundaryHarness) {
    if (harness?.mechanics?.role !== 'primary') continue;
    const kinds = strategyKinds(harness);
    if (![...requestedKinds].some((kind) => kinds.has(kind))) continue;
    const strategy = harness.mechanics.inventory.strategy;
    if (!selected.has(strategy)) selected.set(strategy, []);
    selected.get(strategy).push(harness);
  }
  for (const kind of requestedKinds) {
    if (kind === 'file-document') continue;
    const covered = [...selected.values()].some((harnesses) => (
      harnesses.some((harness) => strategyKinds(harness).has(kind))
    ));
    if (!covered) {
      fail(
        'REALIZATION_PUBLIC_INVENTORY_UNAVAILABLE',
        'The selected stack has no exhaustive inventory for one public-surface kind.',
        { kind },
      );
    }
  }
  return selected;
}

function stackNativeSurfaces(strategies) {
  const result = [];
  for (const harnesses of strategies.values()) {
    for (const harness of harnesses) {
      result.push(...harness.mechanics.inventory.nativeSurfaces);
    }
  }
  return result;
}

function ownedImplementationPaths(module) {
  if (typeof module?.primary === 'string' && Array.isArray(module.auxiliaries)) {
    return new Set([module.primary, ...module.auxiliaries]);
  }
  if (Array.isArray(module?.files)) {
    return new Set(module.files.map(({ path: filePath }) => filePath));
  }
  return null;
}

function ownedPrimary(module) {
  if (typeof module?.primary === 'string') return module.primary;
  return module?.files?.find(({ role }) => role === 'primary')?.path || null;
}

async function inventoryFileDocumentSurfaces(projectRoot, manifest) {
  const owned = ownedSurfaces(manifest).filter(({ kind }) => kind === 'file-document');
  const ownersByPath = new Map();
  for (const module of manifest.modules) {
    for (const filePath of ownedImplementationPaths(module) || []) {
      ownersByPath.set(filePath, module.programPath);
    }
  }
  const surfaces = [];
  for (const surface of owned) {
    const module = manifest.modules.find(({ programPath }) => programPath === surface.owner);
    const primary = ownedPrimary(module);
    if (primary !== surface.identity) {
      fail(
        'REALIZATION_PUBLIC_CONTRACT_FAILED',
        `File-document surface \`${surface.identity}\` must be the exact primary owned by ${surface.owner}.`,
        { identity: surface.identity, owner: surface.owner, primary },
      );
    }
    await assertRegularEntry(projectRoot, surface.identity, `File document ${surface.identity}`);
    const source = (
      await readRegularFileInside(
        projectRoot,
        surface.identity,
        'REALIZATION_PUBLIC_CONTRACT_FAILED',
        MAX_ENTRY_BYTES,
      )
    ).toString('utf8');
    try {
      validateFileDocumentSource(source, surface.identity);
    } catch (error) {
      fail(
        'REALIZATION_PUBLIC_CONTRACT_FAILED',
        `File-document primary is not a valid complete Markdown document: ${surface.identity}`,
        {
          identity: surface.identity,
          owner: surface.owner,
          causeCode: error?.code || null,
          cause: error?.message || String(error),
        },
      );
    }
    const expectedAuxiliaries = directFileDocumentTargets(source, surface.identity)
      .filter((filePath) => {
        const owner = ownersByPath.get(filePath);
        return !owner || owner === surface.owner;
      })
      .sort(compareText);
    const observedAuxiliaries = [...(ownedImplementationPaths(module) || [])]
      .filter((filePath) => filePath !== primary)
      .sort(compareText);
    if (stableJson(observedAuxiliaries) !== stableJson(expectedAuxiliaries)) {
      fail(
        'REALIZATION_PUBLIC_CONTRACT_FAILED',
        `File-document ownership does not equal its direct Markdown support closure: ${surface.identity}`,
        {
          identity: surface.identity,
          owner: surface.owner,
          expectedAuxiliaries,
          observedAuxiliaries,
        },
      );
    }
    for (const filePath of observedAuxiliaries) {
      await assertRegularEntry(projectRoot, filePath, `File-document support ${filePath}`);
    }
    surfaces.push({
      kind: 'file-document',
      identity: surface.identity,
      reachable: true,
      evidence: { strategy: 'file-document@1', path: surface.identity },
    });
  }
  return deepFreeze({
    schemaVersion: 1,
    strategy: 'file-document@1',
    complete: true,
    surfaces,
  });
}

/**
 * Checks cheap native registration facts before lifecycle commands or runtime
 * inventory. This deliberately recognizes only the same exact mechanisms as
 * the registered exhaustive inventories; package scripts are not commands.
 */
export async function verifyRealizationPublicStructure({
  existingOwnership = [],
  manifest,
  projectRoot,
  stack,
} = {}) {
  if (typeof projectRoot !== 'string' || !projectRoot) {
    throw new TypeError('Public structure verification requires projectRoot.');
  }
  const completeManifest = completeOwnershipManifest(manifest, existingOwnership);
  const owned = ownedSurfaces(completeManifest);
  const requestedKinds = new Set(owned.map(({ kind }) => publicDomainKind(kind)));
  const strategies = requiredStrategies(stack, requestedKinds);
  const fileDocuments = await inventoryFileDocumentSurfaces(projectRoot, completeManifest);
  if (!requestedKinds.has('command') || !strategies.has('node-package@1')) {
    return deepFreeze({
      schemaVersion: 1,
      status: 'passed',
      commands: [],
      ...(fileDocuments.surfaces.length > 0
        ? { fileDocuments: fileDocuments.surfaces }
        : {}),
    });
  }

  const root = path.resolve(projectRoot);
  const packageManifest = await readPackageManifest(root);
  const bins = packageBins(packageManifest);
  const commands = [];
  for (const surface of owned.filter(({ kind }) => kind === 'command')) {
    try {
      normalizeNodePackageCommandIdentity(surface.identity);
    } catch {
      fail(
        'REALIZATION_PUBLIC_CONTRACT_FAILED',
        `Command surface \`${surface.identity}\` is not a supported single-token root package.json#bin command name; package.json#scripts entries do not register public commands.`,
        { identity: surface.identity, owner: surface.owner },
      );
    }
    const target = bins.get(surface.identity);
    if (!target) {
      fail(
        'REALIZATION_PUBLIC_CONTRACT_FAILED',
        `Command surface \`${surface.identity}\` must be registered as that exact key in the root package.json#bin map; package.json#scripts entries do not register public commands.`,
        { identity: surface.identity, owner: surface.owner },
      );
    }
    await assertRegularEntry(root, target, `Command ${surface.identity}`);
    if (!/\.(?:cjs|js|mjs)$/u.test(target)) {
      fail(
        'REALIZATION_PUBLIC_INVENTORY_INVALID',
        'The registered Node command inventory supports JavaScript entries only.',
        { identity: surface.identity, path: target },
      );
    }
    const owner = completeManifest.modules.find(({ programPath }) => (
      programPath === surface.owner
    ));
    const ownedPaths = ownedImplementationPaths(owner);
    if (ownedPaths && !ownedPaths.has(target)) {
      fail(
        'REALIZATION_PUBLIC_CONTRACT_FAILED',
        `Command surface \`${surface.identity}\` points package.json#bin at \`${target}\`, which is not owned by ${surface.owner}.`,
        { identity: surface.identity, owner: surface.owner, path: target },
      );
    }
    commands.push({ identity: surface.identity, owner: surface.owner, path: target });
  }
  return deepFreeze({
    schemaVersion: 1,
    status: 'passed',
    commands,
    ...(fileDocuments.surfaces.length > 0
      ? { fileDocuments: fileDocuments.surfaces }
      : {}),
  });
}

function relatedResourceHarnesses(stack, harnesses) {
  const kinds = new Set(harnesses.map(({ kind }) => kind));
  return stack.boundaryHarness.filter((harness) => (
    harness?.mechanics?.role === 'resource' && kinds.has(harness.kind)
  ));
}

function parsedProgramFiles(programFiles) {
  if (!Array.isArray(programFiles)) return new Map();
  return new Map(programFiles.map((file) => {
    if (typeof file?.path !== 'string' || typeof file.source !== 'string') {
      fail('REALIZATION_PUBLIC_CONTRACT_INVALID', 'Program contract evidence is malformed.');
    }
    const parsed = parseProgramSource(file.source, { programPath: file.path });
    if (!parsed.valid) {
      fail('REALIZATION_PUBLIC_CONTRACT_INVALID', 'Program contract evidence is not valid.', {
        programPath: file.path,
        diagnostics: parsed.diagnostics,
      });
    }
    return [file.path, parsed];
  }));
}

function derivedContracts(manifest, programFiles, stack) {
  const parsed = parsedProgramFiles(programFiles);
  const supportedDefaults = new Set((stack?.semanticDefaults || []).map(({ id }) => id));
  const contracts = [];
  for (const module of manifest.modules) {
    const program = parsed.get(module.programPath);
    for (const surface of module.surfaces) {
      contracts.push({
        kind: 'surface-reachable',
        programPath: module.programPath,
        surface: { kind: surface.kind, identity: surface.identity },
        provideIds: [...surface.provideIds],
      });
    }
    if (!program) continue;
    const fileDocumentSurfaces = module.surfaces.filter(({ kind }) => (
      kind === 'file-document'
    ));
    if (fileDocumentSurfaces.length > 0) {
      const expectedProvideIds = program.provides
        .filter(({ kind, owner }) => kind === 'document' && !owner)
        .map((provide) => provideIdentity(module.programPath, provide))
        .sort(compareText);
      const observedProvideIds = fileDocumentSurfaces
        .flatMap(({ provideIds }) => provideIds)
        .sort(compareText);
      if (
        program.boundaryKind !== 'document'
        || fileDocumentSurfaces.length !== 1
        || fileDocumentSurfaces[0].identity !== ownedPrimary(module)
        || expectedProvideIds.length !== 1
        || stableJson(observedProvideIds) !== stableJson(expectedProvideIds)
      ) {
        fail(
          'REALIZATION_PUBLIC_CONTRACT_FAILED',
          'A file-document surface does not map the exact named document Provide to its primary path.',
          {
            programPath: module.programPath,
            primary: ownedPrimary(module),
            surfaces: fileDocumentSurfaces,
            expectedProvideIds,
          },
        );
      }
      contracts.push({
        kind: 'file-document-provide',
        programPath: module.programPath,
        primary: ownedPrimary(module),
        provideId: expectedProvideIds[0],
        status: 'passed',
      });
    }
    for (const reference of program.defaultReferences) {
      if (!supportedDefaults.has(reference.id)) {
        fail(
          'REALIZATION_PUBLIC_CONTRACT_INVALID',
          'A named semantic default has no selected stack implementation.',
          { programPath: module.programPath, id: reference.id },
        );
      }
      const matches = module.surfaces.filter((surface) => (
        surface.provideIds.includes(reference.provide)
      ));
      if (matches.length === 0) {
        fail(
          'REALIZATION_PUBLIC_CONTRACT_INVALID',
          'A named semantic default is not bound to any declared public surface.',
          { programPath: module.programPath, id: reference.id, provideId: reference.provide },
        );
      }
      contracts.push({
        kind: 'semantic-default-surface-reachable',
        programPath: module.programPath,
        defaultId: reference.id,
        provideId: reference.provide,
        surfaces: matches
          .map(({ kind, identity }) => ({ kind, identity }))
          .sort(surfaceOrder),
      });
    }
  }
  return contracts;
}

/**
 * Runs each inventory strategy selected by the stack exactly once, checks its
 * full reachable surface set, and checks exact Program/default bindings. Extra
 * strategies are injected as small registered adapters; the built-in Node
 * package strategy is always available.
 */
export async function verifyRealizationPublicContracts({
  existingOwnership = [],
  inventoryStrategies = { 'jskit-runtime@1': inventoryJskitRuntimeSurfaces },
  manifest,
  processRunner = runProcess,
  programFiles = [],
  projectRoot,
  stack,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  if (typeof projectRoot !== 'string' || !projectRoot || !isNonArrayObject(inventoryStrategies)) {
    throw new TypeError('Public contract verification requires projectRoot and inventoryStrategies.');
  }
  const completeManifest = completeOwnershipManifest(manifest, existingOwnership);
  const owned = ownedSurfaces(completeManifest);
  const requestedKinds = new Set(owned.map(({ kind }) => publicDomainKind(kind)));
  const strategies = requiredStrategies(stack, requestedKinds);
  const contracts = derivedContracts(completeManifest, programFiles, stack);
  const fileDocuments = await inventoryFileDocumentSurfaces(projectRoot, completeManifest);
  const inventories = fileDocuments.surfaces.length > 0 ? [fileDocuments] : [];
  for (const [strategy, harnesses] of [...strategies].sort(([left], [right]) => (
    compareText(left, right)
  ))) {
    if (strategy === 'node-package@1') {
      inventories.push(await inventoryNodePackageSurfaces({
        projectRoot,
        processRunner,
        timeoutMs,
      }));
      continue;
    }
    const inventory = inventoryStrategies[strategy];
    if (typeof inventory !== 'function') {
      fail(
        'REALIZATION_PUBLIC_INVENTORY_UNAVAILABLE',
        'The selected stack inventory strategy has no registered direct adapter.',
        { strategy },
      );
    }
    inventories.push(await inventory({
      harnesses: deepFreeze([...harnesses]),
      nodeExecutable: process.execPath,
      processRunner,
      projectRoot: path.resolve(projectRoot),
      resourceHarnesses: deepFreeze(relatedResourceHarnesses(stack, harnesses)),
      timeoutMs,
    }));
  }
  const compared = comparePublicSurfaceInventory({
    manifest: completeManifest,
    inventories,
    stackNativeSurfaces: stackNativeSurfaces(strategies),
  });
  return deepFreeze({
    schemaVersion: 1,
    status: 'passed',
    inventories,
    surfaces: compared,
    contracts: [
      ...contracts,
      {
        kind: 'public-surface-closure',
        status: 'passed',
        unexpectedCount: 0,
      },
    ],
  });
}
