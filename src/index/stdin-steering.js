import { StringDecoder } from 'node:string_decoder';

import {
  exactGenesisSwayGuidance,
  MAX_GENESIS_SWAY_BYTES,
} from './active-run-control.js';

const REJECTED = Object.freeze({
  noTurn: Object.freeze({
    status: 'rejected',
    code: 'CODEX_APP_SERVER_NOT_STEERABLE',
    message: 'Steering rejected: no active Genesis turn.',
  }),
  oversized: Object.freeze({
    status: 'rejected',
    code: 'GENESIS_SWAY_INVALID',
    message: 'Steering rejected: guidance must be newline-terminated and no larger than 16 KiB.',
  }),
});

/**
 * Forwards one newline-delimited stdin message to the exact run that was
 * active when the line arrived. A later run can never inherit queued input.
 */
export function createStdinSteering({ input, onResult } = {}) {
  if (!input || typeof input.on !== 'function' || typeof input.off !== 'function') {
    throw new TypeError('Stdin steering requires one readable input stream.');
  }
  if (typeof onResult !== 'function') {
    throw new TypeError('Stdin steering requires one result listener.');
  }

  const decoder = new StringDecoder('utf8');
  let activeRun = null;
  let discardingLine = false;
  let source = '';
  let queue = Promise.resolve();
  let closed = false;

  const report = (value) => {
    if (!closed) onResult(Object.isFrozen(value) ? value : Object.freeze(value));
  };
  const enqueue = (line) => {
    const text = line.replace(/\r$/u, '').trim();
    if (!text) return;
    const target = activeRun;
    queue = queue.then(async () => {
      try {
        if (target === null || target.state?.steerable !== true) {
          report(REJECTED.noTurn);
          return;
        }
        const accepted = await target.steer(exactGenesisSwayGuidance(text));
        report({
          status: 'accepted',
          code: 'GENESIS_STDIN_STEERING_ACCEPTED',
          message: 'Steering accepted.',
          accepted,
        });
      } catch (error) {
        report({
          status: 'rejected',
          code: typeof error?.code === 'string'
            ? error.code
            : 'GENESIS_STDIN_STEERING_FAILED',
          message: `Steering rejected: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    });
  };
  const onData = (chunk) => {
    source += decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    let newline = source.indexOf('\n');
    while (newline !== -1) {
      const line = source.slice(0, newline);
      source = source.slice(newline + 1);
      if (discardingLine) {
        discardingLine = false;
      } else if (Buffer.byteLength(line, 'utf8') > MAX_GENESIS_SWAY_BYTES) {
        report(REJECTED.oversized);
      } else {
        enqueue(line);
      }
      newline = source.indexOf('\n');
    }
    if (discardingLine) {
      source = '';
    } else if (Buffer.byteLength(source, 'utf8') > MAX_GENESIS_SWAY_BYTES) {
      source = '';
      discardingLine = true;
      report(REJECTED.oversized);
    }
  };

  input.on('data', onData);
  // A controller may leave the child's stdin pipe open even when a command
  // completes without starting a model turn. Steering must never become the
  // reason the Genesis process stays alive.
  input.unref?.();
  return Object.freeze({
    close: async () => {
      if (closed) return;
      input.off('data', onData);
      activeRun = null;
      discardingLine = false;
      source = '';
      await queue;
      closed = true;
      decoder.end();
    },
    onRun: (run) => {
      if (
        closed
        || !run
        || typeof run !== 'object'
        || typeof run.steer !== 'function'
        || typeof run.result?.then !== 'function'
      ) {
        throw new TypeError('Stdin steering requires one active Genesis run handle.');
      }
      activeRun = run;
      void Promise.resolve(run.result).finally(() => {
        if (activeRun === run) activeRun = null;
      }).catch(() => {});
    },
  });
}
