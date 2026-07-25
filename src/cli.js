import process from "node:process";

import {
  checkProgram,
  convertProject,
  initializeProject,
  readAgentPrompt,
  readProgramAuthorPrompt,
  resolveStack,
  statusFile,
  syncChanged,
  synchronizeFile,
} from "./index.js";

const USAGE = `Usage:
  genesis <program-or-implementation>
  genesis status <program-or-implementation>
  genesis import <implementation>
  genesis compile <Program>
  genesis sync <program-or-implementation>
  genesis sync --changed
  genesis convert [path...]
  genesis convert [path...] --write
  genesis convert --resume
  genesis init
  genesis init --resume
  genesis init --abort
  genesis stack resolve
  genesis check
  genesis author-prompt
  genesis agent-prompt

Options:
  --project-root <path>  Set the project root (default: current directory)
  --base <revision>      Compare with an explicit Git revision
  --dry-run              Generate changes without installing them
  --write                Install import or a reviewed conversion plan
  --json                 Emit machine-readable JSON
  --jsonl                Stream progress and the final result as JSON lines
  --changed              Synchronize all changed modules
  --resume               Resume an interrupted conversion or initialization
  --abort                Discard an unfinished initialization run
  -h, --help             Show this help
`;

const COMMANDS = new Set([
  "agent-prompt",
  "author-prompt",
  "check",
  "compile",
  "convert",
  "import",
  "init",
  "stack",
  "status",
  "sync",
]);

const OPTION_NAMES = new Map([
  ["--project-root", "projectRoot"],
  ["--base", "base"],
  ["--dry-run", "dryRun"],
  ["--write", "write"],
  ["--json", "json"],
  ["--jsonl", "jsonl"],
  ["--changed", "changed"],
  ["--resume", "resume"],
  ["--abort", "abort"],
]);

const OPTIONS_WITH_VALUES = new Set(["--project-root", "--base"]);

class CliDiagnostic extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = "CliDiagnostic";
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

function argumentDiagnostic(code, message, argument, details = {}) {
  return new CliDiagnostic(code, message, {
    argument,
    ...details,
  });
}

