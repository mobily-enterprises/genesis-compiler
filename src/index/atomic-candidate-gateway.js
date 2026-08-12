import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  constants as fsConstants,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  unlink,
} from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { countOccurrences } from './utils.js';

const MAX_REQUEST_BYTES = 1024 * 1024;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_LIST_ENTRIES = 4_000;
const MAX_PATH_BYTES = 4_096;
const SUPPORTED_PROTOCOL_VERSION = '2025-06-18';

const TOOL_DEFINITIONS = Object.freeze([
  Object.freeze({
    name: 'candidate_list',
    title: 'List candidate paths',
    description: 'List paths inside the isolated Genesis candidate. Paths are canonical POSIX-relative paths; the empty path lists the candidate root.',
    inputSchema: Object.freeze({
      type: 'object',
      properties: Object.freeze({
        path: Object.freeze({ type: 'string' }),
        recursive: Object.freeze({ type: 'boolean' }),
      }),
      additionalProperties: false,
    }),
    annotations: Object.freeze({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    }),
  }),
  Object.freeze({
    name: 'candidate_read',
    title: 'Read candidate file',
    description: 'Read one regular UTF-8 file inside the isolated Genesis candidate by canonical POSIX-relative path.',
    inputSchema: Object.freeze({
      type: 'object',
      properties: Object.freeze({ path: Object.freeze({ type: 'string' }) }),
      required: Object.freeze(['path']),
      additionalProperties: false,
    }),
    annotations: Object.freeze({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    }),
  }),
  Object.freeze({
    name: 'candidate_write',
    title: 'Write candidate file',
    description: 'Write one authorized regular UTF-8 file inside the isolated Genesis candidate. Parent directories are created without following symbolic links.',
    inputSchema: Object.freeze({
      type: 'object',
      properties: Object.freeze({
        path: Object.freeze({ type: 'string' }),
        content: Object.freeze({ type: 'string' }),
        executable: Object.freeze({ type: 'boolean' }),
      }),
      required: Object.freeze(['path', 'content']),
      additionalProperties: false,
    }),
    annotations: Object.freeze({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    }),
  }),
  Object.freeze({
    name: 'candidate_delete',
    title: 'Delete candidate file',
    description: 'Delete one authorized regular file inside the isolated Genesis candidate. Directories, symbolic links, and special files are never removed.',
    inputSchema: Object.freeze({
      type: 'object',
      properties: Object.freeze({ path: Object.freeze({ type: 'string' }) }),
      required: Object.freeze(['path']),
      additionalProperties: false,
    }),
    annotations: Object.freeze({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    }),
  }),
]);

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function safePathEvidence(value) {
  const source = typeof value === 'string' ? value : JSON.stringify(value);
  return Object.freeze({
    pathHash: sha256(source || ''),
    pathLength: Buffer.byteLength(source || '', 'utf8'),
  });
}

function pathFailure(code, value) {
  return Object.freeze({
    ok: false,
    code,
    evidence: safePathEvidence(value),
  });
}

function canonicalCandidatePath(value, { allowEmpty = false } = {}) {
  if (typeof value !== 'string') return pathFailure('PATH_TYPE_INVALID', value);
  if (Buffer.byteLength(value, 'utf8') > MAX_PATH_BYTES) {
    return pathFailure('PATH_TOO_LONG', value);
  }
  if (value === '') {
    return allowEmpty
      ? Object.freeze({ ok: true, path: '' })
      : pathFailure('PATH_EMPTY', value);
  }
  if (
    value.includes('\0')
    || value.includes('\\')
    || value.startsWith('/')
    || value.endsWith('/')
    || value.includes('//')
  ) return pathFailure('PATH_NON_CANONICAL', value);
  const segments = value.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    return pathFailure('PATH_NON_CANONICAL', value);
  }
  if (path.posix.normalize(value) !== value) return pathFailure('PATH_NON_CANONICAL', value);
  if (segments.includes('.git')) return pathFailure('PATH_RESERVED', value);
  return Object.freeze({ ok: true, path: value });
}

