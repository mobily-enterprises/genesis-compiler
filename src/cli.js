import process from 'node:process';
import path from 'node:path';
import { parseArgs } from 'node:util';

import {
  CLAUDE_SESSION_FRESH_MS,
  CLAUDE_SESSION_PARTS,
  CLAUDE_SESSION_WAIT_MS,
  claudeSessionPart,
  claudeSessionRenderFile,
  hostPartCharacters,
  readClaudeSessionRender,
  writeClaudeSessionRender,
} from './index/claude-session.js';
import { asDiagnostic, cliDiagnosticText, fail } from './index/errors.js';
import { projectTurnContext } from './index/host-context.js';
import {
  HOST_CONTEXT_INPUT_ENV,
  HOST_CONTEXT_RESOLVER_ENV,
  SESSION_CONTEXT_INSTALLED_ENV,
  resolveConfiguredHostContext,
} from './index/host-context-resolver.js';
import {
  inspectProjectFormat,
  projectFormatDiagnostic,
} from './index/project-format.js';

const USAGE = `Usage:
  genesis init
  genesis adopt [product guidance...]
  genesis codex install
  genesis collaboration show
  genesis collaboration set <tone> <response-length> <experience> <explanation-style> <long-checks> [project requirements...]
  genesis engineering list
  genesis engineering show [profile]
  genesis engineering set <profile>
  genesis stack list
  genesis stack add <piece...>
  genesis skills sync
  genesis passes done <pass...> [--at <commit> | --seen <pass>=<commit>...] [--commit]
  genesis passes done master-pass <pass...> [--at <commit> | --seen <pass>=<commit>...] [--commit]
  genesis passes done --request <run request> [--at <commit>] [--commit]
  genesis passes log <run> <event JSON>   Log one step of a pass or Master pass run
  genesis pass start <pass> (--whole | --since <commit> | --since-last) [--request <text>]
  genesis pass status [<pass>]
  genesis pass tick <file...> [--by agent|person|host:<name>] [--pass <pass>]
  genesis pass add <file...> [--by ...] | leave-out <file...> --reason <why> [--by ...]
  genesis pass fix add <summary> --test <file>... [--file <file>...] [--kind behaviour|harness | --kind coverage --break <patch>]
  genesis pass fix check <n> --commit <sha> [--command <command>]
  genesis pass fix check <n> --commit <sha> --red-exit <n> --red-ref <id> --green-exit <n> --green-ref <id> --by host:<name> [--results <JSON {red,green}>]
  genesis pass fix dismiss <n> --reason <why>
  genesis pass step fixed | reviewed --through <sha>
  genesis pass step verified (--head <sha> --tree <hash> --exit 0 --ref <id> --by host:<name> | --checkpoint)
  genesis pass review | verify | finish [--no-next] | abandon <pass> --reason <why>
  genesis pass queue [add <pass...> (--whole | --since-last) [--verify each|end] [--request <text>] | next | clear]
                             A pass run step by step, its state kept by Genesis;
                             each takes [--state-dir <dir>] [--json], and a
                             refusal exits 2
  genesis break run <pass> '<JSON {id,file,find,replace} | [...]>' -- <command...>
                             Break the product on purpose in a copy of the tree,
                             run the command there, delete the copy
  genesis break apply <pass> '<JSON>' | revert <id> | status
  genesis shots path --screen <s> [--state <s>] --width <n> --theme <light|dark> [--role <r>]
                             Where a screenshot of the committed state goes
  genesis shots list [--json] | prune --stale | --pass <id> | --all
  genesis shots screens add <name> <path> [--state <s>] [--role <r>] | screens list
                             The app's one screen list, shared by every pass
  genesis shots take --pass <id> -- <camera command...>
                             Take every screen at every width and theme; the
                             camera gets {url} {width} {theme} {output}
  genesis shots changed --pass <id> | viewed <name...> | handover --pass <id>
                             The pictures to open, each one opened, the check
  genesis templates list
  genesis templates apply <catalogue:technology/variant>
  genesis context <path...>
  genesis index [--call-web] [function-or-path...]
  genesis parsers list
  genesis parsers install <language...> | --all
  genesis parsers verify <language...> | --all
  genesis migrate
  genesis inspect subsystems
  genesis inspect environment
  genesis inspect project
  genesis inspect skills
  genesis inspect passes
  genesis inspect tests      The declared test files (## Test locations), one per line
  genesis inspect run [--run <id>]   A pass or Master pass run's status (default master-pass)
  genesis inspect changes --since <commit> [--pass <id>]
                             The ranges a pass's run since that commit reads
  genesis inspect section <name>
  genesis prompt [request...]
  genesis prompt --task <start|adopt|work|deslop|ui-pass|identity-pass|quality-pass|data-pass|security-pass|ux-pass|speed-pass|test-pass|ui-masterclass-pass|master-pass|program|blueprint|describe|review> [request...]
  genesis prompt --task <pass|master-pass> [request...] --connected-root <path>...
                             A pass over the repositories the app is built from too
  genesis verify
  genesis check

Options:
  --project-root <path>  Set the project root (default: current directory;
                         parsers and codex install take it and ignore it)
  --root-mode <mode>     repository (default): the Git worktree around the project
                         root; directory: the project root itself, such as a
                         project nested inside another's repository (not
                         parsers or codex install)
  --stack-package <name> Add an installed external Stack package (repeatable;
                         not parsers or codex install)
  --template-source <namespace=repository[#branch]> Add a template catalogue (repeatable)
  --task <task>          Select the prompt task (default: work)
  --connected-root <path> The absolute root of a repository the app is built
                         from beside the project (prompt only; repeatable)
  --directory <path>     Parser cache directory (parsers commands only)
  --all                  Select every parser (parsers install/verify only), or
                         remove every screenshot (shots prune only)
  --stale                Remove screenshots of other commits (shots prune only)
  --pass <id>            The pass (inspect changes; shots take, changed,
                         handover and prune)
  --screen, --state, --width, --theme, --role <value>
                         A screenshot's parts (shots path; --state and --role
                         also shots screens add; state default, role guest)
  --since <commit>       The commit a run counts from (inspect changes only)
  --run <id>             The run to inspect (inspect run only; default master-pass)
  --seen <pass>=<commit> The commit a pass saw through, which it counts from
                         (passes done only; repeatable, once per pass; not with --at)
  --at <commit>          The commit a pass counts from (passes done only; default: the commit carrying its record)
  --commit               Commit the record files alone (passes done only)
  --request <text>       Record the passes a run request ran (passes done only; exit 3 when it is not a pass run)
  --state-dir <dir>      The pass state folder (pass only; default
                         $GENESIS_PASS_STATE_DIR, else genesis/passes in Git's
                         own directory); pass commands take the options above
  --call-web             Also build .genesis/call-web.json (index only)
  --json                 Emit one machine-readable result
  --claude-part <1-${CLAUDE_SESSION_PARTS}>   Emit one bounded Claude session-hook part
  -h, --help             Show this help
`;

// Whole names on each line, so a field such as `UI pass` never splits across two.
function wrappedNames(label, names, indent, width = 80) {
  const lines = [`${indent}${label}`];
  names.forEach((name, index) => {
    const item = `${name}${index === names.length - 1 ? '.' : ','}`;
    if (lines.at(-1).length + 1 + item.length > width) lines.push(`${indent}${item}`);
    else lines[lines.length - 1] += ` ${item}`;
  });
  return lines.join('\n');
}

