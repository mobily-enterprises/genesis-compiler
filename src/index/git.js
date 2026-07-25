import path from 'node:path';

import { GenesisError, fail } from './errors.js';
import { runGit, runGitText } from './process.js';
import {
  normalizeRelative,
  sha256,
  toPosix,
} from './utils.js';

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validFileState(value) {
  if (!plainObject(value) || typeof value.exists !== 'boolean') return false;
  if (!value.exists) return value.hash === null && value.mode === null;
  if (
    !/^sha256:[0-9a-f]{64}$/.test(value.hash)
    || (value.mode !== 0o100644 && value.mode !== 0o100755)
  ) return false;
  if (
    typeof value.content !== 'string'
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.content)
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
  ) return false;
  try {
    normalizeRelative(value.pair.programPath);
    normalizeRelative(value.pair.implementationPath);
    normalizeRelative(value.pair.auxiliaryRoot);
  } catch {
    return false;
  }
  return Object.entries(value.snapshot.auxiliaries).every(([file, state]) => {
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
  });
}

function validCheckpointState(value) {
  return plainObject(value)
    && value.version === 1
    && plainObject(value.modules)
    && Object.values(value.modules).every(validCheckpointModule);
}

export async function gitContext(projectRoot) {
  let repositoryRoot;
  try {
    repositoryRoot = await runGitText(projectRoot, ['rev-parse', '--show-toplevel'], {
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
  const absoluteRoot = path.resolve(projectRoot);
  const absoluteRepository = path.resolve(repositoryRoot);
  const subtree = toPosix(path.relative(absoluteRepository, absoluteRoot));
  if (subtree === '..' || subtree.startsWith('../') || path.isAbsolute(subtree)) {
    fail('GIT_REPOSITORY_REQUIRED', `Project root is outside its reported Git worktree: ${projectRoot}`, {
      projectRoot,
      repositoryRoot,
    });
  }
  let head = null;
  try {
    head = await runGitText(projectRoot, [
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
  const branch = await runGitText(projectRoot, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
    .catch(() => null);
  const gitDirectory = await runGitText(projectRoot, ['rev-parse', '--absolute-git-dir']);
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

export async function readCheckpointState(context, object) {
  if (!object || await objectType(context, object) !== 'commit') return null;
  let listing;
  try {
    listing = await runGitText(context.repositoryRoot, [
      'ls-tree',
      object,
      '--',
      'state.json',
    ]);
  } catch {
    return null;
  }
  const match = listing.match(/^100644\s+blob\s+([0-9a-f]+)\tstate\.json$/);
  if (!match) return null;
  let size;
  try {
    size = Number(await runGitText(context.repositoryRoot, ['cat-file', '-s', match[1]]));
  } catch {
    return null;
  }
  if (!Number.isSafeInteger(size) || size < 0 || size > 16 * 1024 * 1024) {
    throw new GenesisError(
      'CHECKPOINT_STATE_TOO_LARGE',
      'Private accepted state exceeds the 16 MiB safety limit.',
      { object, size },
    );
  }
  let source;
  try {
    source = (
      await runGit(context.repositoryRoot, ['cat-file', 'blob', match[1]], {
        maxBytes: 16 * 1024 * 1024 + 1,
      })
    ).stdout.toString('utf8');
  } catch {
    return null;
  }
  let state;
  try {
    state = JSON.parse(source);
  } catch {
    return null;
  }
  return validCheckpointState(state) ? state : null;
}

export function checkpointKey(context, programPath) {
  return `${context.subtree || '.'}:${programPath}`;
}

export async function applicableCheckpoint(context, pair) {
  const raw = await rawStateRef(context);
  const state = await readCheckpointState(context, raw);
  if (!state) return { raw, state: null, module: null, applicable: false };
  const module = state.modules[checkpointKey(context, pair.programPath)];
  if (!module) return { raw, state, module: null, applicable: false };
  if (
    module.pair.programPath !== pair.programPath
    || module.pair.implementationPath !== pair.implementationPath
    || module.pair.auxiliaryRoot !== pair.auxiliaryRoot
  ) {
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
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const expected = await rawStateRef(context);
    const type = await objectType(context, expected);
    const prior = type === 'commit' ? await readCheckpointState(context, expected) : null;
    const next = prior || { version: 1, modules: {} };
    next.modules = { ...next.modules };
    for (const update of updates) {
      next.modules[update.key] = update.moduleState;
    }
    const source = `${JSON.stringify(next, null, 2)}\n`;
    const blob = await runGitText(context.repositoryRoot, ['hash-object', '-w', '--stdin'], {
      input: source,
    });
    const tree = await runGitText(context.repositoryRoot, ['mktree'], {
      input: `100644 blob ${blob}\tstate.json\n`,
    });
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

export function writeCheckpoint(context, programPath, moduleState) {
  return writeCheckpoints(context, [{ programPath, moduleState }]);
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
