/**
 * The passes: operations a person asks for by name over a scope of the project, never run because a turn finished.
 * Each is a prompt task (`task`) with a workflow skill (`genesis-<task>`) and a Stack section (`section`), whose prose
 * the selected components add to the task's prompt under `heading`. `request` is the pass request, which names the
 * whole app: a pass covers the whole app, reading every file of it, and that request is its run there (runRequest);
 * only a prompt that carries one of its runs' requests is the pass, which the person or the host records once they
 * declare it finished. The task's request when none is given is that run's (prompt.js), except for Deslop
 * and the UI pass, whose bare task stays the agent's own changes, and the review, which keeps its own.
 * A host lists the passes with inspectPasses() and decides itself when to offer one: `recommend` is a hint
 * (`when`: `after-change`, `periodic` or `on-request`), never a schedule. A host may also run a pass over the
 * changes since a base commit it chooses, such as where a piece of work started (baseRequest); those runs are never
 * the pass's own, so they are never recorded and never move the pass's last completed run.
 * `selfContained` marks a pass whose prompt runs without its skill: it was a task before it was a pass, so it still
 * runs as that task, and over a base, where the Genesis that serves the project lacks the pass. Where that Genesis has
 * the skill, the prompt sends the agent to it, for the lens its pass ledger adds.
 * `onlyWhenNamed` marks a pass that runs only when a person asks for it by name: its recommendation is `on-request`,
 * never a schedule; it has no run over a base, which a host runs after a plan; and a Master pass that names no passes
 * leaves it out. The identity pass is one: it decides the app's look once, and run again by every whole-app Master pass
 * it would rethink the seed colour, logo and artwork; a look that keeps shifting is worse than one that is merely good.
 * `screenshots` marks a pass that proves its work with screenshots of the running app: its prompt carries the shared
 * screenshot rules, and a Master pass runs neighbouring ones back to back.
 */
export const PASSES = Object.freeze([
  {
    task: 'deslop',
    title: 'Deslop',
    description: 'Simplifies the app\'s code without changing what it does: no repeated helpers, unclear code or code that ignores the project\'s patterns.',
    recommend: { when: 'after-change', hint: 'after each saved change' },
    request: 'Deslop the whole app.',
    section: 'Deslop',
    field: 'deslop',
    heading: 'SELECTED STACK CLEANUP GUIDANCE',
  },
  {
    task: 'ui-pass',
    screenshots: true,
    title: 'UI pass',
    description: 'Makes screens follow the design rules of the project\'s technology exactly, without changing what they do.',
    recommend: { when: 'after-change', hint: 'after a change to the screens' },
    request: 'UI pass the whole app.',
    section: 'UI pass',
    field: 'uiPass',
    heading: 'SELECTED STACK UI PASS GUIDANCE',
  },
  {
    task: 'identity-pass',
    screenshots: true,
    title: 'Visual identity',
    description: 'Gives the app a look of its own: one seed colour, artwork drawn for its content, a logo, empty states, a loading screen and a sign-in page.',
    recommend: {
      when: 'on-request',
      hint: 'only when a person asks for it by name: once a first working version exists, and again only for a rebrand or a big new area, named as its scope',
    },
    request: 'Give the whole app its visual identity.',
    section: 'Identity pass',
    field: 'identityPass',
    heading: 'SELECTED STACK IDENTITY PASS GUIDANCE',
    onlyWhenNamed: true,
  },
  {
    task: 'quality-pass',
    screenshots: true,
    title: 'Quality pass',
    description: 'Makes the app hold up in use: loading, empty and error states, edge cases, refusals the person understands and accessibility, checked by using it.',
    recommend: { when: 'periodic', hint: 'after a stretch of changes, about every few weeks of active work' },
    request: 'Quality pass the whole app.',
    section: 'Quality pass',
    field: 'qualityPass',
    heading: 'SELECTED STACK QUALITY PASS GUIDANCE',
  },
  {
    task: 'data-pass',
    title: 'Data pass',
    description: 'Makes data hold up at real sizes: queries that grow with the rows read, enforced constraints, safe migrations and indexes for real filters, tested at realistic sizes.',
    recommend: { when: 'periodic', hint: 'after a stretch of changes, about every few weeks of active work' },
    request: 'Data pass the whole app.',
    section: 'Data pass',
    field: 'dataPass',
    heading: 'SELECTED STACK DATA PASS GUIDANCE',
  },
  {
    task: 'security-pass',
    title: 'Security pass',
    description: 'Makes the app refuse what it should: permission checked on every action, guarded sign-in, inputs checked at the boundary, no exposed secrets and safe production settings, each fix proved by trying the attack.',
    recommend: { when: 'periodic', hint: 'after a stretch of changes, about every few weeks of active work, and before a first release' },
    request: 'Security pass the whole app.',
    section: 'Security pass',
    field: 'securityPass',
    heading: 'SELECTED STACK SECURITY PASS GUIDANCE',
  },
  {
    task: 'ux-pass',
    screenshots: true,
    title: 'User experience pass',
    description: 'Makes the main things people do short and clear: fewer steps and decisions, easy to find, plain words, good defaults and mistakes easy to undo, each task walked before and after.',
    recommend: { when: 'periodic', hint: 'after a stretch of changes, about every few weeks of active work, and before new people start using the app' },
    request: 'User experience pass the whole app.',
    section: 'User experience pass',
    field: 'uxPass',
    heading: 'SELECTED STACK UX PASS GUIDANCE',
  },
  {
    task: 'speed-pass',
    title: 'Speed pass',
    description: 'Makes the app fast: screens that load only what they need, and requests, jobs and startup that do each piece of work once, each wait measured before and after with nothing weakened. The Test pass owns the tests\' speed.',
    recommend: { when: 'periodic', hint: 'after a stretch of changes, about every few weeks of active work, and whenever pages, saves or startup feel slow' },
    request: 'Speed pass the whole app.',
    section: 'Speed pass',
    field: 'speedPass',
    heading: 'SELECTED STACK SPEED PASS GUIDANCE',
  },
  {
    task: 'review',
    title: 'Review',
    description: 'Checks the work against what the app should do: a test that would fail without each changed behavior, no test weakened by the change (the suite itself is the Test pass\'s), and gaps between intent, code and explanation, fixing each defect after its failing test.',
    recommend: { when: 'after-change', hint: 'after each saved change' },
    request: 'Review the whole app.',
    section: 'Review',
    field: 'review',
    heading: 'SELECTED STACK REVIEW GUIDANCE',
    selfContained: true,
  },
  {
    task: 'test-pass',
    title: 'Test pass',
    description: 'Makes the test suite prove what the app does, quickly: a test that fails without each behavior, every file owning its data and reaching no outside service, preparation once per run and files in parallel, every failure named by the run, and guidance that says exactly how the suite runs.',
    recommend: { when: 'periodic', hint: 'after a stretch of changes, about every few weeks of active work, and whenever tests are slow, flaky or hard to trust' },
    request: 'Test pass the whole app.',
    section: 'Test pass',
    field: 'testPass',
    heading: 'SELECTED STACK TEST PASS GUIDANCE',
  },
  {
    task: 'ui-masterclass-pass',
    screenshots: true,
    title: 'UI masterclass pass',
    description: 'Rebuilds the whole app\'s UI and UX to the design system\'s own standard, screen by screen, shared and generated screens first, until two fresh experts find nothing on each: rare, long and costly, so it runs only when you ask for it by name.',
    recommend: { when: 'on-request', hint: 'only when a person asks for it by name: it is rare, long and costly' },
    request: 'UI masterclass pass the whole app.',
    section: 'UI masterclass pass',
    field: 'uiMasterclassPass',
    heading: 'SELECTED STACK UI MASTERCLASS PASS GUIDANCE',
    onlyWhenNamed: true,
  },
].map((pass) => Object.freeze({ ...pass, recommend: Object.freeze(pass.recommend) })));

