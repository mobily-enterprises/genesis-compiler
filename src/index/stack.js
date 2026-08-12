import path from 'node:path';

import { assertHarnessEnvironmentAuthority } from './boundary-harness.js';
import {
  applicableDeslopAuthority,
  projectedDeslopAuthority,
} from './deslop-policy.js';
import { GenesisError } from './errors.js';
import { scanMarkdownHeadings } from './markdown.js';
import { readBuiltinStackCatalog } from './stack-catalog.js';
import { parseStackCommandLines } from './stack-command.js';
import {
  assertUnambiguousStackCapabilities,
  parseStackBoundaryHarnessGuidance,
  parseStackCapabilities,
  parseStackSemanticDefaultGuidance,
} from './stack-capabilities.js';
import { parseComposedStackSource } from './stack-composition.js';
import { buildStackKnowledgeProjection } from './stack-knowledge.js';
import {
  STACK_PIECE_SECTIONS,
  stackPieceSectionKey,
} from './stack-piece.js';
import {
  executionEnvironment,
  parseExecutionEnvironments,
} from './execution-environments.js';
import { STACK_PATH } from './program-paths.js';
import {
  normalizeSource,
  normalizeRelative,
  pathState,
  readRegularFileInside,
  sha256,
  stableJson,
  textDecoder,
} from './utils.js';

export { STACK_PATH } from './program-paths.js';
export const STACK_PROJECTION_PATH = '.genesis/stack.json';
export const STACK_SKELETON_SOURCE = `# Stack

## Components
`;
export const LEGACY_STACK_SKELETON_SOURCE = `# Stack

## Provided
`;
const MAXIMUM_CONTEXT_FILES = 32;
const MAXIMUM_CONTEXT_FILE_BYTES = 512 * 1024;
const MAXIMUM_CONTEXT_BYTES = 4 * 1024 * 1024;
const BINDING_PROGRAM_PATH = /^genesis\/(?!blueprint\.md$|stack\.md$|types\.md$|\.)[a-z0-9][a-z0-9._/-]*\.md$/u;
const BINDING_ENVIRONMENT_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const COMMAND_EXPOSURE_ID = /^[a-z0-9][a-z0-9._-]*$/u;

export function stackSubstrateSelection(stack) {
  const selected = (stack?.components || [])
    .filter(({ substrateStrategy }) => substrateStrategy !== null && substrateStrategy !== undefined)
    .map(({ id, substrateStrategy }) => ({
      component: id,
      strategy: substrateStrategy,
    }));
  if (selected.length > 1) {
    throw new GenesisError(
      'STACK_SUBSTRATE_STRATEGY_CONFLICT',
      'A stack may select only one project-wide substrate strategy.',
      { selections: selected },
    );
  }
  return selected[0] || null;
}

function headingLines(source) {
  const scanned = scanMarkdownHeadings(source);
  return {
    lines: scanned.lines,
    headings: scanned.headings
      .filter((heading) => heading.level === 2)
      .map(({ index, name }) => ({ index, name })),
  };
}

function normalizedSection(lines) {
  return lines.join('\n').trim();
}

function bindingGuidanceInvalid(message, details = {}) {
  throw new GenesisError('STACK_BINDING_GUIDANCE_INVALID', message, {
    path: STACK_PATH,
    ...details,
  });
}

function canonicalBindingPrimary(value, line) {
  let normalized;
  try {
    normalized = normalizeRelative(value);
  } catch {
    bindingGuidanceInvalid(
      'An exact Project binding directive requires one safe canonical native primary path.',
      { line, primary: value },
    );
  }
  if (
    !normalized
    || normalized !== value
    || value.includes('\\')
    || value.includes('\0')
    || ['.git', '.genesis', 'genesis'].includes(value.split('/')[0])
  ) {
    bindingGuidanceInvalid(
      'An exact Project binding directive requires one safe canonical native primary path.',
      { line, primary: value },
    );
  }
  return normalized;
}

/**
 * Project-specific placement becomes binding authority only through this
 * deliberately narrow canonical sentence. Other Development prose remains
 * architectural guidance and cannot accidentally freeze a private layout.
 */
