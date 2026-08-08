import { diagnostic } from './errors.js';
import { normalizeSource } from './utils.js';

function scanLines(source) {
  const lines = source.split('\n');
  const headings = [];
  const fenced = new Array(lines.length).fill(false);
  let fence = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (fence) {
      fenced[index] = true;
      const close = line.match(/^ {0,3}(`+|~+)[ \t]*$/);
      if (close && close[1][0] === fence.marker && close[1].length >= fence.length) fence = null;
      continue;
    }
    const opening = line.match(/^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/);
    if (opening && (opening[1][0] !== '`' || !opening[2].includes('`'))) {
      fence = { marker: opening[1][0], length: opening[1].length };
      fenced[index] = true;
      continue;
    }
    const heading = line.match(/^ {0,3}(#{1,6})(?:[ \t]+(.*?)[ \t]*|[ \t]*)$/);
    if (heading) {
      let text = heading[2] || '';
      text = text.replace(/[ \t]+#+[ \t]*$/, '').trim();
      headings.push({ level: heading[1].length, text, index, line: index + 1 });
    }
  }
  return { lines, headings, fenced };
}

function sectionEnd(headings, heading, sourceLength, maximumLevel = heading.level) {
  const next = headings.find((candidate) => (
    candidate.index > heading.index && candidate.level <= maximumLevel
  ));
  return next ? next.index : sourceLength;
}

function sectionText(lines, heading, end) {
  return lines.slice(heading.index + 1, end).join('\n').trim();
}

function pushDiagnostic(diagnostics, value) {
  Object.defineProperty(value, '_order', { value: diagnostics.length, enumerable: false });
  diagnostics.push(value);
}

function parseUses(lines, headings, usesHeading, diagnostics) {
  if (!usesHeading) return [];
  const end = sectionEnd(headings, usesHeading, lines.length, 2);
  const meaningful = lines
    .slice(usesHeading.index + 1, end)
    .map((line, offset) => ({ text: line.trim(), line: usesHeading.index + offset + 2 }))
    .filter((entry) => entry.text !== '');
  if (meaningful.length === 1 && meaningful[0].text === '- Nothing outside this file.') return [];
  if (meaningful.length === 0) {
    pushDiagnostic(diagnostics, diagnostic(
      'INVALID_PROGRAM_USE',
      'Uses must contain links or the sole sentence - Nothing outside this file.',
      usesHeading.line,
    ));
    return [];
  }
  const uses = [];
  const exactProviders = new Map();
  const visibleProviders = new Map();
  for (const entry of meaningful) {
    const match = entry.text.match(/^- \[`([^`\n]+)`\]\(([^()\s]+)\)$/);
    if (!match) {
      pushDiagnostic(diagnostics, diagnostic(
        'INVALID_PROGRAM_USE',
        'Uses entries must be complete unique Markdown links with a backticked visible symbol and no trailing text.',
        entry.line,
        { observed: entry.text },
      ));
      continue;
    }
    const [, symbol, provider] = match;
    let validProvider = true;
    if (provider.startsWith('@/')) {
      const providerMatch = provider.match(/^@\/([^#]+\.md)#([^#/\s]+)$/);
      const file = providerMatch?.[1];
      if (
        !providerMatch
        || file.includes('\\')
        || file.split('/').some((part) => part === '..' || part === '.' || part === '')
      ) validProvider = false;
    } else if (provider.startsWith('asset:')) {
      const identity = provider.slice('asset:'.length);
      if (
        !identity
        || identity.startsWith('/')
        || identity.includes('\\')
        || identity.split('/').some((part) => part === '..' || part === '.' || part === '')
        || provider.includes('#')
      ) validProvider = false;
    } else if (provider.startsWith('package:') || provider.startsWith('platform:')) {
      if (!/^[^#]+#[^#\s]+$/.test(provider)) validProvider = false;
    } else validProvider = false;
    if (!validProvider) {
      pushDiagnostic(diagnostics, diagnostic(
        'INVALID_PROGRAM_USE_PROVIDER',
        `Use ${symbol} has an invalid provider identity: ${provider}`,
        entry.line,
        { symbol, provider },
      ));
    }
    if (provider === '@/types.md' || provider.startsWith('@/types.md#')) {
      pushDiagnostic(diagnostics, diagnostic(
        'TYPE_IN_USES',
        `Type ${symbol} must be referenced as [${symbol}], not listed in Uses.`,
        entry.line,
        { symbol, provider },
      ));
    }
    const exactKey = `${symbol}\0${provider}`;
    if (exactProviders.has(exactKey)) {
      pushDiagnostic(diagnostics, diagnostic(
        'DUPLICATE_PROGRAM_USE',
        `Use ${symbol} links to ${provider} more than once.`,
        entry.line,
        { symbol, provider, firstLine: exactProviders.get(exactKey) },
      ));
    } else exactProviders.set(exactKey, entry.line);
    if (visibleProviders.has(symbol) && visibleProviders.get(symbol).provider !== provider) {
      pushDiagnostic(diagnostics, diagnostic(
        'AMBIGUOUS_PROGRAM_USE',
        `Visible Used symbol ${symbol} resolves to more than one provider.`,
        entry.line,
        {
          symbol,
          providers: [visibleProviders.get(symbol).provider, provider],
          firstLine: visibleProviders.get(symbol).line,
        },
      ));
    } else if (!visibleProviders.has(symbol)) visibleProviders.set(symbol, { provider, line: entry.line });
    const use = {
      symbol,
      provider,
      source: { line: entry.line },
    };
    uses.push(use);
  }
  return uses;
}

function operationParts(lines, headings, operationHeading, end, diagnostics) {
  const levelFour = headings.filter((heading) => (
    heading.index > operationHeading.index && heading.index < end && heading.level === 4
  ));
  const expected = ['Parameters', 'What it does', 'Returns'];
  const counts = Object.fromEntries(expected.map((name) => [
    name,
    levelFour.filter((heading) => heading.text === name).length,
  ]));
  const countCodes = {
    Parameters: 'INVALID_PARAMETERS_COUNT',
    'What it does': 'INVALID_WHAT_IT_DOES_COUNT',
    Returns: 'INVALID_RETURNS_COUNT',
  };
  for (const name of expected) {
    if (counts[name] !== 1) {
      pushDiagnostic(diagnostics, diagnostic(
        countCodes[name],
        `${operationHeading.text} requires exactly one ${name} section; observed ${counts[name]}.`,
        operationHeading.line,
        { symbol: operationHeading.text, section: name, required: 1, observed: counts[name] },
      ));
    }
  }
  for (const heading of levelFour.filter((candidate) => !expected.includes(candidate.text))) {
    pushDiagnostic(diagnostics, diagnostic(
      'UNEXPECTED_OPERATION_SECTION',
      `${operationHeading.text} has unexpected operation section ${heading.text}.`,
      heading.line,
      { symbol: operationHeading.text, section: heading.text },
    ));
  }
  const observedExpected = levelFour
    .filter((heading) => expected.includes(heading.text))
    .filter((heading, index, all) => all.findIndex((item) => item.text === heading.text) === index)
    .map((heading) => heading.text);
  const firstExpected = expected.filter((name) => counts[name] > 0);
  if (
    observedExpected.length !== firstExpected.length
    || observedExpected.some((name, index) => name !== firstExpected[index])
  ) {
    pushDiagnostic(diagnostics, diagnostic(
      'INVALID_OPERATION_SECTION_ORDER',
      `${operationHeading.text} operation sections are not in Parameters, What it does, Returns order.`,
      operationHeading.line,
      { symbol: operationHeading.text, required: expected, observed: observedExpected },
    ));
  }
  const result = { parameters: [], parametersSource: '', behavior: '', returns: '' };
  for (const name of expected) {
    const matching = levelFour.filter((heading) => heading.text === name);
    if (matching.length !== 1) continue;
    const heading = matching[0];
    const headingEnd = sectionEnd(headings.filter((candidate) => candidate.index < end), heading, end, 4);
    const text = sectionText(lines, heading, Math.min(headingEnd, end));
    if (name === 'Parameters') {
      result.parametersSource = text;
      result.parameters = parseParameters(text, heading.line + 1, operationHeading.text, diagnostics);
    } else if (name === 'What it does') result.behavior = text;
    else result.returns = text;
  }
  return result;
}

function parseParameters(text, firstLine, symbol, diagnostics) {
  if (text.trim() === 'No parameters.') return [];
  const lines = text.split('\n');
  const parameters = [];
  let current = null;
  let currentField = null;
  let valid = true;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim()) continue;
    const top = line.match(/^\s{0,1}[*-]\s+(.+)$/);
    const nested = line.match(/^\s{2,}[*-]\s+(.+)$/);
    if (top) {
      const description = top[1].trim();
      const nameMatch = description.match(/^`([^`]+)`(?::|\s|$)/);
      const object = /\bobject containing\b/i.test(description);
      if (!nameMatch && !object) {
        valid = false;
        pushDiagnostic(diagnostics, diagnostic(
          'INVALID_PARAMETER',
          `${symbol} has a positional parameter without a backticked name or object-containing form.`,
          firstLine + index,
          { symbol, observed: description },
        ));
      }
      current = { description, name: nameMatch?.[1] || null, fields: [] };
      currentField = null;
      parameters.push(current);
    } else if (nested) {
      if (!current || !/\bobject containing\b/i.test(current.description)) {
        valid = false;
        pushDiagnostic(diagnostics, diagnostic(
          'INVALID_PARAMETERS',
          `${symbol} has a nested parameter bullet outside an object-containing argument.`,
          firstLine + index,
          { symbol, observed: line.trim() },
        ));
      } else {
        const description = nested[1].trim();
        const field = description.match(/^`([^`]+)`(?::|\s|$)/);
        if (!field) {
          valid = false;
          pushDiagnostic(diagnostics, diagnostic(
            'INVALID_PARAMETER_FIELD',
            `${symbol} has an object field without a backticked name.`,
            firstLine + index,
            { symbol, observed: description },
          ));
        } else {
          currentField = { description, name: field[1] };
          current.fields.push(currentField);
        }
      }
    } else if (current) {
      const continuation = line.trim();
      if (currentField && /^\s{2,}/.test(line)) {
        currentField.description += `\n${continuation}`;
      } else current.description += `\n${continuation}`;
    } else {
      valid = false;
      pushDiagnostic(diagnostics, diagnostic(
        'INVALID_PARAMETERS',
        `${symbol} Parameters must contain one bullet per argument and nested bullets only for object fields.`,
        firstLine + index,
        { symbol, observed: line.trim() },
      ));
    }
  }
  if (parameters.length === 0 && !valid) return [];
  if (parameters.length === 0) {
    pushDiagnostic(diagnostics, diagnostic(
      'INVALID_PARAMETERS',
      `${symbol} Parameters must be No parameters. or contain argument bullets.`,
      firstLine,
      { symbol },
    ));
  }
  return parameters;
}

function maskExcludedLine(line, inlineState = { run: 0 }) {
  const chars = line.split('');
  const masked = line.split('');
  const blank = (from, to) => {
    for (let index = from; index < to; index += 1) masked[index] = ' ';
  };
  let initialIndex = 0;
  if (inlineState.run) {
    let cursor = 0;
    let found = -1;
    while (cursor < chars.length) {
      if (chars[cursor] !== '`') {
        cursor += 1;
        continue;
      }
      let closeRun = 1;
      while (chars[cursor + closeRun] === '`') closeRun += 1;
      if (closeRun === inlineState.run) {
        found = cursor + closeRun;
        break;
      }
      cursor += closeRun;
    }
    if (found === -1) {
      blank(0, chars.length);
      return masked.join('');
    }
    blank(0, found);
    initialIndex = found;
    inlineState.run = 0;
  }
  for (let index = initialIndex; index < chars.length;) {
    if (chars[index] === '`') {
      let run = 1;
      while (chars[index + run] === '`') run += 1;
      let cursor = index + run;
      let found = -1;
      while (cursor < chars.length) {
        if (chars[cursor] === '`') {
          let closeRun = 1;
          while (chars[cursor + closeRun] === '`') closeRun += 1;
          if (closeRun === run) {
            found = cursor + closeRun;
            break;
          }
          cursor += closeRun;
        } else cursor += 1;
      }
      if (found !== -1) {
        blank(index, found);
        index = found;
        continue;
      }
      blank(index, chars.length);
      inlineState.run = run;
      break;
    }
    if (chars[index] === '[') {
      const close = line.indexOf(']', index + 1);
      if (close !== -1 && line[close + 1] === '(') {
        let cursor = close + 2;
        let depth = 1;
        while (cursor < chars.length && depth > 0) {
          if (chars[cursor] === '(') depth += 1;
          else if (chars[cursor] === ')') depth -= 1;
          cursor += 1;
        }
        if (depth === 0) {
          blank(index, cursor);
          index = cursor;
          continue;
        }
      }
      if (close !== -1 && line[close + 1] === '[') {
        const referenceClose = line.indexOf(']', close + 2);
        if (referenceClose !== -1) {
          blank(index, referenceClose + 1);
          index = referenceClose + 1;
          continue;
        }
      }
    }
    index += 1;
  }
  return masked.join('');
}

function typeReferencesInRange(lines, fenced, start, end) {
  const references = [];
  const seen = new Set();
  const inlineState = { run: 0 };
  for (let index = 0; index < end; index += 1) {
    if (fenced[index]) {
      inlineState.run = 0;
      continue;
    }
    const visible = maskExcludedLine(lines[index], inlineState);
    if (index < start) continue;
    const pattern = /(?<!\\)\[([^\]\n]*)\](?!\()/g;
    let match;
    while ((match = pattern.exec(visible))) {
      const name = match[1].trim();
      if (!name || name.includes('`')) continue;
      if (!seen.has(name)) {
        seen.add(name);
        references.push({ name, source: { line: index + 1 } });
      }
    }
  }
  return references;
}

function typeReferenceNamesInRange(lines, fenced, start, end) {
  return typeReferencesInRange(lines, fenced, start, end)
    .map((reference) => reference.name);
}

const PUBLIC_BOUNDARY_KINDS = new Set([
  'command',
  'component',
  'document',
  'library',
  'plugin',
  'service',
]);

function inferredBoundaryKind(programPath) {
  if (programPath === 'genesis/types.md') return 'types';
  if (programPath.endsWith('.vue.md')) return 'component';
  if (programPath.endsWith('.html.md')) return 'document';
  if (
    programPath.startsWith('genesis/bin/')
    && /\.(?:m?js|py)\.md$/u.test(programPath)
  ) return 'command';
  if (/\.(?:m?js|py|vue|html)\.md$/u.test(programPath)) return 'library';
  return null;
}

function parseBoundary(lines, headings, programPath, diagnostics) {
  const matching = headings.filter((heading) => (
    heading.level === 2 && heading.text === 'Boundary'
  ));
  if (matching.length > 1) {
    pushDiagnostic(diagnostics, diagnostic(
      'INVALID_BOUNDARY_COUNT',
      `Program permits at most one Boundary section; observed ${matching.length}.`,
      matching[1].line,
      { requiredMaximum: 1, observed: matching.length },
    ));
  }
  let explicit = null;
  let externalConsumers = null;
  if (matching.length === 1) {
    const end = sectionEnd(headings, matching[0], lines.length, 2);
    const meaningful = lines
      .slice(matching[0].index + 1, end)
      .map((line, offset) => ({
        text: line.trim(),
        line: matching[0].index + offset + 2,
      }))
      .filter((entry) => entry.text !== '');
    const source = meaningful.map((entry) => entry.text).join('\n');
    const parsed = meaningful[0]?.text.match(/^`([a-z][a-z-]*)`$/u);
    if (!parsed || !PUBLIC_BOUNDARY_KINDS.has(parsed[1])) {
      pushDiagnostic(diagnostics, diagnostic(
        'INVALID_BOUNDARY_KIND',
        'Boundary must begin with exactly one supported technology-independent kind.',
        matching[0].line,
        {
          observed: source,
          supported: [...PUBLIC_BOUNDARY_KINDS].sort(),
        },
      ));
    } else {
      explicit = parsed[1];
    }
    const declarations = meaningful.slice(1);
    if (declarations.length > 0) {
      const candidate = declarations.length === 1
        ? declarations[0].text.match(/^External consumers: (.+\.)$/u)
        : null;
      const declaration = candidate && !['`', '[', ']'].some(
        (character) => candidate[1].includes(character),
      ) ? candidate : null;
      if (!declaration || explicit !== 'library') {
        pushDiagnostic(diagnostics, diagnostic(
          'INVALID_EXTERNAL_CONSUMERS',
          'Only a library Boundary may contain exactly one external-consumer declaration in the form External consumers: <one plain-text sentence>.',
          declarations[0]?.line || matching[0].line,
          {
            boundary: explicit,
            observed: declarations.map((entry) => entry.text),
          },
        ));
      } else {
        externalConsumers = declaration[1];
      }
    }
  }
  const inferred = inferredBoundaryKind(programPath);
  if (
    explicit
    && inferred
    && ['command', 'component', 'document'].includes(inferred)
    && explicit !== inferred
  ) {
    pushDiagnostic(diagnostics, diagnostic(
      'PROGRAM_BOUNDARY_TARGET_CONFLICT',
      `Boundary ${explicit} conflicts with target-bound shorthand ${inferred}.`,
      matching[0].line,
      { boundary: explicit, targetBoundary: inferred },
    ));
  }
  if (!explicit && !inferred) {
    pushDiagnostic(diagnostics, diagnostic(
      'PROGRAM_BOUNDARY_REQUIRED',
      'A neutral Program module requires an explicit Boundary section.',
      headings.find((heading) => heading.level === 1)?.line || 1,
      { programPath },
    ));
  }
  return {
    boundaryHeading: matching[0] || null,
    boundaryKind: explicit || inferred || 'library',
    externalConsumers,
  };
}

function classification(programPath, symbol, boundaryKind) {
  if (programPath === 'genesis/types.md') return 'type';
  if (boundaryKind === 'component') return 'component';
  if (boundaryKind === 'document') return 'document';
  if (boundaryKind === 'command') return 'command';
  if (symbol.endsWith('()')) return 'function';
  if (
    !/\.(?:m?js|py|vue|html)\.md$/.test(programPath)
    && programPath.split('/').length === 2
  ) return 'library';
  return 'value';
}

function parseProvides(
  lines,
  headings,
  fenced,
  providesHeading,
  programPath,
  boundaryKind,
  diagnostics,
) {
  if (!providesHeading) return [];
  const providesEnd = sectionEnd(headings, providesHeading, lines.length, 2);
  const provides = [];
  const identities = new Map();
  const addProvide = (provide) => {
    const key = provide.owner
      ? `${provide.owner}\0${provide.memberKind || ''}\0${provide.name}`
      : `\0${provide.name}`;
    if (!provide.name.trim() || identities.has(key)) {
      pushDiagnostic(diagnostics, diagnostic(
        provide.name.trim() ? 'DUPLICATE_PROGRAM_PROVIDE' : 'EMPTY_PROGRAM_PROVIDE',
        provide.name.trim()
          ? `Provided identity ${provide.name} occurs more than once.`
          : 'A provided identity cannot be empty.',
        provide.source.line,
        { name: provide.name, owner: provide.owner || undefined, firstLine: identities.get(key) },
      ));
    } else identities.set(key, provide.source.line);
    provides.push(provide);
  };

  const classDeclarations = [];
  for (let index = providesHeading.index + 1; index < providesEnd; index += 1) {
    if (fenced[index]) continue;
    const match = lines[index].trim().match(/^- The exported class \[`([^`\n]+)`\]\(#([^)]+)\)\.$/);
    if (match) classDeclarations.push({ name: match[1], anchor: match[2], line: index + 1 });
  }
  for (const declaration of classDeclarations) {
    const expectedAnchor = declaration.name
      .normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (declaration.anchor !== `class-${expectedAnchor}`) {
      pushDiagnostic(diagnostics, diagnostic(
        'INVALID_CLASS_DECLARATION',
        `Exported class ${declaration.name} must link to #class-${expectedAnchor}.`,
        declaration.line,
        { name: declaration.name, requiredAnchor: `class-${expectedAnchor}`, observedAnchor: declaration.anchor },
      ));
    }
    const matchingSections = headings.filter((heading) => (
      heading.level === 2 && heading.text === `Class \`${declaration.name}\``
    ));
    if (matchingSections.length !== 1) {
      pushDiagnostic(diagnostics, diagnostic(
        'INVALID_CLASS_SECTION_COUNT',
        `Exported class ${declaration.name} requires exactly one matching class section; observed ${matchingSections.length}.`,
        declaration.line,
        { name: declaration.name, required: 1, observed: matchingSections.length },
      ));
      continue;
    }
    const classHeading = matchingSections[0];
    const classEnd = sectionEnd(headings, classHeading, lines.length, 2);
    addProvide({
      name: declaration.name,
      kind: 'class',
      description: sectionText(lines, classHeading, classEnd),
      typeReferences: typeReferenceNamesInRange(
        lines,
        fenced,
        classHeading.index + 1,
        classEnd,
      ),
      source: { line: declaration.line },
    });
    const memberHeadings = headings.filter((heading) => (
      heading.level === 3 && heading.index > classHeading.index && heading.index < classEnd
    ));
    let constructors = 0;
    for (const memberHeading of memberHeadings) {
      const memberMatch = memberHeading.text.match(/^`([^`\n]+)`$/);
      if (!memberMatch) continue;
      let rawName = memberMatch[1];
      let memberKind = 'instance';
      if (rawName === 'constructor()') {
        constructors += 1;
        memberKind = 'constructor';
      } else if (rawName.startsWith('static ')) {
        memberKind = 'static';
        rawName = rawName.slice('static '.length);
      }
      if (!rawName.endsWith('()')) {
        pushDiagnostic(diagnostics, diagnostic(
          'INVALID_CLASS_MEMBER_HEADING',
          `Public class member ${memberMatch[1]} must be a callable heading.`,
          memberHeading.line,
          { owner: declaration.name, observed: memberMatch[1] },
        ));
        continue;
      }
      const memberEnd = sectionEnd(headings, memberHeading, classEnd, 3);
      const parts = operationParts(lines, headings, memberHeading, memberEnd, diagnostics);
      addProvide({
        name: rawName,
        owner: declaration.name,
        memberKind,
        kind: 'method',
        description: sectionText(lines, memberHeading, memberEnd),
        ...parts,
        typeReferences: typeReferenceNamesInRange(
          lines,
          fenced,
          memberHeading.index + 1,
          memberEnd,
        ),
        source: { line: memberHeading.line },
      });
    }
    if (constructors !== 1) {
      pushDiagnostic(diagnostics, diagnostic(
        'INVALID_CLASS_CONSTRUCTOR_COUNT',
        `Exported class ${declaration.name} requires exactly one constructor; observed ${constructors}.`,
        declaration.line,
        { name: declaration.name, required: 1, observed: constructors },
      ));
    }
  }

  const standaloneHeadings = headings.filter((heading) => (
    heading.level === 3 && heading.index > providesHeading.index && heading.index < providesEnd
  ));
  for (const heading of standaloneHeadings) {
    const match = heading.text.match(/^`([^`\n]+)`$/);
    if (!match) {
      if (heading.text === '``') {
        pushDiagnostic(diagnostics, diagnostic(
          'EMPTY_PROGRAM_PROVIDE',
          'A provided identity cannot be empty.',
          heading.line,
        ));
      }
      continue;
    }
    const name = match[1];
    const kind = classification(programPath, name, boundaryKind);
    const end = sectionEnd(headings, heading, providesEnd, 3);
    const provide = {
      name,
      kind,
      description: sectionText(lines, heading, end),
      typeReferences: typeReferenceNamesInRange(
        lines,
        fenced,
        heading.index + 1,
        end,
      ),
      source: { line: heading.line },
    };
    if (kind === 'function' || kind === 'command') {
      Object.assign(provide, operationParts(lines, headings, heading, end, diagnostics));
    }
    addProvide(provide);
  }
  return provides;
}

export function parseProgramSource(programSource, { programPath = 'genesis/unknown.js.md' } = {}) {
  const source = normalizeSource(programSource);
  const diagnostics = [];
  try {
    const { lines, headings, fenced } = scanLines(source);
    const h1 = headings.filter((heading) => heading.level === 1);
    const usesHeadings = headings.filter((heading) => heading.level === 2 && heading.text === 'Uses');
    const providesHeadings = headings.filter((heading) => heading.level === 2 && heading.text === 'Provides');
    if (h1.length !== 1) {
      pushDiagnostic(diagnostics, diagnostic(
        'INVALID_TITLE_COUNT',
        `Program requires exactly one H1 title; observed ${h1.length}.`,
        h1[1]?.line || h1[0]?.line || 1,
        { required: 1, observed: h1.length },
      ));
    }
    if (usesHeadings.length !== 1) {
      pushDiagnostic(diagnostics, diagnostic(
        'INVALID_USES_COUNT',
        `Program requires exactly one Uses section; observed ${usesHeadings.length}.`,
        usesHeadings[1]?.line || usesHeadings[0]?.line || 1,
        { required: 1, observed: usesHeadings.length },
      ));
    }
    if (providesHeadings.length !== 1) {
      pushDiagnostic(diagnostics, diagnostic(
        'INVALID_PROVIDES_COUNT',
        `Program requires exactly one Provides section; observed ${providesHeadings.length}.`,
        providesHeadings[1]?.line || providesHeadings[0]?.line || 1,
        { required: 1, observed: providesHeadings.length },
      ));
    }
    const title = h1.length === 1 ? h1[0].text : '';
    const firstLevelTwo = headings.find((heading) => heading.level === 2);
    const preambleEnd = firstLevelTwo?.index ?? lines.length;
    const preambleStart = h1.length ? h1[0].index + 1 : 0;
    const preamble = lines.slice(preambleStart, preambleEnd).join('\n').trim();
    const { boundaryHeading, boundaryKind, externalConsumers } = parseBoundary(
      lines,
      headings,
      programPath,
      diagnostics,
    );
    const uses = parseUses(lines, headings, usesHeadings[0], diagnostics);
    const provides = parseProvides(
      lines,
      headings,
      fenced,
      providesHeadings[0],
      programPath,
      boundaryKind,
      diagnostics,
    );
    if (boundaryKind === 'command') {
      const commands = provides.filter((provide) => provide.kind === 'command');
      if (commands.length !== 1 || provides.length !== 1) {
        pushDiagnostic(diagnostics, diagnostic(
          'INVALID_COMMAND_PROVIDE',
          'A Program command boundary must provide exactly one command.',
          providesHeadings[0]?.line || 1,
          {
            required: 'one command',
            observed: provides.map((provide) => provide.name),
          },
        ));
      }
    }
    if (boundaryKind === 'component') {
      if (
        provides.length !== 1
        || provides[0].kind !== 'component'
      ) {
        pushDiagnostic(diagnostics, diagnostic(
          'INVALID_COMPONENT_PROVIDE',
          'A Vue Program must provide exactly one component.',
          providesHeadings[0]?.line || 1,
          { observed: provides.map((provide) => provide.name) },
        ));
      }
    }
    if (boundaryKind === 'document') {
      if (
        provides.length !== 1
        || provides[0].kind !== 'document'
      ) {
        pushDiagnostic(diagnostics, diagnostic(
          'INVALID_DOCUMENT_PROVIDE',
          'A Program document boundary must provide exactly one document.',
          providesHeadings[0]?.line || 1,
          { observed: provides.map((provide) => provide.name) },
        ));
      }
    }
    const typeReferences = typeReferencesInRange(lines, fenced, 0, lines.length);
    if (
      boundaryHeading
      && usesHeadings.length === 1
      && boundaryHeading.index > usesHeadings[0].index
    ) {
      pushDiagnostic(diagnostics, diagnostic(
        'INVALID_PROGRAM_SECTION_ORDER',
        'Boundary must appear before Uses.',
        boundaryHeading.line,
        { required: ['Boundary', 'Uses', 'Provides'], observed: ['Uses', 'Boundary'] },
      ));
    }
    if (
      usesHeadings.length === 1
      && providesHeadings.length === 1
      && usesHeadings[0].index > providesHeadings[0].index
    ) {
      pushDiagnostic(diagnostics, diagnostic(
        'INVALID_PROGRAM_SECTION_ORDER',
        'Uses must appear before Provides.',
        usesHeadings[0].line,
        { required: ['Uses', 'Provides'], observed: ['Provides', 'Uses'] },
      ));
    }
    diagnostics.sort((left, right) => (
      (left.line ?? Number.MAX_SAFE_INTEGER) - (right.line ?? Number.MAX_SAFE_INTEGER)
      || left._order - right._order
    ));
    return {
      source,
      programPath,
      title,
      preamble,
      boundaryKind,
      externalConsumers,
      uses,
      provides,
      typeReferences,
      diagnostics,
      valid: diagnostics.length === 0,
    };
  } catch (error) {
    pushDiagnostic(diagnostics, diagnostic(
      'INVALID_PROGRAM',
      `Program could not be parsed: ${error instanceof Error ? error.message : String(error)}`,
      1,
    ));
    return {
      source,
      programPath,
      title: '',
      preamble: '',
      boundaryKind: null,
      externalConsumers: null,
      uses: [],
      provides: [],
      typeReferences: [],
      diagnostics,
      valid: false,
    };
  }
}