function canonicalBoundaryPrefix(value) {
  if (value === '') return '';
  if (typeof value !== 'string' || !value.endsWith('/')) {
    throw new GenesisError(
      'ATOMIC_RUNNER_BOUNDARY_INVALID',
      'Atomic candidate write prefixes must be canonical POSIX directory prefixes.',
    );
  }
  const parsed = canonicalCandidatePath(value.slice(0, -1));
  if (!parsed.ok) {
    throw new GenesisError(
      'ATOMIC_RUNNER_BOUNDARY_INVALID',
      'Atomic candidate write prefixes must be canonical POSIX directory prefixes.',
      { reason: parsed.code },
    );
  }
  return value;
}

function reservedControllerWrite(relative) {
  return relative === '.genesis/context.json'
    || relative === '.genesis/index'
    || relative.startsWith('.genesis/index/')
    || relative.startsWith('.genesis/report-');
}

function normalizeBoundary(allowedPaths, allowedPathPrefixes, denyPaths) {
  if (
    !Array.isArray(allowedPaths)
    || !Array.isArray(allowedPathPrefixes)
    || !Array.isArray(denyPaths)
  ) {
    throw new GenesisError(
      'ATOMIC_RUNNER_BOUNDARY_INVALID',
      'Atomic candidate write boundaries must be path lists.',
    );
  }
  const paths = new Set();
  for (const value of allowedPaths) {
    const parsed = canonicalCandidatePath(value);
    if (!parsed.ok || reservedControllerWrite(parsed.path)) {
      throw new GenesisError(
        'ATOMIC_RUNNER_BOUNDARY_INVALID',
        'Atomic candidate exact write paths must be canonical and controller-safe.',
        { reason: parsed.code || 'PATH_RESERVED' },
      );
    }
    paths.add(parsed.path);
  }
  const prefixes = [...new Set(allowedPathPrefixes.map(canonicalBoundaryPrefix))];
  const denied = new Set();
  for (const value of denyPaths) {
    const parsed = canonicalCandidatePath(value);
    if (!parsed.ok || reservedControllerWrite(parsed.path)) {
      throw new GenesisError(
        'ATOMIC_RUNNER_BOUNDARY_INVALID',
        'Atomic candidate denied write paths must be canonical and controller-safe.',
        { reason: parsed.code || 'PATH_RESERVED' },
      );
    }
    denied.add(parsed.path);
  }
  return Object.freeze({
    allowedPaths: Object.freeze([...paths].sort()),
    allowedPathPrefixes: Object.freeze(prefixes.sort()),
    denyPaths: Object.freeze([...denied].sort()),
  });
}

function authorizedWrite(boundary, relative) {
  if (boundary.denyPaths.includes(relative)) return false;
  if (reservedControllerWrite(relative)) return false;
  return boundary.allowedPaths.includes(relative)
    || boundary.allowedPathPrefixes.some((prefix) => relative.startsWith(prefix));
}

function safeToolResult(value, isError = false) {
  const text = JSON.stringify(value);
  return {
    content: [{ type: 'text', text }],
    structuredContent: value,
    ...(isError ? { isError: true } : {}),
  };
}

function invalidArguments() {
  return safeToolResult({ ok: false, code: 'ARGUMENTS_INVALID' }, true);
}

function exactArguments(value, required, optional = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  const allowed = new Set([...required, ...optional]);
  return required.every((key) => Object.hasOwn(value, key))
    && keys.every((key) => allowed.has(key));
}

async function openRegularFile(root, relative, override = null) {
  const absolute = path.join(root, ...relative.split('/'));
  const handle = await open(
    absolute,
    fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0),
  );
  try {
    const info = await handle.stat();
    if (!info.isFile()) {
      throw Object.assign(new Error('Candidate path is not a regular file.'), {
        code: 'NOT_REGULAR_FILE',
      });
    }
    if (override === null && info.size > MAX_FILE_BYTES) {
      throw Object.assign(new Error('Candidate file exceeds the gateway limit.'), {
        code: 'FILE_TOO_LARGE',
      });
    }
    const content = override === null
      ? await handle.readFile()
      : Buffer.from(override, 'utf8');
    const decoder = new TextDecoder('utf-8', { fatal: true });
    return { content: decoder.decode(content), bytes: content.length };
  } finally {
    await handle.close();
  }
}

async function ensureSafeParents(root, relative, create) {
  const segments = relative.split('/').slice(0, -1);
  let cursor = root;
  for (const segment of segments) {
    cursor = path.join(cursor, segment);
    let info;
    try {
      info = await lstat(cursor);
    } catch (error) {
      if (error?.code !== 'ENOENT' || !create) throw error;
      await mkdir(cursor, { mode: 0o755 });
      info = await lstat(cursor);
    }
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw Object.assign(new Error('Candidate path traverses a non-directory.'), {
        code: 'PATH_COMPONENT_INVALID',
      });
    }
  }
}

