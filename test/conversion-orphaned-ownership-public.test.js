import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { convertProject as convertProjectPublic } from '../src/index.js';
import {
  applyOrphanedOwnershipRetirement,
  deriveOrphanedOwnershipRetirements,
  orphanedOwnershipRetirementActions,
} from '../src/index/conversion-orphaned-ownership.js';
import { discoverConversion } from '../src/index/conversion-inventory.js';
import { gitContext } from '../src/index/git.js';
import {
  buildOwnershipManifest,
  ownershipPathFor,
} from '../src/index/ownership.js';
import { stableJson } from '../src/index/utils.js';
import {
  COMMAND_PROGRAM,
  STACK_SOURCE,
  createGitProject,
  git,
  noChangeDeslopRunner,
  report,
  writeConversionProposal,
  writeWorkspace,
} from './oracle-helpers.js';

const ENTRYPOINT_PROGRAM = `# Project command

Runs the project's command-line workflow.

## Boundary

\`command\`

## Uses

- Nothing outside this file.

## Provides

### \`genesis\`

#### Parameters

No parameters.

#### What it does

It runs the project command and reports its result.

#### Returns

No direct value; the process status reports the outcome.
`;

function convertProject(options) {
  return convertProjectPublic({
    deslopRunner: noChangeDeslopRunner,
    ...options,
  });
}

async function reorganizedCommandProject(t) {
  const cliManifest = ownershipPathFor('genesis/cli.md');
  const commandManifest = ownershipPathFor('genesis/command.md');
  const root = await createGitProject(t, {
    'genesis/stack.md': `${STACK_SOURCE}
## Commands

### Project

- Verify \`fixture verification\`: \`node\` \`-e\` \`process.exit(0)\`
`,
    'bin/genesis.js': [
      '#!/usr/bin/env node',
      'import { runCli } from "../src/cli.js";',
      'process.stdout.write(`${runCli()}\\n`);',
      '',
    ].join('\n'),
    'genesis/cli.md': COMMAND_PROGRAM,
    'genesis/command.md': COMMAND_PROGRAM,
    [cliManifest]: stableJson(buildOwnershipManifest(
      'genesis/cli.md',
      [],
      { primaryPath: 'src/cli.js' },
    )),
    [commandManifest]: stableJson(buildOwnershipManifest(
      'genesis/command.md',
      [],
      { primaryPath: 'bin/genesis.js' },
    )),
    'src/cli.js': 'export function runCli() { return "ok"; }\n',
  }, {
    bin: { genesis: './bin/genesis.js' },
  });
  await fs.chmod(path.join(root, 'bin/genesis.js'), 0o755);
  await git(root, ['add', '--all']);
  await git(root, [
    '-c', 'user.name=Genesis Oracle',
    '-c', 'user.email=oracle@local',
    'commit', '--quiet', '-m', 'Record old command ownership',
  ]);
  await Promise.all([
    fs.rm(path.join(root, 'genesis/cli.md')),
    fs.rm(path.join(root, 'genesis/command.md')),
  ]);
  await writeWorkspace(root, 'genesis/entrypoint.md', ENTRYPOINT_PROGRAM);
  await git(root, ['add', '--all']);
  await git(root, [
    '-c', 'user.name=Genesis Oracle',
    '-c', 'user.email=oracle@local',
    'commit', '--quiet', '-m', 'Accept reorganized Program authority',
  ]);
  const context = await gitContext(root);
  const discovery = await discoverConversion({
    projectRoot: root,
    gitContext: context,
  });
  return {
    cliManifest,
    commandManifest,
    context,
    discovery,
    root,
  };
}

function entrypointProposal() {
  return {
    status: 'ready',
    modules: [{
      genesisFile: 'genesis/entrypoint.md',
      primary: 'bin/genesis.js',
      files: [
        {
          source: 'bin/genesis.js',
          target: 'bin/genesis.js',
          role: 'primary',
        },
        {
          source: 'src/cli.js',
          target: 'src/cli.js',
          role: 'auxiliary',
        },
      ],
    }],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
  };
}

