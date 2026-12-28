import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  generatePrompt,
  inspectCollaboration,
  projectSessionContext,
  setCollaboration,
} from '../src/index.js';
import { checkProject } from '../src/index/check.js';
import { COLLABORATION_SKELETON_SOURCE, parseCollaborationSource } from '../src/index/collaboration.js';
import { testProject } from './helpers.js';

test('collaboration inspection owns the portable choices and default expansions', async (t) => {
  const root = await testProject(t);
  const result = await inspectCollaboration({ projectRoot: root });

  assert.equal(result.contract, 'genesis.collaboration.v1');
  assert.equal(result.tone, 'encouraging');
  assert.equal(result.responseLength, 'concise');
  assert.equal(result.experience, 'comfortable');
  assert.equal(result.explanationStyle, 'concise');
  assert.equal(result.longChecks, null);
  assert.equal(result.requirements, '');
  assert.deepEqual(result.choices.tone.map(({ id }) => id), [
    'encouraging',
    'playful',
    'direct',
    'military',
  ]);
  assert.deepEqual(result.choices.tone.map(({ name }) => name), [
    'Encouraging',
    'Playful and cheeky',
    'Direct',
    'Crisp and military',
  ]);
  assert.deepEqual(result.choices.longChecks.map(({ id, name }) => [id, name]), [
    ['conservative', 'Conservative'],
    ['normal', 'Normal'],
  ]);
  assert.match(result.guidance, /without empty praise/u);
  assert.match(result.guidance, /Apply the configured tone, response length, assumed experience, and explanation style/u);
  assert.match(result.guidance, /including progress updates and final responses/u);
  assert.match(result.guidance, /Match technical depth and terminology to the configured experience level/u);
  assert.match(result.guidance, /Do not announce that you are following project, UI, Stack, or Agent Skill guidance/u);
  assert.match(result.guidance, /unsolicited assurances about unrelated behavior staying unchanged/u);
  assert.doesNotMatch(result.guidance, /Additional project-specific/u);
});

test('collaboration mutation is atomic, idempotent, and preserves authored requirements', async (t) => {
  const root = await testProject(t);
  const selected = await setCollaboration({
    projectRoot: root,
    tone: 'direct',
    responseLength: 'balanced',
    experience: 'expert',
    explanationStyle: 'conclusions',
    requirements: '- Be candid, but never use empty praise.\n- Lead with the outcome.',
  });
  const repeated = await setCollaboration({
    projectRoot: root,
    tone: 'direct',
    responseLength: 'balanced',
    experience: 'expert',
    explanationStyle: 'conclusions',
    requirements: '- Be candid, but never use empty praise.\n- Lead with the outcome.',
  });
  const source = await readFile(path.join(root, 'genesis/collaboration.md'), 'utf8');

  assert.equal(selected.status, 'updated');
  assert.equal(repeated.status, 'unchanged');
  assert.deepEqual(selected.changedFiles, ['genesis/collaboration.md']);
  assert.match(source, /- `direct`/u);
  assert.match(source, /- Be candid, but never use empty praise\./u);
  assert.match(selected.guidance, /Additional project-specific collaboration requirements:\n- Be candid/u);
  assert.match(selected.guidance, /including progress updates and final responses/u);
  assert.match(selected.guidance, /Be direct, calm, and matter-of-fact/u);
  assert.match(selected.guidance, /Use a balanced amount of detail/u);
  assert.match(selected.guidance, /Assume the user is an expert/u);
  assert.match(selected.guidance, /Lead with conclusions and omit rationale/u);
  assert.doesNotMatch(selected.guidance, /Be warm, encouraging|Keep responses concise/u);
});