function parseProjectBindingDirectives(content, lineOffset = 0) {
  if (!content) return [];
  const lines = content.split('\n');
  const fencedLines = new Set();
  let fence = null;
  for (let index = 0; index < lines.length; index += 1) {
    if (fence !== null) {
      fencedLines.add(index);
      const closing = lines[index].match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/u)?.[1] || null;
      if (closing && closing[0] === fence.marker && closing.length >= fence.length) {
        fence = null;
      }
      continue;
    }
    const opening = lines[index].match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/u);
    if (opening && (opening[1][0] !== '`' || !opening[2].includes('`'))) {
      fencedLines.add(index);
      fence = { marker: opening[1][0], length: opening[1].length };
    }
  }
  const directives = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (fencedLines.has(index)) continue;
    if (!/^- Bind(?:\s|`)/u.test(lines[index])) continue;
    const parts = [lines[index].trim()];
    let end = index + 1;
    while (
      end < lines.length
      && !fencedLines.has(end)
      && /^[ \t]+\S/u.test(lines[end])
    ) {
      parts.push(lines[end].trim());
      end += 1;
    }
    const source = parts.join(' ').replace(/\s+/gu, ' ');
    const line = lineOffset + index;
    const match = source.match(
      /^- Bind `([^`]+)` in `([^`]+)` with primary `([^`]+)` and expose it as `([^`]+)` through `package\.json#bin`\.$/u,
    );
    if (!match) {
      bindingGuidanceInvalid(
        'An exact Project binding directive must use `- Bind `genesis/module.md` in `environment` with primary `path` and expose it as `command` through `package.json#bin`.`.',
        { line, observed: source },
      );
    }
    const [, programPath, environment, primaryValue, identity] = match;
    if (!BINDING_PROGRAM_PATH.test(programPath)) {
      bindingGuidanceInvalid(
        'An exact Project binding directive must name one canonical ordinary Program module.',
        { line, programPath },
      );
    }
    if (!BINDING_ENVIRONMENT_ID.test(environment)) {
      bindingGuidanceInvalid(
        'An exact Project binding directive must name one canonical execution environment.',
        { line, environment },
      );
    }
    if (!COMMAND_EXPOSURE_ID.test(identity)) {
      bindingGuidanceInvalid(
        'A package.json#bin binding directive must name one canonical command exposure.',
        { line, identity },
      );
    }
    directives.push({
      programPath,
      environment,
      primary: canonicalBindingPrimary(primaryValue, line),
      exposure: { kind: 'command', identity },
      mechanism: 'package.json#bin',
      source: { component: 'project', section: 'Development', line },
    });
    index = end - 1;
  }
  const byProgram = new Map();
  const byPrimary = new Map();
  const byExposure = new Map();
  for (const directive of directives) {
    const conflicts = [
      ['Program module', byProgram, directive.programPath],
      ['native primary', byPrimary, directive.primary],
      ['command exposure', byExposure, directive.exposure.identity],
    ];
    for (const [label, index, key] of conflicts) {
      const previous = index.get(key);
      if (previous) {
        bindingGuidanceInvalid(
          `Exact Project binding directives ambiguously repeat one ${label}.`,
          {
            [label === 'Program module' ? 'programPath' : label === 'native primary' ? 'primary' : 'identity']: key,
            lines: [previous.source.line, directive.source.line],
          },
        );
      }
      index.set(key, directive);
    }
  }
  return directives;
}

function plainProvided(source) {
  const lines = source.split('\n');
  const firstContent = lines.findIndex((line) => line.trim().length > 0);
  if (firstContent >= 0 && /^#[ \t]+.+$/u.test(lines[firstContent])) {
    lines.splice(firstContent, 1);
  }
  return normalizedSection(lines);
}

function structuralHeadings(lines, start = 0) {
  return scanMarkdownHeadings(lines.join('\n')).headings
    .filter((heading) => heading.index >= start && heading.level <= 3);
}

function decidedSection(lines, decidedStart, name, duplicate) {
  const all = structuralHeadings(lines);
  const named = all.filter((heading) => heading.level === 3 && heading.name === name);
  const inside = named.filter((heading) => heading.index >= decidedStart);
  if (named.length !== inside.length) {
    duplicate(
      `### ${name} must be inside ## Decided.`,
      named.find((heading) => heading.index < decidedStart)?.index + 1,
    );
  }
  if (inside.length > 1) {
    duplicate(
      `${STACK_PATH} may contain only one ### ${name} section.`,
      inside[1].index + 1,
    );
  }
  if (inside.length === 0) return null;
  const heading = inside[0];
  const following = all.find((candidate) => (
    candidate.index > heading.index && candidate.level <= 3
  ));
  return {
    start: heading.index + 1,
    end: following?.index ?? lines.length,
  };
}

function commandSection(lines, decidedStart) {
  return decidedSection(
    lines,
    decidedStart,
    'Commands',
    (message, line) => {
      throw new GenesisError('STACK_COMMANDS_INVALID', message, {
        path: STACK_PATH,
        ...(line === undefined ? {} : { line }),
      });
    },
  );
}

function parseStackCommands(lines, decidedStart) {
  const section = commandSection(lines, decidedStart);
  if (section === null) return [];
  return parseStackCommandLines(
    lines.slice(section.start, section.end),
    {
      path: STACK_PATH,
      lineOffset: section.start,
      requireCommands: true,
    },
  );
}

function contextDiagnostic(message, line, details = {}) {
  throw new GenesisError(
    'STACK_CONTEXT_INVALID',
    message,
    {
      path: STACK_PATH,
      ...(line === undefined ? {} : { line }),
      ...details,
    },
  );
}

function canonicalContextPath(value, line) {
  let canonical;
  try {
    canonical = normalizeRelative(value);
  } catch {
    contextDiagnostic('A stack context reference must be a canonical project-root path.', line, {
      contextPath: value,
    });
  }
  if (
    !canonical
    || canonical !== value
    || /\s/u.test(value)
    || value.includes('#')
    || value.includes('?')
    || value === 'genesis'
    || value.startsWith('genesis/')
    || value === '.genesis'
    || value.startsWith('.genesis/')
    || value === '.git'
    || value.startsWith('.git/')
    || value.split('/').includes('node_modules')
  ) {
    contextDiagnostic(
      'A stack context reference must name one canonical retained project file outside genesis/, .genesis/, .git/, and node_modules/.',
      line,
      { contextPath: value },
    );
  }
  return canonical;
}

function parseContextReferences(lines, decidedStart) {
  const section = decidedSection(
    lines,
    decidedStart,
    'Context',
    (message, line) => contextDiagnostic(message, line),
  );
  if (section === null) return [];
  return parseContextReferenceLines(
    lines.slice(section.start, section.end),
    section.start,
  );
}

