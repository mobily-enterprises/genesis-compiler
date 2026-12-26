import { createHash } from 'node:crypto';
import { open, readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { fileURLToPath } from 'node:url';
import { asDiagnostic } from '../errors.js';
import { extractionCachePath, loadExtractions, storeExtractions } from '../extraction-cache.js';
import { sha256 } from '../utils.js';
import { runProcess } from '../process.js';
import { parserAbortSignal, prepareCodeParsers } from './parsers.js';

const MAX_SOURCE_BYTES = 4 * 1024 * 1024;
// Strict, and keeping a byte order mark as the text's first character.
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const COLLECT_AFTER_CHARACTERS = 512 * 1024;
const OPENING_PARAMETER_DELIMITERS = '([{<';
const CLOSING_PARAMETER_DELIMITERS = ')]}>';
const EXCLUDED_DIRECTORIES = new Set([
  '.next', '.nuxt', '.output', '.svelte-kit', 'build', 'coverage', 'dist',
  'node_modules', 'storage', 'target', 'vendor',
]);

function javascriptParser(filePath) {
  if (/\.tsx$/u.test(filePath)) return 'Tsx';
  if (/\.ts$/u.test(filePath)) return 'TypeScript';
  if (/\.jsx$/u.test(filePath)) return 'Tsx';
  return 'JavaScript';
}

function cFamilyParser(filePath) {
  return /\.(?:c|h)$/u.test(filePath) ? 'c' : 'cpp';
}

const DEFINITIONS = Object.freeze({
  javascript: {
    extensions: ['.cjs', '.js', '.jsx', '.mjs', '.ts', '.tsx', '.vue'],
    kinds: ['function_declaration', 'generator_function_declaration', 'method_definition', 'arrow_function', 'function_expression'],
    parser: javascriptParser,
  },
  python: { extensions: ['.py', '.pyi'], kinds: ['function_definition'], parser: 'python' },
  java: { extensions: ['.java'], kinds: ['method_declaration', 'constructor_declaration'], parser: 'java' },
  csharp: { extensions: ['.cs'], kinds: ['method_declaration', 'constructor_declaration', 'local_function_statement'], parser: 'csharp' },
  cpp: {
    extensions: ['.c', '.cc', '.cpp', '.cxx', '.h', '.hh', '.hpp', '.hxx'],
    kinds: ['function_definition'],
    parser: cFamilyParser,
  },
  php: { extensions: ['.php'], kinds: ['function_definition', 'method_declaration'], parser: 'php' },
  go: { extensions: ['.go'], kinds: ['function_declaration', 'method_declaration'], parser: 'go' },
  rust: { extensions: ['.rs'], kinds: ['function_item'], parser: 'rust' },
  ruby: { extensions: ['.rb', '.rake'], kinds: ['method', 'singleton_method'], parser: 'ruby' },
  kotlin: { extensions: ['.kt', '.kts'], kinds: ['function_declaration', 'secondary_constructor'], parser: 'kotlin' },
  shell: {
    extensions: ['.bash', '.sh'],
    kinds: ['function_definition'],
    parser: 'bash',
    shebang: /^#![^\n]*\b(?:bash|dash|ksh|sh|zsh)\b/u,
  },
});
const CALLABLE_KINDS = new Set(Object.values(DEFINITIONS).flatMap(({ kinds }) => kinds));
const DECLARATION_KINDS = {
  javascript: ['class_declaration', 'class', 'interface_declaration', 'type_alias_declaration', 'enum_declaration', 'variable_declarator', 'field_definition', 'public_field_definition'],
  python: ['class_definition', 'assignment'], java: ['class_declaration', 'interface_declaration', 'enum_declaration', 'field_declaration', 'constant_declaration'],
  csharp: ['class_declaration', 'interface_declaration', 'struct_declaration', 'enum_declaration', 'field_declaration', 'property_declaration'],
  cpp: ['class_specifier', 'struct_specifier', 'enum_specifier', 'declaration', 'field_declaration'], php: ['class_declaration', 'interface_declaration', 'trait_declaration', 'const_declaration', 'property_declaration'],
  go: ['type_spec', 'const_spec', 'var_spec'], rust: ['struct_item', 'enum_item', 'trait_item', 'type_item', 'const_item', 'static_item'],
  ruby: ['class', 'module', 'assignment'], kotlin: ['class_declaration', 'object_declaration', 'property_declaration'], shell: [],
};
const DEPENDENCY_KINDS = {
  javascript: ['import_statement', 'export_statement', 'call_expression'],
  python: ['import_statement', 'import_from_statement'], cpp: ['preproc_include'],
  java: ['import_declaration'], csharp: ['using_directive'], go: ['import_spec'],
  rust: ['use_declaration', 'mod_item'], php: ['namespace_use_declaration', 'include_expression', 'require_expression'],
  ruby: ['call'], kotlin: ['import_header'], shell: ['command'],
};
// A JavaScript call is a dependency only when its text starts with require or
// import, so the traversal skips calls whose callee cannot start that way.
const DEPENDENCY_CALLS = { call_expression: { has: { field: 'function', regex: '^(?:require|import)' } } };

function nodeRange(node, lineOffset = 0, columnOffset = 0) {
  const range = node.range();
  let start = range.start;
  // Rust attributes are siblings of the item whose semantics they govern.
  if (node.kind().endsWith('_item')) {
    const siblings = node.parent()?.children() || [];
    for (let index = siblings.findIndex(child => child.id() === node.id()) - 1; index >= 0; index--) {
      const previous = siblings[index];
      if (previous.kind() === 'attribute_item') start = previous.range().start;
      else if (previous.kind() !== 'line_comment' && previous.kind() !== 'block_comment') break;
    }
  }
  // napi ranges use UTF-16 columns, matching the editor; do not convert them as bytes.
  const position = point => ({
    line: point.line + lineOffset + 1,
    column: point.column + 1 + (point.line === 0 ? columnOffset : 0),
  });
  return { start: position(start), end: position(range.end) };
}

function declarationNode(node) {
  if (['arrow_function', 'function_expression'].includes(node.kind())) {
    if (['field_definition', 'public_field_definition'].includes(node.parent()?.kind())) return node.parent();
    return ancestor(node, ['lexical_declaration', 'variable_declaration']) || node;
  }
  if (['const_spec', 'var_spec', 'type_spec'].includes(node.kind())) return ancestor(node, ['const_declaration', 'var_declaration', 'type_declaration']) || node;
  return node.parent()?.kind() === 'decorated_definition' ? node.parent() : node;
}

function declarationsInTree(nodes, language, source, lineOffset, columnOffset, pythonExports = null) {
  const exportedNames = language === 'javascript' ? javascriptExportedNames(source) : pythonExports?.names;
  const result = [];
  for (const kind of DECLARATION_KINDS[language] || []) {
    for (const node of nodes.get(kind)) {
      let declaredNodes = [node];
      if (language === 'java' && ['field_declaration', 'constant_declaration'].includes(kind)) declaredNodes = node.children().filter(child => child.kind() === 'variable_declarator');
      if (language === 'csharp' && kind === 'field_declaration') declaredNodes = node.children().find(child => child.kind() === 'variable_declaration')?.children().filter(child => child.kind() === 'variable_declarator') || [];
      if (language === 'php' && ['const_declaration', 'property_declaration'].includes(kind)) declaredNodes = node.children().filter(child => ['const_element', 'property_element'].includes(child.kind()));
      if (language === 'go' && ['const_spec', 'var_spec'].includes(kind)) declaredNodes = node.children().filter(child => child.kind() === 'identifier');
      if (language === 'ruby' && kind === 'assignment' && safeField(node, 'left')?.kind() !== 'constant') continue;
      if (language === 'python' && kind === 'assignment' && (safeField(node, 'left')?.text() === '__all__' || lineage(node).kinds.includes('function_definition'))) continue;
      if (['variable_declarator', 'field_definition', 'public_field_definition'].includes(kind) && ['arrow_function', 'function_expression'].includes(safeField(node, 'value')?.kind())) continue;
      const declaration = kind === 'variable_declarator' ? node.parent() : declarationNode(node);
      const range = nodeRange(declaration, lineOffset, columnOffset);
      for (const namedNode of declaredNodes) {
        const name = namedNode.kind() === 'identifier' ? namedNode.text() : declaredName(namedNode);
        if (!name) continue;
        const prototype = language === 'cpp' && safeField(node, 'declarator')?.kind() === 'function_declarator' && ['identifier', 'field_identifier'].includes(safeField(safeField(node, 'declarator'), 'declarator')?.kind());
        const value = ['assignment', 'variable_declarator', 'field_definition', 'public_field_definition', 'const_spec', 'var_spec', 'const_item', 'static_item', 'field_declaration', 'property_declaration', 'const_declaration', 'constant_declaration', 'declaration'].includes(kind);
        const scope = language === 'rust' ? node.children().find(child => child.kind() === 'visibility_modifier')?.text() || 'private' : null;
        result.push({ name, qualifiedName: [containerName(node, language), name].filter(Boolean).join(language === 'php' ? '::' : '.'), kind: prototype ? 'function' : kind.includes('class') || kind === 'class' ? 'class' : kind.includes('interface') ? 'interface' : value ? 'value' : 'type', visibility: visibility(kind === 'variable_declarator' ? node.parent() : node, name, language, exportedNames), ...(scope ? { visibilityScope: scope === 'pub' ? 'public' : scope.replace(/^pub\((.*)\)$/u, '$1') } : {}), ...range, line: range.start.line, column: range.start.column });
      }
    }
  }
  return result;
}

// These are syntax observations. Resolution belongs to the native index, and
// unsupported/dynamic targets remain explicit rather than guessed.
function dependencyReferences(nodes, language, source, lineOffset, columnOffset) {
  const references = [];
  for (const kind of DEPENDENCY_KINDS[language] || []) {
    for (const node of nodes.get(kind)) {
      // napi indexes are UTF-16 offsets into this source; a slice avoids
      // copying the text of every call that is not an import.
      const { start, end } = node.range();
      const text = source.slice(start.index, end.index);
      let target;
      let relationKind = 'import';
      let typeOnly = false;
      let exports;
      if (language === 'javascript') {
        if (kind === 'call_expression' && !/^(?:require|import)\s*\(/u.test(text)) continue;
        if (kind === 'export_statement' && !/\bfrom\s+['"]/u.test(text)) continue;
        target = text.match(/(?:\bfrom\s*|^(?:require|import)\s*\(\s*|^import\s*)['"]([^'"]+)['"]/u)?.[1];
        if (kind === 'export_statement') relationKind = 're-export';
        const clause = node.children().find(child => ['import_clause', 'export_clause'].includes(child.kind()));
        const specifiers = clause?.findAll({ rule: { kind: kind === 'export_statement' ? 'export_specifier' : 'import_specifier' } }) || [];
        if (kind === 'export_statement') {
          exports = specifiers.map(specifier => ({ name: safeField(specifier, 'name')?.text(), alias: safeField(specifier, 'alias')?.text() || safeField(specifier, 'name')?.text() })).filter(entry => entry.name && entry.alias);
          // Namespace exports are values, not the individual operations inside
          // them. Leave those unresolved rather than inventing signatures.
          if (!clause && node.children().some(child => child.kind() === '*') && !node.children().some(child => child.kind() === 'namespace_export')) exports = [{ name: '*', alias: '*' }];
        }
        typeOnly = node.children().some(child => child.kind() === 'type') ||
          (specifiers.length > 0 && specifiers.every(specifier => specifier.children().some(child => child.kind() === 'type')) && !clause.children().some(child => ['identifier', 'namespace_import'].includes(child.kind()))) ||
          (kind === 'call_expression' && /^import\s*\(/u.test(text) && lineage(node).kinds.some(parent => ['type_alias_declaration', 'type_annotation', 'type_query'].includes(parent)));
        if (typeOnly && kind !== 'export_statement') relationKind = 'type-import';
      } else if (language === 'python') {
        const from = text.match(/^from\s+([.\w]+)\s+import/u);
        if (from) target = from[1];
        else target = text.match(/^import\s+([\w.]+)/u)?.[1];
      } else if (language === 'cpp') {
        target = text.match(/#\s*include\s*["<]([^">]+)[">]/u)?.[1]; relationKind = 'include';
      } else if (language === 'go') target = text.match(/["`]([^"`]+)["`]/u)?.[1];
      else if (language === 'ruby') {
        if (!/^require(?:_relative)?\b/u.test(text)) continue;
        target = text.match(/['"]([^'"]+)['"]/u)?.[1];
        if (/^require_relative\b/u.test(text) && target && !target.startsWith('.')) target = `./${target}`;
      } else if (language === 'shell') {
        if (!/^(?:source|\.)\s/u.test(text)) continue;
        target = text.match(/^(?:source|\.)\s+(?:['"]([^'"]+)['"]|([^\s;$]+))/u)?.slice(1).find(Boolean);
        if (target?.includes('$')) target = null;
      } else if (language === 'java' || language === 'kotlin') target = text.match(/^import\s+(?:static\s+)?([\w.*]+)/u)?.[1];
      else if (language === 'csharp') target = text.match(/^using\s+(?:static\s+)?([\w.]+)\s*;/u)?.[1];
      else if (language === 'rust') target = text.match(/^(?:pub\s+)?(?:use|mod)\s+([\w:]+)/u)?.[1];
      else if (language === 'php') target = text.match(/['"]([^'"]+)['"]/u)?.[1] || text.match(/^use\s+([\w\\]+)/u)?.[1];
      const range = nodeRange(node, lineOffset, columnOffset);
      references.push({ specifier: target || null, kind: relationKind, typeOnly, ...(exports ? { exports } : {}), ...range, resolution: target ? 'pending' : 'unresolved', reason: target ? '' : 'Dynamic or unsupported dependency expression.' });
    }
  }
  return references;
}

function safeField(node, name) {
  try { return node.field(name); } catch { return null; }
}

function firstDescendant(node, kinds) {
  const wanted = new Set(kinds);
  const pending = [...(node?.children() || [])];
  while (pending.length > 0) {
    const candidate = pending.shift();
    if (wanted.has(candidate.kind())) return candidate;
    pending.unshift(...candidate.children());
  }
  return null;
}

function declaredName(node) {
  const direct = safeField(node, 'name');
  if (direct) return direct.text().trim();
  if (node.kind() === 'field_definition') return safeField(node, 'property')?.text() || '';
  if (node.kind() === 'assignment') return ['identifier', 'constant'].includes(safeField(node, 'left')?.kind()) ? safeField(node, 'left').text() : '';
  if (node.kind() === 'property_declaration') return node.children().find(child => child.kind() === 'variable_declaration')?.children().find(child => child.kind() === 'simple_identifier')?.text() || '';
  const parent = node.parent();
  if (parent?.kind() === 'export_statement' && parent.children().some(child => child.kind() === 'default')) return 'default';
  if (['arrow_function', 'function_expression'].includes(node.kind())) {
    if (['field_definition', 'public_field_definition'].includes(parent?.kind())) return (safeField(parent, 'property') || safeField(parent, 'name'))?.text() || '';
    if (parent?.kind() === 'variable_declarator') {
      return safeField(parent, 'name')?.text().trim() || parent.child(0)?.text().trim() || '';
    }
    if (parent?.kind() === 'pair') {
      return safeField(parent, 'key')?.text().trim() || parent.child(0)?.text().trim() || '';
    }
    if (parent?.kind() === 'assignment_expression') {
      const target = safeField(parent, 'left')?.text().trim() || parent.child(0)?.text().trim() || '';
      return target.match(/[A-Za-z_$][\w$]*$/u)?.[0] || '';
    }
    return '';
  }
  const declarator = safeField(node, 'declarator');
  if (declarator) {
    const identifier = firstDescendant(declarator, [
      'destructor_name', 'field_identifier', 'identifier', 'operator_name', 'qualified_identifier',
    ]);
    if (identifier) return identifier.text().trim();
  }
  const ownIdentifier = node.children().find((child) => [
    'field_identifier', 'identifier', 'name', 'property_identifier', 'simple_identifier',
  ].includes(child.kind()));
  if (ownIdentifier) return ownIdentifier.text().trim();
  return '';
}

function parameterText(node) {
  const direct = safeField(node, 'parameters');
  if (direct) return direct.text().trim();
  const declarator = safeField(node, 'declarator');
  return firstDescendant(declarator, [
    'formal_parameters', 'parameter_list', 'parameters', 'function_value_parameters',
  ])?.text().trim() || '';
}

function splitParameters(value) {
  const source = value.replace(/^\(/u, '').replace(/\)$/u, '').trim();
  if (!source) return [];
  const result = [];
  let start = 0;
  let depth = 0;
  for (let index = 0; index < source.length; index += 1) {
    if (OPENING_PARAMETER_DELIMITERS.includes(source[index])) depth += 1;
    else if (CLOSING_PARAMETER_DELIMITERS.includes(source[index])) depth = Math.max(0, depth - 1);
    else if (source[index] === ',' && depth === 0) {
      result.push(source.slice(start, index).trim());
      start = index + 1;
    }
  }
  result.push(source.slice(start).trim());
  return result.filter(Boolean);
}

// napi builds new objects on every call, and several checks read one node's
// ancestry, so each node's ancestors and their kinds are read once per script
// unit. The unit clears them so its syntax tree can be released.
const lineages = new Map();
function lineage(node) {
  let value = lineages.get(node);
  if (!value) {
    const nodes = node.ancestors();
    value = { nodes, kinds: nodes.map(entry => entry.kind()) };
    lineages.set(node, value);
  }
  return value;
}

function ancestor(node, kinds) {
  const { nodes, kinds: names } = lineage(node);
  return nodes[names.findIndex(kind => kinds.includes(kind))] || null;
}

const CONTAINER_KINDS = new Set([
  'class', 'class_declaration', 'class_definition', 'class_specifier', 'enum_declaration',
  'impl_item', 'interface_declaration', 'module', 'object_declaration', 'struct_item', 'trait_item',
]);

function containerName(node, language) {
  if (language === 'go' && node.kind() === 'method_declaration') {
    const receiver = safeField(node, 'receiver')?.text().trim();
    if (receiver) return receiver.replace(/^\(|\)$/gu, '').replace(/^\w+\s+\*?/u, '').trim();
  }
  const { nodes, kinds } = lineage(node);
  const container = nodes[kinds.findIndex(kind => CONTAINER_KINDS.has(kind) && !(language === 'python' && kind === 'module'))];
  if (!container) {
    const parentFunction = nodes[kinds.findIndex(kind => DEFINITIONS.javascript.kinds.includes(kind) || kind === 'function_definition')];
    return parentFunction ? declaredName(parentFunction) : null;
  }
  if (container.kind() === 'impl_item') {
    return safeField(container, 'type')?.text().trim()
      || container.text().match(/^\s*impl(?:<[^>]+>)?\s+([^\s{]+)/u)?.[1]
      || null;
  }
  if (language === 'javascript' && container.parent()?.kind() === 'export_statement' && container.parent().children().some(child => child.kind() === 'default')) return declaredName(container);
  return safeField(container, 'name')?.text().trim()
    || container.children().find((child) => [
      'constant', 'identifier', 'name', 'simple_identifier', 'type_identifier',
    ].includes(child.kind()))?.text().trim()
    || null;
}

function directText(node) {
  // Access/storage modifiers are syntax, not words in bodies or annotations.
  const keywords = new Set(['public', 'private', 'protected', 'internal', 'static']);
  const relevant = child => child.kind().includes('modifier') || child.kind() === 'storage_class_specifier' || keywords.has(child.kind());
  const pending = node.children().filter(relevant); const words = [];
  while (pending.length) {
    const child = pending.pop();
    if (keywords.has(child.text())) words.push(child.text());
    else pending.push(...child.children().filter(relevant));
  }
  return words.join(' ');
}

function cPlusPlusVisibility(node) {
  const { nodes, kinds } = lineage(node);
  if (nodes.some((parent, index) => kinds[index] === 'namespace_definition' && !safeField(parent, 'name'))) return 'internal';
  const classBody = ancestor(node, ['field_declaration_list']);
  if (!classBody) return /\bstatic\b/u.test(directText(node)) ? 'internal' : 'public';
  const classNode = ancestor(node, ['class_specifier', 'struct_specifier', 'union_specifier']);
  let current = /^\s*class\b/u.test(classNode?.text() || '') ? 'private' : 'public';
  for (const sibling of classBody.children()) {
    if (sibling.range().start.index >= node.range().start.index) break;
    if (sibling.kind() === 'access_specifier') current = sibling.text().replace(':', '').trim();
  }
  return current === 'public' ? 'public' : 'internal';
}

function rubyVisibility(node) {
  const body = ancestor(node, ['body_statement']);
  if (!body) return declaredName(node).startsWith('_') ? 'internal' : 'public';
  let current = 'public';
  for (const sibling of body.children()) {
    if (sibling.range().start.index >= node.range().start.index) break;
    const text = sibling.text().trim();
    if (['private', 'protected', 'public'].includes(text)) current = text;
  }
  return current === 'public' && !declaredName(node).startsWith('_') ? 'public' : 'internal';
}

// The text from each match of `opener`, which ends in `{`, to the next `}`,
// when it holds anything; an opener inside an earlier list is that list's. The
// `}` is found by hand: a regular expression rescans the rest of the source
// from every brace that never closes.
function bracedLists(source, opener) {
  const lists = [];
  const lastClose = source.lastIndexOf('}');
  let resumeAt = 0;
  for (const match of source.matchAll(opener)) {
    const start = match.index + match[0].length;
    if (start > lastClose) break;
    if (match.index < resumeAt) continue;
    const end = source.indexOf('}', start);
    if (end === start) continue;
    lists.push(source.slice(start, end));
    resumeAt = end + 1;
  }
  return lists;
}

function javascriptExportedNames(source) {
  const names = new Set();
  for (const list of bracedLists(source, /\bexport\s*\{/gu)) {
    for (const item of list.split(',')) {
      const local = item.trim().split(/\s+as\s+/u)[0];
      if (local) names.add(local);
    }
  }
  for (const match of source.matchAll(/\b(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/gu)) names.add(match[1]);
  for (const list of bracedLists(source, /\bmodule\.exports\s*=\s*\{/gu)) {
    for (const item of list.split(',')) {
      const value = item.trim().split(':').at(-1)?.trim();
      if (/^[A-Za-z_$][\w$]*$/u.test(value || '')) names.add(value);
    }
  }
  return names;
}

function pythonExportedNames(root) {
  let names = null; let partial = false;
  // A statement whose text never mentions __all__ cannot define it.
  const nodes = root.findAll({ rule: { any: [{ kind: 'assignment' }, { kind: 'augmented_assignment' }, { kind: 'call' }], regex: '__all__' } })
    .map(node => ({ node, start: node.range().start.index }));
  for (const { node } of nodes.sort((a, b) => a.start - b.start)) {
    const parents = lineage(node).kinds;
    if (parents.some(kind => ['function_definition', 'class_definition', 'lambda'].includes(kind))) continue;
    const call = node.kind() === 'call';
    if (call ? !node.findAll({ rule: { kind: 'identifier' } }).some(identifier => identifier.text() === '__all__') : safeField(node, 'left')?.text() !== '__all__') continue;
    const right = safeField(node, 'right');
    const literals = right && ['list', 'tuple'].includes(right.kind()) ? right.children().filter(child => !['[', ']', '(', ')', ',', 'comment'].includes(child.kind())) : null;
    const values = literals?.map(child => child.kind() === 'string' ? child.text().match(/^(?:r|u)?(['"])([^'"\\\r\n]*)\1$/iu)?.[2] : undefined);
    const addition = node.kind() === 'augmented_assignment';
    if (call || parents.some(kind => !['module', 'expression_statement'].includes(kind)) || !values || values.some(value => value === undefined) || (addition && (!names || safeField(node, 'operator')?.text() !== '+='))) {
      names = null; partial = true;
    } else {
      names = new Set([...(addition ? names : []), ...values]); partial = false;
    }
  }
  return { names, partial };
}

function javascriptVisibility(node, name, exportedNames) {
  if (name.startsWith('#') || node.children().some(child => child.kind() === 'accessibility_modifier' && ['private', 'protected'].includes(child.text()))) return 'internal';
  if (['field_definition', 'public_field_definition'].includes(node.parent()?.kind()) && node.parent().children().some(child => child.kind() === 'accessibility_modifier' && ['private', 'protected'].includes(child.text()))) return 'internal';
  // An exported class exposes its members, not locals inside those members.
  // An export-name match also cannot expose a shadowing nested declaration.
  if (lineage(node).kinds.some(kind => DEFINITIONS.javascript.kinds.includes(kind))) return 'internal';
  const classNode = ancestor(node, ['class_declaration', 'class_expression', 'class']);
  if (classNode) {
    const className = declaredName(classNode);
    const exported = classNode.parent()?.kind() === 'export_statement' || exportedNames.has(className);
    return exported ? 'public' : 'internal';
  }
  const declaration = ['arrow_function', 'function_expression'].includes(node.kind())
    ? ancestor(node, ['lexical_declaration', 'variable_declaration']) || node
    : node;
  return declaration?.parent()?.kind() === 'export_statement' || exportedNames.has(name)
    ? 'public'
    : 'internal';
}

function visibility(node, name, language, exportedNames) {
  const { kinds } = lineage(node);
  if (kinds.some(kind => CALLABLE_KINDS.has(kind) || ['lambda_expression', 'closure_expression', 'lambda_literal', 'func_literal', 'lambda', 'anonymous_method_expression'].includes(kind))) return 'internal';
  if (language === 'javascript') return javascriptVisibility(node, name, exportedNames);
  if (language === 'python') {
    const nestedFunction = kinds.includes('function_definition');
    if (nestedFunction) return 'internal';
    const classMember = kinds.includes('class_definition');
    return (exportedNames && !classMember ? exportedNames.has(name) : !name.startsWith('_')) ? 'public' : 'internal';
  }
  const head = directText(node);
  if (['java', 'csharp'].includes(language)) return /\bpublic\b/u.test(head) || (!/\b(?:private|protected|internal)\b/u.test(head) && ancestor(node, ['interface_declaration'])) ? 'public' : 'internal';
  if (language === 'cpp') return cPlusPlusVisibility(node);
  if (language === 'php') return /\b(?:private|protected)\b/u.test(head) ? 'internal' : 'public';
  if (language === 'go') return /^\p{Lu}/u.test(name) ? 'public' : 'internal';
  if (language === 'rust') return /^\s*pub(?:\([^)]*\))?\s+/u.test(node.text()) ? 'public' : 'internal';
  if (language === 'ruby') return node.kind() === 'assignment' && safeField(node, 'left')?.kind() === 'constant' ? 'public' : rubyVisibility(node);
  if (language === 'kotlin') return /\b(?:private|protected|internal)\b/u.test(head) ? 'internal' : 'public';
  if (language === 'shell') return name.startsWith('_') ? 'internal' : 'public';
  return 'internal';
}

function callableKind(node, name, language) {
  if (node.kind().includes('constructor') || ['__construct', '__init__', 'constructor'].includes(name)) return 'constructor';
  if (node.kind().includes('method')) return 'method';
  const owner = lineage(node).kinds.find(kind => (
    !(language === 'python' && kind === 'module') && (CONTAINER_KINDS.has(kind) || CALLABLE_KINDS.has(kind))
  ));
  return owner && CONTAINER_KINDS.has(owner) ? 'method' : 'function';
}

function scriptUnits(source, filePath, definition) {
  if (!filePath.endsWith('.vue')) {
    const parser = typeof definition.parser === 'function' ? definition.parser(filePath) : definition.parser;
    return [{ source, lineOffset: 0, parser }];
  }
  const units = [];
  // Each `<script ...>` tag's content runs to the first `</script>` after it.
  // Both ends are found by hand: a regular expression rescans the rest of the
  // file from every tag that never closes. A tag inside an earlier block is
  // that block's, and once one tag finds no end, no later tag can. Line and
  // column offsets come from a running count of the line breaks before each
  // block, so no block rescans the file before it.
  const closing = /<\/script\s*>/giu;
  let resumeAt = 0;
  let line = 0;
  let lastBreak = -1;
  let nextBreak = source.indexOf('\n');
  for (const tag of source.matchAll(/<script\b/giu)) {
    if (tag.index < resumeAt) continue;
    const tagEnd = source.indexOf('>', tag.index);
    if (tagEnd < 0) break;
    closing.lastIndex = tagEnd + 1;
    const close = closing.exec(source);
    if (!close) break;
    resumeAt = close.index + close[0].length;
    const attributes = source.slice(tag.index + tag[0].length, tagEnd);
    const content = source.slice(tagEnd + 1, close.index);
    const contentIndex = tagEnd + 1;
    const typescript = /\blang\s*=\s*["']tsx?["']/iu.test(attributes);
    const jsx = /\blang\s*=\s*["'](?:jsx|tsx)["']/iu.test(attributes);
    while (nextBreak >= 0 && nextBreak < contentIndex) {
      line += 1;
      lastBreak = nextBreak;
      nextBreak = source.indexOf('\n', nextBreak + 1);
    }
    units.push({
      source: content,
      lineOffset: line,
      columnOffset: contentIndex - (lastBreak + 1),
      parser: jsx ? 'Tsx' : typescript ? 'TypeScript' : 'JavaScript',
    });
  }
  return units;
}

// `async` and generator flags come from the function's own syntax: its
// `async` token or modifier, its `*`, or a yield whose nearest function is
// this one. Words in its body, in comments or in nested functions never set them.
const YIELD_KINDS = { python: new Set(['yield']), php: new Set(['yield_expression']), csharp: new Set(['yield_statement']) };
const NESTED_CALLABLE_KINDS = new Set([...CALLABLE_KINDS, 'lambda', 'lambda_expression', 'arrow_function', 'function_expression', 'generator_function',
  'anonymous_function', 'anonymous_function_creation_expression', 'anonymous_method_expression', 'local_function_statement']);

function isAsync(node) {
  const pending = node.children();
  while (pending.length) {
    const child = pending.pop();
    if (child.kind() === 'async') return true;
    if (child.kind().includes('modifier')) {
      if (child.text() === 'async') return true;
      pending.push(...child.children());
    }
  }
  return false;
}

function isGenerator(node, language, text) {
  if (language === 'javascript') return node.kind().startsWith('generator_function') || node.children().some(child => child.kind() === '*');
  const kinds = YIELD_KINDS[language];
  if (!kinds || !/\byield\b/u.test(text)) return false;
  const pending = node.children();
  while (pending.length) {
    const child = pending.pop();
    if (kinds.has(child.kind())) return true;
    if (!NESTED_CALLABLE_KINDS.has(child.kind())) pending.push(...child.children());
  }
  return false;
}

function functionsInTree(nodes, definition, { language, lineOffset, columnOffset, source, pythonExports = null }) {
  const exportedNames = language === 'javascript' ? javascriptExportedNames(source) : pythonExports?.names;
  return definition.kinds.flatMap(kind => nodes.get(kind)).map(node => ({ node, own: node.range() }))
    .sort((left, right) => left.own.start.index - right.own.start.index)
    .map(({ node, own }) => {
      const name = declaredName(node);
      if (!name) return null;
      const container = containerName(node, language);
      const location = own.start;
      const declaration = declarationNode(node);
      const range = nodeRange(declaration, lineOffset, columnOffset);
      const parameters = splitParameters(parameterText(node));
      const resolvedVisibility = visibility(node, name, language, exportedNames);
      const scope = language === 'rust' ? node.children().find(child => child.kind() === 'visibility_modifier')?.text() || 'private' : null;
      const text = source.slice(own.start.index, own.end.index);
      return {
        name,
        qualifiedName: [container, name].filter(Boolean).join(language === 'php' ? '::' : '.'),
        kind: callableKind(node, name, language),
        visibility: resolvedVisibility,
        ...(language === 'javascript' && declaration.parent()?.kind() === 'export_statement' && declaration.parent().children().some(child => child.kind() === 'default') ? { exportName: 'default' } : {}),
        ...(scope ? { visibilityScope: scope === 'pub' ? 'public' : scope.replace(/^pub\((.*)\)$/u, '$1') } : {}),
        container,
        line: location.line + lineOffset + 1,
        column: location.column + 1 + (location.line === 0 ? columnOffset || 0 : 0),
        start: range.start,
        end: range.end,
        parameters,
        async: isAsync(node),
        generator: isGenerator(node, language, text),
        static: /\bstatic\b/u.test(directText(node)),
      };
    }).filter(Boolean);
}

// Call-web syntax: every callable site (including anonymous ones), its call
// sites and its import bindings. These are cached per file content; the
// call-web owner resolves them against the whole snapshot.
const CALL_SITES = Object.freeze({
  javascript: {
    functions: { function_declaration: 'function', generator_function_declaration: 'function', function_expression: 'closure', function: 'closure', generator_function: 'closure', arrow_function: 'arrow', method_definition: 'method' },
    calls: ['call_expression'], containers: ['class_declaration', 'class', 'abstract_class_declaration'],
  },
  python: { functions: { function_definition: 'function', lambda: 'closure' }, calls: ['call'], containers: ['class_definition'] },
  go: { functions: { function_declaration: 'function', method_declaration: 'method', func_literal: 'closure' }, calls: ['call_expression'], containers: [] },
  rust: { functions: { function_item: 'function', closure_expression: 'closure' }, calls: ['call_expression'], containers: ['impl_item', 'trait_item'] },
  java: { functions: { method_declaration: 'method', constructor_declaration: 'constructor', compact_constructor_declaration: 'constructor', lambda_expression: 'closure' }, calls: ['method_invocation'], containers: ['class_declaration', 'interface_declaration', 'enum_declaration', 'record_declaration'] },
  kotlin: { functions: { function_declaration: 'function', secondary_constructor: 'constructor', anonymous_function: 'closure', lambda_literal: 'closure' }, calls: ['call_expression'], containers: ['class_declaration', 'object_declaration'] },
  csharp: { functions: { method_declaration: 'method', constructor_declaration: 'constructor', local_function_statement: 'function', lambda_expression: 'closure', anonymous_method_expression: 'closure' }, calls: ['invocation_expression'], containers: ['class_declaration', 'struct_declaration', 'interface_declaration', 'record_declaration'] },
  php: { functions: { function_definition: 'function', method_declaration: 'method', anonymous_function: 'closure', anonymous_function_creation_expression: 'closure', arrow_function: 'arrow' }, calls: ['function_call_expression', 'member_call_expression', 'nullsafe_member_call_expression', 'scoped_call_expression'], containers: ['class_declaration', 'interface_declaration', 'trait_declaration', 'enum_declaration'] },
  ruby: { functions: { method: 'function', singleton_method: 'method', lambda: 'closure', block: 'closure', do_block: 'closure' }, calls: ['call'], containers: ['class', 'module'] },
  cpp: { functions: { function_definition: 'function', lambda_expression: 'closure' }, calls: ['call_expression'], containers: ['class_specifier', 'struct_specifier'] },
  shell: { functions: { function_definition: 'function' }, calls: ['command'], containers: [] },
});
const CALL_IMPORT_KINDS = { javascript: ['import_statement'], python: ['import_statement', 'import_from_statement'], go: ['import_spec'], rust: ['use_declaration'], java: ['import_declaration'], kotlin: ['import_header'], php: ['namespace_use_declaration'] };
const CONSTRUCTOR_NAMES = new Set(['constructor', '__init__', '__construct', 'initialize']);
// Leading decorators, attributes and comments are not the canonical start.
const LEADING_SYNTAX = new Set(['decorator', 'comment', 'line_comment', 'block_comment', 'attribute_list', 'attribute_item', 'attribute', 'annotation', 'marker_annotation']);
const LITERAL_RECEIVER = /string|array|list|dictionary|tuple|regex|number|integer|float|literal|comprehension/u;
const PROJECT_LITERAL = new Set(['composite_literal', 'func_literal', 'lambda_literal']);
const validKinds = new Map();

// ast-grep rejects unknown kinds; grammars differ (JavaScript/TypeScript/Tsx).
function knownKinds(root, parser, kinds) {
  const key = `${parser}\0${kinds.join(',')}`;
  if (!validKinds.has(key)) validKinds.set(key, kinds.filter(kind => { try { root.find({ rule: { kind } }); return true; } catch { return false; } }));
  return validKinds.get(key);
}

function findKinds(root, parser, kinds, refinements = {}) {
  const known = knownKinds(root, parser, kinds);
  return known.length ? root.findAll({ rule: { any: known.map(kind => ({ kind, ...refinements[kind] })) } }) : [];
}

function canonicalStart(node) {
  const first = node.child(0);
  if (!first || (!LEADING_SYNTAX.has(first.kind()) && first.kind() !== 'modifiers')) return node.range().start;
  for (const child of node.children()) {
    if (LEADING_SYNTAX.has(child.kind())) continue;
    if (child.kind() === 'modifiers') {
      const inner = child.children().find(entry => !LEADING_SYNTAX.has(entry.kind()));
      if (inner) return inner.range().start;
      continue;
    }
    return child.range().start;
  }
  return node.range().start;
}

function objectOwnerName(node) {
  // `const api = { list() {} }` and `{ list: () => {} }` belong to `api`.
  const object = node.parent()?.kind() === 'object' ? node.parent() : node.parent()?.kind() === 'pair' && node.parent().parent()?.kind() === 'object' ? node.parent().parent() : null;
  const owner = object?.parent();
  if (!owner) return null;
  if (owner.kind() === 'variable_declarator') return safeField(owner, 'name')?.text() || null;
  if (owner.kind() === 'pair') return safeField(owner, 'key')?.text() || null;
  if (owner.kind() === 'assignment_expression') return safeField(owner, 'left')?.text().match(/[A-Za-z_$][\w$]*$/u)?.[0] || null;
  return null;
}

function callContainerName(node, language) {
  if (node.kind() === 'impl_item') return safeField(node, 'type')?.text().trim() || null;
  return safeField(node, 'name')?.text().trim()
    || node.children().find(child => ['constant', 'identifier', 'name', 'simple_identifier', 'type_identifier'].includes(child.kind()))?.text().trim()
    || (language === 'javascript' && node.parent()?.kind() === 'variable_declarator' ? safeField(node.parent(), 'name')?.text() : null)
    || null;
}

function calleeParts(node, language) {
  const field = name => safeField(node, name);
  let callee = null; let nameNode = null; let receiver = null;
  if (['javascript', 'python', 'go', 'rust', 'csharp', 'cpp'].includes(language)) {
    callee = field('function');
    const kind = callee?.kind();
    if (['identifier', 'field_identifier'].includes(kind)) nameNode = callee;
    else if (['member_expression', 'attribute', 'selector_expression', 'field_expression', 'member_access_expression'].includes(kind)) {
      nameNode = safeField(callee, { javascript: 'property', python: 'attribute', go: 'field', rust: 'field', csharp: 'name', cpp: 'field' }[language]);
      receiver = safeField(callee, { javascript: 'object', python: 'object', go: 'operand', rust: 'value', csharp: 'expression', cpp: 'argument' }[language]);
    } else if (['scoped_identifier', 'qualified_identifier'].includes(kind)) {
      nameNode = safeField(callee, 'name'); receiver = safeField(callee, kind === 'scoped_identifier' ? 'path' : 'scope');
    } else if (kind === 'generic_name' || kind === 'template_function') nameNode = safeField(callee, 'name') || callee.child(0);
  } else if (language === 'java') {
    nameNode = field('name'); receiver = field('object');
  } else if (language === 'kotlin') {
    callee = node.child(0);
    if (callee?.kind() === 'simple_identifier') nameNode = callee;
    else if (callee?.kind() === 'navigation_expression') {
      const suffix = callee.children().at(-1);
      nameNode = suffix?.kind() === 'navigation_suffix' ? suffix.children().find(child => child.kind() === 'simple_identifier') : null;
      receiver = callee.child(0);
    }
  } else if (language === 'php') {
    if (node.kind() === 'function_call_expression') {
      callee = field('function');
      nameNode = callee?.kind() === 'qualified_name' ? callee.children().at(-1) : callee?.kind() === 'name' ? callee : null;
    } else {
      nameNode = field('name'); receiver = field(node.kind() === 'scoped_call_expression' ? 'scope' : 'object');
    }
  } else if (language === 'ruby') {
    nameNode = field('method'); receiver = field('receiver');
  } else if (language === 'shell') {
    nameNode = field('name');
  }
  return { callee, nameNode, receiver };
}

function bindingsInTree(imports, requires, language, point) {
  const bindings = [];
  for (const node of imports) {
    const at = point(node.range().start);
    const add = (local, imported = local, extra = {}) => { if (local) bindings.push({ at, local, imported, ...extra }); };
    if (language === 'javascript') {
      if (node.children().some(child => child.kind() === 'type')) continue;
      const clause = node.children().find(child => child.kind() === 'import_clause');
      for (const child of clause?.children() || []) {
        if (child.kind() === 'identifier') add(child.text(), 'default');
        else if (child.kind() === 'namespace_import') add(child.children().find(entry => entry.kind() === 'identifier')?.text(), '*', { namespace: true });
        else if (child.kind() === 'named_imports') {
          for (const specifier of child.children().filter(entry => entry.kind() === 'import_specifier')) {
            if (specifier.children().some(entry => entry.kind() === 'type')) continue;
            const name = safeField(specifier, 'name')?.text();
            add(safeField(specifier, 'alias')?.text() || name, name);
          }
        }
      }
    } else if (language === 'python') {
      if (node.kind() === 'import_statement') {
        for (const child of node.children()) {
          if (child.kind() === 'dotted_name') add(child.text(), '*', { namespace: true });
          else if (child.kind() === 'aliased_import') add(safeField(child, 'alias')?.text(), '*', { namespace: true });
        }
      } else {
        const module = safeField(node, 'module_name');
        for (const child of node.children()) {
          if (child.id() === module?.id()) continue;
          if (child.kind() === 'wildcard_import') bindings.push({ at, local: '*', imported: '*', wildcard: true });
          else if (child.kind() === 'dotted_name') add(child.text());
          else if (child.kind() === 'aliased_import') add(safeField(child, 'alias')?.text(), safeField(child, 'name')?.text());
        }
      }
    } else if (language === 'go') {
      const target = node.text().match(/["`]([^"`]+)["`]/u)?.[1];
      const alias = safeField(node, 'name')?.text();
      if (target && alias !== '_' && alias !== '.') add(alias || target.split('/').at(-1), '*', { namespace: true });
    } else {
      // Java/Kotlin/Rust/PHP name the imported type or function last.
      const text = node.text().replace(/\s+/gu, ' ');
      const alias = text.match(/\bas\s+([A-Za-z_][\w]*)/u)?.[1];
      // A braced list runs from the first `{` to the next `}`, found by hand:
      // a regular expression rescans the rest from every `{` that never closes.
      const open = text.indexOf('{');
      const close = open < 0 ? -1 : text.indexOf('}', open);
      for (const group of close < 0 ? [text.replace(/\bas\s+[A-Za-z_]\w*/u, '')] : text.slice(open + 1, close).split(',')) {
        const name = group.trim().replace(/[;{}]/gu, '').split(/::|\\|\./u).at(-1)?.trim().split(/\s+/u).at(-1);
        if (name && name !== '*' && /^[A-Za-z_]\w*$/u.test(name)) add(alias && !group.includes('{') ? alias : name, name);
      }
    }
  }
  // JavaScript `const name = require(...)` and `const { a, b: c } = require(...)`.
  for (const node of requires) {
    if (node.parent()?.kind() !== 'variable_declarator') continue;
    const at = point(node.range().start);
    const name = safeField(node.parent(), 'name');
    if (name?.kind() === 'identifier') bindings.push({ at, local: name.text(), imported: '*', namespace: true });
    else if (name?.kind() === 'object_pattern') {
      for (const entry of name.children()) {
        if (entry.kind() === 'shorthand_property_identifier_pattern') bindings.push({ at, local: entry.text(), imported: entry.text() });
        else if (entry.kind() === 'pair_pattern') bindings.push({ at, local: safeField(entry, 'value')?.text(), imported: safeField(entry, 'key')?.text() });
      }
    }
  }
  return bindings.filter(entry => entry.local && entry.imported);
}

function callSitesInTree(root, { language, parser, lineOffset = 0, columnOffset = 0, source }) {
  const definition = CALL_SITES[language];
  const point = value => ({ line: value.line + lineOffset + 1, column: value.column + 1 + (value.line === 0 ? columnOffset : 0) });
  // One traversal finds every node of interest; the four roles use disjoint kinds.
  const roles = new Map([
    ...Object.keys(definition.functions).map(kind => [kind, 'functions']), ...definition.calls.map(kind => [kind, 'calls']),
    ...definition.containers.map(kind => [kind, 'containers']), ...(CALL_IMPORT_KINDS[language] || []).map(kind => [kind, 'imports']),
  ]);
  const found = { functions: [], calls: [], containers: [], imports: [] };
  for (const node of findKinds(root, parser, [...roles.keys()])) {
    const kind = node.kind();
    found[roles.get(kind)].push({ node, kind });
  }
  const functions = found.functions.map(({ node, kind }) => {
    const range = node.range();
    return { node, kind, startIndex: range.start.index, endIndex: range.end.index, start: point(canonicalStart(node)), end: point(range.end) };
  }).sort((left, right) => left.startIndex - right.startIndex || right.endIndex - left.endIndex);
  const containers = found.containers.map(({ node }) => {
    const range = node.range();
    return { name: callContainerName(node, language), startIndex: range.start.index, endIndex: range.end.index };
  }).sort((left, right) => left.startIndex - right.startIndex);
  // Syntax nests, so one sweep in start order finds each innermost owner.
  const innermost = (items, owners) => {
    const result = new Map(); const open = []; let next = 0;
    for (const item of [...items].sort((left, right) => left.startIndex - right.startIndex)) {
      while (next < owners.length && owners[next].startIndex <= item.startIndex) {
        while (open.length && open.at(-1).endIndex <= owners[next].startIndex) open.pop();
        open.push(owners[next++]);
      }
      while (open.length && open.at(-1).endIndex <= item.startIndex) open.pop();
      let owner = open.at(-1);
      if (owner === item) owner = open.at(-2);
      result.set(item, owner || null);
    }
    return result;
  };
  const parents = innermost(functions, functions);
  const owners = innermost(functions, containers);
  const records = functions.map((entry, index) => {
    entry.index = index;
    const base = definition.functions[entry.kind];
    const parent = parents.get(entry);
    const owner = owners.get(entry);
    // A class member is directly inside its class, not inside a local function.
    const member = owner && (!parent || owner.startIndex > parent.startIndex) ? owner : null;
    const objectOwner = language === 'javascript' ? objectOwnerName(entry.node) : null;
    // Only JavaScript names an anonymous callable after the binding that holds it.
    let name = '';
    if (language === 'javascript' || (base !== 'arrow' && base !== 'closure')) { try { name = declaredName(entry.node); } catch { name = ''; } }
    const container = objectOwner || member?.name || owner?.name || (entry.kind === 'method_declaration' && language === 'go' ? containerName(entry.node, language) : null);
    let kind = base;
    if (base === 'function' || base === 'method') kind = (member || objectOwner) && CONSTRUCTOR_NAMES.has(name) ? 'constructor' : base === 'method' || member ? 'method' : 'function';
    const record = { name, kind, start: entry.start, end: entry.end, parent: parent ? parent.index : -1 };
    if (container) record.container = container;
    if (language === 'javascript' && entry.node.parent()?.kind() === 'export_statement' && entry.node.parent().children().some(child => child.kind() === 'default')) record.default = true;
    return record;
  });
  const requires = [];
  const calls = found.calls.map(({ node }) => {
    const range = node.range();
    const { callee, nameNode, receiver } = calleeParts(node, language);
    const nameRange = (nameNode || callee || node).range();
    const receiverRange = receiver?.range();
    const calleeStart = (receiverRange || (callee || nameNode || node).range()).start.index;
    const name = nameNode ? nameNode.text() : null;
    const record = { name, callee: source.slice(calleeStart, Math.max(calleeStart, nameRange.end.index)).replace(/\s+/gu, ' ').slice(0, 120), at: point((nameNode ? nameRange : range).start), start: point(range.start), end: point(range.end), startIndex: range.start.index };
    if (receiver) {
      record.receiver = source.slice(receiverRange.start.index, receiverRange.end.index).replace(/\s+/gu, ' ').slice(0, 120);
      const kind = receiver.kind();
      if (LITERAL_RECEIVER.test(kind) && !PROJECT_LITERAL.has(kind)) record.literal = true;
    } else if (language === 'javascript' && name === 'require' && nameNode === callee) requires.push(node);
    return record;
  });
  const callers = innermost(calls, functions);
  for (const call of calls) { call.from = callers.get(call)?.index ?? -1; delete call.startIndex; }
  return { functions: records, calls, bindings: bindingsInTree(found.imports.map(({ node }) => node), requires, language, point) };
}

// Identical content parsed by a different grammar, or admitted only by its
// shebang, is a different extraction.
function extractionVariant(filePath, indexer) {
  if (indexer === 'javascript') return filePath.endsWith('.vue') ? 'vue' : javascriptParser(filePath);
  if (indexer === 'cpp') return cFamilyParser(filePath);
  return hasSupportedExtension(filePath, DEFINITIONS[indexer]) ? indexer : `${indexer}+shebang`;
}

function moduleEnd(source) {
  const lines = source.split('\n');
  return { line: lines.length, column: lines.at(-1).length + 1 };
}

function hasSupportedExtension(filePath, definition) {
  const normalized = filePath.toLowerCase();
  return definition.extensions.some((extension) => normalized.endsWith(extension));
}

function isCandidate(file, definition) {
  // Only package discovery can supply a finite, declared public entry. Normal
  // project indexing retains its original generated/dependency exclusions.
  if (!file.publicEntry && file.path.split('/').some((segment) => EXCLUDED_DIRECTORIES.has(segment))) return false;
  return hasSupportedExtension(file.path, definition)
    || (definition.shebang && file.mode === 0o100755 && path.posix.extname(file.path) === '');
}

// An extensionless executable is a candidate only by its shebang, read from
// the file's head, so its first line decides before any parser is prepared
// for it and again in the worker. A failed read counts as a match: the worker
// reports it.
const SHEBANG_HEAD_BYTES = 1024;
const headHasShebang = (definition, head) => Boolean(definition.shebang?.test(head.subarray(0, SHEBANG_HEAD_BYTES).toString('latin1')));
async function shebangMatches(projectRoot, file, definition) {
  if (hasSupportedExtension(file.path, definition)) return true;
  let handle;
  try {
    handle = await open(path.join(projectRoot, file.path), 'r');
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(SHEBANG_HEAD_BYTES), 0, SHEBANG_HEAD_BYTES, 0);
    return headHasShebang(definition, buffer.subarray(0, bytesRead));
  } catch {
    return true;
  } finally {
    await handle?.close();
  }
}

function fileRole(filePath) {
  return /(?:^|\/)(?:__tests__|tests?|spec)(?:\/|$)|\.(?:spec|test)\.[^.]+$|(?:Test|Spec)\.[^.]+$/u.test(filePath)
    ? 'test'
    : 'source';
}

function syntaxDiagnostics(nodes, filePath, lineOffset) {
  return nodes.get('ERROR').slice(0, 20).map((node) => ({
    code: 'CODE_INDEX_PARSE_RECOVERED',
    message: 'The parser recovered from invalid or unsupported syntax.',
    path: filePath,
    line: node.range().start.line + lineOffset + 1,
  }));
}

function createIndexer(id) {
  const definition = DEFINITIONS[id];
  return {
    id,
    async extract({ files, projectRoot, parse, parserErrors = {}, callSites = new Set() }) {
      const indexedFiles = [];
      const diagnostics = [];
      let parsed = 0;
      for (const file of files.filter((candidate) => isCandidate(candidate, definition))) {
        // A syntax tree lives in native memory, which V8 cannot see, until every
        // node object that refers to it is collected. The worker exposes gc so
        // that memory stays bounded by recently parsed source.
        if (globalThis.gc && parsed > COLLECT_AFTER_CHARACTERS) { globalThis.gc(); parsed = 0; }
        let bytes;
        try {
          bytes = await readFile(path.join(projectRoot, file.path));
        } catch (error) {
          diagnostics.push({
            code: 'CODE_INDEX_FILE_READ_FAILED',
            message: error.message,
            path: file.path,
          });
          continue;
        }
        if (sha256(bytes) !== file.hash) {
          diagnostics.push({ code: 'CODE_INDEX_SOURCE_CHANGED', path: file.path, message: 'The source changed during indexing. Refresh analysis against a stable source snapshot.' });
          continue;
        }
        if (!hasSupportedExtension(file.path, definition) && !headHasShebang(definition, bytes)) continue;
        if (bytes.length > MAX_SOURCE_BYTES) {
          diagnostics.push({
            code: 'CODE_INDEX_FILE_TOO_LARGE',
            message: `Skipped a source file larger than ${MAX_SOURCE_BYTES} bytes.`,
            path: file.path,
          });
          continue;
        }
        let source;
        try {
          source = UTF8.decode(bytes);
        } catch {
          diagnostics.push({ code: 'CODE_INDEX_SOURCE_NOT_UTF8', path: file.path, message: 'Skipped a source file that is not valid UTF-8.' });
          continue;
        }
        const functions = [];
        const symbols = [];
        const dependencies = [];
        const sites = callSites.has(file.path) ? { functions: [], calls: [], bindings: [], moduleEnd: moduleEnd(source) } : null;
        // Call sites are cached by content, so a file with a unit that did not
        // parse (no parser, or a failed parse) returns none and is tried again.
        let parsedAll = true;
        for (const unit of scriptUnits(source, file.path, definition)) {
          try {
            if (parserErrors[unit.parser]) {
              diagnostics.push({ ...parserErrors[unit.parser], path: file.path });
              parsedAll = false;
              continue;
            }
            const parsed = await parse(unit.parser, unit.source);
            const root = parsed.root();
            const pythonExports = id === 'python' ? pythonExportedNames(root) : null;
            if (pythonExports?.partial) diagnostics.push({ code: 'CODE_INDEX_PYTHON_EXPORTS_PARTIAL', path: file.path, message: 'Python __all__ is dynamic or conditional. Public naming is shown; runtime exports remain unresolved.' });
            // One traversal finds every node the readers below use, by kind in document order.
            const nodes = new Map([...definition.kinds, ...DECLARATION_KINDS[id], ...DEPENDENCY_KINDS[id], 'ERROR'].map(kind => [kind, []]));
            for (const node of findKinds(root, unit.parser, [...nodes.keys()], id === 'javascript' ? DEPENDENCY_CALLS : {})) nodes.get(node.kind()).push(node);
            functions.push(...functionsInTree(nodes, definition, {
              language: id,
              lineOffset: unit.lineOffset,
              columnOffset: unit.columnOffset,
              source: unit.source,
              pythonExports,
            }));
            symbols.push(...declarationsInTree(nodes, id, unit.source, unit.lineOffset, unit.columnOffset, pythonExports));
            dependencies.push(...dependencyReferences(nodes, id, unit.source, unit.lineOffset, unit.columnOffset));
            diagnostics.push(...syntaxDiagnostics(nodes, file.path, unit.lineOffset));
            if (sites) {
              // Several Vue script blocks share one file-level function list.
              const unitSites = callSitesInTree(root, { language: id, parser: unit.parser, lineOffset: unit.lineOffset, columnOffset: unit.columnOffset, source: unit.source });
              const offset = sites.functions.length;
              sites.functions.push(...unitSites.functions.map(entry => ({ ...entry, parent: entry.parent < 0 ? -1 : entry.parent + offset })));
              sites.calls.push(...unitSites.calls.map(entry => ({ ...entry, from: entry.from < 0 ? -1 : entry.from + offset })));
              sites.bindings.push(...unitSites.bindings);
            }
          } catch (error) {
            if (error.code === 'PROCESS_ABORTED') throw error;
            parsedAll = false;
            diagnostics.push({
              code: error.code?.startsWith('PARSER_') ? error.code : 'CODE_INDEX_PARSE_FAILED',
              message: error.message,
              path: file.path,
            });
          } finally {
            lineages.clear();
          }
        }
        // Vue SFCs expose a component as their default public interface even
        // when <script setup> has no explicit JavaScript export declaration.
        if (id === 'javascript' && file.path.endsWith('.vue') && source.length) {
          const lines = source.split('\n');
          symbols.push({ name: 'Component', qualifiedName: 'default component', exportName: 'default', kind: 'component', visibility: 'public', container: null, line: 1, column: 1, start: { line: 1, column: 1 }, end: { line: lines.length, column: lines.at(-1).length + 1 } });
        }
        parsed += source.length;
        indexedFiles.push({
          path: file.path,
          language: id,
          role: fileRole(file.path),
          mode: file.mode,
          bytes: Buffer.byteLength(source),
          lines: source.length === 0 ? 0 : source.split('\n').length - (source.endsWith('\n') ? 1 : 0),
          hash: file.hash,
          functions,
          symbols,
          dependencies,
          ...(sites && parsedAll ? { callSites: sites } : {}),
        });
      }
      return { files: indexedFiles, diagnostics };
    },
  };
}

/** The files each selected indexer parses, with the grammar variant that keys their cached extractions. */
export function extractionCandidates(indexers, files) {
  return indexers.filter(id => Object.hasOwn(DEFINITIONS, id)).flatMap(id => files.filter(file => isCandidate(file, DEFINITIONS[id]))
    .map(file => ({ path: file.path, language: id, variant: extractionVariant(file.path, id), hash: file.hash, mode: file.mode })));
}

// A cached extraction is reused only by the same extractor code, grammars and
// runtime, so changing any of them extracts every file again.
let identity = null;
export function extractorIdentity() {
  identity ??= Promise.all(['ast-grep.js', 'parsers.js', 'worker.js'].map(name => readFile(new URL(`./${name}`, import.meta.url))))
    .then(sources => {
      const hash = createHash('sha256').update(`${createRequire(import.meta.url)('@ast-grep/napi/package.json').version}\n${process.version}\n`);
      for (const source of sources) hash.update(source);
      return hash.digest('hex').slice(0, 16);
    });
  return identity;
}

export const astGrepCodeIndexers = new Map(
  Object.keys(DEFINITIONS).map((id) => [id, createIndexer(id)]),
);

// Only outcomes that follow from the content alone are cached. A failed read,
// an unavailable parser or a failed parse is tried again by the next run.
const CONTENT_DIAGNOSTICS = new Set(['CODE_INDEX_PARSE_RECOVERED', 'CODE_INDEX_PYTHON_EXPORTS_PARTIAL', 'CODE_INDEX_FILE_TOO_LARGE', 'CODE_INDEX_SOURCE_NOT_UTF8']);

// Each worker parses a bounded batch, so its time, memory and output stay
// bounded whatever the project's size; its output limit leaves room for call
// sites, which are larger than the source they describe.
const WORKER_BATCH = Object.freeze({ files: 2000, bytes: 16 * 1024 * 1024, outputBytes: 512 * 1024 * 1024, timeoutMs: 180_000 });

// Consecutive files up to the batch's file count and source bytes; a file
// larger than the byte budget is a batch of its own.
async function workerBatches(projectRoot, files, limits) {
  const sizes = [];
  for (let index = 0; index < files.length; index += 64) {
    sizes.push(...await Promise.all(files.slice(index, index + 64).map(file => stat(path.join(projectRoot, file.path)).then(info => info.size, () => 0))));
  }
  const batches = [];
  let current = []; let bytes = 0;
  files.forEach((file, index) => {
    if (current.length && (current.length >= limits.files || bytes + sizes[index] > limits.bytes)) { batches.push(current); current = []; bytes = 0; }
    current.push(file); bytes += sizes[index];
  });
  if (current.length) batches.push(current);
  return batches;
}

// ast-grep permits one registration per process. A finite indexing child loads
// this request's languages once and releases every native parser when it exits.
// With a cache root, it parses only files whose extraction is not cached; the
// result is the same as extracting every file.
export async function extractCodeIndexes({ indexers, files, projectRoot, signal, callSites = [], cacheRoot = null, batch = {} }) {
  const limits = { ...WORKER_BATCH, ...batch };
  const selected = indexers.filter(id => astGrepCodeIndexers.has(id));
  const diagnostics = indexers.filter(id => !astGrepCodeIndexers.has(id)).map(id => ({
    code: 'CODE_INDEXER_UNAVAILABLE', message: `No installed code indexer exists for ${id}.`,
  }));
  const version = cacheRoot ? await extractorIdentity() : null;
  const candidates = new Map(selected.map(id => [id, extractionCandidates([id], files)
    .map(entry => ({ ...entry, location: cacheRoot ? extractionCachePath(cacheRoot, { version, ...entry }) : null }))]));
  const cacheLocations = [...candidates.values()].flat().map(entry => entry.location).filter(Boolean);
  if ([...candidates.values()].every(entries => entries.length === 0)) return { contributions: [], diagnostics, cacheLocations };
  const cached = new Map();
  for (const [id, entries] of candidates) cached.set(id, cacheRoot ? await loadExtractions(cacheRoot, entries) : { values: new Map(), misses: entries });
  const wanted = new Set([...[...cached.values()].flatMap(value => value.misses.map(entry => entry.path)), ...callSites]);
  let extracted = [];
  const failed = new Set();
  if (wanted.size) {
    const sent = files.filter(file => wanted.has(file.path));
    const languages = [];
    for (const id of selected) {
      const definition = DEFINITIONS[id];
      for (const file of sent.filter(candidate => isCandidate(candidate, definition))) {
        if (!await shebangMatches(projectRoot, file, definition)) continue;
        languages.push(typeof definition.parser === 'function' ? definition.parser(file.path) : definition.parser);
      }
    }
    const { registrations, errors } = await prepareCodeParsers(languages);
    extracted = selected.map(() => ({ files: [], diagnostics: [] }));
    // A failed batch loses only its own files: cached results and the other
    // batches stay, and nothing of it is cached, so the next run tries it again.
    for (const chunk of await workerBatches(projectRoot, sent, limits)) {
      const paths = new Set(chunk.map(file => file.path));
      try {
        const result = await runProcess(process.execPath, ['--expose-gc', fileURLToPath(new URL('./worker.js', import.meta.url))], {
          input: JSON.stringify({ indexers: selected, files: chunk, projectRoot, registrations, errors, callSites: callSites.filter(file => paths.has(file)) }),
          signal: signal || parserAbortSignal(), timeoutMs: limits.timeoutMs, maxBytes: limits.outputBytes, code: 'CODE_INDEXER_FAILED',
        });
        JSON.parse(result.stdout.toString('utf8')).forEach((value, index) => {
          extracted[index].files.push(...value.files);
          extracted[index].diagnostics.push(...value.diagnostics);
        });
      } catch (error) {
        if (error.code === 'PROCESS_ABORTED') throw error;
        for (const file of chunk) failed.add(file.path);
        const failure = asDiagnostic(error);
        diagnostics.push({ ...failure, code: 'CODE_INDEXER_FAILED', path: chunk[0].path,
          message: `${failure.message} ${chunk.length === 1 ? 'This file was' : `These ${chunk.length} files, from ${chunk[0].path}, were`} not indexed.` });
      }
    }
  }
  // Reassemble each indexer's files and per-file diagnostics in candidate order.
  const stored = [];
  const contributions = selected.map((id, index) => {
    const { values, misses } = cached.get(id);
    const missed = new Set(misses.map(entry => entry.path));
    const records = new Map((extracted[index]?.files || []).map(file => [file.path, file]));
    const found = new Map();
    for (const diagnostic of extracted[index]?.diagnostics || []) {
      if (!found.has(diagnostic.path)) found.set(diagnostic.path, []);
      found.get(diagnostic.path).push(diagnostic);
    }
    const contribution = { files: [], diagnostics: [], extractor: id };
    for (const entry of candidates.get(id)) {
      let record = records.get(entry.path);
      let fileDiagnostics = found.get(entry.path) || [];
      if (!wanted.has(entry.path)) {
        const value = values.get(entry.path);
        const { bytes, lines, functions, symbols, dependencies } = value.record || {};
        record = value.record && { path: entry.path, language: id, role: fileRole(entry.path), mode: entry.mode, bytes, lines, hash: entry.hash, functions, symbols, dependencies };
        fileDiagnostics = value.diagnostics.map(diagnostic => ({ ...diagnostic, path: entry.path }));
      } else if (cacheRoot && missed.has(entry.path) && !failed.has(entry.path) && fileDiagnostics.every(diagnostic => CONTENT_DIAGNOSTICS.has(diagnostic.code))) {
        const value = record ? { bytes: record.bytes, lines: record.lines, functions: record.functions, symbols: record.symbols, dependencies: record.dependencies } : null;
        // Diagnostics keep their member order; the path is the reader's own.
        stored.push({ location: entry.location, value: { record: value, diagnostics: fileDiagnostics.map(diagnostic => ({ ...diagnostic, path: '' })) } });
      }
      if (record) contribution.files.push(record);
      contribution.diagnostics.push(...fileDiagnostics);
    }
    return contribution;
  });
  await storeExtractions(cacheRoot, stored);
  return { contributions, diagnostics: [...diagnostics, ...contributions.flatMap(value =>
    value.diagnostics.map(diagnostic => ({ ...diagnostic, extractor: value.extractor }))) ], cacheLocations };
}
