import process from "node:process";

import {
  addStack,
  authorProgram,
  checkProgram,
  convertProject,
  createProjectAppServerRunner,
  initializeBlueprint,
  initializeStack,
  inspectBinding,
  interruptProjectActiveRun,
  listStackPieces,
  moveModule,
  nextProject,
  readAgentPrompt,
  readProgramAuthorPrompt,
  realizeProject,
  rebindModule,
  removeModule,
  statusFile,
  syncChanged,
  synchronizeFile,
  swayProjectActiveRun,
  updateProject,
} from "./index.js";
import { connectSharedCodexAppServer } from "./index/shared-codex-app-server.js";
import { createStdinSteering } from "./index/stdin-steering.js";

const USAGE = `Usage:
  genesis <program-or-implementation>
  genesis status <program-or-implementation>
  genesis binding <program-or-implementation>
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
  genesis blueprint init
  genesis program
  genesis program --write
  genesis program --abort
  genesis update
  genesis update --resolve-from <blueprint|program>
  genesis update --write
  genesis update --abort
  genesis next
  genesis next --resolve-from <blueprint|program>
  genesis sway <guidance...>
  genesis interrupt
  genesis stack init
  genesis stack list
  genesis stack add <piece...>
  genesis realize [Program]
  genesis realize [Program] --in-place
  genesis realize --write
  genesis realize --abort
  genesis check
  genesis check --write
  genesis check --realized
  genesis author-prompt
  genesis agent-prompt

Options:
  --project-root <path>  Set the project root (default: current directory)
  --codex-app-server <unix://...>
                         Reuse an existing Codex app-server
  --codex-session <thread-id>
                         Resume an existing Codex thread on that server
  --base <revision>      Compare with an explicit Git revision
  --hint <text>          Add ordered Machine evidence for one module or conversion plan
  --target <path>        Select the exact primary implementation for rebind
  --environment <id>     Select a declared execution environment for rebind
  --resolve-from <layer> Resolve a Blueprint/Program conflict from blueprint or program
  --dry-run              Generate changes without installing them
  --in-place             Let realization edit the current clean worktree directly
  --write                Install reviewed Program, authority, Machine, or conversion work, or repair derived check state
  --json                 Emit machine-readable JSON
  --jsonl                Stream progress and the final result as JSON lines
  --changed              Synchronize all changed modules
  --realized             Require a complete Machine during check
  --resume               Resume interrupted conversion or rebind work
  --abort                Discard safe unfinished Program, Machine, conversion, or rebind work
  -h, --help             Show this help

During a running model turn, type steering guidance and press Enter.
Use genesis sway <guidance...> only from a separate process.

Run \`genesis help --verbose\` for command explanations and examples.
`;

