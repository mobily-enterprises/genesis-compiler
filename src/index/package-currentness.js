import path from 'node:path';

import { asDiagnostic, GenesisError } from './errors.js';
import { parseJavaScript } from './source.js';
import {
  isNonArrayObject,
  normalizeRelative,
  pathState,
  readRegularFileInside,
  sha256,
  stableJson,
} from './utils.js';

export const PACKAGE_CURRENTNESS_PATH = '.genesis/package-currentness.json';
export const PACKAGE_CURRENTNESS_SCHEMA_VERSION = 1;

const DESCRIPTOR_PATH = 'package.descriptor.mjs';
const MANIFEST_PATH = 'package.json';
const LOCK_PATH = 'package-lock.json';
const HASH = /^sha256:[0-9a-f]{64}$/u;
const REGULAR_MODES = new Set([0o100644, 0o100755]);

function fail(code, message, details = undefined) {
  throw new GenesisError(code, message, details);
}

function exactKeys(value, required) {
  return isNonArrayObject(value)
    && Object.keys(value).length === required.length
    && required.every((key) => Object.hasOwn(value, key));
}

function canonicalPath(value, label) {
  let normalized;
  try {
    normalized = normalizeRelative(value);
  } catch {
    normalized = null;
  }
  if (
    typeof value !== 'string'
    || normalized !== value
    || !normalized
    || normalized.startsWith('.genesis/')
    || normalized.startsWith('genesis/')
    || normalized.startsWith('node_modules/')
  ) {
    fail('PACKAGE_CURRENTNESS_PATH_INVALID', `${label} is not one safe package path.`, {
      path: value,
    });
  }
  return normalized;
}

function canonicalState(value, expectedPath, expectedRole = null) {
  const required = expectedRole === null
    ? ['contentHash', 'mode', 'path']
    : ['contentHash', 'mode', 'path', 'role'];
  if (
    !exactKeys(value, required)
    || value.path !== expectedPath
    || (expectedRole !== null && value.role !== expectedRole)
    || !HASH.test(value.contentHash || '')
    || !REGULAR_MODES.has(value.mode)
  ) {
    fail(
      'PACKAGE_CURRENTNESS_INVALID',
      `Accepted package state is malformed for ${expectedPath}.`,
      { entry: value },
    );
  }
  return {
    path: expectedPath,
    ...(expectedRole === null ? {} : { role: expectedRole }),
    contentHash: value.contentHash,
    mode: value.mode,
  };
}

function canonicalResources(value) {
  if (!Array.isArray(value)) {
    fail('PACKAGE_CURRENTNESS_INVALID', 'Accepted package resources must be an ordered list.');
  }
  const resources = value.map((entry) => {
    let owner;
    try {
      owner = normalizeRelative(entry?.owner);
    } catch {
      owner = null;
    }
    if (
      !exactKeys(entry, ['owner', 'path'])
      || typeof entry.owner !== 'string'
      || owner !== entry.owner
      || !owner.startsWith('genesis/')
      || !owner.endsWith('.md')
    ) {
      fail('PACKAGE_CURRENTNESS_INVALID', 'Accepted package resource ownership is malformed.', {
        entry,
      });
    }
    return {
      path: canonicalPath(entry.path, 'Runtime resource'),
      owner: entry.owner,
    };
  }).sort((left, right) => (
    left.path.localeCompare(right.path) || left.owner.localeCompare(right.owner)
  ));
  const duplicate = resources.find((entry, index) => (
    index > 0 && entry.path === resources[index - 1].path
  ));
  if (duplicate) {
    fail('PACKAGE_CURRENTNESS_INVALID', 'A runtime resource has more than one package owner.', {
      path: duplicate.path,
    });
  }
  if (stableJson(value) !== stableJson(resources)) {
    fail('PACKAGE_CURRENTNESS_INVALID', 'Accepted package resources are not canonically ordered.');
  }
  return resources;
}

