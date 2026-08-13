const descriptor = {
  packageVersion: 1,
  packageId: "genesis-compiler",
  version: "0.3.0",
  kind: "runtime",
  description:
    "Provides agent-independent prompts, concrete Stack checks, and concise Program explanations for local codebases.",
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
          summary: "Generates work, cleanup, review, Blueprint, and Program prompts and exposes local Stack verification and structural checks."
        },
        {
          subpath: "./cli",
          summary: "Exposes prompt generation and deterministic project inspection and verification commands."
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