// The fields are the customization parser's own list. It loads only for help: `genesis hook turn` stays light.
async function usage() {
  const { STACK_CUSTOMIZATION_FIELD_NAMES } = await import('./index/stack-piece.js');
  return `${USAGE}
Project customization:
  Change a selected Stack component's guidance or pass text for this project
  in genesis/stack/<id>.md, never in the installed Stack package:
    # Stack customization: <id>
    ## Override    replaces the installed text of each field below it
    ## Add         appends to the installed or overridden text
    ### <field>    its text follows; at most one of each section and field
${wrappedNames('Fields:', STACK_CUSTOMIZATION_FIELD_NAMES, '  ')}
  See the result in the prompt that uses it: genesis prompt for Guidance and
  Post-change, genesis prompt --task ui-pass for UI pass (each pass its own
  task), genesis context <path...> for Description and Guidance. genesis check
  names what a malformed file must change.

Program modules:
  Each genesis/program/<path>/<operation>.md explains one public operation:
    # <operation name>
    <why the boundary exists>
    ## Sources
    - Main: \`path/to/source\`    the one file to start reading, in the
                                 module's own subsystem
    - \`path/to/source\`          each other source, once
    ## Public contract
    <inputs, outputs, effects, failures and guarantees>
  Each Sources bullet is a project file path alone in backticks, with nothing
  after it: name functions in the Public contract or in an optional
  ## Implementation map. genesis/subsystems.md assigns each module to one
  subsystem. genesis check names the file and line of a malformed module and
  what to change.

Genesis generates prompts; it never starts or manages an AI agent. Give the
prompt to the agent you already use. Review all edits through the ordinary Git
diff, then run genesis verify for the Stack's concrete checks.
`;
}

const COMMANDS = new Set(['adopt', 'break', 'check', 'codex', 'collaboration', 'context', 'engineering', 'hook', 'index', 'init', 'inspect', 'migrate', 'parsers', 'pass', 'passes', 'prompt', 'shots', 'skills', 'stack', 'templates', 'verify']);

// The words after the first `--` belong to the command Genesis runs, or to a request, never to Genesis itself.
function ownArguments(argv) {
  const separator = argv.indexOf('--');
  return separator < 0 ? argv : argv.slice(0, separator);
}

// A given project root is relative to the current directory; the code it reaches needs it absolute.
function resolveRoot(options) {
  if (options.projectRoot !== undefined) options.projectRoot = path.resolve(options.projectRoot);
  if (options.rootMode !== undefined) {
    if (!['repository', 'directory'].includes(options.rootMode)) {
      fail('CLI_ARGUMENT_INVALID', 'Use --root-mode repository or --root-mode directory.');
    }
    // A directory project root is taken as given, so it is made absolute from the current directory.
    options.projectRoot = path.resolve(options.projectRoot || process.cwd());
  }
}

// Each `pass` command by its words: the operands it takes after them, the options it takes beyond those every pass
// command takes, and the ones it requires. Pass commands parse their own options, as theirs differ from the other
// commands' (`--commit` names a fix's commit here, and is a switch to `passes done`).
const PASS_FORMS = {
  start: { operands: (n) => n === 1, options: ['whole', 'since', 'since-last', 'request'] },
  status: { operands: (n) => n <= 1 },
  tick: { operands: (n) => n >= 1, options: ['by', 'pass'] },
  add: { operands: (n) => n >= 1, options: ['by', 'pass'] },
  'leave-out': { operands: (n) => n >= 1, options: ['reason', 'by', 'pass'], requires: ['reason'] },
  'fix add': { operands: (n) => n === 1, options: ['test', 'file', 'kind', 'break'], requires: ['test'] },
  'fix check': { operands: (n) => n === 1, options: ['commit', 'command', 'red-exit', 'red-ref', 'green-exit', 'green-ref', 'by', 'results'], requires: ['commit'] },
  'fix dismiss': { operands: (n) => n === 1, options: ['reason'], requires: ['reason'] },
  'step fixed': { operands: (n) => n === 0 },
  'step reviewed': { operands: (n) => n === 0, options: ['through'], requires: ['through'] },
  'step verified': { operands: (n) => n === 0, options: ['head', 'tree', 'exit', 'ref', 'by', 'checkpoint'] },
  review: { operands: (n) => n === 0 },
  verify: { operands: (n) => n === 0 },
  finish: { operands: (n) => n === 0, options: ['no-next'] },
  abandon: { operands: (n) => n === 1, options: ['reason'], requires: ['reason'] },
  queue: { operands: (n) => n === 0 },
  'queue add': { operands: (n) => n >= 1, options: ['whole', 'since-last', 'verify', 'request'] },
  'queue next': { operands: (n) => n === 0 },
  'queue clear': { operands: (n) => n === 0 },
};

const PASS_OPTIONS = {
  json: { type: 'boolean' },
  'project-root': { type: 'string' },
  'root-mode': { type: 'string' },
  'stack-package': { type: 'string', multiple: true },
  'state-dir': { type: 'string' },
  ...Object.fromEntries(['whole', 'since-last', 'checkpoint', 'no-next'].map((name) => [name, { type: 'boolean' }])),
  ...Object.fromEntries(['since', 'request', 'by', 'pass', 'reason', 'commit', 'command', 'red-exit', 'red-ref', 'green-exit',
    'green-ref', 'results', 'kind', 'break', 'through', 'head', 'tree', 'exit', 'ref', 'verify'].map((name) => [name, { type: 'string' }])),
  ...Object.fromEntries(['test', 'file'].map((name) => [name, { type: 'string', multiple: true }])),
};

// The options of a fix proven by a host's own runs, and of a verification a host ran: all of them or none.
const HOST_PROOF = ['red-exit', 'red-ref', 'green-exit', 'green-ref', 'by'];
const HOST_VERIFICATION = ['head', 'tree', 'exit', 'ref', 'by'];

const camelCase = (name) => name.replace(/-([a-z])/gu, (_, letter) => letter.toUpperCase());

/** A `pass` command line: its form (`fix check`), its operands after the form's words, and its options. */
function parsePassCommand(rest) {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: PASS_OPTIONS });
  } catch (error) {
    fail('CLI_ARGUMENT_INVALID', error.message);
  }
  const { values, positionals } = parsed;
  const two = positionals.length >= 2 ? `${positionals[0]} ${positionals[1]}` : null;
  const form = Object.hasOwn(PASS_FORMS, two) ? two : positionals[0];
  const operands = positionals.slice(form?.split(' ').length);
  if (!Object.hasOwn(PASS_FORMS, form ?? '') || !PASS_FORMS[form].operands(operands.length)) {
    fail('CLI_PASS_ACTION_REQUIRED', 'Command pass requires: start <pass>, status [<pass>], tick <file...>, add <file...>, '
      + 'leave-out <file...>, fix add <summary>, fix check <n>, fix dismiss <n>, step fixed, step reviewed, step verified, '
      + 'review, verify, finish, abandon <pass>, queue, queue add <pass...>, queue next or queue clear; see genesis --help.');
  }
  const { options: own = [], requires = [] } = PASS_FORMS[form];
  const given = (name) => values[name] !== undefined;
  const common = ['json', 'project-root', 'root-mode', 'stack-package', 'state-dir'];
  const foreign = Object.keys(values).find((name) => !common.includes(name) && !own.includes(name));
  if (foreign) fail('CLI_OPTION_NOT_APPLICABLE', `Option --${foreign} is not applicable to pass ${form}.`);
  const required = (names) => {
    const missing = names.filter((name) => !given(name));
    if (missing.length) fail('CLI_PASS_OPTION_REQUIRED', `Command pass ${form} requires ${missing.map((name) => `--${name}`).join(', ')}.`);
  };
  required(requires);
  if (form === 'start' || form === 'queue add') {
    const scopes = form === 'start' ? ['whole', 'since', 'since-last'] : ['whole', 'since-last'];
    if (scopes.filter(given).length !== 1) {
      fail('CLI_PASS_SCOPE_REQUIRED', `Command pass ${form} requires one of ${scopes.map((name) => `--${name}`).join(', ')}.`);
    }
  }
  if (form === 'fix check' && (HOST_PROOF.some(given) || given('results'))) {
    if (given('command')) fail('CLI_OPTION_NOT_APPLICABLE', 'Option --command is not applicable to pass fix check with a host\'s red and green runs.');
    required(HOST_PROOF);
  }
  if (form === 'step verified') {
    if (values.checkpoint && HOST_VERIFICATION.some(given)) {
      fail('CLI_OPTION_NOT_APPLICABLE', `Options ${HOST_VERIFICATION.map((name) => `--${name}`).join(', ')} are not applicable to pass step verified --checkpoint.`);
    }
    if (!values.checkpoint) required(HOST_VERIFICATION);
  }
  if (['fix check', 'fix dismiss'].includes(form) && !/^[1-9][0-9]*$/u.test(operands[0])) {
    fail('CLI_ARGUMENT_INVALID', `Command pass ${form} takes a finding's number, not ${JSON.stringify(operands[0])}.`);
  }
  for (const name of ['red-exit', 'green-exit', 'exit'].filter(given)) {
    if (!/^-?[0-9]+$/u.test(values[name])) fail('CLI_ARGUMENT_INVALID', `Option --${name} takes an exit status, not ${JSON.stringify(values[name])}.`);
  }
  const options = { json: Boolean(values.json), stackPackages: values['stack-package'] ?? [], form };
  for (const [name, value] of Object.entries(values)) {
    if (!['json', 'stack-package'].includes(name)) options[camelCase(name)] = ['red-exit', 'green-exit', 'exit'].includes(name) ? Number(value) : value;
  }
  // A break patch is a file named from the current directory.
  if (given('break')) options.break = path.resolve(values.break);
  if (given('results')) {
    try { options.results = JSON.parse(values.results); } catch {
      fail('CLI_ARGUMENT_INVALID', 'Option --results takes one JSON object, {"red":{"runner":"…","passed":0,"failed":1,"skipped":0,"failing":["…"]},"green":{…}}.');
    }
  }
  resolveRoot(options);
  return { command: 'pass', operands, options };
}