export function parsePackageCurrentness(value) {
  if (
    !exactKeys(value, [
      'contractHash',
      'descriptor',
      'files',
      'resources',
      'schemaVersion',
    ])
    || value.schemaVersion !== PACKAGE_CURRENTNESS_SCHEMA_VERSION
    || !HASH.test(value.contractHash || '')
    || !Array.isArray(value.files)
    || value.files.length !== 2
  ) {
    fail('PACKAGE_CURRENTNESS_INVALID', 'Package currentness has an unsupported schema.');
  }
  const descriptor = canonicalState(value.descriptor, DESCRIPTOR_PATH);
  const files = [
    canonicalState(value.files[0], MANIFEST_PATH, 'manifest'),
    canonicalState(value.files[1], LOCK_PATH, 'lock'),
  ];
  const resources = canonicalResources(value.resources);
  return Object.freeze({
    schemaVersion: PACKAGE_CURRENTNESS_SCHEMA_VERSION,
    contractHash: value.contractHash,
    descriptor: Object.freeze(descriptor),
    files: Object.freeze(files.map(Object.freeze)),
    resources: Object.freeze(resources.map(Object.freeze)),
  });
}

export function parsePackageCurrentnessSource(source) {
  let value;
  try {
    value = JSON.parse(source);
  } catch (error) {
    fail('PACKAGE_CURRENTNESS_INVALID', 'Package currentness must be UTF-8 JSON.', {
      path: PACKAGE_CURRENTNESS_PATH,
      cause: error.message,
    });
  }
  return parsePackageCurrentness(value);
}