function parseArguments(argv) {
  const args = Array.from(argv);

  if (
    args.length === 0 ||
    args[0] === "help" ||
    args.includes("--help") ||
    args.includes("-h")
  ) {
    return { command: "help" };
  }

  let command = null;
  const inputPaths = [];
  const options = {
    abort: false,
    base: undefined,
    changed: false,
    dryRun: false,
    json: false,
    jsonl: false,
    projectRoot: undefined,
    resume: false,
    write: false,
  };
  const suppliedOptions = new Set();

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];

    if (argument.startsWith("-")) {
      const optionName = OPTION_NAMES.get(argument);
      if (optionName === undefined) {
        throw argumentDiagnostic(
          "CLI_UNKNOWN_OPTION",
          `Unknown option: ${argument}`,
          argument,
        );
      }

      suppliedOptions.add(argument);
      if (OPTIONS_WITH_VALUES.has(argument)) {
        const value = args[index + 1];
        if (value === undefined || value.startsWith("-")) {
          throw argumentDiagnostic(
            "CLI_MISSING_OPTION_VALUE",
            `Option ${argument} requires a value`,
            argument,
          );
        }
        options[optionName] = value;
        index += 1;
      } else {
        options[optionName] = true;
      }
      continue;
    }

    if (command === null && inputPaths.length === 0 && COMMANDS.has(argument)) {
      command = argument;
      continue;
    }

    inputPaths.push(argument);
  }

  if (command === null) {
    command = "sync";
  }

  if (options.write && options.dryRun) {
    throw argumentDiagnostic(
      "CLI_CONFLICTING_OPTIONS",
      "Options --write and --dry-run cannot be used together",
      "--write",
      { conflictingArgument: "--dry-run" },
    );
  }

  if (options.json && options.jsonl) {
    throw argumentDiagnostic(
      "CLI_CONFLICTING_OPTIONS",
      "Options --json and --jsonl cannot be used together",
      "--json",
      { conflictingArgument: "--jsonl" },
    );
  }

  if (command === "init" && options.resume && options.abort) {
    throw argumentDiagnostic(
      "CLI_CONFLICTING_OPTIONS",
      "Options --resume and --abort cannot be used together",
      "--resume",
      { conflictingArgument: "--abort" },
    );
  }

  if (command === "init" && options.abort && options.dryRun) {
    throw argumentDiagnostic(
      "CLI_CONFLICTING_OPTIONS",
      "Options --abort and --dry-run cannot be used together",
      "--abort",
      { conflictingArgument: "--dry-run" },
    );
  }

  if (inputPaths.length > 0 && options.changed) {
    throw argumentDiagnostic(
      "CLI_PATH_WITH_CHANGED",
      `Module path ${inputPaths[0]} cannot be combined with --changed`,
      inputPaths[0],
      { conflictingArgument: "--changed" },
    );
  }

  const applicable = applicableOptions(command);
  for (const option of suppliedOptions) {
    if (!applicable.has(option)) {
      throw argumentDiagnostic(
        "CLI_OPTION_NOT_APPLICABLE",
        `Option ${option} is not applicable to ${command}`,
        option,
        { command },
      );
    }
  }

  if (command === "sync" && options.changed) {
    if (inputPaths.length > 0) {
      throw argumentDiagnostic(
        "CLI_PATH_WITH_CHANGED",
        `Module path ${inputPaths[0]} cannot be combined with --changed`,
        inputPaths[0],
        { conflictingArgument: "--changed" },
      );
    }
  } else if (["compile", "import", "status", "sync"].includes(command)) {
    if (inputPaths.length === 0) {
      throw argumentDiagnostic(
        "CLI_MISSING_PATH",
        `Command ${command} requires one module path`,
        command,
      );
    }
    if (inputPaths.length > 1) {
      throw argumentDiagnostic(
        "CLI_EXTRA_PATH",
        `Unexpected extra module path: ${inputPaths[1]}`,
        inputPaths[1],
        { firstPath: inputPaths[0] },
      );
    }
  } else if (command === "convert") {
    if (options.resume && inputPaths.length > 0) {
      throw argumentDiagnostic(
        "CLI_PATH_WITH_RESUME",
        "Command convert --resume does not accept paths",
        inputPaths[0],
      );
    }
  } else if (command === "stack") {
    if (inputPaths[0] !== "resolve") {
      throw argumentDiagnostic(
        "CLI_STACK_ACTION_REQUIRED",
        "Command stack requires the action resolve",
        inputPaths[0] ?? "stack",
      );
    }
    if (inputPaths.length > 1) {
      throw argumentDiagnostic(
        "CLI_EXTRA_PATH",
        `Unexpected argument for stack resolve: ${inputPaths[1]}`,
        inputPaths[1],
      );
    }
  } else if (inputPaths.length > 0) {
    throw argumentDiagnostic(
      "CLI_EXTRA_PATH",
      `Command ${command} does not accept a module path: ${inputPaths[0]}`,
      inputPaths[0],
      { command },
    );
  }

  return {
    command,
    inputPath: inputPaths[0] ?? null,
    inputPaths,
    options,
  };
}

