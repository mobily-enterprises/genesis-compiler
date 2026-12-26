import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readlink, rename, rm, symlink } from 'node:fs/promises';
import path from 'node:path';

import { CLAUDE_SESSION_PARTS } from './claude-session.js';
import { GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import { genesisHookCommand } from './hook-command.js';
import { isAtomicTemporary, readRegularFile, writeFileAtomic } from './utils.js';

const SETTINGS_PATH = '.claude/settings.json';
// One hook per part, sized from the guide's cap and the host's bound; an earlier release's fewer parts are among them.
const SESSION_COMMANDS = Array.from({ length: CLAUDE_SESSION_PARTS }, (_, index) => genesisHookCommand('session', { claudePart: index + 1 }));
const TURN_COMMAND = genesisHookCommand('turn');
// Refresh exact generated commands, including the previous plain-text output.
const OWNED_COMMANDS = new Set([...SESSION_COMMANDS, TURN_COMMAND,
  genesisHookCommand('session')]);

async function renderedSettings(projectRoot, rootMode = 'repository') {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Claude hooks' });
  const location = path.join(root, SETTINGS_PATH);
  let source = null;
  let value = {};
  try {
    source = await readRegularFile(location);
    value = JSON.parse(source);
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error.code)) {
      throw new GenesisError('CLAUDE_SETTINGS_INVALID', `${SETTINGS_PATH} is not valid JSON: ${error.message}.`);
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || (value.hooks !== undefined && (!value.hooks || typeof value.hooks !== 'object' || Array.isArray(value.hooks)))) {
    throw new GenesisError('CLAUDE_SETTINGS_INVALID', `${SETTINGS_PATH} must contain an object with an optional hooks object.`);
  }
  value.hooks ||= {};
  for (const [event, groups] of Object.entries(value.hooks)) {
    if (!Array.isArray(groups)) {
      throw new GenesisError('CLAUDE_SETTINGS_INVALID', `${SETTINGS_PATH} hooks.${event} must be an array.`);
    }
    value.hooks[event] = groups.flatMap((group) => {
      if (!Array.isArray(group?.hooks)) return [group];
      const hooks = group.hooks.filter((hook) => !OWNED_COMMANDS.has(hook?.command));
      return hooks.length ? [{ ...group, hooks }] : [];
    });
  }
  (value.hooks.SessionStart ||= []).push({
    matcher: '^(startup|resume|clear|compact)$',
    hooks: SESSION_COMMANDS.map((command) => ({ type: 'command', command, timeout: 30 })),
  });
  (value.hooks.UserPromptSubmit ||= []).push({
    hooks: [{ type: 'command', command: TURN_COMMAND, timeout: 30 }],
  });
  return { root, location, source, rendered: `${JSON.stringify(value, null, 2)}\n` };
}

// Claude discovers .claude/skills; the canonical files remain in .agents/skills.
// Only exact generated links are owned here. User-owned Claude skills win.
export function claudeSkillLinkTarget(relative) {
  const name = /^\.claude\/skills\/([^/\\]+)$/u.exec(relative)?.[1];
  return name && name !== '.' && name !== '..' ? `../../.agents/skills/${name}` : null;
}

export async function claudeSkillLinks(root, write = false) {
  const [canonical, installed] = await Promise.all(['.agents/skills', '.claude/skills'].map(async (directory) => {
    try { return await readdir(path.join(root, directory), { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }));
  // A copy a sync is building beside its place, or moving away, is never a skill.
  const names = new Set(canonical.filter((entry) => entry.isDirectory() && !isAtomicTemporary(entry.name)).map(({ name }) => name));
  // Another sync's link being written is renamed into place, or removed.
  const existing = new Map(installed.filter(({ name }) => !isAtomicTemporary(name)).map((entry) => [entry.name, entry]));
  const changedFiles = [];
  const warnings = [];
  for (const name of new Set([...names, ...existing.keys()])) {
    const relative = `.claude/skills/${name}`;
    const location = path.join(root, relative);
    const target = claudeSkillLinkTarget(relative);
    const entry = existing.get(name);
    const owned = entry?.isSymbolicLink() && await readlink(location) === target;
    if (!names.has(name)) {
      if (owned) {
        changedFiles.push(relative);
        if (write) await rm(location, { force: true });
      }
    } else if (!entry) {
      changedFiles.push(relative);
      if (write) {
        // Created beside its place and renamed into it, so several syncs at once each leave one whole link.
        const temporary = `${location}.${randomUUID()}.tmp`;
        await mkdir(path.dirname(location), { recursive: true });
        try {
          await symlink(target, temporary, 'dir');
          await rename(temporary, location);
        } finally {
          await rm(temporary, { force: true });
        }
      }
    } else if (!owned) {
      warnings.push({ code: 'CLAUDE_SKILL_OVERRIDE', message: `${relative} is user-owned and was preserved; Claude uses it instead of the canonical .agents/skills/${name}.` });
    }
  }
  return { changedFiles, ...(warnings.length ? { warnings } : {}) };
}

export async function installClaudeHooks({ projectRoot, rootMode } = {}) {
  const { root, location, source, rendered } = await renderedSettings(projectRoot, rootMode);
  const result = await claudeSkillLinks(root, true);
  if (source !== rendered) {
    await writeFileAtomic(location, rendered);
    result.changedFiles.push(SETTINGS_PATH);
  }
  return { status: result.changedFiles.length ? 'updated' : 'unchanged', ...result };
}

export async function inspectClaudeHooks({ projectRoot, rootMode } = {}) {
  const { root, source, rendered } = await renderedSettings(projectRoot, rootMode);
  const { changedFiles, warnings } = await claudeSkillLinks(root);
  return { status: source === null ? 'missing' : source !== rendered || changedFiles.length ? 'outdated' : 'current',
    ...(warnings ? { warnings } : {}) };
}