async function optionalSource(root, relative, code, maximum = 8 * 1024 * 1024) {
  try {
    return (
      await readRegularFileInside(root, relative, code, maximum)
    ).toString('utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
}

export async function readPackageCurrentness(projectRoot, { required = false } = {}) {
  const source = await optionalSource(
    path.resolve(projectRoot),
    PACKAGE_CURRENTNESS_PATH,
    'PACKAGE_CURRENTNESS_INVALID',
  );
  if (source === null) {
    if (!required) return null;
    fail('PACKAGE_CURRENTNESS_REQUIRED', 'Accepted package currentness is missing.', {
      path: PACKAGE_CURRENTNESS_PATH,
    });
  }
  return Object.freeze({
    path: PACKAGE_CURRENTNESS_PATH,
    source,
    value: parsePackageCurrentnessSource(source),
  });
}

function identifier(node, name) {
  return node?.type === 'Identifier' && node.name === name;
}

function exactCall(node, callee, argument) {
  return node?.type === 'CallExpression'
    && node.optional !== true
    && identifier(node.callee, callee)
    && node.arguments.length === 1
    && identifier(node.arguments[0], argument);
}

function exactObjectCall(node, method, argument) {
  return node?.type === 'CallExpression'
    && node.optional !== true
    && node.arguments.length === 1
    && identifier(node.arguments[0], argument)
    && node.callee?.type === 'MemberExpression'
    && node.callee.computed === false
    && node.callee.optional !== true
    && identifier(node.callee.object, 'Object')
    && identifier(node.callee.property, method);
}

function exactDeepFreezeDeclaration(node) {
  if (
    node?.type !== 'FunctionDeclaration'
    || node.async
    || node.generator
    || !identifier(node.id, 'deepFreeze')
    || node.params.length !== 1
    || !identifier(node.params[0], 'value')
    || node.body?.type !== 'BlockStatement'
    || node.body.body.length !== 2
  ) return false;
  const [loop, returned] = node.body.body;
  const declaration = loop?.left;
  const child = declaration?.declarations?.[0];
  const condition = loop?.body?.body?.[0];
  const recursive = condition?.consequent?.body?.[0]?.expression;
  return loop?.type === 'ForOfStatement'
    && loop.await === false
    && declaration?.type === 'VariableDeclaration'
    && declaration.kind === 'const'
    && declaration.declarations.length === 1
    && identifier(child?.id, 'child')
    && child.init === null
    && exactObjectCall(loop.right, 'values', 'value')
    && loop.body?.type === 'BlockStatement'
    && loop.body.body.length === 1
    && condition?.type === 'IfStatement'
    && condition.alternate === null
    && condition.test?.type === 'LogicalExpression'
    && condition.test.operator === '&&'
    && condition.test.left?.type === 'BinaryExpression'
    && condition.test.left.operator === '!=='
    && identifier(condition.test.left.left, 'child')
    && condition.test.left.right?.type === 'NullLiteral'
    && condition.test.right?.type === 'BinaryExpression'
    && condition.test.right.operator === '==='
    && condition.test.right.left?.type === 'UnaryExpression'
    && condition.test.right.left.operator === 'typeof'
    && identifier(condition.test.right.left.argument, 'child')
    && condition.test.right.right?.type === 'StringLiteral'
    && condition.test.right.right.value === 'object'
    && condition.consequent?.type === 'BlockStatement'
    && condition.consequent.body.length === 1
    && condition.consequent.body[0]?.type === 'ExpressionStatement'
    && exactCall(recursive, 'deepFreeze', 'child')
    && returned?.type === 'ReturnStatement'
    && exactObjectCall(returned.argument, 'freeze', 'value');
}

function exactDescriptorDeclaration(node, { frozen }) {
  if (
    node?.type !== 'VariableDeclaration'
    || node.kind !== 'const'
    || node.declarations.length !== 1
  ) return null;
  const declaration = node.declarations[0];
  if (!identifier(declaration.id, 'descriptor')) return null;
  if (!frozen) return declaration.init?.type === 'ObjectExpression' ? declaration.init : null;
  if (
    declaration.init?.type !== 'CallExpression'
    || declaration.init.optional === true
    || !identifier(declaration.init.callee, 'deepFreeze')
    || declaration.init.arguments.length !== 1
    || declaration.init.arguments[0]?.type !== 'ObjectExpression'
  ) return null;
  return declaration.init.arguments[0];
}

function exactDefaultDescriptorExport(node) {
  return node?.type === 'ExportDefaultDeclaration'
    && identifier(node.declaration, 'descriptor');
}

function descriptorExport(ast) {
  const body = ast.program.body;
  if (
    body.length === 1
    && body[0]?.type === 'ExportDefaultDeclaration'
    && body[0].declaration?.type === 'ObjectExpression'
  ) return body[0].declaration;
  if (body.length === 2 && exactDefaultDescriptorExport(body[1])) {
    const literal = exactDescriptorDeclaration(body[0], { frozen: false });
    if (literal) return literal;
  }
  if (
    body.length === 3
    && exactDeepFreezeDeclaration(body[0])
    && exactDefaultDescriptorExport(body[2])
  ) {
    const literal = exactDescriptorDeclaration(body[1], { frozen: true });
    if (literal) return literal;
  }
  fail(
    'PACKAGE_DESCRIPTOR_INVALID',
    'Package descriptor must be one exact immutable static default export.',
    {
      path: DESCRIPTOR_PATH,
      guidance: 'Export one object literal directly, bind one unmodified const descriptor, or use the proven local deepFreeze wrapper.',
    },
  );
}

function staticValue(node, label) {
  if (node?.type === 'StringLiteral') return node.value;
  if (node?.type === 'NumericLiteral') return node.value;
  if (node?.type === 'BooleanLiteral') return node.value;
  if (node?.type === 'NullLiteral') return null;
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0]?.value?.cooked ?? '';
  }
  if (node?.type === 'ArrayExpression') {
    return node.elements.map((entry) => {
      if (!entry || entry.type === 'SpreadElement') {
        fail('PACKAGE_DESCRIPTOR_INVALID', `${label} contains a non-static array entry.`);
      }
      return staticValue(entry, label);
    });
  }
  if (node?.type === 'ObjectExpression') {
    const result = {};
    for (const property of node.properties) {
      if (
        property.type !== 'ObjectProperty'
        || property.computed
        || property.type === 'SpreadElement'
      ) {
        fail('PACKAGE_DESCRIPTOR_INVALID', `${label} contains a non-static object entry.`);
      }
      const key = property.key.name ?? property.key.value;
      if (
        typeof key !== 'string'
        || ['__proto__', 'constructor', 'prototype'].includes(key)
        || Object.hasOwn(result, key)
      ) {
        fail('PACKAGE_DESCRIPTOR_INVALID', `${label} contains an invalid object key.`);
      }
      result[key] = staticValue(property.value, `${label}.${key}`);
    }
    return result;
  }
  fail('PACKAGE_DESCRIPTOR_INVALID', `${label} must be static literal data.`, {
    nodeType: node?.type || null,
  });
}

function parseDescriptor(source) {
  let ast;
  try {
    ast = parseJavaScript(source, DESCRIPTOR_PATH, 'module');
  } catch (error) {
    fail('PACKAGE_DESCRIPTOR_INVALID', 'Package descriptor is not valid static JavaScript.', {
      path: DESCRIPTOR_PATH,
      cause: error.message,
    });
  }
  const value = staticValue(
    descriptorExport(ast),
    'Package descriptor',
  );
  if (!isNonArrayObject(value)) {
    fail('PACKAGE_DESCRIPTOR_INVALID', 'Package descriptor default export must be an object.');
  }
  return value;
}

function parseJson(source, relative, code) {
  let value;
  try {
    value = JSON.parse(source);
  } catch (error) {
    fail(code, `${relative} is malformed JSON.`, { path: relative, cause: error.message });
  }
  if (!isNonArrayObject(value)) {
    fail(code, `${relative} must contain one object.`, { path: relative });
  }
  return value;
}

