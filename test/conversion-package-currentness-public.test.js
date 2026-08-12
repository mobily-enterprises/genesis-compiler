import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { convertProject } from '../src/index.js';
import {
  applyPackageCurrentness,
  conversionActions,
} from '../src/index/conversion-apply.js';
import { checkProgramTree } from '../src/index/check.js';
import {
  beginJournalAction,
  newConversionJournal,
  prepareJournalAction,
  readConversionJournal,
  writeConversionJournal,
} from '../src/index/conversion-journal.js';
import { gitContext } from '../src/index/git.js';
import { readSemanticProjectIndex } from '../src/index/project-index.js';
import { expectedProgramRevision } from '../src/index/machine-provenance.js';
import { machineDeslopPolicyIdentity } from '../src/index/machine-quality.js';
import {
  PACKAGE_CURRENTNESS_PATH,
  inspectPackageCurrentness,
} from '../src/index/package-currentness.js';
import {
  buildOwnershipManifest,
  ownershipPathFor,
} from '../src/index/ownership.js';
import { readTechnologyStack } from '../src/index/stack.js';
import { pathState, stableJson } from '../src/index/utils.js';
import {
  GREETING_PROGRAM,
  STACK_SOURCE,
  acceptFixtureProgramAuthority,
  createGitProject,
  git,
  noChangeDeslopRunner,
  writeFiles,
} from './oracle-helpers.js';

const PROGRAM_PATH = 'genesis/src/greet.js.md';
const PRIMARY_PATH = 'src/greet.js';
const DESCRIPTOR_PATH = 'package.descriptor.mjs';
const RESOURCE_PATH = 'assets/greeting-suffix.txt';
const PRIMARY_SOURCE = `import { readFileSync } from 'node:fs';

const suffix = readFileSync(
  new URL('../assets/greeting-suffix.txt', import.meta.url),
  'utf8',
).trim();

export const greet = (name) => \`Hello, \${name}\${suffix}\`;
`;
const VERIFY_STACK_SOURCE = `${STACK_SOURCE}

## Commands

### Project

- Verify \`package conversion fixture\`: \`node\` \`-e\` \`process.stdout.write("verified")\`
`;
const DESCRIPTOR_SOURCE = `const descriptor = {
  packageVersion: 1,
  packageId: "genesis-oracle-fixture",
  version: "1.0.0",
  metadata: {
    apiSummary: {
      surfaces: [{ subpath: ".", summary: "Exports the greeting library." }]
    }
  },
  mutations: {
    dependencies: { runtime: {}, dev: {} },
    packageJson: { scripts: {} },
    files: []
  }
};

export default descriptor;
`;

function wrappedDescriptor(helper, callee = 'deepFreeze') {
  return DESCRIPTOR_SOURCE
    .replace(
      'const descriptor = {',
      `${helper}\n\nconst descriptor = ${callee}({`,
    )
    .replace('\n};\n\nexport default descriptor;', '\n});\n\nexport default descriptor;');
}

const PROVEN_DEEP_FREEZE_DESCRIPTOR = wrappedDescriptor(`function deepFreeze(value) {
  for (const child of Object.values(value)) {
    if (child !== null && typeof child === "object") {
      deepFreeze(child);
    }
  }

  return Object.freeze(value);
}`);

