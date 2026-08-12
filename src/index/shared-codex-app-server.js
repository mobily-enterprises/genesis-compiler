import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';

import { createCodexAppServerJsonlConnection } from './codex-app-server-transport.js';
import { GenesisError } from './errors.js';

const MAX_PROXY_STDERR_BYTES = 16 * 1024;
const DEFAULT_PROXY_SHUTDOWN_MILLISECONDS = 1_000;
const MAX_HANDSHAKE_BYTES = 64 * 1024;
const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function sharedAppServerError(code, message, details = {}) {
  return new GenesisError(code, message, details);
}

function socketPathFromEndpoint(endpoint) {
  if (endpoint === 'unix://') return null;
  if (typeof endpoint !== 'string' || !endpoint.startsWith('unix:///')) {
    throw sharedAppServerError(
      'CODEX_APP_SERVER_ENDPOINT_INVALID',
      'Shared Codex app-server endpoint must be unix:// or unix:///absolute/path.',
      { endpoint: typeof endpoint === 'string' ? endpoint : null },
    );
  }

  let parsed;
  try {
    parsed = new URL(endpoint);
  } catch {
    parsed = null;
  }
  if (
    !parsed
    || parsed.protocol !== 'unix:'
    || parsed.host !== ''
    || parsed.search !== ''
    || parsed.hash !== ''
    || parsed.pathname === '/'
  ) {
    throw sharedAppServerError(
      'CODEX_APP_SERVER_ENDPOINT_INVALID',
      'Shared Codex app-server endpoint must be unix:// or unix:///absolute/path.',
      { endpoint },
    );
  }

  let socketPath;
  try {
    socketPath = decodeURIComponent(parsed.pathname);
  } catch {
    socketPath = null;
  }
  if (!socketPath?.startsWith('/') || socketPath.includes('\0')) {
    throw sharedAppServerError(
      'CODEX_APP_SERVER_ENDPOINT_INVALID',
      'Shared Codex app-server endpoint must contain an absolute Unix socket path.',
      { endpoint },
    );
  }
  return socketPath;
}

function running(child) {
  return child.exitCode === null && child.signalCode === null;
}

function boundedSettlement(promise, milliseconds) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), milliseconds);
    promise.then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

function webSocketFrame(payload, { opcode = 0x1, masked = true } = {}) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  let lengthBytes = 0;
  let lengthCode = body.length;
  if (body.length >= 65_536) {
    lengthBytes = 8;
    lengthCode = 127;
  } else if (body.length >= 126) {
    lengthBytes = 2;
    lengthCode = 126;
  }
  const maskBytes = masked ? 4 : 0;
  const frame = Buffer.allocUnsafe(2 + lengthBytes + maskBytes + body.length);
  frame[0] = 0x80 | opcode;
  frame[1] = (masked ? 0x80 : 0) | lengthCode;
  let offset = 2;
  if (lengthBytes === 2) {
    frame.writeUInt16BE(body.length, offset);
    offset += 2;
  } else if (lengthBytes === 8) {
    frame.writeBigUInt64BE(BigInt(body.length), offset);
    offset += 8;
  }
  if (!masked) {
    body.copy(frame, offset);
    return frame;
  }
  const mask = randomBytes(4);
  mask.copy(frame, offset);
  offset += 4;
  for (let index = 0; index < body.length; index += 1) {
    frame[offset + index] = body[index] ^ mask[index % 4];
  }
  return frame;
}

