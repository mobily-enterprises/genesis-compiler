import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { ARCHITECTURE_OBSERVATIONS_SCHEMA, CALL_WEB_SCHEMA, indexCodebase, readCallWeb, validateCallWeb } from '../src/index.js';
import { validateArchitectureFacts } from '../src/index/architecture.js';
import { buildCallWeb } from '../src/index/call-web.js';
import { sha256 } from '../src/index/utils.js';
import { usageWebProject, withoutParsers } from './helpers.js';

const CALL_WEB = '.genesis/call-web.json';
const MACHINE_CITY = '.genesis/machine-city.json';

// Compact views: `<path> <kind> <container.>name <line>:<column>` and
// `<caller> <callee> <certainty>/<method> -> <targets>`.
function views(web) {
  const label = index => {
    const entry = web.functions[index];
    return `${web.files[entry.file].path}#${entry.container ? `${entry.container}.` : ''}${entry.name || `<${entry.kind}>`}`;
  };
  return {
    functions: web.functions.map(entry => `${web.files[entry.file].path} ${entry.kind} ${entry.container ? `${entry.container}.` : ''}${entry.name} ${entry.start.line}:${entry.start.column}`),
    calls: web.calls.map(call => `${label(call.from)} ${call.callee} ${call.certainty}/${call.method}${call.targets.length ? ` -> ${call.targets.map(label).join(' | ')}` : ''}`),
  };
}