async function packageProject(t) {
  const manifest = {
    name: 'genesis-oracle-fixture',
    version: '1.0.0',
    private: true,
    type: 'module',
    files: ['assets', 'package.descriptor.mjs', 'src'],
    exports: `./${PRIMARY_PATH}`,
  };
  const lock = {
    name: manifest.name,
    version: manifest.version,
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': {
        name: manifest.name,
        version: manifest.version,
      },
    },
  };
  const root = await createGitProject(t, {
    'genesis/stack.md': VERIFY_STACK_SOURCE,
    [PROGRAM_PATH]: GREETING_PROGRAM,
    [PRIMARY_PATH]: PRIMARY_SOURCE,
    [DESCRIPTOR_PATH]: DESCRIPTOR_SOURCE,
    [RESOURCE_PATH]: '!\n',
    'package-lock.json': stableJson(lock),
  }, manifest);
  await acceptFixtureProgramAuthority(root, 'Provide personalized greetings.');
  const [{ modules, program: analysis }, stack, primary, descriptor, resource] = await Promise.all([
    readSemanticProjectIndex(root),
    readTechnologyStack(root),
    pathState(path.join(root, PRIMARY_PATH), false),
    pathState(path.join(root, DESCRIPTOR_PATH), false),
    pathState(path.join(root, RESOURCE_PATH), false),
  ]);
  const programRevision = expectedProgramRevision({
    analysis,
    environment: 'project',
    modules,
    programPath: PROGRAM_PATH,
    stack,
  });
  const qualityPolicy = await machineDeslopPolicyIdentity({
    environments: ['project'],
    stack,
  });
  const ownership = buildOwnershipManifest(PROGRAM_PATH, [DESCRIPTOR_PATH], {
    boundary: 'external',
    boundaryEvidence: [{
      kind: 'package-export',
      source: 'package.json',
      reason: 'The package root exports the greeting library.',
    }],
    environment: 'project',
    fileProvenance: [{
      path: PRIMARY_PATH,
      contentHash: primary.hash,
      mode: primary.mode,
    }, {
      path: DESCRIPTOR_PATH,
      contentHash: descriptor.hash,
      mode: descriptor.mode,
    }, {
      path: RESOURCE_PATH,
      contentHash: resource.hash,
      mode: resource.mode,
    }],
    primaryPath: PRIMARY_PATH,
    programRevision,
    publicSurfaces: [{
      kind: 'package-export',
      identity: 'genesis-oracle-fixture#greet',
      provideIds: ['@/src/greet.js.md#greet'],
    }],
    qualityPolicyHash: qualityPolicy.policyHash,
    resourcePaths: [RESOURCE_PATH],
  });
  await writeFiles(root, {
    [ownershipPathFor(PROGRAM_PATH)]: stableJson(ownership),
  });
  await checkProgramTree({ projectRoot: root });
  await git(root, ['add', '--all']);
  await git(root, [
    '-c', 'user.name=Genesis Oracle',
    '-c', 'user.email=oracle@local',
    'commit', '--quiet', '-m', 'Accept package Machine binding',
  ]);
  return { manifest, ownership, root };
}

async function applyCurrentness(root, options = {}) {
  const context = await gitContext(root);
  return applyPackageCurrentness({
    projectRoot: root,
    context,
    observeGitContext: () => gitContext(root),
    ...options,
  });
}

test('conversion schedules package acceptance last and only for an applicable root package', () => {
  const plan = {
    deterministicActions: [],
    inputStates: [],
    inventory: {
      acceptedPrograms: [],
      ownedAuxiliaries: [],
      ownedPrimaries: [],
      packageDescriptors: [{ path: DESCRIPTOR_PATH }],
      programAuthority: { accepted: false, blueprintCurrent: false },
    },
    semanticProposal: {
      blueprint: '# Blueprint\n\nA fixture.\n',
      finalArtifacts: [],
      modules: [],
      packageBoundaryChanges: [],
    },
  };
  const actions = conversionActions(plan);
  assert.deepEqual(actions.slice(-2).map(({ id, kind }) => ({ id, kind })), [{
    id: 'program:authority',
    kind: 'accept-program-authority',
  }, {
    id: 'metadata:package-currentness',
    kind: 'record-package-currentness',
  }]);

  const notApplicable = structuredClone(plan);
  notApplicable.inventory.packageDescriptors = [];
  assert.equal(
    conversionActions(notApplicable).some(({ kind }) => kind === 'record-package-currentness'),
    false,
  );
});

test('conversion accepts exact final package evidence and converges on a second pass', async (t) => {
  const { ownership, root } = await packageProject(t);
  const prepared = [];
  const first = await applyCurrentness(root, {
    onInstallPrepared: ({ writes }) => prepared.push(...writes),
  });
  assert.equal(first.status, 'updated');
  assert.deepEqual(first.changedPaths, [PACKAGE_CURRENTNESS_PATH]);
  assert.deepEqual(prepared.map(({ path: file }) => file), [PACKAGE_CURRENTNESS_PATH]);
  assert.equal(prepared[0].before.exists, false);
  assert.equal(prepared[0].after.exists, true);

  const inspected = await inspectPackageCurrentness({
    ownershipManifests: [ownership],
    projectRoot: root,
  });
  assert.equal(inspected.status, 'current');
  assert.deepEqual(inspected.resources, [{
    owner: PROGRAM_PATH,
    path: RESOURCE_PATH,
  }]);

  const second = await applyCurrentness(root);
  assert.equal(second.status, 'unchanged');
  assert.deepEqual(second.changedPaths, []);
});

test('conversion package acceptance is an explicit no-op when no package contract exists', async (t) => {
  const root = await createGitProject(t, {
    [PROGRAM_PATH]: GREETING_PROGRAM,
  });
  const result = await applyCurrentness(root);
  assert.equal(result.status, 'unchanged');
  assert.equal(result.packageCurrentness.status, 'not-applicable');
  await assert.rejects(fs.access(path.join(root, PACKAGE_CURRENTNESS_PATH)));
});

