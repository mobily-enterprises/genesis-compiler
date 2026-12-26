import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { parse as parseYaml } from 'yaml';

import * as api from '../src/index.js';

test('public surface is prompt generation plus deterministic project operations', () => {
  assert.deepEqual(Object.keys(api).sort(), [
    'ARCHITECTURE_OBSERVATIONS_SCHEMA',
    'CALL_WEB_SCHEMA',
    'CITY_SCHEMA_VERSION',
    'GENESIS_CONTRACTS',
    'HOST_CONTEXT_MAX_BYTES',
    'HOST_CONTEXT_RESOLVER_DATA_ENV',
    'HOST_CONTEXT_RESOLVER_ENV',
    'MACHINE_CITY_SCHEMA',
    'PASS_RUN_SCHEMA',
    'PROGRAM_CITY_SCHEMA',
    'PROMPT_TASKS',
    'SESSION_CONTEXT_INSTALLED_ENV',
    'SOURCE_EXPLANATION_PROMPT_VERSION',
    'abandonPass',
    'addPassFinding',
    'addScreen',
    'addStack',
    'adoptProject',
    'applyBreak',
    'applyTemplate',
    'boundedHostContext',
    'breakStatus',
    'changedScreenshots',
    'check',
    'checkPassFinding',
    'connectArchitectureObservations',
    'dismissPassFinding',
    'finishPass',
    'generatePrompt',
    'getContext',
    'handoverScreenshots',
    'indexCodebase',
    'initialize',
    'inspectAgentIntegrations',
    'inspectChanges',
    'inspectClaudeHooks',
    'inspectCollaboration',
    'inspectDerivedArtifacts',
    'inspectEngineering',
    'inspectEnvironment',
    'inspectOpenCodePlugin',
    'inspectPassRun',
    'inspectPasses',
    'inspectProject',
    'inspectProjectFormat',
    'inspectPromptTasks',
    'inspectSkills',
    'inspectStackSection',
    'inspectStackSections',
    'inspectSubsystems',
    'inspectTests',
    'inspectVerification',
    'installCodex',
    'installParsers',
    'listEngineeringProfiles',
    'listParsers',
    'listScreens',
    'listScreenshots',
    'listStackPieces',
    'listTemplates',
    'logPassRunEvent',
    'markViewed',
    'mergeArchitectureObservations',
    'migrate',
    'parserEnvironment',
    'passQueue',
    'passQueueAdd',
    'passQueueClear',
    'passQueueNext',
    'passReviewPrompt',
    'passStatus',
    'projectSessionContext',
    'projectTurnContext',
    'pruneScreenshots',
    'readCallWeb',
    'recordPassDone',
    'revertBreak',
    'runWithBreak',
    'screenshotPath',
    'setCollaboration',
    'setEngineeringProfile',
    'setPassFiles',
    'setProcessStarter',
    'sourceExplanationGuidance',
    'sourceExplanationReviewGuidance',
    'startPass',
    'syncAgentIntegrations',
    'syncClaudeHooks',
    'syncOpenCodePlugin',
    'syncSkills',
    'takeScreenshots',
    'tickPassFiles',
    'validateArchitectureFacts',
    'validateArchitectureObservations',
    'validateCallWeb',
    'validateCityDocument',
    'verify',
    'verifyParsers',
    'verifyPass',
    'withTrustedGitRepository',
    'writePassStep',
  ]);
});

test('package manifest publishes prompts, skills, and the shared structural index engine', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.dependencies['@ast-grep/napi'], '^0.45.1');
  assert.equal(Object.keys(manifest.dependencies).some((name) => name.startsWith('@ast-grep/lang-')), false);
  assert.equal(manifest.files.includes('docs/parsers.md'), true);
  assert.equal(Object.keys(manifest.dependencies).some((name) => name.startsWith('@jskit-ai/')), false);
  assert.equal(Object.hasOwn(manifest.dependencies, 'genesis-stack'), false);
  assert.equal(Object.hasOwn(manifest, 'jskit'), false);
  assert.equal(manifest.files.includes('package.descriptor.mjs'), false);
  assert.equal(manifest.files.includes('.agents/plugins/marketplace.json'), true);
  assert.equal(manifest.files.includes('plugins/genesis'), true);
  assert.equal(manifest.files.includes('plugins/opencode'), true);
  assert.equal(manifest.files.includes('profiles'), true);
  assert.equal(manifest.files.includes('skills'), true);
  assert.equal(manifest.files.includes('CHANGELOG.md'), true);
  assert.equal(manifest.files.includes('stacks/pieces'), false);
  assert.equal(manifest.files.includes('docs/preview-identity-command.md'), false);
  assert.deepEqual(manifest.files.filter((entry) => entry.startsWith('prompts/')).sort(), [
    'prompts/adopt.txt',
    'prompts/blueprint.txt',
    'prompts/data-pass.txt',
    'prompts/describe.txt',
    'prompts/deslop.txt',
    'prompts/identity-pass.txt',
    'prompts/master-pass.txt',
    'prompts/pass-ledger.txt',
    'prompts/pass-report.txt',
    'prompts/pass-screenshots.txt',
    'prompts/program.txt',
    'prompts/quality-pass.txt',
    'prompts/review.txt',
    'prompts/security-pass.txt',
    'prompts/speed-pass.txt',
    'prompts/start-existing-uninitialized.txt',
    'prompts/start-existing.txt',
    'prompts/start-new.txt',
    'prompts/start.txt',
    'prompts/test-pass.txt',
    'prompts/ui-masterclass-pass.txt',
    'prompts/ui-pass.txt',
    'prompts/ux-pass.txt',
    'prompts/work.txt',
  ]);
});