function integratedEntrypointProposal() {
  return {
    schemaVersion: 4,
    status: 'ready',
    summary: 'Consolidate the old command split under the accepted entrypoint.',
    blueprint: '# Blueprint\n\nThe application provides one command that runs the project workflow and reports its outcome.\n',
    modules: [{
      genesisFile: 'genesis/entrypoint.md',
      primary: 'bin/genesis.js',
      environment: 'command-line',
      publicBoundary: 'command',
      files: [
        {
          source: 'bin/genesis.js',
          target: 'bin/genesis.js',
          role: 'primary',
        },
        {
          source: 'src/cli.js',
          target: 'src/cli.js',
          role: 'auxiliary',
        },
      ],
      publicSymbols: [{
        name: 'genesis',
        kind: 'command',
        reason: 'The package registers this exact executable command.',
      }],
      implementationChanges: [],
      testMigrations: [],
      reason: 'One public command owns its private command-line support.',
    }],
    finalArtifacts: [],
    anchorExpansion: [],
    unrelatedPaths: [],
    diagnostics: [],
  };
}

test('reviewed command consolidation retires only its two orphaned ownership manifests', async (t) => {
  const {
    cliManifest,
    commandManifest,
    discovery,
    root,
  } = await reorganizedCommandProject(t);
  assert.deepEqual(
    discovery.inventory.orphanedOwnershipManifests.map((entry) => ({
      manifestPath: entry.manifestPath,
      programFile: entry.programFile,
      files: entry.files.map((file) => file.path),
    })),
    [
      {
        manifestPath: cliManifest,
        programFile: 'genesis/cli.md',
        files: ['src/cli.js'],
      },
      {
        manifestPath: commandManifest,
        programFile: 'genesis/command.md',
        files: ['bin/genesis.js'],
      },
    ],
  );

  const proposal = entrypointProposal();
  const retirements = deriveOrphanedOwnershipRetirements(discovery, proposal);
  const plan = {
    inputStates: discovery.inputStates,
    inventory: discovery.inventory,
    semanticProposal: proposal,
    orphanedOwnershipRetirements: retirements,
  };
  const actions = orphanedOwnershipRetirementActions(plan);
  assert.equal(actions.length, 2);
  assert.ok(actions.every((action) => action.kind === 'retire-orphaned-ownership'));

  await writeWorkspace(
    root,
    ownershipPathFor('genesis/entrypoint.md'),
    stableJson(buildOwnershipManifest(
      'genesis/entrypoint.md',
      ['src/cli.js'],
      { primaryPath: 'bin/genesis.js' },
    )),
  );
  const prepared = [];
  for (const action of actions) {
    await applyOrphanedOwnershipRetirement({
      projectRoot: root,
      action,
      onInstallPrepared: ({ writes }) => prepared.push(...writes),
    });
  }

  assert.deepEqual(
    prepared.map(({ path: file, after }) => ({ file, exists: after.exists })),
    [
      { file: cliManifest, exists: false },
      { file: commandManifest, exists: false },
    ],
  );
  await assert.rejects(fs.stat(path.join(root, cliManifest)), /ENOENT/u);
  await assert.rejects(fs.stat(path.join(root, commandManifest)), /ENOENT/u);
  assert.equal(
    await fs.readFile(path.join(root, 'src/cli.js'), 'utf8'),
    'export function runCli() { return "ok"; }\n',
  );
  assert.equal(
    await fs.readFile(path.join(root, 'bin/genesis.js'), 'utf8'),
    [
      '#!/usr/bin/env node',
      'import { runCli } from "../src/cli.js";',
      'process.stdout.write(`${runCli()}\\n`);',
      '',
    ].join('\n'),
  );
});