async function listCandidate(root, relative, recursive) {
  const start = relative ? path.join(root, ...relative.split('/')) : root;
  const result = [];
  const walk = async (absolute, candidateRelative, descend) => {
    const info = await lstat(absolute);
    if (info.isSymbolicLink()) {
      result.push({ path: candidateRelative, kind: 'unreadable' });
      return;
    }
    if (info.isFile()) {
      result.push({ path: candidateRelative, kind: 'file', bytes: info.size });
      return;
    }
    if (!info.isDirectory()) {
      result.push({ path: candidateRelative, kind: 'unreadable' });
      return;
    }
    if (candidateRelative) result.push({ path: candidateRelative, kind: 'directory' });
    if (!descend && candidateRelative) return;
    const entries = await readdir(absolute, { withFileTypes: true });
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      if (result.length >= MAX_LIST_ENTRIES) {
        throw Object.assign(new Error('Candidate listing exceeds the gateway limit.'), {
          code: 'LIST_TOO_LARGE',
        });
      }
      if (entry.name === '.git') continue;
      const childRelative = candidateRelative
        ? `${candidateRelative}/${entry.name}`
        : entry.name;
      await walk(path.join(absolute, entry.name), childRelative, recursive);
    }
  };
  await walk(start, relative, recursive);
  return result;
}

function safeOperationError(error) {
  if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return 'NOT_FOUND';
  if (error?.code === 'ELOOP') return 'PATH_COMPONENT_INVALID';
  if (error?.code === 'EISDIR') return 'NOT_REGULAR_FILE';
  if ([
    'FILE_TOO_LARGE',
    'LIST_TOO_LARGE',
    'NOT_REGULAR_FILE',
    'PATH_COMPONENT_INVALID',
  ].includes(error?.code)) return error.code;
  return 'CANDIDATE_OPERATION_FAILED';
}

