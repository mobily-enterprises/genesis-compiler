import { lstat, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';

import { inspectProjectChanges } from './changes.js';
import { inspectPassRecord } from './pass-record.js';
import {
  PASS_SCHEMA, appendLedger, appendStep, cleanTree, headCommit, historyCommit, passById, passCommandName, passContext,
  readRun, refuse, refuseLinkedRun, runFolder, writeJson,
} from './pass-state.js';
import { runRequest } from './passes.js';
import { runGit } from './process.js';
import { inspectProjectPasses } from './prompt.js';
import { projectSourceLines, sourceExclusion, stackPackageRoots } from './source-size.js';
import { readStack } from './stack.js';
import { inspectProjectTests } from './test-locations.js';

// A pass's start: the run's ledger, every file its scope covers, either to read or left out by rule, settled here so
// nobody has to ask for it, then its `started` marker and, last, run.json, which makes the folder a run.

const SCOPES = ['whole', 'since', 'since-last'];
const zeroSeparated = (output) => output.toString('utf8').split('\0').filter(Boolean);

// The files among `files` Git's attributes mark generated or vendored, in one `git check-attr` call.
async function generatedFiles(root, files) {
  if (files.length === 0) return new Set();
  const { stdout } = await runGit(root, ['check-attr', '-z', '--stdin', 'linguist-generated', 'linguist-vendored'], { input: `${files.join('\0')}\0` });
  const fields = zeroSeparated(stdout);
  const generated = new Set();
  for (let index = 0; index + 2 < fields.length; index += 3) {
    if (['set', 'true'].includes(fields[index + 2])) generated.add(fields[index]);
  }
  return generated;
}

// Why a file Git lists that is not among the source to read is left out, when it is still there: a link, a folder (a
// repository inside the project), else a binary file, the one regular file the source walk drops.
async function leftOutKind(root, file) {
  try {
    const info = await lstat(path.join(root, file));
    if (info.isSymbolicLink()) return 'link';
    return info.isFile() ? 'binary' : 'submodule';
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return null;
    throw error;
  }
}

// The whole app's ledger rows: the project's own source to read, and every other file Git lists, left out with its
// reason; for the review, its declared test files too.
async function wholeInventory(root, pass, stackPackages) {
  const stack = await readStack(root, { stackPackages });
  const [sources, listed, tests] = await Promise.all([
    projectSourceLines(root, stack),
    runGit(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']),
    pass === 'review' ? inspectProjectTests({ projectRoot: root, rootMode: 'directory', stackPackages }) : null,
  ]);
  const testFiles = new Set(tests?.files ?? []);
  const generated = await generatedFiles(root, [...sources.keys()].filter((file) => !testFiles.has(file)));
  const rows = new Map();
  for (const [file, count] of sources) {
    const reason = testFiles.has(file) ? 'test' : generated.has(file) ? 'generated' : count === 0 ? 'empty' : null;
    rows.set(file, reason ? { path: file, state: 'left-out', info: reason } : { path: file, state: 'unread', info: '' });
  }
  const excluded = sourceExclusion(stackPackageRoots(stack));
  const others = [...new Set(zeroSeparated(listed.stdout).map((file) => file.replace(/\/$/u, '')))].filter((file) => !rows.has(file));
  await Promise.all(others.map(async (file) => {
    const reason = excluded(file) ?? await leftOutKind(root, file);
    if (reason) rows.set(file, { path: file, state: 'left-out', info: reason });
  }));
  return [...rows.values()];
}

const shortCommit = async (root, commit) => (await runGit(root, ['rev-parse', '--short', commit])).stdout.toString('utf8').trim();

// The commit a run since one starts from, with its default request: the commit named, or the pass's last completed
// run's from the pass listing.
async function sinceStart(root, pass, scope, since, stackPackages) {
  if (scope === 'since') {
    const commit = await historyCommit(root, since, '--since');
    return { commit, request: runRequest(pass, await shortCommit(root, commit)) };
  }
  const listing = await inspectProjectPasses({ projectRoot: root, rootMode: 'directory', stackPackages });
  const last = listing.passes.find(({ id }) => id === pass.task)?.runs.find(({ id }) => id === 'since-last');
  if (!last) refuse('PASS_NO_RECORD', `The ${pass.task} pass has no completed run in HEAD's history to start from; start it with \`${passCommandName()} start ${pass.task} --whole\`.`);
  return { commit: await historyCommit(root, last.commit, 'The last completed run\'s commit'), request: last.request };
}

// A run's id: the pass and the UTC time it started, to the second.
const runId = (pass, now) => `${pass}-${now.toISOString().replace(/\.\d+Z$/u, 'Z').replace(/[-:]/gu, '')}`;

// A request in double quotes, as a shell reads it word for word.
const quoted = (text) => `"${text.replace(/[\\"$`]/gu, '\\$&')}"`;

