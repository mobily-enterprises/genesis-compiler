import { appendFinding, openRun, passContext, readFindings, refuse, runStartCommit } from './pass-state.js';
import { gitOrEmpty } from './process.js';

// A pass's findings, kept as a record: each one fixed in a commit the run made, or not fixed, with the reason. The
// review step checks each fix against its commit; nothing here proves it.

const trimmed = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * Records a finding of the open run: `{ n, summary, state: 'fixed', commit }` with `commit`, a commit of HEAD's history
 * made since the run started, or `{ n, summary, state: 'not-fixed', reason }` with `reason`. Refused
 * PASS_FINDING_INVALID, writing nothing, without a summary or with other than one of the two.
 * @returns {Promise<{ finding: object }>}
 */
export async function recordPassFinding({ pass = null, summary, commit = null, reason = null, ...options } = {}) {
  const { root, stateRoot } = await passContext(options);
  const { run, folder } = await openRun(stateRoot, pass);
  const text = trimmed(summary);
  const why = trimmed(reason);
  if (!text || (commit === null) === (reason === null) || (reason !== null && !why)) {
    refuse('PASS_FINDING_INVALID', 'A finding says what was found and why, with --commit <the commit that fixed it> or --reason "<why it is not fixed>", one of the two.');
  }
  const n = (await readFindings(folder)).length + 1;
  if (reason !== null) {
    const finding = { n, summary: text, state: 'not-fixed', reason: why };
    await appendFinding(folder, finding);
    return { finding };
  }
  const full = /^[0-9a-f]{4,64}$/u.test(commit) ? await gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]) : '';
  const start = await runStartCommit(root, run);
  // A fix the run made: in HEAD's history, and not in the history the run started from.
  const made = full && await gitOrEmpty(root, ['merge-base', full, 'HEAD']) === full
    && await gitOrEmpty(root, ['merge-base', full, start]) !== full;
  if (!made) refuse('PASS_FINDING_INVALID', `--commit ${JSON.stringify(commit)} is not a commit in HEAD's history made since the run started.`);
  const finding = { n, summary: text, state: 'fixed', commit: full };
  await appendFinding(folder, finding);
  return { finding };
}
