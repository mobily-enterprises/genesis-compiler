import assert from 'node:assert/strict';
import {
  access,
  chmod,
  mkdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  checkProgram,
  nextProject as nextProjectPublic,
  synchronizeFile as synchronizeFilePublic,
  updateProject,
} from '../src/index.js';
import {
  newConversionJournal,
  writeConversionJournal,
} from '../src/index/conversion-journal.js';
import { loadConversionPlan } from '../src/index/conversion-plan.js';
import { gitContext } from '../src/index/git.js';
import { authorProgramProject } from '../src/index/program-authoring.js';
import { readProgramReceipt } from '../src/index/program-receipt.js';
import {
  createGitProject,
  acceptFixtureProgramAuthority,
  git,
  report,
  noChangeDeslopRunner,
  STACK_SOURCE,
  writeConversionProposal,
  writeFixtureProgramReceipt,
  writeFiles,
} from './oracle-helpers.js';

function nextProject(options) {
  return nextProjectPublic({ deslopRunner: noChangeDeslopRunner, ...options });
}

function synchronizeFile(options) {
  return synchronizeFilePublic({ deslopRunner: noChangeDeslopRunner, ...options });
}

const BLUEPRINT = `# Blueprint

Provide a greeting for a named person.
`;

const COMMAND_BLUEPRINT = `# Blueprint

Provide a command that prints a greeting.
`;

const PROGRAM = `# Greeting library

## Boundary

\`library\`

External consumers: Applications outside this Program use the distributed greeting library.

## Uses

- Nothing outside this file.

## Provides

### \`greet()\`

#### Parameters

* \`name\`: the recipient name as text

#### What it does

It returns a greeting for \`name\`.

#### Returns

The greeting text.
`;

const COMMAND_PROGRAM = `# Greeting command

## Boundary

\`command\`

## Uses

- Nothing outside this file.

## Provides

### \`greet\`

#### Parameters

No parameters.

#### What it does

It prints a greeting and completes successfully.

#### Returns

No direct value; the process status is zero.
`;

const TYPES = `# Project types

## Uses

- Nothing outside this file.

## Provides

### \`Shared value\`

A structured value containing a \`text\` field.
`;

const PROJECT_STACK = `# Stack

## Provided

- Run a JavaScript library in the project environment.

## Execution environments

### \`project\`

- Kind: \`project\`.

## Environment

- No environment variables were supplied.

## Decided

- Keep the library dependency-free.
`;

const TARGET_PROGRAM = 'genesis/src/greet.js.md';
const TARGET_MACHINE = 'src/greet.js';
const TARGET_MACHINE_SOURCE = 'export const greet = (name) => `Hello, ${name}!`;\n';
const TYPED_PROGRAM = PROGRAM.replace(
  'the recipient name as text',
  'a [Shared value]',
);

const OLD_PROVIDER = `# Greeting formatter

## Boundary

\`library\`

External consumers: Applications outside this Program use the greeting formatter.

## Uses

- Nothing outside this file.

## Provides

### \`oldGreeting()\`

#### Parameters

* \`name\`: the recipient name as text

#### What it does

It returns the old greeting for \`name\`.

#### Returns

The greeting text.
`;

const OLD_CONSUMER = `# Public greeting

## Boundary

\`library\`

External consumers: Applications outside this Program use the public greeting.

## Uses

- [\`oldGreeting()\`](@/a-provider.md#oldgreeting)

## Provides

### \`publicGreeting()\`

#### Parameters

* \`name\`: the recipient name as text

#### What it does

It calls \`oldGreeting()\` with \`name\`.

#### Returns

The greeting text.
`;

const NEW_PROVIDER = OLD_PROVIDER
  .replaceAll('oldGreeting', 'newGreeting')
  .replace('old greeting', 'new greeting');
const NEW_CONSUMER = OLD_CONSUMER
  .replaceAll('oldGreeting', 'newGreeting')
  .replace('#oldgreeting', '#newgreeting');