// 20 Dec 2026: the Master pass skill sent agents to docs/passes.md, which the published package did not ship. Every doc
// a shipped skill, prompt or doc names is shipped with it.
test('every doc a shipped skill, prompt or doc points to is in the package', async () => {
  const { readdir } = await import('node:fs/promises');
  const { files } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const shipped = (file) => files.some((entry) => file === entry || file.startsWith(`${entry.replace(/\/$/u, '')}/`));
  const sources = [
    ...(await readdir(new URL('../prompts/', import.meta.url))).map((name) => `prompts/${name}`),
    ...(await readdir(new URL('../skills/', import.meta.url), { recursive: true })).filter((name) => name.endsWith('.md')).map((name) => `skills/${name}`),
    ...files.filter((entry) => entry.startsWith('docs/')),
  ];
  const missing = [];
  for (const source of sources) {
    const text = await readFile(new URL(`../${source}`, import.meta.url), 'utf8');
    for (const [doc] of text.matchAll(/docs\/[a-z0-9-]+\.md/gu)) if (!shipped(doc)) missing.push(`${doc} (named in ${source})`);
    // A shipped doc's relative links name docs beside it.
    if (source.startsWith('docs/')) {
      for (const [, name] of text.matchAll(/\]\(([a-z0-9-]+\.md)(?:#[^)]*)?\)/gu)) if (!shipped(`docs/${name}`)) missing.push(`docs/${name} (linked from ${source})`);
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});

// 24 Dec 2026: the catalog's own tests ran in no gate: the root `npm test` (what Verify and the Stack's Verification run)
// named only test/, and Publish ran that same suite a second time. The root suite now names the catalog's tests, and
// Publish relies on Verify having passed on the commit. Where the tests are is said once, in test/run.js (test/run.test.js).
test('the root test script runs the catalog tests, and Publish does not run the suite again', async () => {
  const { scripts } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(scripts.test, 'node test/run.js');
  const publish = await readFile(new URL('../.github/workflows/publish.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(publish, /npm test|node --test/u);
  const verify = await readFile(new URL('../.github/workflows/verify.yml', import.meta.url), 'utf8');
  assert.match(verify, /run: npm test\n/u);
});

// 26 Dec 2026 (security pass): the Publish job holds `id-token: write`, so whatever runs in it can mint an npm publish
// credential. The tests below keep what runs there to what this repository names.
async function workflows() {
  const found = {};
  for (const name of ['publish.yml', 'verify.yml']) {
    const text = await readFile(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');
    found[name] = { text, steps: Object.values(parseYaml(text).jobs).flatMap((job) => job.steps) };
  }
  return found;
}

// Publish's script interpolated `${{ inputs.dry_run }}` into its shell source, so the expression's value became code.
// Expressions now reach a script only through `env:`, as GitHub's script-injection guidance says.
test('workflow scripts take no ${{ }} expression into their source', async () => {
  for (const [name, { steps }] of Object.entries(await workflows())) {
    for (const step of steps) {
      if (step.run !== undefined) assert.doesNotMatch(step.run, /\$\{\{/u, `${name}: an expression inside run: (${step.name}); pass it through env:`);
    }
  }
});

// Both workflows took their actions by tag, which the action's owner (or whoever takes over its repository) can move
// to other code. Each is now its full commit SHA, the exact tag in a comment; the release tool Publish fetches at run
// time is an exact version (npm never republishes one).
test('workflows pin every action to a commit SHA and the release tool to an exact version', async () => {
  const found = await workflows();
  for (const [name, { text, steps }] of Object.entries(found)) {
    for (const step of steps) {
      if (step.uses !== undefined) assert.match(step.uses, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/u, `${name}: ${step.uses} is not pinned to a commit SHA`);
    }
    for (const [line] of text.matchAll(/^.*\buses:.*$/gmu)) assert.match(line, /@[0-9a-f]{40} # v\d+\.\d+\.\d+$/u, `${name}: ${line.trim()} names no exact tag`);
  }
  const npx = [...found['publish.yml'].text.matchAll(/\bnpx\b[^\n)]*/gu)].map(([call]) => call);
  assert.ok(npx.length > 0);
  for (const call of npx) assert.match(call, /^npx --yes @?[\w./-]+@\d+\.\d+\.\d+ /u, `publish.yml: ${call} is not an exact version`);
});

// Publish restored setup-node's npm cache, which any workflow's run on main can write: a poisoned cache would
// feed the job that can publish. Publish installs from the registry; Verify, which holds no credential, keeps its cache.
test('the publish job restores no cache', async () => {
  const found = await workflows();
  assert.deepEqual(found['publish.yml'].steps.filter((step) => step.with?.cache !== undefined).map((step) => step.name), []);
  assert.ok(found['verify.yml'].steps.some((step) => step.with?.cache === 'npm'));
});

// 26 Dec 2026 (review): Publish ran `npm ci` with dependency install scripts (package-lock.json has dependencies with
// hasInstallScript), so a compromised dependency's postinstall could mint the job's OIDC token and publish. The release
// tool packs and uploads files and the packages declare no lifecycle script, so nothing there needs an install script.
test('the publish job installs dependencies without their install scripts', async () => {
  const installs = (await workflows())['publish.yml'].steps.filter((step) => /\bnpm (?:ci|install|i)\b/u.test(step.run ?? ''));
  assert.ok(installs.length > 0);
  for (const step of installs) assert.match(step.run, /^npm ci --ignore-scripts$/u, step.name);
});
