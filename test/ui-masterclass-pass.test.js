import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { generatePrompt, inspectPasses, inspectPromptTasks, recordPassDone } from '../src/index.js';
import { MASTER_PASS, PASSES } from '../src/index/passes.js';
import { testProject } from './helpers.js';

const execFileAsync = promisify(execFile);
const ID = 'ui-masterclass-pass';
const REQUEST = 'UI masterclass pass the whole app.';
// Its run over the whole app is its pass request (with "deeply" before 1.10.63).
const RUN = REQUEST;
const HEADING = 'SELECTED STACK UI MASTERCLASS PASS GUIDANCE';
const requestOf = (prompt) => prompt.split('USER REQUEST\n\n')[1].split('\n\nGENESIS CONTEXT')[0];
// A pass prompt's own Stack guidance: the text under its heading, up to the pass run or report.
const passSection = (prompt, heading) => prompt.split(`\n${heading}\n\n`)[1]
  ?.split(/\n\n(?:PASS RUN|PASS LEDGER|MASTER PASS|PASS REPORT)\n\n/u)[0];
const flat = (text) => text.replace(/\s+/gu, ' ');
// The `MASTER PASS` section's numbered passes: each pass's title and the request of its own run.
const masterList = (prompt) => [...prompt.matchAll(/^\d+\. (.+): `prompt --task (\S+) "(.+)"`$/gmu)]
  .map(([, title, task, request]) => ({ title, task, request }));
const git = (root, args) => execFileAsync('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root });
const commitAll = async (root, message) => {
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '--allow-empty', '-m', message]);
  return (await git(root, ['rev-parse', 'HEAD'])).stdout.trim();
};

// Material 3's own values, which the selected Stack guidance supplies and the portable method never carries.
const MATERIAL_3 = [
  'https://m3.material.io/',
  'the Android Material 3 and material-web component docs where the site only renders in a browser',
  'compact under 600, medium 600–839, expanded 840–1199, large from 1200',
  'navigation bar, rail, drawer',
  '48dp touch targets',
  '4.5:1 for text and 3:1 for UI',
  '`M3-01`',
  "Google's guidance first",
  'a real 500 weight',
  '`inverse-surface`, `inverse-on-surface`, `inverse-primary`',
  'container roles',
  'filled icon',
  '16dp on compact and 24dp from medium',
  'a 4/8 rhythm',
  'the shape scale',
];

