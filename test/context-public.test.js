import assert from 'node:assert/strict';
import test from 'node:test';

import { synchronizationModelCapsule } from '../src/index/context.js';

function capsule(mode = 'PROGRAM_TO_IMPLEMENTATION') {
  const largeImplementation = 'export const retained = true;\n'.repeat(20_000);
  const largeAsset = 'exact retained asset\n'.repeat(10_000);
  return {
    capsuleVersion: 1,
    mode,
    target: {
      programPath: 'genesis/example.md',
      implementationPath: 'src/example.js',
      resourcePaths: ['prompts/example.txt'],
      denyPaths: ['prompts/example.txt'],
    },
    previous: {
      program: '# Example previous\n',
      implementation: largeImplementation,
      auxiliaryImplementations: [{
        path: 'src/example-helper.js',
        source: largeImplementation,
        mode: 0o100644,
      }],
      resourceImplementations: [{
        path: 'prompts/example.txt',
        exists: true,
        contentHash: 'sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
        mode: 0o100644,
      }],
    },
    current: {
      program: '# Example current\n',
      implementation: largeImplementation,
      auxiliaryImplementations: [],
      resourceImplementations: [{
        path: 'prompts/example.txt',
        exists: true,
        contentHash: 'sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
        mode: 0o100644,
      }],
    },
    parsedProgram: {
      programPath: 'genesis/example.md',
      title: 'Example',
      boundaryKind: null,
      valid: true,
      diagnostics: [],
      uses: [{ symbol: 'Shared thing', provider: '@/shared.md#shared-thing' }],
      provides: [{ id: 'example', name: 'example', kind: 'function' }],
      typeReferences: ['Shared type'],
      defaultReferences: ['default@example'],
    },
    sourceFacts: null,
    sourceSurfaceEvidence: null,
    resolvedReferences: [{
      symbol: 'Exact asset',
      provider: 'asset:prompts/exact.txt',
      kind: 'asset',
      content: largeAsset,
      targetFile: 'prompts/exact.txt',
      contentHash: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      mode: 0o100644,
    }, {
      symbol: 'Shared type',
      provider: '@/types.md#shared-type',
      kind: 'type',
      description: 'A large type description. '.repeat(2_000),
      programPath: 'genesis/types.md',
      targetFile: null,
      contentHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    }],
    semanticDefaults: null,
    resolutionDiagnostics: [],
    compilationHints: [],
    retainedPackageContext: null,
    technologyStack: { path: 'genesis/stack.md', contextFiles: [] },
    runnerProfile: { id: 'nodejs' },
    sharedTypes: null,
    compilerAssets: { schema: largeAsset },
    dependencyHash: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
    contextHash: 'sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
  };
}

test('the model capsule retains semantic authority but inventories large readable source', () => {
  const full = capsule();
  const bounded = synchronizationModelCapsule(full);
  assert.equal(bounded.current.program.source, '# Example current\n');
  assert.equal(Object.hasOwn(bounded.current.implementation, 'source'), false);
  assert.equal(bounded.current.implementation.sourceHash.startsWith('sha256:'), true);
  assert.equal(Object.hasOwn(bounded.previous.program, 'source'), false);
  assert.deepEqual(bounded.current.resourceImplementations, [{
    path: 'prompts/example.txt',
    exists: true,
    contentHash: 'sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
    mode: 0o644,
    instruction: 'Read prompts/example.txt with candidate_read when its exact contents are needed.',
  }]);
  assert.equal(Object.hasOwn(bounded.current.resourceImplementations[0], 'source'), false);
  assert.deepEqual(bounded.target.denyPaths, ['prompts/example.txt']);
  assert.equal(Object.hasOwn(bounded.resolvedReferences[0], 'content'), false);
  assert.equal(bounded.resolvedReferences[0].contentBytes > 100_000, true);
  assert.match(bounded.resolvedReferences[0].contentInstruction, /candidate_read/u);
  assert.equal(Object.hasOwn(bounded.resolvedReferences[1], 'description'), false);
  assert.equal(bounded.resolvedReferences[1].descriptionBytes > 10_000, true);
  assert.deepEqual(Object.keys(bounded.compilerAssets.schema).sort(), [
    'bytes',
    'contentHash',
  ]);
  assert.equal(
    Buffer.byteLength(JSON.stringify(bounded), 'utf8')
      < Buffer.byteLength(JSON.stringify(full), 'utf8') / 20,
    true,
  );
});

test('reverse reconciliation retains the prior Program but not prior implementation bytes', () => {
  const bounded = synchronizationModelCapsule(capsule('RECONCILE_BOTH'));
  assert.equal(bounded.previous.program.source, '# Example previous\n');
  assert.equal(Object.hasOwn(bounded.previous.implementation, 'source'), false);
  assert.equal(
    Object.hasOwn(bounded.previous.auxiliaryImplementations[0], 'source'),
    false,
  );
});