const VERBOSE_COMMAND_HELP = Object.freeze([
  {
    usage: "genesis blueprint init",
    description:
      "Creates only the minimal genesis/blueprint.md skeleton without AI and never overwrites an existing Blueprint.",
  },
  {
    usage: "genesis program",
    description:
      "Compiles the complete current Blueprint into one complete stack-independent Program proposal with a single bounded author role. The project is not changed until --write.",
  },
  {
    usage: "genesis program --write",
    description:
      "Installs only an already-ready Program proposal whose frozen inputs still match. It invokes no fresh AI role.",
  },
  {
    usage: "genesis program --abort",
    description:
      "Discards only safe unfinished private Program-authoring work and never removes an installed Program.",
  },
  {
    usage: "genesis update",
    description:
      "Reconciles the complete Blueprint and Program in the one mechanically determined direction and prepares a reviewed proposal without updating Machine.",
  },
  {
    usage: "genesis update --resolve-from <blueprint|program>",
    description:
      "Resolves only a simultaneous Blueprint/Program conflict by explicitly choosing the complete winning authority. Genesis never merges the two sides.",
  },
  {
    usage: "genesis update --write",
    description:
      "Installs only the unchanged reviewed authority-update proposal and stops before any Machine transition.",
  },
  {
    usage: "genesis update --abort",
    description:
      "Discards only the current private authority-update proposal without changing Blueprint, Program, or Machine.",
  },
  {
    usage: "genesis next",
    description:
      "Recomputes the current Blueprint, Program, and Machine state, executes exactly one current transition, then stops.",
  },
  {
    usage: "genesis next --resolve-from <blueprint|program>",
    description:
      "Executes exactly one explicitly selected proposal transition when Blueprint and Program both changed; it is rejected in every other state.",
  },
  {
    usage: "genesis sway <guidance...>",
    description:
      "Fallback for a separate process: forwards guidance to the exact active turn. Normally type guidance into the running Genesis command and press Enter.",
  },
  {
    usage: "genesis interrupt",
    description:
      "Interrupts the exact currently active Genesis app-server turn for this project without changing the stateless project workflow.",
  },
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
      "Mechanically composes known pieces and their dependency closure into stack.md. Unknown technologies are unsupported in the initial release.",
  },
  {
    usage: "genesis realize [Program]",
    description:
      "Creates a durable reviewed Machine proposal for every unbound neutral Program module, or for one eligible Program and its required dependency closure. The real project is not changed.",
  },
  {
    usage: "genesis realize [Program] --in-place",
    description:
      "Runs the same realization builder directly in the current clean worktree. Changes remain visible after success or failure; there is no separate --write step.",
  },
  {
    usage: "genesis realize --write",
    description:
      "Installs only the unchanged ready Machine proposal and invokes no fresh AI role.",
  },
  {
    usage: "genesis realize --abort",
    description:
      "Discards only safe unfinished private Machine work and never removes accepted Program or installed implementation.",
  },
  {
    usage: "genesis import <implementation>",
    description:
      "Checks an unowned implementation boundary, then directs product adoption to a reviewed complete conversion without writing.",
  },
  {
    usage: "genesis convert [path...]",
    description:
      "Inventories an existing or partial codebase and saves an AI-planned Blueprint, Program, Machine binding, relocation, and test-migration proposal without applying it. Directories are adoption scopes; files are sparse anchors whose related generator family is discovered from evidence. Repeat --hint <text> for recent native generator work or other bounded Machine evidence.",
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
      "Builds and verifies a durable architectural proposal for a different explicit Machine binding while preserving the current implementation.",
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
    usage: "genesis binding <program-or-implementation>",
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
      "Synchronizes one established module in the required direction. Repeat --hint <text> to supply known Machine evidence for that change; owned auxiliaries identify their owner and unowned files are refused.",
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
      "Read-only deterministic validation of semantic Program and any stack or Machine bindings that exist. An incomplete Machine is reported without invalidating Program.",
  },
  {
    usage: "genesis check --write",
    description:
      "Repairs only deterministic generated projections and indexes, then stops without changing Blueprint, Program, or Machine source.",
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
  "binding",
  "check",
  "compile",
  "convert",
  "import",
  "interrupt",
  "move",
  "next",
  "program",
  "realize",
  "rebind",
  "remove",
  "blueprint",
  "stack",
  "status",
  "sync",
  "sway",
  "update",
]);

const OPTION_NAMES = new Map([
  ["--project-root", "projectRoot"],
  ["--codex-app-server", "codexAppServer"],
  ["--codex-session", "codexSession"],
  ["--base", "base"],
  ["--hint", "compilationHints"],
  ["--target", "targetPath"],
  ["--environment", "environment"],
  ["--resolve-from", "resolveFrom"],
  ["--dry-run", "dryRun"],
  ["--in-place", "inPlace"],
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
  "--codex-app-server",
  "--codex-session",
  "--base",
  "--hint",
  "--target",
  "--environment",
  "--resolve-from",
]);

