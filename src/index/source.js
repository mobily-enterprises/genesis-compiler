import path from 'node:path';

import { parse } from '@babel/parser';
import { parse as parseVueSfc } from '@vue/compiler-sfc';

import { fail } from './errors.js';
import { analyzeFileDocumentSource } from './file-document.js';
import { readProgramGraph } from './graph.js';
import { readOwnershipIndex } from './ownership.js';
import { runGit } from './process.js';
import { analyzePythonSource } from './python.js';
import {
  targetAdapterForPath,
  targetAdapterOperation,
} from './target-adapters.js';
import {
  readRegularFileInside,
  flattenManifestTargets,
  toPosix,
  wildcardMatch,
} from './utils.js';

export function parseJavaScript(
  source,
  filename = 'unknown.js',
  sourceType = 'unambiguous',
  extraPlugins = [],
) {
  const options = {
      sourceType,
      sourceFilename: filename,
      allowAwaitOutsideFunction: sourceType !== 'script',
      allowReturnOutsideFunction: false,
      plugins: [
        'dynamicImport',
        'jsx',
        'topLevelAwait',
        ...extraPlugins,
      ],
    };
  let lastError;
  for (const importPlugin of ['importAttributes', 'importAssertions']) {
    try {
      return parse(source, {
        ...options,
        plugins: [...options.plugins, importPlugin],
      });
    } catch (error) {
      lastError = error;
    }
  }
  fail('INVALID_IMPLEMENTATION', `JavaScript is not parseable in ${filename}: ${lastError.message}`, {
    file: filename,
    line: lastError.loc?.line,
    column: lastError.loc?.column,
  });
}

function declaredNames(declaration) {
  if (!declaration) return [];
  if (
    declaration.type === 'FunctionDeclaration'
    || declaration.type === 'ClassDeclaration'
  ) return declaration.id ? [declaration.id.name] : [];
  if (declaration.type === 'VariableDeclaration') {
    const names = [];
    const visit = (pattern) => {
      if (pattern.type === 'Identifier') names.push(pattern.name);
      else if (pattern.type === 'RestElement') visit(pattern.argument);
      else if (pattern.type === 'AssignmentPattern') visit(pattern.left);
      else if (pattern.type === 'ObjectPattern') {
        for (const property of pattern.properties) {
          if (property.type === 'RestElement') visit(property.argument);
          else visit(property.value);
        }
      } else if (pattern.type === 'ArrayPattern') {
        for (const element of pattern.elements) if (element) visit(element);
      }
    };
    for (const item of declaration.declarations) visit(item.id);
    return names;
  }
  return [];
}

function localBindings(ast) {
  const bindings = new Map();
  for (const statement of ast.program.body) {
    const declaration = statement.type === 'ExportNamedDeclaration'
      ? statement.declaration
      : statement;
    if (
      declaration?.type === 'FunctionDeclaration'
      || declaration?.type === 'ClassDeclaration'
    ) {
      if (declaration.id) bindings.set(declaration.id.name, declaration);
    } else if (declaration?.type === 'VariableDeclaration') {
      for (const item of declaration.declarations) {
        if (item.id.type === 'Identifier') {
          let value = item.init;
          if (value?.type === 'TSAsExpression') value = value.expression;
          bindings.set(item.id.name, value || item);
        }
      }
    } else if (statement.type === 'ImportDeclaration') {
      if (statement.importKind === 'type') continue;
      for (const specifier of statement.specifiers) {
        if (specifier.importKind === 'type') continue;
        bindings.set(specifier.local.name, {
          type: 'ImportedBinding',
          source: statement.source.value,
          imported: specifier.type === 'ImportDefaultSpecifier'
            ? 'default'
            : specifier.type === 'ImportNamespaceSpecifier'
              ? '*'
              : specifier.imported.name || specifier.imported.value,
        });
      }
    }
  }
  return bindings;
}

function isImportMetaUrl(node) {
  return node?.type === 'MemberExpression'
    && node.computed === false
    && node.property?.type === 'Identifier'
    && node.property.name === 'url'
    && node.object?.type === 'MetaProperty'
    && node.object.meta?.type === 'Identifier'
    && node.object.meta.name === 'import'
    && node.object.property?.type === 'Identifier'
    && node.object.property.name === 'meta';
}

function staticStringValue(node) {
  if (node?.type === 'StringLiteral') return node.value;
  if (
    node?.type === 'TemplateLiteral'
    && node.expressions?.length === 0
    && node.quasis?.length === 1
  ) {
    return node.quasis[0].value.cooked ?? node.quasis[0].value.raw;
  }
  return null;
}

function patternDefinesName(pattern, name) {
  if (!pattern) return false;
  if (pattern.type === 'TSParameterProperty') {
    return patternDefinesName(pattern.parameter, name);
  }
  if (pattern.type === 'Identifier') return pattern.name === name;
  if (pattern.type === 'AssignmentPattern') {
    return patternDefinesName(pattern.left, name);
  }
  if (pattern.type === 'RestElement') {
    return patternDefinesName(pattern.argument, name);
  }
  if (pattern.type === 'ObjectPattern') {
    return pattern.properties.some((property) => (
      property.type === 'RestElement'
        ? patternDefinesName(property.argument, name)
        : patternDefinesName(property.value, name)
    ));
  }
  if (pattern.type === 'ArrayPattern') {
    return pattern.elements.some((element) => patternDefinesName(element, name));
  }
  return false;
}

const lexicalBindingCountCache = new WeakMap();

function lexicalBindingCount(ast, name) {
  let cached = lexicalBindingCountCache.get(ast);
  if (!cached) {
    cached = new Map();
    lexicalBindingCountCache.set(ast, cached);
  }
  if (cached.has(name)) return cached.get(name);
  let count = 0;
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'VariableDeclarator' && patternDefinesName(node.id, name)) {
      count += 1;
    }
    if (
      node.type === 'AssignmentExpression'
      && patternDefinesName(node.left, name)
    ) {
      count += 1;
    }
    if (
      node.type === 'UpdateExpression'
      && patternDefinesName(node.argument, name)
    ) {
      count += 1;
    }
    if (
      (node.type === 'FunctionDeclaration'
        || node.type === 'FunctionExpression'
        || node.type === 'ClassDeclaration'
        || node.type === 'ClassExpression')
      && node.id?.name === name
    ) {
      count += 1;
    }
    if (
      (node.type === 'FunctionDeclaration'
        || node.type === 'FunctionExpression'
        || node.type === 'ArrowFunctionExpression'
        || node.type === 'ObjectMethod'
        || node.type === 'ClassMethod'
        || node.type === 'ClassPrivateMethod')
    ) {
      count += node.params.filter((param) => patternDefinesName(param, name)).length;
    }
    if (node.type === 'ImportDeclaration') {
      count += node.specifiers.filter((specifier) => specifier.local.name === name).length;
    }
    if (
      node.type === 'CatchClause'
      && patternDefinesName(node.param, name)
    ) {
      count += 1;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue;
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
      } else visit(value);
    }
  };
  visit(ast.program);
  cached.set(name, count);
  return count;
}

function topLevelConstInitializer(ast, name) {
  for (const statement of ast.program.body) {
    const declaration = statement.type === 'ExportNamedDeclaration'
      ? statement.declaration
      : statement;
    if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') {
      continue;
    }
    const matches = declaration.declarations.filter((entry) => (
      entry.id?.type === 'Identifier' && entry.id.name === name
    ));
    if (matches.length === 1) return matches[0].init || null;
  }
  return null;
}

function stableLocalValue(ast, bindings, name) {
  if (lexicalBindingCount(ast, name) !== 1) return null;
  const binding = bindings.get(name);
  if (!binding || binding.type === 'ImportedBinding') return null;
  return topLevelConstInitializer(ast, name) === binding ? binding : null;
}

function astPathToNode(root, target) {
  const pathToTarget = [];
  const visit = (node, ancestors = []) => {
    if (!node || typeof node !== 'object') return false;
    if (node === target) {
      pathToTarget.push(...ancestors, node);
      return true;
    }
    const next = [...ancestors, node];
    for (const [key, value] of Object.entries(node)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue;
      if (Array.isArray(value)) {
        for (const item of value) if (visit(item, next)) return true;
      } else if (visit(value, next)) return true;
    }
    return false;
  };
  return visit(root) ? pathToTarget : [];
}

function declarationBindingKind(declaration, name, targetStart) {
  if (!declaration) return null;
  if (
    (declaration.type === 'FunctionDeclaration'
      || declaration.type === 'ClassDeclaration')
    && declaration.id?.name === name
  ) return { kind: 'other' };
  if (declaration.type !== 'VariableDeclaration') return null;
  const matches = declaration.declarations.filter((entry) => (
    patternDefinesName(entry.id, name)
  ));
  if (matches.length === 0) return null;
  if (
    matches.length === 1
    && declaration.kind === 'const'
    && matches[0].id?.type === 'Identifier'
    && matches[0].start < targetStart
  ) {
    const value = staticStringValue(matches[0].init);
    if (value !== null) return { kind: 'static', value };
  }
  return { kind: 'other' };
}

