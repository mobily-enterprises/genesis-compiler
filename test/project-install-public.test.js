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
  installProjectOperations,
  PROJECT_INSTALL_FAULT_POINTS,
  projectInstallPlanHash,
  readProjectInstallJournal,
  recoverProjectInstall,
} from '../src/index/project-install.js';
import { sha256, stableJson } from '../src/index/utils.js';

const RUN_ID = 'project-install-test';
const INPUT_IDENTITY = sha256('exact accepted project proposal');

async function absent(file) {
  await assert.rejects(readFile(file), (error) => error.code === 'ENOENT');
}

async function fixture(t) {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-project-install-'));
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  await mkdir(path.join(projectRoot, 'src'), { recursive: true });
  await writeFile(path.join(projectRoot, 'src/existing.js'), 'old implementation\n');
  await writeFile(path.join(projectRoot, 'src/remove.js'), 'remove implementation\n');
  await writeFile(path.join(projectRoot, 'src/preserved.js'), 'precious unrelated file\n');
  await chmod(path.join(projectRoot, 'src/existing.js'), 0o644);
  await chmod(path.join(projectRoot, 'src/remove.js'), 0o755);
  const operations = [
    {
      action: 'write',
      path: 'src/existing.js',
      content: 'new implementation\n',
      mode: 0o755,
      before: {
        exists: true,
        hash: sha256('old implementation\n'),
        mode: 0o100644,
      },
    },
    {
      action: 'write',
      path: 'src/new.bin',
      content: Buffer.from([0, 1, 2, 255]),
      mode: 0o644,
      before: { exists: false, hash: null, mode: null },
    },
    {
      action: 'delete',
      path: 'src/remove.js',
      before: {
        exists: true,
        hash: sha256('remove implementation\n'),
        mode: 0o100755,
      },
    },
  ];
  const planHash = projectInstallPlanHash(operations);
  return {
    projectRoot,
    journalPath: path.join(projectRoot, '.private/install/journal.json'),
    operations,
    planHash,
  };
}

function options(value, extra = {}) {
  return {
    projectRoot: value.projectRoot,
    journalPath: value.journalPath,
    runId: RUN_ID,
    inputIdentity: INPUT_IDENTITY,
    planHash: value.planHash,
    ...extra,
  };
}

async function assertInstalled(value) {
  assert.equal(
    await readFile(path.join(value.projectRoot, 'src/existing.js'), 'utf8'),
    'new implementation\n',
  );
  assert.notEqual(
    (await stat(path.join(value.projectRoot, 'src/existing.js'))).mode & 0o111,
    0,
  );
  assert.deepEqual(
    await readFile(path.join(value.projectRoot, 'src/new.bin')),
    Buffer.from([0, 1, 2, 255]),
  );
  assert.equal(
    (await stat(path.join(value.projectRoot, 'src/new.bin'))).mode & 0o111,
    0,
  );
  await absent(path.join(value.projectRoot, 'src/remove.js'));
  assert.equal(
    await readFile(path.join(value.projectRoot, 'src/preserved.js'), 'utf8'),
    'precious unrelated file\n',
  );
}

async function temporaryArtifacts(root) {
  const found = [];
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(absolute);
      else if (entry.name.includes('.genesis-project-install-')) found.push(absolute);
    }
  }
  await visit(root);
  return found.sort();
}

test('the generic plan hash binds ordered final bytes, actions, paths, and modes', async () => {
  const base = [{
    action: 'write',
    path: 'src/a.js',
    content: 'a\n',
    mode: 0o644,
  }, {
    action: 'delete',
    path: 'src/b.js',
  }];
  const identity = projectInstallPlanHash(base);
  assert.match(identity, /^sha256:[0-9a-f]{64}$/u);
  assert.notEqual(projectInstallPlanHash([...base].reverse()), identity);
  assert.notEqual(projectInstallPlanHash([{ ...base[0], content: 'b\n' }, base[1]]), identity);
  assert.notEqual(projectInstallPlanHash([{ ...base[0], mode: 0o755 }, base[1]]), identity);
  assert.notEqual(projectInstallPlanHash([
    base[0],
    { action: 'write', path: 'src/b.js', content: '', mode: 0o644 },
  ]), identity);
  assert.throws(
    () => projectInstallPlanHash([base[0], { ...base[0] }]),
    (error) => error.code === 'PROJECT_INSTALL_JOURNAL_INVALID',
  );
});

