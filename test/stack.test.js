import assert from 'node:assert/strict';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { addStackPieces, readStack } from '../src/index/stack.js';
import { addStack, check, inspectPasses, inspectPromptTasks, inspectStackSection, listStackPieces, listTemplates } from '../src/index.js';
import { listStackCatalogPieces, readStackCatalog } from '../src/index/stack-catalog.js';
import { PASSES } from '../src/index/passes.js';
import { changedFixedBindings, missingStackResources } from '../src/index/stack-preflight.js';
import { parseStackResourceLines } from '../src/index/stack-piece.js';
import { parsePackageDiscovery } from '../src/index/stack-package-discovery.js';
import { testProject } from './helpers.js';

const VUE_GUIDANCE = `- Read the authoritative Vue documentation index at \`https://vuejs.org/\` and
  match the installed Vue major version. For Vue 3, read only the Guide pages
  needed by the change from \`https://vuejs.org/guide/\` and the exact API entries
  needed from \`https://vuejs.org/api/\`. For Vue 2 or migration work, follow the
  official version or migration link from the documentation index. Preserve the
  project's established Options API or Composition API style and do not turn a
  focused change into a framework migration or broad ecosystem survey.

- For application integrations, render the selected configuration and safe
  status supplied by the app backend; \`integrations.json\` is not a browser secret
  store. Never bundle provider API keys, client secrets or refresh tokens in
  Vue or public build-time environment values. Provider-designated public tokens
  may be exposed only for their documented purpose.
- Keep administrator setup and per-user connection flows distinct. Use native
  app routes for consent, checkout and customer portals; the backend authorizes
  the subject and verifies webhooks. A successful browser redirect is not proof
  of payment. Preserve drafts, focus, pending/error states and selected accounts
  across responsive changes; use the project's established resource composables.
- Start the Vite development server on the supplied address with
  \`--host <host> --port <port> --strictPort\`. Behind a proxy that rewrites Host
  to loopback, keep Vite's default \`allowedHosts\` and HMR client settings; the
  HMR client connects through the page's own origin. Do not set
  \`allowedHosts: true\` or hard-code \`server.hmr.host\`, \`clientPort\` or \`origin\`
  unless that proxy requires it.
- Sanity checks with Vue. Apply the checks in
  \`.agents/skills/genesis-project/references/sanity-checks.md\` with Vue's and
  Vite's own tools:
  - Vitest runs test files in parallel (\`fileParallelism\` defaults to \`true\`).
    Never set \`fileParallelism: false\` to hide a collision between files.
  - Change a screen's props, slots, route and loaded data and see what it
    shows follow. In development, Vue warns about recursive updates; a
    production build has no such check, so repeat the changes there and look
    for a frozen tab or blank region. Count the DOM nodes a long list renders
    with realistic data.
  - A picker, lookup or autocomplete over stored records sends the typed search
    to the server and shows what it returns, never a loaded list filtered in a
    \`computed\`. Vuetify's \`v-autocomplete\` filters only the items it holds:
    give it \`no-filter\` and load its items on \`update:search\`.

### Reactive state hydration

- Cached query/resource data and route state may already exist when a component is created. Never rely on a default lazy \`watch()\` to initialize writable UI state.
- Prefer a computed source of truth. When local writable state is necessary, initialize it synchronously and use \`{ immediate: true }\` for watchers that hydrate or validate from resource data, query results, props, or \`route.query\`.
- Keep genuinely change-only watchers non-immediate.
- Persist user-selected filters and screen context in the URL when they must survive navigation.
- Test stateful screens by navigating away and back with a warm query cache, including browser back/forward navigation.`;

