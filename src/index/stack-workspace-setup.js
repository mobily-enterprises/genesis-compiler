import { GenesisError } from './errors.js';
import {
  isCanonicalProjectWorkdir,
  isSafeProcessExecutable,
  parseBacktickedArguments,
} from './stack-process.js';

const PREPARE_LINE = /^- Prepare `([^`\r\n]+)` with (.+?):[ \t]+(.+)$/u;
const RUNTIME_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const READY_WHEN_SUFFIX = /^(.*?)[ \t]+when `([^`\r\n]+)` exists$/u;
const OPTIONAL_WHEN_SUFFIX = /^(.*?)[ \t]+if `([^`\r\n]+)` exists$/u;
const WORKDIR_SUFFIX = /^(.*?)[ \t]+in `([^`\r\n]+)`$/u;

function invalid(setupPath, message, line, details = {}) {
  throw new GenesisError('STACK_WORKSPACE_SETUP_INVALID', message, {
    path: setupPath,
    ...(line === undefined ? {} : { line }),
    ...details,
  });
}

function parseRuntimeRequirements(source, setupPath, line) {
  const runtimes = parseBacktickedArguments(source);
  if (!runtimes) {
    invalid(
      setupPath,
      'Workspace setup runtimes must be separate backticked technology ids.',
      line,
    );
  }
  const normalized = runtimes.map((runtime) => {
    if (!RUNTIME_ID.test(runtime)) {
      invalid(
        setupPath,
        'Workspace setup runtimes must use lowercase letters, digits, and single hyphens.',
        line,
        { runtime },
      );
    }
    return runtime;
  });
  if (new Set(normalized).size !== normalized.length) {
    invalid(setupPath, 'A Workspace setup step contains a duplicate runtime.', line);
  }
  return normalized;
}

export function parseStackWorkspaceSetupLines(lines, {
  path: setupPath = 'stack workspace setup',
} = {}) {
  if (lines === undefined) return null;
  const entries = lines.map((line) => line.trim()).filter(Boolean);
  if (entries.length === 1 && entries[0] === '- Nothing.') return [];
  const steps = [];
  for (let index = 0; index < lines.length; index += 1) {
    const source = lines[index].trim();
    if (!source) continue;
    const line = index + 1;
    const entry = source.match(PREPARE_LINE);
    if (!entry) {
      invalid(
        setupPath,
        'Every Workspace setup entry must use `- Prepare `label` with `runtime` [in `workdir`] [when|if `path` exists]: `command` `argument`...`.',
        line,
        { observed: source },
      );
    }
    const label = entry[1].trim();
    if (!label || /[\0\r\n]/u.test(label)) {
      invalid(setupPath, 'Workspace setup labels must be non-empty single lines.', line);
    }
    const readyEntry = entry[2].match(READY_WHEN_SUFFIX);
    const optionalEntry = readyEntry ? null : entry[2].match(OPTIONAL_WHEN_SUFFIX);
    const setupSource = readyEntry ? readyEntry[1] : optionalEntry ? optionalEntry[1] : entry[2];
    const readyWhen = readyEntry ? readyEntry[2] : '';
    const runWhen = optionalEntry ? optionalEntry[2] : '';
    if ((readyWhen || runWhen) && ((readyWhen || runWhen) === '.' || !isCanonicalProjectWorkdir(readyWhen || runWhen))) {
      invalid(
        setupPath,
        'Workspace setup readiness paths must be canonical project-relative paths.',
        line,
      );
    }
    const workdirEntry = setupSource.match(WORKDIR_SUFFIX);
    const runtimeSource = workdirEntry ? workdirEntry[1] : setupSource;
    const workdir = workdirEntry ? workdirEntry[2] : '.';
    if (!isCanonicalProjectWorkdir(workdir)) {
      invalid(setupPath, 'Workspace setup workdir must be a canonical project-relative directory.', line);
    }
    const argv = parseBacktickedArguments(entry[3]);
    if (!argv || argv.some((value) => value.includes('\0')) || !isSafeProcessExecutable(argv[0])) {
      invalid(
        setupPath,
        'Workspace setup command and arguments must be separate non-empty backticked values with a safe executable.',
        line,
      );
    }
    steps.push({
      label,
      argv,
      runtimeRequirements: parseRuntimeRequirements(runtimeSource, setupPath, line),
      workdir,
      ...(readyWhen ? { readyWhen } : {}),
      ...(runWhen ? { runWhen } : {}),
    });
  }
  if (steps.length === 0) {
    invalid(setupPath, '## Workspace setup needs at least one Prepare entry.');
  }
  return steps;
}

export function composeStackWorkspaceSetup(components, projectSteps) {
  if (projectSteps !== null) return { source: 'project', steps: projectSteps, diagnostics: [] };
  const declarations = components
    .filter((component) => component.workspaceSetupSteps.length > 0)
    .map((component) => ({
      source: `component:${component.id}`,
      steps: component.workspaceSetupSteps,
    }));
  if (declarations.length === 0) return { source: null, steps: [], diagnostics: [] };
  if (declarations.length === 1) return { ...declarations[0], diagnostics: [] };
  const sources = declarations.map(({ source }) => source).sort();
  return {
    source: null,
    steps: [],
    diagnostics: [{
      code: 'STACK_WORKSPACE_SETUP_AMBIGUOUS',
      message: `Selected Stack components provide competing Workspace setup recipes: ${sources.join(', ')}. Add one project ## Workspace setup section to choose the exact recipe.`,
      details: { sources },
    }],
  };
}
