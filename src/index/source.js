import path from 'node:path';

import { parse } from '@babel/parser';
import { parse as parseVueSfc } from '@vue/compiler-sfc';

import { fail } from './errors.js';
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
      for (const specifier of statement.specifiers) {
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
  const exports = new Map();
  const imports = [];
  const diagnostics = [];
  const handledRequires = new Set();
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
      if (node.source?.type === 'StringLiteral') {
        imports.push({
          source: node.source.value,
          names: [{ local: '*', imported: '*' }],
          dynamic: true,
        });
      } else {
        diagnostics.push({
          code: 'DYNAMIC_SOURCE_IMPORT',
          message: `A non-literal import() target cannot be resolved in ${filename}.`,
          details: { file: filename, line: node.loc?.start?.line },
        });
      }
    } else if (
      node.type === 'CallExpression'
      && node.callee?.type === 'Import'
    ) {
      if (node.arguments?.[0]?.type === 'StringLiteral') {
        imports.push({
          source: node.arguments[0].value,
          names: [{ local: '*', imported: '*' }],
          dynamic: true,
        });
      } else {
        diagnostics.push({
          code: 'DYNAMIC_SOURCE_IMPORT',
          message: `A non-literal import() target cannot be resolved in ${filename}.`,
          details: { file: filename, line: node.loc?.start?.line },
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
  if (reportUnusedTopLevel) {
    diagnostics.push(...unusedTopLevelBindingDiagnostics(ast, filename));
  }
  return { ast, exports, imports, bindings, diagnostics };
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
