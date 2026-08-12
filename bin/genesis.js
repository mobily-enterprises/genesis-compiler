#!/usr/bin/env node

import process from "node:process";

import { runCli } from "../src/cli.js";

let stdoutClosed = false;
process.stdout.on("error", (error) => {
  if (error?.code !== "EPIPE") throw error;
  stdoutClosed = true;
  process.exitCode = 0;
});

const status = await runCli(process.argv.slice(2));
process.exitCode = stdoutClosed ? 0 : status;
