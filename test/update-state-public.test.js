import assert from "node:assert/strict";
import test from "node:test";

import { buildProjectUpdateState } from "../src/index/update-state.js";

function currentProject(overrides = {}) {
  return {
    blueprint: { status: "valid" },
    machine: { status: "complete" },
    machineBindings: [
      { programPath: "genesis/app.md", status: "current" },
    ],
    program: { present: true, status: "ok" },
    ready: null,
    receipt: {
      status: "current",
      blueprintCurrent: true,
      programCurrent: true,
    },
    stack: { status: "ready" },
    substrate: { status: "current" },
    ...overrides,
  };
}

function assertNext(result, id, operationArgv, { reviewRequired = false } = {}) {
  assert.equal(result.outcome, "command");
  assert.deepEqual(result.nextAction, {
    id: "next",
    argv: ["genesis", "next"],
    reviewRequired,
    operation: {
      id,
      argv: operationArgv,
      reviewRequired,
    },
  });
  assert.equal(result.nextCommand, "genesis next");
}

test("project update state starts and reviews each proposal as separate transitions", () => {
  const changed = buildProjectUpdateState(currentProject({
    receipt: {
      status: "blueprint-stale",
      blueprintCurrent: false,
      programCurrent: true,
    },
  }));

  assert.equal(changed.schemaVersion, 1);
  assert.deepEqual(
    changed.layers.map(({ layer, status }) => ({ layer, status })),
    [
      { layer: "blueprint", status: "changed" },
      { layer: "program", status: "outdated" },
      { layer: "machine", status: "waiting" },
    ],
  );
  assert.deepEqual(changed.steps, [
    {
      order: 1,
      layer: "program",
      operation: {
        id: "propose-program",
        argv: ["genesis", "program"],
        reviewRequired: false,
      },
    },
    {
      order: 2,
      layer: "program",
      operation: {
        id: "install-program",
        argv: ["genesis", "program", "--write"],
        reviewRequired: true,
      },
    },
  ]);
  assertNext(changed, "propose-program", ["genesis", "program"]);

  const ready = buildProjectUpdateState(currentProject({
    ready: { kind: "program", direction: null },
    receipt: {
      status: "blueprint-stale",
      blueprintCurrent: false,
      programCurrent: true,
    },
  }));
  assert.deepEqual(ready.steps, [{
    order: 1,
    layer: "program",
    operation: {
      id: "install-program",
      argv: ["genesis", "program", "--write"],
      reviewRequired: true,
    },
  }]);
  assertNext(
    ready,
    "install-program",
    ["genesis", "program", "--write"],
    { reviewRequired: true },
  );
});

test("project update state exposes an explicit conflict decision with no silent action", () => {
  const result = buildProjectUpdateState(currentProject({
    receipt: {
      status: "program-and-blueprint-stale",
      blueprintCurrent: false,
      programCurrent: false,
    },
  }));

  assert.equal(result.outcome, "decision");
  assert.equal(result.nextAction, null);
  assert.equal(result.nextCommand, null);
  assert.deepEqual(result.choices, [
    {
      id: "resolve-from-blueprint",
      direction: "blueprint",
      argv: ["genesis", "next", "--resolve-from", "blueprint"],
      reviewRequired: false,
      operation: {
        id: "propose-update-from-blueprint",
        argv: ["genesis", "update", "--resolve-from", "blueprint"],
        reviewRequired: false,
      },
    },
    {
      id: "resolve-from-program",
      direction: "program",
      argv: ["genesis", "next", "--resolve-from", "program"],
      reviewRequired: false,
      operation: {
        id: "propose-update-from-program",
        argv: ["genesis", "update", "--resolve-from", "program"],
        reviewRequired: false,
      },
    },
  ]);
});