function parseCommand(argv) {
  const own = ownArguments(argv);
  if (argv.length === 0 || own.includes('--help') || own.includes('-h') || argv[0] === 'help') {
    return { command: 'help', operands: [], options: {} };
  }
  const [command, ...rest] = argv;
  if (!COMMANDS.has(command)) fail('CLI_UNKNOWN_COMMAND', `Unknown command: ${command}`);
  if (command === 'pass') return parsePassCommand(rest);
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: true,
      strict: true,
      options: {
        json: { type: 'boolean', default: false },
        'claude-part': { type: 'string' },
        all: { type: 'boolean', default: false },
        stale: { type: 'boolean', default: false },
        at: { type: 'string' },
        commit: { type: 'boolean', default: false },
        'call-web': { type: 'boolean', default: false },
        'connected-root': { type: 'string', multiple: true, default: [] },
        directory: { type: 'string' },
        'project-root': { type: 'string' },
        since: { type: 'string' },
        run: { type: 'string' },
        seen: { type: 'string', multiple: true, default: [] },
        pass: { type: 'string' },
        'root-mode': { type: 'string' },
        'stack-package': { type: 'string', multiple: true, default: [] },
        'template-source': { type: 'string', multiple: true, default: [] },
        request: { type: 'string' },
        task: { type: 'string' },
        screen: { type: 'string' },
        state: { type: 'string' },
        width: { type: 'string' },
        theme: { type: 'string' },
        role: { type: 'string' },
        'state-dir': { type: 'string' },
      },
    });
  } catch (error) {
    fail('CLI_ARGUMENT_INVALID', error.message);
  }
  const options = {
    json: parsed.values.json,
    claudePart: parsed.values['claude-part'],
    all: parsed.values.all,
    stale: parsed.values.stale,
    at: parsed.values.at,
    commit: parsed.values.commit,
    callWeb: parsed.values['call-web'],
    connectedRoots: parsed.values['connected-root'],
    directory: parsed.values.directory,
    projectRoot: parsed.values['project-root'],
    rootMode: parsed.values['root-mode'],
    since: parsed.values.since,
    run: parsed.values.run,
    seen: parsed.values.seen,
    pass: parsed.values.pass,
    stackPackages: parsed.values['stack-package'],
    templateSources: parsed.values['template-source'].map((source) => {
      const separator = source.indexOf('=');
      if (separator < 1) fail('CLI_TEMPLATE_SOURCE_INVALID', 'Use --template-source namespace=repository[#branch].');
      const repositoryRef = source.slice(separator + 1);
      const hash = repositoryRef.lastIndexOf('#');
      return { namespace: source.slice(0, separator), repository: hash < 0 ? repositoryRef : repositoryRef.slice(0, hash), branch: hash < 0 ? 'main' : repositoryRef.slice(hash + 1) };
    }),
    request: parsed.values.request,
    task: parsed.values.task,
    screen: parsed.values.screen,
    state: parsed.values.state,
    width: parsed.values.width,
    theme: parsed.values.theme,
    role: parsed.values.role,
  };
  const operands = parsed.positionals;
  if (parsed.values['state-dir'] !== undefined) fail('CLI_OPTION_NOT_APPLICABLE', 'Option --state-dir applies only to pass.');
  if (options.claudePart !== undefined && (command !== 'hook' || operands[0] !== 'session' || options.json
      || !/^[1-9][0-9]*$/u.test(options.claudePart) || Number(options.claudePart) > CLAUDE_SESSION_PARTS)) {
    fail('CLI_OPTION_NOT_APPLICABLE', `Option --claude-part requires hook session, a part from 1 to ${CLAUDE_SESSION_PARTS}, and no --json.`);
  }
  const changesInspection = command === 'inspect' && operands[0] === 'changes';
  const shotsAction = command === 'shots' ? operands[0] : undefined;
  if (options.since !== undefined && !changesInspection) {
    fail('CLI_OPTION_NOT_APPLICABLE', 'Option --since applies only to inspect changes.');
  }
  if (options.pass !== undefined && !changesInspection && !['take', 'changed', 'handover', 'prune'].includes(shotsAction)) {
    fail('CLI_OPTION_NOT_APPLICABLE', 'Option --pass applies only to inspect changes and shots take, changed, handover and prune.');
  }
  if (options.stale && shotsAction !== 'prune') fail('CLI_OPTION_NOT_APPLICABLE', 'Option --stale applies only to shots prune.');
  if (options.seen.length && !(command === 'passes' && operands[0] === 'done')) {
    fail('CLI_OPTION_NOT_APPLICABLE', 'Option --seen applies only to passes done.');
  }
  if (options.seen.some((entry) => !/^[a-z-]+=[0-9a-f]{7,64}$/u.test(entry))) {
    fail('CLI_ARGUMENT_INVALID', 'Use --seen <pass>=<commit>, such as --seen review=abc1234.');
  }
  const seenPasses = options.seen.map((entry) => entry.split('=')[0]);
  const seenTwice = seenPasses.find((pass, index) => seenPasses.indexOf(pass) !== index);
  if (seenTwice) fail('CLI_ARGUMENT_INVALID', `--seen names ${seenTwice} twice; give each pass one seen-through commit.`);
  if (options.run !== undefined && !(command === 'inspect' && operands[0] === 'run')) {
    fail('CLI_OPTION_NOT_APPLICABLE', 'Option --run applies only to inspect run.');
  }
  if (changesInspection && !options.since) fail('CLI_ARGUMENT_INVALID', 'Command inspect changes requires --since <commit>.');
  // parsers and codex install work on no project: a Stack package or root mode could mean nothing there. A host may pass
  // --project-root to every command, so it is taken there and ignored.
  if (['parsers', 'codex'].includes(command)) {
    const ignored = options.stackPackages.length ? '--stack-package' : options.rootMode !== undefined ? '--root-mode' : null;
    if (ignored) fail('CLI_OPTION_NOT_APPLICABLE', `Option ${ignored} is not applicable to ${command}; --project-root is taken there and ignored.`);
  }
  resolveRoot(options);
  if (command !== 'parsers' && ((options.all && shotsAction !== 'prune') || options.directory !== undefined)) {
    fail('CLI_OPTION_NOT_APPLICABLE', 'Options --all and --directory apply only to parsers commands; --all also to shots prune.');
  }
  // A screen list entry has a state and a role too; only a single screenshot's path has a screen, width and theme.
  const screenEntry = shotsAction === 'screens' && operands[1] === 'add';
  const shotParts = ['screen', 'state', 'width', 'theme', 'role']
    .filter((part) => options[part] !== undefined && !(screenEntry && ['state', 'role'].includes(part)));
  if (shotParts.length && shotsAction !== 'path') {
    fail('CLI_OPTION_NOT_APPLICABLE', `Options ${shotParts.map((part) => `--${part}`).join(', ')} apply only to shots path; --state and --role also to shots screens add.`);
  }
  if (options.templateSources.length && command !== 'templates') {
    fail('CLI_OPTION_NOT_APPLICABLE', `Option --template-source is not applicable to ${command}.`);
  }
  if (options.callWeb && command !== 'index') {
    fail('CLI_OPTION_NOT_APPLICABLE', `Option --call-web is not applicable to ${command}.`);
  }
  if (options.task !== undefined && command !== 'prompt') {
    fail('CLI_OPTION_NOT_APPLICABLE', `Option --task is not applicable to ${command}.`);
  }
  if (options.connectedRoots.length && command !== 'prompt') {
    fail('CLI_OPTION_NOT_APPLICABLE', `Option --connected-root is not applicable to ${command}.`);
  }
  if (options.connectedRoots.some((entry) => !path.isAbsolute(entry))) {
    fail('CLI_ARGUMENT_INVALID', 'Use --connected-root <absolute path>, the root of a repository the app is built from.');
  }
  if ((options.at !== undefined || options.commit || options.request !== undefined) && !(command === 'passes' && operands[0] === 'done')) {
    fail('CLI_OPTION_NOT_APPLICABLE', 'Options --at, --commit and --request apply only to passes done.');
  }
  if (command === 'parsers') {
    const [action, ...languages] = operands;
    if (!['list', 'install', 'verify'].includes(action)) fail('CLI_PARSER_ACTION_REQUIRED', 'Use parsers list, install, or verify.');
    if (action === 'list' && (languages.length || options.all)) fail('CLI_EXTRA_ARGUMENT', 'parsers list accepts no languages or --all.');
    if (action !== 'list' && (options.all ? languages.length : !languages.length)) {
      fail('PARSER_SELECTION_INVALID', 'Choose parser names or --all.');
    }
  } else if (command === 'templates') {
    if (!(operands[0] === 'list' && operands.length === 1) && !(operands[0] === 'apply' && operands.length === 2)) {
      fail('CLI_TEMPLATE_ACTION_REQUIRED', 'Use templates list or templates apply <catalogue:technology/variant>.');
    }
  } else if (command === 'collaboration') {
    const [action] = operands;
    if (!['show', 'set'].includes(action)) {
      fail('CLI_COLLABORATION_ACTION_REQUIRED', 'Command collaboration requires show or set.');
    }
    if (action === 'show' && operands.length !== 1) {
      fail('CLI_EXTRA_ARGUMENT', 'Command collaboration show accepts no extra arguments.');
    }
    if (action === 'set' && operands.length < 6) {
      fail(
        'CLI_COLLABORATION_VALUES_REQUIRED',
        'Command collaboration set requires tone, response length, experience, explanation style, and long checks.',
      );
    }
  } else if (command === 'stack') {
    if (!['list', 'add'].includes(operands[0])) {
      fail('CLI_STACK_ACTION_REQUIRED', 'Command stack requires list or add.');
    }
    if (operands[0] === 'add' && operands.length < 2) {
      fail('CLI_STACK_PIECE_REQUIRED', 'Command stack add requires at least one piece.');
    }
    if (operands[0] === 'list' && operands.length !== 1) {
      fail('CLI_EXTRA_ARGUMENT', 'Command stack list accepts no extra arguments.');
    }
  } else if (command === 'engineering') {
    const [action] = operands;
    if (!['list', 'show', 'set'].includes(action)) {
      fail('CLI_ENGINEERING_ACTION_REQUIRED', 'Command engineering requires list, show, or set.');
    }
    if (action === 'list' && operands.length !== 1) {
      fail('CLI_EXTRA_ARGUMENT', 'Command engineering list accepts no extra arguments.');
    }
    if (action === 'show' && operands.length > 2) {
      fail('CLI_EXTRA_ARGUMENT', 'Command engineering show accepts at most one profile.');
    }
    if (action === 'set' && operands.length !== 2) {
      fail('CLI_ENGINEERING_PROFILE_REQUIRED', 'Command engineering set requires exactly one profile.');
    }
  } else if (command === 'skills') {
    if (operands.length !== 1 || operands[0] !== 'sync') {
      fail('CLI_SKILLS_ACTION_REQUIRED', 'Command skills requires exactly: sync.');
    }
  } else if (command === 'break') {
    const shapes = { apply: (n) => n === 3, revert: (n) => n === 2, status: (n) => n === 1, run: (n) => n >= 4 };
    if (!Object.hasOwn(shapes, operands[0] ?? '') || !shapes[operands[0]](operands.length)) {
      fail('CLI_BREAK_ACTION_REQUIRED', 'Command break requires: apply <pass> <JSON {id,file,find,replace}>, revert <id>, status, or run <pass> <JSON> -- <command...>.');
    }
  } else if (command === 'shots') {
    const passed = options.pass !== undefined;
    const shapes = {
      path: () => operands.length === 1,
      list: () => operands.length === 1,
      prune: () => operands.length === 1,
      screens: () => (operands[1] === 'add' && operands.length === 4) || (operands[1] === 'list' && operands.length === 2),
      take: () => passed && operands.length >= 2,
      changed: () => passed && operands.length === 1,
      viewed: () => operands.length >= 2,
      handover: () => passed && operands.length === 1,
    };
    if (!Object.hasOwn(shapes, operands[0] ?? '') || !shapes[operands[0]]()) {
      fail('CLI_SHOTS_ACTION_REQUIRED', 'Command shots requires exactly: path --screen <s> --width <n> --theme <light|dark>, list, '
        + 'prune --stale | --pass <id> | --all, screens add <name> <path>, screens list, take --pass <id> -- <camera command...>, '
        + 'changed --pass <id>, viewed <name...>, or handover --pass <id>.');
    }
    if (operands[0] === 'prune' && [options.stale, passed, options.all].filter(Boolean).length !== 1) {
      fail('CLI_SHOTS_PRUNE_OWNER_REQUIRED', 'Command shots prune requires one of --stale, --pass <id> or --all.');
    }
  } else if (command === 'passes') {
    // The passes to record are named, or recognised from the request of the run that ran them, never both.
    const log = operands[0] === 'log' && operands.length === 3;
    if (!log && (operands[0] !== 'done' || (options.request === undefined ? operands.length < 2 : operands.length !== 1))) {
      fail('CLI_PASSES_ACTION_REQUIRED', 'Command passes requires exactly: done <pass...>, done master-pass <pass...>, done --request <run request>, or log <run> <event JSON>.');
    }
  } else if (command === 'codex') {
    if (operands.length !== 1 || operands[0] !== 'install') {
      fail('CLI_CODEX_ACTION_REQUIRED', 'Command codex requires exactly: install.');
    }
  } else if (command === 'context' && operands.length === 0) {
    fail('CONTEXT_PATH_REQUIRED', 'Command context requires at least one project path.');
  } else if (command === 'inspect') {
    const ordinaryInspection = operands.length === 1 && ['changes', 'environment', 'passes', 'project', 'run', 'skills', 'subsystems', 'tests'].includes(operands[0]);
    const sectionInspection = operands.length >= 2 && operands[0] === 'section';
    if (!ordinaryInspection && !sectionInspection) {
      fail(
        'CLI_INSPECT_TARGET_REQUIRED',
        'Command inspect requires project, environment, skills, passes, run, subsystems, tests, changes, or section <name>.',
      );
    }
  } else if (command === 'hook' && (operands.length !== 1 || !['discover', 'session', 'turn'].includes(operands[0]))) {
    fail('CLI_HOOK_ACTION_REQUIRED', 'Command hook requires exactly one of: discover, session, turn.');
  } else if (!['adopt', 'context', 'hook', 'index', 'inspect', 'prompt'].includes(command) && operands.length > 0) {
    fail('CLI_EXTRA_ARGUMENT', `Command ${command} accepts no arguments.`);
  }
  return { command, operands, options };
}

