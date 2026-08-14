import path from 'node:path';

import { GenesisError } from './errors.js';
import { normalizeSource } from './utils.js';

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const LAUNCH_FENCE = /^```json genesis-launch[ \t]*\n([\s\S]*?)\n```$/u;
const LAUNCH_KEYS = new Set(['targets', 'version']);
const PLACEHOLDER = /\{([a-z][a-z0-9-]*)\}/gu;
const TARGET_KEYS = new Set([
  'default',
  'id',
  'label',
  'preferredPort',
  'runtimeRequirements',
  'steps',
  'urlPath',
  'workdir',
]);
const STEP_KEYS = new Set(['argv', 'label', 'role']);

function invalid(launchPath, message, details = {}) {
  throw new GenesisError('STACK_LAUNCH_INVALID', message, {
    path: launchPath,
    ...details,
  });
}

function plainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function assertOnlyKeys(value, allowed, launchPath, label) {
  const unknown = Object.keys(value).filter((key) => !allowed.has(key));
  if (unknown.length > 0) {
    invalid(launchPath, `${label} contains unknown field${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}.`);
  }
}

function text(value, launchPath, label) {
  if (typeof value !== 'string' || !value.trim() || /[\0\r\n]/u.test(value)) {
    invalid(launchPath, `${label} must be one non-empty line.`);
  }
  return value.trim();
}

function id(value, launchPath, label) {
  const normalized = text(value, launchPath, label);
  if (!ID_PATTERN.test(normalized)) {
    invalid(launchPath, `${label} must use lowercase letters, digits, and single hyphens.`);
  }
  return normalized;
}

function workdir(value, launchPath) {
  if (value === undefined) return '.';
  const normalized = text(value, launchPath, 'Launch target workdir');
  if (
    normalized.includes('\\')
    || path.posix.isAbsolute(normalized)
    || path.posix.normalize(normalized) !== normalized
    || normalized.split('/').some((part) => !part || part === '..')
  ) {
    invalid(launchPath, 'Launch target workdir must be a canonical project-relative directory.');
  }
  return normalized;
}

function urlPath(value, launchPath) {
  if (value === undefined) return '/';
  const normalized = text(value, launchPath, 'Launch target urlPath');
  if (
    !normalized.startsWith('/')
    || normalized.startsWith('//')
    || /[\\?#]/u.test(normalized)
  ) {
    invalid(launchPath, 'Launch target urlPath must be an application path beginning with one slash.');
  }
  return normalized;
}

function preferredPort(value, launchPath) {
  if (value === undefined) return null;
  if (!Number.isInteger(value) || value < 1024 || value > 65535) {
    invalid(launchPath, 'Launch target preferredPort must be an integer from 1024 through 65535.');
  }
  return value;
}

function runtimeRequirements(value, launchPath) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    invalid(launchPath, 'Launch target runtimeRequirements must be an array of technology ids.');
  }
  const requirements = value.map((entry) => id(entry, launchPath, 'Launch runtime requirement'));
  if (new Set(requirements).size !== requirements.length) {
    invalid(launchPath, 'Launch target runtimeRequirements contains a duplicate technology id.');
  }
  return requirements;
}

function argv(value, launchPath) {
  if (!Array.isArray(value) || value.length === 0) {
    invalid(launchPath, 'Every launch step needs a non-empty argv array.');
  }
  const values = value.map((entry) => {
    if (typeof entry !== 'string' || !entry || entry.includes('\0')) {
      invalid(launchPath, 'Every launch argv entry must be a non-empty string without NUL bytes.');
    }
    if ([...entry.matchAll(PLACEHOLDER)].some((match) => !['host', 'port'].includes(match[1]))) {
      invalid(launchPath, 'Launch argv supports only {host} and {port} placeholders.');
    }
    return entry;
  });
  const command = values[0];
  if (
    /\s/u.test(command)
    || /[{}]/u.test(command)
    || path.isAbsolute(command)
    || command.split(/[\\/]/u).includes('..')
  ) {
    invalid(launchPath, 'A launch executable must be a PATH name or project-relative path without traversal.');
  }
  return values;
}