function statementsBindingKind(statements, name, targetStart) {
  const matches = [];
  for (const statement of statements || []) {
    const declaration = statement.type === 'ExportNamedDeclaration'
      ? statement.declaration
      : statement;
    const binding = declarationBindingKind(declaration, name, targetStart);
    if (binding) matches.push(binding);
    if (
      statement.type === 'ImportDeclaration'
      && statement.specifiers.some((specifier) => specifier.local?.name === name)
    ) matches.push({ kind: 'other' });
  }
  return matches.length === 0
    ? null
    : matches.length === 1
      ? matches[0]
      : { kind: 'other' };
}

function functionVarDefinesName(node, name) {
  let found = false;
  const visit = (current, root = false) => {
    if (!current || typeof current !== 'object' || found) return;
    if (
      !root
      && (current.type === 'FunctionDeclaration'
        || current.type === 'FunctionExpression'
        || current.type === 'ArrowFunctionExpression'
        || current.type === 'ObjectMethod'
        || current.type === 'ClassMethod'
        || current.type === 'ClassPrivateMethod')
    ) return;
    if (
      current.type === 'VariableDeclaration'
      && current.kind === 'var'
      && current.declarations.some((entry) => patternDefinesName(entry.id, name))
    ) {
      found = true;
      return;
    }
    for (const [key, value] of Object.entries(current)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue;
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
      } else visit(value);
    }
  };
  visit(node.body, true);
  return found;
}

function computedPropertyBindingAtReference(ast, target, name) {
  const pathToTarget = astPathToNode(ast.program, target);
  if (pathToTarget.length === 0) return null;
  let binding = statementsBindingKind(
    ast.program.body,
    name,
    target.start ?? Number.POSITIVE_INFINITY,
  );
  for (const node of pathToTarget) {
    if (
      node.type === 'FunctionDeclaration'
      || node.type === 'FunctionExpression'
      || node.type === 'ArrowFunctionExpression'
      || node.type === 'ObjectMethod'
      || node.type === 'ClassMethod'
      || node.type === 'ClassPrivateMethod'
    ) {
      const parameterMatches = node.params.filter((param) => (
        patternDefinesName(param, name)
      ));
      if (parameterMatches.length > 0 || functionVarDefinesName(node, name)) {
        binding = parameterMatches.length === 1 && !functionVarDefinesName(node, name)
          ? { kind: 'parameter' }
          : { kind: 'other' };
      }
    }
    if (node.type === 'BlockStatement') {
      const blockBinding = statementsBindingKind(
        node.body,
        name,
        target.start ?? Number.POSITIVE_INFINITY,
      );
      if (blockBinding) binding = blockBinding;
    }
    if (node.type === 'SwitchStatement') {
      const switchBinding = statementsBindingKind(
        node.cases.flatMap((entry) => entry.consequent),
        name,
        target.start ?? Number.POSITIVE_INFINITY,
      );
      if (switchBinding) binding = switchBinding;
    }
    if (node.type === 'StaticBlock') {
      const staticBinding = statementsBindingKind(
        node.body,
        name,
        target.start ?? Number.POSITIVE_INFINITY,
      );
      if (staticBinding) binding = staticBinding;
    }
    if (
      node.type === 'CatchClause'
      && patternDefinesName(node.param, name)
    ) binding = { kind: 'other' };
    if (
      (node.type === 'ForStatement'
        || node.type === 'ForInStatement'
        || node.type === 'ForOfStatement')
    ) {
      const loopBinding = declarationBindingKind(
        node.init || node.left,
        name,
        target.start ?? Number.POSITIVE_INFINITY,
      );
      if (loopBinding) binding = loopBinding;
    }
  }
  return binding;
}

function hasProvableUrlConstructor(ast, bindings) {
  const bindingCount = lexicalBindingCount(ast, 'URL');
  if (bindingCount === 0) return globalPropertyIsUnmodified(ast, 'URL');
  const binding = bindings.get('URL');
  return bindingCount === 1
    && binding?.type === 'ImportedBinding'
    && binding.source === 'node:url'
    && binding.imported === 'URL';
}

function staticModuleUrlReference(node, urlConstructorAvailable) {
  let candidate = node;
  if (
    candidate?.type === 'MemberExpression'
    && candidate.computed === false
    && candidate.property?.type === 'Identifier'
    && candidate.property.name === 'href'
  ) candidate = candidate.object;
  if (
    candidate?.type !== 'NewExpression'
    || candidate.callee?.type !== 'Identifier'
    || candidate.callee.name !== 'URL'
    || !urlConstructorAvailable
    || candidate.arguments?.length !== 2
    || staticStringValue(candidate.arguments[0]) === null
    || !isImportMetaUrl(candidate.arguments[1])
  ) return null;
  return {
    node: candidate,
    source: staticStringValue(candidate.arguments[0]),
  };
}

const CHILD_PROCESS_MODULES = new Set(['child_process', 'node:child_process']);
const NODE_PATH_MODULES = new Set(['node:path', 'path']);
const NODE_URL_MODULES = new Set(['node:url', 'url']);
const NODE_UTIL_MODULES = new Set(['node:util', 'util']);
const NODE_FILE_MODULES = new Set([
  'fs',
  'node:fs',
  'fs/promises',
  'node:fs/promises',
]);
const NODE_FILE_READ_OPERATIONS = new Set([
  'access',
  'lstat',
  'open',
  'readFile',
  'readFileSync',
  'stat',
]);
const NODE_SCRIPT_OPERATIONS = new Set([
  'execFile',
  'execFileSync',
  'spawn',
  'spawnSync',
]);

function exactImportedBinding(node, ast, bindings) {
  if (
    node?.type !== 'Identifier'
    || lexicalBindingCount(ast, node.name) !== 1
  ) return null;
  const binding = bindings.get(node.name);
  return binding?.type === 'ImportedBinding' ? binding : null;
}

function importedOperation(node, ast, bindings, sources, names) {
  const binding = exactImportedBinding(node, ast, bindings);
  return binding
    && sources.has(binding.source)
    && names.has(binding.imported)
    ? binding.imported
    : null;
}

function memberOperation(node, ast, bindings, sources, names) {
  if (
    node?.type !== 'MemberExpression'
    || node.computed
    || node.object?.type !== 'Identifier'
    || node.property?.type !== 'Identifier'
    || !names.has(node.property.name)
  ) return null;
  const binding = exactImportedBinding(node.object, ast, bindings);
  return binding
    && sources.has(binding.source)
    && (binding.imported === 'default' || binding.imported === '*')
    && objectBindingIsUnmodified(ast, node.object.name)
    ? node.property.name
    : null;
}

function exactPathOperation(node, ast, bindings) {
  const names = new Set(['dirname', 'join', 'resolve']);
  return importedOperation(node, ast, bindings, NODE_PATH_MODULES, names)
    || memberOperation(node, ast, bindings, NODE_PATH_MODULES, names);
}

function exactFileUrlToPath(node, ast, bindings) {
  return importedOperation(
    node,
    ast,
    bindings,
    NODE_URL_MODULES,
    new Set(['fileURLToPath']),
  ) === 'fileURLToPath';
}

function safeStaticFilename(filename) {
  if (
    typeof filename !== 'string'
    || !filename
    || filename.includes('\\')
    || filename.includes('\0')
    || path.posix.isAbsolute(filename)
  ) return null;
  const normalized = path.posix.normalize(filename);
  if (
    normalized !== filename
    || normalized === '..'
    || normalized.startsWith('../')
  ) return null;
  return normalized;
}

