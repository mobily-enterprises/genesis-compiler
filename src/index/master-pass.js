import { GenesisError } from './errors.js';
import { deepRequest, MASTER_PASS } from './passes.js';

// A name as a request may give it: in any case, a hyphen and a space alike, with or without a last "pass".
const nameKey = (name) => name.toLowerCase().replace(/[-\s]+/gu, ' ').trim().replace(/ pass$/u, '');

// The names a request may give a pass: its id or its title, each with or without "pass", in any case.
function passNames(pass) {
  return [nameKey(pass.task), nameKey(pass.title)];
}

const NAMED = new RegExp(`^${MASTER_PASS.title} \\(([^()]*)\\)(.*)$`, 'su');

/**
 * The run and the passes a Master pass request asks for, or null when the request is not one of the runs Genesis
 * writes (`runs`). The request is one of them, optionally naming the passes in brackets after "Master pass", such as
 * `Master pass (security, data, deslop) the whole app.`; without names it runs every pass the project offers but those
 * that run only when named, which it returns as `left`. The passes run in the Master order, whatever order they were
 * named in. A name the project offers no pass for is refused, naming the passes it can run.
 * @param {string} request the request's last paragraph, after any framing a host put before it
 * @param {{ request: string }[]} runs the Master pass's runs
 * @param {{ task: string, title: string }[]} offered the passes the project offers, in the Master order
 */
export function masterSelection(request, runs, offered) {
  const named = NAMED.exec(request);
  const run = runs.find((entry) => entry.request === (named ? `${MASTER_PASS.title}${named[2]}` : request));
  if (!run) return null;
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
    'After each pass settles, catch up: each pass already finished in this Master pass, the one just finished',
    'included, whose seen-through commit is behind HEAD runs again over the changes since that commit, with the',
    'same request form and that commit. Repeat while a round changes code, at most 3 rounds after each pass; when',
    'the third round still changes code, two passes are undoing each other: stop and ask the person, naming both',
    'passes, the files and the lines.',
    '',
    `Keep the Master ledger at \`${ledger}\`, and log every step with the Genesis \`passes log ${MASTER_PASS.task}\``,
    `operation, which keeps the run's status at \`${ledger.replace(/\.md$/u, '.json')}\` for the host.`,
  ].join('\n');
}
