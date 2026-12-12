import { GenesisError } from './errors.js';
import { ADDED_PASS_RECORD_PATH } from './pass-record.js';
import { deepRequest, MASTER_PASS } from './passes.js';

// A name as a request may give it: in any case, a hyphen and a space alike, with or without a last "pass".
const nameKey = (name) => name.toLowerCase().replace(/[-\s]+/gu, ' ').trim().replace(/ pass$/u, '');

// The names a request may give a pass: its id or its title, each with or without "pass", in any case.
function passNames(pass) {
  return [nameKey(pass.task), nameKey(pass.title)];
}

const NAMED = new RegExp(`^${MASTER_PASS.title} \\(([^()]*)\\)(.*)$`, 'su');

/**
 * The run and the passes a Master pass request asks for. The request is one of the runs Genesis writes (`runs`),
 * optionally naming the passes in brackets after "Master pass", such as `Master pass (security, data, deslop) the whole
 * app.`; without names it runs every pass the project offers but those that run only when named, which it returns as
 * `left`. The passes run in the Master order, whatever order they were named in. Any other request, or a name the
 * project offers no pass for, is refused, naming what it accepts.
 * @param {string} request the request's last paragraph, after any framing a host put before it
 * @param {{ request: string }[]} runs the Master pass's runs
 * @param {{ task: string, title: string }[]} offered the passes the project offers, in the Master order
 */
export function masterSelection(request, runs, offered) {
  const named = NAMED.exec(request);
  const run = runs.find((entry) => entry.request === (named ? `${MASTER_PASS.title}${named[2]}` : request));
  if (!run) {
    throw new GenesisError('PASS_REQUEST_INVALID', `A ${MASTER_PASS.title} request is ${runs.map(({ request: text }) => `"${text}"`).join(' or ')}, `
      + `naming the passes to run, if not all, in brackets after "${MASTER_PASS.title}", such as "${MASTER_PASS.title} (security, data, deslop) the whole app."`);
  }
  if (!named) {
    return { run, passes: offered.filter((pass) => !pass.onlyWhenNamed), left: offered.filter((pass) => pass.onlyWhenNamed) };
  }
  const chosen = new Set();
  for (const name of named[1].split(/,|\s+and\s+/u).map((part) => part.trim()).filter(Boolean)) {
    const pass = offered.find((entry) => passNames(entry).includes(nameKey(name)));
    if (!pass) {
      throw new GenesisError('PASS_UNKNOWN', `The ${MASTER_PASS.title} cannot run "${name}". Name any of: `
        + `${offered.map(({ task, title }) => `${title} (${task})`).join(', ')}.`, { pass: name });
    }
    chosen.add(pass);
  }
  if (chosen.size === 0) {
    throw new GenesisError('PASS_REQUEST_INVALID', `The ${MASTER_PASS.title} request names no pass in its brackets; leave them out to run every pass but those that run only when named.`);
  }
  return { run, passes: offered.filter((pass) => chosen.has(pass)), left: [] };
}

/**
 * The prompt's MASTER PASS section: the run's scope, the passes to run in order, each with the request of its own
 * run, the passes it leaves out because they run only when a request names them, and where the Master ledger
 * lives. The Master pass adds only this sequence: each pass's own run says how that pass works, from that pass's own
 * prompt, and is never copied here.
 */
export function masterPassSection({ run, passes, left = [], ledger }) {
  const scope = run.commit
    ? `over the changes since commit ${run.commit}, the commit of its last completed run, judged against the whole app`
    : 'over the whole app';
  return [
    `This request is a ${MASTER_PASS.title} ${scope}. It runs these passes one after another, in this`,
    'order, each as that pass\'s own run: generate its prompt with the Genesis `prompt` operation and the exact',
    `request below, as \`.agents/skills/genesis-${MASTER_PASS.task}/SKILL.md\` says, and follow it in full before the`,
    'next pass starts.',
    '',
    ...passes.map((pass, index) => `${index + 1}. ${pass.title}: \`prompt --task ${pass.task} "${deepRequest(pass, run.commit)}"\``),
    '',
    ...(left.length ? [
      `It leaves out ${left.map(({ title }) => `the ${title}`).join(' and ')}, which ${left.length === 1 ? 'runs' : 'run'} only when a request names ${left.length === 1 ? 'it' : 'them'}.`,
      '',
    ] : []),
    `Keep the Master ledger at \`${ledger}\`.`,
  ].join('\n');
}

// A Master pass's prompt ends with recording it, with the commit it started from (`start`, none before the project's
// first commit) and the passes it ran, as its last commit: after its one whole-suite run, at its end, passed with the
// person's OK, or the person accepted finishing without it.
export function masterRecordStep(start) {
  return [
    'Only once every listed pass has finished or been skipped, and the whole-suite run',
    'at its end passed with the person\'s OK or the person explicitly accepted finishing',
    'without it (the report says which), make your last step the',
    `Genesis \`passes done ${MASTER_PASS.task}${start ? ` --from ${start}` : ''} <pass id...>\` operation, naming the passes it ran`,
    `and leaving out those it skipped, invoked as \`.agents/skills/genesis-${MASTER_PASS.task}/SKILL.md\``,
    'says. It records the time, the commit this Master pass started from and those passes in',
    `\`${ADDED_PASS_RECORD_PATH}\`; commit that change as the ${MASTER_PASS.title}'s last commit. Do not run`,
    `it for a ${MASTER_PASS.title} that stopped early, was abandoned, or still has failing checks.`,
  ].join('\n');
}
