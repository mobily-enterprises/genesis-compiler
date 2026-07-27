import { GenesisError } from './errors.js';
import { runProcess } from './process.js';

const ANALYZER = String.raw`
import ast
import json
import sys

filename = sys.argv[1]
source = sys.stdin.read()
tree = ast.parse(source, filename=filename)

def parameter_groups(arguments, skip_first=False):
    positional = list(arguments.posonlyargs) + list(arguments.args)
    defaults_at = len(positional) - len(arguments.defaults)
    groups = []
    for index, argument in enumerate(positional):
        if skip_first and index == 0 and argument.arg in ("self", "cls"):
            continue
        groups.append({
            "kind": "positional",
            "name": argument.arg,
            "optional": index >= defaults_at,
        })
    if arguments.vararg is not None:
        groups.append({
            "kind": "positional",
            "name": arguments.vararg.arg,
            "optional": False,
            "rest": True,
        })
    for argument, default in zip(arguments.kwonlyargs, arguments.kw_defaults):
        groups.append({
            "kind": "positional",
            "name": argument.arg,
            "optional": default is not None,
            "keywordOnly": True,
        })
    if arguments.kwarg is not None:
        groups.append({
            "kind": "object",
            "fields": [],
            "optional": False,
            "rest": True,
        })
    return groups

def decorator_names(node):
    names = set()
    for decorator in node.decorator_list:
        if isinstance(decorator, ast.Name):
            names.add(decorator.id)
        elif isinstance(decorator, ast.Attribute):
            names.add(decorator.attr)
    return names

def class_members(node):
    members = []
    for child in node.body:
        if not isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        if child.name == "__init__":
            members.append({
                "name": "constructor",
                "memberKind": "constructor",
                "parameterGroups": parameter_groups(child.args, True),
            })
            continue
        if child.name.startswith("_"):
            continue
        decorators = decorator_names(child)
        member_kind = "static" if decorators.intersection({"staticmethod", "classmethod"}) else "instance"
        members.append({
            "name": child.name,
            "memberKind": member_kind,
            "parameterGroups": parameter_groups(
                child.args,
                member_kind == "instance" or "classmethod" in decorators,
            ),
        })
    return members

definitions = {}
imports = []
explicit_all = None

for node in tree.body:
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
        definitions[node.name] = {
            "name": node.name,
            "kind": "function",
            "parameterGroups": parameter_groups(node.args),
        }
    elif isinstance(node, ast.ClassDef):
        definitions[node.name] = {
            "name": node.name,
            "kind": "class",
            "parameterGroups": None,
            "members": class_members(node),
        }
    elif isinstance(node, (ast.Assign, ast.AnnAssign)):
        targets = node.targets if isinstance(node, ast.Assign) else [node.target]
        for target in targets:
            if isinstance(target, ast.Name):
                definitions[target.id] = {
                    "name": target.id,
                    "kind": "value",
                    "parameterGroups": None,
                }
        if any(isinstance(target, ast.Name) and target.id == "__all__" for target in targets):
            value = node.value
            if isinstance(value, (ast.List, ast.Tuple)) and all(
                isinstance(item, ast.Constant) and isinstance(item.value, str)
                for item in value.elts
            ):
                explicit_all = [item.value for item in value.elts]
    elif isinstance(node, ast.Import):
        for alias in node.names:
            imports.append({
                "source": alias.name,
                "names": [{
                    "local": alias.asname or alias.name.split(".")[0],
                    "imported": "*",
                }],
            })
    elif isinstance(node, ast.ImportFrom):
        source_name = "." * node.level + (node.module or "")
        imports.append({
            "source": source_name,
            "names": [
                {
                    "local": alias.asname or alias.name,
                    "imported": alias.name,
                }
                for alias in node.names
            ],
        })

names = explicit_all if explicit_all is not None else [
    name for name in definitions if not name.startswith("_")
]
exports = []
for name in names:
    export = definitions.get(name, {
        "name": name,
        "kind": "value",
        "parameterGroups": None,
    })
    exports.append(export)

json.dump({
    "exports": exports,
    "imports": imports,
    "explicitAll": explicit_all is not None,
}, sys.stdout, separators=(",", ":"))
`;

export async function analyzePythonSource(
  source,
  filename = 'unknown.py',
  { cwd = process.cwd() } = {},
) {
  let result;
  try {
    result = await runProcess(
      'python3',
      ['-c', ANALYZER, filename],
      {
        cwd,
        input: source,
        code: 'INVALID_IMPLEMENTATION',
        timeout: 60_000,
      },
    );
  } catch (error) {
    if (
      error?.code === 'INVALID_IMPLEMENTATION'
      && error?.details?.cause === 'ENOENT'
    ) {
      throw new GenesisError(
        'TARGET_ADAPTER_CAPABILITY_UNAVAILABLE',
        'The Python target adapter requires the system python3 executable.',
        {
          adapter: 'python',
          capability: 'python3',
          file: filename,
        },
      );
    }
    if (error?.code === 'INVALID_IMPLEMENTATION') {
      throw new GenesisError(
        'INVALID_IMPLEMENTATION',
        `Python is not parseable in ${filename}.`,
        {
          file: filename,
          cause: error.details?.stderr || error.message,
        },
      );
    }
    throw error;
  }
  try {
    return {
      ...JSON.parse(result.stdout.toString('utf8')),
      diagnostics: [],
      entrypoint: source.startsWith('#!')
        ? { shebang: source.split('\n', 1)[0] }
        : null,
    };
  } catch (error) {
    throw new GenesisError(
      'INVALID_IMPLEMENTATION',
      `Python analysis produced invalid output for ${filename}.`,
      { file: filename, cause: error.message },
    );
  }
}
