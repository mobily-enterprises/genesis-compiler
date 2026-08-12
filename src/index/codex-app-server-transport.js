import { StringDecoder } from 'node:string_decoder';

import { GenesisError } from './errors.js';

const MAX_LINE_BYTES = 16 * 1024 * 1024;

function appServerError(code, message, details = {}) {
  return new GenesisError(code, message, details);
}

function validateMethod(method) {
  if (typeof method !== 'string' || !method || method.includes('\0')) {
    throw appServerError(
      'CODEX_APP_SERVER_PROTOCOL_INVALID',
      'Codex app-server method must be non-empty text.',
    );
  }
}

/**
 * Minimal bidirectional JSONL transport for a `codex app-server` process or
 * proxy. App-server intentionally omits the JSON-RPC `jsonrpc` member on the
 * wire.
 */
export function createCodexAppServerJsonlConnection({
  readable,
  writable,
  close = async () => {},
  disconnectError = null,
}) {
  if (!readable?.on || !writable?.write || !writable?.end) {
    throw appServerError(
      'CODEX_APP_SERVER_TRANSPORT_INVALID',
      'Codex app-server JSONL transport requires readable and writable streams.',
    );
  }
  if (disconnectError !== null && typeof disconnectError !== 'function') {
    throw appServerError(
      'CODEX_APP_SERVER_TRANSPORT_INVALID',
      'Codex app-server disconnect error provider must be a function or null.',
    );
  }
  let nextId = 1;
  let lineBuffer = '';
  const decoder = new StringDecoder('utf8');
  let ended = false;
  let requestHandler = null;
  const pending = new Map();
  const subscribers = new Set();
  const disconnectSubscribers = new Set();

  const send = (message) => {
    if (ended) {
      throw appServerError(
        'CODEX_APP_SERVER_DISCONNECTED',
        'Codex app-server connection is closed.',
      );
    }
    const line = `${JSON.stringify(message)}\n`;
    if (Buffer.byteLength(line, 'utf8') > MAX_LINE_BYTES) {
      throw appServerError(
        'CODEX_APP_SERVER_PROTOCOL_INVALID',
        'Codex app-server request exceeds the transport limit.',
      );
    }
    writable.write(line);
  };

  const respond = (id, result, error = null) => {
    if (error) send({ id, error });
    else send({ id, result });
  };

  const dispatch = (message) => {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return;
    if (Object.hasOwn(message, 'id') && !Object.hasOwn(message, 'method')) {
      const waiter = pending.get(message.id);
      if (!waiter) return;
      pending.delete(message.id);
      if (message.error) {
        waiter.reject(appServerError(
          'CODEX_APP_SERVER_REQUEST_FAILED',
          `Codex app-server rejected ${waiter.method}.`,
          {
            method: waiter.method,
            rpcCode: message.error.code ?? null,
            rpcMessage: message.error.message ?? null,
            rpcData: message.error.data ?? null,
          },
        ));
      } else waiter.resolve(message.result);
      return;
    }
    for (const subscriber of subscribers) subscriber(message);
    if (Object.hasOwn(message, 'id') && typeof message.method === 'string') {
      void Promise.resolve()
        .then(() => {
          if (!requestHandler) {
            throw appServerError(
              'CODEX_APP_SERVER_REQUEST_UNSUPPORTED',
              `Codex app-server requested unsupported method ${message.method}.`,
            );
          }
          return requestHandler(message.method, message.params, message);
        })
        .then((result) => respond(message.id, result))
        .catch((error) => {
          try {
            respond(message.id, null, {
              code: -32603,
              message: error instanceof Error ? error.message : String(error),
            });
          } catch {
            // A disconnected peer cannot receive the bounded error response.
          }
        });
    }
  };

  const disconnect = (error = null) => {
    if (ended) return;
    ended = true;
    const failure = error instanceof GenesisError
      ? error
      : appServerError(
        'CODEX_APP_SERVER_DISCONNECTED',
        'Codex app-server connection closed unexpectedly.',
        error ? { cause: error.message || String(error) } : {},
      );
    for (const waiter of pending.values()) waiter.reject(failure);
    pending.clear();
    for (const subscriber of disconnectSubscribers) subscriber(failure);
  };

  const dispatchLine = (line, terminated) => {
    const recordBytes = Buffer.byteLength(line, 'utf8') + (terminated ? 1 : 0);
    if (recordBytes > MAX_LINE_BYTES) {
      disconnect(appServerError(
        'CODEX_APP_SERVER_PROTOCOL_INVALID',
        'Codex app-server emitted an oversized JSONL record.',
      ));
      return false;
    }
    if (!line.trim()) return true;
    let message;
    try {
      message = JSON.parse(line);
    } catch (error) {
      disconnect(appServerError(
        'CODEX_APP_SERVER_PROTOCOL_INVALID',
        'Codex app-server emitted malformed JSONL.',
        { cause: error.message },
      ));
      return false;
    }
    try {
      dispatch(message);
      return true;
    } catch (error) {
      disconnect(appServerError(
        'CODEX_APP_SERVER_HANDLER_FAILED',
        'A Codex app-server message handler failed.',
        { cause: error.message || String(error) },
      ));
      return false;
    }
  };

  const drainLines = (final = false) => {
    let newline = lineBuffer.indexOf('\n');
    while (newline !== -1) {
      const line = lineBuffer.slice(0, newline);
      lineBuffer = lineBuffer.slice(newline + 1);
      if (!dispatchLine(line, true)) return false;
      newline = lineBuffer.indexOf('\n');
    }
    if (Buffer.byteLength(lineBuffer, 'utf8') > MAX_LINE_BYTES) {
      disconnect(appServerError(
        'CODEX_APP_SERVER_PROTOCOL_INVALID',
        'Codex app-server emitted an oversized JSONL record.',
      ));
      return false;
    }
    if (final && lineBuffer) {
      const line = lineBuffer;
      lineBuffer = '';
      return dispatchLine(line, false);
    }
    return true;
  };

  readable.on('data', (chunk) => {
    if (ended) return;
    lineBuffer += decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    drainLines();
  });
  readable.once('error', disconnect);
  readable.once('end', () => {
    if (ended) return;
    lineBuffer += decoder.end();
    if (drainLines(true)) disconnect(disconnectError?.() ?? null);
  });
  writable.once?.('error', disconnect);

  return Object.freeze({
    mode: 'stdio',
    request(method, params = {}) {
      validateMethod(method);
      const id = nextId;
      nextId += 1;
      return new Promise((resolve, reject) => {
        pending.set(id, { method, resolve, reject });
        try {
          send({ id, method, params });
        } catch (error) {
          pending.delete(id);
          reject(error);
        }
      });
    },
    notify(method, params = {}) {
      validateMethod(method);
      send({ method, params });
    },
    subscribe(listener) {
      if (typeof listener !== 'function') {
        throw appServerError(
          'CODEX_APP_SERVER_TRANSPORT_INVALID',
          'Codex app-server subscriber must be a function.',
        );
      }
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
    onDisconnect(listener) {
      if (typeof listener !== 'function') {
        throw appServerError(
          'CODEX_APP_SERVER_TRANSPORT_INVALID',
          'Codex app-server disconnect subscriber must be a function.',
        );
      }
      disconnectSubscribers.add(listener);
      return () => disconnectSubscribers.delete(listener);
    },
    setRequestHandler(handler) {
      if (handler !== null && typeof handler !== 'function') {
        throw appServerError(
          'CODEX_APP_SERVER_TRANSPORT_INVALID',
          'Codex app-server request handler must be a function or null.',
        );
      }
      requestHandler = handler;
    },
    async close() {
      if (!ended) {
        ended = true;
        writable.end();
      }
      for (const waiter of pending.values()) {
        waiter.reject(appServerError(
          'CODEX_APP_SERVER_DISCONNECTED',
          'Codex app-server connection was closed by Genesis.',
        ));
      }
      pending.clear();
      await close();
    },
  });
}

export function validateCodexAppServerConnection(connection) {
  const methods = [
    'request',
    'notify',
    'subscribe',
    'onDisconnect',
    'setRequestHandler',
    'close',
  ];
  if (
    !connection
    || typeof connection !== 'object'
    || methods.some((method) => typeof connection[method] !== 'function')
  ) {
    throw appServerError(
      'CODEX_APP_SERVER_TRANSPORT_INVALID',
      'Codex app-server connection does not implement the Genesis transport contract.',
    );
  }
  return connection;
}
