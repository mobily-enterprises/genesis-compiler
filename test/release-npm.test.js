import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { publicationFixture as fixture } from "./npm-publication-fixture.js";

test("publishes either package from clean pushed main and removes private npm config", async t => {
  for (const target of ["compiler", "stack"]) {
    await t.test(target, async t => {
      const f = await fixture(t);
      const result = f.run([target]);
      assert.equal(result.status, 0, result.stderr);
      const calls = await f.calls();
      assert.deepEqual(calls.map(call => call.args[0]), ["whoami", "pack", "view", "publish"]);
      assert.equal(calls[1].cwd, target === "stack" ? path.join(f.repo, "packages/genesis-stack") : f.repo);
      for (const call of calls) {
        assert.equal(call.mode, 0o600);
        assert.equal(call.tokenPresent, true);
        assert.equal(existsSync(call.config), false);
      }
      assert.equal(result.stdout.includes("fixture-token"), false);
      assert.equal(result.stderr.includes("fixture-token"), false);
    });
  }
});

test("removes npm configuration after authentication or publication fails", async t => {
  for (const command of ["whoami", "pack", "view", "publish"]) {
    await t.test(command, async t => {
      const f = await fixture(t);
      const result = f.run(["compiler"], { RELEASE_TEST_FAIL: command });
      assert.equal(result.status, 1);
      const calls = await f.calls();
      const commands = ["whoami", "pack", "view", "publish"];
      assert.deepEqual(calls.map(call => call.args[0]), commands.slice(0, commands.indexOf(command) + 1));
      assert.equal(existsSync(calls[0].config), false);
    });
  }
});

test("refuses missing credentials, wrong branch, dirty source, and unpushed source before npm", async t => {
  for (const condition of ["token", "branch", "dirty", "unpushed"]) {
    await t.test(condition, async t => {
      const f = await fixture(t);
      if (condition === "branch") f.git("switch", "-c", "session");
      if (condition === "dirty") await writeFile(path.join(f.repo, "uncommitted"), "work");
      if (condition === "unpushed") f.git("commit", "--allow-empty", "-m", "Unpublished source");
      const result = f.run(["compiler"], condition === "token" ? { NPM_TOKEN: "" } : {});
      assert.equal(result.status, 1);
      assert.deepEqual(await f.calls(), []);
    });
  }
});

test("refuses a compiler release whose Codex plugin manifest has another version", async t => {
  const f = await fixture(t);
  const manifest = path.join(f.repo, "plugins/genesis/.codex-plugin/plugin.json");
  await mkdir(path.dirname(manifest), { recursive: true });
  await writeFile(manifest, JSON.stringify({ name: "genesis", version: "0.9.0" }) + "\n");
  f.git("add", ".");
  f.git("commit", "-m", "Stale plugin manifest");
  f.git("push", "origin", "main");
  const result = f.run(["compiler"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Codex plugin manifest version 0\.9\.0 must equal package version 1\.0\.0/);
  assert.deepEqual(await f.calls(), []);
});

test("dry run uses selected package without credentials or publication", async t => {
  const f = await fixture(t);
  f.git("switch", "-c", "session");
  const result = f.run(["stack", "--dry-run"], { NPM_TOKEN: "" });
  assert.equal(result.status, 0, result.stderr);
  const calls = await f.calls();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].args[0], "pack");
  assert.equal(calls[1].args[0], "view");
  assert.equal(calls[0].config, null);
  assert.equal(calls[0].cwd, path.join(f.repo, "packages/genesis-stack"));
});

test("skips identical releases, including tarballs with different container metadata", async t => {
  for (const mtime of [1000, 2000]) {
    await t.test(String(mtime), async t => {
      const f = await fixture(t);
      await f.published(0, { mtime });
      const result = f.run(["compiler"]);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /Skip matching release/u);
      const calls = await f.calls();
      assert.equal(calls.some(call => call.args[0] === "publish"), false);
      assert.equal(calls.filter(call => call.args[0] === "pack").length, mtime === 1000 ? 1 : 2);
      assert.equal(existsSync(calls[0].config), false);
    });
  }
});

test("rejects different contents under an existing version", async t => {
  const f = await fixture(t);
  await f.published(0, { content: "export const value = 2;\n" });
  const result = f.run(["compiler"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /published contents differ at package\/index.js.*new version/u);
  const calls = await f.calls();
  assert.equal(calls.some(call => call.args[0] === "publish"), false);
  assert.equal(existsSync(calls[0].config), false);
});

test("registry failures remain failures and never become a new publication", async t => {
  for (const code of ["E401", "E403", "E503", "ENOTFOUND"]) {
    await t.test(code, async t => {
      const f = await fixture(t);
      const result = f.run(["compiler"], { RELEASE_TEST_FAIL: "view", RELEASE_TEST_CODE: code });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Registry state is unknown/u);
      const calls = await f.calls();
      assert.equal(calls.some(call => call.args[0] === "publish"), false);
      assert.equal(existsSync(calls[0].config), false);
    });
  }
});

test("rejects a published archive that does not match registry integrity", async t => {
  const f = await fixture(t);
  await f.published(0, { integrity: "sha512-AAAA" });
  const result = f.run(["compiler"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /does not match registry integrity/u);
  assert.equal((await f.calls()).some(call => call.args[0] === "publish"), false);
});

test("empty successful registry metadata does not mean a version is absent", async t => {
  const f = await fixture(t);
  const result = f.run(["compiler"], { RELEASE_TEST_NULL_METADATA: "1" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid JSON/u);
  assert.equal((await f.calls()).some(call => call.args[0] === "publish"), false);
});
