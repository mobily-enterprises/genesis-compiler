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
    "Owns Blueprint-to-Program compilation and Program-to-Machine realization, deterministic project checking, Blueprint/Program reconciliation, structured update and stateless one-step navigation, Git-aware synchronization and conversion, and the standalone genesis CLI.",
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
            "Exposes deterministic project checking, Blueprint/Program reconciliation, structured update and stateless one-step navigation APIs alongside Program, Machine binding, synchronization, and conversion.",
        },
        {
          subpath: "./cli",
          summary: "Exposes command-line checking, update, and stateless one-step next workflows through the standalone Genesis entrypoint.",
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
