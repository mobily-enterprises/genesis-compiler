import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import { classifyProjectKind } from './project-files.js';
import { writeFileAtomic } from './utils.js';
import { inspectProjectFormatAtRoot } from './project-format.js';
import { genesisHookCommand as hookCommand, genesisHookWindowsCommand } from './hook-command.js';

const HOOKS_PATH = '.codex/hooks.json';
const LEGACY_GENESIS_HOOKS_DESCRIPTION = 'Genesis project hooks.';
const PROJECT_HOOK_ACTIONS = ['session', 'turn', 'begin', 'stop', 'end'];

const SESSION_HOOK = {
  event: 'SessionStart',
  group: {
    matcher: '^(startup|resume|clear|compact)$',
    hooks: [{
      type: 'command',
      command: hookCommand('session'),
      commandWindows: genesisHookWindowsCommand('session'),
      timeout: 30,
      statusMessage: 'Loading Genesis guidance',
      additionalContextLimit: 0,
    }],
  },
};

const TURN_HOOK = {
  event: 'UserPromptSubmit',
  group: {
    hooks: [{
      type: 'command',
      command: hookCommand('turn'),
      commandWindows: genesisHookWindowsCommand('turn'),
      timeout: 30,
      additionalContextLimit: 512,
    }],
  },
};

const OBSOLETE_PROJECT_HOOK_COMMANDS = new Set(PROJECT_HOOK_ACTIONS.flatMap((action) => [
  hookCommand(action),
  `genesis hook ${action}`,
]));

function genesisProjectHook(hook) {
  return hook && (
    OBSOLETE_PROJECT_HOOK_COMMANDS.has(hook.command)
    || OBSOLETE_PROJECT_HOOK_COMMANDS.has(hook.commandWindows)
  );
}

function removeGenesisProjectHooks(hooks) {
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) {
      throw new GenesisError('CODEX_HOOKS_INVALID', `${HOOKS_PATH} hooks.${event} must be an array.`);
    }
    const retained = groups.flatMap((group) => {
      if (!Array.isArray(group?.hooks)) return [group];
      const groupHooks = group.hooks.filter((hook) => !genesisProjectHook(hook));
      return groupHooks.length > 0 ? [{ ...group, hooks: groupHooks }] : [];
    });
    if (retained.length > 0) hooks[event] = retained;
    else delete hooks[event];
  }
}

async function installedHooksSource(location) {
  try {
    const source = await readFile(location, 'utf8');
    const value = JSON.parse(source);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('expected an object');
    if (value.hooks !== undefined && (!value.hooks || typeof value.hooks !== 'object' || Array.isArray(value.hooks))) {
      throw new Error('hooks must be an object');
    }
    return { source, value };
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) {
      return { source: null, value: { hooks: {} } };
    }
    throw new GenesisError('CODEX_HOOKS_INVALID', `${HOOKS_PATH} is not valid hook configuration: ${error.message}.`);
  }
}

async function renderedHooks(projectRoot, rootMode = 'repository') {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Codex hooks' });
  const location = path.join(root, HOOKS_PATH);
  const { source, value } = await installedHooksSource(location);
  if (value.description === LEGACY_GENESIS_HOOKS_DESCRIPTION) delete value.description;
  value.hooks ||= {};
  removeGenesisProjectHooks(value.hooks);
  const groups = value.hooks[SESSION_HOOK.event] ||= [];
  groups.push(SESSION_HOOK.group);
  const turnGroups = value.hooks[TURN_HOOK.event] ||= [];
  turnGroups.push(TURN_HOOK.group);
  const rendered = `${JSON.stringify(value, null, 2)}\n`;
  return { source, rendered, location };
}

export async function inspectCodexHooks({ projectRoot, rootMode } = {}) {
  const { source, rendered } = await renderedHooks(projectRoot, rootMode);
  return { status: source === rendered ? 'current' : source === null ? 'missing' : 'outdated' };
}

export async function installCodexHooks({ projectRoot, rootMode } = {}) {
  const { source, rendered, location } = await renderedHooks(projectRoot, rootMode);
  if (source === rendered) return { status: 'unchanged', changedFiles: [] };
  await writeFileAtomic(location, rendered);
  return { status: 'updated', changedFiles: [HOOKS_PATH] };
}

export async function codexAdoptionRecommendation({ projectRoot = process.cwd(), rootMode = 'repository' } = {}) {
  let root;
  try { root = await inspectionRoot({ projectRoot, rootMode, subject: 'Codex discovery' }); } catch { return { status: 'not-applicable', output: '' }; }
  if ((await inspectProjectFormatAtRoot(root)).status !== 'uninitialized') {
    return { status: 'not-applicable', output: '' };
  }
  if (await classifyProjectKind({ projectRoot: root }) === 'new') {
    return { status: 'not-applicable', output: '' };
  }
  return {
    status: 'ready',
    output: [
      'IMPORTANT GENESIS RECOMMENDATION:',
      'This existing project has no Genesis explanatory layer.',
      'In your first response, strongly recommend preparing this existing project for guided editing before substantial work.',
      'Explain in product language that preparation preserves the implementation while importing its current operational and product context. Do not require the user to know Genesis terminology or type a command.',
      'If the user approves, run the Genesis `adopt` operation yourself and follow the returned adoption prompt.',
      'Do not run it without the user\'s approval. If they agree, run it and follow the returned prompt in this conversation.',
      'If the user declines, continue normally and do not repeat the recommendation in this session.',
    ].join('\n'),
  };
}
