import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
// The words of `text` in order, however the Markdown wraps them.
const words = (text) => new RegExp(text.split(" ").map((word) => word.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&")).join("\\s+"), "u");

test("genesis-stack is one static optional catalog containing every curated technology", async () => {
  const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  assert.equal(manifest.name, "genesis-stack");
  assert.equal(manifest.genesis.stackPieces, "stacks/pieces");
  assert.equal(manifest.exports, undefined);
  assert.equal(manifest.dependencies, undefined);
  assert.equal(manifest.peerDependencies, undefined);

  const pieces = (await readdir(path.join(root, manifest.genesis.stackPieces)))
    .filter((name) => name.endsWith(".md"))
    .sort();
  assert.deepEqual(pieces, [
    "bucket.md",
    "cpp.md",
    "csharp.md",
    "django-mysql.md",
    "django-postgresql.md",
    "django-sqlite.md",
    "django.md",
    "express.md",
    "go.md",
    "java.md",
    "jskit-bucket.md",
    "jskit-mysql.md",
    "jskit-postgresql.md",
    "jskit-redis.md",
    "jskit.md",
    "kotlin.md",
    "laravel-mysql.md",
    "laravel-postgresql.md",
    "laravel-sqlite.md",
    "laravel.md",
    "mysql.md",
    "nextjs.md",
    "nodejs.md",
    "php.md",
    "postgresql.md",
    "python.md",
    "rails-mysql.md",
    "rails-postgresql.md",
    "rails-sqlite.md",
    "rails.md",
    "redis.md",
    "ruby.md",
    "rust.md",
    "shell.md",
    "spring-boot-mysql.md",
    "spring-boot-postgresql.md",
    "spring-boot.md",
    "sqlite.md",
    "vue.md"
  ]);

  const jskit = await readFile(path.join(root, manifest.genesis.stackPieces, "jskit.md"), "utf8");
  assert.doesNotMatch(jskit, /## Skill/u);
  assert.doesNotMatch(jskit, /@jskit-ai\/agent-docs/u);
  assert.match(jskit, /https:\/\/mobily-enterprises\.github\.io\/jskit-ai\//u);
  assert.match(jskit, /one smallest JSKIT lane/u);
  assert.match(jskit, /login-required records use the shell, authentication/u);
  assert.match(jskit, /Do not compare every\s+foundation/u);
  assert.match(jskit, /AUTH_LOCAL_SESSION_SECRET/u);
  assert.match(jskit, /An application with accounts always has the host's browser-preview login/u);
  assert.match(jskit, /`tools\/preview-identity`/u);
  // The block belongs only to apps with accounts, so the shared Outputs proposal stays without it.
  assert.doesNotMatch(jskit, /^#### Preview identity$/mu);
  assert.match(jskit, /\/guide\/framework\/material-3/u);
  assert.match(jskit, /\/guide\/app-setup\/existing-application-migration/u);
  assert.match(jskit, /## Outputs/u);
  assert.match(jskit, /^## Resource estimates$/mu);
  assert.match(jskit, /^### Output `app`$/mu);
  assert.match(jskit, /^- Startup typical MiB: `1024`$/mu);
  assert.match(jskit, /^- Running typical MiB: `768`$/mu);
  assert.match(jskit, /planning hints, not measured requirements/u);
  assert.match(jskit, /- Mode: `interactive`/u);
  assert.match(jskit, /#### Presentation/u);
  assert.doesNotMatch(jskit, /## Launch/u);
  assert.match(jskit, /- Recreate on restore: `node_modules`/u);
  assert.doesNotMatch(jskit, /Recreate on restore: `dist`/u);
  assert.doesNotMatch(
    jskit,
    /^- (?:Prepare|Build|Serve|Run|Verify).*`db:prepare`$/mu
  );

  const vue = await readFile(path.join(root, manifest.genesis.stackPieces, "vue.md"), "utf8");
  assert.doesNotMatch(vue, /## Skill/u);
  assert.match(vue, /https:\/\/vuejs\.org\/guide\//u);
  assert.match(vue, /https:\/\/vuejs\.org\/api\//u);
  assert.match(vue, /installed Vue major version/u);
  assert.match(vue, /Options API or Composition API/u);
  assert.doesNotMatch(vue, /^## Resource estimates$/mu);
  assert.match(vue, /does not create a second service/u);
  const nodejs = await readFile(path.join(root, manifest.genesis.stackPieces, "nodejs.md"), "utf8");
  assert.doesNotMatch(nodejs, /^## Resource estimates$/mu);
  assert.match(nodejs, /Never infer a command/u);
  assert.match(nodejs, /^## Connected development\n\n- Default package type: `npm`$/mu);

  for (const [id, type] of Object.entries({
    php: "composer",
    python: "pip",
    ruby: "bundler",
    go: "gomod",
    rust: "cargo",
    java: "maven",
    kotlin: "gradle",
    csharp: "nuget",
    laravel: "composer"
  })) {
    const piece = await readFile(path.join(root, manifest.genesis.stackPieces, `${id}.md`), "utf8");
    assert.match(piece, new RegExp(`^## Connected development\\n\\n- Default package type: \`${type}\`$`, "mu"), id);
    assert.equal(piece.match(/^## Connected development$/gmu).length, 1, id);
    // Vibe64 performs each typed treatment itself, so the default type alone is a complete section and the piece
    // names what Vibe64 does, never a recipe for the project's own Prepare and Verify.
    assert.match(piece, words(`that alone is complete: Vibe64 puts each connected \`${type}\` dependency in effect in the session and proves it`), id);
    assert.match(piece, words("Declare a Sources file and Prepare/Verify entries only for what Vibe64 does not do"), id);
    assert.match(piece, /^- Vibe64's [A-Za-z. ]+ treatment/mu, id);
    assert.doesNotMatch(piece, /A proven [A-Za-z. ]+ treatment|Do not invent a working recipe/u, id);
  }
  assert.match(await readFile(path.join(root, manifest.genesis.stackPieces, "kotlin.md"), "utf8"),
    words("Do not set GRADLE_USER_HOME or -g in the project's launch or test commands."));
  for (const id of ["cpp", "shell", "vue", "jskit", "mysql", "postgresql", "sqlite", "redis", "bucket"]) {
    const piece = await readFile(path.join(root, manifest.genesis.stackPieces, `${id}.md`), "utf8");
    assert.doesNotMatch(piece, /^## Connected development$/mu, id);
  }

  const cpp = await readFile(path.join(root, manifest.genesis.stackPieces, "cpp.md"), "utf8");
  assert.match(cpp, /executable, a reusable library, or both/u);
  assert.match(cpp, /do not survey alternative\s+build systems, libraries, engines, or layouts/u);

  const laravelMysql = await readFile(
    path.join(root, manifest.genesis.stackPieces, "laravel-mysql.md"),
    "utf8"
  );
  assert.match(laravelMysql, /Default `DB_HOST`: `127\.0\.0\.1`/u);
  assert.match(laravelMysql, /Default `DB_PORT`: `3306`/u);
  assert.match(laravelMysql, /Default `DB_DATABASE`: `laravel`/u);
  assert.match(laravelMysql, /Default `DB_USERNAME`: `root`/u);
  assert.doesNotMatch(laravelMysql, /Default `DB_PASSWORD`/u);
});

// npm shows the manifest's homepage on the package page; releases come from main, and the branch it named is gone.
test("genesis-stack's homepage is its README on the main branch", async () => {
  const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  assert.equal(manifest.homepage, "https://github.com/mobily-enterprises/genesis-compiler/tree/main/packages/genesis-stack#readme");
});

test("the README names each starter the catalogue offers and never says one is missing", async () => {
  const readme = await readFile(path.join(root, "README.md"), "utf8");
  const templates = JSON.parse(await readFile(path.join(root, "genesis.templates.json"), "utf8"));
  const ids = templates.templates.map((template) => template.id);
  assert.ok(ids.length > 0);
  for (const id of ids) assert.ok(readme.includes(`\`official:${id}\``), id);
  assert.doesNotMatch(readme, /No starter templates exist/u);
});

test("the README names each output JSKIT proposes Resource estimates for", async () => {
  const readme = await readFile(path.join(root, "README.md"), "utf8");
  const jskit = await readFile(path.join(root, "stacks/pieces/jskit.md"), "utf8");
  const estimates = jskit.match(/^## Resource estimates\n([\s\S]*?)(?=^## |(?![\s\S]))/mu)[1];
  const outputs = [...estimates.matchAll(/^### Output `([^`]+)`$/gmu)].map((match) => match[1]);
  assert.deepEqual(outputs, ["app", "test-app"]);
  const proposal = readme.match(/^## Resource-estimate proposals\n([\s\S]*?)(?=^## |(?![\s\S]))/mu)[1];
  for (const id of outputs) assert.ok(proposal.includes(`\`${id}\``), id);
});

// A backslash does not escape a backtick inside a Markdown code span: the text renders mangled, and an agent that copies
// it writes a heading or line its parser refuses. A span that holds backticks is delimited with double backticks.
test("no piece or README escapes a backtick with a backslash", async () => {
  const directory = path.join(root, "stacks/pieces");
  for (const name of (await readdir(directory)).filter((file) => file.endsWith(".md"))) {
    assert.doesNotMatch(await readFile(path.join(directory, name), "utf8"), /\\`/u, name);
  }
  assert.doesNotMatch(await readFile(path.join(root, "README.md"), "utf8"), /\\`/u, "README.md");
  assert.ok((await readFile(path.join(directory, "nodejs.md"), "utf8")).includes("`` ### Discovery `npm`: Direct dependencies ``"));
});

test("no piece proposes a step that runs a program from a Python environment's bin other than its python", async () => {
  // A virtual environment's console scripts name its interpreter by the environment's absolute path in their first
  // line, so they stop starting once an app runs from another folder than the one it was built in, as a host may run
  // it; `<environment>/bin/python -m <module>` starts the same program from anywhere.
  const directory = path.join(root, "stacks/pieces");
  for (const name of (await readdir(directory)).filter((file) => file.endsWith(".md"))) {
    const steps = (await readFile(path.join(directory, name), "utf8")).split("\n")
      .filter((line) => /^- (?:Prepare|Build|Migrate|Serve|Run|Verify) `/u.test(line));
    for (const line of steps) assert.doesNotMatch(line, /`[^`\s]*\/bin\/(?!python3?`)[^`/]+`/u, `${name}: ${line}`);
  }
});

test("every piece says how to apply the sanity checks with its own tools", async () => {
  const directory = path.join(root, "stacks/pieces");
  for (const name of (await readdir(directory)).filter((file) => file.endsWith(".md"))) {
    const piece = await readFile(path.join(directory, name), "utf8");
    const guidance = piece.match(/^## Guidance\n([\s\S]*?)(?=^## |(?![\s\S]))/mu)?.[1] || "";
    assert.equal(guidance.match(/^- Sanity checks with /gmu)?.length, 1, name);
  }

  const read = (id) => readFile(path.join(directory, `${id}.md`), "utf8");
  const laravel = await read("laravel");
  assert.match(laravel, /Model::shouldBeStrict\(! app\(\)->isProduction\(\)\);/u);
  assert.match(laravel, /`Model::automaticallyEagerLoadRelationships\(\)`[\s\S]+hides an N\+1 instead of exposing it/u);
  assert.match(laravel, /`expectsDatabaseQueryCount\(\)` asserts an exact number\. Use it to compare/u);
  assert.match(laravel, /php artisan test --parallel/u);
  assert.match(laravel, /php artisan schema:dump/u);
  assert.match(await read("rails"), /strict_loading_by_default = true/u);
  assert.match(await read("django"), /`models\.FETCH_RAISE` under tests/u);
  assert.match(await read("nodejs"), /Never force `--test-concurrency=1` to hide a\s+collision/u);
  assert.match(await read("go"), /unless they call `t\.Parallel\(\)`/u);
  assert.match(await read("jskit"), /Sanity checks with JSKIT\. Apply the engineering baseline's checks/u);

  // Each piece with data-access tools says how a read narrows in its query.
  assert.match(laravel, /`\$post->comments->where\(\.\.\.\)` loads every comment and filters in PHP/u);
  assert.match(await read("rails"), /the block forms of `select`, `find`\s+and `any\?` load every record/u);
  assert.match(await read("django"), /`len\(\)` or `if queryset:` loads every row/u);
  assert.match(await read("nodejs"), /never with an array's `filter`, `find`, `some` or `slice` on rows already\s+read/u);
  assert.match(await read("spring-boot"), /never with a stream `filter` over `findAll\(\)`/u);
  assert.match(await read("vue"), /give it `no-filter` and load its items on `update:search`/u);
  assert.match(await read("jskit"), /lookup field's\s+autocomplete send `q` to the server/u);
});

// A project's browser tests ran for months with no time limit, 20 s to 2 min each. The guide's "Tests: time limits"
// section is the rule; each piece with a test runner says how its own settings apply it, and JSKIT's runner owns it
// for jskit apps.
test("each piece with a test runner says how its own settings apply the test time limits", async () => {
  const read = (id) => readFile(path.join(root, "stacks/pieces", `${id}.md`), "utf8");
  const section = async (id) => {
    const guidance = (await read(id)).match(/^## Guidance\n([\s\S]*?)(?=^## |(?![\s\S]))/mu)?.[1] || "";
    assert.equal(guidance.match(/^- Test time limits with /gmu)?.length, 1, id);
    const bullet = guidance.match(/^- Test time limits with [\s\S]*?(?=^- |(?![\s\S]))/mu)[0];
    assert.match(bullet, /"Tests:\s+time\s+limits"\s+section\s+of\s+`\.agents\/skills\/genesis-project\/references\/sanity-checks\.md`/u, id);
    return bullet;
  };
  const facts = {
    nodejs: ["--test-timeout=<ms>", "testTimeout", "slowTestThreshold", "globalTimeout", "test.setTimeout(ms)", "reportSlowTests", "storageState"],
    python: ["timeout = <seconds>", "session_timeout = <seconds>", "timeout_method = signal", "@pytest.mark.timeout(<seconds>)", "--durations=10", "--junitxml=<file>", "storage_state(path=...)"],
    django: ["--durations 10", "pytest-django", "force_login(user)", "TransactionTestCase"],
    php: ['enforceTimeLimit="true"', 'defaultTimeLimit="<seconds>"', 'failOnRisky="true"', "pcntl", "--log-junit <file>"],
    laravel: ["php artisan test --profile", "phpunit.dusk.xml", "$browser->loginAs($user)", "DatabaseTruncation"],
    ruby: ["around(:example)", "Timeout.timeout", "--profile", "run_time"],
    rails: ["bin/rails test --profile", "fixtures :all"],
    go: ["-timeout", "Elapsed", "go help testflag"],
    rust: ["slow-timeout = { period", "terminate-after", "global-timeout", "[[profile.default.overrides]]", "[profile.ci.junit]"],
    csharp: ["TestTimeout", "[CancelAfter(ms)]", "--blame-hang-timeout <duration>", "TestSessionTimeout", "--show-slowest-tests <n>", "StorageStatePath"],
    java: ["junit.jupiter.execution.timeout.default", "@Timeout(<n>)", "SAME_THREAD", "forkedProcessTimeoutInSeconds", "setStorageStatePath"],
    kotlin: ["junit.jupiter.execution.timeout.default", "timeout.set(Duration.ofMinutes(<n>))"],
    "spring-boot": ["SAME_THREAD", "@DirtiesContext", "RANDOM_PORT"],
    cpp: ["ctest --timeout <seconds>", "TIMEOUT", "--output-junit <file>"],
    shell: ["timeout <duration>", "124", "137"],
    jskit: ["jskit test", "test-time-bounds.json", "`testMs`", "--test-timeout=<ms>", "https://mobily-enterprises.github.io/jskit-ai/guide/framework/test-pass#each-run-takes-the-time-its-work-needs"]
  };
  for (const [id, names] of Object.entries(facts)) {
    const bullet = (await section(id)).replace(/\s+/gu, " ");
    for (const name of names) assert.ok(bullet.includes(name), `${id}: ${name}`);
  }
});

test("a Workspace setup step names the files its command reads, and only where they are known", async () => {
  const piecesRoot = path.join(root, "stacks/pieces");
  const declared = {};
  const databaseSteps = [];
  for (const name of (await readdir(piecesRoot)).filter((file) => file.endsWith(".md")).sort()) {
    const source = await readFile(path.join(piecesRoot, name), "utf8");
    const setup = source.match(/^## Workspace setup\n([\s\S]*?)(?=^## |(?![\s\S]))/mu)?.[1] || "";
    for (const line of setup.split("\n").filter((entry) => entry.startsWith("- Prepare "))) {
      const [, database, label, inputs] = line.match(/^- Prepare (database )?`([^`]+)` (?:from ((?:`[^`]+` )+))?with /u);
      if (database) databaseSteps.push(`${name.slice(0, -".md".length)}: ${label}`);
      (declared[name.slice(0, -".md".length)] ||= {})[label] = inputs
        ? inputs.trim().split(" ").map((input) => input.slice(1, -1))
        : "every preparation";
    }
  }
  const npm = ["package.json", "package-lock.json", ".npmrc"];
  assert.deepEqual(declared, {
    django: {
      "Create virtual environment": "every preparation",
      "Install Python dependencies": ["requirements*.txt", "requirements"],
      // Installed apps can bring migrations of their own.
      "Apply migrations": "every preparation"
    },
    express: { "Install dependencies": npm },
    jskit: { "Install dependencies": ["package.json", "package-lock.json", "packages/*/package.json", ".npmrc"] },
    laravel: {
      "Install PHP dependencies": ["composer.json", "composer.lock"],
      // Packages can bring migrations of their own: composer.lock names them.
      "Migrate database": ["database/migrations", "config/database.php", "composer.lock"],
      "Install frontend dependencies": npm,
      // A build reads the whole frontend.
      "Build frontend assets": "every preparation"
    },
    nextjs: { "Install dependencies": npm },
    rails: {
      "Keep gems inside the project": "every preparation",
      "Install Ruby dependencies": ["Gemfile", "Gemfile.lock"],
      "Install JavaScript dependencies": npm,
      "Prepare database": ["db", "config/database.yml", "Gemfile.lock"],
      "Seed development data": ["db"]
    },
    "spring-boot": { "Compile application": ["**/pom.xml", "**/src/main/**", "mvnw", ".mvn"] }
  });
  // Exactly the steps that prepare the development database say so, which a staging host leaves out: its database
  // comes from its own data and the Deployment's Migrate.
  assert.deepEqual(databaseSteps, [
    "django: Apply migrations",
    "laravel: Migrate database",
    "rails: Prepare database",
    "rails: Seed development data"
  ]);
});

// node-gyp runs Python to generate its build files and a C++ compiler to build the addon, so a step that installs a
// dependency without a prebuilt binary for its platform fails unless the Stack gives that step both runtimes: a host's
// runtime guard refuses python3 to a command that did not declare `python`, and node-gyp reports only an empty Python
// path.
test("the nodejs piece says a dependency node-gyp compiles has its install and rebuild steps use cpp and python", async () => {
  const piece = await readFile(path.join(root, "stacks/pieces/nodejs.md"), "utf8");
  const guidance = piece.match(/^## Guidance\n([\s\S]*?)(?=^## |(?![\s\S]))/mu)?.[1] || "";
  assert.match(guidance, words("A dependency that node-gyp compiles"));
  assert.match(guidance, words("every step that installs or rebuilds it also uses `cpp` and `python`, the Deployment's Runtimes included."));
});

test("each server-side piece points at running on more than one server and names its own switches", async () => {
  const directory = path.join(root, "stacks/pieces");
  const read = (id) => readFile(path.join(directory, `${id}.md`), "utf8");
  const guidance = (piece) => piece.match(/^## Guidance\n([\s\S]*?)(?=^## |(?![\s\S]))/mu)?.[1] || "";
  for (const id of ["jskit", "laravel", "django", "rails", "spring-boot", "express", "nextjs"]) {
    const section = guidance(await read(id));
    assert.equal(section.match(/^- Running on more than one server with /gmu)?.length, 1, id);
    assert.match(section, /"Running\s+on\s+more\s+than\s+one\s+server"\s+section\s+of\s+`\.agents\/skills\/genesis-project\/references\/sanity-checks\.md`/u, id);
  }
  for (const id of ["nodejs", "python", "ruby", "php", "go", "rust", "java", "kotlin", "csharp"]) {
    assert.match(guidance(await read(id)), /Before\s+running\s+a\s+second\s+copy,\s+apply\s+the\s+"Running\s+on\s+more\s+than\s+one\s+server"\s+section/u, id);
  }

  // JSKIT's guide and the jskit-bucket and jskit-redis pieces own the storage and Redis settings; the jskit piece points
  // at them instead of restating names that would go stale.
  const jskit = guidance(await read("jskit"));
  const jskitServers = jskit.match(/^- Running on more than one server with JSKIT\.[\s\S]*?(?=^- |(?![\s\S]))/mu)[0];
  assert.ok(jskitServers.includes("`https://mobily-enterprises.github.io/jskit-ai/guide/app-setup/more-than-one-server`"));
  for (const name of ["jskit-bucket", "jskit-redis", "@jskit-ai/auth-provider-local-db-core", "AUTH_LOCAL_STORE_DIR", "rateLimit"]) {
    assert.ok(jskitServers.includes(`\`${name}\``), name);
  }
  assert.doesNotMatch(jskitServers, /JSKIT_STORAGE_|REALTIME_REDIS_URL/u);
  const laravel = await read("laravel");
  assert.match(laravel, /`FILESYSTEM_DISK=s3` with `AWS_ACCESS_KEY_ID`/u);
  assert.match(laravel, /`->onOneServer\(\)`/u);
  assert.match(laravel, /`migrate --isolated`/u);
  assert.match(await read("django"), /"storages\.backends\.s3\.S3Storage"`[\s\S]+`channels_redis\.core\.RedisChannelLayer`[\s\S]+Celery beat runs once/u);
  assert.match(await read("rails"), /`config\.active_storage\.service = :amazon`[\s\S]+Action\s+Cable uses the `redis` or Solid Cable adapter/u);
  assert.match(await read("spring-boot"), /Spring Session's JDBC or Redis store[\s\S]+`@SchedulerLock`/u);
  assert.match(await read("express"), /`rate-limit-redis`[\s\S]+`@socket\.io\/redis-adapter`/u);
  assert.match(await read("nextjs"), /`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`[\s\S]+`cacheMaxMemorySize: 0`/u);
  assert.match(await read("sqlite"), /An app whose data lives in SQLite runs on one server[\s\S]+Tell the person plainly/u);
  for (const id of ["postgresql", "mysql"]) {
    assert.match(await read(id), /each copy opens its own connection pool/u, id);
  }
});

test("each server-side piece maps the environments guidance onto its own names", async () => {
  const directory = path.join(root, "stacks/pieces");
  const read = (id) => readFile(path.join(directory, `${id}.md`), "utf8");
  const guidance = (piece) => piece.match(/^## Guidance\n([\s\S]*?)(?=^## |(?![\s\S]))/mu)?.[1] || "";
  const sections = {};
  for (const id of ["jskit", "laravel", "django", "rails", "spring-boot", "express", "nextjs"]) {
    const section = guidance(await read(id));
    assert.equal(section.match(/^- Environments with /gmu)?.length, 1, id);
    assert.match(section, /"Environments"\s+section\s+of\s+`\.agents\/skills\/genesis-project\/references\/sanity-checks\.md`/u, id);
    sections[id] = section;
  }
  for (const id of ["nodejs", "python", "ruby", "php", "go", "rust", "java", "kotlin", "csharp"]) {
    assert.match(guidance(await read(id)), /Before\s+deploying,\s+apply\s+the\s+guide's\s+"Environments"\s+section/u, id);
  }

  for (const name of ["APP_ENV", "NODE_ENV=production", "STAGING_EMAIL_TO", "STAGING_SMS_TO", "SIDE_EFFECTS",
    "STAGING_REACHES_REAL_PEOPLE=true", "https://mobily-enterprises.github.io/jskit-ai/guide/framework/environments"]) {
    assert.ok(sections.jskit.includes(`\`${name}\``), name);
  }
  // The host gives each deployment its APP_ENV; neither the project's settings nor its Deployment can set it.
  assert.match(sections.jskit, /the\s+host\s+gives\s+each\s+deployed\s+environment\s+`staging`\s+or\s+`production`/u);
  assert.doesNotMatch(sections.jskit, /each deployed environment's settings supply/u);
  // A JSKIT server reads APP_ENV, so a Deployment without NODE_ENV=production no longer means development mode.
  const jskitAdoption = (await read("jskit")).match(/^## Adoption\n([\s\S]*?)(?=^## )/mu)[1];
  assert.match(jskitAdoption, /a server whose `APP_ENV` is `staging` or `production` refuses to start\s+without it/u);
  assert.doesNotMatch(jskitAdoption, /has been running in development mode|simulated ones/u);
  assert.doesNotMatch(sections.jskit, /JSKIT and application code read\s+it/u);
  assert.match(sections.laravel, /`Mail::alwaysTo\(\.\.\.\)`[\s\S]+`\$this->app->environment\('staging'\)`/u);
  assert.match(sections.laravel, /`APP_DEBUG=false`/u);
  assert.match(sections.laravel, /Development is `development`, not Laravel's\s+conventional `local`/u);
  assert.match(sections.laravel, /`app\(\)->environment\('development'\)`, never `isLocal\(\)`[\s\S]+`environment\('local'\)`\s+\(Telescope's/u);
  assert.match(sections.laravel, /Tests keep Laravel's own `testing`, because its test helpers depend\s+on it/u);
  assert.match(sections.laravel, /`<env name="APP_ENV" value="testing" force="true"\/>`[\s\S]+`\.env\.testing`/u);
  assert.match(sections.laravel, /development sets\s+`APP_ENV=development`/u);
  assert.doesNotMatch(sections.laravel, /`APP_ENV=local`|ValidateCsrfToken|`\.env\.test`/u);
  assert.match(sections.rails, /`RAILS_ENV=production` on staging and production alike[\s\S]+`SandboxEmailInterceptor`[\s\S]+`ENV\["APP_ENV"\] = "test"`[\s\S]+`config\/environments\/staging\.rb`/u);
  assert.match(sections.django, /`APP_ENV`[\s\S]+`DJANGO_SETTINGS_MODULE`[\s\S]+Test runs name themselves\s+`test`[\s\S]+`send_messages\(\)`/u);
  assert.match(sections["spring-boot"], /`SPRING_PROFILES_ACTIVE` is the environment's name[\s\S]+`default` profile[\s\S]+`@ActiveProfiles\("test"\)`/u);
  assert.match(sections.express, /`NODE_ENV=production` like production[\s\S]+`app\.get\('env'\)`[\s\S]+test script sets\s+`APP_ENV=test`/u);
  assert.match(sections.nextjs, /`\.env\.production` loads on staging too[\s\S]+`NEXT_PUBLIC_`[\s\S]+test script sets\s+`APP_ENV=test`/u);
  assert.match(sections.jskit, /JSKIT's development command sets `development`\s+and its test commands `test`/u);
  assert.match(guidance(await read("csharp")), /`ASPNETCORE_ENVIRONMENT`/u);
});

// The guide lets a host say real people already use a staging copy (an app with no production yet); Vibe64 and JSKIT
// name that word STAGING_REACHES_REAL_PEOPLE=true. A framework's staging mail redirect that ignores it sends real
// people's mail to the testers' inbox.
test("each framework piece's staging mail goes to the test address unless the host says real people use that staging copy", async () => {
  for (const id of ["laravel", "rails", "django", "spring-boot", "express", "nextjs"]) {
    const piece = await readFile(path.join(root, "stacks/pieces", `${id}.md`), "utf8");
    const environments = piece.match(/^- Environments with [\s\S]*?(?=^- |^## |(?![\s\S]))/mu)?.[0] || "";
    assert.match(environments, words("the test address unless the host sets `STAGING_REACHES_REAL_PEOPLE=true`, its word that real people use that staging copy"), id);
  }
});

// Genesis runs the project's Verification, so its proposed serial command stays serial until the project switches.
test("the laravel piece says the project's Verification runs its tests in parallel once paratest is installed", async () => {
  const laravel = await readFile(path.join(root, "stacks/pieces/laravel.md"), "utf8");
  assert.match(laravel.replace(/\s+/gu, " "), /The proposed Verification runs plain `php artisan test` only because a new app lacks paratest: once it is installed, the project's Verification runs `php artisan test --parallel` too\./u);
});

// The laravel setup step already passes --force; a misquote invites an agent to "correct" it.
test("each Laravel database piece quotes the laravel piece's migrate command as written", async () => {
  for (const id of ["laravel-mysql", "laravel-postgresql", "laravel-sqlite"]) {
    const piece = (await readFile(path.join(root, "stacks/pieces", `${id}.md`), "utf8")).replace(/\s+/gu, " ");
    assert.ok(piece.includes("production deployment's migration step both run `php artisan migrate --force --no-interaction`"), id);
    assert.doesNotMatch(piece, /proposed setup runs `php artisan migrate`;/u, id);
  }
});

// `app.env` falls back to `production`, so a check of it alone boots an app with no APP_ENV as production.
test("a Laravel app with a missing or unknown APP_ENV refuses to boot", async () => {
  const laravel = (await readFile(path.join(root, "stacks/pieces/laravel.md"), "utf8")).replace(/\s+/gu, " ");
  assert.match(laravel, /refuses to boot, naming the fix, on a missing or unknown name/u);
  assert.match(laravel, /`config\('app\.declared_env'\)`, which `config\/app\.php` sets to `env\('APP_ENV'\)` without a fallback/u);
  assert.doesNotMatch(laravel, /`APP_ENV` falls back to `production`, `APP_DEBUG`/u);
});

// The interceptor is the Rails Action Mailer guide's example; the sanity checks guide, which "the guide" names
// everywhere else in the catalogue, has none.
test("rails names the guide its SandboxEmailInterceptor comes from", async () => {
  const rails = (await readFile(path.join(root, "stacks/pieces/rails.md"), "utf8")).replace(/\s+/gu, " ");
  assert.match(rails, /\(the Rails Action Mailer guide's `SandboxEmailInterceptor`\)/u);
});

// npm publishes only `files`, and Genesis reads the templates and pieces its `genesis` field names from the published
// package; the package page links its source by `repository`, and the catalogue runs under the Genesis that reads it.
test("genesis-stack publishes the files its genesis field names, from its own folder of the Genesis repository", async () => {
  const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  const genesis = JSON.parse(await readFile(path.join(root, "../../package.json"), "utf8"));
  const published = (file) => manifest.files.some((entry) => file === entry || file.startsWith(`${entry}/`));
  assert.ok(published(manifest.genesis.templates.path), manifest.genesis.templates.path);
  assert.ok(published(manifest.genesis.stackPieces), manifest.genesis.stackPieces);
  assert.deepEqual(manifest.repository, { ...genesis.repository, directory: "packages/genesis-stack" });
  assert.deepEqual(manifest.bugs, genesis.bugs);
  assert.deepEqual(manifest.engines, genesis.engines);
});

test("every starter in the catalogue has a description to choose it by", async () => {
  // `genesis templates list` shows each starter's name and description; a missing one lists as empty.
  const templates = JSON.parse(await readFile(path.join(root, "genesis.templates.json"), "utf8")).templates;
  for (const { id, description } of templates) {
    assert.equal(typeof description, "string", id);
    assert.ok(description.trim().length > 0, id);
    assert.doesNotMatch(description, /\n/u, id);
  }
});

test("the README's Connected package defaults table is each piece's own proposed default", async () => {
  const readme = await readFile(path.join(root, "README.md"), "utf8");
  const table = Object.fromEntries([...readme.matchAll(/^\| `([a-z-]+)` \| `([a-z]+)` \|$/gmu)].map((row) => [row[1], row[2]]));
  const directory = path.join(root, "stacks/pieces");
  const proposed = {};
  for (const name of (await readdir(directory)).filter((file) => file.endsWith(".md"))) {
    const type = (await readFile(path.join(directory, name), "utf8"))
      .match(/^## Connected development\n\n- Default package type: `([a-z]+)`$/mu)?.[1];
    if (type) proposed[name.slice(0, -3)] = type;
  }
  assert.deepEqual(table, proposed);
});

test("the cpp piece gives CMake FetchContent a custom treatment that leaves CMakeLists.txt alone and proves the source", async () => {
  const cpp = await readFile(path.join(root, "stacks/pieces/cpp.md"), "utf8");
  assert.match(cpp, words("an explicit `custom` type with a project-defined script"));
  assert.match(cpp, words("A proven custom treatment for CMake FetchContent: the project script configures an untracked build tree with `-DFETCHCONTENT_SOURCE_DIR_<UPPERNAME>=<source root>`, so `CMakeLists.txt` stays unchanged, and verifies from `compile_commands.json` that the dependency's sources come from the connected checkout rather than a `_deps/*-src` download."));
  assert.match(cpp, words("The project owns the repository-to-dependency name mapping."));
});

test("each database piece names its engine's own way to copy a test database, run a job once and back up", async () => {
  const read = (id) => readFile(path.join(root, "stacks/pieces", `${id}.md`), "utf8");
  const postgresql = await read("postgresql");
  assert.match(postgresql, words("A database per test worker can be copied from one prepared database with `CREATE DATABASE <name> TEMPLATE <prepared>`, which needs no other session connected to the template."));
  assert.match(postgresql, words("A job that must run once can hold a `pg_try_advisory_lock` while it runs."));
  assert.match(await read("mysql"), words("A job that must run once can hold a named lock from `GET_LOCK()` while it runs."));
  const sqlite = await read("sqlite");
  assert.match(sqlite, words("Use SQLite's online backup API or `VACUUM INTO` for a consistent backup of a running database, including committed WAL data. Do not copy only the main file while writers are active."));
  assert.match(sqlite, words("with one database file per test worker, prepared once per run rather than migrated per file."));
});

// 24 Dec 2026: sqlite was the only database piece with no `## Deslop` field, so a Deslop pass over a SQLite app had no
// persistence guidance; each SQL database piece now gives the same three rules in its engine's words.
test("each SQL database piece gives the Deslop pass one persistence boundary, its integration's migrations and kept history", async () => {
  const read = (id) => readFile(path.join(root, "stacks/pieces", `${id}.md`), "utf8");
  const deslop = (piece) => piece.match(/^## Deslop\n([\s\S]*?)(?=^## |(?![\s\S]))/mu)?.[1] || "";
  for (const id of ["mysql", "postgresql", "sqlite"]) {
    const section = deslop(await read(id));
    assert.match(section, words("transaction ownership, and database error translation at one persistence boundary."), id);
    assert.match(section, /migration lifecycle instead of\s+adding parallel/u, id);
    assert.match(section, words("Preserve migration history and data semantics. Deslop is not permission for destructive schema changes."), id);
  }
});