/**
 * The Master pass: the passes run one after another, each as its own run, committed with lint and the
 * tests covering its changes passing in one run before the next starts, and one whole-suite run at its end, only with
 * the person's OK. It runs every pass the project offers, or the ones a request names, always in `order`, whatever
 * order they were named in: the review first, so every later pass starts from tested work, then the Test pass, so every
 * later pass's own checks and the final whole run use a correct, fast suite, then security, so later passes build on the
 * access it fixes, the speed pass before the quality pass, so the quality pass checks the states speed's changes create
 * and the passes that take screenshots sit together, and Deslop last, so it cleans up after what the others changed.
 * Every pass has a place in `order`; a
 * pass added later takes one there. A pass that runs only when named keeps its place, and a Master pass runs it there
 * only when its request names it: the identity pass after the user experience pass, and the UI masterclass pass just
 * before the UI pass, which then checks what it built.
 */
export const MASTER_PASS = Object.freeze({
  task: 'master-pass',
  title: 'Master pass',
  description: 'Runs every pass, one after another, but those that run only when named, or the passes you choose, committing each, and asks you before one whole test suite run at the end.',
  request: 'Master pass the whole app.',
  order: Object.freeze([
    'review', 'test-pass', 'security-pass', 'data-pass', 'speed-pass', 'quality-pass', 'ux-pass', 'identity-pass',
    'ui-masterclass-pass', 'ui-pass', 'deslop',
  ]),
});

/**
 * The request of a pass's run, which reads every file of its scope: its pass request, over the whole app, or the
 * changes since a commit, judged against the whole app. Any commit in HEAD's history gives that run; only a run since
 * the pass's own last completed run, or a Master pass's since its own, is recorded once declared finished.
 * @param {{ title: string, request: string }} pass
 * @param {string | null} [commit] the commit the run starts from, for a run since it
 */
export function runRequest(pass, commit = null) {
  return commit ? `${pass.title}: the changes since commit ${commit}, judged against the whole app.` : pass.request;
}

/**
 * The same run's request as Genesis wrote it before 1.10.63, with "deeply", which runs already started carry and is
 * still read as that run.
 * @param {{ title: string, request: string }} pass
 * @param {string | null} [commit]
 */
export function earlierRunRequest(pass, commit = null) {
  return commit
    ? `${pass.title} deeply: the changes since commit ${commit}, judged against the whole app.`
    : pass.request.replace(/\.$/u, ' deeply.');
}

/**
 * The request of a lighter run over the changes since a base commit a host chooses, judged against the whole app,
 * which works from the diff without a checklist; `{base}` stands for the commit. These runs are never recorded. A
 * host's run that reads every changed range is the pass's run since that commit (runRequest).
 * @param {{ title: string }} pass
 */
export function baseRequest(pass) {
  return `${pass.title}: the changes since base commit {base}, judged against the whole app.`;
}