function applicableOptions(command) {
  switch (command) {
    case "sync":
      return new Set([
        "--project-root",
        "--base",
        "--dry-run",
        "--write",
        "--json",
        "--jsonl",
        "--changed",
      ]);
    case "compile":
    case "import":
      return new Set([
        "--project-root",
        "--base",
        "--dry-run",
        "--write",
        "--json",
        "--jsonl",
      ]);
    case "status":
      return new Set(["--project-root", "--base", "--json", "--jsonl"]);
    case "check":
      return new Set(["--project-root", "--json", "--jsonl"]);
    case "convert":
      return new Set([
        "--project-root",
        "--write",
        "--dry-run",
        "--json",
        "--jsonl",
        "--resume",
      ]);
    case "init":
      return new Set([
        "--project-root",
        "--dry-run",
        "--json",
        "--jsonl",
        "--resume",
        "--abort",
      ]);
    case "stack":
      return new Set([
        "--project-root",
        "--dry-run",
        "--json",
        "--jsonl",
      ]);
    case "agent-prompt":
    case "author-prompt":
      return new Set(["--json"]);
    default:
      return new Set();
  }
}

function toDiagnostic(error) {
  if (error instanceof CliDiagnostic) {
    return {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    };
  }

  if (
    error !== null &&
    typeof error === "object" &&
    error.diagnostic !== null &&
    typeof error.diagnostic === "object"
  ) {
    return error.diagnostic;
  }

  const code =
    error !== null &&
    typeof error === "object" &&
    typeof error.code === "string"
      ? error.code
      : "CLI_EXECUTION_FAILED";
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "The command failed";

  return {
    code,
    message,
    ...(error !== null &&
    typeof error === "object" &&
    error.details !== undefined
      ? { details: error.details }
      : {}),
  };
}

function writeText(stream, text) {
  stream.write(String(text));
}

function writeLine(stream, value = "") {
  const text = String(value);
  writeText(stream, text.endsWith("\n") ? text : `${text}\n`);
}

function terminalColorEnabled(stream) {
  if (process.env.NO_COLOR !== undefined) return false;
  if (process.env.FORCE_COLOR === "0") return false;
  if (
    process.env.FORCE_COLOR !== undefined &&
    process.env.FORCE_COLOR !== ""
  ) {
    return true;
  }
  return Boolean(stream.isTTY);
}

function formatProgress(event, color = false) {
  if (typeof event === "string") {
    return event;
  }
  if (event === null || typeof event !== "object") {
    return String(event);
  }

  const label =
    event.message ??
    event.summary ??
    event.detail ??
    event.phase ??
    event.type ??
    event.kind;

  if (label !== undefined) {
    const text = String(label);
    if (event.code === "CODEX_REASONING_SUMMARY") {
      const plain = text.replace(/\*\*/gu, "");
      return color ? `\u001b[36m${plain}\u001b[0m` : plain;
    }
    return text;
  }
  return JSON.stringify(event);
}

function createProgressWriter(json, jsonl) {
  if (json) {
    return undefined;
  }

  if (jsonl) {
    return (event) => {
      writeLine(process.stdout, JSON.stringify(event));
    };
  }

  const color = terminalColorEnabled(process.stderr);
  return (event) => {
    writeLine(process.stderr, formatProgress(event, color));
  };
}

function formatPair(pair) {
  if (typeof pair === "string") {
    return pair;
  }
  if (pair === null || typeof pair !== "object") {
    return null;
  }

  return (
    pair.programPath ??
    pair.implementationPath ??
    pair.inputPath ??
    pair.path ??
    null
  );
}

function writeDiagnosticItems(diagnostics, indent = "") {
  if (!Array.isArray(diagnostics)) {
    return;
  }

  for (const diagnostic of diagnostics) {
    if (typeof diagnostic === "string") {
      writeLine(process.stdout, `${indent}${diagnostic}`);
      continue;
    }
    if (diagnostic === null || typeof diagnostic !== "object") {
      writeLine(process.stdout, `${indent}${String(diagnostic)}`);
      continue;
    }

    const code =
      typeof diagnostic.code === "string" ? `${diagnostic.code}: ` : "";
    const message =
      diagnostic.message ??
      diagnostic.summary ??
      diagnostic.reason ??
      JSON.stringify(diagnostic);
    writeLine(process.stdout, `${indent}${code}${message}`);
  }
}