test('stack add stores dependency closure and materializes project operation contracts', async (t) => {
  const stackPackages = ['genesis-stack'];
  const root = await testProject(t, { stack: ['nodejs'], stackPackages });
  const result = await addStackPieces({ pieces: ['jskit-mysql'], projectRoot: root, stackPackages });
  assert.deepEqual(result.components, ['nodejs', 'jskit', 'mysql', 'jskit-mysql']);
  const source = await readFile(path.join(root, 'genesis/stack.md'), 'utf8');
  assert.match(source, /## Stack packages\n- `genesis-stack`/u);
  assert.match(source, /## Components\n- `nodejs`\n- `jskit`\n- `mysql`\n- `jskit-mysql`/u);
  assert.match(source, /## Resources\n\n```json genesis-resource[\s\S]*"database": "DB_NAME"/u);
  assert.match(source, /"browserTestDatabase": "BROWSER_TEST_DB_NAME"/u);
  assert.match(source, /"testDatabase": "TEST_DB_NAME"/u);
  assert.match(source, /## Environment defaults\n\n- Default `DB_CLIENT`: `mysql2`/u);
  assert.match(source, /## Environment files\n\n- Dotenv `.env`/u);
  assert.match(source, /## Verification\n\n- Verify `jskit check`: `npm` `run` `jskit:check`\n- Verify `lint`: `npm` `run` `lint`\n[\s\S]*- Verify `browser tests on the production build`: `npm` `run` `test:e2e`/u);
  assert.match(source, /## Workspace setup\n\n- Prepare `Install dependencies`/u);
  assert.match(source, /## Outputs\n\n### Target `app`: Run app/u);
  assert.match(source, /## Deployment\n\n- Runtimes: `nodejs`/u);
  assert.match(result.prompt, /# Prepare the selected Stack/u);
  assert.match(result.prompt, /future catalog releases must not silently change it/u);
  assert.match(result.prompt, /## Project contracts to satisfy/u);
  assert.match(result.prompt, /For a new project, implement the source and commands/u);
  assert.match(result.prompt, /~~~markdown\n```json genesis-resource[\s\S]*```\n~~~/u);
  assert.doesNotMatch(result.prompt, /```markdown\n```json genesis-resource/u);
});

test('a recorded Stack package is sufficient for standalone catalog discovery', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  const pieces = await listStackPieces({ projectRoot: root });

  assert.equal(pieces.length, 39);
  assert.equal(pieces.some(({ id }) => id === 'cpp'), true);
  assert.equal(pieces.some(({ id }) => id === 'jskit'), true);
  assert.equal(pieces.some(({ id }) => id === 'java'), true);
  assert.equal(pieces.some(({ id }) => id === 'laravel'), true);
});

// genesis-stack 1.0.0 as a project installs it: an older catalogue, one Node.js piece and one template.
async function installOlderGenesisStack(root) {
  const older = path.join(root, 'node_modules/genesis-stack');
  await rm(older, { recursive: true, force: true });
  await mkdir(path.join(older, 'stacks/pieces'), { recursive: true });
  await writeFile(path.join(older, 'package.json'), JSON.stringify({
    name: 'genesis-stack',
    version: '1.0.0',
    genesis: { templates: { namespace: 'official', path: 'genesis.templates.json' }, stackPieces: 'stacks/pieces' },
  }));
  await writeFile(path.join(older, 'stacks/pieces/nodejs.md'), [
    '# Stack piece: nodejs', '', '## Description', '', 'An older Node.js piece.', '', '## Requires', '', '- Nothing.', '',
  ].join('\n'));
  const official = JSON.parse(await readFile(path.resolve('packages/genesis-stack/genesis.templates.json'), 'utf8'));
  await writeFile(path.join(older, 'genesis.templates.json'), JSON.stringify({ ...official, templates: official.templates.slice(0, 1) }));
}

test('a project that installs an older genesis-stack lists, selects and templates from the running Genesis catalogue', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  await installOlderGenesisStack(root);
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'app', devDependencies: { 'genesis-stack': '1.0.0' } }));
  const official = JSON.parse(await readFile(path.resolve('packages/genesis-stack/genesis.templates.json'), 'utf8'));

  const pieces = await listStackPieces({ projectRoot: root });
  assert.equal(pieces.find(({ id }) => id === 'nodejs').description, 'Node.js package, command, module, dependency, and test conventions.');
  assert.equal(pieces.some(({ id }) => id === 'laravel'), true, 'a piece the older catalogue lacks');
  await addStack({ projectRoot: root, pieces: ['laravel'] });
  assert.deepEqual((await readStack(root)).components.map(({ id }) => id).sort(), ['laravel', 'nodejs', 'php']);
  const { templates } = await listTemplates({ projectRoot: root });
  assert.deepEqual(templates.map(({ id }) => id), official.templates.map(({ id }) => `official:${id}`));
});

test("Genesis's own source repository, and genesis-stack's, read the genesis-stack they install", async (t) => {
  for (const name of ['genesis-compiler', 'genesis-stack']) {
    const root = await testProject(t, { stack: [], syncSkills: false });
    await installOlderGenesisStack(root);
    await writeFile(path.join(root, 'package.json'), JSON.stringify({ name, version: '0.0.0-source' }));
    const pieces = await listStackPieces({ projectRoot: root });
    assert.deepEqual(pieces.map(({ id, description }) => [id, description]), [['nodejs', 'An older Node.js piece.']], name);
    assert.equal((await listTemplates({ projectRoot: root })).templates.length, 1, name);
  }
});

test('a catalogue piece edited after a read is read with its new text', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'], stackPackages: ['editable-stack'] });
  const location = path.join(root, 'node_modules/editable-stack/stacks/pieces/nodejs.md');
  const description = async () => (await listStackPieces({ projectRoot: root }))
    .find(({ id }) => id === 'nodejs').description;

  const before = await description();
  await writeFile(location, (await readFile(location, 'utf8')).replace(before, 'An edited Node.js description.'));

  assert.equal(before, 'Node.js package, command, module, dependency, and test conventions.');
  assert.equal(await description(), 'An edited Node.js description.');
  assert.equal((await readStack(root)).components.find(({ id }) => id === 'nodejs').description, 'An edited Node.js description.');
});

test('an initialized Stack may intentionally select no technology', async (t) => {
  const root = await testProject(t, { stack: [], stackPackages: [] });
  const stack = await readStack(root);
  assert.deepEqual(stack.components, []);
  assert.deepEqual(stack.stackPackages, []);
  assert.deepEqual(stack.verificationCommands, []);
  assert.equal(stack.guidance, '');
  assert.equal(stack.adoption, '');
  assert.equal(stack.postChange, '');
  // Every pass's guidance, including any pass added later.
  for (const { field } of PASSES) assert.equal(stack[field], '', field);
  assert.deepEqual(await listStackCatalogPieces({ projectRoot: root }), []);
});

test('Vue catalog guidance links its version-appropriate authoritative documentation', async (t) => {
  const root = await testProject(t, { stack: ['vue'] });
  const stack = await readStack(root);

  assert.deepEqual(stack.components.map(({ id }) => id), ['nodejs', 'vue']);
  const vue = stack.components.find(({ id }) => id === 'vue');
  assert.deepEqual(vue.requires, ['nodejs']);
  assert.equal(vue.skill, null);
  assert.match(vue.description, /https:\/\/vuejs\.org\//u);
  assert.equal(vue.guidance, VUE_GUIDANCE);
  const nodejs = stack.components.find(({ id }) => id === 'nodejs');
  assert.equal(stack.guidance, `### \`nodejs\`\n\n${nodejs.guidance}\n\n### \`vue\`\n\n${VUE_GUIDANCE}`);
  assert.equal(nodejs.uiPass, '');
  assert.match(vue.uiPass, /`jskit` component's UI pass guidance governs/u);
  assert.match(vue.uiPass, /\/guide\/framework\/material-3/u);
  assert.match(vue.uiPass, /JSKIT's shell, navigation and `jskit check` apply\s+only to JSKIT applications/u);
  assert.equal(stack.uiPass, `### \`vue\`\n\n${vue.uiPass}`);
  // The UI masterclass pass takes its Material 3 standard from the same piece, deferring to jskit in a JSKIT app.
  assert.equal(nodejs.uiMasterclassPass, '');
  assert.match(vue.uiMasterclassPass, /`jskit` component's UI masterclass pass guidance\s+governs/u);
  assert.match(vue.uiMasterclassPass, /https:\/\/m3\.material\.io\//u);
  assert.equal(stack.uiMasterclassPass, `### \`vue\`\n\n${vue.uiMasterclassPass}`);
  const listed = (await listStackCatalogPieces({
    projectRoot: root,
    stackPackages: stack.stackPackages,
  })).find(({ id }) => id === 'vue');
  assert.match(listed.description, /https:\/\/vuejs\.org\//u);
  assert.equal(listed.guidance, VUE_GUIDANCE);
  assert.equal(listed.skill, null);
  await assert.rejects(access(path.join(root, '.agents/skills/vue/SKILL.md')));
});

test('JSKIT is an ordinary framework piece that links its authoritative documentation', async (t) => {
  const root = await testProject(t, { stack: ['jskit'] });
  const stack = await readStack(root);
  const jskit = stack.components.find(({ id }) => id === 'jskit');

  assert.equal(jskit.skill, null);
  assert.match(jskit.description, /https:\/\/mobily-enterprises\.github\.io\/jskit-ai\//u);
  assert.match(jskit.guidance, /\/jskit-ai\/guide\//u);
  assert.match(jskit.guidance, /\/jskit-ai\/patterns\//u);
  assert.match(jskit.guidance, /\/guide\/framework\/material-3/u);
  assert.match(jskit.guidance, /non-layout-shifting action\s+feedback\/snackbar path/u);
  assert.match(jskit.guidance, /geometry-preserving Material skeletons/u);
  assert.match(jskit.guidance, /A control's own loading\s+state is the right signal and stays/u);
  assert.match(jskit.guidance, /avoid ad-hoc spinners: a\s+circular indicator on a button/u);
  assert.match(jskit.guidance, /`v-pending` on other buttons, rather than `disabled`/u);
  assert.doesNotMatch(jskit.guidance, /for all user-visible loading|stable disabled\/pending labels/u);
  assert.match(jskit.adoption, /\/guide\/app-setup\/existing-application-migration/u);
  assert.match(jskit.adoption, /Never infer `db:prepare`/u);
  assert.match(jskit.adoption, /identity exchange for a host's\s+browser preview/u);
  assert.match(jskit.adoption, /host-saved identity name\/value is not a\s+substitute/u);
  assert.match(stack.adoption, /package scripts with JSKIT's current Workspace setup/u);
  assert.match(jskit.deslop, /\/guide\/framework\/material-3/u);
  assert.match(jskit.deslop, /execute its audit/u);
  assert.match(jskit.deslop, /generic in-content spinners with Material skeletons/u);
  assert.match(jskit.deslop, /Find spinners by what renders\s+\(`v-progress-circular`, a button's `loading`\), not by `loading` props/u);
  assert.match(jskit.deslop, /transient command-error alerts that shift page content/u);
  assert.match(jskit.uiPass, /\/guide\/framework\/material-3/u);
  assert.match(jskit.uiPass, /\/guide\/framework\/ui-pass/u);
  assert.match(jskit.uiPass, /Navigation and Up are must-fix at every scope: plain/u);
  assert.match(jskit.uiPass, /`npx jskit check m3`/u);
  assert.match(stack.uiPass, /### `jskit`/u);
  assert.match(jskit.uiMasterclassPass, /https:\/\/m3\.material\.io\//u);
  assert.match(jskit.uiMasterclassPass, /\/guide\/framework\/material-3/u);
  assert.match(jskit.uiMasterclassPass, /`npx jskit check m3`/u);
  assert.match(stack.uiMasterclassPass, /### `jskit`/u);
  assert.match(jskit.identityPass, /\/guide\/framework\/visual-identity/u);
  assert.match(jskit.identityPass, /`src\/theme\/palettes\.js`/u);
  assert.match(jskit.qualityPass, /\/guide\/framework\/quality-pass/u);
  assert.match(jskit.qualityPass, /`serverMessage\(\)`/u);
  assert.match(jskit.dataPass, /\/guide\/framework\/data-pass/u);
  assert.match(jskit.dataPass, /`expectFlatQueries\(\)`/u);
  assert.match(stack.dataPass, /### `jskit`/u);
  assert.match(jskit.securityPass, /\/guide\/framework\/security-pass/u);
  assert.match(jskit.securityPass, /`expectScoped\(\)`/u);
  assert.match(stack.securityPass, /### `jskit`/u);
  assert.match(jskit.uxPass, /\/guide\/framework\/ux-pass/u);
  assert.match(jskit.uxPass, /`ShellPrimaryAction`/u);
  assert.match(stack.uxPass, /### `jskit`/u);
  assert.match(jskit.speedPass, /\/guide\/framework\/speed-pass/u);
  assert.doesNotMatch(jskit.speedPass, /`jskit test`|`V64_TEST_CONCURRENCY`/u, 'test speed is the Test pass\'s');
  assert.match(stack.speedPass, /### `jskit`/u);
  assert.match(jskit.testPass, /\/guide\/framework\/test-pass/u);
  assert.match(jskit.testPass, /`jskit test --databases`[\s\S]*`V64_TEST_CONCURRENCY`[\s\S]*`jskit migration-history`/u);
  assert.match(jskit.testPass, /`npx jskit check`/u);
  assert.match(stack.testPass, /### `jskit`/u);
  assert.match(stack.guidance, /Material 3 through JSKIT patterns/u);
  assert.match(stack.deslop, /stable in-page\s+resource-load errors/u);
  assert.deepEqual(stack.cityExclusions, [
    '**/test/**',
    '**/tests/**',
    '**/__tests__/**',
    '**/*.test.*',
    '**/*.spec.*',
  ]);
  assert.deepEqual(stack.cityRegions, [{
    id: 'packages',
    title: 'Packages',
    fallback: false,
    pathPrefix: 'packages',
    component: 'jskit',
  }, {
    id: 'source',
    title: 'Source',
    fallback: false,
    pathPrefix: 'src',
    component: 'jskit',
  }, {
    id: 'everything-else',
    title: 'Everything else',
    fallback: true,
    pathPrefix: null,
    component: 'jskit',
  }]);
  await assert.rejects(access(path.join(root, '.agents/skills/jskit/SKILL.md')));
});

test('a project City exclusions section adds its Ignore globs to the component exclusions', async (t) => {
  const exclusions = ['- Ignore `examples/**`', '- Ignore `**/test/**`'];
  const root = await testProject(t, {
    stack: ['jskit'],
    sections: [{ name: 'City exclusions', lines: exclusions }],
  });
  const stack = await readStack(root);
  assert.deepEqual(stack.cityExclusions, [
    '**/test/**',
    '**/tests/**',
    '**/__tests__/**',
    '**/*.test.*',
    '**/*.spec.*',
    'examples/**',
  ]);
  assert.match(
    await readFile(path.join(root, 'genesis/stack.md'), 'utf8'),
    /## City exclusions\n\n- Ignore `examples\/\*\*`\n- Ignore `\*\*\/test\/\*\*`\n/u,
  );
  const withoutSection = await testProject(t, { stack: ['jskit'] });
  assert.notEqual(stack.identityHash, (await readStack(withoutSection)).identityHash);
  const nothing = await testProject(t, {
    stack: ['jskit'],
    sections: [{ name: 'City exclusions', lines: ['- Nothing.'] }],
  });
  assert.equal((await readStack(nothing)).cityExclusions.includes('examples/**'), false);
});

test('a project City exclusions section rejects anything but distinct canonical Ignore globs', async (t) => {
  const unsafe = '## City exclusions ignore patterns must be canonical project-relative globs using only * and ** wildcards.';
  const distinct = '## City exclusions needs distinct Ignore entries or `- Nothing.`.';
  for (const [lines, message] of [
    [[], distinct],
    [['- Ignore `../examples/**`'], unsafe],
    [['- Ignore `examples/[ab]/**`'], unsafe],
    [['- Ignore `examples/**`', '- Ignore `examples/**`'], distinct],
    [['- Match `examples` as `Examples`: `examples/**`'], '## City exclusions entries must each be one Ignore with a glob.'],
  ]) {
    const root = await testProject(t, {
      stack: ['nodejs'],
      materializeContracts: false,
      syncSkills: false,
      sections: [{ name: 'City exclusions', lines }],
    });
    await assert.rejects(
      readStack(root),
      { code: 'STACK_INVALID', message },
      JSON.stringify(lines),
    );
  }
});

test('an external Stack package exposes concrete host recipes without framework inference', async (t) => {
  const root = await testProject(t, { stack: ['jskit'] });
  const pieces = await listStackCatalogPieces({
    projectRoot: root,
    stackPackages: ['genesis-stack'],
  });
  assert.deepEqual(pieces.find(({ id }) => id === 'jskit-mysql').environmentDefaults, [{
    name: 'DB_CLIENT',
    value: 'mysql2',
  }]);
  assert.deepEqual(pieces.find(({ id }) => id === 'jskit-postgresql').environmentDefaults, [{
    name: 'DB_CLIENT',
    value: 'pg',
  }]);
  assert.deepEqual(
    pieces.find(({ id }) => id === 'jskit').extensions,
    ['Workspace setup', 'UI discovery', 'Architecture inspection', 'Outputs', 'Resource estimates', 'Deployment'],
  );
  assert.deepEqual(pieces.find(({ id }) => id === 'nodejs').extensions, ['Connected development']);
  for (const [id, type] of Object.entries({
    php: 'composer',
    python: 'pip',
    ruby: 'bundler',
    go: 'gomod',
    rust: 'cargo',
    java: 'maven',
    kotlin: 'gradle',
    csharp: 'nuget',
    laravel: 'composer',
  })) {
    const piece = pieces.find((candidate) => candidate.id === id);
    assert.ok(piece.extensions.includes('Connected development'), id);
    const source = await readFile(path.resolve(`packages/genesis-stack/stacks/pieces/${id}.md`), 'utf8');
    assert.match(source, new RegExp(`## Connected development\\n\\n- Default package type: \`${type}\`\\n`, 'u'), id);
  }
  for (const id of ['cpp', 'shell', 'vue', 'jskit', 'sqlite', 'mysql', 'postgresql']) {
    assert.equal(pieces.find((candidate) => candidate.id === id).extensions.includes('Connected development'), false, id);
  }
});

test('Laravel integrations materialize conventional database names and non-secret defaults', async (t) => {
  const mysqlRoot = await testProject(t, { stack: ['laravel-mysql'] });
  const mysql = await readStack(mysqlRoot);
  assert.deepEqual(mysql.environmentDefaults, [
    { name: 'DB_CONNECTION', value: 'mysql', sources: ['project'] },
    { name: 'DB_DATABASE', value: 'laravel', sources: ['project'] },
    { name: 'DB_HOST', value: '127.0.0.1', sources: ['project'] },
    { name: 'DB_PORT', value: '3306', sources: ['project'] },
    { name: 'DB_USERNAME', value: 'root', sources: ['project'] },
  ]);
  assert.equal(mysql.environmentDefaults.some(({ name }) => name === 'DB_PASSWORD'), false);
  assert.deepEqual(mysql.resources[0].resource.environmentAlternatives[0].bindings, {
    database: 'DB_DATABASE',
    host: 'DB_HOST',
    password: 'DB_PASSWORD',
    port: 'DB_PORT',
    username: 'DB_USERNAME',
  });
  assert.match(
    await readFile(path.join(mysqlRoot, 'genesis/stack.md'), 'utf8'),
    /## Environment defaults[\s\S]*Default `DB_DATABASE`: `laravel`[\s\S]*Default `DB_USERNAME`: `root`/u,
  );

  const postgresqlRoot = await testProject(t, { stack: ['laravel-postgresql'] });
  const postgresql = await readStack(postgresqlRoot);
  assert.deepEqual(postgresql.environmentDefaults, [
    { name: 'DB_CONNECTION', value: 'pgsql', sources: ['project'] },
    { name: 'DB_DATABASE', value: 'laravel', sources: ['project'] },
    { name: 'DB_HOST', value: '127.0.0.1', sources: ['project'] },
    { name: 'DB_PORT', value: '5432', sources: ['project'] },
    { name: 'DB_USERNAME', value: 'postgres', sources: ['project'] },
  ]);
});

test('Laravel SQLite declares a filename resource independently of its driver selector', async (t) => {
  const root = await testProject(t, { stack: ['laravel-sqlite'] });
  const stack = await readStack(root);
  assert.deepEqual(stack.components.map(({ id }) => id), ['php', 'nodejs', 'laravel', 'sqlite', 'laravel-sqlite']);
  assert.deepEqual(stack.environmentDefaults, [{ name: 'DB_CONNECTION', value: 'sqlite', sources: ['project'] }]);
  assert.equal(stack.resources[0].resource.kind, 'sqlite');
  assert.deepEqual(stack.resources[0].resource.environmentAlternatives[0].bindings, { database: 'DB_DATABASE' });
  assert.match(stack.adoption, /Do not silently switch/u);
  await assert.rejects(addStackPieces({ pieces: ['laravel-mysql'], projectRoot: root }), /conflict/iu);
});

test('web framework pieces compose with their language and database variants', async (t) => {
  const frameworks = [
    { pieces: ['django-postgresql'], components: ['python', 'django', 'postgresql', 'django-postgresql'], target: 'Run Django app', type: 'pip', siblings: ['django-mysql', 'django-sqlite'] },
    { pieces: ['django-mysql'], components: ['python', 'django', 'mysql', 'django-mysql'], target: 'Run Django app', type: 'pip', siblings: ['django-postgresql', 'django-sqlite'] },
    { pieces: ['django-sqlite'], components: ['python', 'django', 'sqlite', 'django-sqlite'], target: 'Run Django app', type: 'pip', siblings: ['django-postgresql', 'django-mysql'] },
    { pieces: ['rails-mysql'], components: ['ruby', 'rails', 'mysql', 'rails-mysql'], target: 'Run Rails app', type: 'bundler', siblings: ['rails-postgresql', 'rails-sqlite'] },
    { pieces: ['rails-sqlite'], components: ['ruby', 'rails', 'sqlite', 'rails-sqlite'], target: 'Run Rails app', type: 'bundler', siblings: ['rails-mysql', 'rails-postgresql'] },
    { pieces: ['spring-boot-postgresql'], components: ['java', 'spring-boot', 'postgresql', 'spring-boot-postgresql'], target: 'Run Spring Boot app', type: 'maven', siblings: ['spring-boot-mysql'] },
    { pieces: ['spring-boot-mysql'], components: ['java', 'spring-boot', 'mysql', 'spring-boot-mysql'], target: 'Run Spring Boot app', type: 'maven', siblings: ['spring-boot-postgresql'] },
    // Laravel reads its .env itself, so its Environment files reach the project with the rest.
    { pieces: ['laravel-postgresql'], components: ['php', 'nodejs', 'laravel', 'postgresql', 'laravel-postgresql'], target: 'Run Laravel app', type: 'composer', siblings: ['laravel-mysql', 'laravel-sqlite'], dotenv: ['.env'] },
    { pieces: ['express'], components: ['nodejs', 'express'], target: 'Run Express app', type: 'npm', siblings: ['nextjs'] },
    { pieces: ['nextjs'], components: ['nodejs', 'nextjs'], target: 'Run Next.js app', type: 'npm', siblings: ['express'] },
  ];
  // One subtest per piece, so each composition fails on its own.
  for (const { pieces, components, target, type, siblings, dotenv = [] } of frameworks) await t.test(pieces[0], async (t) => {
    const root = await testProject(t, { stack: [], syncSkills: false });
    const added = await addStackPieces({ pieces, projectRoot: root });
    assert.deepEqual(added.components, components, pieces[0]);
    assert.equal(added.diagnostics.some(({ code }) => code === 'STACK_SECTION_AMBIGUOUS'), false, pieces[0]);
    const source = await readFile(path.join(root, 'genesis/stack.md'), 'utf8');
    for (const name of ['Verification', 'Workspace setup', 'Outputs', 'Deployment']) {
      assert.match(source, new RegExp(`\\n## ${name}\\n`, 'u'), `${pieces[0]} ${name}`);
    }
    assert.match(source, new RegExp(`### Target \`app\`: ${target}\\n`, 'u'), pieces[0]);
    const connected = await inspectStackSection({ name: 'Connected development', projectRoot: root });
    assert.deepEqual(connected.lines, [`- Default package type: \`${type}\``], pieces[0]);
    assert.deepEqual((await readStack(root)).environmentFiles.map(({ path: file }) => file), dotenv, pieces[0]);
    for (const sibling of siblings) {
      await assert.rejects(
        () => addStackPieces({ pieces: [sibling], projectRoot: root }),
        { code: 'STACK_PIECE_CONFLICT' },
        `${pieces[0]} ${sibling}`,
      );
    }
  });
});

test("a JSKIT project reads its UI discovery as JSKIT's page folder, page registration and component roots", async (t) => {
  const root = await testProject(t, { stack: ['jskit'] });
  assert.deepEqual((await readStack(root)).uiDiscovery, {
    status: 'configured',
    discoveries: [{
      id: 'vue-pages',
      title: 'Application pages',
      adapter: 'jskit',
      surface: 'app',
      mode: 'filesystem',
      pageRoots: ['src/pages'],
      registrations: ['vite.config.mjs'],
      componentRoots: ['src/components', 'packages'],
    }],
  });
});

test("the nodejs piece's proposed Package discovery section is one Genesis accepts", async () => {
  // The Adoption bullet quotes each line of the section in a double-backtick code span.
  const source = await readFile(path.resolve('packages/genesis-stack/stacks/pieces/nodejs.md'), 'utf8');
  const adoption = source.match(/^## Adoption\n([\s\S]*?)(?=^## )/mu)[1];
  const bullet = adoption.split(/\n(?=- )/u).find((entry) => entry.includes('## Package discovery'));
  const lines = [...bullet.matchAll(/`` ([^`]+(?:`[^`]+`[^`]*)*) ``/gu)].map((match) => match[1]);
  assert.deepEqual(lines, [
    '### Discovery `npm`: Direct dependencies', '- Adapter: `npm`', '- Manifest: `package.json`', '- Package root: `node_modules`',
  ]);
  assert.deepEqual(parsePackageDiscovery(lines), {
    status: 'configured',
    discoveries: [{ id: 'npm', title: 'Direct dependencies', adapter: 'npm', manifests: ['package.json'], packageRoot: 'node_modules' }],
  });
});

test('the redis, bucket and sqlite pieces show a resource declaration a project Stack accepts', async () => {
  for (const id of ['redis', 'bucket', 'sqlite']) {
    // Their Guidance tells a project with no framework integration to declare the resource itself, as this example.
    const source = await readFile(path.resolve(`packages/genesis-stack/stacks/pieces/${id}.md`), 'utf8');
    const examples = [...source.matchAll(/`(\{"id": [^`]+\})`/gu)].map((match) => match[1]);
    assert.equal(examples.length, 1, id);
    const [resource] = parseStackResourceLines(['```json genesis-resource', examples[0], '```'], { path: `${id}.md` });
    assert.equal(resource.kind, id, id);
    assert.equal(resource.environmentAlternatives.filter(({ preferred }) => preferred).length, 1, id);
  }
});

test('every language and database piece gives the Deslop pass its guidance, and every database piece its adoption', async (t) => {
  const root = await testProject(t, { stack: [], syncSkills: false });
  // The catalogue as Genesis composes it into each pass's and adoption's prompt.
  const catalog = await readStackCatalog({ projectRoot: root, stackPackages: ['genesis-stack'] });
  const piece = (id) => catalog.get(id);
  for (const id of ['cpp', 'csharp', 'go', 'java', 'kotlin', 'nodejs', 'php', 'python', 'ruby', 'rust', 'shell']) {
    assert.match(piece(id).deslop, /^- \S/u, id);
  }
  for (const id of ['mysql', 'postgresql', 'sqlite', 'redis', 'bucket']) {
    assert.match(piece(id).deslop, /^- \S/u, id);
  }
  for (const id of ['mysql', 'postgresql', 'sqlite', 'redis', 'bucket']) {
    assert.match(piece(id).adoption, /^- \S/u, id);
  }
});

test('current-format reads offer unadopted component contracts as pending proposals', async (t) => {
  const root = await testProject(t, {
    stack: ['jskit'],
    materializeContracts: false,
  });

  const stack = await readStack(root);
  const pending = stack.pendingSections.map(({ name }) => name);
  assert.ok(pending.includes('Verification') && pending.includes('Outputs'));
  assert.deepEqual(stack.verificationCommands, []);
  assert.equal(stack.extensions.some(({ name }) => name === 'Outputs'), false);
  const checked = await check({ projectRoot: root });
  assert.equal(checked.status, 'attention');
  const [diagnostic] = checked.diagnostics.filter(({ code }) => code === 'STACK_SECTION_PROPOSALS_PENDING');
  assert.match(diagnostic.message, /`## Outputs`[\s\S]*genesis stack add/u);
});

test('Node connected default stays a pending proposal until adopted and preserves project-owned treatment', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'], materializeContracts: false, syncSkills: false });
  const pending = await inspectStackSection({ name: 'Connected development', projectRoot: root });
  assert.equal(pending.status, 'unconfigured');
  assert.deepEqual((await readStack(root)).pendingSections.map(({ name }) => name), ['Connected development']);
  await addStackPieces({ pieces: ['nodejs'], projectRoot: root });
  assert.deepEqual((await readStack(root)).pendingSections, []);
  const section = await inspectStackSection({ name: 'Connected development', projectRoot: root });
  assert.equal(section.source, 'project');
  assert.deepEqual(section.lines, ['- Default package type: `npm`']);

  const stackPath = path.join(root, 'genesis/stack.md');
  await writeFile(stackPath, (await readFile(stackPath, 'utf8')).replace('Default package type: `npm`', 'Default package type: `custom`'));
  await addStackPieces({ pieces: ['vue'], projectRoot: root });
  const retained = await inspectStackSection({ name: 'Connected development', projectRoot: root });
  assert.equal(retained.source, 'project');
  assert.deepEqual(retained.lines, ['- Default package type: `custom`']);
});

test('Laravel supersedes the PHP and Node connected defaults it requires', async (t) => {
  const root = await testProject(t, { stack: ['laravel-sqlite'] });
  const section = await inspectStackSection({ name: 'Connected development', projectRoot: root });
  assert.equal(section.status, 'ready');
  assert.equal(section.source, 'project');
  assert.deepEqual(section.lines, ['- Default package type: `composer`']);
});

test('unrelated language defaults become a project decision instead of failing selection', async (t) => {
  const root = await testProject(t, { stack: [], syncSkills: false });
  const added = await addStackPieces({ pieces: ['jskit', 'python'], projectRoot: root });
  const stackPath = path.join(root, 'genesis/stack.md');
  const source = await readFile(stackPath, 'utf8');
  assert.deepEqual(added.components, ['nodejs', 'jskit', 'python']);
  assert.ok(added.changedFiles.includes('genesis/stack.md'));
  assert.doesNotMatch(source, /## Connected development/u);
  for (const name of ['Verification', 'Workspace setup', 'Outputs', 'Resource estimates', 'Deployment']) {
    assert.match(source, new RegExp(`\\n## ${name}\\n`, 'u'), name);
    assert.match(added.prompt, new RegExp(`### \`## ${name}\``, 'u'), name);
  }
  const [diagnostic] = added.diagnostics.filter(({ code }) => code === 'STACK_SECTION_AMBIGUOUS');
  assert.deepEqual(diagnostic.details.sources, ['component:nodejs', 'component:python']);
  assert.deepEqual(diagnostic.details.proposals, [
    { source: 'component:nodejs', lines: ['- Default package type: `npm`'] },
    { source: 'component:python', lines: ['- Default package type: `pip`'] },
  ]);
  assert.match(added.prompt, /Unresolved project decisions: `## Connected development`/u);
  assert.match(added.prompt, /1\. Decide `## Connected development` first\./u);
  assert.match(added.prompt, /Proposal from `component:nodejs`:\n\n~~~markdown\n- Default package type: `npm`\n~~~/u);
  assert.match(added.prompt, /Proposal from `component:python`:\n\n~~~markdown\n- Default package type: `pip`\n~~~/u);

  // Ordinary reads keep working: the undecided heading is a pending decision outside the project Stack.
  const read = await readStack(root);
  assert.deepEqual(read.unresolvedSections.map(({ name }) => name), ['Connected development']);
  assert.equal(read.extensions.some(({ name }) => name === 'Connected development'), false);
  const checked = await check({ projectRoot: root });
  assert.equal(checked.stack, 'valid');
  assert.equal(checked.status, 'attention');
  const [pending] = checked.diagnostics.filter(({ code }) => code === 'STACK_SECTION_DECISION_PENDING');
  assert.equal(pending.details.name, 'Connected development');
  assert.match(pending.message, /Author one complete project `## Connected development` section/u);
  assert.match(pending.message, /- Default package type: `pip`/u);
  assert.equal(checked.diagnostics.some(({ code }) => code === 'STACK_SECTION_AMBIGUOUS'), false);
  assert.match(checked.guidance, /Author one complete project `## Connected development` section/u);
  const undecided = await inspectStackSection({ name: 'Connected development', projectRoot: root });
  assert.equal(undecided.status, 'unconfigured');
  assert.deepEqual(undecided.diagnostics.map(({ code }) => code), ['STACK_SECTION_DECISION_PENDING']);
  const repeated = await addStackPieces({ pieces: ['python'], projectRoot: root });
  assert.equal(repeated.status, 'unchanged');
  assert.match(repeated.prompt, /Decide `## Connected development` first/u);

  await writeFile(stackPath, `${source.trimEnd()}\n\n## Connected development\n\n- Default package type: \`pip\`\n`);
  const decided = await addStackPieces({ pieces: ['python'], projectRoot: root });
  assert.equal(decided.diagnostics.some(({ code }) => code === 'STACK_SECTION_AMBIGUOUS'), false);
  assert.equal(decided.prompt, '');
  assert.deepEqual((await readStack(root)).unresolvedSections, []);
  const section = await inspectStackSection({ name: 'Connected development', projectRoot: root });
  assert.equal(section.source, 'project');
  assert.deepEqual(section.lines, ['- Default package type: `pip`']);
});

test('selection prefixes a clashing catalogue Verification label with its component id', async (t) => {
  const root = await testProject(t, { stack: [], syncSkills: false });
  // express and django both propose `application`, each for its own command.
  await addStackPieces({ pieces: ['express', 'django'], projectRoot: root });
  const { verificationCommands } = await readStack(root);
  assert.deepEqual(
    verificationCommands.map(({ label, argv }) => [label, argv[0]]).sort(),
    [['django application', '.venv/bin/python'], ['express application', 'npm']],
  );
});

test('public selection and its City refresh complete while a section decision is pending', async (t) => {
  const root = await testProject(t, { stack: [], syncSkills: false });
  const added = await addStack({ pieces: ['nodejs', 'python'], projectRoot: root });
  assert.ok(added.changedFiles.includes('genesis/stack.md'));
  assert.equal(added.diagnostics[0].code, 'STACK_SECTION_AMBIGUOUS');
  assert.match(added.prompt, /## Project decisions required/u);
  assert.deepEqual((await readStack(root)).unresolvedSections.map(({ name }) => name), ['Connected development']);
});

test('stack preparation is emitted once and preserves existing project contracts for review', async (t) => {
  const root = await testProject(t, {
    stack: [],
    sections: [{ name: 'Outputs', lines: ['project-owned output'] }],
  });

  const first = await addStackPieces({ pieces: ['jskit'], projectRoot: root });
  const source = await readFile(path.join(root, 'genesis/stack.md'), 'utf8');
  assert.match(source, /## Outputs\n\nproject-owned output/u);
  assert.match(first.prompt, /existing project contracts remained authoritative[\s\S]*`## Outputs`/u);
  assert.match(first.prompt, /Reconcile them against the newly selected technology/u);

  const second = await addStackPieces({ pieces: ['jskit'], projectRoot: root });
  assert.equal(second.status, 'unchanged');
  assert.equal(second.prompt, '');
});

test('common language Stack pieces select shared structural indexers', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs', 'python', 'java', 'csharp', 'cpp', 'php', 'go', 'rust', 'ruby', 'kotlin', 'shell'],
    sections: [{ name: 'Connected development', lines: ['- Default package type: `npm`'] }],
  });
  const stack = await readStack(root);
  assert.deepEqual(stack.components.map(({ id }) => id), [
    'nodejs', 'python', 'java', 'csharp', 'cpp', 'php', 'go', 'rust', 'ruby', 'kotlin', 'shell',
  ]);
  assert.deepEqual(stack.components.flatMap(({ indexers }) => indexers), [
    'javascript', 'python', 'java', 'csharp', 'cpp', 'php', 'go', 'rust', 'ruby', 'kotlin', 'shell',
  ]);
});

// A heading line is project text, so it is read in time that grows with it: `## a`, 60 000 spaces and a letter took
// about 4 s a line, as `^##\s+(.+?)\s*$` retried its trailing `\s*` at every space.
test('a genesis/stack.md heading of 60 000 spaces is read in linear time', async (t) => {
  const root = await testProject(t, { stack: [], syncSkills: false });
  await writeFile(path.join(root, 'genesis/stack.md'), `# Stack\n\n## Components\n\n- Nothing.\n\n${Array.from({ length: 4 }, (_, index) => `## a${' '.repeat(60_000)}b${index}`).join('\n')}\n`);
  const started = Date.now();
  const error = await readStack(root).catch((caught) => caught);
  assert.ok(Date.now() - started < 2000, `read in ${Date.now() - started} ms`);
  assert.equal(error.code, 'STACK_INVALID');
});

// Read by hand, a heading keeps the expression's meaning: exactly its `#`s, whitespace, the title trimmed.
test('a Markdown heading needs its exact `#` count and whitespace, and its title is trimmed', async () => {
  const { markdownHeading } = await import('../src/index/utils.js');
  for (const [line, level, title] of [
    ['## Components', 2, 'Components'], ['##\tCity regions \t', 2, 'City regions'], ['## Title\r', 2, 'Title'],
    ['### Field', 3, 'Field'], ['### Field', 2, null], ['##Components', 2, null], ['# Stack', 2, null],
    ['## a\rb', 2, null], ['##', 2, null], ['## ', 2, null], ['##  ', 2, ' '], [' ## Indented', 2, null],
  ]) {
    assert.equal(markdownHeading(line, level), title, JSON.stringify(line));
  }
});

test('a Stack piece or customization heading of 60 000 spaces is read in linear time', async () => {
  const { parseStackPieceCustomizationSource, parseStackPieceSource } = await import('../src/index/stack-piece.js');
  const headings = Array.from({ length: 2 }, (_, index) => `## a${' '.repeat(60_000)}b${index}`).join('\n');
  const started = Date.now();
  const piece = parseStackPieceSource(`# Stack piece: alpha\n\n## Description\n\nAlpha.\n\n## Requires\n\n- Nothing.\n\n${headings}\n`);
  let refusal;
  try {
    parseStackPieceCustomizationSource(`# Stack customization: alpha\n\n## Add\n\n#${headings}\n`, { expectedId: 'alpha' });
  } catch (error) { refusal = error; }
  assert.ok(Date.now() - started < 2000, `read in ${Date.now() - started} ms`);
  assert.equal(piece.id, 'alpha');
  assert.equal(refusal?.code, 'STACK_PIECE_INVALID');
});

// A Resources section is project text, so its fences are read in time that grows with it: an opening fence that never
// closes made the fence regular expression rescan the rest from every blank line after it (160 000 took over 10 s), or
// from every opening fence set after other text on its line (40 000 lines, about 1 MiB, the same).
for (const [name, lines] of [
  ['an unclosed fence followed by blank lines', ['```json genesis-resource', ...Array(160_000).fill(''), 'x']],
  ['opening fences after other text', Array(40_000).fill('x```json genesis-resource')],
]) {
  test(`a Resources section with ${name} is refused in linear time`, () => {
    const started = Date.now();
    assert.throws(() => parseStackResourceLines(lines),
      { code: 'STACK_RESOURCES_INVALID', message: '## Resources may contain only `json genesis-resource` fenced objects.' });
    assert.ok(Date.now() - started < 2000, `refused in ${Date.now() - started} ms`);
  });
}

test('Resources fences may hold blank lines and stand apart, and close only on a fence at the line start', () => {
  const resource = (id) => JSON.stringify({ id, kind: 'mysql', environmentAlternatives: [{ bindings: { url: 'DATABASE_URL' }, preferred: true }] });
  const parsed = parseStackResourceLines(['  ```json genesis-resource  ', '', resource('database'), '```', '', '```json genesis-resource', resource('cache'), '``` '], { path: 'r' });
  assert.deepEqual(parsed.map(({ id }) => id), ['database', 'cache']);
  for (const lines of [
    ['```json genesis-resource', resource('database'), '```', 'prose'],
    ['```json genesis-resource', resource('database'), '```x'],
    ['```json genesis-resource', resource('database'), ' ```'],
    ['```json genesis-resource {', resource('database'), '```'],
  ]) {
    assert.throws(() => parseStackResourceLines(lines), { code: 'STACK_RESOURCES_INVALID' }, lines.join(' / '));
  }
});

// A framework's code reads some names directly, whatever the project declares (JSKIT's test runs read TEST_DB_NAME
// and BROWSER_TEST_DB_NAME only): its piece fixes them, and check names a project resource that binds them elsewhere.
test('genesis check names a project resource that binds a name its component reads exactly to another variable', async (t) => {
  const resource = (kind, optionalBindings) => ['```json genesis-resource', JSON.stringify({
    id: 'database',
    kind,
    environmentAlternatives: [{ bindings: { url: 'DATABASE_URL' }, preferred: true }],
    optionalBindings,
  }, null, 2), '```'];
  const changed = (checked) => checked.diagnostics
    .filter(({ code }) => code === 'STACK_RESOURCE_BINDING_CHANGED')
    .map(({ message }) => message);
  for (const [kind, piece] of [['mysql', 'jskit-mysql'], ['postgresql', 'jskit-postgresql']]) {
    const pieces = ['nodejs', 'jskit', kind, piece];
    const kept = await testProject(t, { stack: pieces });
    assert.deepEqual(changed(await check({ projectRoot: kept })), [], piece);
    // The fixed names stay the piece's: the project's own Resources are written as before.
    assert.doesNotMatch(await readFile(path.join(kept, 'genesis/stack.md'), 'utf8'), /fixedBindings/u);

    const moved = await testProject(t, { stack: pieces, resources: resource(kind, { testDatabase: 'OTHER_TEST_DB_NAME' }) });
    const checked = await check({ projectRoot: moved });
    assert.deepEqual(changed(checked), [
      `Stack component ${piece} reads \`browserTestDatabase\` from exactly \`BROWSER_TEST_DB_NAME\`, but the project's `
        + '`database` resource does not bind it: bind it to `BROWSER_TEST_DB_NAME` in genesis/stack.md `## Resources`.',
      `Stack component ${piece} reads \`testDatabase\` from exactly \`TEST_DB_NAME\`, but the project's \`database\` `
        + 'resource binds it to `OTHER_TEST_DB_NAME`: bind it to `TEST_DB_NAME` in genesis/stack.md `## Resources`.',
    ], piece);
    assert.match(checked.guidance, /reads `testDatabase` from exactly `TEST_DB_NAME`/u);

    // A project that declares no `database` resource chose that: its components' fixed names are not asked for.
    const stackPath = path.join(kept, 'genesis/stack.md');
    const declared = await readFile(stackPath, 'utf8');
    const without = declared.replace(/(\n## Resources\n)[\s\S]*?(?=\n## )/u, '$1\n- Nothing.\n');
    assert.notEqual(without, declared, piece);
    await writeFile(stackPath, without);
    assert.deepEqual((await readStack(kept)).resources, [], piece);
    assert.deepEqual(changed(await check({ projectRoot: kept })), [], piece);
  }
});

// 26 Dec 2026 (security pass): a semantic named like a property every object inherits (`constructor`, `toString`)
// was looked up on the bindings as if bound, so a project binding it exactly as its component reads it was told it
// binds it elsewhere.
test('genesis check holds a fixed binding named like an inherited property to the bindings themselves', () => {
  const resource = (bindings, extra = {}, options = { path: 'genesis/stack.md' }) => parseStackResourceLines(['```json genesis-resource',
    JSON.stringify({ id: 'store', kind: 'redis', environmentAlternatives: [{ bindings, preferred: true }], ...extra }), '```'], options)[0];
  const declared = resource({ constructor: 'STORE_URL', toString: 'STORE_NAME' }, { fixedBindings: ['constructor', 'toString'] },
    { path: 'piece.md', piece: true });
  const changed = (own) => changedFixedBindings({ resources: [{ component: 'project', resource: own }], components: [{ id: 'store-piece', resources: [declared] }] })
    .map(({ details: { semantic, bound } }) => [semantic, bound]);
  assert.deepEqual(changed(resource({ constructor: 'STORE_URL', toString: 'STORE_NAME' })), []);
  assert.deepEqual(changed(resource({ constructor: 'OTHER_URL' })), [['constructor', ['OTHER_URL']], ['toString', []]]);
});

test('a Stack piece fixes only names it binds, and a project resource declares none', () => {
  const lines = (fixedBindings) => ['```json genesis-resource', JSON.stringify({
    id: 'database',
    kind: 'mysql',
    environmentAlternatives: [{ bindings: { url: 'DATABASE_URL' }, preferred: true }],
    optionalBindings: { testDatabase: 'TEST_DB_NAME' },
    fixedBindings,
  }), '```'];
  assert.deepEqual(parseStackResourceLines(lines(['url', 'testDatabase']), { path: 'piece.md', piece: true })[0].fixedBindings,
    ['testDatabase', 'url']);
  assert.throws(() => parseStackResourceLines(lines(['browserTestDatabase']), { path: 'piece.md', piece: true }),
    /Stack resource database fixes browserTestDatabase, which it does not bind\./u);
  assert.throws(() => parseStackResourceLines(lines(['testDatabase']), { path: 'genesis/stack.md' }),
    /A Stack resource needs an id, kind, and at least one environment alternative\./u);
});

test('generic preflight evaluates component-declared alternatives without database code', async (t) => {
  const root = await testProject(t, { stack: ['nodejs', 'jskit', 'mysql', 'jskit-mysql'] });
  const stack = await readStack(root);
  assert.equal(stack.resources[0].resource.kind, 'mysql');
  assert.deepEqual(stack.resources[0].resource.environmentAlternatives[0], {
    allowEmpty: ['password'],
    bindings: {
      database: 'DB_NAME',
      host: 'DB_HOST',
      password: 'DB_PASSWORD',
      port: 'DB_PORT',
      username: 'DB_USER',
    },
    preferred: true,
  });
  assert.deepEqual(stack.resources[0].resource.optionalBindings, {
    browserTestDatabase: 'BROWSER_TEST_DB_NAME',
    testDatabase: 'TEST_DB_NAME',
  });
  const [blocked] = missingStackResources({ environment: {}, resources: stack.resources });
  assert.equal(blocked.code, 'STACK_RESOURCE_MISSING');
  assert.deepEqual(blocked.details.alternatives, [
    'DB_NAME + DB_HOST + DB_PASSWORD + DB_PORT + DB_USER',
    'DATABASE_URL',
  ]);
  const [partial] = missingStackResources({
    environment: { DB_NAME: 'app', DB_HOST: '127.0.0.1', DB_PORT: '3306', DB_USER: 'root' },
    resources: stack.resources,
  });
  assert.equal(partial.message, "The project's `database` resource needs "
    + 'DB_NAME + DB_HOST + DB_PASSWORD + DB_PORT + DB_USER (missing DB_PASSWORD) OR DATABASE_URL.');
  assert.deepEqual(partial.details.missing, [['DB_PASSWORD'], ['DATABASE_URL']]);
  assert.deepEqual(missingStackResources({
    environment: { DATABASE_URL: 'mysql://example.invalid/db' },
    resources: stack.resources,
  }), []);
  assert.deepEqual(missingStackResources({
    environment: {
      DB_CLIENT: 'mysql2', DB_HOST: 'localhost', DB_PORT: '3306', DB_NAME: 'notes',
      DB_USER: 'root', DB_PASSWORD: '',
    },
    resources: stack.resources,
  }), []);
});

test('PostgreSQL is a portable alternative database integration', async (t) => {
  const root = await testProject(t, { stack: ['jskit-postgresql'] });
  const stack = await readStack(root);

  assert.deepEqual(stack.components.map(({ id }) => id), [
    'nodejs', 'jskit', 'postgresql', 'jskit-postgresql',
  ]);
  assert.equal(stack.resources[0].resource.kind, 'postgresql');
  assert.deepEqual(missingStackResources({
    environment: { DATABASE_URL: 'postgresql://example.invalid/database' },
    resources: stack.resources,
  }), []);
  await assert.rejects(
    () => addStackPieces({ pieces: ['jskit-mysql'], projectRoot: root }),
    { code: 'STACK_PIECE_CONFLICT' },
  );
});

test('project Verification commands remain authoritative after materialization', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs', 'jskit'],
    commands: ['- Verify `focused`: `node` `verify.js`'],
  });
  const stack = await readStack(root);
  assert.deepEqual(stack.verificationCommands, [{
    label: 'focused', argv: ['node', 'verify.js'],
  }]);
});

test('stack add keeps the project Verification and lists each selected Verify line it has not adopted', async (t) => {
  const root = await testProject(t, { stack: ['nodejs', 'jskit'], commands: ['- Verify `unit`: `npm` `test`'] });
  const stackPath = path.join(root, 'genesis/stack.md');
  const section = (source) => source.match(/\n## Verification\n([\s\S]*?)(?=\n## |$)/u)[1];
  const before = section(await readFile(stackPath, 'utf8'));
  const added = await addStackPieces({ pieces: ['mysql', 'jskit-mysql'], projectRoot: root });
  assert.equal(section(await readFile(stackPath, 'utf8')), before);
  const listed = added.prompt.match(/not adopted:\n\n~~~markdown\n([\s\S]*?)\n~~~/u)[1].split('\n');
  // jskit's `npm test` is the project's `unit` under another label: adopted. Every other line is listed, the new
  // piece's migration history included.
  assert.ok(listed.includes('- Verify `migration history`: `node_modules/.bin/jskit` `migration-history`'), listed.join('\n'));
  assert.ok(listed.includes('- Verify `lint`: `npm` `run` `lint`'), listed.join('\n'));
  assert.equal(listed.some((line) => line.endsWith(': `npm` `test`')), false, listed.join('\n'));

  // A project that runs every proposed command gets no such list.
  const all = await testProject(t, { stack: ['nodejs', 'jskit', 'mysql', 'jskit-mysql'] });
  const allAdded = await addStackPieces({ pieces: ['redis'], projectRoot: all });
  assert.match(allAdded.prompt, /Genesis selected/u);
  assert.doesNotMatch(allAdded.prompt, /not adopted/u);
});

/** A project that selected its Stack and then wrote its own Resources section in place of the proposed one. */
async function projectWithOwnResources(t, { resources, ...options }) {
  const root = await testProject(t, options);
  const location = path.join(root, 'genesis/stack.md');
  const source = await readFile(location, 'utf8');
  const replaced = source.replace(/^## Resources\n\n[\s\S]*?\n\n(?=## )/mu, `## Resources\n\n${resources.join('\n')}\n\n`);
  assert.notEqual(replaced, source, 'the selection proposed a Resources section to replace');
  await writeFile(location, replaced);
  return root;
}

test('existing project Resources and Environment defaults remain authoritative during selection', async (t) => {
  const projectResource = {
    id: 'catalog-store',
    kind: 'custom-sql',
    environmentAlternatives: [
      {
        allowEmpty: [],
        bindings: { url: 'CATALOG_DATABASE_DSN' },
        preferred: true,
      },
      {
        allowEmpty: [],
        bindings: {
          host: 'CATALOG_DATABASE_HOST',
          port: 'CATALOG_DATABASE_PORT',
        },
        preferred: false,
      },
    ],
    optionalBindings: {},
  };
  const root = await projectWithOwnResources(t, {
    stack: ['jskit-mysql'],
    resources: [
      '```json genesis-resource',
      JSON.stringify(projectResource, null, 2),
      '```',
    ],
    environmentDefaults: ['- Default `CATALOG_DATABASE_DRIVER`: `native-client`'],
  });

  const before = await readStack(root);
  assert.deepEqual(before.resources, [{ component: 'project', resource: projectResource }]);
  assert.deepEqual(before.environmentDefaults, [{
    name: 'CATALOG_DATABASE_DRIVER',
    value: 'native-client',
    sources: ['project'],
  }]);
  assert.equal(missingStackResources({
    environment: { DATABASE_URL: 'mysql://component-default-must-not-apply.invalid/app' },
    resources: before.resources,
  }).length, 1);
  assert.deepEqual(missingStackResources({
    environment: { CATALOG_DATABASE_DSN: 'custom://example.invalid/catalog' },
    resources: before.resources,
  }), []);

  await addStackPieces({ pieces: ['vue'], projectRoot: root });

  const source = await readFile(path.join(root, 'genesis/stack.md'), 'utf8');
  assert.match(source, /## Resources\n\n```json genesis-resource[\s\S]*CATALOG_DATABASE_DSN/u);
  assert.match(source, /## Environment defaults\n\n- Default `CATALOG_DATABASE_DRIVER`: `native-client`/u);
  const after = await readStack(root);
  assert.deepEqual(after.resources, before.resources);
  assert.deepEqual(after.environmentDefaults, before.environmentDefaults);
});

test('semantic bindings support Laravel-style names without framework inference', async (t) => {
  const resource = {
    id: 'database',
    kind: 'mysql',
    environmentAlternatives: [{
      bindings: {
        database: 'DB_DATABASE',
        host: 'DB_HOST',
        password: 'DB_PASSWORD',
        port: 'DB_PORT',
        username: 'DB_USERNAME',
      },
      preferred: true,
    }],
  };
  const root = await testProject(t, {
    resources: [
      '```json genesis-resource',
      JSON.stringify(resource, null, 2),
      '```',
    ],
  });
  const stack = await readStack(root);

  assert.deepEqual(missingStackResources({
    environment: {
      DB_DATABASE: 'catalog',
      DB_HOST: '127.0.0.1',
      DB_PASSWORD: 'private',
      DB_PORT: '3306',
      DB_USERNAME: 'catalog-app',
    },
    resources: stack.resources,
  }), []);
  assert.equal(missingStackResources({
    environment: {
      DB_HOST: '127.0.0.1',
      DB_PASSWORD: 'private',
      DB_PORT: '3306',
      DB_USER: 'wrong-js-kit-name',
    },
    resources: stack.resources,
  }).length, 1);
});

test('project Resources and Environment defaults can explicitly suppress component contracts', async (t) => {
  const root = await projectWithOwnResources(t, {
    stack: ['jskit-mysql'],
    resources: ['- Nothing.'],
    environmentDefaults: ['- Nothing.'],
  });

  const before = await readStack(root);
  assert.deepEqual(before.resources, []);
  assert.deepEqual(before.environmentDefaults, []);

  await addStackPieces({ pieces: ['vue'], projectRoot: root });

  const source = await readFile(path.join(root, 'genesis/stack.md'), 'utf8');
  assert.match(source, /## Resources\n\n- Nothing\./u);
  assert.match(source, /## Environment defaults\n\n- Nothing\./u);
  const after = await readStack(root);
  assert.deepEqual(after.resources, []);
  assert.deepEqual(after.environmentDefaults, []);
});

// jskit-postgresql's resource, as `stack add` writes it into a project and the listing gives it: its browser and
// integration test databases are optional names, as jskit-mysql's are.
const JSKIT_POSTGRESQL_DATABASE = {
  id: 'database',
  kind: 'postgresql',
  environmentAlternatives: [
    {
      bindings: {
        database: 'DB_NAME',
        host: 'DB_HOST',
        password: 'DB_PASSWORD',
        port: 'DB_PORT',
        username: 'DB_USER',
      },
      allowEmpty: ['password'],
      preferred: true,
    },
    { bindings: { url: 'DATABASE_URL' } },
  ],
  optionalBindings: {
    browserTestDatabase: 'BROWSER_TEST_DB_NAME',
    testDatabase: 'TEST_DB_NAME',
  },
};
// A project's own bucket, written on one line so any rewrite of the project's text shows.
const PROJECT_BUCKET_LINES = [
  '```json genesis-resource',
  '{"id": "files", "kind": "bucket", "environmentAlternatives": [{"bindings": {"accessKeyId": "FILES_KEY_ID", "bucket": "FILES_BUCKET", "endpoint": "FILES_ENDPOINT", "region": "FILES_REGION", "secretAccessKey": "FILES_SECRET"}, "preferred": true}]}',
  '```',
];
const resourceBlock = (resource) => ['```json genesis-resource', JSON.stringify(resource, null, 2), '```'];
const resourcesSection = (source) => source.match(/^## Resources\n\n([\s\S]*?)\n\n## /mu)?.[1];

test("stack add adopts a new piece's resource into an existing Resources section", async (t) => {
  const root = await testProject(t, { stack: ['jskit'], resources: PROJECT_BUCKET_LINES });
  const location = path.join(root, 'genesis/stack.md');
  assert.equal(resourcesSection(await readFile(location, 'utf8')), PROJECT_BUCKET_LINES.join('\n'));

  const result = await addStack({ pieces: ['jskit-postgresql'], projectRoot: root });

  const source = await readFile(location, 'utf8');
  assert.equal(resourcesSection(source), [
    ...PROJECT_BUCKET_LINES,
    '',
    ...resourceBlock(JSKIT_POSTGRESQL_DATABASE),
  ].join('\n'));
  assert.deepEqual(result.addedResources, [{ component: 'jskit-postgresql', ...JSKIT_POSTGRESQL_DATABASE }]);
  assert.deepEqual((await readStack(root)).resources.map(({ resource }) => [resource.id, resource.kind]), [
    ['files', 'bucket'],
    ['database', 'postgresql'],
  ]);
  assert.match(result.summary, /Added resource `database` \(`postgresql`\) to `## Resources`\./u);
  assert.match(result.prompt, /Added to the existing `## Resources`: `database` \(`postgresql`, from `jskit-postgresql`\)\./u);
  assert.doesNotMatch(result.prompt, /remained authoritative[^\n]*`## Resources`/u);
  assert.match(result.prompt, /~~~markdown\n```json genesis-resource\n\{"id": "files"[\s\S]*"url": "DATABASE_URL"[\s\S]*```\n~~~/u);
});

test('stack add leaves a resource the project already declares with the same kind as the project wrote it', async (t) => {
  const own = {
    id: 'database',
    kind: 'postgresql',
    environmentAlternatives: [{ bindings: { url: 'APP_DATABASE_DSN' }, preferred: true }],
  };
  const root = await testProject(t, { stack: ['jskit'], resources: resourceBlock(own) });

  const result = await addStackPieces({ pieces: ['jskit-postgresql'], projectRoot: root });

  const source = await readFile(path.join(root, 'genesis/stack.md'), 'utf8');
  assert.equal(resourcesSection(source), resourceBlock(own).join('\n'));
  assert.deepEqual(result.addedResources, []);
  assert.match(result.prompt, /remained authoritative[^\n]*`## Resources`/u);
  assert.doesNotMatch(result.prompt, /Added to the existing `## Resources`/u);
});

test('stack add refuses a new resource whose id the project declares with another kind', async (t) => {
  const own = {
    id: 'database',
    kind: 'mysql',
    environmentAlternatives: [{ bindings: { url: 'DATABASE_URL' }, preferred: true }],
  };
  const root = await testProject(t, { stack: ['jskit'], resources: resourceBlock(own) });
  const location = path.join(root, 'genesis/stack.md');
  const before = await readFile(location, 'utf8');

  await assert.rejects(
    () => addStackPieces({ pieces: ['jskit-postgresql'], projectRoot: root }),
    (error) => {
      assert.equal(error.code, 'STACK_RESOURCE_CONFLICT');
      assert.match(error.message, /Stack component `jskit-postgresql` declares resource `database` \(`postgresql`\)/u);
      assert.match(error.message, /genesis\/stack\.md already declares `database` \(`mysql`\)/u);
      assert.match(error.message, /Rename or remove the project's `database` in `## Resources`/u);
      assert.deepEqual(error.details, {
        path: 'genesis/stack.md',
        resource: 'database',
        declared: { source: 'project', kind: 'mysql' },
        proposed: { source: 'jskit-postgresql', kind: 'postgresql' },
      });
      return true;
    },
  );
  assert.equal(await readFile(location, 'utf8'), before);
});

test('adding the same piece twice changes nothing', async (t) => {
  const root = await testProject(t, { stack: ['jskit'], resources: PROJECT_BUCKET_LINES });
  await addStackPieces({ pieces: ['jskit-postgresql'], projectRoot: root });
  const location = path.join(root, 'genesis/stack.md');
  const before = await readFile(location, 'utf8');

  const again = await addStackPieces({ pieces: ['jskit-postgresql'], projectRoot: root });

  assert.equal(again.status, 'unchanged');
  assert.equal(again.summary, 'Every requested Stack component and Agent Skill is already selected.');
  assert.deepEqual(again.changedFiles, []);
  assert.deepEqual(again.addedResources, []);
  assert.equal(again.prompt, '');
  assert.equal(await readFile(location, 'utf8'), before);
});

test('a project that declared no resources receives a newly added piece\'s resource', async (t) => {
  const root = await testProject(t, { stack: ['jskit'], resources: ['- Nothing.'] });

  const result = await addStackPieces({ pieces: ['jskit-postgresql'], projectRoot: root });

  const source = await readFile(path.join(root, 'genesis/stack.md'), 'utf8');
  assert.equal(resourcesSection(source), resourceBlock(JSKIT_POSTGRESQL_DATABASE).join('\n'));
  assert.deepEqual(result.addedResources, [{ component: 'jskit-postgresql', ...JSKIT_POSTGRESQL_DATABASE }]);
});

test('a Stack written without a Resources section reports every resource it writes', async (t) => {
  const root = await testProject(t, { stack: ['jskit'] });

  const result = await addStackPieces({ pieces: ['jskit-postgresql'], projectRoot: root });

  const source = await readFile(path.join(root, 'genesis/stack.md'), 'utf8');
  assert.equal(resourcesSection(source), resourceBlock(JSKIT_POSTGRESQL_DATABASE).join('\n'));
  assert.deepEqual(result.addedResources, [{ component: 'jskit-postgresql', ...JSKIT_POSTGRESQL_DATABASE }]);
  assert.match(result.prompt, /Materialized contract headings: [^\n]*`## Resources`/u);
});

test('the catalogue listing gives each resource its kind and Env names', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  const pieces = await listStackPieces({ projectRoot: root });
  const piece = (id) => pieces.find((entry) => entry.id === id);

  assert.deepEqual(piece('jskit-postgresql').resources, ['database']);
  assert.deepEqual(piece('jskit-postgresql').resourceDeclarations, [JSKIT_POSTGRESQL_DATABASE]);
  assert.deepEqual(piece('jskit-mysql').resourceDeclarations[0].optionalBindings, JSKIT_POSTGRESQL_DATABASE.optionalBindings);
  assert.deepEqual(piece('jskit').resourceDeclarations, []);
});

test('JSKIT Redis and bucket pieces declare the Env names JSKIT reads', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  const pieces = await listStackPieces({ projectRoot: root });
  const piece = (id) => pieces.find((entry) => entry.id === id);

  for (const id of ['redis', 'bucket']) {
    assert.deepEqual(piece(id).requires, [], id);
    assert.deepEqual(piece(id).resourceDeclarations, [], id);
  }
  assert.deepEqual(piece('jskit-redis').requires, ['jskit', 'redis']);
  assert.deepEqual(piece('jskit-redis').conflicts, []);
  assert.deepEqual(piece('jskit-redis').resourceDeclarations, [{
    id: 'redis',
    kind: 'redis',
    environmentAlternatives: [{ bindings: { url: 'REALTIME_REDIS_URL' }, preferred: true }],
  }]);
  assert.deepEqual(piece('jskit-bucket').requires, ['jskit', 'bucket']);
  assert.deepEqual(piece('jskit-bucket').conflicts, []);
  assert.deepEqual(piece('jskit-bucket').resourceDeclarations, [{
    id: 'files',
    kind: 'bucket',
    environmentAlternatives: [{
      bindings: {
        accessKeyId: 'JSKIT_STORAGE_S3_ACCESS_KEY_ID',
        bucket: 'JSKIT_STORAGE_S3_BUCKET',
        driver: 'JSKIT_STORAGE_DRIVER',
        endpoint: 'JSKIT_STORAGE_S3_ENDPOINT',
        region: 'JSKIT_STORAGE_S3_REGION',
        secretAccessKey: 'JSKIT_STORAGE_S3_SECRET_ACCESS_KEY',
      },
      allowEmpty: ['endpoint'],
      preferred: true,
    }],
  }]);
  for (const id of ['jskit-redis', 'jskit-bucket']) {
    assert.deepEqual(piece(id).environmentDefaults, [], `${id} leaves its values to the host`);
  }
});

test('a JSKIT app with a database adds Redis and a bucket into its Resources', async (t) => {
  const root = await testProject(t, { stack: ['jskit-postgresql'] });

  const result = await addStackPieces({ pieces: ['jskit-redis', 'jskit-bucket'], projectRoot: root });

  assert.deepEqual(result.components, [
    'nodejs', 'jskit', 'postgresql', 'jskit-postgresql', 'redis', 'jskit-redis', 'bucket', 'jskit-bucket',
  ]);
  assert.deepEqual(result.addedResources.map(({ component, id, kind }) => [component, id, kind]), [
    ['jskit-redis', 'redis', 'redis'],
    ['jskit-bucket', 'files', 'bucket'],
  ]);
  assert.match(result.summary, / Added resources `redis` \(`redis`\), `files` \(`bucket`\) to `## Resources`\.$/u);
  assert.deepEqual((await readStack(root)).resources.map(({ resource }) => resource.id), [
    'database', 'redis', 'files',
  ]);
});

test('matching project Stack files add to or override every prose field', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  const original = await readStack(root);
  await mkdir(path.join(root, 'genesis/stack'), { recursive: true });
  await writeFile(path.join(root, 'genesis/stack/nodejs.md'), `# Stack customization: nodejs

## Add

### Description

Project-specific Node context.

### Guidance

Project-specific Node guidance.

### Adoption

- Preserve the project's historical process metadata.

### Post-change

- Run the project's generated-client audit.

### Deslop

- Preserve the project's command registry.

## Override

### Description

Node.js as this project actually uses it.

### Guidance

Node.js guidance as this project actually uses it.

### Adoption

- Verify the project's exact executable contract.

### Post-change

- Rebuild the project's generated client.

### Deslop

- Keep project process ownership explicit.
`);

  const stack = await readStack(root);
  const [nodejs] = stack.components;
  assert.equal(nodejs.description, 'Node.js as this project actually uses it.\n\nProject-specific Node context.');
  assert.equal(nodejs.guidance, [
    'Node.js guidance as this project actually uses it.',
    'Project-specific Node guidance.',
  ].join('\n\n'));
  assert.equal(stack.guidance, `### \`nodejs\`\n\n${nodejs.guidance}`);
  assert.equal(nodejs.adoption, [
    '- Verify the project\'s exact executable contract.',
    '- Preserve the project\'s historical process metadata.',
  ].join('\n\n'));
  assert.equal(stack.adoption, `### \`nodejs\`\n\n${nodejs.adoption}`);
  assert.equal(nodejs.postChange, [
    '- Rebuild the project\'s generated client.',
    '- Run the project\'s generated-client audit.',
  ].join('\n\n'));
  assert.equal(stack.postChange, `### \`nodejs\`\n\n${nodejs.postChange}`);
  assert.equal(nodejs.deslop, [
    '- Keep project process ownership explicit.',
    '- Preserve the project\'s command registry.',
  ].join('\n\n'));
  assert.doesNotMatch(nodejs.deslop, /single-consumer helpers/u);
  assert.equal(
    stack.identityHash,
    original.identityHash,
    'Instructional prose does not stale concrete verification evidence',
  );
});

test('Post-change prose composes once in deterministic selected Stack order', async (t) => {
  const root = await testProject(t, { stack: ['vue'] });
  await mkdir(path.join(root, 'genesis/stack'), { recursive: true });
  await writeFile(path.join(root, 'genesis/stack/nodejs.md'), `# Stack customization: nodejs

## Add

### Post-change

- Run the Node.js post-change check.
`);
  await writeFile(path.join(root, 'genesis/stack/vue.md'), `# Stack customization: vue

## Add

### Post-change

- Run the Vue post-change check.
`);

  const stack = await readStack(root);
  assert.deepEqual(stack.components.map(({ id }) => id), ['nodejs', 'vue']);
  assert.equal(stack.postChange, [
    '### `nodejs`',
    '- Run the Node.js post-change check.',
    '### `vue`',
    '- Run the Vue post-change check.',
  ].join('\n\n'));
});

test('project Stack customization adds and overrides UI pass guidance', async (t) => {
  const root = await testProject(t, { stack: ['vue'] });
  await mkdir(path.join(root, 'genesis/stack'), { recursive: true });
  await writeFile(path.join(root, 'genesis/stack/vue.md'), `# Stack customization: vue

## Add

### UI pass

- Keep the project's brand illustrations.

## Override

### UI pass

- Follow the project's own Vuetify design system.
`);
  const stack = await readStack(root);
  const vue = stack.components.find(({ id }) => id === 'vue');
  assert.equal(vue.uiPass, [
    '- Follow the project\'s own Vuetify design system.',
    '- Keep the project\'s brand illustrations.',
  ].join('\n\n'));
  assert.equal(stack.uiPass, `### \`vue\`\n\n${vue.uiPass}`);
  const tasks = await inspectPromptTasks({ projectRoot: root });
  assert.equal(tasks.tasks.find(({ task }) => task === 'ui-pass').stackGuidance, true);
});

test('project Stack customization guides a pass its piece does not', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  // Every pass the piece leaves unguided (Deslop, which the piece guides, is customized above).
  const passes = PASSES.filter(({ field }) => field !== 'deslop');
  const before = await inspectPasses({ projectRoot: root });
  for (const { task } of passes) assert.equal(before.passes.find(({ id }) => id === task).stackGuidance, false, task);
  await mkdir(path.join(root, 'genesis/stack'), { recursive: true });
  await writeFile(path.join(root, 'genesis/stack/nodejs.md'), `# Stack customization: nodejs

## Add

${passes.map(({ section }) => `### ${section}\n\n- Check the import job too, for the ${section}.\n`).join('\n')}`);
  const stack = await readStack(root);
  const after = await inspectPasses({ projectRoot: root });
  for (const { task, section, field } of passes) {
    assert.equal(stack[field], `### \`nodejs\`\n\n- Check the import job too, for the ${section}.`, section);
    assert.equal(after.passes.find(({ id }) => id === task).stackGuidance, true, task);
  }
});

test('stack add preserves project Stack customizations', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  const relative = 'genesis/stack/nodejs.md';
  const customization = `# Stack customization: nodejs

## Add

### Guidance

Keep the project's established hydration boundary.
`;
  await mkdir(path.join(root, 'genesis/stack'), { recursive: true });
  await writeFile(path.join(root, relative), customization);

  await addStackPieces({ pieces: ['vue'], projectRoot: root });

  assert.equal(await readFile(path.join(root, relative), 'utf8'), customization);
  assert.match((await readStack(root)).guidance, /established hydration boundary/u);
});

test('project Stack customization must match the selected component', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  await mkdir(path.join(root, 'genesis/stack'), { recursive: true });
  await writeFile(path.join(root, 'genesis/stack/nodejs.md'), `# Stack customization: mysql

## Add

### Deslop

- This does not belong to Node.js.
`);
  await assert.rejects(
    readStack(root),
    (error) => error.code === 'STACK_PIECE_INVALID' && error.message.startsWith(
      'genesis/stack/nodejs.md: must be titled `# Stack customization: nodejs`, the component it is named for, not mysql.',
    ),
  );
  const result = await check({ projectRoot: root });
  assert.equal(result.stack, 'invalid');
  assert.match(result.diagnostics[0].message, /^genesis\/stack\/nodejs\.md: .* See Project customization in `genesis --help`\.$/u);
});

// The file is the project's own: each refusal names it, what to change, and where the grammar is.
test('a malformed project Stack customization is refused naming its file, the fix and the grammar', async () => {
  const { parseStackPieceCustomizationSource } = await import('../src/index/stack-piece.js');
  const file = 'genesis/stack/nodejs.md';
  const title = '# Stack customization: nodejs\n\n';
  const fields = ['Description', 'Guidance', 'Adoption', 'Post-change', ...PASSES.map(({ section }) => section)];
  const fieldList = `${fields.slice(0, -1).join(', ')}, or ${fields.at(-1)}`;
  for (const [source, fix] of [
    ['## Add\n\n### Guidance\n\nText.\n', 'needs exactly one title line, `# Stack customization: nodejs`.'],
    [`${title}${title}## Add\n\n### Guidance\n\nText.\n`, 'needs exactly one title line, `# Stack customization: nodejs`.'],
    [`${title}## Replace\n\n### Guidance\n\nText.\n`, '`## Replace` is not a customization section; use `## Override` or `## Add`.'],
    [`${title}## Add\n\n### Guidance\n\nText.\n\n## Add\n\n### Deslop\n\nText.\n`, 'has `## Add` twice; keep one, with each field below it once.'],
    [`${title}### Guidance\n\nText.\n`, '`### Guidance` must be below `## Override` or `## Add`.'],
    [`${title}## Override\n\n### Colours\n\nText.\n`, `\`### Colours\` is not a customization field; use ${fieldList}.`],
    [`${title}## Add\n\n### Guidance\n\nOne.\n\n### Guidance\n\nTwo.\n`, 'has `### Guidance` twice under `## Add`; merge them into one.'],
    [`${title}## Add\n\n### Guidance\n\n## Override\n\n### Deslop\n\nText.\n`, '`### Guidance` under `## Add` is empty; write its text below it or remove the heading.'],
    [`${title}# Notes\n\n## Add\n\n### Guidance\n\nText.\n`, 'Unknown customization heading `# Notes`: after its one `# Stack customization: <id>` title come only `## Override` and `## Add`, each with `### <field>` headings.'],
    [`${title}Use the brand colours.\n\n## Add\n\n### Guidance\n\nText.\n`, 'has text outside a field, "Use the brand colours."; put it below a `### <field>` heading in `## Override` or `## Add`.'],
    [`${title}## Add\n`, 'adds or overrides nothing; put `### <field>` text below `## Override` or `## Add`, or delete the file.'],
  ]) {
    assert.throws(
      () => parseStackPieceCustomizationSource(source, { expectedId: 'nodejs', path: file }),
      (error) => {
        assert.equal(error.code, 'STACK_PIECE_INVALID');
        assert.equal(error.message, `${file}: ${fix} See Project customization in \`genesis --help\`.`);
        assert.equal(error.details.path, file);
        return true;
      },
      source,
    );
  }
});

test('project Stack customization rejects malformed title-like headings', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  await mkdir(path.join(root, 'genesis/stack'), { recursive: true });
  await writeFile(path.join(root, 'genesis/stack/nodejs.md'), `# Stack customization: nodejs
# Stack customization: NOT-AN-ID

## Add

### Description

Project-specific Node context.
`);
  await assert.rejects(
    readStack(root),
    (error) => error.code === 'STACK_PIECE_INVALID' && /Unknown customization heading/u.test(error.message),
  );
});

test('retired construction commands are rejected instead of silently migrated', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs'],
    commands: [
      '- Prepare `dependencies`: `npm` `install`',
      '- Develop `server`: `npm` `start`',
      '- Verify `tests`: `npm` `test`',
    ],
    materializeContracts: false,
    syncSkills: false,
  });
  await assert.rejects(
    addStackPieces({ pieces: ['nodejs'], projectRoot: root }),
    (error) => error.code === 'STACK_VERIFICATION_INVALID' && /^Every Verification entry must use /u.test(error.message)
      && error.details.observed === '- Prepare `dependencies`: `npm` `install`',
  );
});

test('malformed generic resource declarations fail as Stack data', async () => {
  const source = `# Stack piece: broken

## Description

Broken resource.

## Requires

- Nothing.

## Resources

\`\`\`json genesis-resource
{"id":"database","kind":"mysql","environmentAlternatives":[{"required":["DB_HOST"],"preferred":true}]}
\`\`\`

## Deslop

- Keep it small.
`;
  const { parseStackPieceSource } = await import('../src/index/stack-piece.js');
  // `required` is no key of an environment alternative.
  assert.throws(
    () => parseStackPieceSource(source),
    (error) => error.code === 'STACK_PIECE_INVALID'
      && error.message === 'Stack resource database has an invalid environment alternative.',
  );
});

test('City region declarations reject ambiguous path ownership', async () => {
  const source = `# Stack piece: broken

## Description

Broken City regions.

## Requires

- Nothing.

## City regions

- Match \`source\` as \`Source\`: \`src/**\`
- Match \`nested\` as \`Nested\`: \`src/client/**\`
- Fallback \`other\` as \`Other\`
`;
  const { parseStackPieceSource } = await import('../src/index/stack-piece.js');
  assert.throws(
    () => parseStackPieceSource(source),
    (error) => error.code === 'STACK_PIECE_INVALID' && /must not overlap/u.test(error.message),
  );
});

test('City regions need distinct ids and prefixes and exactly one fallback, declared last, and one component owns them', async () => {
  const { composeStackCityPresentation, parseStackCityPresentationLines } = await import('../src/index/stack-city-presentation.js');
  const parse = (...lines) => parseStackCityPresentationLines(lines, { path: 'stack piece' });
  assert.deepEqual(parse('- Match `source` as `Source`: `src/**`', '- Fallback `other` as `Other`').regions.map(({ id, fallback }) => [id, fallback]), [['source', false], ['other', true]]);
  for (const [lines, message] of [
    [['- Fallback `other` as `Other`', '- Match `source` as `Source`: `src/**`'], '## City regions fallback must be the final declaration.'],
    [['- Fallback `other` as `Other`', '- Fallback `rest` as `Rest`'], '## City regions fallback must be the final declaration.'],
    [['- Match `source` as `Source`: `src/**`'], '## City regions requires exactly one final fallback.'],
    [['- Match `source` as `Source`: `src/**`', '- Match `source` as `Library`: `lib/**`', '- Fallback `other` as `Other`'], '## City regions contains a duplicate region id.'],
    [['- Match `source` as `Source`: `src/**`', '- Fallback `source` as `Other`'], '## City regions contains a duplicate region id.'],
    [['- Match `source` as `Source`: `src/**`', '- Match `library` as `Library`: `src/**`', '- Fallback `other` as `Other`'], '## City regions contains a duplicate path prefix.'],
  ]) {
    assert.throws(() => parse(...lines), { code: 'STACK_PIECE_INVALID', message }, lines.join(' / '));
  }
  const component = (id, regions) => ({ id, cityExclusions: [], cityRegions: regions ? parse('- Fallback `other` as `Other`').regions : [] });
  assert.deepEqual(composeStackCityPresentation([component('plain'), component('owner', true)]).regions.map(({ id, component: owner }) => [id, owner]), [['other', 'owner']]);
  assert.throws(() => composeStackCityPresentation([component('first', true), component('plain'), component('second', true)]),
    { code: 'STACK_CITY_PRESENTATION_AMBIGUOUS', message: 'Stack components first, second declare competing City presentation contracts.' });
});

// Each refusal is its own subtest, so one run shows every declaration that is no longer refused.
test('City regions refuse unsafe prefixes and globs, malformed ids, empty titles and unknown entries', async (t) => {
  const { parseStackCityPresentationLines } = await import('../src/index/stack-city-presentation.js');
  for (const [lines, message] of [
    ...['/src', 'src/../lib', 'src*', 'src//lib', 'src\\lib'].map((prefix) => [[`- Match \`source\` as \`Source\`: \`${prefix}/**\``, '- Fallback `other` as `Other`'],
      '## City regions match paths must be canonical project-relative prefixes.']),
    ...['/tmp/**', 'a/***', 'a\\b', 'a/./b', 'a/?'].map((pattern) => [[`- Ignore \`${pattern}\``, '- Fallback `other` as `Other`'],
      '## City regions ignore patterns must be canonical project-relative globs using only * and ** wildcards.']),
    [['- Match `Source` as `Source`: `src/**`', '- Fallback `other` as `Other`'], '## City regions ids must use lowercase letters, digits, and single hyphens.'],
    [['- Fallback `other--rest` as `Other`'], '## City regions ids must use lowercase letters, digits, and single hyphens.'],
    [['- Match `source` as ` `: `src/**`', '- Fallback `other` as `Other`'], '## City regions titles must not be empty.'],
    [['- Region `source` at `src/**`', '- Fallback `other` as `Other`'], '## City regions entries must use Ignore with a glob, Match with an id, title, and path/**, or one final Fallback.'],
  ]) {
    await t.test(lines[0], () => {
      assert.throws(() => parseStackCityPresentationLines(lines, { path: 'stack piece' }), { code: 'STACK_PIECE_INVALID', message });
    });
  }
});

// A City glob is project text matched against every indexed path, so it must match in time that grows with the path
// and the pattern, not with the path's length raised to the number of `**`: five `**` against a 170-character name took
// over 10 s as a regular expression. `*` stays within one folder, `**/` is any number of whole folders, any other
// `**` is any text.
test('City globs keep their meaning and match a crafted pattern in linear time', async () => {
  const { cityPathExcluded } = await import('../src/index/stack-city-presentation.js');
  const started = Date.now();
  assert.equal(cityPathExcluded('a'.repeat(170), ['**a**a**a**a**b']), false);
  assert.ok(Date.now() - started < 2000, `matched in ${Date.now() - started} ms`);
  for (const [pattern, matched, unmatched] of [
    ['examples/**', ['examples/a.js', 'examples/a/b/c.js', 'examples/'], ['examples', 'src/examples/a.js']],
    ['**/test/**', ['test/a.js', 'src/test/a/b.js'], ['src/tests/a.js', 'test', 'src//test/a.js']],
    ['**/*.test.*', ['a.test.js', 'src/lib/a.test.js'], ['src/a.test', 'test/a.js']],
    ['src/*.js', ['src/a.js', 'src/.js'], ['src/lib/a.js', 'src/a.jsx']],
    ['**.md', ['README.md', 'docs/a/b.md'], ['README.mdx']],
    ['a**b', ['ab', 'a/x/b'], ['a/x/bc']],
    ['docs/**/*.md', ['docs/a.md', 'docs/x/y/a.md'], ['docs/x/a.mdx', 'src/docs/a.md']],
    ['file.(1)+$', ['file.(1)+$'], ['fileX(1)+$', 'file.11$']],
  ]) {
    for (const filePath of matched) assert.equal(cityPathExcluded(filePath, [pattern]), true, `${pattern} matches ${filePath}`);
    for (const filePath of unmatched) assert.equal(cityPathExcluded(filePath, [pattern]), false, `${pattern} misses ${filePath}`);
  }
});

test('City presentation rejects ambiguous or unsafe exclusion declarations', async () => {
  const { parseStackPieceSource } = await import('../src/index/stack-piece.js');
  const source = (cityRegions) => `# Stack piece: broken

## Description

Broken City presentation.

## Requires

- Nothing.

## City regions

${cityRegions}
`;
  for (const [cityRegions, message] of [
    ['- Match `source` as `Source`: `src/**`\n- Ignore `**/*.test.*`\n- Fallback `other` as `Other`', /Ignore entries must precede Match and Fallback entries/u],
    ['- Ignore `../tests/**`\n- Fallback `other` as `Other`', /ignore patterns must be canonical project-relative globs/u],
    ['- Ignore `**/*.test.*`\n- Ignore `**/*.test.*`\n- Fallback `other` as `Other`', /duplicate ignore pattern/u],
  ]) {
    assert.throws(
      () => parseStackPieceSource(source(cityRegions)),
      (error) => error.code === 'STACK_PIECE_INVALID' && message.test(error.message),
      cityRegions,
    );
  }
});

// One selection of two components that declare the same resource id follows the rule two selections follow: a
// same-kind id is written once, and another kind refuses naming both components.
test('one selection of components sharing a resource id writes it once, or refuses another kind naming both', async (t) => {
  const root = await testProject(t, { stack: [], syncSkills: false });
  const added = await addStackPieces({ pieces: ['jskit-mysql', 'laravel-mysql'], projectRoot: root });
  const resources = parseStackResourceLines(
    resourcesSection(await readFile(path.join(root, 'genesis/stack.md'), 'utf8')).split('\n'),
    { path: 'genesis/stack.md' },
  );
  assert.deepEqual(resources.map(({ id, kind }) => [id, kind]), [['database', 'mysql']]);
  assert.deepEqual(added.addedResources.map(({ component, id }) => [component, id]), [['jskit-mysql', 'database']]);

  const other = await testProject(t, { stack: [], syncSkills: false });
  await assert.rejects(
    addStackPieces({ pieces: ['jskit-mysql', 'django-postgresql'], projectRoot: other }),
    (error) => error.code === 'STACK_RESOURCE_CONFLICT'
      && /`jskit-mysql`/u.test(error.message) && /`django-postgresql`/u.test(error.message),
  );
});

// A catalogue release can give two selected components conflicting defaults; the project adopted neither, so reading
// its Stack goes on, with the proposal pending, and only adopting it refuses.
test('conflicting Environment defaults a project has not adopted stay a pending proposal on read', async () => {
  const { projectOwnedStackContracts } = await import('../src/index/stack-project-contracts.js');
  const component = (id, value) => ({
    id, requires: [], resources: [], environmentFiles: [], verificationCommands: [], extensions: [],
    environmentDefaults: [{ name: 'DB_CLIENT', value }],
  });
  const read = projectOwnedStackContracts({
    components: [component('first', 'mysql2'), component('second', 'pg')],
    knownSectionNames: new Set(['Components']),
    sections: new Map([['Components', []]]),
  });
  assert.equal(read.environmentDefaultLines, null);
  assert.deepEqual(read.pendingSections.map(({ name }) => name), ['Environment defaults']);
});

// 24 Dec 2026 (test pass): no test read what the preparation prompt says when the components propose no contract.
test('a selection whose components propose no contract asks for the real ones, or, beside a decision, names none other', async () => {
  const { renderStackPreparationPrompt } = await import('../src/index/stack-project-contracts.js');
  const contracts = (prompt) => prompt.slice(prompt.indexOf('## Project contracts to satisfy'));
  const none = renderStackPreparationPrompt({ components: [{ id: 'nodejs' }], newlySelected: ['nodejs'] });
  assert.equal(contracts(none), '## Project contracts to satisfy\n\nNo operation contract was proposed by these components. '
    + 'Inspect the application you are creating and declare only its real setup, verification, output, and other consumer '
    + 'operations before calling it ready.');
  const decision = { details: { proposals: [{ source: 'first', lines: ['- One.'] }, { source: 'second', lines: ['- Two.'] }] } };
  const decided = renderStackPreparationPrompt({ components: [{ id: 'first' }, { id: 'second' }], unresolvedSections: [{ name: 'Guidance', diagnostic: decision }] });
  assert.equal(contracts(decided), '## Project contracts to satisfy\n\nNo other operation contract was proposed by these components.');
});

test('a project resource missing its inputs is named as the project\'s, never as a component\'s', () => {
  const [resource] = parseStackResourceLines(resourceBlock(JSKIT_POSTGRESQL_DATABASE), { path: 'genesis/stack.md' });
  const [missing] = missingStackResources({ environment: {}, resources: [{ component: 'project', resource }] });
  assert.match(missing.message, /^The project's `database` resource needs /u);
  assert.doesNotMatch(missing.message, /Stack component project/u);
});

test('a malformed project Resources section is refused as the project Stack, not as a Stack piece', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs'], materializeContracts: false, syncSkills: false, resources: ['not a resource'],
  });
  await assert.rejects(readStack(root), (error) => error.code === 'STACK_RESOURCES_INVALID'
    && error.details.path === 'genesis/stack.md');
});

// stack-refusals.test.js refuses the grammar inside a section; these are the refusals of the file's shape.
test('genesis/stack.md needs exactly one Stack title and a Components section', async (t) => {
  const root = await testProject(t, { stack: [], stackPackages: [], syncSkills: false });
  const location = path.join(root, 'genesis/stack.md');
  for (const [source, message] of [
    ['## Components\n', 'genesis/stack.md needs exactly one `# Stack` title.'],
    ['# Stack\n\n# Stack\n\n## Components\n', 'genesis/stack.md needs exactly one `# Stack` title.'],
    ['# Stack\n\n## Stack packages\n- `genesis-stack`\n', 'genesis/stack.md needs one `## Components` section.'],
  ]) {
    await writeFile(location, source);
    await assert.rejects(readStack(root), { code: 'STACK_INVALID', message }, source);
    await assert.rejects(addStackPieces({ pieces: ['nodejs'], projectRoot: root }), { code: 'STACK_INVALID', message }, source);
    assert.equal(await readFile(location, 'utf8'), source, 'a refused Stack is left as the project wrote it');
  }
});

test('a project Verification of - Nothing. declares no commands, as every other contract section may', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs', 'express'], materializeContracts: false, syncSkills: false, commands: ['- Nothing.'],
  });
  const stack = await readStack(root);
  assert.deepEqual(stack.verificationCommands, []);
  assert.equal(stack.pendingSections.some(({ name }) => name === 'Verification'), false);
});

test('repeating a selection that only refreshes Agent Skill copies says so', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  await rm(path.join(root, '.agents/skills/genesis-project'), { recursive: true, force: true });
  const repeated = await addStackPieces({ pieces: ['nodejs'], projectRoot: root });
  assert.equal(repeated.status, 'updated');
  assert.ok(repeated.changedFiles.some((file) => file.startsWith('.agents/skills/genesis-project/')), repeated.changedFiles);
  assert.doesNotMatch(repeated.summary, /Agent Skill is already selected/u);
  assert.match(repeated.summary, /Refreshed Agent Skill copies: genesis-project/u);
});