const ORDERED_PROVIDER_PROGRAM_PATH = 'genesis/src/z-provider.js.md';
const ORDERED_PROVIDER_MACHINE_PATH = 'src/z-provider.js';
const ORDERED_CONSUMER_PROGRAM_PATH = 'genesis/src/a-consumer.js.md';
const ORDERED_CONSUMER_MACHINE_PATH = 'src/a-consumer.js';
const ORDERED_CONSUMER_PROGRAM = OLD_CONSUMER.replace(
  '@/a-provider.md#oldgreeting',
  '@/src/z-provider.js.md#oldgreeting',
);
const ORDERED_PROVIDER_SOURCE = `export function oldGreeting(name) {
  return \`Hello, \${name}!\`;
}
`;
const ORDERED_CONSUMER_SOURCE = `import { oldGreeting } from './z-provider.js';

export function publicGreeting(name) {
  return oldGreeting(name);
}
`;

const AUTHORITY_CONVERSION_PROPOSAL = {
  schemaVersion: 4,
  status: 'ready',
  summary: 'Accept the existing greeting as the complete application.',
  blueprint: BLUEPRINT,
  modules: [],
  finalArtifacts: [],
  anchorExpansion: [],
  unrelatedPaths: [],
  diagnostics: [],
};

function conversionPlanner(calls) {
  return async ({ mode, workspaceRoot }) => {
    calls.push(mode);
    assert.equal(mode, 'CONVERT_PROJECT');
    await writeConversionProposal(workspaceRoot, AUTHORITY_CONVERSION_PROPOSAL);
    return report(mode, 'updated', AUTHORITY_CONVERSION_PROPOSAL.summary, {
      implementationChanges: [],
    });
  };
}

function unacceptedProgramFixture(t) {
  return createGitProject(t, {
    'genesis/stack.md': `${STACK_SOURCE}
## Commands

### Project

- Verify \`fixture verification\`: \`node\` \`-e\` \`process.exit(0)\`
`,
    'genesis/src/greeting.js.md': PROGRAM,
    'src/greeting.js': 'export const greet = (name) => `Hello, ${name}!`;\n',
  }, { exports: './src/greeting.js' });
}

function withSession(value, sessionId) {
  Object.defineProperty(value, 'runner', {
    enumerable: false,
    value: Object.freeze({ sessionId }),
  });
  return value;
}

function programProposal(source = PROGRAM, strategy = 'incremental') {
  return withSession({
    schemaVersion: 3,
    strategy,
    operations: [{ action: 'write', path: 'genesis/greeting.md', source }],
  }, 'next-program-session');
}

