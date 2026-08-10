import { assetUrls } from './assets.js';
import {
  loadSemanticDefaultCatalog,
  semanticDefaultEntry,
  semanticDefaultHash,
  semanticDefaultIncludeClosure,
} from './semantic-default-catalog.js';

let installedCatalogPromise = null;

function sourceLine(reference) {
  return reference.source?.start?.line ?? reference.source?.line ?? 1;
}

function diagnostic(code, message, reference, details = {}) {
  return {
    code,
    message,
    line: sourceLine(reference),
    details: {
      id: reference.id,
      provide: reference.provide,
      ...details,
    },
  };
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function provideIdentity(programPath, provide) {
  const anchorSource = provide.kind === 'class' ? `class-${provide.name}` : provide.name;
  return `@/${programPath.replace(/^genesis\//u, '')}#${anchorSource
    .replace(/\(\)$/u, '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')}`;
}

function fieldsForSelection(entry, fields) {
  if (!entry.fieldSelection) return [];
  const selected = entry.fieldSelection.mode === 'all-declared'
    ? fields
    : fields.filter((field) => field.access === 'editable' && !field.generated);
  return selected.filter((field) => (
    !entry.fieldSelection.excludeIdentity || !field.identity
  ));
}

function assertionsFor(entry, catalog) {
  const ids = [entry.id, ...semanticDefaultIncludeClosure(catalog, entry.id)];
  return ids.flatMap((id) => semanticDefaultEntry(catalog, id).assertions.map((assertion) => ({
    id,
    key: assertion.key,
    text: assertion.text,
  })));
}

function validateEntryApplicability({
  entry,
  module,
  provide,
  reference,
  subjectProvide,
  inheritedSubject,
}) {
  const reasons = [];
  if (!entry.appliesTo.boundaryKinds.includes(module.parsed.boundaryKind)) {
    reasons.push(`boundary ${module.parsed.boundaryKind}`);
  }
  if (!entry.appliesTo.provideKinds.includes(provide?.kind)) {
    reasons.push(`Provide kind ${provide?.kind || 'missing'}`);
  }
  if (entry.appliesTo.subject === 'semantic-type' && !subjectProvide) {
    reasons.push('a declared semantic-type subject');
  }
  if (entry.appliesTo.subject === 'none' && reference.subject) {
    reasons.push('no authored subject');
  }
  if (entry.appliesTo.subject === 'inherited' && !inheritedSubject) {
    reasons.push('a subject inherited from an including default');
  }
  if (entry.appliesTo.subject === 'inherited' && reference.subject) {
    reasons.push('no directly authored subject');
  }

  const fields = subjectProvide && Object.hasOwn(subjectProvide, 'fields')
    ? subjectProvide.fields
    : null;
  if (entry.appliesTo.requiresStructuredFields && fields === null) {
    reasons.push('declared structured Fields');
  }
  if (fields !== null) {
    const identityFields = fields.filter((field) => field.identity);
    const editableFields = fields.filter((field) => (
      field.access === 'editable' && !field.generated
    ));
    if (fields.length < entry.appliesTo.minimumFields) {
      reasons.push(`at least ${entry.appliesTo.minimumFields} declared fields`);
    }
    if (identityFields.length < entry.appliesTo.minimumIdentityFields) {
      reasons.push(`at least ${entry.appliesTo.minimumIdentityFields} identity fields`);
    }
    if (editableFields.length < entry.appliesTo.minimumEditableFields) {
      reasons.push(`at least ${entry.appliesTo.minimumEditableFields} editable fields`);
    }
  }
  return { fields: fields || [], reasons };
}

function validateIncludeApplicability({
  catalog,
  entry,
  module,
  provide,
  reference,
  subjectProvide,
}) {
  const reasons = [];
  for (const includedId of semanticDefaultIncludeClosure(catalog, entry.id)) {
    const included = semanticDefaultEntry(catalog, includedId);
    const inheritedSubject = included.appliesTo.subject === 'inherited'
      ? subjectProvide
      : null;
    const result = validateEntryApplicability({
      entry: included,
      module,
      provide,
      reference: { ...reference, subject: null },
      subjectProvide: included.appliesTo.subject === 'semantic-type'
        ? subjectProvide
        : null,
      inheritedSubject,
    });
    if (result.reasons.length > 0) {
      reasons.push(`${includedId}: ${result.reasons.join(', ')}`);
    }
  }
  return reasons;
}

function validateOverrides(entry, reference, eligibleFields, declaredFields) {
  const overrides = reference.overrides || {};
  const errors = [];
  for (const slot of Object.keys(overrides)) {
    if (!entry.overrideSlots.includes(slot)) {
      errors.push(`slot ${slot} is not available`);
    }
  }
  if (overrides.fields) {
    const declared = new Set(declaredFields.map((field) => field.name));
    const eligible = new Set(eligibleFields.map((field) => field.name));
    for (const field of overrides.fields) {
      if (!declared.has(field)) errors.push(`field ${field} is not declared by the subject`);
      else if (!eligible.has(field)) errors.push(`field ${field} is not eligible for ${entry.id}`);
    }
  }
  return errors;
}

function sameSubject(left, right) {
  return Boolean(
    left?.subject
    && right?.subject
    && left.subject.provider === right.subject.provider
    && left.subject.name === right.subject.name
  );
}

function navigationCandidates(module, reference, resolvedByProvide) {
  const candidates = [];
  for (const use of module.parsed.uses) {
    const defaults = resolvedByProvide.get(use.provider) || [];
    if (defaults.some((candidate) => (
      candidate.id === 'page.detail@1' && sameSubject(candidate, reference)
    ))) {
      candidates.push(use.provider);
    }
  }
  return [...new Set(candidates)].sort();
}

function resolveNavigation({ entry, module, reference, resolvedByProvide }) {
  if (!entry.navigation) return { navigation: null, errors: [] };
  const candidates = navigationCandidates(module, reference, resolvedByProvide);
  const navigation = {};
  const errors = [];
  for (const slot of ['afterSave', 'onCancel']) {
    if (Object.hasOwn(reference.overrides || {}, slot)) {
      navigation[slot] = reference.overrides[slot];
    } else if (candidates.length === 1) {
      navigation[slot] = candidates[0];
    } else if (candidates.length > 1) {
      errors.push({ slot, candidates });
    }
  }
  return {
    navigation: Object.keys(navigation).length > 0 ? navigation : null,
    errors,
  };
}

export function loadInstalledSemanticDefaultCatalog() {
  if (!installedCatalogPromise) {
    installedCatalogPromise = loadSemanticDefaultCatalog(assetUrls.semanticDefaultCatalog);
  }
  return installedCatalogPromise;
}

export async function resolveSemanticDefaults(modules, { catalog = null } = {}) {
  const selectedCatalog = catalog || await loadInstalledSemanticDefaultCatalog();
  const diagnosticsByPath = new Map(modules.map((module) => [module.programPath, []]));
  const resolvedByPath = new Map(modules.map((module) => [module.programPath, []]));
  const providers = new Map();
  const types = new Map();
  for (const module of modules) {
    for (const provide of module.parsed.provides) {
      const identity = provideIdentity(module.programPath, provide);
      providers.set(identity, { module, provide });
      if (module.programPath === 'genesis/types.md' && provide.kind === 'type') {
        types.set(identity, provide);
      }
    }
  }

  const candidates = [];
  for (const module of modules) {
    const diagnostics = diagnosticsByPath.get(module.programPath);
    const references = module.parsed.defaultReferences || [];
    const groups = new Map();
    for (const reference of references) {
      const entry = semanticDefaultEntry(selectedCatalog, reference.id);
      if (!entry) {
        diagnostics.push(diagnostic(
          'SEMANTIC_DEFAULT_UNKNOWN',
          `Semantic default ${reference.id} does not exist in the installed catalog.`,
          reference,
        ));
        continue;
      }
      if (entry.exclusiveGroup) {
        const key = `${reference.provide}\0${entry.exclusiveGroup}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ entry, reference });
      }
      candidates.push({ module, reference, entry });
    }
    for (const grouped of groups.values()) {
      const ids = [...new Set(grouped.map(({ entry }) => entry.id))];
      if (ids.length < 2) continue;
      for (const { entry, reference } of grouped) {
        diagnostics.push(diagnostic(
          'SEMANTIC_DEFAULT_AMBIGUOUS',
          `Semantic default ${entry.id} competes with another ${entry.exclusiveGroup} default on the same Provide.`,
          reference,
          { exclusiveGroup: entry.exclusiveGroup, competingIds: ids },
        ));
      }
    }
  }

  const preliminaries = [];
  for (const candidate of candidates) {
    const {
      module, reference, entry,
    } = candidate;
    const diagnostics = diagnosticsByPath.get(module.programPath);
    const ambiguous = diagnostics.some((item) => (
      item.code === 'SEMANTIC_DEFAULT_AMBIGUOUS'
      && item.details?.provide === reference.provide
      && item.details?.id === reference.id
      && item.details?.exclusiveGroup === entry.exclusiveGroup
    ));
    if (ambiguous) continue;
    const provided = providers.get(reference.provide);
    if (!provided || provided.module !== module) {
      diagnostics.push(diagnostic(
        'SEMANTIC_DEFAULT_REFERENCE_MISSING',
        `Semantic default ${entry.id} does not resolve to its enclosing Provide.`,
        reference,
      ));
      continue;
    }
    const referencedType = reference.subject
      ? types.get(reference.subject.provider) || null
      : null;
    const subjectProvide = referencedType?.name === reference.subject?.name
      ? referencedType
      : null;
    const applicability = validateEntryApplicability({
      entry,
      module,
      provide: provided.provide,
      reference,
      subjectProvide,
      inheritedSubject: null,
    });
    applicability.reasons.push(...validateIncludeApplicability({
      catalog: selectedCatalog,
      entry,
      module,
      provide: provided.provide,
      reference,
      subjectProvide,
    }));
    const eligibleFields = fieldsForSelection(entry, applicability.fields);
    if (
      entry.fieldSelection?.mode === 'default-writable'
      && eligibleFields.length < entry.appliesTo.minimumEditableFields
    ) {
      applicability.reasons.push(
        `at least ${entry.appliesTo.minimumEditableFields} default-writable fields`,
      );
    }
    if (applicability.reasons.length > 0) {
      diagnostics.push(diagnostic(
        'SEMANTIC_DEFAULT_INAPPLICABLE',
        `Semantic default ${entry.id} is inapplicable: ${applicability.reasons.join('; ')}.`,
        reference,
        {
          boundaryKind: module.parsed.boundaryKind,
          provideKind: provided.provide.kind,
          subject: reference.subject || null,
          reasons: applicability.reasons,
        },
      ));
      continue;
    }
    const overrideErrors = validateOverrides(
      entry,
      reference,
      eligibleFields,
      applicability.fields,
    );
    if (overrideErrors.length > 0) {
      diagnostics.push(diagnostic(
        'SEMANTIC_DEFAULT_OVERRIDE_INVALID',
        `Semantic default ${entry.id} has invalid overrides: ${overrideErrors.join('; ')}.`,
        reference,
        { reasons: overrideErrors },
      ));
      continue;
    }
    const selectedFields = reference.overrides?.fields
      ? [...reference.overrides.fields]
      : eligibleFields.map((field) => field.name);
    preliminaries.push({
      ...candidate,
      resolved: {
        ...reference,
        subject: reference.subject || null,
        semanticHash: semanticDefaultHash(selectedCatalog, entry.id),
        includedDefaults: [...semanticDefaultIncludeClosure(selectedCatalog, entry.id)],
        selectedFields,
        assertions: assertionsFor(entry, selectedCatalog),
      },
    });
  }

  const resolvedByProvide = new Map();
  for (const preliminary of preliminaries) {
    if (!resolvedByProvide.has(preliminary.reference.provide)) {
      resolvedByProvide.set(preliminary.reference.provide, []);
    }
    resolvedByProvide.get(preliminary.reference.provide).push(preliminary.resolved);
  }

  for (const preliminary of preliminaries) {
    const {
      module, reference, entry,
    } = preliminary;
    const navigationResult = resolveNavigation({
      entry,
      module,
      reference: preliminary.resolved,
      resolvedByProvide,
    });
    if (navigationResult.errors.length > 0) {
      diagnosticsByPath.get(module.programPath).push(diagnostic(
        'SEMANTIC_DEFAULT_AMBIGUOUS',
        `Semantic default ${entry.id} has more than one same-subject Used detail destination.`,
        reference,
        { navigation: navigationResult.errors },
      ));
      continue;
    }
    if (navigationResult.navigation) {
      preliminary.resolved.navigation = navigationResult.navigation;
    }
    const frozen = deepFreeze(preliminary.resolved);
    resolvedByPath.get(module.programPath).push(frozen);
  }

  for (const module of modules) {
    const resolved = new Map(resolvedByPath.get(module.programPath).map((reference) => [
      `${reference.provide}\0${reference.id}\0${sourceLine(reference)}`,
      reference,
    ]));
    resolvedByPath.set(module.programPath, (module.parsed.defaultReferences || []).map((reference) => (
      resolved.get(`${reference.provide}\0${reference.id}\0${sourceLine(reference)}`) || reference
    )));
    diagnosticsByPath.get(module.programPath).sort((left, right) => (
      (left.line ?? Number.MAX_SAFE_INTEGER) - (right.line ?? Number.MAX_SAFE_INTEGER)
      || left.code.localeCompare(right.code)
    ));
  }

  return deepFreeze({
    catalog: selectedCatalog,
    resolvedByPath,
    diagnosticsByPath,
  });
}
