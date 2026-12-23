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
 * lives. The Master pass adds only this sequence: each pass's own run says how that pass works, from that pass's own
 * prompt, and is never copied here.
 */
// The passes that take screenshots and sit next to each other in the order: each group of two or more runs back to
// back, so each pass's "after" screenshots show the very commit the next one starts from.
function screenshotGroups(passes) {
  const groups = [];
  let current = [];
  for (const pass of [...passes, null]) {
    if (pass?.screenshots) { current.push(pass); continue; }
    if (current.length > 1) groups.push(current);
    current = [];
  }
  return groups;
}

// What a Master pass says of a group: back to back, with one catch-up round after it.
function groupSentences(group) {
  const titles = group.map(({ title }) => `the ${title}`);
  return [
    `The passes that take screenshots run as one group: ${spokenList(titles)} run back to back, with no catch-up round`,
    `between them, and the catch-up after each pass waits until the last of them, ${titles.at(-1)}, has settled; that round`,
    'catches every pass up on the whole group\'s changes, by the same rules.',
    '',
  ];
}

export function masterPassSection({ run, passes, left = [], named = [], ledger }) {
  const folder = ledger.replace(/\.md$/u, '');
  const reordered = named.length && named.some((pass, index) => pass !== passes[index]);
  const scope = run.commit
    ? `over the changes since commit ${run.commit}, the commit of its last completed run, judged against the whole app`
    : 'over the whole app';
  return [
    `This request is a ${MASTER_PASS.title} ${scope}. It runs these passes one after another, in this`,
    'order, each as that pass\'s own run: generate its prompt with the Genesis `prompt` operation and the exact',
    `request below, as \`.agents/skills/genesis-${MASTER_PASS.task}/SKILL.md\` says, and follow it in full before the`,
    'next pass starts.',
    '',
    ...passes.map((pass, index) => `${index + 1}. ${pass.title}: \`prompt --task ${pass.task} "${runRequest(pass, run.commit)}"\``),
    '',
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
    'After each pass settles, catch up: each earlier pass of this Master pass whose seen-through commit is behind',
    'HEAD runs again over the changes since that commit, with the same request form and that commit. A pass settles',
    'at the commit its run ended on, its own fixes included, so a catch-up never runs a pass over its own changes,',
    'which its run\'s one review of its diffs checks; the pass just finished runs again only in a later round, over',
    'what the earlier passes\' catch-ups committed. Repeat while a round changes code, at most 3 rounds after each',
    'pass; when the third round still changes code, two passes are undoing each other: stop and ask the person,',
    'naming both passes, the files and the lines. The catch-ups of a round run one after another, never at the same',
    'time: each starts only once the one before it has committed, and lists its ranges with `inspect changes --since',
    '<its seen-through commit>` when it starts, so nothing moves under a catch-up while it reads. A catch-up\'s request is',
    `its pass's run since its seen-through commit, for example \`${runRequest(passes[0], '<its seen-through commit>')}\`.`,
    '',
    ...screenshotGroups(passes).flatMap(groupSentences),
    ...(passes.some(({ screenshots }) => screenshots) ? [
      'No run of this Master pass, catch-up runs included, deletes screenshots of the current commit; the Master pass',
      'deletes every screenshot at its end with `shots prune --all`.',
      '',
    ] : []),
    `Keep the Master ledger at \`${ledger}\`: it is the person's overview of the run. Tell them where it is before the`,
    'first pass starts, and keep it current at every step. Log every step with the Genesis',
    `\`passes log ${MASTER_PASS.task}\` operation, which keeps the run's status beside it, at \`${folder}.json\`.`,
    `Everything the Master pass and its helper agents write and read again stays in \`${folder}\`, and each pass's`,
    'files in that pass\'s own folder: never `/tmp`, `$TMPDIR` or another folder.',
  ].join('\n');
}
