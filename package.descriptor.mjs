const descriptor = {
  packageVersion: 1,
  packageId: "genesis-compiler",
  version: "0.3.0",
  kind: "runtime",
  description:
    "Provides codebase adoption, agent-independent prompts, path-focused context, concrete Stack checks, concise Program explanations, and optional Codex hooks.",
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
          summary: "Adopts existing codebases, initializes Codex hooks, resolves path-focused Program and Stack context, generates explicit prompts, and exposes verification and structural checks."
        },
        {
          subpath: "./cli",
          summary: "Exposes adoption, initialization, Codex discovery, path context, prompt generation, hook plumbing, inspection, and verification commands."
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
      runtime: { "@jskit-ai/agent-docs": "latest" },
      dev: {}
    },
    packageJson: { scripts: {} },
    procfile: {},
    files: [],
    text: []
  }
};

export default descriptor;