function line(stream, value = '') {
  stream.write(`${String(value).replace(/\n$/u, '')}\n`);
}

// A failed command's bounded output usually carries its actual reason.
function diagnosticOutput(stream, item) {
  for (const field of ['stdout', 'stderr']) {
    const output = item.details?.[field];
    if (typeof output === 'string' && output.trim()) line(stream, output.trim());
  }
}

function namedItems(label, values) {
  if (!Array.isArray(values) || values.length === 0) return;
  line(process.stdout, `${label}:`);
  for (const value of values) line(process.stdout, `  - ${value}`);
}

// What `passes done` says the passes it leaves unrecorded keep.
const keepEntries = (passes) => (passes.length === 1 ? 'it keeps its entry' : 'they keep their entries');

function writeCheck(result) {
  const format = result.projectFormat;
  const version = format.projectVersion === null ? format.status : format.projectVersion;
  line(process.stdout, `Project format: ${version} (${format.status}; CLI supports ${format.supportedVersion})`);
  line(process.stdout, `Blueprint: ${result.blueprint}`);
  line(process.stdout, `Collaboration approach: ${result.collaboration}`);
  line(process.stdout, `Engineering approach: ${result.engineering}`);
  line(process.stdout, `Stack: ${result.stack}`);
  line(process.stdout, `Agent Skills: ${result.skills}`);
  line(process.stdout, `Program: ${result.program}`);
  line(process.stdout, `Environment: ${result.environment}`);
  line(process.stdout, `Stack extensions: ${result.extensions}`);
  line(process.stdout, `Resource inputs: ${result.resources}`);
  line(process.stdout, `Verification: ${result.verification}`);
  namedItems('Program files', result.programFiles);
  namedItems('Subsystems', result.subsystems);
  for (const item of result.diagnostics) line(process.stdout, `${item.code}: ${cliDiagnosticText(item)}`);
  if (result.guidance) line(process.stdout, result.guidance);
  line(process.stdout, `Check: ${result.status}`);
}