// Every language: function sites (anonymous ones included, decorators and
// attributes excluded from starts), the generic rules 1-6, and provably
// external calls (`dropped`) left out rather than shown as unresolved: the
// calls list is exact, so each dropped callee, which the fixture does call,
// is proved absent by it.
const EXPECTED = {
  javascript: {
    functions: ['Widget.vue module  1:1', 'Widget.vue arrow save 4:14', 'app.js module  1:1', 'app.js function local 6:1', 'app.js method Runner.start 9:3', 'app.js arrow Runner. 17:16', 'app.js method Runner.stop 22:3',
      'app.test.js module  1:1', 'lib.js module  1:1', 'lib.js function helper 1:8', 'lib.js arrow twice 4:22', 'lib.js function format 5:8', 'lib.js function main 6:16',
      'other.js module  1:1', 'other.js function format 1:8'],
    calls: ['Widget.vue#save helper probable/import-scope -> lib.js#helper', 'app.js#Runner.start this.stop probable/self -> app.js#Runner.stop', 'app.js#Runner.start help probable/import-scope -> lib.js#helper',
      'app.js#Runner.start lib.twice probable/import-scope -> lib.js#twice', 'app.js#Runner.start main probable/import-scope -> lib.js#main',
      'app.js#Runner.start local probable/same-file-name -> app.js#local', 'app.js#Runner.start value.format probable/receiver-name -> lib.js#format | other.js#format',
      'app.js#Runner.start this.missing unresolved/none', 'app.js#Runner.start callback unresolved/none', 'app.test.js#<module> helper probable/import-scope -> lib.js#helper',
      'app.test.js#<module> show probable/import-scope -> other.js#format', 'lib.js#twice helper probable/same-file-name -> lib.js#helper', 'lib.js#twice helper probable/same-file-name -> lib.js#helper'],
    dropped: ['fs.readFileSync', '[1, 2].map', 'console.log', 'require'],
  },
  python: {
    functions: ['pkg/__init__.py module  1:1', 'pkg/__init__.py function greet 4:1', 'pkg/app.py module  1:1', 'pkg/app.py method Service.helper 8:5', 'pkg/app.py method Service.run 11:5',
      'pkg/app.py closure Service. 18:19', 'pkg/app.py function main 23:1', 'pkg/other.py module  1:1', 'pkg/other.py function format 1:1', 'pkg/util.py module  1:1',
      'pkg/util.py function shout 4:1', 'pkg/util.py function format 8:1', 'test_app.py module  1:1', 'test_app.py function test_greet 1:1'],
    calls: ['pkg/__init__.py#greet shout probable/import-scope -> pkg/util.py#shout', 'pkg/app.py#Service.run self.helper probable/self -> pkg/app.py#Service.helper',
      'pkg/app.py#Service.run yell probable/import-scope -> pkg/util.py#shout', 'pkg/app.py#Service.run util.shout probable/import-scope -> pkg/util.py#shout',
      'pkg/app.py#Service.run pkg.other.format probable/import-scope -> pkg/other.py#format', 'pkg/app.py#Service.run item.format probable/receiver-name -> pkg/other.py#format | pkg/util.py#format',
      'pkg/app.py#Service.run handler unresolved/none', 'pkg/app.py#main Service unresolved/none', 'pkg/app.py#main Service().run probable/same-file-name -> pkg/app.py#Service.run'],
    dropped: ['print', 'len', 'ValueError'],
  },
  go: {
    functions: ['main.go module  1:1', 'main.go method Server.Handle 11:1', 'main.go closure  16:7', 'main.go method Server.log 20:1', 'main.go function helper 22:1', 'main.go function main 24:1',
      'store/store.go module  1:1', 'store/store.go function Save 3:1', 'store/store.go function internal 5:1', 'store/store_test.go module  1:1', 'store/store_test.go function TestSave 3:1'],
    calls: ['main.go#Server.Handle s.log probable/same-file-name -> main.go#Server.log', 'main.go#Server.Handle helper probable/same-file-name -> main.go#helper',
      'main.go#Server.Handle store.Save unresolved/none', 'main.go#Server.Handle f unresolved/none', 'main.go#main (&Server{}).Handle probable/same-file-name -> main.go#Server.Handle',
      'store/store_test.go#TestSave Save unresolved/none'],
    // The generic rules know no Go package or module scope: `Save` in its own package and `store.Save` from the
    // project's own module are honestly unresolved, a known gap, not the intended end state.
    dropped: ['fmt.Println'],
  },
  rust: {
    functions: ['src/bin/tool.rs module  1:1', 'src/bin/tool.rs function main 1:1', 'src/lib.rs module  1:1', 'src/lib.rs method Store.new 6:5', 'src/lib.rs method Store.build 7:5',
      'src/lib.rs method Store.save 8:5', 'src/lib.rs closure Store. 11:17', 'src/lib.rs method Store.flush 15:5', 'src/lib.rs function helper 19:1', 'src/main.rs module  1:1',
      'src/main.rs function main 1:1', 'tests/store.rs module  1:1', 'tests/store.rs function saves 2:1'],
    calls: ['src/lib.rs#Store.new Self::build probable/self -> src/lib.rs#Store.build', 'src/lib.rs#Store.save self.flush probable/self -> src/lib.rs#Store.flush',
      'src/lib.rs#Store.save helper probable/same-file-name -> src/lib.rs#helper', 'src/lib.rs#Store.save c unresolved/none'],
    dropped: ['HashMap::<i32, i32>::new'],
  },
  java: {
    functions: ['src/main/java/demo/App.java module  1:1', 'src/main/java/demo/App.java method App.toString 7:5', 'src/main/java/demo/App.java method App.start 9:5',
      'src/main/java/demo/App.java closure App. 13:25', 'src/main/java/demo/App.java method App.helper 17:5', 'src/main/java/demo/App.java method App.main 19:5',
      'src/test/java/demo/AppTest.java module  1:1', 'src/test/java/demo/AppTest.java method AppTest.starts 4:5'],
    calls: ['src/main/java/demo/App.java#App.start this.helper probable/self -> src/main/java/demo/App.java#App.helper',
      'src/main/java/demo/App.java#App.start helper probable/same-file-name -> src/main/java/demo/App.java#App.helper', 'src/main/java/demo/App.java#App.start task.run unresolved/none',
      'src/main/java/demo/App.java#App.<closure> helper probable/same-file-name -> src/main/java/demo/App.java#App.helper',
      'src/main/java/demo/App.java#App.main new App().start probable/same-file-name -> src/main/java/demo/App.java#App.start'],
    dropped: ['List.of'],
  },
  kotlin: {
    functions: ['src/Main.kt module  1:1', 'src/Main.kt method Greeter.greet 4:5', 'src/Main.kt closure Greeter. 8:17', 'src/Main.kt method Greeter.helper 13:5', 'src/Main.kt function main 16:1'],
    calls: ['src/Main.kt#Greeter.greet this.helper probable/self -> src/Main.kt#Greeter.helper', 'src/Main.kt#Greeter.greet helper probable/same-file-name -> src/Main.kt#Greeter.helper',
      'src/Main.kt#Greeter.greet f unresolved/none', 'src/Main.kt#main Greeter unresolved/none', 'src/Main.kt#main Greeter().greet probable/same-file-name -> src/Main.kt#Greeter.greet'],
    dropped: ['println'],
  },
  csharp: {
    functions: ['Program.cs module  1:1', 'Program.cs method Program.Helper 6:5', 'Program.cs method Program.Run 8:5', 'Program.cs closure Program. 13:23', 'Program.cs method Program.Next 17:5',
      'Program.cs method Program.Main 19:5', 'ProgramTests.cs module  1:1', 'ProgramTests.cs method ProgramTests.Runs 3:5'],
    calls: ['Program.cs#Program.Run this.Next probable/self -> Program.cs#Program.Next', 'Program.cs#Program.Run Helper probable/same-file-name -> Program.cs#Program.Helper',
      'Program.cs#Program.Run f unresolved/none', 'Program.cs#Program.Main new Program().Run probable/same-file-name -> Program.cs#Program.Run'],
    dropped: ['Console.WriteLine'],
  },
  php: {
    functions: ['src/App.php module  1:1', 'src/App.php method App.run 8:5', 'src/App.php closure App. 15:21', 'src/App.php arrow App. 16:19', 'src/App.php method App.save 20:5',
      'src/App.php method App.create 22:5', 'src/helpers.php module  1:1', 'src/helpers.php function helper 2:1', 'src/helpers.php function format 3:1', 'src/other.php module  1:1',
      'src/other.php function format 2:1'],
    calls: ['src/App.php#App.run $this->save probable/self -> src/App.php#App.save', 'src/App.php#App.run self::create probable/self -> src/App.php#App.create',
      'src/App.php#App.run helper probable/import-scope -> src/helpers.php#helper', 'src/App.php#App.run format probable/receiver-name -> src/other.php#format | src/helpers.php#format',
      'src/App.php#App.run $callback unresolved/none'],
    dropped: ['strlen'],
  },
  ruby: {
    functions: ['lib/app.rb module  1:1', 'lib/app.rb method App.run 4:3', 'lib/app.rb closure App. 8:17', 'lib/app.rb method App.save 14:3', 'lib/helpers.rb module  1:1',
      'lib/helpers.rb function helper 1:1', 'spec/app_spec.rb module  1:1', 'spec/app_spec.rb closure  1:16'],
    calls: ['lib/app.rb#App.run self.save probable/self -> lib/app.rb#App.save', 'lib/app.rb#App.run helper probable/import-scope -> lib/helpers.rb#helper',
      'lib/app.rb#App.run missing_call unresolved/none', 'spec/app_spec.rb#<module> describe unresolved/none'],
    dropped: ['puts', 'require_relative'],
  },
  cpp: {
    functions: ['src/main.cpp module  1:1', 'src/main.cpp method Runner.run 6:5', 'src/main.cpp closure Runner. 10:18', 'src/main.cpp method Runner.step 13:5', 'src/main.cpp function main 16:1',
      'src/util.cpp module  1:1', 'src/util.cpp function helper 2:1', 'src/util.h module  1:1'],
    calls: ['src/main.cpp#Runner.run this->step probable/self -> src/main.cpp#Runner.step', 'src/main.cpp#Runner.run helper probable/import-scope -> src/util.cpp#helper',
      'src/main.cpp#Runner.run f unresolved/none', 'src/main.cpp#main runner.run probable/same-file-name -> src/main.cpp#Runner.run'],
    dropped: ['printf'],
  },
  shell: {
    functions: ['lib.sh module  1:1', 'lib.sh function greet 1:1', 'run.sh module  1:1', 'run.sh function main 4:1', 'run.sh function helper 10:1'],
    calls: ['run.sh#<module> main probable/same-file-name -> run.sh#main', 'run.sh#main greet probable/import-scope -> lib.sh#greet', 'run.sh#main helper probable/same-file-name -> run.sh#helper'],
    dropped: ['ls', 'echo', 'source'],
  },
};