test('reviewed conversion consolidates old cli and command ownership into the new entrypoint', async (t) => {
  const {
    cliManifest,
    commandManifest,
    root,
  } = await reorganizedCommandProject(t);
  const proposal = integratedEntrypointProposal();
  const planner = async ({ mode, prompt, workspaceRoot }) => {
    if (!prompt.includes('EXISTING-CODEBASE PLANNER')) {
      throw new Error(`Unexpected model work after planning: ${mode}`);
    }
    const completedProposal = await writeConversionProposal(
      workspaceRoot,
      proposal,
    );
    const programEvidence = {
      kind: 'program-contract',
      source: 'genesis/entrypoint.md',
      symbols: ['genesis'],
      reason: 'The accepted entrypoint Program defines the exact command.',
    };
    completedProposal.modules[0].boundaryEvidence.push(programEvidence);
    completedProposal.modules[0].publicSymbols[0].evidence.push(
      programEvidence,
    );
    await writeWorkspace(
      workspaceRoot,
      '.genesis/conversion-proposal.json',
      `${JSON.stringify(completedProposal, null, 2)}\n`,
    );
    return report(mode, 'updated', proposal.summary, {
      implementationChanges: [],
    });
  };

  const plan = await convertProject({ projectRoot: root, runner: planner });
  assert.equal(plan.status, 'planned');
  assert.deepEqual(
    plan.orphanedOwnershipRetirements.map((entry) => entry.manifestPath),
    [cliManifest, commandManifest],
  );

  const converted = await convertProject({
    projectRoot: root,
    runner: planner,
    write: true,
  });
  assert.equal(converted.status, 'completed');
  const completedActions = converted.journal.completed;
  const implementationIndex = completedActions.indexOf(
    'implementation:genesis/entrypoint.md',
  );
  const cliRetirementIndex = completedActions.indexOf(
    'metadata:retire-orphaned-ownership:genesis/cli.md',
  );
  const commandRetirementIndex = completedActions.indexOf(
    'metadata:retire-orphaned-ownership:genesis/command.md',
  );
  const authorityIndex = completedActions.indexOf('program:authority');
  assert.equal(
    implementationIndex < cliRetirementIndex
      && implementationIndex < commandRetirementIndex
      && cliRetirementIndex < authorityIndex
      && commandRetirementIndex < authorityIndex,
    true,
  );
  assert.equal(
    completedActions.includes(
      'metadata:retire-orphaned-ownership:genesis/cli.md',
    ),
    true,
  );
  assert.equal(
    completedActions.includes(
      'metadata:retire-orphaned-ownership:genesis/command.md',
    ),
    true,
  );
  await assert.rejects(fs.stat(path.join(root, cliManifest)), /ENOENT/u);
  await assert.rejects(fs.stat(path.join(root, commandManifest)), /ENOENT/u);
  const installed = JSON.parse(await fs.readFile(
    path.join(root, ownershipPathFor('genesis/entrypoint.md')),
    'utf8',
  ));
  assert.deepEqual(
    installed.files.map(({ path: file, role }) => ({ file, role })),
    [
      { file: 'bin/genesis.js', role: 'primary' },
      { file: 'src/cli.js', role: 'auxiliary' },
    ],
  );
});

test('orphaned ownership retirement refuses an unaccounted formerly owned source', async (t) => {
  const { discovery } = await reorganizedCommandProject(t);
  const proposal = entrypointProposal();
  proposal.modules[0].files = proposal.modules[0].files.filter(
    (file) => file.source !== 'src/cli.js',
  );
  assert.throws(
    () => deriveOrphanedOwnershipRetirements(discovery, proposal),
    (error) => (
      error?.code === 'CONVERSION_PROPOSAL_INVALID'
      && /formerly owned source is not completely accounted/u.test(error.message)
      && error.details.orphanedOwnership.some((entry) => (
        entry.manifestPath === '.genesis/ownership/cli.md.json'
        && entry.unaccountedFiles.some((file) => file.path === 'src/cli.js')
      ))
    ),
  );
});

test('reviewed final and retained-unowned dispositions can preserve former source', async (t) => {
  const { discovery } = await reorganizedCommandProject(t);
  const cases = [
    {
      kind: 'reviewed-final-artifact',
      classify(proposal) {
        proposal.finalArtifacts.push({
          path: 'src/cli.js',
          reason: 'Retain the old standalone API as an unmanaged artifact.',
        });
      },
    },
    {
      kind: 'reviewed-unowned',
      classification: 'retained-evidence',
      classify(proposal) {
        proposal.anchorExpansion.push({
          path: 'src/cli.js',
          disposition: 'retained-evidence',
        });
      },
    },
    {
      kind: 'reviewed-unowned',
      classification: 'unrelated',
      classify(proposal) {
        proposal.unrelatedPaths.push({
          path: 'src/cli.js',
          reason: 'Reviewed as outside this conversion.',
        });
      },
    },
  ];
  for (const expected of cases) {
    const proposal = entrypointProposal();
    proposal.modules[0].files = proposal.modules[0].files.filter(
      (file) => file.source !== 'src/cli.js',
    );
    expected.classify(proposal);
    const retirement = deriveOrphanedOwnershipRetirements(discovery, proposal)
      .find((entry) => entry.programFile === 'genesis/cli.md');
    assert.equal(retirement.files[0].disposition.kind, expected.kind);
    if (expected.classification) {
      assert.equal(
        retirement.files[0].disposition.classification,
        expected.classification,
      );
    }
  }
});

test('conversion actions refuse hand-authored orphan retirement metadata', async (t) => {
  const { discovery } = await reorganizedCommandProject(t);
  const proposal = entrypointProposal();
  const retirements = deriveOrphanedOwnershipRetirements(discovery, proposal);
  retirements[0].files[0].disposition.genesisFile = 'genesis/forged.md';
  assert.throws(
    () => orphanedOwnershipRetirementActions({
      inputStates: discovery.inputStates,
      inventory: discovery.inventory,
      semanticProposal: proposal,
      orphanedOwnershipRetirements: retirements,
    }),
    (error) => (
      error?.code === 'CONVERSION_PLAN_CONFLICT'
      && /do not match the conversion path accounting/u.test(error.message)
    ),
  );
});

