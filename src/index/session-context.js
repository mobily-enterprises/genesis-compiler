import { readCollaboration } from './collaboration.js';
import { inspectProjectSkills, renderAgentSkillCatalog } from './agent-skills.js';
import { GENESIS_CONTRACTS } from './contracts.js';
import { readEngineering, readEngineeringBaseline } from './engineering.js';
import { asDiagnostic, GenesisError } from './errors.js';
import { gitContext } from './git.js';
import { inspectProject } from './project-inspection.js';
import { readStack } from './stack.js';
import { listStackCatalogPieces } from './stack-catalog.js';
import { normalizeSource, sha256, stableJson } from './utils.js';

const HOST_CONTEXT_MAX_BYTES = Object.freeze({
  session: 16 * 1024,
  turn: 512,
});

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

async function hostContextContribution({ hostDriver, hostDriverInput, scope }) {
  if (hostDriver === undefined || hostDriver === null) {
    if (hostDriverInput !== undefined) {
      throw new GenesisError(
        'HOST_CONTEXT_INVALID',
        'Host context input requires an explicitly registered host driver.',
      );
    }
    return '';
  }
  if (typeof hostDriver !== 'function') {
    throw new GenesisError('HOST_CONTEXT_INVALID', 'The registered host driver must be a function.');
  }
  if (
    !hostDriverInput
    || typeof hostDriverInput !== 'object'
    || Array.isArray(hostDriverInput)
    || hostDriverInput.scope !== scope
  ) {
    throw new GenesisError(
      'HOST_CONTEXT_INVALID',
      `The ${scope} context lane requires host input with scope \`${scope}\`.`,
    );
  }
  const value = await hostDriver(hostDriverInput);
  if (typeof value !== 'string') {
    throw new GenesisError('HOST_CONTEXT_INVALID', 'The registered host driver must return plain text.');
  }
  const output = normalizeSource(value).trim();
  if (Buffer.byteLength(output, 'utf8') > HOST_CONTEXT_MAX_BYTES[scope]) {
    throw new GenesisError(
      'HOST_CONTEXT_INVALID',
      `The registered host driver's ${scope} contribution exceeds ${HOST_CONTEXT_MAX_BYTES[scope]} bytes.`,
    );
  }
  return output;
}

function composedContext(contract, output) {
  return {
    contract,
    status: 'ready',
    output,
    identity: sha256(stableJson({ contract, output })),
  };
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
} = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const [stack, collaboration, engineering, hostContext, inspection] = await Promise.all([
    optionalStack(root, stackPackages),
    optionalCollaboration(root),
    optionalEngineering(root),
    hostContextContribution({ hostDriver, hostDriverInput, scope: 'session' }),
    inspectProject({ projectRoot: root, stackPackages }),
  ]);
  const availableComponents = await optionalStackComponentIds(root, stack, stackPackages);
  const skills = stack && inspection.projectFormat.status === 'current'
    ? await inspectProjectSkills({ projectRoot: root, stack }).catch((error) => ({
        diagnostics: [asDiagnostic(error)],
      }))
    : { diagnostics: [] };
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
      `- Genesis needs attention: ${inspection.diagnostics.map(({ message }) => message).join(' ')} Next action: ${inspection.nextAction}. Preserve source and explain the specific issue before the relevant migration or repair. Do not offer seeds.`,
    ] : []),
    '- Opening or resuming a session only reads project metadata and content paths. Do not run verification, tests, builds, dependency installation, or database preparation just because a session started. Run relevant checks when the requested work calls for them.',
    '- Read `genesis/blueprint.md`, `genesis/collaboration.md`, `genesis/engineering.md`, and `genesis/stack.md` for product intent, collaboration approach, engineering approach, and selected technology.',
    '- For a new project whose Blueprint does not yet establish product direction, do not research technology or create source until the user has made clear what is being built, who or what will use or invoke it, and the first observable useful outcome. Ask only unresolved high-impact questions. A reply confirms only what it explicitly answers; Stack confirmation is not product intent.',
    '- Once product direction is clear, choose one smallest implementation path through selected technology guidance, or authoritative technology documentation when the catalog has no match, and read only what that path requires. Do not survey alternatives, clone whole technology repositories, inspect unrelated package internals, or delegate research unless one concrete failure requires one exact investigation.',
    `- Available Stack components: ${availableComponents.length > 0 ? availableComponents.map((id) => `\`${id}\``).join(', ') : 'none'}.`,
    '- When the user names an unselected technology that exactly matches this catalog, run `genesis stack list`, ask whether to add and prepare it, and wait for confirmation. If confirmed, run `genesis stack add <piece...>` and follow its returned preparation prompt in the same task; then use `genesis context` and any installed technology skill. Never infer dependency commands from a component id. If declined or unmatched, continue through authoritative technology documentation without inventing a component.',
    '- Project-owned operation sections in `genesis/stack.md` are the durable application contract. Make the implementation satisfy them or update a complete section to match evidenced reality; Genesis executes only Verification.',
    '- Use the relevant project Agent Skills below `.agents/skills/`.',
    ...skills.diagnostics.map(({ message }) => `- Agent Skill maintenance: ${message}`),
    ...(skills.diagnostics.length > 0 ? ['- Skill inspection is read-only. Synchronization is an explicit source change; follow the current task authorization and host write boundary before running it.'] : []),
    '- After locating source, run `genesis context <path...>`; before adding a helper or public operation, run `genesis index <name-or-path...>` and reuse an existing owner.',
    '- If genesis/subsystems.md is missing or empty in an existing explained application, author it from source, schema and existing Program before implementation. This is ordinary explanatory adoption, not a startup blocker; do not run tests or application commands merely to create the map.',
    '- Read genesis/subsystems.md for declared subsystem responsibilities, Program membership, and data ownership/use. Maintain it in the same implementation turn when those facts change; reuse existing boundaries, verify source/schema, and require one Source Directory per subsystem and assign each Program module once; Program folder names do not assign ownership.',
    '- Program is fallible explanation; code, tests, and runtime behavior remain evidence.',
    '- Keep Blueprint and affected Program explanations aligned with intentional observable product behavior in the same implementation turn. Private restructuring may need only source citations or no explanatory change.',
    '- Before reporting completion, compare the requested observable behavior, required inputs and resources, declared project operations, and focused evidence with what actually exists. State anything not proven.',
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
    ...(hostContext ? ['', 'HOST CONTEXT', '', hostContext] : []),
  ].join('\n');
  return { ...composedContext(GENESIS_CONTRACTS.sessionContext, output), warnings: skills.diagnostics };
}

export async function projectTurnContext({ hostDriver, hostDriverInput } = {}) {
  const output = await hostContextContribution({
    hostDriver,
    hostDriverInput,
    scope: 'turn',
  });
  return {
    ...composedContext(GENESIS_CONTRACTS.turnContext, output),
    trust: 'untrusted',
  };
}
