import { readCollaboration } from './collaboration.js';
import { inspectAgentIntegrations } from './agent-integrations.js';
import { inspectProjectSkills, renderAgentSkillCatalog, syncManagedCopies } from './agent-skills.js';
import { GENESIS_CONTRACTS } from './contracts.js';
import { readEngineering, readEngineeringBaseline } from './engineering.js';
import { asDiagnostic, diagnosticText } from './errors.js';
import { inspectionRoot } from './git.js';
import { inspectPassRecord } from './pass-record.js';
import { inspectProjectAtRoot } from './project-inspection.js';
import { readStack } from './stack.js';
import { listStackCatalogPieces } from './stack-catalog.js';
import { composedContext, hostContextContribution } from './host-context.js';

async function optionalStack(projectRoot, stackPackages) {
  try { return await readStack(projectRoot, { stackPackages }); } catch { return null; }
}

async function optionalEngineering(projectRoot) {
  try {
    return await readEngineering(projectRoot);
  } catch {
    return {
      guidance: [
        '## Universal complexity gate',
        '',
        await readEngineeringBaseline(),
        '',
        'The project engineering profile is invalid. Do not infer a replacement; run the Genesis `check` operation and ask the user before implementation if the selected approach matters.',
      ].join('\n'),
      profile: null,
    };
  }
}

async function optionalCollaboration(projectRoot) {
  try {
    return await readCollaboration(projectRoot);
  } catch {
    return {
      guidance: [
        'The project collaboration approach is invalid. Do not infer replacement preferences; run the Genesis `check` operation.',
      ].join('\n'),
    };
  }
}


// What each pass needs from the Stack, said explicitly: a pass a person marked not applicable is flagged, never
// unmarked, once the Stack gains it. Only the Data pass has such a need.
const PASS_NEEDS = Object.freeze({
  'data-pass': { what: 'a database', has: (stack) => stack.resources.filter(({ resource }) => ['postgresql', 'mysql', 'sqlite'].includes(resource.kind)).map(({ resource }) => resource.id) },
});

async function passApplicabilityFlags(root, stack) {
  if (!stack) return [];
  const record = await inspectPassRecord(root).then(({ record: entries }) => entries, () => ({}));
  return Object.entries(PASS_NEEDS).flatMap(([pass, need]) => {
    const reason = record[pass]?.notApplicable;
    const found = reason ? need.has(stack) : [];
    return found.length ? [`- ${pass} is marked not applicable (${reason}), but the Stack now declares ${need.what} (${found.join(', ')}); a person runs \`genesis passes applicable ${pass}\` if it applies.`] : [];
  });
}

/**
 * The project's skill copies, after regenerating the ones Git ignores when they are missing or outdated: they are a
 * local cache Git never offers for commit, so a fresh clone has its guidance at the first session. Copies Git tracks
 * are source, so nothing is written while any copy is tracked (a sync rewrites the manifest and links whatever needs
 * it); that stays an explicit `genesis skills sync`, which the AGENT_SKILL_COPIES_TRACKED diagnostic names.
 */
async function sessionSkills(root, stack) {
  const inspected = await inspectProjectSkills({ projectRoot: root, stack });
  if (inspected.ignored !== 'stale' || ['invalid', 'missing', 'outdated'].includes(inspected.status)
      || inspected.diagnostics.some(({ code }) => code === 'AGENT_SKILL_COPIES_TRACKED')) return inspected;
  await syncManagedCopies({ projectRoot: root, stack });
  return inspectProjectSkills({ projectRoot: root, stack });
}

async function optionalStackComponentIds(projectRoot, stack, stackPackages) {
  try {
    const packages = [...new Set([...(stack?.stackPackages || []), ...stackPackages])];
    return (await listStackCatalogPieces({ projectRoot, stackPackages: packages }))
      .map(({ id }) => id);
  } catch {
    return [];
  }
}

