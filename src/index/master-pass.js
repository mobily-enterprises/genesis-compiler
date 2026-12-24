import { GenesisError } from './errors.js';
import { MASTER_PASS, runRequest } from './passes.js';
import { spokenList } from './utils.js';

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
  return { run, passes: offered.filter((pass) => chosen.has(pass)), left: [], named: [...chosen] };
}

/**
 * The prompt's MASTER PASS section: the run's scope, the passes to run in order, each with the request of its own
 * run, the passes it leaves out because they run only when a request names them, and where the Master ledger
 * lives. Each pass's line carries `--connected-root` for each of `connectedRoots`, the repositories the app is built
 * from that the Master prompt was given, so each pass's own run covers them too. The Master pass adds only this
 * sequence: each pass's own run says how that pass works, from that pass's own prompt, and is never copied here.
 */
export function masterPassSection({ run, passes, left = [], named = [], ledger, since = new Map(), connectedRoots = [] }) {
  const folder = ledger.replace(/\.md$/u, '');
  const reordered = named.length && named.some((pass, index) => pass !== passes[index]);
  const scope = run.commit
    ? `over the changes since commit ${run.commit}, the commit of its last completed run, judged against the whole app`
    : 'over the whole app';
  // Over the changes, each pass reads its own diff since the commit it was recorded at; a pass with no such commit (none
  // recorded, or none in this history) has no completed run to count from, so it runs its whole run.
  const sinceOf = (pass) => (run.commit ? since.get(pass.task) ?? null : null);
  const whole = run.commit ? passes.filter((pass) => !sinceOf(pass)) : [];
  const one = whole.length === 1;
  const connected = connectedRoots.map((entry) => ` --connected-root ${shellWord(entry)}`).join('');
  return [
    `This request is a ${MASTER_PASS.title} ${scope}. It runs these passes one after another, in this`,
    'order, each as that pass\'s own run: generate its prompt with the Genesis `prompt` operation and the exact',
    `request below, as \`.agents/skills/genesis-${MASTER_PASS.task}/SKILL.md\` says, and follow it in full before the`,
    'next pass starts.',
    '',
    ...passes.map((pass, index) => `${index + 1}. ${pass.title}: \`prompt --task ${pass.task} "${runRequest(pass, sinceOf(pass))}"${connected}\``),
    '',
    ...(whole.length ? [
      `${spokenList(whole.map(({ title }) => title))} ${one ? 'has' : 'have'} no completed run of ${one ? 'its' : 'their'} own in this history to`,
      `count from, so ${one ? 'it runs' : 'each runs'} over the whole app, its whole run as listed, never only the ${MASTER_PASS.title}'s changes.`,
      '',
    ] : []),
    ...(reordered ? [
      `The request named them in another order (${named.map(({ title }) => title).join(', ')}); they run in the order`,
      'above, which keeps each pass starting from work the earlier lenses already checked. Tell the person so, with',
      'that order, before the first pass starts.',
      '',
    ] : []),
    ...(left.length ? [
      `It leaves out ${left.map(({ title }) => `the ${title}`).join(' and ')}, which ${left.length === 1 ? 'runs' : 'run'} only when a request names ${left.length === 1 ? 'it' : 'them'}.`,
      '',
    ] : []),
    'Once a pass is done (committed, its checks passing, marked done in the Master ledger), the next pass starts:',
    'there are no catch-ups, and no earlier pass runs again within this Master pass. Earlier passes see newer code',
    'when the person runs the Master pass again later: each pass then reads only its diff since the commit it was',
    'recorded at (a pass with none runs over the whole app), and whether to run it again is the person\'s call.',
    '',
    ...(passes.some(({ screenshots }) => screenshots) ? [
      'No run of this Master pass deletes screenshots of the current commit; the Master pass deletes every screenshot at',
      'its end with `shots prune --all`.',
      '',
    ] : []),
    `Keep the Master ledger at \`${ledger}\`: it is the person's overview of the run. Tell them where it is before the`,
    'first pass starts, and keep it current at every step. Log every step with the Genesis',
    `\`passes log ${MASTER_PASS.task}\` operation, which keeps the run's status beside it, at \`${folder}.json\`.`,
    `Everything the Master pass and its helper agents write and read again stays in \`${folder}\`, and each pass's`,
    'files in that pass\'s own folder: never `/tmp`, `$TMPDIR` or another folder.',
  ].join('\n');
}

// A path as a shell word: as it is where it holds only characters no shell treats specially, single-quoted otherwise.
function shellWord(text) {
  return /^[\w@%+=:,./-]+$/u.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;
}
