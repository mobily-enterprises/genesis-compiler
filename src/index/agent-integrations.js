import { newerGenesisCopiesWriter } from './agent-skills.js';
import { inspectClaudeHooks, installClaudeHooks } from './claude-hooks.js';
import { inspectCodexHooks, installCodexHooks } from './codex-hooks.js';
import { inspectionRoot } from './git.js';
import { inspectOpenCodePlugin, installOpenCodePlugin } from './opencode-plugin.js';

// The project root, read once, and whether a newer Genesis recorded writing the copies, the OpenCode plugin among
// them: that plugin is then neither compared with this Genesis's own nor replaced by it.
async function integrationRoot(options) {
  const root = await inspectionRoot({ ...options, subject: 'Agent integrations' });
  return { options: { ...options, projectRoot: root, rootMode: 'directory' }, newer: await newerGenesisCopiesWriter(root) };
}

export async function inspectAgentIntegrations(options = {}) {
  const { options: resolved, newer } = await integrationRoot(options);
  const [codex, claude, opencode] = await Promise.all([
    inspectCodexHooks(resolved), inspectClaudeHooks(resolved),
    newer ? { status: 'current' } : inspectOpenCodePlugin(resolved),
  ]);
  const integrations = { codex, claude, opencode };
  const states = Object.values(integrations).map(({ status }) => status);
  return {
    status: states.includes('missing') ? 'missing' : states.includes('outdated') ? 'outdated' : 'current',
    integrations,
  };
}

export async function syncAgentIntegrations(options = {}) {
  const { options: resolved, newer } = await integrationRoot(options);
  const results = await Promise.all([
    installCodexHooks(resolved), installClaudeHooks(resolved),
    newer ? { status: 'unchanged', changedFiles: [] } : installOpenCodePlugin(resolved),
  ]);
  const changedFiles = results.flatMap(({ changedFiles }) => changedFiles).sort();
  const warnings = results.flatMap((result) => result.warnings || []);
  return { status: changedFiles.length ? 'updated' : 'unchanged', changedFiles, ...(warnings.length ? { warnings } : {}) };
}
