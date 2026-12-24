// The project's own Genesis, for a hook that finds no `genesis` command.
function localGenesisCommand(action, claudePart) {
  const local = `const {runCli}=await import('genesis-compiler/cli');process.exitCode=await runCli(['hook','${action}'${claudePart ? `,'--claude-part','${claudePart}'` : ''}])`;
  return `node --input-type=module --eval "${local}"`;
}

export function genesisHookCommand(action, { claudePart } = {}) {
  return `if command -v genesis >/dev/null 2>&1; then genesis hook ${action}${claudePart ? ` --claude-part ${claudePart}` : ''}; else ${localGenesisCommand(action, claudePart)}; fi`;
}

// The same hook for PowerShell, where Codex runs commandWindows: a bare `genesis` fails with command-not-found where it
// is not installed, so it runs only where Get-Command finds it, as `command -v` decides on POSIX.
export function genesisHookWindowsCommand(action) {
  return `if (Get-Command genesis -ErrorAction SilentlyContinue) { genesis hook ${action} } else { ${localGenesisCommand(action)} }`;
}
