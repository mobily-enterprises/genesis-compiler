const CODEX_THREAD_ID = /^[a-zA-Z0-9_-]{1,256}$/u;
const GENESIS_RUN_ID = /^genesis-[a-zA-Z0-9-]{1,256}$/u;

export function isCodexThreadId(value) {
  return typeof value === 'string' && CODEX_THREAD_ID.test(value);
}

export function isGenesisRunId(value) {
  return typeof value === 'string' && GENESIS_RUN_ID.test(value);
}
