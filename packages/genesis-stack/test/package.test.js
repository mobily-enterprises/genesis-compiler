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

test("a Workspace setup step names the files its command reads, and only where they are known", async () => {
  const piecesRoot = path.join(root, "stacks/pieces");
  const declared = {};
  for (const name of (await readdir(piecesRoot)).filter((file) => file.endsWith(".md")).sort()) {
    const source = await readFile(path.join(piecesRoot, name), "utf8");
    const setup = source.match(/^## Workspace setup\n([\s\S]*?)(?=^## |(?![\s\S]))/mu)?.[1] || "";
    for (const line of setup.split("\n").filter((entry) => entry.startsWith("- Prepare "))) {
      const [, label, inputs] = line.match(/^- Prepare `([^`]+)` (?:from ((?:`[^`]+` )+))?with /u);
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
