import {
  appendStep, checkedBy, historyCommit, openRun, passContext, passSteps, PASS_STEPS, refuse, runStartCommit, treeHash,
} from './pass-state.js';

// The review's marker, and the whole Verification's, which runs only when the person asks. Read is written by the
// ticks that settle the ledger, started by start and finished by finish.
const WRITTEN = ['reviewed', 'verified'];

const short = (commit) => commit.slice(0, 7);

// The state now, refused unless the step before `step` holds.
async function stepBefore(root, folder, step) {
  const state = await passSteps(root, folder);
  const before = PASS_STEPS[PASS_STEPS.findIndex((entry) => entry.step === step) - 1].step;
  if (!state.holds[before]) {
    const { n, of, name } = state.current;
    refuse('PASS_STEP_OUT_OF_ORDER', `Step ${n} of ${of}, ${name}, does not hold yet; ${step} comes after it.`, { current: state.current });
  }
  return state;
}

// Writes a marker and answers it with the step the pass is at after it.
async function writeMarker(root, folder, step, by, evidence) {
  const now = new Date();
  await appendStep(folder, step, by, evidence, now);
  const { current } = await passSteps(root, folder);
  return { step: { step, at: now.toISOString(), by, evidence }, current };
}

/**
 * Records a verification that passed: on HEAD, on the code as it is now, with exit 0 and the reference of its output.
 * Refused, writing nothing, unless the review holds and each of those does. `pass verify` and a host's report share it.
 * @returns {Promise<{ step: object, current: object | null }>}
 */
export async function recordVerified(root, folder, { head, tree, exit, ref }, by) {
  // The whole Verification checks reviewed code: it needs the review to hold, as finish does.
  const state = await stepBefore(root, folder, 'finished');
  if (head !== state.head) refuse('PASS_STEP_UNPROVEN', `The verification ran on ${JSON.stringify(head ?? null)}, not on HEAD, ${short(state.head)}; verify HEAD.`);
  const now = await treeHash(root);
  if (tree !== now) refuse('PASS_STEP_UNPROVEN', 'The verification ran on another tree than the code as it is now; verify the code as it is.');
  if (exit !== 0) refuse('PASS_STEP_UNPROVEN', `The verification exited ${JSON.stringify(exit ?? null)}, not 0; fix what fails and verify again.`);
  if (typeof ref !== 'string' || !ref.trim()) refuse('PASS_STEP_UNPROVEN', 'The verification names no ref of its output; give the ref of the run.');
  return writeMarker(root, folder, 'verified', by, { head, tree, exit: 0, ref });
}

/**
 * Writes a marker of a pass's open run once it holds: reviewed, through HEAD, once every file is read; verified, a host's
 * whole Verification of HEAD and the code as it is, once the review holds. Anything else is refused, writing nothing.
 * @returns {Promise<{ step: object, current: { n: number, of: number, name: string } | null }>}
 */
export async function writePassStep({
  pass = null, step, through, head, tree, exit, ref, by = 'agent', ...options
} = {}) {
  if (!WRITTEN.includes(step)) refuse('PASS_STEP_INVALID', `A step written is ${WRITTEN.join(', ')}, not ${JSON.stringify(step ?? null)}; read is written when the ledger settles, started by start and finished by finish.`);
  const { root, stateRoot } = await passContext(options);
  const { run, folder } = await openRun(stateRoot, pass);

  if (step === 'verified') {
    if (!/^host:[\w.-]+$/u.test(by)) refuse('PASS_STEP_UNPROVEN', `A verification reported is by host:<name>, not ${JSON.stringify(by)}; run \`verify\` to verify here.`);
    return recordVerified(root, folder, { head, tree, exit, ref }, by);
  }
  checkedBy(by);
  const state = await stepBefore(root, folder, step);
  if (through === undefined || through === null) refuse('PASS_STEP_UNPROVEN', `Name the commit the review went through: review through HEAD, ${short(state.head)}.`);
  const commit = await historyCommit(root, through, '--through');
  if (commit !== state.head) refuse('PASS_STEP_UNPROVEN', `The review went through ${short(commit)}; review through HEAD, ${short(state.head)}.`);
  return writeMarker(root, folder, step, by, { through: commit, from: await runStartCommit(root, run) });
}
