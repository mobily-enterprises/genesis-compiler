import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { indexCodebase } from '../src/index.js';
import { extractCodeIndexes } from '../src/index/code-indexers/ast-grep.js';
import { sha256 } from '../src/index/utils.js';
import { symbolStart, testProject } from './helpers.js';

test('public interfaces retain complete Unicode-safe declarations across every existing language family', async t => {
  const cases = [
    { path: 'code.js', source: 'export const LABEL = "😀";\nexport function load() { return LABEL; }\nexport default function () { return "😀"; }\n', declarations: [['LABEL', 'const LABEL = "😀";'], ['load', 'function load() { return LABEL; }'], ['default', 'function () { return "😀"; }']] },
    { path: 'code.ts', source: 'export interface Catalog { label: string }\nexport type Label = string;\nexport const load = (x: Label) => "😀" + x;\n', declarations: [['Catalog', 'interface Catalog { label: string }'], ['Label', 'type Label = string;'], ['load', 'const load = (x: Label) => "😀" + x;']] },
    { path: 'common.cjs', source: 'const load = () => "😀";\nmodule.exports = { load };\n', declarations: [['load', 'const load = () => "😀";']] },
    { path: 'component.js', source: 'export default class { label = "😀"; #hidden = "x"; load = () => this.label; method() { return this.label; } }\n', declarations: [['default', 'class { label = "😀"; #hidden = "x"; load = () => this.label; method() { return this.label; } }'], ['label', 'label = "😀"'], ['load', 'load = () => this.label'], ['method', 'method() { return this.label; }']], internal: ['#hidden'], kinds: [['label', 'value'], ['load', 'method']] },
    { path: 'code.py', source: '@decorate("😀")\nclass Catalog:\n    @classmethod\n    def load(cls):\n        return "😀"\n', declarations: [['Catalog', '@decorate("😀")\nclass Catalog:\n    @classmethod\n    def load(cls):\n        return "😀"'], ['load', '@classmethod\n    def load(cls):\n        return "😀"']] },
    { path: 'Catalog.java', source: 'public class Catalog { public static final String LABEL = "😀"; @Example("private") public String load() { return LABEL; } }\n', declarations: [['LABEL', 'public static final String LABEL = "😀";'], ['load', '@Example("private") public String load() { return LABEL; }']] },
    { path: 'Fields.java', source: 'public interface Fields { String LABEL = "😀", SECOND = "two"; String load(); private String hidden() { return LABEL; } }\n', declarations: [['LABEL', 'String LABEL = "😀", SECOND = "two";'], ['SECOND', 'String LABEL = "😀", SECOND = "two";'], ['load', 'String load();']], internal: ['hidden'] },
    { path: 'Catalog.cs', source: 'public partial class Catalog { public const string LABEL = "😀"; [Example("private")] public string Load() { return LABEL; } public string Name { get; set; } }\n', declarations: [['LABEL', 'public const string LABEL = "😀";'], ['Load', '[Example("private")] public string Load() { return LABEL; }'], ['Name', 'public string Name { get; set; }']] },
    { path: 'Fields.cs', source: 'public interface Fields { string Load(); int Count { get; } }\npublic class Values { public const string LABEL = "😀", SECOND = "two"; }\n', declarations: [['Load', 'string Load();'], ['Count', 'int Count { get; }'], ['LABEL', 'public const string LABEL = "😀", SECOND = "two";'], ['SECOND', 'public const string LABEL = "😀", SECOND = "two";']] },
    { path: 'code.c', source: 'const char *load(void) { return "😀"; }\nextern int count;\n', declarations: [['load', 'const char *load(void) { return "😀"; }'], ['count', 'extern int count;']] },
    { path: 'code.cpp', source: 'class Catalog { public: const char *load() { return "😀"; } private: int hidden() { return 0; } };\n[[nodiscard]] static int internal() { return 1; }\nnamespace { int local() { return 2; } }\n', declarations: [['load', 'const char *load() { return "😀"; }']], internal: ['hidden', 'internal', 'local'] },
    { path: 'Catalog.php', source: '<?php const LABEL = "😀"; class Catalog { public const NAME = "😀"; #[Example("private")] public function load() { return self::NAME; } }\n', declarations: [['LABEL', 'const LABEL = "😀";'], ['NAME', 'public const NAME = "😀";'], ['load', '#[Example("private")] public function load() { return self::NAME; }']] },
    { path: 'code.go', source: 'package catalog\nconst Label = "😀"\nvar One, Two = 1, 2\nfunc Load() string { return Label }\n', declarations: [['Label', 'const Label = "😀"'], ['One', 'var One, Two = 1, 2'], ['Two', 'var One, Two = 1, 2'], ['Load', 'func Load() string { return Label }']] },
    { path: 'code.rs', source: '#[cfg(feature = "example")]\npub fn load() -> &\'static str { "😀" }\npub(crate) fn local() {}\n#[derive(Clone)]\npub struct Catalog {}\n', declarations: [['load', '#[cfg(feature = "example")]\npub fn load() -> &\'static str { "😀" }'], ['Catalog', '#[derive(Clone)]\npub struct Catalog {}']], scopes: [['load', 'public'], ['local', 'crate']] },
    { path: 'values.rs', source: 'pub const LABEL: &str = "😀";\npub static COUNT: i32 = 1;\n', declarations: [['LABEL', 'pub const LABEL: &str = "😀";'], ['COUNT', 'pub static COUNT: i32 = 1;']], kinds: [['LABEL', 'value'], ['COUNT', 'value']] },
    { path: 'code.rb', source: 'LABEL = "😀"\nclass Catalog\n  def self.load\n    LABEL\n  end\nend\n', declarations: [['LABEL', 'LABEL = "😀"'], ['load', 'def self.load\n    LABEL\n  end']] },
    { path: 'code.kt', source: 'const val LABEL = "😀"\n@Example("private")\nfun load(): String { return LABEL }\n', declarations: [['LABEL', 'const val LABEL = "😀"'], ['load', '@Example("private")\nfun load(): String { return LABEL }']] },
    { path: 'code.sh', source: 'load() { printf "%s" "😀"; }\n_hidden() { :; }\n', declarations: [['load', 'load() { printf "%s" "😀"; }']], internal: ['_hidden'] },
    { path: 'locals.cpp', source: 'int load() { int Local = 1; return Local; }\n', declarations: [['load', 'int load() { int Local = 1; return Local; }']], internal: ['Local'] },
    { path: 'locals.go', source: 'package catalog\nfunc Load() int { var Local = 1; return Local }\n', declarations: [['Load', 'func Load() int { var Local = 1; return Local }']], internal: ['Local'] },
    { path: 'locals.kt', source: 'fun load(): Int { val Local = 1; return Local }\n', declarations: [['load', 'fun load(): Int { val Local = 1; return Local }']], internal: ['Local'] },
  ];
  const root = await testProject(t, { stack: ['nodejs', 'python', 'java', 'csharp', 'cpp', 'php', 'go', 'rust', 'ruby', 'kotlin', 'shell'], sections: [{ name: 'Connected development', lines: ['- Default package type: `npm`'] }], files: Object.fromEntries(cases.map(({ path, source }) => [path, source])) });
  const result = await indexCodebase({ projectRoot: root });
  for (const fixture of cases) await t.test(fixture.path, () => {
    const symbols = result.machine.architecture.symbols.filter(symbol => symbol.fileId === `file:${fixture.path}`);
    for (const [name, expected] of fixture.declarations) {
      const symbol = symbols.find(symbol => symbol.name === name);
      assert.ok(symbol, `${name} must be present`);
      assert.equal(symbol.visibility, 'public', name);
      assert.ok(symbol.end, `${name} has a range`);
      const lines = fixture.source.split('\n').slice(symbolStart(symbol).line - 1, symbol.end.line);
      lines[lines.length - 1] = lines.at(-1).slice(0, symbol.end.column - 1);
      lines[0] = lines[0].slice(symbolStart(symbol).column - 1);
      assert.equal(lines.join('\n'), expected, name);
    }
    for (const name of fixture.internal || []) assert.equal(symbols.find(symbol => symbol.name === name)?.visibility, 'internal', name);
    for (const [name, scope] of fixture.scopes || []) assert.equal(symbols.find(symbol => symbol.name === name)?.visibilityScope, scope, name);
    for (const [name, kind] of fixture.kinds || []) assert.equal(symbols.find(symbol => symbol.name === name)?.kind, kind, name);
  });
});

