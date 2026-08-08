import { GenesisError } from './errors.js';
import { scanMarkdownHeadings } from './markdown.js';

const ENVIRONMENT_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const ENVIRONMENT_KINDS = new Set([
  'browser',
  'build-tool',
  'command-line',
  'embedded',
  'library-host',
  'plugin-host',
  'project',
  'runtime',
  'server',
  'universal',
  'worker',
]);
const DEPENDENCY_MODES = new Set(['build', 'in-process', 'transport']);

function invalid(message, details = {}) {
  throw new GenesisError('STACK_EXECUTION_ENVIRONMENTS_INVALID', message, {
    path: 'genesis/stack.md',
    ...details,
  });
}

function parseComponents(entry, owner, availableComponents) {
  if (!entry) {
    if (owner !== 'project') return [owner];
    return [...availableComponents];
  }
  const match = entry.source.match(
    /^- Components: (none|`[a-z0-9]+(?:-[a-z0-9]+)*`(?:, `[a-z0-9]+(?:-[a-z0-9]+)*`)*)\.$/u,
  );
  if (!match) {
    invalid('Environment components use `- Components: `piece`, `piece`.` or `- Components: none.`.', {
      line: entry.line,
      observed: entry.source,
    });
  }
  const components = match[1] === 'none'
    ? []
    : [...match[1].matchAll(/`([^`]+)`/gu)].map((value) => value[1]);
  const duplicate = components.find((component, index) => (
    components.indexOf(component) !== index
  ));
  if (duplicate) {
    invalid('An execution environment names a stack component more than once.', {
      component: duplicate,
      line: entry.line,
    });
  }
  const unknown = components.filter((component) => !availableComponents.has(component));
  if (unknown.length > 0) {
    invalid('An execution environment refers to an uninstalled stack component.', {
      components: unknown,
      line: entry.line,
    });
  }
  if (owner !== 'project' && !components.includes(owner)) {
    invalid('A component-owned execution environment must include its owning stack component.', {
      environmentOwner: owner,
      line: entry.line,
    });
  }
  return components;
}

function parseEnvironmentBlock(
  content,
  owner,
  lineOffset = 0,
  availableComponents = new Set(),
) {
  const { headings, lines } = scanMarkdownHeadings(content);
  const declarations = headings.filter((heading) => (
    (heading.level === 3 || heading.level === 4)
    && /^`[^`]+`$/u.test(heading.name)
  ));
  const values = [];
  for (const heading of declarations) {
    const id = heading.name.slice(1, -1);
    if (!ENVIRONMENT_ID.test(id)) {
      invalid('Execution-environment ids use lowercase letters, digits, and single hyphens.', {
        environment: id,
        line: lineOffset + heading.index + 1,
      });
    }
    const next = headings.find((candidate) => (
      candidate.index > heading.index && candidate.level <= heading.level
    ));
    const end = next?.index ?? lines.length;
    const body = lines.slice(heading.index + 1, end)
      .map((line, index) => ({
        source: line,
        line: lineOffset + heading.index + index + 2,
      }))
      .filter((entry) => entry.source.trim());
    const kindEntries = body.filter((entry) => (
      /^- Kind: `[^`]+`\.$/u.test(entry.source)
    ));
    if (kindEntries.length !== 1) {
      invalid('Every execution environment requires exactly one `- Kind: `kind`.` entry.', {
        environment: id,
        line: lineOffset + heading.index + 1,
      });
    }
    const kind = kindEntries[0].source.match(/^-\s+Kind: `([^`]+)`\.$/u)?.[1];
    if (!ENVIRONMENT_KINDS.has(kind)) {
      invalid('Execution environment has an unsupported kind.', {
        environment: id,
        kind,
        supported: [...ENVIRONMENT_KINDS].sort(),
        line: kindEntries[0].line,
      });
    }
    const dependencies = [];
    for (const entry of body) {
      if (!entry.source.startsWith('- May use:')) continue;
      const match = entry.source.match(
        /^- May use: `([a-z][a-z0-9]*(?:-[a-z0-9]+)*)` via `(build|in-process|transport)`\.$/u,
      );
      if (!match || !DEPENDENCY_MODES.has(match[2])) {
        invalid('Environment dependencies use `- May use: `environment` via `mode`.`.', {
          environment: id,
          line: entry.line,
          observed: entry.source,
        });
      }
      if (match[1] === id) {
        invalid('An execution environment cannot declare a dependency on itself.', {
          environment: id,
          line: entry.line,
        });
      }
      dependencies.push({
        environment: match[1],
        mode: match[2],
      });
    }
    const componentEntries = body.filter((entry) => (
      entry.source.startsWith('- Components:')
    ));
    if (componentEntries.length > 1) {
      invalid('An execution environment may declare applicable components only once.', {
        environment: id,
        lines: componentEntries.map((entry) => entry.line),
      });
    }
    const components = parseComponents(
      componentEntries[0],
      owner,
      availableComponents,
    );
    const duplicate = dependencies.find((dependency, index) => (
      dependencies.findIndex((candidate) => (
        candidate.environment === dependency.environment
      )) !== index
    ));
    if (duplicate) {
      const modes = dependencies
        .filter((candidate) => candidate.environment === duplicate.environment)
        .map((candidate) => candidate.mode);
      invalid(
        new Set(modes).size === 1
          ? 'An execution-environment dependency is declared more than once.'
          : 'One execution environment assigns conflicting modes to a dependency.',
        {
        environment: id,
        dependency: duplicate,
        modes,
        },
      );
    }
    values.push({
      id,
      kind,
      owner,
      components,
      dependencies,
      constraints: body
        .filter((entry) => (
          entry !== kindEntries[0]
          && !entry.source.startsWith('- May use:')
          && !entry.source.startsWith('- Components:')
        ))
        .map((entry) => entry.source),
      source: { line: lineOffset + heading.index + 1 },
    });
  }
  const nonDeclarationContent = lines.some((line, index) => (
    line.trim()
    && !headings.some((heading) => heading.index === index)
    && !declarations.some((heading) => {
      const next = headings.find((candidate) => (
        candidate.index > heading.index && candidate.level <= heading.level
      ));
      return index > heading.index && index < (next?.index ?? lines.length);
    })
  ));
  if (nonDeclarationContent) {
    invalid('Execution-environment content must be nested under a backticked environment heading.', {
      owner,
    });
  }
  return values;
}

export function parseExecutionEnvironments({
  composed = false,
  componentBlocks = null,
  components = [],
  content = '',
  lineOffset = 0,
} = {}) {
  const fragments = [];
  const availableComponents = new Set(components);
  if (composed) {
    for (const [owner, block] of componentBlocks || []) {
      fragments.push(...parseEnvironmentBlock(
        block.content,
        owner,
        (block.line || 1) - 1,
        availableComponents,
      ));
    }
  } else if (content.trim()) {
    fragments.push(...parseEnvironmentBlock(
      content,
      'project',
      lineOffset,
      availableComponents,
    ));
  }
  if (fragments.length === 0) {
    return [{
      id: 'project',
      kind: 'project',
      owner: 'project',
      components: [...availableComponents],
      dependencies: [],
      constraints: [],
      source: null,
      implicit: true,
    }];
  }
  const merged = new Map();
  const contributors = new Map();
  for (const fragment of fragments) {
    const owners = contributors.get(fragment.id) || [];
    if (owners.includes(fragment.owner)) {
      invalid('One stack contribution declares an execution environment more than once.', {
        environment: fragment.id,
        owner: fragment.owner,
      });
    }
    contributors.set(fragment.id, [...owners, fragment.owner]);
    const existing = merged.get(fragment.id);
    if (!existing) {
      merged.set(fragment.id, {
        ...fragment,
        components: [...fragment.components],
        dependencies: [...fragment.dependencies],
        constraints: [...fragment.constraints],
      });
      continue;
    }
    if (existing.kind !== fragment.kind) {
      invalid('Execution-environment contributions disagree about their runtime kind.', {
        environment: fragment.id,
        contributors: [...owners, fragment.owner],
        kinds: [existing.kind, fragment.kind],
      });
    }
    for (const dependency of fragment.dependencies) {
      const prior = existing.dependencies.find((entry) => (
        entry.environment === dependency.environment
      ));
      if (prior && prior.mode !== dependency.mode) {
        invalid('Execution-environment contributions disagree about a dependency mode.', {
          environment: fragment.id,
          dependency: dependency.environment,
          modes: [prior.mode, dependency.mode],
        });
      }
      if (!prior) existing.dependencies.push(dependency);
    }
    for (const component of fragment.components) {
      if (!existing.components.includes(component)) {
        existing.components.push(component);
      }
    }
    for (const constraint of fragment.constraints) {
      if (!existing.constraints.includes(constraint)) {
        existing.constraints.push(constraint);
      }
    }
    existing.owner = 'project';
  }
  const environments = [...merged.values()];
  const ids = new Set(environments.map((environment) => environment.id));
  const byId = new Map(environments.map((environment) => [
    environment.id,
    environment,
  ]));
  for (const environment of environments) {
    const missing = environment.dependencies.filter((dependency) => (
      !ids.has(dependency.environment)
    ));
    if (missing.length > 0) {
      invalid('Execution environment depends on an undeclared environment.', {
        environment: environment.id,
        missing,
      });
    }
    const unsafeBrowserDependencies = environment.kind === 'browser'
      ? environment.dependencies.filter((dependency) => (
        dependency.mode === 'in-process'
        && byId.get(dependency.environment)?.kind !== 'universal'
      ))
      : [];
    if (unsafeBrowserDependencies.length > 0) {
      invalid(
        'A browser environment may use only a universal environment in-process.',
        {
          environment: environment.id,
          dependencies: unsafeBrowserDependencies.map((dependency) => ({
            ...dependency,
            kind: byId.get(dependency.environment)?.kind || null,
          })),
        },
      );
    }
    const unsafeUniversalDependencies = environment.kind === 'universal'
      ? environment.dependencies.filter((dependency) => (
        dependency.mode === 'in-process'
        && byId.get(dependency.environment)?.kind !== 'universal'
      ))
      : [];
    if (unsafeUniversalDependencies.length > 0) {
      invalid(
        'A universal environment may use only another universal environment in-process.',
        {
          environment: environment.id,
          dependencies: unsafeUniversalDependencies.map((dependency) => ({
            ...dependency,
            kind: byId.get(dependency.environment)?.kind || null,
          })),
        },
      );
    }
  }
  return environments.sort((left, right) => left.id.localeCompare(right.id));
}

export function executionEnvironment(stack, id) {
  return (stack.executionEnvironments || []).find((item) => item.id === id) || null;
}

export function assertEnvironmentDependency(stack, fromId, toId) {
  if (fromId === toId) return { mode: 'in-process' };
  const from = executionEnvironment(stack, fromId);
  const to = executionEnvironment(stack, toId);
  if (!from || !to) {
    throw new GenesisError(
      'REALIZATION_ENVIRONMENT_MISSING',
      'A Program dependency refers to a missing execution environment.',
      { fromEnvironment: fromId, toEnvironment: toId },
    );
  }
  const dependency = from.dependencies.find((item) => item.environment === toId);
  if (!dependency) {
    throw new GenesisError(
      'IMPOSSIBLE_ENVIRONMENT_DEPENDENCY',
      `Execution environment ${fromId} may not depend on ${toId}.`,
      { fromEnvironment: fromId, toEnvironment: toId },
    );
  }
  return dependency;
}
