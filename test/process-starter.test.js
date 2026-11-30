import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import * as genesis from '../src/index.js';
import { runProcess } from '../src/index/process.js';
import { runCliInProcess, testProject, writeSubsystemMap } from './helpers.js';

const childProcess = createRequire(import.meta.url)('node:child_process');
// Node's own spawn, kept before any test refuses it: the host starters below run their commands with it.
const nodeSpawn = childProcess.spawn;
const STARTERS = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];

/** A host's starter as setProcessStarter describes it, recording each call: Node's spawn behind Genesis's handle. */
function hostStarter(calls = [], { leadsGroup = true } = {}) {
  const starter = (command, args, options) => {
    calls.push({ command, args, options });
    const handle = new EventEmitter();
    const child = nodeSpawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: options.stdio,
      detached: leadsGroup && process.platform !== 'win32',
    });
    Object.defineProperty(handle, 'pid', { get: () => child.pid });
    handle.kills = [];
    handle.kill = (signal) => {
      handle.kills.push(signal);
      return child.kill(signal);
    };
    starter.handles.push(handle);
    child.stdout.on('data', (chunk) => handle.emit('stdout', chunk));
    child.stderr.on('data', (chunk) => handle.emit('stderr', chunk));
    child.on('error', (error) => handle.emit('error', error));
    child.once('close', (status, signal) => handle.emit('close', status, signal));
    child.stdin?.on('error', () => {});
    child.stdin?.end(options.input);
    return handle;
  };
  starter.handles = [];
  return starter;
}

function useStarter(t, starter) {
  const previous = genesis.setProcessStarter(starter);
  t.after(() => genesis.setProcessStarter(previous));
  return starter;
}

/**
 * Runs `operation` with every Node function that starts a process refused, and returns the starts it refused: a
 * command Genesis started itself, outside the host's starter, fails and is listed.
 */
async function withNodeStartsRefused(operation) {
  const saved = Object.fromEntries(STARTERS.map((name) => [name, childProcess[name]]));
  const refused = [];
  for (const name of STARTERS) {
    childProcess[name] = (command) => {
      refused.push(`${name} ${command}`);
      throw new Error(`Genesis started ${command} itself with ${name}.`);
    };
  }
  syncBuiltinESMExports();
  try {
    await operation();
  } finally {
    Object.assign(childProcess, saved);
    syncBuiltinESMExports();
  }
  return refused;
}

async function scratch(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-starter-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('only the process module imports node:child_process', async () => {
  const importers = [];
  for (const directory of ['src', 'bin']) {
    for (const entry of await readdir(directory, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(?:c|m)?js$/u.test(entry.name)) continue;
      const file = path.join(entry.parentPath, entry.name);
      if (/child_process/u.test(await readFile(file, 'utf8'))) importers.push(file.split(path.sep).join('/'));
    }
  }
  assert.deepEqual(importers, ['src/index/process.js']);
});

test('a host starter starts every command of every operation, and Genesis starts none itself', async (t) => {
  const root = await testProject(t, {
    commands: ['- Verify `focused`: `node` `-e` `process.exit(0)`'],
    files: {
      'src/value.js': 'export const value = 1;\n',
      'genesis/program/values/read.md': '# Read a value\n\n## Sources\n\n- Main: `src/value.js`\n\n## Public contract\n\nReturns the value.\n',
    },
  });
  await writeSubsystemMap(root, [['values', ['genesis/program/values/read.md'], '.']]);
  await genesis.initialize({ projectRoot: root });
  // Content the City index has not extracted yet, so indexing starts its worker.
  await writeFile(path.join(root, 'src/later.js'), 'export const later = 2;\n');
  const resolver = path.join(root, 'owner.mjs');
  await writeFile(resolver, `#!${process.execPath}
let input = ''; for await (const chunk of process.stdin) input += chunk;
process.stdout.write(JSON.stringify({ kind: 'delivery', text: 'Host instructions for ' + JSON.parse(input).providerSessionId }));
`, { mode: 0o700 });
  const calls = [];
  useStarter(t, hostStarter(calls));

  const results = {};
  const refused = await withNodeStartsRefused(async () => {
    results.project = await genesis.inspectProject({ projectRoot: root });
    results.passes = await genesis.inspectPasses({ projectRoot: root });
    results.collaboration = await genesis.inspectCollaboration({ projectRoot: root });
    results.subsystems = await genesis.inspectSubsystems({ projectRoot: root });
    results.environment = await genesis.inspectEnvironment({ projectRoot: root });
    results.prompt = await genesis.generatePrompt({ projectRoot: root, task: 'work', request: 'Change the value.' });
    results.context = await genesis.getContext({ projectRoot: root, paths: ['src/value.js'] });
    results.index = await genesis.indexCodebase({ projectRoot: root });
    results.verify = await genesis.verify({ projectRoot: root });
    results.check = await genesis.check({ projectRoot: root });
    results.recorded = await genesis.recordPassDone({ projectRoot: root, pass: 'review', now: new Date('2026-03-01T10:00:00Z') });
    results.hook = await runCliInProcess(['hook', 'session', '--project-root', root], {
      environment: { GENESIS_HOST_CONTEXT_RESOLVER: resolver },
      input: JSON.stringify({ session_id: 'managed' }),
    });
  });

  assert.deepEqual(refused, []);
  assert.equal(results.project.state, 'ready');
  assert.equal(results.verify.status, 'passed', results.verify.summary);
  assert.equal(results.hook.code, 0, results.hook.stderr);
  assert.match(results.hook.stdout, /Host instructions for managed/u);
  const started = calls.map(({ command, args }) => [command === process.execPath ? 'node' : path.basename(command), ...args].join(' '));
  for (const expected of [
    /^git .*rev-parse --show-toplevel$/u,
    /^git .*ls-files -z --stage -- \.$/u,
    /^node -e process\.exit\(0\)$/u,
    /^node --expose-gc .*worker\.js$/u,
    /owner\.mjs$/u,
  ]) {
    assert.ok(started.some((line) => expected.test(line)), `no ${expected} among ${started.join('\n')}`);
  }
  for (const { options } of calls) {
    assert.ok(path.isAbsolute(options.cwd), `cwd ${options.cwd} is absolute`);
    assert.equal(typeof options.env, 'object');
    assert.deepEqual(options.stdio.slice(1), ['pipe', 'pipe']);
    assert.equal(options.stdio[0], Object.hasOwn(options, 'input') ? 'pipe' : 'ignore');
  }
});

test('a host starter gets the command, its arguments, directory, environment and input, and Genesis reads its output and status', async (t) => {
  const root = await scratch(t);
  const calls = [];
  useStarter(t, hostStarter(calls));
  const script = 'let input = ""; process.stdin.on("data", (c) => { input += c; }); process.stdin.on("end", () => { '
    + 'process.stdout.write(JSON.stringify({ cwd: process.cwd(), value: process.env.GENESIS_STARTER_VALUE, input })); '
    + 'process.stderr.write("noted"); });';
  const result = await runProcess(process.execPath, ['-e', script], {
    cwd: root,
    env: { ...process.env, GENESIS_STARTER_VALUE: 'from the caller' },
    input: 'given input',
  });
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout.toString('utf8')), {
    cwd: await realpath(root),
    value: 'from the caller',
    input: 'given input',
  });
  assert.equal(result.stderr.toString('utf8'), 'noted');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, ['-e', script]);
  assert.equal(calls[0].options.cwd, root);
  assert.deepEqual(calls[0].options.stdio, ['pipe', 'pipe', 'pipe']);
  assert.equal(calls[0].options.input, 'given input');

  await assert.rejects(
    runProcess(process.execPath, ['-e', 'process.stderr.write("broken"); process.exit(3)'], { cwd: root, code: 'STARTER_EXIT' }),
    (error) => error.code === 'STARTER_EXIT' && error.details.status === 3 && error.details.stderr === 'broken',
  );
  await assert.rejects(
    runProcess(path.join(root, 'missing-command'), [], { cwd: root }),
    (error) => error.code === 'PROCESS_EXEC_FAILED' && error.details.cause === 'ENOENT',
  );
  // A starter's output limit, timeout and cancellation are Genesis's, whatever starts the command.
  await assert.rejects(
    runProcess(process.execPath, ['-e', 'process.stdout.write("x".repeat(4096)); setInterval(() => {}, 1000)'], { cwd: root, maxBytes: 1024, terminationGraceMs: 50 }),
    (error) => error.code === 'PROCESS_EXEC_FAILED' && /output limit/u.test(error.message),
  );
  const controller = new AbortController();
  const cancelled = runProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: root, signal: controller.signal, terminationGraceMs: 50 });
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(cancelled, (error) => error.code === 'PROCESS_ABORTED');
});

