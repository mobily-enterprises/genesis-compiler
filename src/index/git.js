import { realpath } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError, fail } from './errors.js';
import { runGit, runGitText } from './process.js';
import {
  isNonArrayObject as plainObject,
  normalizeRelative,
  sha256,
  stableJson,
  toPosix,
} from './utils.js';

function validFileState(value) {
  if (!plainObject(value) || typeof value.exists !== 'boolean') return false;
  if (!value.exists) return value.hash === null && value.mode === null;
  if (
    !/^sha256:[0-9a-f]{64}$/.test(value.hash)
    || (value.mode !== 0o100644 && value.mode !== 0o100755)
  ) return false;
  if (
    typeof value.content !== 'string'
  ) return false;
  const content = Buffer.from(value.content, 'base64');
  return content.toString('base64') === value.content && sha256(content) === value.hash;
}

function validCheckpointModule(value) {
  if (
    !plainObject(value)
    || !(
      value.head === null
      || /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value.head)
    )
    || !plainObject(value.pair)
    || typeof value.pair.programPath !== 'string'
    || typeof value.pair.implementationPath !== 'string'
    || typeof value.pair.auxiliaryRoot !== 'string'
    || !value.pair.auxiliaryRoot.endsWith('/')
    || !plainObject(value.snapshot)
    || !validFileState(value.snapshot.program)
    || !validFileState(value.snapshot.implementation)
    || !plainObject(value.snapshot.auxiliaries)
    || (
      value.snapshot.resources !== undefined
      && !plainObject(value.snapshot.resources)
    )
  ) return false;
  try {
    normalizeRelative(value.pair.programPath);
    normalizeRelative(value.pair.implementationPath);
    normalizeRelative(value.pair.auxiliaryRoot);
  } catch {
    return false;
  }
  const validOwnedState = ([file, state]) => {
    try {
      const canonical = normalizeRelative(file);
      return canonical === file
        && canonical !== value.pair.implementationPath
        && canonical !== '.git'
        && !canonical.startsWith('.git/')
        && canonical !== '.genesis'
        && !canonical.startsWith('.genesis/')
        && canonical !== 'genesis'
        && !canonical.startsWith('genesis/')
        && validFileState(state);
    } catch {
      return false;
    }
  };
  if (!Object.entries(value.snapshot.auxiliaries).every(validOwnedState)) return false;
  const resources = value.snapshot.resources || {};
  if (!Object.entries(resources).every(validOwnedState)) return false;
  if (Object.keys(resources).some((file) => Object.hasOwn(value.snapshot.auxiliaries, file))) {
    return false;
  }
  if (
    value.pair.resourcePaths !== undefined
    && (
      !Array.isArray(value.pair.resourcePaths)
      || value.pair.resourcePaths.some((file) => typeof file !== 'string')
    )
  ) return false;
  let resourcePaths;
  try {
    resourcePaths = [...new Set((value.pair.resourcePaths || []).map((file) => {
      const canonical = normalizeRelative(file);
      if (canonical !== file) throw new Error('Non-canonical resource path.');
      return canonical;
    }))].sort();
  } catch {
    return false;
  }
  if (resourcePaths.length !== (value.pair.resourcePaths || []).length) return false;
  return JSON.stringify(resourcePaths) === JSON.stringify(Object.keys(resources).sort());
}

function validCheckpointState(value) {
  return plainObject(value)
    && value.version === 1
    && plainObject(value.modules)
    && Object.values(value.modules).every(validCheckpointModule);
}