test('each language fixture yields its function sites and probable or unresolved calls, never exact', async t => {
  for (const [language, expected] of Object.entries(EXPECTED)) {
    const root = await usageWebProject(t, language);
    const result = await indexCodebase({ projectRoot: root, callWeb: true });
    const web = result.callWeb;
    const view = views(web);
    assert.deepEqual(view.functions, expected.functions, `${language} functions`);
    assert.deepEqual(view.calls, expected.calls, `${language} calls`);
    // The fixture calls each dropped callee, so leaving it out of the exact list above is exercised.
    const sources = await Promise.all((await readdir(new URL(`fixtures/usage-web/${language}/`, import.meta.url), { recursive: true, withFileTypes: true }))
      .filter(entry => entry.isFile()).map(entry => readFile(path.join(entry.parentPath, entry.name), 'utf8')));
    for (const callee of expected.dropped) assert.ok(sources.some(source => source.includes(callee)), `${language} fixture calls ${callee}`);
    assert.equal(web.calls.some(call => call.certainty === 'exact'), false, `${language} generic calls are never exact`);
    assert.equal(web.files.filter(file => file.coverage === 'generic').length, result.machine.architecture.callWeb.coverage.generic);
    assert.equal(validateCallWeb(web, { files: result.machine.architecture.files }), web);
    validateArchitectureFacts(result.machine.architecture);
  }
});