function authorizedHeader(request, token) {
  const value = request.headers.authorization;
  if (typeof value !== 'string' || !value.startsWith('Bearer ')) return false;
  const supplied = Buffer.from(value.slice('Bearer '.length), 'utf8');
  const expected = Buffer.from(token, 'utf8');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function readJsonBody(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_REQUEST_BYTES) {
      throw Object.assign(new Error('Gateway request is too large.'), {
        code: 'REQUEST_TOO_LARGE',
      });
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function sendJson(response, status, value) {
  const body = value === null ? '' : JSON.stringify(value);
  response.writeHead(status, {
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
    ...(body ? { 'content-type': 'application/json' } : {}),
  });
  response.end(body);
}

/**
 * A controller-owned finite candidate interface. The controller uses the full
 * in-process surface. The isolated compiler may receive the same endpoint in
 * read-only mode, exposing only list/read while every mutation remains a
 * schema-constrained controller operation after the model turn.
 */
export async function startAtomicCandidateGateway({
  workspaceRoot,
  allowedPaths = [],
  allowedPathPrefixes = [],
  denyPaths = [],
  listen = true,
  modelReadOnly = false,
  readOverrides = {},
}) {
  const root = path.resolve(workspaceRoot);
  const rootInfo = await lstat(root);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
    throw new GenesisError(
      'ATOMIC_RUNNER_WORKSPACE_INVALID',
      'The atomic candidate root must be a regular private directory.',
    );
  }
  const rootRealPath = await realpath(root);
  const rootIdentity = Object.freeze({ dev: rootInfo.dev, ino: rootInfo.ino });
  const boundary = normalizeBoundary(allowedPaths, allowedPathPrefixes, denyPaths);
  if (
    typeof modelReadOnly !== 'boolean'
    || !readOverrides
    || typeof readOverrides !== 'object'
    || Array.isArray(readOverrides)
  ) {
    throw new GenesisError(
      'ATOMIC_RUNNER_CONTEXT_INVALID',
      'Atomic candidate model access must use one bounded read configuration.',
    );
  }
  const overrides = new Map();
  for (const [relative, source] of Object.entries(readOverrides)) {
    const parsed = canonicalCandidatePath(relative);
    if (!parsed.ok || typeof source !== 'string' || Buffer.byteLength(source, 'utf8') > MAX_FILE_BYTES) {
      throw new GenesisError(
        'ATOMIC_RUNNER_CONTEXT_INVALID',
        'Atomic candidate read overrides must be bounded canonical UTF-8 files.',
        { reason: parsed.code || 'CONTENT_INVALID' },
      );
    }
    overrides.set(parsed.path, source);
  }
  const token = randomBytes(32).toString('base64url');
  const audit = [];
  let operationQueue = Promise.resolve();

  const checkRoot = async () => {
    const current = await lstat(root);
    if (
      current.isSymbolicLink()
      || !current.isDirectory()
      || current.dev !== rootIdentity.dev
      || current.ino !== rootIdentity.ino
      || await realpath(root) !== rootRealPath
    ) {
      throw new GenesisError(
        'ATOMIC_RUNNER_WORKSPACE_CHANGED',
        'The atomic candidate root identity changed during the model turn.',
      );
    }
  };

  const record = (operation, result, parsed = null) => {
    audit.push(Object.freeze({
      operation,
      result,
      ...(parsed?.ok
        ? { path: parsed.path }
        : parsed?.evidence || {}),
    }));
  };

  const callTool = async (name, args) => {
    await checkRoot();
    if (name === 'candidate_list') {
      if (!exactArguments(args, [], ['path', 'recursive'])) return invalidArguments();
      const parsed = canonicalCandidatePath(args.path ?? '', { allowEmpty: true });
      if (!parsed.ok) {
        record(name, parsed.code, parsed);
        return safeToolResult({ ok: false, code: parsed.code }, true);
      }
      try {
        await ensureSafeParents(root, parsed.path || 'placeholder', false);
        const entries = await listCandidate(root, parsed.path, args.recursive !== false);
        record(name, 'ok', parsed);
        return safeToolResult({ ok: true, entries });
      } catch (error) {
        const code = safeOperationError(error);
        record(name, code, parsed);
        return safeToolResult({ ok: false, code }, true);
      }
    }
    if (name === 'candidate_read') {
      if (!exactArguments(args, ['path'])) return invalidArguments();
      const parsed = canonicalCandidatePath(args.path);
      if (!parsed.ok) {
        record(name, parsed.code, parsed);
        return safeToolResult({ ok: false, code: parsed.code }, true);
      }
      try {
        await ensureSafeParents(root, parsed.path, false);
        const result = await openRegularFile(
          root,
          parsed.path,
          overrides.get(parsed.path) ?? null,
        );
        record(name, 'ok', parsed);
        return safeToolResult({
          ok: true,
          path: parsed.path,
          content: result.content,
          bytes: result.bytes,
          sha256: sha256(result.content),
        });
      } catch (error) {
        const code = safeOperationError(error);
        record(name, code, parsed);
        return safeToolResult({ ok: false, code }, true);
      }
    }
    if (name === 'candidate_write') {
      if (
        !exactArguments(args, ['path', 'content'], ['executable'])
        || typeof args.content !== 'string'
        || (Object.hasOwn(args, 'executable') && typeof args.executable !== 'boolean')
      ) return invalidArguments();
      const parsed = canonicalCandidatePath(args.path);
      if (!parsed.ok || !authorizedWrite(boundary, parsed.path)) {
        record(name, parsed.ok ? 'WRITE_NOT_AUTHORIZED' : parsed.code, parsed);
        return safeToolResult({
          ok: false,
          code: parsed.ok ? 'WRITE_NOT_AUTHORIZED' : parsed.code,
        }, true);
      }
      const content = Buffer.from(args.content, 'utf8');
      if (content.length > MAX_FILE_BYTES) {
        record(name, 'FILE_TOO_LARGE', parsed);
        return safeToolResult({ ok: false, code: 'FILE_TOO_LARGE' }, true);
      }
      try {
        await ensureSafeParents(root, parsed.path, true);
        const absolute = path.join(root, ...parsed.path.split('/'));
        let existingMode = null;
        try {
          const info = await lstat(absolute);
          if (info.isSymbolicLink() || !info.isFile()) {
            throw Object.assign(new Error('Candidate destination is not regular.'), {
              code: 'NOT_REGULAR_FILE',
            });
          }
          if (info.size > MAX_FILE_BYTES) {
            throw Object.assign(new Error('Candidate file exceeds the gateway limit.'), {
              code: 'FILE_TOO_LARGE',
            });
          }
          existingMode = info.mode & 0o777;
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error;
        }
        const mode = args.executable === true
          ? 0o755
          : args.executable === false
            ? 0o644
            : existingMode ?? 0o644;
        const handle = await open(
          absolute,
          fsConstants.O_WRONLY
            | fsConstants.O_CREAT
            | fsConstants.O_TRUNC
            | (fsConstants.O_NOFOLLOW || 0),
          mode,
        );
        try {
          await handle.writeFile(content);
          await handle.chmod(mode);
          await handle.sync();
        } finally {
          await handle.close();
        }
        record(name, 'ok', parsed);
        return safeToolResult({
          ok: true,
          path: parsed.path,
          bytes: content.length,
          sha256: sha256(content),
          mode: mode.toString(8).padStart(4, '0'),
        });
      } catch (error) {
        const code = safeOperationError(error);
        record(name, code, parsed);
        return safeToolResult({ ok: false, code }, true);
      }
    }
    if (name === 'candidate_delete') {
      if (!exactArguments(args, ['path'])) return invalidArguments();
      const parsed = canonicalCandidatePath(args.path);
      if (!parsed.ok || !authorizedWrite(boundary, parsed.path)) {
        record(name, parsed.ok ? 'WRITE_NOT_AUTHORIZED' : parsed.code, parsed);
        return safeToolResult({
          ok: false,
          code: parsed.ok ? 'WRITE_NOT_AUTHORIZED' : parsed.code,
        }, true);
      }
      try {
        await ensureSafeParents(root, parsed.path, false);
        const absolute = path.join(root, ...parsed.path.split('/'));
        let info;
        try {
          info = await lstat(absolute);
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error;
          record(name, 'ok', parsed);
          return safeToolResult({ ok: true, path: parsed.path, deleted: false });
        }
        if (info.isSymbolicLink() || !info.isFile()) {
          throw Object.assign(new Error('Candidate deletion target is not regular.'), {
            code: 'NOT_REGULAR_FILE',
          });
        }
        if (info.size > MAX_FILE_BYTES) {
          throw Object.assign(new Error('Candidate file exceeds the gateway limit.'), {
            code: 'FILE_TOO_LARGE',
          });
        }
        await unlink(absolute);
        record(name, 'ok', parsed);
        return safeToolResult({ ok: true, path: parsed.path, deleted: true });
      } catch (error) {
        const code = safeOperationError(error);
        record(name, code, parsed);
        return safeToolResult({ ok: false, code }, true);
      }
    }
    return safeToolResult({ ok: false, code: 'TOOL_UNKNOWN' }, true);
  };

  const dispatch = async (message) => {
    if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return { status: 400, body: { jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid Request' } } };
    }
    if (message.method === 'initialize') {
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id: message.id,
          result: {
            protocolVersion: typeof message.params?.protocolVersion === 'string'
              ? message.params.protocolVersion
              : SUPPORTED_PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'genesis-atomic-candidate', version: '1.0.0' },
            instructions: modelReadOnly
              ? 'Use only candidate_list and candidate_read. Candidate writes, absolute paths, parent traversal, host files, shell commands, network access, Git internals, and controller paths are unavailable.'
              : 'Use only the four candidate tools. Absolute paths, parent traversal, host files, shell commands, network access, Git internals, and controller paths are unavailable.',
          },
        },
      };
    }
    if (message.method === 'notifications/initialized') return { status: 202, body: null };
    if (message.method === 'ping') {
      return { status: 200, body: { jsonrpc: '2.0', id: message.id, result: {} } };
    }
    if (message.method === 'tools/list') {
      const definitions = modelReadOnly
        ? TOOL_DEFINITIONS.filter(({ annotations }) => annotations.readOnlyHint)
        : TOOL_DEFINITIONS;
      return {
        status: 200,
        body: { jsonrpc: '2.0', id: message.id, result: { tools: definitions } },
      };
    }
    if (message.method === 'tools/call') {
      const name = message.params?.name;
      const args = message.params?.arguments;
      const task = operationQueue.then(() => (
        modelReadOnly && ['candidate_write', 'candidate_delete'].includes(name)
          ? safeToolResult({ ok: false, code: 'TOOL_UNKNOWN' }, true)
          : callTool(name, args)
      ));
      operationQueue = task.catch(() => {});
      return {
        status: 200,
        body: { jsonrpc: '2.0', id: message.id, result: await task },
      };
    }
    if (!Object.hasOwn(message, 'id')) return { status: 202, body: null };
    return {
      status: 200,
      body: {
        jsonrpc: '2.0',
        id: message.id,
        error: { code: -32601, message: 'Method not found' },
      },
    };
  };

  if (!listen) {
    return Object.freeze({
      url: null,
      token: null,
      boundary,
      audit,
      async call(name, args) {
        return callTool(name, args);
      },
      async close() {},
    });
  }

  const sockets = new Set();
  const server = http.createServer(async (request, response) => {
    response.setHeader('x-content-type-options', 'nosniff');
    if (request.method !== 'POST' || request.url !== '/mcp') {
      sendJson(response, 404, { error: 'not_found' });
      return;
    }
    if (!authorizedHeader(request, token)) {
      sendJson(response, 401, { error: 'unauthorized' });
      return;
    }
    try {
      const message = await readJsonBody(request);
      const result = await dispatch(message);
      sendJson(response, result.status, result.body);
    } catch (error) {
      const status = error?.code === 'REQUEST_TOO_LARGE' ? 413 : 400;
      sendJson(response, status, { error: status === 413 ? 'request_too_large' : 'invalid_request' });
    }
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new GenesisError(
      'ATOMIC_RUNNER_GATEWAY_FAILED',
      'The atomic candidate gateway did not acquire a loopback endpoint.',
    );
  }
  let closed = false;
  return Object.freeze({
    url: `http://127.0.0.1:${address.port}/mcp`,
    token,
    boundary,
    audit,
    async call(name, args) {
      return callTool(name, args);
    },
    async close() {
      if (closed) return;
      closed = true;
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  });
}

/**
 * App-server dynamic tools use the same finite read boundary as the MCP
 * gateway without exposing the candidate directory or an HTTP credential to
 * a shared app-server process.
 */
export function atomicCandidateGatewayDynamicTools() {
  return TOOL_DEFINITIONS
    .filter(({ annotations }) => annotations.readOnlyHint)
    .map(({ name, description, inputSchema }) => Object.freeze({
      type: 'function',
      name,
      description,
      inputSchema,
    }));
}

function toolValue(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new GenesisError(
      'ATOMIC_RUNNER_GATEWAY_FAILED',
      'The controller candidate gateway returned an invalid result.',
    );
  }
  return result.structuredContent;
}