function writeCollaboration(result) {
  line(process.stdout, `Tone: ${result.tone}`);
  line(process.stdout, `Response length: ${result.responseLength}`);
  line(process.stdout, `Assumed experience: ${result.experience}`);
  line(process.stdout, `Explanation style: ${result.explanationStyle}`);
  line(process.stdout, `Long checks: ${result.longChecks || 'unset (conservative until chosen)'}`);
  if (result.requirements) {
    line(process.stdout, 'Project requirements:');
    line(process.stdout, result.requirements);
  }
  if (result.action === 'set') {
    namedItems('Changed files', result.changedFiles);
    line(process.stdout, `collaboration: ${result.status}`);
  }
}

function writeEngineering(result) {
  if (result.action === 'list') {
    for (const profile of result.profiles) {
      line(process.stdout, `${profile.id}: ${profile.name} — ${profile.description}`);
    }
    return;
  }
  if (result.profile) {
    line(process.stdout, `${result.profile.name} (${result.profile.id})`);
    line(process.stdout, result.profile.description);
  }
  if (result.guidance) {
    line(process.stdout, '');
    line(process.stdout, result.guidance);
  }
  if (result.action === 'set') {
    namedItems('Changed files', result.changedFiles);
    line(process.stdout, `engineering: ${result.status}`);
  } else if (result.status) {
    line(process.stdout, `Engineering approach: ${result.status}`);
  }
}

function writeInspection(result) {
  const title = result.inspection[0].toUpperCase() + result.inspection.slice(1);
  line(process.stdout, `${title}: ${result.status}`);
  namedItems('Components', result.components);
  namedItems('Runtimes', result.runtimeRequirements);
  if (result.inspection === 'subsystems') {
    namedItems('Subsystems', result.subsystems.map(({ id, title }) => `${id}: ${title}`));
  } else if (result.inspection === 'environment') {
    namedItems('Public defaults', result.environmentDefaults.map(({ name, value }) => `${name}=${value}`));
    namedItems('Environment files', result.files.map(({ format, path: filePath }) => `${format}: ${filePath}`));
  } else if (result.inspection === 'section') {
    if (result.source) line(process.stdout, `Source: ${result.source}`);
    if (result.content) process.stdout.write(`${result.content}\n`);
  }
  namedItems('Resources', result.resources?.map(({ component, resource }) => (
    `${resource.id} (${resource.kind}, ${component})`
  )));
  for (const item of result.diagnostics || []) line(process.stdout, `${item.code}: ${item.message}`);
}

// A pass run's step and ledger in one line: `deslop: Step 2 of 6: Read every file — 3 of 10 files read, 0 waiting`.
function passStatusLine({ run, step, ledger, findings = [] }) {
  const at = step ? `Step ${step.n} of ${step.of}: ${step.name}` : 'every step holds';
  const open = findings.filter(({ state }) => state === 'open').length;
  const counts = ledger
    ? ` — ${ledger.ticked} of ${ledger.ticked + ledger.unreadCount} files read, ${ledger.waiting.length} waiting${open ? `, ${open} open finding${open === 1 ? '' : 's'}` : ''}`
    : '';
  return `${run.pass}: ${at}${counts}`;
}

// What a queue holds: each pass and its state, and when it verifies.
const queueLine = (queue) => (queue?.items?.length
  ? `Queue: ${queue.items.map(({ pass, state }) => `${pass} (${state})`).join(', ')}; verify ${queue.verify}`
  : 'The queue is empty.');

// Where a pass run is after a command: `Step 4 of 6: Review and Deslop`, or every step holding.
const stepName = (current) => (current ? `Step ${current.n} of ${current.of}: ${current.name}` : 'every step holds');

const writeText = (text) => process.stdout.write(text.endsWith('\n') ? text : `${text}\n`);