test('orphaned ownership retirement CAS-refuses a changed reviewed manifest', async (t) => {
  const { discovery, root } = await reorganizedCommandProject(t);
  const [retirement] = deriveOrphanedOwnershipRetirements(
    discovery,
    entrypointProposal(),
  );
  await writeWorkspace(
    root,
    ownershipPathFor('genesis/entrypoint.md'),
    stableJson(buildOwnershipManifest(
      'genesis/entrypoint.md',
      ['src/cli.js'],
      { primaryPath: 'bin/genesis.js' },
    )),
  );
  await fs.appendFile(path.join(root, retirement.manifestPath), '\n');
  await assert.rejects(
    applyOrphanedOwnershipRetirement({
      projectRoot: root,
      action: {
        kind: 'retire-orphaned-ownership',
        retirement,
      },
    }),
    (error) => error?.code === 'CONCURRENT_PROJECT_CHANGE',
  );
  assert.equal(
    (await fs.stat(path.join(root, retirement.manifestPath))).isFile(),
    true,
  );
});

test('orphaned ownership retirement refuses when the old Program reappears', async (t) => {
  const { discovery, root } = await reorganizedCommandProject(t);
  const [retirement] = deriveOrphanedOwnershipRetirements(
    discovery,
    entrypointProposal(),
  );
  await writeWorkspace(
    root,
    ownershipPathFor('genesis/entrypoint.md'),
    stableJson(buildOwnershipManifest(
      'genesis/entrypoint.md',
      ['src/cli.js'],
      { primaryPath: 'bin/genesis.js' },
    )),
  );
  await writeWorkspace(root, retirement.programFile, COMMAND_PROGRAM);
  await assert.rejects(
    applyOrphanedOwnershipRetirement({
      projectRoot: root,
      action: {
        kind: 'retire-orphaned-ownership',
        retirement,
      },
    }),
    (error) => (
      error?.code === 'CONVERSION_ORPHANED_OWNERSHIP_UNSAFE'
      && /Old Program exists or changed/u.test(error.message)
    ),
  );
  assert.equal(
    (await fs.stat(path.join(root, retirement.manifestPath))).isFile(),
    true,
  );
});

test('failed orphan retirement restores the deleted manifest from its guarded recovery copy', async (t) => {
  const { discovery, root } = await reorganizedCommandProject(t);
  const [retirement] = deriveOrphanedOwnershipRetirements(
    discovery,
    entrypointProposal(),
  );
  await writeWorkspace(
    root,
    ownershipPathFor('genesis/entrypoint.md'),
    stableJson(buildOwnershipManifest(
      'genesis/entrypoint.md',
      ['src/cli.js'],
      { primaryPath: 'bin/genesis.js' },
    )),
  );
  const before = await fs.readFile(
    path.join(root, retirement.manifestPath),
    'utf8',
  );
  let contextChecks = 0;
  await assert.rejects(
    applyOrphanedOwnershipRetirement({
      projectRoot: root,
      action: {
        kind: 'retire-orphaned-ownership',
        retirement,
      },
      assertContextCurrent: async () => {
        contextChecks += 1;
        if (contextChecks === 2) throw new Error('simulated finalize failure');
      },
    }),
    (error) => (
      error?.code === 'INSTALLATION_FAILED'
      && /displaced files were restored/u.test(error.message)
    ),
  );
  assert.equal(
    await fs.readFile(path.join(root, retirement.manifestPath), 'utf8'),
    before,
  );
});

test('conversion discovery blocks an orphan manifest whose former ownership cannot be parsed', async (t) => {
  const root = await createGitProject(t, {
    '.genesis/ownership/cli.md.json': '{"schemaVersion":5,"files":[]}',
    'src/cli.js': 'export function runCli() { return "ok"; }\n',
  });
  const discovery = await discoverConversion({
    projectRoot: root,
    gitContext: await gitContext(root),
  });
  assert.equal(discovery.blocked, true);
  assert.deepEqual(discovery.inventory.orphanedOwnershipManifests, []);
  assert.equal(
    discovery.inventory.ownershipConflicts.some((diagnostic) => (
      diagnostic.code === 'OWNERSHIP_MANIFEST_MALFORMED'
      && diagnostic.details.path === '.genesis/ownership/cli.md.json'
    )),
    true,
  );
});