export async function captureAtomicCandidateSnapshot(
  gateway,
  { contentPaths = null, contentPathPrefixes = [], deferContent = false } = {},
) {
  if (
    contentPaths !== null
    && (!Array.isArray(contentPaths) || !Array.isArray(contentPathPrefixes))
  ) {
    throw new GenesisError(
      'ATOMIC_RUNNER_CONTEXT_INVALID',
      'Atomic candidate readable context must be exact path lists.',
    );
  }
  if (typeof deferContent !== 'boolean') {
    throw new GenesisError(
      'ATOMIC_RUNNER_CONTEXT_INVALID',
      'Atomic candidate deferred content selection must be boolean.',
    );
  }
  const readablePaths = contentPaths === null
    ? null
    : new Set(contentPaths.map((value) => {
      const parsed = canonicalCandidatePath(value);
      if (!parsed.ok) {
        throw new GenesisError(
          'ATOMIC_RUNNER_CONTEXT_INVALID',
          'Atomic candidate readable paths must be canonical.',
          { reason: parsed.code },
        );
      }
      return parsed.path;
    }));
  const readablePrefixes = contentPaths === null
    ? []
    : contentPathPrefixes.map(canonicalBoundaryPrefix);
  const listing = toolValue(await gateway.call('candidate_list', {
    path: '',
    recursive: true,
  }));
  if (!listing?.ok || !Array.isArray(listing.entries)) {
    throw new GenesisError(
      'ATOMIC_RUNNER_GATEWAY_FAILED',
      'The controller could not inventory the isolated candidate.',
      { reason: listing?.code || 'LIST_INVALID' },
    );
  }
  const files = [];
  let contentBytes = 0;
  for (const entry of listing.entries) {
    if (entry?.kind !== 'file') continue;
    const readable = readablePaths === null
      || readablePaths.has(entry.path)
      || readablePrefixes.some((prefix) => entry.path.startsWith(prefix));
    if (!readable) {
      files.push(Object.freeze({
        path: entry.path,
        kind: deferContent ? 'available' : 'opaque',
        bytes: entry.bytes,
      }));
      continue;
    }
    const read = toolValue(await gateway.call('candidate_read', { path: entry.path }));
    if (!read?.ok) {
      if (read?.code === 'FILE_TOO_LARGE') {
        files.push(Object.freeze({
          path: entry.path,
          kind: 'opaque',
          bytes: entry.bytes,
        }));
        continue;
      }
      throw new GenesisError(
        'ATOMIC_RUNNER_GATEWAY_FAILED',
        'The controller could not read an inventoried candidate file.',
        { path: entry.path, reason: read?.code || 'READ_INVALID' },
      );
    }
    contentBytes += read.bytes;
    if (contentBytes > 16 * 1024 * 1024) {
      throw new GenesisError(
        'ATOMIC_RUNNER_CONTEXT_TOO_LARGE',
        'The isolated candidate exceeds the bounded compiler context.',
        { maximumBytes: 16 * 1024 * 1024 },
      );
    }
    files.push(Object.freeze({
      path: entry.path,
      kind: 'utf8',
      bytes: read.bytes,
      sha256: read.sha256,
      content: read.content,
    }));
  }
  return Object.freeze({
    schemaVersion: 1,
    files: Object.freeze(files),
  });
}