test('one journal preserves caller order, exact before/after identities, bytes, and modes', async (t) => {
  const value = await fixture(t);
  const events = [];
  const journal = await installProjectOperations(options(value, {
    operations: value.operations,
    faultInjector: async (event) => events.push(event),
  }));

  assert.equal(journal.status, 'completed');
  assert.equal(journal.planHash, value.planHash);
  assert.equal(projectInstallPlanHash(journal.operations), value.planHash);
  assert.deepEqual(
    journal.operations.map(({ action, path: relative }) => [action, relative]),
    value.operations.map(({ action, path: relative }) => [action, relative]),
  );
  assert.deepEqual(journal.operations[0].before, value.operations[0].before);
  assert.deepEqual(journal.operations[0].after, {
    exists: true,
    hash: sha256('new implementation\n'),
    mode: 0o100755,
  });
  assert.deepEqual(journal.operations[2].after, {
    exists: false,
    hash: null,
    mode: null,
  });
  assert.deepEqual(events.map(({ point }) => point), [
    'journal-created',
    'operation-applied',
    'operation-applied',
    'operation-applied',
    'completed',
  ]);
  assert.ok(events.every(({ planHash }) => planHash === value.planHash));
  assert.deepEqual(PROJECT_INSTALL_FAULT_POINTS, [
    'journal-created',
    'operation-applied',
    'completed',
  ]);
  assert.equal(
    await readFile(value.journalPath, 'utf8'),
    stableJson(journal),
  );
  assert.equal((await stat(value.journalPath)).mode & 0o777, 0o600);
  assert.deepEqual(await temporaryArtifacts(value.projectRoot), []);
  await assertInstalled(value);
});

test('every durable fault point rolls the same exact plan forward without rollback', async (t) => {
  for (const point of PROJECT_INSTALL_FAULT_POINTS) {
    await t.test(point, async (subtest) => {
      const value = await fixture(subtest);
      let injected = false;
      await assert.rejects(
        installProjectOperations(options(value, {
          operations: value.operations,
          faultInjector: async (event) => {
            if (!injected && event.point === point) {
              injected = true;
              throw new Error(`crash at ${point}`);
            }
          },
        })),
        new RegExp(`crash at ${point}`),
      );
      assert.equal(injected, true);

      const interrupted = await readProjectInstallJournal(value.journalPath);
      assert.equal(interrupted.planHash, value.planHash);
      const recovered = await recoverProjectInstall(options(value));
      assert.equal(recovered.status, 'completed');
      assert.equal(recovered.nextOperation, value.operations.length);
      await assertInstalled(value);
      assert.deepEqual(await temporaryArtifacts(value.projectRoot), []);
    });
  }
});

test('recovery is bound to the exact root, run, input, and accepted plan', async (t) => {
  const value = await fixture(t);
  await assert.rejects(
    installProjectOperations(options(value, {
      operations: value.operations,
      faultInjector: async ({ point }) => {
        if (point === 'journal-created') throw new Error('pause');
      },
    })),
    /pause/u,
  );

  const otherRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-project-install-other-'));
  t.after(() => rm(otherRoot, { recursive: true, force: true }));
  for (const overrides of [
    { projectRoot: otherRoot },
    { runId: 'other-run' },
    { inputIdentity: sha256('other input') },
    { planHash: sha256('other plan') },
  ]) {
    await assert.rejects(
      recoverProjectInstall(options(value, overrides)),
      (error) => error.code === 'PROJECT_INSTALL_IDENTITY_MISMATCH',
    );
  }

  const planMismatch = await fixture(t);
  await assert.rejects(
    installProjectOperations(options(planMismatch, {
      planHash: sha256('wrong accepted plan'),
      operations: planMismatch.operations,
    })),
    (error) => error.code === 'PROJECT_INSTALL_IDENTITY_MISMATCH',
  );
});

test('tampering or a target matching neither frozen state stops recovery', async (t) => {
  const value = await fixture(t);
  await assert.rejects(
    installProjectOperations(options(value, {
      operations: value.operations,
      faultInjector: async ({ point, index }) => {
        if (point === 'operation-applied' && index === 0) throw new Error('pause');
      },
    })),
    /pause/u,
  );
  await writeFile(path.join(value.projectRoot, 'src/new.bin'), 'concurrent bytes\n');
  await assert.rejects(
    recoverProjectInstall(options(value)),
    (error) => error.code === 'PROJECT_INSTALL_CONCURRENT_CHANGE',
  );

  const raw = JSON.parse(await readFile(value.journalPath, 'utf8'));
  raw.planHash = sha256('tampered plan');
  await writeFile(value.journalPath, stableJson(raw));
  await assert.rejects(
    readProjectInstallJournal(value.journalPath),
    (error) => error.code === 'PROJECT_INSTALL_JOURNAL_INVALID'
      && /plan hash/u.test(error.message),
  );
});

test('before-state and operation validation fail before creating a journal', async (t) => {
  const value = await fixture(t);
  await writeFile(path.join(value.projectRoot, 'src/existing.js'), 'concurrent edit\n');
  await assert.rejects(
    installProjectOperations(options(value, { operations: value.operations })),
    (error) => error.code === 'PROJECT_INSTALL_CONCURRENT_CHANGE'
      && /changed after proposal validation/u.test(error.message),
  );
  await absent(value.journalPath);

  const missingDelete = await fixture(t);
  const operations = [{ action: 'delete', path: 'src/missing.js' }];
  await assert.rejects(
    installProjectOperations(options(missingDelete, {
      planHash: projectInstallPlanHash(operations),
      operations,
    })),
    (error) => error.code === 'PROJECT_INSTALL_JOURNAL_INVALID',
  );
  await absent(missingDelete.journalPath);
});
