import process from "node:process";

import {
  addStack,
  checkProgram,
  convertProject,
  initializeProject,
  initializeStack,
  inspectRealization,
  listStackPieces,
  moveModule,
  readAgentPrompt,
  readProgramAuthorPrompt,
  rebindModule,
  removeModule,
  resolveStack,
  seedStack,
  statusFile,
  syncChanged,
  synchronizeFile,
} from "./index.js";

const USAGE = `Usage:
  genesis <program-or-implementation>
  genesis status <program-or-implementation>
  genesis realization <program-or-implementation>
  genesis import <implementation>
  genesis compile <Program>
  genesis sync <program-or-implementation>
  genesis sync --changed
  genesis convert [path...]
  genesis convert [path...] --write
  genesis convert --resume
  genesis convert --abort
  genesis move <module> <new-Program-path>
  genesis rebind <module> --target <implementation> [--environment <id>]
  genesis rebind <module> --target <implementation> [--environment <id>] --write
  genesis rebind --resume
  genesis rebind --abort
  genesis remove <module>
  genesis remove <module> --write
  genesis init
  genesis init --resume
  genesis init --abort
  genesis stack init
  genesis stack list
  genesis stack add <piece...>
  genesis stack resolve
  genesis seed-stack [piece...]
  genesis seed-stack --resume
  genesis seed-stack --abort
  genesis check
  genesis check --realized
  genesis author-prompt
  genesis agent-prompt

Options:
  --project-root <path>  Set the project root (default: current directory)
  --base <revision>      Compare with an explicit Git revision
  --hint <text>          Add ordered realization evidence for one module or conversion plan
  --target <path>        Select the exact primary implementation for rebind
  --environment <id>     Select a declared execution environment for rebind
  --dry-run              Generate changes without installing them
  --write                Install import, ready rebind, removal, or reviewed conversion
  --json                 Emit machine-readable JSON
  --jsonl                Stream progress and the final result as JSON lines
  --changed              Synchronize all changed modules
  --realized             Require the complete project to be realized during check
  --resume               Resume interrupted init, stack research, conversion, or rebind
  --abort                Discard safe unfinished init, stack, conversion, or rebind work
  -h, --help             Show this help

Run \`genesis help --verbose\` for command explanations and examples.
`;

