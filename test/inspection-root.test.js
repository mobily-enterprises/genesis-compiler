import assert from 'node:assert/strict';
import test from 'node:test';

import {
  initialize,
  inspectCollaboration,
  inspectPasses,
  inspectProject,
  inspectSubsystems,
  setProcessStarter,
} from '../src/index.js';
import { hostStarter, testProject, writeSubsystemMap } from './helpers.js';

// The inspections a host repeats for a project root it already knows, such as on every page of a session.
const INSPECTIONS = { inspectProject, inspectPasses, inspectCollaboration, inspectSubsystems };

async function readyProject(t) {
  const root = await testProject(t, {
    files: {
      'src/value.js': 'export const value = 1;\n',
      'genesis/program/values/read.md': '# Read a value\n\n## Sources\n\n- Main: `src/value.js`\n\n## Public contract\n\nReturns the value.\n',
    },
  });
  await writeSubsystemMap(root, [['values', ['genesis/program/values/read.md'], '.']]);
  await initialize({ projectRoot: root });
  return root;
}

/** Runs `operation` with a recording host starter and returns its result and the Git root discoveries it started. */
async function discoveries(operation) {
  const calls = [];
  const previous = setProcessStarter(hostStarter(calls));
  try {
    const result = await operation();
    return { result, discoveries: calls.filter(({ args }) => args.includes('--show-toplevel')).length };
  } finally {
    setProcessStarter(previous);
  }
}

test('directory root mode answers as repository mode, without asking Git for the root', async (t) => {
  const root = await readyProject(t);
  for (const [name, inspect] of Object.entries(INSPECTIONS)) {
    const repository = await discoveries(() => inspect({ projectRoot: root }));
    const directory = await discoveries(() => inspect({ projectRoot: root, rootMode: 'directory' }));
    assert.deepEqual(directory.result, repository.result, name);
    // Repository mode stays the default, and discovers the root once, however many parts of the project it reads.
    assert.equal(repository.discoveries, 1, `${name} in repository mode`);
    assert.equal(directory.discoveries, 0, `${name} in directory mode`);
  }
  assert.equal((await inspectProject({ projectRoot: root, rootMode: 'directory' })).state, 'ready');
});

test('directory root mode needs an explicit absolute directory, and no other root mode exists', async (t) => {
  const root = await readyProject(t);
  for (const [name, inspect] of Object.entries(INSPECTIONS)) {
    await assert.rejects(inspect({ projectRoot: 'relative/project', rootMode: 'directory' }), TypeError, name);
    await assert.rejects(inspect({ projectRoot: root, rootMode: 'nearest' }), /rootMode must be repository or directory/u, name);
  }
});