function parseContextReferenceLines(lines, lineOffset = 0, {
  allowComponentHeadings = false,
} = {}) {
  const references = [];
  let component = null;
  for (let index = 0; index < lines.length; index += 1) {
    const source = lines[index];
    if (!source.trim()) continue;
    const line = lineOffset + index + 1;
    if (
      allowComponentHeadings
      && /^### (`[a-z0-9]+(?:-[a-z0-9]+)*`|Project)[ \t]*$/u.test(source)
    ) {
      const heading = source.trim().slice(4).trim();
      component = heading === 'Project' ? 'project' : heading.slice(1, -1);
      continue;
    }
    const entry = source.match(
      /^- \[([^\]\r\n]+)\]\(project:([^)\r\n]+)\)$/u,
    );
    if (!entry) {
      contextDiagnostic(
        'Every Context entry must use `- [label](project:path/from/project/root)`.',
        line,
        { observed: source },
      );
    }
    const label = entry[1].trim();
    if (!label) {
      contextDiagnostic('A stack context reference must have a label.', line);
    }
    references.push({
      label,
      path: canonicalContextPath(entry[2], line),
      line,
      ...(component === null ? {} : { component }),
    });
  }
  if (references.length === 0) {
    contextDiagnostic('A declared Context section must contain at least one reference.');
  }
  if (references.length > MAXIMUM_CONTEXT_FILES) {
    contextDiagnostic(
      `The stack may reference at most ${MAXIMUM_CONTEXT_FILES} context files.`,
      undefined,
      { maximumFiles: MAXIMUM_CONTEXT_FILES, observedFiles: references.length },
    );
  }
  const duplicatePath = references.find((reference, index) => (
    references.findIndex((candidate) => candidate.path === reference.path) !== index
  ));
  const duplicateLabel = references.find((reference, index) => (
    references.findIndex((candidate) => candidate.label === reference.label) !== index
  ));
  if (duplicatePath || duplicateLabel) {
    contextDiagnostic(
      'Stack context reference paths and labels must be unique.',
      (duplicatePath || duplicateLabel).line,
      {
        duplicatePath: duplicatePath?.path,
        duplicateLabel: duplicateLabel?.label,
      },
    );
  }
  return references;
}

async function resolveContextFiles(projectRoot, references) {
  const files = [];
  let totalBytes = 0;
  for (const reference of references) {
    let content;
    try {
      content = await readRegularFileInside(
        projectRoot,
        reference.path,
        'STACK_CONTEXT_INVALID',
        MAXIMUM_CONTEXT_FILE_BYTES,
      );
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
        throw new GenesisError(
          'STACK_CONTEXT_MISSING',
          `Stack context file does not exist: ${reference.path}`,
          {
            path: STACK_PATH,
            contextPath: reference.path,
            line: reference.line,
          },
        );
      }
      throw error;
    }
    totalBytes += content.length;
    if (totalBytes > MAXIMUM_CONTEXT_BYTES) {
      throw new GenesisError(
        'STACK_CONTEXT_INVALID',
        'Stack context files exceed the combined size limit.',
        {
          path: STACK_PATH,
          maximumBytes: MAXIMUM_CONTEXT_BYTES,
          observedBytes: totalBytes,
        },
      );
    }
    let source;
    try {
      source = textDecoder.decode(content);
    } catch (error) {
      throw new GenesisError(
        'STACK_CONTEXT_INVALID',
        `Stack context file is not valid UTF-8 text: ${reference.path}`,
        {
          path: STACK_PATH,
          contextPath: reference.path,
          line: reference.line,
          cause: error.message,
        },
      );
    }
    files.push({
      label: reference.label,
      path: reference.path,
      source,
      sourceHash: sha256(content),
      ...(reference.component === undefined
        ? {}
        : { component: reference.component }),
    });
  }
  return files;
}

function selectedComponentIds(stack, environmentId) {
  if (!['composed', 'ledger'].includes(stack.format) || environmentId === null) {
    return new Set((stack.components || []).map((component) => component.id));
  }
  const environment = executionEnvironment(stack, environmentId);
  if (!environment) {
    throw new GenesisError(
      'REALIZATION_ENVIRONMENT_MISSING',
      `Stack does not declare execution environment ${environmentId}.`,
      { environment: environmentId, path: STACK_PATH },
    );
  }
  const relevantEnvironments = [
    environment,
    ...(environment.dependencies || [])
      .map((dependency) => executionEnvironment(stack, dependency.environment))
      .filter(Boolean),
  ];
  const selected = new Set(relevantEnvironments.flatMap((item) => (
    item.components || (item.owner === 'project' ? [] : [item.owner])
  )));
  const byId = new Map((stack.components || []).map((component) => [
    component.id,
    component,
  ]));
  const visit = (id) => {
    if (selected.has(id)) {
      for (const required of byId.get(id)?.requires || []) {
        if (!selected.has(required)) {
          selected.add(required);
          visit(required);
        }
      }
    }
  };
  for (const id of [...selected]) visit(id);
  return selected;
}

function selectedBlockText(stack, section, componentIds) {
  if (!['composed', 'ledger'].includes(stack.format)) {
    return section === 'development'
      ? stack.development || stack.decided
      : stack[section] || '';
  }
  const blocks = stack.componentBlocks[section];
  if (!blocks) return '';
  return [...blocks]
    .filter(([id]) => id === 'project' || componentIds.has(id))
    .map(([, block]) => block.content)
    .filter(Boolean)
    .join('\n\n');
}

function selectedCapabilityFacts(stack, componentIds) {
  return (stack.capabilities || []).filter((capability) => (
    capability.source.kind === 'project'
    || componentIds.has(capability.source.component)
  ));
}