function launchStep(value, launchPath, targetId, index) {
  if (!plainObject(value)) {
    invalid(launchPath, `Launch target ${targetId} step ${index + 1} must be an object.`);
  }
  assertOnlyKeys(value, STEP_KEYS, launchPath, `Launch target ${targetId} step ${index + 1}`);
  const role = value.role === undefined ? 'prepare' : text(value.role, launchPath, 'Launch step role');
  if (!['prepare', 'server'].includes(role)) {
    invalid(launchPath, 'Launch step role must be prepare or server.');
  }
  return {
    label: text(value.label, launchPath, 'Launch step label'),
    argv: argv(value.argv, launchPath),
    role,
  };
}

function launchTarget(value, launchPath, index) {
  if (!plainObject(value)) {
    invalid(launchPath, `Launch target ${index + 1} must be an object.`);
  }
  assertOnlyKeys(value, TARGET_KEYS, launchPath, `Launch target ${index + 1}`);
  const targetId = id(value.id, launchPath, 'Launch target id');
  if (value.default !== undefined && typeof value.default !== 'boolean') {
    invalid(launchPath, `Launch target ${targetId} default must be a boolean.`);
  }
  if (!Array.isArray(value.steps) || value.steps.length === 0) {
    invalid(launchPath, `Launch target ${targetId} needs at least one step.`);
  }
  const steps = value.steps.map((step, stepIndex) => launchStep(step, launchPath, targetId, stepIndex));
  const serverSteps = steps.filter(({ role }) => role === 'server');
  if (serverSteps.length !== 1 || steps.at(-1).role !== 'server') {
    invalid(launchPath, `Launch target ${targetId} needs exactly one final server step.`);
  }
  return {
    id: targetId,
    label: text(value.label, launchPath, 'Launch target label'),
    default: value.default === true,
    workdir: workdir(value.workdir, launchPath),
    preferredPort: preferredPort(value.preferredPort, launchPath),
    urlPath: urlPath(value.urlPath, launchPath),
    runtimeRequirements: runtimeRequirements(value.runtimeRequirements, launchPath),
    steps,
  };
}

export function parseStackLaunchLines(lines, {
  path: launchPath = 'stack launch',
} = {}) {
  if (lines === undefined) return null;
  const source = normalizeSource((Array.isArray(lines) ? lines : []).join('\n')).trim();
  const fence = source.match(LAUNCH_FENCE);
  if (!fence) {
    invalid(launchPath, '## Launch must contain exactly one `json genesis-launch` fenced object.');
  }
  let parsed;
  try {
    parsed = JSON.parse(fence[1]);
  } catch (error) {
    invalid(launchPath, `Launch contract is invalid JSON: ${error.message}`);
  }
  if (!plainObject(parsed)) invalid(launchPath, 'Launch contract must be an object.');
  assertOnlyKeys(parsed, LAUNCH_KEYS, launchPath, 'Launch contract');
  if (parsed.version !== 1 || !Array.isArray(parsed.targets)) {
    invalid(launchPath, 'Launch contract needs version 1 and a targets array.');
  }
  const targets = parsed.targets.map((target, index) => launchTarget(target, launchPath, index));
  const ids = targets.map((target) => target.id);
  if (new Set(ids).size !== ids.length) invalid(launchPath, 'Launch contract contains a duplicate target id.');
  if (targets.filter((target) => target.default).length > 1) {
    invalid(launchPath, 'Launch contract may declare at most one default target.');
  }
  return { version: 1, targets };
}

export function composeStackLaunchTargets(components, projectLaunch) {
  if (projectLaunch) {
    return projectLaunch.targets.map((target) => ({ ...target, source: 'project' }));
  }
  const targets = components.flatMap((component) => (
    (component.launchTargets || []).map((target) => ({
      ...target,
      source: `component:${component.id}`,
    }))
  ));
  const sourcesById = new Map();
  for (const target of targets) {
    const previous = sourcesById.get(target.id);
    if (previous) {
      invalid(
        'selected Stack components',
        `Selected Stack components provide duplicate launch target ${target.id}.`,
        { sources: [previous, target.source], target: target.id },
      );
    }
    sourcesById.set(target.id, target.source);
  }
  if (targets.filter((target) => target.default).length > 1) {
    invalid('selected Stack components', 'Selected Stack components provide more than one default launch target.');
  }
  return targets;
}