test('configured technical depth reaches both session guidance and standalone prompts', async (t) => {
  const root = await testProject(t, { stack: [] });
  const levels = [
    ['beginner', 'Assume the user is new to software development'],
    ['comfortable', 'Assume the user is comfortable with ordinary software concepts'],
    ['expert', 'Assume the user is an expert'],
  ];
  for (const [experience, expected] of levels) {
    await setCollaboration({ projectRoot: root, experience });
    const session = await projectSessionContext({ projectRoot: root });
    const prompt = await generatePrompt({ projectRoot: root });
    for (const output of [session.output, prompt.prompt]) {
      assert.ok(output.includes(expected));
      assert.match(output, /Match technical depth and terminology to the configured experience level/u);
      assert.match(output, /including progress updates and final responses/u);
      for (const [other, guidance] of levels) {
        if (other !== experience) assert.equal(output.includes(guidance), false);
      }
    }
  }
});

test('collaboration grammar rejects unknown choices and structure-breaking requirements', async (t) => {
  const root = await testProject(t);
  await assert.rejects(
    setCollaboration({ projectRoot: root, tone: 'flattering' }),
    (error) => error.code === 'COLLABORATION_INVALID',
  );
  await assert.rejects(
    setCollaboration({ projectRoot: root, requirements: '## Injected section\nDo something else.' }),
    (error) => error.code === 'COLLABORATION_INVALID',
  );
  assert.throws(
    () => parseCollaborationSource('# Collaboration approach\n'),
    (error) => error.code === 'COLLABORATION_INVALID',
  );

  const before = await readFile(path.join(root, 'genesis/collaboration.md'), 'utf8');
  await writeFile(path.join(root, 'genesis/collaboration.md'), before.replace('`concise`', '`verbose`'));
  await assert.rejects(
    inspectCollaboration({ projectRoot: root }),
    (error) => error.code === 'COLLABORATION_INVALID',
  );
});

test('the collaboration file needs one title and each known section once, with nothing outside them', () => {
  const skeleton = COLLABORATION_SKELETON_SOURCE;
  const title = 'genesis/collaboration.md needs exactly one `# Collaboration approach` title.';
  const cases = [
    [skeleton.replace('# Collaboration approach\n', ''), title],
    [`${skeleton}\n# Collaboration approach\n`, title],
    [`${skeleton}\n## Tone\n\n- \`direct\`\n`, 'Duplicate collaboration section: Tone.'],
    [skeleton.replace('# Collaboration approach\n', '# Collaboration approach\nStray text.\n'),
      'genesis/collaboration.md contains content outside a collaboration section.'],
    [`${skeleton}\n## Extra\n\n- \`x\`\n`,
      'genesis/collaboration.md needs only Tone, Response length, Assumed experience, Explanation style, optional Long checks, and Project requirements sections.'],
  ];
  const outcome = (source) => {
    try {
      return `accepted with tone ${parseCollaborationSource(source).tone}`;
    } catch (error) {
      return `${error.code}: ${error.message}`;
    }
  };
  assert.deepEqual(cases.map(([source]) => outcome(source)), cases.map(([, message]) => `COLLABORATION_INVALID: ${message}`));
  assert.equal(outcome(skeleton), 'accepted with tone encouraging');
});

