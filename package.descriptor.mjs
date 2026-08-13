function deepFreeze(value) {
  for (const child of Object.values(value)) {
    if (child !== null && typeof child === "object") {
      deepFreeze(child);
    }
  }

  return Object.freeze(value);
}

const descriptor = deepFreeze({
  packageVersion: 1,
  packageId: "genesis-compiler",
  version: "0.1.0",
  kind: "runtime",
  description:
    "Owns Blueprint-to-Program compilation, Program-to-Machine realization with mandatory quality review, deterministic navigation, reconciliation and conversion, and streamed steerable Codex app-server execution through the Genesis library and CLI.",
  dependsOn: [],
  capabilities: {
    provides: ["library.genesis"],
    requires: [],
  },
  runtime: {
    server: {
      providers: [],
    },
    client: {
      providers: [],
    },
  },
  metadata: {
    apiSummary: {
      surfaces: [
        {
          subpath: ".",
          summary:
            "Exposes deterministic project checking, Blueprint/Program reconciliation, stateless one-step navigation, mandatory Machine quality, synchronization/conversion, and standalone or shared app-server run control.",
        },
        {
          subpath: "./cli",
          summary: "Exposes command-line checking, update, one-step next, live reasoning summaries, stdin-first steering, sway fallback, and interruption through the standalone Genesis entrypoint.",
        },
      ],
      containerTokens: {
        server: [],
        client: [],
      },
    },
    jskit: {
      scaffoldShape: "library-v1",
      scaffoldMode: "manual",
      lane: "default",
    },
  },
  mutations: {
    dependencies: {
      runtime: {
        "@babel/parser": "^7.29.3",
        "@jskit-ai/agent-docs": "0.1.114",
        "@vue/compiler-dom": "^3.5.34",
        "@vue/compiler-sfc": "^3.5.34",
        "yaml": "^2.9.0",
      },
      dev: {},
    },
    packageJson: {
      scripts: {},
    },
    procfile: {},
    files: [],
    text: [],
  },
});

export default descriptor;