test("authority divergence always takes precedence over modified Machine bindings", async (t) => {
  const cases = [
    {
      name: "Blueprint only",
      receipt: {
        status: "blueprint-stale",
        blueprintCurrent: false,
        programCurrent: true,
      },
      outcome: "command",
      operation: "propose-program",
    },
    {
      name: "Program only",
      receipt: {
        status: "program-stale",
        blueprintCurrent: true,
        programCurrent: false,
      },
      outcome: "command",
      operation: "propose-blueprint",
    },
    {
      name: "Blueprint and Program",
      receipt: {
        status: "program-and-blueprint-stale",
        blueprintCurrent: false,
        programCurrent: false,
      },
      outcome: "decision",
      operation: null,
    },
  ];

  for (const fixture of cases) {
    await t.test(fixture.name, () => {
      const result = buildProjectUpdateState(currentProject({
        machineBindings: [{
          programPath: "genesis/app.md",
          status: "modified",
        }],
        receipt: fixture.receipt,
      }));

      assert.equal(result.outcome, fixture.outcome);
      assert.equal(result.layers[2].status, "waiting");
      assert.equal(result.nextAction?.operation.id || null, fixture.operation);
      assert.equal(
        result.steps.some(({ operation }) => operation.id === "synchronize-machine"),
        false,
      );
      assert.equal(
        result.choices.some(({ operation }) => operation.id === "synchronize-machine"),
        false,
      );
    });
  }
});

test("project update state routes Program changes through a reviewed Blueprint proposal", () => {
  const proposal = buildProjectUpdateState(currentProject({
    receipt: {
      status: "program-stale",
      blueprintCurrent: true,
      programCurrent: false,
    },
  }));
  assertNext(proposal, "propose-blueprint", ["genesis", "update"]);
  assert.equal(proposal.steps[1].operation.id, "install-update");
  assert.equal(proposal.steps[1].operation.reviewRequired, true);

  const ready = buildProjectUpdateState(currentProject({
    ready: { kind: "update", direction: "program" },
    receipt: {
      status: "program-stale",
      blueprintCurrent: true,
      programCurrent: false,
    },
  }));
  assertNext(
    ready,
    "install-update",
    ["genesis", "update", "--write"],
    { reviewRequired: true },
  );
  assert.equal(ready.steps[0].layer, "blueprint");

  const blueprintWinner = buildProjectUpdateState(currentProject({
    ready: { kind: "update", direction: "blueprint" },
    receipt: {
      status: "blueprint-stale",
      blueprintCurrent: false,
      programCurrent: true,
    },
  }));
  assert.equal(blueprintWinner.steps[0].layer, "program");
});

test("project update state blocks generation, aborts stale review, and rolls installation forward", () => {
  const generating = buildProjectUpdateState(currentProject({
    ready: {
      status: "generating",
      kind: "program",
      direction: null,
      currency: "generating",
    },
  }));
  assert.equal(generating.outcome, "blocked");
  assert.equal(generating.nextAction, null);
  assert.equal(
    generating.steps[0].operation.id,
    "proposal-generation-in-progress",
  );

  const failedMachine = buildProjectUpdateState(currentProject({
    ready: {
      status: "failed",
      kind: "machine",
      direction: null,
      currency: "failed",
      workspace: "work",
      workspaceRoot: "/project/.git/genesis/current/work",
      sessionId: "019ff8ec-574e-7891-baa4-7f1c61140e78",
      diagnostic: {
        code: "REALIZATION_PROPOSAL_INVALID",
        message: "Typed router projection disagrees with its configured routes.",
      },
    },
  }));
  assertNext(failedMachine, "resume-machine", ["genesis", "realize"]);
  assert.deepEqual(failedMachine.recovery, {
    status: "failed",
    installable: false,
    inputStatus: "current",
    diagnostic: {
      code: "REALIZATION_PROPOSAL_INVALID",
      message: "Typed router projection disagrees with its configured routes.",
    },
    currencyDiagnostic: null,
    workspace: "work",
    workspaceRoot: "/project/.git/genesis/current/work",
    sessionId: "019ff8ec-574e-7891-baa4-7f1c61140e78",
  });
  assert.deepEqual(failedMachine.choices, [{
    id: "abort-machine",
    argv: ["genesis", "realize", "--abort"],
    reviewRequired: true,
  }]);

  const failedInPlace = buildProjectUpdateState(currentProject({
    ready: {
      status: "failed",
      kind: "machine",
      direction: null,
      currency: "failed",
      workspace: "in-place",
    },
  }));
  assertNext(
    failedInPlace,
    "resume-machine",
    ["genesis", "realize", "--in-place"],
  );

  const staleFailedMachine = buildProjectUpdateState(currentProject({
    ready: {
      status: "failed",
      kind: "machine",
      direction: null,
      currency: "stale",
      workspace: "work",
      diagnostic: { code: "FAILED", message: "Old failure." },
      currencyDiagnostic: { code: "INPUT_CHANGED", message: "Stack changed." },
    },
  }));
  assertNext(staleFailedMachine, "restart-machine", ["genesis", "realize"]);
  assert.equal(staleFailedMachine.recovery.inputStatus, "changed");
  assert.equal(staleFailedMachine.recovery.installable, false);
  assert.equal(staleFailedMachine.recovery.diagnostic.code, "FAILED");
  assert.equal(staleFailedMachine.recovery.currencyDiagnostic.code, "INPUT_CHANGED");
  assert.equal(staleFailedMachine.choices[0].id, "abort-machine");

  const stale = buildProjectUpdateState(currentProject({
    ready: {
      status: "ready",
      kind: "program",
      direction: null,
      currency: "stale",
    },
  }));
  assertNext(
    stale,
    "abort-program",
    ["genesis", "program", "--abort"],
    { reviewRequired: true },
  );

  const installing = buildProjectUpdateState(currentProject({
    blueprint: { status: "invalid" },
    ready: {
      status: "ready",
      kind: "update",
      direction: "program",
      currency: "installing",
      installInProgress: true,
    },
  }));
  assertNext(
    installing,
    "install-update",
    ["genesis", "update", "--write"],
    { reviewRequired: true },
  );
  assert.equal(installing.steps[0].layer, "blueprint");

  const structurallyInvalid = buildProjectUpdateState(currentProject({
    blueprint: { status: "invalid" },
    ready: {
      status: "ready",
      kind: "update",
      direction: "program",
      currency: "current",
    },
  }));
  assert.equal(structurallyInvalid.outcome, "blocked");
  assert.equal(structurallyInvalid.steps[0].operation.id, "repair-blueprint");
});