// Recognize retired valued options only long enough to return the stable
// not-applicable diagnostic instead of treating their value as an operand.
const RETIRED_OPTIONS_WITH_VALUES = new Set([
  "--registered-node-runtime-root",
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

  if (args[0] === "realization") {
    throw argumentDiagnostic(
      "CLI_UNKNOWN_COMMAND",
      "Command realization was renamed to binding",
      "realization",
      { guidance: "Use genesis binding <program-or-implementation>." },
    );
  }

  let command = null;
  const inputPaths = [];
  const options = {
    abort: false,
    base: undefined,
    changed: false,
    codexAppServer: undefined,
    codexSession: undefined,
    compilationHints: [],
    dryRun: false,
    inPlace: false,
    environment: undefined,
    json: false,
    jsonl: false,
    projectRoot: undefined,
    realized: false,
    resolveFrom: undefined,
    resume: false,
    targetPath: undefined,
    write: false,
  };
  const suppliedOptions = new Set();

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];

    if (argument.startsWith("-")) {
      if (RETIRED_OPTIONS_WITH_VALUES.has(argument)) {
        const value = args[index + 1];
        if (value === undefined || value.startsWith("-")) {
          throw argumentDiagnostic(
            "CLI_MISSING_OPTION_VALUE",
            `Option ${argument} requires a value`,
            argument,
          );
        }
        suppliedOptions.add(argument);
        index += 1;
        continue;
      }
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
    ["convert", "rebind"].includes(command)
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

  if (["program", "realize", "update"].includes(command)) {
    const lifecycleOptions = [
      ["--write", options.write],
      ["--abort", options.abort],
    ].filter(([, selected]) => selected);
    if (lifecycleOptions.length > 1) {
      throw argumentDiagnostic(
        "CLI_CONFLICTING_OPTIONS",
        `Options ${lifecycleOptions[0][0]} and ${lifecycleOptions[1][0]} cannot be used together for ${command}`,
        lifecycleOptions[0][0],
        { conflictingArgument: lifecycleOptions[1][0] },
      );
    }
  }

  if (command === "realize" && options.inPlace && (options.write || options.abort)) {
    throw argumentDiagnostic(
      "CLI_CONFLICTING_OPTIONS",
      `Option --in-place cannot be combined with --${options.write ? "write" : "abort"}`,
      "--in-place",
    );
  }

  if (
    ["convert", "rebind"].includes(command)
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

  const applicable = applicableOptions(command, inputPaths[0], options);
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

  if (
    options.codexSession !== undefined
    && options.codexAppServer === undefined
  ) {
    throw argumentDiagnostic(
      "CLI_CODEX_SESSION_REQUIRES_APP_SERVER",
      "Option --codex-session requires --codex-app-server",
      "--codex-session",
      { requiredArgument: "--codex-app-server" },
    );
  }

  if (
    options.resolveFrom !== undefined
    && !["blueprint", "program"].includes(options.resolveFrom)
  ) {
    throw argumentDiagnostic(
      "CLI_INVALID_OPTION_VALUE",
      "Option --resolve-from must be blueprint or program",
      options.resolveFrom,
      { option: "--resolve-from" },
    );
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
  } else if (["binding", "compile", "import", "status", "sync"].includes(command)) {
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
  } else if (command === "sway") {
    if (inputPaths.length === 0) {
      throw argumentDiagnostic(
        "CLI_MISSING_GUIDANCE",
        "Command sway requires guidance for the active Genesis turn",
        "sway",
      );
    }
  } else if (command === "interrupt") {
    if (inputPaths.length > 0) {
      throw argumentDiagnostic(
        "CLI_EXTRA_PATH",
        `Command interrupt does not accept an argument: ${inputPaths[0]}`,
        inputPaths[0],
        { command },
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
  } else if (command === "realize") {
    if (options.write || options.abort) {
      if (inputPaths.length > 0) {
        const lifecycle = options.write ? "write" : "abort";
        throw argumentDiagnostic(
          options.abort ? "CLI_PATH_WITH_ABORT" : "CLI_EXTRA_PATH",
          `Command realize --${lifecycle} does not accept a Program path`,
          inputPaths[0],
          { command: `realize --${lifecycle}` },
        );
      }
    } else if (inputPaths.length > 1) {
      throw argumentDiagnostic(
        "CLI_EXTRA_PATH",
        `Unexpected extra Program path: ${inputPaths[1]}`,
        inputPaths[1],
        { firstPath: inputPaths[0] },
      );
    }
  } else if (command === "program") {
    if (inputPaths.length > 0) {
      if (options.abort) {
        throw argumentDiagnostic(
          "CLI_PATH_WITH_ABORT",
          "Command program --abort does not accept a path",
          inputPaths[0],
        );
      }
      throw argumentDiagnostic(
        "CLI_EXTRA_PATH",
        `Command program does not accept a path: ${inputPaths[0]}`,
        inputPaths[0],
        { command },
      );
    }
  } else if (command === "update") {
    if (inputPaths.length > 0) {
      if (options.abort) {
        throw argumentDiagnostic(
          "CLI_PATH_WITH_ABORT",
          "Command update --abort does not accept a path",
          inputPaths[0],
        );
      }
      throw argumentDiagnostic(
        "CLI_EXTRA_PATH",
        `Command update does not accept a path: ${inputPaths[0]}`,
        inputPaths[0],
        { command },
      );
    }
  } else if (command === "blueprint") {
    if (inputPaths[0] !== "init") {
      throw argumentDiagnostic(
        "CLI_BLUEPRINT_ACTION_REQUIRED",
        "Command blueprint requires the action init",
        inputPaths[0] ?? "blueprint",
      );
    }
    if (inputPaths.length > 1) {
      throw argumentDiagnostic(
        "CLI_EXTRA_PATH",
        `Unexpected argument for blueprint init: ${inputPaths[1]}`,
        inputPaths[1],
      );
    }
  } else if (command === "stack") {
    if (!["add", "init", "list"].includes(inputPaths[0])) {
      throw argumentDiagnostic(
        "CLI_STACK_ACTION_REQUIRED",
        "Command stack requires the action init, list, or add",
        inputPaths[0] ?? "stack",
      );
    }
    if (["init", "list"].includes(inputPaths[0]) && inputPaths.length > 1) {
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
  "agent-prompt": ["--json", "--jsonl"],
  "author-prompt": ["--json", "--jsonl"],
  binding: ["--project-root", "--json", "--jsonl"],
  check: ["--project-root", "--realized", "--write", "--json", "--jsonl"],
  compile: ["--project-root", "--codex-app-server", "--codex-session", "--base", "--hint", "--dry-run", "--json", "--jsonl"],
  convert: [
    "--project-root",
    "--codex-app-server",
    "--codex-session",
    "--hint",
    "--write",
    "--dry-run",
    "--json",
    "--jsonl",
    "--resume",
    "--abort",
  ],
  import: ["--project-root", "--codex-app-server", "--codex-session", "--base", "--hint", "--dry-run", "--write", "--json", "--jsonl"],
  interrupt: ["--project-root", "--json", "--jsonl"],
  move: ["--project-root", "--codex-app-server", "--codex-session", "--dry-run", "--json", "--jsonl"],
  next: ["--project-root", "--codex-app-server", "--codex-session", "--resolve-from", "--json", "--jsonl"],
  program: ["--project-root", "--codex-app-server", "--codex-session", "--write", "--json", "--jsonl", "--abort"],
  realize: ["--project-root", "--codex-app-server", "--codex-session", "--in-place", "--write", "--json", "--jsonl", "--abort"],
  rebind: [
    "--project-root",
    "--codex-app-server",
    "--codex-session",
    "--target",
    "--environment",
    "--write",
    "--json",
    "--jsonl",
    "--resume",
    "--abort",
  ],
  remove: ["--project-root", "--write", "--json", "--jsonl"],
  blueprint: ["--project-root", "--dry-run", "--json", "--jsonl"],
  status: ["--project-root", "--base", "--json", "--jsonl"],
  sync: ["--project-root", "--codex-app-server", "--codex-session", "--base", "--hint", "--dry-run", "--json", "--jsonl", "--changed"],
  sway: ["--project-root", "--json", "--jsonl"],
  update: ["--project-root", "--codex-app-server", "--codex-session", "--resolve-from", "--write", "--json", "--jsonl", "--abort"],
});

function applicableOptions(command, action = null, options = {}) {
  if (command === "stack") {
    return new Set(
      action === "list"
        ? ["--json", "--jsonl"]
        : ["--project-root", "--dry-run", "--json", "--jsonl"],
    );
  }

  const applicable = new Set(COMMAND_OPTIONS[command] ?? []);
  if (command === "update" && (options.write || options.abort)) {
    applicable.delete("--resolve-from");
  }
  if (
    command === "convert"
    && (options.write || options.resume || options.abort)
  ) {
    applicable.delete("--hint");
  }
  return applicable;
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
    "Genesis compiles one living Blueprint into a reviewed Program and realizes that Program as a managed Machine.",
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
  writeLine(process.stdout, "  1. Create a Git project and its living Blueprint:");
  for (const line of [
    "mkdir my-app && cd my-app",
    "git init",
    "genesis blueprint init",
  ]) {
    writeLine(
      process.stdout,
      styleTerminal(`     $ ${line}`, TERMINAL_STYLE.example, color),
    );
  }
  writeLine(process.stdout);
  writeLine(
    process.stdout,
    "  2. Describe the complete current product in genesis/blueprint.md, then propose and review its Program:",
  );
  for (const line of [
    "genesis program",
    "genesis program --write",
    "genesis check",
  ]) {
    writeLine(
      process.stdout,
      styleTerminal(`     $ ${line}`, TERMINAL_STYLE.example, color),
    );
  }
  writeLine(
    process.stdout,
    "     The first command uses AI to propose reviewed Program prose without writing it. The second installs only that ready proposal and invokes no fresh AI.",
  );
  writeLine(process.stdout);
  writeLine(
    process.stdout,
    "  3. Select technology independently, before or after Program authoring:",
  );
  for (const line of [
    "genesis stack list",
    "genesis stack add jskit-mysql",
  ]) {
    writeLine(
      process.stdout,
      styleTerminal(`     $ ${line}`, TERMINAL_STYLE.example, color),
    );
  }
  writeLine(
    process.stdout,
    "     Known pieces and their dependencies are composed mechanically; unknown technologies are unsupported in the initial release.",
  );
  writeLine(process.stdout);
  writeLine(
    process.stdout,
    "  4. Propose the Machine from accepted Program, review it, then install that exact candidate:",
  );
  for (const line of [
    "genesis realize",
    "genesis realize --write",
    "genesis check --realized",
  ]) {
    writeLine(
      process.stdout,
      styleTerminal(`     $ ${line}`, TERMINAL_STYLE.example, color),
    );
  }
  writeLine(
    process.stdout,
    "     One bounded builder works only in the private proposal; deterministic stack commands and checks verify its observable public behavior before installation.",
  );
  writeLine(process.stdout);
  writeLine(
    process.stdout,
    "  5. For later product changes, update the complete Blueprint and accept its complete Program projection first, then synchronize the affected Machine bindings:",
  );
  for (const line of [
    "genesis program",
    "genesis program --write",
    "genesis realize genesis/application.md",
    "genesis check",
  ]) {
    writeLine(
      process.stdout,
      styleTerminal(`     $ ${line}`, TERMINAL_STYLE.example, color),
    );
  }
  writeLine(
    process.stdout,
    "     Replace the example module path with a changed or newly created Program module. A Machine-only repair whose Program meaning is already correct does not rewrite Blueprint or Program.",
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
    "Use --project-root <path> from another directory, repeat --hint <text> for known Machine evidence during one-module work or conversion planning, use --dry-run where supported, and use --json or --jsonl for controllers.",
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
      const bullets = text
        .replace(/\*\*/gu, "")
        .split(/\r?\n/u)
        .filter((line) => /\S/u.test(line))
        .map((line) => `• ${line.trim()}`)
        .join("\n");
      return styleTerminal(bullets, TERMINAL_STYLE.progress, color);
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
    // Skeleton initialization is one atomic action whose final result prints
    // the same summary. Keep structured JSONL events while avoiding duplicate
    // lines in ordinary human output.
    if (["BLUEPRINT_INITIALIZED", "STACK_INITIALIZED"].includes(event?.code)) return;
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

function writeProjectUpdateState(update) {
  if (update === null || typeof update !== "object") return;
  const layers = Array.isArray(update.layers) ? update.layers : [];
  for (const layer of layers) {
    if (typeof layer?.layer !== "string" || typeof layer?.status !== "string") {
      continue;
    }
    const label = `${layer.layer[0].toUpperCase()}${layer.layer.slice(1)}`;
    writeLine(process.stdout, `${label} state: ${layer.status}`);
  }
  const recovery = update.recovery;
  if (recovery?.status === "failed") {
    writeLine(process.stdout, "Retained Machine attempt: failed (not installable)");
    if (recovery.diagnostic?.code && recovery.diagnostic?.message) {
      writeLine(
        process.stdout,
        `Failure: ${recovery.diagnostic.code}: ${recovery.diagnostic.message}`,
      );
    }
    if (recovery.workspaceRoot) {
      writeLine(process.stdout, `Retained workspace: ${recovery.workspaceRoot}`);
    } else if (recovery.workspace === "in-place") {
      writeLine(process.stdout, "Retained workspace: current project (--in-place)");
    }
    writeLine(
      process.stdout,
      `Codex session: ${recovery.sessionId || "not available; a new thread will be used"}`,
    );
    if (recovery.inputStatus === "changed") {
      writeLine(
        process.stdout,
        "Frozen inputs changed; a normal retry archives this attempt and starts fresh.",
      );
      if (recovery.currencyDiagnostic?.code && recovery.currencyDiagnostic?.message) {
        writeLine(
          process.stdout,
          `Input change: ${recovery.currencyDiagnostic.code}: ${recovery.currencyDiagnostic.message}`,
        );
      }
    }
  }
  const steps = Array.isArray(update.steps) ? update.steps : [];
  if (steps.length > 0) {
    writeLine(process.stdout, "Ordered steps:");
    for (const value of steps) {
      const argv = value?.operation?.argv;
      const description = Array.isArray(argv)
        ? argv.join(" ")
        : value?.operation?.id || "blocked";
      const review = value?.operation?.reviewRequired ? " (review required)" : "";
      writeLine(process.stdout, `  ${value.order}. ${description}${review}`);
    }
  }
  if (update.nextCommand) {
    writeLine(process.stdout, `Next command: ${update.nextCommand}`);
  }
  const choices = Array.isArray(update.choices) ? update.choices : [];
  for (const choice of choices) {
    if (Array.isArray(choice?.argv)) {
      writeLine(process.stdout, `Choice: ${choice.argv.join(" ")}`);
    }
  }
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

  const diagnostics = Array.isArray(result.diagnostics)
    ? result.diagnostics
    : [];
  if (diagnostics.length > 0) {
    writeLine(process.stdout, "Diagnostics:");
    writeDiagnosticItems(diagnostics, "  ");
  }

  const removed = Array.isArray(result.removedProjectionPaths)
    ? result.removedProjectionPaths
    : [];
  if (removed.length > 0) {
    writeNamedItems("Removed projection paths", removed);
  }
  if (result.program) writeLine(process.stdout, `Program structure: ${result.program}`);
  if (result.machine) writeLine(process.stdout, `Machine structure: ${result.machine}`);
  writeProjectUpdateState(result.update);
  writeNamedItems("Unbound modules", result.unboundModules);
  writeLine(process.stdout, `Program check: ${result.status}`);
}

function writeAuthorityUpdateResult(result) {
  if (typeof result.diff === "string" && result.diff.length > 0) {
    writeLine(process.stdout, result.diff);
  }
  if (result.summary) writeLine(process.stdout, result.summary);
  if (result.direction) writeLine(process.stdout, `Authority: ${result.direction}`);
  writeNamedItems("Changed files", result.changedFiles);
  writeDiagnosticItems(result.diagnostics, "  ");
  for (const action of Array.isArray(result.actions) ? result.actions : []) {
    if (Array.isArray(action?.argv)) {
      writeLine(process.stdout, `Choice: ${action.argv.join(" ")}`);
    }
  }
  if (result.guidance) writeLine(process.stdout, result.guidance);
  writeLine(
    process.stdout,
    `Authority update: ${result.status}${result.applied ? " (installed)" : ""}`,
  );
}

function writeNextResult(result) {
  const transition = result.transition;
  if (transition === null || typeof transition !== "object") {
    writeProjectUpdateState(result.update);
    writeLine(process.stdout, `Next: ${result.status}`);
    return;
  }
  writeLine(process.stdout, `Executed one transition: ${transition.id}`);
  const command = Array.isArray(transition.argv) ? transition.argv[1] : null;
  writeHumanResult(command, result.result);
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
  const diagnostics = Array.isArray(result.diagnostics)
    ? result.diagnostics
    : [];
  if (diagnostics.length > 0) {
    writeLine(process.stdout, "Diagnostics:");
    writeDiagnosticItems(diagnostics, "  ");
  }
  writeLine(process.stdout, `${prefix}: ${result.status}${mode}`);
}

function writeBindingResult(result) {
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

function writeProjectRealizationResult(result) {
  if (typeof result.diff === "string" && result.diff.length > 0) {
    writeLine(process.stdout, result.diff);
  }
  if (result.summary) writeLine(process.stdout, result.summary);
  if (result.runId) writeLine(process.stdout, `Run: ${result.runId}`);
  if (result.phase) writeLine(process.stdout, `Phase: ${result.phase}`);
  writeNamedItems("Selected Program modules", result.selectedModules);
  writeNamedItems("Changed files", result.changedFiles);
  writeDiagnosticItems(result.diagnostics, "  ");
  if (typeof result.guidance === "string" && result.guidance.length > 0) {
    writeLine(process.stdout, result.guidance);
  } else if (Array.isArray(result.guidance)) {
    writeNamedItems("Next actions", result.guidance);
  }
  const disposition = result.applied
    ? "installed"
    : result.status === "ready"
      ? "proposal only"
      : "not installed";
  writeLine(
    process.stdout,
    `Machine: ${result.status} (${disposition})`,
  );
}

function writeProgramAuthoringResult(result) {
  if (typeof result.diff === "string" && result.diff.length > 0) {
    writeLine(process.stdout, result.diff);
  }
  if (result.summary) writeLine(process.stdout, result.summary);
  if (result.semanticDisposition) {
    writeLine(process.stdout, `Semantic disposition: ${result.semanticDisposition}`);
  }
  if (result.runId) writeLine(process.stdout, `Run: ${result.runId}`);
  if (result.phase) writeLine(process.stdout, `Phase: ${result.phase}`);
  writeNamedItems("Program files", result.programFiles);
  writeNamedItems("Changed files", result.changedFiles);
  writeDiagnosticItems(result.diagnostics, "  ");
  if (typeof result.guidance === "string" && result.guidance.length > 0) {
    writeLine(process.stdout, result.guidance);
  } else if (Array.isArray(result.guidance)) {
    writeNamedItems("Next actions", result.guidance);
  }
  writeLine(
    process.stdout,
    `Program authoring: ${result.status}${result.applied ? " (installed)" : " (not installed)"}`,
  );
}

function writeStackAddResult(result) {
  if (result.summary) writeLine(process.stdout, result.summary);
  writeNamedItems("Requested stack pieces", result.requested);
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

function writeBlueprintInitResult(result) {
  if (result.summary) writeLine(process.stdout, result.summary);
  if (result.guidance) writeLine(process.stdout, result.guidance);
  writeLine(
    process.stdout,
    `Blueprint initialization: ${result.status}${result.applied ? " (installed)" : " (not installed)"}`,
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
    const conflicts = piece.conflicts.length > 0
      ? piece.conflicts
          .map((conflict) =>
            styleTerminal(conflict, TERMINAL_STYLE.conflict, color),
          )
          .join(", ")
      : styleTerminal("nothing", TERMINAL_STYLE.muted, color);
    writeLine(
      process.stdout,
      `  ${styleTerminal("conflicts:", TERMINAL_STYLE.muted, color)} ${conflicts}`,
    );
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

function writeActiveRunControlResult(command, result) {
  const state = result?.state || result?.accepted || {};
  const action = command === "sway" ? "Sway accepted" : "Interrupt accepted";
  writeLine(
    process.stdout,
    `${action}: ${state.phase || "unknown phase"} (${state.runId || "unknown run"}, ${state.threadId || "no thread"}/${state.turnId || "no turn"})`,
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
    case "binding":
      writeBindingResult(result);
      break;
    case "realize":
      writeProjectRealizationResult(result);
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
    case "program":
      writeProgramAuthoringResult(result);
      break;
    case "update":
      writeAuthorityUpdateResult(result);
      break;
    case "next":
      writeNextResult(result);
      break;
    case "sway":
    case "interrupt":
      writeActiveRunControlResult(command, result);
      break;
    case "blueprint":
      writeBlueprintInitResult(result);
      break;
    case "stack":
      if (result.mode === "ADD_STACK_PIECES") {
        writeStackAddResult(result);
      } else if (result.mode === "INITIALIZE_STACK") {
        writeStackInitResult(result);
      } else if (result.mode === "LIST_STACK_PIECES") {
        writeStackListResult(result);
      }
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
  if (typeof diagnostic.details?.guidance === "string") {
    writeLine(process.stderr, diagnostic.details.guidance);
  }
}

function resultStatus(command, result) {
  if (command === "check") {
    return result?.status === "invalid" ? 2 : 0;
  }

  if (
    command === "next"
    && result?.transition !== null
    && typeof result?.transition === "object"
    && result?.result !== undefined
  ) {
    const nestedCommand = Array.isArray(result.transition.argv)
      ? result.transition.argv[1]
      : null;
    const nestedStatus = resultStatus(nestedCommand, result.result);
    if (nestedStatus !== 0) {
      return nestedStatus;
    }
  }

  if (
    result?.status === "blocked" ||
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

async function executeCommand(parsed, { stdinSteering = null } = {}) {
  const { command, inputPath, inputPaths, options } = parsed;
  const onEvent = createProgressWriter(options.json, options.jsonl);
  const projectRoot = options.projectRoot ?? process.cwd();
  let sharedAppServerRunner = null;
  const appServerRunner = () => {
    sharedAppServerRunner ||= createProjectAppServerRunner({
      projectRoot,
      ...(stdinSteering === null
        ? {}
        : { onRun: stdinSteering.onRun }),
      ...(options.codexAppServer === undefined
        ? {}
        : {
            appServer: {
              mode: "shared",
              connect: () => connectSharedCodexAppServer({
                endpoint: options.codexAppServer,
              }),
            },
          }),
      ...(options.codexSession === undefined
        ? {}
        : { sessionId: options.codexSession }),
    });
    return sharedAppServerRunner;
  };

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
          write: options.write,
        }),
      };
    case "sway":
      return {
        outputCommand: command,
        result: await swayProjectActiveRun({
          projectRoot,
          text: inputPaths.join(" "),
        }),
      };
    case "interrupt":
      return {
        outputCommand: command,
        result: await interruptProjectActiveRun({ projectRoot }),
      };
    case "next":
      return {
        outputCommand: command,
        result: await nextProject({
          deslopRunner: appServerRunner(),
          onEvent,
          projectRoot,
          runner: appServerRunner(),
          ...(options.resolveFrom === undefined
            ? {}
            : { resolveFrom: options.resolveFrom }),
        }),
      };
    case "update":
      return {
        outputCommand: command,
        result: await updateProject({
          abort: options.abort,
          onEvent,
          projectRoot: options.projectRoot ?? process.cwd(),
          runner: appServerRunner(),
          ...(options.resolveFrom === undefined
            ? {}
            : { resolveFrom: options.resolveFrom }),
          write: options.write,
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
          deslopRunner: appServerRunner(),
          runner: appServerRunner(),
          write: options.resume || (options.write && !options.dryRun),
        }),
      };
    case "program":
      return {
        outputCommand: command,
        result: await authorProgram({
          abort: options.abort,
          onEvent,
          projectRoot: options.projectRoot ?? process.cwd(),
          runner: appServerRunner(),
          write: options.write,
        }),
      };
    case "move":
      return {
        outputCommand: command,
        result: await moveModule({
          deslopRunner: appServerRunner(),
          destinationProgramPath: inputPaths[1],
          inputPath: inputPaths[0],
          onEvent,
          projectRoot: options.projectRoot ?? process.cwd(),
          write: !options.dryRun,
        }),
      };
    case "rebind":
      return {
        outputCommand: command,
        result: await rebindModule({
          abort: options.abort,
          deslopRunner: appServerRunner(),
          environment: options.environment,
          inputPath,
          onEvent,
          projectRoot: options.projectRoot ?? process.cwd(),
          resume: options.resume,
          runner: appServerRunner(),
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
    case "realize":
      return {
        outputCommand: command,
        result: await realizeProject({
          abort: options.abort,
          deslopRunner: appServerRunner(),
          inPlace: options.inPlace,
          onEvent,
          programPaths: inputPath === null ? [] : [inputPath],
          projectRoot: options.projectRoot ?? process.cwd(),
          runner: appServerRunner(),
          write: options.write,
        }),
      };
    case "blueprint":
      return {
        outputCommand: command,
        result: await initializeBlueprint({
          onEvent,
          projectRoot: options.projectRoot ?? process.cwd(),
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
      throw new Error(`Unsupported stack action: ${inputPaths[0]}`);
    case "status":
      return {
        outputCommand: command,
        result: await statusFile({
          base: options.base,
          inputPath,
          projectRoot: options.projectRoot ?? process.cwd(),
        }),
      };
    case "binding":
      return {
        outputCommand: command,
        result: await inspectBinding({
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
            deslopRunner: appServerRunner(),
            onEvent,
            projectRoot: options.projectRoot ?? process.cwd(),
            runner: appServerRunner(),
            write: !options.dryRun,
          }),
        };
      }
      return {
        outputCommand: command,
        result: await synchronizeFile({
          base: options.base,
          compilationHints: options.compilationHints,
          deslopRunner: appServerRunner(),
          inputPath,
          onEvent,
          operation: "sync",
          projectRoot: options.projectRoot ?? process.cwd(),
          runner: appServerRunner(),
          write: !options.dryRun,
        }),
      };
    case "import":
      return {
        outputCommand: command,
        result: await synchronizeFile({
          base: options.base,
          compilationHints: options.compilationHints,
          deslopRunner: appServerRunner(),
          inputPath,
          onEvent,
          operation: "import",
          projectRoot: options.projectRoot ?? process.cwd(),
          runner: appServerRunner(),
          write: options.write && !options.dryRun,
        }),
      };
    case "compile":
      return {
        outputCommand: command,
        result: await synchronizeFile({
          base: options.base,
          compilationHints: options.compilationHints,
          deslopRunner: appServerRunner(),
          inputPath,
          onEvent,
          operation: "compile",
          projectRoot: options.projectRoot ?? process.cwd(),
          runner: appServerRunner(),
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

function writeStdinSteeringResult(steering, { json, jsonl }) {
  if (jsonl) {
    writeLine(process.stdout, JSON.stringify({
      type: "genesis.steering",
      ...steering,
    }));
  } else if (!json) {
    writeLine(process.stderr, steering.message);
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
    const stdinSteering = COMMAND_OPTIONS[parsed.command]?.includes("--codex-app-server") !== true
      ? null
      : createStdinSteering({
          input: process.stdin,
          onResult: (steering) => writeStdinSteeringResult(steering, { json, jsonl }),
        });
    let commandResult;
    try {
      commandResult = await executeCommand(parsed, { stdinSteering });
    } finally {
      await stdinSteering?.close();
    }
    const { outputCommand, result } = commandResult;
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