function relativeProjectUrl(relative, base) {
  if (
    typeof relative !== 'string'
    || relative.includes('\\')
    || relative.includes('\0')
    || relative.startsWith('/')
    || relative.startsWith('//')
    || /^[A-Za-z][A-Za-z0-9+.-]*:/u.test(relative)
  ) return null;
  const pathPart = relative.split(/[?#]/u, 1)[0];
  if (pathPart.length === 0) return base;
  const baseDirectory = base.directory
    ? base.path
    : path.posix.dirname(base.path) === '.'
      ? ''
      : path.posix.dirname(base.path);
  const segments = baseDirectory ? baseDirectory.split('/') : [];
  for (const rawSegment of pathPart.split('/')) {
    let segment;
    try {
      segment = decodeURIComponent(rawSegment);
    } catch {
      return null;
    }
    if (segment.includes('/') || segment.includes('\\') || segment.includes('\0')) {
      return null;
    }
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (segments.length === 0) return null;
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return {
    path: segments.join('/'),
    directory: pathPart.endsWith('/'),
  };
}

function staticProjectFileUrl(
  node,
  ast,
  bindings,
  filename,
  urlConstructorAvailable,
  seen = new Set(),
) {
  if (!node || typeof node !== 'object' || seen.size > 32) return null;
  if (node.type === 'TSAsExpression' || node.type === 'TSNonNullExpression') {
    return staticProjectFileUrl(
      node.expression,
      ast,
      bindings,
      filename,
      urlConstructorAvailable,
      seen,
    );
  }
  if (isImportMetaUrl(node)) {
    const file = safeStaticFilename(filename);
    return file ? { path: file, directory: false } : null;
  }
  if (
    node.type === 'MemberExpression'
    && !node.computed
    && node.property?.type === 'Identifier'
    && node.property.name === 'href'
  ) {
    return staticProjectFileUrl(
      node.object,
      ast,
      bindings,
      filename,
      urlConstructorAvailable,
      seen,
    );
  }
  if (node.type === 'Identifier') {
    if (
      seen.has(node.name)
    ) return null;
    const binding = stableLocalValue(ast, bindings, node.name);
    if (!binding || !urlBindingIsImmutable(ast, bindings, node.name)) return null;
    const nextSeen = new Set(seen);
    nextSeen.add(node.name);
    return staticProjectFileUrl(
      binding,
      ast,
      bindings,
      filename,
      urlConstructorAvailable,
      nextSeen,
    );
  }
  if (
    node.type !== 'NewExpression'
    || node.callee?.type !== 'Identifier'
    || node.callee.name !== 'URL'
    || !urlConstructorAvailable
    || node.arguments.length !== 2
  ) return null;
  const relative = staticStringValue(node.arguments[0]);
  const base = staticProjectFileUrl(
    node.arguments[1],
    ast,
    bindings,
    filename,
    urlConstructorAvailable,
    seen,
  );
  return relative === null || base === null
    ? null
    : relativeProjectUrl(relative, base);
}

function staticProjectFileUrlTarget(
  node,
  ast,
  bindings,
  filename,
  urlConstructorAvailable,
  seen = new Set(),
) {
  const projectUrl = staticProjectFileUrl(
    node,
    ast,
    bindings,
    filename,
    urlConstructorAvailable,
    seen,
  );
  if (!projectUrl || projectUrl.directory) return null;
  const target = projectUrl.path;
  return target && target !== filename ? target : null;
}

function resolveRootedProjectPath(base, values) {
  const segments = base ? base.split('/') : [];
  for (const value of values) {
    if (
      typeof value !== 'string'
      || value.includes('\\')
      || value.includes('\0')
      || path.posix.isAbsolute(value)
    ) return null;
    for (const segment of value.split('/')) {
      if (segment === '' || segment === '.') continue;
      if (segment === '..') {
        if (segments.length === 0) return null;
        segments.pop();
      } else segments.push(segment);
    }
  }
  return segments.join('/');
}

function staticRootedProjectPath(
  node,
  ast,
  bindings,
  filename,
  seen = new Set(),
) {
  if (!node || typeof node !== 'object' || seen.size > 32) return null;
  if (node.type === 'TSAsExpression' || node.type === 'TSNonNullExpression') {
    return staticRootedProjectPath(
      node.expression,
      ast,
      bindings,
      filename,
      seen,
    );
  }
  if (node.type === 'Identifier') {
    if (
      seen.has(node.name)
    ) return null;
    const binding = stableLocalValue(ast, bindings, node.name);
    if (!binding) return null;
    const nextSeen = new Set(seen);
    nextSeen.add(node.name);
    return staticRootedProjectPath(
      binding,
      ast,
      bindings,
      filename,
      nextSeen,
    );
  }
  if (node.type !== 'CallExpression') return null;
  if (
    exactFileUrlToPath(node.callee, ast, bindings)
    && node.arguments.length === 1
  ) {
    const projectUrl = staticProjectFileUrl(
      node.arguments[0],
      ast,
      bindings,
      filename,
      hasProvableUrlConstructor(ast, bindings),
      seen,
    );
    return projectUrl?.path ?? null;
  }
  const operation = exactPathOperation(node.callee, ast, bindings);
  if (operation === 'dirname' && node.arguments.length === 1) {
    const value = staticRootedProjectPath(
      node.arguments[0],
      ast,
      bindings,
      filename,
      seen,
    );
    if (value === null) return null;
    const parent = path.posix.dirname(value);
    return parent === '.' ? '' : parent;
  }
  if (
    (operation === 'join' || operation === 'resolve')
    && node.arguments.length > 0
  ) {
    const base = staticRootedProjectPath(
      node.arguments[0],
      ast,
      bindings,
      filename,
      seen,
    );
    if (base === null) return null;
    const rest = node.arguments.slice(1).map(staticStringValue);
    if (rest.some((value) => value === null)) return null;
    return resolveRootedProjectPath(base, rest);
  }
  return null;
}

function exactFileReadOperation(node, ast, bindings) {
  return importedOperation(
    node,
    ast,
    bindings,
    NODE_FILE_MODULES,
    NODE_FILE_READ_OPERATIONS,
  ) || memberOperation(
    node,
    ast,
    bindings,
    NODE_FILE_MODULES,
    NODE_FILE_READ_OPERATIONS,
  );
}

function stableObjectProperties(object) {
  if (
    object?.type !== 'ObjectExpression'
    || object.properties.some((entry) => (
      entry.type !== 'ObjectProperty' || entry.computed
    ))
  ) return null;
  const byName = new Map();
  for (const entry of object.properties) {
    const name = entry.key.name ?? entry.key.value;
    if (typeof name !== 'string' || byName.has(name)) return null;
    byName.set(name, entry.value);
  }
  return byName;
}

function memberRootName(node) {
  let current = node;
  while (current?.type === 'MemberExpression') current = current.object;
  return current?.type === 'Identifier' ? current.name : null;
}

function objectBindingIsUnmodified(ast, name) {
  if (ast.program.body.some((statement) => (
    (
      statement.type === 'ExportNamedDeclaration'
      && (
        statement.declaration?.type === 'VariableDeclaration'
          && statement.declaration.declarations.some((entry) => (
            patternDefinesName(entry.id, name)
          ))
        || statement.specifiers?.some((specifier) => (
          specifier.local?.type === 'Identifier' && specifier.local.name === name
        ))
      )
    )
    || (
      statement.type === 'ExportDefaultDeclaration'
      && statement.declaration?.type === 'Identifier'
      && statement.declaration.name === name
    )
  ))) return false;
  let modified = false;
  const visit = (node) => {
    if (!node || typeof node !== 'object' || modified) return;
    if (
      node.type === 'AssignmentExpression'
      && memberRootName(node.left) === name
    ) modified = true;
    if (
      node.type === 'UpdateExpression'
      && memberRootName(node.argument) === name
    ) modified = true;
    if (
      node.type === 'UnaryExpression'
      && node.operator === 'delete'
      && memberRootName(node.argument) === name
    ) modified = true;
    if (
      node.type === 'CallExpression'
      && node.callee?.type === 'MemberExpression'
      && !node.callee.computed
      && node.callee.object?.type === 'Identifier'
      && node.callee.object.name === 'Object'
      && ['assign', 'defineProperties', 'defineProperty'].includes(node.callee.property?.name)
      && node.arguments[0]?.type === 'Identifier'
      && node.arguments[0].name === name
    ) modified = true;
    if (
      node.type === 'VariableDeclarator'
      && node.init?.type === 'Identifier'
      && node.init.name === name
      && !patternDefinesName(node.id, name)
    ) modified = true;
    if (
      node.type === 'AssignmentExpression'
      && node.right?.type === 'Identifier'
      && node.right.name === name
    ) modified = true;
    if (
      node.type === 'ObjectProperty'
      && node.value?.type === 'Identifier'
      && node.value.name === name
    ) modified = true;
    if (
      node.type === 'ArrayExpression'
      && node.elements.some((element) => (
        element?.type === 'Identifier' && element.name === name
      ))
    ) modified = true;
    if (
      node.type === 'ReturnStatement'
      && node.argument?.type === 'Identifier'
      && node.argument.name === name
    ) modified = true;
    if (
      node.type === 'CallExpression'
      && node.arguments.some((argument) => (
        argument?.type === 'Identifier' && argument.name === name
      ))
      && !(
        node.callee?.type === 'MemberExpression'
        && !node.callee.computed
        && node.callee.object?.type === 'Identifier'
        && node.callee.object.name === 'Object'
        && node.callee.property?.name === 'keys'
        && globalObjectKeysIsProvable(ast)
      )
    ) modified = true;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue;
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
      } else visit(value);
    }
  };
  visit(ast.program);
  return !modified;
}

function patternContainsNode(pattern, target) {
  if (!pattern || typeof pattern !== 'object') return false;
  if (pattern === target) return true;
  if (pattern.type === 'TSParameterProperty') {
    return patternContainsNode(pattern.parameter, target);
  }
  if (pattern.type === 'AssignmentPattern') {
    return patternContainsNode(pattern.left, target);
  }
  if (pattern.type === 'RestElement') {
    return patternContainsNode(pattern.argument, target);
  }
  if (pattern.type === 'ObjectPattern') {
    return pattern.properties.some((property) => (
      property.type === 'RestElement'
        ? patternContainsNode(property.argument, target)
        : patternContainsNode(property.value, target)
    ));
  }
  if (pattern.type === 'ArrayPattern') {
    return pattern.elements.some((entry) => patternContainsNode(entry, target));
  }
  return false;
}

function identifierIsBindingOrProperty(node, parent) {
  if (!parent) return false;
  if (
    parent.type === 'VariableDeclarator'
    && patternContainsNode(parent.id, node)
  ) return true;
  if (
    (parent.type === 'FunctionDeclaration'
      || parent.type === 'FunctionExpression'
      || parent.type === 'ArrowFunctionExpression'
      || parent.type === 'ObjectMethod'
      || parent.type === 'ClassMethod'
      || parent.type === 'ClassPrivateMethod')
    && (
      parent.id === node
      || parent.params.some((param) => patternContainsNode(param, node))
    )
  ) return true;
  if (
    (parent.type === 'ClassDeclaration' || parent.type === 'ClassExpression')
    && parent.id === node
  ) return true;
  if (parent.type === 'CatchClause' && patternContainsNode(parent.param, node)) {
    return true;
  }
  if (
    (parent.type === 'ImportSpecifier'
      || parent.type === 'ImportDefaultSpecifier'
      || parent.type === 'ImportNamespaceSpecifier')
    && parent.local === node
  ) return true;
  if (
    (parent.type === 'MemberExpression' || parent.type === 'OptionalMemberExpression')
    && !parent.computed
    && parent.property === node
  ) return true;
  if (
    (parent.type === 'ObjectProperty' || parent.type === 'ObjectMethod')
    && !parent.computed
    && parent.key === node
    && parent.shorthand !== true
  ) return true;
  return false;
}

function walkAstWithAncestors(node, visit, ancestors = []) {
  if (!node || typeof node !== 'object') return;
  visit(node, ancestors);
  const next = [...ancestors, node];
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue;
    if (Array.isArray(value)) {
      for (const item of value) walkAstWithAncestors(item, visit, next);
    } else walkAstWithAncestors(value, visit, next);
  }
}

