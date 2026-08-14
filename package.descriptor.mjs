const descriptor = {
  packageVersion: 1,
  packageId: "genesis-compiler",
  version: "0.3.0",
  kind: "runtime",
  description:
    "Provides codebase adoption, managed Agent Skills, multi-language function and City indexes, agent-independent prompts, path-focused context, concrete Stack checks and launch data, concise Program explanations, and optional Codex hooks.",
  dependsOn: [],
  capabilities: {
    provides: ["library.genesis"],
    requires: [],
  },
  runtime: {
    server: { providers: [] },
    client: { providers: [] },
  },
  metadata: {
    apiSummary: {
      surfaces: [
        {
          subpath: ".",
          summary: "Adopts existing codebases, installs project Agent Skills and Codex hooks, builds multi-language Machine and Program City projections, resolves path-focused Program, function, and Stack context, generates explicit prompts, and exposes verification, launch, and structural inspection."
        },
        {
          subpath: "./cli",
          summary: "Exposes adoption, initialization, Codex discovery, code indexing, path context, prompt generation, hook plumbing, inspection, and verification commands."
        }
      ],
      containerTokens: { server: [], client: [] }
    },
    jskit: {
      scaffoldShape: "library-v1",
      scaffoldMode: "manual",
      lane: "default"
    }
  },
  mutations: {
    dependencies: {
      runtime: {
        "@ast-grep/lang-bash": "^0.0.8",
        "@ast-grep/lang-c": "^0.0.6",
        "@ast-grep/lang-cpp": "^0.0.6",
        "@ast-grep/lang-csharp": "^0.0.6",
        "@ast-grep/lang-go": "^0.0.6",
        "@ast-grep/lang-java": "^0.0.7",
        "@ast-grep/lang-kotlin": "^0.0.7",
        "@ast-grep/lang-php": "^0.0.7",
        "@ast-grep/lang-python": "^0.0.6",
        "@ast-grep/lang-ruby": "^0.0.7",
        "@ast-grep/lang-rust": "^0.0.7",
        "@ast-grep/napi": "^0.45.1",
        "@jskit-ai/agent-docs": "latest",
        yaml: "^2.9.0"
      },
      dev: {}
    },
    packageJson: { scripts: {} },
    procfile: {},
    files: [],
    text: []
  }
};

export default descriptor;