function selectedGuidance(entries, componentIds) {
  return (entries || []).filter((entry) => (
    entry.component === 'project' || componentIds.has(entry.component)
  ));
}

export function technologyStackContext(stack, environmentId = null) {
  const componentIds = selectedComponentIds(stack, environmentId);
  const selectedEnvironment = environmentId === null
    ? null
    : executionEnvironment(stack, environmentId);
  const relevantEnvironmentIds = new Set([
    ...(selectedEnvironment ? [selectedEnvironment.id] : []),
    ...(selectedEnvironment?.dependencies || []).map((item) => item.environment),
  ]);
  const executionEnvironments = environmentId === null
    ? stack.executionEnvironments
    : stack.executionEnvironments.filter((environment) => (
      relevantEnvironmentIds.has(environment.id)
    ));
  const contextFiles = (stack.contextFiles || []).filter((file) => (
    file.component === undefined
    || file.component === 'project'
    || componentIds.has(file.component)
  ));
  const context = {
    path: stack.path,
    format: stack.format,
    provided: stack.provided,
    environment: selectedBlockText(stack, 'environment', componentIds),
    executionEnvironment: selectedEnvironment,
    executionEnvironments,
    seeding: selectedBlockText(stack, 'seeding', componentIds),
    development: selectedBlockText(stack, 'development', componentIds),
    deslop: applicableDeslopAuthority(stack, componentIds),
    decided: selectedBlockText(stack, 'decided', componentIds),
    capabilities: selectedCapabilityFacts(stack, componentIds),
    semanticDefaults: selectedGuidance(stack.semanticDefaults, componentIds),
    boundaryHarness: selectedGuidance(stack.boundaryHarness, componentIds),
    components: (stack.components || [])
      .filter((component) => componentIds.has(component.id))
      .map((component) => ({
      id: component.id,
      source: component.source,
      seedHash: component.seedHash,
      manifestHash: component.manifestHash || component.seedHash,
      requires: component.requires,
      conflicts: component.conflicts,
      agentSkill: component.agentSkill || null,
      technologyProfile: component.technologyProfile || null,
      ...(component.substrateStrategy
        ? { substrateStrategy: component.substrateStrategy }
        : {}),
    })),
    ...((stack.substrate || stackSubstrateSelection(stack)) === null
      ? {}
      : { substrate: stack.substrate || stackSubstrateSelection(stack) }),
    contextFiles,
    sourceHash: stack.sourceHash,
    contextHash: sha256(stableJson(contextFiles.map((file) => ({
      component: file.component || null,
      label: file.label,
      path: file.path,
      sourceHash: file.sourceHash,
    })))),
  };
  context.applicableHash = sha256(stableJson({
    provided: context.provided,
    environment: context.environment,
    executionEnvironment: context.executionEnvironment,
    executionEnvironments: context.executionEnvironments,
    seeding: context.seeding,
    development: context.development,
    deslop: context.deslop,
    capabilities: context.capabilities,
    semanticDefaults: context.semanticDefaults,
    boundaryHarness: context.boundaryHarness,
    components: context.components,
    contextHash: context.contextHash,
  }));
  return context;
}

function projectedKnowledgeByComponent(stack, knowledge) {
  if (knowledge === null) return null;
  const projected = buildStackKnowledgeProjection(knowledge);
  const entries = new Map(projected.components.map((component) => [
    component.component,
    component,
  ]));
  if (entries.size !== projected.components.length) {
    throw new GenesisError(
      'STACK_PROJECTION_INVALID',
      'Resolved stack knowledge contains a duplicate component identity.',
    );
  }
  for (const component of stack.components || []) {
    const entry = entries.get(component.id);
    if (
      !entry
      || (entry.agentSkill?.name || null) !== (component.agentSkill || null)
      || (entry.technologyProfile?.name || null) !== (component.technologyProfile || null)
    ) {
      throw new GenesisError(
        'STACK_PROJECTION_INVALID',
        `Resolved stack knowledge does not match component ${component.id}.`,
        { component: component.id },
      );
    }
    entries.delete(component.id);
  }
  if (entries.size > 0) {
    throw new GenesisError(
      'STACK_PROJECTION_INVALID',
      'Resolved stack knowledge contains components outside the selected stack.',
      { components: [...entries.keys()].sort() },
    );
  }
  return {
    knowledgeHash: projected.knowledgeHash,
    components: new Map(projected.components.map((component) => [
      component.component,
      component,
    ])),
  };
}