function mutationTargetsNode(parent, node) {
  return (
    parent?.type === 'AssignmentExpression' && parent.left === node
  ) || (
    parent?.type === 'UpdateExpression' && parent.argument === node
  ) || (
    parent?.type === 'UnaryExpression'
    && parent.operator === 'delete'
    && parent.argument === node
  );
}

function urlBindingIsImmutable(ast, bindings, name) {
  const initial = stableLocalValue(ast, bindings, name);
  if (!initial) return false;
  let valid = true;
  walkAstWithAncestors(ast.program, (node, ancestors) => {
    if (!valid || node.type !== 'Identifier' || node.name !== name) return;
    const parent = ancestors.at(-1);
    const grandparent = ancestors.at(-2);
    if (identifierIsBindingOrProperty(node, parent)) return;
    if (
      parent?.type === 'NewExpression'
      && parent.callee?.type === 'Identifier'
      && parent.callee.name === 'URL'
      && parent.arguments.includes(node)
    ) return;
    if (
      (parent?.type === 'MemberExpression' || parent?.type === 'OptionalMemberExpression')
      && parent.object === node
      && !parent.computed
      && parent.property?.type === 'Identifier'
      && parent.property.name === 'href'
      && !mutationTargetsNode(grandparent, parent)
    ) return;
    if (
      parent?.type === 'CallExpression'
      && parent.arguments[0] === node
      && (
        exactFileReadOperation(parent.callee, ast, bindings)
        || exactFileUrlToPath(parent.callee, ast, bindings)
      )
    ) return;
    valid = false;
  });
  return valid;
}

function safeResourceRegistryMemberUse(member, ancestors, ast, bindings) {
  const parent = ancestors.at(-2);
  const grandparent = ancestors.at(-3);
  if (
    (parent?.type === 'MemberExpression' || parent?.type === 'OptionalMemberExpression')
    && parent.object === member
    && !parent.computed
    && parent.property?.type === 'Identifier'
    && parent.property.name === 'href'
    && !mutationTargetsNode(grandparent, parent)
  ) return true;
  if (
    parent?.type === 'CallExpression'
    && parent.arguments[0] === member
    && (
      exactFileReadOperation(parent.callee, ast, bindings)
      || exactFileUrlToPath(parent.callee, ast, bindings)
    )
  ) return true;
  return false;
}

function resourceRegistryIsImmutable(ast, bindings, name) {
  const binding = stableLocalValue(ast, bindings, name);
  const properties = stableObjectProperties(binding);
  if (!properties || !objectBindingIsUnmodified(ast, name)) return false;
  let valid = true;
  walkAstWithAncestors(ast.program, (node, ancestors) => {
    if (!valid || node.type !== 'Identifier' || node.name !== name) return;
    const parent = ancestors.at(-1);
    if (identifierIsBindingOrProperty(node, parent)) return;
    if (
      parent?.type === 'CallExpression'
      && parent.arguments[0] === node
      && parent.callee?.type === 'MemberExpression'
      && !parent.callee.computed
      && parent.callee.object?.type === 'Identifier'
      && parent.callee.object.name === 'Object'
      && parent.callee.property?.name === 'keys'
      && globalObjectKeysIsProvable(ast)
    ) return;
    if (
      (parent?.type === 'MemberExpression' || parent?.type === 'OptionalMemberExpression')
      && parent.object === node
      && safeResourceRegistryMemberUse(parent, ancestors, ast, bindings)
    ) return;
    valid = false;
  });
  return valid;
}

function globalPropertyIsUnmodified(ast, property) {
  let modified = false;
  const globalObjects = new Set(['global', 'globalThis']);
  let added = true;
  while (added) {
    added = false;
    const visitAliases = (node, variableKind = null) => {
      if (!node || typeof node !== 'object') return;
      const nextKind = node.type === 'VariableDeclaration' ? node.kind : variableKind;
      if (
        node.type === 'VariableDeclarator'
        && ['const', 'let', 'var'].includes(nextKind)
        && node.id?.type === 'Identifier'
        && node.init?.type === 'Identifier'
        && globalObjects.has(node.init.name)
        && !globalObjects.has(node.id.name)
      ) {
        globalObjects.add(node.id.name);
        added = true;
      }
      for (const [key, value] of Object.entries(node)) {
        if (key === 'loc' || key === 'start' || key === 'end') continue;
        if (Array.isArray(value)) {
          for (const item of value) visitAliases(item, nextKind);
        } else visitAliases(value, nextKind);
      }
    };
    visitAliases(ast.program);
  }
  const identifies = (node) => (
    node?.type === 'MemberExpression'
    && node.object?.type === 'Identifier'
    && globalObjects.has(node.object.name)
    && (
      (!node.computed && node.property?.type === 'Identifier'
        && node.property.name === property)
      || (node.computed && staticStringValue(node.property) === property)
    )
  );
  const rootedProperty = (node) => {
    const members = [];
    let current = node;
    while (current?.type === 'MemberExpression') {
      const member = current.computed
        ? staticStringValue(current.property)
        : current.property?.name;
      if (typeof member !== 'string') return null;
      members.unshift(member);
      current = current.object;
    }
    return current?.type === 'Identifier' && globalObjects.has(current.name)
      ? members[0] || null
      : null;
  };
  const hasDynamicGlobalMember = (node) => {
    let current = node;
    let dynamic = false;
    while (current?.type === 'MemberExpression') {
      const member = current.computed
        ? staticStringValue(current.property)
        : current.property?.name;
      if (typeof member !== 'string') dynamic = true;
      current = current.object;
    }
    return current?.type === 'Identifier'
      && globalObjects.has(current.name)
      && dynamic;
  };
  const visit = (node) => {
    if (!node || typeof node !== 'object' || modified) return;
    if (
      node.type === 'AssignmentExpression'
      && (
        identifies(node.left)
        || rootedProperty(node.left) === property
        || hasDynamicGlobalMember(node.left)
      )
    ) modified = true;
    if (
      (node.type === 'UpdateExpression'
        || (node.type === 'UnaryExpression' && node.operator === 'delete'))
      && identifies(node.argument)
    ) modified = true;
    if (
      node.type === 'CallExpression'
      && node.callee?.type === 'MemberExpression'
      && !node.callee.computed
      && node.callee.object?.type === 'Identifier'
      && node.callee.object.name === 'Object'
      && ['defineProperties', 'defineProperty'].includes(node.callee.property?.name)
      && node.arguments[0]?.type === 'Identifier'
      && globalObjects.has(node.arguments[0].name)
      && (
        node.callee.property.name === 'defineProperties'
        || staticStringValue(node.arguments[1]) === property
        || staticStringValue(node.arguments[1]) === null
      )
    ) modified = true;
    if (
      node.type === 'CallExpression'
      && node.callee?.type === 'MemberExpression'
      && !node.callee.computed
      && node.callee.object?.type === 'Identifier'
      && node.callee.object.name === 'Reflect'
      && node.callee.property?.name === 'set'
      && node.arguments[0]?.type === 'Identifier'
      && globalObjects.has(node.arguments[0].name)
      && (
        staticStringValue(node.arguments[1]) === property
        || staticStringValue(node.arguments[1]) === null
      )
    ) modified = true;
    if (
      node.type === 'CallExpression'
      && node.callee?.type === 'MemberExpression'
      && !node.callee.computed
      && node.callee.object?.type === 'Identifier'
      && node.callee.object.name === 'Reflect'
      && node.callee.property?.name === 'defineProperty'
      && node.arguments[0]?.type === 'Identifier'
      && globalObjects.has(node.arguments[0].name)
      && (
        staticStringValue(node.arguments[1]) === property
        || staticStringValue(node.arguments[1]) === null
      )
    ) modified = true;
    if (
      node.type === 'CallExpression'
      && node.callee?.type === 'MemberExpression'
      && !node.callee.computed
      && node.callee.object?.type === 'Identifier'
      && node.callee.object.name === 'Object'
      && node.callee.property?.name === 'assign'
      && node.arguments[0]?.type === 'Identifier'
      && globalObjects.has(node.arguments[0].name)
      && (
        node.arguments.length < 2
        || node.arguments.slice(1).some((argument) => {
          if (argument?.type !== 'ObjectExpression') return true;
          return argument.properties.some((entry) => (
            entry.type !== 'ObjectProperty'
            || entry.computed
            || (entry.key?.name ?? entry.key?.value) === property
          ));
        })
      )
    ) modified = true;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue;
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
      } else visit(value);
    }
  };
  visit(ast.program);
  return !modified;
}

