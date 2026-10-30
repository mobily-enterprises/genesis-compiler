import { parse, registerDynamicLanguage } from '@ast-grep/napi';
import { astGrepCodeIndexers } from './ast-grep.js';

try {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (Object.keys(input.registrations).length) registerDynamicLanguage(input.registrations);
  const contributions = [];
  const callSites = new Set(input.callSites || []);
  for (const id of input.indexers) {
    const result = await astGrepCodeIndexers.get(id).extract({
      // Nothing else runs here while a file parses, so parsing stays on this
      // thread instead of a round trip through the thread pool.
      files: input.files, projectRoot: input.projectRoot, parse, parserErrors: input.errors, callSites,
    });
    contributions.push({ ...result, extractor: id });
  }
  process.stdout.write(JSON.stringify(contributions));
} catch (error) {
  process.stderr.write(`${error.stack || error}\n`);
  process.exitCode = 1;
}