const VERBOSE_COMMAND_HELP = Object.freeze([
  {
    usage: "genesis stack init",
    description:
      "Creates the minimal genesis/stack.md skeleton without AI and never overwrites an existing stack.",
  },
  {
    usage: "genesis stack list",
    description:
      "Lists the bundled technology pieces with descriptions, dependencies, and conflicts. It needs no project and invokes no AI.",
  },
  {
    usage: "genesis stack add <piece...>",
    description:
      "Mechanically composes known pieces and their dependency closure into stack.md. Unknown pieces direct you to explicit seed-stack research.",
  },
  {
    usage: "genesis seed-stack [piece...]",
    description:
      "Durably researches technologies, improves stack.md, and preserves proposals for useful reusable pieces that are not yet bundled.",
  },
  {
    usage: "genesis seed-stack --resume",
    description:
      "Continues the preserved stack-research workspace and Codex session with any previous diagnostics.",
  },
  {
    usage: "genesis seed-stack --abort",
    description:
      "Discards an unfinished private stack-research run without changing the project stack.",
  },
  {
    usage: "genesis stack resolve",
    description:
      "Turns a bare request into registered stack pieces (for example, Make a web app uses the JSKIT + MySQL default), or curates an established stack.",
  },
  {
    usage: "genesis init",
    description:
      "Automatically resolves bare stack intent, constructs a native application, independently reviews it, assimilates it into Program modules, verifies it, and checkpoints it.",
  },
  {
    usage: "genesis init --resume",
    description:
      "Continues the exact preserved initialization workspace and Codex session instead of starting the application again.",
  },
  {
    usage: "genesis init --abort",
    description:
      "Discards an unfinished private initialization run without installing its candidate into the project.",
  },
  {
    usage: "genesis import <implementation>",
    description:
      "Explicitly adopts a suitable unowned implementation as a new primary Program module. It previews unless --write is supplied.",
  },
  {
    usage: "genesis convert [path...]",
    description:
      "Inventories an existing or partial codebase and saves an AI-planned module, ownership, relocation, and test-migration proposal without applying it. Directories are adoption scopes; files are sparse anchors whose related generator family is discovered from evidence. Repeat --hint <text> for recent native generator work or other bounded realization evidence.",
  },
  {
    usage: "genesis convert [path...] --write",
    description:
      "Applies the unchanged reviewed conversion plan through a recoverable journal, then performs structural and project verification.",
  },
  {
    usage: "genesis convert --resume",
    description:
      "Continues an interrupted conversion from its private journal after proving that the working state is safe.",
  },
  {
    usage: "genesis convert --abort",
    description:
      "Discards an unfinished private conversion only when no conversion action is present in the project.",
  },
  {
    usage: "genesis move <module> <new-Program-path>",
    description:
      "Atomically moves one established module, its conventional auxiliaries, references, ownership, projection, and checkpoint.",
  },
  {
    usage:
      "genesis rebind <module> --target <implementation> [--environment <id>]",
    description:
      "Builds and verifies a durable architectural proposal for a different explicit realization while preserving the current implementation.",
  },
  {
    usage:
      "genesis rebind <module> --target <implementation> [--environment <id>] --write",
    description:
      "Installs only the unchanged ready proposal matching the supplied request; it never generates and installs unseen work in one step.",
  },
  {
    usage: "genesis rebind --resume",
    description:
      "Continues the exact preserved rebind candidate and diagnostics without restarting architectural generation.",
  },
  {
    usage: "genesis rebind --abort",
    description:
      "Discards the active private rebind run without changing the project.",
  },
  {
    usage: "genesis remove <module>",
    description:
      "Previews exact removal of one unreferenced established module without changing the project.",
  },
  {
    usage: "genesis remove <module> --write",
    description:
      "Recomputes the exact removal set, then installs it only when no Program consumer, source import, or package exposure remains.",
  },
  {
    usage: "genesis realization <program-or-implementation>",
    description:
      "Resolves a Program, primary, or auxiliary to its environment, exact owned files, and installed target adapter without AI or writes.",
  },
  {
    usage: "genesis status <program-or-implementation>",
    description:
      "Reports the resolved module, changed sides, dependencies, and required synchronization mode without Codex or writes.",
  },
  {
    usage: "genesis <program-or-implementation>",
    description:
      "Shorthand for sync. Resolves an established module and chooses the direction from its accepted state and current changes.",
  },
  {
    usage: "genesis sync <program-or-implementation>",
    description:
      "Synchronizes one established module in the required direction. Repeat --hint <text> to supply known realization evidence for that change; owned auxiliaries identify their owner and unowned files are refused.",
  },
  {
    usage: "genesis compile <Program>",
    description:
      "Forces Program-to-implementation direction. It creates a missing implementation or makes the smallest preserving patch.",
  },
  {
    usage: "genesis sync --changed",
    description:
      "Maps Git changes and affected dependencies through ownership, then synchronizes the established modules one at a time.",
  },
  {
    usage: "genesis check",
    description:
      "Deterministically validates semantic Program and any stack or ownership that exists. Missing realization is reported as incomplete without invalidating Program.",
  },
  {
    usage: "genesis check --realized",
    description:
      "Adds the strict whole-project requirement that every Program module has a valid binding, adapter, and owned implementation.",
  },
  {
    usage: "genesis author-prompt",
    description:
      "Prints the canonical rules another AI should follow when writing Program Markdown modules.",
  },
  {
    usage: "genesis agent-prompt",
    description:
      "Prints the complete low-level workflow a project-development AI should follow when changing Program, implementation, and stack context.",
  },
]);

const COMMANDS = new Set([
  "agent-prompt",
  "author-prompt",
  "check",
  "compile",
  "convert",
  "import",
  "init",
  "move",
  "realization",
  "rebind",
  "remove",
  "seed-stack",
  "stack",
  "status",
  "sync",
]);

