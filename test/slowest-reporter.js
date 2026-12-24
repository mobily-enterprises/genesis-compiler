// A `node --test` reporter that ends the run with its ten slowest tests, so every run says where its time went.
import path from 'node:path';

export default async function* slowestTests(source) {
  const times = [];
  for await (const { type, data } of source) {
    if ((type !== 'test:pass' && type !== 'test:fail') || data.nesting !== 0 || !data.file) continue;
    if (data.details?.type === 'suite' || data.name === data.file) continue;
    times.push({ ms: data.details?.duration_ms ?? 0, name: `${path.relative(process.cwd(), data.file)}: ${data.name}` });
  }
  if (times.length === 0) return;
  times.sort((a, b) => b.ms - a.ms);
  yield `\nSlowest tests:\n${times.slice(0, 10).map(({ ms, name }) => `  ${(ms / 1000).toFixed(1)} s  ${name}\n`).join('')}`;
}
