import { GenesisError } from './errors.js';
import { passCommandName, passHostName } from './pass-state.js';
import { MASTER_PASS } from './passes.js';

// A name as a request may give it: in any case, a hyphen and a space alike, with or without a last "pass".
const nameKey = (name) => name.toLowerCase().replace(/[-\s]+/gu, ' ').trim().replace(/ pass$/u, '');

// The names a request may give a pass: its id or its title, each with or without "pass", in any case.
function passNames(pass) {
  return [nameKey(pass.task), nameKey(pass.title)];
}

const NAMED = new RegExp(`^${MASTER_PASS.title} \\(([^()]*)\\)(.*)$`, 'su');

/**
 * The run and the passes a Master pass request asks for, or null when the request is not one of its `runs`. The request
 * may name the passes in brackets after "Master pass", such as `Master pass (security, data, deslop) the whole app.`;
 * without names it runs every pass but those that run only when named, which it returns as `left`. The passes run in
 * the Master order, whatever order they were named in; a name Genesis has no pass for is refused.
 * @param {string} request the request's last paragraph, after any framing a host put before it
 * @param {{ request: string }[]} runs the Master pass's runs
 * @param {{ task: string, title: string }[]} offered every pass, in the Master order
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
 * The prompt's MASTER PASS section: the run's scope, the passes it runs in order, those it leaves out because they run
 * only when named, and, unless a host runs the queue (GENESIS_PASS_HOST), the queue commands that run them. `connectedRoots`, the
 * repositories the app is built from, go on each pass's prompt command, so each pass's run covers them too.
 */
export function masterPassSection({ run, passes, left = [], named = [], connectedRoots = [] }) {
  const reordered = named.length && named.some((pass, index) => pass !== passes[index]);
  const scope = run.commit
    ? `over the changes since commit ${run.commit}, its last completed run, judged against the whole app: each pass runs over the changes since its own last completed run, or over the whole app when it has none`
    : 'over the whole app';
  const command = passCommandName();
  const host = passHostName();
  const connected = connectedRoots.map((entry) => ` --connected-root ${shellWord(entry)}`).join('');
  return [
    `This request is a ${MASTER_PASS.title} ${scope}. It runs these passes one after another, in this order:`,
    '',
    ...passes.map((pass, index) => `${index + 1}. ${pass.title} (${pass.task})`),
    '',
    ...(reordered ? [
      `The request named them in another order (${named.map(({ title }) => title).join(', ')}); tell the person they run`,
      'in the order above before the first starts.',
      '',
    ] : []),
    ...(left.length ? [
      `It leaves out ${left.map(({ title }) => `the ${title}`).join(' and ')}, which ${left.length === 1 ? 'runs' : 'run'} only when a request names ${left.length === 1 ? 'it' : 'them'}.`,
      '',
    ] : []),
    ...(host ? [`${host}, the host, runs the queue.`] : [
      'Queue them and start the first:',
      '',
      `\`${command} queue add ${passes.map(({ task }) => task).join(' ')} ${run.commit ? '--since-last' : '--whole'} --verify end\``,
      `\`${command} queue next\``,
    ]),
    ...(connected ? ['', `Add \`${connected.trim()}\` to each pass's prompt command.`] : []),
  ].join('\n');
}

// A path as a shell word: as it is where it holds only characters no shell treats specially, single-quoted otherwise.
function shellWord(text) {
  return /^[\w@%+=:,./-]+$/u.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;
}