function stringMap(value, label) {
  if (value === undefined) return {};
  if (!isNonArrayObject(value)) {
    fail('PACKAGE_BOUNDARY_INVALID', `${label} must be a dependency map.`);
  }
  const result = {};
  for (const key of Object.keys(value).sort()) {
    if (typeof value[key] !== 'string' || !key) {
      fail('PACKAGE_BOUNDARY_INVALID', `${label} contains a malformed dependency.`, {
        dependency: key,
      });
    }
    result[key] = value[key];
  }
  return result;
}

function canonicalTarget(value, label) {
  if (typeof value !== 'string') {
    fail('PACKAGE_BOUNDARY_INVALID', `${label} must be a package-relative path.`);
  }
  const withoutPrefix = value.startsWith('./') ? value.slice(2) : value;
  return canonicalPath(withoutPrefix, label);
}

function flattenedTargets(value, label, output = []) {
  if (value === null || value === undefined) return output;
  if (typeof value === 'string') {
    output.push(canonicalTarget(value, label));
    return output;
  }
  if (Array.isArray(value)) {
    for (const entry of value) flattenedTargets(entry, label, output);
    return output;
  }
  if (!isNonArrayObject(value)) {
    fail('PACKAGE_BOUNDARY_INVALID', `${label} contains an unsupported target.`);
  }
  for (const entry of Object.values(value)) flattenedTargets(entry, label, output);
  return output;
}

function exportSubpaths(manifest) {
  if (manifest.exports === undefined) return manifest.main === undefined ? [] : ['.'];
  if (typeof manifest.exports === 'string' || Array.isArray(manifest.exports)) return ['.'];
  if (!isNonArrayObject(manifest.exports)) {
    fail('PACKAGE_BOUNDARY_INVALID', 'package.json#exports is malformed.');
  }
  const keys = Object.keys(manifest.exports);
  const subpaths = keys.filter((key) => key === '.' || key.startsWith('./'));
  if (subpaths.length === 0) return ['.'];
  if (subpaths.length !== keys.length) {
    fail('PACKAGE_BOUNDARY_INVALID', 'package.json#exports mixes subpaths and conditions.');
  }
  return subpaths.sort();
}

function packageExportTargets(manifest) {
  if (manifest.exports !== undefined) {
    return [...new Set(flattenedTargets(manifest.exports, 'Package export'))].sort();
  }
  if (manifest.main !== undefined) return [canonicalTarget(manifest.main, 'Package main')];
  return [];
}

