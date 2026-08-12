import { createProjectAppServerRunner } from './active-run-control.js';

const STANDALONE_APP_SERVER = Object.freeze({ mode: 'standalone' });

/**
 * Selects the model runners used by one public-library operation. A single
 * project runner supplies every omitted role so construction and Deslop share
 * the same publication/control policy. Explicit role runners remain exact.
 *
 * The factory seam is deliberately internal: it lets routing tests prove the
 * default without starting a model process.
 */
export function selectPublicWorkflowRunners({
  appServer = STANDALONE_APP_SERVER,
  deslop = false,
  deslopRunner,
  onRun = null,
  primary = true,
  projectRoot,
  runner,
} = {}, {
  createRunner = createProjectAppServerRunner,
} = {}) {
  if (
    typeof primary !== 'boolean'
    || typeof deslop !== 'boolean'
    || typeof createRunner !== 'function'
  ) {
    throw new TypeError('Public workflow runner selection is malformed.');
  }

  let sharedRunner = null;
  const defaultRunner = () => {
    if (sharedRunner !== null) return sharedRunner;
    sharedRunner = createRunner({
      appServer,
      onRun,
      projectRoot,
    });
    if (typeof sharedRunner !== 'function') {
      throw new TypeError('The project app-server runner factory returned an invalid runner.');
    }
    return sharedRunner;
  };

  return Object.freeze({
    deslopRunner: deslop
      ? (deslopRunner ?? defaultRunner())
      : deslopRunner,
    runner: primary
      ? (runner ?? defaultRunner())
      : runner,
  });
}
