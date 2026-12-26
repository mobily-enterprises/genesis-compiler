import {
  appendStep, cleanTree, headCommit, openRun, passById, passContext, passSteps, refuse, runStartCommit, treeHash,
} from './pass-state.js';
import { baseRequest } from './passes.js';
import { gitOrEmpty } from './process.js';
import { generateProjectPrompt } from './prompt.js';
import { verifyProject } from './verification.js';

// A pass's steps 4 and 5 as Genesis runs them itself: the Review and Deslop prompts over the run's own changes, and
// the Stack's Verification, whose pass writes the verified marker.

/**
 * Runs the Stack's Verification for the open run once its review holds on a clean tree, and writes the verified marker
 * when it passed on code that did not change while it ran; any other outcome is refused PASS_STEP_UNPROVEN with its
 * summary, and writes nothing.
 * @returns {Promise<{ verification: object, step: object | null }>}
 */
export async function verifyPass({ pass = null, stackPackages = [], environment = process.env, ...options } = {}) {
  const { root, stateRoot } = await passContext({ ...options, environment });
  const { folder } = await openRun(stateRoot, pass);
  const before = await passSteps(root, folder);
  if (!before.holds.reviewed) {
    refuse('PASS_STEP_OUT_OF_ORDER', `Verification needs step ${before.current.n}, ${before.current.name}, to hold first.`,
      { step: before.current });
  }
  if (!await cleanTree(root)) refuse('PASS_DIRTY', 'Commit or set aside the uncommitted changes first: Verification is recorded against a commit.');
  const verification = await verifyProject({ projectRoot: root, rootMode: 'directory', stackPackages, environment });
  const changed = verification.diagnostics.some(({ code }) => code === 'VERIFICATION_CODE_CHANGED');
  if (verification.status !== 'passed' || changed) {
    refuse('PASS_STEP_UNPROVEN', `Verification did not pass: ${verification.summary}`, { verification });
  }
  const head = await headCommit(root);
  await appendStep(folder, 'verified', 'agent', {
    head, tree: verification.evidence?.codeHash ?? await treeHash(root), exit: 0, ref: 'genesis verify',
  });
  return { verification, step: (await passSteps(root, folder)).current };
}

/**
 * The Review and Deslop prompts over the open run's changes, `startCommit..HEAD`: each the pass's run over a base,
 * the run's start commit, or, when a Save rewrote it, the commit runStartCommit finds. With no commit since the start there is nothing to review: `prompts` is empty and `nothing`
 * true.
 * @returns {Promise<{ from: string, through: string, prompts: { task: string, request: string, prompt: string }[], nothing?: true }>}
 */
export async function passReviewPrompt({ pass = null, stackPackages = [], ...options } = {}) {
  const { root, stateRoot } = await passContext(options);
  const { run } = await openRun(stateRoot, pass);
  const head = await headCommit(root);
  const start = await runStartCommit(root, run);
  if (head === start) return { from: start, through: head, prompts: [], nothing: true };
  // The short id, which the base request's run recognises as a commit of this repository.
  const base = await gitOrEmpty(root, ['rev-parse', '--short', start]);
  const prompts = [];
  for (const task of ['review', 'deslop']) {
    const request = baseRequest(passById(task)).replace('{base}', base);
    const { prompt } = await generateProjectPrompt({ projectRoot: root, rootMode: 'directory', task, request, stackPackages });
    prompts.push({ task, request, prompt });
  }
  return { from: start, through: head, prompts };
}