function decodeOperation(operation) {
  const action = operation?.operation;
  const expectedKeys = action === 'replace'
    ? ['after', 'before', 'encoding', 'operation', 'path']
    : ['content', 'encoding', 'executable', 'operation', 'path'];
  if (
    !operation
    || typeof operation !== 'object'
    || Array.isArray(operation)
    || !['write', 'delete', 'replace'].includes(action)
    || typeof operation.path !== 'string'
    || operation.encoding !== 'utf8'
    || Object.keys(operation).sort().join('\0') !== expectedKeys.join('\0')
    || (action === 'replace' && (
      typeof operation.before !== 'string'
      || operation.before.length === 0
      || typeof operation.after !== 'string'
    ))
    || (action !== 'replace' && (
      typeof operation.content !== 'string'
      || typeof operation.executable !== 'boolean'
    ))
  ) {
    throw new GenesisError(
      'ATOMIC_RUNNER_OPERATIONS_INVALID',
      'The atomic compiler returned an invalid candidate operation.',
    );
  }
  if (operation.operation === 'delete') {
    if (operation.content !== '' || operation.encoding !== 'utf8' || operation.executable) {
      throw new GenesisError(
        'ATOMIC_RUNNER_OPERATIONS_INVALID',
        'A candidate delete operation contains write-only fields.',
      );
    }
    return Object.freeze({ ...operation, content: null });
  }
  return Object.freeze({ ...operation });
}