test('adapter functions replace the generic baseline per file and calls into those files re-join', async t => {
  const root = await usageWebProject(t, 'javascript');
  const baseline = await indexCodebase({ projectRoot: root, callWeb: true });
  const files = baseline.machine.architecture.files;
  const hash = filePath => files.find(file => file.path === filePath).hash;
  const generic = name => baseline.callWeb.functions.find(entry => baseline.callWeb.files[entry.file].path !== 'app.js' && entry.name === name);
  const record = (filePath, value) => ({ resolution: 'resolved', file: filePath, ...value, evidence: [{ path: filePath, hash: hash(filePath), start: value.start, end: value.end }] });
  const twice = generic('twice');
  const format = baseline.callWeb.functions.find(entry => baseline.callWeb.files[entry.file].path === 'other.js' && entry.name === 'format');
  const key = { protocol: 'http', scope: 'demo', operation: 'format', method: 'POST' };
  const span = (filePath, start, end) => [{ path: filePath, hash: hash(filePath), start, end }];
  const observations = (keyCertainty) => ({
    schema: ARCHITECTURE_OBSERVATIONS_SCHEMA, adapter: 'fixture', inputs: ['lib.js', 'other.js'].map(filePath => ({ path: filePath, hash: hash(filePath) })),
    capabilities: { pages: 'unconfigured', components: 'unconfigured', entryOperations: 'complete', operationUses: 'complete', functions: 'complete', calls: 'complete' },
    diagnostics: [], pages: [], registrations: [], components: [], componentUses: [],
    functions: [
      // Starts one column earlier than the generic `helper`: re-joined by name and line.
      record('lib.js', { id: 'fn:lib.js#1:1', name: 'helper', kind: 'function', start: { line: 1, column: 1 }, end: { line: 3, column: 2 } }),
      // Same id as the generic baseline: re-joined by id.
      record('lib.js', { id: twice.id, name: 'twice', kind: 'arrow', start: twice.start, end: twice.end }),
      // Disagrees with the generic baseline about its end: the adapter wins.
      record('other.js', { id: format.id, name: 'format', kind: 'function', start: format.start, end: { line: 1, column: 20 } }),
    ],
    calls: [{ id: 'call:fixture:lib.js#4:33', resolution: 'resolved', certainty: 'exact', method: 'checker', fromFunctionId: twice.id, targets: ['fn:lib.js#1:1'], callee: 'helper',
      evidence: span('lib.js', { line: 4, column: 33 }, { line: 4, column: 54 }) }],
    entryOperations: [{ id: 'entry:format', key, controllerFile: 'other.js', controllerSymbol: 'format', controllerFunctionId: format.id, resolution: 'resolved', evidence: span('other.js', format.start, { line: 1, column: 20 }) }],
    operationUses: [{ id: 'request:format', fromFunctionId: twice.id, key, resolution: 'resolved', ...(keyCertainty ? { keyCertainty } : {}), evidence: span('lib.js', { line: 4, column: 33 }, { line: 4, column: 54 }) }],
  });

  const result = await indexCodebase({ projectRoot: root, callWeb: true, observations: observations('exact') });
  const web = result.callWeb;
  const view = views(web);
  assert.deepEqual(view.functions.filter(entry => /^(?:lib|other)\.js /u.test(entry)), ['lib.js function helper 1:1', 'lib.js arrow twice 4:22', 'other.js function format 1:8']);
  assert.deepEqual(view.calls, [
    'Widget.vue#save helper probable/import-scope -> lib.js#helper',
    'app.js#Runner.start this.stop probable/self -> app.js#Runner.stop',
    'app.js#Runner.start help probable/import-scope -> lib.js#helper',
    'app.js#Runner.start lib.twice probable/import-scope -> lib.js#twice',
    // The adapter declares no `main`, and `lib.js#format` has no adapter counterpart.
    'app.js#Runner.start main unresolved/none',
    'app.js#Runner.start local probable/same-file-name -> app.js#local',
    'app.js#Runner.start value.format unresolved/none',
    'app.js#Runner.start this.missing unresolved/none',
    'app.js#Runner.start callback unresolved/none',
    'app.test.js#<module> helper probable/import-scope -> lib.js#helper',
    'app.test.js#<module> show probable/import-scope -> other.js#format',
    // Generic calls originating in lib.js are replaced by the adapter's.
    'lib.js#twice helper exact/checker -> lib.js#helper',
  ]);
  assert.deepEqual(web.files.filter(file => file.coverage.startsWith('adapter:')).map(file => [file.path, file.coverage]), [['lib.js', 'adapter:fixture'], ['other.js', 'adapter:fixture']]);
  assert.deepEqual(result.machine.architecture.callWeb.coverage, { generic: 3, adapters: { fixture: 2 } });
  assert.equal(result.machine.architecture.callWeb.counts.exact, 1);
  assert.deepEqual(web.diagnostics.map(entry => [entry.code, entry.path]), [['FUNCTION_CONFLICT', 'other.js']]);
  const index = id => web.functions.findIndex(entry => entry.id === id);
  assert.deepEqual(web.bridges, [{ from: index(twice.id), to: index(format.id), kind: 'operation', operationKey: key, certainty: 'exact' }]);
  validateArchitectureFacts(result.machine.architecture);

  // Without an exactly evaluated key the bridge stays probable.
  const probable = await indexCodebase({ projectRoot: root, callWeb: true, observations: observations(undefined) });
  assert.deepEqual(probable.callWeb.bridges.map(bridge => bridge.certainty), ['probable']);
});

