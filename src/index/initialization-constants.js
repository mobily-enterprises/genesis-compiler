export const INITIALIZATION_MODE = 'INITIALIZE_PROJECT';
export const INITIALIZATION_REVIEW_MODE = 'REVIEW_INITIALIZATION';
export const INITIALIZATION_LOCK = 'genesis:init';

export async function emitInitializationEvent(onEvent, code, message, details = {}) {
  if (!onEvent) return;
  await onEvent({
    type: 'genesis.initialization',
    code,
    message,
    details,
  });
}