export async function projectSessionContext({
  hostDriver,
  hostDriverInput,
  projectRoot,
  stackPackages = [],
  rootMode = 'repository',
} = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Session context' });
  const [stack, collaboration, engineering, host, inspection] = await Promise.all([
    optionalStack(root, stackPackages),
    optionalCollaboration(root),
    optionalEngineering(root),
    hostContextContribution({ hostDriver, hostDriverInput, scope: 'session' }),
    // The opening state needs only the content kind, not a count of every ignored file.
    inspectProjectAtRoot(root, { stackPackages, count: false }),
  ]);
  const availableComponents = await optionalStackComponentIds(root, stack, stackPackages);
  const current = inspection.projectFormat.status === 'current';
  const [skills, integrations] = await Promise.all([
    stack && current
      ? sessionSkills(root, stack).catch((error) => ({
          diagnostics: [asDiagnostic(error)],
        }))
      : { diagnostics: [] },
    // An integration file Genesis cannot read is reported, and Claude hooks that run parts this Genesis refuses; any
    // other missing or outdated one is synchronization work.
    current ? inspectAgentIntegrations({ projectRoot: root, rootMode: 'directory' }).then(
      ({ integrations: { claude } }) => (claude.warnings || []).filter(({ code }) => code === 'CLAUDE_HOOKS_STALE'),
      (error) => [asDiagnostic(error)],
    ) : [],
  ]);
  const selected = stack?.components.map(({ id }) => id) || [];
  const stackStatus = stack
    ? (selected.length > 0 ? selected.join(', ') : 'none')
    : 'unavailable; run the Genesis `check` operation';
  const output = [
    'This is a Genesis-enriched project.',
    `Project opening state: ${inspection.state}.`,
    ...(inspection.state === 'new' ? [
      '- This directory contains only bootstrap files. Offer a ready-made template (`genesis templates list`) or creation through conversation. Apply one explicitly selected template to this empty project; a selected Stack alone does not mean source exists.',
    ] : inspection.state === 'adoption' ? [
      '- Existing project content needs description and configuration. Ask what this project does and what the user wants to run, using answers already supplied. Inspect its implementation to work backwards into Blueprint, Stack and Program. Do not offer seeds or replace existing source/history. Run `genesis adopt` and follow its prompt; initialized Genesis files already express the user’s decision to use Genesis.',
    ] : inspection.state === 'attention' ? [
      `- Genesis needs attention: ${inspection.diagnostics.map(diagnosticText).join(' ')} Next action: ${inspection.nextAction}. Preserve source and explain the specific issue before the relevant migration or repair. Do not offer seeds.`,
    ] : []),
    '- Opening or resuming a session only reads project metadata and content paths, and regenerates the Agent Skill copies Git ignores. Do not run verification, tests, builds, dependency installation, or database preparation just because a session started. Run relevant checks when the requested work calls for them.',
    '- Your own test loop: make all of a step\'s changes, then run once, never after each small edit; the engineering approach\'s "Your own test loop" has the rest.',
    '- Read `genesis/blueprint.md`, `genesis/collaboration.md`, `genesis/engineering.md`, and `genesis/stack.md` for product intent, collaboration approach, engineering approach, and selected technology.',
    '- For a new project whose Blueprint does not yet establish product direction, do not research technology or create source until the user has made clear what is being built, who or what will use or invoke it, and the first observable useful outcome. Ask only unresolved high-impact questions. A reply confirms only what it explicitly answers; Stack confirmation is not product intent.',
    '- Once product direction is clear, choose one smallest implementation path through selected technology guidance, or authoritative technology documentation when the catalog has no match, and read only what that path requires. Do not survey alternatives, clone whole technology repositories, inspect unrelated package internals, or delegate research unless one concrete failure requires one exact investigation.',
    `- Available Stack components: ${availableComponents.length > 0 ? availableComponents.map((id) => `\`${id}\``).join(', ') : 'none'}.`,
    '- When the user names an unselected technology that exactly matches this catalog, run `genesis stack list`, ask whether to add and prepare it, and wait for confirmation. If confirmed, run `genesis stack add <piece...>` and follow its returned preparation prompt in the same task; then use `genesis context` and any installed technology skill. Never infer dependency commands from a component id. If declined or unmatched, continue through authoritative technology documentation without inventing a component.',
    '- Project-owned operation sections in `genesis/stack.md` are the durable application contract. Make the implementation satisfy them or update a complete section to match evidenced reality; Genesis executes only Verification.',
    '- To change a selected Stack component\'s guidance or pass text for this project (its UI rules, say), write `genesis/stack/<id>.md`, never the installed Stack package; see Project customization in `genesis --help`.',
    '- Use the relevant project Agent Skills below `.agents/skills/`.',
    ...skills.diagnostics.map((diagnostic) => `- Agent Skill maintenance: ${diagnosticText(diagnostic)}`),
    ...(skills.diagnostics.length > 0 ? ['- Skill inspection is read-only. Synchronization is an explicit source change; follow the current task authorization and host write boundary before running it.'] : []),
    ...integrations.map((diagnostic) => `- Agent integration maintenance: ${diagnosticText(diagnostic)}`),
    ...(await passApplicabilityFlags(root, stack)),
    '- After locating source, run `genesis context <path...>`; before adding a helper or public operation, run `genesis index <name-or-path...>` and reuse an existing owner.',
    '- If genesis/subsystems.md is missing or empty in an existing explained application, author it from source, schema and existing Program before implementation. This is ordinary explanatory adoption, not a startup blocker; do not run tests or application commands merely to create the map.',
    '- Read genesis/subsystems.md for declared subsystem responsibilities, Program membership, and data ownership/use. Maintain it in the same implementation turn when those facts change; reuse existing boundaries, verify source/schema, and require one Source Directory per subsystem and assign each Program module once; Program folder names do not assign ownership.',
    '- Program is fallible explanation; code, tests, and runtime behavior remain evidence.',
    '- Keep Blueprint and affected Program explanations aligned with intentional observable product behavior in the same implementation turn. Private restructuring may need only source citations or no explanatory change.',
    '- Before reporting completion, compare the requested observable behavior, required inputs and resources, declared project operations, and focused evidence with what actually exists. State anything not proven.',
    '- In work the person left running (a pass, a plan, any long task), a question that has a recommended answer does not stop the work. Take the recommendation, list it under "Decisions taken" in the report, and go on; the person can overrule it afterwards.',
    '- Ask the person only what you can\'t decide or do yourself (a secret, a payment, something on their own computer), and carry on with everything else.',
    '- Anything you defer goes to `later.md` in Git\'s own directory (`git rev-parse --git-path genesis/later.md`), one line each: `- <what> — deferred because <why> — <file:line> (<work>, <date>)`; tell the person every line you added at the end of the work. Never defer silently.',
    '- Report state (what is done, what waits, on whom) only from the tool that owns it, such as `genesis pass status` or the plan\'s status, never from your reading of raw files. Say "Waiting for you: none" when nothing waits.',
    '- Deslop only when explicitly requested. By default, clean up your own changes for the current task, committed or uncommitted; explicit commits or ranges take precedence. Preserve behavior, unrelated work, and existing staging; a dirty worktree is allowed. Selected Stack components may add technology-specific cleanup guidance.',
    '- This guidance is loaded for a new session and refreshed after compaction. Continue the active request without restarting completed work.',
    `Engineering profile: ${engineering.profile?.id || 'invalid; run the Genesis `check` operation'}.`,
    `Selected Stack components: ${stackStatus}.`,
    '',
    'ENGINEERING APPROACH',
    '',
    engineering.guidance,
    '',
    'COLLABORATION APPROACH',
    '',
    collaboration.guidance,
    ...(skills.skills?.length ? ['', 'PROJECT AGENT SKILLS', '', renderAgentSkillCatalog(skills.skills)] : []),
    ...(host.output ? ['', 'HOST CONTEXT', '', host.output] : []),
  ].join('\n');
  return {
    ...composedContext(GENESIS_CONTRACTS.sessionContext, output),
    warnings: [...host.warnings, ...skills.diagnostics, ...integrations],
  };
}

export { projectTurnContext } from './host-context.js';