// A heading line is project text, so it is read in time that grows with it: `## a`, 60 000 spaces and a letter took
// about 4 s a line, as `^##\s+(.+?)\s*$` retried its trailing `\s*` at every space.
test('collaboration headings of 60 000 spaces are read in linear time', () => {
  const started = Date.now();
  let refusal;
  try { parseCollaborationSource(`${COLLABORATION_SKELETON_SOURCE}\n${Array.from({ length: 4 }, (_, index) => `## a${' '.repeat(60_000)}b${index}`).join('\n')}\n`); } catch (error) { refusal = error; }
  assert.ok(Date.now() - started < 2000, `read in ${Date.now() - started} ms`);
  assert.equal(refusal?.code, 'COLLABORATION_INVALID');
});

// 24 Dec 2026 (review, owner's answer to question 12): a `#` comment inside a fenced code block is code, not a heading.
test('collaboration requirements keep `#` lines inside fenced code and refuse headings outside it', async (t) => {
  const fenced = '- Show commands as:\n\n```sh\n# a shell comment\n## another\ngenesis check\n```';
  const root = await testProject(t);
  const updated = await setCollaboration({ projectRoot: root, requirements: fenced });
  assert.equal(updated.requirements, fenced);
  assert.equal((await inspectCollaboration({ projectRoot: root })).requirements, fenced);
  await assert.rejects(
    setCollaboration({ projectRoot: root, requirements: `${fenced}\n\n### After the block` }),
    (error) => error.code === 'COLLABORATION_INVALID' && /cannot contain Markdown headings/u.test(error.message),
  );
});

const LONG_CHECKS_QUESTION = 'The project has not chosen how agents handle long checks such as test suites and builds. Ask the person once, early, before running the first long check, which option they want:\n'
  + '- `conservative`: Saves the most tokens; results arrive only when each check ends.\n'
  + '- `normal`: Reacts sooner, uses more tokens.\n'
  + 'Record the answer with `genesis collaboration set encouraging concise comfortable concise <conservative|normal>`. Until the person answers, use `conservative`: Run each long check as one command, never detached, bounded by a time limit,';
const LONG_CHECKS_CHOICES = [
  // The owner, 3 Dec 2026: a long check's log is watched for a stall in either mode, and a stalled run is stopped by its own
  // process id and investigated, never waited on.
  ['conservative', 'While it runs, follow no progress and report nothing, but a log quiet far longer than its work needs means it stalled: stop it by the process id you started, never by name, find why and report what its log showed; never wait on it. Pass this on to any agent you delegate checks to.'],
  ['normal', "You may follow a long check's progress while it runs and stop a clearly broken run early. A log quiet far longer than its work needs means it stalled: stop it by the process id you started, never by name, find why and report what its log showed; never wait on it."],
];

test('an unset Long checks choice asks the person and stays unset until chosen', async (t) => {
  const root = await testProject(t, { stack: [] });
  const file = path.join(root, 'genesis/collaboration.md');
  const before = await readFile(file, 'utf8');
  assert.doesNotMatch(before, /Long checks/u);

  const session = await projectSessionContext({ projectRoot: root });
  const prompt = await generatePrompt({ projectRoot: root });
  for (const output of [session.output, prompt.prompt]) {
    assert.ok(output.includes(`## Long checks\n\n${LONG_CHECKS_QUESTION}`));
    assert.ok(output.includes(LONG_CHECKS_CHOICES[0][1]));
    assert.equal(output.includes(LONG_CHECKS_CHOICES[1][1]), false);
  }

  const rewritten = await setCollaboration({ projectRoot: root, tone: 'direct' });
  assert.equal(rewritten.longChecks, null);
  assert.doesNotMatch(await readFile(file, 'utf8'), /Long checks/u);
  assert.match(rewritten.guidance, /genesis collaboration set direct concise comfortable concise <conservative\|normal>/u);
});

test('a chosen Long checks option reaches session guidance and prompts without the question or a contradicting baseline', async (t) => {
  const root = await testProject(t, { stack: [] });
  for (const [longChecks, expected] of LONG_CHECKS_CHOICES) {
    const selected = await setCollaboration({ projectRoot: root, longChecks });
    const source = await readFile(path.join(root, 'genesis/collaboration.md'), 'utf8');
    const session = await projectSessionContext({ projectRoot: root });
    const prompt = await generatePrompt({ projectRoot: root });
    const chosen = selected.choices.longChecks.find(({ id }) => id === longChecks);
    assert.equal(selected.longChecks, longChecks);
    assert.match(source, new RegExp(`## Explanation style\n\n- \`concise\`\n\n## Long checks\n\n- \`${longChecks}\`\n\n## Project requirements`, 'u'));
    for (const output of [session.output, prompt.prompt]) {
      assert.ok(output.includes(`## Long checks\n\n${chosen.guidance}`));
      assert.ok(output.includes(expected));
      assert.match(output, /Bound each long check by a time limit/u);
      // Whatever the choice, a long check stays in the session, and the whole suite runs once, at the end.
      assert.match(output, /write its full output and exit status to a local file; never detach it without a way to follow and stop it\./u);
      assert.match(output, /Run the whole suite or other broad checks once, at the end, as project policy says: a pass, or work left running, runs it as its final check without asking; other work asks the person's explicit OK once its focused checks pass, saying what will run and how long\./u);
      assert.doesNotMatch(output, /has not chosen how agents handle long checks/u);
      for (const [other, guidance] of LONG_CHECKS_CHOICES) {
        if (other !== longChecks) assert.equal(output.includes(guidance), false);
      }
    }
  }
  const kept = await setCollaboration({ projectRoot: root, tone: 'direct' });
  assert.equal(kept.longChecks, 'normal');
});

test('an unknown Long checks choice fails with the valid options', async (t) => {
  const root = await testProject(t);
  const file = path.join(root, 'genesis/collaboration.md');
  const before = await readFile(file, 'utf8');
  const invalid = (error) => error.code === 'COLLABORATION_INVALID'
    && error.message === 'Long checks must be exactly one backticked choice: conservative, normal.';
  for (const longChecks of ['eager', '']) {
    await assert.rejects(setCollaboration({ projectRoot: root, longChecks }), invalid);
  }
  assert.equal(await readFile(file, 'utf8'), before);
  for (const section of ['## Long checks\n\n- `eager`\n\n', '## Long checks\n\n']) {
    await writeFile(file, before.replace('## Project requirements', `${section}## Project requirements`));
    await assert.rejects(inspectCollaboration({ projectRoot: root }), invalid);
  }
});

test('a project without its collaboration file fails check with COLLABORATION_REQUIRED', async (t) => {
  const root = await testProject(t, { stack: [] });
  await rm(path.join(root, 'genesis/collaboration.md'));

  const result = await checkProject({ projectRoot: root });

  assert.equal(result.status, 'invalid');
  assert.deepEqual(
    result.diagnostics.filter(({ code }) => code === 'COLLABORATION_REQUIRED').map(({ details }) => details.path),
    ['genesis/collaboration.md'],
  );
});

test('a session guide over an invalid collaboration file says so instead of guessing preferences', async (t) => {
  const root = await testProject(t, { stack: [] });
  const collaborationFile = path.join(root, 'genesis/collaboration.md');
  await writeFile(collaborationFile, (await readFile(collaborationFile, 'utf8')).replace(/## Tone\n\n- `[^`]+`/u, '## Tone\n\n- `rude`'));

  const { output } = await projectSessionContext({ projectRoot: root });

  assert.match(
    output.slice(output.indexOf('\nCOLLABORATION APPROACH\n')),
    /^\nCOLLABORATION APPROACH\n\nThe project collaboration approach is invalid\. Do not infer replacement preferences; run the Genesis `check` operation\./u,
  );
});

test('a session guide over an invalid engineering file keeps the universal gate and says the profile is invalid', async (t) => {
  const root = await testProject(t, { stack: [] });
  const engineeringFile = path.join(root, 'genesis/engineering.md');
  await writeFile(engineeringFile, (await readFile(engineeringFile, 'utf8')).replace('`focused.v1`', '`retired.v9`'));

  const { output } = await projectSessionContext({ projectRoot: root });

  const engineering = output.slice(output.indexOf('\nENGINEERING APPROACH\n'), output.indexOf('\nCOLLABORATION APPROACH\n'));
  assert.match(engineering, /^\nENGINEERING APPROACH\n\n## Universal complexity gate\n/u);
  assert.match(engineering, /The project engineering profile is invalid\. Do not infer a replacement; run the Genesis `check` operation and ask the user before implementation if the selected approach matters\./u);
  assert.match(output, /\nEngineering profile: invalid; run the Genesis `check` operation\.\n/u);
});