function writeNamedItems(label, items) {
  if (!Array.isArray(items) || items.length === 0) {
    return;
  }

  writeLine(process.stdout, `${label}:`);
  for (const item of items) {
    writeLine(
      process.stdout,
      `  - ${typeof item === "string" ? item : JSON.stringify(item)}`,
    );
  }
}

function writeSynchronizationResult(result, includePair = true) {
  if (typeof result.diff === "string" && result.diff.length > 0) {
    writeLine(process.stdout, result.diff);
  }

  const report =
    result.report !== null && typeof result.report === "object"
      ? result.report
      : null;
  const summary = report?.summary ?? result.summary;
  if (typeof summary === "string" && summary.length > 0) {
    writeLine(process.stdout, summary);
  }

  writeNamedItems("Program changes", report?.programChanges);
  writeNamedItems("Implementation changes", report?.implementationChanges);
  writeNamedItems(
    "Preserved implementation details",
    report?.preservedImplementationDetails,
  );
  writeNamedItems("Shared definition proposals", report?.sharedDefinitionProposals);

  const diagnostics = [
    ...(Array.isArray(result.diagnostics) ? result.diagnostics : []),
    ...(Array.isArray(report?.diagnostics) ? report.diagnostics : []),
  ];
  if (diagnostics.length > 0) {
    writeLine(process.stdout, "Diagnostics:");
    writeDiagnosticItems(diagnostics, "  ");
  }

  const pair = includePair ? formatPair(result.pair) : null;
  const status = result.status ?? report?.status ?? "completed";
  const mode = typeof result.mode === "string" ? ` (${result.mode})` : "";
  const pairLabel = pair === null ? "" : ` ${pair}:`;
  writeLine(process.stdout, `${pairLabel} ${status}${mode}`.trimStart());
}

function writeChangedResult(result) {
  if (Array.isArray(result.results)) {
    for (const item of result.results) {
      if (item !== null && typeof item === "object") {
        writeSynchronizationResult(item);
      }
    }
  }

  const skipped = Array.isArray(result.skippedPaths) ? result.skippedPaths : [];
  writeLine(
    process.stdout,
    `Skipped ${skipped.length} changed path${skipped.length === 1 ? "" : "s"}.`,
  );
  for (const path of skipped) {
    writeLine(
      process.stdout,
      `  - ${typeof path === "string" ? path : JSON.stringify(path)}`,
    );
  }
  writeLine(process.stdout, `Changed synchronization: ${result.status}`);
}

function writeProgramCheckResult(result) {
  const files = Array.isArray(result.files) ? result.files : [];
  for (const file of files) {
    if (file === null || typeof file !== "object") {
      writeLine(process.stdout, String(file));
      continue;
    }

    const diagnostics = Array.isArray(file.diagnostics) ? file.diagnostics : [];
    writeLine(
      process.stdout,
      `${file.programPath ?? "(unknown Program file)"}: ${
        diagnostics.length === 0 ? "ok" : "invalid"
      }`,
    );
    writeDiagnosticItems(diagnostics, "  ");
  }

  const removed = Array.isArray(result.removedProjectionPaths)
    ? result.removedProjectionPaths
    : [];
  if (removed.length > 0) {
    writeNamedItems("Removed projection paths", removed);
  }
  writeLine(process.stdout, `Program check: ${result.status}`);
}

