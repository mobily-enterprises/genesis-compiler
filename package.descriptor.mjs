const descriptor = Object.freeze({
  packageVersion: 1,
  packageId: "genesis-compiler",
  version: "0.2.0",
  kind: "runtime",
  description:
    "Provides a local-first codebase companion with direct Codex execution, steering, concrete Stack checks, failure continuation, and concise Program explanations.",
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
          summary: "Exposes local Blueprint, Stack, code changes, Program refresh, currentness, progress, steering, and interruption operations."
        },
        {
          subpath: "./cli",
          summary: "Exposes the standalone Genesis command with stdin steering and optional shared Codex app-server reuse."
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
});

export default descriptor;