test('a bare call to a package-bound name is dropped even when the file declares a function of that name', async t => {
  const cases = {
    javascript: ['config.js', 'import { parse } from "yaml";\nexport class Config {\n  parse(text) { return parse(text); }\n}\n', 'parse'],
    python: ['pkg/codec.py', 'from json import loads\n\nclass Codec:\n    def loads(self, text):\n        return loads(text)\n', 'loads'],
  };
  for (const [language, [file, source, callee]] of Object.entries(cases)) {
    const root = await usageWebProject(t, language, { files: { [file]: source } });
    const web = (await indexCodebase({ projectRoot: root, callWeb: true })).callWeb;
    const fromFile = web.calls.filter(call => web.files[web.functions[call.from].file].path === file);
    assert.deepEqual(fromFile.map(call => call.callee), [], language);
  }
});

test('a call through super is unresolved, never matched to a project function by its name', async t => {
  const source = 'class Base {\n  save() { return 1; }\n}\nexport class Child extends Base {\n  save() { return super.save(); }\n}\n';
  const root = await usageWebProject(t, 'javascript', { files: { 'child.js': source } });
  const view = views((await indexCodebase({ projectRoot: root, callWeb: true })).callWeb);
  assert.deepEqual(view.calls.filter(call => call.startsWith('child.js#')), ['child.js#Child.save super.save unresolved/none']);
});