function globalObjectKeysIsProvable(ast) {
  if (
    lexicalBindingCount(ast, 'Object') !== 0
    || !globalPropertyIsUnmodified(ast, 'Object')
  ) return false;
  let modified = false;
  const visit = (node) => {
    if (!node || typeof node !== 'object' || modified) return;
    if (
      node.type === 'VariableDeclarator'
      && node.init?.type === 'Identifier'
      && node.init.name === 'Object'
    ) modified = true;
    if (
      (node.type === 'AssignmentExpression'
        && memberRootName(node.left) === 'Object')
      || (node.type === 'UpdateExpression'
        && memberRootName(node.argument) === 'Object')
      || (node.type === 'UnaryExpression'
        && node.operator === 'delete'
        && memberRootName(node.argument) === 'Object')
    ) modified = true;
    if (
      node.type === 'CallExpression'
      && node.arguments[0]?.type === 'Identifier'
      && node.arguments[0].name === 'Object'
      && !(
        node.callee?.type === 'MemberExpression'
        && !node.callee.computed
        && node.callee.object?.type === 'Identifier'
        && node.callee.object.name === 'Object'
        && node.callee.property?.name === 'keys'
      )
    ) modified = true;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue;
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
      } else visit(value);
    }
  };
  visit(ast.program);
  return !modified;
}

function objectPropertyValue(object, property) {
  return stableObjectProperties(object)?.get(property) || null;
}

function staticRuntimeResourceTargets(
  node,
  ast,
  bindings,
  filename,
  urlConstructorAvailable,
  seen = new Set(),
) {
  if (!node || typeof node !== 'object' || seen.size > 32) return [];
  if (node.type === 'TSAsExpression' || node.type === 'TSNonNullExpression') {
    return staticRuntimeResourceTargets(
      node.expression,
      ast,
      bindings,
      filename,
      urlConstructorAvailable,
      seen,
    );
  }
  if (node.type === 'Identifier') {
    if (
      seen.has(node.name)
    ) return [];
    const binding = stableLocalValue(ast, bindings, node.name);
    if (!binding || !urlBindingIsImmutable(ast, bindings, node.name)) return [];
    const nextSeen = new Set(seen);
    nextSeen.add(node.name);
    return staticRuntimeResourceTargets(
      binding,
      ast,
      bindings,
      filename,
      urlConstructorAvailable,
      nextSeen,
    );
  }
  if (
    node.type === 'MemberExpression'
    && node.object?.type === 'Identifier'
  ) {
    const binding = stableLocalValue(ast, bindings, node.object.name);
    const properties = stableObjectProperties(binding);
    if (!properties || !resourceRegistryIsImmutable(
      ast,
      bindings,
      node.object.name,
    )) return [];
    if (!node.computed && node.property?.type === 'Identifier') {
      const value = objectPropertyValue(binding, node.property.name);
      return value ? staticRuntimeResourceTargets(
        value,
        ast,
        bindings,
        filename,
        urlConstructorAvailable,
        seen,
      ) : [];
    }
    let exactProperty = staticStringValue(node.property);
    if (exactProperty === null && node.property?.type === 'Identifier') {
      const keyBinding = computedPropertyBindingAtReference(
        ast,
        node.property,
        node.property.name,
      );
      if (keyBinding?.kind === 'static') exactProperty = keyBinding.value;
      else if (keyBinding?.kind !== 'parameter') return [];
    }
    if (exactProperty === null && node.property?.type !== 'Identifier') return [];
    const values = exactProperty === null
      ? [...properties.values()]
      : [properties.get(exactProperty)].filter(Boolean);
    return values.flatMap((value) => staticRuntimeResourceTargets(
      value,
      ast,
      bindings,
      filename,
      urlConstructorAvailable,
      seen,
    ));
  }
  const target = staticProjectFileUrlTarget(
    node,
    ast,
    bindings,
    filename,
    urlConstructorAvailable,
    seen,
  );
  return target ? [target] : [];
}

function exactRuntimeResourceReads(
  node,
  ast,
  bindings,
  filename,
  urlConstructorAvailable,
) {
  if (node?.type !== 'CallExpression' || node.arguments.length === 0) return [];
  const fileRead = exactFileReadOperation(node.callee, ast, bindings);
  if (!fileRead) return [];
  if (fileRead === 'access' && node.arguments.length > 1) return [];
  if (
    fileRead === 'open'
    && !['r', 'rs', 'sr'].includes(staticStringValue(node.arguments[1]))
  ) return [];
  return staticRuntimeResourceTargets(
    node.arguments[0],
    ast,
    bindings,
    filename,
    urlConstructorAvailable,
  );
}

function childProcessOperation(node, ast, bindings, seen = new Set()) {
  if (
    node?.type !== 'Identifier'
    || seen.has(node.name)
  ) return null;
  const binding = bindings.get(node.name);
  if (binding?.type === 'ImportedBinding') {
    return lexicalBindingCount(ast, node.name) === 1
      && CHILD_PROCESS_MODULES.has(binding.source)
      && NODE_SCRIPT_OPERATIONS.has(binding.imported)
      ? binding.imported
      : null;
  }
  const stableBinding = stableLocalValue(ast, bindings, node.name);
  if (
    stableBinding?.type !== 'CallExpression'
    || stableBinding.arguments.length !== 1
    || importedOperation(
      stableBinding.callee,
      ast,
      bindings,
      NODE_UTIL_MODULES,
      new Set(['promisify']),
    ) !== 'promisify'
  ) return null;
  const nextSeen = new Set(seen);
  nextSeen.add(node.name);
  return childProcessOperation(stableBinding.arguments[0], ast, bindings, nextSeen);
}

function isExactNodeExecutable(node, ast, bindings) {
  if (
    node?.type !== 'MemberExpression'
    || node.computed
    || node.object?.type !== 'Identifier'
    || node.object.name !== 'process'
    || node.property?.type !== 'Identifier'
    || node.property.name !== 'execPath'
  ) return false;
  const bindingCount = lexicalBindingCount(ast, 'process');
  if (bindingCount === 0) {
    return globalPropertyIsUnmodified(ast, 'process')
      && objectBindingIsUnmodified(ast, 'process');
  }
  const binding = exactImportedBinding(node.object, ast, bindings);
  return bindingCount === 1
    && binding?.source === 'node:process'
    && (binding.imported === 'default' || binding.imported === '*')
    && objectBindingIsUnmodified(ast, node.object.name);
}

function exactSpawnedProjectScript(node, ast, bindings, filename) {
  if (
    node?.type !== 'CallExpression'
    || !childProcessOperation(node.callee, ast, bindings)
    || node.arguments.length < 2
    || !isExactNodeExecutable(node.arguments[0], ast, bindings)
    || node.arguments[1]?.type !== 'ArrayExpression'
  ) return null;
  const script = node.arguments[1].elements[0];
  if (!script || script.type === 'SpreadElement') return null;
  const projectTarget = staticRootedProjectPath(
    script,
    ast,
    bindings,
    filename,
  );
  if (!projectTarget || !/\.(?:cjs|js|mjs)$/u.test(projectTarget)) return null;
  const relative = path.posix.relative(path.posix.dirname(filename), projectTarget);
  return {
    execution: 'node-script',
    projectTarget,
    source: relative.startsWith('.') ? relative : `./${relative}`,
  };
}

function unusedTopLevelBindingDiagnostics(ast, filename) {
  const candidates = new Map();
  const definitions = new Set();
  for (const statement of ast.program.body) {
    if (statement.type !== 'VariableDeclaration') continue;
    for (const declaration of statement.declarations) {
      if (
        declaration.id.type !== 'Identifier'
        || declaration.id.name.startsWith('_')
      ) continue;
      candidates.set(declaration.id.name, declaration.id);
      definitions.add(declaration.id);
    }
  }
  if (candidates.size === 0) return [];
  const used = new Set();
  const visited = new Set();
  const visit = (node, parent = null) => {
    if (!node || typeof node !== 'object' || visited.has(node)) return;
    visited.add(node);
    if (
      node.type === 'JSXIdentifier'
      && candidates.has(node.name)
      && /^[A-Z]/u.test(node.name)
      && (
        (
          (parent?.type === 'JSXOpeningElement'
            || parent?.type === 'JSXClosingElement')
          && parent.name === node
        )
        || (
          parent?.type === 'JSXMemberExpression'
          && parent.object === node
        )
      )
    ) {
      used.add(node.name);
    }
    if (node.type === 'Identifier' && candidates.has(node.name)) {
      const nonReference = definitions.has(node)
        || (
          parent?.type === 'MemberExpression'
          && parent.property === node
          && !parent.computed
        )
        || (
          (parent?.type === 'ObjectProperty'
            || parent?.type === 'ObjectMethod'
            || parent?.type === 'ClassMethod')
          && parent.key === node
          && !parent.computed
          && !parent.shorthand
        )
        || (
          parent?.type === 'LabeledStatement'
          && parent.label === node
        )
        || (
          (parent?.type === 'BreakStatement' || parent?.type === 'ContinueStatement')
          && parent.label === node
        );
      if (!nonReference) used.add(node.name);
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue;
      if (Array.isArray(value)) {
        for (const item of value) visit(item, node);
      } else visit(value, node);
    }
  };
  visit(ast.program);
  return [...candidates]
    .filter(([name]) => !used.has(name))
    .map(([name, identifier]) => ({
      code: 'UNUSED_TOP_LEVEL_BINDING',
      message: `Top-level binding ${name} is never used in ${filename}.`,
      details: {
        binding: name,
        file: filename,
        line: identifier.loc?.start?.line,
      },
    }));
}