test('prepared package acceptance records recoverable before and after states', async (t) => {
  const { root } = await packageProject(t);
  const context = await gitContext(root);
  const plan = {
    planId: 'package-currentness-recovery-fixture',
    inputHash: 'sha256:fixture-input',
    inputStates: [],
  };
  const action = {
    id: 'metadata:package-currentness',
    kind: 'record-package-currentness',
  };
  let journal = newConversionJournal(plan);
  await writeConversionJournal(context, journal);
  journal = await beginJournalAction(context, journal, action, {
    inputHash: plan.inputHash,
    inputStates: [],
  });

  await assert.rejects(
    applyPackageCurrentness({
      projectRoot: root,
      context,
      observeGitContext: () => gitContext(root),
      onInstallPrepared: async ({ writes }) => {
        journal = await prepareJournalAction(context, journal, action, writes);
        throw new Error('simulated process interruption');
      },
    }),
    (error) => error.code === 'INSTALLATION_FAILED',
  );
  await assert.rejects(fs.access(path.join(root, PACKAGE_CURRENTNESS_PATH)));
  const recovered = await readConversionJournal(context);
  assert.equal(recovered.phase, 'finalizing');
  assert.equal(recovered.active.id, action.id);
  assert.deepEqual(recovered.active.preparedWrites.map(({ path: file }) => file), [
    PACKAGE_CURRENTNESS_PATH,
  ]);
  assert.equal(recovered.active.preparedWrites[0].before.exists, false);
  assert.equal(recovered.active.preparedWrites[0].after.exists, true);
});

test('package evidence changed after preparation cannot be accepted and the identity rolls back', async (t) => {
  const { manifest, root } = await packageProject(t);
  await assert.rejects(
    applyCurrentness(root, {
      onInstallPrepared: async () => {
        await writeFiles(root, {
          'package.json': stableJson({
            ...manifest,
            scripts: { test: 'node --test' },
          }),
        });
      },
    }),
    (error) => error.code === 'CONCURRENT_PROJECT_CHANGE',
  );
  await assert.rejects(fs.access(path.join(root, PACKAGE_CURRENTNESS_PATH)));
});

test('package currentness accepts only the proven recursive deepFreeze descriptor wrapper', async (t) => {
  const { ownership, root } = await packageProject(t);
  await writeFiles(root, { [DESCRIPTOR_PATH]: PROVEN_DEEP_FREEZE_DESCRIPTOR });
  const result = await applyCurrentness(root);
  assert.equal(result.status, 'updated');
  const accepted = await inspectPackageCurrentness({
    ownershipManifests: [ownership],
    projectRoot: root,
  });
  assert.equal(accepted.status, 'current');
});

test('package descriptor parsing rejects mutation, aliases, reassignment, and dynamic wrappers', async (t) => {
  const { root } = await packageProject(t);
  const beforeExport = DESCRIPTOR_SOURCE.replace(
    '\n\nexport default descriptor;',
    '\n\ndescriptor.packageId = "another-package";\n\nexport default descriptor;',
  );
  const afterExport = `${DESCRIPTOR_SOURCE}\ndescriptor.version = "9.0.0";\n`;
  const reassigned = DESCRIPTOR_SOURCE
    .replace('const descriptor = {', 'let descriptor = {')
    .replace(
      '\n\nexport default descriptor;',
      '\n\ndescriptor = { ...descriptor, packageId: "another-package" };\n\nexport default descriptor;',
    );
  const transformed = wrappedDescriptor(
    'function transform(value) { return { ...value, packageId: "another-package" }; }',
    'transform',
  );
  const aliasMutation = DESCRIPTOR_SOURCE.replace(
    '\n\nexport default descriptor;',
    '\n\nconst alias = descriptor;\nalias.version = "9.0.0";\n\nexport default descriptor;',
  );
  const assigned = DESCRIPTOR_SOURCE.replace(
    '\n\nexport default descriptor;',
    '\n\nObject.assign(descriptor, { version: "9.0.0" });\n\nexport default descriptor;',
  );
  const fakeDeepFreeze = wrappedDescriptor(
    'function deepFreeze(value) { return { ...value, packageId: "another-package" }; }',
  );
  const cases = {
    'property mutation before export': beforeExport,
    'property mutation after export': afterExport,
    'let binding reassignment': reassigned,
    'arbitrary one-argument wrapper': transformed,
    'alias mutation': aliasMutation,
    'Object.assign mutation': assigned,
    'forged deepFreeze helper': fakeDeepFreeze,
  };
  for (const [name, source] of Object.entries(cases)) {
    await t.test(name, async () => {
      await writeFiles(root, { [DESCRIPTOR_PATH]: source });
      await assert.rejects(
        applyCurrentness(root),
        (error) => error.code === 'PACKAGE_DESCRIPTOR_INVALID',
      );
      await assert.rejects(fs.access(path.join(root, PACKAGE_CURRENTNESS_PATH)));
    });
  }
});