export async function gitContext(projectRoot) {
  let absoluteRoot;
  try {
    absoluteRoot = await realpath(path.resolve(projectRoot));
  } catch (error) {
    fail('GIT_REPOSITORY_REQUIRED', `Project root is not inside a Git worktree: ${projectRoot}`, {
      projectRoot,
      cause: error?.code || 'unresolvable-project-root',
    });
  }
  let repositoryRoot;
  try {
    repositoryRoot = await runGitText(absoluteRoot, ['rev-parse', '--show-toplevel'], {
      code: 'GIT_REPOSITORY_REQUIRED',
    });
  } catch (error) {
    if (error?.code === 'GIT_REPOSITORY_REQUIRED' || error?.code === 'GIT_EXEC_FAILED') {
      fail('GIT_REPOSITORY_REQUIRED', `Project root is not inside a Git worktree: ${projectRoot}`, {
        projectRoot,
      });
    }
    throw error;
  }
  const absoluteRepository = await realpath(path.resolve(repositoryRoot));
  const subtree = toPosix(path.relative(absoluteRepository, absoluteRoot));
  if (subtree === '..' || subtree.startsWith('../') || path.isAbsolute(subtree)) {
    fail('GIT_REPOSITORY_REQUIRED', `Project root is outside its reported Git worktree: ${projectRoot}`, {
      projectRoot,
      repositoryRoot,
    });
  }
  let head = null;
  try {
    head = await runGitText(absoluteRoot, [
      'rev-parse',
      '--verify',
      '--quiet',
      'HEAD',
    ], {
      code: 'GIT_HEAD_UNAVAILABLE',
    });
  } catch (error) {
    if (
      error?.code !== 'GIT_HEAD_UNAVAILABLE'
      || error?.details?.status !== 1
    ) throw error;
  }
  const branch = await runGitText(absoluteRoot, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
    .catch(() => null);
  const gitDirectory = await realpath(path.resolve(
    await runGitText(absoluteRoot, ['rev-parse', '--absolute-git-dir']),
  ));
  return {
    repositoryRoot: absoluteRepository,
    projectRoot: absoluteRoot,
    subtree: subtree === '.' ? '' : subtree,
    head,
    branch,
    gitDirectory,
  };
}

export function gitContextsEqual(left, right) {
  return left.repositoryRoot === right.repositoryRoot
    && left.projectRoot === right.projectRoot
    && left.subtree === right.subtree
    && left.gitDirectory === right.gitDirectory
    && left.head === right.head
    && left.branch === right.branch;
}

export function repositoryPath(context, projectRelative) {
  return context.subtree ? `${context.subtree}/${projectRelative}` : projectRelative;
}

function literalPathspec(projectPath) {
  return `:(literal)${projectPath}`;
}

export async function gitFileState(context, revision, projectRelative) {
  if (revision === null) {
    return { exists: false, hash: null, mode: null };
  }
  const repositoryRelative = repositoryPath(context, projectRelative);
  let listing;
  try {
    listing = (
      await runGit(context.repositoryRoot, [
        'ls-tree',
        '-z',
        revision,
        '--',
        literalPathspec(repositoryRelative),
      ])
    ).stdout.toString('utf8');
  } catch (error) {
    throw new GenesisError('INVALID_GIT_BASE', `Git revision cannot be read: ${revision}`, {
      revision,
      cause: error.message,
    });
  }
  if (!listing) return { exists: false, hash: null, mode: null };
  const line = listing.split('\0').find((entry) => entry.endsWith(`\t${repositoryRelative}`));
  const match = line?.match(/^(\d+)\s+blob\s+([0-9a-f]+)\t/);
  if (!match) return { exists: false, hash: null, mode: null };
  const content = (await runGit(context.repositoryRoot, ['cat-file', 'blob', match[2]])).stdout;
  return {
    exists: true,
    hash: sha256(content),
    mode: (Number.parseInt(match[1], 8) & 0o111) === 0 ? 0o100644 : 0o100755,
    content: content.toString('base64'),
  };
}

export async function gitAuxiliaryStates(context, revision, auxiliaryRoot) {
  if (revision === null) return {};
  const repositoryPrefix = repositoryPath(context, auxiliaryRoot.replace(/\/$/, ''));
  let listing;
  try {
    listing = (
      await runGit(context.repositoryRoot, [
        'ls-tree',
        '-r',
        '-z',
        revision,
        '--',
        literalPathspec(repositoryPrefix),
      ])
    ).stdout.toString('utf8');
  } catch (error) {
    throw new GenesisError('INVALID_GIT_BASE', `Git revision cannot be read: ${revision}`, {
      revision,
      cause: error.message,
    });
  }
  const states = {};
  for (const line of listing.split('\0').filter(Boolean)) {
    const match = line.match(/^(\d+)\s+blob\s+([0-9a-f]+)\t(.+)$/);
    if (!match) continue;
    let projectRelative = match[3];
    if (context.subtree) {
      if (!projectRelative.startsWith(`${context.subtree}/`)) continue;
      projectRelative = projectRelative.slice(context.subtree.length + 1);
    }
    const content = (await runGit(context.repositoryRoot, ['cat-file', 'blob', match[2]])).stdout;
    states[projectRelative] = {
      exists: true,
      hash: sha256(content),
      mode: (Number.parseInt(match[1], 8) & 0o111) === 0 ? 0o100644 : 0o100755,
      content: content.toString('base64'),
    };
  }
  return states;
}

export async function isAncestor(context, ancestor, descendant = 'HEAD') {
  try {
    await runGit(context.repositoryRoot, ['merge-base', '--is-ancestor', ancestor, descendant]);
    return true;
  } catch {
    return false;
  }
}

export async function rawStateRef(context) {
  try {
    const result = await runGit(context.repositoryRoot, [
      'rev-parse',
      '--verify',
      '--quiet',
      '--end-of-options',
      'refs/worktree/genesis/state',
    ]);
    return result.stdout.toString('utf8').trimEnd();
  } catch (error) {
    if (error?.details?.status === 1) return null;
    throw error;
  }
}

export async function objectType(context, object) {
  if (!object) return null;
  try {
    return await runGitText(context.repositoryRoot, ['cat-file', '-t', object]);
  } catch {
    return null;
  }
}

async function readCheckpointBlob(context, object, file, maximumBytes) {
  let listing;
  try {
    listing = await runGitText(context.repositoryRoot, [
      'ls-tree',
      object,
      '--',
      file,
    ]);
  } catch {
    return null;
  }
  const escaped = file.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const match = listing.match(new RegExp(`^100644\\s+blob\\s+([0-9a-f]+)\\t${escaped}$`, 'u'));
  if (!match) return null;
  let size;
  try {
    size = Number(await runGitText(context.repositoryRoot, ['cat-file', '-s', match[1]]));
  } catch {
    return null;
  }
  if (!Number.isSafeInteger(size) || size < 0 || size > maximumBytes) {
    throw new GenesisError(
      'CHECKPOINT_MODULE_TOO_LARGE',
      `Private accepted checkpoint blob exceeds its ${maximumBytes} byte safety limit.`,
      { object, file, size, maximumBytes },
    );
  }
  try {
    return (
      await runGit(context.repositoryRoot, ['cat-file', 'blob', match[1]], {
        maxBytes: maximumBytes + 1,
      })
    ).stdout;
  } catch {
    return null;
  }
}

async function readCheckpointJson(context, object, file, maximumBytes) {
  const content = await readCheckpointBlob(
    context,
    object,
    file,
    maximumBytes,
  );
  if (!content) return null;
  try {
    return JSON.parse(content.toString('utf8'));
  } catch {
    return null;
  }
}

async function readLegacyCheckpointState(context, object) {
  if (!object || await objectType(context, object) !== 'commit') return null;
  const state = await readCheckpointJson(
    context,
    object,
    'state.json',
    16 * 1024 * 1024,
  );
  return validCheckpointState(state) ? state : null;
}

function checkpointModuleFilename(key) {
  return `${sha256(key).slice('sha256:'.length)}.json`;
}

async function checkpointSchemaVersion(context, object) {
  const schema = await readCheckpointJson(
    context,
    object,
    'schema.json',
    64 * 1024,
  );
  return plainObject(schema) && schema.version === 2 ? 2 : null;
}

async function readShardedCheckpointModule(context, object, key) {
  if (await checkpointSchemaVersion(context, object) !== 2) return null;
  const file = `modules/${checkpointModuleFilename(key)}`;
  const value = await readCheckpointJson(
    context,
    object,
    file,
    16 * 1024 * 1024,
  );
  if (
    !plainObject(value)
    || value.version !== 2
    || value.key !== key
    || !validCheckpointModule(value.module)
  ) return null;
  return value.module;
}

export async function readCheckpointState(context, object) {
  if (!object || await objectType(context, object) !== 'commit') return null;
  if (await checkpointSchemaVersion(context, object) === 2) {
    return { version: 2, modules: null };
  }
  return readLegacyCheckpointState(context, object);
}

async function checkpointModule(context, object, key) {
  if (!object || await objectType(context, object) !== 'commit') {
    return { state: null, module: null };
  }
  if (await checkpointSchemaVersion(context, object) === 2) {
    return {
      state: { version: 2, modules: null },
      module: await readShardedCheckpointModule(context, object, key),
    };
  }
  const state = await readLegacyCheckpointState(context, object);
  return {
    state,
    module: state?.modules?.[key] || null,
  };
}

async function shardedModuleEntries(context, object) {
  if (await checkpointSchemaVersion(context, object) !== 2) return null;
  let listing;
  try {
    listing = (
      await runGit(context.repositoryRoot, [
        'ls-tree',
        '-r',
        '-z',
        object,
        '--',
        'modules',
      ])
    ).stdout.toString('utf8');
  } catch {
    return null;
  }
  const entries = new Map();
  for (const line of listing.split('\0').filter(Boolean)) {
    const match = line.match(/^100644\s+blob\s+([0-9a-f]+)\tmodules\/([0-9a-f]{64}\.json)$/u);
    if (!match || entries.has(match[2])) return null;
    entries.set(match[2], match[1]);
  }
  return entries;
}

async function hashCheckpointModule(context, key, moduleState) {
  return runGitText(context.repositoryRoot, ['hash-object', '-w', '--stdin'], {
    input: stableJson({
      version: 2,
      key,
      module: moduleState,
    }),
  });
}

async function checkpointModuleEntries(context, object) {
  const existing = await shardedModuleEntries(context, object);
  if (existing) return existing;
  const legacy = await readLegacyCheckpointState(context, object);
  const entries = new Map();
  for (const [key, moduleState] of Object.entries(legacy?.modules || {})) {
    entries.set(
      checkpointModuleFilename(key),
      await hashCheckpointModule(context, key, moduleState),
    );
  }
  return entries;
}

async function createCheckpointTree(context, entries) {
  const modulesTree = await runGitText(context.repositoryRoot, ['mktree'], {
    input: [...entries]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([file, blob]) => `100644 blob ${blob}\t${file}\n`)
      .join(''),
  });
  const schemaBlob = await runGitText(
    context.repositoryRoot,
    ['hash-object', '-w', '--stdin'],
    { input: stableJson({ version: 2 }) },
  );
  return runGitText(context.repositoryRoot, ['mktree'], {
    input: [
      `040000 tree ${modulesTree}\tmodules\n`,
      `100644 blob ${schemaBlob}\tschema.json\n`,
    ].join(''),
  });
}