test("project update state orders exact per-module Machine synchronization", () => {
  const result = buildProjectUpdateState(currentProject({
    machineBindings: [
      { programPath: "genesis/zeta.md", status: "modified" },
      {
        programPath: "genesis/alpha.md",
        status: "unproven",
        dependencies: ["genesis/zeta.md"],
      },
      { programPath: "genesis/middle.md", status: "outdated" },
    ],
  }));

  assert.equal(result.layers[2].status, "outdated");
  assert.deepEqual(
    result.steps.map(({ operation: selected }) => selected.argv),
    [
      ["genesis", "sync", "genesis/middle.md"],
      ["genesis", "sync", "genesis/zeta.md"],
      ["genesis", "sync", "genesis/alpha.md"],
    ],
  );
  assertNext(
    result,
    "synchronize-machine",
    ["genesis", "sync", "genesis/middle.md"],
  );
});

test("shared source quality is one reviewed Machine transition after module synchronization", () => {
  for (const status of ["modified", "outdated", "unproven"]) {
    const result = buildProjectUpdateState(currentProject({
      substrate: { status },
    }));
    assert.equal(result.layers[2].status, status);
    assert.deepEqual(
      result.steps.map(({ operation: selected }) => selected.argv),
      [
        ["genesis", "realize"],
        ["genesis", "realize", "--write"],
      ],
    );
    assertNext(result, "propose-machine", ["genesis", "realize"]);
  }

  const moduleFirst = buildProjectUpdateState(currentProject({
    machineBindings: [{ programPath: "genesis/app.md", status: "outdated" }],
    substrate: { status: "modified" },
  }));
  assert.equal(moduleFirst.layers[2].status, "outdated");
  assert.deepEqual(moduleFirst.steps.map(({ operation }) => operation.argv), [
    ["genesis", "sync", "genesis/app.md"],
  ]);
  assertNext(
    moduleFirst,
    "synchronize-machine",
    ["genesis", "sync", "genesis/app.md"],
  );
});

test("project update state distinguishes unbound realization, blockers, and completion", () => {
  const unbound = buildProjectUpdateState(currentProject({
    machine: { status: "incomplete" },
    machineBindings: [
      { programPath: "genesis/app.md", status: "unbound" },
    ],
  }));
  assertNext(unbound, "propose-machine", ["genesis", "realize"]);
  assert.equal(unbound.steps[1].operation.id, "install-machine");

  const blocked = buildProjectUpdateState(currentProject({
    blueprint: { status: "invalid" },
  }));
  assert.equal(blocked.outcome, "blocked");
  assert.equal(blocked.nextAction, null);
  assert.equal(blocked.steps[0].operation.id, "repair-blueprint");

  const done = buildProjectUpdateState(currentProject());
  assert.equal(done.outcome, "done");
  assert.equal(done.nextAction, null);
  assert.equal(done.nextCommand, null);
  assert.deepEqual(done.steps, []);
});