test('resume reopens a completed package action after a reconciled repair and accepts it only before Verify', async (t) => {
  const { root } = await packageProject(t);
  let runnerCalls = 0;
  const runner = async () => {
    runnerCalls += 1;
    throw new Error('The complete accepted fixture must not invoke semantic planning.');
  };
  const plan = await convertProject({
    projectRoot: root,
    runner,
    deslopRunner: noChangeDeslopRunner,
  });
  assert.equal(plan.status, 'converged', stableJson(plan));
  assert.equal(
    conversionActions(plan).at(-1).kind,
    'record-package-currentness',
  );

  const interrupted = new Error('simulated interruption before final Verify');
  await assert.rejects(
    convertProject({
      projectRoot: root,
      runner,
      deslopRunner: noChangeDeslopRunner,
      write: true,
      onEvent: (event) => {
        if (
          event.code === 'CONVERSION_ACTION_COMPLETED'
          && event.details?.id === 'metadata:package-currentness'
        ) throw interrupted;
      },
    }),
    (error) => error === interrupted,
  );
  const context = await gitContext(root);
  const interruptedJournal = await readConversionJournal(context);
  assert.equal(interruptedJournal.status, 'running');
  assert.equal(interruptedJournal.active, null);
  assert.equal(interruptedJournal.completed.at(-1).id, 'metadata:package-currentness');

  const repairedDescriptor = `${DESCRIPTOR_SOURCE}\n// Reconciled descriptor repair.\n`;
  await writeFiles(root, { [DESCRIPTOR_PATH]: repairedDescriptor });
  const descriptorState = await pathState(path.join(root, DESCRIPTOR_PATH), false);
  const ownershipPath = ownershipPathFor(PROGRAM_PATH);
  const repairedOwnership = JSON.parse(
    await fs.readFile(path.join(root, ownershipPath), 'utf8'),
  );
  const descriptorFile = repairedOwnership.files.find(
    ({ path: file }) => file === DESCRIPTOR_PATH,
  );
  descriptorFile.contentHash = descriptorState.hash;
  descriptorFile.mode = descriptorState.mode;
  await writeFiles(root, { [ownershipPath]: stableJson(repairedOwnership) });
  const stale = await inspectPackageCurrentness({
    ownershipManifests: [repairedOwnership],
    projectRoot: root,
  });
  assert.equal(stale.status, 'modified');

  const events = [];
  const resumed = await convertProject({
    projectRoot: root,
    runner,
    deslopRunner: noChangeDeslopRunner,
    resume: true,
    onEvent: (event) => events.push(event),
  });
  assert.equal(resumed.status, 'completed');
  assert.equal(runnerCalls, 0);
  assert.equal(events.some(
    ({ code }) => code === 'CONVERSION_RECONCILED_INPUT_ACCEPTED',
  ), true);
  assert.equal(events.some(
    ({ code }) => code === 'CONVERSION_PACKAGE_CURRENTNESS_REOPENED',
  ), true);
  assert.equal(events.findIndex(
    ({ code }) => code === 'CONVERSION_PACKAGE_CURRENTNESS_REOPENED',
  ) < events.findIndex(
    ({ code }) => code === 'CONVERSION_VERIFICATION_COMMAND',
  ), true);
  const completedIds = resumed.journal.completed.filter(
    (id) => id === 'metadata:package-currentness',
  );
  assert.deepEqual(completedIds, ['metadata:package-currentness']);
  const accepted = await inspectPackageCurrentness({
    ownershipManifests: [repairedOwnership],
    projectRoot: root,
  });
  assert.equal(accepted.status, 'current');
});

test('the post-Verify gate rejects package evidence changed after final acceptance', async (t) => {
  const { manifest, root } = await packageProject(t);
  const runner = async () => {
    throw new Error('The complete accepted fixture must not invoke semantic planning.');
  };
  await convertProject({
    projectRoot: root,
    runner,
    deslopRunner: noChangeDeslopRunner,
  });
  let changed = false;
  await assert.rejects(
    convertProject({
      projectRoot: root,
      runner,
      deslopRunner: noChangeDeslopRunner,
      write: true,
      onEvent: async (event) => {
        if (event.code !== 'CONVERSION_VERIFICATION_COMMAND' || changed) return;
        changed = true;
        await writeFiles(root, {
          'package.json': stableJson({
            ...manifest,
            scripts: { test: 'node --test' },
          }),
        });
      },
    }),
    (error) => (
      error.code === 'CONVERSION_FINAL_PROJECT_INVALID'
      && error.details.packageCurrentnessStatus === 'modified'
    ),
  );
  assert.equal(changed, true);
  const journal = await readConversionJournal(await gitContext(root));
  assert.equal(journal.status, 'running');
  assert.equal(journal.completed.at(-1).id, 'metadata:package-currentness');
});