export function analyzeJavaScriptSource(
  source,
  filename = 'unknown.js',
  extraPlugins = [],
  { reportUnusedTopLevel = false } = {},
) {
  const ast = parseJavaScript(source, filename, 'unambiguous', extraPlugins);
  const bindings = localBindings(ast);
  const urlConstructorAvailable = hasProvableUrlConstructor(ast, bindings);
  const exports = new Map();
  const imports = [];
  const diagnostics = [];
  const handledRequires = new Set();
  const handledUrlReferences = new Set();
  const spawnedProjectScripts = new Map();
  const runtimeResources = new Set();
  const maySpawnProjectScript = [...bindings.values()].some((binding) => (
    binding?.type === 'ImportedBinding'
    && CHILD_PROCESS_MODULES.has(binding.source)
    && NODE_SCRIPT_OPERATIONS.has(binding.imported)
  ));
  for (const statement of ast.program.body) {
    if (statement.type === 'ImportDeclaration') {
      imports.push({
        source: statement.source.value,
        names: statement.specifiers.map((specifier) => ({
          local: specifier.local.name,
          imported: specifier.type === 'ImportDefaultSpecifier'
            ? 'default'
            : specifier.type === 'ImportNamespaceSpecifier'
              ? '*'
              : specifier.imported.name || specifier.imported.value,
          })),
      });
    } else if (statement.type === 'VariableDeclaration') {
      for (const declaration of statement.declarations) {
        let call = declaration.init;
        let selectedMember = null;
        if (
          call?.type === 'MemberExpression'
          && !call.computed
          && call.property.type === 'Identifier'
        ) {
          selectedMember = call.property.name;
          call = call.object;
        }
        if (
          call?.type !== 'CallExpression'
          || call.callee?.type !== 'Identifier'
          || call.callee.name !== 'require'
          || call.arguments?.[0]?.type !== 'StringLiteral'
        ) continue;
        let names = [{
          local: declaration.id.type === 'Identifier' ? declaration.id.name : '*',
          imported: '*',
        }];
        if (declaration.id.type === 'ObjectPattern') {
          names = declaration.id.properties
            .filter((property) => property.type === 'ObjectProperty')
            .map((property) => ({
              local: property.value.name,
              imported: property.key.name || property.key.value,
            }));
        } else if (declaration.id.type === 'Identifier' && selectedMember) {
          names = [{ local: declaration.id.name, imported: selectedMember }];
        }
        imports.push({
          source: call.arguments[0].value,
          names,
          commonjs: true,
        });
        handledRequires.add(call);
      }
    } else if (statement.type === 'ExportNamedDeclaration') {
      if (statement.declaration) {
        for (const name of declaredNames(statement.declaration)) {
          exports.set(name, { local: name, node: bindings.get(name), source: null });
        }
      }
      for (const specifier of statement.specifiers) {
        const exported = specifier.exported.name || specifier.exported.value;
        const local = specifier.local.name || specifier.local.value;
        exports.set(exported, {
          local,
          node: statement.source ? null : bindings.get(local),
          source: statement.source?.value || null,
          imported: local,
        });
      }
      if (statement.source) imports.push({
        source: statement.source.value,
        names: statement.specifiers.map((specifier) => ({
          local: specifier.exported.name || specifier.exported.value,
          imported: specifier.local.name || specifier.local.value,
          reexport: true,
        })),
      });
    } else if (statement.type === 'ExportDefaultDeclaration') {
      const declaration = statement.declaration;
      exports.set('default', {
        local: declaration.type === 'Identifier' ? declaration.name : 'default',
        node: declaration.type === 'Identifier' ? bindings.get(declaration.name) : declaration,
        source: null,
      });
    } else if (statement.type === 'ExportAllDeclaration') {
      exports.set('*', { local: '*', node: null, source: statement.source.value, imported: '*' });
      imports.push({ source: statement.source.value, names: [{ local: '*', imported: '*', reexport: true }] });
    } else if (
      statement.type === 'ExpressionStatement'
      && statement.expression.type === 'AssignmentExpression'
    ) {
      const { left, right } = statement.expression;
      if (
        left.type === 'MemberExpression'
        && !left.computed
        && left.object.type === 'Identifier'
        && left.object.name === 'module'
        && left.property.name === 'exports'
      ) {
        if (right.type === 'ObjectExpression') {
          for (const property of right.properties) {
            if (property.type !== 'ObjectProperty') continue;
            const name = property.key.name || property.key.value;
            exports.set(name, {
              local: name,
              node: property.value.type === 'Identifier'
                ? bindings.get(property.value.name)
                : property.value,
              source: null,
            });
          }
        } else {
          exports.set('default', {
            local: 'default',
            node: right.type === 'Identifier' ? bindings.get(right.name) : right,
            source: null,
          });
        }
      } else if (
        left.type === 'MemberExpression'
        && !left.computed
        && left.object.type === 'Identifier'
        && left.object.name === 'exports'
      ) {
        exports.set(left.property.name, {
          local: left.property.name,
          node: right.type === 'Identifier' ? bindings.get(right.name) : right,
          source: null,
        });
      } else if (
        left.type === 'MemberExpression'
        && !left.computed
        && left.object.type === 'MemberExpression'
        && !left.object.computed
        && left.object.object.type === 'Identifier'
        && left.object.object.name === 'module'
        && left.object.property.name === 'exports'
      ) {
        exports.set(left.property.name, {
          local: left.property.name,
          node: right.type === 'Identifier' ? bindings.get(right.name) : right,
          source: null,
        });
      }
    }
  }
  const visited = new Set();
  const visit = (node) => {
    if (!node || typeof node !== 'object' || visited.has(node)) return;
    visited.add(node);
    const spawned = maySpawnProjectScript
      ? exactSpawnedProjectScript(node, ast, bindings, filename)
      : null;
    if (spawned) spawnedProjectScripts.set(spawned.projectTarget, spawned);
    for (const resource of exactRuntimeResourceReads(
      node,
      ast,
      bindings,
      filename,
      urlConstructorAvailable,
    )) runtimeResources.add(resource);
    if (
      node.type === 'CallExpression'
      && !handledRequires.has(node)
      && node.callee?.type === 'Identifier'
      && node.callee.name === 'require'
    ) {
      if (node.arguments?.[0]?.type === 'StringLiteral') {
        imports.push({
          source: node.arguments[0].value,
          names: [{ local: '*', imported: '*' }],
          commonjs: true,
        });
      } else {
        diagnostics.push({
          code: 'DYNAMIC_SOURCE_REQUIRE',
          message: `A non-literal require() target cannot be resolved in ${filename}.`,
          details: { file: filename, line: node.loc?.start?.line },
        });
      }
    } else if (node.type === 'ImportExpression') {
      const urlReference = staticModuleUrlReference(
        node.source,
        urlConstructorAvailable,
      );
      const unresolvedUrlReference = urlReference || staticModuleUrlReference(
        node.source,
        true,
      );
      const literalSource = staticStringValue(node.source);
      if (literalSource !== null || urlReference) {
        if (urlReference) handledUrlReferences.add(urlReference.node);
        imports.push({
          source: literalSource ?? urlReference.source,
          names: [{ local: '*', imported: '*' }],
          dynamic: true,
          ...(urlReference ? { url: true } : {}),
        });
      } else {
        if (unresolvedUrlReference) {
          handledUrlReferences.add(unresolvedUrlReference.node);
        }
        diagnostics.push({
          code: 'DYNAMIC_SOURCE_IMPORT',
          message: `A non-literal import() target cannot be resolved in ${filename}.`,
          details: {
            file: filename,
            line: node.loc?.start?.line,
            ...(unresolvedUrlReference
              ? { source: unresolvedUrlReference.source }
              : {}),
          },
        });
      }
    } else if (
      node.type === 'CallExpression'
      && node.callee?.type === 'Import'
    ) {
      const urlReference = staticModuleUrlReference(
        node.arguments?.[0],
        urlConstructorAvailable,
      );
      const unresolvedUrlReference = urlReference || staticModuleUrlReference(
        node.arguments?.[0],
        true,
      );
      const literalSource = staticStringValue(node.arguments?.[0]);
      if (literalSource !== null || urlReference) {
        if (urlReference) handledUrlReferences.add(urlReference.node);
        imports.push({
          source: literalSource ?? urlReference.source,
          names: [{ local: '*', imported: '*' }],
          dynamic: true,
          ...(urlReference ? { url: true } : {}),
        });
      } else {
        if (unresolvedUrlReference) {
          handledUrlReferences.add(unresolvedUrlReference.node);
        }
        diagnostics.push({
          code: 'DYNAMIC_SOURCE_IMPORT',
          message: `A non-literal import() target cannot be resolved in ${filename}.`,
          details: {
            file: filename,
            line: node.loc?.start?.line,
            ...(unresolvedUrlReference
              ? { source: unresolvedUrlReference.source }
              : {}),
          },
        });
      }
    } else if (node.type === 'NewExpression' && !handledUrlReferences.has(node)) {
      const urlReference = staticModuleUrlReference(node, true);
      if (urlReference) {
        diagnostics.push({
          code: 'POTENTIAL_DYNAMIC_MODULE_URL_REFERENCE',
          message: `A static module URL is constructed without an exact import operation in ${filename}.`,
          details: {
            file: filename,
            line: node.loc?.start?.line,
            source: urlReference.source,
          },
        });
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue;
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
      } else visit(value);
    }
  };
  visit(ast.program);
  imports.push(...[...spawnedProjectScripts.values()].map((entry) => ({
    ...entry,
    names: [{ local: '*', imported: '*' }],
  })));
  if (reportUnusedTopLevel) {
    diagnostics.push(...unusedTopLevelBindingDiagnostics(ast, filename));
  }
  return {
    ast,
    exports,
    imports,
    bindings,
    diagnostics,
    resources: [...runtimeResources].sort(),
  };
}