test("project update state initializes or adopts authority before Machine work", () => {
  const initialize = buildProjectUpdateState();
  assertNext(
    initialize,
    "initialize-blueprint",
    ["genesis", "blueprint", "init"],
  );

  const adopt = buildProjectUpdateState({
    blueprint: { status: "valid" },
    program: { present: true, status: "ok" },
    stack: { status: "ready" },
  });
  assertNext(adopt, "propose-conversion", ["genesis", "convert"]);
  assert.equal(adopt.steps[1].operation.id, "install-conversion");
  assert.deepEqual(adopt.steps[1].operation.argv, ["genesis", "convert", "--write"]);

  const stackFirst = buildProjectUpdateState({
    blueprint: { status: "valid" },
    program: { present: true, status: "ok" },
    stack: { status: "missing" },
  });
  assertNext(stackFirst, "select-stack", ["genesis", "stack", "list"]);
});

test("project update state navigates persisted conversion review and recovery", () => {
  const ready = buildProjectUpdateState(currentProject({
    conversion: { status: "ready", planId: "plan-current" },
  }));
  assertNext(
    ready,
    "install-conversion",
    ["genesis", "convert", "--write"],
    { reviewRequired: true },
  );

  const stale = buildProjectUpdateState(currentProject({
    conversion: { status: "stale", planId: "plan-stale" },
  }));
  assertNext(
    stale,
    "abort-conversion",
    ["genesis", "convert", "--abort"],
    { reviewRequired: true },
  );

  const running = buildProjectUpdateState(currentProject({
    blueprint: { status: "invalid" },
    conversion: { status: "running", planId: "plan-running" },
  }));
  assertNext(
    running,
    "resume-conversion",
    ["genesis", "convert", "--resume"],
    { reviewRequired: true },
  );

  const conflict = buildProjectUpdateState(currentProject({
    conversion: { status: "ready", planId: "conversion-plan" },
    ready: { kind: "program", direction: null },
  }));
  assert.equal(conflict.outcome, "blocked");
  assert.equal(
    conflict.steps[0].operation.id,
    "repair-proposal-lifecycle-conflict",
  );

  const sharedInstallWins = buildProjectUpdateState(currentProject({
    conversion: { status: "ready", planId: "conversion-plan" },
    ready: {
      status: "ready",
      kind: "program",
      direction: null,
      currency: "installing",
    },
  }));
  assertNext(
    sharedInstallWins,
    "install-program",
    ["genesis", "program", "--write"],
    { reviewRequired: true },
  );

  const conversionResumeWins = buildProjectUpdateState(currentProject({
    conversion: { status: "running", planId: "conversion-plan" },
    ready: { kind: "program", direction: null },
  }));
  assertNext(
    conversionResumeWins,
    "resume-conversion",
    ["genesis", "convert", "--resume"],
    { reviewRequired: true },
  );

  const twoInstalls = buildProjectUpdateState(currentProject({
    conversion: { status: "running", planId: "conversion-plan" },
    ready: {
      status: "ready",
      kind: "program",
      direction: null,
      currency: "installing",
    },
  }));
  assert.equal(twoInstalls.outcome, "blocked");
  assert.equal(
    twoInstalls.steps[0].operation.id,
    "repair-proposal-lifecycle-conflict",
  );

  const blockedPlan = buildProjectUpdateState(currentProject({
    conversion: { status: "blocked", planId: "blocked-plan" },
  }));
  assert.equal(blockedPlan.outcome, "blocked");
  assert.equal(blockedPlan.steps[0].operation.id, "repair-conversion-plan");
});

test("project update state repairs generated authority before Machine work", () => {
  const stale = buildProjectUpdateState(currentProject({
    generated: { status: "stale" },
    machine: { status: "incomplete" },
    machineBindings: [{
      programPath: "genesis/greeting.md",
      status: "unbound",
    }],
  }));
  assertNext(
    stale,
    "repair-generated-state",
    ["genesis", "check", "--write"],
  );
});