export async function applyAtomicCandidateOperations(gateway, operations) {
  if (!Array.isArray(operations) || operations.length > 1_000) {
    throw new GenesisError(
      'ATOMIC_RUNNER_OPERATIONS_INVALID',
      'The atomic compiler returned an invalid candidate operation list.',
    );
  }
  const decoded = operations.map(decodeOperation);
  const paths = decoded.map(({ path: operationPath }) => operationPath);
  const operationsByPath = new Map();
  for (const operation of decoded) {
    const existing = operationsByPath.get(operation.path) || [];
    existing.push(operation);
    operationsByPath.set(operation.path, existing);
  }
  for (const samePath of operationsByPath.values()) {
    if (samePath.length > 1 && samePath.some(({ operation }) => operation !== 'replace')) {
      throw new GenesisError(
        'ATOMIC_RUNNER_OPERATIONS_INVALID',
        'Only ordered exact replacements may repeat one candidate path.',
      );
    }
  }
  for (const operation of decoded) {
    const parsed = canonicalCandidatePath(operation.path);
    if (!parsed.ok) {
      throw new GenesisError(
        'ATOMIC_RUNNER_OPERATIONS_INVALID',
        'The atomic compiler returned a non-canonical candidate operation path.',
        { reason: parsed.code },
      );
    }
    if (!authorizedWrite(gateway.boundary, parsed.path)) {
      throw new GenesisError(
        'ATOMIC_WRITE_BOUNDARY_VIOLATION',
        'The atomic compiler returned an operation outside its frozen write boundary.',
      );
    }
  }
  let totalBytes = 0;
  for (const operation of decoded) {
    totalBytes += operation.operation === 'replace'
      ? Buffer.byteLength(operation.before, 'utf8')
        + Buffer.byteLength(operation.after, 'utf8')
      : operation.content === null
        ? 0
        : Buffer.byteLength(operation.content, 'utf8');
    if (totalBytes > 16 * 1024 * 1024) {
      throw new GenesisError(
        'ATOMIC_RUNNER_OPERATIONS_INVALID',
        'The atomic compiler operation payload exceeds the controller limit.',
      );
    }
  }
  const prepared = [];
  for (const samePath of operationsByPath.values()) {
    if (samePath[0].operation === 'replace') {
      const read = toolValue(await gateway.call('candidate_read', {
        path: samePath[0].path,
      }));
      if (!read?.ok) {
        throw new GenesisError(
          'ATOMIC_RUNNER_OPERATIONS_INVALID',
          'The controller could not read an exact replacement target.',
          { reason: read?.code || 'OPERATION_FAILED' },
        );
      }
      let content = read.content;
      for (const operation of samePath) {
        const matched = countOccurrences(content, operation.before);
        if (matched !== 1) {
          throw new GenesisError(
            'ATOMIC_RUNNER_OPERATIONS_INVALID',
            'An atomic exact replacement must match exactly once.',
            { reason: 'REPLACEMENT_MATCH_INVALID', occurrences: matched },
          );
        }
        content = content.replace(operation.before, operation.after);
      }
      prepared.push({ operation: 'replace', path: samePath[0].path, content });
    } else {
      prepared.push(samePath[0]);
    }
  }
  for (const operation of prepared) {
    const result = operation.operation === 'replace'
      ? toolValue(await gateway.call('candidate_write', {
        path: operation.path,
        content: operation.content,
      }))
      : toolValue(await gateway.call(
        operation.operation === 'write' ? 'candidate_write' : 'candidate_delete',
        operation.operation === 'write'
          ? {
            path: operation.path,
            content: operation.content,
            executable: operation.executable,
          }
          : { path: operation.path },
      ));
    if (!result?.ok) {
      throw new GenesisError(
        result?.code === 'WRITE_NOT_AUTHORIZED'
          ? 'ATOMIC_WRITE_BOUNDARY_VIOLATION'
          : 'ATOMIC_RUNNER_OPERATIONS_INVALID',
        'The controller rejected an atomic compiler candidate operation.',
        { reason: result?.code || 'OPERATION_FAILED' },
      );
    }
  }
  return Object.freeze({
    applied: decoded.length,
    paths: Object.freeze([...new Set(paths)]),
  });
}