function writeConversionResult(result) {
  const inventory = result.inventory ?? {};
  writeLine(process.stdout, `Conversion plan: ${result.status}`);
  if (result.planId) writeLine(process.stdout, `Plan: ${result.planId}`);
  writeNamedItems("Stack context changes", result.stackResolution?.changedFiles);
  if (result.guidance) writeLine(process.stdout, result.guidance);
  for (const [label, field] of [
    ["Complete modules", "completeModules"],
    ["Partial modules", "partialModules"],
    ["Owned primaries", "ownedPrimaries"],
    ["Owned auxiliaries", "ownedAuxiliaries"],
    ["Supported unowned files", "supportedUnowned"],
    ["Final artifacts", "finalArtifacts"],
    ["Tests", "tests"],
    ["Generated or ignored files", "generatedOrIgnored"],
    ["Missing owned files", "missingOwnedFiles"],
    ["Ownership conflicts", "ownershipConflicts"],
    ["Orphaned Genesis modules", "orphanedGenesisModules"],
  ]) {
    writeNamedItems(label, inventory[field]);
  }
  writeNamedItems("Deterministic actions", result.deterministicActions);
  writeNamedItems("Proposed modules", result.semanticProposal?.modules);
  writeNamedItems("Proposed final artifacts", result.semanticProposal?.finalArtifacts);
  writeNamedItems("Writes outside selected scope", result.outsideScopeWrites);
  writeDiagnosticItems(result.semanticProposal?.diagnostics, "  ");
}

function writeStatusResult(result) {
  const pair = formatPair(result.pair);
  const prefix = pair === null ? "Pair" : pair;
  const mode = typeof result.mode === "string" ? ` (${result.mode})` : "";
  writeLine(process.stdout, `${prefix}: ${result.status}${mode}`);
}

function writeInitializationResult(result) {
  if (typeof result.diff === "string" && result.diff.length > 0) {
    writeLine(process.stdout, result.diff);
  }
  if (result.summary) writeLine(process.stdout, result.summary);
  writeNamedItems("Program files", result.programFiles);
  writeNamedItems("Implementation files", result.implementationFiles);
  writeNamedItems("Retained files", result.retainedFiles);
  writeNamedItems("Verification", result.verification);
  writeLine(
    process.stdout,
    `Initialization: ${result.status}${result.applied ? " (installed)" : " (not installed)"}`,
  );
}

function writeStackResolutionResult(result) {
  if (typeof result.diff === "string" && result.diff.length > 0) {
    writeLine(process.stdout, result.diff);
  }
  if (result.report?.summary) writeLine(process.stdout, result.report.summary);
  writeNamedItems("Stack context changes", result.changedFiles);
  writeDiagnosticItems(result.report?.diagnostics, "  ");
  writeLine(
    process.stdout,
    `Stack resolution: ${result.status}${result.applied ? " (installed)" : " (not installed)"}`,
  );
}

function writeHumanResult(command, result) {
  if (typeof result === "string") {
    writeText(process.stdout, result);
    return;
  }

  if (result === null || typeof result !== "object") {
    writeLine(process.stdout, result);
    return;
  }

  switch (command) {
    case "check":
      writeProgramCheckResult(result);
      break;
    case "status":
      writeStatusResult(result);
      break;
    case "convert":
      writeConversionResult(result);
      break;
    case "init":
      writeInitializationResult(result);
      break;
    case "stack":
      writeStackResolutionResult(result);
      break;
    case "changed":
      writeChangedResult(result);
      break;
    default:
      writeSynchronizationResult(result);
      break;
  }
}

function writeJsonResult(result) {
  writeLine(process.stdout, JSON.stringify(result));
}

function writeJsonlResult(command, result) {
  writeLine(process.stdout, JSON.stringify({
    type: "genesis.result",
    command,
    result,
  }));
}

function writeFailure(diagnostic, json, jsonl = false) {
  if (jsonl) {
    writeLine(process.stdout, JSON.stringify({
      type: "genesis.error",
      diagnostic,
    }));
    return;
  }
  if (json) {
    writeLine(process.stderr, JSON.stringify(diagnostic));
    return;
  }

  const code =
    typeof diagnostic.code === "string" ? `${diagnostic.code}: ` : "";
  writeLine(process.stderr, `${code}${diagnostic.message ?? "The command failed"}`);
}