export function buildStackProjection(stack, { knowledge = null } = {}) {
  const projectedKnowledge = projectedKnowledgeByComponent(stack, knowledge);
  const substrate = stack.substrate || stackSubstrateSelection(stack);
  const projection = {
    schemaVersion: 8,
    stackPath: STACK_PATH,
    sourceHash: stack.sourceHash,
    providedHash: stack.providedHash,
    deslop: projectedDeslopAuthority(applicableDeslopAuthority(
      stack,
      new Set((stack.components || []).map(({ id }) => id)),
    )),
    ...(projectedKnowledge === null
      ? {}
      : { knowledgeHash: projectedKnowledge.knowledgeHash }),
    commands: stack.commands.map(({ kind, label, argv }) => ({
      kind,
      label,
      argv,
    })),
    capabilities: (stack.capabilities || []).map((capability) => ({
      id: capability.id,
      kind: capability.kind,
      subject: capability.subject,
      version: capability.version,
      source: capability.source,
    })),
    executionEnvironments: stack.executionEnvironments.map((environment) => ({
      id: environment.id,
      kind: environment.kind,
      owner: environment.owner,
      components: environment.components,
      dependencies: environment.dependencies,
      constraints: environment.constraints,
      source: environment.source,
      ...(environment.implicit ? { implicit: true } : {}),
    })),
    semanticDefaults: (stack.semanticDefaults || []).map((entry) => ({
      id: entry.id,
      component: entry.component,
      line: entry.line,
    })),
    boundaryHarness: (stack.boundaryHarness || []).map((entry) => ({
      kind: entry.kind,
      component: entry.component,
      line: entry.line,
    })),
    ...(substrate === null ? {} : { substrate }),
  };
  if (['composed', 'ledger'].includes(stack.format)) {
    projection.components = stack.components.map((component) => {
      const componentKnowledge = projectedKnowledge?.components.get(component.id) || null;
      return {
        id: component.id,
        source: component.source,
        seedHash: component.seedHash,
        manifestHash: component.manifestHash || component.seedHash,
        requires: component.requires,
        conflicts: component.conflicts,
        agentSkill: componentKnowledge
          ? componentKnowledge.agentSkill
          : component.agentSkill || null,
        technologyProfile: componentKnowledge
          ? componentKnowledge.technologyProfile
          : component.technologyProfile || null,
        ...(component.substrateStrategy
          ? { substrateStrategy: component.substrateStrategy }
          : {}),
        ...(stack.format === 'composed'
          ? {
            sections: Object.fromEntries(
              Object.entries(stack.componentBlocks)
                .flatMap(([section, blocks]) => {
                  const block = blocks.get(component.id);
                  return block ? [[section, { line: block.line }]] : [];
                }),
            ),
          }
          : {}),
      };
    });
  }
  return projection;
}

function parsedContributionFacts(blocks, parser, { entryLevel = null } = {}) {
  return [...blocks].flatMap(([component, block]) => parser(
    block.content,
    {
      path: STACK_PATH,
      lineOffset: (block.contentLine ?? block.line + 1) - 1,
      ...(entryLevel === null ? {} : { entryLevel }),
      ...(parser === parseStackCapabilities
        ? {
          source: component === 'project'
            ? { kind: 'project' }
            : { kind: 'component', component },
        }
        : { component }),
    },
  ));
}

function composedStack(value) {
  const composed = parseComposedStackSource(value);
  if (!composed) return null;
  const lines = composed.source.split('\n');
  const commands = composed.sections.get('Commands');
  const environment = composed.sections.get('Environment');
  if (composed.layout === 'compact') {
    const capabilities = assertUnambiguousStackCapabilities(
      parsedContributionFacts(
        composed.blocks.capabilities,
        parseStackCapabilities,
      ),
    );
    const environmentContent = environment
      ? normalizedSection(lines.slice(environment.start, environment.end))
      : '';
    return {
      path: STACK_PATH,
      format: 'ledger',
      source: composed.source,
      provided: '',
      environment: environmentContent,
      environmentDeclared: environment !== undefined,
      executionEnvironments: parseExecutionEnvironments({
        composed: true,
        componentBlocks: composed.blocks.executionEnvironments,
        components: composed.components.map((component) => component.id),
      }),
      seeding: '',
      development: '',
      decided: '',
      components: composed.components,
      componentBlocks: composed.blocks,
      capabilities,
      semanticDefaults: [],
      boundaryHarness: [],
      substrate: null,
      bindingDirectives: [],
      commands: commands
        ? parseStackCommandLines(
          lines.slice(commands.start, commands.end),
          {
            path: STACK_PATH,
            lineOffset: commands.start,
            allowComponentHeadings: true,
          },
        )
        : [],
      contextReferences: [],
      providedHash: sha256(''),
      sourceHash: sha256(composed.source),
      catalogResolved: false,
    };
  }
  const context = composed.sections.get('Context');
  const executionEnvironments = parseExecutionEnvironments({
    composed: true,
    componentBlocks: composed.blocks.executionEnvironments,
    components: composed.components.map((component) => component.id),
  });
  const seeding = composed.sections.get('Seeding');
  const development = composed.sections.get('Development');
  const capabilities = assertUnambiguousStackCapabilities(
    parsedContributionFacts(
      composed.blocks.capabilities,
      parseStackCapabilities,
    ),
  );
  const semanticDefaults = parsedContributionFacts(
    composed.blocks.semanticDefaults,
    parseStackSemanticDefaultGuidance,
    { entryLevel: 4 },
  );
  const boundaryHarness = parsedContributionFacts(
    composed.blocks.boundaryHarness,
    parseStackBoundaryHarnessGuidance,
    { entryLevel: 4 },
  );
  const projectDevelopment = composed.blocks.development.get('project') || null;
  const bindingDirectives = parseProjectBindingDirectives(
    projectDevelopment?.content || '',
    projectDevelopment?.contentLine || 0,
  );
  const environmentContent = normalizedSection(lines.slice(
    environment.start,
    environment.end,
  ));
  assertHarnessEnvironmentAuthority(boundaryHarness, environmentContent);
  return {
    path: STACK_PATH,
    format: 'composed',
    source: composed.source,
    provided: composed.provided,
    environment: environmentContent,
    environmentDeclared: true,
    executionEnvironments,
    seeding: normalizedSection(lines.slice(seeding.start, seeding.end)),
    development: normalizedSection(lines.slice(
      development.start,
      development.end,
    )),
    decided: normalizedSection(lines.slice(
      development.start,
      development.end,
    )),
    components: composed.components,
    componentBlocks: composed.blocks,
    capabilities,
    semanticDefaults,
    boundaryHarness,
    substrate: stackSubstrateSelection({ components: composed.components }),
    bindingDirectives,
    commands: parseStackCommandLines(
      lines.slice(commands.start, commands.end),
      {
        path: STACK_PATH,
        lineOffset: commands.start,
        allowComponentHeadings: true,
      },
    ),
    contextReferences: context
      ? parseContextReferenceLines(
        lines.slice(context.start, context.end),
        context.start,
        { allowComponentHeadings: true },
      )
      : [],
    providedHash: sha256(composed.provided),
    sourceHash: sha256(composed.source),
    catalogResolved: true,
  };
}