async function updateCheckpointModules(context, updates) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const expected = await rawStateRef(context);
    const type = await objectType(context, expected);
    const entries = type === 'commit'
      ? await checkpointModuleEntries(context, expected)
      : new Map();
    for (const update of updates) {
      const file = checkpointModuleFilename(update.key);
      if (update.moduleState === null) {
        entries.delete(file);
      } else {
        entries.set(
          file,
          await hashCheckpointModule(context, update.key, update.moduleState),
        );
      }
    }
    const tree = await createCheckpointTree(context, entries);
    const commitArgs = [
      '-c', 'user.name=Genesis',
      '-c', 'user.email=genesis@localhost',
      'commit-tree', tree,
    ];
    if (type === 'commit') commitArgs.push('-p', expected);
    const commit = await runGitText(context.repositoryRoot, commitArgs, {
      input: `Genesis private accepted state for ${updates.map((entry) => entry.programPath).join(', ')}\n`,
      env: {
        GIT_AUTHOR_NAME: 'Genesis',
        GIT_AUTHOR_EMAIL: 'genesis@localhost',
        GIT_COMMITTER_NAME: 'Genesis',
        GIT_COMMITTER_EMAIL: 'genesis@localhost',
      },
    });
    const objectFormat = await runGitText(context.repositoryRoot, ['rev-parse', '--show-object-format'])
      .catch(() => 'sha1');
    const missingExpected = objectFormat === 'sha256' ? '0'.repeat(64) : '0'.repeat(40);
    try {
      await runGit(context.repositoryRoot, [
        'update-ref',
        'refs/worktree/genesis/state',
        commit,
        expected || missingExpected,
      ]);
      return commit;
    } catch (error) {
      if (attempt === 3) {
        throw new GenesisError('CHECKPOINT_UPDATE_FAILED', 'Private accepted state changed repeatedly.', {
          programPaths: updates.map((entry) => entry.programPath),
          cause: error.message,
        });
      }
    }
  }
  return null;
}

