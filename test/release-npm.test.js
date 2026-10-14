import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

async function fixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "genesis-release-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const repo = path.join(directory, "repo");
  const tools = path.join(directory, "tools");
  await mkdir(path.join(repo, "scripts"), { recursive: true });
  await mkdir(path.join(repo, "packages/genesis-stack"), { recursive: true });
  await mkdir(tools);
  await copyFile(new URL("../scripts/release-npm.mjs", import.meta.url), path.join(repo, "scripts/release-npm.mjs"));
  await writeFile(path.join(repo, "package.json"), '{}\n');
  await writeFile(path.join(repo, "packages/genesis-stack/package.json"), '{}\n');
  const git = (...args) => execFileSync("git", args, { cwd: repo, stdio: "pipe" });
  git("init", "--initial-branch=main");
  git("config", "user.email", "release-test@example.invalid");
  git("config", "user.name", "Release test");
  git("add", ".");
  git("commit", "-m", "Release fixture");
  execFileSync("git", ["init", "--bare", path.join(directory, "origin.git")], { stdio: "pipe" });
  git("remote", "add", "origin", path.join(directory, "origin.git"));
  git("push", "origin", "main");
  const log = path.join(directory, "calls.jsonl");
  await writeFile(path.join(tools, "npm"), `#!${process.execPath}
const fs=require('node:fs');
const args=process.argv.slice(2);
const configIndex=args.indexOf('--userconfig');
const config=configIndex===-1?null:args[configIndex+1];
const entry={args,cwd:process.cwd(),config};
if(config){
  entry.mode=fs.statSync(config).mode&0o777;
  entry.tokenPresent=Boolean(process.env.NPM_TOKEN);
  entry.environmentReference=fs.readFileSync(config,'utf8').includes('\${NPM_TOKEN}');
}
fs.appendFileSync(process.env.RELEASE_TEST_LOG,JSON.stringify(entry)+'\\n');
process.exit(process.env.RELEASE_TEST_FAIL===args[0]?1:0);
`, { mode: 0o755 });
  return {
    repo, git,
    run(args, env = {}) {
      return spawnSync(process.execPath, [path.join(repo, "scripts/release-npm.mjs"), ...args], {
        encoding: "utf8",
        env: { ...process.env, PATH: tools + path.delimiter + process.env.PATH, NPM_TOKEN: "fixture-token", RELEASE_TEST_LOG: log, ...env }
      });
    },
    async calls() {
      if (!existsSync(log)) return [];
      return (await readFile(log, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    }
  };
}

test("publishes either package from clean pushed main and removes private npm config", async t => {
  for (const target of ["compiler", "stack"]) {
    await t.test(target, async t => {
      const f = await fixture(t);
      const result = f.run([target]);
      assert.equal(result.status, 0, result.stderr);
      const calls = await f.calls();
      assert.deepEqual(calls.map(call => call.args[0]), ["whoami", "publish"]);
      assert.equal(calls[1].cwd, target === "stack" ? path.join(f.repo, "packages/genesis-stack") : f.repo);
      for (const call of calls) {
        assert.equal(call.mode, 0o600);
        assert.equal(call.tokenPresent, true);
        assert.equal(call.environmentReference, true);
        assert.equal(existsSync(call.config), false);
      }
      assert.equal(result.stdout.includes("fixture-token"), false);
      assert.equal(result.stderr.includes("fixture-token"), false);
    });
  }
});

test("removes npm configuration after authentication or publication fails", async t => {
  for (const command of ["whoami", "publish"]) {
    await t.test(command, async t => {
      const f = await fixture(t);
      const result = f.run(["compiler"], { RELEASE_TEST_FAIL: command });
      assert.equal(result.status, 1);
      const calls = await f.calls();
      assert.deepEqual(calls.map(call => call.args[0]), command === "whoami" ? ["whoami"] : ["whoami", "publish"]);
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

test("dry run uses selected package without credentials or publication", async t => {
  const f = await fixture(t);
  f.git("switch", "-c", "session");
  const result = f.run(["stack", "--dry-run"], { NPM_TOKEN: "" });
  assert.equal(result.status, 0, result.stderr);
  const calls = await f.calls();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args[0], "pack");
  assert.ok(calls[0].args.includes("--dry-run"));
  assert.equal(calls[0].config, null);
  assert.equal(calls[0].cwd, path.join(f.repo, "packages/genesis-stack"));
});