function manifestMismatch(component, piece, field, expected, actual) {
  throw new GenesisError(
    'STACK_COMPONENT_MANIFEST_MISMATCH',
    `Selected component ${component.id} does not match its package-owned manifest.`,
    {
      path: STACK_PATH,
      component: component.id,
      manifest: piece?.origin || null,
      field,
      expected,
      actual,
    },
  );
}

function resolvedComponentPieces(stack, catalog) {
  return stack.components.map((component) => {
    const piece = catalog.get(component.id);
    if (!piece) {
      throw new GenesisError(
        'STACK_COMPONENT_MANIFEST_MISSING',
        `Selected component ${component.id} has no installed package-owned manifest.`,
        {
          path: STACK_PATH,
          component: component.id,
          source: component.source,
        },
      );
    }
    const checks = [
      ['source', piece.origin, component.source],
      ['manifestHash', piece.sourceHash, component.seedHash],
      ['requires', piece.requires, component.requires],
      ['conflicts', piece.conflicts, component.conflicts],
    ];
    for (const [field, expected, actual] of checks) {
      if (stableJson(expected) !== stableJson(actual)) {
        manifestMismatch(component, piece, field, expected, actual);
      }
    }
    return piece;
  });
}

function resolvedComponentBlocks(stack, pieces) {
  const keys = [
    ...STACK_PIECE_SECTIONS.map(stackPieceSectionKey),
    'context',
  ];
  const blocks = Object.fromEntries(keys.map((key) => [key, new Map()]));
  for (const piece of pieces) {
    for (const name of STACK_PIECE_SECTIONS) {
      const key = stackPieceSectionKey(name);
      const content = piece.contributions[key];
      if (!content) continue;
      blocks[key].set(piece.id, { content, line: 1 });
    }
  }
  for (const key of keys) {
    const project = stack.componentBlocks[key]?.get('project');
    if (project?.content) blocks[key].set('project', { ...project });
  }
  return blocks;
}

export function resolveStackCatalog(stack, catalog) {
  if (stack.format !== 'ledger' || stack.catalogResolved) return stack;
  const pieces = resolvedComponentPieces(stack, catalog);
  const componentBlocks = resolvedComponentBlocks(stack, pieces);
  const components = stack.components.map((component, index) => ({
    ...component,
    manifestHash: component.seedHash,
    agentSkill: pieces[index].agentSkill,
    technologyProfile: pieces[index].technologyProfile,
    substrateStrategy: pieces[index].substrateStrategy,
  }));
  const capabilities = assertUnambiguousStackCapabilities([
    ...pieces.flatMap((piece) => piece.capabilities),
    ...stack.capabilities,
  ]);
  const boundaryHarness = pieces.flatMap((piece) => piece.boundaryHarness);
  const environment = [...componentBlocks.environment.values()]
    .map((block) => block.content)
    .filter(Boolean)
    .join('\n\n');
  assertHarnessEnvironmentAuthority(boundaryHarness, environment);
  return {
    ...stack,
    environment,
    environmentDeclared: true,
    executionEnvironments: parseExecutionEnvironments({
      composed: true,
      componentBlocks: componentBlocks.executionEnvironments,
      components: components.map((component) => component.id),
    }),
    seeding: [...componentBlocks.seeding.values()]
      .map((block) => block.content)
      .filter(Boolean)
      .join('\n\n'),
    development: [...componentBlocks.development.values()]
      .map((block) => block.content)
      .filter(Boolean)
      .join('\n\n'),
    decided: [...componentBlocks.development.values()]
      .map((block) => block.content)
      .filter(Boolean)
      .join('\n\n'),
    components,
    componentBlocks,
    capabilities,
    semanticDefaults: pieces.flatMap((piece) => piece.semanticDefaults),
    boundaryHarness,
    substrate: stackSubstrateSelection({ components }),
    commands: [
      ...pieces.flatMap((piece) => piece.commands.map((command) => ({
        ...command,
        component: piece.id,
      }))),
      ...stack.commands,
    ],
    catalogResolved: true,
  };
}

export async function resolveTechnologyStackSource(value) {
  const stack = parseStackSource(value);
  if (stack.format !== 'ledger') return stack;
  return resolveStackCatalog(stack, await readBuiltinStackCatalog());
}