function commandMachineProposalRunner(sessionId = 'machine-currency-session') {
  return async ({ workspaceRoot }) => {
    const manifestPath = path.join(workspaceRoot, 'package.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.bin = { greet: './src/greet.mjs' };
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const entry = path.join(workspaceRoot, 'src/greet.mjs');
    await mkdir(path.dirname(entry), { recursive: true });
    await writeFile(entry, '#!/usr/bin/env node\nconsole.log("Hello!");\n');
    await chmod(entry, 0o755);
    return withSession({
      schemaVersion: 1,
      status: 'ready',
      code: '',
      message: '',
      modules: [{
        programPath: 'genesis/greeting.md',
        environment: 'command-line',
        primary: 'src/greet.mjs',
        surfaces: [{
          kind: 'command',
          identity: 'greet',
          provideIds: ['@/greeting.md#greet'],
        }],
      }],
    }, sessionId);
  };
}

async function commitAll(root, message) {
  await git(root, ['add', '--all']);
  await git(root, [
    '-c', 'user.name=Genesis Oracle',
    '-c', 'user.email=oracle@local',
    'commit', '--quiet', '-m', message,
  ]);
}

async function acceptedV5Pair(t, {
  extraFiles = {},
  program = PROGRAM,
} = {}) {
  const root = await createGitProject(t, {
    [TARGET_PROGRAM]: program,
    [TARGET_MACHINE]: TARGET_MACHINE_SOURCE,
    ...extraFiles,
  }, { exports: `./${TARGET_MACHINE}` });
  await acceptFixtureProgramAuthority(root, 'Provide a greeting for a named person.');
  await synchronizeFile({
    inputPath: TARGET_PROGRAM,
    projectRoot: root,
    runner: async () => assert.fail('initial no-change v5 capture must not call a model'),
  });
  await checkProgram({ projectRoot: root, write: true });
  await commitAll(root, 'Accept the initial v5 Machine binding');
  return root;
}

async function acceptedOrderedV5Modules(t) {
  const root = await createGitProject(t, {
    [ORDERED_PROVIDER_PROGRAM_PATH]: OLD_PROVIDER,
    [ORDERED_CONSUMER_PROGRAM_PATH]: ORDERED_CONSUMER_PROGRAM,
    [ORDERED_PROVIDER_MACHINE_PATH]: ORDERED_PROVIDER_SOURCE,
    [ORDERED_CONSUMER_MACHINE_PATH]: ORDERED_CONSUMER_SOURCE,
  }, {
    exports: {
      './provider': `./${ORDERED_PROVIDER_MACHINE_PATH}`,
      './consumer': `./${ORDERED_CONSUMER_MACHINE_PATH}`,
    },
  });
  await acceptFixtureProgramAuthority(
    root,
    'Provide a public greeting through one shared formatter.',
  );
  for (const inputPath of [
    ORDERED_PROVIDER_PROGRAM_PATH,
    ORDERED_CONSUMER_PROGRAM_PATH,
  ]) {
    await synchronizeFile({
      inputPath,
      projectRoot: root,
      runner: async () => assert.fail('initial no-change v5 capture must not call a model'),
    });
  }
  await checkProgram({ projectRoot: root, write: true });
  await commitAll(root, 'Accept two dependency-ordered v5 Machine bindings');
  return root;
}

test('next assesses v5 Machine output drift even after the changed bytes are committed', async (t) => {
  const root = await acceptedV5Pair(t);
  await writeFiles(root, {
    [TARGET_MACHINE]: `${TARGET_MACHINE_SOURCE}// committed Machine refinement\n`,
  });
  await commitAll(root, 'Commit Machine drift without changing its v5 binding');
  assert.equal((await git(root, ['status', '--porcelain'])).trim(), '');

  let calls = 0;
  const assessed = await nextProject({
    projectRoot: root,
    runner: async ({ mode, prompt }) => {
      calls += 1;
      assert.equal(mode, 'IMPLEMENTATION_TO_PROGRAM');
      assert.match(prompt, /Assess Machine conformance/u);
      return report(mode, 'unchanged', 'The committed Machine refinement adds no product meaning.');
    },
  });

  assert.equal(calls, 1);
  assert.equal(assessed.transition.id, 'synchronize-machine');
  assert.equal(assessed.result.mode, 'MACHINE_ASSESSMENT');
  const checked = await checkProgram({ projectRoot: root });
  assert.equal(checked.update.layers[2].bindings[0].outputStatus, 'current');
});

test('next realizes v5 referenced-type drift even when the selected Program is Git-clean', async (t) => {
  const root = await acceptedV5Pair(t, {
    extraFiles: { 'genesis/types.md': TYPES },
    program: TYPED_PROGRAM,
  });
  await writeFiles(root, {
    'genesis/types.md': TYPES.replace('structured value', 'normalized structured value'),
  });
  await writeFixtureProgramReceipt(root, 'Provide a greeting for a named person.');
  await checkProgram({ projectRoot: root, write: true });
  await commitAll(root, 'Accept a referenced shared-type refinement');
  assert.equal((await git(root, ['status', '--porcelain'])).trim(), '');

  let calls = 0;
  const realized = await nextProject({
    projectRoot: root,
    runner: async ({ mode }) => {
      calls += 1;
      assert.equal(mode, 'PROGRAM_TO_IMPLEMENTATION');
      return report(mode, 'unchanged', 'The implementation already accepts the refined shared type.');
    },
  });

  assert.equal(calls, 1);
  assert.equal(realized.transition.id, 'synchronize-machine');
  assert.equal(realized.result.mode, 'PROGRAM_TO_IMPLEMENTATION');
  const checked = await checkProgram({ projectRoot: root });
  assert.equal(checked.update.layers[2].bindings[0].inputStatus, 'current');
});

test('next realizes v5 relevant-Stack drift even when Program files are Git-clean', async (t) => {
  const root = await acceptedV5Pair(t, {
    extraFiles: { 'genesis/stack.md': PROJECT_STACK },
  });
  await writeFiles(root, {
    'genesis/stack.md': PROJECT_STACK.replace(
      'Keep the library dependency-free.',
      'Keep the library dependency-free and use reviewed runtime conventions.',
    ),
  });
  await checkProgram({ projectRoot: root, write: true });
  await commitAll(root, 'Accept a relevant Stack refinement');
  assert.equal((await git(root, ['status', '--porcelain'])).trim(), '');

  let calls = 0;
  const realized = await nextProject({
    projectRoot: root,
    runner: async ({ mode }) => {
      calls += 1;
      assert.equal(mode, 'PROGRAM_TO_IMPLEMENTATION');
      return report(mode, 'unchanged', 'The Machine already follows the refined Stack decision.');
    },
  });

  assert.equal(calls, 1);
  assert.equal(realized.transition.id, 'synchronize-machine');
  assert.equal(realized.result.mode, 'PROGRAM_TO_IMPLEMENTATION');
  const checked = await checkProgram({ projectRoot: root });
  assert.equal(checked.update.layers[2].bindings[0].inputStatus, 'current');
});

test('next synchronizes only the first dependency-ordered v5 module per invocation', async (t) => {
  const root = await acceptedOrderedV5Modules(t);
  await writeFiles(root, {
    [ORDERED_PROVIDER_MACHINE_PATH]: `${ORDERED_PROVIDER_SOURCE}// reviewed provider drift\n`,
    [ORDERED_CONSUMER_MACHINE_PATH]: `${ORDERED_CONSUMER_SOURCE}// reviewed consumer drift\n`,
  });
  await commitAll(root, 'Commit two independent Machine output drifts');

  const before = await checkProgram({ projectRoot: root });
  assert.deepEqual(
    before.update.steps.map(({ operation }) => operation.argv),
    [
      ['genesis', 'sync', ORDERED_PROVIDER_PROGRAM_PATH],
      ['genesis', 'sync', ORDERED_CONSUMER_PROGRAM_PATH],
    ],
  );
  assert.deepEqual(
    before.update.layers[2].bindings.map(({ programPath, status }) => ({
      programPath,
      status,
    })),
    [
      { programPath: ORDERED_PROVIDER_PROGRAM_PATH, status: 'modified' },
      { programPath: ORDERED_CONSUMER_PROGRAM_PATH, status: 'modified' },
    ],
  );

  const calls = [];
  const first = await nextProject({
    projectRoot: root,
    runner: async ({ mode }) => {
      calls.push(mode);
      assert.equal(mode, 'IMPLEMENTATION_TO_PROGRAM');
      return report(mode, 'unchanged', 'The committed Machine refinement adds no product meaning.');
    },
  });
  assert.deepEqual(calls, ['IMPLEMENTATION_TO_PROGRAM']);
  assert.equal(first.transition.id, 'synchronize-machine');
  assert.deepEqual(first.transition.argv, [
    'genesis',
    'sync',
    ORDERED_PROVIDER_PROGRAM_PATH,
  ]);

  const afterFirst = await checkProgram({ projectRoot: root });
  assert.deepEqual(
    afterFirst.update.layers[2].bindings.map(({ programPath, status }) => ({
      programPath,
      status,
    })),
    [
      { programPath: ORDERED_PROVIDER_PROGRAM_PATH, status: 'current' },
      { programPath: ORDERED_CONSUMER_PROGRAM_PATH, status: 'modified' },
    ],
  );
  assert.deepEqual(afterFirst.update.steps.map(({ operation }) => operation.argv), [[
    'genesis',
    'sync',
    ORDERED_CONSUMER_PROGRAM_PATH,
  ]]);
  assert.deepEqual(afterFirst.update.nextAction.operation.argv, [
    'genesis',
    'sync',
    ORDERED_CONSUMER_PROGRAM_PATH,
  ]);
});

test('next proposes and installs Program in separate one-transition invocations', async (t) => {
  const root = await createGitProject(t, {
    'genesis/blueprint.md': BLUEPRINT,
  });
  let calls = 0;
  const proposed = await nextProject({
    projectRoot: root,
    runner: async () => {
      calls += 1;
      return programProposal();
    },
  });

  assert.equal(calls, 1);
  assert.equal(proposed.mode, 'NEXT_PROJECT');
  assert.equal(proposed.status, 'ready');
  assert.equal(proposed.transition.id, 'propose-program');
  assert.deepEqual(proposed.transition.argv, ['genesis', 'program']);
  assert.equal(proposed.result.mode, 'AUTHOR_PROGRAM');
  await assert.rejects(
    access(path.join(root, 'genesis/greeting.md')),
    (error) => error.code === 'ENOENT',
  );

  const installed = await nextProject({
    projectRoot: root,
    runner: async () => assert.fail('reviewed install must not call a model'),
  });
  assert.equal(installed.status, 'updated');
  assert.equal(installed.transition.id, 'install-program');
  assert.deepEqual(installed.transition.argv, ['genesis', 'program', '--write']);
  assert.equal(await readFile(path.join(root, 'genesis/greeting.md'), 'utf8'), PROGRAM);
  await assert.rejects(
    access(path.join(root, '.genesis/ownership')),
    (error) => error.code === 'ENOENT',
  );
});

test('next initializes only Blueprint and stops before Program authoring', async (t) => {
  const root = await createGitProject(t);
  const result = await nextProject({ projectRoot: root });

  assert.equal(result.status, 'updated');
  assert.equal(result.transition.id, 'initialize-blueprint');
  assert.equal(result.result.mode, 'INITIALIZE_BLUEPRINT');
  assert.equal(await readFile(path.join(root, 'genesis/blueprint.md'), 'utf8'), '# Blueprint\n\n');
  await assert.rejects(
    access(path.join(root, '.genesis/program.json')),
    (error) => error.code === 'ENOENT',
  );
});

test('next reviews and installs unaccepted Program conversion in separate invocations', async (t) => {
  const root = await unacceptedProgramFixture(t);
  const calls = [];
  const proposed = await nextProject({
    projectRoot: root,
    runner: conversionPlanner(calls),
  });
  assert.equal(proposed.transition.id, 'propose-conversion');
  assert.equal(proposed.status, 'planned');
  assert.deepEqual(calls, ['CONVERT_PROJECT']);
  await assert.rejects(
    access(path.join(root, 'genesis/blueprint.md')),
    (error) => error.code === 'ENOENT',
  );

  const installed = await nextProject({
    projectRoot: root,
    runner: async () => assert.fail('reviewed deterministic conversion must not replan'),
  });
  assert.equal(installed.transition.id, 'install-conversion');
  assert.equal(installed.status, 'completed');
  assert.deepEqual(calls, ['CONVERT_PROJECT']);
  assert.equal(
    await readFile(path.join(root, 'genesis/blueprint.md'), 'utf8'),
    BLUEPRINT,
  );
  assert.equal((await readProgramReceipt(root)).status, 'current');
});

test('next selects a runner only after deriving the exact current operation', async (t) => {
  const root = await unacceptedProgramFixture(t);
  const selected = [];
  const calls = [];
  const proposed = await nextProject({
    projectRoot: root,
    runnerForOperation: async (operation) => {
      selected.push(operation.id);
      return conversionPlanner(calls);
    },
  });
  assert.equal(proposed.transition.id, 'propose-conversion');
  assert.deepEqual(selected, ['propose-conversion']);
  assert.deepEqual(calls, ['CONVERT_PROJECT']);
});

test('next starts unaccepted Program adoption by selecting a compact Stack', async (t) => {
  const root = await unacceptedProgramFixture(t);
  await rm(path.join(root, 'genesis/stack.md'));

  const selected = await nextProject({
    projectRoot: root,
    runner: async () => assert.fail('Stack selection guidance must not plan conversion'),
  });
  assert.equal(selected.transition.id, 'select-stack');
  assert.deepEqual(selected.transition.argv, ['genesis', 'stack', 'list']);
  assert.equal(selected.result.mode, 'LIST_STACK_PIECES');
  await assert.rejects(
    access(path.join(root, 'genesis/blueprint.md')),
    (error) => error.code === 'ENOENT',
  );
});

test('next aborts one stale untouched conversion plan before replanning', async (t) => {
  const root = await unacceptedProgramFixture(t);
  const calls = [];
  await nextProject({ projectRoot: root, runner: conversionPlanner(calls) });
  await writeFiles(root, {
    'src/greeting.js': 'export const greet = (name) => `Hi, ${name}!`;\n',
  });

  const aborted = await nextProject({
    projectRoot: root,
    runner: async () => assert.fail('stale plan abort must not invoke planning'),
  });
  assert.equal(aborted.transition.id, 'abort-conversion');
  assert.equal(aborted.status, 'aborted');

  const fresh = await nextProject({
    projectRoot: root,
    runner: conversionPlanner(calls),
  });
  assert.equal(fresh.transition.id, 'propose-conversion');
  assert.deepEqual(calls, ['CONVERT_PROJECT', 'CONVERT_PROJECT']);
});

test('next resumes one matching running conversion journal', async (t) => {
  const root = await unacceptedProgramFixture(t);
  await nextProject({ projectRoot: root, runner: conversionPlanner([]) });
  const context = await gitContext(root);
  const plan = await loadConversionPlan(context);
  await writeConversionJournal(context, newConversionJournal(plan));

  const resumed = await nextProject({
    projectRoot: root,
    runner: async () => assert.fail('deterministic resume must not invoke planning'),
  });
  assert.equal(resumed.transition.id, 'resume-conversion');
  assert.equal(resumed.status, 'completed');
  assert.equal((await readProgramReceipt(root)).status, 'current');
});

test('next aborts a stale reviewed Program once instead of retrying its failed install forever', async (t) => {
  const root = await createGitProject(t, {
    'genesis/blueprint.md': BLUEPRINT,
  });
  const proposed = await nextProject({
    projectRoot: root,
    runner: async () => programProposal(),
  });
  assert.equal(proposed.status, 'ready');

  await writeFiles(root, {
    'genesis/blueprint.md': `${BLUEPRINT.trimEnd()}\n\nUse enthusiastic punctuation.\n`,
  });
  const aborted = await nextProject({
    projectRoot: root,
    runner: async () => assert.fail('stale proposal abort must not call a model'),
  });
  assert.equal(aborted.status, 'aborted');
  assert.equal(aborted.transition.id, 'abort-program');
  assert.deepEqual(aborted.transition.argv, ['genesis', 'program', '--abort']);
  await assert.rejects(
    access(path.join(root, 'genesis/greeting.md')),
    (error) => error.code === 'ENOENT',
  );

  let freshCalls = 0;
  const fresh = await nextProject({
    projectRoot: root,
    runner: async () => {
      freshCalls += 1;
      return programProposal(PROGRAM.replace('a greeting', 'an enthusiastic greeting'));
    },
  });
  assert.equal(freshCalls, 1);
  assert.equal(fresh.transition.id, 'propose-program');
  assert.equal(fresh.status, 'ready');
});

test('next rolls a partial Program install journal forward before parsing its temporary authority state', async (t) => {
  const root = await createGitProject(t, {
    'genesis/a-provider.md': OLD_PROVIDER,
    'genesis/z-consumer.md': OLD_CONSUMER,
  });
  const acceptedBlueprint = await writeFixtureProgramReceipt(
    root,
    'Provide a public greeting through the old formatter.',
  );
  await writeFiles(root, {
    'genesis/blueprint.md': `${acceptedBlueprint.trimEnd()}\n\nUse the new formatter name.\n`,
  });

  const proposal = await nextProject({
    projectRoot: root,
    runner: async () => withSession({
      schemaVersion: 3,
      strategy: 'incremental',
      operations: [
        { action: 'rewrite', path: 'genesis/a-provider.md', source: NEW_PROVIDER },
        { action: 'rewrite', path: 'genesis/z-consumer.md', source: NEW_CONSUMER },
      ],
    }, 'partial-install-session'),
  });
  assert.equal(proposal.transition.id, 'propose-program');

  let interrupted = false;
  await assert.rejects(
    authorProgramProject({
      projectRoot: root,
      write: true,
      installFaultInjector: async ({ point }) => {
        if (!interrupted && point === 'operation-applied') {
          interrupted = true;
          throw new Error('TEST_PARTIAL_NEXT_INSTALL');
        }
      },
    }),
    /TEST_PARTIAL_NEXT_INSTALL/u,
  );
  assert.equal(interrupted, true);
  assert.equal((await readProgramReceipt(root)).status, 'program-and-blueprint-stale');

  const recovered = await nextProject({
    projectRoot: root,
    runner: async () => assert.fail('journal recovery must not call a model'),
  });
  assert.equal(recovered.transition.id, 'install-program');
  assert.equal(recovered.status, 'updated');
  assert.equal((await readProgramReceipt(root)).status, 'current');
  assert.equal(
    await readFile(path.join(root, 'genesis/z-consumer.md'), 'utf8'),
    NEW_CONSUMER,
  );
});

test('next aborts a reviewed Machine proposal when its selected Program input changes', async (t) => {
  const root = await createGitProject(t, {
    'genesis/blueprint.md': COMMAND_BLUEPRINT,
  });
  await nextProject({
    projectRoot: root,
    runner: async () => withSession({
      schemaVersion: 3,
      strategy: 'incremental',
      operations: [{ action: 'write', path: 'genesis/greeting.md', source: COMMAND_PROGRAM }],
    }, 'machine-currency-program-session'),
  });
  await nextProject({ projectRoot: root });
  const repaired = await nextProject({
    projectRoot: root,
    runner: async () => assert.fail('generated-state repair must not call a model'),
  });
  assert.equal(repaired.transition.id, 'repair-generated-state');
  assert.deepEqual(repaired.transition.argv, ['genesis', 'check', '--write']);

  const ready = await nextProject({
    projectRoot: root,
    runner: commandMachineProposalRunner(),
  });
  assert.equal(ready.transition.id, 'propose-machine');
  assert.equal(ready.status, 'ready');

  await writeFiles(root, {
    'genesis/greeting.md': COMMAND_PROGRAM.replace(
      'prints a greeting',
      'prints a warm greeting',
    ),
  });
  const aborted = await nextProject({
    projectRoot: root,
    runner: async () => assert.fail('stale Machine abort must not call a model'),
  });
  assert.equal(aborted.transition.id, 'abort-machine');
  assert.equal(aborted.status, 'aborted');
});

test('next installs one reviewed Machine proposal and stops before any later transition', async (t) => {
  const root = await createGitProject(t, {
    'genesis/blueprint.md': COMMAND_BLUEPRINT,
  });
  await nextProject({
    projectRoot: root,
    runner: async () => withSession({
      schemaVersion: 3,
      strategy: 'incremental',
      operations: [{ action: 'write', path: 'genesis/greeting.md', source: COMMAND_PROGRAM }],
    }, 'machine-install-program-session'),
  });
  await nextProject({ projectRoot: root });
  await nextProject({
    projectRoot: root,
    runner: async () => assert.fail('generated-state repair must not call a model'),
  });

  const ready = await nextProject({
    projectRoot: root,
    runner: commandMachineProposalRunner('machine-install-session'),
  });
  assert.equal(ready.transition.id, 'propose-machine');
  assert.equal(ready.status, 'ready');
  await assert.rejects(
    access(path.join(root, 'src/greet.mjs')),
    (error) => error.code === 'ENOENT',
  );

  const installed = await nextProject({
    projectRoot: root,
    runner: async () => assert.fail('reviewed Machine install must not call a model'),
  });
  assert.equal(installed.transition.id, 'install-machine');
  assert.deepEqual(installed.transition.argv, ['genesis', 'realize', '--write']);
  assert.equal(installed.status, 'updated');
  assert.equal(
    await readFile(path.join(root, 'src/greet.mjs'), 'utf8'),
    '#!/usr/bin/env node\nconsole.log("Hello!");\n',
  );

  const afterInstall = await checkProgram({ projectRoot: root });
  assert.equal(afterInstall.update.nextAction.operation.id, 'repair-generated-state');
  assert.deepEqual(afterInstall.update.nextAction.operation.argv, [
    'genesis',
    'check',
    '--write',
  ]);
});

test('next never chooses a winner for simultaneous Blueprint and Program divergence', async (t) => {
  const root = await createGitProject(t, {
    'genesis/greeting.md': PROGRAM,
  });
  await writeFixtureProgramReceipt(root, 'Provide a greeting for a named person.');
  await writeFiles(root, {
    'genesis/blueprint.md': `${BLUEPRINT.trimEnd()}\n\nAlso add punctuation.\n`,
    'genesis/greeting.md': PROGRAM.replace('a greeting', 'a warm greeting'),
  });

  const blocked = await nextProject({
    projectRoot: root,
    runner: async () => assert.fail('a conflict without a choice cannot call a model'),
  });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.transition, null);
  assert.equal(blocked.result, null);
  assert.equal(blocked.update.outcome, 'decision');
  assert.deepEqual(
    blocked.update.choices.map(({ direction }) => direction),
    ['blueprint', 'program'],
  );

  const selected = await nextProject({
    projectRoot: root,
    resolveFrom: 'blueprint',
    runner: async () => programProposal(
      PROGRAM.replace('a greeting', 'a bright greeting'),
      'replacement',
    ),
  });
  assert.equal(selected.status, 'ready');
  assert.equal(selected.transition.id, 'propose-update-from-blueprint');
  assert.equal(selected.result.mode, 'UPDATE_PROJECT');
  assert.equal(selected.result.direction, 'blueprint');
  assert.equal(
    await readFile(path.join(root, 'genesis/greeting.md'), 'utf8'),
    PROGRAM.replace('a greeting', 'a warm greeting'),
  );

  const installed = await nextProject({
    projectRoot: root,
    runner: async () => assert.fail('reviewed authority install must not call a model'),
  });
  assert.equal(installed.status, 'updated');
  assert.equal(installed.transition.id, 'install-update');
  assert.equal(installed.result.direction, 'blueprint');
  assert.equal(
    await readFile(path.join(root, 'genesis/greeting.md'), 'utf8'),
    PROGRAM.replace('a greeting', 'a bright greeting'),
  );
  assert.equal(installed.result.machine.status, 'not-updated');
  const afterInstall = await checkProgram({ projectRoot: root });
  assert.notEqual(afterInstall.update.nextAction?.operation.id, 'install-update');
});

