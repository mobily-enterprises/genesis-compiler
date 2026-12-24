import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const pieces = path.resolve(fileURLToPath(new URL("../stacks/pieces/", import.meta.url)));
const read = (id) => readFile(path.join(pieces, `${id}.md`), "utf8");

function section(source, name) {
  const match = source.match(new RegExp(`^## ${name}\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "mu"));
  assert.ok(match, `missing ## ${name}`);
  return match[1];
}

const entries = (source, name) => section(source, name).split("\n").filter((line) => line.startsWith("- "));

test("laravel proposes exact run, readiness, verification and deployment lines, and Laravel's own .env", async () => {
  const laravel = await read("laravel");
  // Laravel reads `.env` itself; the host writes the supplied values there.
  assert.deepEqual(entries(laravel, "Environment files"), ["- Dotenv `.env`"]);

  assert.deepEqual(entries(laravel, "Workspace setup"), [
    "- Prepare `Install PHP dependencies` from `composer.json` `composer.lock` with `php` when `composer.json` exists: `composer` `install` `--no-interaction`",
    "- Prepare database `Migrate database` from `database/migrations` `config/database.php` `composer.lock` with `php` when `artisan` exists: `php` `artisan` `migrate` `--force` `--no-interaction`",
    "- Prepare `Install frontend dependencies` from `package.json` `package-lock.json` `.npmrc` with `nodejs` when `package.json` exists: `npm` `install`",
    "- Prepare `Build frontend assets` with `nodejs` when `package.json` exists: `npm` `run` `build`",
  ]);

  const outputs = section(laravel, "Outputs");
  for (const line of [
    "### Target `app`: Run Laravel app",
    "- Mode: `interactive`",
    "- Runtimes: `php`",
    "- Run `Develop`: `php` `artisan` `serve` `--host` `{host}` `--port` `{port}`",
    "- Kind: `web`",
    "- Preferred port: `8000`",
    "- URL path: `/`",
    // Laravel's built-in health route, which the Guidance says to keep.
    "- Ready when: `GET` `/up` returns `200`",
  ]) {
    assert.ok(outputs.split("\n").includes(line), line);
  }
  assert.match(section(laravel, "Guidance"), /Use Laravel's built-in `\/up` health route/u);

  assert.deepEqual(entries(laravel, "Verification"), ["- Verify `application`: `php` `artisan` `test`"]);

  assert.deepEqual(entries(laravel, "Deployment"), [
    "- Runtimes: `php` `nodejs`",
    "- Recreate on restore: `vendor` `node_modules`",
    "- Ready when: `GET` `/up` returns `200`",
    "- Prepare `Install PHP dependencies`: `composer` `install` `--no-dev` `--optimize-autoloader` `--no-interaction`",
    "- Prepare `Install frontend dependencies`: `npm` `ci`",
    "- Build `Build frontend assets`: `npm` `run` `build`",
    "- Migrate `Migrate database`: `php` `artisan` `migrate` `--force` `--no-interaction`",
    "- Serve `Serve`: `sh` `-c` `exec php artisan serve --host=\"$HOST\" --port=\"$PORT\"`",
  ]);
});

// Genesis runs the project's Verification, so its proposed serial command stays serial until the project switches.
test("the laravel piece says the project's Verification runs its tests in parallel once paratest is installed", async () => {
  const laravel = await read("laravel");
  assert.match(laravel.replace(/\s+/gu, " "), /The proposed Verification runs plain `php artisan test` only because a new app lacks paratest: once it is installed, the project's Verification runs `php artisan test --parallel` too\./u);
});

// The laravel setup step already passes --force; a misquote invites an agent to "correct" it.
test("each Laravel database piece quotes the laravel piece's migrate command as written", async () => {
  for (const id of ["laravel-mysql", "laravel-postgresql", "laravel-sqlite"]) {
    const piece = (await read(id)).replace(/\s+/gu, " ");
    assert.ok(piece.includes("production deployment's migration step both run `php artisan migrate --force --no-interaction`"), id);
    assert.doesNotMatch(piece, /proposed setup runs `php artisan migrate`;/u, id);
  }
});

test("the laravel piece's Guidance quotes its own setup and deployment migrate command as they run it", async () => {
  const laravel = (await read("laravel")).replace(/\s+/gu, " ");
  assert.match(laravel, /The proposed Workspace setup runs `php artisan migrate --force --no-interaction` after Composer installation\./u);
  assert.match(laravel, /then `php artisan migrate --force --no-interaction`, then serves the application/u);
  assert.doesNotMatch(laravel, /`php artisan migrate --force`/u);
});

// `app.env` falls back to `production`, so a check of it alone boots an app with no APP_ENV as production.
test("a Laravel app with a missing or unknown APP_ENV refuses to boot", async () => {
  const laravel = (await read("laravel")).replace(/\s+/gu, " ");
  assert.match(laravel, /refuses to boot, naming the fix, on a missing or unknown name/u);
  assert.match(laravel, /`config\('app\.declared_env'\)`, which `config\/app\.php` sets to `env\('APP_ENV'\)` without a fallback/u);
  assert.doesNotMatch(laravel, /`APP_ENV` falls back to `production`, `APP_DEBUG`/u);
});

test("the php piece sizes paratest from the machine's test budget", async () => {
  const guidance = section(await read("php"), "Guidance").replace(/\s+/gu, " ");
  assert.match(guidance, /`--processes <budget>`, the machine's test budget the sanity checks guide's "Tests: time" section names, never a fixed number/u);
});
