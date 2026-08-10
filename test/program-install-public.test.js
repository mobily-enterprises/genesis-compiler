import assert from 'node:assert/strict';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  installProgramWrites,
  PROGRAM_INSTALL_FAULT_POINTS,
  readProgramInstallJournal,
  recoverProgramInstall,
  resumeProgramInstall,
} from '../src/index/program-install.js';
import { sha256, stableJson } from '../src/index/utils.js';

const RUN_ID = 'program-install-test';
const INPUT_IDENTITY = sha256('accepted Program proposal');

async function absent(file) {
  await assert.rejects(readFile(file), (error) => error.code === 'ENOENT');
}

async function fixture(t) {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-program-install-'));
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  await mkdir(path.join(projectRoot, 'genesis'), { recursive: true });
  await mkdir(path.join(projectRoot, '.genesis/index'), { recursive: true });
  await writeFile(path.join(projectRoot, 'genesis/z-existing.md'), 'old Program\n');
  await writeFile(path.join(projectRoot, 'genesis/remove.md'), 'obsolete Program\n');
  await writeFile(path.join(projectRoot, '.genesis/index/stale.json'), '{"stale":true}\n');
  await chmod(path.join(projectRoot, 'genesis/z-existing.md'), 0o644);
  const journalPath = path.join(projectRoot, '.private/install/journal.json');
  const operations = [
    {
      action: 'write',
      path: 'genesis/z-existing.md',
      content: '# Replaced Program\n',
      mode: 0o644,
    },
    {
      action: 'write',
      path: 'genesis/a-new.md',
      content: '# New Program\n',
      mode: 0o755,
    },
    { action: 'delete', path: 'genesis/remove.md' },
    {
      action: 'write',
      path: '.genesis/index/a-new.md.json',
      content: '{"path":"genesis/a-new.md"}\n',
      mode: 0o644,
    },
    { action: 'delete', path: '.genesis/index/stale.json' },
    {
      action: 'write',
      path: '.genesis/program.json',
      content: '{"status":"current"}\n',
      mode: 0o644,
    },
  ];
  return { projectRoot, journalPath, operations };
}

function options(value, extra = {}) {
  return {
    projectRoot: value.projectRoot,
    journalPath: value.journalPath,
    runId: RUN_ID,
    inputIdentity: INPUT_IDENTITY,
    ...extra,
  };
}

async function assertInstalled(value) {
  assert.equal(
    await readFile(path.join(value.projectRoot, 'genesis/z-existing.md'), 'utf8'),
    '# Replaced Program\n',
  );
  assert.equal(
    await readFile(path.join(value.projectRoot, 'genesis/a-new.md'), 'utf8'),
    '# New Program\n',
  );
  assert.notEqual(
    (await stat(path.join(value.projectRoot, 'genesis/a-new.md'))).mode & 0o111,
    0,
  );
  await absent(path.join(value.projectRoot, 'genesis/remove.md'));
  assert.equal(
    await readFile(path.join(value.projectRoot, '.genesis/index/a-new.md.json'), 'utf8'),
    '{"path":"genesis/a-new.md"}\n',
  );
  await absent(path.join(value.projectRoot, '.genesis/index/stale.json'));
  assert.equal(
    await readFile(path.join(value.projectRoot, '.genesis/program.json'), 'utf8'),
    '{"status":"current"}\n',
  );
}

async function temporaryArtifacts(root) {
  const found = [];
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(absolute);
      else if (entry.name.includes('.genesis-program-install-')) found.push(absolute);
    }
  }
  await visit(root);
  return found;
}

test('one canonical journal preserves caller order, write bytes, deletions, and receipt-last installation', async (t) => {
  const value = await fixture(t);
  const events = [];
  const journal = await installProgramWrites(options(value, {
    operations: value.operations,
    faultInjector: async (event) => events.push(event),
  }));

  assert.equal(journal.status, 'completed');
  assert.equal(journal.nextOperation, value.operations.length);
  assert.deepEqual(
    journal.operations.map(({ action, path: relative }) => [action, relative]),
    value.operations.map(({ action, path: relative }) => [action, relative]),
  );
  assert.equal(journal.operations[0].before.hash, sha256('old Program\n'));
  assert.equal(journal.operations[0].after.hash, sha256('# Replaced Program\n'));
  assert.equal(
    Buffer.from(journal.operations[0].contentBase64, 'base64').toString('utf8'),
    '# Replaced Program\n',
  );
  assert.deepEqual(journal.operations[2].after, {
    exists: false,
    hash: null,
    mode: null,
  });
  assert.equal(journal.operations[2].contentBase64, null);
  assert.deepEqual(events.map(({ point }) => point), [
    'journal-created',
    ...value.operations.map(() => 'operation-applied'),
    'completed',
  ]);
  assert.deepEqual(PROGRAM_INSTALL_FAULT_POINTS, [
    'journal-created',
    'operation-applied',
    'completed',
  ]);

  const raw = await readFile(value.journalPath, 'utf8');
  assert.equal(raw, stableJson(JSON.parse(raw)));
  assert.equal((await stat(value.journalPath)).mode & 0o777, 0o600);
  assert.deepEqual(await temporaryArtifacts(value.projectRoot), []);
  await assertInstalled(value);
});