test('Genesis ends a command a host started with what it started, by its process group, and kills one that ignores SIGTERM', { skip: process.platform === 'win32' }, async (t) => {
  const root = await scratch(t);
  const starter = useStarter(t, hostStarter());
  const pidsPath = path.join(root, 'pids.json');
  const script = path.join(root, 'tree.mjs');
  await writeFile(script, `
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
process.on('SIGTERM', () => {});
const descendant = spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(pidsPath)}, JSON.stringify([process.pid, descendant.pid]));
setInterval(() => {}, 1000);
`);
  await assert.rejects(
    runProcess(process.execPath, [script], { cwd: root, terminationGraceMs: 100, timeoutMs: 1_500 }),
    (error) => error.code === 'PROCESS_TIMEOUT',
  );
  const pids = JSON.parse(await readFile(pidsPath, 'utf8'));
  const alive = (pid) => {
    try { process.kill(pid, 0); return true; } catch (error) { if (error.code === 'ESRCH') return false; throw error; }
  };
  for (let waited = 0; pids.some(alive) && waited < 2_000; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(pids.filter(alive), []);
  assert.equal(starter.handles.length, 1);
});

test('a command that leads no process group is ended through its handle', async (t) => {
  const root = await scratch(t);
  const starter = useStarter(t, hostStarter([], { leadsGroup: false }));
  await assert.rejects(
    runProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: root, terminationGraceMs: 50, timeoutMs: 200 }),
    (error) => error.code === 'PROCESS_TIMEOUT',
  );
  assert.deepEqual(starter.handles[0].kills, ['SIGTERM']);
});

test('a starter that refuses a call fails that command, and null restores Genesis\'s own starter', async (t) => {
  const root = await scratch(t);
  const refusal = Object.assign(new TypeError('This starter takes no such call.'), { code: 'ERR_INVALID_ARG_VALUE' });
  const previous = genesis.setProcessStarter(() => { throw refusal; });
  t.after(() => genesis.setProcessStarter(previous));
  assert.equal(previous, null);
  await assert.rejects(
    runProcess(process.execPath, ['--version'], { cwd: root }),
    (error) => error.code === 'PROCESS_EXEC_FAILED' && error.details.cause === 'ERR_INVALID_ARG_VALUE',
  );
  assert.equal(typeof genesis.setProcessStarter(null), 'function');
  const own = await runProcess(process.execPath, ['-e', 'process.stdout.write("own")'], { cwd: root });
  assert.equal(own.stdout.toString('utf8'), 'own');
  for (const invalid of [undefined, 'spawn', {}]) {
    assert.throws(() => genesis.setProcessStarter(invalid), TypeError);
  }
});