// A pass command's short answer, from its operation's result; a prompt it gives is printed whole.
function writePass({ form, reason }, operands, result) {
  const say = (text) => line(process.stdout, text);
  const unread = () => `; ${result.unread} unread`;
  const listed = (label, files) => (files?.length ? `${label} ${files.join(', ')}` : null);
  if (form === 'start' || (form === 'queue next' && result.run)) {
    say(`${result.run.pass}: started ${result.run.runId}${result.fallback ? ' (its changes reach the whole app, so it reads the whole app)' : ''}`);
    writeText(result.prompt);
  } else if (form === 'queue next') say('The queue has no pass left to start.');
  else if (form === 'status') {
    say(result.run ? passStatusLine(result) : `No pass run is open; start one with \`${result.command} start <pass> --whole\`.`);
    if (result.queue) say(queueLine(result.queue));
  } else if (form === 'queue' || form === 'queue add') say(queueLine(form === 'queue' ? result.queue : result));
  else if (form === 'queue clear') say('The queue is cleared.');
  else if (form === 'tick') say(`Ticked ${result.ticked.length}${result.already.length ? `, ${result.already.length} already ticked` : ''}${unread()}`);
  else if (form === 'add') say(`${[listed('Added', result.added), listed('already unread:', result.already)].filter(Boolean).join('; ') || 'Nothing added'}${unread()}`);
  else if (form === 'leave-out') {
    const parts = [listed(`Left out (${reason}):`, result.leftOut), listed('waiting for a person to leave out:', result.waiting),
      listed('unchanged:', result.already)];
    say(`${parts.filter(Boolean).join('; ')}${unread()}`);
  } else if (form === 'fix add') say(`Finding ${result.n}: ${operands[0]}`);
  else if (form === 'fix check') {
    const side = (name, { exit, passed, failed }) => (passed === undefined ? `${name} exit ${exit}` : `${name}: ${failed} failed, ${passed} passed`);
    const { red, green, before, after } = result.proof;
    if (before) say(`Finding ${result.n}: proven, a harness change (before: ${before.passed} passed in ${before.durationMs ?? '?'} ms; after: ${after.passed} passed in ${after.durationMs ?? '?'} ms)`);
    else say(`Finding ${result.n}: proven (${side('red', red)}${red.passed === undefined ? ',' : ';'} ${side('green', green)})`);
  }
  else if (form === 'fix dismiss') say(`Finding ${result.n}: dismissed (${result.reason})`);
  else if (form.startsWith('step ')) say(`Step ${result.step.step} written; now ${stepName(result.current)}`);
  else if (form === 'review') {
    if (result.nothing) say(`Nothing to review: no commit since the run started at ${result.from.slice(0, 7)}.`);
    for (const { task, request, prompt } of result.prompts) {
      say(`${task[0].toUpperCase()}${task.slice(1)}: ${request}`);
      writeText(prompt);
    }
  } else if (form === 'verify') say(`Verification: ${result.verification.status}; now ${stepName(result.step)}`);
  else if (form === 'finish') {
    say(result.recorded ? `Finished: recorded ${result.recordedAt} as ${result.recordCommit}` : 'Finished: not recorded, as the run did not count from the pass\'s last completed run');
    if (result.next) {
      say(`Next: ${result.next.pass}`);
      writeText(result.next.prompt);
    }
  } else if (form === 'abandon') say(`${result.run.pass}: abandoned ${result.run.runId} (${reason})`);
}

function writeResult(command, result) {
  if (command === 'parsers') {
    line(process.stdout, `Parser directory: ${result.directory}`);
    if (result.parsers) for (const parser of result.parsers) line(process.stdout, `${parser.language}: ${parser.status}${parser.message ? ` — ${parser.message}` : ''}`);
    else line(process.stdout, `Parsers verified: ${result.languages.join(', ')}`);
    for (const { language, damaged } of result.replaced || []) line(process.stdout, `${language}: replaced a damaged installation, kept at ${damaged}`);
    return;
  }
  if (command === 'inspect' && result.inspection === 'passes') {
    if (result.unavailable) line(process.stdout, result.unavailable);
    for (const warning of result.warnings) line(process.stdout, `${warning.code}: ${warning.message}`);
    for (const pass of result.passes) {
      line(process.stdout, `${pass.id}: ${pass.title} — ${pass.description}`);
      line(process.stdout, `  recommended ${pass.recommend.hint}; Stack guidance: ${pass.stackGuidance ? 'yes' : 'no'}; last run: ${pass.lastRun ?? 'never'}`);
      if (pass.unavailable && !result.unavailable) line(process.stdout, `  unavailable: ${pass.unavailable}`);
    }
    const { master } = result;
    line(process.stdout, `${master.id}: ${master.title} — ${master.description}`);
    if (master.unavailable) line(process.stdout, `  unavailable: ${master.unavailable}`);
    else {
      const named = master.onlyWhenNamed.length ? `; only when named: ${master.onlyWhenNamed.join(', ')}` : '';
      line(process.stdout, `  runs, in order: ${master.passes.join(', ')}${named}; last run: ${master.lastRun ?? 'never'}`);
    }
    return;
  }
  if (command === 'break') {
    if (result.applied) {
      if (!result.applied.length) line(process.stdout, 'No break applied.');
      for (const entry of result.applied) line(process.stdout, `${entry.id}: ${entry.pass}, ${entry.file}, applied ${entry.appliedAt}`);
    } else if (result.entry) line(process.stdout, `${result.entry.id}: ${result.action} in ${result.entry.file}`);
    return;
  }
  if (command === 'shots') {
    if (result.path) line(process.stdout, result.path);
    else if (result.screens) {
      if (!result.screens.length) line(process.stdout, 'No screen listed.');
      for (const screen of result.screens) line(process.stdout, `${screen.name} ${screen.path} (state ${screen.state}, role ${screen.role})`);
    } else if (result.taken) {
      for (const name of result.taken) line(process.stdout, name);
      line(process.stdout, `${result.taken.length} taken at ${result.commit}`);
    } else if (result.ok) {
      line(process.stdout, `Ready to hand over at ${result.commit}: ${result.changed} changed, ${result.unchanged} unchanged, ${result.viewed} viewed`);
    } else if (Array.isArray(result.changed)) {
      for (const { path: file } of result.changed) line(process.stdout, file);
      line(process.stdout, `${result.changed.length} changed, ${result.unchanged.length} unchanged${result.seen.length ? `, ${result.seen.length} already viewed` : ''}`);
    } else if (result.viewed) {
      line(process.stdout, `${result.viewed.length} viewed at ${result.at}`);
    } else if (result.removed) {
      if (!result.removed.length) line(process.stdout, 'Nothing removed.');
      for (const name of result.removed) line(process.stdout, name);
    } else {
      if (!result.valid.length) line(process.stdout, 'No valid screenshot.');
      for (const { name } of result.valid) line(process.stdout, name);
      line(process.stdout, `${result.stale.length} stale (genesis shots prune --stale removes them)`);
    }
    return;
  }
  if (command === 'passes' && result.event) {
    line(process.stdout, `${result.status.run}: ${result.event.kind} logged (${result.status.state})`);
    return;
  }
  if (command === 'inspect' && result.inspection === 'run') {
    if (result.state === 'none') { line(process.stdout, `${result.run}: no run logged`); return; }
    line(process.stdout, `${result.run}: ${result.state}${result.step ? `, ${result.step.pass} (${result.step.kind})` : ''}`);
    for (const pass of result.passes) {
      const seen = pass.seenThrough ? `, seen through ${pass.seenThrough.short}` : '';
      const behind = pass.behindBy ? `, behind ${pass.behindBy.commits} commit${pass.behindBy.commits === 1 ? '' : 's'}` : '';
      line(process.stdout, `  ${pass.id}: ${pass.state}${seen}${behind}`);
    }
    return;
  }
  if (command === 'passes') {
    if (result.status === 'not-a-pass') {
      line(process.stdout, 'Not a pass run: nothing recorded.');
      return;
    }
    const at = result.commit ? ` at ${result.commit}` : '';
    const committed = result.committed ? `, committed as ${result.committed}` : '';
    const counts = result.commit ? '' : '; it counts from the commit that carries it';
    if (result.recorded.length) line(process.stdout, `${result.recorded.join(', ')}: recorded ${result.lastRun}${at} in ${result.changedFiles.join(', ')}${committed}${counts}`);
    if (result.notRecorded?.length) line(process.stdout, `${result.notRecorded.join(', ')}: not recorded, with no seen-through commit; ${keepEntries(result.notRecorded)}`);
    if (result.skipped?.length) line(process.stdout, `${result.skipped.join(', ')}: skipped by the run, not recorded; ${keepEntries(result.skipped)}`);
    return;
  }
  if (command === 'inspect' && result.inspection === 'skills') {
    line(process.stdout, `Agent Skills: ${result.status}`);
    for (const skill of result.skills) line(process.stdout, `  - ${skill.name}: ${skill.status}`);
    for (const diagnostic of result.diagnostics) line(process.stdout, `${diagnostic.code}: ${diagnostic.message}`);
    return;
  }
  if (command === 'templates') {
    if (result.templates) for (const entry of result.templates) line(process.stdout, `${entry.id}: ${entry.name} — ${entry.description}`);
    else {
      line(process.stdout, `Applied ${result.template.id} from ${result.source.repository} (${result.source.branch} at ${result.source.revision}).`);
      namedItems('Changed files', result.changedFiles);
      line(process.stdout, result.guidance);
    }
    return;
  }
  if (command === 'inspect' && result.inspection === 'project') {
    line(process.stdout, `Project: ${result.state}; source: ${result.content.kind}; Genesis: ${result.projectFormat.status}`);
    line(process.stdout, `Next action: ${result.nextAction}. Templates: ${result.templateEligible ? 'available' : 'not applicable'}.`);
    for (const diagnostic of result.diagnostics) line(process.stdout, `${diagnostic.code}: ${diagnostic.message}`);
    return;
  }
  if (command === 'prompt') {
    process.stdout.write(result.prompt.endsWith('\n') ? result.prompt : `${result.prompt}\n`);
    return;
  }
  if (command === 'adopt') {
    if (result.summary) line(process.stdout, result.summary);
    namedItems('Changed files', result.changedFiles);
    if (result.guidance) line(process.stdout, result.guidance);
    line(process.stdout, '');
    process.stdout.write(result.prompt.endsWith('\n') ? result.prompt : `${result.prompt}\n`);
    return;
  }
  if (command === 'check') {
    writeCheck(result);
    return;
  }
  if (command === 'engineering') {
    writeEngineering(result);
    return;
  }
  if (command === 'collaboration') {
    writeCollaboration(result);
    return;
  }
  if (command === 'context') {
    process.stdout.write(result.context.endsWith('\n') ? result.context : `${result.context}\n`);
    return;
  }
  if (command === 'index') {
    line(process.stdout, result.summary);
    line(process.stdout, `Machine City: ${result.paths.machine}`);
    line(process.stdout, `Program City: ${result.paths.program}`);
    if (result.paths.callWeb) line(process.stdout, `Call web: ${result.paths.callWeb}`);
    if (result.totalMatches > 0) {
      line(process.stdout, 'Matching functions:');
      for (const entry of result.matches) {
        const signature = `${entry.qualifiedName}(${entry.parameters.join(', ')})`;
        line(process.stdout, `  - ${entry.visibility} ${signature} — ${entry.path}:${entry.line}`);
      }
      if (result.totalMatches > result.matches.length) {
        line(process.stdout, `  - ... and ${result.totalMatches - result.matches.length} more`);
      }
    }
    for (const item of result.diagnostics || []) line(process.stdout, `${item.code}: ${item.message}`);
    line(process.stdout, `index: ${result.status}`);
    return;
  }
  if (command === 'inspect' && result.inspection === 'changes') {
    for (const file of result.files) for (const { start, end } of file.ranges) line(process.stdout, `${file.path}:${start}-${end}`);
    line(process.stdout, `share: ${(result.share * 100).toFixed(1)}% of ${result.sourceLines.toLocaleString('en-US')} source lines (whole app at ${result.threshold * 100}%${result.fallback ? ': this run covers the whole app' : ''})`);
    return;
  }
  if (command === 'inspect' && result.inspection === 'tests') {
    for (const file of result.files) line(process.stdout, file);
    return;
  }
  if (command === 'inspect') {
    writeInspection(result);
    return;
  }
  if (command === 'hook') {
    if (['discover', 'session', 'turn'].includes(result.kind) && result.output) line(process.stdout, result.output);
    return;
  }
  if (command === 'stack' && Array.isArray(result.pieces)) {
    for (const piece of result.pieces) {
      line(process.stdout, `${piece.id}: ${piece.description}`);
      if (piece.requires.length > 0) line(process.stdout, `  requires: ${piece.requires.join(', ')}`);
      if (piece.indexers.length > 0) line(process.stdout, `  indexers: ${piece.indexers.join(', ')}`);
      if (piece.resourceDeclarations.length > 0) {
        line(process.stdout, `  resources: ${piece.resourceDeclarations.map(({ id, kind }) => `${id} (${kind})`).join(', ')}`);
      }
    }
    return;
  }
  if (result.summary) line(process.stdout, result.summary);
  namedItems('Changed files', result.changedFiles);
  namedItems('Verification commands', result.commands?.map(({ label, argv }) => `${label}: ${argv.join(' ')}`));
  for (const item of result.diagnostics || []) {
    line(process.stdout, `${item.code}: ${item.message}`);
    diagnosticOutput(process.stdout, item);
  }
  if (result.guidance) line(process.stdout, result.guidance);
  if (result.prompt) {
    line(process.stdout, '');
    process.stdout.write(result.prompt.endsWith('\n') ? result.prompt : `${result.prompt}\n`);
  }
  line(process.stdout, `${command}: ${result.status}`);
}