// A source file is project text up to 4 MiB, so the lists that name its exports and a Vue file's script blocks are
// found in time that grows with it: `export{`, `module.exports={` or `<script ` repeated without closing took over 10 s
// each at a few hundred KB, as regular expressions that rescanned the rest of the file from every opening, and at the
// size cap stalled the worker past its timeout. The lists and blocks before them are still read.
for (const [name, source, expected] of [
  ['a.js', `function load() {}\nfunction hidden() {}\nexport { load };\n${'export{'.repeat(45_000)}`, [['load', 'public'], ['hidden', 'internal']]],
  ['b.js', `function load() {}\nfunction hidden() {}\nmodule.exports = { load };\n${'module.exports={'.repeat(28_000)}`, [['load', 'public'], ['hidden', 'internal']]],
  ['c.vue', `<template><p/></template>\n<script>\nexport function save() {}\n</script>\n${'<script '.repeat(40_000)}`, [['save', 'public']]],
]) {
  test(`${name} with lists or script tags that never close is indexed in linear time`, async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-unclosed-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await writeFile(path.join(root, name), source);
    const started = Date.now();
    const result = await extractCodeIndexes({ indexers: ['javascript'], files: [{ path: name, hash: sha256(source), mode: 0o100644 }], projectRoot: root });
    assert.ok(Date.now() - started < 8000, `indexed in ${Date.now() - started} ms`);
    const [file] = result.contributions.flatMap(contribution => contribution.files);
    assert.deepEqual(file.functions.map(entry => [entry.name, entry.visibility]), expected);
  });
}