test('the UI masterclass pass is a pass of its own: its task, skill, prompt, Material 3 guidance and record', async (t) => {
  const pass = PASSES.find(({ task }) => task === ID);
  assert.ok(pass, 'the passes table has the UI masterclass pass');
  assert.equal(pass.title, 'UI masterclass pass');
  assert.equal(pass.request, REQUEST);
  assert.equal(pass.section, 'UI masterclass pass');
  assert.equal(pass.heading, HEADING);
  const root = await testProject(t, { stack: ['jskit'] });
  const listed = (await inspectPasses({ projectRoot: root })).passes.find(({ id }) => id === ID);
  assert.equal(listed.title, 'UI masterclass pass');
  assert.equal(listed.skill, 'genesis-ui-masterclass-pass');
  assert.equal(listed.stackGuidance, true);
  // Its description says plainly what it costs and that it runs only when asked for by name.
  assert.match(listed.description, /^Rebuilds the whole app's UI and UX to the design system's own standard/u);
  assert.match(listed.description, /rare, long and costly, so it runs only when you ask for it by name\.$/u);
  assert.deepEqual(listed.runs.map(({ id }) => id), ['whole']);
  assert.equal(listed.runs[0].request, RUN);
  assert.equal((await inspectPromptTasks({ projectRoot: root })).tasks.find(({ task }) => task === ID).stackGuidance, true);

  // The bare task is its pass, over the whole app, from its own skill.
  const { prompt } = await generatePrompt({ projectRoot: root, task: ID });
  assert.equal(requestOf(prompt), RUN);
  assert.match(prompt, /Read and follow\s+`\.agents\/skills\/genesis-ui-masterclass-pass\/SKILL\.md`\s+completely/u);
  assert.match(prompt, /With no stated scope it\s+covers\s+the\s+whole\s+app\./u);
  assert.match(prompt, /PASS RUN\n\nThis request is a UI masterclass pass run over the whole app: the project's own source/u);
  assert.match(prompt, /what lies\s+outside\s+this\s+scope/u);
  assert.equal(prompt.split(`\n${HEADING}\n`).length, 2, 'one Stack section of its own');
  assert.doesNotMatch(prompt, /SELECTED STACK UI PASS GUIDANCE/u);
  // Material 3's values come from the selected Stack's guidance, the way the UI pass takes its rules from it.
  const guidance = flat(passSection(prompt, HEADING));
  assert.match(guidance, /^### `jskit`/u);
  for (const value of MATERIAL_3) assert.ok(guidance.includes(value), value);
  assert.ok(guidance.includes('https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3'));
  assert.ok(guidance.includes('`npx jskit check m3`'));
  // It ends with its report: the person, or the host on their behalf, records it once they declare it finished.
  assert.match(prompt, /\nPASS REPORT\n/u);
  assert.doesNotMatch(prompt, /PASS RECORD|passes done/u);
  const deep = await generatePrompt({ projectRoot: root, task: ID, request: RUN });
  assert.match(deep.prompt, /\nPASS LEDGER\n\nWhen the host keeps a plan of its own that the person sees, this run's checklist is that plan, with no second copy; otherwise it is the file `[^`]+\/\.git\/genesis\/passes\/ui-masterclass-pass\.md`\./u);
  // A narrowed request is the task, never the pass.
  const section = await generatePrompt({ projectRoot: root, task: ID, request: 'UI masterclass pass the Orders section' });
  assert.equal(requestOf(section.prompt), 'UI masterclass pass the Orders section');
  assert.doesNotMatch(section.prompt, /PASS RUN|PASS RECORD/u);

  const metadata = await readFile(path.join(root, '.agents/skills/genesis-ui-masterclass-pass/agents/openai.yaml'), 'utf8');
  assert.match(metadata, /default_prompt: "Use \$genesis-ui-masterclass-pass to UI masterclass pass the whole app\."/u);
  // Recorded, it lands beside the passes added since Genesis 1.10.21.
  const recorded = await recordPassDone({ projectRoot: root, passes: [ID], now: new Date('2026-03-01T10:00:00Z') });
  assert.deepEqual(recorded.changedFiles, ['genesis/passes-added.json']);
  assert.equal((await inspectPasses({ projectRoot: root })).passes.find(({ id }) => id === ID).lastRun, '2026-03-01T10:00:00Z');
});

// 24 Dec 2026 (review): Genesis finds a pass's folder through `git rev-parse --git-path`, which in a linked worktree is
// that worktree's own, so `shots`, `break` and `passes log` run in a step's worktree used another ledger and breaks.
test('the UI masterclass pass runs Genesis pass operations only in the main worktree', async () => {
  const skill = flat(await readFile(new URL(`../skills/genesis-${ID}/SKILL.md`, import.meta.url), 'utf8'));
  assert.ok(skill.includes('Genesis pass operations (`shots`, `break`, `passes log`) run only in the main worktree, where the coordinator works: a linked worktree has pass folders of its own, so they would read another ledger, other breaks and other screenshots.'));
});

test('the UI masterclass pass runs only when a person names it: never recommended, never over a base a host chose, and never in a Master pass that names no passes', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  const base = await commitAll(root, 'Where a piece of work started');
  const listing = await inspectPasses({ projectRoot: root });
  const listed = listing.passes.find(({ id }) => id === ID);
  // A host never schedules it: its hint says it runs on request alone.
  assert.deepEqual(listed.recommend, { when: 'on-request', hint: 'only when a person asks for it by name: it is rare, long and costly' });
  // Only the passes that run only when named are recommended on request: this one and the identity pass.
  assert.deepEqual(listing.passes.filter(({ recommend }) => recommend.when === 'on-request').map(({ id }) => id), ['identity-pass', ID]);
  // A host runs a pass over a base after a plan; this pass offers no such run, and refuses its request.
  assert.equal(listed.sinceBase, null);
  for (const request of [
    `UI masterclass pass: the changes since base commit ${base}, judged against the whole app.`,
    `UI masterclass pass deeply: the changes since base commit ${base}, judged against the whole app.`,
  ]) {
    await assert.rejects(generatePrompt({ projectRoot: root, task: ID, request }), (error) => {
      assert.equal(error.code, 'PASS_REQUEST_INVALID');
      assert.equal(error.message, 'The UI masterclass pass runs only when a person asks for it by name, so it has no run over a base a host chooses; ask for it over the whole app, a section or named changes.');
      return true;
    }, request);
  }

  // It has its place in the Master order, before the UI pass, which then checks what it built.
  assert.ok(MASTER_PASS.order.includes(ID));
  assert.equal(MASTER_PASS.order.indexOf(ID), MASTER_PASS.order.indexOf('ui-pass') - 1);
  // A Master pass that names no passes leaves it out, and says so; the listing names it apart, as a pass to name.
  const everyOther = MASTER_PASS.order.filter((id) => !['identity-pass', ID].includes(id));
  assert.deepEqual(listing.master.passes, everyOther);
  assert.deepEqual(listing.master.onlyWhenNamed, ['identity-pass', ID]);
  for (const request of [undefined, 'Master pass the whole app.']) {
    const { prompt } = await generatePrompt({ projectRoot: root, task: 'master-pass', request });
    assert.deepEqual(masterList(prompt).map(({ task }) => task), everyOther, String(request));
    assert.match(prompt, /It leaves out the Visual identity and the UI masterclass pass, which run only when a request names them\./u, String(request));
  }
  // Named, by title, id or without "pass", it runs as its own run in its place in the order.
  const selected = listing.master.runs[0].selectedRequest;
  for (const name of ['UI masterclass pass', 'UI masterclass', 'ui-masterclass-pass', 'ui-masterclass']) {
    const { prompt } = await generatePrompt({ projectRoot: root, task: 'master-pass', request: selected.replace('{passes}', `deslop, ${name}, ui`) });
    assert.deepEqual(masterList(prompt).map(({ task }) => task), [ID, 'ui-pass', 'deslop'], name);
    assert.equal(masterList(prompt)[0].request, RUN, name);
    assert.doesNotMatch(prompt, /It leaves out/u, name);
  }
  const ownDeep = (await generatePrompt({ projectRoot: root, task: ID, request: RUN })).prompt;
  assert.match(ownDeep, /\nPASS LEDGER\n/u);
  assert.doesNotMatch(ownDeep, /PASS RECORD|passes done/u);
  const master = await recordPassDone({ projectRoot: root, passes: ['deslop', ID], master: true, now: new Date('2026-03-01T12:00:00Z') });
  assert.deepEqual(master.recorded, ['master-pass', ID, 'deslop']);
});

test("the UI masterclass pass's skill is the portable method, whole: authority, rubric, BE BRAVE, the experts' tick, one run, shared screens, theming and how it is executed", async (t) => {
  const root = await testProject(t, { stack: [] });
  const skill = await readFile(path.join(root, '.agents/skills/genesis-ui-masterclass-pass/SKILL.md'), 'utf8');
  const text = flat(skill);
  assert.match(skill, /^---\nname: genesis-ui-masterclass-pass\ndescription: .*rare, long and costly.*Use only when asked for a UI masterclass pass by name; never for a UI pass, automatically, after a plan, or in a Master pass that does not name it\.\n---\n/u);
  for (const phrase of [
    // Explicit only, and its own pass.
    'Treat the current UI as a disaster zone. Fix absolutely everything, every screen, including every screen that is generated or assembled from shared parts, whatever content it is showing.',
    'Do it as one run of its own, carried through its every step to completion, with no questions unless absolutely necessary.',
    "This is the UI pass's deep, expensive big brother: a whole-app rebuild of the UI and UX to the design system's own standard.",
    'it runs only when a person asks for a UI masterclass pass by name: never automatically, never after a plan or because implementation finished, and in a Master pass only when its request names it.',
    // The order of authority.
    "1. The design system's official guidelines, with their real values",
    "2. The UI framework's own design-system guidance: how the design system is built in this codebase.",
    "3. The project's own UI rules only where they agree with 1 and 2. Check every project UI rule against the official guidance first; record each conflict and resolve it toward the official guidance.",
    // Without Stack guidance, what it uses instead, as the UI pass does.
    'Without Stack UI masterclass pass guidance',
    'do not invent a design system',
    // The rubric and briefs.
    'Write this down first as a rubric document: the order of authority, the official values, numbered design-system checks',
    'and UX checks (`UX-01`…), what "zero findings" means, and a table of project rules checked against the official guidance.',
    'Write an expert-briefs document: the two expert personas and the output format.',
    // BE BRAVE.
    '### BE BRAVE',
    "Do not treat any screen's current layout, structure, components, order or flow as intended; nobody necessarily wanted it that way.",
    'The goal is an amazing UI and UX, not a tidier copy of what is there.',
    'Whole-layout changes (different structure or components, fewer steps, merging, splitting, moving or removing content) are findings and fixes like any other.',
    'Keep only behaviour, permissions, data and customer/user configuration. Put this rule in the rubric and both briefs.',
    // The experts and the tick.
    'Every screen gets TWO fresh expert agents per round: a design-system expert (the official guidelines first) and a UX expert',
    "(the app's real users: steps, decisions, words, defaults, feedback, errors, empty and first-use states, forgiving actions, keyboard and accessible names, touch, permission levels, consistency with the same job elsewhere)",
    'Experts change no files.',
    'screenshots of every state at 390 / 768 / 1024 / 1280 px in light AND dark',
    'in later rounds every earlier round\'s findings plus a short "what changed" note',
    '<rubric id> · <screenshot> · <exact place> · what is wrong · the concrete fix (file)',
    'FINDINGS: <count>',
    'Nothing is too small.',
    "Problems that belong to a shared part reviewed elsewhere, known framework limitations, agreed deferrals and problems in one item's own configuration go under their own uncounted headings.",
    'Experts must open EVERY screenshot, retry any that fails, and list any they still could not open (a round with unopened screenshots is incomplete).',
    'split large or generated screens across several expert pairs',
    'A screen gets its tick only when BOTH fresh experts find ZERO problems. Fix every finding between rounds, then run a brand-new pair. Repeat until zero.',
    // Visual quality as well as compliance: rule-compliant screens of text on one grey surface passed round after round.
    'The experts judge visual quality as well as compliance. A screen that follows every rule but looks flat, lifeless or text-only is a finding: one neutral surface everywhere, no icons, no colour role carrying hierarchy, identity or state, no focal point, or plainer than a well-made app on the same design system.',
    "The Stack's UI guidance says how its design system carries these",
    'Put this rule in the rubric, as a check of its own, and in both briefs.',
    // One run, in order.
    'create realistic development data everywhere it is needed (through the app\'s own API, clearly marked, removed at the end)',
    '**Shared parts first,** because every screen is built from them',
    'any shared or generated screens (list/register, create, detail, edit)',
    '(loading, empty and error states, form fields, lists and tables, detail layouts, settings frames, dialogs)',
    '**Then every bespoke page,** grouped by section.',
    "(problems in one variant's own configuration are fixed in that variant's own item)",
    '**Closing:** a consistency sweep across the whole app, the decision ledger presented, development data removed.',
    // Shared and generated screens.
    'they must be a masterclass whatever content they draw',
    'Something fine for one variant but broken for another is a finding.',
    'Fix the shared part once, for everyone: no special-case branches for individual variants in shared code',
    "anything genuinely different per variant becomes a declaration in that variant's own configuration, read generically; never a second way of doing a job.",
    "keeping every stream's intended behaviour and removing any duplicate helpers or components the parallel work created",
    // Theming and visual rules.
    'Brand colours and type only through the theme tokens; no font-family, opacity-made colours or `!important` in app CSS.',
    'self-host a font that does (with its licence) and put it first',
    'contrast checked by a test',
    'One icon per meaning across the app (test-enforced)',
    'Lists and tables never scroll sideways: fitted tables that fold low-priority columns, lists on narrow containers.',
    // How it is executed.
    'checks the page has content (retry; never accept a blank shot), and takes full-page shots at 390/768/1024/1280',
    'If there is one browser, captures queue one after another and nothing else uses it meanwhile.',
    "Take each screen's pictures when its review starts, not all up front.",
    'The app may be half-converted between steps but never broken, so the person can say "finish your current step and have a break" at any time and nothing is left hanging.',
    'each in its own git worktree sharing the installed dependencies (never reinstall per worktree; remove the worktree when its work lands)',
    'Never shrink steps to tiny nibbles.',
    'every fix proven by a test that fails without it; never weaken or skip a test.',
    'Browser end-to-end tests that change are listed for one whole run at the very end.',
    'No separate whole-app smoke checks and no whole-suite runs until the end',
    'a failing test found along the way is a defect: explain it and fix it (in the product, or in the test when an approved change made it out of date), even if it predates this work.',
    'after every commit, tell any other active work streams so they can update; when they commit, update before building on their work.',
    "Use the strongest model for every helper, the experts included; don't limit quota.",
    'ask no questions unless absolutely necessary: take the recommended option, record every choice with its time and reason in a decision ledger kept with the checklist, and present the ledger at the end.',
    'Flag anything that changes behaviour (for example a new notification) clearly in the ledger.',
    "keep the checklist's progress notes current (done, running, each commit, each decision), so the work can continue after any interruption.",
    "put these working rules in long-term memory, where the host keeps one, and in the project's agent instructions file",
    // Fix at the owner, and the record.
    '**Fix at the owner.**',
    'Never amend or rewrite selected commits.',
    '`.agents/skills/genesis-project/references/sanity-checks.md`',
  ]) {
    assert.ok(text.includes(phrase), phrase);
  }
  for (const scope of [/\*\*The whole app \(default\)\.\*\*/u, /\*\*A section\.\*\*/u, /\*\*The changes\.\*\*/u]) assert.match(skill, scope);
  assert.match(skill, /contains `GENESIS CONTEXT` whose task is\s+`ui-masterclass-pass`/u);
  assert.match(skill, /prompt --task ui-masterclass-pass/u);
  assert.match(skill, /\*\*Fix at the owner\.\*\*[^*]*?under\s+"Outside\s+this\s+scope"/u);
  assert.doesNotMatch(skill, /follow-up finding|findings left unchanged|left unfixed|finding with a recommendation/u);
  // The method is portable: Material 3's values and any technology's names belong to the Stack guidance.
  assert.doesNotMatch(skill, /jskit|vuetify|vibe64|m3\.material\.io|M3-01|48dp|4\.5:1|600–839|inverse-surface/iu);
  // A Stack without UI masterclass guidance gets the portable method alone.
  const bare = await generatePrompt({ projectRoot: root, task: ID });
  assert.doesNotMatch(bare.prompt, new RegExp(HEADING, 'u'));
  assert.match(bare.prompt, /PASS REPORT/u);
});

// 24 Dec 2026 (review): the skill's four-width expert shots never said the shared screenshot flow still applies, so a
// run following only its skill skipped `shots handover`, the gate that checks a Master pass's ledger.
test('the UI masterclass pass keeps its expert shots in its own folder and hands over through the shared screenshots', async () => {
  const skill = flat(await readFile(new URL(`../skills/genesis-${ID}/SKILL.md`, import.meta.url), 'utf8'));
  assert.ok(skill.includes('The expert shots at four widths stay in this pass\'s own folder, as the SCREENSHOTS section allows; the shared screenshots, at the widths and themes that section names, are taken, viewed and handed over with `shots handover` as it says.'));
});

test('a Vue application on Vuetify gets the same Material 3 values, and a JSKIT application the jskit guidance', async (t) => {
  const vue = await testProject(t, { stack: ['vue'] });
  const guidance = flat(passSection((await generatePrompt({ projectRoot: vue, task: ID })).prompt, HEADING));
  assert.match(guidance, /^### `vue`/u);
  assert.ok(guidance.includes("In a JSKIT application the `jskit` component's UI masterclass pass guidance governs."));
  for (const value of MATERIAL_3) assert.ok(guidance.includes(value), value);
  assert.ok(guidance.includes('With another component library, keep that library and its design system'));
  assert.equal((await inspectPasses({ projectRoot: await testProject(t, { stack: ['nodejs'] }) })).passes.find(({ id }) => id === ID).stackGuidance, false);
});