export function parseStackSource(value) {
  const source = normalizeSource(value);
  const composed = composedStack(source);
  if (composed) return composed;
  const { headings, lines } = headingLines(source);
  if (headings.length === 0) {
    const provided = plainProvided(source);
    if (!provided) {
      throw new GenesisError(
        'STACK_INVALID',
        `${STACK_PATH} must contain the user's application and technology context.`,
        { path: STACK_PATH },
      );
    }
    return {
      path: STACK_PATH,
      format: 'plain',
      source,
      provided,
      environment: '',
      environmentDeclared: false,
      executionEnvironments: parseExecutionEnvironments(),
      seeding: '',
      development: '',
      decided: '',
      components: [],
      componentBlocks: {},
      capabilities: [],
      semanticDefaults: [],
      boundaryHarness: [],
      substrate: null,
      bindingDirectives: [],
      commands: [],
      contextReferences: [],
      providedHash: sha256(provided),
      sourceHash: sha256(source),
    };
  }

  const unexpected = headings.filter((heading) => (
    heading.name !== 'Provided'
    && heading.name !== 'Execution environments'
    && heading.name !== 'Environment'
    && heading.name !== 'Decided'
  ));
  const providedHeadings = headings.filter((heading) => heading.name === 'Provided');
  const environmentHeadings = headings.filter((heading) => heading.name === 'Environment');
  const executionHeadings = headings.filter((heading) => (
    heading.name === 'Execution environments'
  ));
  const decidedHeadings = headings.filter((heading) => heading.name === 'Decided');
  const environmentHeading = environmentHeadings[0] || null;
  const executionHeading = executionHeadings[0] || null;
  const decidedHeading = decidedHeadings[0] || null;
  if (
    unexpected.length > 0
    || providedHeadings.length !== 1
    || environmentHeadings.length > 1
    || executionHeadings.length > 1
    || decidedHeadings.length > 1
    || (
      decidedHeading !== null
      && providedHeadings[0].index > decidedHeading.index
    )
    || (
      executionHeading !== null
      && (
        providedHeadings[0].index > executionHeading.index
        || (
          environmentHeading !== null
          && executionHeading.index > environmentHeading.index
        )
        || (
          decidedHeading !== null
          && executionHeading.index > decidedHeading.index
        )
      )
    )
    || (
      environmentHeading !== null
      && (
        providedHeadings[0].index > environmentHeading.index
        || (
          decidedHeading !== null
          && environmentHeading.index > decidedHeading.index
        )
      )
    )
  ) {
    throw new GenesisError(
      'STACK_INVALID',
      `${STACK_PATH} must contain ## Provided, optional ## Execution environments, optional ## Environment, and optional ## Decided in that order.`,
      {
        path: STACK_PATH,
        headings: headings.map((heading) => heading.name),
      },
    );
  }

  const providedStart = providedHeadings[0].index + 1;
  const environmentStart = environmentHeading === null
    ? null
    : environmentHeading.index + 1;
  const decidedStart = decidedHeading === null
    ? lines.length
    : decidedHeading.index + 1;
  const decidedIndex = decidedHeading?.index ?? lines.length;
  const provided = normalizedSection(lines.slice(
    providedStart,
    executionHeading?.index ?? environmentHeading?.index ?? decidedIndex,
  ));
  const executionContent = executionHeading === null
    ? ''
    : normalizedSection(lines.slice(
      executionHeading.index + 1,
      environmentHeading?.index ?? decidedIndex,
    ));
  const environment = environmentStart === null
    ? ''
    : normalizedSection(lines.slice(environmentStart, decidedIndex));
  const decided = decidedHeading === null
    ? ''
    : normalizedSection(lines.slice(decidedStart));
  const bindingDirectives = decidedHeading === null
    ? []
    : parseProjectBindingDirectives(
      lines.slice(decidedStart).join('\n'),
      decidedStart + 1,
    );
  if (
    !provided
    && source !== STACK_SKELETON_SOURCE
    && source !== LEGACY_STACK_SKELETON_SOURCE
  ) {
    throw new GenesisError(
      'STACK_INVALID',
      `${STACK_PATH} must state at least one user-provided requirement under ## Provided.`,
      { path: STACK_PATH },
    );
  }
  return {
    path: STACK_PATH,
    format: 'structured',
    source,
    provided,
    environment,
    environmentDeclared: environmentHeading !== null,
    executionEnvironments: parseExecutionEnvironments({
      content: executionContent,
      lineOffset: executionHeading?.index + 1 || 0,
    }),
    seeding: '',
    development: decided,
    decided,
    components: [],
    componentBlocks: {},
    capabilities: [],
    semanticDefaults: [],
    boundaryHarness: [],
    substrate: null,
    bindingDirectives,
    commands: parseStackCommands(lines, decidedStart),
    contextReferences: parseContextReferences(lines, decidedStart),
    providedHash: sha256(provided),
    sourceHash: sha256(source),
  };
}

export function stackDecidedSection(stack, name) {
  if (['composed', 'ledger'].includes(stack.format)) {
    const matches = [];
    for (const block of stack.componentBlocks.development.values()) {
      const { headings, lines } = scanMarkdownHeadings(block.content);
      const heading = headings.find((candidate) => (
        candidate.name === name && candidate.level === 4
      ));
      if (!heading) continue;
      const following = headings.find((candidate) => (
        candidate.index > heading.index
        && candidate.level <= heading.level
      ));
      const content = normalizedSection(lines.slice(
        heading.index + 1,
        following?.index ?? lines.length,
      ));
      if (content) matches.push(content);
    }
    return matches.length > 0 ? matches.join('\n\n') : null;
  }
  if (stack.format !== 'structured') return null;
  const lines = stack.source.split('\n');
  const headings = structuralHeadings(lines);
  const decided = headings.find((heading) => (
    heading.level === 2 && heading.name === 'Decided'
  ));
  if (!decided) return null;
  const section = decidedSection(
    lines,
    decided.index + 1,
    name,
    (message, line) => {
      throw new GenesisError('STACK_INVALID', message, {
        path: STACK_PATH,
        ...(line === undefined ? {} : { line }),
      });
    },
  );
  if (!section) return null;
  return normalizedSection(lines.slice(section.start, section.end)) || null;
}