const OPTION_NAMES = new Map([
  ["--project-root", "projectRoot"],
  ["--base", "base"],
  ["--hint", "compilationHints"],
  ["--target", "targetPath"],
  ["--environment", "environment"],
  ["--dry-run", "dryRun"],
  ["--write", "write"],
  ["--json", "json"],
  ["--jsonl", "jsonl"],
  ["--changed", "changed"],
  ["--realized", "realized"],
  ["--resume", "resume"],
  ["--abort", "abort"],
]);

const OPTIONS_WITH_VALUES = new Set([
  "--project-root",
  "--base",
  "--hint",
  "--target",
  "--environment",
]);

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
    return {
      command: "help",
      verbose: args.includes("--verbose"),
    };
  }

  let command = null;
  const inputPaths = [];
  const options = {
    abort: false,
    base: undefined,
    changed: false,
    compilationHints: [],
    dryRun: false,
    environment: undefined,
    json: false,
    jsonl: false,
    projectRoot: undefined,
    realized: false,
    resume: false,
    targetPath: undefined,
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
        if (optionName === "compilationHints") {
          options.compilationHints.push(value);
        } else {
          options[optionName] = value;
        }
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

  if (
    ["convert", "init", "rebind", "seed-stack"].includes(command)
    && options.resume
    && options.abort
  ) {
    throw argumentDiagnostic(
      "CLI_CONFLICTING_OPTIONS",
      "Options --resume and --abort cannot be used together",
      "--resume",
      { conflictingArgument: "--abort" },
    );
  }

  if (
    ["convert", "init", "rebind", "seed-stack"].includes(command)
    && options.abort
    && options.dryRun
  ) {
    throw argumentDiagnostic(
      "CLI_CONFLICTING_OPTIONS",
      "Options --abort and --dry-run cannot be used together",
      "--abort",
      { conflictingArgument: "--dry-run" },
    );
  }

  if (command === "convert" && options.resume && options.dryRun) {
    throw argumentDiagnostic(
      "CLI_CONFLICTING_OPTIONS",
      "Options --resume and --dry-run cannot be used together for convert",
      "--resume",
      { conflictingArgument: "--dry-run" },
    );
  }

  if (command === "convert" && options.abort && options.write) {
    throw argumentDiagnostic(
      "CLI_CONFLICTING_OPTIONS",
      "Options --abort and --write cannot be used together for convert",
      "--abort",
      { conflictingArgument: "--write" },
    );
  }

  if (
    command === "rebind"
    && (options.resume || options.abort)
    && options.write
  ) {
    throw argumentDiagnostic(
      "CLI_CONFLICTING_OPTIONS",
      `Options --${options.resume ? "resume" : "abort"} and --write cannot be used together for rebind`,
      options.resume ? "--resume" : "--abort",
      { conflictingArgument: "--write" },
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

  const applicable = applicableOptions(command, inputPaths[0]);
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
    if (options.compilationHints.length > 0) {
      throw argumentDiagnostic(
        "CLI_OPTION_NOT_APPLICABLE",
        "Option --hint is not applicable to sync --changed",
        "--hint",
        { command: "sync --changed" },
      );
    }
    if (inputPaths.length > 0) {
      throw argumentDiagnostic(
        "CLI_PATH_WITH_CHANGED",
        `Module path ${inputPaths[0]} cannot be combined with --changed`,
        inputPaths[0],
        { conflictingArgument: "--changed" },
      );
    }
  } else if (["compile", "import", "realization", "status", "sync"].includes(command)) {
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
    if ((options.resume || options.abort) && inputPaths.length > 0) {
      throw argumentDiagnostic(
        options.resume ? "CLI_PATH_WITH_RESUME" : "CLI_PATH_WITH_ABORT",
        `Command convert --${options.resume ? "resume" : "abort"} does not accept paths`,
        inputPaths[0],
      );
    }
  } else if (command === "move") {
    if (inputPaths.length < 2) {
      throw argumentDiagnostic(
        "CLI_MISSING_PATH",
        "Command move requires one module and one new Program path",
        inputPaths.length === 0 ? "move" : inputPaths[0],
      );
    }
    if (inputPaths.length > 2) {
      throw argumentDiagnostic(
        "CLI_EXTRA_PATH",
        `Unexpected extra path: ${inputPaths[2]}`,
        inputPaths[2],
      );
    }
  } else if (command === "rebind") {
    if (options.resume || options.abort) {
      if (inputPaths.length > 0) {
        throw argumentDiagnostic(
          options.resume ? "CLI_PATH_WITH_RESUME" : "CLI_PATH_WITH_ABORT",
          `Command rebind --${options.resume ? "resume" : "abort"} does not accept a module path`,
          inputPaths[0],
        );
      }
      if (options.targetPath !== undefined || options.environment !== undefined) {
        const argument = options.targetPath !== undefined
          ? "--target"
          : "--environment";
        throw argumentDiagnostic(
          "CLI_OPTION_NOT_APPLICABLE",
          `Option ${argument} is not applicable to rebind --${options.resume ? "resume" : "abort"}`,
          argument,
          { command: "rebind" },
        );
      }
    } else {
      if (inputPaths.length === 0) {
        throw argumentDiagnostic(
          "CLI_MISSING_PATH",
          "Command rebind requires one established module path",
          "rebind",
        );
      }
      if (inputPaths.length > 1) {
        throw argumentDiagnostic(
          "CLI_EXTRA_PATH",
          `Unexpected extra module path: ${inputPaths[1]}`,
          inputPaths[1],
        );
      }
      if (options.targetPath === undefined) {
        throw argumentDiagnostic(
          "CLI_MISSING_OPTION",
          "Command rebind requires --target <implementation>",
          "--target",
        );
      }
    }
  } else if (command === "remove") {
    if (inputPaths.length === 0) {
      throw argumentDiagnostic(
        "CLI_MISSING_PATH",
        "Command remove requires one module path",
        "remove",
      );
    }
    if (inputPaths.length > 1) {
      throw argumentDiagnostic(
        "CLI_EXTRA_PATH",
        `Unexpected extra module path: ${inputPaths[1]}`,
        inputPaths[1],
      );
    }
  } else if (command === "stack") {
    if (!["add", "init", "list", "resolve"].includes(inputPaths[0])) {
      throw argumentDiagnostic(
        "CLI_STACK_ACTION_REQUIRED",
        "Command stack requires the action init, list, add, or resolve",
        inputPaths[0] ?? "stack",
      );
    }
    if (["init", "list", "resolve"].includes(inputPaths[0]) && inputPaths.length > 1) {
      throw argumentDiagnostic(
        "CLI_EXTRA_PATH",
        `Unexpected argument for stack ${inputPaths[0]}: ${inputPaths[1]}`,
        inputPaths[1],
      );
    }
    if (inputPaths[0] === "add" && inputPaths.length === 1) {
      throw argumentDiagnostic(
        "CLI_STACK_PIECE_REQUIRED",
        "Command stack add requires at least one stack piece",
        "add",
      );
    }
  } else if (command === "seed-stack") {
    if ((options.resume || options.abort) && inputPaths.length > 0) {
      throw argumentDiagnostic(
        options.resume ? "CLI_PATH_WITH_RESUME" : "CLI_PATH_WITH_ABORT",
        `Command seed-stack --${options.resume ? "resume" : "abort"} does not accept piece ids`,
        inputPaths[0],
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

const COMMAND_OPTIONS = Object.freeze({
  "agent-prompt": ["--json"],
  "author-prompt": ["--json"],
  check: ["--project-root", "--realized", "--json", "--jsonl"],
  compile: ["--project-root", "--base", "--hint", "--dry-run", "--json", "--jsonl"],
  convert: [
    "--project-root",
    "--hint",
    "--write",
    "--dry-run",
    "--json",
    "--jsonl",
    "--resume",
    "--abort",
  ],
  import: ["--project-root", "--base", "--hint", "--dry-run", "--write", "--json", "--jsonl"],
  init: ["--project-root", "--dry-run", "--json", "--jsonl", "--resume", "--abort"],
  move: ["--project-root", "--dry-run", "--json", "--jsonl"],
  rebind: [
    "--project-root",
    "--target",
    "--environment",
    "--write",
    "--json",
    "--jsonl",
    "--resume",
    "--abort",
  ],
  remove: ["--project-root", "--write", "--json", "--jsonl"],
  realization: ["--project-root", "--json", "--jsonl"],
  "seed-stack": [
    "--project-root",
    "--dry-run",
    "--json",
    "--jsonl",
    "--resume",
    "--abort",
  ],
  status: ["--project-root", "--base", "--json", "--jsonl"],
  sync: ["--project-root", "--base", "--hint", "--dry-run", "--json", "--jsonl", "--changed"],
});

function applicableOptions(command, action = null) {
  if (command === "stack") {
    return new Set(
      action === "list"
        ? ["--json", "--jsonl"]
        : ["--project-root", "--dry-run", "--json", "--jsonl"],
    );
  }
  return new Set(COMMAND_OPTIONS[command] ?? []);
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

const TERMINAL_STYLE = Object.freeze({
  command: "1;33",
  conflict: "31",
  dependency: "33",
  example: "32",
  heading: "1;36",
  muted: "2",
  piece: "1;36",
  progress: "36",
  summary: "1;32",
});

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

function styleTerminal(text, style, enabled) {
  return enabled
    ? `\u001b[${style}m${text}\u001b[0m`
    : text;
}

function writeVerboseHelp() {
  const color = terminalColorEnabled(process.stdout);
  writeLine(
    process.stdout,
    "Genesis keeps readable Program modules and their precious managed implementation synchronized.",
  );
  writeLine(process.stdout);
  writeLine(
    process.stdout,
    styleTerminal("COMMANDS", TERMINAL_STYLE.heading, color),
  );
  writeLine(process.stdout);

  for (const command of VERBOSE_COMMAND_HELP) {
    writeLine(
      process.stdout,
      styleTerminal(`  ${command.usage}`, TERMINAL_STYLE.command, color),
    );
    writeLine(process.stdout, `      ${command.description}`);
    writeLine(process.stdout);
  }

  writeLine(
    process.stdout,
    styleTerminal(
      "EXAMPLE — START A NEW PROJECT",
      TERMINAL_STYLE.heading,
      color,
    ),
  );
  writeLine(process.stdout);
  writeLine(process.stdout, "  1. Create a Git project and an empty stack:");
  for (const line of [
    "mkdir my-app && cd my-app",
    "git init",
    "genesis stack init",
  ]) {
    writeLine(
      process.stdout,
      styleTerminal(`     $ ${line}`, TERMINAL_STYLE.example, color),
    );
  }
  writeLine(process.stdout);
  writeLine(
    process.stdout,
    "  2. Describe the requested application under ## Provided in genesis/stack.md.",
  );
  writeLine(
    process.stdout,
    "     For example, write Make a web app. Genesis selects the registered default and composes it mechanically:",
  );
  for (const line of [
    "genesis init",
  ]) {
    writeLine(
      process.stdout,
      styleTerminal(`     $ ${line}`, TERMINAL_STYLE.example, color),
    );
  }
  writeLine(
    process.stdout,
    "     Use genesis stack list and genesis stack add <piece...> when you want to choose pieces explicitly.",
  );
  writeLine(process.stdout);
  writeLine(
    process.stdout,
    "  3. For an intentional feature, edit its genesis/...md module first, then:",
  );
  for (const line of [
    "genesis status genesis/application.md",
    "genesis sync genesis/application.md",
    "genesis check",
  ]) {
    writeLine(
      process.stdout,
      styleTerminal(`     $ ${line}`, TERMINAL_STYLE.example, color),
    );
  }
  writeLine(
    process.stdout,
    "     Replace the example module path with one created for your application.",
  );
  writeLine(process.stdout);
  writeLine(
    process.stdout,
    styleTerminal(
      "EXAMPLE — ADOPT AN EXISTING PROJECT",
      TERMINAL_STYLE.heading,
      color,
    ),
  );
  writeLine(process.stdout);
  writeLine(
    process.stdout,
    "  Preview the architectural plan, review it, then explicitly apply that same plan:",
  );
  for (const line of [
    "genesis convert",
    "genesis convert --write",
    "genesis check",
  ]) {
    writeLine(
      process.stdout,
      styleTerminal(`  $ ${line}`, TERMINAL_STYLE.example, color),
    );
  }
  writeLine(process.stdout);
  writeLine(
    process.stdout,
    "Use --project-root <path> from another directory, repeat --hint <text> for known realization evidence during one-module work or conversion planning, use --dry-run where supported, and use --json or --jsonl for controllers.",
  );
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
      return styleTerminal(plain, TERMINAL_STYLE.progress, color);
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
    // Stack initialization is one atomic action whose final result prints the
    // same summary. Keep its structured JSONL event while avoiding a duplicate
    // line in ordinary human output.
    if (event?.code === "STACK_INITIALIZED") return;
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
  if (result.program) writeLine(process.stdout, `Semantic Program: ${result.program}`);
  if (result.realization) writeLine(process.stdout, `Realization: ${result.realization}`);
  writeNamedItems("Unbound modules", result.unboundModules);
  writeLine(process.stdout, `Program check: ${result.status}`);
}

function writeConversionResult(result) {
  if (result.status === "aborted") {
    if (result.summary) writeLine(process.stdout, result.summary);
    writeLine(process.stdout, `Conversion: aborted${result.planId ? ` (${result.planId})` : ""}`);
    return;
  }
  const inventory = result.inventory ?? {};
  writeLine(
    process.stdout,
    `${result.inventory ? "Conversion plan" : "Conversion"}: ${result.status}`,
  );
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
    ["Anchored Program modules", "anchoredPrograms"],
  ]) {
    writeNamedItems(label, inventory[field]);
  }
  writeNamedItems("Deterministic actions", result.deterministicActions);
  writeNamedItems("Proposed modules", result.semanticProposal?.modules);
  writeNamedItems("Proposed final artifacts", result.semanticProposal?.finalArtifacts);
  writeNamedItems("Anchor expansion", result.anchorExpansion);
  writeNamedItems("Unrelated reviewed changes", result.unrelatedChangedPaths);
  writeNamedItems("Writes outside selected scope", result.outsideScopeWrites);
  writeDiagnosticItems(result.anchorDiagnostics, "  ");
  writeDiagnosticItems(result.semanticProposal?.diagnostics, "  ");
}

function writeLifecycleResult(result) {
  if (result.summary) writeLine(process.stdout, result.summary);
  writeNamedItems("Moved files", result.movedFiles);
  writeNamedItems("Changed files", result.changedFiles);
  writeNamedItems("Deleted files", result.deletedFiles);
  writeLine(
    process.stdout,
    `Module lifecycle: ${result.status}${result.applied ? " (installed)" : " (preview)"}`,
  );
}

function writeRebindResult(result) {
  if (result.summary) writeLine(process.stdout, result.summary);
  if (result.runId) writeLine(process.stdout, `Run: ${result.runId}`);
  if (result.proposal?.proposalId) {
    writeLine(process.stdout, `Proposal: ${result.proposal.proposalId}`);
  }
  if (result.proposal?.current) {
    writeLine(
      process.stdout,
      `  current: ${result.proposal.current.primary} (${result.proposal.current.environment})`,
    );
  }
  if (result.proposal?.requested) {
    writeLine(
      process.stdout,
      `  requested: ${result.proposal.requested.primary} (${result.proposal.requested.environment})`,
    );
  }
  writeNamedItems("Compatibility facades", result.proposal?.compatibilityFacades);
  writeNamedItems("Affected Program consumers", result.proposal?.programConsumers);
  writeNamedItems(
    "Affected implementation consumers",
    result.proposal?.implementationConsumers,
  );
  writeNamedItems("Relevant native manifests", result.proposal?.nativeManifests);
  writeNamedItems("Changed files", result.proposal?.changedFiles);
  writeDiagnosticItems(result.diagnostics, "  ");
  writeLine(
    process.stdout,
    `Rebind: ${result.status}${result.applied ? " (installed)" : " (proposal only)"}`,
  );
}

function writeStatusResult(result) {
  const pair = formatPair(result.pair);
  const prefix = pair === null ? "Pair" : pair;
  const mode = typeof result.mode === "string" ? ` (${result.mode})` : "";
  writeLine(process.stdout, `${prefix}: ${result.status}${mode}`);
}

function writeRealizationResult(result) {
  writeLine(process.stdout, `${result.programFile}: ${result.environment.id}`);
  writeLine(process.stdout, `  primary: ${result.primary}`);
  for (const auxiliary of result.auxiliaries) {
    writeLine(process.stdout, `  auxiliary: ${auxiliary}`);
  }
  writeLine(
    process.stdout,
    `  target adapter: ${result.targetAdapter}${result.implicit ? " (compatibility shorthand)" : ""}`,
  );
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
  if (result.selection?.recipe) {
    writeLine(process.stdout, `Selected stack recipe: ${result.selection.recipe}`);
  }
  writeNamedItems("Selected stack pieces", result.selection?.pieces);
  writeNamedItems("Composed stack components", result.composition?.components);
  writeNamedItems("Unknown technologies", result.selection?.unknown);
  writeNamedItems("Stack context changes", result.changedFiles);
  writeDiagnosticItems(result.report?.diagnostics, "  ");
  writeLine(
    process.stdout,
    `Stack resolution: ${result.status}${result.applied ? " (installed)" : " (not installed)"}`,
  );
}

function writeStackAddResult(result) {
  if (result.summary) writeLine(process.stdout, result.summary);
  writeNamedItems("Added stack pieces", result.added);
  writeNamedItems("Dependency pieces", result.dependenciesAdded);
  writeNamedItems("Already present", result.alreadyPresent);
  writeNamedItems("Discovered pieces", result.discovered);
  writeNamedItems("Stack files", result.changedFiles);
  writeLine(
    process.stdout,
    `Stack composition: ${result.status}${result.applied ? " (installed)" : " (not installed)"}`,
  );
}

function writeStackInitResult(result) {
  if (result.summary) writeLine(process.stdout, result.summary);
  if (result.guidance) writeLine(process.stdout, result.guidance);
  writeLine(
    process.stdout,
    `Stack initialization: ${result.status}${result.applied ? " (installed)" : " (not installed)"}`,
  );
}

function writeStackListResult(result) {
  const color = terminalColorEnabled(process.stdout);
  for (const [index, piece] of result.pieces.entries()) {
    const id = styleTerminal(piece.id, TERMINAL_STYLE.piece, color);
    const requires = piece.requires.length > 0
      ? piece.requires
          .map((dependency) =>
            styleTerminal(dependency, TERMINAL_STYLE.dependency, color),
          )
          .join(", ")
      : styleTerminal("nothing", TERMINAL_STYLE.muted, color);

    writeLine(process.stdout, `${id}: ${piece.description}`);
    writeLine(
      process.stdout,
      `  ${styleTerminal("requires:", TERMINAL_STYLE.muted, color)} ${requires}`,
    );
    if (piece.conflicts.length > 0) {
      const conflicts = piece.conflicts
        .map((conflict) =>
          styleTerminal(conflict, TERMINAL_STYLE.conflict, color),
        )
        .join(", ");
      writeLine(
        process.stdout,
        `  ${styleTerminal("conflicts:", TERMINAL_STYLE.muted, color)} ${conflicts}`,
      );
    }
    if (index < result.pieces.length - 1) {
      writeLine(process.stdout);
    }
  }
  const summary =
    `${result.pieces.length} stack piece${result.pieces.length === 1 ? "" : "s"}.`;
  writeLine(
    process.stdout,
    styleTerminal(summary, TERMINAL_STYLE.summary, color),
  );
}

function writeStackSeedResult(result) {
  if (result.summary) writeLine(process.stdout, result.summary);
  writeNamedItems("Stack components", result.components);
  writeNamedItems("Discovered pieces", result.discovered);
  writeNamedItems("Contribution proposals", result.contributionProposals);
  writeNamedItems("Stack files", result.changedFiles);
  if (result.candidateStack) {
    writeLine(process.stdout, `Validated stack: ${result.candidateStack}`);
  }
  if (result.runDirectory) {
    writeLine(process.stdout, `Research record: ${result.runDirectory}`);
  }
  writeLine(
    process.stdout,
    `Stack seeding: ${result.status}${result.applied ? " (installed)" : " (not installed)"}`,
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
    case "realization":
      writeRealizationResult(result);
      break;
    case "convert":
      writeConversionResult(result);
      break;
    case "move":
    case "remove":
      writeLifecycleResult(result);
      break;
    case "rebind":
      writeRebindResult(result);
      break;
    case "init":
      writeInitializationResult(result);
      break;
    case "stack":
      if (result.mode === "ADD_STACK_PIECES") {
        writeStackAddResult(result);
      } else if (result.mode === "INITIALIZE_STACK") {
        writeStackInitResult(result);
      } else if (result.mode === "LIST_STACK_PIECES") {
        writeStackListResult(result);
      } else {
        writeStackResolutionResult(result);
      }
      break;
    case "seed-stack":
      writeStackSeedResult(result);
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
          realized: options.realized,
        }),
      };
    case "convert":
      return {
        outputCommand: command,
        result: await convertProject({
          abort: options.abort,
          compilationHints: options.compilationHints,
          onEvent,
          paths: inputPaths,
          projectRoot: options.projectRoot ?? process.cwd(),
          resume: options.resume,
          write: options.resume || (options.write && !options.dryRun),
        }),
      };
    case "move":
      return {
        outputCommand: command,
        result: await moveModule({
          destinationProgramPath: inputPaths[1],
          inputPath: inputPaths[0],
          projectRoot: options.projectRoot ?? process.cwd(),
          write: !options.dryRun,
        }),
      };
    case "rebind":
      return {
        outputCommand: command,
        result: await rebindModule({
          abort: options.abort,
          environment: options.environment,
          inputPath,
          onEvent,
          projectRoot: options.projectRoot ?? process.cwd(),
          resume: options.resume,
          targetPath: options.targetPath,
          write: options.write,
        }),
      };
    case "remove":
      return {
        outputCommand: command,
        result: await removeModule({
          inputPath,
          projectRoot: options.projectRoot ?? process.cwd(),
          write: options.write,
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
      if (inputPaths[0] === "init") {
        return {
          outputCommand: command,
          result: await initializeStack({
            onEvent,
            projectRoot: options.projectRoot ?? process.cwd(),
            write: !options.dryRun,
          }),
        };
      }
      if (inputPaths[0] === "list") {
        return {
          outputCommand: command,
          result: {
            status: "ok",
            mode: "LIST_STACK_PIECES",
            pieces: await listStackPieces(),
          },
        };
      }
      if (inputPaths[0] === "add") {
        return {
          outputCommand: command,
          result: await addStack({
            onEvent,
            pieces: inputPaths.slice(1),
            projectRoot: options.projectRoot ?? process.cwd(),
            write: !options.dryRun,
          }),
        };
      }
      return {
        outputCommand: command,
        result: await resolveStack({
          onEvent,
          projectRoot: options.projectRoot ?? process.cwd(),
          write: !options.dryRun,
        }),
      };
    case "seed-stack":
      return {
        outputCommand: command,
        result: await seedStack({
          abort: options.abort,
          onEvent,
          pieces: inputPaths,
          projectRoot: options.projectRoot ?? process.cwd(),
          resume: options.resume,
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
    case "realization":
      return {
        outputCommand: command,
        result: await inspectRealization({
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
          compilationHints: options.compilationHints,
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
          compilationHints: options.compilationHints,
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
          compilationHints: options.compilationHints,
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
      if (parsed.verbose) {
        writeVerboseHelp();
      } else {
        writeText(process.stdout, USAGE);
      }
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
