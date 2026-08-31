import { readEngineering, readEngineeringBaseline } from './engineering.js';
import { gitContext } from './git.js';
import { readStack } from './stack.js';
import { listStackCatalogPieces } from './stack-catalog.js';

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

async function optionalStackComponentIds(projectRoot, stack, stackPackages) {
  try {
    const packages = [...new Set([...(stack?.stackPackages || []), ...stackPackages])];
    return (await listStackCatalogPieces({ projectRoot, stackPackages: packages }))
      .map(({ id }) => id);
  } catch {
    return [];
  }
}

export async function projectSessionContext({ projectRoot, stackPackages = [] } = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const [stack, engineering] = await Promise.all([
    optionalStack(root, stackPackages),
    optionalEngineering(root),
  ]);
  const availableComponents = await optionalStackComponentIds(root, stack, stackPackages);
  const selected = stack?.components.map(({ id }) => id) || [];
  const stackStatus = stack
    ? (selected.length > 0 ? selected.join(', ') : 'none')
    : 'unavailable; run the Genesis `check` operation';
  return {
    status: 'ready',
    output: [
      'This is a Genesis-enriched project.',
      '- Read `genesis/blueprint.md`, `genesis/engineering.md`, and `genesis/stack.md` for product intent, engineering approach, and selected technology.',
      '- For a new project whose Blueprint does not yet establish product direction, do not research technology or create source until the user has made clear what is being built, who or what will use or invoke it, and the first observable useful outcome. Ask only unresolved high-impact questions. A reply confirms only what it explicitly answers; Stack confirmation is not product intent.',
      '- Once product direction is clear, choose one smallest implementation path through selected technology guidance, or authoritative technology documentation when the catalog has no match, and read only what that path requires. Do not survey alternatives, clone whole technology repositories, inspect unrelated package internals, or delegate research unless one concrete failure requires one exact investigation.',
      `- Available Stack components: ${availableComponents.length > 0 ? availableComponents.map((id) => `\`${id}\``).join(', ') : 'none'}.`,
      '- When the user names an unselected technology that exactly matches this catalog, run `genesis stack list`, ask whether to add and prepare it, and wait for confirmation. If confirmed, run `genesis stack add <piece...>` and follow its returned preparation prompt in the same task; then use `genesis context` and any installed technology skill. Never infer dependency commands from a component id. If declined or unmatched, continue through authoritative technology documentation without inventing a component.',
      '- Project-owned operation sections in `genesis/stack.md` are the durable application contract. Make the implementation satisfy them or update a complete section to match evidenced reality; Genesis executes only Verification.',
      '- Use the relevant project Agent Skills below `.agents/skills/`.',
      '- After locating source, run `genesis context <path...>`; before adding a helper or public operation, run `genesis index <name-or-path...>` and reuse an existing owner.',
      '- Program is fallible explanation; code, tests, and runtime behavior remain evidence.',
      '- Keep Blueprint and affected Program explanations aligned with intentional observable product behavior in the same implementation turn. Private restructuring may need only source citations or no explanatory change.',
      '- Before reporting completion, compare the requested observable behavior, required inputs and resources, declared project operations, and focused evidence with what actually exists. State anything not proven.',
      '- Deslop only when explicitly requested. Genesis defines its behavior-preserving committed scope; selected Stack components may add technology-specific cleanup guidance.',
      '- This guidance is loaded for a new session and refreshed after compaction. Continue the active request without restarting completed work.',
      `Engineering profile: ${engineering.profile?.id || 'invalid; run the Genesis `check` operation'}.`,
      `Selected Stack components: ${stackStatus}.`,
      '',
      'ENGINEERING APPROACH',
      '',
      engineering.guidance,
    ].join('\n'),
  };
}