test('selected-language files without call sites make function and call coverage partial', async t => {
  const root = await usageWebProject(t, 'python');
  const offline = await withoutParsers(t, () => indexCodebase({ projectRoot: root, callWeb: true }));
  assert.ok(offline.callWeb.files.some(file => file.path.endsWith('.py') && file.coverage === 'none'));
  assert.equal(offline.machine.architecture.capabilities.functions, 'partial');
  assert.equal(offline.machine.architecture.capabilities.calls, 'partial');
  const online = (await indexCodebase({ projectRoot: root, callWeb: true })).machine.architecture.capabilities;
  assert.deepEqual([online.functions, online.calls], ['complete', 'complete']);
});

test('the call web is written with Machine City and read back by its identity', async t => {
  const root = await usageWebProject(t, 'python');
  const result = await indexCodebase({ projectRoot: root, callWeb: true });
  assert.deepEqual(result.changedFiles.slice(0, 2), [CALL_WEB, MACHINE_CITY]);
  const source = await readFile(path.join(root, CALL_WEB), 'utf8');
  const summary = result.machine.architecture.callWeb;
  assert.equal(source.split('\n').length, 2, 'derived JSON stays compact');
  assert.equal(summary.identity, sha256(source));
  assert.equal(summary.sourceIdentity, result.machine.architecture.sourceHash);
  assert.equal(result.callWeb.sourceIdentity, summary.sourceIdentity);
  assert.equal(result.callWeb.schema, CALL_WEB_SCHEMA);
  assert.deepEqual(summary.counts, { functions: 14, calls: 9, exact: 0, probable: 7, unresolved: 2 });
  assert.equal(JSON.parse(await readFile(path.join(root, MACHINE_CITY), 'utf8')).architecture.callWeb.identity, summary.identity);
  assert.deepEqual(await readCallWeb({ projectRoot: root }), result.callWeb);
  assert.equal(await readCallWeb({ projectRoot: root, identity: 'sha256:other' }), null);
  assert.deepEqual((await readdir(path.join(root, '.genesis'))).sort(), ['call-web.json', 'machine-city.json', 'program-city.json'], 'no temporary files remain');

  // A rerun of an unchanged snapshot leaves both files alone.
  assert.deepEqual((await indexCodebase({ projectRoot: root, callWeb: true })).changedFiles, []);
  // A call web that no longer matches Machine City is not read.
  await writeFile(path.join(root, CALL_WEB), source.replace('"calls":[', '"calls":[ '));
  assert.equal(await readCallWeb({ projectRoot: root }), null);
  // Nor is one whose Machine City is unreadable or gone.
  await writeFile(path.join(root, CALL_WEB), source);
  assert.deepEqual(await readCallWeb({ projectRoot: root }), result.callWeb);
  await writeFile(path.join(root, MACHINE_CITY), '{');
  assert.equal(await readCallWeb({ projectRoot: root }), null);
  await rm(path.join(root, MACHINE_CITY));
  assert.equal(await readCallWeb({ projectRoot: root }), null);
});

test('the call web is never written where Git would offer it for commit', async t => {
  const root = await usageWebProject(t, 'python', { ignored: false });
  const result = await indexCodebase({ projectRoot: root, callWeb: true });
  const [diagnostic, ...repeated] = result.diagnostics.filter(entry => entry.code === 'CALL_WEB_NOT_IGNORED');
  assert.equal(diagnostic.message, 'Add `/.genesis/call-web.json` to .gitignore');
  assert.deepEqual(repeated, []);
  assert.ok(result.machine.architecture.diagnostics.some(entry => entry.code === 'CALL_WEB_NOT_IGNORED'));
  assert.equal(result.machine.architecture.capabilities.calls, 'unconfigured');
  assert.equal(result.machine.architecture.callWeb, null);
  assert.equal(result.callWeb, undefined);
  await assert.rejects(access(path.join(root, CALL_WEB)), { code: 'ENOENT' });
  assert.ok(result.machine.architecture.entryPoints.every(entry => entry.functionIds.length === 0));
});

