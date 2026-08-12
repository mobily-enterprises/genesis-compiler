import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';

import { connectSharedCodexAppServer } from '../src/index/shared-codex-app-server.js';

class FakeProxy extends EventEmitter {
  constructor() {
    super();
    this.exitCode = null;
    this.signalCode = null;
    this.stdin = new PassThrough();
    this.stdout = new PassThrough();
    this.stderr = new PassThrough();
    this.signals = [];
  }

  kill(signal) {
    this.signals.push(signal);
    this.signalCode = signal;
    setImmediate(() => this.emit('close', null, signal));
    return true;
  }
}

function readClientWebSocket(child) {
  let buffer = Buffer.alloc(0);
  let handshake = null;
  const messages = [];
  child.stdin.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, Buffer.from(chunk)]);
    if (handshake === null) {
      const marker = buffer.indexOf('\r\n\r\n');
      if (marker === -1) return;
      handshake = buffer.subarray(0, marker + 4).toString('latin1');
      buffer = buffer.subarray(marker + 4);
    }
    while (buffer.length >= 2) {
      let length = buffer[1] & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (buffer.length < 4) return;
        length = buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (buffer.length < 10) return;
        length = Number(buffer.readBigUInt64BE(2));
        offset = 10;
      }
      assert.notEqual(buffer[1] & 0x80, 0, 'client WebSocket frames must be masked');
      if (buffer.length < offset + 4 + length) return;
      const mask = buffer.subarray(offset, offset + 4);
      const payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length));
      for (let index = 0; index < payload.length; index += 1) payload[index] ^= mask[index % 4];
      messages.push(JSON.parse(payload.toString('utf8')));
      buffer = buffer.subarray(offset + 4 + length);
    }
  });
  return { messages, get handshake() { return handshake; } };
}

function acceptWebSocket(child, client) {
  const key = /Sec-WebSocket-Key: ([^\r\n]+)/u.exec(client.handshake)?.[1];
  assert.equal(typeof key, 'string');
  const accept = createHash('sha1')
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest('base64');
  child.stdout.write([
    'HTTP/1.1 101 Switching Protocols',
    'Connection: Upgrade',
    'Upgrade: websocket',
    `Sec-WebSocket-Accept: ${accept}`,
    '',
    '',
  ].join('\r\n'));
}

function serverTextFrame(message) {
  const payload = Buffer.from(JSON.stringify(message));
  assert.ok(payload.length < 126);
  return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
}

test('a shared socket uses one uninitialized proxy connection and closes only that proxy', async () => {
  const child = new FakeProxy();
  const spawns = [];
  const connection = connectSharedCodexAppServer({
    endpoint: 'unix:///run/codex/existing.sock',
    processSpawner(command, args, options) {
      spawns.push({ command, args, options });
      return child;
    },
  });
  const client = readClientWebSocket(child);

  assert.deepEqual(Object.keys(connection), [
    'request',
    'notify',
    'subscribe',
    'onDisconnect',
    'setRequestHandler',
    'close',
  ]);
  assert.deepEqual(spawns.map(({ command, args }) => ({ command, args })), [{
    command: 'codex',
    args: ['app-server', 'proxy', '--sock', '/run/codex/existing.sock'],
  }]);
  assert.equal(spawns[0].options.detached, false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(client.handshake, /^GET \/ HTTP\/1\.1\r\n/u);
  assert.deepEqual(client.messages, []);

  const response = connection.request('thread/start', { cwd: '/workspace' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(client.messages, []);
  acceptWebSocket(child, client);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(client.messages[0], {
    id: 1,
    method: 'thread/start',
    params: { cwd: '/workspace' },
  });
  child.stdout.write(serverTextFrame({ id: 1, result: { thread: { id: 'thread-1' } } }));
  assert.deepEqual(await response, { thread: { id: 'thread-1' } });

  const notifications = [];
  connection.subscribe((message) => notifications.push(message));
  child.stdout.write(serverTextFrame({
    method: 'item/reasoning/summaryTextDelta',
    params: { delta: 'Inspecting files' },
  }));
  connection.notify('initialized', {});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(notifications[0].method, 'item/reasoning/summaryTextDelta');
  assert.deepEqual(client.messages.at(-1), { method: 'initialized', params: {} });

  await connection.close();
  assert.deepEqual(child.signals, ['SIGTERM']);
});

test('unix:// uses the default daemon socket and surfaces proxy disconnects', async () => {
  const child = new FakeProxy();
  const spawns = [];
  const connection = connectSharedCodexAppServer({
    endpoint: 'unix://',
    processSpawner(command, args) {
      spawns.push({ command, args });
      return child;
    },
  });
  const disconnected = new Promise((resolve) => connection.onDisconnect(resolve));

  assert.deepEqual(spawns, [{ command: 'codex', args: ['app-server', 'proxy'] }]);
  child.exitCode = 7;
  child.stderr.write('socket unavailable\n');
  child.stdout.end();
  const error = await disconnected;
  assert.equal(error.code, 'CODEX_APP_SERVER_PROXY_DISCONNECTED');
  assert.equal(error.details.exitCode, 7);
  assert.match(error.details.stderr, /socket unavailable/u);
  await connection.close();
  assert.deepEqual(child.signals, []);
});

test('shared app-server endpoints are explicit Unix endpoints', () => {
  for (const endpoint of [undefined, '', 'ws://127.0.0.1:9000', 'unix://relative']) {
    assert.throws(
      () => connectSharedCodexAppServer({ endpoint }),
      (error) => error.code === 'CODEX_APP_SERVER_ENDPOINT_INVALID',
      String(endpoint),
    );
  }
});