test('next rejects conflict resolution outside a current conflict', async (t) => {
  const root = await createGitProject(t, {
    'genesis/blueprint.md': BLUEPRINT,
  });
  await assert.rejects(
    nextProject({ projectRoot: root, resolveFrom: 'program' }),
    (error) => error.code === 'NEXT_REQUEST_INVALID'
      && /only valid for a current/u.test(error.message),
  );
});

test('next reports convergence without executing a transition', async (t) => {
  const root = await createGitProject(t, {
    'genesis/types.md': TYPES,
  });
  await writeFixtureProgramReceipt(root, 'Retain one shared value definition.');
  const repaired = await nextProject({ projectRoot: root });
  assert.equal(repaired.status, 'ok');
  assert.equal(repaired.transition.id, 'repair-generated-state');
  assert.deepEqual(repaired.transition.argv, ['genesis', 'check', '--write']);

  const result = await nextProject({ projectRoot: root });
  assert.equal(result.status, 'unchanged');
  assert.equal(result.transition, null);
  assert.equal(result.result, null);
  assert.equal(result.update.outcome, 'done');
});

test('public authority update remains an independently callable stage command', async (t) => {
  const root = await createGitProject(t, {
    'genesis/types.md': TYPES,
  });
  await writeFixtureProgramReceipt(root, 'Retain one shared value definition.');
  const result = await updateProject({ projectRoot: root });

  assert.equal(result.status, 'unchanged');
  assert.equal(result.mode, 'UPDATE_PROJECT');
  assert.deepEqual(result.nextAction.argv, ['genesis', 'next']);
});