/**
 * Starts a pass's run over the whole app (`scope: 'whole'`), the changes since a commit in HEAD's history (`'since'`,
 * with `since`) or those since the pass's last completed run (`'since-last'`): its ledger, its `started` marker and its
 * run.json, written in that order once every check holds. `request` replaces the run's default request word for word.
 * A run since a commit whose changes reach the threshold covers the whole app instead, its scope as given, and says
 * so with `fallback: true`. `prompt` is the command that gives the run's prompt.
 * @returns {Promise<{ run: object, ledger: { total: number, leftOut: { path: string, reason: string }[] }, prompt: string, fallback?: true }>}
 */
export async function startPass({
  projectRoot, rootMode, stateDir, stackPackages = [], pass, scope, since = null, request = null, queueId = null, now = new Date(),
} = {}) {
  const definition = passById(pass);
  if (!SCOPES.includes(scope)) refuse('PASS_SCOPE_INVALID', `The scope is ${SCOPES.join(', ')}, not ${JSON.stringify(scope)}.`);
  if ((scope === 'since') !== (since !== null)) {
    refuse('PASS_SCOPE_INVALID', scope === 'since' ? 'A run since a commit names it with --since <commit>.' : `A ${scope} run takes no --since.`);
  }
  const { root, stateRoot } = await passContext({ projectRoot, rootMode, stateDir });
  const marked = (await inspectPassRecord(root)).record[pass];
  if (marked?.notApplicable) {
    refuse('PASS_NOT_APPLICABLE', `The ${pass} pass is marked not applicable to this project (${marked.notApplicable}, decided ${marked.decidedAt}); a person undoes it with \`genesis passes applicable ${pass}\`.`, { reason: marked.notApplicable });
  }
  // Start removes and writes the run's folder inside the pass's folder: one that is a link would have it remove and
  // write wherever the link points.
  await refuseLinkedRun(stateRoot, pass);
  if (await readRun(stateRoot, pass)) {
    refuse('PASS_RUN_OPEN', `The ${pass} pass has an open run; see it with \`${passCommandName()} status\`, or end it with \`${passCommandName()} abandon ${pass} --reason "<why>"\`.`);
  }
  if (!await cleanTree(root)) refuse('PASS_DIRTY', 'Tracked files hold uncommitted changes; commit them, or set them aside, before a pass starts.');

  const start = scope === 'whole' ? null : await sinceStart(root, definition, scope, since, stackPackages);
  const changes = start && await inspectProjectChanges({
    projectRoot: root, rootMode: 'directory', since: start.commit, pass: pass === 'review' ? 'review' : null, stackPackages,
  });
  const rows = changes && !changes.fallback
    ? changes.files.map(({ path: file, ranges }) => ({ path: file, state: 'unread', info: ranges.map(({ start: a, end: b }) => `${a}-${b}`).join(',') }))
    : await wholeInventory(root, pass, stackPackages);
  rows.sort((a, b) => (a.path < b.path ? -1 : 1));

  const run = {
    schema: PASS_SCHEMA,
    runId: runId(pass, now),
    pass,
    title: definition.title,
    scope: start ? { kind: 'since', since: start.commit } : { kind: 'whole' },
    startCommit: await headCommit(root),
    startedAt: now.toISOString(),
    request: request ?? start?.request ?? runRequest(definition),
    queueId,
  };
  // A folder without run.json holds no run: what an interrupted start left there goes.
  const folder = runFolder(stateRoot, pass);
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  await appendLedger(folder, rows);
  await appendStep(folder, 'started', 'agent', { files: rows.length }, now);
  // A ledger with nothing to read, such as a run since a commit whose changes are all left out by rule, is read at
  // once: no tick, add or leave-out would ever write the step, and the run could never reach its finish.
  if (!rows.some(({ state }) => state === 'unread')) await appendStep(folder, 'read', 'agent', { files: rows.length }, now);
  await writeJson(path.join(folder, 'run.json'), run);
  return {
    run,
    ledger: { total: rows.length, leftOut: rows.filter(({ state }) => state === 'left-out').map(({ path: file, info }) => ({ path: file, reason: info })) },
    prompt: `genesis prompt --task ${pass} ${quoted(run.request)}`,
    ...(changes?.fallback ? { fallback: true } : {}),
    ...(changes?.reviewed.length ? { reviewed: changes.reviewed } : {}),
  };
}
