import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export async function testProject(t, {
  blueprint = 'A small application.',
  files = {},
  stack = ['nodejs'],
  commands = [],
} = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-companion-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await exec('git', ['init', '--quiet'], { cwd: root });
  await mkdir(path.join(root, 'genesis'), { recursive: true });
  await writeFile(path.join(root, 'genesis/blueprint.md'), `# Blueprint\n\n${blueprint}\n`);
  await writeFile(path.join(root, 'genesis/stack.md'), [
    '# Stack',
    '',
    '## Components',
    ...stack.map((id) => `- \`${id}\``),
    ...(commands.length ? ['', '## Commands', '', ...commands] : []),
    '',
  ].join('\n'));
  for (const [file, source] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), source);
  }
  return root;
}

export function roleResult(summary = 'done') {
  return {
    status: 'completed',
    summary,
    diagnostic: '',
  };
}

export function attachSession(result, sessionId) {
  Object.defineProperty(result, 'runner', {
    enumerable: false,
    value: { sessionId },
  });
  return result;
}