export function atomicCandidateGatewayInstructions(snapshot) {
  return `

ATOMIC CANDIDATE ENVELOPE BOUNDARY
The candidate is not mounted in your local filesystem. Local file, shell,
process, code-execution, Git, web, browser, app, plugin, skill, image, and
multi-agent tools are unavailable. The only tools available are the
controller-owned read-only tools candidate_list and candidate_read. The
bounded snapshot below is an exact inventory: an "embedded" file includes its
content; an "available" file may be read on demand; an "opaque" file cannot be
read or changed in this turn. Use candidate_read only for exact files needed to
perform this module transition. Return only the schema-constrained envelope.
The candidate tool boundary cannot write. Put every candidate change in operations; do not
claim a change in report unless the matching operation is present. Each path is
canonical POSIX-relative. For a small change to an existing readable file,
prefer operation "replace", encoding "utf8", a non-empty exact before string
that occurs exactly once, and the desired after string. The controller reads
the complete file, verifies that single match, preserves every other byte and
the existing mode, and rejects a missing or ambiguous match. For a new file or
an intentional whole-file replacement use operation "write", encoding
"utf8", the complete desired file content, and an exact executable boolean.
For a delete use operation "delete", encoding "utf8", empty content, and
executable false. Opaque files cannot be read, replaced, written, or deleted.
The controller rejects every path outside the exact frozen write boundary.
Never attempt absolute paths or parent traversal.

BEGIN CONTROLLER-READ CANDIDATE SNAPSHOT
${JSON.stringify(snapshot)}
END CONTROLLER-READ CANDIDATE SNAPSHOT
`;
}

export function atomicCandidateGatewayToolNames() {
  return TOOL_DEFINITIONS.map(({ name }) => name);
}
