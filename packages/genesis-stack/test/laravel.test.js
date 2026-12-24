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