function resultStatus(command, result) {
  if (command === "check") {
    return result?.status === "invalid" ? 2 : 0;
  }

  if (
    result?.status === "blocked" ||
    result?.status === "replan-required" ||
    result?.report?.status === "blocked" ||
    (Array.isArray(result?.results) &&
      result.results.some(
        (item) =>
          item?.status === "blocked" || item?.report?.status === "blocked",
      ))
  ) {
    return 2;
  }
  return 0;
}

async function executeCommand(parsed) {
  const { command, inputPath, inputPaths, options } = parsed;
  const onEvent = createProgressWriter(options.json, options.jsonl);

  switch (command) {
    case "agent-prompt":
      return {
        outputCommand: command,
        result: await readAgentPrompt(),
      };
    case "author-prompt":
      return {
        outputCommand: command,
        result: await readProgramAuthorPrompt(),
      };
    case "check":
      return {
        outputCommand: command,
        result: await checkProgram({
          projectRoot: options.projectRoot ?? process.cwd(),
        }),
      };
    case "convert":
      return {
        outputCommand: command,
        result: await convertProject({
          onEvent,
          paths: inputPaths,
          projectRoot: options.projectRoot ?? process.cwd(),
          resume: options.resume,
          write: options.write && !options.dryRun,
        }),
      };
    case "init":
      return {
        outputCommand: command,
        result: await initializeProject({
          abort: options.abort,
          onEvent,
          projectRoot: options.projectRoot ?? process.cwd(),
          resume: options.resume,
          write: !options.dryRun,
        }),
      };
    case "stack":
      return {
        outputCommand: command,
        result: await resolveStack({
          onEvent,
          projectRoot: options.projectRoot ?? process.cwd(),
          write: !options.dryRun,
        }),
      };
    case "status":
      return {
        outputCommand: command,
        result: await statusFile({
          base: options.base,
          inputPath,
          projectRoot: options.projectRoot ?? process.cwd(),
        }),
      };
    case "sync":
      if (options.changed) {
        return {
          outputCommand: "changed",
          result: await syncChanged({
            base: options.base,
            onEvent,
            projectRoot: options.projectRoot ?? process.cwd(),
            write: !options.dryRun,
          }),
        };
      }
      return {
        outputCommand: command,
        result: await synchronizeFile({
          base: options.base,
          inputPath,
          onEvent,
          operation: "sync",
          projectRoot: options.projectRoot ?? process.cwd(),
          write: !options.dryRun,
        }),
      };
    case "import":
      return {
        outputCommand: command,
        result: await synchronizeFile({
          base: options.base,
          inputPath,
          onEvent,
          operation: "import",
          projectRoot: options.projectRoot ?? process.cwd(),
          write: options.write && !options.dryRun,
        }),
      };
    case "compile":
      return {
        outputCommand: command,
        result: await synchronizeFile({
          base: options.base,
          inputPath,
          onEvent,
          operation: "compile",
          projectRoot: options.projectRoot ?? process.cwd(),
          write: !options.dryRun,
        }),
      };
    default:
      throw new CliDiagnostic(
        "CLI_UNKNOWN_COMMAND",
        `Unknown command: ${command}`,
        { argument: command },
      );
  }
}

export async function runCli(argv = process.argv.slice(2)) {
  let json = false;
  let jsonl = false;

  try {
    const args = Array.from(argv);
    json = args.includes("--json");
    jsonl = args.includes("--jsonl");
    const parsed = parseArguments(args);
    if (parsed.command === "help") {
      writeText(process.stdout, USAGE);
      return 0;
    }

    json = parsed.options.json;
    jsonl = parsed.options.jsonl;
    const { outputCommand, result } = await executeCommand(parsed);
    if (json) {
      writeJsonResult(result);
    } else if (jsonl) {
      writeJsonlResult(outputCommand, result);
    } else {
      writeHumanResult(outputCommand, result);
    }
    return resultStatus(outputCommand, result);
  } catch (error) {
    writeFailure(toDiagnostic(error), json, jsonl);
    return 1;
  }
}