export function checkpointKey(context, programPath) {
  return `${context.subtree || '.'}:${programPath}`;
}

export async function applicableCheckpoint(context, pair) {
  const raw = await rawStateRef(context);
  const key = checkpointKey(context, pair.programPath);
  const { state, module } = await checkpointModule(context, raw, key);
  if (!state) return { raw, state: null, module: null, applicable: false };
  if (!module) return { raw, state, module: null, applicable: false };
  const recordedArchitecture = {
    programPath: module.pair.programPath,
    implementationPath: module.pair.implementationPath,
    auxiliaryRoot: module.pair.auxiliaryRoot,
    environment: module.pair.environment,
    auxiliaryPaths: [...(module.pair.auxiliaryPaths || [])].sort(),
    resourcePaths: [...(module.pair.resourcePaths || [])].sort(),
    targetAdapter: module.pair.target?.adapter || null,
  };
  const currentArchitecture = {
    programPath: pair.programPath,
    implementationPath: pair.implementationPath,
    auxiliaryRoot: pair.auxiliaryRoot,
    environment: pair.environment,
    auxiliaryPaths: [...(pair.auxiliaryPaths || [])].sort(),
    resourcePaths: [...(pair.resourcePaths || [])].sort(),
    targetAdapter: pair.target?.adapter || null,
  };
  if (JSON.stringify(recordedArchitecture) !== JSON.stringify(currentArchitecture)) {
    return { raw, state, module, applicable: false };
  }
  const applicable = module.head === context.head
    || (
      typeof module.head === 'string'
      && typeof context.head === 'string'
      && await isAncestor(context, module.head, context.head)
    );
  return { raw, state, module, applicable };
}