test('a tracked call web names the untracking, and the ignore line only when it is missing', async t => {
  const root = await usageWebProject(t, 'python');
  const git = (...args) => promisify(execFile)('git', args, { cwd: root });
  await indexCodebase({ projectRoot: root, callWeb: true });
  await git('add', '--force', '--', CALL_WEB);
  const message = async () => {
    const result = await indexCodebase({ projectRoot: root, callWeb: true });
    assert.equal(result.callWeb, undefined);
    return result.diagnostics.find(entry => entry.code === 'CALL_WEB_NOT_IGNORED')?.message;
  };
  // The ignore line is there: only the untracking is missing.
  assert.equal(await message(), 'Run `git rm --cached -- .genesis/call-web.json` and commit');
  await writeFile(path.join(root, '.gitignore'), '');
  assert.equal(await message(), 'Add `/.genesis/call-web.json` to .gitignore, then run `git rm --cached -- .genesis/call-web.json` and commit');
});

test('a source change during analysis keeps the previous call web and Machine City', async t => {
  const root = await usageWebProject(t, 'javascript');
  await indexCodebase({ projectRoot: root, callWeb: true });
  const saved = await Promise.all([CALL_WEB, MACHINE_CITY].map(file => readFile(path.join(root, file), 'utf8')));
  const source = await readFile(path.join(root, 'lib.js'), 'utf8');
  await assert.rejects(indexCodebase({ projectRoot: root, callWeb: true, observations: async facts => {
    await writeFile(path.join(root, 'lib.js'), `${source}export function later() {}\n`);
    const files = facts.files.filter(file => file.path === 'lib.js');
    return { schema: ARCHITECTURE_OBSERVATIONS_SCHEMA, adapter: 'fixture', inputs: files.map(({ path: filePath, hash }) => ({ path: filePath, hash })),
      capabilities: { pages: 'unconfigured', components: 'unconfigured', entryOperations: 'unconfigured', operationUses: 'unconfigured' },
      diagnostics: [], pages: [], registrations: [], components: [], componentUses: [], entryOperations: [], operationUses: [] };
  } }), { code: 'ARCHITECTURE_SOURCE_CHANGED' });
  assert.deepEqual(await Promise.all([CALL_WEB, MACHINE_CITY].map(file => readFile(path.join(root, file), 'utf8'))), saved);
});

test('without a call web, Machine City only gains entry points and a null call-web summary', async t => {
  const root = await usageWebProject(t, 'javascript');
  const plain = (await indexCodebase({ projectRoot: root })).machine.architecture;
  assert.equal(plain.callWeb, null);
  assert.ok(plain.entryPoints.length > 0);
  assert.ok(plain.entryPoints.every(entry => entry.functionIds.length === 0));
  assert.equal(plain.capabilities.entryPoints, 'partial');
  assert.equal(Object.hasOwn(plain.capabilities, 'functions'), false);
  assert.equal(Object.hasOwn(plain.capabilities, 'calls'), false);
  await assert.rejects(access(path.join(root, CALL_WEB)), { code: 'ENOENT' });

  // An unchanged snapshot keeps its call web when indexed without one.
  const built = (await indexCodebase({ projectRoot: root, callWeb: true })).machine.architecture;
  const kept = (await indexCodebase({ projectRoot: root })).machine.architecture;
  assert.deepEqual(kept.callWeb, built.callWeb);
  assert.deepEqual(kept.entryPoints, built.entryPoints);
  assert.equal(kept.capabilities.calls, 'complete');
  await writeFile(path.join(root, 'other.js'), 'export function format(value) { return String(value); }\n');
  const changed = (await indexCodebase({ projectRoot: root })).machine.architecture;
  assert.equal(changed.callWeb, null);
  assert.equal(await readCallWeb({ projectRoot: root }), null);
});

