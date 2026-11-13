/**
 * The passes: operations a person asks for by name over a scope of the project, never run because a turn finished.
 * Each is a prompt task (`task`) with a workflow skill (`genesis-<task>`) and a Stack section (`section`), whose prose
 * the selected components add to the task's prompt under `heading`. `request` is the pass's own request, which names
 * the whole app: a pass covers the whole app, and Genesis records a pass only when its prompt carries this request.
 * The task's request when none is given is the task's own (prompt.js), which for Deslop and the UI pass stays the
 * agent's own changes.
 * A host lists the passes with inspectPasses() and decides itself when to offer one: `recommend` is a hint
 * (`when`: `after-change`, `first-version` or `periodic`), never a schedule.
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
    title: 'Visual identity',
    description: 'Gives the app a look of its own: one seed colour, artwork drawn for its content, a logo, empty states, a loading screen and a sign-in page.',
    recommend: { when: 'first-version', hint: 'once a first working version exists' },
    request: 'Give the whole app its visual identity.',
    section: 'Identity pass',
    field: 'identityPass',
    heading: 'SELECTED STACK IDENTITY PASS GUIDANCE',
  },
  {
    task: 'quality-pass',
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
    description: 'Makes the app and its tests fast: tests prepared once and run in parallel, screens that load only what they need, and requests that do each piece of work once, each wait measured before and after with nothing weakened.',
    recommend: { when: 'periodic', hint: 'after a stretch of changes, about every few weeks of active work, and whenever tests, pages or saves feel slow' },
    request: 'Speed pass the whole app.',
    section: 'Speed pass',
    field: 'speedPass',
    heading: 'SELECTED STACK SPEED PASS GUIDANCE',
  },
].map((pass) => Object.freeze({ ...pass, recommend: Object.freeze(pass.recommend) })));
