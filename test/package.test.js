import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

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
    'addStack',
    'adoptProject',
    'applyTemplate',
    'boundedHostContext',
    'check',
    'connectArchitectureObservations',
    'generatePrompt',
    'getContext',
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
    'listStackPieces',
    'listTemplates',
    'logPassRunEvent',
    'mergeArchitectureObservations',
    'migrate',
    'parserEnvironment',
    'projectSessionContext',
    'projectTurnContext',
    'readCallWeb',
    'recordPassDone',
    'setCollaboration',
    'setEngineeringProfile',
    'setProcessStarter',
    'sourceExplanationGuidance',
    'sourceExplanationReviewGuidance',
    'syncAgentIntegrations',
    'syncClaudeHooks',
    'syncOpenCodePlugin',
    'syncSkills',
    'validateArchitectureFacts',
    'validateArchitectureObservations',
    'validateCallWeb',
    'validateCityDocument',
    'verify',
    'verifyParsers',
    'withTrustedGitRepository',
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
    'prompts/pass-deep.txt',
    'prompts/pass-report.txt',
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