// How long a Claude part with no host resolver waits for its input: Claude writes it at once and closes it, and a caller
// that never closes standard input still gets the guide, rendered by each part.
const CLAUDE_INPUT_WAIT_MS = 1_000;

// The host's native hook input. Without a host resolver only a Claude part reads it, for the session id its parts share
// one render under, and input that does not read or arrive in time gives no id rather than failing the hook.
async function hookSessionInput({ claudePart = false } = {}, environment = process.env) {
  if (environment[HOST_CONTEXT_RESOLVER_ENV]) return hostHookInput(environment);
  if (!claudePart) return {};
  try { return await hostHookInput(environment, CLAUDE_INPUT_WAIT_MS); } catch { return {}; }
}

// Standard input, at most 16 KiB, or null when `waitMs` passes before it ends.
async function standardInput(waitMs) {
  const reading = (async () => {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of process.stdin) {
      bytes += Buffer.byteLength(chunk);
      if (bytes > 16 * 1024) {
        fail('HOST_CONTEXT_INPUT_INVALID', 'The host hook input exceeds 16 KiB.');
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  })();
  if (waitMs === undefined) return reading;
  let timer;
  const expired = new Promise((resolve) => { timer = setTimeout(resolve, waitMs, null); });
  try {
    const source = await Promise.race([reading, expired]);
    if (source === null) {
      reading.catch(() => {});
      process.stdin.destroy();
    }
    return source;
  } finally {
    clearTimeout(timer);
  }
}

async function hostHookInput(environment, waitMs) {
  let source = environment[HOST_CONTEXT_INPUT_ENV];
  if (source === undefined && !process.stdin.isTTY) source = await standardInput(waitMs);
  if (!String(source || '').trim()) return {};
  let input;
  try {
    input = JSON.parse(source);
  } catch {
    fail('HOST_CONTEXT_INPUT_INVALID', 'The host hook input must contain JSON.');
  }
  const sessionId = input?.sessionId ?? input?.session_id;
  const parentSessionIds = input?.parentSessionIds ?? [];
  if (!Array.isArray(parentSessionIds) || parentSessionIds.length > 32 ||
      parentSessionIds.some(id => typeof id !== 'string' || !id.trim())) {
    fail('HOST_CONTEXT_INPUT_INVALID', 'Native parent session ids must be a bounded list of strings.');
  }
  return {
    providerSessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : null,
    ...(parentSessionIds.length ? { parentSessionIds } : {}),
  };
}

// `genesis hook turn` runs on every agent turn and composes only the host's context, so it loads none of the project
// operations; every other command loads them with cli-commands.js when it runs.
async function executeCommand(parsed, { signal, hostContext }) {
  if (parsed.command === 'hook' && parsed.operands[0] === 'turn') {
    return hostContext === null
      ? { kind: 'turn', status: 'ready', output: '' }
      : {
          kind: 'turn',
          ...await projectTurnContext({
            hostDriver: () => hostContext.text,
            hostDriverInput: { scope: 'turn' },
          }),
        };
  }
  const { runCommand } = await import('./cli-commands.js');
  return runCommand(parsed, { signal, hostContext, progress: (message) => line(process.stderr, message) });
}

async function optionalProjectFormat(projectRoot, rootMode) {
  try {
    return await inspectProjectFormat({ projectRoot, rootMode });
  } catch (error) {
    if (error?.code === 'GIT_REPOSITORY_REQUIRED') return null;
    throw error;
  }
}

function requiresCurrentProjectFormat(command, operands) {
  if (['check', 'codex', 'hook', 'migrate', 'parsers'].includes(command)) return false;
  if (command === 'engineering') {
    return operands[0] === 'set' || (operands[0] === 'show' && operands.length === 1);
  }
  return command !== 'help';
}

function withProjectFormatWarning(result, projectFormat, diagnostic) {
  if (!diagnostic) return result;
  const warnings = [...(result.warnings || [])];
  if (!warnings.some((warning) => warning.code === diagnostic.code)) warnings.unshift(diagnostic);
  return {
    ...result,
    projectFormat: result.projectFormat || projectFormat,
    warnings,
  };
}

// Part 1's render of this session start, for a later Claude part, or null once stderr says why the part renders the
// guide itself.
async function sharedClaudeRender(file, part, startedAt) {
  const shared = await readClaudeSessionRender(file, { since: startedAt - CLAUDE_SESSION_FRESH_MS })
    .catch((error) => ({ status: 'failed', error }));
  if (shared.status === 'read') return shared;
  const reason = {
    timeout: `did not arrive within ${CLAUDE_SESSION_WAIT_MS / 1000} seconds`,
    mismatch: 'does not match its hash',
    failed: `could not be read: ${shared.error?.message}`,
  }[shared.status];
  line(process.stderr, `WARNING: CLAUDE_SESSION_RENDER_UNAVAILABLE: Part 1's render for this session ${reason}. Part ${part} rendered the guide itself.`);
  return null;
}

// 128 + SIGTERM: a run told to stop never reads as a full answer, even when the work it stopped then completes.
const TERMINATED_STATUS = 143;

export async function runCli(argv = process.argv.slice(2)) {
  const controller = new AbortController();
  let terminated = false;
  const interrupt = () => controller.abort();
  const terminate = () => {
    terminated = true;
    controller.abort();
  };
  const listen = () => {
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', terminate);
  };
  try {
    const status = await runCommandLine(argv, controller.signal, listen);
    return terminated ? TERMINATED_STATUS : status;
  } finally {
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', terminate);
  }
}

// One command line's exit status; `listen` starts passing an interrupt or termination on to `signal`.
async function runCommandLine(argv, signal, listen) {
  const startedAt = Date.now();
  // A refusal of the arguments themselves is written as JSON too when --json asks for one result.
  let options = { json: ownArguments(argv).includes('--json') };
  try {
    const parsed = parseCommand(argv);
    if (parsed.command === 'help') {
      process.stdout.write(await usage());
      return 0;
    }
    options = parsed.options;
    const projectRoot = options.projectRoot || process.cwd();
    let hookResult = null;
    let hostContext = null;
    // A Claude part's session render file, and the host's characters in a render another part read from it.
    let claudeRender = null;
    let sharedHostCharacters = null;
    if (parsed.command === 'hook' && parsed.operands[0] !== 'discover') {
      const scope = parsed.operands[0];
      if ((scope === 'turn' && process.env.GENESIS_TURN_CONTEXT_ENABLED === '0') ||
          (scope === 'session' && process.env[SESSION_CONTEXT_INSTALLED_ENV] === '1')) {
        hookResult = { kind: scope, status: 'ready', output: '' };
      } else {
        const nativeSession = await hookSessionInput({ claudePart: options.claudePart !== undefined });
        if (options.claudePart !== undefined) {
          claudeRender = await claudeSessionRenderFile(projectRoot, nativeSession.providerSessionId);
          const shared = claudeRender && options.claudePart !== '1'
            ? await sharedClaudeRender(claudeRender, options.claudePart, startedAt) : null;
          if (shared) {
            hookResult = { kind: 'session', status: 'ready', output: shared.text };
            sharedHostCharacters = shared.hostCharacters;
          }
        }
        if (!hookResult) {
          hostContext = await resolveConfiguredHostContext({ projectRoot, ...nativeSession, scope });
          // A validated owner supplies the complete delivery; project composition is unused.
          if (hostContext?.kind === 'delivery') {
            hookResult = { kind: 'session', status: 'ready', output: hostContext.text };
          }
        }
      }
    }
    // The turn hook runs on every turn and composes only the host's context: it reads nothing of the project.
    const turnHook = parsed.command === 'hook' && parsed.operands[0] === 'turn';
    const projectFormat = hookResult || turnHook || parsed.command === 'parsers'
      ? null : await optionalProjectFormat(projectRoot, options.rootMode);
    const formatDiagnostic = projectFormatDiagnostic(projectFormat);
    if (formatDiagnostic && !options.json) {
      line(process.stderr, `WARNING: ${formatDiagnostic.message}`);
    }
    if (formatDiagnostic && requiresCurrentProjectFormat(parsed.command, parsed.operands)) {
      fail(formatDiagnostic.code, formatDiagnostic.message, formatDiagnostic.details);
    }
    listen();
    const result = withProjectFormatWarning(
      hookResult ?? await executeCommand(parsed, { signal, hostContext }),
      projectFormat,
      formatDiagnostic,
    );
    if (options.claudePart !== undefined) {
      // Claude spills each hook output over 10,000 characters to a file; its session hooks deliver the exact text in
      // bounded parts instead.
      const hostCharacters = sharedHostCharacters ?? hostPartCharacters(result.output, hostContext);
      // Part 1 renders once for the session; the others slice its render (see above).
      if (options.claudePart === '1' && claudeRender) {
        await writeClaudeSessionRender(claudeRender, { text: result.output, hostCharacters }).catch((error) => {
          line(process.stderr, `WARNING: CLAUDE_SESSION_RENDER_UNSAVED: The other parts render the guide themselves: ${error.message}`);
        });
      }
      const part = claudeSessionPart(result.output, Number(options.claudePart), hostCharacters);
      if (part) process.stdout.write(part);
    } else if (options.json) line(process.stdout, JSON.stringify(result));
    else if (parsed.command === 'pass') writePass(options, parsed.operands, result);
    else writeResult(parsed.command, result);
    if (!options.json) {
      for (const warning of result.warnings || []) {
        if (warning.code !== formatDiagnostic?.code) line(process.stderr, `WARNING: ${warning.code}: ${warning.message}`);
      }
    }
    // A pass command that is not refused succeeded: its result has no status of its own.
    if (parsed.command === 'pass') return 0;
    // 3: `passes done --request` was given a request that is not a pass run, and recorded nothing.
    if (result?.status === 'not-a-pass') return 3;
    // `break run` exits with its command's status, after its copy of the tree was deleted.
    if (Number.isInteger(result?.commandStatus)) return result.commandStatus;
    return ['blocked', 'failed', 'invalid'].includes(result?.status) ? 2 : 0;
  } catch (error) {
    // A refusal changed nothing and says why, with exit 2: `{ ok: false, code, message, ...details }` with --json.
    if (error?.refused) {
      if (options.json) line(process.stdout, JSON.stringify({ ...error.details, ok: false, code: error.code, message: error.message }));
      else line(process.stderr, `${error.code}: ${error.message}`);
      return 2;
    }
    const diagnostic = asDiagnostic(error);
    if (options.json) line(process.stderr, JSON.stringify(diagnostic));
    else {
      line(process.stderr, `${diagnostic.code}: ${cliDiagnosticText(diagnostic)}`);
      diagnosticOutput(process.stderr, diagnostic);
    }
    return 1;
  }
}