export function functionNode(node) {
  if (!node) return null;
  if (
    node.type === 'FunctionDeclaration'
    || node.type === 'FunctionExpression'
    || node.type === 'ArrowFunctionExpression'
  ) return node;
  return null;
}

function unwrapPattern(pattern) {
  return pattern?.type === 'AssignmentPattern' ? pattern.left : pattern;
}

export function parameterGroups(node) {
  const callable = functionNode(node)
    || (node && Array.isArray(node.params) ? node : null);
  if (!callable) return null;
  return callable.params.map((original) => {
    const optional = original.type === 'AssignmentPattern';
    const pattern = unwrapPattern(original);
    if (pattern.type === 'ObjectPattern') {
      const fields = [];
      let rest = false;
      for (const property of pattern.properties) {
        if (property.type === 'RestElement') {
          rest = true;
          continue;
        }
        fields.push(property.key.name || property.key.value);
      }
      return { kind: 'object', fields, optional, rest };
    }
    if (pattern.type === 'Identifier') return { kind: 'positional', name: pattern.name, optional };
    if (pattern.type === 'RestElement') {
      return { kind: 'positional', name: pattern.argument.name, optional, rest: true };
    }
    return { kind: 'unknown', optional };
  });
}

function emptySourceFacts() {
  return {
    ambientNames: [],
    diagnostics: [],
    entrypoint: null,
    exports: [],
    imports: [],
    resources: [],
  };
}

function isUnresolvedSourceLoad(diagnostic) {
  return diagnostic?.code === 'DYNAMIC_SOURCE_IMPORT'
    || diagnostic?.code === 'DYNAMIC_SOURCE_REQUIRE';
}

function mergeScriptAnalysis(
  target,
  source,
  filename,
  extraPlugins = [],
  externalReferences = new Set(),
  { reportUnusedTopLevel = false } = {},
) {
  const analysis = analyzeJavaScriptSource(
    source,
    filename,
    extraPlugins,
    { reportUnusedTopLevel },
  );
  target.imports.push(...analysis.imports);
  target.resources.push(...analysis.resources);
  target.diagnostics.push(...analysis.diagnostics.filter((entry) => (
    entry.code !== 'UNUSED_TOP_LEVEL_BINDING'
    || !externalReferences.has(entry.details?.binding)
  )));
}

function embeddedSourceFacts(
  source,
  relativePath,
  { reportUnusedTopLevel = false } = {},
) {
  const facts = emptySourceFacts();
  if (relativePath.endsWith('.vue')) {
    const parsed = parseVueSfc(source, { filename: relativePath });
    if (parsed.errors.length > 0) {
      const messages = parsed.errors.map((error) => error?.message || String(error));
      fail(
        'INVALID_IMPLEMENTATION',
        `Vue source is not parseable in ${relativePath}: ${messages.join('; ')}`,
        { file: relativePath, errors: messages },
      );
    }
    const externalReferences = new Set([
      ...(
        parsed.descriptor.template?.content.match(/[A-Za-z_$][A-Za-z0-9_$]*/gu)
        || []
      ),
      ...parsed.descriptor.styles.flatMap((style) => (
        style.content.match(/[A-Za-z_$][A-Za-z0-9_$]*/gu) || []
      )),
    ]);
    for (const [kind, block] of [
      ['script', parsed.descriptor.script],
      ['script setup', parsed.descriptor.scriptSetup],
    ]) {
      if (!block) continue;
      if (block.src) {
        facts.imports.push({
          source: block.src,
          names: [{ local: '*', imported: '*' }],
        });
        continue;
      }
      const plugins = /^(?:ts|tsx)$/u.test(block.lang || '') ? ['typescript'] : [];
      mergeScriptAnalysis(
        facts,
        block.content,
        `${relativePath}#${kind}`,
        plugins,
        externalReferences,
        { reportUnusedTopLevel },
      );
    }
    return facts;
  }
  if (relativePath.endsWith('.html')) {
    const scripts = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/giu;
    const externalReferences = new Set(
      (
        source.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/giu, '')
          .match(/[A-Za-z_$][A-Za-z0-9_$]*/gu)
        || []
      ),
    );
    let match;
    while ((match = scripts.exec(source))) {
      const attributes = match[1];
      const sourceMatch = attributes.match(
        /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/iu,
      );
      if (sourceMatch) {
        facts.imports.push({
          source: sourceMatch[1] || sourceMatch[2] || sourceMatch[3],
          names: [{ local: '*', imported: '*' }],
        });
        continue;
      }
      const typeMatch = attributes.match(
        /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/iu,
      );
      const type = (typeMatch?.[1] || typeMatch?.[2] || typeMatch?.[3] || '')
        .toLowerCase()
        .split(';', 1)[0]
        .trim();
      const module = type === 'module';
      const classic = !type || /^(?:application|text)\/(?:java|ecma)script$/u.test(type);
      if (!module && !classic) continue;
      mergeScriptAnalysis(
        facts,
        match[2],
        `${relativePath}#script`,
        [],
        externalReferences,
        { reportUnusedTopLevel },
      );
    }
    return facts;
  }
  return facts;
}

export async function sourceFactsForFile(
  projectRoot,
  relativePath,
  { reportUnusedTopLevel = false } = {},
) {
  try {
    const source = (await readRegularFileInside(projectRoot, relativePath)).toString('utf8');
    const adapter = targetAdapterForPath(relativePath);
    if (!adapter) return emptySourceFacts();
    const extraction = targetAdapterOperation(adapter, 'publicSurfaceExtraction');
    if (extraction === 'document') {
      return analyzeFileDocumentSource(source);
    }
    if (extraction === 'html' || extraction === 'vue') {
      return embeddedSourceFacts(
        source,
        relativePath,
        { reportUnusedTopLevel },
      );
    }
    if (extraction === 'python') {
      const analysis = await analyzePythonSource(
        source,
        relativePath,
        { cwd: projectRoot },
      );
      return {
        ambientNames: [],
        diagnostics: analysis.diagnostics,
        entrypoint: analysis.entrypoint,
        exports: analysis.exports,
        imports: analysis.imports,
        resources: [],
      };
    }
    if (extraction !== 'javascript') {
      fail(
        'TARGET_ADAPTER_CAPABILITY_UNAVAILABLE',
        `Installed target adapter ${adapter.id} has no source-fact extractor.`,
        { adapter: adapter.id, operation: 'publicSurfaceExtraction', extraction },
      );
    }
    const analyses = new Map([[
      relativePath,
      analyzeJavaScriptSource(
        source,
        relativePath,
        [],
        { reportUnusedTopLevel },
      ),
    ]]);
    const loadAnalysis = async (file) => {
      if (analyses.has(file)) return analyses.get(file);
      const nestedSource = (await readRegularFileInside(projectRoot, file)).toString('utf8');
      const nested = analyzeJavaScriptSource(nestedSource, file);
      analyses.set(file, nested);
      return nested;
    };
    const resolveTarget = (file, specifier) => {
      if (!specifier.startsWith('.')) return null;
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
      if (base === '..' || base.startsWith('../') || path.posix.isAbsolute(base)) return [];
      return [
        base,
        `${base}.js`,
        `${base}.mjs`,
        `${base}.cjs`,
        `${base}/index.js`,
        `${base}/index.mjs`,
        `${base}/index.cjs`,
      ];
    };
    const resolveValue = async (file, name, seen = new Set()) => {
      const key = `${file}\0${name}`;
      if (seen.has(key)) return null;
      seen.add(key);
      const analysis = await loadAnalysis(file);
      let value = analysis.exports.get(name);
      if (!value) {
        value = analysis.exports.get('*');
        if (!value?.source) return null;
      }
      if (value.source) {
        for (const target of resolveTarget(file, value.source) || []) {
          try {
            await readRegularFileInside(projectRoot, target);
            return resolveValue(target, value.imported === '*' ? name : value.imported || value.local, seen);
          } catch (error) {
            if (error?.code !== 'ENOENT') throw error;
          }
        }
        return null;
      }
      if (value.node?.type === 'ImportedBinding' && value.node.source.startsWith('.')) {
        for (const target of resolveTarget(file, value.node.source) || []) {
          try {
            await readRegularFileInside(projectRoot, target);
            return resolveValue(target, value.node.imported, seen);
          } catch (error) {
            if (error?.code !== 'ENOENT') throw error;
          }
        }
      }
      return value;
    };
    const analysis = analyses.get(relativePath);
    const exportedFacts = [];
    for (const [name, value] of analysis.exports) {
      const resolved = await resolveValue(relativePath, name);
      exportedFacts.push({
        name,
        callable: Boolean(functionNode(resolved?.node)),
        kind: functionNode(resolved?.node)
          ? 'function'
          : resolved?.node?.type === 'ClassDeclaration'
            || resolved?.node?.type === 'ClassExpression'
            ? 'class'
            : 'value',
        parameterGroups: parameterGroups(resolved?.node),
        forwardedFrom: value.source || undefined,
      });
    }
    return {
      ambientNames: [],
      diagnostics: analysis.diagnostics,
      entrypoint: source.startsWith('#!') ? { shebang: source.split('\n')[0] } : null,
      exports: exportedFacts,
      imports: analysis.imports,
      resources: analysis.resources,
    };
  } catch (error) {
    if (error?.code === 'ENOENT') return emptySourceFacts();
    throw error;
  }
}

