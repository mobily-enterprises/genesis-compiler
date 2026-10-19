#!/usr/bin/env node
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planPublication } from "./npm-publication.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

function run(args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("npm", args, { cwd: root, stdio: "inherit", ...options });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`npm ${args[0]} failed (${signal || code}).`));
    });
  });
}

async function main() {
  const [target, ...flags] = process.argv.slice(2);
  if (!["compiler", "stack"].includes(target) || flags.some(flag => flag !== "--dry-run")) {
    throw new Error("Usage: npm run release:npm:publish -- <compiler|stack> [--dry-run]");
  }
  const cwd = target === "stack" ? path.join(root, "packages/genesis-stack") : root;
  const dryRun = flags.includes("--dry-run");
  if (target === "compiler") {
    // Codex compares an installed plugin with this manifest, so it must carry the released version.
    const manifest = path.join(root, "plugins/genesis/.codex-plugin/plugin.json");
    const { version } = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
    const pluginVersion = existsSync(manifest) ? JSON.parse(await readFile(manifest, "utf8")).version : version;
    if (pluginVersion !== version) {
      throw new Error(`Codex plugin manifest version ${pluginVersion} must equal package version ${version}.`);
    }
  }
  const token = String(process.env.NPM_TOKEN || "").trim();
  if (!dryRun && !token) throw new Error("NPM_TOKEN is required for publish.");
  const git = args => execFileSync("git", args, {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30_000
  }).trim();
  if (!dryRun && git(["branch", "--show-current"]) !== "main") {
    throw new Error("Publish requires the main branch.");
  }
  if (!dryRun && git(["status", "--porcelain", "--untracked-files=all"])) {
    throw new Error("Publish requires a clean checkout; commit all release changes first.");
  }
  if (!dryRun) {
    const remoteMain = git(["ls-remote", "--exit-code", "origin", "refs/heads/main"]).split(/\s+/u)[0];
    if (git(["rev-parse", "HEAD"]) !== remoteMain) {
      throw new Error("Publish requires HEAD to match origin's main branch; reconcile and push main first.");
    }
  }

  const directory = await mkdtemp(path.join(tmpdir(), "genesis-npmrc-"));
  const config = path.join(directory, "npmrc");
  const env = { ...process.env, NPM_TOKEN: token };
  try {
    if (token) await writeFile(config, "registry=https://registry.npmjs.org/\n//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n", { mode: 0o600 });
    if (!dryRun) await run(["whoami", "--registry=https://registry.npmjs.org", "--userconfig", config], { env });
    const packageJson = JSON.parse(await readFile(path.join(cwd, "package.json"), "utf8"));
    const [entry] = await planPublication([{ dir: cwd, packageJson }], {
      directory, registry: "https://registry.npmjs.org", configPath: token ? config : "", env
    });
    if (!dryRun && entry.state === "publish") {
      await run(["publish", entry.tarball, "--access=public", "--tag=latest", "--registry=https://registry.npmjs.org", "--userconfig", config], { env });
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

main().catch(error => {
  process.stderr.write(`release-npm failed: ${error.message}\n`);
  process.exitCode = 1;
});
