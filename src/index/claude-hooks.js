import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readlink, rename, rm, symlink } from 'node:fs/promises';
import path from 'node:path';

import { CLAUDE_SESSION_PARTS } from './claude-session.js';
import { GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import { genesisHookCommand } from './hook-command.js';
import { isAtomicTemporary, readRegularFile, writeFileAtomic } from './utils.js';

const SETTINGS_PATH = '.claude/settings.json';
// One hook per part, sized from the guide's cap and the host's bound.
const SESSION_COMMANDS = Array.from({ length: CLAUDE_SESSION_PARTS }, (_, index) => genesisHookCommand('session', { claudePart: index + 1 }));
// Every session part is Genesis's own, whatever its number, so a rewrite keeps exactly the parts this CLI emits: an
// earlier release that emitted more left parts this one refuses. The part's number, or null for another command.
const SESSION_PART = new RegExp(`^${genesisHookCommand('session', { claudePart: '{part}' })
  .replace(/[.*+?^${}()|[\]\\]/gu, '\\$&').replaceAll('\\{part\\}', '([1-9][0-9]*)')}$`, 'u');
const sessionPart = (command) => {
  const match = typeof command === 'string' ? SESSION_PART.exec(command) : null;
  return match ? Number(match[1]) : null;
};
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
  // The session parts the settings run that this CLI refuses, named before the rewrite drops them.
  const stale = Object.values(value.hooks).flat().flatMap((group) => (Array.isArray(group?.hooks) ? group.hooks : []))
    .map((hook) => sessionPart(hook?.command)).filter((part) => part > CLAUDE_SESSION_PARTS).sort((a, b) => a - b);
  for (const [event, groups] of Object.entries(value.hooks)) {
    if (!Array.isArray(groups)) {
      throw new GenesisError('CLAUDE_SETTINGS_INVALID', `${SETTINGS_PATH} hooks.${event} must be an array.`);
    }
    value.hooks[event] = groups.flatMap((group) => {
      if (!Array.isArray(group?.hooks)) return [group];
      const hooks = group.hooks.filter((hook) => !OWNED_COMMANDS.has(hook?.command) && sessionPart(hook?.command) === null);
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
  return { root, location, source, stale, rendered: `${JSON.stringify(value, null, 2)}\n` };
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
  const { root, source, stale, rendered } = await renderedSettings(projectRoot, rootMode);
  const links = await claudeSkillLinks(root);
  const parts = stale.length ? `${stale[0]}${stale.length > 1 ? `-${stale.at(-1)}` : ''}` : '';
  const warnings = [
    ...(stale.length ? [{ code: 'CLAUDE_HOOKS_STALE', message: `${SETTINGS_PATH} runs Genesis session hook parts ${parts}, which this Genesis does not emit; run \`genesis init\` to rewrite the hooks.` }] : []),
    ...(links.warnings || []),
  ];
  return { status: source === null ? 'missing' : source !== rendered || links.changedFiles.length ? 'outdated' : 'current',
    ...(warnings.length ? { warnings } : {}) };
}