export async function sourceSurfaceEvidence(
  projectRoot,
  implementationPath,
  sourceFacts,
  manifestContext,
  { explicitModuleImport = false } = {},
) {
  const diagnostics = [];
  const exports = sourceFacts.exports.map((exported) => ({
    name: exported.name,
    kind: exported.kind,
    productionConsumers: [],
    testConsumers: [],
    externallyInvoked: false,
  }));
  const evidenceByName = new Map(exports.map((exported) => [exported.name, exported]));
  const recordDiagnostic = (code, message, details = undefined) => {
    const value = { code, message };
    if (details !== undefined) value.details = details;
    diagnostics.push(value);
  };
  for (const item of sourceFacts.diagnostics || []) {
    recordDiagnostic(
      item.code || 'SOURCE_TARGET_ANALYSIS_INCOMPLETE',
      item.message || `Source target analysis is incomplete for ${implementationPath}.`,
      item.details,
    );
  }
  const matchingTarget = (value, candidate) => flattenManifestTargets(value).find((target) => {
    if (typeof target !== 'string') return false;
    const normalized = target.startsWith('./') ? target : `./${target}`;
    return normalized.includes('*')
      ? wildcardMatch(normalized, candidate)
      : normalized === candidate;
  }) || null;
  const manifest = manifestContext?.manifest;
  const candidate = `./${toPosix(path.relative(
    manifestContext?.directory || projectRoot,
    path.join(projectRoot, implementationPath),
  ))}`;
  const packageTarget = manifest
    ? matchingTarget(manifest.exports, candidate)
      || matchingTarget(manifest.main, candidate)
      || matchingTarget(manifest.module, candidate)
    : null;
  const commandTarget = manifest ? matchingTarget(manifest.bin, candidate) : null;
  const packageExposed = Boolean(packageTarget);
  const manifestCommand = Boolean(commandTarget);
  const processEntrypoint = Boolean(sourceFacts.entrypoint) || manifestCommand;
  const descriptorBoundary = implementationPath.endsWith('package.descriptor.mjs');
  let documentBoundary = false;
  const initiallyExternal = packageExposed
    || processEntrypoint
    || descriptorBoundary
    || explicitModuleImport;
  for (const exported of exports) {
    exported.externallyInvoked = packageExposed || explicitModuleImport;
  }
  const result = () => {
    const targetBoundary = { externallyInvoked: initiallyExternal || documentBoundary };
    if (manifestContext && (packageTarget || commandTarget)) {
      targetBoundary.manifestPath = toPosix(path.relative(
        projectRoot,
        manifestContext.manifestPath,
      ));
      targetBoundary.matchedTarget = packageTarget || commandTarget;
    }
    if (packageTarget) targetBoundary.reason = 'package export';
    else if (commandTarget) targetBoundary.reason = 'package command';
    else if (sourceFacts.entrypoint) targetBoundary.reason = 'executable entrypoint';
    else if (descriptorBoundary) targetBoundary.reason = 'package descriptor';
    else if (documentBoundary) targetBoundary.reason = 'document script';
    else if (explicitModuleImport) targetBoundary.reason = 'explicit single-file import';
    const value = {
      complete: diagnostics.length === 0,
      diagnostics,
      exports,
      targetBoundary,
    };
    if (sourceFacts.entrypoint) value.entrypoint = sourceFacts.entrypoint;
    return value;
  };
  if (sourceFacts.exports.length === 0) return result();
  let programModules;
  let ownership = { claims: new Map(), manifests: new Map() };
  try {
    programModules = await readProgramGraph(projectRoot);
    ownership = await readOwnershipIndex(projectRoot, programModules);
  } catch (error) {
    recordDiagnostic(
      'SOURCE_PROGRAM_GRAPH_UNAVAILABLE',
      'Program modules could not be analyzed while classifying source consumers.',
      { cause: error?.code || error?.message || String(error) },
    );
    programModules = [];
  }
  const moduleForImplementation = (file) => {
    const claims = ownership.claims.get(file) || [];
    if (claims.length === 1) {
      return programModules.find(
        (module) => module.programPath === claims[0].genesisFile,
      ) || null;
    }
    const primary = programModules.find((module) => module.target.targetFile === file);
    if (primary) return primary;
    return programModules.find((module) => (
      !ownership.manifests.has(module.programPath)
      && module.target.auxiliaryRoot
      && file.startsWith(module.target.auxiliaryRoot)
    )) || null;
  };
  const owningModule = moduleForImplementation(implementationPath);
  let visibleFiles = [];
  try {
    const result = await runGit(projectRoot, [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
    ]);
    visibleFiles = result.stdout.toString('utf8').split('\0').filter(Boolean);
  } catch (error) {
    recordDiagnostic(
      'SOURCE_CONSUMER_DISCOVERY_FAILED',
      'Tracked and non-ignored source consumers could not be enumerated.',
      { cause: error?.code || error?.message || String(error) },
    );
  }
  const files = visibleFiles
    .filter((file) => /\.(?:cjs|html|js|mjs|py|vue)$/.test(file))
    .filter((file) => file !== implementationPath && !file.startsWith('.genesis/'));
  const implementationAbsolute = path.resolve(projectRoot, implementationPath);
  const implementationExtension = path.posix.extname(implementationPath);
  const currentAuxiliaryRoot = `${implementationPath.slice(
    0,
    -implementationExtension.length,
  )}/`;
  for (const file of files) {
    if (file.startsWith(currentAuxiliaryRoot)) continue;
    let analysis;
    try {
      analysis = await sourceFactsForFile(projectRoot, file);
    } catch (error) {
      recordDiagnostic(
        'SOURCE_CONSUMER_PARSE_FAILED',
        `Potential source consumer could not be analyzed: ${file}`,
        { file, cause: error?.code || error?.message || String(error) },
      );
      continue;
    }
    for (const item of analysis.diagnostics || []) {
      // A non-literal load is uncertainty about the file that contains it,
      // not evidence that every other module is a possible target. It is
      // blocking when that containing module is itself selected.
      if (isUnresolvedSourceLoad(item)) continue;
      recordDiagnostic(item.code, item.message, item.details);
    }
    const consumerModule = moduleForImplementation(file);
    if (consumerModule && consumerModule.programPath === owningModule?.programPath) continue;
    const consumerIdentity = consumerModule?.programPath || file;
    const isTest = consumerModule?.test
      || file.split('/').some((segment) => segment === 'test' || segment === 'tests')
      || file.includes('.test.')
      || file.includes('.spec.');
    for (const imported of analysis.imports) {
      if (!imported.source.startsWith('.')) continue;
      let possibleTargets;
      if (file.endsWith('.py')) {
        const match = imported.source.match(/^(\.+)(.*)$/u);
        let directory = path.posix.dirname(file);
        for (let level = 1; level < match[1].length; level += 1) {
          directory = path.posix.dirname(directory);
        }
        const modulePath = match[2].split('.').filter(Boolean).join('/');
        const base = modulePath
          ? path.posix.join(directory, modulePath)
          : directory;
        possibleTargets = [
          path.resolve(projectRoot, `${base}.py`),
          path.resolve(projectRoot, base, '__init__.py'),
        ];
      } else {
        const resolved = path.resolve(projectRoot, path.dirname(file), imported.source);
        possibleTargets = [
          resolved,
          `${resolved}.js`,
          `${resolved}.mjs`,
          `${resolved}.cjs`,
          path.join(resolved, 'index.js'),
          path.join(resolved, 'index.mjs'),
          path.join(resolved, 'index.cjs'),
        ];
      }
      if (!possibleTargets.includes(implementationAbsolute)) continue;
      for (const name of imported.names) {
        const selected = name.imported === '*'
          ? exports.map((exported) => exported.name)
          : [name.imported];
        for (const exportedName of selected) {
          const value = evidenceByName.get(exportedName);
          if (value) {
            (isTest ? value.testConsumers : value.productionConsumers).push(consumerIdentity);
            if (!isTest && file.endsWith('.html')) {
              value.externallyInvoked = true;
              documentBoundary = true;
            }
          }
        }
      }
    }
  }
  for (const value of exports) {
    value.productionConsumers = [...new Set(value.productionConsumers)].sort();
    value.testConsumers = [...new Set(value.testConsumers)].sort();
  }
  return result();
}