test('proposal before-state preconditions reject a change before journal creation', async (t) => {
  const value = await fixture(t);
  const target = path.join(value.projectRoot, 'genesis/z-existing.md');
  const operations = value.operations.map((operation, index) => (
    index === 0
      ? {
        ...operation,
        before: {
          exists: true,
          hash: sha256('old Program\n'),
          mode: 0o100644,
        },
      }
      : operation
  ));
  await writeFile(target, 'concurrent edit\n');

  await assert.rejects(
    installProgramWrites(options(value, { operations })),
    (error) => error.code === 'PROGRAM_INSTALL_CONCURRENT_CHANGE'
      && /changed after proposal validation/u.test(error.message),
  );
  assert.equal(await readFile(target, 'utf8'), 'concurrent edit\n');
  await absent(value.journalPath);
});

test('a crash after every ordered operation rolls forward from current == after', async (t) => {
  for (const crashIndex of [0, 1, 2, 3, 4, 5]) {
    await t.test(`operation ${crashIndex}`, async (subtest) => {
      const value = await fixture(subtest);
      await assert.rejects(
        installProgramWrites(options(value, {
          operations: value.operations,
          faultInjector: async ({ point, index }) => {
            if (point === 'operation-applied' && index === crashIndex) {
              throw new Error(`crash after ${index}`);
            }
          },
        })),
        new RegExp(`crash after ${crashIndex}`),
      );

      const interrupted = await readProgramInstallJournal(value.journalPath);
      assert.equal(interrupted.status, 'running');
      assert.equal(interrupted.nextOperation, crashIndex);
      const recovered = await recoverProgramInstall(options(value));
      assert.equal(recovered.status, 'completed');
      await assertInstalled(value);
      assert.deepEqual(await temporaryArtifacts(value.projectRoot), []);
    });
  }
});

test('recovery refuses the next target when it matches neither before nor after', async (t) => {
  const value = await fixture(t);
  await assert.rejects(
    installProgramWrites(options(value, {
      operations: value.operations,
      faultInjector: async ({ point, index }) => {
        if (point === 'operation-applied' && index === 0) throw new Error('pause');
      },
    })),
    /pause/u,
  );
  await writeFile(
    path.join(value.projectRoot, 'genesis/a-new.md'),
    'concurrent edit\n',
  );

  await assert.rejects(
    resumeProgramInstall(options(value)),
    (error) => error.code === 'PROGRAM_INSTALL_CONCURRENT_CHANGE',
  );
  assert.equal(
    await readFile(path.join(value.projectRoot, 'genesis/z-existing.md'), 'utf8'),
    '# Replaced Program\n',
  );
  assert.equal(
    await readFile(path.join(value.projectRoot, 'genesis/a-new.md'), 'utf8'),
    'concurrent edit\n',
  );
  assert.equal(
    await readFile(path.join(value.projectRoot, 'genesis/remove.md'), 'utf8'),
    'obsolete Program\n',
  );
});

test('identity and operation validation reject stale or ambiguous recovery', async (t) => {
  const value = await fixture(t);
  await assert.rejects(
    installProgramWrites(options(value, {
      operations: value.operations,
      faultInjector: async ({ point }) => {
        if (point === 'journal-created') throw new Error('pause');
      },
    })),
    /pause/u,
  );
  await assert.rejects(
    recoverProgramInstall(options(value, { runId: 'another-run' })),
    (error) => error.code === 'PROGRAM_INSTALL_IDENTITY_MISMATCH',
  );
  await assert.rejects(
    recoverProgramInstall(options(value, { inputIdentity: sha256('other inputs') })),
    (error) => error.code === 'PROGRAM_INSTALL_IDENTITY_MISMATCH',
  );

  const noOp = await fixture(t);
  await assert.rejects(
    installProgramWrites(options(noOp, {
      operations: [{
        action: 'write',
        path: 'genesis/z-existing.md',
        content: 'old Program\n',
        mode: 0o644,
      }],
    })),
    (error) => error.code === 'PROGRAM_INSTALL_JOURNAL_INVALID',
  );
  const missingDelete = await fixture(t);
  await assert.rejects(
    installProgramWrites(options(missingDelete, {
      operations: [{ action: 'delete', path: 'genesis/missing.md' }],
    })),
    (error) => error.code === 'PROGRAM_INSTALL_JOURNAL_INVALID',
  );
});

test('legacy writes input remains a thin compatibility path', async (t) => {
  const value = await fixture(t);
  const journal = await installProgramWrites(options(value, {
    writes: [{
      path: 'genesis/z-existing.md',
      content: 'legacy write\n',
      mode: 0o644,
    }],
  }));
  assert.deepEqual(journal.operations.map(({ action }) => action), ['write']);
  assert.equal(
    await readFile(path.join(value.projectRoot, 'genesis/z-existing.md'), 'utf8'),
    'legacy write\n',
  );
});