function packageBins(manifest) {
  if (manifest.bin === undefined) return [];
  if (typeof manifest.bin === 'string') {
    const name = String(manifest.name || '').replace(/^@[^/]+\//u, '');
    if (!name) fail('PACKAGE_BOUNDARY_INVALID', 'String package bin requires a package name.');
    return [{ name, path: canonicalTarget(manifest.bin, `Command ${name}`) }];
  }
  if (!isNonArrayObject(manifest.bin)) {
    fail('PACKAGE_BOUNDARY_INVALID', 'package.json#bin must be a string or object.');
  }
  return Object.keys(manifest.bin).sort().map((name) => ({
    name,
    path: canonicalTarget(manifest.bin[name], `Command ${name}`),
  }));
}

function descriptorSubpaths(descriptor) {
  const surfaces = descriptor.metadata?.apiSummary?.surfaces;
  if (!Array.isArray(surfaces)) {
    fail('PACKAGE_DESCRIPTOR_INVALID', 'Package descriptor must declare API summary surfaces.');
  }
  const values = surfaces.map((surface) => {
    if (!isNonArrayObject(surface) || typeof surface.subpath !== 'string') {
      fail('PACKAGE_DESCRIPTOR_INVALID', 'Package descriptor contains a malformed API surface.');
    }
    return surface.subpath;
  }).sort();
  if (new Set(values).size !== values.length) {
    fail('PACKAGE_DESCRIPTOR_INVALID', 'Package descriptor repeats an API subpath.');
  }
  return values;
}

function normalizeOwnership(ownershipManifests) {
  if (!Array.isArray(ownershipManifests)) {
    fail('PACKAGE_CURRENTNESS_INVALID', 'Package validation requires exact ownership manifests.');
  }
  const claims = new Map();
  const resources = [];
  for (const entry of ownershipManifests) {
    const value = entry?.value || entry;
    let programFile;
    try {
      programFile = normalizeRelative(value?.programFile);
    } catch {
      programFile = null;
    }
    if (
      !isNonArrayObject(value)
      || typeof value.programFile !== 'string'
      || programFile !== value.programFile
      || !programFile.startsWith('genesis/')
      || !programFile.endsWith('.md')
      || !Array.isArray(value.files)
      || !Array.isArray(value.boundaryEvidence)
    ) {
      fail('PACKAGE_CURRENTNESS_INVALID', 'Package validation received malformed ownership.');
    }
    for (const file of value.files) {
      let filePath;
      try {
        filePath = normalizeRelative(file?.path);
      } catch {
        filePath = null;
      }
      if (
        typeof file?.path !== 'string'
        || filePath !== file.path
        || !filePath
        || !['primary', 'auxiliary', 'resource'].includes(file.role)
      ) {
        fail('PACKAGE_CURRENTNESS_INVALID', 'Package validation received malformed ownership files.');
      }
      const claim = {
        owner: programFile,
        role: file.role,
        boundaryEvidence: value.boundaryEvidence,
      };
      if (!claims.has(filePath)) claims.set(filePath, []);
      claims.get(filePath).push(claim);
      if (file.role === 'resource') resources.push({ path: filePath, owner: programFile });
    }
  }
  resources.sort((left, right) => (
    left.path.localeCompare(right.path) || left.owner.localeCompare(right.owner)
  ));
  const duplicateResource = resources.find((entry, index) => (
    index > 0 && entry.path === resources[index - 1].path
  ));
  if (duplicateResource) {
    fail('PACKAGE_RESOURCE_OWNERSHIP_CONFLICT', 'Runtime resource has multiple owners.', {
      path: duplicateResource.path,
    });
  }
  const conflictingResource = resources.find(({ path: resourcePath }) => (
    (claims.get(resourcePath) || []).length !== 1
  ));
  if (conflictingResource) {
    fail('PACKAGE_RESOURCE_OWNERSHIP_CONFLICT', 'Runtime resource also has a non-resource owner.', {
      path: conflictingResource.path,
      owners: claims.get(conflictingResource.path).map(({ owner, role }) => ({ owner, role })),
    });
  }
  return { claims, resources };
}

function exactClaim(claims, target, role, evidenceKind = null) {
  const observed = claims.get(target) || [];
  if (observed.length !== 1 || observed[0].role !== role) {
    fail('PACKAGE_BOUNDARY_OWNERSHIP_INVALID', `Package path lacks one exact ${role} owner: ${target}`, {
      path: target,
      expectedRole: role,
      claims: observed.map(({ owner, role: observedRole }) => ({ owner, role: observedRole })),
    });
  }
  if (
    evidenceKind !== null
    && !observed[0].boundaryEvidence.some((entry) => (
      entry.kind === evidenceKind && entry.source === MANIFEST_PATH
    ))
  ) {
    fail('PACKAGE_BOUNDARY_EVIDENCE_INVALID', `Package path lacks ${evidenceKind} evidence: ${target}`, {
      path: target,
      owner: observed[0].owner,
    });
  }
  return observed[0];
}

function globExpression(pattern) {
  let expression = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (character === '*' && pattern[index + 1] === '*') {
      expression += '.*';
      index += 1;
    } else if (character === '*') expression += '[^/]*';
    else if (character === '?') expression += '[^/]';
    else expression += character.replace(/[.+^${}()|[\]\\]/gu, '\\$&');
  }
  return new RegExp(`^${expression}$`, 'u');
}