// Each Vue script block's line and column come from the line breaks before it. Counting them again from the start of
// the file for every block took 8 to 18 s for 300 empty blocks after 1.5 million line breaks and a 1.5 MB line, and
// at the size cap stalled the worker past its timeout; the positions are the same counted once.
test('a .vue file with many script blocks after long text is indexed in linear time', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-script-blocks-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lastLine = `${'x'.repeat(1_500_000)}</p></template>${'<script></script>'.repeat(300)}<script>`;
  const source = `<template><p>${'\n'.repeat(1_500_000)}${lastLine}export function save() {}</script>\n`;
  await writeFile(path.join(root, 'c.vue'), source);
  const started = Date.now();
  const result = await extractCodeIndexes({ indexers: ['javascript'], files: [{ path: 'c.vue', hash: sha256(source), mode: 0o100644 }], projectRoot: root });
  assert.ok(Date.now() - started < 2000, `indexed in ${Date.now() - started} ms`);
  const [file] = result.contributions.flatMap(contribution => contribution.files);
  assert.deepEqual(file.functions.map(entry => [entry.name, entry.line, entry.column]), [['save', 1_500_001, lastLine.length + 'export '.length + 1]]);
});

// A Java, Kotlin, Rust or PHP import names a braced list from its first `{` to the next `}`. A regular expression
// rescanned the rest of the import from every `{` that never closes: 120,000 of them in a comment inside one import
// took 16 to 20 s, and at the size cap stalled the worker past its timeout. The name after the comment is still bound.
test('an import holding braces that never close is read in linear time', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-import-braces-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = `use /* ${'{'.repeat(120_000)} */ a::b;\npub fn f() { b(); }\n`;
  await writeFile(path.join(root, 'a.rs'), source);
  const started = Date.now();
  const result = await extractCodeIndexes({ indexers: ['rust'], files: [{ path: 'a.rs', hash: sha256(source), mode: 0o100644 }], projectRoot: root, callSites: ['a.rs'] });
  assert.ok(Date.now() - started < 2000, `indexed in ${Date.now() - started} ms`);
  const [file] = result.contributions.flatMap(contribution => contribution.files);
  assert.deepEqual(file.callSites.bindings, [{ at: { line: 1, column: 1 }, local: 'b', imported: 'b' }]);
});