export async function writeCheckpoints(context, modules) {
  const updates = modules.map(({ programPath, moduleState }) => ({
    key: checkpointKey(context, programPath),
    programPath,
    moduleState,
  }));
  return updateCheckpointModules(context, updates);
}

export function writeCheckpoint(context, programPath, moduleState) {
  return writeCheckpoints(context, [{ programPath, moduleState }]);
}

export function removeCheckpoints(context, programPaths) {
  return updateCheckpointModules(
    context,
    [...new Set(programPaths)].sort().map((programPath) => ({
      key: checkpointKey(context, programPath),
      programPath,
      moduleState: null,
    })),
  );
}

function projectRelativeGitPath(context, repositoryRelative) {
  if (!context.subtree) return repositoryRelative;
  const prefix = `${context.subtree}/`;
  return repositoryRelative.startsWith(prefix)
    ? repositoryRelative.slice(prefix.length)
    : null;
}

function gitChangeStatus(code, file) {
  if (code === 'A') return 'added';
  if (code === 'D') return 'deleted';
  if (code === 'M' || code === 'T') return 'modified';
  throw new GenesisError(
    'GIT_WORKTREE_STATUS_UNSUPPORTED',
    `Git reports an unresolved or unsupported worktree status for ${file}.`,
    {
      path: file,
      status: code,
      guidance: 'Resolve Git conflicts and unusual index states before planning conversion.',
    },
  );
}

function gitPathOrder(left, right) {
  if (left.path === right.path) return 0;
  return left.path < right.path ? -1 : 1;
}