function publishedBy(files, requiredPath) {
  return files.some((entry) => {
    const normalized = entry.replace(/^\.\//u, '').replace(/\/+$/u, '');
    if (!normalized) return false;
    if (/[*?]/u.test(normalized)) return globExpression(normalized).test(requiredPath);
    return requiredPath === normalized || requiredPath.startsWith(`${normalized}/`);
  });
}

function assertPublishedPaths(manifest, requiredPaths) {
  if (
    !Array.isArray(manifest.files)
    || manifest.files.some((entry) => typeof entry !== 'string' || !entry.trim())
  ) {
    fail(
      'PACKAGE_PUBLISH_INVENTORY_INVALID',
      'Runtime package must declare an exact package.json#files inventory.',
    );
  }
  const missing = [...new Set(requiredPaths)]
    .filter((required) => !publishedBy(manifest.files, required))
    .sort();
  if (missing.length > 0) {
    fail(
      'PACKAGE_RUNTIME_RESOURCE_UNPUBLISHED',
      'Package publish inventory omits required runtime paths.',
      { missing },
    );
  }
}

function sameValue(left, right) {
  return stableJson(left) === stableJson(right);
}

function assertDescriptorCoherence(descriptor, manifest) {
  if (
    descriptor.packageId !== manifest.name
    || descriptor.version !== manifest.version
  ) {
    fail('PACKAGE_DESCRIPTOR_COHERENCE_INVALID', 'Descriptor package identity differs from package.json.', {
      descriptorPackageId: descriptor.packageId || null,
      manifestName: manifest.name || null,
      descriptorVersion: descriptor.version || null,
      manifestVersion: manifest.version || null,
    });
  }
  const descriptorRuntime = stringMap(
    descriptor.mutations?.dependencies?.runtime,
    'Descriptor runtime dependencies',
  );
  const descriptorDev = stringMap(
    descriptor.mutations?.dependencies?.dev,
    'Descriptor development dependencies',
  );
  const manifestRuntime = stringMap(manifest.dependencies, 'Package runtime dependencies');
  const manifestDev = stringMap(manifest.devDependencies, 'Package development dependencies');
  if (!sameValue(descriptorRuntime, manifestRuntime) || !sameValue(descriptorDev, manifestDev)) {
    fail('PACKAGE_DESCRIPTOR_COHERENCE_INVALID', 'Descriptor dependencies differ from package.json.', {
      descriptorRuntime,
      manifestRuntime,
      descriptorDev,
      manifestDev,
    });
  }
  const expectedSubpaths = exportSubpaths(manifest);
  const observedSubpaths = descriptorSubpaths(descriptor);
  if (!sameValue(expectedSubpaths, observedSubpaths)) {
    fail('PACKAGE_DESCRIPTOR_COHERENCE_INVALID', 'Descriptor API subpaths differ from package exports.', {
      expectedSubpaths,
      observedSubpaths,
    });
  }
  return { descriptorRuntime, descriptorDev, exportSubpaths: expectedSubpaths };
}

function assertLockCoherence(lock, manifest, bins) {
  if (![2, 3].includes(lock.lockfileVersion) || !isNonArrayObject(lock.packages?.[''])) {
    fail('PACKAGE_LOCK_COHERENCE_INVALID', 'package-lock.json requires a supported exact root record.');
  }
  const root = lock.packages[''];
  const comparisons = [
    ['name', root.name, manifest.name],
    ['version', root.version, manifest.version],
    ['dependencies', stringMap(root.dependencies, 'Lock runtime dependencies'), stringMap(manifest.dependencies, 'Package runtime dependencies')],
    ['devDependencies', stringMap(root.devDependencies, 'Lock development dependencies'), stringMap(manifest.devDependencies, 'Package development dependencies')],
    ['optionalDependencies', stringMap(root.optionalDependencies, 'Lock optional dependencies'), stringMap(manifest.optionalDependencies, 'Package optional dependencies')],
    ['peerDependencies', stringMap(root.peerDependencies, 'Lock peer dependencies'), stringMap(manifest.peerDependencies, 'Package peer dependencies')],
    ['engines', root.engines || {}, manifest.engines || {}],
    ['bin', Object.fromEntries(bins.map((entry) => [entry.name, entry.path])), Object.fromEntries(
      Object.entries(root.bin || {}).map(([name, target]) => [name, canonicalTarget(target, `Lock command ${name}`)]),
    )],
  ];
  const mismatch = comparisons.find(([, left, right]) => !sameValue(left ?? null, right ?? null));
  if (mismatch) {
    fail('PACKAGE_LOCK_COHERENCE_INVALID', `package-lock root ${mismatch[0]} differs from package.json.`, {
      field: mismatch[0],
      lock: mismatch[1] ?? null,
      manifest: mismatch[2] ?? null,
    });
  }
  if (lock.name !== undefined && lock.name !== manifest.name) {
    fail('PACKAGE_LOCK_COHERENCE_INVALID', 'package-lock package name differs from package.json.');
  }
  if (lock.version !== undefined && lock.version !== manifest.version) {
    fail('PACKAGE_LOCK_COHERENCE_INVALID', 'package-lock package version differs from package.json.');
  }
  return root;
}

async function capturedState(root, relative, code) {
  const state = await pathState(path.join(root, ...relative.split('/')), false);
  if (!state.exists || state.symlink || state.special || !state.hash || !Number.isInteger(state.mode)) {
    fail(code, `Required package path is not a regular file: ${relative}`, { path: relative });
  }
  return { path: relative, contentHash: state.hash, mode: state.mode };
}

async function observedPackageCurrentness(sourceRoot, ownershipManifests) {
  const root = path.resolve(sourceRoot);
  const [descriptorSource, manifestSource, lockSource] = await Promise.all([
    optionalSource(root, DESCRIPTOR_PATH, 'PACKAGE_DESCRIPTOR_INVALID'),
    optionalSource(root, MANIFEST_PATH, 'PACKAGE_BOUNDARY_INVALID'),
    optionalSource(root, LOCK_PATH, 'PACKAGE_LOCK_COHERENCE_INVALID', 32 * 1024 * 1024),
  ]);
  if (descriptorSource === null) {
    fail('PACKAGE_DESCRIPTOR_REQUIRED', 'Package currentness requires package.descriptor.mjs.', {
      path: DESCRIPTOR_PATH,
    });
  }
  if (manifestSource === null) {
    fail('PACKAGE_BOUNDARY_REQUIRED', 'Package descriptor requires package.json.', {
      path: MANIFEST_PATH,
    });
  }
  if (lockSource === null) {
    fail('PACKAGE_LOCK_REQUIRED', 'Package descriptor requires package-lock.json.', {
      path: LOCK_PATH,
    });
  }
  const descriptor = parseDescriptor(descriptorSource);
  const manifest = parseJson(manifestSource, MANIFEST_PATH, 'PACKAGE_BOUNDARY_INVALID');
  const lock = parseJson(lockSource, LOCK_PATH, 'PACKAGE_LOCK_COHERENCE_INVALID');
  const ownership = normalizeOwnership(ownershipManifests);
  if ((ownership.claims.get(MANIFEST_PATH) || []).length > 0) {
    fail('PACKAGE_BOUNDARY_OWNERSHIP_INVALID', 'package.json must remain shared boundary evidence, not module-owned.');
  }
  if ((ownership.claims.get(LOCK_PATH) || []).length > 0) {
    fail('PACKAGE_BOUNDARY_OWNERSHIP_INVALID', 'package-lock.json must remain shared package state, not module-owned.');
  }
  const descriptorOwner = exactClaim(ownership.claims, DESCRIPTOR_PATH, 'auxiliary');
  const exports = packageExportTargets(manifest);
  const bins = packageBins(manifest);
  const exportOwners = exports.map((target) => ({
    path: target,
    owner: exactClaim(ownership.claims, target, 'primary', 'package-export').owner,
  }));
  const binOwners = bins.map((entry) => ({
    ...entry,
    owner: exactClaim(ownership.claims, entry.path, 'primary', 'command').owner,
  }));
  const descriptorContract = assertDescriptorCoherence(descriptor, manifest);
  const lockRoot = assertLockCoherence(lock, manifest, bins);
  assertPublishedPaths(manifest, [
    DESCRIPTOR_PATH,
    ...exports,
    ...bins.map(({ path: file }) => file),
    ...ownership.resources.map(({ path: file }) => file),
  ]);
  for (const bin of bins) {
    const state = await pathState(path.join(root, ...bin.path.split('/')), false);
    if (!state.exists || state.symlink || state.special || (state.mode & 0o111) === 0) {
      fail('PACKAGE_BOUNDARY_INVALID', `Package command is not an executable regular file: ${bin.path}`, {
        path: bin.path,
        command: bin.name,
      });
    }
  }
  for (const target of [...exports, ...ownership.resources.map(({ path: file }) => file)]) {
    await capturedState(root, target, 'PACKAGE_BOUNDARY_INVALID');
  }
  const [descriptorState, manifestState, lockState] = await Promise.all([
    capturedState(root, DESCRIPTOR_PATH, 'PACKAGE_DESCRIPTOR_INVALID'),
    capturedState(root, MANIFEST_PATH, 'PACKAGE_BOUNDARY_INVALID'),
    capturedState(root, LOCK_PATH, 'PACKAGE_LOCK_COHERENCE_INVALID'),
  ]);
  const contract = {
    descriptor: {
      packageId: descriptor.packageId,
      version: descriptor.version,
      ...descriptorContract,
      owner: descriptorOwner.owner,
    },
    package: {
      name: manifest.name,
      version: manifest.version,
      dependencies: stringMap(manifest.dependencies, 'Package runtime dependencies'),
      devDependencies: stringMap(manifest.devDependencies, 'Package development dependencies'),
      optionalDependencies: stringMap(manifest.optionalDependencies, 'Package optional dependencies'),
      peerDependencies: stringMap(manifest.peerDependencies, 'Package peer dependencies'),
      engines: manifest.engines || {},
      exports: exportOwners,
      bins: binOwners,
      files: manifest.files,
    },
    lockRoot,
    resources: ownership.resources,
  };
  return {
    schemaVersion: PACKAGE_CURRENTNESS_SCHEMA_VERSION,
    contractHash: sha256(stableJson(contract)),
    descriptor: descriptorState,
    files: [
      { ...manifestState, role: 'manifest' },
      { ...lockState, role: 'lock' },
    ],
    resources: ownership.resources,
  };
}

function stateCurrent(accepted, observed) {
  return accepted.contentHash === observed.contentHash && accepted.mode === observed.mode;
}

function statusFiles(accepted, observed) {
  return observed.map((file) => {
    const expected = accepted.find((entry) => entry.path === file.path);
    return {
      path: file.path,
      role: file.role,
      status: expected && stateCurrent(expected, file) ? 'current' : 'modified',
    };
  });
}

export async function inspectPackageCurrentness({
  ownershipManifests = [],
  projectRoot,
} = {}) {
  const root = path.resolve(projectRoot);
  const [descriptorState, acceptedState] = await Promise.all([
    pathState(path.join(root, DESCRIPTOR_PATH), false),
    pathState(path.join(root, ...PACKAGE_CURRENTNESS_PATH.split('/')), false),
  ]);
  if (!descriptorState.exists && !acceptedState.exists) {
    return Object.freeze({ status: 'not-applicable', path: PACKAGE_CURRENTNESS_PATH });
  }
  if (!descriptorState.exists) {
    return Object.freeze({
      status: 'invalid',
      path: PACKAGE_CURRENTNESS_PATH,
      diagnostic: asDiagnostic(new GenesisError(
        'PACKAGE_DESCRIPTOR_REQUIRED',
        'Accepted package currentness exists without package.descriptor.mjs.',
        { path: DESCRIPTOR_PATH },
      )),
    });
  }
  try {
    const observed = await observedPackageCurrentness(root, ownershipManifests);
    const accepted = await readPackageCurrentness(root);
    if (accepted === null) {
      return Object.freeze({
        status: 'migration-required',
        path: PACKAGE_CURRENTNESS_PATH,
        descriptor: { path: DESCRIPTOR_PATH, status: 'unproven' },
        files: observed.files.map(({ path: file, role }) => ({
          path: file,
          role,
          status: 'unproven',
        })),
        resources: observed.resources,
      });
    }
    const descriptorCurrent = stateCurrent(accepted.value.descriptor, observed.descriptor);
    const files = statusFiles(accepted.value.files, observed.files);
    const fileModified = !descriptorCurrent || files.some(({ status }) => status !== 'current');
    const contractCurrent = accepted.value.contractHash === observed.contractHash
      && stableJson(accepted.value.resources) === stableJson(observed.resources);
    return Object.freeze({
      status: fileModified ? 'modified' : contractCurrent ? 'current' : 'outdated',
      path: PACKAGE_CURRENTNESS_PATH,
      schemaVersion: accepted.value.schemaVersion,
      contractStatus: contractCurrent ? 'current' : 'outdated',
      descriptor: {
        path: DESCRIPTOR_PATH,
        status: descriptorCurrent ? 'current' : 'modified',
      },
      files,
      resources: observed.resources,
    });
  } catch (error) {
    return Object.freeze({
      status: 'invalid',
      path: PACKAGE_CURRENTNESS_PATH,
      diagnostic: asDiagnostic(error),
    });
  }
}

export async function preparePackageCurrentnessWrite({
  ownershipManifests = [],
  projectRoot,
  sourceRoot = projectRoot,
} = {}) {
  const observed = await observedPackageCurrentness(sourceRoot, ownershipManifests);
  const content = stableJson(observed);
  const relative = PACKAGE_CURRENTNESS_PATH;
  const existing = await optionalSource(
    path.resolve(projectRoot),
    relative,
    'PACKAGE_CURRENTNESS_INVALID',
  );
  return Object.freeze({
    relative,
    content,
    mode: 0o644,
    changed: existing !== content,
    expectedState: await pathState(path.join(projectRoot, ...relative.split('/')), false),
    contractHash: observed.contractHash,
    resources: Object.freeze(observed.resources.map(Object.freeze)),
  });
}
