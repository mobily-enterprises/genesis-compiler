const TRAIT_PATTERN = '`([^`]+)`';

function fieldDiagnostic(code, message, line, details = undefined) {
  const value = { code, message, line };
  if (details !== undefined) value.details = details;
  return value;
}

function parseTraits(source, fieldName, line, diagnostics) {
  const traits = [...source.matchAll(new RegExp(TRAIT_PATTERN, 'gu'))]
    .map((match) => match[1]);
  const canonicalSource = traits.map((trait) => `\`${trait}\``).join(', ');
  const identity = traits[0] === 'identity';
  const generatedIndex = identity ? 1 : 0;
  const generated = traits[generatedIndex] === 'generated';
  const accessIndex = generatedIndex + (generated ? 1 : 0);
  const access = traits[accessIndex];
  const canonical = [
    ...(identity ? ['identity'] : []),
    ...(generated ? ['generated'] : []),
    ...(access ? [access] : []),
  ];
  const valid = canonicalSource === source
    && traits.length === canonical.length
    && (access === 'editable' || access === 'read-only')
    && (!generated || access === 'read-only');
  if (!valid) {
    diagnostics.push(fieldDiagnostic(
      'INVALID_TYPE_FIELD_TRAITS',
      `Semantic type field ${fieldName} has invalid or non-canonical traits.`,
      line,
      {
        field: fieldName,
        observed: traits,
        requiredOrder: ['identity', 'generated', 'editable|read-only'],
      },
    ));
    return null;
  }
  return { access, generated, identity };
}

export function parseTypeFields({ lines, start, end }) {
  const diagnostics = [];
  const fields = [];
  const names = new Map();
  let current = null;
  let malformed = false;

  for (let index = start; index < end; index += 1) {
    const line = lines[index];
    if (!line.trim()) continue;
    const item = line.match(/^\* `([^`\n]+)` \(([^()\n]+)\): (\S.*)$/u);
    if (item) {
      const [, name, traitSource, description] = item;
      const traits = parseTraits(traitSource, name, index + 1, diagnostics);
      current = null;
      if (!traits) continue;
      const field = {
        name,
        description,
        identity: traits.identity,
        generated: traits.generated,
        access: traits.access,
        source: { line: index + 1 },
      };
      if (names.has(name)) {
        diagnostics.push(fieldDiagnostic(
          'DUPLICATE_TYPE_FIELD',
          `Semantic type field ${name} occurs more than once.`,
          index + 1,
          { field: name, firstLine: names.get(name) },
        ));
      } else names.set(name, index + 1);
      fields.push(field);
      current = field;
      continue;
    }
    if (/^ {2,}\S/u.test(line) && current) {
      current.description += `\n${line.trim()}`;
      continue;
    }
    malformed = true;
    diagnostics.push(fieldDiagnostic(
      'INVALID_TYPE_FIELDS',
      'Fields must contain only canonical top-level field bullets and indented prose continuations.',
      index + 1,
      { observed: line.trim() },
    ));
  }

  if (fields.length === 0 && !malformed) {
    diagnostics.push(fieldDiagnostic(
      'INVALID_TYPE_FIELDS',
      'Fields must contain at least one semantic type field.',
      start + 1,
    ));
  }
  return { diagnostics, fields };
}