export async function changedGitEntries(context, base = 'HEAD') {
  if (base === null) {
    const result = await runGit(context.repositoryRoot, [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
    ]);
    return [...new Set(
      result.stdout.toString('utf8').split('\0').filter(Boolean),
    )]
      .map((entry) => projectRelativeGitPath(context, entry))
      .filter((entry) => entry !== null)
      .map((entry) => ({ path: entry, status: 'added' }))
      .sort(gitPathOrder);
  }
  let trackedResult;
  try {
    trackedResult = await runGit(context.repositoryRoot, [
      'diff',
      '--no-ext-diff',
      '--name-status',
      '-z',
      '--find-renames',
      '--diff-filter=ACDMRTUXB',
      base,
      '--',
    ]);
  } catch (error) {
    throw new GenesisError('INVALID_GIT_BASE', `Git revision cannot be compared: ${base}`, {
      revision: base,
      cause: error.message,
    });
  }
  const trackedTokens = trackedResult.stdout.toString('utf8').split('\0');
  const trackedChanges = [];
  for (let index = 0; index < trackedTokens.length;) {
    const status = trackedTokens[index++];
    if (!status) continue;
    const first = trackedTokens[index++];
    const code = status[0];
    if (code === 'R' || code === 'C') {
      const second = trackedTokens[index++];
      if (!first || !second) {
        throw new GenesisError(
          'GIT_WORKTREE_STATUS_UNSUPPORTED',
          'Git returned an incomplete rename or copy status.',
          { status },
        );
      }
      if (code === 'R') trackedChanges.push({ path: first, status: 'deleted' });
      trackedChanges.push({ path: second, status: 'added' });
      continue;
    }
    if (first) trackedChanges.push({ path: first, status: gitChangeStatus(code, first) });
  }
  const untrackedResult = await runGit(context.repositoryRoot, [
    'ls-files', '-z', '--others', '--exclude-standard',
  ]);
  const untrackedPaths = untrackedResult.stdout.toString('utf8').split('\0').filter(Boolean);
  const records = [
    ...trackedChanges,
    ...untrackedPaths.map((entry) => ({ path: entry, status: 'added' })),
  ].flatMap((entry) => {
    const projectPath = projectRelativeGitPath(context, entry.path);
    return projectPath === null ? [] : [{ path: projectPath, status: entry.status }];
  }).sort(gitPathOrder);
  const duplicate = records.find((entry, index) => (
    records.findIndex((candidate) => candidate.path === entry.path) !== index
  ));
  if (duplicate) {
    throw new GenesisError(
      'GIT_WORKTREE_STATUS_UNSUPPORTED',
      `Git reports more than one worktree status for ${duplicate.path}.`,
      { path: duplicate.path },
    );
  }
  return records;
}

export async function changedGitPaths(context, base = 'HEAD') {
  if (base === null) {
    const result = await runGit(context.repositoryRoot, [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
    ]);
    const prefix = context.subtree ? `${context.subtree}/` : '';
    return [...new Set(
      result.stdout.toString('utf8').split('\0').filter(Boolean),
    )]
      .filter((entry) => !prefix || entry.startsWith(prefix))
      .map((entry) => prefix ? entry.slice(prefix.length) : entry)
      .sort();
  }
  let trackedResult;
  try {
    trackedResult = await runGit(context.repositoryRoot, [
      'diff',
      '--no-ext-diff',
      '--name-status',
      '-z',
      '--find-renames',
      '--diff-filter=ACDMRTUXB',
      base,
      '--',
    ]);
  } catch (error) {
    throw new GenesisError('INVALID_GIT_BASE', `Git revision cannot be compared: ${base}`, {
      revision: base,
      cause: error.message,
    });
  }
  const trackedTokens = trackedResult.stdout.toString('utf8').split('\0');
  const trackedPaths = [];
  for (let index = 0; index < trackedTokens.length;) {
    const status = trackedTokens[index++];
    if (!status) continue;
    const first = trackedTokens[index++];
    if (first) trackedPaths.push(first);
    if (/^[RC]/.test(status)) {
      const second = trackedTokens[index++];
      if (second) trackedPaths.push(second);
    }
  }
  const untrackedResult = await runGit(context.repositoryRoot, [
    'ls-files', '-z', '--others', '--exclude-standard',
  ]);
  const untrackedPaths = untrackedResult.stdout.toString('utf8').split('\0').filter(Boolean);
  const prefix = context.subtree ? `${context.subtree}/` : '';
  return [...new Set([...trackedPaths, ...untrackedPaths])]
    .filter((entry) => !prefix || entry.startsWith(prefix))
    .map((entry) => prefix ? entry.slice(prefix.length) : entry)
    .sort();
}