function webSocketJsonlBridge({ readable, writable, fail }) {
  const jsonlReadable = new PassThrough();
  const jsonlWritable = new PassThrough();
  const key = randomBytes(16).toString('base64');
  const expectedAccept = createHash('sha1')
    .update(`${key}${WEBSOCKET_GUID}`)
    .digest('base64');
  let rawBuffer = Buffer.alloc(0);
  let outgoingBuffer = '';
  const outgoingDecoder = new StringDecoder('utf8');
  const queuedMessages = [];
  let handshakeComplete = false;
  let fragmentOpcode = null;
  let fragments = [];
  let ended = false;

  const protocolFailure = (message) => {
    if (ended) return;
    ended = true;
    const error = sharedAppServerError(
      'CODEX_APP_SERVER_PROXY_PROTOCOL_INVALID',
      message,
    );
    jsonlReadable.destroy(error);
    fail(error);
  };

  const sendFrame = (payload, options = {}) => {
    if (ended || writable.destroyed || writable.writableEnded) return;
    writable.write(webSocketFrame(payload, options));
  };

  const sendMessage = (message) => {
    const payload = Buffer.from(message, 'utf8');
    if (!handshakeComplete) queuedMessages.push(payload);
    else sendFrame(payload);
  };

  const drainOutgoing = (final = false) => {
    let newline = outgoingBuffer.indexOf('\n');
    while (newline !== -1) {
      const message = outgoingBuffer.slice(0, newline);
      outgoingBuffer = outgoingBuffer.slice(newline + 1);
      if (message) sendMessage(message);
      newline = outgoingBuffer.indexOf('\n');
    }
    if (final && outgoingBuffer) {
      sendMessage(outgoingBuffer);
      outgoingBuffer = '';
    }
  };

  const emitMessage = (payload) => {
    jsonlReadable.write(payload);
    jsonlReadable.write('\n');
  };

  const drainFrames = () => {
    while (!ended && rawBuffer.length >= 2) {
      const first = rawBuffer[0];
      const second = rawBuffer[1];
      const final = (first & 0x80) !== 0;
      const opcode = first & 0x0f;
      const masked = (second & 0x80) !== 0;
      if ((first & 0x70) !== 0) {
        protocolFailure('Shared Codex app-server sent an unsupported WebSocket frame.');
        return;
      }

      let length = second & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (rawBuffer.length < 4) return;
        length = rawBuffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (rawBuffer.length < 10) return;
        const longLength = rawBuffer.readBigUInt64BE(2);
        if (longLength > BigInt(Number.MAX_SAFE_INTEGER)) {
          protocolFailure('Shared Codex app-server sent an oversized WebSocket frame.');
          return;
        }
        length = Number(longLength);
        offset = 10;
      }
      const maskBytes = masked ? 4 : 0;
      if (rawBuffer.length < offset + maskBytes + length) return;

      let payload = rawBuffer.subarray(offset + maskBytes, offset + maskBytes + length);
      if (masked) {
        const mask = rawBuffer.subarray(offset, offset + 4);
        payload = Buffer.from(payload);
        for (let index = 0; index < payload.length; index += 1) {
          payload[index] ^= mask[index % 4];
        }
      }
      rawBuffer = rawBuffer.subarray(offset + maskBytes + length);

      if (opcode >= 0x8) {
        if (!final || payload.length > 125) {
          protocolFailure('Shared Codex app-server sent an invalid WebSocket control frame.');
          return;
        }
        if (opcode === 0x8) {
          sendFrame(payload, { opcode: 0x8 });
          ended = true;
          jsonlReadable.end();
          writable.end();
          return;
        }
        if (opcode === 0x9) sendFrame(payload, { opcode: 0xa });
        else if (opcode !== 0xa) {
          protocolFailure('Shared Codex app-server sent an unknown WebSocket control frame.');
          return;
        }
        continue;
      }

      if (opcode === 0x0) {
        if (fragmentOpcode === null) {
          protocolFailure('Shared Codex app-server sent an unexpected continuation frame.');
          return;
        }
        fragments.push(payload);
        if (final) {
          const message = Buffer.concat(fragments);
          const completedOpcode = fragmentOpcode;
          fragmentOpcode = null;
          fragments = [];
          if (completedOpcode !== 0x1) {
            protocolFailure('Shared Codex app-server sent an unsupported binary message.');
            return;
          }
          emitMessage(message);
        }
        continue;
      }

      if (opcode !== 0x1 && opcode !== 0x2) {
        protocolFailure('Shared Codex app-server sent an unknown WebSocket data frame.');
        return;
      }
      if (fragmentOpcode !== null) {
        protocolFailure('Shared Codex app-server interleaved WebSocket messages.');
        return;
      }
      if (!final) {
        fragmentOpcode = opcode;
        fragments = [payload];
      } else if (opcode === 0x1) emitMessage(payload);
      else {
        protocolFailure('Shared Codex app-server sent an unsupported binary message.');
        return;
      }
    }
  };

  const finishHandshake = () => {
    const marker = rawBuffer.indexOf('\r\n\r\n');
    if (marker === -1) {
      if (rawBuffer.length > MAX_HANDSHAKE_BYTES) {
        protocolFailure('Shared Codex app-server sent an oversized WebSocket handshake.');
      }
      return false;
    }
    const header = rawBuffer.subarray(0, marker).toString('latin1');
    rawBuffer = rawBuffer.subarray(marker + 4);
    const lines = header.split('\r\n');
    const headers = new Map();
    for (const line of lines.slice(1)) {
      const separator = line.indexOf(':');
      if (separator > 0) {
        headers.set(line.slice(0, separator).trim().toLowerCase(), line.slice(separator + 1).trim());
      }
    }
    const connectionTokens = (headers.get('connection') ?? '')
      .toLowerCase()
      .split(',')
      .map((token) => token.trim());
    if (
      !/^HTTP\/1\.[01] 101(?: |$)/u.test(lines[0] ?? '')
      || headers.get('upgrade')?.toLowerCase() !== 'websocket'
      || !connectionTokens.includes('upgrade')
      || headers.get('sec-websocket-accept') !== expectedAccept
    ) {
      protocolFailure('Shared Codex app-server rejected the WebSocket handshake.');
      return false;
    }
    handshakeComplete = true;
    for (const message of queuedMessages.splice(0)) sendFrame(message);
    return true;
  };

  readable.on('data', (chunk) => {
    if (ended) return;
    rawBuffer = Buffer.concat([rawBuffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    if (!handshakeComplete && !finishHandshake()) return;
    drainFrames();
  });
  readable.once('error', (error) => {
    if (!ended) jsonlReadable.destroy(error);
    ended = true;
  });
  readable.once('end', () => {
    if (!ended) jsonlReadable.end();
    ended = true;
  });
  jsonlWritable.on('data', (chunk) => {
    outgoingBuffer += outgoingDecoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    drainOutgoing();
  });
  jsonlWritable.once('finish', () => {
    outgoingBuffer += outgoingDecoder.end();
    drainOutgoing(true);
  });

  return Object.freeze({
    readable: jsonlReadable,
    writable: jsonlWritable,
    start() {
      writable.write([
        'GET / HTTP/1.1',
        'Host: localhost',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
        '',
        '',
      ].join('\r\n'));
    },
  });
}

/**
 * Open one uninitialized WebSocket connection through the raw byte bridge
 * exposed by `codex app-server proxy`.
 * The remote app-server remains owned by its existing host; Genesis owns and
 * closes only the short-lived proxy process created here.
 */
export function connectSharedCodexAppServer({
  endpoint,
  command = 'codex',
  cwd = process.cwd(),
  env = process.env,
  processSpawner = spawn,
  shutdownMilliseconds = DEFAULT_PROXY_SHUTDOWN_MILLISECONDS,
} = {}) {
  const socketPath = socketPathFromEndpoint(endpoint);
  if (
    typeof command !== 'string'
    || !command
    || !Number.isSafeInteger(shutdownMilliseconds)
    || shutdownMilliseconds < 1
  ) {
    throw sharedAppServerError(
      'CODEX_APP_SERVER_PROXY_INVALID',
      'Shared Codex app-server proxy options are invalid.',
    );
  }

  const args = ['app-server', 'proxy'];
  if (socketPath !== null) args.push('--sock', socketPath);

  let child;
  try {
    child = processSpawner(command, args, {
      cwd,
      env,
      shell: false,
      detached: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (error) {
    throw sharedAppServerError(
      'CODEX_APP_SERVER_PROXY_START_FAILED',
      `Codex app-server proxy could not be started: ${error.message}`,
      { cause: error.code ?? null },
    );
  }

  if (!child?.stdin || !child?.stdout || !child?.stderr || typeof child.kill !== 'function') {
    child?.kill?.('SIGTERM');
    throw sharedAppServerError(
      'CODEX_APP_SERVER_PROXY_START_FAILED',
      'Codex app-server proxy did not expose its required standard streams.',
    );
  }

  let stderrTail = Buffer.alloc(0);
  child.stderr.on('data', (chunk) => {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    stderrTail = Buffer.concat([stderrTail, bytes]);
    if (stderrTail.length > MAX_PROXY_STDERR_BYTES) {
      stderrTail = stderrTail.subarray(-MAX_PROXY_STDERR_BYTES);
    }
  });

  const closed = new Promise((resolve) => child.once('close', resolve));
  let closing = null;
  const closeProxy = async () => {
    closing ||= (async () => {
      if (!running(child)) return;
      child.kill('SIGTERM');
      if (await boundedSettlement(closed, shutdownMilliseconds)) return;
      if (running(child)) child.kill('SIGKILL');
      await boundedSettlement(closed, shutdownMilliseconds);
    })();
    await closing;
  };

  const proxyDisconnected = () => sharedAppServerError(
    'CODEX_APP_SERVER_PROXY_DISCONNECTED',
    'The shared Codex app-server proxy disconnected.',
    {
      endpoint,
      exitCode: child.exitCode,
      signal: child.signalCode,
      ...(stderrTail.length > 0 ? { stderr: stderrTail.toString('utf8').trim() } : {}),
    },
  );
  let bridgeFailure = null;
  const bridge = webSocketJsonlBridge({
    readable: child.stdout,
    writable: child.stdin,
    fail(error) {
      bridgeFailure = error;
      void closeProxy();
    },
  });
  const transport = createCodexAppServerJsonlConnection({
    readable: bridge.readable,
    writable: bridge.writable,
    close: closeProxy,
    disconnectError: () => bridgeFailure ?? proxyDisconnected(),
  });

  child.once('error', (error) => {
    child.stdout.destroy(sharedAppServerError(
      'CODEX_APP_SERVER_PROXY_START_FAILED',
      `Codex app-server proxy could not be started: ${error.message}`,
      { cause: error.code ?? null },
    ));
  });
  child.once('close', () => {
    if (!child.stdout.destroyed && !child.stdout.readableEnded) {
      child.stdout.destroy(proxyDisconnected());
    }
  });
  bridge.start();

  return Object.freeze({
    request: (method, params = {}) => transport.request(method, params),
    notify: (method, params = {}) => transport.notify(method, params),
    subscribe: (listener) => transport.subscribe(listener),
    onDisconnect: (listener) => transport.onDisconnect(listener),
    setRequestHandler: (handler) => transport.setRequestHandler(handler),
    close: () => transport.close(),
  });
}