async function readTechnologyStackFile(projectRoot, {
  required = true,
  resolveCatalog = true,
} = {}) {
  const state = await pathState(path.join(projectRoot, STACK_PATH));
  if (!state.exists) {
    if (!required) return null;
    throw new GenesisError(
      'STACK_REQUIRED',
      `Genesis requires ${STACK_PATH}. The user or project agent must provide it before compilation.`,
      {
        path: STACK_PATH,
        guidance: `Create ${STACK_PATH} with the selected component ledger, or run genesis stack add <piece...>. Application meaning belongs in genesis/blueprint.md.`,
      },
    );
  }
  if (state.symlink || state.special) {
    throw new GenesisError(
      'STACK_INVALID',
      `${STACK_PATH} must be a regular project file.`,
      { path: STACK_PATH },
    );
  }
  const source = (
    await readRegularFileInside(projectRoot, STACK_PATH, 'STACK_INVALID', 1024 * 1024)
  ).toString('utf8');
  const stack = resolveCatalog
    ? await resolveTechnologyStackSource(source)
    : parseStackSource(source);
  const contextFiles = await resolveContextFiles(
    projectRoot,
    stack.contextReferences,
  );
  return {
    ...stack,
    contextFiles,
    contextHash: sha256(stableJson(contextFiles.map((file) => ({
      label: file.label,
      path: file.path,
      sourceHash: file.sourceHash,
    })))),
  };
}

export function readUnresolvedTechnologyStack(
  projectRoot,
  { required = true } = {},
) {
  return readTechnologyStackFile(projectRoot, {
    required,
    resolveCatalog: false,
  });
}

export function readTechnologyStack(projectRoot, { required = true } = {}) {
  return readTechnologyStackFile(projectRoot, { required });
}

export function assertSuppliedStackUnchanged(previous, current, {
  allowNewComponents = false,
} = {}) {
  const before = typeof previous === 'string' ? parseStackSource(previous) : previous;
  const after = typeof current === 'string' ? parseStackSource(current) : current;
  if (before.provided !== after.provided) {
    throw new GenesisError(
      'STACK_PROVIDED_CHANGED',
      'Genesis initialization must preserve the user-owned ## Provided stack requirements.',
      {
        path: STACK_PATH,
        expectedProvidedHash: before.providedHash,
        actualProvidedHash: after.providedHash,
      },
    );
  }
  if (['composed', 'ledger'].includes(before.format)) {
    if (!['composed', 'ledger'].includes(after.format)) {
      throw new GenesisError(
        'STACK_COMPONENTS_CHANGED',
        'Genesis must preserve the composed stack and its component ledger.',
        {
          path: STACK_PATH,
          expectedFormat: before.format,
          actualFormat: after.format,
        },
      );
    }
    const actual = new Map(after.components.map((component) => [
      component.id,
      component,
    ]));
    const missingOrChanged = before.components.filter((component) => {
      const observed = actual.get(component.id);
      return (
        !observed
        || observed.source !== component.source
        || observed.seedHash !== component.seedHash
        || JSON.stringify(observed.requires) !== JSON.stringify(component.requires)
        || JSON.stringify(observed.conflicts) !== JSON.stringify(component.conflicts)
      );
    });
    const expectedIds = before.components.map((component) => component.id);
    const actualIds = after.components.map((component) => component.id);
    const ledgerChanged = (
      missingOrChanged.length > 0
      || (
        !allowNewComponents
        && JSON.stringify(expectedIds) !== JSON.stringify(actualIds)
      )
    );
    if (ledgerChanged) {
      throw new GenesisError(
        'STACK_COMPONENTS_CHANGED',
        allowNewComponents
          ? 'Genesis must preserve every installed component and its seed provenance.'
          : 'Genesis must preserve the complete component ledger exactly.',
        {
          path: STACK_PATH,
          expected: expectedIds,
          actual: actualIds,
          changed: missingOrChanged.map((component) => component.id),
        },
      );
    }
  }
  const beforeEnvironment = ['composed', 'ledger'].includes(before.format)
    ? before.componentBlocks.environment.get('project')?.content || ''
    : before.environment;
  const afterEnvironment = ['composed', 'ledger'].includes(after.format)
    ? after.componentBlocks.environment.get('project')?.content || ''
    : after.environment;
  if (
    beforeEnvironment
    && (
      !after.environmentDeclared
      || !afterEnvironment.includes(beforeEnvironment)
    )
  ) {
    throw new GenesisError(
      'STACK_ENVIRONMENT_CHANGED',
      'Genesis must preserve supplied ## Environment entries exactly; it may only add missing declarations.',
      {
        path: STACK_PATH,
        expectedEnvironmentHash: sha256(beforeEnvironment),
        actualEnvironmentHash: sha256(afterEnvironment),
      },
    );
  }
  const expectedReferences = before.contextReferences || [];
  const actualReferences = after.contextReferences || [];
  const missingReferences = expectedReferences.filter((expected) => (
    !actualReferences.some((actual) => (
      actual.label === expected.label && actual.path === expected.path
    ))
  ));
  if (missingReferences.length > 0) {
    throw new GenesisError(
      'STACK_CONTEXT_CHANGED',
      'Genesis initialization must preserve supplied stack Context references.',
      {
        path: STACK_PATH,
        missingReferences: missingReferences.map(({ label, path: contextPath }) => ({
          label,
          path: contextPath,
        })),
      },
    );
  }
  return after;
}