test('invalid call-web documents are rejected', async t => {
  const root = await usageWebProject(t, 'shell');
  const result = await indexCodebase({ projectRoot: root, callWeb: true });
  const files = result.machine.architecture.files;
  const invalid = {
    'unknown schema': [web => web.schema = 'genesis.call-web.v2', /Expected genesis\.call-web\.v1/u],
    'missing source identity': [web => web.sourceIdentity = '', /source identity/u],
    'stale file hash': [web => web.files[0].hash = 'sha256:old', /does not match the indexed source/u],
    'unknown coverage': [web => web.files[0].coverage = 'partial', /Invalid coverage/u],
    'module named by its position': [web => web.functions[0].id = 'fn:lib.sh#1:1', /Invalid or duplicate call-web function/u],
    'function id at another position': [web => web.functions[1].id = 'fn:lib.sh#2:1', /Invalid or duplicate call-web function/u],
    'unknown function kind': [web => web.functions[1].kind = 'lambda', /known kind/u],
    'dangling target': [web => web.calls[0].targets = [99], /known functions/u],
    // Indexes are positions, never property names of the function list.
    'caller named by a property': [web => web.calls[0].from = 'length', /known functions/u],
    'target named by a property': [web => web.calls[0].targets = ['constructor'], /known functions/u],
    'exact by name only': [web => web.calls[0].certainty = 'exact', /exact call needs one target from a resolver/u],
    'unresolved with targets': [web => web.calls[0].certainty = 'unresolved', /unresolved call has no targets/u],
    'site outside the caller': [web => web.calls[1].site = { start: { line: 1, column: 1 }, end: { line: 1, column: 4 } }, /inside its caller/u],
    'invalid bridge': [web => web.bridges.push({ from: 0, to: 99, kind: 'operation', operationKey: {}, certainty: 'exact' }), /Invalid call-web bridge/u],
  };
  for (const [label, [change, message]] of Object.entries(invalid)) {
    const web = structuredClone(result.callWeb); change(web);
    assert.throws(() => validateCallWeb(web, { files }), { code: 'CALL_WEB_INVALID', message }, label);
  }
  // An exact argument-flow call is a resolver's call.
  const exactFlow = structuredClone(result.callWeb);
  Object.assign(exactFlow.calls[0], { certainty: 'exact', method: 'argument-flow' });
  assert.equal(validateCallWeb(exactFlow, { files }), exactFlow);
});

test('a file past the per-file call limit keeps its first calls, says so, and makes call coverage partial', async t => {
  const many = count => `export function f() { return 1; }\nexport function g() {\n${'  f();\n'.repeat(count)}}\n`;
  const root = await usageWebProject(t, 'javascript', { files: { 'many.js': many(2001) } });
  const fromMany = web => web.calls.filter(call => web.files[web.functions[call.from].file].path === 'many.js');
  const truncated = await indexCodebase({ projectRoot: root, callWeb: true });
  assert.equal(fromMany(truncated.callWeb).length, 2000);
  assert.deepEqual(truncated.callWeb.diagnostics.filter(entry => entry.code === 'CALLS_TRUNCATED').map(entry => entry.path), ['many.js']);
  assert.equal(truncated.machine.architecture.capabilities.calls, 'partial');
  // At the limit, every call is kept and nothing is reported.
  await writeFile(path.join(root, 'many.js'), many(2000));
  const whole = await indexCodebase({ projectRoot: root, callWeb: true });
  assert.equal(fromMany(whole.callWeb).length, 2000);
  assert.deepEqual(whole.callWeb.diagnostics.filter(entry => entry.code === 'CALLS_TRUNCATED'), []);
});

test('the call web lists at most 100 diagnostics of one code and counts the rest', () => {
  const diagnostics = [
    ...Array.from({ length: 150 }, (_, index) => ({ code: 'CALLS_TRUNCATED', path: `src/f${index}.js`, message: 'Only the first calls are recorded.' })),
    ...Array.from({ length: 3 }, (_, index) => ({ code: 'FUNCTION_CONFLICT', path: `src/g${index}.js`, message: 'Inspectors disagree.' })),
  ];
  const { document } = buildCallWeb({ architecture: { files: [], relations: [], packages: [], ui: null }, extractions: new Map(),
    observations: { functions: [], calls: [], diagnostics }, sourceIdentity: 'source' });
  const listed = code => document.diagnostics.filter(entry => entry.code === code && entry.path);
  assert.deepEqual(listed('CALLS_TRUNCATED').map(entry => entry.path), diagnostics.slice(0, 100).map(entry => entry.path));
  assert.equal(listed('FUNCTION_CONFLICT').length, 3);
  assert.deepEqual(document.diagnostics.filter(entry => !entry.path), [{ code: 'CALLS_TRUNCATED', message: '50 more CALLS_TRUNCATED diagnostics are not listed.' }]);
});
