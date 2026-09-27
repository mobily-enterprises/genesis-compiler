import { inspectClaudeHooks, installClaudeHooks } from './claude-hooks.js';
import { inspectCodexHooks, installCodexHooks } from './codex-hooks.js';
import { inspectOpenCodePlugin, installOpenCodePlugin } from './opencode-plugin.js';

export async function inspectAgentIntegrations(options = {}) {
  const [codex, claude, opencode] = await Promise.all([
    inspectCodexHooks(options), inspectClaudeHooks(options), inspectOpenCodePlugin(options),
  ]);
  const integrations = { codex, claude, opencode };
  const states = Object.values(integrations).map(({ status }) => status);
  return {
    status: states.includes('missing') ? 'missing' : states.includes('outdated') ? 'outdated' : 'current',
    integrations,
  };
}

export async function syncAgentIntegrations(options = {}) {
  const results = await Promise.all([
    installCodexHooks(options), installClaudeHooks(options), installOpenCodePlugin(options),
  ]);
  const changedFiles = results.flatMap(({ changedFiles }) => changedFiles).sort();
  const warnings = results.flatMap((result) => result.warnings || []);
  return { status: changedFiles.length ? 'updated' : 'unchanged', changedFiles, ...(warnings.length ? { warnings } : {}) };
}
